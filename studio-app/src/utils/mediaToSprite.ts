import type {
  BgRemovalMode,
  EdgeMatteOptions,
  RenderSmoothing,
  SliceAlignMode,
  SpriteFrame,
} from '../types/sprite';
import {
  applyEdgeFloodMatte,
  autoPackFramesGrid,
  DEFAULT_EDGE_MATTE_OPTIONS,
  getOpaqueBounds,
  loadImage,
  removeBackgroundFromImageData,
  uid,
} from './imageProcessing';

export type MediaKind = 'gif' | 'webp' | 'video';

export interface ExtractedMediaFrame {
  id: string;
  index: number;
  timestampMs: number;
  delayMs: number;
  dataUrl: string;
  width: number;
  height: number;
  included: boolean;
}

export interface MediaExtractOptions {
  sampleMode: 'all' | 'count' | 'fps';
  targetCount: number;
  targetFps: number;
  startTimeSec: number;
  endTimeSec: number;
  maxSize: number; // 0 = original
  bgRemoval: BgRemovalMode;
  tolerance: number;
  smoothing: RenderSmoothing;
  edgeMatte?: EdgeMatteOptions;
}

export interface MediaExtractResult {
  frames: ExtractedMediaFrame[];
  sourceWidth: number;
  sourceHeight: number;
  totalOriginalFrames: number;
  durationSec: number;
  recommendedFps: number;
}

// ============================================================================
// Minimal WebCodecs ImageDecoder type declarations (for Chrome/Edge native GIF & WebP)
// ============================================================================
interface NativeImageTrack {
  frameCount: number;
  animated: boolean;
}

interface NativeImageDecoder {
  completed: Promise<void>;
  tracks: {
    ready: Promise<void>;
    selectedTrack: NativeImageTrack | null;
  };
  decode(options?: { frameIndex?: number; completeFramesOnly?: boolean }): Promise<{
    image: CanvasImageSource & {
      displayWidth?: number;
      displayHeight?: number;
      codedWidth?: number;
      codedHeight?: number;
      duration?: number | null;
      timestamp?: number | null;
      close?: () => void;
    };
  }>;
  close(): void;
}

interface NativeImageDecoderCtor {
  new (init: { data: BufferSource | ReadableStream; type: string }): NativeImageDecoder;
  isTypeSupported(type: string): Promise<boolean>;
}

function getNativeImageDecoder(): NativeImageDecoderCtor | null {
  const g = globalThis as unknown as { ImageDecoder?: NativeImageDecoderCtor };
  return typeof g.ImageDecoder === 'function' ? g.ImageDecoder : null;
}

function computeTargetDimensions(srcW: number, srcH: number, maxSize: number): { w: number; h: number } {
  if (!maxSize || maxSize <= 0 || Math.max(srcW, srcH) <= maxSize) {
    return { w: Math.max(1, Math.round(srcW)), h: Math.max(1, Math.round(srcH)) };
  }
  const ratio = maxSize / Math.max(srcW, srcH);
  return {
    w: Math.max(1, Math.round(srcW * ratio)),
    h: Math.max(1, Math.round(srcH * ratio)),
  };
}

function renderAndCleanCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  options: Pick<
    MediaExtractOptions,
    'maxSize' | 'bgRemoval' | 'tolerance' | 'smoothing' | 'edgeMatte'
  >
): { dataUrl: string; width: number; height: number } {
  const { w, h } = computeTargetDimensions(srcW, srcH, options.maxSize);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = options.smoothing !== 'pixelated';
  ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, w, h);

  if (options.bgRemoval !== 'none') {
    const raw = ctx.getImageData(0, 0, w, h);
    const cleaned = removeBackgroundFromImageData(
      raw,
      options.bgRemoval,
      options.tolerance,
      options.edgeMatte
    );
    ctx.putImageData(cleaned, 0, 0);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: w,
    height: h,
  };
}

