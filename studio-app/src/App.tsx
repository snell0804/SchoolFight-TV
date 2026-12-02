import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Download, FileCode2, Loader2, X, Zap } from 'lucide-react';
import type {
  CloudFileTarget,
  DetectedSliceBox,
  GameActionTarget,
  ParticleLayerConfig,
  RenderSmoothing,
  SheetConfig,
  SliceSettings,
  SpriteFrame,
  WorkspaceMode,
} from './types/sprite';
import {
  autoPackFramesGrid,
  detectSmartSpriteBoxes,
  fileToDataUrl,
  getOpaqueBounds,
  loadImage,
  recenterFrames,
  renderExportSheetCanvas,
  sliceSpriteSheet,
  triggerDownload,
  uid,
} from './utils/imageProcessing';
import { githubPutFile, isEmbeddedInSchoolFightGame } from './utils/githubClient';
import {
  clearActionBaseAndCalibration,
  LIVE_SYNC_CHANNEL,
  loadCloudSyncCfg,
  loadStudioStorage,
  LocalSpriteDB,
  saveCloudSyncCfg,
  saveStudioStorage,
  STUDIO_STORAGE_KEY,
} from './utils/schoolfightBridge';
import { SAMPLE_PRESETS } from './utils/sampleSprites';
import { LeftToolRail } from './components/LeftToolRail';
import { SpriteSheetCanvas } from './components/SpriteSheetCanvas';
import { FrameAlignView } from './components/FrameAlignView';
import { AnimationPreviewPanel } from './components/AnimationPreviewPanel';
import { TimelineBar } from './components/TimelineBar';
import { AiGeneratorView, type AiReferencePreset } from './components/AiGeneratorView';
import { AiExpandView } from './components/AiExpandView';
import { CloudRepoView } from './components/CloudRepoView';
import { MediaImportView } from './components/MediaImportView';
import { SchoolFightGameView } from './components/SchoolFightGameView';
import { GameAssetStudioView } from './components/GameAssetStudioView';
import { CharacterSizeCalibratorView } from './components/CharacterSizeCalibratorView';
import { ExportModal } from './components/ExportModal';

const INITIAL_CONFIG: SheetConfig = {
  projectName: 'schoolfight_sheet',
  cellWidth: 256,
  cellHeight: 256,
  columns: 5,
  padding: 0,
  globalScale: 1,
  background: 'transparent',
  smoothing: 'smooth',
  snapToGrid: true,
  gridSize: 4,
  showGrid: true,
  showFrameNumbers: true,
};

const INITIAL_SLICE: SliceSettings = {
  mode: 'auto',
  cols: 5,
  rows: 2,
  margin: 0,
  spacing: 0,
  bgRemoval: 'auto',
  tolerance: 42,
  minBlobSize: 16,
  alignMode: 'foot-anchor',
  mergeRatio: 0.24,
  splitTouching: true,
  targetFrameCount: 0,
};

function resolveInitialMode(): WorkspaceMode {
  if (typeof window === 'undefined') return 'sheet';
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab') as WorkspaceMode | null;
  if (
    tab &&
    [
      'game-assets',
      'size-calibrator',
      'sheet',
      'align',
      'media-import',
      'ai-generate',
      'ai-expand',
      'cloud-repo',
      'schoolfight',
    ].includes(tab)
  ) {
    return tab;
  }
  const hasCatalog = Boolean((window as unknown as { GameCatalog?: unknown }).GameCatalog);
  return hasCatalog ? 'game-assets' : 'sheet';
}

