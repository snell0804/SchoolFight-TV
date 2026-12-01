import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  FileArchive,
  FileCode2,
  FileJson,
  Globe,
  ImageDown,
  Loader2,
  X,
} from 'lucide-react';
import type {
  ExportBackground,
  ExportFormat,
  ParticleLayerConfig,
  RenderSmoothing,
  SheetConfig,
  SpriteFrame,
} from '../types/sprite';
import {
  buildExportJson,
  computeSheetBounds,
  downloadJson,
  downloadPng,
  downloadZipBundle,
  renderExportSheetCanvas,
  triggerDownload,
} from '../utils/imageProcessing';
import { buildExportHtml, downloadHtml } from '../utils/htmlExporter';

interface ExportModalProps {
  isOpen: boolean;
  frames: SpriteFrame[];
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  fps: number;
  onClose: () => void;
  onUpdateConfig: (patch: Partial<SheetConfig>) => void;
}

const FORMAT_OPTIONS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: 'phaser3', label: 'Phaser 3 / TexturePacker (JSON Hash)', hint: '最通用，含動畫序列與 Pivot' },
  { id: 'texturepacker-array', label: 'TexturePacker (JSON Array)', hint: 'PixiJS / CreateJS / 陣列結構' },
  { id: 'unity', label: 'Unity Sprite Editor JSON', hint: '左下角原點座標系 + PPU 設定' },
  { id: 'godot', label: 'Godot SpriteFrames JSON', hint: 'AtlasTexture 區域與 FPS 設定' },
  { id: 'generic', label: '通用 Web / CSS Game JSON', hint: '簡潔欄位 x, y, w, h, offset' },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  frames,
  config,
  particleConfig,
  fps,
  onClose,
  onUpdateConfig,
}) => {
  const [format, setFormat] = useState<ExportFormat>('phaser3');
  const [codeTab, setCodeTab] = useState<'json' | 'html'>('json');
  const [includeIndividualPngs, setIncludeIndividualPngs] = useState(false);
  const [includeHtmlInZip, setIncludeHtmlInZip] = useState(true);
  const [previewPngUrl, setPreviewPngUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExportingStudioHtml, setIsExportingStudioHtml] = useState(false);

  const visibleCount = frames.filter((f) => f.visible).length;
  const bounds = useMemo(() => computeSheetBounds(frames, config), [frames, config]);
  const outW = Math.max(1, Math.round(bounds.width * config.globalScale));
  const outH = Math.max(1, Math.round(bounds.height * config.globalScale));
  const cellOutW = Math.max(1, Math.round(config.cellWidth * config.globalScale));
  const cellOutH = Math.max(1, Math.round(config.cellHeight * config.globalScale));

  const [draftOutW, setDraftOutW] = useState<string>(String(outW));
  const [draftCellW, setDraftCellW] = useState<string>(String(cellOutW));

  useEffect(() => {
    setDraftOutW(String(outW));
  }, [outW]);

  useEffect(() => {
    setDraftCellW(String(cellOutW));
  }, [cellOutW]);

  const applyTargetOutW = (raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 16 || bounds.width <= 0) {
      setDraftOutW(String(outW));
      return;
    }
    const nextScale = Math.min(8, Math.max(0.1, val / bounds.width));
    onUpdateConfig({ globalScale: Number(nextScale.toFixed(4)) });
  };

  const applyTargetCellW = (raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 8 || config.cellWidth <= 0) {
      setDraftCellW(String(cellOutW));
      return;
    }
    const nextScale = Math.min(8, Math.max(0.1, val / config.cellWidth));
    onUpdateConfig({ globalScale: Number(nextScale.toFixed(4)) });
  };

  const jsonPreview = useMemo(
    () => buildExportJson(frames, config, format, fps),
    [frames, config, format, fps]
  );

  // Lightweight preview string (avoids lagging <pre> with huge base64 line)
  const htmlCodePreview = useMemo(
    () =>
      buildExportHtml(
        frames,
        config,
        format,
        fps,
        'data:image/png;base64,/* 匯出或複製時自動內嵌完整 PNG 圖檔 */'
      ),
    [frames, config, format, fps]
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    renderExportSheetCanvas(frames, config, particleConfig)
      .then(({ canvas }) => {
        if (active) setPreviewPngUrl(canvas.toDataURL('image/png'));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, frames, config, particleConfig]);

  if (!isOpen) return null;

  const flashStatus = (msg: string) => {
    setExportError(null);
    setExportStatus(msg);
    setTimeout(() => setExportStatus(null), 3000);
  };

  const handleCopyCode = async () => {
    try {
      let textToCopy = jsonPreview;
      if (codeTab === 'html') {
        let pngUrl = previewPngUrl;
        if (!pngUrl) {
          const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
          pngUrl = canvas.toDataURL('image/png');
        }
        textToCopy = buildExportHtml(frames, config, format, fps, pngUrl);
      }
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const handleExportPng = async () => {
    await downloadPng(frames, config, particleConfig);
    flashStatus('已下載 PNG Sprite Sheet');
  };

  const handleExportJson = () => {
    downloadJson(frames, config, format, fps);
    flashStatus('已下載 JSON 遊戲引擎資料檔');
  };

  const handleExportHtml = async () => {
    await downloadHtml(frames, config, format, fps, particleConfig);
    flashStatus('已下載獨立互動動畫 HTML 檔 (.html)');
  };

  const handleExportZip = async () => {
    await downloadZipBundle(
      frames,
      config,
      format,
      fps,
      includeIndividualPngs,
      particleConfig,
      includeHtmlInZip
        ? (pngDataUrl) => buildExportHtml(frames, config, format, fps, pngDataUrl)
        : undefined
    );
    flashStatus(
      includeHtmlInZip
        ? '已下載完整 PNG + JSON + HTML 套件 (.zip)'
        : '已下載完整 PNG + JSON 套件 (.zip)'
    );
  };

  const handleExportStudioOfflineHtml = async () => {
    setIsExportingStudioHtml(true);
    setExportError(null);
    try {
      const res = await fetch('/api/export/studio-html');
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || '無法產生單檔工具 HTML');
      }
      const htmlBlob = await res.blob();
      triggerDownload(htmlBlob, 'SpriteForge_Studio_Offline.html');
      flashStatus('已下載 SpriteForge Studio 離線單檔 HTML');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '單檔 HTML 匯出失敗');
    } finally {
      setIsExportingStudioHtml(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-[#14171D] border border-[#2B3240] rounded-lg shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#242935] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-semibold text-[#E8ECF2]">
              匯出 Sprite Sheet、JSON 與獨立 HTML
            </h2>
            <p className="text-xs text-[#8D96A5] font-mono-num mt-0.5">
              輸出解析度 {outW} × {outH} px · 單幀 {cellOutW} × {cellOutH} px · 間距 {config.padding}px · 共 {visibleCount} 幀 · {fps} FPS
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#8D96A5] hover:text-white hover:bg-[#1F2430] rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Settings + PNG Preview */}
          <div className="lg:col-span-5 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#D2D8E2]">檔案名稱</label>
              <input
                type="text"
                value={config.projectName}
                onChange={(e) => onUpdateConfig({ projectName: e.target.value })}
                className="w-full px-3 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Background selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#D2D8E2]">輸出背景格式</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'transparent', label: '透明背景', swatch: 'bg-checkerboard-sm' },
                    { id: 'white', label: '純白 #FFFFFF', swatch: 'bg-white' },
                    { id: 'green', label: '綠幕 #00FF00', swatch: 'bg-[#00FF00]' },
                  ] as { id: ExportBackground; label: string; swatch: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateConfig({ background: opt.id })}
                    className={`flex flex-col items-center gap-1.5 py-2 px-1.5 rounded-md border text-[11px] transition-colors ${
                      config.background === opt.id
                        ? 'bg-[#1F2838] border-blue-500 text-white font-medium'
                        : 'bg-[#101319] border-[#262C38] text-[#94A0B4] hover:text-white'
                    }`}
                  >
                    <span className={`w-4 h-4 rounded-xs border border-white/25 ${opt.swatch}`} />
                    <span className="whitespace-nowrap">{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Output Resolution, Padding & Quality Controls */}
            <div className="p-3 rounded-lg bg-[#101319] border border-[#252B37] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#D2D8E2]">輸出解析度與無縫排版設定</span>
                <span className="text-[11px] font-mono-num text-blue-300">
                  {Math.round(config.globalScale * 100)}%
                </span>
              </div>

              {/* Scale Presets + Slider */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-6 gap-1">
                  {[0.5, 1, 1.5, 2, 3, 4].map((scaleVal) => (
                    <button
                      key={scaleVal}
                      type="button"
                      onClick={() => onUpdateConfig({ globalScale: scaleVal })}
                      className={`py-1 text-[11px] font-mono-num rounded border transition-colors whitespace-nowrap ${
                        Math.abs(config.globalScale - scaleVal) < 0.01
                          ? 'bg-blue-600/20 border-blue-500 text-blue-200 font-medium'
                          : 'bg-[#151922] border-[#262C38] text-[#8D96A5] hover:text-white'
                      }`}
                    >
                      {scaleVal}×
                    </button>
                  ))}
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
              </div>

              {/* Direct Pixel Size Inputs */}
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">輸出總寬度 (px)</span>
                  <input
                    type="number"
                    min={16}
                    max={16384}
                    value={draftOutW}
                    onChange={(e) => setDraftOutW(e.target.value)}
                    onBlur={() => applyTargetOutW(draftOutW)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') applyTargetOutW(draftOutW);
                    }}
                    className="w-full px-2 py-1 text-xs font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">單幀寬度 (px)</span>
                  <input
                    type="number"
                    min={8}
                    max={4096}
                    value={draftCellW}
                    onChange={(e) => setDraftCellW(e.target.value)}
                    onBlur={() => applyTargetCellW(draftCellW)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') applyTargetCellW(draftCellW);
                    }}
                    className="w-full px-2 py-1 text-xs font-mono-num bg-[#0B0D11] border border-[#2C3444] rounded text-white focus:outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              {/* Padding (Separator Line Control) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#8D96A5]">影格間距（設為 0px 去除分隔線）</span>
                  <span className="text-[11px] font-mono-num text-[#C6CDD9]">{config.padding} px</span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {[
                    { label: '0px 無線', val: 0 },
                    { label: '2px', val: 2 },
                    { label: '4px', val: 4 },
                    { label: '8px', val: 8 },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => onUpdateConfig({ padding: opt.val })}
                      className={`py-1 text-[11px] font-mono-num rounded border transition-colors whitespace-nowrap ${
                        config.padding === opt.val
                          ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-200 font-medium'
                          : 'bg-[#151922] border-[#262C38] text-[#8D96A5] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Smoothing Quality */}
              <div className="space-y-1.5">
                <span className="text-[11px] text-[#8D96A5]">縮放畫質演算法</span>
                <div className="grid grid-cols-2 p-0.5 bg-[#0B0D11] border border-[#252A35] rounded-md">
                  {(
                    [
                      { id: 'smooth', label: '平滑高畫質' },
                      { id: 'pixelated', label: '像素銳利' },
                    ] as { id: RenderSmoothing; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateConfig({ smoothing: opt.id })}
                      className={`py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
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

            {/* Engine Format Selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#D2D8E2]">遊戲引擎 JSON 格式</label>
              <div className="space-y-1.5">
                {FORMAT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFormat(opt.id)}
                    className={`w-full px-3 py-2 rounded-md border text-left transition-colors ${
                      format === opt.id
                        ? 'bg-blue-600/15 border-blue-500 text-white'
                        : 'bg-[#101319] border-[#252B37] text-[#C6CDD9] hover:border-[#374052]'
                    }`}
                  >
                    <div className="text-xs font-medium">{opt.label}</div>
                    <div className="text-[11px] text-[#7D8798]">{opt.hint}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-[#C6CDD9] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeHtmlInZip}
                  onChange={(e) => setIncludeHtmlInZip(e.target.checked)}
                  className="rounded border-[#343C4D] bg-[#0F1115]"
                />
                ZIP 打包時同時附上獨立 HTML 動畫預覽檔 (.html)
              </label>

              <label className="flex items-center gap-2 text-xs text-[#C6CDD9] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeIndividualPngs}
                  onChange={(e) => setIncludeIndividualPngs(e.target.checked)}
                  className="rounded border-[#343C4D] bg-[#0F1115]"
                />
                ZIP 打包時同時附上每一幀獨立 PNG 檔（frames/）
              </label>
            </div>

            {/* Standalone Studio Offline HTML Export */}
            <div className="pt-3 border-t border-[#242935] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#D2D8E2] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-emerald-400" />
                  匯出本工具離線單檔 HTML
                </span>
              </div>
              <p className="text-[11px] text-[#7D8798] leading-relaxed">
                將整個 SpriteForge Studio 打包成單一 .html 檔案供離線使用（切割、對齊、洋蔥皮、粒子與匯出皆可離線運作；AI 生成與 GitHub 同步需連線伺服器）。
              </p>
              <button
                type="button"
                disabled={isExportingStudioHtml}
                onClick={handleExportStudioOfflineHtml}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-200 bg-emerald-600/15 hover:bg-emerald-600/25 disabled:opacity-50 border border-emerald-500/40 rounded-md transition-colors whitespace-nowrap"
              >
                {isExportingStudioHtml ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    正在打包單檔 HTML...
                  </>
                ) : (
                  <>
                    <FileCode2 className="w-3.5 h-3.5" />
                    下載 SpriteForge Studio 單檔 HTML
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right: PNG + JSON / HTML Live Previews */}
          <div className="lg:col-span-7 flex flex-col gap-4 min-h-0">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#D2D8E2]">PNG 輸出即時預覽</span>
                <span className="text-[11px] font-mono-num text-[#8D96A5]">
                  {outW} × {outH} px · {config.padding === 0 ? '無分隔線' : `間距 ${config.padding}px`}
                </span>
              </div>
              <div className="h-44 rounded-lg border border-[#282F3D] bg-checkerboard flex items-center justify-center p-3 overflow-hidden">
                {previewPngUrl ? (
                  <img
                    src={previewPngUrl}
                    alt="PNG 輸出預覽"
                    className={`max-w-full max-h-full object-contain shadow-lg ${
                      config.smoothing === 'pixelated' ? 'pixelated' : ''
                    }`}
                  />
                ) : (
                  <span className="text-xs text-[#7D8798]">正在算繪預覽...</span>
                )}
              </div>
            </div>

            <div className="flex-1 flex flex-col min-h-[240px] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-[#0F1115] border border-[#252B37] rounded-md p-0.5">
                  <button
                    type="button"
                    onClick={() => setCodeTab('json')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                      codeTab === 'json'
                        ? 'bg-[#252B37] text-white font-medium'
                        : 'text-[#8D96A5] hover:text-white'
                    }`}
                  >
                    <Code2 className="w-3 h-3 text-blue-400" />
                    JSON 引擎資料
                  </button>
                  <button
                    type="button"
                    onClick={() => setCodeTab('html')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                      codeTab === 'html'
                        ? 'bg-[#252B37] text-white font-medium'
                        : 'text-[#8D96A5] hover:text-white'
                    }`}
                  >
                    <FileCode2 className="w-3 h-3 text-emerald-400" />
                    HTML 獨立動畫網頁
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#C6CDD9] hover:text-white bg-[#1C212B] border border-[#2C3444] rounded transition-colors whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      已複製 {codeTab === 'html' ? '完整 HTML' : 'JSON'}
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      複製{codeTab === 'html' ? '完整 HTML' : '代碼'}
                    </>
                  )}
                </button>
              </div>
              <pre className="flex-1 max-h-72 overflow-auto p-3 rounded-lg bg-[#0B0D11] border border-[#252B37] font-mono-num text-[11px] text-[#B8C4D8] leading-relaxed">
                {codeTab === 'json' ? jsonPreview : htmlCodePreview}
              </pre>
            </div>
          </div>
        </div>

        {/* Footer Export Buttons */}
        <div className="px-5 py-3.5 border-t border-[#242935] bg-[#11141A] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-medium min-h-[18px]">
            {exportError ? (
              <span className="text-red-400">{exportError}</span>
            ) : exportStatus ? (
              <span className="text-emerald-400 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                {exportStatus}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportPng}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E8ECF2] bg-[#1D222D] hover:bg-[#262D3B] border border-[#303849] rounded-md transition-colors whitespace-nowrap"
            >
              <ImageDown className="w-3.5 h-3.5 text-blue-400" />
              下載 PNG
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E8ECF2] bg-[#1D222D] hover:bg-[#262D3B] border border-[#303849] rounded-md transition-colors whitespace-nowrap"
            >
              <FileJson className="w-3.5 h-3.5 text-amber-400" />
              下載 JSON
            </button>
            <button
              type="button"
              onClick={handleExportHtml}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E8ECF2] bg-[#1D222D] hover:bg-[#262D3B] border border-emerald-500/45 rounded-md transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
              下載動畫 HTML
            </button>
            <button
              type="button"
              onClick={handleExportZip}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap"
            >
              <FileArchive className="w-3.5 h-3.5" />
              打包下載 (.zip)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