function selectFrameIndices(
  totalFrames: number,
  delaysMs: number[],
  sampleMode: 'all' | 'count' | 'fps',
  targetCount: number,
  targetFps: number
): number[] {
  if (totalFrames <= 0) return [];
  if (totalFrames === 1) return [0];

  if (sampleMode === 'all') {
    const cap = Math.min(totalFrames, 120);
    if (totalFrames <= cap) {
      return Array.from({ length: totalFrames }, (_, i) => i);
    }
    const indices: number[] = [];
    for (let i = 0; i < cap; i++) {
      indices.push(Math.min(totalFrames - 1, Math.round((i * (totalFrames - 1)) / (cap - 1))));
    }
    return indices;
  }

  if (sampleMode === 'count') {
    const count = Math.max(1, Math.min(totalFrames, Math.min(64, Math.round(targetCount))));
    if (count === 1) return [0];
    const indices: number[] = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.min(totalFrames - 1, Math.round((i * (totalFrames - 1)) / (count - 1)));
      if (indices.length === 0 || indices[indices.length - 1] !== idx) {
        indices.push(idx);
      }
    }
    return indices;
  }

  // sampleMode === 'fps'
  const stepMs = 1000 / Math.max(1, Math.min(60, targetFps));
  const cumulative: number[] = [];
  let acc = 0;
  for (let i = 0; i < totalFrames; i++) {
    cumulative.push(acc);
    acc += Math.max(16, delaysMs[i] || 100);
  }
  const totalDuration = Math.max(16, acc);
  const maxFrames = 64;
  const indices: number[] = [];

  for (let t = 0; t < totalDuration && indices.length < maxFrames; t += stepMs) {
    let best = 0;
    for (let i = 0; i < totalFrames; i++) {
      if (cumulative[i] <= t) best = i;
      else break;
    }
    if (indices.length === 0 || indices[indices.length - 1] !== best) {
      indices.push(best);
    }
  }
  return indices.length > 0 ? indices : [0];
}

// ============================================================================
// Pure-TypeScript GIF87a / GIF89a Decoder (Zero-Dependency Fallback)
// Supports LZW, Global/Local Color Tables, Interlacing, Transparency, Disposal 0/1/2/3
// ============================================================================
interface DecodedGifFrame {
  canvas: HTMLCanvasElement;
  delayMs: number;
}

function lzwDecode(minCodeSize: number, data: Uint8Array, pixelCount: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;
  let nextCode = eoiCode + 1;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);

  for (let i = 0; i < clearCode; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }

  const out = new Uint8Array(pixelCount);
  let outPos = 0;

  let bitBuf = 0;
  let bitCount = 0;
  let dataPos = 0;
  let prevCode = -1;
  let firstChar = 0;

  const readCode = (): number => {
    while (bitCount < codeSize) {
      if (dataPos >= data.length) return eoiCode;
      bitBuf |= data[dataPos++] << bitCount;
      bitCount += 8;
    }
    const code = bitBuf & codeMask;
    bitBuf >>= codeSize;
    bitCount -= codeSize;
    return code;
  };

  while (outPos < pixelCount) {
    const code = readCode();
    if (code === eoiCode) break;
    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      nextCode = eoiCode + 1;
      prevCode = -1;
      continue;
    }

    if (prevCode === -1) {
      if (code < clearCode) {
        out[outPos++] = suffix[code];
        firstChar = suffix[code];
        prevCode = code;
      }
      continue;
    }

    let inCode = code;
    let stackTop = 0;
    let cur = code;

    if (cur >= nextCode) {
      stack[stackTop++] = firstChar;
      cur = prevCode;
    }

    while (cur >= clearCode && stackTop < 4096) {
      stack[stackTop++] = suffix[cur];
      cur = prefix[cur];
      if (cur < 0) break;
    }

    if (cur >= 0) {
      firstChar = suffix[cur];
      stack[stackTop++] = firstChar;
    }

    while (stackTop > 0 && outPos < pixelCount) {
      out[outPos++] = stack[--stackTop];
    }

    if (nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode === (1 << codeSize) && codeSize < 12) {
        codeSize++;
        codeMask = (1 << codeSize) - 1;
      }
    }

    prevCode = inCode;
  }

  return out;
}

