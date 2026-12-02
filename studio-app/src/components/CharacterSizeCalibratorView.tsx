import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CloudUpload,
  Crosshair,
  Eye,
  FlipHorizontal,
  KeyRound,
  Loader2,
  Maximize2,
  Move,
  Pause,
  Play,
  RotateCcw,
  Ruler,
  Save,
  Search,
  Sparkles,
} from 'lucide-react';
import { loadImage } from '../utils/imageProcessing';
import {
  type ActionCalibrationTransform,
  type CharacterRole,
  type CustomSheetRecord,
  loadCalibratorTransforms,
  loadCloudSyncCfg,
  loadMergedCatalog,
  loadStudioStorage,
  LocalSpriteDB,
  pushSheetAndManifestToCloud,
  resolveAssetUrl,
  saveCalibratorTransforms,
  saveCloudSyncCfg,
  saveStudioStorage,
  type StudioActionItem,
  type StudioCharacter,
  type StudioStorageData,
} from '../utils/schoolfightBridge';

type HeightMeasureMode = 'stance' | 'early-median' | 'median' | 'max';
type RoleFilter = 'all' | 'hero' | 'boss' | 'monster' | 'custom';

interface FrameMetrics {
  index: number;
  empty: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  coreCenterX: number;
}

interface SheetMetrics {
  cols: number;
  rows: number;
  frameCount: number;
  srcCellW: number;
  srcCellH: number;
  baseFit: number;
  baseOx: number;
  baseOy: number;
  frames: FrameMetrics[];
  stanceFrameIdx: number;
  stanceHeight: number;
  stanceFootY: number;
  stanceCenterX: number;
  earlyMedianHeight: number;
  medianHeight: number;
  maxHeight: number;
  unionMinX: number;
  unionMaxX: number;
  unionMinY: number;
  unionMaxY: number;
}

interface AnalyzedActionEntry {
  action: StudioActionItem;
  img: HTMLImageElement | null;
  ghostCanvas: HTMLCanvasElement | null;
  metrics: SheetMetrics | null;
  loading: boolean;
  error: boolean;
  baseSourceKind: 'builtin' | 'custom';
}

const IDENTITY_TRANSFORM: ActionCalibrationTransform = {
  scalePct: 100,
  offsetX: 0,
  offsetY: 0,
};

function isIdentityTransform(t?: ActionCalibrationTransform): boolean {
  if (!t) return true;
  return (
    Math.abs(t.scalePct - 100) < 0.05 &&
    Math.round(t.offsetX) === 0 &&
    Math.round(t.offsetY) === 0
  );
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function getMeasuredRawHeight(metrics: SheetMetrics, mode: HeightMeasureMode): number {
  if (mode === 'early-median') return metrics.earlyMedianHeight || metrics.stanceHeight;
  if (mode === 'median') return metrics.medianHeight || metrics.stanceHeight;
  if (mode === 'max') return metrics.maxHeight || metrics.stanceHeight;
  return metrics.stanceHeight;
}

function analyzeImageSheetMetrics(
  img: HTMLImageElement,
  colsInput: number,
  rowsInput: number,
  frameCountInput: number
): { metrics: SheetMetrics; stanceGhostCanvas: HTMLCanvasElement } {
  const cols = Math.max(1, colsInput || 5);
  const rows = Math.max(1, rowsInput || 2);
  const frameCount = Math.max(1, Math.min(cols * rows, frameCountInput || cols * rows));
  const srcCellW = img.naturalWidth / cols;
  const srcCellH = img.naturalHeight / rows;

  const isExact256 = Math.abs(srcCellW - 256) < 0.5 && Math.abs(srcCellH - 256) < 0.5;
  const baseFit = isExact256 ? 1 : Math.min(256 / Math.max(1, srcCellW), 256 / Math.max(1, srcCellH));
  const baseOx = isExact256 ? 0 : (256 - srcCellW * baseFit) / 2;
  const baseOy = isExact256 ? 0 : (256 - srcCellH * baseFit) / 2;

  const probe = document.createElement('canvas');
  probe.width = 256;
  probe.height = 256;
  const pctx = probe.getContext('2d', { willReadFrequently: true })!;

  const frames: FrameMetrics[] = [];
  for (let i = 0; i < frameCount; i++) {
    const cIdx = i % cols;
    const rIdx = Math.floor(i / cols);
    pctx.clearRect(0, 0, 256, 256);
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(
      img,
      cIdx * srcCellW,
      rIdx * srcCellH,
      srcCellW,
      srcCellH,
      baseOx,
      baseOy,
      srcCellW * baseFit,
      srcCellH * baseFit
    );
    const data = pctx.getImageData(0, 0, 256, 256).data;
    let minX = 256;
    let maxX = -1;
    let minY = 256;
    let maxY = -1;
    let coreMinX = 256;
    let coreMaxX = -1;
    let count = 0;

    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const a = data[(y * 256 + x) * 4 + 3];
        if (a > 24) {
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (a > 150 && y >= 48) {
            if (x < coreMinX) coreMinX = x;
            if (x > coreMaxX) coreMaxX = x;
          }
        }
      }
    }

    if (count >= 16 && maxX >= minX && maxY >= minY) {
      const centerX = (minX + maxX + 1) / 2;
      const coreCenterX = coreMaxX >= coreMinX ? (coreMinX + coreMaxX + 1) / 2 : centerX;
      frames.push({
        index: i,
        empty: false,
        minX,
        maxX: maxX + 1,
        minY,
        maxY: maxY + 1,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
        centerX,
        coreCenterX,
      });
    } else {
      frames.push({
        index: i,
        empty: true,
        minX: 128,
        maxX: 128,
        minY: 228,
        maxY: 228,
        width: 0,
        height: 0,
        centerX: 128,
        coreCenterX: 128,
      });
    }
  }

  const nonEmpty = frames.filter((f) => !f.empty);
  const stanceFrame = nonEmpty[0] || frames[0];
  const heights = nonEmpty.map((f) => f.height);
  const earlyHeights = nonEmpty.slice(0, Math.min(4, nonEmpty.length)).map((f) => f.height);

  const unionMinX = nonEmpty.length > 0 ? Math.min(...nonEmpty.map((f) => f.minX)) : 64;
  const unionMaxX = nonEmpty.length > 0 ? Math.max(...nonEmpty.map((f) => f.maxX)) : 192;
  const unionMinY = nonEmpty.length > 0 ? Math.min(...nonEmpty.map((f) => f.minY)) : 48;
  const unionMaxY = nonEmpty.length > 0 ? Math.max(...nonEmpty.map((f) => f.maxY)) : 228;

  // Build tinted cyan silhouette canvas of stanceFrame for fast 60fps Ghost Overlay
  const ghost = document.createElement('canvas');
  ghost.width = 256;
  ghost.height = 256;
  const gctx = ghost.getContext('2d')!;
  const sIdx = stanceFrame ? stanceFrame.index : 0;
  gctx.drawImage(
    img,
    (sIdx % cols) * srcCellW,
    Math.floor(sIdx / cols) * srcCellH,
    srcCellW,
    srcCellH,
    baseOx,
    baseOy,
    srcCellW * baseFit,
    srcCellH * baseFit
  );
  gctx.globalCompositeOperation = 'source-atop';
  gctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
  gctx.fillRect(0, 0, 256, 256);
  gctx.globalCompositeOperation = 'source-over';

  return {
    metrics: {
      cols,
      rows,
      frameCount,
      srcCellW,
      srcCellH,
      baseFit,
      baseOx,
      baseOy,
      frames,
      stanceFrameIdx: sIdx,
      stanceHeight: stanceFrame?.height || 176,
      stanceFootY: stanceFrame?.maxY || 228,
      stanceCenterX: stanceFrame?.coreCenterX || 128,
      earlyMedianHeight: medianOf(earlyHeights) || stanceFrame?.height || 176,
      medianHeight: medianOf(heights) || stanceFrame?.height || 176,
      maxHeight: heights.length > 0 ? Math.max(...heights) : 176,
      unionMinX,
      unionMaxX,
      unionMinY,
      unionMaxY,
    },
    stanceGhostCanvas: ghost,
  };
}

