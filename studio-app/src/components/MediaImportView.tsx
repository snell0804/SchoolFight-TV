import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  Grid,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Terminal,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  BgRemovalMode,
  EdgeMatteOptions,
  RenderSmoothing,
  SliceAlignMode,
  SpriteFrame,
} from '../types/sprite';
import { DEFAULT_EDGE_MATTE_OPTIONS, triggerDownload } from '../utils/imageProcessing';
import {
  buildPythonFfmpegMatteScript,
  buildSpriteFramesFromMedia,
  exportProcessedVideo,
  extractAnimatedImageFrames,
  extractVideoFrames,
  type ExtractedMediaFrame,
  type MediaExtractOptions,
  type MediaKind,
  type PythonExportProfile,
} from '../utils/mediaToSprite';

interface MediaImportViewProps {
  pendingFile?: File | null;
  onConsumePendingFile?: () => void;
  onApplySpriteSheet: (result: {
    frames: SpriteFrame[];
    cellWidth: number;
    cellHeight: number;
    columns: number;
    fps: number;
    projectName: string;
    smoothing: RenderSmoothing;
  }) => void;
}

function detectMediaKind(file: File): MediaKind | null {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  if (mime === 'image/gif' || name.endsWith('.gif')) return 'gif';
  if (mime === 'image/webp' || name.endsWith('.webp')) return 'webp';
  if (
    mime.startsWith('video/') ||
    /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(name)
  ) {
    return 'video';
  }
  return null;
}

