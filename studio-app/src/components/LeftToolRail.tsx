import React, { useRef } from 'react';
import {
  FileImage,
  Film,
  FolderOpen,
  Images,
  Scissors,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type {
  BgRemovalMode,
  DetectedSliceBox,
  ExportBackground,
  RenderSmoothing,
  SheetConfig,
  SliceAlignMode,
  SliceSettings,
} from '../types/sprite';
import { SAMPLE_PRESETS } from '../utils/sampleSprites';

interface LeftToolRailProps {
  config: SheetConfig;
  sliceSettings: SliceSettings;
  hasSourceSheet: boolean;
  sourceSheetUrl: string | null;
  sourceSheetInfo: { width: number; height: number; name: string } | null;
  detectedSliceOverlay: { width: number; height: number; boxes: DetectedSliceBox[] } | null;
  isSlicing: boolean;
  onUploadSpriteSheet: (file: File) => void;
  onUploadMultipleFrames: (files: FileList) => void;
  onLoadSample: (presetId: string) => void;
  onUpdateSliceSettings: (patch: Partial<SliceSettings>) => void;
  onRunSlice: () => void;
  onUpdateConfig: (patch: Partial<SheetConfig>) => void;
  onSwitchToAiGenerate: () => void;
  onSwitchToMediaImport: () => void;
}

export const LeftToolRail: React.FC<LeftToolRailProps> = ({
  config,
  sliceSettings,
  hasSourceSheet,
  sourceSheetUrl,
  sourceSheetInfo,
  detectedSliceOverlay,
  isSlicing,
  onUploadSpriteSheet,
  onUploadMultipleFrames,
  onLoadSample,
  onUpdateSliceSettings,
  onRunSlice,
  onUpdateConfig,
  onSwitchToAiGenerate,
  onSwitchToMediaImport,
}) => {
  const sheetInputRef = useRef<HTMLInputElement>(null);
  const framesInputRef = useRef<HTMLInputElement>(null);

  return (
    <aside className="w-[276px] shrink-0 border-r border-[#252A35] bg-[#14171D] flex flex-col h-full min-h-0 overflow-y-auto">
      {/* Hidden File Inputs */}
      <input
        ref={sheetInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadSpriteSheet(f);
          e.target.value = '';
        }}
      />
      <input
        ref={framesInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadMultipleFrames(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Section 1: Source Import */}
      <div className="p-4 border-b border-[#252A35] space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#E8ECF2] tracking-wide">素材來源與匯入</h2>
        </div>

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={() => sheetInputRef.current?.click()}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#E8ECF2] bg-[#1C212B] hover:bg-[#242B38] border border-[#2D3545] rounded-md transition-colors text-left"
          >
            <FileImage className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">匯入 Sprite Sheet 自動切割</span>
          </button>

          <button
            type="button"
            onClick={() => framesInputRef.current?.click()}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#D2D8E2] bg-[#191D26] hover:bg-[#222835] border border-[#282F3E] rounded-md transition-colors text-left"
          >
            <Images className="w-4 h-4 text-[#94A0B4] shrink-0" />
            <span className="truncate">批次匯入多張單幀圖片</span>
          </button>

          <button
            type="button"
            onClick={onSwitchToMediaImport}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-emerald-200 bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 rounded-md transition-colors text-left"
          >
            <Film className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">動畫 / GIF 轉 Sprite Sheet</span>
          </button>

          <button
            type="button"
            onClick={onSwitchToAiGenerate}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-200 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 rounded-md transition-colors text-left"
          >
            <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">上傳設定稿 AI 生成 Sheet</span>
          </button>
        </div>

        {/* Built-in Sample Presets */}
        <div className="pt-2 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] text-[#7D8798]">
            <FolderOpen className="w-3 h-3" />
            <span>快速載入內建範例角色</span>
          </div>
          <div className="space-y-1">
            {SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onLoadSample(preset.id)}
                className="w-full px-2.5 py-1.5 rounded bg-[#101319] hover:bg-[#1C212C] border border-[#222834] text-left transition-colors group"
              >
                <div className="text-xs font-medium text-[#D2D8E2] group-hover:text-white truncate">
                  {preset.label}
                </div>
                <div className="text-[11px] text-[#737D8F] truncate">{preset.description}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Section 2: Auto Slicing Engine */}
      <div className="p-4 border-b border-[#252A35] space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#E8ECF2] tracking-wide flex items-center gap-1.5">
            <Scissors className="w-3.5 h-3.5 text-blue-400" />
            自動切割與智慧去背
          </h2>
        </div>

        {sourceSheetInfo ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num">
              <span className="text-[#94A0B4] truncate">
                原圖：{sourceSheetInfo.name} ({sourceSheetInfo.width}×{sourceSheetInfo.height})
              </span>
              {sliceSettings.mode === 'auto' && detectedSliceOverlay && (
                <span className="text-emerald-400 shrink-0 whitespace-nowrap">
                  偵測 {detectedSliceOverlay.boxes.length} 幀
                </span>
              )}
            </div>
            {sourceSheetUrl && detectedSliceOverlay && detectedSliceOverlay.boxes.length > 0 && (
              <div className="relative rounded border border-[#282F3D] bg-checkerboard-sm p-1.5 flex items-center justify-center overflow-hidden">
                <div className="relative inline-block max-w-full">
                  <img
                    src={sourceSheetUrl}
                    alt="切割框預覽"
                    className="max-w-full max-h-24 object-contain block"
                  />
                  {detectedSliceOverlay.boxes.map((box, idx) => (
                    <div
                      key={idx}
                      className="absolute pointer-events-none border border-emerald-400/90 bg-emerald-400/10"
                      style={{
                        left: `${(box.x / detectedSliceOverlay.width) * 100}%`,
                        top: `${(box.y / detectedSliceOverlay.height) * 100}%`,
                        width: `${(box.w / detectedSliceOverlay.width) * 100}%`,
                        height: `${(box.h / detectedSliceOverlay.height) * 100}%`,
                      }}
                    >
                      <span className="absolute -top-0.5 -left-0.5 px-0.5 text-[8px] font-mono-num bg-emerald-600 text-white leading-tight">
                        {idx + 1}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-[#737D8F] leading-relaxed">
            匯入非均分或標準 Sprite Sheet 後，可自動偵測每個角色輪廓並統一置中校正。
          </p>
        )}

        {/* Slice Mode Tabs */}
        <div className="grid grid-cols-2 p-0.5 bg-[#0F1115] border border-[#252A35] rounded-md">
          <button
            type="button"
            onClick={() =>
              onUpdateSliceSettings({
                mode: 'auto',
                alignMode:
                  !sliceSettings.alignMode || sliceSettings.alignMode === 'none'
                    ? 'foot-anchor'
                    : sliceSettings.alignMode,
              })
            }
            className={`py-1.5 text-xs font-medium rounded transition-colors ${
              sliceSettings.mode === 'auto'
                ? 'bg-[#252B37] text-white'
                : 'text-[#8D96A5] hover:text-white'
            }`}
          >
            智慧切割＋置中
          </button>
          <button
            type="button"
            onClick={() => onUpdateSliceSettings({ mode: 'grid' })}
            className={`py-1.5 text-xs font-medium rounded transition-colors ${
              sliceSettings.mode === 'grid'
                ? 'bg-[#252B37] text-white'
                : 'text-[#8D96A5] hover:text-white'
            }`}
          >
            均勻網格切割
          </button>
        </div>

        {sliceSettings.mode === 'grid' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">欄數 (Cols)</span>
              <input
                type="number"
                min={1}
                max={32}
                value={sliceSettings.cols}
                onChange={(e) =>
                  onUpdateSliceSettings({ cols: Math.max(1, Number(e.target.value) || 1) })
                }
                className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">列數 (Rows)</span>
              <input
                type="number"
                min={1}
                max={32}
                value={sliceSettings.rows}
                onChange={(e) =>
                  onUpdateSliceSettings({ rows: Math.max(1, Number(e.target.value) || 1) })
                }
                className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">外邊距 (px)</span>
              <input
                type="number"
                min={0}
                max={128}
                value={sliceSettings.margin}
                onChange={(e) =>
                  onUpdateSliceSettings({ margin: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">格間距 (px)</span>
              <input
                type="number"
                min={0}
                max={128}
                value={sliceSettings.spacing}
                onChange={(e) =>
                  onUpdateSliceSettings({ spacing: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-[11px] text-[#8D96A5] leading-relaxed">
              專為未均分格線設計：像素級分離每個角色與周圍特效，不裁切人物並自動置中校正。
            </p>

            {/* Target Frame Count Consolidation */}
            <div className="space-y-1.5 p-2 rounded-md bg-[#0F1115] border border-[#252A35]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#D2D8E2] whitespace-nowrap">
                  指定整合幀數
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={64}
                    placeholder="自動"
                    value={sliceSettings.targetFrameCount || ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      const val = raw === '' ? 0 : Math.max(0, Math.min(64, Number(raw) || 0));
                      onUpdateSliceSettings({ targetFrameCount: val });
                    }}
                    className="w-14 px-1.5 py-0.5 text-[11px] font-mono-num text-center bg-[#14171D] border border-[#2D3546] rounded text-white focus:outline-none focus:border-blue-500"
                  />
                  <span className="text-[10px] text-[#7D8798] whitespace-nowrap">
                    {sliceSettings.targetFrameCount && sliceSettings.targetFrameCount > 0
                      ? '幀'
                      : '自動'}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {[
                  { label: '自動', val: 0 },
                  { label: '8', val: 8 },
                  { label: '10', val: 10 },
                  { label: '12', val: 12 },
                  { label: '16', val: 16 },
                  { label: '20', val: 20 },
                ].map((opt) => {
                  const active = (sliceSettings.targetFrameCount ?? 0) === opt.val;
                  return (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => onUpdateSliceSettings({ targetFrameCount: opt.val })}
                      className={`py-1 text-[10px] font-mono-num rounded border transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200 font-medium'
                          : 'bg-[#14171D] border-[#262C38] text-[#8D96A5] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-[#737D8F] leading-snug">
                煙霧或碎件特效切太細時，指定幀數會自動將散落區塊就近整合，再點「套用切割」。
              </p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8D96A5]">特效／碎件吸附範圍</span>
                <span className="font-mono-num text-[#E8ECF2]">
                  {Math.round((sliceSettings.mergeRatio ?? 0.24) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={45}
                value={Math.round((sliceSettings.mergeRatio ?? 0.24) * 100)}
                onChange={(e) =>
                  onUpdateSliceSettings({ mergeRatio: Number(e.target.value) / 100 })
                }
                className="w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8D96A5]">最小角色區塊 (px)</span>
                <span className="font-mono-num text-[#E8ECF2]">{sliceSettings.minBlobSize}px</span>
              </div>
              <input
                type="range"
                min={6}
                max={64}
                value={sliceSettings.minBlobSize}
                onChange={(e) => onUpdateSliceSettings({ minBlobSize: Number(e.target.value) })}
                className="w-full"
              />
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[#C6CDD9] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sliceSettings.splitTouching !== false}
                onChange={(e) => onUpdateSliceSettings({ splitTouching: e.target.checked })}
                className="rounded border-[#343C4D] bg-[#0F1115]"
              />
              自動拆開相鄰輕微沾黏的角色
            </label>
          </div>
        )}

        {/* Centering / Alignment Calibration Mode */}
        <div className="space-y-1.5">
          <label className="text-[11px] text-[#8D96A5]">切割後置中校正方式</label>
          <select
            value={
              sliceSettings.alignMode ?? (sliceSettings.mode === 'auto' ? 'foot-anchor' : 'none')
            }
            onChange={(e) =>
              onUpdateSliceSettings({ alignMode: e.target.value as SliceAlignMode })
            }
            className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2A3140] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
          >
            <option value="foot-anchor">腳底重心置中（放招／光波不晃動）</option>
            <option value="bottom-center">底部水平置中（一般跑跳循環）</option>
            <option value="center">正中央完全置中（浮空／特效物件）</option>
            {sliceSettings.mode === 'grid' && (
              <option value="none">保留原格位置（不校正）</option>
            )}
          </select>
        </div>

        {/* Background Chroma Keying during Slice */}
        <div className="space-y-1.5">
          <label className="text-[11px] text-[#8D96A5]">切割時去背模式</label>
          <select
            value={sliceSettings.bgRemoval}
            onChange={(e) =>
              onUpdateSliceSettings({ bgRemoval: e.target.value as BgRemovalMode })
            }
            className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2A3140] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
          >
            <option value="none">保留原始透明通道</option>
            <option value="edge-white-transparent">外圍連通去白底（保綠衣＋吃白邊）</option>
            <option value="auto">自動偵測四角背景色去背</option>
            <option value="green">綠幕去背 (#00FF00 + 邊緣抗溢色)</option>
            <option value="magenta">洋紅幕去背 (#FF00FF · 保護綠色服裝)</option>
            <option value="white">純白去背 (#FFFFFF)</option>
          </select>
        </div>

        {sliceSettings.bgRemoval !== 'none' &&
          sliceSettings.bgRemoval !== 'edge-white-transparent' &&
          sliceSettings.bgRemoval !== 'edge-white-greenscreen' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#8D96A5]">去背容差</span>
              <span className="font-mono-num text-[#E8ECF2]">{sliceSettings.tolerance}</span>
            </div>
            <input
              type="range"
              min={10}
              max={120}
              value={sliceSettings.tolerance}
              onChange={(e) => onUpdateSliceSettings({ tolerance: Number(e.target.value) })}
              className="w-full"
            />
          </div>
        )}

        <button
          type="button"
          disabled={!hasSourceSheet || isSlicing}
          onClick={onRunSlice}
          className="w-full py-2 text-xs font-medium rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#222834] disabled:text-[#667085] text-white transition-colors"
        >
          {isSlicing
            ? '正在智慧分析切割...'
            : sliceSettings.mode === 'auto'
              ? '智慧切割並置中校正'
              : '套用網格切割設定'}
        </button>
      </div>

      {/* Section 3: Canvas Layout, Global Scale & Output Background */}
      <div className="p-4 space-y-3.5">
        <h2 className="text-xs font-semibold text-[#E8ECF2] tracking-wide flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-blue-400" />
          排版規格與輸出設定
        </h2>

        {/* Cell Dimensions */}
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[#8D96A5]">單格寬 W (px)</span>
            <input
              type="number"
              min={16}
              max={2048}
              value={config.cellWidth}
              onChange={(e) =>
                onUpdateConfig({ cellWidth: Math.max(16, Number(e.target.value) || 64) })
              }
              className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#8D96A5]">單格高 H (px)</span>
            <input
              type="number"
              min={16}
              max={2048}
              value={config.cellHeight}
              onChange={(e) =>
                onUpdateConfig({ cellHeight: Math.max(16, Number(e.target.value) || 64) })
              }
              className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#8D96A5]">自動排欄數</span>
            <input
              type="number"
              min={1}
              max={32}
              value={config.columns}
              onChange={(e) =>
                onUpdateConfig({ columns: Math.max(1, Number(e.target.value) || 4) })
              }
              className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#8D96A5]">影格間距 (px)</span>
            <input
              type="number"
              min={0}
              max={64}
              value={config.padding}
              onChange={(e) =>
                onUpdateConfig({ padding: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2 py-1 text-xs font-mono-num bg-[#0F1115] border border-[#2A3140] rounded text-white focus:outline-none focus:border-blue-500"
            />
          </label>
        </div>

        {/* Global Output Scale */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[11px] text-[#8D96A5]">整體輸出縮放倍率</span>
            <span className="font-mono-num text-white">{Math.round(config.globalScale * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.25}
            max={4}
            step={0.05}
            value={Math.min(4, Math.max(0.25, config.globalScale))}
            onChange={(e) => onUpdateConfig({ globalScale: Number(e.target.value) })}
            className="w-full"
          />
          <div className="grid grid-cols-4 gap-1">
            {[0.5, 1, 2, 4].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onUpdateConfig({ globalScale: s })}
                className={`py-1 text-[11px] font-mono-num rounded border transition-colors ${
                  Math.abs(config.globalScale - s) < 0.01
                    ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                    : 'bg-[#191D26] border-[#262C38] text-[#8D96A5] hover:text-white'
                }`}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>

        {/* Output Background Color */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-[#8D96A5]">匯出背景設定</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'transparent', label: '透明背景', swatch: 'bg-checkerboard-sm' },
                { id: 'white', label: '純白', swatch: 'bg-white' },
                { id: 'green', label: '綠幕', swatch: 'bg-[#00FF00]' },
              ] as { id: ExportBackground; label: string; swatch: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateConfig({ background: opt.id })}
                className={`flex flex-col items-center gap-1 py-2 px-1 rounded-md border text-[11px] transition-colors ${
                  config.background === opt.id
                    ? 'bg-[#1E2534] border-blue-500 text-white font-medium'
                    : 'bg-[#101319] border-[#242A36] text-[#8D96A5] hover:text-white'
                }`}
              >
                <span className={`w-4 h-4 rounded-xs border border-white/25 ${opt.swatch}`} />
                <span className="whitespace-nowrap">{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Pixelated vs Smooth */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-[#8D96A5]">縮放採樣演算法</span>
          <div className="grid grid-cols-2 p-0.5 bg-[#0F1115] border border-[#252A35] rounded-md">
            {(
              [
                { id: 'pixelated', label: '像素銳利' },
                { id: 'smooth', label: '平滑雙線性' },
              ] as { id: RenderSmoothing; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateConfig({ smoothing: opt.id })}
                className={`py-1.5 text-xs rounded transition-colors ${
                  config.smoothing === opt.id
                    ? 'bg-[#252B37] text-white font-medium'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
};