function drawTransformedCell256(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  metrics: Pick<SheetMetrics, 'cols' | 'srcCellW' | 'srcCellH' | 'baseFit' | 'baseOx' | 'baseOy'>,
  frameIdx: number,
  transform: ActionCalibrationTransform,
  isSingleCellCanvas = false
): void {
  const s = Math.max(0.2, transform.scalePct / 100);
  if (isSingleCellCanvas) {
    const dx = 128 - 128 * s + transform.offsetX;
    const dy = 228 - 228 * s + transform.offsetY;
    ctx.drawImage(img, 0, 0, 256, 256, dx, dy, 256 * s, 256 * s);
    return;
  }

  const cIdx = frameIdx % metrics.cols;
  const rIdx = Math.floor(frameIdx / metrics.cols);
  const dx = 128 + (metrics.baseOx - 128) * s + transform.offsetX;
  const dy = 228 + (metrics.baseOy - 228) * s + transform.offsetY;
  const dw = metrics.srcCellW * metrics.baseFit * s;
  const dh = metrics.srcCellH * metrics.baseFit * s;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    img,
    cIdx * metrics.srcCellW,
    rIdx * metrics.srcCellH,
    metrics.srcCellW,
    metrics.srcCellH,
    dx,
    dy,
    dw,
    dh
  );
}

async function renderCalibratedSheetDataUrl(
  img: HTMLImageElement,
  metrics: SheetMetrics,
  transform: ActionCalibrationTransform
): Promise<string> {
  const out = document.createElement('canvas');
  out.width = metrics.cols * 256;
  out.height = metrics.rows * 256;
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';

  const cellBuf = document.createElement('canvas');
  cellBuf.width = 256;
  cellBuf.height = 256;
  const cctx = cellBuf.getContext('2d')!;

  for (let i = 0; i < metrics.frameCount; i++) {
    cctx.clearRect(0, 0, 256, 256);
    drawTransformedCell256(cctx, img, metrics, i, transform, false);
    const col = i % metrics.cols;
    const row = Math.floor(i / metrics.cols);
    octx.drawImage(cellBuf, col * 256, row * 256);
  }
  return out.toDataURL('image/png');
}

function evaluateActionCalibration(
  metrics: SheetMetrics | null,
  transform: ActionCalibrationTransform,
  measureMode: HeightMeasureMode,
  targetHeightPx: number,
  targetFootY: number
) {
  if (!metrics) {
    return {
      effectiveHeight: 0,
      effectiveFootY: 228,
      effectiveCenterX: 128,
      heightDiffPct: 0,
      footDiffPx: 0,
      minClearance: 16,
      isClipping: false,
      isStable: true,
    };
  }
  const s = transform.scalePct / 100;
  const rawH = getMeasuredRawHeight(metrics, measureMode);
  const effectiveHeight = Math.round(rawH * s);
  const effectiveFootY = Math.round(228 + (metrics.stanceFootY - 228) * s + transform.offsetY);
  const effectiveCenterX = Math.round(128 + (metrics.stanceCenterX - 128) * s + transform.offsetX);
  const heightDiffPct = Math.round(
    ((effectiveHeight - targetHeightPx) / Math.max(1, targetHeightPx)) * 100
  );
  const footDiffPx = effectiveFootY - targetFootY;

  const tMinX = 128 + (metrics.unionMinX - 128) * s + transform.offsetX;
  const tMaxX = 128 + (metrics.unionMaxX - 128) * s + transform.offsetX;
  const tMinY = 228 + (metrics.unionMinY - 228) * s + transform.offsetY;
  const tMaxY = 228 + (metrics.unionMaxY - 228) * s + transform.offsetY;
  const minClearance = Math.floor(Math.min(tMinX, 256 - tMaxX, tMinY, 256 - tMaxY));
  const isClipping = minClearance < 1;
  const isStable = Math.abs(heightDiffPct) <= 4 && Math.abs(footDiffPx) <= 3 && !isClipping;

  return {
    effectiveHeight,
    effectiveFootY,
    effectiveCenterX,
    heightDiffPct,
    footDiffPx,
    minClearance,
    isClipping,
    isStable,
  };
}

function computeStabilizedTransform(
  metrics: SheetMetrics,
  opts: {
    measureMode: HeightMeasureMode;
    targetHeightPx: number;
    targetFootY: number;
    alignCenterX: boolean;
    protectBounds: boolean;
    scaleOnlyFoot?: boolean;
  }
): ActionCalibrationTransform {
  const margin = 6;
  const rawH = Math.max(16, getMeasuredRawHeight(metrics, opts.measureMode));
  let s = opts.scaleOnlyFoot
    ? 1.0
    : Math.max(0.45, Math.min(2.2, opts.targetHeightPx / rawH));

  if (opts.protectBounds && !opts.scaleOnlyFoot) {
    const unionW = Math.max(1, metrics.unionMaxX - metrics.unionMinX);
    const unionH = Math.max(1, metrics.unionMaxY - metrics.unionMinY);
    const maxSafeS = Math.min((256 - margin * 2) / unionW, (256 - margin * 2) / unionH);
    if (s > maxSafeS) {
      s = Math.max(0.35, maxSafeS);
    }
  }

  const scalePct = Math.round(s * 1000) / 10;
  const sFinal = scalePct / 100;

  let ox = opts.alignCenterX ? Math.round(-(metrics.stanceCenterX - 128) * sFinal) : 0;
  let oy = Math.round((opts.targetFootY - 228) - (metrics.stanceFootY - 228) * sFinal);

  if (opts.protectBounds) {
    const minOx = Math.ceil(margin - (128 + (metrics.unionMinX - 128) * sFinal));
    const maxOx = Math.floor(256 - margin - (128 + (metrics.unionMaxX - 128) * sFinal));
    if (minOx <= maxOx) {
      ox = Math.max(minOx, Math.min(maxOx, ox));
    } else {
      ox = Math.round((minOx + maxOx) / 2);
    }

    const minOy = Math.ceil(margin - (228 + (metrics.unionMinY - 228) * sFinal));
    const maxOy = Math.floor(256 - margin - (228 + (metrics.unionMaxY - 228) * sFinal));
    if (minOy <= maxOy) {
      oy = Math.max(minOy, Math.min(maxOy, oy));
    } else {
      oy = Math.round((minOy + maxOy) / 2);
    }
  }

  return { scalePct, offsetX: ox, offsetY: oy };
}

