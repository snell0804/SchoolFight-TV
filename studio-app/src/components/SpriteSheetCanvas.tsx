import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudUpload,
  Grid3X3,
  Loader2,
  Magnet,
  Maximize2,
  Move,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Hash,
  Layers,
  LayoutGrid,
  Crosshair,
  ScanSearch,
} from 'lucide-react';
import type {
  CloudFileTarget,
  ExportBackground,
  ParticleLayerConfig,
  SheetConfig,
  SpriteFrame,
} from '../types/sprite';
import { computeSheetBounds } from '../utils/imageProcessing';
import { ParticleOverlayCanvas } from './ParticleOverlayCanvas';

interface SpriteSheetCanvasProps {
  frames: SpriteFrame[];
  selectedFrameId: string | null;
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  activeCloudTarget: CloudFileTarget | null;
  isSavingCloud: boolean;
  onSelectFrame: (id: string) => void;
  onUpdateFrame: (id: string, patch: Partial<SpriteFrame>) => void;
  onUpdateConfig: (patch: Partial<SheetConfig>) => void;
  onAutoPack: () => void;
  onRecenterAllFrames: () => void;
  onResetSelectedFrame: () => void;
  onResetAllFrames: () => void;
  onSaveOverwriteCloud: () => void;
}

type DragTool = 'move-cell' | 'nudge-sprite';

interface OnionSkinState {
  enabled: boolean;
  /** Number of previous frames to overlay (0–3) */
  prevCount: number;
  /** Number of next frames to overlay (0–3) */
  nextCount: number;
  /** Base opacity for nearest ±1 frame (0.1–0.85) */
  opacity: number;
  /** Whether to apply red/cyan tint or keep original colors */
  tinted: boolean;
  /** Apply to selected frame only or all visible frames */
  scope: 'selected' | 'all';
  /** Wrap around start/end of animation loop */
  loopWrap: boolean;
}

const ONION_FALLOFF = [1, 0.62, 0.36];

