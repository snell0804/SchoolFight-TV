import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowLeftRight,
  Cloud,
  Copy,
  EyeOff,
  GripVertical,
  Layers,
  Repeat,
  Shuffle,
  Sparkles,
  Trash2,
  Wind,
} from 'lucide-react';
import type { ParticleEffectType, ParticleLayerConfig, SpriteFrame } from '../types/sprite';
import { ParticleOverlayCanvas } from './ParticleOverlayCanvas';

interface TimelineBarProps {
  frames: SpriteFrame[];
  selectedFrameId: string | null;
  pixelated: boolean;
  particleConfig: ParticleLayerConfig;
  onUpdateParticleConfig: (patch: Partial<ParticleLayerConfig>) => void;
  onToggleFrameParticle: (id: string) => void;
  onSetAllFramesParticle: (enabled: boolean) => void;
  onApplyParticleOnlySelected: () => void;
  onSelectFrame: (id: string) => void;
  onReorderFrames: (fromIndex: number, toIndex: number) => void;
  onDuplicateFrame: (id: string) => void;
  onDeleteFrame: (id: string) => void;
  onReverseAll: () => void;
  onAppendPingPong: () => void;
}

const PARTICLE_PRESETS: {
  id: ParticleEffectType;
  label: string;
  defaultColor: string;
  icon?: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'none', label: '關閉', defaultColor: '#FDE047' },
  { id: 'sparkle', label: '閃光', defaultColor: '#FDE047', icon: Sparkles },
  { id: 'smoke', label: '煙霧', defaultColor: '#E2E8F0', icon: Cloud },
  { id: 'speedlines', label: '動作線', defaultColor: '#38BDF8', icon: Wind },
];

const COLOR_SWATCHES = [
  { label: '金黃', hex: '#FDE047' },
  { label: '冰藍', hex: '#38BDF8' },
  { label: '熾紅', hex: '#FB7185' },
  { label: '煙白', hex: '#E2E8F0' },
  { label: '疾風綠', hex: '#4ADE80' },
];