// ============================================================================
// Comparison Card Canvas Subcomponent (256x256 logical space)
// ============================================================================
const ActionComparisonCanvas: React.FC<{
  entry: AnalyzedActionEntry;
  transform: ActionCalibrationTransform;
  refGhostCanvas: HTMLCanvasElement | null;
  refTransform: ActionCalibrationTransform;
  frameTick: number;
  isPlaying: boolean;
  showGhost: boolean;
  ghostOpacity: number;
  showRulers: boolean;
  protectBounds: boolean;
  targetHeightPx: number;
  targetFootY: number;
  flipX: boolean;
  canvasSizePx?: number;
  interactive?: boolean;
  onInteractiveNudge?: (dx: number, dy: number) => void;
  onInteractiveWheelScale?: (deltaPct: number) => void;
}> = ({
  entry,
  transform,
  refGhostCanvas,
  refTransform,
  frameTick,
  isPlaying,
  showGhost,
  ghostOpacity,
  showRulers,
  protectBounds,
  targetHeightPx,
  targetFootY,
  flipX,
  canvasSizePx = 164,
  interactive = false,
  onInteractiveNudge,
  onInteractiveWheelScale,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; origOx: number; origOy: number } | null>(
    null
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 256, 256);

    // 1. Rulers & safe box
    if (showRulers) {
      ctx.save();
      if (protectBounds) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(6.5, 6.5, 243, 243);
        ctx.setLineDash([]);
      }

      // Vertical center axis X = 128
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(128.5, 8);
      ctx.lineTo(128.5, 248);
      ctx.stroke();

      // Reference head top line
      const headTopY = Math.max(4, Math.min(248, targetFootY - targetHeightPx));
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(6, headTopY + 0.5);
      ctx.lineTo(250, headTopY + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(125, 211, 252, 0.88)';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(`頭頂 H=${targetHeightPx}px`, 8, Math.max(14, headTopY - 4));

      // Ground foot baseline Y = targetFootY (default 228)
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, targetFootY + 0.5);
      ctx.lineTo(252, targetFootY + 0.5);
      ctx.stroke();

      // Anchor crosshair at (128, targetFootY)
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(128, targetFootY, 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(110, 231, 183, 0.9)';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(`腳底 Y=${targetFootY}`, 8, Math.min(252, targetFootY + 13));
      ctx.restore();
    }

    // 2. Reference Ghost Silhouette + Active Action Sprite
    ctx.save();
    if (flipX) {
      ctx.translate(256, 0);
      ctx.scale(-1, 1);
    }

    if (showGhost && refGhostCanvas && entry.metrics) {
      ctx.save();
      ctx.globalAlpha = ghostOpacity;
      drawTransformedCell256(ctx, refGhostCanvas, entry.metrics, 0, refTransform, true);
      ctx.restore();
    }

    if (entry.img && entry.metrics) {
      const fCount = Math.max(1, entry.metrics.frameCount);
      const idx = isPlaying ? frameTick % fCount : frameTick % fCount;
      drawTransformedCell256(ctx, entry.img, entry.metrics, idx, transform, false);
    }
    ctx.restore();
  }, [
    entry,
    transform,
    refGhostCanvas,
    refTransform,
    frameTick,
    isPlaying,
    showGhost,
    ghostOpacity,
    showRulers,
    protectBounds,
    targetHeightPx,
    targetFootY,
    flipX,
  ]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !interactive || !onInteractiveWheelScale) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const step = ev.deltaY < 0 ? 0.5 : -0.5;
      onInteractiveWheelScale(step);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [interactive, onInteractiveWheelScale]);

  return (
    <canvas
      ref={canvasRef}
      width={256}
      height={256}
      style={{ width: canvasSizePx, height: canvasSizePx }}
      onPointerDown={(e) => {
        if (!interactive || !onInteractiveNudge) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          origOx: transform.offsetX,
          origOy: transform.offsetY,
        };
      }}
      onPointerMove={(e) => {
        if (!interactive || !onInteractiveNudge || !dragRef.current) return;
        const ratio = 256 / Math.max(1, canvasSizePx);
        const rawDx = (e.clientX - dragRef.current.startX) * ratio * (flipX ? -1 : 1);
        const rawDy = (e.clientY - dragRef.current.startY) * ratio;
        onInteractiveNudge(
          Math.round(dragRef.current.origOx + rawDx),
          Math.round(dragRef.current.origOy + rawDy)
        );
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      className={`rounded border border-[#2A3244] bg-checkerboard-sm block shrink-0 select-none ${
        interactive ? 'cursor-move' : ''
      }`}
    />
  );
};

// ============================================================================
// Main Same-Character All-Actions Size Comparison & Stabilization View
// ============================================================================
export interface CharacterSizeCalibratorViewProps {
  initialCharId?: string;
  githubToken: string;
  onChangeGithubToken: (token: string) => void;
  onSelectCharId?: (charId: string) => void;
  onNotify: (msg: string) => void;
  onSavedToGame?: () => void;
  refreshSignal?: number;
}