function decodeGifPureTs(buffer: ArrayBuffer): {
  width: number;
  height: number;
  frames: DecodedGifFrame[];
} {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 13) throw new Error('GIF 檔案資料不完整');

  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') {
    throw new Error('無效的 GIF 檔案格式');
  }

  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  const packed = bytes[10];
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;

  let pos = 13;
  let gct: Uint8Array | null = null;
  if (hasGct) {
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  const readSubBlocks = (): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      const slice = bytes.subarray(pos, Math.min(bytes.length, pos + len));
      chunks.push(slice);
      total += slice.length;
      pos += len;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    return merged;
  };

  const skipSubBlocks = () => {
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      pos += len;
    }
  };

  // Persistent compositing canvas
  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d', { willReadFrequently: true })!;

  const frames: DecodedGifFrame[] = [];
  let disposal = 0;
  let transparentIdx = -1;
  let delayMs = 100;

  while (pos < bytes.length) {
    const blockId = bytes[pos++];
    if (blockId === 0x3b) {
      // Trailer
      break;
    } else if (blockId === 0x21) {
      // Extension block
      const label = bytes[pos++];
      if (label === 0xf9) {
        // Graphic Control Extension
        const blockSize = bytes[pos++];
        if (blockSize >= 4) {
          const gcePacked = bytes[pos];
          disposal = (gcePacked >> 2) & 0x07;
          const hasTrans = (gcePacked & 0x01) !== 0;
          const delayCs = bytes[pos + 1] | (bytes[pos + 2] << 8);
          delayMs = delayCs > 0 ? delayCs * 10 : 100;
          transparentIdx = hasTrans ? bytes[pos + 3] : -1;
        }
        pos += blockSize;
        if (bytes[pos] === 0) pos++;
      } else {
        skipSubBlocks();
      }
    } else if (blockId === 0x2c) {
      // Image Descriptor
      const left = bytes[pos] | (bytes[pos + 1] << 8);
      const top = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const fw = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const fh = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      const hasLct = (imgPacked & 0x80) !== 0;
      const interlaced = (imgPacked & 0x40) !== 0;
      const lctSize = hasLct ? 1 << ((imgPacked & 0x07) + 1) : 0;

      let colorTable = gct;
      if (hasLct) {
        colorTable = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      const minCodeSize = bytes[pos++];
      const lzwBytes = readSubBlocks();

      let backupImage: ImageData | null = null;
      if (disposal === 3) {
        backupImage = compCtx.getImageData(0, 0, width, height);
      }

      if (colorTable && fw > 0 && fh > 0) {
        const indices = lzwDecode(minCodeSize, lzwBytes, fw * fh);
        const patchCanvas = document.createElement('canvas');
        patchCanvas.width = fw;
        patchCanvas.height = fh;
        const patchCtx = patchCanvas.getContext('2d')!;
        const patchImg = patchCtx.createImageData(fw, fh);
        const out = patchImg.data;

        const interlaceStarts = [0, 4, 2, 1];
        const interlaceSteps = [8, 8, 4, 2];

        if (interlaced) {
          let srcRow = 0;
          for (let pass = 0; pass < 4; pass++) {
            for (let y = interlaceStarts[pass]; y < fh; y += interlaceSteps[pass]) {
              for (let x = 0; x < fw; x++) {
                const ci = indices[srcRow * fw + x];
                if (ci === transparentIdx) continue;
                const cOff = ci * 3;
                const dOff = (y * fw + x) * 4;
                out[dOff] = colorTable[cOff] ?? 0;
                out[dOff + 1] = colorTable[cOff + 1] ?? 0;
                out[dOff + 2] = colorTable[cOff + 2] ?? 0;
                out[dOff + 3] = 255;
              }
              srcRow++;
            }
          }
        } else {
          for (let i = 0; i < indices.length; i++) {
            const ci = indices[i];
            if (ci === transparentIdx) continue;
            const cOff = ci * 3;
            const dOff = i * 4;
            out[dOff] = colorTable[cOff] ?? 0;
            out[dOff + 1] = colorTable[cOff + 1] ?? 0;
            out[dOff + 2] = colorTable[cOff + 2] ?? 0;
            out[dOff + 3] = 255;
          }
        }

        patchCtx.putImageData(patchImg, 0, 0);
        compCtx.drawImage(patchCanvas, left, top);
      }

      // Snapshot full composed frame
      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = width;
      frameCanvas.height = height;
      frameCanvas.getContext('2d')!.drawImage(compCanvas, 0, 0);
      frames.push({ canvas: frameCanvas, delayMs });

      // Apply disposal for next frame
      if (disposal === 2) {
        compCtx.clearRect(left, top, fw, fh);
      } else if (disposal === 3 && backupImage) {
        compCtx.putImageData(backupImage, 0, 0);
      }

      // Reset GCE state
      disposal = 0;
      transparentIdx = -1;
      delayMs = 100;
    } else {
      // Unknown byte, advance safely
      break;
    }
  }

  return { width, height, frames };
}

/**
 * Extracts frames from an animated GIF or animated WebP file.
 * Uses native WebCodecs ImageDecoder when supported, with pure-TS GIF89a fallback.
 */
