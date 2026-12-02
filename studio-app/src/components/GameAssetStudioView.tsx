import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Download,
  FolderArchive,
  Image as ImageIcon,
  Keyboard,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Ruler,
  Scissors,
  Search,
  Shield,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type {
  BgRemovalMode,
  CloudFileTarget,
  GameActionTarget,
  ParticleLayerConfig,
  SheetConfig,
  SliceSettings,
  SpriteFrame,
} from '../types/sprite';
import {
  fileToDataUrl,
  loadImage,
  renderExportSheetCanvas,
  triggerDownload,
} from '../utils/imageProcessing';
import { githubGetContents, githubPutFile } from '../utils/githubClient';
import {
  type ActionFxConfig,
  type ActionTriggerType,
  BASE_ENEMY_STATS,
  type CharacterRole,
  clearActionBaseAndCalibration,
  type CombatParams,
  CORE_HERO_DEFAULT_KEYS,
  type CustomSheetRecord,
  dataUrlToWebpDataUrl,
  exportAllGameAssetsZip,
  formatKeyCodeLabel,
  getDefaultCombatParams,
  isCombatParamsModified,
  isInternalSpriteRecordKey,
  type KnockbackMode,
  loadCloudSyncCfg,
  loadMergedCatalog,
  loadStudioStorage,
  LocalSpriteDB,
  normalizeImageToGameSheet,
  pushSheetAndManifestToCloud,
  resolveAssetUrl,
  saveCalibratorTransforms,
  saveCloudSyncCfg,
  saveStudioStorage,
  type StudioActionItem,
  type StudioBackgroundItem,
  type StudioCharacter,
  type StudioStorageData,
  type StudioSupplyItem,
  type SuperArmorMode,
  syncManifestToCloud,
  TRIGGER_LABELS,
  validateTriggerCondition,
  type WallSlamMode,
} from '../utils/schoolfightBridge';
import type { AiReferencePreset } from './AiGeneratorView';

// ============================================================================
// Lightweight 60fps Animated Sprite Action Preview Subcomponent
// ============================================================================
interface ActionPreviewCanvasProps {
  src: string;
  cols: number;
  rows: number;
  frameCount: number;
  fps: number;
}

