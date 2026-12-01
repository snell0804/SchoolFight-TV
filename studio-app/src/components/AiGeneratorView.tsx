import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileImage,
  KeyRound,
  Loader2,
  Scissors,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { BgRemovalMode, DetectedSliceBox, SliceSettings } from '../types/sprite';
import { detectSmartSpriteBoxes, fileToDataUrl } from '../utils/imageProcessing';
import {
  generateSpriteSheetDualMode,
  loadStoredGeminiKey,
  saveStoredGeminiKey,
} from '../utils/geminiBrowserClient';
import { hasExpressBackend } from '../utils/githubClient';

export interface AiReferencePreset {
  dataUrl: string;
  name: string;
  prompt?: string;
}

interface AiGeneratorViewProps {
  initialReference?: AiReferencePreset | null;
  onApplyGeneratedSheet: (
    imageDataUrl: string,
    sliceConfig: SliceSettings,
    suggestedName: string
  ) => Promise<void>;
}

const ACTION_PRESETS = [
  {
    label: '待機呼吸循環 (5×2)',
    prompt: '依據此角色設定稿，繪製 2D 橫向動作遊戲待機呼吸與髮絲衣擺微幅律動循環動畫（Idle Breathing），2% 純黑粗外框、腳底基準線固定不動。',
  },
  {
    label: '流暢跑步循環 (5×2)',
    prompt: '依據此角色設定稿，繪製側面流暢跑步循環動畫（Run Cycle），保持服裝、髮型、2% 純黑外框與頭身比例完全一致，重心平穩。',
  },
  {
    label: '三連擊攻擊招式 (5×2)',
    prompt: '依據此角色設定稿，繪製前搖蓄力、高速揮擊出招、命中特效與收招回正的完整攻擊動畫（Combo Attack），特效收在單格安全範圍內不跨格。',
  },
  {
    label: '受傷硬直踉蹌 (5×2)',
    prompt: '依據此角色設定稿，繪製受擊閃白震退、後仰踉蹌、蹲姿緩衝到重新站穩的受傷硬直動畫（Hurt / Hitstun）。',
  },
  {
    label: '戰鬥勝利慶祝 (5×2)',
    prompt: '依據此角色設定稿，繪製過關躍起歡呼並擺出招牌勝利姿勢的慶祝動畫（Victory Pose）。',
  },
];

const GRID_PRESETS = [
  { label: '2 × 2（4 幀）', cols: 2, rows: 2 },
  { label: '4 × 2（8 幀）', cols: 4, rows: 2 },
  { label: '3 × 3（9 幀）', cols: 3, rows: 3 },
  { label: '5 × 2（10 幀 · SchoolFight 標準）', cols: 5, rows: 2 },
  { label: '4 × 3（12 幀）', cols: 4, rows: 3 },
  { label: '4 × 4（16 幀）', cols: 4, rows: 4 },
  { label: '5 × 4（20 幀）', cols: 5, rows: 4 },
];