export const MediaImportView: React.FC<MediaImportViewProps> = ({
  pendingFile,
  onConsumePendingFile,
  onApplySpriteSheet,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);

  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<MediaKind | null>(null);
  const [mediaObjectUrl, setMediaObjectUrl] = useState<string | null>(null);
  const [mediaMeta, setMediaMeta] = useState<{
    width: number;
    height: number;
    durationSec: number;
    totalOriginalFrames: number;
  } | null>(null);

  // Extraction settings
  const [sampleMode, setSampleMode] = useState<'all' | 'count' | 'fps'>('count');
  const [targetCount, setTargetCount] = useState<number>(12);
  const [targetFps, setTargetFps] = useState<number>(12);
  const [startTimeSec, setStartTimeSec] = useState<number>(0);
  const [endTimeSec, setEndTimeSec] = useState<number>(0);
  const [maxSize, setMaxSize] = useState<number>(0);
  const [bgRemoval, setBgRemoval] = useState<BgRemovalMode>('none');
  const [tolerance, setTolerance] = useState<number>(42);
  const [edgeMatte, setEdgeMatte] = useState<EdgeMatteOptions>(DEFAULT_EDGE_MATTE_OPTIONS);
  const [smoothing, setSmoothing] = useState<RenderSmoothing>('smooth');

  // Output Sheet calibration settings
  const [trimBounds, setTrimBounds] = useState<boolean>(true);
  const [alignMode, setAlignMode] = useState<SliceAlignMode>('foot-anchor');
  const [targetColumns, setTargetColumns] = useState<number>(0); // 0 = auto

  // Extracted frames & playback preview
  const [extractedFrames, setExtractedFrames] = useState<ExtractedMediaFrame[]>([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [isBuildingSheet, setIsBuildingSheet] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // High-quality video matte export & local Python/FFmpeg script
  const videoExportAbortRef = useRef<AbortController | null>(null);
  const [videoExportMode, setVideoExportMode] = useState<'greenscreen' | 'transparent'>('greenscreen');
  const [videoExportFps, setVideoExportFps] = useState<number>(24);
  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [videoExportProgress, setVideoExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [videoExportNotice, setVideoExportNotice] = useState<string | null>(null);
  const [showPythonScript, setShowPythonScript] = useState(false);
  const [pythonProfile, setPythonProfile] = useState<PythonExportProfile>('h264-greenscreen');
  const [copiedScript, setCopiedScript] = useState(false);

  const [previewMode, setPreviewMode] = useState<'anim' | 'sheet'>('anim');
  const [isPlaying, setIsPlaying] = useState(true);
  const [previewFps, setPreviewFps] = useState<number>(12);
  const [previewBg, setPreviewBg] = useState<'checker' | 'dark' | 'white' | 'green'>('checker');
  const [playIndex, setPlayIndex] = useState<number>(0);
  const [isDragOver, setIsDragOver] = useState(false);

  const isEdgeMatteMode =
    bgRemoval === 'edge-white-transparent' || bgRemoval === 'edge-white-greenscreen';

  const includedFrames = useMemo(
    () => extractedFrames.filter((f) => f.included),
    [extractedFrames]
  );

  // Clean up object URL on change/unmount
  useEffect(() => {
    return () => {
      if (mediaObjectUrl) URL.revokeObjectURL(mediaObjectUrl);
    };
  }, [mediaObjectUrl]);

  // Playback timer for live extracted frames preview
  useEffect(() => {
    if (!isPlaying || includedFrames.length <= 1 || previewMode !== 'anim') return;
    const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, previewFps)));
    const timer = window.setInterval(() => {
      setPlayIndex((prev) => (prev + 1) % includedFrames.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, includedFrames.length, previewFps, previewMode]);

  useEffect(() => {
    if (playIndex >= includedFrames.length) {
      setPlayIndex(0);
    }
  }, [includedFrames.length, playIndex]);

  const runExtraction = useCallback(
    async (
      file: File,
      kind: MediaKind,
      objectUrl: string,
      opts: MediaExtractOptions
    ) => {
      setIsExtracting(true);
      setErrorMsg(null);
      setProgress({ done: 0, total: 1 });
      try {
        const result =
          kind === 'video'
            ? await extractVideoFrames(objectUrl, opts, (done, total) =>
                setProgress({ done, total })
              )
            : await extractAnimatedImageFrames(file, opts, (done, total) =>
                setProgress({ done, total })
              );

        setExtractedFrames(result.frames);
        setMediaMeta({
          width: result.sourceWidth,
          height: result.sourceHeight,
          durationSec: result.durationSec,
          totalOriginalFrames: result.totalOriginalFrames,
        });
        setPreviewFps(result.recommendedFps);
        setPlayIndex(0);
        if (kind === 'video' && opts.endTimeSec <= 0) {
          setEndTimeSec(Number(result.durationSec.toFixed(2)));
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '解析動畫／影片影格失敗');
      } finally {
        setIsExtracting(false);
        setProgress(null);
      }
    },
    []
  );

  const handleSelectFile = useCallback(
    async (file: File) => {
      const kind = detectMediaKind(file);
      if (!kind) {
        setErrorMsg('請上傳動畫 GIF、動態 WebP，或 MP4 / WebM / MOV 影片檔。');
        return;
      }

      if (mediaObjectUrl) URL.revokeObjectURL(mediaObjectUrl);
      const nextUrl = URL.createObjectURL(file);
      setMediaFile(file);
      setMediaKind(kind);
      setMediaObjectUrl(nextUrl);
      setErrorMsg(null);
      setStartTimeSec(0);
      setEndTimeSec(0);

      const defaultSampleMode: 'all' | 'count' | 'fps' = kind === 'video' ? 'count' : 'all';
      const defaultMaxSize = 0; // Keep full original resolution for sharp HD export
      const defaultSmoothing: RenderSmoothing = kind === 'gif' ? 'pixelated' : 'smooth';
      setSampleMode(defaultSampleMode);
      setMaxSize(defaultMaxSize);
      setSmoothing(defaultSmoothing);

      await runExtraction(file, kind, nextUrl, {
        sampleMode: defaultSampleMode,
        targetCount,
        targetFps,
        startTimeSec: 0,
        endTimeSec: 0,
        maxSize: defaultMaxSize,
        bgRemoval,
        tolerance,
        smoothing: defaultSmoothing,
        edgeMatte,
      });
    },
    [mediaObjectUrl, targetCount, targetFps, bgRemoval, tolerance, edgeMatte, runExtraction]
  );

  // Consume file forwarded from LeftToolRail if any
  useEffect(() => {
    if (pendingFile) {
      handleSelectFile(pendingFile);
      onConsumePendingFile?.();
    }
  }, [pendingFile, handleSelectFile, onConsumePendingFile]);

  const handleReExtract = async () => {
    if (!mediaFile || !mediaKind || !mediaObjectUrl) return;
    await runExtraction(mediaFile, mediaKind, mediaObjectUrl, {
      sampleMode,
      targetCount,
      targetFps,
      startTimeSec,
      endTimeSec,
      maxSize,
      bgRemoval,
      tolerance,
      smoothing,
      edgeMatte,
    });
  };

  const pythonScriptText = useMemo(
    () =>
      buildPythonFfmpegMatteScript({
        inputFileName: mediaFile?.name || 'input_video.mp4',
        startTimeSec,
        endTimeSec: endTimeSec || Math.min(5, mediaMeta?.durationSec || 5),
        edgeMatte,
        profile: pythonProfile,
      }),
    [mediaFile?.name, startTimeSec, endTimeSec, mediaMeta?.durationSec, edgeMatte, pythonProfile]
  );

  const handleExportProcessedVideo = async () => {
    if (!mediaObjectUrl || mediaKind !== 'video') return;
    const abortCtrl = new AbortController();
    videoExportAbortRef.current = abortCtrl;
    setIsExportingVideo(true);
    setErrorMsg(null);
    setVideoExportNotice(null);
    setVideoExportProgress({ done: 0, total: 1 });
    try {
      const resolvedEnd =
        endTimeSec > startTimeSec ? endTimeSec : mediaMeta?.durationSec || 5;
      const result = await exportProcessedVideo(
        mediaObjectUrl,
        {
          startTimeSec,
          endTimeSec: resolvedEnd,
          fps: videoExportFps,
          maxSize,
          outputMode: videoExportMode,
          edgeMatte,
          smoothing,
        },
        (done, total) => setVideoExportProgress({ done, total }),
        abortCtrl.signal
      );
      const baseName = (mediaFile?.name || 'clip')
        .replace(/\.[^.]+$/, '')
        .replace(/\s+/g, '_');
      const suffix = videoExportMode === 'greenscreen' ? 'greenscreen' : 'transparent';
      triggerDownload(result.blob, `${baseName}_${suffix}.${result.ext}`);
      setVideoExportNotice(
        `已匯出 ${result.width}×${result.height} · ${result.frameCount} 幀（.${result.ext}）`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '高畫質影片匯出失敗');
    } finally {
      setIsExportingVideo(false);
      setVideoExportProgress(null);
      videoExportAbortRef.current = null;
    }
  };

  const handleCopyPythonScript = async () => {
    try {
      await navigator.clipboard.writeText(pythonScriptText);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleDownloadPythonScript = () => {
    const baseName = (mediaFile?.name || 'video')
      .replace(/\.[^.]+$/, '')
      .replace(/\s+/g, '_');
    const blob = new Blob([pythonScriptText], { type: 'text/x-python;charset=utf-8' });
    triggerDownload(blob, `${baseName}_edge_matte.py`);
  };

  const toggleFrameIncluded = (id: string) => {
    setExtractedFrames((prev) =>
      prev.map((f) => (f.id === id ? { ...f, included: !f.included } : f))
    );
  };

  const selectAllFrames = () => {
    setExtractedFrames((prev) => prev.map((f) => ({ ...f, included: true })));
  };

  const keepEveryOtherFrame = (offset: 0 | 1) => {
    setExtractedFrames((prev) =>
      prev.map((f, idx) => ({ ...f, included: idx % 2 === offset }))
    );
  };

  const handleApplyToStudio = async () => {
    if (includedFrames.length === 0) {
      setErrorMsg('請至少保留 1 張影格再匯入。');
      return;
    }
    setIsBuildingSheet(true);
    setErrorMsg(null);
    try {
      const built = await buildSpriteFramesFromMedia(
        extractedFrames,
        alignMode,
        trimBounds,
        targetColumns,
        0
      );
      const baseName = (mediaFile?.name || 'animation')
        .replace(/\.[^.]+$/, '')
        .replace(/\s+/g, '_');

      onApplySpriteSheet({
        frames: built.frames,
        cellWidth: built.cellWidth,
        cellHeight: built.cellHeight,
        columns: built.columns,
        fps: previewFps,
        projectName: `${baseName}_sheet`,
        smoothing,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '轉換為 Sprite Sheet 失敗');
    } finally {
      setIsBuildingSheet(false);
    }
  };

  const previewBgClass =
    previewBg === 'white'
      ? 'bg-white'
      : previewBg === 'green'
        ? 'bg-[#00FF00]'
        : previewBg === 'dark'
          ? 'bg-[#0B0D11]'
          : 'bg-checkerboard';

  const previewCols =
    targetColumns > 0
      ? targetColumns
      : includedFrames.length <= 5
        ? Math.max(1, includedFrames.length)
        : includedFrames.length <= 10
          ? 5
          : Math.min(8, Math.ceil(Math.sqrt(includedFrames.length)));

  const currentAnimFrame = includedFrames[playIndex] ?? includedFrames[0] ?? null;

  return (
    <div className="h-full overflow-y-auto bg-[#0C0E12] p-5">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Upload & Extraction Controls */}
        <div className="lg:col-span-5 bg-[#14171D] border border-[#252A35] rounded-lg p-4 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#E8ECF2] flex items-center gap-2">
              <Film className="w-4 h-4 text-blue-400" />
              動畫 / GIF 轉 Sprite Sheet
            </h2>
            <p className="text-xs text-[#8D96A5] mt-1 leading-relaxed">
              支援動態 GIF、動態 WebP 與 MP4 / WebM / MOV 影片，純本機高速拆幀、自動去背、去重篩選並置中排版為遊戲專用精靈表。
            </p>
          </div>

          {/* Drag & Drop File Upload */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/gif,image/webp,video/mp4,video/webm,video/quicktime,video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleSelectFile(f);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleSelectFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-lg border border-dashed p-4 text-center cursor-pointer transition-colors ${
              isDragOver
                ? 'border-blue-400 bg-blue-500/10'
                : 'border-[#313A4C] bg-[#0F1115] hover:border-blue-500/60 hover:bg-[#131720]'
            }`}
          >
            <Upload className="w-5 h-5 text-blue-400 mx-auto mb-1.5" />
            <div className="text-xs font-medium text-[#E8ECF2]">
              {mediaFile ? mediaFile.name : '拖曳或點擊上傳 GIF / 影片檔'}
            </div>
            <div className="text-[11px] text-[#7D8798] mt-0.5 font-mono-num">
              {mediaMeta
                ? `${mediaMeta.width}×${mediaMeta.height} px · ${mediaMeta.durationSec.toFixed(2)}s · 原始 ${mediaMeta.totalOriginalFrames} 幀`
                : '支援 .gif · .webp（動態）· .mp4 · .webm · .mov'}
            </div>
          </div>

          {/* Video Clip Trimmer (Video Only) */}
          {mediaKind === 'video' && mediaObjectUrl && (
            <div className="p-3 rounded-md bg-[#0F1115] border border-[#252A35] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#D2D8E2]">影片擷取時間區間</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const dur = mediaMeta?.durationSec || 5;
                      setStartTimeSec(0);
                      setEndTimeSec(Number(Math.min(5, dur).toFixed(2)));
                    }}
                    className="px-1.5 py-0.5 text-[10px] rounded bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/40 text-blue-200 whitespace-nowrap"
                  >
                    前 5 秒
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStartTimeSec(0);
                      setEndTimeSec(Number((mediaMeta?.durationSec || 0).toFixed(2)));
                    }}
                    className="px-1.5 py-0.5 text-[10px] rounded bg-[#1A1F29] hover:bg-[#242B39] border border-[#2C3444] text-[#94A0B4] hover:text-white whitespace-nowrap"
                  >
                    完整長度
                  </button>
                  <span className="font-mono-num text-[11px] text-blue-300">
                    {startTimeSec.toFixed(2)}s ～ {(endTimeSec || mediaMeta?.durationSec || 0).toFixed(2)}s
                  </span>
                </div>
              </div>

              <video
                ref={videoPreviewRef}
                src={mediaObjectUrl}
                controls
                muted
                playsInline
                className="w-full max-h-40 rounded bg-black object-contain"
              />

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8D96A5]">起始 (秒)</span>
                    <button
                      type="button"
                      onClick={() => {
                        const t = Number((videoPreviewRef.current?.currentTime ?? 0).toFixed(2));
                        setStartTimeSec(t);
                        if (endTimeSec > 0 && t >= endTimeSec) {
                          setEndTimeSec(Math.min(mediaMeta?.durationSec || t + 0.5, Number((t + 0.5).toFixed(2))));
                        }
                      }}
                      className="text-blue-400 hover:text-blue-300"
                    >
                      設為目前位置
                    </button>
                  </div>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={mediaMeta?.durationSec || 60}
                    value={startTimeSec}
                    onChange={(e) => setStartTimeSec(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8D96A5]">結束 (秒)</span>
                    <button
                      type="button"
                      onClick={() => {
                        const t = Number((videoPreviewRef.current?.currentTime ?? 0).toFixed(2));
                        if (t > startTimeSec) setEndTimeSec(t);
                      }}
                      className="text-blue-400 hover:text-blue-300"
                    >
                      設為目前位置
                    </button>
                  </div>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={mediaMeta?.durationSec || 60}
                    value={endTimeSec || Number((mediaMeta?.durationSec || 0).toFixed(2))}
                    onChange={(e) => setEndTimeSec(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2 py-1 text-xs font-mono-num bg-[#14171D] border border-[#2C3444] rounded text-white"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Sampling Mode */}
          <div className="space-y-2.5">
            <label className="text-xs font-medium text-[#D2D8E2]">取樣與擷取方式</label>
            <div className={`grid gap-1.5 ${mediaKind === 'video' ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {mediaKind !== 'video' && (
                <button
                  type="button"
                  onClick={() => setSampleMode('all')}
                  className={`py-1.5 text-xs rounded border transition-colors whitespace-nowrap ${
                    sampleMode === 'all'
                      ? 'bg-[#252B37] border-blue-500 text-white font-medium'
                      : 'bg-[#0F1115] border-[#262C38] text-[#8D96A5] hover:text-white'
                  }`}
                >
                  保留全部原幀
                </button>
              )}
              <button
                type="button"
                onClick={() => setSampleMode('count')}
                className={`py-1.5 text-xs rounded border transition-colors whitespace-nowrap ${
                  sampleMode === 'count'
                    ? 'bg-[#252B37] border-blue-500 text-white font-medium'
                    : 'bg-[#0F1115] border-[#262C38] text-[#8D96A5] hover:text-white'
                }`}
              >
                指定目標幀數
              </button>
              <button
                type="button"
                onClick={() => setSampleMode('fps')}
                className={`py-1.5 text-xs rounded border transition-colors whitespace-nowrap ${
                  sampleMode === 'fps'
                    ? 'bg-[#252B37] border-blue-500 text-white font-medium'
                    : 'bg-[#0F1115] border-[#262C38] text-[#8D96A5] hover:text-white'
                }`}
              >
                依指定 FPS 擷取
              </button>
            </div>

            {sampleMode === 'count' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8D96A5]">均勻擷取總幀數</span>
                  <span className="font-mono-num text-white">{targetCount} 幀</span>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {[8, 10, 12, 16, 20, 24].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setTargetCount(n)}
                      className={`py-1 text-[11px] font-mono-num rounded border transition-colors ${
                        targetCount === n
                          ? 'bg-blue-600/25 border-blue-500 text-blue-200 font-medium'
                          : 'bg-[#0F1115] border-[#262C38] text-[#8D96A5] hover:text-white'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={2}
                  max={64}
                  value={targetCount}
                  onChange={(e) => setTargetCount(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            )}

            {sampleMode === 'fps' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8D96A5]">擷取幀率 (最高 64 幀)</span>
                  <span className="font-mono-num text-white">{targetFps} FPS</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={30}
                  value={targetFps}
                  onChange={(e) => setTargetFps(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            )}
          </div>

          {/* Resize & Chroma Key Background Removal */}
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">單幀解析度上限</span>
              <select
                value={maxSize}
                onChange={(e) => setMaxSize(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2A3140] rounded text-[#E8ECF2]"
              >
                <option value={0}>保持原始高解析度（推薦）</option>
                <option value={1024}>最大 1024 px（高畫質）</option>
                <option value={768}>最大 768 px</option>
                <option value={512}>最大 512 px</option>
                <option value={256}>最大 256 px</option>
                <option value={128}>最大 128 px</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#8D96A5]">自動去背／綠幕替換</span>
              <select
                value={bgRemoval}
                onChange={(e) => {
                  const next = e.target.value as BgRemovalMode;
                  setBgRemoval(next);
                  if (next === 'edge-white-greenscreen') {
                    setVideoExportMode('greenscreen');
                    setTrimBounds(false);
                  } else if (next === 'edge-white-transparent') {
                    setVideoExportMode('transparent');
                    setTrimBounds(true);
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2A3140] rounded text-[#E8ECF2]"
              >
                <option value="none">保持原背景（不處理）</option>
                <option value="edge-white-greenscreen">外圍連通去白底 → 亮綠幕 #00FF00（保綠衣）</option>
                <option value="edge-white-transparent">外圍連通去白底 → 透明背景（保綠衣）</option>
                <option value="auto">自動偵測邊角去背</option>
                <option value="green">去除綠幕 (#00FF00)</option>
                <option value="white">去除純白 (#FFFFFF)</option>
              </select>
            </label>
          </div>

          {isEdgeMatteMode && (
            <div className="p-3 rounded-md bg-[#0F1115] border border-emerald-500/35 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-emerald-300">
                  外圍連通遮罩（Flood Fill）＋ 邊緣 Despill 參數
                </span>
                <span className="font-mono-num text-[#94A0B4]">不碰觸內部綠衣</span>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8D96A5]">白底亮度門檻（gray &gt; 數值）</span>
                  <span className="font-mono-num text-white">{edgeMatte.whiteThreshold}</span>
                </div>
                <input
                  type="range"
                  min={160}
                  max={250}
                  value={edgeMatte.whiteThreshold}
                  onChange={(e) =>
                    setEdgeMatte((prev) => ({ ...prev, whiteThreshold: Number(e.target.value) }))
                  }
                  className="w-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8D96A5]">邊緣擴張吃白邊（抗鋸齒）</span>
                  <span className="font-mono-num text-white">{edgeMatte.dilatePx} px</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { val: 0, label: '0 px（不擴張）' },
                    { val: 1, label: '1 px（推薦）' },
                    { val: 2, label: '2 px（強吃邊）' },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => setEdgeMatte((prev) => ({ ...prev, dilatePx: opt.val }))}
                      className={`py-1 text-[11px] rounded border transition-colors whitespace-nowrap ${
                        edgeMatte.dilatePx === opt.val
                          ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200 font-medium'
                          : 'bg-[#14171D] border-[#262C38] text-[#8D96A5] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 pt-0.5">
                <label className="flex items-center gap-2 text-[11px] text-[#C6CDD9] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={edgeMatte.despill}
                    onChange={(e) =>
                      setEdgeMatte((prev) => ({ ...prev, despill: e.target.checked }))
                    }
                    className="rounded border-[#343C4D] bg-[#14171D]"
                  />
                  邊緣溢色消除（Despill · 僅壓 1～2px 邊緣綠光）
                </label>
                <label className="flex items-center gap-2 text-[11px] text-[#C6CDD9] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={edgeMatte.protectGlow}
                    onChange={(e) =>
                      setEdgeMatte((prev) => ({ ...prev, protectGlow: e.target.checked }))
                    }
                    className="rounded border-[#343C4D] bg-[#14171D]"
                  />
                  保護亮色發光特效（低飽和度判定，防誤吃黃／粉光波）
                </label>
              </div>
            </div>
          )}

          {bgRemoval !== 'none' && !isEdgeMatteMode && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8D96A5]">去背容差</span>
                <span className="font-mono-num text-white">{tolerance}</span>
              </div>
              <input
                type="range"
                min={10}
                max={110}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="w-full"
              />
            </div>
          )}

          {/* Output Calibration & Layout */}
          <div className="pt-2 border-t border-[#222731] space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] text-[#8D96A5]">置中校正方式</span>
                <select
                  value={alignMode}
                  onChange={(e) => setAlignMode(e.target.value as SliceAlignMode)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2A3140] rounded text-[#E8ECF2]"
                >
                  <option value="foot-anchor">腳底重心置中</option>
                  <option value="bottom-center">底部水平置中</option>
                  <option value="center">正中央置中</option>
                  <option value="none">保持原畫面位置</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[#8D96A5]">Sprite Sheet 欄數</span>
                <select
                  value={targetColumns}
                  onChange={(e) => setTargetColumns(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2A3140] rounded text-[#E8ECF2]"
                >
                  <option value={0}>自動配置欄數</option>
                  <option value={4}>4 欄</option>
                  <option value={5}>5 欄（5×2 / 5×4）</option>
                  <option value={6}>6 欄</option>
                  <option value={8}>8 欄</option>
                </select>
              </label>
            </div>

            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-[#C6CDD9] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={trimBounds}
                  onChange={(e) => setTrimBounds(e.target.checked)}
                  className="rounded border-[#343C4D] bg-[#0F1115]"
                />
                自動裁切多餘透明留白並統一格寬
              </label>

              <label className="flex items-center gap-1.5 text-[11px] text-[#94A0B4] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={smoothing === 'pixelated'}
                  onChange={(e) => setSmoothing(e.target.checked ? 'pixelated' : 'smooth')}
                  className="rounded border-[#343C4D] bg-[#0F1115]"
                />
                像素銳利
              </label>
            </div>
          </div>

          {mediaFile && (
            <button
              type="button"
              disabled={isExtracting}
              onClick={handleReExtract}
              className="w-full py-2 px-3 rounded-md bg-[#1D222D] hover:bg-[#262E3D] disabled:opacity-50 border border-[#303849] text-xs font-medium text-[#E8ECF2] flex items-center justify-center gap-2 transition-colors"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
                  正在擷取影格 {progress ? `(${progress.done}/${progress.total})` : '...'}
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
                  套用設定並重新擷取影格
                </>
              )}
            </button>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-md bg-red-500/10 border border-red-500/35 text-xs text-red-200 leading-relaxed">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Right Column: Live Preview + Frame Picker + Apply CTA */}
        <div className="lg:col-span-7 bg-[#14171D] border border-[#252A35] rounded-lg p-4 space-y-4">
          {/* Preview Header & Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#222731]">
            <div className="flex items-center gap-1 bg-[#0F1115] border border-[#252A35] rounded-md p-0.5">
              <button
                type="button"
                onClick={() => setPreviewMode('anim')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors ${
                  previewMode === 'anim'
                    ? 'bg-[#252B37] text-white font-medium'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                <Play className="w-3 h-3 text-blue-400" />
                即時動畫預覽
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('sheet')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors ${
                  previewMode === 'sheet'
                    ? 'bg-[#252B37] text-white font-medium'
                    : 'text-[#8D96A5] hover:text-white'
                }`}
              >
                <Grid className="w-3 h-3 text-emerald-400" />
                Sprite Sheet 排列預覽
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              {previewMode === 'anim' && includedFrames.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsPlaying((v) => !v)}
                    className="p-1.5 rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-white"
                    title={isPlaying ? '暫停' : '播放'}
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <div className="flex items-center gap-1.5 font-mono-num text-[11px] text-[#C6CDD9]">
                    <span>{previewFps} FPS</span>
                    <input
                      type="range"
                      min={1}
                      max={30}
                      value={previewFps}
                      onChange={(e) => setPreviewFps(Number(e.target.value))}
                      className="w-16"
                    />
                  </div>
                </>
              )}

              <select
                value={previewBg}
                onChange={(e) =>
                  setPreviewBg(e.target.value as 'checker' | 'dark' | 'white' | 'green')
                }
                className="px-2 py-1 text-[11px] bg-[#0F1115] border border-[#2A3140] rounded text-[#D2D8E2]"
              >
                <option value="checker">棋盤透明</option>
                <option value="dark">深色背景</option>
                <option value="white">純白</option>
                <option value="green">綠幕</option>
              </select>
            </div>
          </div>

          {/* Preview Stage */}
          <div
            className={`min-h-[240px] max-h-[320px] rounded-lg border border-[#282F3D] ${previewBgClass} flex items-center justify-center p-4 overflow-auto`}
          >
            {isExtracting ? (
              <div className="text-center space-y-2 text-xs text-[#C6CDD9]">
                <Loader2 className="w-6 h-6 animate-spin text-blue-400 mx-auto" />
                <div>
                  正在逐幀解析動畫中
                  {progress ? `（${progress.done} / ${progress.total}）` : '...'}
                </div>
              </div>
            ) : includedFrames.length === 0 ? (
              <div className="text-center max-w-xs space-y-1.5">
                <div className="text-xs font-medium text-[#C6CDD9]">尚未載入動畫或影片</div>
                <p className="text-[11px] text-[#7D8798] leading-relaxed">
                  請於左側拖曳或選擇 GIF、動態 WebP 或 MP4 / WebM 影片，系統將自動拆解逐幀並提供挑選與置中預覽。
                </p>
              </div>
            ) : previewMode === 'anim' && currentAnimFrame ? (
              <div className="relative flex flex-col items-center gap-2">
                <img
                  src={currentAnimFrame.dataUrl}
                  alt={`影格 #${playIndex + 1}`}
                  className={`max-h-[220px] max-w-full object-contain ${
                    smoothing === 'pixelated' ? 'pixelated' : ''
                  }`}
                />
                <span className="px-2 py-0.5 rounded bg-black/70 text-[10px] font-mono-num text-[#E8ECF2]">
                  #{playIndex + 1} / {includedFrames.length} · {(currentAnimFrame.timestampMs / 1000).toFixed(2)}s
                </span>
              </div>
            ) : (
              <div
                className="grid gap-1 p-1 max-w-full"
                style={{ gridTemplateColumns: `repeat(${previewCols}, minmax(0, 1fr))` }}
              >
                {includedFrames.map((f, idx) => (
                  <div
                    key={f.id}
                    className="relative border border-blue-400/35 bg-black/15 flex items-center justify-center aspect-square p-0.5"
                  >
                    <img
                      src={f.dataUrl}
                      alt={`Sheet #${idx + 1}`}
                      className={`max-w-full max-h-full object-contain ${
                        smoothing === 'pixelated' ? 'pixelated' : ''
                      }`}
                    />
                    <span className="absolute top-0.5 left-0.5 px-1 text-[9px] font-mono-num bg-black/70 text-white leading-tight">
                      {idx + 1}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Per-Frame Selection Strip */}
          {extractedFrames.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#C6CDD9] font-medium">
                  逐幀挑選（點擊影格可剔除重複或模糊幀）· 已選{' '}
                  <span className="font-mono-num text-emerald-400">{includedFrames.length}</span> /{' '}
                  <span className="font-mono-num">{extractedFrames.length}</span> 幀
                </span>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={selectAllFrames}
                    className="px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#C6CDD9]"
                  >
                    全選
                  </button>
                  <button
                    type="button"
                    onClick={() => keepEveryOtherFrame(0)}
                    className="px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#C6CDD9]"
                  >
                    保留奇數幀（減半）
                  </button>
                  <button
                    type="button"
                    onClick={() => keepEveryOtherFrame(1)}
                    className="px-2 py-0.5 rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#C6CDD9]"
                  >
                    保留偶數幀
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-8 gap-1.5 max-h-56 overflow-y-auto pr-1">
                {extractedFrames.map((f, idx) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => toggleFrameIncluded(f.id)}
                    className={`relative rounded border p-1 transition-all text-left ${
                      f.included
                        ? 'border-blue-500/70 bg-[#131823] hover:border-blue-400'
                        : 'border-[#252A35] bg-[#0D0F14] opacity-40 hover:opacity-75'
                    }`}
                  >
                    <div className="aspect-square bg-checkerboard-sm rounded-xs flex items-center justify-center overflow-hidden">
                      <img
                        src={f.dataUrl}
                        alt={`Frame ${idx + 1}`}
                        className={`max-w-full max-h-full object-contain ${
                          smoothing === 'pixelated' ? 'pixelated' : ''
                        }`}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] font-mono-num text-[#94A0B4]">
                      <span>#{idx + 1}</span>
                      {f.included ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <X className="w-3 h-3 text-red-400" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Direct HD Video Export & Local Python + FFmpeg Lossless Script */}
          {mediaKind === 'video' && mediaObjectUrl && (
            <div className="p-3.5 rounded-lg bg-[#0F1115] border border-[#262D3B] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Video className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs font-semibold text-[#E8ECF2]">
                    高畫質綠幕／透明影片匯出（保綠衣外圍 Flood Fill ＋ Despill）
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPythonScript((v) => !v)}
                  className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors whitespace-nowrap ${
                    showPythonScript
                      ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                      : 'bg-[#171B24] border-[#2C3444] text-[#94A0B4] hover:text-white'
                  }`}
                >
                  <Terminal className="w-3 h-3" />
                  {showPythonScript ? '收合本機 Python 腳本' : '本機 Python + FFmpeg 無損腳本'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <label className="sm:col-span-5 space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">影片輸出背景</span>
                  <select
                    value={videoExportMode}
                    onChange={(e) =>
                      setVideoExportMode(e.target.value as 'greenscreen' | 'transparent')
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-[#14171D] border border-[#2A3140] rounded text-[#E8ECF2]"
                  >
                    <option value="greenscreen">亮綠幕 #00FF00（20Mbps 高畫質）</option>
                    <option value="transparent">透明背景 Alpha（VP9 WebM）</option>
                  </select>
                </label>

                <label className="sm:col-span-3 space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">輸出幀率</span>
                  <select
                    value={videoExportFps}
                    onChange={(e) => setVideoExportFps(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#14171D] border border-[#2A3140] rounded text-[#E8ECF2]"
                  >
                    <option value={15}>15 FPS</option>
                    <option value={24}>24 FPS</option>
                    <option value={30}>30 FPS</option>
                  </select>
                </label>

                <div className="sm:col-span-4 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isExportingVideo || isExtracting}
                    onClick={handleExportProcessedVideo}
                    className="flex-1 py-1.5 px-3 rounded bg-blue-600 hover:bg-blue-500 disabled:bg-[#222834] disabled:text-[#667085] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    {isExportingVideo ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        匯出中{' '}
                        {videoExportProgress
                          ? `${videoExportProgress.done}/${videoExportProgress.total}`
                          : ''}
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        瀏覽器直接匯出影片
                      </>
                    )}
                  </button>
                  {isExportingVideo && (
                    <button
                      type="button"
                      onClick={() => videoExportAbortRef.current?.abort()}
                      className="p-1.5 rounded bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200"
                      title="取消匯出"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {videoExportProgress && (
                <div className="w-full h-1.5 rounded bg-[#1B202C] overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-150"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (videoExportProgress.done / Math.max(1, videoExportProgress.total)) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
              )}

              {videoExportNotice && (
                <div className="text-[11px] text-emerald-400 flex items-center gap-1.5 font-mono-num">
                  <Check className="w-3.5 h-3.5" />
                  {videoExportNotice}
                </div>
              )}

              {showPythonScript && (
                <div className="pt-2.5 border-t border-[#222731] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <select
                      value={pythonProfile}
                      onChange={(e) => setPythonProfile(e.target.value as PythonExportProfile)}
                      className="px-2 py-1 text-[11px] bg-[#14171D] border border-[#2A3140] rounded text-[#E8ECF2]"
                    >
                      <option value="h264-greenscreen">H.264 CRF 15 綠幕 MP4（通用高畫質）</option>
                      <option value="prores-greenscreen">ProRes 422 HQ 綠幕 MOV（剪輯無損級）</option>
                      <option value="webm-transparent">WebM VP9 透明背景（yuva420p）</option>
                      <option value="prores4444-transparent">ProRes 4444 透明 MOV（AE/PR 專用）</option>
                    </select>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyPythonScript}
                        className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#D2D8E2] whitespace-nowrap"
                      >
                        {copiedScript ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            已複製
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            複製腳本
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadPythonScript}
                        className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/45 text-emerald-200 whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        下載 .py
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-56 overflow-auto p-2.5 rounded bg-[#0A0C10] border border-[#232936] font-mono-num text-[10.5px] text-[#B8C4D8] leading-relaxed">
                    {pythonScriptText}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* Final Convert & Import CTA */}
          <div className="pt-3 border-t border-[#222731] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="text-xs text-[#8D96A5] font-mono-num">
              {includedFrames.length > 0 ? (
                <>
                  將生成 <span className="text-white">{includedFrames.length}</span> 幀 · 排列{' '}
                  <span className="text-white">{previewCols}</span> 欄 ×{' '}
                  <span className="text-white">
                    {Math.ceil(includedFrames.length / Math.max(1, previewCols))}
                  </span>{' '}
                  列 · 預設 <span className="text-white">{previewFps}</span> FPS
                </>
              ) : (
                '上傳 GIF 或動畫影片即可一鍵轉成 Sprite Sheet'
              )}
            </div>

            <button
              type="button"
              disabled={includedFrames.length === 0 || isBuildingSheet || isExtracting}
              onClick={handleApplyToStudio}
              className="px-4 py-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:bg-[#222834] disabled:text-[#667085] text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {isBuildingSheet ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在校正並生成 Sprite Sheet...
                </>
              ) : (
                <>
                  <Scissors className="w-4 h-4" />
                  轉成 Sprite Sheet 並進入編輯
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