export async function extractAnimatedImageFrames(
  file: File,
  options: MediaExtractOptions,
  onProgress?: (done: number, total: number) => void
): Promise<MediaExtractResult> {
  const mimeType =
    file.type || (file.name.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/gif');
  const buffer = await file.arrayBuffer();

  const NativeDecoder = getNativeImageDecoder();
  let useNative = false;
  if (NativeDecoder) {
    try {
      useNative = await NativeDecoder.isTypeSupported(mimeType);
    } catch {
      useNative = false;
    }
  }

  if (useNative && NativeDecoder) {
    let decoder: NativeImageDecoder | null = null;
    try {
      decoder = new NativeDecoder({ data: buffer.slice(0), type: mimeType });
      await decoder.completed.catch(() => {});
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const totalOriginalFrames = Math.max(1, track?.frameCount || 1);

      // Probe first frame & collect delays if needed
      const first = await decoder.decode({ frameIndex: 0, completeFramesOnly: true });
      const srcW = first.image.displayWidth || first.image.codedWidth || 128;
      const srcH = first.image.displayHeight || first.image.codedHeight || 128;
      const firstDelayMs = Math.max(16, Math.round((first.image.duration ?? 100_000) / 1000));
      first.image.close?.();

      // Approximate delays quickly when many frames, or read exact delays up to 120 frames
      const delaysMs: number[] = new Array(totalOriginalFrames).fill(firstDelayMs);
      if (totalOriginalFrames <= 120) {
        for (let i = 0; i < totalOriginalFrames; i++) {
          const decoded = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
          delaysMs[i] = Math.max(16, Math.round((decoded.image.duration ?? firstDelayMs * 1000) / 1000));
          decoded.image.close?.();
        }
      }

      const selectedIndices = selectFrameIndices(
        totalOriginalFrames,
        delaysMs,
        options.sampleMode,
        options.targetCount,
        options.targetFps
      );

      const cumulativeMs: number[] = [];
      let sumMs = 0;
      for (let i = 0; i < totalOriginalFrames; i++) {
        cumulativeMs.push(sumMs);
        sumMs += delaysMs[i];
      }

      const extracted: ExtractedMediaFrame[] = [];
      for (let s = 0; s < selectedIndices.length; s++) {
        const frameIdx = selectedIndices[s];
        const decoded = await decoder.decode({ frameIndex: frameIdx, completeFramesOnly: true });
        const rendered = renderAndCleanCanvas(decoded.image, srcW, srcH, options);
        decoded.image.close?.();

        extracted.push({
          id: uid('mf'),
          index: s,
          timestampMs: cumulativeMs[frameIdx] ?? s * firstDelayMs,
          delayMs: delaysMs[frameIdx] ?? firstDelayMs,
          dataUrl: rendered.dataUrl,
          width: rendered.width,
          height: rendered.height,
          included: true,
        });
        onProgress?.(s + 1, selectedIndices.length);
      }

      const avgDelay =
        extracted.length > 0
          ? extracted.reduce((acc, f) => acc + f.delayMs, 0) / extracted.length
          : 100;
      const baseFps = Math.max(1, Math.min(60, Math.round(1000 / Math.max(16, avgDelay))));
      const recommendedFps =
        options.sampleMode === 'fps'
          ? options.targetFps
          : options.sampleMode === 'count' && sumMs > 0
            ? Math.max(1, Math.min(60, Math.round((extracted.length * 1000) / sumMs)))
            : baseFps;

      return {
        frames: extracted,
        sourceWidth: srcW,
        sourceHeight: srcH,
        totalOriginalFrames,
        durationSec: sumMs / 1000,
        recommendedFps,
      };
    } catch {
      // Fall through to pure-TS GIF decoder
    } finally {
      decoder?.close();
    }
  }

  if (mimeType === 'image/webp') {
    throw new Error('目前瀏覽器不支援動態 WebP 逐幀解碼，請改用 Chrome / Edge 或上傳 GIF / MP4。');
  }

  // Fallback: Pure-TypeScript GIF89a decoder
  const decoded = decodeGifPureTs(buffer);
  if (decoded.frames.length === 0) {
    throw new Error('無法從此 GIF 檔案解析出任何影格。');
  }

  const delaysMs = decoded.frames.map((f) => f.delayMs);
  const selectedIndices = selectFrameIndices(
    decoded.frames.length,
    delaysMs,
    options.sampleMode,
    options.targetCount,
    options.targetFps
  );

  const cumulativeMs: number[] = [];
  let sumMs = 0;
  for (let i = 0; i < decoded.frames.length; i++) {
    cumulativeMs.push(sumMs);
    sumMs += delaysMs[i];
  }

  const extracted: ExtractedMediaFrame[] = [];
  for (let s = 0; s < selectedIndices.length; s++) {
    const idx = selectedIndices[s];
    const srcFrame = decoded.frames[idx];
    const rendered = renderAndCleanCanvas(srcFrame.canvas, decoded.width, decoded.height, options);
    extracted.push({
      id: uid('mf'),
      index: s,
      timestampMs: cumulativeMs[idx] ?? 0,
      delayMs: srcFrame.delayMs,
      dataUrl: rendered.dataUrl,
      width: rendered.width,
      height: rendered.height,
      included: true,
    });
    onProgress?.(s + 1, selectedIndices.length);
  }

  const avgDelay =
    extracted.reduce((acc, f) => acc + f.delayMs, 0) / Math.max(1, extracted.length);
  const recommendedFps =
    options.sampleMode === 'fps'
      ? options.targetFps
      : Math.max(1, Math.min(60, Math.round(1000 / Math.max(16, avgDelay))));

  return {
    frames: extracted,
    sourceWidth: decoded.width,
    sourceHeight: decoded.height,
    totalOriginalFrames: decoded.frames.length,
    durationSec: sumMs / 1000,
    recommendedFps,
  };
}

/**
 * Extracts frames from a video file (MP4 / WebM / MOV / OGG) across a time range.
 */
export async function extractVideoFrames(
  videoUrl: string,
  options: MediaExtractOptions,
  onProgress?: (done: number, total: number) => void
): Promise<MediaExtractResult> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('無法載入影片，請確認格式為瀏覽器支援的 MP4 / WebM / MOV。'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
    video.load();
  });

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
  const srcW = Math.max(1, video.videoWidth || 256);
  const srcH = Math.max(1, video.videoHeight || 256);

  const startSec = Math.max(0, Math.min(duration - 0.02, options.startTimeSec || 0));
  const endSec = Math.max(
    startSec + 0.02,
    Math.min(duration, options.endTimeSec > 0 ? options.endTimeSec : duration)
  );
  const clipLen = Math.max(0.02, endSec - startSec);

  const timestampsSec: number[] = [];
  if (options.sampleMode === 'fps') {
    const fps = Math.max(1, Math.min(30, options.targetFps || 12));
    const count = Math.max(1, Math.min(64, Math.floor(clipLen * fps) + 1));
    for (let i = 0; i < count; i++) {
      const t = Math.min(duration - 0.005, startSec + i / fps);
      timestampsSec.push(Math.max(0, t));
    }
  } else {
    const count = Math.max(1, Math.min(64, Math.round(options.targetCount || 12)));
    for (let i = 0; i < count; i++) {
      const ratio = count === 1 ? 0 : i / (count - 1);
      const t = Math.min(duration - 0.005, startSec + ratio * clipLen);
      timestampsSec.push(Math.max(0, t));
    }
  }

  const seekTo = (t: number) =>
    new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', done);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(done, 1200);
      video.addEventListener('seeked', done, { once: true });
      video.currentTime = t;
    });

  const extracted: ExtractedMediaFrame[] = [];
  const stepMs =
    timestampsSec.length > 1
      ? Math.round((clipLen * 1000) / (timestampsSec.length - 1))
      : 100;

  for (let i = 0; i < timestampsSec.length; i++) {
    await seekTo(timestampsSec[i]);
    const rendered = renderAndCleanCanvas(video, srcW, srcH, options);
    extracted.push({
      id: uid('vf'),
      index: i,
      timestampMs: Math.round(timestampsSec[i] * 1000),
      delayMs: Math.max(16, stepMs),
      dataUrl: rendered.dataUrl,
      width: rendered.width,
      height: rendered.height,
      included: true,
    });
    onProgress?.(i + 1, timestampsSec.length);
  }

  const recommendedFps =
    options.sampleMode === 'fps'
      ? Math.max(1, Math.min(60, options.targetFps))
      : Math.max(1, Math.min(60, Math.round(extracted.length / Math.max(0.1, clipLen))));

  return {
    frames: extracted,
    sourceWidth: srcW,
    sourceHeight: srcH,
    totalOriginalFrames: extracted.length,
    durationSec: duration,
    recommendedFps,
  };
}