export const AiGeneratorView: React.FC<AiGeneratorViewProps> = ({
  initialReference,
  onApplyGeneratedSheet,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const externalSheetInputRef = useRef<HTMLInputElement>(null);

  const [referenceImage, setReferenceImage] = useState<string | null>(
    initialReference?.dataUrl ?? null
  );
  const [referenceName, setReferenceName] = useState<string>(initialReference?.name ?? '');
  const [prompt, setPrompt] = useState<string>(
    initialReference?.prompt || ACTION_PRESETS[0].prompt
  );
  const [gridIndex, setGridIndex] = useState<number>(3); // default 5x2 (10 frames)
  const [style, setStyle] = useState<'faithful' | 'pixel' | 'cel' | 'vector'>('faithful');
  const [viewAngle, setViewAngle] = useState<'side' | 'three_quarter' | 'front'>('side');
  const [bgMode, setBgMode] = useState<'green' | 'magenta' | 'white'>('magenta');
  const [quality, setQuality] = useState<'standard' | 'pro'>('standard');

  const [geminiKey, setGeminiKey] = useState<string>(() => loadStoredGeminiKey());
  const [isStaticMode, setIsStaticMode] = useState<boolean>(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedImage, setGeneratedImage] = useState<string | null>(null);
  const [sliceMode, setSliceMode] = useState<'grid' | 'auto'>('auto');
  const [tolerance, setTolerance] = useState(46);
  const [lockTargetCount, setLockTargetCount] = useState(true);
  const [autoPreviewBoxes, setAutoPreviewBoxes] = useState<{
    width: number;
    height: number;
    boxes: DetectedSliceBox[];
  } | null>(null);

  useEffect(() => {
    hasExpressBackend().then((ok) => setIsStaticMode(!ok));
  }, []);

  useEffect(() => {
    if (initialReference?.dataUrl) {
      setReferenceImage(initialReference.dataUrl);
      setReferenceName(initialReference.name);
      if (initialReference.prompt) {
        setPrompt(initialReference.prompt);
      }
    }
  }, [initialReference]);

  const activeGrid = GRID_PRESETS[gridIndex];
  const expectedFrames = activeGrid.cols * activeGrid.rows;

  const resolveBgRemoval = (): BgRemovalMode => {
    if (bgMode === 'white') return 'white';
    if (bgMode === 'magenta') return 'magenta';
    return 'green';
  };

  useEffect(() => {
    if (!generatedImage || sliceMode !== 'auto') {
      setAutoPreviewBoxes(null);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      detectSmartSpriteBoxes(generatedImage, {
        mode: 'auto',
        cols: activeGrid.cols,
        rows: activeGrid.rows,
        margin: 0,
        spacing: 0,
        bgRemoval: resolveBgRemoval(),
        tolerance,
        minBlobSize: 16,
        alignMode: 'foot-anchor',
        mergeRatio: 0.24,
        splitTouching: true,
        targetFrameCount: lockTargetCount ? expectedFrames : 0,
      })
        .then((res) => {
          if (active) setAutoPreviewBoxes(res);
        })
        .catch(() => {
          if (active) setAutoPreviewBoxes(null);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    generatedImage,
    sliceMode,
    bgMode,
    tolerance,
    activeGrid.cols,
    activeGrid.rows,
    lockTargetCount,
    expectedFrames,
  ]);

  const handleUploadReference = async (file: File) => {
    try {
      const dataUrl = await fileToDataUrl(file);
      setReferenceImage(dataUrl);
      setReferenceName(file.name);
      setErrorMsg(null);
    } catch {
      setErrorMsg('無法讀取設定稿圖片，請選擇 PNG、JPG 或 WebP 格式。');
    }
  };

  const handleUploadExternalSheet = async (file: File) => {
    try {
      const dataUrl = await fileToDataUrl(file);
      setGeneratedImage(dataUrl);
      if (!referenceName) {
        setReferenceName(file.name);
      }
      setErrorMsg(null);
    } catch {
      setErrorMsg('無法讀取外部 Sprite Sheet 圖檔。');
    }
  };

  const handleGenerate = async () => {
    setIsGenerating(true);
    setErrorMsg(null);
    try {
      const data = await generateSpriteSheetDualMode({
        prompt,
        referenceImage,
        style,
        cols: activeGrid.cols,
        rows: activeGrid.rows,
        bgMode,
        quality,
        viewAngle,
        apiKey: geminiKey,
      });
      setGeneratedImage(data.imageDataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 生成發生未知錯誤');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApply = async () => {
    if (!generatedImage) return;
    setIsApplying(true);
    setErrorMsg(null);
    try {
      const settings: SliceSettings = {
        mode: sliceMode,
        cols: activeGrid.cols,
        rows: activeGrid.rows,
        margin: 0,
        spacing: 0,
        bgRemoval: resolveBgRemoval(),
        tolerance,
        minBlobSize: 16,
        alignMode: 'foot-anchor',
        mergeRatio: 0.24,
        splitTouching: true,
        targetFrameCount: lockTargetCount ? expectedFrames : 0,
      };
      const baseName = referenceName
        ? referenceName.replace(/\.[^.]+$/, '') + '_sheet'
        : 'ai_character_sheet';
      await onApplyGeneratedSheet(generatedImage, settings, baseName);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '自動切割匯入失敗');
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0C0E12] p-6">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Character Reference Upload & Prompt Controls */}
        <div className="lg:col-span-6 space-y-4 bg-[#14171D] border border-[#252A35] rounded-lg p-5">
          <div>
            <h2 className="text-base font-semibold text-[#E8ECF2]">
              AI 角色 Sprite Sheet 生成工坊
            </h2>
            <p className="text-xs text-[#8D96A5] mt-1 leading-relaxed">
              上傳角色三視圖或從「角色＆素材設定」一鍵帶入設定稿，AI 將忠實維持角色造型生成標準網格 Sprite Sheet；亦可直接匯入 ChatGPT / Manus 產出的圖表一鍵去背切割。
            </p>
          </div>

          {/* Optional Browser Gemini API Key (essential on GitHub Pages static mode) */}
          <div className="p-3 rounded-md bg-[#0F1115] border border-[#262D3B] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-[#D2D8E2] flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                Gemini API Key（{isStaticMode ? '純前端模式必填，僅存本機' : '選填，可覆蓋後端金鑰'}）
              </label>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-blue-400 hover:text-blue-300"
              >
                取得免費/付費 Key ↗
              </a>
            </div>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => {
                setGeminiKey(e.target.value);
                saveStoredGeminiKey(e.target.value);
              }}
              placeholder="AIzaSy...（儲存於瀏覽器 localStorage，絕不上傳 GitHub）"
              className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white placeholder:text-[#5B6475] focus:outline-none focus:border-blue-500"
            />
          </div>

          {/* Reference Character Sheet Uploader */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#D2D8E2]">
                角色設定稿 / 三視圖參考圖（選填，建議上傳）
              </label>
              {referenceImage && (
                <button
                  type="button"
                  onClick={() => {
                    setReferenceImage(null);
                    setReferenceName('');
                  }}
                  className="text-[11px] text-[#94A0B4] hover:text-red-400 flex items-center gap-1"
                >
                  <X className="w-3 h-3" />
                  移除參考圖
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadReference(f);
                e.target.value = '';
              }}
            />

            {referenceImage ? (
              <div className="relative rounded-lg border border-[#2C3444] bg-[#0F1115] p-3 flex items-center gap-4">
                <img
                  src={referenceImage}
                  alt="角色設定稿預覽"
                  className="w-24 h-24 object-contain rounded bg-checkerboard-sm border border-[#252A35] shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-medium text-[#E8ECF2] truncate">
                    {referenceName || '角色三視圖參考稿'}
                  </div>
                  <p className="text-[11px] text-[#8D96A5] leading-relaxed">
                    AI 生成時將嚴格鎖定此參考圖之角色服裝、髮型、武器與色盤。
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs text-blue-400 hover:text-blue-300 font-medium"
                  >
                    更換圖片
                  </button>
                </div>
              </div>
            ) : (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleUploadReference(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg border border-dashed border-[#343D4F] hover:border-blue-500/70 bg-[#101319] hover:bg-[#151A23] p-4 text-center cursor-pointer transition-colors"
              >
                <Upload className="w-5 h-5 text-blue-400 mx-auto mb-1.5" />
                <div className="text-xs font-medium text-[#E8ECF2]">
                  拖放或點擊上傳角色三視圖 / 立繪設定稿
                </div>
                <div className="text-[11px] text-[#7D8798] mt-1">
                  支援 PNG / JPG / WebP · 亦可從「角色＆素材設定」直接送入三視圖
                </div>
              </div>
            )}
          </div>

          {/* Prompt + Action Presets */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-[#D2D8E2]">動作與角色提示詞</label>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="例如：依據此角色三視圖，繪製側面 10 幀流暢跑步循環動畫..."
              className="w-full px-3 py-2 text-xs leading-relaxed bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] placeholder-[#5F697B] focus:outline-none focus:border-blue-500 resize-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {ACTION_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setPrompt(p.prompt)}
                  className="px-2.5 py-1 text-[11px] text-[#B8C1D1] hover:text-white bg-[#1B202A] hover:bg-[#252C3A] border border-[#2A3140] rounded transition-colors"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Grid, Style, View Angle, Background, Quality */}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">網格幀數規格</span>
              <select
                value={gridIndex}
                onChange={(e) => {
                  const nextIdx = Number(e.target.value);
                  setGridIndex(nextIdx);
                  const chosen = GRID_PRESETS[nextIdx];
                  if (chosen && chosen.cols * chosen.rows >= 20) {
                    setQuality('pro');
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
              >
                {GRID_PRESETS.map((g, idx) => (
                  <option key={g.label} value={idx}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">美術風格模式</span>
              <select
                value={style}
                onChange={(e) =>
                  setStyle(e.target.value as 'faithful' | 'pixel' | 'cel' | 'vector')
                }
                className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
              >
                <option value="faithful">忠實還原參考設定稿（2% 純黑粗框）</option>
                <option value="pixel">2D 像素風格 (Pixel Art)</option>
                <option value="cel">日系賽璐珞手繪風</option>
                <option value="vector">現代獨立遊戲向量風</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">攝影機視角</span>
              <select
                value={viewAngle}
                onChange={(e) =>
                  setViewAngle(e.target.value as 'side' | 'three_quarter' | 'front')
                }
                className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
              >
                <option value="side">橫向捲軸側面（朝右）</option>
                <option value="three_quarter">2.5D 俯視 45° RPG</option>
                <option value="front">正面視角</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">去背底色（自動去背用）</span>
              <select
                value={bgMode}
                onChange={(e) => setBgMode(e.target.value as 'green' | 'magenta' | 'white')}
                className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] focus:outline-none focus:border-blue-500"
              >
                <option value="magenta">洋紅幕 #FF00FF（推薦 · 保護綠色制服）</option>
                <option value="green">純綠幕 #00FF00（通用去背）</option>
                <option value="white">純白底 #FFFFFF</option>
              </select>
            </label>
          </div>

          {/* Quality Model Selector */}
          <div className="space-y-1.5">
            <span className="text-[11px] text-[#8D96A5]">AI 圖像生成品質</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setQuality('standard')}
                className={`p-2.5 rounded-md border text-left transition-colors ${
                  quality === 'standard'
                    ? 'bg-blue-600/15 border-blue-500 text-white'
                    : 'bg-[#101319] border-[#252B37] text-[#94A0B4] hover:text-white'
                }`}
              >
                <div className="text-xs font-medium">標準高速生成 (Flash Image)</div>
                <div className="text-[11px] text-[#7D8798] mt-0.5">適合 5×2 快速迭代測試</div>
              </button>
              <button
                type="button"
                onClick={() => setQuality('pro')}
                className={`p-2.5 rounded-md border text-left transition-colors ${
                  quality === 'pro'
                    ? 'bg-blue-600/15 border-blue-500 text-white'
                    : 'bg-[#101319] border-[#252B37] text-[#94A0B4] hover:text-white'
                }`}
              >
                <div className="text-xs font-medium">高解析精細模式 (Pro Image)</div>
                <div className="text-[11px] text-[#7D8798] mt-0.5">適合 10~20 幀與細緻設定稿</div>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-md bg-red-500/10 border border-red-500/35 text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isGenerating}
              onClick={handleGenerate}
              className="py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#26324B] text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在生成 {expectedFrames} 幀...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  AI 生成 {activeGrid.cols}×{activeGrid.rows} 圖表
                </>
              )}
            </button>

            <input
              ref={externalSheetInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadExternalSheet(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => externalSheetInputRef.current?.click()}
              className="py-2.5 px-3 rounded-md bg-[#1B2230] hover:bg-[#252F42] border border-[#2E384D] text-[#E8ECF2] text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
              title="若使用 ChatGPT / Manus 生成了綠幕或洋紅幕 Sprite Sheet，可直接匯入右側預覽並自動去背切割"
            >
              <FileImage className="w-4 h-4 text-emerald-400" />
              匯入 GPT / Manus 圖表切割
            </button>
          </div>
        </div>

        {/* Right: Generated Result Preview & Auto-Slice Import */}
        <div className="lg:col-span-6 space-y-4 bg-[#14171D] border border-[#252A35] rounded-lg p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#E8ECF2]">生成結果與自動切割預覽</h3>
            {generatedImage && (
              <span className="text-xs text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                已就緒
              </span>
            )}
          </div>

          <div className="relative aspect-square w-full rounded-lg border border-[#282F3D] bg-[#0B0D11] overflow-hidden flex items-center justify-center">
            {isGenerating ? (
              <div className="text-center space-y-3 p-6">
                <Loader2 className="w-8 h-8 text-blue-400 animate-spin mx-auto" />
                <div className="text-xs font-medium text-[#D2D8E2]">
                  AI 正在繪製連續動作幀並對齊角色比例...
                </div>
                <div className="text-[11px] text-[#7D8798]">約需 10–25 秒，請稍候</div>
              </div>
            ) : generatedImage ? (
              <div className="relative w-full h-full flex items-center justify-center p-2">
                <div className="relative inline-block max-w-full max-h-full">
                  <img
                    src={generatedImage}
                    alt="AI 生成之 Sprite Sheet"
                    className="max-w-full max-h-[400px] object-contain block rounded-xs"
                  />
                  {/* Preview Slice Grid or Smart Contour Overlay */}
                  {sliceMode === 'grid' ? (
                    <div
                      className="absolute inset-0 pointer-events-none grid"
                      style={{
                        gridTemplateColumns: `repeat(${activeGrid.cols}, 1fr)`,
                        gridTemplateRows: `repeat(${activeGrid.rows}, 1fr)`,
                      }}
                    >
                      {Array.from({ length: activeGrid.cols * activeGrid.rows }).map((_, i) => (
                        <div
                          key={i}
                          className="border border-blue-400/60 flex items-start justify-start p-1"
                        >
                          <span className="px-1 py-0.5 text-[10px] font-mono-num bg-black/70 text-white rounded-xs leading-none">
                            #{i + 1}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    autoPreviewBoxes &&
                    autoPreviewBoxes.boxes.length > 0 && (
                      <div className="absolute inset-0 pointer-events-none">
                        {autoPreviewBoxes.boxes.map((box, i) => (
                          <div
                            key={i}
                            className="absolute border border-emerald-400/90 bg-emerald-400/10"
                            style={{
                              left: `${(box.x / autoPreviewBoxes.width) * 100}%`,
                              top: `${(box.y / autoPreviewBoxes.height) * 100}%`,
                              width: `${(box.w / autoPreviewBoxes.width) * 100}%`,
                              height: `${(box.h / autoPreviewBoxes.height) * 100}%`,
                            }}
                          >
                            <span className="absolute top-0 left-0 px-1 py-0.5 text-[9px] font-mono-num bg-emerald-600 text-white leading-none">
                              #{i + 1}
                            </span>
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </div>
              </div>
            ) : (
              <div className="text-center max-w-xs space-y-2 p-6">
                <div className="text-xs font-medium text-[#B8C1D1]">尚未載入預覽圖表</div>
                <p className="text-[11px] text-[#737D8F] leading-relaxed">
                  於左側上傳角色設定稿點擊 AI 生成，或直接匯入外部生成的 Sprite Sheet，即可預覽智慧輪廓框、一鍵去背切割並腳底置中。
                </p>
              </div>
            )}
          </div>

          {generatedImage && (
            <div className="space-y-3 pt-2 border-t border-[#222731]">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSliceMode('auto')}
                  className={`py-1.5 text-xs rounded border transition-colors ${
                    sliceMode === 'auto'
                      ? 'bg-[#252B37] border-emerald-500/60 text-white font-medium'
                      : 'bg-[#0F1115] border-[#262C38] text-[#8D96A5]'
                  }`}
                >
                  智慧輪廓切割＋置中（推薦）
                </button>
                <button
                  type="button"
                  onClick={() => setSliceMode('grid')}
                  className={`py-1.5 text-xs rounded border transition-colors ${
                    sliceMode === 'grid'
                      ? 'bg-[#252B37] border-blue-500/60 text-white font-medium'
                      : 'bg-[#0F1115] border-[#262C38] text-[#8D96A5]'
                  }`}
                >
                  均勻網格切割 ({activeGrid.cols}×{activeGrid.rows})
                </button>
              </div>

              {sliceMode === 'auto' && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0F1115] border border-[#242A36]">
                  <label className="flex items-center gap-2 text-[11px] text-[#C6CDD9] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={lockTargetCount}
                      onChange={(e) => setLockTargetCount(e.target.checked)}
                      className="rounded border-[#343C4D] bg-[#14171D]"
                    />
                    自動整合為 {expectedFrames} 幀（避免煙霧／特效切太細）
                  </label>
                  {autoPreviewBoxes && (
                    <span className="text-[11px] font-mono-num text-emerald-400 whitespace-nowrap shrink-0">
                      偵測 {autoPreviewBoxes.boxes.length} 幀
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8D96A5]">
                    自動去背容差（
                    {bgMode === 'magenta'
                      ? '洋紅幕 #FF00FF'
                      : bgMode === 'green'
                        ? '綠幕 #00FF00'
                        : '純白 #FFFFFF'}
                    ）
                  </span>
                  <span className="font-mono-num text-white">{tolerance}</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={tolerance}
                  onChange={(e) => setTolerance(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <button
                type="button"
                disabled={isApplying}
                onClick={handleApply}
                className="w-full py-2.5 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                {isApplying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    正在去背並切割影格...
                  </>
                ) : (
                  <>
                    <Scissors className="w-4 h-4" />
                    自動去背切割並匯入 Sprite Sheet 工作區
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