export const SpriteSheetCanvas: React.FC<SpriteSheetCanvasProps> = ({
  frames,
  selectedFrameId,
  config,
  particleConfig,
  activeCloudTarget,
  isSavingCloud,
  onSelectFrame,
  onUpdateFrame,
  onUpdateConfig,
  onAutoPack,
  onRecenterAllFrames,
  onResetSelectedFrame,
  onResetAllFrames,
  onSaveOverwriteCloud,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [dragTool, setDragTool] = useState<DragTool>('move-cell');
  const [onionSkin, setOnionSkin] = useState<OnionSkinState>({
    enabled: false,
    prevCount: 2,
    nextCount: 1,
    opacity: 0.42,
    tinted: true,
    scope: 'selected',
    loopWrap: true,
  });
  const [dragging, setDragging] = useState<{
    frameId: string;
    mode: DragTool | 'scale';
    startClientX: number;
    startClientY: number;
    origSheetX: number;
    origSheetY: number;
    origOffsetX: number;
    origOffsetY: number;
    origScale: number;
  } | null>(null);

  const bounds = useMemo(() => computeSheetBounds(frames, config), [frames, config]);
  const visibleFrames = useMemo(() => frames.filter((f) => f.visible), [frames]);

  // Fit zoom automatically when sheet dimensions change significantly on first load
  const fitToViewport = () => {
    const el = containerRef.current;
    if (!el) return;
    const availW = Math.max(200, el.clientWidth - 80);
    const availH = Math.max(200, el.clientHeight - 80);
    const fit = Math.min(availW / bounds.width, availH / bounds.height, 2);
    setZoom(Math.max(0.25, Math.min(3, Number(fit.toFixed(2)))));
  };

  useEffect(() => {
    fitToViewport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds.width > 0 && bounds.height > 0 && frames.length === 0]);

  // Keyboard arrow pixel nudging for selected frame
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selectedFrameId) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;

      e.preventDefault();
      const frame = frames.find((f) => f.id === selectedFrameId);
      if (!frame) return;
      const step = e.shiftKey ? 8 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;

      if (dragTool === 'move-cell') {
        onUpdateFrame(frame.id, {
          sheetX: Math.max(0, Math.round(frame.sheetX + dx)),
          sheetY: Math.max(0, Math.round(frame.sheetY + dy)),
        });
      } else {
        onUpdateFrame(frame.id, {
          offsetX: Math.round(frame.offsetX + dx),
          offsetY: Math.round(frame.offsetY + dy),
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedFrameId, frames, dragTool, onUpdateFrame]);

  useEffect(() => {
    if (!dragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const dx = (e.clientX - dragging.startClientX) / zoom;
      const dy = (e.clientY - dragging.startClientY) / zoom;

      if (dragging.mode === 'move-cell') {
        let nextX = Math.max(0, dragging.origSheetX + dx);
        let nextY = Math.max(0, dragging.origSheetY + dy);
        if (config.snapToGrid && config.gridSize > 1) {
          nextX = Math.round(nextX / config.gridSize) * config.gridSize;
          nextY = Math.round(nextY / config.gridSize) * config.gridSize;
        } else {
          nextX = Math.round(nextX);
          nextY = Math.round(nextY);
        }
        onUpdateFrame(dragging.frameId, { sheetX: nextX, sheetY: nextY });
      } else if (dragging.mode === 'nudge-sprite') {
        onUpdateFrame(dragging.frameId, {
          offsetX: Math.round(dragging.origOffsetX + dx),
          offsetY: Math.round(dragging.origOffsetY + dy),
        });
      } else if (dragging.mode === 'scale') {
        const delta = (dx + dy) / Math.max(64, config.cellWidth);
        const nextScale = Math.max(0.2, Math.min(3, Number((dragging.origScale + delta).toFixed(2))));
        onUpdateFrame(dragging.frameId, { scale: nextScale });
      }
    };

    const handlePointerUp = () => {
      setDragging(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragging, zoom, config.snapToGrid, config.gridSize, config.cellWidth, onUpdateFrame]);

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      setZoom((z) => Math.max(0.25, Math.min(4, Number((z + delta).toFixed(2)))));
    }
  };

  const bgChoices: { id: ExportBackground; label: string; swatch: string }[] = [
    { id: 'transparent', label: '透明', swatch: 'bg-checkerboard-sm' },
    { id: 'white', label: '純白', swatch: 'bg-white' },
    { id: 'green', label: '#00FF00', swatch: 'bg-[#00FF00]' },
  ];

  const outWidth = Math.round(bounds.width * config.globalScale);
  const outHeight = Math.round(bounds.height * config.globalScale);

  const canvasBgStyle: React.CSSProperties =
    config.background === 'white'
      ? { backgroundColor: '#FFFFFF' }
      : config.background === 'green'
        ? { backgroundColor: '#00FF00' }
        : {};

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0F1115]">
      {/* Canvas Sub-Toolbar */}
      <div className="h-11 px-4 border-b border-[#252A35] bg-[#14171D] flex items-center justify-between gap-4 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center p-0.5 bg-[#0F1115] border border-[#252A35] rounded-md">
            <button
              type="button"
              onClick={() => setDragTool('move-cell')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                dragTool === 'move-cell'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A0B4] hover:text-white'
              }`}
              title="拖移整個幀格在 Sprite Sheet 上的座標位置"
            >
              <Move className="w-3.5 h-3.5" />
              拖移幀排版
            </button>
            <button
              type="button"
              onClick={() => setDragTool('nudge-sprite')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                dragTool === 'nudge-sprite'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A0B4] hover:text-white'
              }`}
              title="微調角色在幀框內部的對齊偏移"
            >
              <Crosshair className="w-3.5 h-3.5" />
              微調幀內角色
            </button>
          </div>

          <div className="h-4 w-px bg-[#252A35] mx-1" />

          <button
            type="button"
            onClick={onAutoPack}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#D2D8E2] bg-[#1C2029] hover:bg-[#242A36] border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="依目前欄數與間距自動整齊重排所有幀"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-blue-400" />
            自動整齊重排
          </button>

          <button
            type="button"
            disabled={frames.length === 0}
            onClick={onRecenterAllFrames}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-200 bg-emerald-600/15 hover:bg-emerald-600/25 disabled:opacity-35 border border-emerald-500/35 rounded-md transition-colors whitespace-nowrap shrink-0"
            title="自動分析所有影格的角色輪廓與腳底重心並統一置中校正"
          >
            <ScanSearch className="w-3.5 h-3.5 text-emerald-400" />
            智慧置中校正
          </button>

          <button
            type="button"
            disabled={!selectedFrameId}
            onClick={onResetSelectedFrame}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#D2D8E2] bg-[#1C2029] hover:bg-[#242A36] disabled:opacity-35 border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="將選中影格的偏移、縮放與翻轉回復為原始設定"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
            回復本幀
          </button>

          <button
            type="button"
            disabled={frames.length === 0}
            onClick={onResetAllFrames}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#C6CDD9] bg-[#1C2029] hover:bg-[#242A36] disabled:opacity-35 border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="將全部影格回復為載入時的原始排版與對齊設定"
          >
            全部回復原始
          </button>

          {activeCloudTarget && (
            <>
              <div className="h-4 w-px bg-[#252A35] mx-0.5" />
              <button
                type="button"
                disabled={isSavingCloud || frames.length === 0}
                onClick={onSaveOverwriteCloud}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                title={`覆蓋儲存至 ${activeCloudTarget.owner}/${activeCloudTarget.repo}/${activeCloudTarget.path}`}
              >
                {isSavingCloud ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5" />
                )}
                存檔覆寫網路檔
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setOnionSkin((prev) => ({ ...prev, enabled: !prev.enabled }))}
            className={`flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              onionSkin.enabled
                ? 'bg-blue-500/15 border-blue-500/45 text-blue-300'
                : 'bg-transparent border-transparent text-[#8D96A5] hover:text-white'
            }`}
            title="開啟洋蔥皮模式，疊加前後 1~3 影格以微調動態流暢度"
          >
            <Layers className="w-3.5 h-3.5" />
            洋蔥皮
          </button>

          <button
            type="button"
            onClick={() => onUpdateConfig({ snapToGrid: !config.snapToGrid })}
            className={`flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              config.snapToGrid
                ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                : 'bg-transparent border-transparent text-[#8D96A5] hover:text-white'
            }`}
            title="開啟格點吸附對齊"
          >
            <Magnet className="w-3.5 h-3.5" />
            吸附 {config.gridSize}px
          </button>

          <button
            type="button"
            onClick={() => onUpdateConfig({ showGrid: !config.showGrid })}
            className={`p-1.5 rounded-md border transition-colors shrink-0 ${
              config.showGrid
                ? 'bg-[#1E232E] border-[#323A4A] text-white'
                : 'border-transparent text-[#8D96A5] hover:text-white'
            }`}
            title="顯示格線框"
          >
            <Grid3X3 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onUpdateConfig({ showFrameNumbers: !config.showFrameNumbers })}
            className={`p-1.5 rounded-md border transition-colors shrink-0 ${
              config.showFrameNumbers
                ? 'bg-[#1E232E] border-[#323A4A] text-white'
                : 'border-transparent text-[#8D96A5] hover:text-white'
            }`}
            title="顯示幀編號"
          >
            <Hash className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right side: Output background quick toggle + Zoom */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 bg-[#0F1115] border border-[#252A35] rounded-md p-0.5">
            {bgChoices.map((bg) => (
              <button
                key={bg.id}
                type="button"
                onClick={() => onUpdateConfig({ background: bg.id })}
                className={`flex items-center gap-1.5 px-2 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                  config.background === bg.id
                    ? 'bg-[#252B37] text-white font-medium'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-xs border border-white/25 ${bg.swatch}`} />
                {bg.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
              className="p-1 text-[#94A0B4] hover:text-white hover:bg-[#1E232E] rounded transition-colors"
              title="縮小檢視"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono-num text-xs text-[#C6CDD9] w-11 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
              className="p-1 text-[#94A0B4] hover:text-white hover:bg-[#1E232E] rounded transition-colors"
              title="放大檢視"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={fitToViewport}
              className="p-1 text-[#94A0B4] hover:text-white hover:bg-[#1E232E] rounded transition-colors"
              title="符合視窗大小"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Onion Skinning Control Strip */}
      {onionSkin.enabled && (
        <div className="h-9 px-4 border-b border-[#252A35] bg-[#10131A] flex items-center justify-between gap-4 shrink-0 overflow-x-auto text-xs">
          <div className="flex items-center gap-3.5 shrink-0">
            <span className="text-[11px] font-medium text-blue-300 flex items-center gap-1.5 whitespace-nowrap">
              <Layers className="w-3.5 h-3.5" />
              洋蔥皮疊加
            </span>

            {/* Previous Frames Count (0-3, Red) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-rose-300/90 whitespace-nowrap">前幀（紅）</span>
              <div className="flex items-center bg-[#0C0E14] border border-[#252A35] rounded p-0.5">
                {[0, 1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setOnionSkin((prev) => ({ ...prev, prevCount: n }))}
                    className={`px-1.5 py-0.5 text-[11px] font-mono-num rounded transition-colors ${
                      onionSkin.prevCount === n
                        ? 'bg-rose-500/25 text-rose-200 font-semibold'
                        : 'text-[#8D96A5] hover:text-white'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* Next Frames Count (0-3, Cyan) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-cyan-300/90 whitespace-nowrap">後幀（藍）</span>
              <div className="flex items-center bg-[#0C0E14] border border-[#252A35] rounded p-0.5">
                {[0, 1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setOnionSkin((prev) => ({ ...prev, nextCount: n }))}
                    className={`px-1.5 py-0.5 text-[11px] font-mono-num rounded transition-colors ${
                      onionSkin.nextCount === n
                        ? 'bg-cyan-500/25 text-cyan-200 font-semibold'
                        : 'text-[#8D96A5] hover:text-white'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* Base Opacity Slider */}
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#8D96A5] whitespace-nowrap">透明度</span>
              <input
                type="range"
                min={10}
                max={80}
                step={2}
                value={Math.round(onionSkin.opacity * 100)}
                onChange={(e) =>
                  setOnionSkin((prev) => ({ ...prev, opacity: Number(e.target.value) / 100 }))
                }
                className="w-20"
              />
              <span className="font-mono-num text-[11px] text-[#D2D8E2] w-8 text-right">
                {Math.round(onionSkin.opacity * 100)}%
              </span>
            </div>

            <div className="h-3.5 w-px bg-[#252A35]" />

            {/* Scope Toggle */}
            <div className="flex items-center bg-[#0C0E14] border border-[#252A35] rounded p-0.5">
              <button
                type="button"
                onClick={() => setOnionSkin((prev) => ({ ...prev, scope: 'selected' }))}
                className={`px-2 py-0.5 text-[11px] rounded transition-colors whitespace-nowrap ${
                  onionSkin.scope === 'selected'
                    ? 'bg-[#252B37] text-white font-medium'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                僅選中幀
              </button>
              <button
                type="button"
                onClick={() => setOnionSkin((prev) => ({ ...prev, scope: 'all' }))}
                className={`px-2 py-0.5 text-[11px] rounded transition-colors whitespace-nowrap ${
                  onionSkin.scope === 'all'
                    ? 'bg-[#252B37] text-white font-medium'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                全部影格
              </button>
            </div>

            {/* Tint Toggle */}
            <button
              type="button"
              onClick={() => setOnionSkin((prev) => ({ ...prev, tinted: !prev.tinted }))}
              className={`px-2 py-0.5 text-[11px] rounded border transition-colors whitespace-nowrap ${
                onionSkin.tinted
                  ? 'bg-[#1D2433] border-[#36425A] text-[#E8ECF2]'
                  : 'bg-[#0C0E14] border-[#252A35] text-[#8D96A5] hover:text-white'
              }`}
              title="切換紅／藍染色對照或原色半透明疊加"
            >
              {onionSkin.tinted ? '紅／藍染色' : '原色半透明'}
            </button>

            {/* Loop Wrap Checkbox */}
            <label className="flex items-center gap-1.5 text-[11px] text-[#94A0B4] cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={onionSkin.loopWrap}
                onChange={(e) =>
                  setOnionSkin((prev) => ({ ...prev, loopWrap: e.target.checked }))
                }
                className="rounded border-[#343C4D] bg-[#0F1115]"
              />
              首尾循環
            </label>
          </div>

          <span className="hidden xl:inline text-[11px] text-[#737D8F] whitespace-nowrap">
            按住 Alt 拖曳或切換「微調幀內角色」可對照前後影格微調位置
          </span>
        </div>
      )}

      {/* Main Scrollable Interactive Sheet Stage */}
      <div
        ref={containerRef}
        onWheel={handleWheel}
        className="flex-1 overflow-auto relative flex items-center justify-center p-10 bg-[#0C0E12]"
        style={{
          backgroundImage: 'radial-gradient(#212632 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {frames.length === 0 ? (
          <div className="text-center max-w-sm space-y-2">
            <p className="text-sm font-medium text-[#D2D8E2]">目前畫布沒有影格</p>
            <p className="text-xs text-[#8D96A5] leading-relaxed">
              請從左側上傳 Sprite Sheet、匯入連續影格，或切換至「AI 生成工坊」上傳角色設定稿自動生成。
            </p>
          </div>
        ) : (
          <div
            className="relative shrink-0 shadow-[0_20px_60px_rgba(0,0,0,0.65)] ring-1 ring-[#303746]"
            style={{
              width: bounds.width * zoom,
              height: bounds.height * zoom,
            }}
          >
            {/* Actual Sprite Sheet Canvas Surface */}
            <div
              className={`absolute inset-0 overflow-hidden ${
                config.background === 'transparent' ? 'bg-checkerboard' : ''
              }`}
              style={canvasBgStyle}
            >
              {/* Optional pixel alignment grid */}
              {config.showGrid && (
                <div
                  className="absolute inset-0 pointer-events-none opacity-35"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(96,165,250,0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(96,165,250,0.35) 1px, transparent 1px)',
                    backgroundSize: `${Math.max(8, config.gridSize * zoom)}px ${Math.max(8, config.gridSize * zoom)}px`,
                  }}
                />
              )}

              {/* Individual Draggable Frames */}
              {frames.map((frame, index) => {
                if (!frame.visible) return null;
                const isSelected = frame.id === selectedFrameId;
                const left = frame.sheetX * zoom;
                const top = frame.sheetY * zoom;
                const width = config.cellWidth * zoom;
                const height = config.cellHeight * zoom;
                const visibleIdx = Math.max(
                  0,
                  visibleFrames.findIndex((vf) => vf.id === frame.id)
                );
                const showParticles = particleConfig.type !== 'none' && !frame.particleDisabled;
                const showOnion =
                  onionSkin.enabled &&
                  visibleFrames.length > 1 &&
                  (onionSkin.scope === 'all' || isSelected) &&
                  (onionSkin.prevCount > 0 || onionSkin.nextCount > 0);

                const onionGhosts: {
                  key: string;
                  ghost: SpriteFrame;
                  opacity: number;
                  direction: 'prev' | 'next';
                }[] = [];

                if (showOnion) {
                  const total = visibleFrames.length;
                  // Draw farthest frames first so nearer ±1 ghosts sit cleanly on top
                  for (let d = onionSkin.prevCount; d >= 1; d--) {
                    const rawIdx = visibleIdx - d;
                    if (!onionSkin.loopWrap && rawIdx < 0) continue;
                    const targetIdx = ((rawIdx % total) + total) % total;
                    if (targetIdx === visibleIdx) continue;
                    const ghost = visibleFrames[targetIdx];
                    if (!ghost) continue;
                    const falloff = ONION_FALLOFF[d - 1] ?? 0.25;
                    onionGhosts.push({
                      key: `prev-${d}-${ghost.id}`,
                      ghost,
                      opacity: Number((onionSkin.opacity * falloff).toFixed(3)),
                      direction: 'prev',
                    });
                  }
                  for (let d = onionSkin.nextCount; d >= 1; d--) {
                    const rawIdx = visibleIdx + d;
                    if (!onionSkin.loopWrap && rawIdx >= total) continue;
                    const targetIdx = rawIdx % total;
                    if (targetIdx === visibleIdx) continue;
                    const ghost = visibleFrames[targetIdx];
                    if (!ghost) continue;
                    const falloff = ONION_FALLOFF[d - 1] ?? 0.25;
                    onionGhosts.push({
                      key: `next-${d}-${ghost.id}`,
                      ghost,
                      opacity: Number((onionSkin.opacity * falloff).toFixed(3)),
                      direction: 'next',
                    });
                  }
                }

                return (
                  <div
                    key={frame.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelectFrame(frame.id);
                      const effectiveMode: DragTool = e.altKey ? 'nudge-sprite' : dragTool;
                      setDragging({
                        frameId: frame.id,
                        mode: effectiveMode,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origSheetX: frame.sheetX,
                        origSheetY: frame.sheetY,
                        origOffsetX: frame.offsetX,
                        origOffsetY: frame.offsetY,
                        origScale: frame.scale,
                      });
                    }}
                    className={`absolute select-none overflow-hidden group transition-shadow ${
                      dragTool === 'move-cell' ? 'cursor-grab active:cursor-grabbing' : 'cursor-move'
                    } ${
                      isSelected
                        ? 'ring-2 ring-blue-500 z-20 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]'
                        : 'ring-1 ring-blue-400/35 hover:ring-blue-400/80 z-10'
                    }`}
                    style={{
                      left,
                      top,
                      width,
                      height,
                    }}
                  >
                    {/* Particle VFX Behind Sprite */}
                    {showParticles && particleConfig.behindSprite && (
                      <ParticleOverlayCanvas
                        width={config.cellWidth}
                        height={config.cellHeight}
                        frameIndex={visibleIdx}
                        totalFrames={Math.max(1, visibleFrames.length)}
                        particleConfig={particleConfig}
                        pixelated={config.smoothing === 'pixelated'}
                        className="absolute inset-0 z-0"
                      />
                    )}

                    {/* Onion Skinning Ghost Frames (±1..3 prev/next with progressive opacity falloff) */}
                    {onionGhosts.map(({ key, ghost, opacity, direction }) => (
                      <div
                        key={key}
                        className="absolute inset-0 z-[5] flex items-center justify-center pointer-events-none"
                        style={{
                          opacity,
                          transform: `translate(${ghost.offsetX * zoom}px, ${ghost.offsetY * zoom}px)`,
                          filter: onionSkin.tinted
                            ? direction === 'prev'
                              ? 'sepia(1) saturate(6) hue-rotate(-50deg)'
                              : 'sepia(1) saturate(6) hue-rotate(160deg)'
                            : undefined,
                        }}
                      >
                        <img
                          src={ghost.dataUrl}
                          alt=""
                          aria-hidden="true"
                          draggable={false}
                          className={config.smoothing === 'pixelated' ? 'pixelated' : ''}
                          style={{
                            width: ghost.naturalWidth * zoom,
                            height: ghost.naturalHeight * zoom,
                            maxWidth: 'none',
                            transform: `scale(${ghost.flipX ? -ghost.scale : ghost.scale}, ${
                              ghost.flipY ? -ghost.scale : ghost.scale
                            })`,
                          }}
                        />
                      </div>
                    ))}

                    {/* Sprite Bitmap */}
                    <div
                      className="relative z-10 w-full h-full flex items-center justify-center pointer-events-none"
                      style={{
                        transform: `translate(${frame.offsetX * zoom}px, ${frame.offsetY * zoom}px)`,
                      }}
                    >
                      <img
                        src={frame.dataUrl}
                        alt={frame.name}
                        draggable={false}
                        className={config.smoothing === 'pixelated' ? 'pixelated' : ''}
                        style={{
                          width: frame.naturalWidth * zoom,
                          height: frame.naturalHeight * zoom,
                          maxWidth: 'none',
                          transform: `scale(${frame.flipX ? -frame.scale : frame.scale}, ${
                            frame.flipY ? -frame.scale : frame.scale
                          })`,
                        }}
                      />
                    </div>

                    {/* Particle VFX In Front of Sprite */}
                    {showParticles && !particleConfig.behindSprite && (
                      <ParticleOverlayCanvas
                        width={config.cellWidth}
                        height={config.cellHeight}
                        frameIndex={visibleIdx}
                        totalFrames={Math.max(1, visibleFrames.length)}
                        particleConfig={particleConfig}
                        pixelated={config.smoothing === 'pixelated'}
                        className="absolute inset-0 z-20"
                      />
                    )}

                    {/* Frame Index Number Tag */}
                    {config.showFrameNumbers && (
                      <div
                        className={`absolute top-1 left-1 z-30 px-1.5 py-0.5 text-[10px] font-mono-num leading-none pointer-events-none rounded-xs ${
                          isSelected
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'bg-[#0F1115]/80 text-[#D2D8E2]'
                        }`}
                      >
                        #{index + 1}
                      </div>
                    )}

                    {/* Bottom-right direct Scale Handle when selected */}
                    {isSelected && (
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setDragging({
                            frameId: frame.id,
                            mode: 'scale',
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origSheetX: frame.sheetX,
                            origSheetY: frame.sheetY,
                            origOffsetX: frame.offsetX,
                            origOffsetY: frame.offsetY,
                            origScale: frame.scale,
                          });
                        }}
                        title="拖曳右下角縮放此幀圖片大小"
                        className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 bg-blue-500 border border-white rounded-xs cursor-nwse-resize z-30"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Quiet Bottom Info Strip (Clean unboxed metadata, zero fake telemetry) */}
      <div className="h-8 px-4 border-t border-[#252A35] bg-[#14171D] flex items-center justify-between text-xs text-[#8D96A5] shrink-0">
        <div className="flex items-center gap-2 font-mono-num">
          <span>
            輸出尺寸 {outWidth} × {outHeight} px
          </span>
          <span aria-hidden="true">·</span>
          <span>
            單格 {Math.round(config.cellWidth * config.globalScale)} ×{' '}
            {Math.round(config.cellHeight * config.globalScale)} px
          </span>
          <span aria-hidden="true">·</span>
          <span>共 {frames.filter((f) => f.visible).length} 幀</span>
          {activeCloudTarget && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400">雲端檔案：{activeCloudTarget.path}</span>
            </>
          )}
        </div>
        <div className="hidden sm:block text-[11px] text-[#7D8798]">
          提示：直接拖曳影格排版・方向鍵逐像素微調・拖曳選中幀右下角可調整縮放
        </div>
      </div>
    </div>
  );
};