export default function App() {
  const [mode, setMode] = useState<WorkspaceMode>(resolveInitialMode);
  const [frames, setFrames] = useState<SpriteFrame[]>([]);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [config, setConfig] = useState<SheetConfig>(INITIAL_CONFIG);
  const [sliceSettings, setSliceSettings] = useState<SliceSettings>(INITIAL_SLICE);
  const [fps, setFps] = useState<number>(14);

  const [sourceSheetUrl, setSourceSheetUrl] = useState<string | null>(null);
  const [sourceSheetInfo, setSourceSheetInfo] = useState<{
    width: number;
    height: number;
    name: string;
  } | null>(null);
  const [detectedSliceOverlay, setDetectedSliceOverlay] = useState<{
    width: number;
    height: number;
    boxes: DetectedSliceBox[];
  } | null>(null);
  const [isSlicing, setIsSlicing] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [githubToken, setGithubTokenState] = useState<string>(() => loadCloudSyncCfg().token);
  const [originalFramesSnapshot, setOriginalFramesSnapshot] = useState<SpriteFrame[]>([]);
  const [activeCloudTarget, setActiveCloudTarget] = useState<CloudFileTarget | null>(null);
  const [activeGameTarget, setActiveGameTarget] = useState<GameActionTarget | null>(null);
  const [aiReferencePreset, setAiReferencePreset] = useState<AiReferencePreset | null>(null);
  const [selectedGameCharId, setSelectedGameCharId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'kuromi';
    return new URLSearchParams(window.location.search).get('char') || 'kuromi';
  });
  const [gameStudioRefreshSignal, setGameStudioRefreshSignal] = useState(0);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [isSavingGameLocal, setIsSavingGameLocal] = useState(false);
  const [isExportingStudioHtml, setIsExportingStudioHtml] = useState(false);
  const [particleConfig, setParticleConfig] = useState<ParticleLayerConfig>({
    type: 'none',
    intensity: 0.7,
    color: '#FDE047',
    behindSprite: false,
    seed: 1024,
  });

  const setGithubToken = useCallback((token: string) => {
    setGithubTokenState(token);
    saveCloudSyncCfg({ token });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 3500);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  // Listen for external keybind updates from index.html (game.js)
  useEffect(() => {
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        ch = new BroadcastChannel(LIVE_SYNC_CHANNEL);
        ch.addEventListener('message', (ev) => {
          if (ev?.data?.source === 'game') {
            setGameStudioRefreshSignal((n) => n + 1);
          }
        });
      } catch {
        // ignore
      }
    }
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STUDIO_STORAGE_KEY) {
        setGameStudioRefreshSignal((n) => n + 1);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      if (ch) ch.close();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Live-update smart contour preview boxes whenever smart slice parameters change
  useEffect(() => {
    if (!sourceSheetUrl || sliceSettings.mode !== 'auto') {
      if (sliceSettings.mode !== 'auto') {
        setDetectedSliceOverlay(null);
      }
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      detectSmartSpriteBoxes(sourceSheetUrl, sliceSettings)
        .then((res) => {
          if (!cancelled) {
            setDetectedSliceOverlay(res);
          }
        })
        .catch(() => {});
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    sourceSheetUrl,
    sliceSettings.mode,
    sliceSettings.bgRemoval,
    sliceSettings.tolerance,
    sliceSettings.minBlobSize,
    sliceSettings.mergeRatio,
    sliceSettings.splitTouching,
    sliceSettings.targetFrameCount,
  ]);

  // Load initial crisp sample sprite sheet on mount so sheet workspace is ready immediately
  useEffect(() => {
    const firstPreset = SAMPLE_PRESETS[0];
    const generated = firstPreset.generate();
    setFrames(generated);
    setOriginalFramesSnapshot(generated.map((f) => ({ ...f })));
    setSelectedFrameId(generated[0]?.id ?? null);
    setFps(firstPreset.fps);
    setConfig((prev) => ({
      ...prev,
      projectName: firstPreset.id,
      cellWidth: firstPreset.cellWidth,
      cellHeight: firstPreset.cellHeight,
      columns: firstPreset.columns,
    }));
  }, []);

  const handleLoadSample = useCallback(
    (presetId: string) => {
      const preset = SAMPLE_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      const generated = preset.generate();
      setFrames(generated);
      setOriginalFramesSnapshot(generated.map((f) => ({ ...f })));
      setActiveCloudTarget(null);
      setActiveGameTarget(null);
      setSelectedFrameId(generated[0]?.id ?? null);
      setFps(preset.fps);
      setSourceSheetUrl(null);
      setSourceSheetInfo(null);
      setDetectedSliceOverlay(null);
      setConfig((prev) => ({
        ...prev,
        projectName: preset.id,
        cellWidth: preset.cellWidth,
        cellHeight: preset.cellHeight,
        columns: preset.columns,
        smoothing: 'pixelated',
      }));
      showToast(`已載入範例：${preset.label}`);
    },
    [showToast]
  );

  const handleUpdateConfig = useCallback(
    (patch: Partial<SheetConfig>) => {
      const nextCellW = patch.cellWidth ?? config.cellWidth;
      const nextCellH = patch.cellHeight ?? config.cellHeight;
      const nextCols = patch.columns ?? config.columns;
      const nextPad = patch.padding ?? config.padding;
      setConfig((prev) => ({ ...prev, ...patch }));
      if (
        patch.padding !== undefined ||
        patch.columns !== undefined ||
        patch.cellWidth !== undefined ||
        patch.cellHeight !== undefined
      ) {
        setFrames((prevFrames) =>
          autoPackFramesGrid(prevFrames, nextCellW, nextCellH, nextCols, nextPad)
        );
      }
    },
    [config.cellWidth, config.cellHeight, config.columns, config.padding]
  );

  const handleUpdateFrame = useCallback((id: string, patch: Partial<SpriteFrame>) => {
    setFrames((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  }, []);

  const handleUpdateParticleConfig = useCallback((patch: Partial<ParticleLayerConfig>) => {
    setParticleConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleFrameParticle = useCallback((id: string) => {
    setFrames((prev) =>
      prev.map((f) => (f.id === id ? { ...f, particleDisabled: !f.particleDisabled } : f))
    );
  }, []);

  const handleSetAllFramesParticle = useCallback(
    (enabled: boolean) => {
      setFrames((prev) => prev.map((f) => ({ ...f, particleDisabled: !enabled })));
      showToast(enabled ? '已對全部影格啟用粒子效果圖層' : '已暫停全部影格的粒子效果');
    },
    [showToast]
  );

  const handleApplyParticleOnlySelected = useCallback(() => {
    if (!selectedFrameId) return;
    setFrames((prev) =>
      prev.map((f) => ({ ...f, particleDisabled: f.id !== selectedFrameId }))
    );
    showToast('已設定僅在目前選中的影格套用粒子效果');
  }, [selectedFrameId, showToast]);

  const handleAutoPack = useCallback(() => {
    setFrames((prev) =>
      autoPackFramesGrid(prev, config.cellWidth, config.cellHeight, config.columns, config.padding)
    );
    showToast('已依設定欄數與間距重新整齊排版');
  }, [config.cellWidth, config.cellHeight, config.columns, config.padding, showToast]);

  const handleRecenterAllFrames = useCallback(async () => {
    if (frames.length === 0) return;
    try {
      const modeToUse =
        sliceSettings.alignMode && sliceSettings.alignMode !== 'none'
          ? sliceSettings.alignMode
          : 'foot-anchor';
      const centered = await recenterFrames(frames, config.cellWidth, config.cellHeight, modeToUse);
      setFrames(centered);
      showToast('已完成全部影格智慧輪廓置中校正');
    } catch {
      showToast('置中校正失敗');
    }
  }, [frames, config.cellWidth, config.cellHeight, sliceSettings.alignMode, showToast]);

  const handleReorderFrames = useCallback(
    (fromIndex: number, toIndex: number) => {
      setFrames((prev) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= prev.length ||
          toIndex >= prev.length ||
          fromIndex === toIndex
        ) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return autoPackFramesGrid(
          next,
          config.cellWidth,
          config.cellHeight,
          config.columns,
          config.padding
        );
      });
      showToast(`已將第 ${fromIndex + 1} 幀調整至第 ${toIndex + 1} 幀`);
    },
    [config.cellWidth, config.cellHeight, config.columns, config.padding, showToast]
  );

  const handleDuplicateFrame = useCallback(
    (id: string) => {
      setFrames((prev) => {
        const idx = prev.findIndex((f) => f.id === id);
        if (idx < 0) return prev;
        const copy: SpriteFrame = {
          ...prev[idx],
          id: uid('copy'),
          name: `${prev[idx].name}_copy`,
        };
        const next = [...prev];
        next.splice(idx + 1, 0, copy);
        setSelectedFrameId(copy.id);
        return autoPackFramesGrid(
          next,
          config.cellWidth,
          config.cellHeight,
          config.columns,
          config.padding
        );
      });
    },
    [config.cellWidth, config.cellHeight, config.columns, config.padding]
  );

  const handleDeleteFrame = useCallback(
    (id: string) => {
      setFrames((prev) => {
        const idx = prev.findIndex((f) => f.id === id);
        if (idx < 0) return prev;
        const next = prev.filter((f) => f.id !== id);
        if (selectedFrameId === id) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setSelectedFrameId(fallback?.id ?? null);
        }
        return autoPackFramesGrid(
          next,
          config.cellWidth,
          config.cellHeight,
          config.columns,
          config.padding
        );
      });
    },
    [selectedFrameId, config.cellWidth, config.cellHeight, config.columns, config.padding]
  );

  const handleReverseAll = useCallback(() => {
    setFrames((prev) =>
      autoPackFramesGrid(
        [...prev].reverse(),
        config.cellWidth,
        config.cellHeight,
        config.columns,
        config.padding
      )
    );
    showToast('已反轉所有影格順序');
  }, [config.cellWidth, config.cellHeight, config.columns, config.padding, showToast]);

  const handleAppendPingPong = useCallback(() => {
    setFrames((prev) => {
      if (prev.length < 2) return prev;
      const mirror = prev
        .slice(1, prev.length - 1)
        .reverse()
        .map((f, i) => ({
          ...f,
          id: uid('pp'),
          name: `${f.name}_rev_${i + 1}`,
        }));
      const combined = [...prev, ...mirror];
      return autoPackFramesGrid(
        combined,
        config.cellWidth,
        config.cellHeight,
        config.columns,
        config.padding
      );
    });
    showToast('已於尾端生成無縫來回循環影格');
  }, [config.cellWidth, config.cellHeight, config.columns, config.padding, showToast]);

  const executeSlice = useCallback(
    async (dataUrl: string, settings: SliceSettings, projectName?: string) => {
      setIsSlicing(true);
      try {
        const res = await sliceSpriteSheet(dataUrl, settings, config.padding);
        if (res.frames.length === 0) {
          showToast('未偵測到有效影格，請調整去背模式或容差後再試');
          return;
        }
        setFrames(res.frames);
        setOriginalFramesSnapshot(res.frames.map((f) => ({ ...f })));
        setDetectedSliceOverlay({
          width: res.sourceWidth,
          height: res.sourceHeight,
          boxes: res.detectedBoxes,
        });
        setSelectedFrameId(res.frames[0]?.id ?? null);
        setConfig((prev) => ({
          ...prev,
          projectName: projectName || prev.projectName,
          cellWidth: res.cellWidth,
          cellHeight: res.cellHeight,
          columns: res.columns,
        }));
        const modeLabel = settings.mode === 'auto' ? '智慧切割並置中校正完成' : '網格切割完成';
        showToast(`${modeLabel}：共擷取 ${res.frames.length} 幀 (${res.cellWidth}×${res.cellHeight} px)`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切割失敗');
      } finally {
        setIsSlicing(false);
      }
    },
    [config.padding, showToast]
  );

  const handleUploadSpriteSheet = useCallback(
    async (file: File) => {
      try {
        const dataUrl = await fileToDataUrl(file);
        const img = await loadImage(dataUrl);
        setSourceSheetUrl(dataUrl);
        setActiveCloudTarget(null);
        setSourceSheetInfo({
          width: img.naturalWidth,
          height: img.naturalHeight,
          name: file.name,
        });
        const cleanBase = file.name.replace(/\.[^.]+$/, '');
        await executeSlice(dataUrl, sliceSettings, cleanBase);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '無法匯入圖片');
      }
    },
    [executeSlice, sliceSettings, showToast]
  );

  const handleUploadMultipleFrames = useCallback(
    async (fileList: FileList) => {
      try {
        const sortedFiles = Array.from(fileList).sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true })
        );
        const loaded = await Promise.all(
          sortedFiles.map(async (f) => {
            const url = await fileToDataUrl(f);
            const img = await loadImage(url);
            return { file: f, url, w: img.naturalWidth, h: img.naturalHeight };
          })
        );
        if (loaded.length === 0) return;

        const maxW = Math.max(...loaded.map((item) => item.w));
        const maxH = Math.max(...loaded.map((item) => item.h));
        const cols = Math.min(8, Math.max(1, Math.ceil(Math.sqrt(loaded.length))));

        const newFrames: SpriteFrame[] = loaded.map((item, idx) => ({
          id: uid('up'),
          name: item.file.name.replace(/\.[^.]+$/, '') || `frame_${idx + 1}`,
          dataUrl: item.url,
          naturalWidth: item.w,
          naturalHeight: item.h,
          sheetX: 0,
          sheetY: 0,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          flipX: false,
          flipY: false,
          visible: true,
        }));

        const packed = autoPackFramesGrid(newFrames, maxW, maxH, cols, config.padding);
        setFrames(packed);
        setOriginalFramesSnapshot(packed.map((f) => ({ ...f })));
        setActiveCloudTarget(null);
        setSelectedFrameId(packed[0]?.id ?? null);
        setSourceSheetUrl(null);
        setSourceSheetInfo(null);
        setDetectedSliceOverlay(null);
        setConfig((prev) => ({
          ...prev,
          cellWidth: maxW,
          cellHeight: maxH,
          columns: cols,
          smoothing: 'smooth',
        }));
        showToast(`已批次匯入 ${packed.length} 張獨立影格`);
      } catch {
        showToast('批次匯入失敗，請確認檔案格式');
      }
    },
    [config.padding, showToast]
  );

  const handleApplyGeneratedSheet = useCallback(
    async (imageDataUrl: string, settings: SliceSettings, suggestedName: string) => {
      const img = await loadImage(imageDataUrl);
      setSourceSheetUrl(imageDataUrl);
      setSourceSheetInfo({
        width: img.naturalWidth,
        height: img.naturalHeight,
        name: `${suggestedName}.png`,
      });
      setSliceSettings(settings);
      await executeSlice(imageDataUrl, settings, suggestedName);
      setConfig((prev) => ({ ...prev, smoothing: 'smooth' }));
      setMode('sheet');
    },
    [executeSlice]
  );

  const handleApplyExpandedFrames = useCallback(
    (expanded: SpriteFrame[], recommendedFps: number) => {
      const cols = Math.min(8, Math.max(config.columns, Math.ceil(Math.sqrt(expanded.length))));
      const packed = autoPackFramesGrid(
        expanded,
        config.cellWidth,
        config.cellHeight,
        cols,
        config.padding
      );
      setFrames(packed);
      setSelectedFrameId(packed[0]?.id ?? null);
      setFps(recommendedFps);
      setConfig((prev) => ({ ...prev, columns: cols }));
      setMode('sheet');
      showToast(`已套用擴展動畫：共 ${packed.length} 幀 (${recommendedFps} FPS)`);
    },
    [config.cellWidth, config.cellHeight, config.columns, config.padding, showToast]
  );

  const handleApplyOffsetToAll = useCallback(
    (offsetX: number, offsetY: number) => {
      setFrames((prev) => prev.map((f) => ({ ...f, offsetX, offsetY })));
      showToast(`已將偏移 (${offsetX}, ${offsetY}) 套用至所有影格`);
    },
    [showToast]
  );

  const handleAlignAllBottomCenter = useCallback(async () => {
    try {
      const updated = await Promise.all(
        frames.map(async (f) => {
          const img = await loadImage(f.dataUrl);
          const canvas = document.createElement('canvas');
          canvas.width = f.naturalWidth;
          canvas.height = f.naturalHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(img, 0, 0);
          const bounds = getOpaqueBounds(ctx, canvas.width, canvas.height, 12);
          if (!bounds) return f;

          const spriteCenterX = bounds.x + bounds.w / 2;
          const spriteBottomY = bounds.y + bounds.h;
          const targetBottomY = config.cellHeight - Math.max(4, Math.round(config.cellHeight * 0.06));
          const offsetX = Math.round(f.naturalWidth / 2 - spriteCenterX);
          const offsetY = Math.round(
            targetBottomY - (config.cellHeight / 2 - f.naturalHeight / 2 + spriteBottomY)
          );
          return { ...f, offsetX, offsetY };
        })
      );
      setFrames(updated);
      showToast('已完成所有影格角色腳底置中自動對齊');
    } catch {
      showToast('自動對齊失敗');
    }
  }, [frames, config.cellHeight, showToast]);

  const handleImportCloudImageToSheet = useCallback(
    async (
      dataUrl: string,
      filename: string,
      customSlice?: SliceSettings,
      switchToSheet = true,
      cloudTarget?: CloudFileTarget,
      recommendedFps?: number
    ) => {
      try {
        const img = await loadImage(dataUrl);
        setSourceSheetUrl(dataUrl);
        setSourceSheetInfo({
          width: img.naturalWidth,
          height: img.naturalHeight,
          name: filename,
        });
        if (cloudTarget) {
          setActiveCloudTarget(cloudTarget);
        }
        const effectiveSlice: SliceSettings = customSlice ?? {
          ...sliceSettings,
          mode: 'auto',
          bgRemoval: 'auto',
        };
        setSliceSettings(effectiveSlice);
        const cleanBase = filename.replace(/\.[^.]+$/, '');
        await executeSlice(dataUrl, effectiveSlice, cleanBase);
        if (recommendedFps && Number.isFinite(recommendedFps)) {
          setFps(Math.max(1, Math.min(60, Math.round(recommendedFps))));
        }
        setConfig((prev) => ({
          ...prev,
          smoothing: img.naturalWidth >= 512 ? 'smooth' : prev.smoothing,
        }));
        if (switchToSheet) {
          setMode('sheet');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '雲端圖片匯入失敗');
      }
    },
    [executeSlice, sliceSettings, showToast]
  );

  // Open an Action from GameAssetStudioView into 'sheet' mode with bound GameActionTarget
  const handleOpenActionInSheetEditor = useCallback(
    async (
      dataUrl: string,
      filename: string,
      sliceSpec: SliceSettings,
      cloudTarget: CloudFileTarget,
      target: GameActionTarget
    ) => {
      setActiveGameTarget(target);
      await handleImportCloudImageToSheet(
        dataUrl,
        filename,
        sliceSpec,
        true,
        cloudTarget,
        target.fps
      );
      showToast(
        `已載入「${target.charName} · ${target.actionLabel}」進入排版工坊，精修後可點右上角一鍵存回遊戲！`
      );
    },
    [handleImportCloudImageToSheet, showToast]
  );

  // Save edited SpriteForge frames directly back to the bound GameActionTarget (IndexedDB + localStorage + BroadcastChannel)
  const handleSaveBackToBoundGameAction = useCallback(async () => {
    if (!activeGameTarget || frames.length === 0) return;
    setIsSavingGameLocal(true);
    try {
      const visibleFrames = frames.filter((f) => f.visible);
      const cols = config.columns || activeGameTarget.cols || 5;
      const rows = Math.max(1, Math.ceil(visibleFrames.length / cols));
      const frameCount = Math.max(1, visibleFrames.length);
      const scaleRatioX = 256 / Math.max(1, config.cellWidth);
      const scaleRatioY = 256 / Math.max(1, config.cellHeight);

      const normalizedFrames: SpriteFrame[] = visibleFrames.map((f, i) => ({
        ...f,
        sheetX: (i % cols) * 256,
        sheetY: Math.floor(i / cols) * 256,
        offsetX: Math.round(f.offsetX * scaleRatioX),
        offsetY: Math.round(f.offsetY * scaleRatioY),
        scale: f.scale * Math.min(scaleRatioX, scaleRatioY),
      }));

      const { canvas } = await renderExportSheetCanvas(
        normalizedFrames,
        {
          ...config,
          cellWidth: 256,
          cellHeight: 256,
          columns: cols,
          padding: 0,
          background: 'transparent',
        },
        particleConfig
      );
      const pngDataUrl = canvas.toDataURL('image/png');

      await clearActionBaseAndCalibration(activeGameTarget.sheetKey);
      await LocalSpriteDB.putSheet({
        sheetKey: activeGameTarget.sheetKey,
        actionId: activeGameTarget.actionId,
        dataUrl: pngDataUrl,
        cols,
        rows,
        frameCount,
        fps,
        anchorX: 128,
        anchorY: 228,
        updatedAt: Date.now(),
      });

      // Update fps / cols / rows / frameCount in schoolfight_studio_v13 without touching keybindings
      const curStorage = loadStudioStorage();
      const charList = [...(curStorage.allOverrides[activeGameTarget.charId] || [])];
      const existingIdx = charList.findIndex((o) => o.id === activeGameTarget.actionId);
      if (existingIdx >= 0) {
        charList[existingIdx] = {
          ...charList[existingIdx],
          cols,
          rows,
          frameCount,
          fps,
        };
      } else {
        charList.push({
          id: activeGameTarget.actionId,
          label: activeGameTarget.actionLabel,
          sheetKey: activeGameTarget.sheetKey,
          cols,
          rows,
          frameCount,
          fps,
        });
      }
      curStorage.allOverrides[activeGameTarget.charId] = charList;
      saveStudioStorage(curStorage);

      setGameStudioRefreshSignal((n) => n + 1);
      showToast(
        `⚡ 已存回遊戲：「${activeGameTarget.charName} · ${activeGameTarget.actionLabel}」(${cols}×${rows}, ${fps} FPS)！`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '存回本機遊戲失敗');
    } finally {
      setIsSavingGameLocal(false);
    }
  }, [activeGameTarget, frames, config, particleConfig, fps, showToast]);

  const handleResetSelectedFrame = useCallback(() => {
    if (!selectedFrameId) return;
    const orig = originalFramesSnapshot.find((f) => f.id === selectedFrameId);
    setFrames((prev) =>
      prev.map((f) => {
        if (f.id !== selectedFrameId) return f;
        if (orig) {
          return {
            ...f,
            sheetX: orig.sheetX,
            sheetY: orig.sheetY,
            offsetX: orig.offsetX,
            offsetY: orig.offsetY,
            scale: orig.scale,
            flipX: orig.flipX,
            flipY: orig.flipY,
          };
        }
        return {
          ...f,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          flipX: false,
          flipY: false,
        };
      })
    );
    showToast('已將選中影格回復為原始設定');
  }, [selectedFrameId, originalFramesSnapshot, showToast]);

  const handleResetAllFrames = useCallback(() => {
    if (originalFramesSnapshot.length > 0) {
      const restored = originalFramesSnapshot.map((f) => ({ ...f }));
      setFrames(restored);
      setSelectedFrameId((prev) =>
        restored.some((f) => f.id === prev) ? prev : restored[0]?.id ?? null
      );
      showToast('已將全部影格回復為載入時的原始設定');
    } else {
      setFrames((prev) =>
        autoPackFramesGrid(
          prev.map((f) => ({ ...f, offsetX: 0, offsetY: 0, scale: 1, flipX: false, flipY: false })),
          config.cellWidth,
          config.cellHeight,
          config.columns,
          config.padding
        )
      );
      showToast('已重設所有影格的偏移、縮放與排版');
    }
  }, [
    originalFramesSnapshot,
    config.cellWidth,
    config.cellHeight,
    config.columns,
    config.padding,
    showToast,
  ]);

  const handleSaveOverwriteCloud = useCallback(async () => {
    if (!activeCloudTarget) {
      showToast('尚未綁定網路檔案，請先從「角色＆素材設定」或「雲端資料庫」載入圖檔');
      return;
    }
    if (frames.length === 0) return;

    setIsSavingCloud(true);
    try {
      const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
      const isWebp = activeCloudTarget.path.toLowerCase().endsWith('.webp');
      const dataUrl = isWebp
        ? canvas.toDataURL('image/webp', 0.95)
        : canvas.toDataURL('image/png');

      const data = await githubPutFile({
        owner: activeCloudTarget.owner,
        repo: activeCloudTarget.repo,
        branch: activeCloudTarget.branch,
        path: activeCloudTarget.path,
        sha: activeCloudTarget.sha,
        contentBase64: dataUrl,
        message: `Update ${activeCloudTarget.path} via SpriteForge Studio`,
        token: githubToken.trim(),
      });

      if (data.sha) {
        setActiveCloudTarget((prev) => (prev ? { ...prev, sha: data.sha } : null));
      }
      setOriginalFramesSnapshot(frames.map((f) => ({ ...f })));
      showToast(`已成功存檔並覆寫網路檔案：${activeCloudTarget.path}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '存檔覆寫網路檔案失敗');
    } finally {
      setIsSavingCloud(false);
    }
  }, [activeCloudTarget, frames, config, particleConfig, githubToken, showToast]);

  const handleExportStudioHtml = useCallback(async () => {
    if (isExportingStudioHtml) return;
    setIsExportingStudioHtml(true);
    try {
      const res = await fetch('/api/export/studio-html');
      if (res.ok) {
        const htmlBlob = await res.blob();
        triggerDownload(htmlBlob, 'SpriteForge_Studio_Offline.html');
        showToast('已下載 SpriteForge Studio 單檔 HTML');
        return;
      }
      const snapshot = `<!doctype html>\n${document.documentElement.outerHTML}`;
      const blob = new Blob([snapshot], { type: 'text/html;charset=utf-8' });
      triggerDownload(blob, 'SpriteForge_Studio_Offline.html');
      showToast('已下載 SpriteForge Studio 單檔 HTML');
    } catch {
      const snapshot = `<!doctype html>\n${document.documentElement.outerHTML}`;
      const blob = new Blob([snapshot], { type: 'text/html;charset=utf-8' });
      triggerDownload(blob, 'SpriteForge_Studio_Offline.html');
      showToast('已下載 SpriteForge Studio 單檔 HTML');
    } finally {
      setIsExportingStudioHtml(false);
    }
  }, [isExportingStudioHtml, showToast]);

  const handleApplyMediaImport = useCallback(
    (result: {
      frames: SpriteFrame[];
      cellWidth: number;
      cellHeight: number;
      columns: number;
      fps: number;
      projectName: string;
      smoothing: RenderSmoothing;
    }) => {
      setFrames(result.frames);
      setOriginalFramesSnapshot(result.frames.map((f) => ({ ...f })));
      setActiveCloudTarget(null);
      setSelectedFrameId(result.frames[0]?.id ?? null);
      setSourceSheetUrl(null);
      setSourceSheetInfo(null);
      setDetectedSliceOverlay(null);
      setFps(result.fps);
      setConfig((prev) => ({
        ...prev,
        projectName: result.projectName,
        cellWidth: result.cellWidth,
        cellHeight: result.cellHeight,
        columns: result.columns,
        padding: 0,
        smoothing: result.smoothing,
      }));
      setMode('sheet');
      showToast(`已將動畫／GIF 轉換為 ${result.frames.length} 幀 Sprite Sheet`);
    },
    [showToast]
  );

  const embeddedInGame = isEmbeddedInSchoolFightGame();
  const isFullViewportMode =
    mode === 'schoolfight' || mode === 'game-assets' || mode === 'size-calibrator';

  const navItems: { id: WorkspaceMode; label: string }[] = [
    { id: 'game-assets', label: '角色＆素材設定' },
    { id: 'size-calibrator', label: '角色大小穩定' },
    { id: 'sheet', label: 'Sprite Sheet 排版' },
    { id: 'align', label: '單幀精確對齊' },
    { id: 'media-import', label: '動畫／GIF 轉表' },
    { id: 'ai-generate', label: 'AI 角色生成' },
    { id: 'ai-expand', label: 'AI 補幀擴展' },
    { id: 'cloud-repo', label: '雲端資料庫' },
    { id: 'schoolfight', label: '內嵌遊戲實測' },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0F1115] text-[#E8ECF2] overflow-hidden">
      {/* Top Studio Bar */}
      <header className="h-13 px-3.5 border-b border-[#252A35] bg-[#13161C] flex items-center justify-between gap-3 shrink-0">
        {/* Zone 1: Brand Wordmark + Return to Game */}
        <div className="flex items-center gap-2.5 shrink-0">
          {embeddedInGame && (
            <a
              href="./index.html"
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#D2D8E2] hover:text-white bg-[#1D222D] hover:bg-[#262D3B] border border-[#303849] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回遊戲
            </a>
          )}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setMode('game-assets');
            }}
            className="text-sm sm:text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            SpriteForge Studio
          </a>
        </div>

        {/* Zone 2: Workspace Navigation Links */}
        <nav className="flex items-center gap-2.5 overflow-x-auto">
          {navItems.map((item) => {
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`relative py-3.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'text-white' : 'text-[#8D96A5] hover:text-[#D2D8E2]'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute bottom-0 inset-x-0 h-0.5 bg-blue-500 rounded-full" />
                )}
              </button>
            );
          })}
          <button
            type="button"
            disabled={isExportingStudioHtml}
            onClick={handleExportStudioHtml}
            title="下載 SpriteForge Studio 單檔 HTML"
            className="flex items-center gap-1 py-3.5 text-xs sm:text-sm font-medium text-emerald-400 hover:text-emerald-300 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            {isExportingStudioHtml ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileCode2 className="w-3.5 h-3.5" />
            )}
            {isExportingStudioHtml ? '打包中...' : '匯出工具網頁'}
          </button>
        </nav>

        {/* Zone 3: Bound Game Action Quick-Save + Export */}
        <div className="flex items-center gap-2 shrink-0">
          {activeGameTarget && mode !== 'game-assets' && mode !== 'size-calibrator' && (
            <div className="flex items-center rounded-md border border-emerald-500/50 bg-emerald-600/20 overflow-hidden">
              <button
                type="button"
                disabled={frames.length === 0 || isSavingGameLocal}
                onClick={handleSaveBackToBoundGameAction}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-600/35 disabled:opacity-50 transition-colors whitespace-nowrap"
                title="將目前精修後的影格以 256×256 標準格寫入本機遊戲（立即生效）"
              >
                {isSavingGameLocal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5 text-emerald-400" />
                )}
                存回「{activeGameTarget.actionLabel}」
              </button>
              <button
                type="button"
                onClick={() => setActiveGameTarget(null)}
                className="px-1.5 py-1.5 text-emerald-300 hover:text-white hover:bg-emerald-600/35 border-l border-emerald-500/30"
                title="解除綁定角色動作"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={frames.length === 0}
            onClick={() => setIsExportOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#222834] disabled:text-[#667085] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            匯出 PNG / JSON
          </button>
        </div>
      </header>

      {/* Main Studio Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Rail (visible in Sheet & Align editing modes) */}
        {(mode === 'sheet' || mode === 'align') && (
          <LeftToolRail
            config={config}
            sliceSettings={sliceSettings}
            hasSourceSheet={Boolean(sourceSheetUrl)}
            sourceSheetUrl={sourceSheetUrl}
            sourceSheetInfo={sourceSheetInfo}
            detectedSliceOverlay={detectedSliceOverlay}
            isSlicing={isSlicing}
            onUploadSpriteSheet={handleUploadSpriteSheet}
            onUploadMultipleFrames={handleUploadMultipleFrames}
            onLoadSample={handleLoadSample}
            onUpdateSliceSettings={(patch) =>
              setSliceSettings((prev) => ({ ...prev, ...patch }))
            }
            onRunSlice={() => {
              if (sourceSheetUrl) executeSlice(sourceSheetUrl, sliceSettings);
            }}
            onUpdateConfig={handleUpdateConfig}
            onSwitchToAiGenerate={() => setMode('ai-generate')}
            onSwitchToMediaImport={() => setMode('media-import')}
          />
        )}

        {/* Center Interactive Viewport + Bottom Timeline */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <main className="flex-1 min-h-0 overflow-hidden relative">
            {mode === 'game-assets' && (
              <GameAssetStudioView
                frames={frames}
                config={config}
                particleConfig={particleConfig}
                githubToken={githubToken}
                onChangeGithubToken={setGithubToken}
                onOpenActionInSheetEditor={handleOpenActionInSheetEditor}
                onSendTurnaroundToAi={(preset) => {
                  setAiReferencePreset(preset);
                  setMode('ai-generate');
                }}
                onOpenSizeCalibrator={(cid) => {
                  setSelectedGameCharId(cid);
                  setMode('size-calibrator');
                }}
                initialCharId={selectedGameCharId}
                onSelectCharId={setSelectedGameCharId}
                onNotify={showToast}
                refreshSignal={gameStudioRefreshSignal}
              />
            )}

            {mode === 'size-calibrator' && (
              <CharacterSizeCalibratorView
                initialCharId={selectedGameCharId}
                githubToken={githubToken}
                onChangeGithubToken={setGithubToken}
                onSelectCharId={setSelectedGameCharId}
                onNotify={showToast}
                onSavedToGame={() => setGameStudioRefreshSignal((n) => n + 1)}
                refreshSignal={gameStudioRefreshSignal}
              />
            )}

            {mode === 'sheet' && (
              <SpriteSheetCanvas
                frames={frames}
                selectedFrameId={selectedFrameId}
                config={config}
                particleConfig={particleConfig}
                activeCloudTarget={activeCloudTarget}
                isSavingCloud={isSavingCloud}
                onSelectFrame={setSelectedFrameId}
                onUpdateFrame={handleUpdateFrame}
                onUpdateConfig={handleUpdateConfig}
                onAutoPack={handleAutoPack}
                onRecenterAllFrames={handleRecenterAllFrames}
                onResetSelectedFrame={handleResetSelectedFrame}
                onResetAllFrames={handleResetAllFrames}
                onSaveOverwriteCloud={handleSaveOverwriteCloud}
              />
            )}

            {mode === 'align' && (
              <FrameAlignView
                frames={frames}
                selectedFrameId={selectedFrameId}
                config={config}
                particleConfig={particleConfig}
                activeCloudTarget={activeCloudTarget}
                isSavingCloud={isSavingCloud}
                onUpdateFrame={handleUpdateFrame}
                onApplyOffsetToAll={handleApplyOffsetToAll}
                onAlignAllBottomCenter={handleAlignAllBottomCenter}
                onResetSelectedFrame={handleResetSelectedFrame}
                onResetAllFrames={handleResetAllFrames}
                onSaveOverwriteCloud={handleSaveOverwriteCloud}
              />
            )}

            {mode === 'media-import' && (
              <MediaImportView onApplySpriteSheet={handleApplyMediaImport} />
            )}

            {mode === 'ai-generate' && (
              <AiGeneratorView
                initialReference={aiReferencePreset}
                onApplyGeneratedSheet={handleApplyGeneratedSheet}
              />
            )}

            {mode === 'ai-expand' && (
              <AiExpandView
                frames={frames}
                config={config}
                fps={fps}
                onApplyExpandedFrames={handleApplyExpandedFrames}
              />
            )}

            {mode === 'cloud-repo' && (
              <CloudRepoView
                frames={frames}
                config={config}
                particleConfig={particleConfig}
                detectedSliceOverlay={detectedSliceOverlay}
                fps={fps}
                githubToken={githubToken}
                onChangeGithubToken={setGithubToken}
                onImportCloudImageToSheet={handleImportCloudImageToSheet}
                onSwitchToSheet={() => setMode('sheet')}
                onNotify={showToast}
              />
            )}

            {mode === 'schoolfight' && (
              <SchoolFightGameView
                frames={frames}
                config={config}
                particleConfig={particleConfig}
                githubToken={githubToken}
                onChangeGithubToken={setGithubToken}
                onImportCloudImageToSheet={handleImportCloudImageToSheet}
                onNotify={showToast}
              />
            )}

            {/* Non-blocking studio toast notification */}
            {toastMsg && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-md bg-[#1B2230] border border-blue-500/40 text-xs text-[#E8ECF2] shadow-xl pointer-events-none whitespace-nowrap">
                {toastMsg}
              </div>
            )}
          </main>

          {/* Bottom Timeline Filmstrip (hidden in full-viewport modes) */}
          {!isFullViewportMode && (
            <TimelineBar
              frames={frames}
              selectedFrameId={selectedFrameId}
              pixelated={config.smoothing === 'pixelated'}
              particleConfig={particleConfig}
              onSelectFrame={setSelectedFrameId}
              onReorderFrames={handleReorderFrames}
              onDuplicateFrame={handleDuplicateFrame}
              onDeleteFrame={handleDeleteFrame}
              onReverseAll={handleReverseAll}
              onAppendPingPong={handleAppendPingPong}
              onUpdateParticleConfig={handleUpdateParticleConfig}
              onToggleFrameParticle={handleToggleFrameParticle}
              onSetAllFramesParticle={handleSetAllFramesParticle}
              onApplyParticleOnlySelected={handleApplyParticleOnlySelected}
            />
          )}
        </div>

        {/* Right Live Animation Preview & Frame Inspector (hidden in full-viewport modes) */}
        {!isFullViewportMode && (
          <AnimationPreviewPanel
            frames={frames}
            selectedFrameId={selectedFrameId}
            config={config}
            particleConfig={particleConfig}
            fps={fps}
            onChangeFps={setFps}
            onSelectFrame={setSelectedFrameId}
            onUpdateFrame={handleUpdateFrame}
            onMoveFrameToPosition={handleReorderFrames}
            onDuplicateFrame={handleDuplicateFrame}
            onDeleteFrame={handleDeleteFrame}
            onResetSelectedFrame={handleResetSelectedFrame}
          />
        )}
      </div>

      {/* Export Modal */}
      <ExportModal
        isOpen={isExportOpen}
        frames={frames}
        config={config}
        particleConfig={particleConfig}
        fps={fps}
        onClose={() => setIsExportOpen(false)}
        onUpdateConfig={handleUpdateConfig}
      />
    </div>
  );
}