export const TimelineBar: React.FC<TimelineBarProps> = ({
  frames,
  selectedFrameId,
  pixelated,
  particleConfig,
  onUpdateParticleConfig,
  onToggleFrameParticle,
  onSetAllFramesParticle,
  onApplyParticleOnlySelected,
  onSelectFrame,
  onReorderFrames,
  onDuplicateFrame,
  onDeleteFrame,
  onReverseAll,
  onAppendPingPong,
}) => {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  const selectedIndex = frames.findIndex((f) => f.id === selectedFrameId);
  const fxActive = particleConfig.type !== 'none';

  const handleSelectParticleType = (nextType: ParticleEffectType) => {
    const preset = PARTICLE_PRESETS.find((p) => p.id === nextType);
    onUpdateParticleConfig({
      type: nextType,
      ...(preset && nextType !== 'none' ? { color: preset.defaultColor } : {}),
    });
  };

  return (
    <section
      className={`${
        fxActive ? 'h-[186px]' : 'h-[154px]'
      } shrink-0 border-t border-[#252A35] bg-[#14171D] flex flex-col transition-[height] duration-150`}
    >
      {/* Row 1: Timeline Header + Particle Effect Layer Mode Switcher */}
      <div className="h-9 px-4 border-b border-[#212630] flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-3 text-xs shrink-0">
          <span className="font-semibold text-[#E8ECF2] whitespace-nowrap">動畫影格序列</span>
          <span className="font-mono-num text-[#7D8798] whitespace-nowrap">
            共 {frames.length} 幀
          </span>

          <div className="h-3.5 w-px bg-[#282F3C]" />

          {/* Particle Effect Layer Control */}
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] text-[#94A0B4] whitespace-nowrap">粒子效果圖層</span>
            <div className="flex items-center bg-[#0F1115] border border-[#252A35] rounded p-0.5">
              {PARTICLE_PRESETS.map((opt) => {
                const Icon = opt.icon;
                const active = particleConfig.type === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectParticleType(opt.id)}
                    className={`flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? opt.id === 'none'
                          ? 'bg-[#252B37] text-white'
                          : 'bg-[#2563EB] text-white'
                        : 'text-[#8D96A5] hover:text-white'
                    }`}
                  >
                    {Icon && <Icon className="w-3 h-3" />}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Reorder & Sequence Utilities */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={selectedIndex <= 0}
            onClick={() => selectedIndex > 0 && onReorderFrames(selectedIndex, selectedIndex - 1)}
            className="flex items-center gap-1 px-2 py-1 text-xs text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] disabled:opacity-35 disabled:pointer-events-none border border-[#2C3340] rounded transition-colors whitespace-nowrap"
            title="將選中幀往前移一格"
          >
            <ArrowLeft className="w-3 h-3" />
            前移
          </button>
          <button
            type="button"
            disabled={selectedIndex < 0 || selectedIndex >= frames.length - 1}
            onClick={() =>
              selectedIndex >= 0 &&
              selectedIndex < frames.length - 1 &&
              onReorderFrames(selectedIndex, selectedIndex + 1)
            }
            className="flex items-center gap-1 px-2 py-1 text-xs text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] disabled:opacity-35 disabled:pointer-events-none border border-[#2C3340] rounded transition-colors whitespace-nowrap"
            title="將選中幀往後移一格"
          >
            後移
            <ArrowRight className="w-3 h-3" />
          </button>

          <div className="h-3.5 w-px bg-[#282F3C] mx-0.5" />

          <button
            type="button"
            disabled={frames.length < 2}
            onClick={onReverseAll}
            className="flex items-center gap-1 px-2 py-1 text-xs text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] disabled:opacity-35 border border-[#2C3340] rounded transition-colors whitespace-nowrap"
            title="將所有影格順序反轉"
          >
            <ArrowLeftRight className="w-3 h-3" />
            反轉順序
          </button>
          <button
            type="button"
            disabled={frames.length < 2}
            onClick={onAppendPingPong}
            className="flex items-center gap-1 px-2 py-1 text-xs text-[#C6CDD9] bg-[#1C2029] hover:bg-[#252B37] disabled:opacity-35 border border-[#2C3340] rounded transition-colors whitespace-nowrap"
            title="在尾端自動加入倒放影格形成無縫來回循環"
          >
            <Repeat className="w-3 h-3" />
            生成來回循環
          </button>
        </div>
      </div>

      {/* Row 2: Active Particle Layer Sub-Controls (Color, Intensity, Layer Depth, Seed, Frame Scope) */}
      {fxActive && (
        <div className="h-8 px-4 border-b border-[#1E232D] bg-[#11141A] flex items-center justify-between gap-4 text-[11px] shrink-0 overflow-x-auto">
          <div className="flex items-center gap-3 shrink-0">
            {/* Color swatches + custom color picker */}
            <div className="flex items-center gap-1.5">
              <span className="text-[#8D96A5]">色調</span>
              {COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => onUpdateParticleConfig({ color: sw.hex })}
                  title={sw.label}
                  className={`w-3.5 h-3.5 rounded-xs border transition-transform ${
                    particleConfig.color.toLowerCase() === sw.hex.toLowerCase()
                      ? 'border-white scale-115'
                      : 'border-white/25 opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              ))}
              <input
                type="color"
                value={particleConfig.color}
                onChange={(e) => onUpdateParticleConfig({ color: e.target.value })}
                title="自訂特效顏色"
                className="w-4 h-4 rounded cursor-pointer bg-transparent border-0 p-0"
              />
            </div>

            <div className="h-3.5 w-px bg-[#252B37]" />

            {/* Intensity Slider */}
            <div className="flex items-center gap-1.5">
              <span className="text-[#8D96A5]">強度</span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={particleConfig.intensity}
                onChange={(e) => onUpdateParticleConfig({ intensity: Number(e.target.value) })}
                className="w-20"
              />
              <span className="font-mono-num text-[#D2D8E2] w-8">
                {Math.round(particleConfig.intensity * 100)}%
              </span>
            </div>

            <div className="h-3.5 w-px bg-[#252B37]" />

            {/* Front / Behind Sprite Toggle */}
            <button
              type="button"
              onClick={() =>
                onUpdateParticleConfig({ behindSprite: !particleConfig.behindSprite })
              }
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3A] border border-[#2B3342] text-[#D2D8E2] whitespace-nowrap"
              title="切換特效繪製於角色前方或角色背後"
            >
              <Layers className="w-3 h-3 text-blue-400" />
              {particleConfig.behindSprite ? '層級：角色背後' : '層級：角色前方'}
            </button>

            {/* Randomize Seed */}
            <button
              type="button"
              onClick={() =>
                onUpdateParticleConfig({ seed: Math.floor(Math.random() * 99999) + 1 })
              }
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3A] border border-[#2B3342] text-[#C6CDD9] hover:text-white whitespace-nowrap"
              title="隨機重新產生粒子分佈樣式"
            >
              <Shuffle className="w-3 h-3" />
              換一組樣式
            </button>
          </div>

          {/* Per-Frame Quick Scope Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[#7D8798] hidden xl:inline">可點擊影格左上角 FX 單獨開關</span>
            <button
              type="button"
              onClick={() => onSetAllFramesParticle(true)}
              className="px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3A] border border-[#2B3342] text-[#C6CDD9] hover:text-white whitespace-nowrap"
            >
              全幀套用
            </button>
            <button
              type="button"
              disabled={!selectedFrameId}
              onClick={onApplyParticleOnlySelected}
              className="px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3A] disabled:opacity-35 border border-[#2B3342] text-[#C6CDD9] hover:text-white whitespace-nowrap"
            >
              僅套用選中幀
            </button>
          </div>
        </div>
      )}

      {/* Horizontal Filmstrip */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden px-4 py-2.5 flex items-center gap-2.5">
        {frames.length === 0 ? (
          <div className="text-xs text-[#7D8798] px-2">尚未載入任何影格</div>
        ) : (
          frames.map((frame, index) => {
            const isSelected = frame.id === selectedFrameId;
            const isDropBefore =
              dropTargetIndex === index && dragIndex !== null && dragIndex !== index;
            const frameFxOn = fxActive && !frame.particleDisabled;

            return (
              <div
                key={frame.id}
                draggable
                onDragStart={(e) => {
                  setDragIndex(index);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(index));
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTargetIndex !== index) setDropTargetIndex(index);
                }}
                onDragLeave={() => {
                  if (dropTargetIndex === index) setDropTargetIndex(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== index) {
                    onReorderFrames(dragIndex, index);
                  }
                  setDragIndex(null);
                  setDropTargetIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDropTargetIndex(null);
                }}
                onClick={() => onSelectFrame(frame.id)}
                className={`relative group shrink-0 w-[92px] h-[94px] rounded-md border flex flex-col overflow-hidden cursor-pointer select-none transition-colors ${
                  isSelected
                    ? 'border-blue-500 bg-[#1B2230] ring-1 ring-blue-500/40'
                    : 'border-[#272D3A] bg-[#181C24] hover:border-[#3A4356]'
                } ${!frame.visible ? 'opacity-45' : ''} ${
                  dragIndex === index ? 'opacity-40 scale-95' : ''
                }`}
              >
                {/* Drop insertion indicator */}
                {isDropBefore && (
                  <div className="absolute inset-y-0 left-0 w-1 bg-blue-400 z-30" />
                )}

                {/* Thumbnail with Live Particle Layer Preview */}
                <div className="flex-1 bg-checkerboard-sm relative flex items-center justify-center overflow-hidden p-1">
                  {frameFxOn && particleConfig.behindSprite && (
                    <div className="absolute inset-0 z-0">
                      <ParticleOverlayCanvas
                        width={90}
                        height={68}
                        frameIndex={index}
                        totalFrames={frames.length}
                        particleConfig={particleConfig}
                        pixelated={pixelated}
                      />
                    </div>
                  )}

                  <img
                    src={frame.dataUrl}
                    alt={frame.name}
                    draggable={false}
                    className={`relative z-10 max-w-full max-h-full object-contain ${
                      pixelated ? 'pixelated' : ''
                    }`}
                    style={{
                      transform: `scale(${frame.flipX ? -1 : 1}, ${frame.flipY ? -1 : 1})`,
                    }}
                  />

                  {frameFxOn && !particleConfig.behindSprite && (
                    <div className="absolute inset-0 z-20">
                      <ParticleOverlayCanvas
                        width={90}
                        height={68}
                        frameIndex={index}
                        totalFrames={frames.length}
                        particleConfig={particleConfig}
                        pixelated={pixelated}
                      />
                    </div>
                  )}

                  {/* Per-Frame FX Toggle Button when Particle Layer is active */}
                  {fxActive && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFrameParticle(frame.id);
                      }}
                      title={frameFxOn ? '點擊關閉此影格粒子特效' : '點擊開啟此影格粒子特效'}
                      className={`absolute top-1 left-1 z-30 px-1 py-0.5 text-[9px] font-mono-num leading-none rounded-xs border transition-colors ${
                        frameFxOn
                          ? 'bg-blue-600/90 border-blue-400 text-white'
                          : 'bg-[#0F1115]/85 border-[#3A4254] text-[#7D8798] hover:text-white'
                      }`}
                    >
                      FX
                    </button>
                  )}

                  {/* Subtle hover actions */}
                  <div className="absolute top-1 right-1 z-30 hidden group-hover:flex items-center gap-0.5 bg-[#0F1115]/90 rounded p-0.5 border border-white/10">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateFrame(frame.id);
                      }}
                      className="p-0.5 text-[#C6CDD9] hover:text-white"
                      title="複製"
                    >
                      <Copy className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteFrame(frame.id);
                      }}
                      className="p-0.5 text-[#C6CDD9] hover:text-red-400"
                      title="刪除"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>

                  {!frame.visible && (
                    <div className="absolute inset-0 z-25 flex items-center justify-center bg-black/40">
                      <EyeOff className="w-3.5 h-3.5 text-[#C6CDD9]" />
                    </div>
                  )}
                </div>

                {/* Footer bar */}
                <div className="h-6 px-1.5 bg-[#12151B] border-t border-[#222731] flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-0.5 font-mono-num text-[#D2D8E2]">
                    <GripVertical className="w-2.5 h-2.5 text-[#5D6678]" />
                    #{index + 1}
                  </span>
                  <span className="font-mono-num text-[10px] text-[#7D8798] truncate max-w-[44px]">
                    {frame.isInterpolated ? 'AI補幀' : `${Math.round(frame.scale * 100)}%`}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