/**
 * Converts selected extracted frames into normalized, centered, game-ready SpriteFrames.
 */
export async function buildSpriteFramesFromMedia(
  mediaFrames: ExtractedMediaFrame[],
  alignMode: SliceAlignMode,
  trimTransparentBounds: boolean,
  columns: number,
  padding = 0
): Promise<{
  frames: SpriteFrame[];
  cellWidth: number;
  cellHeight: number;
  columns: number;
}> {
  const active = mediaFrames.filter((f) => f.included);
  if (active.length === 0) {
    throw new Error('請至少保留 1 張影格再匯入 Sprite Sheet。');
  }

  const loaded = await Promise.all(
    active.map(async (f) => {
      const img = await loadImage(f.dataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const bounds = trimTransparentBounds
        ? getOpaqueBounds(ctx, canvas.width, canvas.height, 8)
        : null;
      return { f, canvas, ctx, bounds };
    })
  );

  let cellW = Math.max(...loaded.map((x) => x.canvas.width));
  let cellH = Math.max(...loaded.map((x) => x.canvas.height));

  if (trimTransparentBounds) {
    const validBounds = loaded.map((x) => x.bounds).filter((b): b is NonNullable<typeof b> => Boolean(b));
    if (validBounds.length > 0) {
      const maxBw = Math.max(...validBounds.map((b) => b.w));
      const maxBh = Math.max(...validBounds.map((b) => b.h));
      const pad = Math.max(4, Math.round(Math.max(maxBw, maxBh) * 0.04));
      cellW = Math.max(16, Math.ceil((maxBw + pad * 2) / 2) * 2);
      cellH = Math.max(16, Math.ceil((maxBh + pad * 2) / 2) * 2);
    }
  }

  const bottomPad = Math.max(2, Math.round(cellH * 0.04));

  const rawFrames: SpriteFrame[] = loaded.map((item, idx) => {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = cellW;
    outCanvas.height = cellH;
    const outCtx = outCanvas.getContext('2d')!;

    if (trimTransparentBounds && item.bounds && alignMode !== 'none') {
      const b = item.bounds;
      let dx = Math.round((cellW - b.w) / 2);
      const dy =
        alignMode === 'center'
          ? Math.round((cellH - b.h) / 2)
          : Math.max(0, cellH - b.h - bottomPad);

      if (alignMode === 'foot-anchor') {
        const data = item.ctx.getImageData(b.x, b.y, b.w, b.h).data;
        const footTop = Math.max(0, Math.floor(b.h * 0.72));
        let sumX = 0;
        let count = 0;
        for (let y = footTop; y < b.h; y++) {
          for (let x = 0; x < b.w; x++) {
            if (data[(y * b.w + x) * 4 + 3] > 20) {
              sumX += x;
              count++;
            }
          }
        }
        const footRelX = count > 0 ? sumX / count : b.w / 2;
        dx = Math.max(0, Math.min(cellW - b.w, Math.round(cellW / 2 - footRelX)));
      }

      outCtx.drawImage(item.canvas, b.x, b.y, b.w, b.h, dx, dy, b.w, b.h);
    } else if (alignMode === 'center') {
      const dx = Math.round((cellW - item.canvas.width) / 2);
      const dy = Math.round((cellH - item.canvas.height) / 2);
      outCtx.drawImage(item.canvas, dx, dy);
    } else if (alignMode === 'bottom-center' || alignMode === 'foot-anchor') {
      const dx = Math.round((cellW - item.canvas.width) / 2);
      const dy = Math.max(0, cellH - item.canvas.height);
      outCtx.drawImage(item.canvas, dx, dy);
    } else {
      outCtx.drawImage(item.canvas, 0, 0);
    }

    return {
      id: uid('f'),
      name: `frame_${String(idx + 1).padStart(3, '0')}`,
      dataUrl: outCanvas.toDataURL('image/png'),
      naturalWidth: cellW,
      naturalHeight: cellH,
      sheetX: 0,
      sheetY: 0,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
      flipX: false,
      flipY: false,
      visible: true,
    };
  });

  const resolvedCols =
    columns > 0
      ? columns
      : rawFrames.length <= 5
        ? rawFrames.length
        : rawFrames.length <= 10
          ? 5
          : Math.min(8, Math.ceil(Math.sqrt(rawFrames.length)));

  const packed = autoPackFramesGrid(rawFrames, cellW, cellH, resolvedCols, padding);

  return {
    frames: packed,
    cellWidth: cellW,
    cellHeight: cellH,
    columns: resolvedCols,
  };
}

export interface VideoMatteExportOptions {
  startTimeSec: number;
  endTimeSec: number;
  fps: number;
  maxSize: number; // 0 = original resolution
  outputMode: 'greenscreen' | 'transparent';
  edgeMatte: EdgeMatteOptions;
  smoothing: RenderSmoothing;
}

export interface VideoMatteExportResult {
  blob: Blob;
  ext: 'mp4' | 'webm';
  mimeType: string;
  width: number;
  height: number;
  frameCount: number;
}

function pickBestRecorderMime(outputMode: 'greenscreen' | 'transparent'): {
  mimeType: string;
  ext: 'mp4' | 'webm';
} {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('目前瀏覽器不支援 MediaRecorder 影片錄製，請改用本機 Python + FFmpeg 腳本。');
  }
  const candidates: { mimeType: string; ext: 'mp4' | 'webm' }[] =
    outputMode === 'transparent'
      ? [
          { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
          { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
          { mimeType: 'video/webm', ext: 'webm' },
        ]
      : [
          { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
          { mimeType: 'video/mp4', ext: 'mp4' },
          { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
          { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
          { mimeType: 'video/webm', ext: 'webm' },
        ];

  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // Try next
    }
  }
  return { mimeType: '', ext: 'webm' };
}

/**
 * Processes a video clip frame-by-frame in the browser at high quality using 4-edge Flood Fill +
 * dilation + boundary-only Despill, replacing the outer white background with #00FF00 green screen
 * or transparent alpha, and records a high-bitrate WebM/MP4 file.
 */
export async function exportProcessedVideo(
  videoUrl: string,
  options: VideoMatteExportOptions,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<VideoMatteExportResult> {
  const { mimeType, ext } = pickBestRecorderMime(options.outputMode);

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('無法載入影片進行處理。'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
    video.load();
  });

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
  const srcW = Math.max(2, video.videoWidth || 640);
  const srcH = Math.max(2, video.videoHeight || 360);
  const targetDim = computeTargetDimensions(srcW, srcH, options.maxSize);
  // Ensure even dimensions for H.264 / VP9 encoders
  const outW = Math.max(2, Math.floor(targetDim.w / 2) * 2);
  const outH = Math.max(2, Math.floor(targetDim.h / 2) * 2);

  const startSec = Math.max(0, Math.min(duration - 0.02, options.startTimeSec || 0));
  const endSec = Math.max(
    startSec + 0.04,
    Math.min(duration, options.endTimeSec > 0 ? options.endTimeSec : duration)
  );
  const fps = Math.max(6, Math.min(60, Math.round(options.fps || 24)));
  const clipLen = endSec - startSec;
  const totalFrames = Math.max(1, Math.min(600, Math.round(clipLen * fps)));
  const frameIntervalMs = 1000 / fps;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = options.smoothing !== 'pixelated';

  const stream = canvas.captureStream(0);
  const videoTrack = stream.getVideoTracks()[0] as MediaStreamTrack & {
    requestFrame?: () => void;
  };

  const recorderOpts: MediaRecorderOptions = {
    videoBitsPerSecond: 20_000_000,
  };
  if (mimeType) recorderOpts.mimeType = mimeType;

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, recorderOpts);
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stoppedPromise = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  const seekTo = (t: number) =>
    new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', done);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(done, 1500);
      video.addEventListener('seeked', done, { once: true });
      video.currentTime = t;
    });

  recorder.start();

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new Error('已取消高畫質影片匯出。');
      }
      const tStart = performance.now();
      const t = Math.min(duration - 0.005, startSec + i / fps);
      await seekTo(Math.max(0, t));

      ctx.clearRect(0, 0, outW, outH);
      ctx.drawImage(video, 0, 0, srcW, srcH, 0, 0, outW, outH);
      const raw = ctx.getImageData(0, 0, outW, outH);
      const processed = applyEdgeFloodMatte(raw, options.outputMode, options.edgeMatte);
      ctx.putImageData(processed, 0, 0);

      if (typeof videoTrack?.requestFrame === 'function') {
        videoTrack.requestFrame();
      }

      onProgress?.(i + 1, totalFrames);

      const elapsed = performance.now() - tStart;
      const waitMs = Math.max(8, frameIntervalMs - elapsed);
      await new Promise((r) => window.setTimeout(r, waitMs));
    }
  } finally {
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await stoppedPromise;
    stream.getTracks().forEach((tr) => tr.stop());
  }

  if (signal?.aborted) {
    throw new Error('已取消高畫質影片匯出。');
  }

  const finalMime = recorder.mimeType || mimeType || 'video/webm';
  const blob = new Blob(chunks, { type: finalMime });
  return {
    blob,
    ext,
    mimeType: finalMime,
    width: outW,
    height: outH,
    frameCount: totalFrames,
  };
}

