import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Sparkles,
  Square,
  Zap,
} from 'lucide-react';
import type { SheetConfig, SpriteFrame } from '../types/sprite';
import {
  autoPackFramesGrid,
  loadImage,
  normalizeAiFrameToCell,
  renderFrameForAiInput,
  synthesizeOpticalFlowFrame,
  uid,
} from '../utils/imageProcessing';
import {
  interpolateFrameDualMode,
  loadStoredGeminiKey,
  saveStoredGeminiKey,
} from '../utils/geminiBrowserClient';

interface AiExpandViewProps {
  frames: SpriteFrame[];
  config: SheetConfig;
  fps: number;
  onApplyExpandedFrames: (expanded: SpriteFrame[], recommendedFps: number) => void;
}

type ExpandEngine = 'gemini' | 'optical-flow';

export const AiExpandView: React.FC<AiExpandViewProps> = ({
  frames,
  config,
  fps,
  onApplyExpandedFrames,
}) => {
  const [engine, setEngine] = useState<ExpandEngine>('gemini');
  const [multiplier, setMultiplier] = useState<2 | 3 | 4>(2);
  const [seamlessLoop, setSeamlessLoop] = useState(true);
  const [actionHint, setActionHint] = useState('');
  const [geminiKey, setGeminiKey] = useState<string>(() => loadStoredGeminiKey());

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedFrames, setExpandedFrames] = useState<SpriteFrame[] | null>(null);
  const cancelRef = useRef(false);

  // Side-by-side live animation comparison canvases
  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const afterCanvasRef = useRef<HTMLCanvasElement>(null);

  const visibleSource = frames.filter((f) => f.visible);
  const inBetweensPerPair = multiplier - 1;
  const pairCount = seamlessLoop ? visibleSource.length : Math.max(0, visibleSource.length - 1);
  const totalNewFrames = pairCount * inBetweensPerPair;
  const targetTotalFrames = visibleSource.length + totalNewFrames;
  const recommendedFps = Math.min(60, Math.round(fps * multiplier));

  // Dual synchronized preview animation loop
  useEffect(() => {
    if (visibleSource.length === 0) return;

    const beforeImgs: HTMLImageElement[] = [];
    const afterImgs: HTMLImageElement[] = [];
    let cancelled = false;

    const preload = async () => {
      const bLoaded = await Promise.all(visibleSource.map((f) => loadImage(f.dataUrl)));
      if (cancelled) return;
      beforeImgs.push(...bLoaded);

      if (expandedFrames && expandedFrames.length > 0) {
        const aLoaded = await Promise.all(expandedFrames.map((f) => loadImage(f.dataUrl)));
        if (cancelled) return;
        afterImgs.push(...aLoaded);
      }
    };

    preload().catch(() => {});

    let rafId = 0;
    const startTime = performance.now();

    const drawToCanvas = (
      canvas: HTMLCanvasElement | null,
      list: SpriteFrame[],
      imgs: HTMLImageElement[],
      playFps: number,
      now: number
    ) => {
      if (!canvas || list.length === 0 || imgs.length !== list.length) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const elapsedSec = (now - startTime) / 1000;
      const idx = Math.floor(elapsedSec * playFps) % list.length;
      const frame = list[idx];
      const img = imgs[idx];

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.imageSmoothingEnabled = config.smoothing === 'smooth';
      const fit = Math.min((canvas.width - 28) / config.cellWidth, (canvas.height - 28) / config.cellHeight);
      ctx.translate(
        canvas.width / 2 + frame.offsetX * fit,
        canvas.height / 2 + frame.offsetY * fit
      );
      ctx.scale((frame.flipX ? -1 : 1) * frame.scale * fit, (frame.flipY ? -1 : 1) * frame.scale * fit);
      ctx.drawImage(img, -frame.naturalWidth / 2, -frame.naturalHeight / 2);
      ctx.restore();
    };

    const tick = (now: number) => {
      drawToCanvas(beforeCanvasRef.current, visibleSource, beforeImgs, fps, now);
      if (expandedFrames && expandedFrames.length > 0) {
        drawToCanvas(afterCanvasRef.current, expandedFrames, afterImgs, recommendedFps, now);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [visibleSource, expandedFrames, fps, recommendedFps, config.cellWidth, config.cellHeight, config.smoothing]);

  const handleRunExpansion = async () => {
    if (visibleSource.length < 2) {
      setErrorMsg('至少需要 2 個影格才能進行 AI 智能補幀擴展。');
      return;
    }

    cancelRef.current = false;
    setIsRunning(true);
    setErrorMsg(null);
    setExpandedFrames(null);
    setProgress({ done: 0, total: totalNewFrames });

    try {
      const result: SpriteFrame[] = [];
      let completed = 0;

      for (let i = 0; i < visibleSource.length; i++) {
        const frameA = visibleSource[i];
        result.push({ ...frameA });

        const isLast = i === visibleSource.length - 1;
        if (isLast && !seamlessLoop) break;

        const frameB = visibleSource[(i + 1) % visibleSource.length];

        let preparedA: string | null = null;
        let preparedB: string | null = null;

        if (engine === 'gemini') {
          [preparedA, preparedB] = await Promise.all([
            renderFrameForAiInput(frameA, config.cellWidth, config.cellHeight, '#00FF00'),
            renderFrameForAiInput(frameB, config.cellWidth, config.cellHeight, '#00FF00'),
          ]);
        }

        for (let step = 1; step <= inBetweensPerPair; step++) {
          if (cancelRef.current) {
            setIsRunning(false);
            return;
          }

          const t = step / multiplier;
          let newDataUrl: string;

          if (engine === 'gemini') {
            const data = await interpolateFrameDualMode({
              frameA: preparedA!,
              frameB: preparedB!,
              t,
              actionHint,
              bgMode: 'green',
              apiKey: geminiKey,
            });
            newDataUrl = await normalizeAiFrameToCell(
              data.imageDataUrl,
              config.cellWidth,
              config.cellHeight,
              'green',
              48,
              0.78
            );
          } else {
            newDataUrl = await synthesizeOpticalFlowFrame(
              frameA,
              frameB,
              t,
              config.cellWidth,
              config.cellHeight
            );
          }

          result.push({
            id: uid('interp'),
            name: `frame_ai_${String(result.length + 1).padStart(3, '0')}`,
            dataUrl: newDataUrl,
            naturalWidth: config.cellWidth,
            naturalHeight: config.cellHeight,
            sheetX: 0,
            sheetY: 0,
            offsetX: 0,
            offsetY: 0,
            scale: 1,
            flipX: false,
            flipY: false,
            visible: true,
            isInterpolated: true,
          });

          completed++;
          setProgress({ done: completed, total: totalNewFrames });
        }
      }

      const packedCols = Math.max(config.columns, Math.ceil(Math.sqrt(result.length)));
      const packed = autoPackFramesGrid(
        result.map((f, idx) => ({
          ...f,
          name: `${config.projectName || 'sprite'}_${String(idx + 1).padStart(3, '0')}`,
        })),
        config.cellWidth,
        config.cellHeight,
        packedCols,
        config.padding
      );

      setExpandedFrames(packed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '補幀過程發生錯誤');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0C0E12] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Expansion Controls */}
          <div className="lg:col-span-5 bg-[#14171D] border border-[#252A35] rounded-lg p-5 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-[#E8ECF2]">AI 智能擴展補幀引擎</h2>
              <p className="text-xs text-[#8D96A5] mt-1 leading-relaxed">
                自動分析相鄰關鍵幀的動作軌跡並補足中間過渡幀，例如將 10 幀擴展為 20～40 幀，讓角色動作更加絲滑流暢。
              </p>
            </div>

            {/* Engine Selection */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-[#D2D8E2]">選擇補幀引擎</span>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setEngine('gemini')}
                  className={`p-3 rounded-md border text-left transition-colors ${
                    engine === 'gemini'
                      ? 'bg-blue-600/15 border-blue-500 text-white'
                      : 'bg-[#101319] border-[#252B37] text-[#94A0B4] hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                    Gemini AI 深度視覺重繪補幀
                  </div>
                  <p className="text-[11px] text-[#8D96A5] mt-1 leading-relaxed">
                    由 Gemini 視覺模型逐對繪製自然的中間姿勢（手腳擺動、披風曲線與武器軌跡），畫質最精細，無重影殘像。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setEngine('optical-flow')}
                  className={`p-3 rounded-md border text-left transition-colors ${
                    engine === 'optical-flow'
                      ? 'bg-blue-600/15 border-blue-500 text-white'
                      : 'bg-[#101319] border-[#252B37] text-[#94A0B4] hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                    極速光流位移補幀（即時預覽）
                  </div>
                  <p className="text-[11px] text-[#8D96A5] mt-1 leading-relaxed">
                    本地端毫秒級運動向量形變插值，1 秒內將 10 幀擴展至 20～40 幀，適合即時測試節奏與大量影格補間。
                  </p>
                </button>
              </div>
            </div>

            {/* Multiplier Selection */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-[#D2D8E2]">目標擴展倍率</span>
              <div className="grid grid-cols-3 gap-2">
                {([2, 3, 4] as const).map((m) => {
                  const previewTotal =
                    visibleSource.length +
                    (seamlessLoop ? visibleSource.length : Math.max(0, visibleSource.length - 1)) *
                      (m - 1);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMultiplier(m)}
                      className={`py-2.5 px-2 rounded-md border text-center transition-colors ${
                        multiplier === m
                          ? 'bg-[#1E2738] border-blue-500 text-white'
                          : 'bg-[#101319] border-[#252B37] text-[#94A0B4] hover:text-white'
                      }`}
                    >
                      <div className="text-sm font-mono-num font-semibold">{m}×</div>
                      <div className="text-[11px] font-mono-num text-[#8D96A5] mt-0.5">
                        → {previewTotal} 幀
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Motion Context Hint & Gemini Key (for Gemini engine) */}
            {engine === 'gemini' && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#D2D8E2]">
                    動作細節補充提示（選填）
                  </label>
                  <input
                    type="text"
                    value={actionHint}
                    onChange={(e) => setActionHint(e.target.value)}
                    placeholder="例如：流暢跑步循環、保持像素風格與地面接觸"
                    className="w-full px-3 py-2 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] placeholder-[#5F697B] focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#8D96A5]">
                    Gemini API Key（純前端模式用，僅存本機）
                  </label>
                  <input
                    type="password"
                    value={geminiKey}
                    onChange={(e) => {
                      setGeminiKey(e.target.value);
                      saveStoredGeminiKey(e.target.value);
                    }}
                    placeholder="AIzaSy...（或切換為上方免金鑰的極速光流位移補幀）"
                    className="w-full px-3 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-[#E8ECF2] placeholder-[#5F697B] focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-[#C6CDD9] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={seamlessLoop}
                onChange={(e) => setSeamlessLoop(e.target.checked)}
                className="rounded border-[#343C4D] bg-[#0F1115]"
              />
              首尾循環補幀（同時在最後一幀與第 1 幀之間補間）
            </label>

            {/* Summary Metrics (Clean tabular metadata, zero pill badges) */}
            <div className="pt-3 border-t border-[#222731] flex items-center justify-between text-xs font-mono-num text-[#94A0B4]">
              <span>目前 {visibleSource.length} 幀</span>
              <span>新增 +{totalNewFrames} 幀</span>
              <span className="text-white font-semibold">總計 {targetTotalFrames} 幀</span>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-md bg-red-500/10 border border-red-500/35 text-xs text-red-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Action / Progress Button */}
            {isRunning ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-blue-300 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    正在生成過渡影格...
                  </span>
                  <span className="font-mono-num text-white">
                    {progress.done} / {progress.total}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-[#1D2330] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-200"
                    style={{
                      width: `${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="w-full py-2 text-xs font-medium text-red-300 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 rounded-md flex items-center justify-center gap-1.5"
                >
                  <Square className="w-3 h-3" />
                  停止補幀
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={visibleSource.length < 2}
                onClick={handleRunExpansion}
                className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#222834] disabled:text-[#667085] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Sparkles className="w-4 h-4" />
                開始擴展為 {targetTotalFrames} 幀並預覽
              </button>
            )}
          </div>

          {/* Right: Side-by-Side Before vs After Fluidity Comparison */}
          <div className="lg:col-span-7 bg-[#14171D] border border-[#252A35] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#E8ECF2]">
                補幀前後流暢度即時對比預覽
              </h3>
              <span className="font-mono-num text-xs text-[#8D96A5]">
                原始 {fps} FPS · 擴展後 {recommendedFps} FPS
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Before */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#C6CDD9]">原始動畫</span>
                  <span className="font-mono-num text-[#7D8798]">
                    {visibleSource.length} 幀 · {fps} FPS
                  </span>
                </div>
                <div className="h-56 rounded-lg border border-[#282F3D] bg-checkerboard flex items-center justify-center overflow-hidden">
                  <canvas ref={beforeCanvasRef} width={220} height={220} className="w-[220px] h-[220px]" />
                </div>
              </div>

              {/* After */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-blue-300">擴展後動畫</span>
                  <span className="font-mono-num text-blue-300">
                    {expandedFrames ? `${expandedFrames.length} 幀 · ${recommendedFps} FPS` : '等待生成'}
                  </span>
                </div>
                <div className="h-56 rounded-lg border border-blue-500/35 bg-checkerboard flex items-center justify-center overflow-hidden">
                  {expandedFrames ? (
                    <canvas ref={afterCanvasRef} width={220} height={220} className="w-[220px] h-[220px]" />
                  ) : (
                    <div className="text-center px-4 text-xs text-[#7D8798]">
                      點擊左側「開始擴展」即可即時比對絲滑流暢度
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Generated Sequence Filmstrip + Apply Action */}
            {expandedFrames && (
              <div className="space-y-3 pt-3 border-t border-[#222731]">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#C6CDD9]">
                    已生成 {expandedFrames.length} 幀完整序列（含 {expandedFrames.filter((f) => f.isInterpolated).length} 張補間幀）
                  </span>
                  <button
                    type="button"
                    onClick={() => onApplyExpandedFrames(expandedFrames, recommendedFps)}
                    className="px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    套用至時間軸與 Sprite Sheet
                  </button>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-2">
                  {expandedFrames.map((f, idx) => (
                    <div
                      key={f.id}
                      className={`shrink-0 w-14 rounded border overflow-hidden ${
                        f.isInterpolated
                          ? 'border-blue-500/50 bg-[#151D2C]'
                          : 'border-[#2A3140] bg-[#101319]'
                      }`}
                    >
                      <div className="h-12 bg-checkerboard-sm flex items-center justify-center p-0.5">
                        <img
                          src={f.dataUrl}
                          alt={f.name}
                          className={`max-w-full max-h-full object-contain ${
                            config.smoothing === 'pixelated' ? 'pixelated' : ''
                          }`}
                        />
                      </div>
                      <div className="text-[10px] font-mono-num text-center py-0.5 text-[#94A0B4]">
                        {f.isInterpolated ? `+${idx + 1}` : `#${idx + 1}`}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
