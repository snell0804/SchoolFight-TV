import React, { useEffect, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignEndVertical,
  CloudUpload,
  FlipHorizontal2,
  FlipVertical2,
  Layers,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type {
  CloudFileTarget,
  ParticleLayerConfig,
  SheetConfig,
  SpriteFrame,
} from '../types/sprite';
import { ParticleOverlayCanvas } from './ParticleOverlayCanvas';

interface FrameAlignViewProps {
  frames: SpriteFrame[];
  selectedFrameId: string | null;
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  activeCloudTarget: CloudFileTarget | null;
  isSavingCloud: boolean;
  onUpdateFrame: (id: string, patch: Partial<SpriteFrame>) => void;
  onApplyOffsetToAll: (offsetX: number, offsetY: number) => void;
  onAlignAllBottomCenter: () => void;
  onResetSelectedFrame: () => void;
  onResetAllFrames: () => void;
  onSaveOverwriteCloud: () => void;
}

export const FrameAlignView: React.FC<FrameAlignViewProps> = ({
  frames,
  selectedFrameId,
  config,
  particleConfig,
  activeCloudTarget,
  isSavingCloud,
  onUpdateFrame,
  onApplyOffsetToAll,
  onAlignAllBottomCenter,
  onResetSelectedFrame,
  onResetAllFrames,
  onSaveOverwriteCloud,
}) => {
  const [onionSkin, setOnionSkin] = useState(true);
  const [stageZoom, setStageZoom] = useState(3);
  const [dragState, setDragState] = useState<{
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const selectedIndex = frames.findIndex((f) => f.id === selectedFrameId);
  const currentFrame = selectedIndex >= 0 ? frames[selectedIndex] : frames[0] ?? null;
  const prevFrame =
    selectedIndex > 0
      ? frames[selectedIndex - 1]
      : frames.length > 1
        ? frames[frames.length - 1]
        : null;
  const nextFrame =
    selectedIndex >= 0 && selectedIndex < frames.length - 1
      ? frames[selectedIndex + 1]
      : frames.length > 1
        ? frames[0]
        : null;

  useEffect(() => {
    if (!dragState || !currentFrame) return;
    const onMove = (e: PointerEvent) => {
      const dx = (e.clientX - dragState.startX) / stageZoom;
      const dy = (e.clientY - dragState.startY) / stageZoom;
      onUpdateFrame(currentFrame.id, {
        offsetX: Math.round(dragState.origOffsetX + dx),
        offsetY: Math.round(dragState.origOffsetY + dy),
      });
    };
    const onUp = () => setDragState(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragState, currentFrame, stageZoom, onUpdateFrame]);

  if (!currentFrame) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-[#8D96A5] bg-[#0C0E12]">
        請先匯入或生成 Sprite Sheet 以進行單幀精確對齊。
      </div>
    );
  }

  const stageW = config.cellWidth * stageZoom;
  const stageH = config.cellHeight * stageZoom;
  const visibleFrames = frames.filter((f) => f.visible);
  const activeVisibleIndex = Math.max(
    0,
    visibleFrames.findIndex((f) => f.id === currentFrame.id)
  );
  const showParticles = particleConfig.type !== 'none' && !currentFrame.particleDisabled;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0C0E12]">
      {/* Toolbar */}
      <div className="h-11 px-4 border-b border-[#252A35] bg-[#14171D] flex items-center justify-between gap-4 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setOnionSkin((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              onionSkin
                ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                : 'bg-[#1C2029] border-[#2C3340] text-[#94A0B4] hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            洋蔥皮對照（前紅 / 後藍）
          </button>

          <button
            type="button"
            onClick={onResetSelectedFrame}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="回復目前選中影格至原始設定"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
            回復本幀原始設定
          </button>

          <button
            type="button"
            onClick={onResetAllFrames}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            全部回復原始
          </button>

          <button
            type="button"
            onClick={onAlignAllBottomCenter}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="自動分析每幀角色底部輪廓並統一對齊基準線"
          >
            <AlignEndVertical className="w-3.5 h-3.5 text-blue-400" />
            全部角色自動腳底對齊
          </button>

          <button
            type="button"
            onClick={() => onApplyOffsetToAll(currentFrame.offsetX, currentFrame.offsetY)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] border border-[#2C3340] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <AlignCenterHorizontal className="w-3.5 h-3.5" />
            將本幀偏移套用至全部
          </button>

          {activeCloudTarget && (
            <button
              type="button"
              disabled={isSavingCloud}
              onClick={onSaveOverwriteCloud}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              title={`覆蓋儲存至 ${activeCloudTarget.path}`}
            >
              {isSavingCloud ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" />
              )}
              存檔覆寫網路檔
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[#8D96A5]">檢視倍率</span>
          {[2, 3, 4].map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setStageZoom(z)}
              className={`px-2 py-1 text-xs font-mono-num rounded border transition-colors ${
                stageZoom === z
                  ? 'bg-[#2563EB] border-[#2563EB] text-white'
                  : 'bg-[#1C2029] border-[#2C3340] text-[#94A0B4] hover:text-white'
              }`}
            >
              {z}×
            </button>
          ))}
        </div>
      </div>

      {/* Main Precision Alignment Stage */}
      <div className="flex-1 overflow-auto flex flex-col items-center justify-center p-8 gap-5">
        <div
          onPointerDown={(e) => {
            setDragState({
              startX: e.clientX,
              startY: e.clientY,
              origOffsetX: currentFrame.offsetX,
              origOffsetY: currentFrame.offsetY,
            });
          }}
          className={`relative shrink-0 cursor-move select-none overflow-hidden ring-2 ring-blue-500/70 shadow-2xl ${
            config.background === 'transparent' ? 'bg-checkerboard' : ''
          }`}
          style={{
            width: stageW,
            height: stageH,
            backgroundColor:
              config.background === 'white'
                ? '#FFFFFF'
                : config.background === 'green'
                  ? '#00FF00'
                  : undefined,
          }}
        >
          {/* Center crosshairs + bottom ground baseline */}
          <div className="absolute inset-x-0 top-1/2 h-px bg-blue-400/35 pointer-events-none z-20" />
          <div className="absolute inset-y-0 left-1/2 w-px bg-blue-400/35 pointer-events-none z-20" />
          <div
            className="absolute inset-x-0 h-px bg-amber-400/75 pointer-events-none z-20"
            style={{ bottom: Math.max(4, stageH * 0.06) }}
          />

          {/* Onion Skin Previous Frame (Red tint) */}
          {onionSkin && prevFrame && prevFrame.id !== currentFrame.id && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-30"
              style={{
                transform: `translate(${prevFrame.offsetX * stageZoom}px, ${prevFrame.offsetY * stageZoom}px)`,
                filter: 'sepia(1) saturate(6) hue-rotate(-50deg)',
              }}
            >
              <img
                src={prevFrame.dataUrl}
                alt="上一幀洋蔥皮"
                draggable={false}
                className={config.smoothing === 'pixelated' ? 'pixelated' : ''}
                style={{
                  width: prevFrame.naturalWidth * stageZoom,
                  height: prevFrame.naturalHeight * stageZoom,
                  maxWidth: 'none',
                  transform: `scale(${prevFrame.flipX ? -prevFrame.scale : prevFrame.scale}, ${
                    prevFrame.flipY ? -prevFrame.scale : prevFrame.scale
                  })`,
                }}
              />
            </div>
          )}

          {/* Onion Skin Next Frame (Cyan tint) */}
          {onionSkin && nextFrame && nextFrame.id !== currentFrame.id && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-25"
              style={{
                transform: `translate(${nextFrame.offsetX * stageZoom}px, ${nextFrame.offsetY * stageZoom}px)`,
                filter: 'sepia(1) saturate(6) hue-rotate(160deg)',
              }}
            >
              <img
                src={nextFrame.dataUrl}
                alt="下一幀洋蔥皮"
                draggable={false}
                className={config.smoothing === 'pixelated' ? 'pixelated' : ''}
                style={{
                  width: nextFrame.naturalWidth * stageZoom,
                  height: nextFrame.naturalHeight * stageZoom,
                  maxWidth: 'none',
                  transform: `scale(${nextFrame.flipX ? -nextFrame.scale : nextFrame.scale}, ${
                    nextFrame.flipY ? -nextFrame.scale : nextFrame.scale
                  })`,
                }}
              />
            </div>
          )}

          {/* Particle VFX Behind Sprite */}
          {showParticles && particleConfig.behindSprite && (
            <ParticleOverlayCanvas
              width={config.cellWidth}
              height={config.cellHeight}
              frameIndex={activeVisibleIndex}
              totalFrames={Math.max(1, visibleFrames.length)}
              particleConfig={particleConfig}
              pixelated={config.smoothing === 'pixelated'}
              className="absolute inset-0 z-[5]"
            />
          )}

          {/* Active Frame */}
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none z-10"
            style={{
              transform: `translate(${currentFrame.offsetX * stageZoom}px, ${currentFrame.offsetY * stageZoom}px)`,
            }}
          >
            <img
              src={currentFrame.dataUrl}
              alt={currentFrame.name}
              draggable={false}
              className={config.smoothing === 'pixelated' ? 'pixelated' : ''}
              style={{
                width: currentFrame.naturalWidth * stageZoom,
                height: currentFrame.naturalHeight * stageZoom,
                maxWidth: 'none',
                transform: `scale(${currentFrame.flipX ? -currentFrame.scale : currentFrame.scale}, ${
                  currentFrame.flipY ? -currentFrame.scale : currentFrame.scale
                })`,
              }}
            />
          </div>

          {/* Particle VFX In Front of Sprite */}
          {showParticles && !particleConfig.behindSprite && (
            <ParticleOverlayCanvas
              width={config.cellWidth}
              height={config.cellHeight}
              frameIndex={activeVisibleIndex}
              totalFrames={Math.max(1, visibleFrames.length)}
              particleConfig={particleConfig}
              pixelated={config.smoothing === 'pixelated'}
              className="absolute inset-0 z-[15]"
            />
          )}
        </div>

        {/* Inline Fine-Tune Bar */}
        <div className="flex flex-wrap items-center justify-center gap-5 px-5 py-3 bg-[#151921] border border-[#262C38] rounded-lg">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#8D96A5]">偏移 X</span>
            <input
              type="number"
              value={currentFrame.offsetX}
              onChange={(e) => onUpdateFrame(currentFrame.id, { offsetX: Number(e.target.value) || 0 })}
              className="w-16 px-2 py-1 bg-[#0F1115] border border-[#2C3340] rounded text-right font-mono-num text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#8D96A5]">偏移 Y</span>
            <input
              type="number"
              value={currentFrame.offsetY}
              onChange={(e) => onUpdateFrame(currentFrame.id, { offsetY: Number(e.target.value) || 0 })}
              className="w-16 px-2 py-1 bg-[#0F1115] border border-[#2C3340] rounded text-right font-mono-num text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#8D96A5]">縮放</span>
            <input
              type="range"
              min={0.25}
              max={2.5}
              step={0.05}
              value={currentFrame.scale}
              onChange={(e) => onUpdateFrame(currentFrame.id, { scale: Number(e.target.value) })}
              className="w-28"
            />
            <span className="font-mono-num text-white w-11 text-right">
              {Math.round(currentFrame.scale * 100)}%
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateFrame(currentFrame.id, { flipX: !currentFrame.flipX })}
              className={`p-1.5 rounded border transition-colors ${
                currentFrame.flipX
                  ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                  : 'bg-[#1C2029] border-[#2C3340] text-[#94A0B4] hover:text-white'
              }`}
              title="水平翻轉"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onUpdateFrame(currentFrame.id, { flipY: !currentFrame.flipY })}
              className={`p-1.5 rounded border transition-colors ${
                currentFrame.flipY
                  ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                  : 'bg-[#1C2029] border-[#2C3340] text-[#94A0B4] hover:text-white'
              }`}
              title="垂直翻轉"
            >
              <FlipVertical2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