export const CharacterSizeCalibratorView: React.FC<CharacterSizeCalibratorViewProps> = ({
  initialCharId,
  githubToken,
  onChangeGithubToken,
  onSelectCharId,
  onNotify,
  onSavedToGame,
  refreshSignal = 0,
}) => {
  const [storage, setStorage] = useState<StudioStorageData>(() => loadStudioStorage());
  const [idbMap, setIdbMap] = useState<Record<string, CustomSheetRecord>>({});
  const [persistedTransforms, setPersistedTransforms] = useState<
    Record<string, ActionCalibrationTransform>
  >(() => loadCalibratorTransforms());
  const [workingTransforms, setWorkingTransforms] = useState<
    Record<string, ActionCalibrationTransform>
  >(() => loadCalibratorTransforms());
  const [cloudCfg, setCloudCfg] = useState(() => loadCloudSyncCfg());
  const [showCloudBar, setShowCloudBar] = useState(false);

  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCharId, setSelectedCharId] = useState<string>(initialCharId || 'kuromi');
  const [focusedActionId, setFocusedActionId] = useState<string>('');

  // Calibration & Ruler Controls
  const [refActionId, setRefActionId] = useState<string>('');
  const [measureMode, setMeasureMode] = useState<HeightMeasureMode>('stance');
  const [targetHeightPx, setTargetHeightPx] = useState<number>(182);
  const [targetFootY, setTargetFootY] = useState<number>(228);
  const [alignCenterX, setAlignCenterX] = useState<boolean>(true);
  const [protectBounds, setProtectBounds] = useState<boolean>(true);

  // Playback & Visual Overlay Controls
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [previewFps, setPreviewFps] = useState<number>(10);
  const [frameTick, setFrameTick] = useState<number>(0);
  const [showGhost, setShowGhost] = useState<boolean>(true);
  const [ghostOpacity, setGhostOpacity] = useState<number>(0.36);
  const [showRulers, setShowRulers] = useState<boolean>(true);
  const [flipX, setFlipX] = useState<boolean>(false);

  const [analyzedMap, setAnalyzedMap] = useState<Record<string, AnalyzedActionEntry>>({});
  const [isSavingLocal, setIsSavingLocal] = useState(false);
  const [isPushingCloud, setIsPushingCloud] = useState(false);
  const [cacheBust, setCacheBust] = useState<number>(() => Date.now());

  // Sync external initialCharId prop
  useEffect(() => {
    if (initialCharId && initialCharId !== selectedCharId) {
      setSelectedCharId(initialCharId);
    }
  }, [initialCharId]);

  useEffect(() => {
    if (githubToken && githubToken !== cloudCfg.token) {
      setCloudCfg((prev) => ({ ...prev, token: githubToken }));
    }
  }, [githubToken, cloudCfg.token]);

  const reloadAllData = useCallback(async () => {
    const [latestIdb, latestStorage, latestCalib] = await Promise.all([
      LocalSpriteDB.getAllSheets(),
      Promise.resolve(loadStudioStorage()),
      Promise.resolve(loadCalibratorTransforms()),
    ]);
    setIdbMap(latestIdb);
    setStorage(latestStorage);
    setPersistedTransforms(latestCalib);
    setWorkingTransforms((prev) => ({ ...latestCalib, ...prev }));
  }, []);

  useEffect(() => {
    reloadAllData();
  }, [reloadAllData, refreshSignal]);

  const { characters } = useMemo(() => loadMergedCatalog(storage, idbMap), [storage, idbMap]);

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return characters.filter((c) => {
      if (roleFilter !== 'all' && c.role !== roleFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.enemyKey && c.enemyKey.toLowerCase().includes(q))
      );
    });
  }, [characters, roleFilter, searchQuery]);

  const activeChar: StudioCharacter | undefined = useMemo(
    () => characters.find((c) => c.id === selectedCharId) || filteredCharacters[0] || characters[0],
    [characters, filteredCharacters, selectedCharId]
  );

  // Shared 60fps synchronized animation clock for all cards on the wall
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const startTs = performance.now();
    let lastTick = -1;
    const step = (now: number) => {
      const idx = Math.floor(((now - startTs) / 1000) * Math.max(1, previewFps));
      if (idx !== lastTick) {
        lastTick = idx;
        setFrameTick(idx);
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, previewFps]);

  // Load & analyze every action sheet of activeChar from its clean base source
  useEffect(() => {
    if (!activeChar) return;
    let cancelled = false;

    const defaultRef = activeChar.actions[0]?.id || '';
    setRefActionId((prev) =>
      activeChar.actions.some((a) => a.id === prev) ? prev : defaultRef
    );
    setFocusedActionId((prev) =>
      activeChar.actions.some((a) => a.id === prev) ? prev : defaultRef
    );

    const initialMap: Record<string, AnalyzedActionEntry> = {};
    for (const act of activeChar.actions) {
      initialMap[act.id] = {
        action: act,
        img: null,
        ghostCanvas: null,
        metrics: null,
        loading: true,
        error: false,
        baseSourceKind: 'builtin',
      };
    }
    setAnalyzedMap(initialMap);

    (async () => {
      for (const act of activeChar.actions) {
        if (cancelled) return;
        const sk = act.sheetKey;
        const rawBaseRec = idbMap[`raw_base:${sk}`];
        const curRec = idbMap[sk];
        const hasSavedCalib = Boolean(persistedTransforms[sk]);

        let primaryUrl = '';
        let fallbackUrl = '';
        let baseKind: 'builtin' | 'custom' = 'builtin';

        if (rawBaseRec?.dataUrl) {
          primaryUrl = rawBaseRec.dataUrl;
          baseKind = rawBaseRec.actionId === '__custom__' ? 'custom' : 'builtin';
        } else if (curRec?.dataUrl && !hasSavedCalib) {
          primaryUrl = curRec.dataUrl;
          baseKind = 'custom';
        } else {
          primaryUrl = resolveAssetUrl(act.file, cacheBust);
          fallbackUrl = curRec?.dataUrl || '';
          baseKind = act.builtin ? 'builtin' : 'custom';
        }

        try {
          let img: HTMLImageElement;
          try {
            img = await loadImage(primaryUrl);
          } catch {
            if (fallbackUrl) {
              img = await loadImage(fallbackUrl);
            } else {
              throw new Error('load failed');
            }
          }
          if (cancelled) return;
          const { metrics, stanceGhostCanvas } = analyzeImageSheetMetrics(
            img,
            act.cols,
            act.rows,
            act.frameCount
          );
          setAnalyzedMap((prev) => ({
            ...prev,
            [act.id]: {
              action: act,
              img,
              ghostCanvas: stanceGhostCanvas,
              metrics,
              loading: false,
              error: false,
              baseSourceKind: baseKind,
            },
          }));
        } catch {
          if (cancelled) return;
          setAnalyzedMap((prev) => ({
            ...prev,
            [act.id]: {
              action: act,
              img: null,
              ghostCanvas: null,
              metrics: null,
              loading: false,
              error: true,
              baseSourceKind: baseKind,
            },
          }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeChar, idbMap, persistedTransforms, cacheBust]);

  const refEntry = useMemo(
    () => (refActionId ? analyzedMap[refActionId] : undefined),
    [analyzedMap, refActionId]
  );

  const getTransformFor = useCallback(
    (sheetKey: string): ActionCalibrationTransform =>
      workingTransforms[sheetKey] || IDENTITY_TRANSFORM,
    [workingTransforms]
  );

  // Auto-sync targetHeightPx when Reference Action finishes loading (or user changes Reference Action / measureMode)
  useEffect(() => {
    if (!refEntry?.metrics) return;
    const refT = workingTransforms[refEntry.action.sheetKey] || IDENTITY_TRANSFORM;
    const rawH = getMeasuredRawHeight(refEntry.metrics, measureMode);
    const effH = Math.round(rawH * (refT.scalePct / 100));
    if (effH >= 32 && effH <= 248) {
      setTargetHeightPx(effH);
    }
  }, [refEntry?.metrics, refActionId, measureMode]);

  const updateActionTransform = useCallback(
    (sheetKey: string, patch: Partial<ActionCalibrationTransform>) => {
      setWorkingTransforms((prev) => {
        const cur = prev[sheetKey] || IDENTITY_TRANSFORM;
        const next: ActionCalibrationTransform = {
          scalePct:
            patch.scalePct !== undefined
              ? Math.max(35, Math.min(240, Math.round(patch.scalePct * 10) / 10))
              : cur.scalePct,
          offsetX:
            patch.offsetX !== undefined
              ? Math.max(-128, Math.min(128, Math.round(patch.offsetX)))
              : cur.offsetX,
          offsetY:
            patch.offsetY !== undefined
              ? Math.max(-128, Math.min(128, Math.round(patch.offsetY)))
              : cur.offsetY,
        };
        return { ...prev, [sheetKey]: next };
      });
    },
    []
  );

  // Auto-stabilize ALL actions of activeChar to targetHeightPx & targetFootY
  const handleAutoStabilizeAll = useCallback(() => {
    if (!activeChar) return;
    const nextMap = { ...workingTransforms };
    let count = 0;
    for (const act of activeChar.actions) {
      const entry = analyzedMap[act.id];
      if (!entry?.metrics) continue;
      // Keep reference action at its current scale if its height already equals targetHeightPx, while still aligning its foot/center!
      nextMap[act.sheetKey] = computeStabilizedTransform(entry.metrics, {
        measureMode,
        targetHeightPx,
        targetFootY,
        alignCenterX,
        protectBounds,
      });
      count++;
    }
    setWorkingTransforms(nextMap);
    onNotify(
      `⚡ 已自動對齊「${activeChar.name}」全部 ${count} 組動作至基準身高 ${targetHeightPx}px · 腳底 Y=${targetFootY}（請確認預覽後點擊「套用並儲存至本機遊戲」）`
    );
  }, [
    activeChar,
    analyzedMap,
    workingTransforms,
    measureMode,
    targetHeightPx,
    targetFootY,
    alignCenterX,
    protectBounds,
    onNotify,
  ]);

  // Align ONLY feet to targetFootY without altering 100% scale
  const handleAlignFeetOnlyAll = useCallback(() => {
    if (!activeChar) return;
    const nextMap = { ...workingTransforms };
    let count = 0;
    for (const act of activeChar.actions) {
      const entry = analyzedMap[act.id];
      if (!entry?.metrics) continue;
      nextMap[act.sheetKey] = computeStabilizedTransform(entry.metrics, {
        measureMode,
        targetHeightPx,
        targetFootY,
        alignCenterX,
        protectBounds,
        scaleOnlyFoot: true,
      });
      count++;
    }
    setWorkingTransforms(nextMap);
    onNotify(`🦶 已將「${activeChar.name}」全部 ${count} 組動作統一貼齊腳底線 Y=${targetFootY}`);
  }, [
    activeChar,
    analyzedMap,
    workingTransforms,
    measureMode,
    targetHeightPx,
    targetFootY,
    alignCenterX,
    protectBounds,
    onNotify,
  ]);

  const handleStabilizeSingleAction = useCallback(
    (act: StudioActionItem) => {
      const entry = analyzedMap[act.id];
      if (!entry?.metrics) return;
      const solved = computeStabilizedTransform(entry.metrics, {
        measureMode,
        targetHeightPx,
        targetFootY,
        alignCenterX,
        protectBounds,
      });
      setWorkingTransforms((prev) => ({ ...prev, [act.sheetKey]: solved }));
    },
    [analyzedMap, measureMode, targetHeightPx, targetFootY, alignCenterX, protectBounds]
  );

  const handleResetAllCharActions = useCallback(() => {
    if (!activeChar) return;
    const nextMap = { ...workingTransforms };
    for (const act of activeChar.actions) {
      nextMap[act.sheetKey] = { ...IDENTITY_TRANSFORM };
    }
    setWorkingTransforms(nextMap);
    onNotify(`已將「${activeChar.name}」全部動作重設為原始 100% 大小（點擊儲存即可寫回）`);
  }, [activeChar, workingTransforms, onNotify]);

  // Count unsaved or active calibrated actions on activeChar
  const { pendingChangesCount, activeCalibratedCount, stableCount } = useMemo(() => {
    if (!activeChar) return { pendingChangesCount: 0, activeCalibratedCount: 0, stableCount: 0 };
    let pending = 0;
    let calibrated = 0;
    let stable = 0;
    for (const act of activeChar.actions) {
      const sk = act.sheetKey;
      const w = workingTransforms[sk] || IDENTITY_TRANSFORM;
      const p = persistedTransforms[sk] || IDENTITY_TRANSFORM;
      if (
        Math.abs(w.scalePct - p.scalePct) >= 0.05 ||
        Math.round(w.offsetX) !== Math.round(p.offsetX) ||
        Math.round(w.offsetY) !== Math.round(p.offsetY)
      ) {
        pending++;
      }
      if (!isIdentityTransform(w)) calibrated++;
      const entry = analyzedMap[act.id];
      if (entry?.metrics) {
        const ev = evaluateActionCalibration(
          entry.metrics,
          w,
          measureMode,
          targetHeightPx,
          targetFootY
        );
        if (ev.isStable) stable++;
      }
    }
    return {
      pendingChangesCount: pending,
      activeCalibratedCount: calibrated,
      stableCount: stable,
    };
  }, [
    activeChar,
    workingTransforms,
    persistedTransforms,
    analyzedMap,
    measureMode,
    targetHeightPx,
    targetFootY,
  ]);

  // Save calibrated 256x256 sheets of activeChar to LocalSpriteDB + localStorage + BroadcastChannel
  const persistCalibrationsToLocalGame = useCallback(async (): Promise<number> => {
    if (!activeChar) return 0;
    const nextPersisted = { ...persistedTransforms };
    const nextIdb = { ...idbMap };
    let writtenCount = 0;

    for (const act of activeChar.actions) {
      const sk = act.sheetKey;
      const entry = analyzedMap[act.id];
      if (!entry?.img || !entry?.metrics) continue;

      const w = workingTransforms[sk] || IDENTITY_TRANSFORM;
      const wasCalibrated = Boolean(persistedTransforms[sk]);

      if (isIdentityTransform(w)) {
        if (wasCalibrated) {
          const rawKey = `raw_base:${sk}`;
          const rawRec = nextIdb[rawKey];
          if (rawRec && rawRec.actionId === '__custom__') {
            const restored: CustomSheetRecord = {
              sheetKey: sk,
              actionId: act.id,
              dataUrl: rawRec.dataUrl,
              cols: act.cols,
              rows: act.rows,
              frameCount: act.frameCount,
              fps: act.fps,
              anchorX: 128,
              anchorY: 228,
              loop: act.loop,
              trigger: act.trigger,
              condition: act.condition,
              fx: act.fx,
              updatedAt: Date.now(),
            };
            await LocalSpriteDB.putSheet(restored);
            nextIdb[sk] = restored;
          } else if (act.builtin) {
            await LocalSpriteDB.deleteSheet(sk);
            delete nextIdb[sk];
          }
          await LocalSpriteDB.deleteSheet(rawKey);
          delete nextIdb[rawKey];
          delete nextPersisted[sk];
          writtenCount++;
        }
        continue;
      }

      // Backup uncalibrated base image once so repeated adjustments stay 100% lossless!
      const rawKey = `raw_base:${sk}`;
      if (!nextIdb[rawKey]) {
        let baseDataUrl = '';
        if (nextIdb[sk]?.dataUrl && !wasCalibrated) {
          baseDataUrl = nextIdb[sk].dataUrl;
        } else {
          const tmp = document.createElement('canvas');
          tmp.width = entry.img.naturalWidth;
          tmp.height = entry.img.naturalHeight;
          tmp.getContext('2d')!.drawImage(entry.img, 0, 0);
          baseDataUrl = tmp.toDataURL('image/png');
        }
        const rawRec: CustomSheetRecord = {
          sheetKey: rawKey,
          actionId: entry.baseSourceKind === 'custom' ? '__custom__' : '__builtin__',
          dataUrl: baseDataUrl,
          cols: act.cols,
          rows: act.rows,
          frameCount: act.frameCount,
          fps: act.fps,
          anchorX: 128,
          anchorY: 228,
          updatedAt: Date.now(),
        };
        await LocalSpriteDB.putSheet(rawRec);
        nextIdb[rawKey] = rawRec;
      }

      const calibratedDataUrl = await renderCalibratedSheetDataUrl(entry.img, entry.metrics, w);
      const outRec: CustomSheetRecord = {
        sheetKey: sk,
        actionId: act.id,
        dataUrl: calibratedDataUrl,
        cols: act.cols,
        rows: act.rows,
        frameCount: act.frameCount,
        fps: act.fps,
        anchorX: 128,
        anchorY: 228,
        loop: act.loop,
        trigger: act.trigger,
        condition: act.condition,
        fx: act.fx,
        updatedAt: Date.now(),
      };
      await LocalSpriteDB.putSheet(outRec);
      nextIdb[sk] = outRec;
      nextPersisted[sk] = { ...w, updatedAt: Date.now() };
      writtenCount++;
    }

    saveCalibratorTransforms(nextPersisted);
    setPersistedTransforms(nextPersisted);
    setIdbMap(nextIdb);
    saveStudioStorage(storage); // Broadcasts live update to index.html!
    setCacheBust(Date.now());
    onSavedToGame?.();
    return writtenCount;
  }, [
    activeChar,
    analyzedMap,
    workingTransforms,
    persistedTransforms,
    idbMap,
    storage,
    onSavedToGame,
  ]);

  const handleSaveToGameClick = async () => {
    if (!activeChar || isSavingLocal) return;
    setIsSavingLocal(true);
    try {
      const count = await persistCalibrationsToLocalGame();
      onNotify(
        count > 0
          ? `✅ 已將「${activeChar.name}」共 ${count} 組動作穩定大小並寫入本機遊戲（256×256 標準格，立即生效）！`
          : `「${activeChar.name}」目前所有動作皆為原始 100% 狀態，無須額外覆寫`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存大小校正至本機遊戲失敗');
    } finally {
      setIsSavingLocal(false);
    }
  };

  const handlePushCalibratedToCloud = async () => {
    if (!activeChar || isPushingCloud) return;
    if (!cloudCfg.token.trim()) {
      setShowCloudBar(true);
      onNotify('請先於雲端設定列填入 GitHub Token (ghp_...) 以推送覆寫雲端精靈表');
      return;
    }
    setIsPushingCloud(true);
    try {
      await persistCalibrationsToLocalGame();
      const freshIdb = await LocalSpriteDB.getAllSheets();
      let pushed = 0;
      for (const act of activeChar.actions) {
        const w = workingTransforms[act.sheetKey];
        const rec = freshIdb[act.sheetKey];
        if (!rec?.dataUrl || isIdentityTransform(w)) continue;
        await pushSheetAndManifestToCloud({
          repoFull: cloudCfg.repo,
          branch: cloudCfg.branch,
          token: cloudCfg.token,
          sheetKey: act.sheetKey,
          targetFilePath: act.file,
          pngOrWebpDataUrl: rec.dataUrl,
          cols: act.cols,
          rows: act.rows,
          frameCount: act.frameCount,
          characters,
          storage,
        });
        pushed++;
      }
      onNotify(
        pushed > 0
          ? `☁️ 已將「${activeChar.name}」共 ${pushed} 組穩定後動作推送覆寫至 GitHub 雲端！`
          : '目前尚無非 100% 的調整動作需要推送雲端'
      );
    } catch (err) {
      setShowCloudBar(true);
      onNotify(err instanceof Error ? err.message : '推送雲端失敗');
    } finally {
      setIsPushingCloud(false);
    }
  };

  const roleBadgeClass = (role: CharacterRole) => {
    if (role === 'hero') return 'bg-blue-500/20 text-blue-300 border-blue-500/40';
    if (role === 'boss') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    if (role === 'custom') return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  };

  const roleLabel = (role: CharacterRole) => {
    if (role === 'hero') return '主角';
    if (role === 'boss') return 'BOSS';
    if (role === 'custom') return '自訂';
    return '怪物';
  };

  const focusedEntry = useMemo(() => {
    if (!activeChar) return undefined;
    return (
      analyzedMap[focusedActionId] ||
      (activeChar.actions[0] ? analyzedMap[activeChar.actions[0].id] : undefined)
    );
  }, [activeChar, analyzedMap, focusedActionId]);

  const focusedTransform = focusedEntry
    ? getTransformFor(focusedEntry.action.sheetKey)
    : IDENTITY_TRANSFORM;
  const focusedEval = evaluateActionCalibration(
    focusedEntry?.metrics || null,
    focusedTransform,
    measureMode,
    targetHeightPx,
    targetFootY
  );
  const refTransform = refEntry ? getTransformFor(refEntry.action.sheetKey) : IDENTITY_TRANSFORM;

  return (
    <div className="h-full w-full flex flex-col bg-[#0C0E12] text-[#E8ECF2] overflow-hidden">
      {/* Top Calibration Action Bar */}
      <div className="px-4 py-2.5 border-b border-[#242935] bg-[#13161D] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <Ruler className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="text-xs font-semibold text-white whitespace-nowrap">
            同一角色全動作大小比對 ＆ 穩定校正台
          </span>
          {activeChar && (
            <span className="px-2 py-0.5 text-[11px] font-mono-num rounded bg-[#0C0E12] border border-[#262F40] text-cyan-300">
              {activeChar.name} · 穩定達標 {stableCount}/{activeChar.actions.length} 組
            </span>
          )}
          {pendingChangesCount > 0 && (
            <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-amber-500/20 border border-amber-500/40 text-amber-200">
              尚有 {pendingChangesCount} 組調整未儲存
            </span>
          )}
        </div>

        {/* Playback + Overlay + One-Click Stabilize + Save Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-[#0E1117] border border-[#283040] rounded-md px-2 py-1">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="px-2 py-0.5 text-xs font-medium rounded bg-[#1B2230] hover:bg-[#263044] text-white flex items-center gap-1"
              title={isPlaying ? '暫停全動作同步播放（定格比對站姿幀）' : '全動作同步連續播放'}
            >
              {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {isPlaying ? '同步播放中' : `定格 F${(frameTick % 10) + 1}`}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setFrameTick(0);
              }}
              className={`px-1.5 py-0.5 text-[11px] font-mono-num rounded ${
                !isPlaying && frameTick % 10 === 0
                  ? 'bg-cyan-600/30 text-cyan-200 border border-cyan-500/50'
                  : 'text-[#94A0B4] hover:text-white'
              }`}
              title="鎖定全部動作於第 1 幀（起手站姿幀），最容易比對頭身比例！"
            >
              鎖定F1
            </button>
            <input
              type="range"
              min={4}
              max={24}
              step={1}
              value={previewFps}
              onChange={(e) => setPreviewFps(Number(e.target.value))}
              className="w-14"
              title={`同步預覽速度 ${previewFps} FPS`}
            />
            <span className="text-[10px] font-mono-num text-[#8D96A5]">{previewFps}fps</span>
          </div>

          <button
            type="button"
            onClick={() => setShowGhost((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded border flex items-center gap-1 transition-colors ${
              showGhost
                ? 'bg-cyan-600/20 border-cyan-500/60 text-cyan-200'
                : 'bg-[#1A1F2B] border-[#2D3648] text-[#94A0B4]'
            }`}
            title="在每個動作背後疊加基準動作（如待機 Idle）的半透明剪影，一眼看出大小差異"
          >
            <Eye className="w-3.5 h-3.5" />
            基準殘影
          </button>

          <button
            type="button"
            onClick={() => setShowRulers((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded border flex items-center gap-1 transition-colors ${
              showRulers
                ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-200'
                : 'bg-[#1A1F2B] border-[#2D3648] text-[#94A0B4]'
            }`}
            title="顯示頭頂基準尺規線 (H) 與統一腳底接地線 (Y=228)"
          >
            <Crosshair className="w-3.5 h-3.5" />
            頭頂／腳底線
          </button>

          <button
            type="button"
            onClick={handleAutoStabilizeAll}
            className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 transition-colors shadow-sm"
            title="依據基準身高與腳底線 Y=228，自動計算並統一此角色所有動作的縮放比例與接地位置！"
          >
            <Sparkles className="w-3.5 h-3.5" />
            一鍵穩定全動作大小＋腳底
          </button>

          <button
            type="button"
            onClick={handleAlignFeetOnlyAll}
            className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1A1F2B] hover:bg-[#242C3D] border border-[#2D3648] text-[#D2D8E2] transition-colors"
            title="保持 100% 原始縮放，僅將全部動作腳底統一貼齊 Y=228"
          >
            僅貼齊腳底
          </button>

          <button
            type="button"
            disabled={isSavingLocal}
            onClick={handleSaveToGameClick}
            className="px-3 py-1.5 text-xs font-semibold rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white flex items-center gap-1.5 transition-colors shadow-sm"
            title="將調整後的標準 256×256 精靈表寫入本機遊戲資料庫，遊戲端免重整立即生效！"
          >
            {isSavingLocal ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            套用並儲存至本機遊戲
            {activeCalibratedCount > 0 ? ` (${activeCalibratedCount})` : ''}
          </button>

          <button
            type="button"
            disabled={isPushingCloud}
            onClick={handlePushCalibratedToCloud}
            className="px-2.5 py-1.5 text-xs font-medium rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/45 text-sky-200 flex items-center gap-1 transition-colors"
            title="將此角色穩定後的精靈表 (.webp) 與 cloud_manifest.json 同步推送至 GitHub"
          >
            {isPushingCloud ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5" />
            )}
            推送雲端
          </button>

          <button
            type="button"
            onClick={handleResetAllCharActions}
            className="p-1.5 rounded bg-[#1A1F2B] hover:bg-red-500/15 border border-[#2D3648] text-[#94A0B4] hover:text-red-200"
            title="將此角色所有動作回復為 100% 未縮放狀態"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Optional Cloud Token Bar */}
      {showCloudBar && (
        <div className="px-4 py-2.5 border-b border-[#252C3B] bg-[#10141C] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-[#94A0B4]">
              <span>Repo</span>
              <input
                type="text"
                value={cloudCfg.repo}
                onChange={(e) => setCloudCfg(saveCloudSyncCfg({ repo: e.target.value }))}
                className="w-44 px-2 py-1 font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[#94A0B4]">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              <span>GitHub Token</span>
              <input
                type="password"
                value={cloudCfg.token}
                onChange={(e) => {
                  const val = e.target.value;
                  setCloudCfg(saveCloudSyncCfg({ token: val }));
                  onChangeGithubToken(val);
                }}
                placeholder="ghp_...（僅存本機瀏覽器）"
                className="w-52 px-2 py-1 font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white"
              />
            </label>
          </div>
          <button
            type="button"
            onClick={() => setShowCloudBar(false)}
            className="text-xs text-[#94A0B4] hover:text-white flex items-center gap-1"
          >
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            收合雲端設定
          </button>
        </div>
      )}

      {/* 3-Column Studio Body: Left Character & Baseline Rules | Center All-Actions Wall | Right 1:1 Superimpose Inspector */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT SIDEBAR: Character Selector + Reference Baseline Lock */}
        <aside className="w-[272px] shrink-0 border-r border-[#242935] bg-[#14171D] flex flex-col min-h-0">
          {/* Reference Baseline Rules Box */}
          {activeChar && (
            <div className="p-3 border-b border-[#242935] bg-[#11141B] space-y-2.5 shrink-0">
              <div className="text-xs font-semibold text-cyan-300 flex items-center justify-between">
                <span>📐 基準身高 ＆ 對齊鎖定</span>
                <span className="text-[10px] font-mono-num text-[#8D96A5]">256×256 標準格</span>
              </div>

              <label className="block space-y-1 text-[11px] text-[#94A0B4]">
                <span>基準比對動作（藍色殘影來源）</span>
                <select
                  value={refActionId}
                  onChange={(e) => setRefActionId(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-[#0B0D11] border border-[#2A3242] rounded text-white"
                >
                  {activeChar.actions.map((a, i) => (
                    <option key={a.id} value={a.id}>
                      #{i + 1} {a.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-[11px] text-[#94A0B4]">
                <span>各動作角色身高測量依據</span>
                <select
                  value={measureMode}
                  onChange={(e) => setMeasureMode(e.target.value as HeightMeasureMode)}
                  className="w-full px-2 py-1 text-xs bg-[#0B0D11] border border-[#2A3242] rounded text-white"
                >
                  <option value="stance">起手站姿幀 F1（推薦·排除劍氣干擾）</option>
                  <option value="early-median">前段中位數 (F1~F4)</option>
                  <option value="median">全影格中位數高度</option>
                  <option value="max">全影格最大總高度</option>
                </select>
              </label>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C6CDD9]">目標基準身高 (H)</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={60}
                      max={236}
                      value={targetHeightPx}
                      onChange={(e) =>
                        setTargetHeightPx(Math.max(60, Math.min(236, Number(e.target.value) || 180)))
                      }
                      className="w-14 px-1 py-0.5 text-xs font-mono-num text-center bg-[#0B0D11] border border-[#2A3242] rounded text-cyan-300"
                    />
                    <span className="text-[10px] text-[#8D96A5]">px</span>
                  </div>
                </div>
                <input
                  type="range"
                  min={80}
                  max={228}
                  step={1}
                  value={targetHeightPx}
                  onChange={(e) => setTargetHeightPx(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C6CDD9]">統一腳底接地線 (Y)</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={170}
                      max={250}
                      value={targetFootY}
                      onChange={(e) =>
                        setTargetFootY(Math.max(170, Math.min(250, Number(e.target.value) || 228)))
                      }
                      className="w-14 px-1 py-0.5 text-xs font-mono-num text-center bg-[#0B0D11] border border-[#2A3242] rounded text-emerald-300"
                    />
                    <button
                      type="button"
                      onClick={() => setTargetFootY(228)}
                      className="px-1.5 py-0.5 text-[10px] rounded bg-[#1A202C] hover:bg-[#252E40] text-[#94A0B4] hover:text-white"
                      title="重設為遊戲標準腳底錨點 Y=228"
                    >
                      228
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-0.5">
                <label className="flex items-center gap-1.5 text-[11px] text-[#C6CDD9] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={alignCenterX}
                    onChange={(e) => setAlignCenterX(e.target.checked)}
                    className="rounded border-[#343C4D]"
                  />
                  自動置中起手重心軸 (X = 128)
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-[#C6CDD9] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={protectBounds}
                    onChange={(e) => setProtectBounds(e.target.checked)}
                    className="rounded border-[#343C4D]"
                  />
                  防爆框保護（全影格保留 ≥6px 邊距）
                </label>
              </div>
            </div>
          )}

          {/* Character Search & Role Filter */}
          <div className="p-2.5 border-b border-[#222733] space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#737D8F] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="切換角色比對全動作..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0E1015] border border-[#2A3140] rounded-md text-white placeholder:text-[#5F697B] focus:outline-none focus:border-blue-500"
              />
            </div>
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
                  onClick={() => setRoleFilter(tab.id)}
                  className={`py-1 text-[11px] font-medium rounded border transition-colors ${
                    roleFilter === tab.id
                      ? 'bg-blue-600/25 border-blue-500 text-white'
                      : 'bg-[#0F1115] border-[#252B37] text-[#8D96A5] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Character Roster List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredCharacters.map((ch) => {
              const isSelected = activeChar?.id === ch.id;
              const calibCount = ch.actions.filter(
                (a) => !isIdentityTransform(workingTransforms[a.sheetKey])
              ).length;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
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
                    <div className="text-[10px] font-mono-num text-[#7D8798] mt-0.5">
                      共 {ch.actions.length} 組動作
                      {calibCount > 0 ? ` · 已調校 ${calibCount} 組` : ''}
                    </div>
                  </div>
                  {calibCount > 0 && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* CENTER WALL: All Actions Side-by-Side Comparison Grid */}
        <div className="flex-1 overflow-y-auto p-4 min-w-0">
          {activeChar && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5">
              {activeChar.actions.map((act, idx) => {
                const entry = analyzedMap[act.id] || {
                  action: act,
                  img: null,
                  ghostCanvas: null,
                  metrics: null,
                  loading: true,
                  error: false,
                  baseSourceKind: 'builtin' as const,
                };
                const t = getTransformFor(act.sheetKey);
                const ev = evaluateActionCalibration(
                  entry.metrics,
                  t,
                  measureMode,
                  targetHeightPx,
                  targetFootY
                );
                const isFocused = focusedEntry?.action.id === act.id;
                const isRef = refActionId === act.id;
                const modified = !isIdentityTransform(t);

                return (
                  <div
                    key={act.id}
                    onClick={() => setFocusedActionId(act.id)}
                    className={`rounded-lg border p-3 flex flex-col gap-2.5 transition-colors cursor-pointer ${
                      isFocused
                        ? 'bg-[#161C28] border-blue-500 shadow-lg'
                        : 'bg-[#131720] hover:bg-[#171C27] border-[#252C3B]'
                    }`}
                  >
                    {/* Card Header (strictly 1-line height so side-by-side rulers align horizontally) */}
                    <div className="flex items-center justify-between gap-1.5 h-6">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-[#0B0D11] border border-[#262E3E] text-[#8D96A5] shrink-0">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          className="text-xs font-semibold text-white truncate"
                          title={act.label}
                        >
                          {act.label}
                        </span>
                        {isRef && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-cyan-500/20 border border-cyan-500/45 text-cyan-300 shrink-0">
                            基準
                          </span>
                        )}
                      </div>

                      {/* Stability Deviation Pill */}
                      {entry.metrics && (
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-mono-num rounded border shrink-0 flex items-center gap-1 ${
                            ev.isClipping
                              ? 'bg-red-500/20 border-red-500/50 text-red-200'
                              : ev.isStable
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                          }`}
                        >
                          {ev.isClipping ? (
                            <>
                              <AlertTriangle className="w-2.5 h-2.5" />
                              貼邊
                            </>
                          ) : ev.isStable ? (
                            <>
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              穩定
                            </>
                          ) : (
                            `${ev.heightDiffPct > 0 ? '+' : ''}${ev.heightDiffPct}%`
                          )}
                        </span>
                      )}
                    </div>

                    {/* 256x256 Comparison Canvas + Readout */}
                    <div className="flex flex-col items-center gap-1.5">
                      <div className="relative">
                        <ActionComparisonCanvas
                          entry={entry}
                          transform={t}
                          refGhostCanvas={refEntry?.ghostCanvas || null}
                          refTransform={refTransform}
                          frameTick={frameTick}
                          isPlaying={isPlaying}
                          showGhost={showGhost && !isRef}
                          ghostOpacity={ghostOpacity}
                          showRulers={showRulers}
                          protectBounds={protectBounds}
                          targetHeightPx={targetHeightPx}
                          targetFootY={targetFootY}
                          flipX={flipX}
                          canvasSizePx={168}
                        />
                        {entry.loading && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/50 rounded text-xs text-[#94A0B4]">
                            <Loader2 className="w-4 h-4 animate-spin mr-1" />
                            載入分析中
                          </div>
                        )}
                        {entry.error && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/60 rounded text-[11px] text-amber-300 px-2 text-center">
                            尚未上傳此動作圖表
                          </div>
                        )}
                      </div>

                      {entry.metrics && (
                        <div className="w-full flex items-center justify-between text-[10px] font-mono-num text-[#94A0B4] px-0.5">
                          <span>
                            身高 <strong className="text-white">{ev.effectiveHeight}px</strong> (
                            {ev.heightDiffPct >= 0 ? `+${ev.heightDiffPct}` : ev.heightDiffPct}%)
                          </span>
                          <span>
                            腳底 <strong className="text-emerald-300">Y={ev.effectiveFootY}</strong>
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Inline Scale & Offset Quick Controls */}
                    <div
                      className="space-y-1.5 pt-1 border-t border-[#222836]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateActionTransform(act.sheetKey, { scalePct: t.scalePct - 2 })
                          }
                          className="px-1.5 py-0.5 text-[11px] font-mono-num rounded bg-[#0D1016] hover:bg-[#1E2534] border border-[#283042] text-[#C6CDD9]"
                        >
                          -2%
                        </button>
                        <input
                          type="range"
                          min={50}
                          max={180}
                          step={0.5}
                          value={Math.min(180, Math.max(50, t.scalePct))}
                          onChange={(e) =>
                            updateActionTransform(act.sheetKey, { scalePct: Number(e.target.value) })
                          }
                          className="flex-1 min-w-0"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateActionTransform(act.sheetKey, { scalePct: t.scalePct + 2 })
                          }
                          className="px-1.5 py-0.5 text-[11px] font-mono-num rounded bg-[#0D1016] hover:bg-[#1E2534] border border-[#283042] text-[#C6CDD9]"
                        >
                          +2%
                        </button>
                        <span className="w-12 text-right text-[11px] font-mono-num text-blue-300 font-semibold">
                          {t.scalePct.toFixed(0)}%
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <div className="flex items-center gap-1 font-mono-num text-[#8D96A5]">
                          <span>ΔX:{t.offsetX}</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateActionTransform(act.sheetKey, { offsetY: t.offsetY - 1 })
                            }
                            className="px-1.5 py-0.5 rounded bg-[#0D1016] hover:bg-[#1E2534] border border-[#283042] text-white"
                            title="向上微調 1px"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateActionTransform(act.sheetKey, { offsetY: t.offsetY + 1 })
                            }
                            className="px-1.5 py-0.5 rounded bg-[#0D1016] hover:bg-[#1E2534] border border-[#283042] text-white"
                            title="向下微調 1px"
                          >
                            ↓
                          </button>
                          <span>ΔY:{t.offsetY}</span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStabilizeSingleAction(act)}
                            className="px-2 py-0.5 text-[11px] font-medium rounded bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/45 text-blue-200"
                            title="單獨將此動作對齊至基準身高與腳底線"
                          >
                            對齊基準
                          </button>
                          {modified && (
                            <button
                              type="button"
                              onClick={() =>
                                updateActionTransform(act.sheetKey, { ...IDENTITY_TRANSFORM })
                              }
                              className="px-1.5 py-0.5 text-[11px] rounded bg-[#191E2A] hover:bg-red-500/20 border border-[#2A3244] text-[#94A0B4] hover:text-red-200"
                              title="重設此動作縮放與偏移"
                            >
                              ↺
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT DOCK: 1:1 Superimpose Zoomed Inspector */}
        {focusedEntry && (
          <aside className="w-[324px] shrink-0 border-l border-[#242935] bg-[#14171D] flex flex-col min-h-0 overflow-y-auto p-3.5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Maximize2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span className="truncate">1:1 疊影精準微調台</span>
                </div>
                <div className="text-[11px] text-cyan-300 truncate mt-0.5">
                  {focusedEntry.action.label}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFlipX((v) => !v)}
                className={`p-1.5 rounded border ${
                  flipX
                    ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                    : 'bg-[#0E1117] border-[#283040] text-[#94A0B4] hover:text-white'
                }`}
                title="左右翻轉預覽檢查面向對稱性"
              >
                <FlipHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Interactive 256x256 Drag + Wheel Canvas */}
            <div className="flex flex-col items-center gap-1.5">
              <ActionComparisonCanvas
                entry={focusedEntry}
                transform={focusedTransform}
                refGhostCanvas={refEntry?.ghostCanvas || null}
                refTransform={refTransform}
                frameTick={frameTick}
                isPlaying={isPlaying}
                showGhost={showGhost}
                ghostOpacity={ghostOpacity}
                showRulers={showRulers}
                protectBounds={protectBounds}
                targetHeightPx={targetHeightPx}
                targetFootY={targetFootY}
                flipX={flipX}
                canvasSizePx={268}
                interactive
                onInteractiveNudge={(nextOx, nextOy) =>
                  updateActionTransform(focusedEntry.action.sheetKey, {
                    offsetX: nextOx,
                    offsetY: nextOy,
                  })
                }
                onInteractiveWheelScale={(deltaPct) =>
                  updateActionTransform(focusedEntry.action.sheetKey, {
                    scalePct: focusedTransform.scalePct + deltaPct,
                  })
                }
              />
              <div className="text-[10px] text-[#8D96A5] flex items-center gap-1">
                <Move className="w-3 h-3 text-blue-400" />
                滑鼠拖曳微調位置 · 滾輪微調縮放 (±0.5%)
              </div>
            </div>

            {/* Ghost Silhouette Opacity */}
            <div className="p-2.5 rounded bg-[#0E1015] border border-[#242A36] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#C6CDD9]">👻 基準殘影透明度</span>
                <span className="font-mono-num text-cyan-300">
                  {Math.round(ghostOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.8}
                step={0.05}
                value={ghostOpacity}
                onChange={(e) => setGhostOpacity(Number(e.target.value))}
                className="w-full"
              />
              <button
                type="button"
                onClick={() => setRefActionId(focusedEntry.action.id)}
                disabled={refActionId === focusedEntry.action.id}
                className="w-full py-1 text-[11px] font-medium rounded bg-[#181E2B] hover:bg-[#222B3D] disabled:opacity-45 border border-[#2B3448] text-cyan-200"
              >
                {refActionId === focusedEntry.action.id
                  ? '✓ 目前即為基準比對動作'
                  : '設此動作為基準比對動作'}
              </button>
            </div>

            {/* Precision Sliders: Scale %, Offset X, Offset Y */}
            <div className="p-3 rounded bg-[#0E1015] border border-[#242A36] space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#C6CDD9]">縮放比例（以腳底 128,228 為軸）</span>
                  <input
                    type="number"
                    min={35}
                    max={240}
                    step={0.5}
                    value={focusedTransform.scalePct}
                    onChange={(e) =>
                      updateActionTransform(focusedEntry.action.sheetKey, {
                        scalePct: Number(e.target.value) || 100,
                      })
                    }
                    className="w-16 px-1.5 py-0.5 text-xs font-mono-num text-center bg-[#14171D] border border-[#2C3444] rounded text-blue-300"
                  />
                </div>
                <input
                  type="range"
                  min={45}
                  max={200}
                  step={0.5}
                  value={Math.min(200, Math.max(45, focusedTransform.scalePct))}
                  onChange={(e) =>
                    updateActionTransform(focusedEntry.action.sheetKey, {
                      scalePct: Number(e.target.value),
                    })
                  }
                  className="w-full"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[11px] text-[#94A0B4]">
                  <span>水平微調 ΔX (px)</span>
                  <input
                    type="number"
                    min={-128}
                    max={128}
                    value={focusedTransform.offsetX}
                    onChange={(e) =>
                      updateActionTransform(focusedEntry.action.sheetKey, {
                        offsetX: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-2 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-[#94A0B4]">
                  <span>垂直微調 ΔY (px)</span>
                  <input
                    type="number"
                    min={-128}
                    max={128}
                    value={focusedTransform.offsetY}
                    onChange={(e) =>
                      updateActionTransform(focusedEntry.action.sheetKey, {
                        offsetY: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-2 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                  />
                </label>
              </div>

              {focusedEntry.metrics && (
                <div className="p-2 rounded bg-[#141822] border border-[#242C3D] text-[11px] font-mono-num space-y-1 text-[#94A0B4]">
                  <div className="flex justify-between">
                    <span>原始起手身高 / 校正後：</span>
                    <span className="text-white">
                      {Math.round(getMeasuredRawHeight(focusedEntry.metrics, measureMode))}px →{' '}
                      <strong className="text-cyan-300">{focusedEval.effectiveHeight}px</strong>
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>腳底接地線 / 中心軸：</span>
                    <span className="text-emerald-300">
                      Y={focusedEval.effectiveFootY} · X={focusedEval.effectiveCenterX}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>全影格最小安全邊距：</span>
                    <span
                      className={
                        focusedEval.minClearance < 2 ? 'text-red-300 font-bold' : 'text-emerald-300'
                      }
                    >
                      {focusedEval.minClearance} px
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleStabilizeSingleAction(focusedEntry.action)}
                  className="py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-white"
                >
                  自動對齊基準
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateActionTransform(focusedEntry.action.sheetKey, { ...IDENTITY_TRANSFORM })
                  }
                  className="py-1.5 text-xs rounded bg-[#1B212E] hover:bg-[#252D3F] border border-[#2C3548] text-[#C6CDD9]"
                >
                  重設 100%
                </button>
              </div>
            </div>

            {/* Frame-by-Frame Scrubber for Focused Action */}
            {focusedEntry.metrics && (
              <div className="p-2.5 rounded bg-[#0E1015] border border-[#242A36] space-y-2">
                <div className="text-[11px] font-medium text-[#C6CDD9] flex items-center justify-between">
                  <span>逐幀高度檢視（點擊單幀定格）</span>
                  <span className="font-mono-num text-[#7D8798]">
                    共 {focusedEntry.metrics.frameCount} 幀
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {focusedEntry.metrics.frames.map((fm) => {
                    const active =
                      !isPlaying &&
                      frameTick % focusedEntry.metrics!.frameCount === fm.index;
                    const scaledH = Math.round(fm.height * (focusedTransform.scalePct / 100));
                    return (
                      <button
                        key={fm.index}
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setFrameTick(fm.index);
                        }}
                        className={`py-1 px-1 rounded border text-[10px] font-mono-num flex flex-col items-center ${
                          active
                            ? 'bg-blue-600/30 border-blue-500 text-white'
                            : 'bg-[#14171D] border-[#262D3C] text-[#94A0B4] hover:text-white'
                        }`}
                      >
                        <span>F{fm.index + 1}</span>
                        <span className="text-[9px] text-[#7D8798]">{scaledH}px</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