const ActionPreviewCanvas: React.FC<ActionPreviewCanvasProps> = ({
  src,
  cols,
  rows,
  frameCount,
  fps,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(true);
  const [manualFrame, setManualFrame] = useState(0);
  const [displayFrame, setDisplayFrame] = useState(0);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const safeCols = Math.max(1, cols || 5);
  const safeRows = Math.max(1, rows || 2);
  const totalFrames = Math.max(1, Math.min(safeCols * safeRows, frameCount || safeCols * safeRows));

  useEffect(() => {
    if (!src) {
      setLoadedImg(null);
      return;
    }
    let cancelled = false;
    setLoadFailed(false);
    loadImage(src)
      .then((img) => {
        if (!cancelled) setLoadedImg(img);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedImg(null);
          setLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    if (!loadedImg || !canvasRef.current) return;
    let rafId = 0;
    const startTs = performance.now();

    const draw = (idx: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !loadedImg) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const cw = loadedImg.naturalWidth / safeCols;
      const ch = loadedImg.naturalHeight / safeRows;
      if (cw <= 0 || ch <= 0) return;

      const cIdx = idx % safeCols;
      const rIdx = Math.floor(idx / safeCols);
      const fit = Math.min((canvas.width - 8) / cw, (canvas.height - 8) / ch);
      const dw = cw * fit;
      const dh = ch * fit;
      const dx = (canvas.width - dw) / 2;
      const dy = (canvas.height - dh) / 2;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(loadedImg, cIdx * cw, rIdx * ch, cw, ch, dx, dy, dw, dh);
    };

    if (!playing) {
      const clamped = ((manualFrame % totalFrames) + totalFrames) % totalFrames;
      setDisplayFrame(clamped);
      draw(clamped);
      return;
    }

    let lastShown = -1;
    const tick = (now: number) => {
      const elapsed = (now - startTs) / 1000;
      const idx = Math.floor(elapsed * Math.max(1, fps || 12)) % totalFrames;
      if (idx !== lastShown) {
        lastShown = idx;
        setDisplayFrame(idx);
        draw(idx);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [loadedImg, playing, manualFrame, safeCols, safeRows, totalFrames, fps]);

  return (
    <div className="flex items-center gap-2 shrink-0">
      <div className="w-[88px] h-[88px] rounded border border-[#283040] bg-checkerboard-sm flex items-center justify-center overflow-hidden relative shrink-0">
        {loadFailed ? (
          <span className="text-[10px] text-[#667085] px-1 text-center">尚無圖表</span>
        ) : (
          <canvas ref={canvasRef} width={96} height={96} className="w-[88px] h-[88px] block" />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-mono-num text-[#94A0B4] whitespace-nowrap">
          F {displayFrame + 1}/{totalFrames}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (playing) setManualFrame(displayFrame);
              setPlaying((p) => !p);
            }}
            className="p-1 rounded bg-[#1B212D] hover:bg-[#262F40] border border-[#2D3648] text-[#D2D8E2]"
            title={playing ? '暫停預覽' : '播放預覽'}
          >
            {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setManualFrame((f) => ((playing ? displayFrame : f) - 1 + totalFrames) % totalFrames);
            }}
            className="p-1 rounded bg-[#1B212D] hover:bg-[#262F40] border border-[#2D3648] text-[#D2D8E2]"
            title="上一幀"
          >
            <SkipBack className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setManualFrame((f) => ((playing ? displayFrame : f) + 1) % totalFrames);
            }}
            className="p-1 rounded bg-[#1B212D] hover:bg-[#262F40] border border-[#2D3648] text-[#D2D8E2]"
            title="下一幀"
          >
            <SkipForward className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Live Scale & Super-Armor Preview Canvas Subcomponent
// ============================================================================
const ScaleInspectorCanvas: React.FC<{
  src: string;
  cols: number;
  rows: number;
  params: CombatParams;
  tintRgb?: [number, number, number] | null;
}> = ({ src, cols, rows, params, tintRgb }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    loadImage(src)
      .then((loaded) => {
        if (!cancelled) setImg(loaded);
      })
      .catch(() => {
        if (!cancelled) setImg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let rafId = 0;
    const startTs = performance.now();
    const safeCols = Math.max(1, cols || 5);
    const safeRows = Math.max(1, rows || 2);
    const total = safeCols * safeRows;

    const tick = (now: number) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Ground baseline & 1.00x hero reference line
      const floorY = h - 18;
      const refHeroH = 76;
      const refTopY = floorY - refHeroH;

      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(12, floorY);
      ctx.lineTo(w - 12, floorY);
      ctx.stroke();

      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.beginPath();
      ctx.moveTo(14, refTopY);
      ctx.lineTo(w - 14, refTopY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(125, 211, 252, 0.75)';
      ctx.font = '10px monospace';
      ctx.fillText('1.0x 基準', 14, refTopY - 4);

      // Super armor aura ring
      if (params.superArmor !== 'none') {
        const pulse = 0.65 + 0.35 * Math.sin(now * 0.006);
        ctx.strokeStyle =
          params.superArmor === 'always'
            ? `rgba(250, 204, 21, ${pulse})`
            : params.superArmor === 'hits'
              ? `rgba(56, 189, 248, ${pulse})`
              : `rgba(248, 113, 113, ${pulse})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(
          w / 2,
          floorY - Math.min(54, 36 * params.scale),
          Math.min(78, 34 * params.scale),
          Math.min(64, 42 * params.scale),
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }

      if (img) {
        const idx = Math.floor(((now - startTs) / 1000) * 10) % total;
        const cw = img.naturalWidth / safeCols;
        const ch = img.naturalHeight / safeRows;
        const cIdx = idx % safeCols;
        const rIdx = Math.floor(idx / safeCols);
        const baseFit = (refHeroH / Math.max(1, ch)) * 1.28 * params.scale;
        const dw = Math.min(w - 8, cw * baseFit);
        const dh = Math.min(h - 10, ch * baseFit);
        const dx = (w - dw) / 2;
        const dy = floorY - dh + dh * 0.09;

        ctx.drawImage(img, cIdx * cw, rIdx * ch, cw, ch, dx, dy, dw, dh);
        if (tintRgb) {
          ctx.fillStyle = `rgba(${tintRgb[0]}, ${tintRgb[1]}, ${tintRgb[2]}, 0.16)`;
          ctx.fillRect(dx, dy, dw, dh);
        }
      }
      ctx.restore();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [img, cols, rows, params.scale, params.superArmor, tintRgb]);

  return (
    <canvas
      ref={canvasRef}
      width={192}
      height={148}
      className="w-[192px] h-[148px] rounded border border-[#283040] bg-[#0B0D11] shrink-0"
    />
  );
};

// ============================================================================
// Main Unified Game Asset, Animation & Combat Studio View
// ============================================================================
type CategoryTab = 'all' | 'hero' | 'boss' | 'monster' | 'custom' | 'backgrounds' | 'items';

interface GameAssetStudioViewProps {
  frames: SpriteFrame[];
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  githubToken: string;
  onChangeGithubToken: (token: string) => void;
  onOpenActionInSheetEditor: (
    dataUrl: string,
    filename: string,
    sliceSpec: SliceSettings,
    cloudTarget: CloudFileTarget,
    target: GameActionTarget
  ) => Promise<void>;
  onSendTurnaroundToAi: (preset: AiReferencePreset) => void;
  onOpenSizeCalibrator?: (charId: string) => void;
  initialCharId?: string;
  onSelectCharId?: (charId: string) => void;
  onNotify: (msg: string) => void;
  refreshSignal?: number;
}

export const GameAssetStudioView: React.FC<GameAssetStudioViewProps> = ({
  frames,
  config,
  particleConfig,
  githubToken,
  onChangeGithubToken,
  onOpenActionInSheetEditor,
  onSendTurnaroundToAi,
  onOpenSizeCalibrator,
  initialCharId,
  onSelectCharId,
  onNotify,
  refreshSignal = 0,
}) => {
  const [storage, setStorage] = useState<StudioStorageData>(() => loadStudioStorage());
  const [idbMap, setIdbMap] = useState<Record<string, CustomSheetRecord>>({});
  const [cloudCfg, setCloudCfg] = useState(() => loadCloudSyncCfg());
  const [showCloudBar, setShowCloudBar] = useState(false);
  const [showCombatPanel, setShowCombatPanel] = useState(true);

  const [category, setCategory] = useState<CategoryTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCharId, setSelectedCharId] = useState<string>(initialCharId || 'kuromi');
  const [variantIdxMap, setVariantIdxMap] = useState<Record<string, number>>({});
  const [expandedFxActionId, setExpandedFxActionId] = useState<string | null>(null);
  const [rebindingTargetId, setRebindingTargetId] = useState<string | null>(null);

  // Upload preprocessing defaults
  const [uploadBgMode, setUploadBgMode] = useState<BgRemovalMode>('auto');
  const [uploadPad256, setUploadPad256] = useState<boolean>(true);

  // Add custom character inline state
  const [showAddChar, setShowAddChar] = useState(false);
  const [newCharId, setNewCharId] = useState('');
  const [newCharName, setNewCharName] = useState('');

  // Add custom action state
  const [newActLabel, setNewActLabel] = useState('');
  const [newActCols, setNewActCols] = useState(5);
  const [newActRows, setNewActRows] = useState(2);
  const [newActFps, setNewActFps] = useState(14);
  const [newActTrigger, setNewActTrigger] = useState<ActionTriggerType>('on_attack');
  const [newActKey, setNewActKey] = useState<string | null>(null);

  // Add custom background / item state
  const [newBgId, setNewBgId] = useState('');
  const [newBgName, setNewBgName] = useState('');
  const [newBgStage, setNewBgStage] = useState(1);
  const [newItemId, setNewItemId] = useState('');
  const [newItemName, setNewItemName] = useState('');
  const [newItemEffect, setNewItemEffect] = useState<StudioSupplyItem['effect']>('heal');
  const [newItemValue, setNewItemValue] = useState(30);

  // Async busy states
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState<number>(() => Date.now());

  useEffect(() => {
    if (initialCharId && initialCharId !== selectedCharId) {
      setSelectedCharId(initialCharId);
    }
  }, [initialCharId]);

  // Sync IndexedDB & storage on mount or external refresh
  const reloadLocalData = useCallback(async () => {
    const [latestIdb, latestStorage] = await Promise.all([
      LocalSpriteDB.getAllSheets(),
      Promise.resolve(loadStudioStorage()),
    ]);
    setIdbMap(latestIdb);
    setStorage(latestStorage);
  }, []);

  useEffect(() => {
    reloadLocalData();
  }, [reloadLocalData, refreshSignal]);

  // Keep githubToken prop & cloudCfg.token synchronized
  useEffect(() => {
    if (githubToken && githubToken !== cloudCfg.token) {
      setCloudCfg((prev) => ({ ...prev, token: githubToken }));
    }
  }, [githubToken, cloudCfg.token]);

  const { characters, backgrounds, items } = useMemo(
    () => loadMergedCatalog(storage, idbMap),
    [storage, idbMap]
  );

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return characters.filter((c) => {
      if (category === 'hero' && c.role !== 'hero') return false;
      if (category === 'boss' && c.role !== 'boss') return false;
      if (category === 'monster' && c.role !== 'monster') return false;
      if (category === 'custom' && c.role !== 'custom') return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.enemyKey && c.enemyKey.toLowerCase().includes(q))
      );
    });
  }, [characters, category, searchQuery]);

  const activeChar = useMemo(
    () => characters.find((c) => c.id === selectedCharId) || filteredCharacters[0] || characters[0],
    [characters, filteredCharacters, selectedCharId]
  );

  const activeCombatParams = useMemo(() => {
    if (!activeChar) return getDefaultCombatParams({ id: 'kuromi', role: 'hero' });
    return {
      ...getDefaultCombatParams(activeChar),
      ...(storage.combatParams[activeChar.id] || {}),
    };
  }, [activeChar, storage.combatParams]);

  const totalActionsCount = useMemo(
    () => characters.reduce((sum, c) => sum + c.actions.length, 0),
    [characters]
  );
  const customOverrideCount = useMemo(() => {
    const sheetOverrides = Object.keys(idbMap).filter((k) => !isInternalSpriteRecordKey(k)).length;
    const paramOverrides = characters.filter((c) =>
      isCombatParamsModified(c, storage.combatParams[c.id])
    ).length;
    return sheetOverrides + paramOverrides;
  }, [idbMap, characters, storage.combatParams]);

  // Persist storage helper
  const commitStorage = useCallback((next: StudioStorageData) => {
    setStorage(next);
    saveStudioStorage(next);
  }, []);

  // Update Combat Params for active character
  const handlePatchCombatParams = useCallback(
    (patch: Partial<CombatParams>) => {
      if (!activeChar) return;
      const merged: CombatParams = { ...activeCombatParams, ...patch };
      const nextCombat = { ...storage.combatParams };
      if (isCombatParamsModified(activeChar, merged)) {
        nextCombat[activeChar.id] = merged;
      } else {
        delete nextCombat[activeChar.id];
      }
      commitStorage({ ...storage, combatParams: nextCombat });
    },
    [activeChar, activeCombatParams, storage, commitStorage]
  );

  const handleResetCharCombatParams = useCallback(() => {
    if (!activeChar) return;
    const nextCombat = { ...storage.combatParams };
    delete nextCombat[activeChar.id];
    commitStorage({ ...storage, combatParams: nextCombat });
    onNotify(`已重置「${activeChar.name}」的戰鬥參數為預設值`);
  }, [activeChar, storage, commitStorage, onNotify]);

  // Update Action Metadata (cols, rows, frameCount, fps, loop, trigger, condition, fx)
  const handleUpdateActionMeta = useCallback(
    async (
      char: StudioCharacter,
      action: StudioActionItem,
      patch: Partial<StudioActionItem>
    ) => {
      const updatedActions = char.actions.map((a) =>
        a.id === action.id ? { ...a, ...patch } : a
      );

      const nextOverrides = {
        ...storage.allOverrides,
        [char.id]: updatedActions.map((a) => ({
          id: a.id,
          label: a.label,
          fps: a.fps,
          key: a.key ?? null,
          cols: a.cols,
          rows: a.rows,
          frameCount: a.frameCount,
          custom: Boolean(a.custom),
          sheetKey: a.sheetKey,
          loop: a.loop,
          trigger: a.trigger,
          condition: a.condition,
        })),
      };

      const nextExtraChars = (storage.extraChars || []).map((ec) =>
        ec.id === char.id ? { ...ec, actions: updatedActions } : ec
      );

      commitStorage({
        ...storage,
        allOverrides: nextOverrides,
        extraChars: nextExtraChars,
      });

      // Also sync into IndexedDB record if this sheet already has a local override
      const existingRec = idbMap[action.sheetKey];
      if (existingRec) {
        const nextRec: CustomSheetRecord = {
          ...existingRec,
          cols: patch.cols ?? existingRec.cols,
          rows: patch.rows ?? existingRec.rows,
          frameCount: patch.frameCount ?? existingRec.frameCount,
          fps: patch.fps ?? existingRec.fps,
          loop: patch.loop ?? existingRec.loop,
          trigger: patch.trigger ?? existingRec.trigger,
          condition: patch.condition ?? existingRec.condition,
          fx: patch.fx ?? existingRec.fx,
          updatedAt: Date.now(),
        };
        await LocalSpriteDB.putSheet(nextRec);
        setIdbMap((prev) => ({ ...prev, [action.sheetKey]: nextRec }));
      }
    },
    [storage, idbMap, commitStorage]
  );

  // Listen for keyboard key press when rebinding a custom/new action inside Studio
  useEffect(() => {
    if (!rebindingTargetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setRebindingTargetId(null);
        return;
      }
      if (rebindingTargetId === '__new__') {
        setNewActKey(e.code);
        setRebindingTargetId(null);
        return;
      }
      if (activeChar) {
        const targetAct = activeChar.actions.find((a) => a.id === rebindingTargetId);
        if (targetAct) {
          handleUpdateActionMeta(activeChar, targetAct, { key: e.code });
          onNotify(
            `⌨ 已將「${activeChar.name} · ${targetAct.label}」綁定至按鍵 ${formatKeyCodeLabel(e.code)}（遊戲內按鍵設定同步生效）`
          );
        }
      }
      setRebindingTargetId(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [rebindingTargetId, activeChar, handleUpdateActionMeta, onNotify]);

  // Direct Upload PNG/WebP into an Action Slot
  const handleUploadActionSheet = useCallback(
    async (char: StudioCharacter, action: StudioActionItem, file: File) => {
      setBusyKey(action.sheetKey);
      try {
        const rawUrl = await fileToDataUrl(file);
        const normalizedUrl = await normalizeImageToGameSheet(rawUrl, {
          cols: action.cols,
          rows: action.rows,
          frameCount: action.frameCount,
          bgRemoval: uploadBgMode,
          tolerance: 44,
          padTo256: uploadPad256,
        });

        await clearActionBaseAndCalibration(action.sheetKey);

        const rec: CustomSheetRecord = {
          sheetKey: action.sheetKey,
          actionId: action.id,
          dataUrl: normalizedUrl,
          cols: action.cols,
          rows: action.rows,
          frameCount: action.frameCount,
          fps: action.fps,
          anchorX: 128,
          anchorY: 228,
          loop: action.loop,
          trigger: action.trigger,
          condition: action.condition,
          fx: action.fx,
          updatedAt: Date.now(),
        };
        await LocalSpriteDB.putSheet(rec);
        setIdbMap((prev) => {
          const next = { ...prev, [action.sheetKey]: rec };
          delete next[`raw_base:${action.sheetKey}`];
          return next;
        });
        await handleUpdateActionMeta(char, action, {});
        setCacheBust(Date.now());
        onNotify(`已儲存「${char.name} · ${action.label}」至本機遊戲（重新整理或切回遊戲立即生效！）`);

        if (cloudCfg.autoUpload && cloudCfg.token.trim()) {
          await pushSheetAndManifestToCloud({
            repoFull: cloudCfg.repo,
            branch: cloudCfg.branch,
            token: cloudCfg.token,
            sheetKey: action.sheetKey,
            targetFilePath: action.file,
            pngOrWebpDataUrl: normalizedUrl,
            cols: action.cols,
            rows: action.rows,
            frameCount: action.frameCount,
            characters,
            storage,
          });
          onNotify(`已同步自動覆寫雲端：${action.file}`);
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '圖片處理或儲存失敗');
      } finally {
        setBusyKey(null);
      }
    },
    [uploadBgMode, uploadPad256, handleUpdateActionMeta, cloudCfg, characters, storage, onNotify]
  );

  // Apply current SpriteForge Workspace Frames directly into this Action Slot
  const handleApplyWorkspaceFramesToAction = useCallback(
    async (char: StudioCharacter, action: StudioActionItem) => {
      if (frames.length === 0) {
        onNotify('目前「Sprite Sheet 排版」工作區沒有影格可套用');
        return;
      }
      setBusyKey(action.sheetKey);
      try {
        const cols = config.columns || action.cols || 5;
        const rows = Math.max(1, Math.ceil(frames.filter((f) => f.visible).length / cols));
        const frameCount = Math.max(1, frames.filter((f) => f.visible).length);
        const exportCfg: SheetConfig = {
          ...config,
          cellWidth: 256,
          cellHeight: 256,
          columns: cols,
          padding: 0,
          background: 'transparent',
        };
        // Re-pack temporary frames cleanly into 256x256 grid cells preserving relative offsets
        const scaleRatioX = 256 / Math.max(1, config.cellWidth);
        const scaleRatioY = 256 / Math.max(1, config.cellHeight);
        const scaledFrames: SpriteFrame[] = frames
          .filter((f) => f.visible)
          .map((f, i) => ({
            ...f,
            sheetX: (i % cols) * 256,
            sheetY: Math.floor(i / cols) * 256,
            offsetX: Math.round(f.offsetX * scaleRatioX),
            offsetY: Math.round(f.offsetY * scaleRatioY),
            scale: f.scale * Math.min(scaleRatioX, scaleRatioY),
          }));

        const { canvas } = await renderExportSheetCanvas(scaledFrames, exportCfg, particleConfig);
        const dataUrl = canvas.toDataURL('image/png');

        await clearActionBaseAndCalibration(action.sheetKey);

        const rec: CustomSheetRecord = {
          sheetKey: action.sheetKey,
          actionId: action.id,
          dataUrl,
          cols,
          rows,
          frameCount,
          fps: action.fps,
          anchorX: 128,
          anchorY: 228,
          loop: action.loop,
          trigger: action.trigger,
          condition: action.condition,
          fx: action.fx,
          updatedAt: Date.now(),
        };
        await LocalSpriteDB.putSheet(rec);
        setIdbMap((prev) => {
          const next = { ...prev, [action.sheetKey]: rec };
          delete next[`raw_base:${action.sheetKey}`];
          return next;
        });
        await handleUpdateActionMeta(char, action, { cols, rows, frameCount });
        setCacheBust(Date.now());
        onNotify(
          `⚡ 已將工坊 ${frameCount} 幀 (${cols}×${rows}) 套用至「${char.name} · ${action.label}」本機遊戲！`
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '套用工坊作品失敗');
      } finally {
        setBusyKey(null);
      }
    },
    [frames, config, particleConfig, handleUpdateActionMeta, onNotify]
  );

  // Load an Action's Sheet into SpriteForge Main 'sheet' Workspace for Frame-Level Editing
  const handleEditActionInStudio = useCallback(
    async (char: StudioCharacter, action: StudioActionItem) => {
      setBusyKey(action.sheetKey);
      try {
        const localRec = idbMap[action.sheetKey];
        let dataUrl = localRec?.dataUrl || '';
        if (!dataUrl) {
          const url = resolveAssetUrl(action.file, Date.now());
          const res = await fetch(url);
          if (!res.ok) throw new Error(`找不到圖檔：${action.file}`);
          const blob = await res.blob();
          dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error('讀取圖表失敗'));
            reader.readAsDataURL(blob);
          });
        }

        const [owner, repo] = (cloudCfg.repo || 'snell0804/SchoolFight-TV').split('/');
        let sha = '';
        if (cloudCfg.token.trim() && owner && repo) {
          try {
            const meta = await githubGetContents({
              owner,
              repo,
              branch: cloudCfg.branch,
              path: action.file,
              token: cloudCfg.token.trim(),
            });
            if (meta.kind === 'file') sha = meta.file.sha;
          } catch {
            // optional sha
          }
        }

        const sliceSpec: SliceSettings = {
          mode: 'grid',
          cols: action.cols,
          rows: action.rows,
          margin: 0,
          spacing: 0,
          bgRemoval: 'none',
          tolerance: 42,
          minBlobSize: 16,
          alignMode: 'none',
        };

        const fileName = action.file.split('/').pop() || `${action.sheetKey}_sheet.webp`;
        await onOpenActionInSheetEditor(
          dataUrl,
          fileName,
          sliceSpec,
          {
            owner: owner || 'snell0804',
            repo: repo || 'SchoolFight-TV',
            branch: cloudCfg.branch || 'main',
            path: action.file,
            sha,
          },
          {
            charId: char.id,
            charName: char.name,
            actionId: action.id,
            actionLabel: action.label,
            sheetKey: action.sheetKey,
            file: action.file,
            cols: action.cols,
            rows: action.rows,
            fps: action.fps,
          }
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '載入動作至排版工坊失敗');
      } finally {
        setBusyKey(null);
      }
    },
    [idbMap, cloudCfg, onOpenActionInSheetEditor, onNotify]
  );

  // Push Single Action Sheet + Manifest to GitHub
  const handlePushActionToCloud = useCallback(
    async (char: StudioCharacter, action: StudioActionItem) => {
      setBusyKey(`cloud:${action.sheetKey}`);
      try {
        let dataUrl = idbMap[action.sheetKey]?.dataUrl || '';
        if (!dataUrl) {
          const res = await fetch(resolveAssetUrl(action.file, Date.now()));
          if (!res.ok) throw new Error(`無法讀取圖表 ${action.file}`);
          const blob = await res.blob();
          dataUrl = await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(new Error('轉換失敗'));
            r.readAsDataURL(blob);
          });
        }

        await pushSheetAndManifestToCloud({
          repoFull: cloudCfg.repo,
          branch: cloudCfg.branch,
          token: cloudCfg.token,
          sheetKey: action.sheetKey,
          targetFilePath: action.file,
          pngOrWebpDataUrl: dataUrl,
          cols: action.cols,
          rows: action.rows,
          frameCount: action.frameCount,
          characters,
          storage,
        });
        onNotify(`☁️ 已推送覆寫雲端：${action.file} 並更新 cloud_manifest.json！`);
      } catch (err) {
        setShowCloudBar(true);
        onNotify(err instanceof Error ? err.message : '推送雲端失敗');
      } finally {
        setBusyKey(null);
      }
    },
    [idbMap, cloudCfg, characters, storage, onNotify]
  );

  // Revert Local Override or Delete Custom Action
  const handleRevertOrDeleteAction = useCallback(
    async (char: StudioCharacter, action: StudioActionItem) => {
      await LocalSpriteDB.deleteSheet(action.sheetKey);
      await clearActionBaseAndCalibration(action.sheetKey);
      setIdbMap((prev) => {
        const next = { ...prev };
        delete next[action.sheetKey];
        delete next[`raw_base:${action.sheetKey}`];
        return next;
      });

      if (action.custom && !action.builtin) {
        const remaining = char.actions.filter((a) => a.id !== action.id);
        const nextOverrides = {
          ...storage.allOverrides,
          [char.id]: remaining.map((a) => ({
            id: a.id,
            label: a.label,
            fps: a.fps,
            key: a.key ?? null,
            cols: a.cols,
            rows: a.rows,
            frameCount: a.frameCount,
            custom: Boolean(a.custom),
            sheetKey: a.sheetKey,
            loop: a.loop,
            trigger: a.trigger,
            condition: a.condition,
          })),
        };
        const nextExtra = (storage.extraChars || []).map((ec) =>
          ec.id === char.id ? { ...ec, actions: remaining } : ec
        );
        commitStorage({ ...storage, allOverrides: nextOverrides, extraChars: nextExtra });
        onNotify(`已刪除自訂動作：${action.label}`);
      } else {
        onNotify(`已還原「${action.label}」為遊戲內建精靈表`);
      }
      setCacheBust(Date.now());
    },
    [storage, commitStorage, onNotify]
  );

  // Add Custom Character
  const handleCreateCustomChar = () => {
    const cleanId =
      newCharId
        .trim()
        .replace(/[^A-Za-z0-9_]/g, '_')
        .replace(/^_+|_+$/g, '') || `custom_char_${Date.now().toString(36)}`;
    if (characters.some((c) => c.id === cleanId)) {
      onNotify(`角色 ID "${cleanId}" 已存在，請換一個 ID`);
      return;
    }
    const name = newCharName.trim() || `👤 自訂角色 (${cleanId})`;
    const defaultActs: StudioActionItem[] = [
      {
        id: `${cleanId}_idle`,
        label: '待機動畫 (Idle)',
        sheetKey: `${cleanId}_idle`,
        file: `assets/${cleanId}_idle_sheet.webp`,
        cols: 5,
        rows: 2,
        frameCount: 10,
        fps: 9,
        loop: true,
        trigger: 'on_idle',
        condition: '',
        priority: 0,
        custom: true,
      },
      {
        id: `${cleanId}_move`,
        label: '移動動畫 (Move)',
        sheetKey: `${cleanId}_move`,
        file: `assets/${cleanId}_move_sheet.webp`,
        cols: 5,
        rows: 2,
        frameCount: 10,
        fps: 13,
        loop: true,
        trigger: 'on_move',
        condition: '',
        priority: 0,
        custom: true,
      },
      {
        id: `${cleanId}_attack`,
        label: '攻擊動畫 (Attack)',
        sheetKey: `${cleanId}_attack`,
        file: `assets/${cleanId}_attack_sheet.webp`,
        cols: 5,
        rows: 2,
        frameCount: 10,
        fps: 16,
        loop: false,
        trigger: 'on_attack',
        condition: '',
        priority: 0,
        custom: true,
      },
      {
        id: `${cleanId}_hurt`,
        label: '受傷硬直 (Hurt)',
        sheetKey: `${cleanId}_hurt`,
        file: `assets/${cleanId}_hurt_sheet.webp`,
        cols: 5,
        rows: 2,
        frameCount: 10,
        fps: 14,
        loop: false,
        trigger: 'on_hurt',
        condition: '',
        priority: 0,
        custom: true,
      },
      {
        id: `${cleanId}_ko`,
        label: '擊倒退場 (KO)',
        sheetKey: `${cleanId}_ko`,
        file: `assets/${cleanId}_ko_sheet.webp`,
        cols: 5,
        rows: 2,
        frameCount: 10,
        fps: 12,
        loop: false,
        trigger: 'on_ko',
        condition: '',
        priority: 0,
        custom: true,
      },
    ];

    const nextExtra = [
      ...(storage.extraChars || []),
      { id: cleanId, name, role: 'custom' as const, actions: defaultActs },
    ];
    commitStorage({ ...storage, extraChars: nextExtra });
    setSelectedCharId(cleanId);
    onSelectCharId?.(cleanId);
    setCategory('all');
    setShowAddChar(false);
    setNewCharId('');
    setNewCharName('');
    onNotify(`已建立自訂角色：${name}`);
  };

  // Add Custom Action to Active Character
  const handleAddCustomAction = () => {
    if (!activeChar) return;
    const label = newActLabel.trim() || `自訂招式 ${activeChar.actions.length + 1}`;
    const aid = `${activeChar.id}_custom_${Date.now().toString(36)}`;
    const cols = Math.max(1, Math.min(32, newActCols || 5));
    const rows = Math.max(1, Math.min(24, newActRows || 2));
    const fpsVal = Math.max(1, Math.min(60, newActFps || 14));

    const newAct: StudioActionItem = {
      id: aid,
      label,
      sheetKey: aid,
      file: `assets/${aid}_sheet.webp`,
      cols,
      rows,
      frameCount: cols * rows,
      fps: fpsVal,
      loop: newActTrigger === 'on_idle' || newActTrigger === 'on_move',
      trigger: newActTrigger,
      condition: '',
      priority: 10,
      key: newActKey ?? null,
      custom: true,
      builtin: false,
    };

    const updated = [...activeChar.actions, newAct];
    const nextOverrides = {
      ...storage.allOverrides,
      [activeChar.id]: updated.map((a) => ({
        id: a.id,
        label: a.label,
        fps: a.fps,
        key: a.key ?? null,
        cols: a.cols,
        rows: a.rows,
        frameCount: a.frameCount,
        custom: Boolean(a.custom),
        sheetKey: a.sheetKey,
        loop: a.loop,
        trigger: a.trigger,
        condition: a.condition,
      })),
    };
    const nextExtra = (storage.extraChars || []).map((ec) =>
      ec.id === activeChar.id ? { ...ec, actions: updated } : ec
    );
    commitStorage({ ...storage, allOverrides: nextOverrides, extraChars: nextExtra });
    setNewActLabel('');
    setNewActKey(null);
    onNotify(
      newAct.key
        ? `已為「${activeChar.name}」新增動作「${label}」並綁定按鍵 ${formatKeyCodeLabel(newAct.key)}！`
        : `已為「${activeChar.name}」新增動作槽位：${label}（可隨時綁定專屬按鍵）`
    );
  };

  // Upload Character Turnaround Sheet
  const handleUploadTurnaround = async (char: StudioCharacter, file: File) => {
    try {
      const dataUrl = await fileToDataUrl(file);
      const rec: CustomSheetRecord = {
        sheetKey: `turnaround:${char.id}`,
        dataUrl,
        cols: 1,
        rows: 1,
        frameCount: 1,
        fps: 1,
        anchorX: 0,
        anchorY: 0,
        updatedAt: Date.now(),
      };
      await LocalSpriteDB.putSheet(rec);
      setIdbMap((prev) => ({ ...prev, [rec.sheetKey]: rec }));
      onNotify(`已更新「${char.name}」的角色三視圖設定稿`);
    } catch {
      onNotify('上傳三視圖失敗');
    }
  };

  // Send Character Turnaround to AI Generator
  const handleSendCharTurnaroundToAi = async (char: StudioCharacter) => {
    try {
      let dataUrl = idbMap[`turnaround:${char.id}`]?.dataUrl || '';
      if (!dataUrl && char.turnaround) {
        const res = await fetch(resolveAssetUrl(char.turnaround, Date.now()));
        if (res.ok) {
          const blob = await res.blob();
          dataUrl = await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(new Error('讀取三視圖失敗'));
            r.readAsDataURL(blob);
          });
        }
      }
      if (!dataUrl) {
        onNotify('此角色尚無三視圖檔案，請先上傳一張設定稿圖片');
        return;
      }
      onSendTurnaroundToAi({
        dataUrl,
        name: `${char.id}_turnaround.webp`,
        prompt: `依據此「${char.name}」角色三視圖設定稿，繪製 5×2（10 幀）側面流暢連續動作動畫，保持 2% 純黑粗外框、頭身比例與服裝配色 100% 一致。`,
      });
    } catch {
      onNotify('載入三視圖至 AI 工坊失敗');
    }
  };

  // Sync All Local Overrides + Combat Params to GitHub Cloud
  const handleSyncAllToCloud = async () => {
    setBusyKey('sync-all-cloud');
    try {
      const customEntries = Object.values(idbMap).filter(
        (rec) => rec && !isInternalSpriteRecordKey(rec.sheetKey)
      );
      for (const rec of customEntries) {
        const targetPath = `assets/${rec.sheetKey}_sheet.webp`;
        await pushSheetAndManifestToCloud({
          repoFull: cloudCfg.repo,
          branch: cloudCfg.branch,
          token: cloudCfg.token,
          sheetKey: rec.sheetKey,
          targetFilePath: targetPath,
          pngOrWebpDataUrl: rec.dataUrl,
          cols: rec.cols,
          rows: rec.rows,
          frameCount: rec.frameCount,
          characters,
          storage,
        });
      }
      await syncManifestToCloud({
        repoFull: cloudCfg.repo,
        branch: cloudCfg.branch,
        token: cloudCfg.token,
        characters,
        storage,
      });
      onNotify(
        `☁️ 已將 ${customEntries.length} 張自訂精靈表與全部角色戰鬥參數同步覆寫至 GitHub 雲端！`
      );
    } catch (err) {
      setShowCloudBar(true);
      onNotify(err instanceof Error ? err.message : '雲端同步失敗');
    } finally {
      setBusyKey(null);
    }
  };

  // Export All Animations & Params ZIP
  const handleExportAllZip = async () => {
    if (zipProgress) return;
    setZipProgress('準備打包...');
    try {
      await exportAllGameAssetsZip(characters, storage, idbMap, (done, total) => {
        setZipProgress(`打包中 ${done}/${total}`);
      });
      onNotify('📦 已完成全角色動畫精靈表與戰鬥參數 ZIP 打包下載！');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ZIP 打包失敗');
    } finally {
      setZipProgress(null);
    }
  };

  // Reset Everything to Factory Defaults
  const handleFactoryResetAll = async () => {
    if (!window.confirm('確定要清除所有本機自訂精靈表、自訂角色與戰鬥參數，恢復出廠預設值嗎？（鍵盤按鍵設定將保留）')) {
      return;
    }
    await LocalSpriteDB.clearAll();
    saveCalibratorTransforms({});
    setIdbMap({});
    // Preserve only user keybindings in allOverrides
    const preservedKeys: StudioStorageData['allOverrides'] = {};
    for (const [cid, list] of Object.entries(storage.allOverrides)) {
      const keyItems = list.filter((o) => o.key && !o.custom);
      if (keyItems.length > 0) preservedKeys[cid] = keyItems;
    }
    commitStorage({
      allOverrides: preservedKeys,
      combatParams: {},
      viewMode: storage.viewMode,
      extraChars: [],
      extraBackgrounds: [],
      extraItems: [],
    });
    setCacheBust(Date.now());
    onNotify('已恢復全部角色動畫與戰鬥參數為出廠預設值');
  };

  // Upload Background / Item Override
  const handleUploadSimpleAsset = async (
    kind: 'bg' | 'item',
    id: string,
    targetRepoPath: string,
    file: File,
    pushCloud = false
  ) => {
    setBusyKey(`${kind}:${id}`);
    try {
      const dataUrl = await fileToDataUrl(file);
      const recKey = `${kind}:${id}`;
      const rec: CustomSheetRecord = {
        sheetKey: recKey,
        dataUrl,
        cols: 1,
        rows: 1,
        frameCount: 1,
        fps: 1,
        anchorX: 0,
        anchorY: 0,
        updatedAt: Date.now(),
      };
      await LocalSpriteDB.putSheet(rec);
      setIdbMap((prev) => ({ ...prev, [recKey]: rec }));

      if (pushCloud) {
        const [owner, repo] = (cloudCfg.repo || 'snell0804/SchoolFight-TV').split('/');
        const webpUrl = targetRepoPath.endsWith('.webp')
          ? await dataUrlToWebpDataUrl(dataUrl, 0.94)
          : dataUrl;
        await githubPutFile({
          owner,
          repo,
          branch: cloudCfg.branch || 'main',
          path: targetRepoPath,
          contentBase64: webpUrl,
          message: `Update ${targetRepoPath} via SpriteForge Studio`,
          token: cloudCfg.token.trim(),
        });
        onNotify(`☁️ 已上傳並覆寫雲端素材：${targetRepoPath}`);
      } else {
        onNotify(`已更新本機素材預覽：${id}`);
      }
      setCacheBust(Date.now());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '素材上傳失敗');
    } finally {
      setBusyKey(null);
    }
  };

  const roleBadgeClass = (role: CharacterRole) => {
    if (role === 'hero') return 'bg-blue-500/20 text-blue-300 border-blue-500/40';
    if (role === 'boss') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    if (role === 'custom') return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  };

  const roleLabel = (role: CharacterRole) => {
    if (role === 'hero') return '主角';
    if (role === 'boss') return 'BOSS';
    if (role === 'custom') return '自訂';
    return '怪物';
  };

  const activeEnemyVariants =
    (activeChar?.enemyKey && BASE_ENEMY_STATS[activeChar.enemyKey]?.variants) || [];
  const activeVarIdx = (activeChar && variantIdxMap[activeChar.id]) || 0;
  const activeTintRgb = activeEnemyVariants[activeVarIdx]?.rgb || null;

  const primaryAction = activeChar?.actions[0];
  const primarySheetSrc = primaryAction
    ? idbMap[primaryAction.sheetKey]?.dataUrl || resolveAssetUrl(primaryAction.file, cacheBust)
    : '';

  return (
    <div className="h-full w-full flex flex-col bg-[#0C0E12] text-[#E8ECF2] overflow-hidden">
      {/* Top Sub-Header: Summary + Cloud Sync Toggle + ZIP Export + Factory Reset */}
      <div className="px-5 py-2.5 border-b border-[#242935] bg-[#13161D] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Layers className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="text-xs font-semibold text-white whitespace-nowrap">
            遊戲角色動畫 · 戰鬥參數 · 關卡素材總控台
          </span>
          <span className="text-[11px] font-mono-num text-[#8D96A5] truncate">
            {characters.length} 角色 · {totalActionsCount} 組動作 · 本機已自訂 {customOverrideCount} 項
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowCloudBar((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded border flex items-center gap-1.5 transition-colors ${
              showCloudBar
                ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                : 'bg-[#1A1F2B] hover:bg-[#242B3B] border-[#2D3648] text-[#D2D8E2]'
            }`}
          >
            <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
            雲端覆寫設定
          </button>

          <button
            type="button"
            disabled={Boolean(zipProgress)}
            onClick={handleExportAllZip}
            className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1A1F2B] hover:bg-[#242B3B] border border-[#2D3648] text-[#D2D8E2] hover:text-white flex items-center gap-1.5 transition-colors"
          >
            {zipProgress ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                {zipProgress}
              </>
            ) : (
              <>
                <FolderArchive className="w-3.5 h-3.5 text-emerald-400" />
                一鍵匯出全部動畫 (.zip)
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleFactoryResetAll}
            className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1A1F2B] hover:bg-red-500/15 border border-[#2D3648] hover:border-red-500/40 text-[#94A0B4] hover:text-red-200 flex items-center gap-1 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            全部恢復預設
          </button>
        </div>
      </div>

      {/* Collapsible GitHub Cloud Sync Bar */}
      {showCloudBar && (
        <div className="px-5 py-3 border-b border-[#252C3B] bg-[#10141C] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-[#94A0B4]">
              <span>Repo</span>
              <input
                type="text"
                value={cloudCfg.repo}
                onChange={(e) => {
                  const next = saveCloudSyncCfg({ repo: e.target.value });
                  setCloudCfg(next);
                }}
                className="w-44 px-2 py-1 text-xs font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-[#94A0B4]">
              <span>Branch</span>
              <input
                type="text"
                value={cloudCfg.branch}
                onChange={(e) => {
                  const next = saveCloudSyncCfg({ branch: e.target.value });
                  setCloudCfg(next);
                }}
                className="w-20 px-2 py-1 text-xs font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-[#94A0B4]">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              <span>GitHub Token</span>
              <input
                type="password"
                value={cloudCfg.token}
                onChange={(e) => {
                  const val = e.target.value;
                  const next = saveCloudSyncCfg({ token: val });
                  setCloudCfg(next);
                  onChangeGithubToken(val);
                }}
                placeholder="ghp_...（僅存本機瀏覽器）"
                className="w-52 px-2 py-1 text-xs font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white placeholder:text-[#5B6475]"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-[#C6CDD9] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cloudCfg.autoUpload}
                onChange={(e) => {
                  const next = saveCloudSyncCfg({ autoUpload: e.target.checked });
                  setCloudCfg(next);
                }}
                className="rounded border-[#343C4D] bg-[#0B0D11]"
              />
              上傳圖片時自動覆寫雲端
            </label>
          </div>

          <button
            type="button"
            disabled={busyKey === 'sync-all-cloud'}
            onClick={handleSyncAllToCloud}
            className="px-3 py-1.5 text-xs font-medium rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white flex items-center gap-1.5 transition-colors"
          >
            {busyKey === 'sync-all-cloud' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5" />
            )}
            一鍵同步全部修改至 GitHub 雲端
          </button>
        </div>
      )}

      {/* Main Split Workspace: Left Roster Sidebar + Right Inspector & Action Table */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Sidebar */}
        <aside className="w-[280px] shrink-0 border-r border-[#242935] bg-[#14171D] flex flex-col min-h-0">
          <div className="p-3 border-b border-[#222733] space-y-2.5 shrink-0">
            {/* Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#737D8F] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜尋角色、怪物或 ID..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0E1015] border border-[#2A3140] rounded-md text-white placeholder:text-[#5F697B] focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Category Tabs */}
            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'hero', label: '主角' },
                  { id: 'boss', label: 'BOSS' },
                  { id: 'monster', label: '怪物' },
                  { id: 'custom', label: '自訂' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`py-1 text-[11px] font-medium rounded border transition-colors ${
                    category === tab.id
                      ? 'bg-blue-600/25 border-blue-500 text-white'
                      : 'bg-[#0F1115] border-[#252B37] text-[#8D96A5] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Backgrounds & Items Quick Tabs */}
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setCategory('backgrounds')}
                className={`py-1.5 px-2 text-xs font-medium rounded border transition-colors ${
                  category === 'backgrounds'
                    ? 'bg-emerald-600/25 border-emerald-500 text-emerald-100'
                    : 'bg-[#10131A] border-[#262D3B] text-[#B8C2D4] hover:text-white'
                }`}
              >
                🏞️ 關卡背景 ({backgrounds.length})
              </button>
              <button
                type="button"
                onClick={() => setCategory('items')}
                className={`py-1.5 px-2 text-xs font-medium rounded border transition-colors ${
                  category === 'items'
                    ? 'bg-amber-600/25 border-amber-500 text-amber-100'
                    : 'bg-[#10131A] border-[#262D3B] text-[#B8C2D4] hover:text-white'
                }`}
              >
                🍱 補給道具 ({items.length})
              </button>
            </div>
          </div>

          {/* Scrollable Character Roster */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredCharacters.map((ch) => {
              const isSelected =
                category !== 'backgrounds' &&
                category !== 'items' &&
                activeChar?.id === ch.id;
              const cp = {
                ...getDefaultCombatParams(ch),
                ...(storage.combatParams[ch.id] || {}),
              };
              const hasLocalSheet = ch.actions.some((a) => Boolean(idbMap[a.sheetKey]));
              const hasParamMod = isCombatParamsModified(ch, storage.combatParams[ch.id]);

              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    if (category === 'backgrounds' || category === 'items') {
                      setCategory('all');
                    }
                    setSelectedCharId(ch.id);
                    onSelectCharId?.(ch.id);
                  }}
                  className={`w-full px-2.5 py-2 rounded-md border text-left transition-colors flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-[#1D2536] border-blue-500/70 text-white'
                      : 'bg-[#101319] hover:bg-[#181D27] border-[#202632] text-[#D2D8E2]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.2 text-[10px] font-medium rounded border shrink-0 ${roleBadgeClass(
                          ch.role
                        )}`}
                      >
                        {roleLabel(ch.role)}
                      </span>
                      <span className="text-xs font-medium truncate">{ch.name}</span>
                    </div>
                    <div className="text-[10px] font-mono-num text-[#7D8798] mt-0.5 truncate">
                      {cp.scale.toFixed(2)}x · HP {cp.hp} · {ch.actions.length} 組動作
                    </div>
                  </div>
                  {(hasLocalSheet || hasParamMod) && (
                    <span
                      className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                      title="已自訂精靈表或戰鬥參數"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Add Custom Character Footer */}
          <div className="p-2.5 border-t border-[#222733] bg-[#12151C] shrink-0">
            {showAddChar ? (
              <div className="space-y-2 p-2 rounded bg-[#0E1015] border border-[#2B3344]">
                <input
                  type="text"
                  value={newCharId}
                  onChange={(e) => setNewCharId(e.target.value)}
                  placeholder="角色英文 ID（例：hero_lily）"
                  className="w-full px-2 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                />
                <input
                  type="text"
                  value={newCharName}
                  onChange={(e) => setNewCharName(e.target.value)}
                  placeholder="顯示名稱（例：🌸 莉莉）"
                  className="w-full px-2 py-1 text-xs bg-[#14171D] border border-[#2C3444] rounded text-white"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleCreateCustomChar}
                    className="py-1 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-white"
                  >
                    建立角色
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddChar(false)}
                    className="py-1 text-xs rounded bg-[#1B202B] text-[#94A0B4] hover:text-white"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAddChar(true)}
                className="w-full py-1.5 px-3 text-xs font-medium rounded-md bg-[#1B2230] hover:bg-[#252E40] border border-[#2E384D] text-[#E8ECF2] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-blue-400" />
                新增自訂角色槽位
              </button>
            )}
          </div>
        </aside>

        {/* Right Main Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 min-w-0">
          {/* ================================================================ */}
          {/* VIEW A: BACKGROUNDS MANAGEMENT                                   */}
          {/* ================================================================ */}
          {category === 'backgrounds' && (
            <div className="space-y-4 max-w-6xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#14171D] border border-[#252A35] rounded-lg p-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">🏞️ 關卡全景背景管理</h2>
                  <p className="text-xs text-[#8D96A5] mt-0.5">
                    預覽、替換或新增橫向捲軸關卡背景圖，支援本機即時預覽與 GitHub 雲端覆寫。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newBgId}
                    onChange={(e) => setNewBgId(e.target.value)}
                    placeholder="背景 ID (bg_roof)"
                    className="w-32 px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded text-white"
                  />
                  <input
                    type="text"
                    value={newBgName}
                    onChange={(e) => setNewBgName(e.target.value)}
                    placeholder="背景名稱"
                    className="w-36 px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded text-white"
                  />
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={newBgStage}
                    onChange={(e) => setNewBgStage(Number(e.target.value) || 1)}
                    className="w-16 px-2 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded text-white"
                    title="關卡編號"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean =
                        newBgId.trim().replace(/[^A-Za-z0-9_]/g, '_') ||
                        `bg_custom_${Date.now().toString(36)}`;
                      const nextBgs = [
                        ...(storage.extraBackgrounds || []),
                        {
                          id: clean,
                          name: newBgName.trim() || clean,
                          stage: newBgStage,
                          parallax: 1.0,
                          file: `assets/${clean}.webp`,
                          builtin: false,
                        },
                      ];
                      commitStorage({ ...storage, extraBackgrounds: nextBgs });
                      setNewBgId('');
                      setNewBgName('');
                      onNotify(`已新增背景槽位：${clean}`);
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新增背景
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {backgrounds.map((bg) => {
                  const localRec = idbMap[`bg:${bg.id}`];
                  const imgSrc = localRec?.dataUrl || resolveAssetUrl(bg.file, cacheBust);
                  return (
                    <div
                      key={bg.id}
                      className="bg-[#14171D] border border-[#252A35] rounded-lg p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-white">{bg.name}</div>
                          <div className="text-[11px] font-mono-num text-[#7D8798]">
                            STAGE {bg.stage} · {bg.file}
                          </div>
                        </div>
                        {localRec && (
                          <span className="text-[11px] text-emerald-400 font-medium">已本機覆寫</span>
                        )}
                      </div>

                      <div className="h-40 rounded border border-[#283040] bg-[#0B0D11] overflow-hidden flex items-center justify-center">
                        <img
                          src={imgSrc}
                          alt={bg.name}
                          className="w-full h-full object-cover"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1B2230] hover:bg-[#252F42] border border-[#2E384D] text-[#E8ECF2] cursor-pointer flex items-center gap-1.5">
                          <Upload className="w-3.5 h-3.5 text-blue-400" />
                          上傳更換背景
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadSimpleAsset('bg', bg.id, bg.file, f, false);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {localRec && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await fetch(localRec.dataUrl);
                                const blob = await res.blob();
                                const f = new File([blob], `${bg.id}.webp`, { type: blob.type });
                                await handleUploadSimpleAsset('bg', bg.id, bg.file, f, true);
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/45 text-sky-200 flex items-center gap-1"
                            >
                              <CloudUpload className="w-3.5 h-3.5" />
                              推送雲端覆寫
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await LocalSpriteDB.deleteSheet(`bg:${bg.id}`);
                                setIdbMap((prev) => {
                                  const n = { ...prev };
                                  delete n[`bg:${bg.id}`];
                                  return n;
                                });
                                onNotify(`已還原背景：${bg.name}`);
                              }}
                              className="px-2.5 py-1.5 text-xs rounded bg-[#1A1E28] border border-[#2C3444] text-[#94A0B4] hover:text-white"
                            >
                              還原內建
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* VIEW B: SUPPLY ITEMS MANAGEMENT                                  */}
          {/* ================================================================ */}
          {category === 'items' && (
            <div className="space-y-4 max-w-6xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#14171D] border border-[#252A35] rounded-lg p-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">🍱 補給道具與破壞物件管理</h2>
                  <p className="text-xs text-[#8D96A5] mt-0.5">
                    管理關卡掉落食物、能量瓶與電鍋補給箱的圖示與回血／回魔數值。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newItemId}
                    onChange={(e) => setNewItemId(e.target.value)}
                    placeholder="道具 ID (item_tea)"
                    className="w-32 px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded text-white"
                  />
                  <input
                    type="text"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    placeholder="道具名稱（珍珠奶茶）"
                    className="w-36 px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded text-white"
                  />
                  <select
                    value={newItemEffect}
                    onChange={(e) =>
                      setNewItemEffect(e.target.value as StudioSupplyItem['effect'])
                    }
                    className="px-2 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded text-white"
                  >
                    <option value="heal">❤️ 回血 (heal)</option>
                    <option value="power">⚡ 能量 (power)</option>
                    <option value="score">⭐ 分數 (score)</option>
                    <option value="shield">🛡️ 護盾 (shield)</option>
                    <option value="speed">👟 加速 (speed)</option>
                  </select>
                  <input
                    type="number"
                    value={newItemValue}
                    onChange={(e) => setNewItemValue(Number(e.target.value) || 30)}
                    className="w-16 px-2 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean =
                        newItemId.trim().replace(/[^A-Za-z0-9_]/g, '_') ||
                        `item_custom_${Date.now().toString(36)}`;
                      const nextItems = [
                        ...(storage.extraItems || []),
                        {
                          id: clean,
                          name: newItemName.trim() || clean,
                          effect: newItemEffect,
                          value: newItemValue,
                          file: `assets/${clean}.webp`,
                          builtin: false,
                        },
                      ];
                      commitStorage({ ...storage, extraItems: nextItems });
                      setNewItemId('');
                      setNewItemName('');
                      onNotify(`已新增道具槽位：${clean}`);
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新增道具
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {items.map((it) => {
                  const localRec = idbMap[`item:${it.id}`];
                  const imgSrc = localRec?.dataUrl || resolveAssetUrl(it.file, cacheBust);
                  return (
                    <div
                      key={it.id}
                      className="bg-[#14171D] border border-[#252A35] rounded-lg p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-white">{it.name}</div>
                          <div className="text-[11px] font-mono-num text-[#7D8798]">
                            {it.effect.toUpperCase()} +{it.value} · {it.file}
                          </div>
                        </div>
                        {localRec && (
                          <span className="text-[11px] text-emerald-400 font-medium">已覆寫</span>
                        )}
                      </div>

                      <div className="h-28 rounded border border-[#283040] bg-checkerboard-sm p-2 flex items-center justify-center overflow-hidden">
                        <img
                          src={imgSrc}
                          alt={it.name}
                          className="max-w-full max-h-full object-contain"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1B2230] hover:bg-[#252F42] border border-[#2E384D] text-[#E8ECF2] cursor-pointer flex items-center gap-1.5">
                          <Upload className="w-3.5 h-3.5 text-amber-400" />
                          上傳更換圖示
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadSimpleAsset('item', it.id, it.file, f, false);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {localRec && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await fetch(localRec.dataUrl);
                              const blob = await res.blob();
                              const f = new File([blob], `${it.id}.webp`, { type: blob.type });
                              await handleUploadSimpleAsset('item', it.id, it.file, f, true);
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/45 text-sky-200 flex items-center gap-1"
                          >
                            <CloudUpload className="w-3.5 h-3.5" />
                            推送雲端
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* VIEW C: CHARACTER COMBAT PARAMS + TURNAROUND + ACTION ANIMATIONS */}
          {/* ================================================================ */}
          {category !== 'backgrounds' && category !== 'items' && activeChar && (
            <div className="space-y-5 max-w-6xl mx-auto">
              {/* 1. Character Header + Turnaround Reference Card */}
              <div className="bg-[#14171D] border border-[#252A35] rounded-lg p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-20 h-20 rounded-lg border border-[#2C3444] bg-checkerboard-sm p-1 flex items-center justify-center overflow-hidden shrink-0">
                    <img
                      src={
                        idbMap[`turnaround:${activeChar.id}`]?.dataUrl ||
                        resolveAssetUrl(activeChar.turnaround || '', cacheBust)
                      }
                      onError={(e) => {
                        if (primarySheetSrc && e.currentTarget.src !== primarySheetSrc) {
                          e.currentTarget.src = primarySheetSrc;
                        }
                      }}
                      alt={activeChar.name}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded border ${roleBadgeClass(
                          activeChar.role
                        )}`}
                      >
                        {roleLabel(activeChar.role)}
                      </span>
                      <h2 className="text-base font-bold text-white truncate">
                        {activeChar.name}
                      </h2>
                      <code className="px-1.5 py-0.5 text-[11px] font-mono-num rounded bg-[#0C0E12] border border-[#262D3B] text-[#94A0B4]">
                        {activeChar.enemyKey || activeChar.id}
                      </code>
                    </div>
                    <p className="text-xs text-[#8D96A5]">
                      點擊下方任一動作的「✂️ 載入排版精修」即可送入 SpriteForge 進行智慧切割、腳底置中、洋蔥皮對齊與粒子特效合成。
                    </p>
                    {activeEnemyVariants.length > 0 && (
                      <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                        <span className="text-[11px] text-[#8D96A5]">🎨 5色變體預覽：</span>
                        {activeEnemyVariants.map((v, idx) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() =>
                              setVariantIdxMap((prev) => ({ ...prev, [activeChar.id]: idx }))
                            }
                            className={`px-2 py-0.5 text-[11px] rounded border flex items-center gap-1 ${
                              activeVarIdx === idx
                                ? 'bg-[#222B3C] border-blue-500 text-white'
                                : 'bg-[#0F1115] border-[#262D3B] text-[#94A0B4]'
                            }`}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-white/30"
                              style={{ backgroundColor: `rgb(${v.rgb[0]},${v.rgb[1]},${v.rgb[2]})` }}
                            />
                            {v.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onOpenSizeCalibrator && (
                    <button
                      type="button"
                      onClick={() => onOpenSizeCalibrator(activeChar.id)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/55 text-cyan-100 flex items-center gap-1.5 transition-colors"
                      title="開啟此角色「全動作大小比對＆穩定校正台」，並排疊加基準殘影、統一身高與腳底線 Y=228"
                    >
                      <Ruler className="w-3.5 h-3.5 text-cyan-300" />
                      全動作大小比對＆穩定
                    </button>
                  )}

                  <label className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#1B2230] hover:bg-[#252F42] border border-[#2E384D] text-[#E8ECF2] cursor-pointer flex items-center gap-1.5 transition-colors">
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                    上傳角色三視圖
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadTurnaround(activeChar, f);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => handleSendCharTurnaroundToAi(activeChar)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/50 text-blue-200 flex items-center gap-1.5 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                    送入 AI 生成當參考圖
                  </button>
                </div>
              </div>

              {/* 2. Combat Parameters & Scale Inspector */}
              <div className="bg-[#14171D] border border-[#252A35] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#222733] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCombatPanel((v) => !v)}
                    className="flex items-center gap-2 text-xs font-semibold text-white hover:text-blue-300"
                  >
                    <Sliders className="w-3.5 h-3.5 text-amber-400" />
                    <span>戰鬥參數 · 體型大小 · 霸體與撞飛設定</span>
                    {isCombatParamsModified(activeChar, storage.combatParams[activeChar.id]) && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                        已自訂
                      </span>
                    )}
                    {showCombatPanel ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#8D96A5]" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#8D96A5]" />
                    )}
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetCharCombatParams}
                      className="px-2.5 py-1 text-[11px] rounded bg-[#1A1F2B] hover:bg-[#252C3D] border border-[#2C3444] text-[#B8C2D4] hover:text-white flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      重置此角參數
                    </button>
                  </div>
                </div>

                {showCombatPanel && (
                  <div className="p-4 flex flex-col lg:flex-row gap-4 items-start">
                    {/* Live Scale & Aura Canvas */}
                    <div className="space-y-1.5 shrink-0">
                      <ScaleInspectorCanvas
                        src={primarySheetSrc}
                        cols={primaryAction?.cols || 5}
                        rows={primaryAction?.rows || 2}
                        params={activeCombatParams}
                        tintRgb={activeTintRgb}
                      />
                      <div className="text-[10px] font-mono-num text-center text-[#7D8798]">
                        即時體型 {activeCombatParams.scale.toFixed(2)}x · 霸體光環預覽
                      </div>
                    </div>

                    {/* Parameter Controls Grid */}
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 w-full">
                      {/* Scale */}
                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#C6CDD9]">📏 體型大小 (Scale)</span>
                          <span className="font-mono-num text-blue-300 font-semibold">
                            {activeCombatParams.scale.toFixed(2)}x
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={0.4}
                            max={3.0}
                            step={0.02}
                            value={Math.min(3.0, activeCombatParams.scale)}
                            onChange={(e) =>
                              handlePatchCombatParams({ scale: Number(e.target.value) })
                            }
                            className="flex-1"
                          />
                          <input
                            type="number"
                            min={0.35}
                            max={3.5}
                            step={0.05}
                            value={activeCombatParams.scale}
                            onChange={(e) =>
                              handlePatchCombatParams({
                                scale: Math.max(0.35, Math.min(3.5, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-16 px-1.5 py-0.5 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                          />
                        </div>
                      </div>

                      {/* Max HP */}
                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#C6CDD9]">❤️ 最大血量 (Max HP)</span>
                          <span className="font-mono-num text-emerald-300 font-semibold">
                            HP {activeCombatParams.hp}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={20}
                            max={2000}
                            step={5}
                            value={Math.min(2000, activeCombatParams.hp)}
                            onChange={(e) =>
                              handlePatchCombatParams({ hp: Number(e.target.value) })
                            }
                            className="flex-1"
                          />
                          <input
                            type="number"
                            min={10}
                            max={9999}
                            step={5}
                            value={activeCombatParams.hp}
                            onChange={(e) =>
                              handlePatchCombatParams({
                                hp: Math.max(10, Math.min(9999, Math.round(Number(e.target.value) || 100))),
                              })
                            }
                            className="w-16 px-1.5 py-0.5 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                          />
                        </div>
                      </div>

                      {/* Super Armor */}
                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#C6CDD9] flex items-center gap-1">
                            <Shield className="w-3 h-3 text-amber-400" />
                            霸體設定 (Armor)
                          </span>
                          {activeCombatParams.superArmor === 'hits' && (
                            <span className="font-mono-num text-amber-300 text-[11px]">
                              {activeCombatParams.armorHits} 擊破防
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={activeCombatParams.superArmor}
                            onChange={(e) =>
                              handlePatchCombatParams({
                                superArmor: e.target.value as SuperArmorMode,
                              })
                            }
                            className="flex-1 px-2 py-1 text-xs bg-[#14171D] border border-[#2C3444] rounded text-white"
                          >
                            <option value="none">無霸體（正常受擊）</option>
                            <option value="attack">出招霸體（攻擊不中斷）</option>
                            <option value="hits">護盾霸體（N 擊破防）</option>
                            <option value="always">全程金霸體（免疫打斷）</option>
                          </select>
                          {activeCombatParams.superArmor === 'hits' && (
                            <input
                              type="number"
                              min={1}
                              max={30}
                              value={activeCombatParams.armorHits}
                              onChange={(e) =>
                                handlePatchCombatParams({
                                  armorHits: Math.max(1, Math.min(30, Number(e.target.value) || 3)),
                                })
                              }
                              className="w-12 px-1.5 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                            />
                          )}
                        </div>
                      </div>

                      {/* Flinch on Hit */}
                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#C6CDD9]">⚡ 受攻擊硬直反應</span>
                          <span
                            className={`text-[11px] font-medium ${
                              activeCombatParams.flinchOnHit ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {activeCombatParams.flinchOnHit ? '會硬直' : '不硬直'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePatchCombatParams({ flinchOnHit: true })}
                            className={`py-1 text-xs rounded border ${
                              activeCombatParams.flinchOnHit
                                ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                                : 'bg-[#14171D] border-[#262D3B] text-[#8D96A5]'
                            }`}
                          >
                            ✔ 受擊會硬直
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePatchCombatParams({ flinchOnHit: false })}
                            className={`py-1 text-xs rounded border ${
                              !activeCombatParams.flinchOnHit
                                ? 'bg-rose-600/20 border-rose-500 text-rose-200'
                                : 'bg-[#14171D] border-[#262D3B] text-[#8D96A5]'
                            }`}
                          >
                            ✖ 受擊不硬直
                          </button>
                        </div>
                      </div>

                      {/* Knockback Resistance */}
                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1.5">
                        <div className="text-xs text-[#C6CDD9]">🌪️ 擊退／浮空抗性</div>
                        <select
                          value={activeCombatParams.knockbackMode}
                          onChange={(e) =>
                            handlePatchCombatParams({
                              knockbackMode: e.target.value as KnockbackMode,
                            })
                          }
                          className="w-full px-2 py-1 text-xs bg-[#14171D] border border-[#2C3444] rounded text-white"
                        >
                          <option value="normal">正常（可擊退／可打浮空）</option>
                          <option value="resist">重裝抗浮空（僅微退・不浮空）</option>
                          <option value="immune">不動如山（完全免疫擊退浮空）</option>
                        </select>
                      </div>

                      {/* Hero Wall-Slam Mode */}
                      {activeChar.role === 'hero' && (
                        <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1.5">
                          <div className="text-xs text-[#C6CDD9]">💨 撞飛敵人／撞牆連鎖</div>
                          <select
                            value={activeCombatParams.wallSlamMode}
                            onChange={(e) =>
                              handlePatchCombatParams({
                                wallSlamMode: e.target.value as WallSlamMode,
                              })
                            }
                            className="w-full px-2 py-1 text-xs bg-[#14171D] border border-[#2C3444] rounded text-white"
                          >
                            <option value="off">預設（依招式內建判定）</option>
                            <option value="dashLight">衝刺輕攻可打飛撞牆＋連鎖</option>
                            <option value="heavy">重擊與衝刺皆可打飛撞牆</option>
                            <option value="all">所有攻擊皆可打飛撞牆</option>
                          </select>
                        </div>
                      )}

                      {/* Hitstun / Speed / Damage Multipliers */}
                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-[#C6CDD9]">⏱️ 受擊硬直時長倍率</span>
                          <span className="font-mono-num text-white">
                            {activeCombatParams.hitstunMult.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.25}
                          max={2.2}
                          step={0.05}
                          value={activeCombatParams.hitstunMult}
                          onChange={(e) =>
                            handlePatchCombatParams({ hitstunMult: Number(e.target.value) })
                          }
                          className="w-full"
                        />
                      </div>

                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-[#C6CDD9]">👟 移動速度倍率</span>
                          <span className="font-mono-num text-white">
                            {activeCombatParams.speedMult.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.4}
                          max={2.2}
                          step={0.05}
                          value={activeCombatParams.speedMult}
                          onChange={(e) =>
                            handlePatchCombatParams({ speedMult: Number(e.target.value) })
                          }
                          className="w-full"
                        />
                      </div>

                      <div className="p-2.5 rounded bg-[#0F1115] border border-[#242A36] space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-[#C6CDD9]">⚔️ 攻擊傷害倍率</span>
                          <span className="font-mono-num text-white">
                            {activeCombatParams.dmgMult.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.4}
                          max={2.5}
                          step={0.05}
                          value={activeCombatParams.dmgMult}
                          onChange={(e) =>
                            handlePatchCombatParams({ dmgMult: Number(e.target.value) })
                          }
                          className="w-full"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Action Animation, Trigger, Condition & FX List */}
              <div className="bg-[#14171D] border border-[#252A35] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#222733] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-white">
                      🎞️ {activeChar.name} — 連續幀動畫與觸發條件設定（共 {activeChar.actions.length} 組）
                    </h3>
                    <p className="text-[11px] text-[#8D96A5] mt-0.5">
                      標準邏輯格 256×256 px（5×2 = 1280×512 · 腳底錨點 128, 228）。可直接上傳圖片，或載入上方「Sprite Sheet 排版」精修單幀位置。
                    </p>
                  </div>

                  {/* Direct Upload Preprocessing Options + View Switch */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={uploadBgMode}
                      onChange={(e) => setUploadBgMode(e.target.value as BgRemovalMode)}
                      className="px-2 py-1 text-xs bg-[#0F1115] border border-[#2C3444] rounded text-[#D2D8E2]"
                      title="直接上傳圖片時的自動去背方式"
                    >
                      <option value="auto">上傳去背：自動偵測四角</option>
                      <option value="magenta">上傳去背：洋紅幕 #FF00FF</option>
                      <option value="green">上傳去背：綠幕 #00FF00</option>
                      <option value="edge-white-transparent">上傳去背：外圍去白底</option>
                      <option value="none">上傳去背：保留原透明</option>
                    </select>

                    <label className="flex items-center gap-1.5 text-xs text-[#C6CDD9] cursor-pointer select-none px-2 py-1 rounded bg-[#0F1115] border border-[#242A36]">
                      <input
                        type="checkbox"
                        checked={uploadPad256}
                        onChange={(e) => setUploadPad256(e.target.checked)}
                        className="rounded border-[#343C4D]"
                      />
                      自動標準化 256×256 格
                    </label>

                    <div className="flex items-center rounded border border-[#2A3140] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => commitStorage({ ...storage, viewMode: 'list' })}
                        className={`p-1.5 ${
                          storage.viewMode !== 'grid'
                            ? 'bg-[#252E40] text-white'
                            : 'bg-[#0F1115] text-[#8D96A5]'
                        }`}
                        title="專業條列檢視"
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => commitStorage({ ...storage, viewMode: 'grid' })}
                        className={`p-1.5 ${
                          storage.viewMode === 'grid'
                            ? 'bg-[#252E40] text-white'
                            : 'bg-[#0F1115] text-[#8D96A5]'
                        }`}
                        title="卡片網格檢視"
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Actions List / Grid */}
                <div
                  className={
                    storage.viewMode === 'grid'
                      ? 'p-4 grid grid-cols-1 md:grid-cols-2 gap-3'
                      : 'divide-y divide-[#202531]'
                  }
                >
                  {activeChar.actions.map((act, idx) => {
                    const localRec = idbMap[act.sheetKey];
                    const sheetSrc =
                      localRec?.dataUrl || resolveAssetUrl(act.file, cacheBust);
                    const condValidation = validateTriggerCondition(act.condition);
                    const isFxOpen = expandedFxActionId === act.id;
                    const fx: ActionFxConfig = act.fx || {};

                    return (
                      <div
                        key={act.id}
                        className={
                          storage.viewMode === 'grid'
                            ? 'p-3.5 rounded-lg bg-[#0F1115] border border-[#252B37] space-y-3'
                            : 'p-3.5 hover:bg-[#171B23] transition-colors space-y-2.5'
                        }
                      >
                        <div className="flex items-start gap-3.5">
                          {/* Left: Animated 88x88 Preview + Step Controls */}
                          <ActionPreviewCanvas
                            src={sheetSrc}
                            cols={act.cols}
                            rows={act.rows}
                            frameCount={act.frameCount}
                            fps={act.fps}
                          />

                          {/* Right of Canvas: 2 Clean Tiers (Tier 1: Title + Action Buttons, Tier 2: Grid + FPS + Trigger/Condition) */}
                          <div className="flex-1 min-w-0 space-y-2">
                            {/* Tier 1: Action Title, Path & Operations */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-[#0C0E12] border border-[#262D3B] text-[#8D96A5] shrink-0">
                                  #{String(idx + 1).padStart(2, '0')}
                                </span>
                                <span className="text-sm font-semibold text-white">
                                  {act.label}
                                </span>
                                <span className="text-[11px] font-mono-num text-[#737D8F]">
                                  {act.file}
                                </span>
                                {localRec && (
                                  <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                                    本機已覆寫
                                  </span>
                                )}
                              </div>

                              {/* Operations */}
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={busyKey === act.sheetKey}
                                  onClick={() => handleEditActionInStudio(activeChar, act)}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/50 text-blue-200 flex items-center gap-1 transition-colors whitespace-nowrap"
                                  title="載入至「Sprite Sheet 排版」精修每一幀位置、縮放、洋蔥皮與粒子特效"
                                >
                                  {busyKey === act.sheetKey ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Scissors className="w-3 h-3 text-blue-400" />
                                  )}
                                  載入排版精修
                                </button>

                                <button
                                  type="button"
                                  disabled={frames.length === 0 || busyKey === act.sheetKey}
                                  onClick={() => handleApplyWorkspaceFramesToAction(activeChar, act)}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-600/20 hover:bg-emerald-600/35 disabled:opacity-40 border border-emerald-500/45 text-emerald-200 flex items-center gap-1 transition-colors whitespace-nowrap"
                                  title="將目前排版工作區的影格直接套用至此角色動作（本機遊戲立即生效）"
                                >
                                  <Zap className="w-3 h-3 text-emerald-400" />
                                  套用工坊作品
                                </button>

                                <label
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#1B2230] hover:bg-[#252F42] border border-[#2E384D] text-[#E8ECF2] cursor-pointer flex items-center gap-1 transition-colors whitespace-nowrap"
                                  title="直接上傳 PNG / JPG / WebP 精靈表至此動作槽位"
                                >
                                  <Upload className="w-3 h-3 text-amber-400" />
                                  上傳圖片
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) handleUploadActionSheet(activeChar, act, f);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>

                                <button
                                  type="button"
                                  disabled={busyKey === `cloud:${act.sheetKey}`}
                                  onClick={() => handlePushActionToCloud(activeChar, act)}
                                  className="px-2 py-1 text-[11px] font-medium rounded bg-sky-600/15 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 flex items-center gap-1 transition-colors whitespace-nowrap"
                                  title="推送覆寫此動作的 .webp 圖檔與 cloud_manifest.json 至 GitHub"
                                >
                                  {busyKey === `cloud:${act.sheetKey}` ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <CloudUpload className="w-3 h-3" />
                                  )}
                                  雲端
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setExpandedFxActionId(isFxOpen ? null : act.id)}
                                  className={`px-2 py-1 text-[11px] rounded border flex items-center gap-1 transition-colors ${
                                    isFxOpen || fx.shake || fx.flashColor
                                      ? 'bg-purple-600/20 border-purple-500/50 text-purple-200'
                                      : 'bg-[#181C26] border-[#2A3140] text-[#94A0B4] hover:text-white'
                                  }`}
                                  title="設定出招震動與命中閃光特效"
                                >
                                  <Wand2 className="w-3 h-3" />
                                  FX
                                </button>

                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const res = await fetch(sheetSrc);
                                      const blob = await res.blob();
                                      triggerDownload(
                                        blob,
                                        act.file.split('/').pop() || `${act.sheetKey}_sheet.webp`
                                      );
                                    } catch {
                                      onNotify('下載圖表失敗');
                                    }
                                  }}
                                  className="p-1.5 rounded bg-[#181C26] hover:bg-[#232938] border border-[#2A3140] text-[#B8C2D4] hover:text-white"
                                  title="下載此動作精靈表"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>

                                {(localRec || (act.custom && !act.builtin)) && (
                                  <button
                                    type="button"
                                    onClick={() => handleRevertOrDeleteAction(activeChar, act)}
                                    className="p-1.5 rounded bg-[#181C26] hover:bg-red-500/20 border border-[#2A3140] hover:border-red-500/40 text-[#94A0B4] hover:text-red-300"
                                    title={
                                      act.custom && !act.builtin ? '刪除此自訂動作' : '還原為內建圖表'
                                    }
                                  >
                                    {act.custom && !act.builtin ? (
                                      <Trash2 className="w-3.5 h-3.5" />
                                    ) : (
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Tier 2: Grid (Cols x Rows / Frames) + FPS + Loop + Trigger & Condition */}
                            <div className="flex flex-wrap items-center gap-2.5">
                              <div className="flex items-center gap-1.5 text-xs bg-[#0C0E12] border border-[#252B37] rounded px-2.5 py-1">
                                <span className="text-[11px] text-[#8D96A5]">欄</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={32}
                                  value={act.cols}
                                  onChange={(e) => {
                                    const cols = Math.max(1, Number(e.target.value) || 5);
                                    handleUpdateActionMeta(activeChar, act, {
                                      cols,
                                      frameCount: cols * act.rows,
                                    });
                                  }}
                                  className="w-11 px-1 py-0.5 text-xs font-mono-num text-center bg-[#14171D] border border-[#2C3444] rounded text-white"
                                />
                                <span className="text-[11px] text-[#8D96A5]">× 列</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={24}
                                  value={act.rows}
                                  onChange={(e) => {
                                    const rows = Math.max(1, Number(e.target.value) || 2);
                                    handleUpdateActionMeta(activeChar, act, {
                                      rows,
                                      frameCount: act.cols * rows,
                                    });
                                  }}
                                  className="w-11 px-1 py-0.5 text-xs font-mono-num text-center bg-[#14171D] border border-[#2C3444] rounded text-white"
                                />
                                <span className="text-[11px] text-[#8D96A5] ml-1">幀數</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={256}
                                  value={act.frameCount}
                                  onChange={(e) =>
                                    handleUpdateActionMeta(activeChar, act, {
                                      frameCount: Math.max(1, Number(e.target.value) || 10),
                                    })
                                  }
                                  className="w-12 px-1 py-0.5 text-xs font-mono-num text-center bg-[#14171D] border border-[#2C3444] rounded text-white"
                                />
                              </div>

                              <div className="flex items-center gap-2 bg-[#0C0E12] border border-[#252B37] rounded px-2.5 py-1">
                                <span className="text-[11px] text-[#8D96A5]">FPS</span>
                                <input
                                  type="range"
                                  min={4}
                                  max={36}
                                  step={0.5}
                                  value={Math.min(36, act.fps)}
                                  onChange={(e) =>
                                    handleUpdateActionMeta(activeChar, act, {
                                      fps: Number(e.target.value),
                                    })
                                  }
                                  className="w-20"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={60}
                                  step={0.5}
                                  value={act.fps}
                                  onChange={(e) =>
                                    handleUpdateActionMeta(activeChar, act, {
                                      fps: Math.max(1, Math.min(60, Number(e.target.value) || 12)),
                                    })
                                  }
                                  className="w-12 px-1 py-0.5 text-xs font-mono-num text-center bg-[#14171D] border border-[#2C3444] rounded text-white"
                                />
                                <label className="flex items-center gap-1 text-[11px] text-[#94A0B4] cursor-pointer select-none ml-1">
                                  <input
                                    type="checkbox"
                                    checked={act.loop}
                                    onChange={(e) =>
                                      handleUpdateActionMeta(activeChar, act, {
                                        loop: e.target.checked,
                                      })
                                    }
                                    className="rounded border-[#343C4D]"
                                  />
                                  循環
                                </label>
                              </div>

                              <select
                                value={act.trigger}
                                onChange={(e) =>
                                  handleUpdateActionMeta(activeChar, act, {
                                    trigger: e.target.value as ActionTriggerType,
                                  })
                                }
                                className="px-2 py-1 text-[11px] bg-[#0C0E12] border border-[#252B37] rounded text-[#C6CDD9]"
                              >
                                {Object.entries(TRIGGER_LABELS).map(([k, lbl]) => (
                                  <option key={k} value={k}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>

                              {/* Inline Key-Binding Chip for Custom Actions & Core Hero Actions */}
                              {(Boolean(act.custom) ||
                                !act.builtin ||
                                activeChar.role === 'custom' ||
                                (activeChar.id === 'kuromi' &&
                                  Boolean(CORE_HERO_DEFAULT_KEYS[act.id]))) && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRebindingTargetId(
                                        rebindingTargetId === act.id ? null : act.id
                                      )
                                    }
                                    className={`px-2 py-1 text-[11px] font-mono-num rounded border flex items-center gap-1 transition-colors whitespace-nowrap ${
                                      rebindingTargetId === act.id
                                        ? 'bg-amber-500/25 border-amber-400 text-amber-200 animate-pulse'
                                        : act.key
                                          ? 'bg-emerald-600/15 border-emerald-500/45 text-emerald-200 hover:bg-emerald-600/25'
                                          : 'bg-[#0C0E12] border-[#2C3444] text-[#94A0B4] hover:text-white'
                                    }`}
                                    title="點擊後按下鍵盤按鍵即可綁定此動作快捷鍵（與遊戲內「動作按鍵設定」雙向即時同步，按 Esc 取消）"
                                  >
                                    <Keyboard className="w-3 h-3" />
                                    {rebindingTargetId === act.id
                                      ? '請按鍵 (Esc取消)'
                                      : `按鍵: ${formatKeyCodeLabel(act.key)}`}
                                  </button>
                                  {(act.custom || !act.builtin || activeChar.role === 'custom') &&
                                    act.key && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleUpdateActionMeta(activeChar, act, { key: null });
                                          if (rebindingTargetId === act.id) {
                                            setRebindingTargetId(null);
                                          }
                                        }}
                                        className="p-1 rounded bg-[#14171D] hover:bg-red-500/20 border border-[#2A3244] text-[#94A0B4] hover:text-red-300"
                                        title="清除此自訂動作的按鍵綁定"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                </div>
                              )}

                              <input
                                type="text"
                                value={act.condition}
                                onChange={(e) =>
                                  handleUpdateActionMeta(activeChar, act, {
                                    condition: e.target.value,
                                  })
                                }
                                placeholder="AI 條件式（例: hp < 50）"
                                className={`w-44 px-2 py-1 text-[11px] font-mono-num bg-[#0C0E12] border rounded text-white placeholder:text-[#555E70] ${
                                  condValidation.ok
                                    ? 'border-[#252B37]'
                                    : 'border-red-500 text-red-200'
                                }`}
                                title={
                                  condValidation.ok
                                    ? '支援變數: hp, maxHp, state, type, facing, x, z, jumpY'
                                    : condValidation.error
                                }
                              />
                              {!condValidation.ok && (
                                <span className="text-[10px] text-red-400 flex items-center gap-0.5">
                                  <AlertCircle className="w-3 h-3" />
                                  語法錯誤
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Expandable Action FX Drawer */}
                        {isFxOpen && (
                          <div className="p-2.5 rounded bg-[#0C0E12] border border-[#283042] flex flex-wrap items-center gap-4 text-xs">
                            <span className="text-sky-300 font-medium flex items-center gap-1">
                              <Wand2 className="w-3.5 h-3.5" />
                              招式鏡頭與打擊特效 (Action FX)：
                            </span>
                            <label className="flex items-center gap-2 text-[#C6CDD9]">
                              <span>畫面震動強度</span>
                              <input
                                type="range"
                                min={0}
                                max={20}
                                step={1}
                                value={fx.shake || 0}
                                onChange={(e) =>
                                  handleUpdateActionMeta(activeChar, act, {
                                    fx: { ...fx, shake: Number(e.target.value) },
                                  })
                                }
                                className="w-24"
                              />
                              <span className="font-mono-num text-white">{fx.shake || 0}px</span>
                            </label>
                            <label className="flex items-center gap-2 text-[#C6CDD9]">
                              <span>命中閃光色</span>
                              <input
                                type="color"
                                value={fx.flashColor || '#ffffff'}
                                onChange={(e) =>
                                  handleUpdateActionMeta(activeChar, act, {
                                    fx: { ...fx, flashColor: e.target.value },
                                  })
                                }
                                className="w-6 h-6 rounded border border-[#2C3444] bg-transparent cursor-pointer"
                              />
                            </label>
                            <label className="flex items-center gap-2 text-[#C6CDD9]">
                              <span>殘影／光軌色</span>
                              <input
                                type="color"
                                value={fx.trailColor || '#38bdf8'}
                                onChange={(e) =>
                                  handleUpdateActionMeta(activeChar, act, {
                                    fx: { ...fx, trailColor: e.target.value },
                                  })
                                }
                                className="w-6 h-6 rounded border border-[#2C3444] bg-transparent cursor-pointer"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setExpandedFxActionId(null)}
                              className="ml-auto text-[11px] text-[#8D96A5] hover:text-white flex items-center gap-1"
                            >
                              <Check className="w-3 h-3 text-emerald-400" />
                              完成
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Add Custom Action Footer Bar */}
                <div className="px-4 py-3 border-t border-[#222733] bg-[#101319] flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-semibold text-[#D2D8E2]">＋ 新增自訂動作：</span>
                  <input
                    type="text"
                    value={newActLabel}
                    onChange={(e) => setNewActLabel(e.target.value)}
                    placeholder="動作名稱（例：無影旋風斬）"
                    className="w-48 px-2.5 py-1.5 text-xs bg-[#14171D] border border-[#2C3444] rounded text-white placeholder:text-[#5F697B]"
                  />
                  <label className="flex items-center gap-1 text-xs text-[#94A0B4]">
                    欄
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={newActCols}
                      onChange={(e) => setNewActCols(Number(e.target.value) || 5)}
                      className="w-12 px-1.5 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-xs text-[#94A0B4]">
                    列
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={newActRows}
                      onChange={(e) => setNewActRows(Number(e.target.value) || 2)}
                      className="w-12 px-1.5 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-xs text-[#94A0B4]">
                    FPS
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={newActFps}
                      onChange={(e) => setNewActFps(Number(e.target.value) || 14)}
                      className="w-14 px-1.5 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                    />
                  </label>
                  <select
                    value={newActTrigger}
                    onChange={(e) => setNewActTrigger(e.target.value as ActionTriggerType)}
                    className="px-2 py-1.5 text-xs bg-[#14171D] border border-[#2C3444] rounded text-white"
                  >
                    {Object.entries(TRIGGER_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setRebindingTargetId(
                          rebindingTargetId === '__new__' ? null : '__new__'
                        )
                      }
                      className={`px-2.5 py-1.5 text-xs font-mono-num rounded border flex items-center gap-1 transition-colors whitespace-nowrap ${
                        rebindingTargetId === '__new__'
                          ? 'bg-amber-500/25 border-amber-400 text-amber-200 animate-pulse'
                          : newActKey
                            ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-200'
                            : 'bg-[#14171D] border-[#2C3444] text-[#B8C2D4] hover:text-white'
                      }`}
                      title="選填：建立新招式時順便綁定鍵盤觸發按鍵（也可建立後於遊戲內「動作按鍵設定」綁定）"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                      {rebindingTargetId === '__new__'
                        ? '請按新鍵 (Esc取消)'
                        : newActKey
                          ? `按鍵: ${formatKeyCodeLabel(newActKey)}`
                          : '綁定按鍵 (選填)'}
                    </button>
                    {newActKey && (
                      <button
                        type="button"
                        onClick={() => setNewActKey(null)}
                        className="p-1.5 rounded bg-[#14171D] hover:bg-red-500/20 border border-[#2C3444] text-[#94A0B4] hover:text-red-300"
                        title="清除預先綁定按鍵"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddCustomAction}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    建立動作槽位
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
