import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  ExportBackground,
  ParticleLayerConfig,
  PlaybackMode,
  SheetConfig,
  SpriteFrame,
} from '../types/sprite';
import { loadImage } from '../utils/imageProcessing';
import { drawParticleLayer } from '../utils/particleRenderer';

interface AnimationPreviewPanelProps {
  frames: SpriteFrame[];
  selectedFrameId: string | null;
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  fps: number;
  onChangeFps: (fps: number) => void;
  onSelectFrame: (id: string) => void;
  onUpdateFrame: (id: string, patch: Partial<SpriteFrame>) => void;
  onMoveFrameToPosition: (fromIndex: number, toIndex: number) => void;
  onDuplicateFrame: (id: string) => void;
  onDeleteFrame: (id: string) => void;
  onResetSelectedFrame: () => void;
}

export const AnimationPreviewPanel: React.FC<AnimationPreviewPanelProps> = ({
  frames,
  selectedFrameId,
  config,
  particleConfig,
  fps,
  onChangeFps,
  onSelectFrame,
  onUpdateFrame,
  onMoveFrameToPosition,
  onDuplicateFrame,
  onDeleteFrame,
  onResetSelectedFrame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const [isPlaying, setIsPlaying] = useState(true);
  const [playMode, setPlayMode] = useState<PlaybackMode>('loop');
  const [playIndex, setPlayIndex] = useState(0);
  const [previewZoom, setPreviewZoom] = useState(1.5);
  const [previewBg, setPreviewBg] = useState<ExportBackground | 'dark'>('transparent');
  const [showCrosshair, setShowCrosshair] = useState(false);

  const visibleFrames = frames.filter((f) => f.visible);
  const selectedIndex = frames.findIndex((f) => f.id === selectedFrameId);
  const selectedFrame = selectedIndex >= 0 ? frames[selectedIndex] : null;
  const [targetOrderInput, setTargetOrderInput] = useState<string>('1');

  useEffect(() => {
    if (selectedIndex >= 0) {
      setTargetOrderInput(String(selectedIndex + 1));
    }
  }, [selectedIndex]);

  // Preload frame bitmaps into memory cache for silky 60fps canvas animation
  useEffect(() => {
    let active = true;
    visibleFrames.forEach((f) => {
      if (!imageCacheRef.current.has(f.dataUrl)) {
        loadImage(f.dataUrl)
          .then((img) => {
            if (active) imageCacheRef.current.set(f.dataUrl, img);
          })
          .catch(() => {});
      }
    });
    return () => {
      active = false;
    };
  }, [visibleFrames]);

  // Spacebar play/pause shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Animation loop timer
  useEffect(() => {
    if (!isPlaying || visibleFrames.length <= 1) return;
    let direction = 1;
    let current = playIndex % visibleFrames.length;

    const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, fps)));
    const timer = window.setInterval(() => {
      if (playMode === 'loop') {
        current = (current + 1) % visibleFrames.length;
      } else if (playMode === 'pingpong') {
        current += direction;
        if (current >= visibleFrames.length - 1) {
          current = visibleFrames.length - 1;
          direction = -1;
        } else if (current <= 0) {
          current = 0;
          direction = 1;
        }
      } else {
        // once
        if (current < visibleFrames.length - 1) {
          current += 1;
        } else {
          setIsPlaying(false);
          return;
        }
      }
      setPlayIndex(current);
    }, intervalMs);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, fps, playMode, visibleFrames.length]);

  // Keep playIndex in bounds if frames deleted
  const safePlayIndex =
    visibleFrames.length > 0 ? Math.min(playIndex, visibleFrames.length - 1) : 0;

  // Draw current animation frame to preview canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (previewBg === 'white') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
    } else if (previewBg === 'green') {
      ctx.fillStyle = '#00FF00';
      ctx.fillRect(0, 0, w, h);
    } else if (previewBg === 'dark') {
      ctx.fillStyle = '#11151E';
      ctx.fillRect(0, 0, w, h);
    }

    const activeFrame = isPlaying
      ? visibleFrames[safePlayIndex]
      : selectedFrame && selectedFrame.visible
        ? selectedFrame
        : visibleFrames[safePlayIndex];

    if (!activeFrame) return;

    const activeVisibleIndex = isPlaying
      ? safePlayIndex
      : Math.max(
          0,
          visibleFrames.findIndex((f) => f.id === activeFrame.id)
        );
    const shouldDrawParticles = particleConfig.type !== 'none' && !activeFrame.particleDisabled;

    const renderFrame = (img: HTMLImageElement) => {
      const baseFit = Math.min((w - 24) / config.cellWidth, (h - 24) / config.cellHeight);
      const scale = baseFit * previewZoom;
      const drawW = config.cellWidth * scale;
      const drawH = config.cellHeight * scale;
      const cellX = w / 2 - drawW / 2;
      const cellY = h / 2 - drawH / 2;
      const pixelated = config.smoothing === 'pixelated';

      if (shouldDrawParticles && particleConfig.behindSprite) {
        drawParticleLayer(
          ctx,
          cellX,
          cellY,
          drawW,
          drawH,
          activeVisibleIndex,
          Math.max(1, visibleFrames.length),
          particleConfig,
          pixelated
        );
      }

      ctx.save();
      ctx.imageSmoothingEnabled = config.smoothing === 'smooth';
      ctx.translate(w / 2 + activeFrame.offsetX * scale, h / 2 + activeFrame.offsetY * scale);
      ctx.scale(
        (activeFrame.flipX ? -1 : 1) * activeFrame.scale * scale,
        (activeFrame.flipY ? -1 : 1) * activeFrame.scale * scale
      );
      ctx.drawImage(img, -activeFrame.naturalWidth / 2, -activeFrame.naturalHeight / 2);
      ctx.restore();

      if (shouldDrawParticles && !particleConfig.behindSprite) {
        drawParticleLayer(
          ctx,
          cellX,
          cellY,
          drawW,
          drawH,
          activeVisibleIndex,
          Math.max(1, visibleFrames.length),
          particleConfig,
          pixelated
        );
      }

      if (showCrosshair) {
        ctx.save();
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, h);
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();
        ctx.restore();
      }
    };

    const cached = imageCacheRef.current.get(activeFrame.dataUrl);
    if (cached) {
      renderFrame(cached);
    } else {
      loadImage(activeFrame.dataUrl)
        .then((img) => {
          imageCacheRef.current.set(activeFrame.dataUrl, img);
          renderFrame(img);
        })
        .catch(() => {});
    }
  }, [
    visibleFrames,
    safePlayIndex,
    selectedFrame,
    isPlaying,
    previewBg,
    previewZoom,
    showCrosshair,
    config.cellWidth,
    config.cellHeight,
    config.smoothing,
    particleConfig,
  ]);

  const stepFrame = (delta: number) => {
    if (visibleFrames.length === 0) return;
    setIsPlaying(false);
    const next = (safePlayIndex + delta + visibleFrames.length) % visibleFrames.length;
    setPlayIndex(next);
    const target = visibleFrames[next];
    if (target) onSelectFrame(target.id);
  };

  const handleApplyOrderJump = () => {
    if (selectedIndex < 0) return;
    const parsed = parseInt(targetOrderInput, 10);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.max(1, Math.min(frames.length, parsed)) - 1;
    if (clamped !== selectedIndex) {
      onMoveFrameToPosition(selectedIndex, clamped);
    }
  };

  return (
    <aside className="w-[316px] shrink-0 border-l border-[#252A35] bg-[#14171D] flex flex-col h-full min-h-0 overflow-y-auto">
      {/* Live Animation Preview Section */}
      <div className="p-4 border-b border-[#252A35] space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#E8ECF2] tracking-wide">動畫即時預覽</h2>
          <span className="font-mono-num text-xs text-[#8D96A5]">
            {visibleFrames.length > 0
              ? `${String(safePlayIndex + 1).padStart(2, '0')} / ${String(visibleFrames.length).padStart(2, '0')}`
              : '00 / 00'}
          </span>
        </div>

        {/* Preview Stage */}
        <div
          className={`relative w-full h-48 rounded-lg overflow-hidden border border-[#29303E] flex items-center justify-center ${
            previewBg === 'transparent' ? 'bg-checkerboard' : ''
          }`}
        >
          <canvas ref={canvasRef} width={280} height={192} className="w-full h-full block" />
          {/* Background mini switcher inside preview top-right */}
          <div className="absolute top-2 right-2 flex items-center gap-1 bg-[#0F1115]/85 backdrop-blur-xs p-1 rounded border border-white/10">
            {(
              [
                { id: 'transparent', cls: 'bg-checkerboard-sm', title: '透明預覽' },
                { id: 'white', cls: 'bg-white', title: '純白背景' },
                { id: 'green', cls: 'bg-[#00FF00]', title: '綠幕 #00FF00' },
                { id: 'dark', cls: 'bg-[#11151E]', title: '暗色遊戲場景' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreviewBg(opt.id)}
                title={opt.title}
                className={`w-3.5 h-3.5 rounded-xs border transition-transform ${opt.cls} ${
                  previewBg === opt.id ? 'border-blue-400 scale-110' : 'border-white/25 opacity-75 hover:opacity-100'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Transport Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepFrame(-1)}
              className="p-1.5 rounded-md bg-[#1C2029] hover:bg-[#252B37] text-[#C6CDD9] border border-[#2C3340] transition-colors"
              title="上一幀"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors whitespace-nowrap"
              title="播放 / 暫停 (Space)"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isPlaying ? '暫停' : '播放'}
            </button>
            <button
              type="button"
              onClick={() => stepFrame(1)}
              className="p-1.5 rounded-md bg-[#1C2029] hover:bg-[#252B37] text-[#C6CDD9] border border-[#2C3340] transition-colors"
              title="下一幀"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Playback Mode */}
          <div className="flex items-center bg-[#0F1115] border border-[#252A35] rounded-md p-0.5">
            {(
              [
                { id: 'loop', label: '循環', icon: Repeat },
                { id: 'pingpong', label: '來回', icon: ArrowLeftRight },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setPlayMode(m.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  playMode === m.id
                    ? 'bg-[#252B37] text-white'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* FPS Slider & Quick Presets */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#8D96A5]">播放幀率</span>
            <span className="font-mono-num text-[#E8ECF2] font-medium">{fps} FPS</span>
          </div>
          <input
            type="range"
            min={1}
            max={60}
            value={fps}
            onChange={(e) => onChangeFps(Number(e.target.value))}
            className="w-full"
          />
          <div className="flex items-center justify-between gap-1 pt-0.5">
            {[8, 12, 24, 30, 48].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeFps(preset)}
                className={`flex-1 py-1 text-[11px] font-mono-num rounded border transition-colors ${
                  fps === preset
                    ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                    : 'bg-[#191D26] border-[#262C38] text-[#8D96A5] hover:text-white'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        {/* Preview Scale & Crosshair */}
        <div className="flex items-center justify-between pt-1 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[#8D96A5]">縮放</span>
            {[1, 1.5, 2, 3].map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setPreviewZoom(z)}
                className={`px-1.5 py-0.5 font-mono-num text-[11px] rounded border ${
                  previewZoom === z
                    ? 'bg-[#252B37] border-[#3C4659] text-white'
                    : 'border-transparent text-[#8D96A5] hover:text-white'
                }`}
              >
                {z}×
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-[#94A0B4] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showCrosshair}
              onChange={(e) => setShowCrosshair(e.target.checked)}
              className="rounded border-[#343C4D] bg-[#0F1115]"
            />
            準星線
          </label>
        </div>
      </div>

      {/* Selected Frame Inspector */}
      <div className="p-4 space-y-4 flex-1">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#E8ECF2] tracking-wide">影格屬性檢視</h2>
          {selectedFrame && (
            <span className="font-mono-num text-xs text-blue-400">
              第 {selectedIndex + 1} 幀
            </span>
          )}
        </div>

        {!selectedFrame ? (
          <p className="text-xs text-[#7D8798] leading-relaxed">
            請在畫布或下方時間軸點選任一影格，即可精確調整座標、對齊偏移、縮放比例與幀順序。
          </p>
        ) : (
          <div className="space-y-4">
            {/* Frame Name */}
            <div className="space-y-1">
              <label className="text-[11px] text-[#8D96A5]">影格名稱（寫入 JSON key）</label>
              <input
                type="text"
                value={selectedFrame.name}
                onChange={(e) => onUpdateFrame(selectedFrame.id, { name: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2B313F] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Frame Order Quick Jump (e.g. Move Frame #1 to #3) */}
            <div className="space-y-1.5 pt-2 border-t border-[#222731]">
              <label className="text-[11px] text-[#8D96A5]">調整幀數順序（例如第 1 幀調成第 3 幀）</label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#94A0B4] whitespace-nowrap">移至第</span>
                <input
                  type="number"
                  min={1}
                  max={frames.length}
                  value={targetOrderInput}
                  onChange={(e) => setTargetOrderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyOrderJump();
                  }}
                  className="w-16 px-2 py-1 text-xs font-mono-num text-center bg-[#0F1115] border border-[#2B313F] rounded-md text-white focus:outline-none focus:border-blue-500"
                />
                <span className="text-xs text-[#94A0B4] whitespace-nowrap">幀</span>
                <button
                  type="button"
                  onClick={handleApplyOrderJump}
                  className="ml-auto px-2.5 py-1 text-xs font-medium bg-[#1F2532] hover:bg-[#293142] text-[#E8ECF2] border border-[#31394A] rounded-md transition-colors whitespace-nowrap"
                >
                  套用排序
                </button>
              </div>
            </div>

            {/* Sheet Coordinates X, Y */}
            <div className="space-y-1.5 pt-2 border-t border-[#222731]">
              <span className="text-[11px] text-[#8D96A5]">Sheet 畫布座標（px）</span>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between px-2.5 py-1.5 bg-[#0F1115] border border-[#2B313F] rounded-md text-xs">
                  <span className="text-[#7D8798] font-mono-num">X</span>
                  <input
                    type="number"
                    min={0}
                    value={selectedFrame.sheetX}
                    onChange={(e) =>
                      onUpdateFrame(selectedFrame.id, {
                        sheetX: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-16 bg-transparent text-right font-mono-num text-white focus:outline-none"
                  />
                </label>
                <label className="flex items-center justify-between px-2.5 py-1.5 bg-[#0F1115] border border-[#2B313F] rounded-md text-xs">
                  <span className="text-[#7D8798] font-mono-num">Y</span>
                  <input
                    type="number"
                    min={0}
                    value={selectedFrame.sheetY}
                    onChange={(e) =>
                      onUpdateFrame(selectedFrame.id, {
                        sheetY: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-16 bg-transparent text-right font-mono-num text-white focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Inner Sprite Alignment Offset */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[#8D96A5]">幀內角色微調偏移（px）</span>
                <button
                  type="button"
                  onClick={onResetSelectedFrame}
                  className="flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200 transition-colors"
                  title="將此幀偏移、縮放、翻轉回復為原始設定"
                >
                  <RotateCcw className="w-3 h-3" />
                  回復原始設定
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between px-2.5 py-1.5 bg-[#0F1115] border border-[#2B313F] rounded-md text-xs">
                  <span className="text-[#7D8798] font-mono-num">dX</span>
                  <input
                    type="number"
                    value={selectedFrame.offsetX}
                    onChange={(e) =>
                      onUpdateFrame(selectedFrame.id, { offsetX: Number(e.target.value) || 0 })
                    }
                    className="w-16 bg-transparent text-right font-mono-num text-white focus:outline-none"
                  />
                </label>
                <label className="flex items-center justify-between px-2.5 py-1.5 bg-[#0F1115] border border-[#2B313F] rounded-md text-xs">
                  <span className="text-[#7D8798] font-mono-num">dY</span>
                  <input
                    type="number"
                    value={selectedFrame.offsetY}
                    onChange={(e) =>
                      onUpdateFrame(selectedFrame.id, { offsetY: Number(e.target.value) || 0 })
                    }
                    className="w-16 bg-transparent text-right font-mono-num text-white focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Individual Frame Scale */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[11px] text-[#8D96A5]">單幀圖片縮放</span>
                <span className="font-mono-num text-xs text-white">
                  {Math.round(selectedFrame.scale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.25}
                max={2.5}
                step={0.05}
                value={selectedFrame.scale}
                onChange={(e) =>
                  onUpdateFrame(selectedFrame.id, { scale: Number(e.target.value) })
                }
                className="w-full"
              />
            </div>

            {/* Flip / Visibility / Duplicate / Delete Actions */}
            <div className="grid grid-cols-5 gap-1.5 pt-2 border-t border-[#222731]">
              <button
                type="button"
                onClick={() =>
                  onUpdateFrame(selectedFrame.id, { flipX: !selectedFrame.flipX })
                }
                className={`flex items-center justify-center py-2 rounded-md border transition-colors ${
                  selectedFrame.flipX
                    ? 'bg-blue-500/20 border-blue-500/40 text-blue-300'
                    : 'bg-[#1B1F28] border-[#2A3140] text-[#94A0B4] hover:text-white'
                }`}
                title="水平翻轉"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateFrame(selectedFrame.id, { flipY: !selectedFrame.flipY })
                }
                className={`flex items-center justify-center py-2 rounded-md border transition-colors ${
                  selectedFrame.flipY
                    ? 'bg-blue-500/20 border-blue-500/40 text-blue-300'
                    : 'bg-[#1B1F28] border-[#2A3140] text-[#94A0B4] hover:text-white'
                }`}
                title="垂直翻轉"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateFrame(selectedFrame.id, { visible: !selectedFrame.visible })
                }
                className={`flex items-center justify-center py-2 rounded-md border transition-colors ${
                  !selectedFrame.visible
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-[#1B1F28] border-[#2A3140] text-[#94A0B4] hover:text-white'
                }`}
                title={selectedFrame.visible ? '隱藏此幀' : '顯示此幀'}
              >
                {selectedFrame.visible ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onDuplicateFrame(selectedFrame.id)}
                className="flex items-center justify-center py-2 rounded-md bg-[#1B1F28] hover:bg-[#252B37] border border-[#2A3140] text-[#94A0B4] hover:text-white transition-colors"
                title="複製影格"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteFrame(selectedFrame.id)}
                className="flex items-center justify-center py-2 rounded-md bg-[#1B1F28] hover:bg-red-500/20 border border-[#2A3140] hover:border-red-500/40 text-[#94A0B4] hover:text-red-300 transition-colors"
                title="刪除影格"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