export type PythonExportProfile =
  | 'h264-greenscreen'
  | 'prores-greenscreen'
  | 'webm-transparent'
  | 'prores4444-transparent';

export function buildPythonFfmpegMatteScript(params: {
  inputFileName: string;
  startTimeSec: number;
  endTimeSec: number;
  edgeMatte?: Partial<EdgeMatteOptions>;
  profile: PythonExportProfile;
}): string {
  const opts = { ...DEFAULT_EDGE_MATTE_OPTIONS, ...params.edgeMatte };
  const safeInput = (params.inputFileName || 'input_video.mp4').replace(/["\\]/g, '');
  const baseName = safeInput.replace(/\.[^.]+$/, '') || 'clip';
  const startSec = Math.max(0, Number(params.startTimeSec.toFixed(2)));
  const endSec = Math.max(startSec + 0.1, Number((params.endTimeSec || 5).toFixed(2)));
  const clipSec = Number((endSec - startSec).toFixed(2));
  const isTransparent =
    params.profile === 'webm-transparent' || params.profile === 'prores4444-transparent';

  let outFile = `${baseName}_greenscreen.mp4`;
  let pixIn = 'bgr24';
  let codecArgs = `"-c:v", "libx264", "-crf", "15", "-preset", "slow", "-pix_fmt", "yuv420p"`;

  if (params.profile === 'prores-greenscreen') {
    outFile = `${baseName}_greenscreen_prores.mov`;
    codecArgs = `"-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"`;
  } else if (params.profile === 'webm-transparent') {
    outFile = `${baseName}_transparent.webm`;
    pixIn = 'bgra';
    codecArgs = `"-c:v", "libvpx-vp9", "-crf", "18", "-b:v", "0", "-pix_fmt", "yuva420p"`;
  } else if (params.profile === 'prores4444-transparent') {
    outFile = `${baseName}_transparent_4444.mov`;
    pixIn = 'bgra';
    codecArgs = `"-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le"`;
  }

  const glowGuardLine = opts.protectGlow
    ? `    chroma = frame.max(axis=2).astype(np.int16) - frame.min(axis=2).astype(np.int16)
    bg_cand = ((gray > ${Math.round(opts.whiteThreshold)}) & (chroma <= 34)).astype(np.uint8)`
    : `    bg_cand = (gray > ${Math.round(opts.whiteThreshold)}).astype(np.uint8)`;

  const dilateLine =
    opts.dilatePx > 0
      ? `    is_bg_dil = cv2.dilate(is_bg.astype(np.uint8), kernel, iterations=${Math.round(opts.dilatePx)}).astype(bool)`
      : `    is_bg_dil = is_bg`;

  const despillBlock = opts.despill
    ? `    # 僅針對非背景邊緣 1~2px 做 Despill，不碰觸被黑框包住的綠色衣服
    edge = cv2.dilate(is_bg_dil.astype(np.uint8), kernel, iterations=2).astype(bool) & (~is_bg_dil)
    b_ch = out[:, :, 0].astype(np.int16)
    g_ch = out[:, :, 1].astype(np.int16)
    r_ch = out[:, :, 2].astype(np.int16)
    spill = edge & (g_ch > np.maximum(r_ch, b_ch))
    out[spill, 1] = np.maximum(r_ch[spill], b_ch[spill])`
    : `    # Despill 已關閉`;

  const outputComposeBlock = isTransparent
    ? `    out = cv2.cvtColor(frame, cv2.COLOR_BGR2BGRA)
    out[is_bg_dil, 3] = 0
${despillBlock}`
    : `    out = frame.copy()
    # BGR 中的亮綠幕 (#00FF00) 為 [0, 255, 0]
    out[is_bg_dil] = [0, 255, 0]
${despillBlock}`;

  return `# 需求套件：pip install opencv-python numpy，並確認系統已安裝 ffmpeg
import cv2
import numpy as np
import subprocess

INPUT_VIDEO = "${safeInput}"
OUTPUT_VIDEO = "${outFile}"
START_SEC = ${startSec}
DURATION_SEC = ${clipSec}

cap = cv2.VideoCapture(INPUT_VIDEO)
if not cap.isOpened():
    raise RuntimeError(f"無法開啟影片: {INPUT_VIDEO}")

fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
start_frame = int(round(START_SEC * fps))
max_frames = max(1, int(round(DURATION_SEC * fps)))

if start_frame > 0:
    cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

cmd = [
    "ffmpeg", "-y",
    "-f", "rawvideo", "-vcodec", "rawvideo",
    "-s", f"{w}x{h}", "-pix_fmt", "${pixIn}", "-r", str(fps),
    "-i", "-",
    ${codecArgs},
    OUTPUT_VIDEO,
]
proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)

frame_idx = 0
kernel = np.ones((3, 3), np.uint8)

while frame_idx < max_frames:
    ret, frame = cap.read()
    if not ret:
        break

    # 判定外圍白色背景候選區（${opts.protectGlow ? '含低飽和度過濾，避免誤吃黃/粉發光特效' : '純灰階亮度判定'}）
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
${glowGuardLine}

    # 從四邊往內做 Flood Fill，只抓與外圍相連的背景，保護角色內部白袖與綠色運動服
    ff_mask = np.zeros((h + 2, w + 2), np.uint8)
    flood_img = bg_cand.copy()
    for x in range(w):
        if flood_img[0, x] == 1:
            cv2.floodFill(flood_img, ff_mask, (x, 0), 2)
        if flood_img[h - 1, x] == 1:
            cv2.floodFill(flood_img, ff_mask, (x, h - 1), 2)
    for y in range(h):
        if flood_img[y, 0] == 1:
            cv2.floodFill(flood_img, ff_mask, (0, y), 2)
        if flood_img[y, w - 1] == 1:
            cv2.floodFill(flood_img, ff_mask, (w - 1, y), 2)

    is_bg = (flood_img == 2)
${dilateLine}

${outputComposeBlock}

    proc.stdin.write(out.tobytes())
    frame_idx += 1

cap.release()
proc.stdin.close()
proc.wait()
print(f"完成匯出 {frame_idx} 幀 -> {OUTPUT_VIDEO}")
`;
}

