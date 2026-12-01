import JSZip from 'jszip';
import type {
  BgRemovalMode,
  DetectedSliceBox,
  EdgeMatteOptions,
  ExportBackground,
  ExportFormat,
  ParticleLayerConfig,
  SheetConfig,
  SliceAlignMode,
  SliceSettings,
  SpriteFrame,
} from '../types/sprite';
import { drawParticleLayer } from './particleRenderer';

export const DEFAULT_EDGE_MATTE_OPTIONS: EdgeMatteOptions = {
  whiteThreshold: 215,
  dilatePx: 1,
  despill: true,
  protectGlow: true,
};

export function uid(prefix = 'frame'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('無法載入圖片檔案，請確認格式是否為 PNG / JPG / WebP。'));
    img.src = src;
  });
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('檔案讀取失敗'));
    reader.readAsDataURL(file);
  });
}

export function getBackgroundCss(bg: ExportBackground): string {
  if (bg === 'white') return '#FFFFFF';
  if (bg === 'green') return '#00FF00';
  if (bg === 'magenta') return '#FF00FF';
  return 'transparent';
}

/**
 * 3x3 morphological dilation on a binary mask (0 or 1).
 */
function dilateBinaryMask(
  src: Uint8Array,
  width: number,
  height: number,
  iterations: number
): Uint8Array {
  let cur = src;
  const iters = Math.max(0, Math.min(4, Math.round(iterations)));
  for (let step = 0; step < iters; step++) {
    const next = new Uint8Array(cur.length);
    for (let y = 0; y < height; y++) {
      const yMin = y > 0 ? y - 1 : 0;
      const yMax = y < height - 1 ? y + 1 : height - 1;
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        if (cur[rowOff + x]) {
          next[rowOff + x] = 1;
          continue;
        }
        const xMin = x > 0 ? x - 1 : 0;
        const xMax = x < width - 1 ? x + 1 : width - 1;
        let hit = 0;
        for (let ny = yMin; ny <= yMax && !hit; ny++) {
          const nRow = ny * width;
          for (let nx = xMin; nx <= xMax; nx++) {
            if (cur[nRow + nx]) {
              hit = 1;
              break;
            }
          }
        }
        next[rowOff + x] = hit;
      }
    }
    cur = next;
  }
  return cur;
}

/**
 * Edge-connected flood fill matting for white/bright backgrounds.
 * Preserves interior green clothing and dark-outlined character details by ONLY
 * touching pixels connected to the 4 outer borders, then applying optional 1-2px
 * edge dilation and boundary-only despill.
 */
export function applyEdgeFloodMatte(
  imageData: ImageData,
  outputMode: 'transparent' | 'greenscreen',
  options?: Partial<EdgeMatteOptions>
): ImageData {
  const opts: EdgeMatteOptions = { ...DEFAULT_EDGE_MATTE_OPTIONS, ...options };
  const { width, height, data } = imageData;
  const total = width * height;
  const out = new Uint8ClampedArray(data);
  const threshold = Math.max(120, Math.min(252, Math.round(opts.whiteThreshold)));
  const maxChroma = opts.protectGlow ? 34 : 255;

  // Step 1: Build bright/white background candidate mask
  const cand = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    const idx = p * 4;
    const a = data[idx + 3];
    if (a < 15) {
      cand[p] = 1;
      continue;
    }
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    if (gray > threshold) {
      if (!opts.protectGlow) {
        cand[p] = 1;
      } else {
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        if (maxC - minC <= maxChroma) {
          cand[p] = 1;
        }
      }
    }
  }

  // Step 2: 4-edge BFS Flood Fill so interior whites & green clothing stay 100% intact
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (x: number, y: number) => {
    const p = y * width + x;
    if (isBg[p] || !cand[p]) return;
    isBg[p] = 1;
    queue[tail++] = p;
  };

  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) enqueue(x - 1, y);
    if (x < width - 1) enqueue(x + 1, y);
    if (y > 0) enqueue(x, y - 1);
    if (y < height - 1) enqueue(x, y + 1);
  }

  // Step 3: Morphological dilation (1~2px) to trim anti-aliased white halo without crossing black outlines
  const bgDilated =
    opts.dilatePx > 0 ? dilateBinaryMask(isBg, width, height, opts.dilatePx) : isBg;

  // Step 4: Fill background with either transparent alpha or pure bright green screen (#00FF00)
  if (outputMode === 'greenscreen') {
    for (let p = 0; p < total; p++) {
      if (bgDilated[p]) {
        const idx = p * 4;
        out[idx] = 0;
        out[idx + 1] = 255;
        out[idx + 2] = 0;
        out[idx + 3] = 255;
      }
    }
  } else {
    for (let p = 0; p < total; p++) {
      if (bgDilated[p]) {
        const idx = p * 4;
        out[idx + 3] = 0;
      }
    }
  }

  // Step 5: Boundary-only Despill (strictly 1-2px ring outside bgDilated, never touches interior green clothing)
  if (opts.despill) {
    const edgeOuter = dilateBinaryMask(bgDilated, width, height, 2);
    for (let p = 0; p < total; p++) {
      if (edgeOuter[p] && !bgDilated[p]) {
        const idx = p * 4;
        if (out[idx + 3] === 0) continue;
        const r = out[idx];
        const g = out[idx + 1];
        const b = out[idx + 2];
        const maxRB = r > b ? r : b;
        if (g > maxRB) {
          out[idx + 1] = maxRB;
        }
        // For transparent output, also softly feather bright residual white fringe pixels directly touching bg
        if (outputMode === 'transparent') {
          const gray = 0.299 * r + 0.587 * out[idx + 1] + 0.114 * b;
          const maxC = Math.max(r, out[idx + 1], b);
          const minC = Math.min(r, out[idx + 1], b);
          if (gray > threshold - 18 && maxC - minC <= maxChroma + 10) {
            const factor = Math.max(0.25, Math.min(1, (255 - gray) / Math.max(1, 255 - (threshold - 35))));
            out[idx + 3] = Math.round(out[idx + 3] * factor);
          }
        }
      }
    }
  }

  return new ImageData(out, width, height);
}

/**
 * Removes solid chroma background (green #00FF00, white #FFFFFF, auto edge-sampled,
 * or edge-connected white matte with green-clothing protection).
 */
export function removeBackgroundFromImageData(
  imageData: ImageData,
  mode: BgRemovalMode,
  tolerance = 42,
  edgeMatte?: Partial<EdgeMatteOptions>
): ImageData {
  if (mode === 'none') return imageData;

  if (mode === 'edge-white-transparent') {
    return applyEdgeFloodMatte(imageData, 'transparent', edgeMatte);
  }
  if (mode === 'edge-white-greenscreen') {
    return applyEdgeFloodMatte(imageData, 'greenscreen', edgeMatte);
  }

  const { width, height, data } = imageData;
  const out = new Uint8ClampedArray(data);
  const tol = Math.max(5, Math.min(180, tolerance));

  // Determine target background color
  let targetR = 0;
  let targetG = 255;
  let targetB = 0;

  if (mode === 'white') {
    targetR = 255;
    targetG = 255;
    targetB = 255;
  } else if (mode === 'green') {
    targetR = 0;
    targetG = 255;
    targetB = 0;
  } else if (mode === 'magenta') {
    targetR = 255;
    targetG = 0;
    targetB = 255;
  } else if (mode === 'auto') {
    // Sample 4 corners and pick median/most opaque corner
    const corners = [
      0,
      (width - 1) * 4,
      (height - 1) * width * 4,
      ((height - 1) * width + (width - 1)) * 4,
    ];
    let opaqueCount = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (const idx of corners) {
      if (data[idx + 3] > 20) {
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
        opaqueCount++;
      }
    }
    // Already transparent at corners
    if (opaqueCount === 0) {
      return new ImageData(out, width, height);
    }
    targetR = Math.round(sumR / opaqueCount);
    targetG = Math.round(sumG / opaqueCount);
    targetB = Math.round(sumB / opaqueCount);
  }

  const isGreenChroma =
    mode === 'green' || (mode === 'auto' && targetG > 180 && targetG - Math.max(targetR, targetB) > 65);
  const isMagentaChroma =
    mode === 'magenta' ||
    (mode === 'auto' && targetR > 180 && targetB > 180 && Math.min(targetR, targetB) - targetG > 65);

  const matchPixel = (idx: number): boolean => {
    const a = out[idx + 3];
    if (a < 15) return true;
    const r = out[idx];
    const g = out[idx + 1];
    const b = out[idx + 2];

    if (isGreenChroma) {
      // Strong green dominance test + euclidean tolerance
      const greenExcess = g - Math.max(r, b);
      const dist = Math.hypot(r - targetR, g - targetG, b - targetB);
      return dist <= tol * 1.95 || (greenExcess > Math.max(24, 90 - tol) && g > 110);
    }
    if (isMagentaChroma) {
      const magExcess = Math.min(r, b) - g;
      const dist = Math.hypot(r - targetR, g - targetG, b - targetB);
      return dist <= tol * 1.95 || (magExcess > Math.max(28, 95 - tol) && r > 125 && b > 125);
    }
    const dist = Math.hypot(r - targetR, g - targetG, b - targetB);
    return dist <= tol * 1.45;
  };

  // Flood fill from all 4 borders so we don't erase white eyes or green uniforms inside the character
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const enqueue = (x: number, y: number) => {
    const p = y * width + x;
    if (visited[p]) return;
    if (matchPixel(p * 4)) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    out[p * 4 + 3] = 0;

    if (x > 0) enqueue(x - 1, y);
    if (x < width - 1) enqueue(x + 1, y);
    if (y > 0) enqueue(x, y - 1);
    if (y < height - 1) enqueue(x, y + 1);
  }

  // Clear only pure bright #00FF00 background holes (e.g. between arms/legs) without touching dark green clothes,
  // and restrict despill strictly to pixels bordering transparent background!
  if (isGreenChroma) {
    const bgMask = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      if (out[idx + 3] === 0) {
        bgMask[i] = 1;
        continue;
      }
      const r = out[idx];
      const g = out[idx + 1];
      const b = out[idx + 2];
      const greenExcess = g - Math.max(r, b);
      // Only treat ultra-bright pure neon chroma green as enclosed background hole
      if (greenExcess > Math.max(70, 125 - tol) && g > 185) {
        out[idx + 3] = 0;
        bgMask[i] = 1;
      }
    }

    const edgeBand = dilateBinaryMask(bgMask, width, height, 2);
    for (let i = 0; i < width * height; i++) {
      if (!edgeBand[i] || bgMask[i]) continue;
      const idx = i * 4;
      if (out[idx + 3] === 0) continue;
      const r = out[idx];
      const g = out[idx + 1];
      const b = out[idx + 2];
      const maxRB = Math.max(r, b);
      if (g > maxRB + 12) {
        out[idx + 1] = Math.round(maxRB + (g - maxRB) * 0.2);
      }
    }
  }

  if (isMagentaChroma) {
    const bgMask = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      if (out[idx + 3] === 0) {
        bgMask[i] = 1;
        continue;
      }
      const r = out[idx];
      const g = out[idx + 1];
      const b = out[idx + 2];
      const magExcess = Math.min(r, b) - g;
      if (magExcess > Math.max(75, 130 - tol) && r > 185 && b > 185 && Math.abs(r - b) < 55) {
        out[idx + 3] = 0;
        bgMask[i] = 1;
      }
    }

    const edgeBand = dilateBinaryMask(bgMask, width, height, 2);
    for (let i = 0; i < width * height; i++) {
      if (!edgeBand[i] || bgMask[i]) continue;
      const idx = i * 4;
      if (out[idx + 3] === 0) continue;
      const r = out[idx];
      const g = out[idx + 1];
      const b = out[idx + 2];
      if (Math.min(r, b) - g > 20) {
        out[idx] = Math.round(g + (r - g) * 0.35);
        out[idx + 2] = Math.round(g + (b - g) * 0.35);
      }
    }
  }

  // Soft 1-pixel edge cleanup against residual fringe
  if (mode === 'white' || isGreenChroma || isMagentaChroma) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = y * width + x;
        const idx = p * 4;
        if (out[idx + 3] === 0) continue;
        const hasTransparentNeighbor =
          out[(p - 1) * 4 + 3] === 0 ||
          out[(p + 1) * 4 + 3] === 0 ||
          out[(p - width) * 4 + 3] === 0 ||
          out[(p + width) * 4 + 3] === 0;
        if (hasTransparentNeighbor) {
          const dist = Math.hypot(
            out[idx] - targetR,
            out[idx + 1] - targetG,
            out[idx + 2] - targetB
          );
          if (dist < tol * 2.1) {
            out[idx + 3] = Math.round(out[idx + 3] * Math.min(1, dist / (tol * 2.1)));
          }
        }
      }
    }
  }

  return new ImageData(out, width, height);
}

/** Find tight non-transparent bounding box on a canvas */
export function getOpaqueBounds(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  alphaThreshold = 12
): { x: number; y: number; w: number; h: number } | null {
  const { data } = ctx.getImageData(0, 0, w, h);
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

interface PixelCluster {
  componentIds: Set<number>;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  clipMinX: number;
  clipMaxX: number;
  pixels: number;
  coreMinX: number;
  coreMaxX: number;
  coreMinY: number;
  coreMaxY: number;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function computeFootAnchorX(
  data: Uint8ClampedArray,
  w: number,
  labels: Int32Array | null,
  cluster: PixelCluster | null,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  alphaThreshold = 16
): number {
  const bh = maxY - minY + 1;
  const bandTop = Math.max(minY, maxY - Math.max(3, Math.round(bh * 0.22)));
  let sumX = 0;
  let count = 0;
  for (let y = bandTop; y <= maxY; y++) {
    const rowOff = y * w;
    for (let x = minX; x <= maxX; x++) {
      const p = rowOff + x;
      if (data[p * 4 + 3] <= alphaThreshold) continue;
      if (labels && cluster) {
        if (x < cluster.clipMinX || x > cluster.clipMaxX) continue;
        if (!cluster.componentIds.has(labels[p])) continue;
      }
      sumX += x;
      count++;
    }
  }
  if (count === 0) return (minX + maxX) / 2;
  return sumX / count;
}

/**
 * Recompute tight bounding box of a cluster strictly over its owned pixels within [clipMinX, clipMaxX].
 */
function tightenClusterBounds(
  cluster: PixelCluster,
  labels: Int32Array,
  w: number,
  h: number
): PixelCluster | null {
  const x0 = Math.max(0, Math.max(cluster.minX, cluster.clipMinX));
  const x1 = Math.min(w - 1, Math.min(cluster.maxX, cluster.clipMaxX));
  const y0 = Math.max(0, cluster.minY);
  const y1 = Math.min(h - 1, cluster.maxY);

  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  let pixels = 0;

  for (let y = y0; y <= y1; y++) {
    const rowOff = y * w;
    for (let x = x0; x <= x1; x++) {
      if (cluster.componentIds.has(labels[rowOff + x])) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        pixels++;
      }
    }
  }

  if (pixels === 0 || maxX < minX || maxY < minY) return null;
  return {
    ...cluster,
    minX,
    minY,
    maxX,
    maxY,
    pixels,
    coreMinX: Math.max(minX, cluster.coreMinX),
    coreMaxX: Math.min(maxX, cluster.coreMaxX),
    coreMinY: Math.max(minY, cluster.coreMinY),
    coreMaxY: Math.min(maxY, cluster.coreMaxY),
  };
}

/**
 * Attempt to split an abnormally wide cluster (two touching characters) at its deepest vertical density valley.
 */
function splitClusterAtValley(
  cluster: PixelCluster,
  labels: Int32Array,
  w: number,
  h: number,
  medianWidth: number,
  medianHeight: number,
  depth = 0
): PixelCluster[] {
  const bw = cluster.maxX - cluster.minX + 1;
  const bh = cluster.maxY - cluster.minY + 1;
  if (depth >= 6) return [cluster];

  const isAbnormallyWide =
    (medianWidth > 0 && bw >= medianWidth * 1.72) || (medianHeight > 0 && bw >= medianHeight * 2.15);
  if (!isAbnormallyWide || bw < 24 || bh < 12) return [cluster];

  const colCounts = new Float32Array(bw);
  for (let y = cluster.minY; y <= cluster.maxY; y++) {
    const rowOff = y * w;
    for (let x = cluster.minX; x <= cluster.maxX; x++) {
      if (x < cluster.clipMinX || x > cluster.clipMaxX) continue;
      if (cluster.componentIds.has(labels[rowOff + x])) {
        colCounts[x - cluster.minX] += 1;
      }
    }
  }

  // Smooth column histogram slightly (3px window)
  const smooth = new Float32Array(bw);
  for (let i = 0; i < bw; i++) {
    const a = i > 0 ? colCounts[i - 1] : colCounts[i];
    const b = colCounts[i];
    const c = i < bw - 1 ? colCounts[i + 1] : colCounts[i];
    smooth[i] = (a + b + c) / 3;
  }

  const startIdx = Math.max(2, Math.floor(bw * 0.22));
  const endIdx = Math.min(bw - 3, Math.ceil(bw * 0.78));
  let bestIdx = -1;
  let bestVal = Infinity;

  for (let i = startIdx; i <= endIdx; i++) {
    if (smooth[i] < bestVal) {
      bestVal = smooth[i];
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return [cluster];

  let leftPeak = 0;
  for (let i = 0; i < bestIdx; i++) {
    if (smooth[i] > leftPeak) leftPeak = smooth[i];
  }
  let rightPeak = 0;
  for (let i = bestIdx + 1; i < bw; i++) {
    if (smooth[i] > rightPeak) rightPeak = smooth[i];
  }

  const minPeak = Math.min(leftPeak, rightPeak);
  // Only split when there is a genuinely deep vertical pinch (< 14% of peak height),
  // avoiding false splits on solid beams/weapons.
  if (minPeak < 6 || bestVal > minPeak * 0.14) {
    return [cluster];
  }

  const splitX = cluster.minX + bestIdx;
  const leftRaw: PixelCluster = {
    ...cluster,
    componentIds: new Set(cluster.componentIds),
    clipMaxX: Math.min(cluster.clipMaxX, splitX - 1),
  };
  const rightRaw: PixelCluster = {
    ...cluster,
    componentIds: new Set(cluster.componentIds),
    clipMinX: Math.max(cluster.clipMinX, splitX),
  };

  const left = tightenClusterBounds(leftRaw, labels, w, h);
  const right = tightenClusterBounds(rightRaw, labels, w, h);
  if (!left || !right) return [cluster];

  return [
    ...splitClusterAtValley(left, labels, w, h, medianWidth, medianHeight, depth + 1),
    ...splitClusterAtValley(right, labels, w, h, medianWidth, medianHeight, depth + 1),
  ];
}

function analyzeSmartContours(
  srcCtx: CanvasRenderingContext2D,
  w: number,
  h: number,
  settings: SliceSettings
): {
  labels: Int32Array;
  data: Uint8ClampedArray;
  orderedClusters: PixelCluster[];
  suggestedCols: number;
} {
  const { data } = srcCtx.getImageData(0, 0, w, h);
  const labels = new Int32Array(w * h);
  const queue = new Int32Array(w * h);

  interface RawComponent {
    id: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    pixels: number;
  }

  const components: RawComponent[] = [];
  let nextId = 1;
  const alphaThresh = 16;

  // 1. Strict 8-connected component labeling (keeps closely spaced characters separate)
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const start = rowOff + x;
      if (labels[start] !== 0 || data[start * 4 + 3] <= alphaThresh) continue;

      const compId = nextId++;
      let head = 0;
      let tail = 0;
      labels[start] = compId;
      queue[tail++] = start;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let pixels = 0;

      while (head < tail) {
        const p = queue[head++];
        const px = p % w;
        const py = (p - px) / w;
        pixels++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= h) continue;
          const nRow = ny * w;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = px + dx;
            if (nx < 0 || nx >= w) continue;
            const np = nRow + nx;
            if (labels[np] === 0 && data[np * 4 + 3] > alphaThresh) {
              labels[np] = compId;
              queue[tail++] = np;
            }
          }
        }
      }

      if (pixels >= 3) {
        components.push({ id: compId, minX, minY, maxX, maxY, pixels });
      }
    }
  }

  if (components.length === 0) {
    return { labels, data, orderedClusters: [], suggestedCols: 4 };
  }

  // 2. Classify Primary Sprite Bodies vs. Detached Floating VFX / Accessories
  const minBlob = Math.max(4, settings.minBlobSize);
  const maxPixels = Math.max(...components.map((c) => c.pixels));
  const majorSeeds = components.filter((c) => c.pixels >= maxPixels * 0.14);
  const refSeeds = majorSeeds.length > 0 ? majorSeeds : [components[0]];
  const medianArea = medianOf(refSeeds.map((c) => c.pixels));
  const medianH = medianOf(refSeeds.map((c) => c.maxY - c.minY + 1));
  const medianW = medianOf(refSeeds.map((c) => c.maxX - c.minX + 1));

  const primaryComps: RawComponent[] = [];
  const satelliteComps: RawComponent[] = [];

  for (const c of components) {
    const bw = c.maxX - c.minX + 1;
    const bh = c.maxY - c.minY + 1;
    const meetsSize = Math.max(bw, bh) >= minBlob;
    const isMajor =
      meetsSize &&
      (c.pixels >= Math.max(minBlob * 2, medianArea * 0.11) ||
        (bh >= Math.max(minBlob, medianH * 0.42) && c.pixels >= minBlob * 2));
    if (isMajor) {
      primaryComps.push(c);
    } else {
      satelliteComps.push(c);
    }
  }

  // Fallback if every component was small
  if (primaryComps.length === 0) {
    for (const c of components) {
      const bw = c.maxX - c.minX + 1;
      const bh = c.maxY - c.minY + 1;
      if (bw >= minBlob && bh >= minBlob && c.pixels >= minBlob * 2) {
        primaryComps.push(c);
      }
    }
  }

  if (primaryComps.length === 0) {
    return { labels, data, orderedClusters: [], suggestedCols: 4 };
  }

  // 3. Build initial primary clusters, merging only strictly nested or vertically stacked same-character parts
  primaryComps.sort((a, b) => b.pixels - a.pixels);
  const clusters: PixelCluster[] = [];

  for (const c of primaryComps) {
    const cw = c.maxX - c.minX + 1;
    const ch = c.maxY - c.minY + 1;
    let merged = false;

    for (const cl of clusters) {
      const clW = cl.maxX - cl.minX + 1;
      const clH = cl.maxY - cl.minY + 1;
      const interW = Math.max(0, Math.min(c.maxX, cl.maxX) - Math.max(c.minX, cl.minX) + 1);
      const interH = Math.max(0, Math.min(c.maxY, cl.maxY) - Math.max(c.minY, cl.minY) + 1);
      const interArea = interW * interH;
      const smallerArea = Math.min(cw * ch, clW * clH);

      const isContained = smallerArea > 0 && interArea / smallerArea >= 0.65;
      const vertGap = Math.max(0, c.minY - cl.maxY, cl.minY - c.maxY);
      const mergedH = Math.max(c.maxY, cl.maxY) - Math.min(c.minY, cl.minY) + 1;
      const isStackedBodyPart =
        interW >= Math.min(cw, clW) * 0.45 &&
        vertGap <= Math.max(4, medianH * 0.06) &&
        mergedH <= medianH * 1.35;

      if (isContained || isStackedBodyPart) {
        cl.componentIds.add(c.id);
        cl.minX = Math.min(cl.minX, c.minX);
        cl.minY = Math.min(cl.minY, c.minY);
        cl.maxX = Math.max(cl.maxX, c.maxX);
        cl.maxY = Math.max(cl.maxY, c.maxY);
        cl.coreMinX = Math.min(cl.coreMinX, c.minX);
        cl.coreMaxX = Math.max(cl.coreMaxX, c.maxX);
        cl.coreMinY = Math.min(cl.coreMinY, c.minY);
        cl.coreMaxY = Math.max(cl.coreMaxY, c.maxY);
        cl.pixels += c.pixels;
        merged = true;
        break;
      }
    }

    if (!merged) {
      clusters.push({
        componentIds: new Set([c.id]),
        minX: c.minX,
        minY: c.minY,
        maxX: c.maxX,
        maxY: c.maxY,
        clipMinX: 0,
        clipMaxX: w - 1,
        pixels: c.pixels,
        coreMinX: c.minX,
        coreMaxX: c.maxX,
        coreMinY: c.minY,
        coreMaxY: c.maxY,
      });
    }
  }

  // 4. Voronoi Satellite Absorption (floating hearts, sparkles, detached particles -> nearest character)
  const mergeRatio = Math.max(0.02, Math.min(0.55, settings.mergeRatio ?? 0.24));
  const maxAbsorbDist = Math.max(10, Math.round(medianH * mergeRatio));
  let remainingSatellites = [...satelliteComps];

  for (let pass = 0; pass < 2; pass++) {
    const nextRemaining: RawComponent[] = [];
    for (const s of remainingSatellites) {
      let bestCluster: PixelCluster | null = null;
      let bestDist = Infinity;

      for (const cl of clusters) {
        const dx = Math.max(0, s.minX - cl.maxX, cl.minX - s.maxX);
        const dy = Math.max(0, s.minY - cl.maxY, cl.minY - s.maxY);
        // Slightly bias vertical separation so particles stay in their own row
        const dist = Math.hypot(dx, dy * 1.25);
        if (dist < bestDist) {
          bestDist = dist;
          bestCluster = cl;
        }
      }

      if (bestCluster && bestDist <= maxAbsorbDist) {
        bestCluster.componentIds.add(s.id);
        bestCluster.minX = Math.min(bestCluster.minX, s.minX);
        bestCluster.minY = Math.min(bestCluster.minY, s.minY);
        bestCluster.maxX = Math.max(bestCluster.maxX, s.maxX);
        bestCluster.maxY = Math.max(bestCluster.maxY, s.maxY);
        bestCluster.pixels += s.pixels;
      } else {
        nextRemaining.push(s);
      }
    }
    remainingSatellites = nextRemaining;
  }

  // Promote standalone large-enough unabsorbed components (e.g. small isolated smoke puffs / wisps)
  const stillTinySatellites: RawComponent[] = [];
  for (const s of remainingSatellites) {
    const bw = s.maxX - s.minX + 1;
    const bh = s.maxY - s.minY + 1;
    if (bw >= minBlob && bh >= minBlob && s.pixels >= minBlob * 2) {
      clusters.push({
        componentIds: new Set([s.id]),
        minX: s.minX,
        minY: s.minY,
        maxX: s.maxX,
        maxY: s.maxY,
        clipMinX: 0,
        clipMaxX: w - 1,
        pixels: s.pixels,
        coreMinX: s.minX,
        coreMaxX: s.maxX,
        coreMinY: s.minY,
        coreMaxY: s.maxY,
      });
    } else if (s.pixels >= 6) {
      stillTinySatellites.push(s);
    }
  }

  // Post-promotion absorption pass: attach tiny sparkles/dots to newly promoted small frames (e.g. fading smoke + sparkles)
  for (const s of stillTinySatellites) {
    let bestCluster: PixelCluster | null = null;
    let bestDist = Infinity;
    for (const cl of clusters) {
      const dx = Math.max(0, s.minX - cl.maxX, cl.minX - s.maxX);
      const dy = Math.max(0, s.minY - cl.maxY, cl.minY - s.maxY);
      const dist = Math.hypot(dx, dy * 1.25);
      if (dist < bestDist) {
        bestDist = dist;
        bestCluster = cl;
      }
    }
    if (bestCluster && bestDist <= maxAbsorbDist) {
      bestCluster.componentIds.add(s.id);
      bestCluster.minX = Math.min(bestCluster.minX, s.minX);
      bestCluster.minY = Math.min(bestCluster.minY, s.minY);
      bestCluster.maxX = Math.max(bestCluster.maxX, s.maxX);
      bestCluster.maxY = Math.max(bestCluster.maxY, s.maxY);
      bestCluster.pixels += s.pixels;
    }
  }

  // 5. Optional Anti-Touching Vertical Valley Split
  let refinedClusters = clusters;
  if (settings.splitTouching !== false && clusters.length > 0) {
    const clusterMedW =
      clusters.length >= 2 ? medianOf(clusters.map((c) => c.maxX - c.minX + 1)) : medianW;
    const splitOut: PixelCluster[] = [];
    for (const cl of clusters) {
      splitOut.push(...splitClusterAtValley(cl, labels, w, h, clusterMedW, medianH));
    }
    refinedClusters = splitOut;
  }

  // 5b. Target Frame Count Consolidation / Balancing (when user specifies exact desired frame count)
  const targetCount =
    settings.targetFrameCount && settings.targetFrameCount >= 1
      ? Math.round(settings.targetFrameCount)
      : 0;

  if (targetCount > 0 && refinedClusters.length > 0) {
    // Estimate reference single-frame bounding box from the larger clusters
    const byAreaDesc = [...refinedClusters].sort((a, b) => b.pixels - a.pixels);
    const sampleCount = Math.min(
      byAreaDesc.length,
      Math.max(1, Math.min(targetCount, Math.ceil(byAreaDesc.length * 0.55)))
    );
    const refPool = byAreaDesc.slice(0, sampleCount);
    const refW = Math.max(medianW, medianOf(refPool.map((c) => c.maxX - c.minX + 1)));
    const refH = Math.max(medianH, medianOf(refPool.map((c) => c.maxY - c.minY + 1)));

    // Case A: Over-segmented (e.g. scattered smoke puffs / sparkles cut into 16 pieces instead of 10)
    // Greedily merge the closest pair that stays within natural single-frame bounds.
    while (refinedClusters.length > targetCount) {
      let bestI = 0;
      let bestJ = 1;
      let bestCost = Infinity;

      for (let i = 0; i < refinedClusters.length; i++) {
        const a = refinedClusters[i];
        const cxA = (a.minX + a.maxX) / 2;
        const cyA = (a.minY + a.maxY) / 2;

        for (let j = i + 1; j < refinedClusters.length; j++) {
          const b = refinedClusters[j];
          const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
          const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
          const gapDist = Math.hypot(dx, dy * 1.45);

          const cxB = (b.minX + b.maxX) / 2;
          const cyB = (b.minY + b.maxY) / 2;
          const centerDist = Math.hypot(cxA - cxB, (cyA - cyB) * 1.45);

          const mergedW = Math.max(a.maxX, b.maxX) - Math.min(a.minX, b.minX) + 1;
          const mergedH = Math.max(a.maxY, b.maxY) - Math.min(a.minY, b.minY) + 1;
          const wOverflow = Math.max(0, mergedW - refW * 1.18);
          const hOverflow = Math.max(0, mergedH - refH * 1.18);
          const sizePenalty = wOverflow * 3.5 + hOverflow * 5.0;

          const cost = gapDist + centerDist * 0.16 + sizePenalty;
          if (cost < bestCost) {
            bestCost = cost;
            bestI = i;
            bestJ = j;
          }
        }
      }

      const target = refinedClusters[bestI];
      const donor = refinedClusters[bestJ];
      donor.componentIds.forEach((cid) => target.componentIds.add(cid));
      target.minX = Math.min(target.minX, donor.minX);
      target.minY = Math.min(target.minY, donor.minY);
      target.maxX = Math.max(target.maxX, donor.maxX);
      target.maxY = Math.max(target.maxY, donor.maxY);
      target.clipMinX = Math.min(target.clipMinX, donor.clipMinX);
      target.clipMaxX = Math.max(target.clipMaxX, donor.clipMaxX);
      target.coreMinX = Math.min(target.coreMinX, donor.coreMinX);
      target.coreMaxX = Math.max(target.coreMaxX, donor.coreMaxX);
      target.coreMinY = Math.min(target.coreMinY, donor.coreMinY);
      target.coreMaxY = Math.max(target.coreMaxY, donor.coreMaxY);
      target.pixels += donor.pixels;
      refinedClusters.splice(bestJ, 1);
    }

    // Case B: Under-segmented (fewer clusters than targetCount due to lightly touching sprites)
    let splitAttempts = 0;
    while (refinedClusters.length < targetCount && splitAttempts < 8) {
      splitAttempts++;
      let widestIdx = -1;
      let widestW = 0;
      for (let i = 0; i < refinedClusters.length; i++) {
        const bw = refinedClusters[i].maxX - refinedClusters[i].minX + 1;
        if (bw > widestW) {
          widestW = bw;
          widestIdx = i;
        }
      }
      if (widestIdx < 0 || widestW < Math.max(28, refW * 1.35)) break;

      const cl = refinedClusters[widestIdx];
      const bw = cl.maxX - cl.minX + 1;
      const colCounts = new Float32Array(bw);
      for (let y = cl.minY; y <= cl.maxY; y++) {
        const rowOff = y * w;
        for (let x = cl.minX; x <= cl.maxX; x++) {
          if (x < cl.clipMinX || x > cl.clipMaxX) continue;
          if (cl.componentIds.has(labels[rowOff + x])) {
            colCounts[x - cl.minX] += 1;
          }
        }
      }
      const startIdx = Math.max(2, Math.floor(bw * 0.2));
      const endIdx = Math.min(bw - 3, Math.ceil(bw * 0.8));
      let bestCol = -1;
      let minVal = Infinity;
      for (let i = startIdx; i <= endIdx; i++) {
        if (colCounts[i] < minVal) {
          minVal = colCounts[i];
          bestCol = i;
        }
      }
      if (bestCol < 0) break;

      let leftPeak = 0;
      for (let i = 0; i < bestCol; i++) if (colCounts[i] > leftPeak) leftPeak = colCounts[i];
      let rightPeak = 0;
      for (let i = bestCol + 1; i < bw; i++) if (colCounts[i] > rightPeak) rightPeak = colCounts[i];
      const minPeak = Math.min(leftPeak, rightPeak);
      if (minPeak < 6 || minVal > minPeak * 0.42) break;

      const splitX = cl.minX + bestCol;
      const left = tightenClusterBounds(
        { ...cl, componentIds: new Set(cl.componentIds), clipMaxX: Math.min(cl.clipMaxX, splitX - 1) },
        labels,
        w,
        h
      );
      const right = tightenClusterBounds(
        { ...cl, componentIds: new Set(cl.componentIds), clipMinX: Math.max(cl.clipMinX, splitX) },
        labels,
        w,
        h
      );
      if (!left || !right) break;
      refinedClusters.splice(widestIdx, 1, left, right);
    }
  }

  // 6. Natural Reading-Order Row Clustering (Top-to-Bottom, Left-to-Right)
  const avgH =
    refinedClusters.reduce((acc, b) => acc + (b.maxY - b.minY + 1), 0) / refinedClusters.length;
  const rowThreshold = Math.max(16, avgH * 0.52);

  refinedClusters.sort((a, b) => (a.minY + a.maxY) / 2 - (b.minY + b.maxY) / 2);
  const rowsCluster: PixelCluster[][] = [];
  for (const cl of refinedClusters) {
    const centerY = (cl.coreMinY + cl.coreMaxY) / 2;
    const targetRow = rowsCluster.find((row) => {
      const rowCenterY =
        row.reduce((acc, item) => acc + (item.coreMinY + item.coreMaxY) / 2, 0) / row.length;
      return Math.abs(centerY - rowCenterY) <= rowThreshold;
    });
    if (targetRow) {
      targetRow.push(cl);
    } else {
      rowsCluster.push([cl]);
    }
  }

  rowsCluster.sort((rowA, rowB) => {
    const yA = rowA.reduce((acc, item) => acc + (item.minY + item.maxY) / 2, 0) / rowA.length;
    const yB = rowB.reduce((acc, item) => acc + (item.minY + item.maxY) / 2, 0) / rowB.length;
    return yA - yB;
  });

  const orderedClusters: PixelCluster[] = [];
  for (const row of rowsCluster) {
    row.sort((a, b) => (a.coreMinX + a.coreMaxX) / 2 - (b.coreMinX + b.coreMaxX) / 2);
    orderedClusters.push(...row);
  }

  const maxRowLen = Math.max(1, ...rowsCluster.map((r) => r.length));
  const suggestedCols = Math.min(maxRowLen, orderedClusters.length);

  return { labels, data, orderedClusters, suggestedCols };
}

/**
 * Computes smart-detected contour bounding boxes on a Sprite Sheet for live overlay preview.
 */
export async function detectSmartSpriteBoxes(
  sourceDataUrl: string,
  settings: SliceSettings
): Promise<{ width: number; height: number; boxes: DetectedSliceBox[] }> {
  const img = await loadImage(sourceDataUrl);
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0);

  if (settings.bgRemoval !== 'none') {
    const raw = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    const cleaned = removeBackgroundFromImageData(raw, settings.bgRemoval, settings.tolerance);
    srcCtx.putImageData(cleaned, 0, 0);
  }

  const { labels, data, orderedClusters } = analyzeSmartContours(
    srcCtx,
    srcCanvas.width,
    srcCanvas.height,
    settings
  );

  const boxes: DetectedSliceBox[] = orderedClusters.map((cl) => {
    const footX = computeFootAnchorX(
      data,
      srcCanvas.width,
      labels,
      cl,
      cl.minX,
      cl.minY,
      cl.maxX,
      cl.maxY
    );
    return {
      x: cl.minX,
      y: cl.minY,
      w: cl.maxX - cl.minX + 1,
      h: cl.maxY - cl.minY + 1,
      anchorX: footX,
      anchorY: cl.maxY,
    };
  });

  return { width: srcCanvas.width, height: srcCanvas.height, boxes };
}

/**
 * Slices a source Sprite Sheet image using either Smart Non-Uniform Contour Slicing + Centering Calibration
 * or Uniform Grid Slicing (with optional per-cell centering calibration).
 */
export async function sliceSpriteSheet(
  sourceDataUrl: string,
  settings: SliceSettings,
  padding = 0
): Promise<{
  frames: SpriteFrame[];
  cellWidth: number;
  cellHeight: number;
  columns: number;
  detectedBoxes: DetectedSliceBox[];
  sourceWidth: number;
  sourceHeight: number;
}> {
  const img = await loadImage(sourceDataUrl);
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0);

  if (settings.bgRemoval !== 'none') {
    const raw = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    const cleaned = removeBackgroundFromImageData(raw, settings.bgRemoval, settings.tolerance);
    srcCtx.putImageData(cleaned, 0, 0);
  }

  const alignMode: SliceAlignMode =
    settings.alignMode ?? (settings.mode === 'auto' ? 'foot-anchor' : 'none');

  if (settings.mode === 'grid') {
    const cols = Math.max(1, settings.cols);
    const rows = Math.max(1, settings.rows);
    const margin = Math.max(0, settings.margin);
    const spacing = Math.max(0, settings.spacing);

    const usableW = Math.max(1, srcCanvas.width - margin * 2 - spacing * (cols - 1));
    const usableH = Math.max(1, srcCanvas.height - margin * 2 - spacing * (rows - 1));
    const cellW = Math.max(8, Math.floor(usableW / cols));
    const cellH = Math.max(8, Math.floor(usableH / rows));

    const frames: SpriteFrame[] = [];
    const detectedBoxes: DetectedSliceBox[] = [];
    let idx = 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const sx = margin + c * (cellW + spacing);
        const sy = margin + r * (cellH + spacing);

        const rawCell = document.createElement('canvas');
        rawCell.width = cellW;
        rawCell.height = cellH;
        const rawCtx = rawCell.getContext('2d', { willReadFrequently: true })!;
        rawCtx.drawImage(srcCanvas, sx, sy, cellW, cellH, 0, 0, cellW, cellH);

        const bounds = getOpaqueBounds(rawCtx, cellW, cellH, 10);
        if (!bounds) continue;

        let finalCanvas = rawCell;
        if (alignMode !== 'none') {
          const calibrated = document.createElement('canvas');
          calibrated.width = cellW;
          calibrated.height = cellH;
          const calCtx = calibrated.getContext('2d')!;
          const bottomPad = Math.max(2, Math.round(cellH * 0.04));

          let dx = Math.round((cellW - bounds.w) / 2);
          let dy =
            alignMode === 'center'
              ? Math.round((cellH - bounds.h) / 2)
              : Math.max(0, cellH - bounds.h - bottomPad);

          if (alignMode === 'foot-anchor') {
            const rawData = rawCtx.getImageData(0, 0, cellW, cellH).data;
            const footX = computeFootAnchorX(
              rawData,
              cellW,
              null,
              null,
              bounds.x,
              bounds.y,
              bounds.x + bounds.w - 1,
              bounds.y + bounds.h - 1
            );
            const relFootX = footX - bounds.x;
            dx = Math.round(cellW / 2 - relFootX);
            // Keep safely inside cell bounds without clipping
            dx = Math.max(0, Math.min(cellW - bounds.w, dx));
          }

          calCtx.drawImage(
            rawCell,
            bounds.x,
            bounds.y,
            bounds.w,
            bounds.h,
            dx,
            dy,
            bounds.w,
            bounds.h
          );
          finalCanvas = calibrated;
        }

        detectedBoxes.push({
          x: sx,
          y: sy,
          w: cellW,
          h: cellH,
          anchorX: sx + cellW / 2,
          anchorY: sy + cellH,
        });

        const colIdx = idx % cols;
        const rowIdx = Math.floor(idx / cols);
        frames.push({
          id: uid('f'),
          name: `frame_${String(idx + 1).padStart(3, '0')}`,
          dataUrl: finalCanvas.toDataURL('image/png'),
          naturalWidth: cellW,
          naturalHeight: cellH,
          sheetX: padding + colIdx * (cellW + padding),
          sheetY: padding + rowIdx * (cellH + padding),
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          flipX: false,
          flipY: false,
          visible: true,
        });
        idx++;
      }
    }

    return {
      frames,
      cellWidth: cellW,
      cellHeight: cellH,
      columns: cols,
      detectedBoxes,
      sourceWidth: srcCanvas.width,
      sourceHeight: srcCanvas.height,
    };
  }

  // SMART NON-UNIFORM CONTOUR SLICING + PIXEL-ISOLATED CENTERING CALIBRATION
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const { labels, data, orderedClusters, suggestedCols } = analyzeSmartContours(
    srcCtx,
    w,
    h,
    settings
  );

  if (orderedClusters.length === 0) {
    return {
      frames: [],
      cellWidth: 128,
      cellHeight: 128,
      columns: 4,
      detectedBoxes: [],
      sourceWidth: w,
      sourceHeight: h,
    };
  }

  // Compute foot anchor & dimensions for each detected sprite cluster
  const clusterMetrics = orderedClusters.map((cl) => {
    const bw = cl.maxX - cl.minX + 1;
    const bh = cl.maxY - cl.minY + 1;
    const footX = computeFootAnchorX(data, w, labels, cl, cl.minX, cl.minY, cl.maxX, cl.maxY);
    const relFootX = footX - cl.minX;
    return { cl, bw, bh, footX, relFootX };
  });

  const maxW = Math.max(...clusterMetrics.map((m) => m.bw));
  const maxH = Math.max(...clusterMetrics.map((m) => m.bh));
  const pad = Math.max(4, Math.round(Math.max(maxW, maxH) * 0.03));

  let cellW = Math.max(16, Math.ceil((maxW + pad * 2) / 2) * 2);
  const cellH = Math.max(16, Math.ceil((maxH + pad * 2) / 2) * 2);
  let sharedAnchorX = cellW / 2;

  if (alignMode === 'foot-anchor') {
    const maxLeft = Math.max(...clusterMetrics.map((m) => m.relFootX));
    const maxRight = Math.max(...clusterMetrics.map((m) => m.bw - m.relFootX));
    const symHalf = Math.max(maxLeft, maxRight);
    const tightSpan = maxLeft + maxRight;

    // Prefer exact center-symmetric cell when asymmetry is moderate (keeps flipX perfectly centered)
    if (symHalf * 2 <= tightSpan * 1.4) {
      cellW = Math.max(16, Math.ceil((symHalf * 2 + pad * 2) / 2) * 2);
      sharedAnchorX = cellW / 2;
    } else {
      cellW = Math.max(16, Math.ceil((tightSpan + pad * 2) / 2) * 2);
      sharedAnchorX = pad + maxLeft;
    }
  }

  const detectedBoxes: DetectedSliceBox[] = [];

  const frames: SpriteFrame[] = clusterMetrics.map((m, index) => {
    const { cl, bw, bh, footX, relFootX } = m;
    detectedBoxes.push({
      x: cl.minX,
      y: cl.minY,
      w: bw,
      h: bh,
      anchorX: footX,
      anchorY: cl.maxY,
    });

    let dx = Math.round((cellW - bw) / 2);
    let dy = Math.round(cellH - bh - pad);

    if (alignMode === 'center') {
      dy = Math.round((cellH - bh) / 2);
    } else if (alignMode === 'foot-anchor') {
      dx = Math.round(sharedAnchorX - relFootX);
      dx = Math.max(0, Math.min(cellW - bw, dx));
      dy = Math.max(0, Math.round(cellH - bh - pad));
    } else {
      // bottom-center
      dx = Math.round((cellW - bw) / 2);
      dy = Math.max(0, Math.round(cellH - bh - pad));
    }

    // Pixel-isolated copy: copy ONLY pixels belonging to this cluster so neighboring characters never bleed in!
    const cellCanvas = document.createElement('canvas');
    cellCanvas.width = cellW;
    cellCanvas.height = cellH;
    const cCtx = cellCanvas.getContext('2d')!;
    const outImg = cCtx.createImageData(cellW, cellH);
    const out = outImg.data;

    for (let sy = cl.minY; sy <= cl.maxY; sy++) {
      const ty = dy + (sy - cl.minY);
      if (ty < 0 || ty >= cellH) continue;
      const srcRowOff = sy * w;
      const dstRowOff = ty * cellW;
      for (let sx = cl.minX; sx <= cl.maxX; sx++) {
        if (sx < cl.clipMinX || sx > cl.clipMaxX) continue;
        const sp = srcRowOff + sx;
        if (!cl.componentIds.has(labels[sp])) continue;
        const tx = dx + (sx - cl.minX);
        if (tx < 0 || tx >= cellW) continue;
        const sIdx = sp * 4;
        const dIdx = (dstRowOff + tx) * 4;
        out[dIdx] = data[sIdx];
        out[dIdx + 1] = data[sIdx + 1];
        out[dIdx + 2] = data[sIdx + 2];
        out[dIdx + 3] = data[sIdx + 3];
      }
    }
    cCtx.putImageData(outImg, 0, 0);

    const col = index % suggestedCols;
    const row = Math.floor(index / suggestedCols);

    return {
      id: uid('f'),
      name: `frame_${String(index + 1).padStart(3, '0')}`,
      dataUrl: cellCanvas.toDataURL('image/png'),
      naturalWidth: cellW,
      naturalHeight: cellH,
      sheetX: padding + col * (cellW + padding),
      sheetY: padding + row * (cellH + padding),
      offsetX: 0,
      offsetY: 0,
      scale: 1,
      flipX: false,
      flipY: false,
      visible: true,
    };
  });

  return {
    frames,
    cellWidth: cellW,
    cellHeight: cellH,
    columns: suggestedCols,
    detectedBoxes,
    sourceWidth: w,
    sourceHeight: h,
  };
}

/**
 * Recalibrate & center all existing frames inside uniform cell dimensions without re-uploading a source sheet.
 */
export async function recenterFrames(
  frames: SpriteFrame[],
  cellW: number,
  cellH: number,
  alignMode: SliceAlignMode = 'foot-anchor'
): Promise<SpriteFrame[]> {
  if (frames.length === 0 || alignMode === 'none') return frames;

  const analyzed = await Promise.all(
    frames.map(async (f) => {
      const img = await loadImage(f.dataUrl);
      const c = document.createElement('canvas');
      c.width = f.naturalWidth;
      c.height = f.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const bounds = getOpaqueBounds(ctx, c.width, c.height, 12);
      if (!bounds) {
        return { frame: f, canvas: c, bounds: null, relFootX: f.naturalWidth / 2 };
      }
      const rawData = ctx.getImageData(0, 0, c.width, c.height).data;
      const footX = computeFootAnchorX(
        rawData,
        c.width,
        null,
        null,
        bounds.x,
        bounds.y,
        bounds.x + bounds.w - 1,
        bounds.y + bounds.h - 1
      );
      return { frame: f, canvas: c, bounds, relFootX: footX - bounds.x };
    })
  );

  const bottomPad = Math.max(4, Math.round(cellH * 0.04));

  return analyzed.map(({ frame, canvas, bounds, relFootX }) => {
    if (!bounds) return { ...frame, offsetX: 0, offsetY: 0 };

    const out = document.createElement('canvas');
    out.width = cellW;
    out.height = cellH;
    const oCtx = out.getContext('2d')!;

    let dx = Math.round((cellW - bounds.w) / 2);
    let dy =
      alignMode === 'center'
        ? Math.round((cellH - bounds.h) / 2)
        : Math.max(0, cellH - bounds.h - bottomPad);

    if (alignMode === 'foot-anchor') {
      dx = Math.round(cellW / 2 - relFootX);
      dx = Math.max(0, Math.min(cellW - bounds.w, dx));
    }

    oCtx.drawImage(
      canvas,
      bounds.x,
      bounds.y,
      bounds.w,
      bounds.h,
      dx,
      dy,
      bounds.w,
      bounds.h
    );

    return {
      ...frame,
      dataUrl: out.toDataURL('image/png'),
      naturalWidth: cellW,
      naturalHeight: cellH,
      offsetX: 0,
      offsetY: 0,
    };
  });
}

/**
 * Clean & normalize an AI-generated single intermediate frame into the exact cell size,
 * preserving feet baseline & matching reference character height.
 */
export async function normalizeAiFrameToCell(
  dataUrl: string,
  cellW: number,
  cellH: number,
  bgMode: BgRemovalMode = 'green',
  tolerance = 46,
  refHeightRatio = 0.78
): Promise<string> {
  const img = await loadImage(dataUrl);
  const tmp = document.createElement('canvas');
  tmp.width = img.naturalWidth;
  tmp.height = img.naturalHeight;
  const tCtx = tmp.getContext('2d', { willReadFrequently: true })!;
  tCtx.drawImage(img, 0, 0);

  const raw = tCtx.getImageData(0, 0, tmp.width, tmp.height);
  const cleaned = removeBackgroundFromImageData(raw, bgMode, tolerance);
  tCtx.putImageData(cleaned, 0, 0);

  const bounds = getOpaqueBounds(tCtx, tmp.width, tmp.height, 15);
  const out = document.createElement('canvas');
  out.width = cellW;
  out.height = cellH;
  const oCtx = out.getContext('2d')!;
  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';

  if (!bounds) {
    oCtx.drawImage(tmp, 0, 0, cellW, cellH);
    return out.toDataURL('image/png');
  }

  const targetH = Math.max(16, cellH * Math.min(0.92, Math.max(0.45, refHeightRatio)));
  const scale = Math.min((cellW * 0.92) / bounds.w, targetH / bounds.h);
  const drawW = bounds.w * scale;
  const drawH = bounds.h * scale;
  const dx = Math.round((cellW - drawW) / 2);
  const dy = Math.round(cellH - drawH - Math.max(2, cellH * 0.06));

  oCtx.drawImage(tmp, bounds.x, bounds.y, bounds.w, bounds.h, dx, dy, drawW, drawH);
  return out.toDataURL('image/png');
}

/**
 * Render a single SpriteFrame onto a solid background (green or white) so Gemini AI
 * receives clean, unambiguous keyframes for visual in-betweening.
 */
export async function renderFrameForAiInput(
  frame: SpriteFrame,
  cellW: number,
  cellH: number,
  bgHex: '#00FF00' | '#FFFFFF' = '#00FF00'
): Promise<string> {
  const img = await loadImage(frame.dataUrl);
  const size = Math.max(256, cellW, cellH);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, size, size);

  const fitScale = Math.min(size / cellW, size / cellH);
  ctx.save();
  ctx.translate(size / 2 + frame.offsetX * fitScale, size / 2 + frame.offsetY * fitScale);
  ctx.scale((frame.flipX ? -1 : 1) * frame.scale * fitScale, (frame.flipY ? -1 : 1) * frame.scale * fitScale);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, -frame.naturalWidth / 2, -frame.naturalHeight / 2);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

/**
 * Ultra-fast block-based optical-flow motion interpolation on the client.
 * Computes local block displacement vectors from Frame A -> Frame B, then performs
 * bidirectional motion-compensated warping + cross-dissolve at normalized time t in (0, 1).
 */
export async function synthesizeOpticalFlowFrame(
  frameA: SpriteFrame,
  frameB: SpriteFrame,
  t: number,
  cellW: number,
  cellH: number
): Promise<string> {
  const [imgA, imgB] = await Promise.all([loadImage(frameA.dataUrl), loadImage(frameB.dataUrl)]);

  const cA = document.createElement('canvas');
  const cB = document.createElement('canvas');
  cA.width = cB.width = cellW;
  cA.height = cB.height = cellH;
  const ctxA = cA.getContext('2d', { willReadFrequently: true })!;
  const ctxB = cB.getContext('2d', { willReadFrequently: true })!;

  const drawF = (ctx: CanvasRenderingContext2D, img: HTMLImageElement, f: SpriteFrame) => {
    ctx.save();
    ctx.translate(cellW / 2 + f.offsetX, cellH / 2 + f.offsetY);
    ctx.scale((f.flipX ? -1 : 1) * f.scale, (f.flipY ? -1 : 1) * f.scale);
    ctx.drawImage(img, -f.naturalWidth / 2, -f.naturalHeight / 2);
    ctx.restore();
  };

  drawF(ctxA, imgA, frameA);
  drawF(ctxB, imgB, frameB);

  const dataA = ctxA.getImageData(0, 0, cellW, cellH).data;
  const dataB = ctxB.getImageData(0, 0, cellW, cellH).data;

  // Coarse block matching for motion field
  const blockSize = Math.max(4, Math.round(Math.min(cellW, cellH) / 16));
  const searchRadius = Math.max(4, Math.round(blockSize * 1.5));
  const gridCols = Math.ceil(cellW / blockSize);
  const gridRows = Math.ceil(cellH / blockSize);
  const vxField = new Float32Array(gridCols * gridRows);
  const vyField = new Float32Array(gridCols * gridRows);

  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const bx = gx * blockSize;
      const by = gy * blockSize;

      // Skip transparent blocks
      let alphaSum = 0;
      for (let py = by; py < Math.min(cellH, by + blockSize); py += 2) {
        for (let px = bx; px < Math.min(cellW, bx + blockSize); px += 2) {
          alphaSum += dataA[(py * cellW + px) * 4 + 3];
        }
      }
      if (alphaSum < 40) continue;

      let bestDx = 0;
      let bestDy = 0;
      let bestSad = Infinity;

      for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
        for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
          let sad = 0;
          for (let py = 0; py < blockSize; py += 2) {
            const ay = by + py;
            const by2 = ay + dy;
            if (ay >= cellH || by2 < 0 || by2 >= cellH) {
              sad += 300;
              continue;
            }
            for (let px = 0; px < blockSize; px += 2) {
              const ax = bx + px;
              const bx2 = ax + dx;
              if (ax >= cellW || bx2 < 0 || bx2 >= cellW) {
                sad += 300;
                continue;
              }
              const iA = (ay * cellW + ax) * 4;
              const iB = (by2 * cellW + bx2) * 4;
              sad +=
                Math.abs(dataA[iA] - dataB[iB]) +
                Math.abs(dataA[iA + 1] - dataB[iB + 1]) +
                Math.abs(dataA[iA + 2] - dataB[iB + 2]) +
                Math.abs(dataA[iA + 3] - dataB[iB + 3]) * 1.4;
            }
          }
          // Slight preference for smaller motion when tied
          sad += (Math.abs(dx) + Math.abs(dy)) * 1.5;
          if (sad < bestSad) {
            bestSad = sad;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      vxField[gy * gridCols + gx] = bestDx;
      vyField[gy * gridCols + gx] = bestDy;
    }
  }

  // Smooth the motion field (3x3 box filter) to avoid blocky seams
  const smoothVx = new Float32Array(vxField.length);
  const smoothVy = new Float32Array(vyField.length);
  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = gx + ox;
          const ny = gy + oy;
          if (nx >= 0 && nx < gridCols && ny >= 0 && ny < gridRows) {
            sx += vxField[ny * gridCols + nx];
            sy += vyField[ny * gridCols + nx];
            count++;
          }
        }
      }
      smoothVx[gy * gridCols + gx] = sx / count;
      smoothVy[gy * gridCols + gx] = sy / count;
    }
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cellW;
  outCanvas.height = cellH;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(cellW, cellH);
  const out = outImg.data;

  const sampleBilinear = (src: Uint8ClampedArray, fx: number, fy: number): [number, number, number, number] => {
    if (fx < 0 || fy < 0 || fx >= cellW - 1 || fy >= cellH - 1) return [0, 0, 0, 0];
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const dx = fx - x0;
    const dy = fy - y0;
    const i00 = (y0 * cellW + x0) * 4;
    const i10 = (y0 * cellW + x0 + 1) * 4;
    const i01 = ((y0 + 1) * cellW + x0) * 4;
    const i11 = ((y0 + 1) * cellW + x0 + 1) * 4;

    const w00 = (1 - dx) * (1 - dy);
    const w10 = dx * (1 - dy);
    const w01 = (1 - dx) * dy;
    const w11 = dx * dy;

    const a = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
    if (a < 1) return [0, 0, 0, 0];
    const r =
      (src[i00] * src[i00 + 3] * w00 +
        src[i10] * src[i10 + 3] * w10 +
        src[i01] * src[i01 + 3] * w01 +
        src[i11] * src[i11 + 3] * w11) /
      a;
    const g =
      (src[i00 + 1] * src[i00 + 3] * w00 +
        src[i10 + 1] * src[i10 + 3] * w10 +
        src[i01 + 1] * src[i01 + 3] * w01 +
        src[i11 + 1] * src[i11 + 3] * w11) /
      a;
    const b =
      (src[i00 + 2] * src[i00 + 3] * w00 +
        src[i10 + 2] * src[i10 + 3] * w10 +
        src[i01 + 2] * src[i01 + 3] * w01 +
        src[i11 + 2] * src[i11 + 3] * w11) /
      a;
    return [r, g, b, a];
  };

  for (let y = 0; y < cellH; y++) {
    const gy = Math.min(gridRows - 1, Math.floor(y / blockSize));
    for (let x = 0; x < cellW; x++) {
      const gx = Math.min(gridCols - 1, Math.floor(x / blockSize));
      const vx = smoothVx[gy * gridCols + gx];
      const vy = smoothVy[gy * gridCols + gx];

      const [rA, gA, bA, aA] = sampleBilinear(dataA, x - vx * t, y - vy * t);
      const [rB, gB, bB, aB] = sampleBilinear(dataB, x + vx * (1 - t), y + vy * (1 - t));

      const wA = (1 - t) * aA;
      const wB = t * aB;
      const alphaOut = (1 - t) * aA + t * aB;

      const idx = (y * cellW + x) * 4;
      if (alphaOut > 12) {
        const denom = Math.max(1, wA + wB);
        out[idx] = Math.round((rA * wA + rB * wB) / denom);
        out[idx + 1] = Math.round((gA * wA + gB * wB) / denom);
        out[idx + 2] = Math.round((bA * wA + bB * wB) / denom);
        // Keep alpha crisp so game sprites don't become overly ghostly
        out[idx + 3] = alphaOut > 120 ? Math.min(255, Math.round(alphaOut * 1.15)) : Math.round(alphaOut);
      } else {
        out[idx + 3] = 0;
      }
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas.toDataURL('image/png');
}

/**
 * Re-layout all frames into a neat uniform grid on the Sprite Sheet canvas.
 */
export function autoPackFramesGrid(
  frames: SpriteFrame[],
  cellW: number,
  cellH: number,
  columns: number,
  padding: number
): SpriteFrame[] {
  const safeCols = Math.max(1, columns);
  return frames.map((frame, index) => {
    const col = index % safeCols;
    const row = Math.floor(index / safeCols);
    return {
      ...frame,
      sheetX: padding + col * (cellW + padding),
      sheetY: padding + row * (cellH + padding),
    };
  });
}

/**
 * Compute total sheet canvas dimensions from all frames' positions + cell size.
 */
export function computeSheetBounds(
  frames: SpriteFrame[],
  config: SheetConfig
): { width: number; height: number } {
  if (frames.length === 0) {
    return {
      width: Math.max(256, config.cellWidth * 4 + config.padding * 5),
      height: Math.max(256, config.cellHeight * 2 + config.padding * 3),
    };
  }
  let maxX = 0;
  let maxY = 0;
  for (const f of frames) {
    if (!f.visible) continue;
    maxX = Math.max(maxX, f.sheetX + config.cellWidth + config.padding);
    maxY = Math.max(maxY, f.sheetY + config.cellHeight + config.padding);
  }
  return {
    width: Math.max(config.cellWidth + config.padding * 2, Math.ceil(maxX)),
    height: Math.max(config.cellHeight + config.padding * 2, Math.ceil(maxY)),
  };
}

/**
 * Renders the final high-precision Sprite Sheet PNG Canvas applying all frame positions,
 * offsets, scales, flips, globalScale, smoothing, and chosen output background (transparent / #FFFFFF / #00FF00).
 */
export async function renderExportSheetCanvas(
  frames: SpriteFrame[],
  config: SheetConfig,
  particleConfig?: ParticleLayerConfig
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const visibleFrames = frames.filter((f) => f.visible);
  const bounds = computeSheetBounds(visibleFrames, config);
  const gs = Math.max(0.1, config.globalScale);

  const outW = Math.max(1, Math.round(bounds.width * gs));
  const outH = Math.max(1, Math.round(bounds.height * gs));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;

  if (config.background === 'white') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
  } else if (config.background === 'green') {
    ctx.fillStyle = '#00FF00';
    ctx.fillRect(0, 0, outW, outH);
  } else {
    ctx.clearRect(0, 0, outW, outH);
  }

  ctx.imageSmoothingEnabled = config.smoothing === 'smooth';
  if (config.smoothing === 'smooth') {
    ctx.imageSmoothingQuality = 'high';
  }

  const images = await Promise.all(visibleFrames.map((f) => loadImage(f.dataUrl)));
  const hasParticles = Boolean(particleConfig && particleConfig.type !== 'none');
  const isPixelated = config.smoothing === 'pixelated';

  visibleFrames.forEach((frame, i) => {
    const img = images[i];
    const cellX = Math.round(frame.sheetX * gs);
    const cellY = Math.round(frame.sheetY * gs);
    const cellW = Math.max(1, Math.round((frame.sheetX + config.cellWidth) * gs) - cellX);
    const cellH = Math.max(1, Math.round((frame.sheetY + config.cellHeight) * gs) - cellY);
    const drawFx = hasParticles && particleConfig && !frame.particleDisabled;

    ctx.save();
    ctx.beginPath();
    ctx.rect(cellX, cellY, cellW, cellH);
    ctx.clip();

    if (drawFx && particleConfig.behindSprite) {
      drawParticleLayer(
        ctx,
        cellX,
        cellY,
        cellW,
        cellH,
        i,
        visibleFrames.length,
        particleConfig,
        isPixelated
      );
    }

    ctx.save();
    const cx = cellX + cellW / 2 + frame.offsetX * gs;
    const cy = cellY + cellH / 2 + frame.offsetY * gs;
    ctx.translate(cx, cy);
    ctx.scale((frame.flipX ? -1 : 1) * frame.scale * gs, (frame.flipY ? -1 : 1) * frame.scale * gs);
    ctx.drawImage(img, -frame.naturalWidth / 2, -frame.naturalHeight / 2);
    ctx.restore();

    if (drawFx && !particleConfig.behindSprite) {
      drawParticleLayer(
        ctx,
        cellX,
        cellY,
        cellW,
        cellH,
        i,
        visibleFrames.length,
        particleConfig,
        isPixelated
      );
    }

    ctx.restore();
  });

  return { canvas, width: outW, height: outH };
}

/**
 * Generates game-engine-ready JSON metadata matching the exact exported PNG coordinates.
 */
export function buildExportJson(
  frames: SpriteFrame[],
  config: SheetConfig,
  format: ExportFormat,
  fps: number
): string {
  const visibleFrames = frames.filter((f) => f.visible);
  const bounds = computeSheetBounds(visibleFrames, config);
  const gs = Math.max(0.1, config.globalScale);
  const sheetW = Math.max(1, Math.round(bounds.width * gs));
  const sheetH = Math.max(1, Math.round(bounds.height * gs));
  const cellW = Math.max(1, Math.round(config.cellWidth * gs));
  const cellH = Math.max(1, Math.round(config.cellHeight * gs));
  const safeName = (config.projectName || 'spritesheet').replace(/\s+/g, '_');
  const imageFileName = `${safeName}.png`;

  if (format === 'phaser3') {
    const framesHash: Record<string, unknown> = {};
    visibleFrames.forEach((f, i) => {
      const key = `${f.name || `frame_${String(i + 1).padStart(3, '0')}`}.png`;
      framesHash[key] = {
        frame: {
          x: Math.round(f.sheetX * gs),
          y: Math.round(f.sheetY * gs),
          w: cellW,
          h: cellH,
        },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: cellW, h: cellH },
        sourceSize: { w: cellW, h: cellH },
        pivot: { x: 0.5, y: 1.0 },
      };
    });

    return JSON.stringify(
      {
        frames: framesHash,
        animations: {
          [safeName]: visibleFrames.map(
            (f, i) => `${f.name || `frame_${String(i + 1).padStart(3, '0')}`}.png`
          ),
        },
        meta: {
          app: 'SpriteForge Studio',
          version: '1.0',
          image: imageFileName,
          format: 'RGBA8888',
          size: { w: sheetW, h: sheetH },
          scale: String(gs),
          fps,
          background: config.background,
        },
      },
      null,
      2
    );
  }

  if (format === 'texturepacker-array') {
    return JSON.stringify(
      {
        frames: visibleFrames.map((f, i) => ({
          filename: `${f.name || `frame_${String(i + 1).padStart(3, '0')}`}.png`,
          frame: {
            x: Math.round(f.sheetX * gs),
            y: Math.round(f.sheetY * gs),
            w: cellW,
            h: cellH,
          },
          rotated: false,
          trimmed: false,
          spriteSourceSize: { x: 0, y: 0, w: cellW, h: cellH },
          sourceSize: { w: cellW, h: cellH },
          duration: Math.round(1000 / Math.max(1, fps)),
        })),
        meta: {
          app: 'SpriteForge Studio',
          version: '1.0',
          image: imageFileName,
          format: 'RGBA8888',
          size: { w: sheetW, h: sheetH },
          scale: String(gs),
        },
      },
      null,
      2
    );
  }

  if (format === 'unity') {
    return JSON.stringify(
      {
        texture: imageFileName,
        textureWidth: sheetW,
        textureHeight: sheetH,
        pixelsPerUnit: 100,
        frameRate: fps,
        sprites: visibleFrames.map((f, i) => {
          const x = Math.round(f.sheetX * gs);
          const yTop = Math.round(f.sheetY * gs);
          // Unity texture coordinates start from bottom-left
          const yUnity = Math.max(0, sheetH - yTop - cellH);
          return {
            name: `${safeName}_${i}`,
            rect: { x, y: yUnity, width: cellW, height: cellH },
            alignment: 'BottomCenter',
            pivot: { x: 0.5, y: 0.0 },
            border: { x: 0, y: 0, z: 0, w: 0 },
          };
        }),
      },
      null,
      2
    );
  }

  if (format === 'godot') {
    return JSON.stringify(
      {
        resource_type: 'SpriteFrames',
        atlas_texture: imageFileName,
        atlas_size: { width: sheetW, height: sheetH },
        animations: [
          {
            name: safeName,
            fps,
            loop: true,
            frames: visibleFrames.map((f, i) => ({
              index: i,
              name: f.name,
              region: {
                x: Math.round(f.sheetX * gs),
                y: Math.round(f.sheetY * gs),
                w: cellW,
                h: cellH,
              },
              duration: 1.0,
            })),
          },
        ],
      },
      null,
      2
    );
  }

  // Generic Web / CSS / Game Engine JSON
  return JSON.stringify(
    {
      name: safeName,
      image: imageFileName,
      sheetWidth: sheetW,
      sheetHeight: sheetH,
      cellWidth: cellW,
      cellHeight: cellH,
      frameCount: visibleFrames.length,
      fps,
      background:
        config.background === 'green'
          ? '#00FF00'
          : config.background === 'white'
            ? '#FFFFFF'
            : 'transparent',
      frames: visibleFrames.map((f, index) => ({
        index,
        name: f.name,
        x: Math.round(f.sheetX * gs),
        y: Math.round(f.sheetY * gs),
        w: cellW,
        h: cellH,
        offsetX: Math.round(f.offsetX * gs),
        offsetY: Math.round(f.offsetY * gs),
        scale: f.scale,
      })),
    },
    null,
    2
  );
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadPng(
  frames: SpriteFrame[],
  config: SheetConfig,
  particleConfig?: ParticleLayerConfig
): Promise<void> {
  const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG 匯出失敗');
  const safeName = (config.projectName || 'spritesheet').replace(/\s+/g, '_');
  triggerDownload(blob, `${safeName}.png`);
}

export function downloadJson(
  frames: SpriteFrame[],
  config: SheetConfig,
  format: ExportFormat,
  fps: number
): void {
  const jsonText = buildExportJson(frames, config, format, fps);
  const safeName = (config.projectName || 'spritesheet').replace(/\s+/g, '_');
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  triggerDownload(blob, `${safeName}_${format}.json`);
}

export async function downloadZipBundle(
  frames: SpriteFrame[],
  config: SheetConfig,
  format: ExportFormat,
  fps: number,
  includeIndividualFrames = false,
  particleConfig?: ParticleLayerConfig,
  htmlPlayerBuilder?: (pngDataUrl: string) => string
): Promise<void> {
  const zip = new JSZip();
  const safeName = (config.projectName || 'spritesheet').replace(/\s+/g, '_');

  const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
  const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!pngBlob) throw new Error('無法建立 PNG 檔案');

  const jsonText = buildExportJson(frames, config, format, fps);
  zip.file(`${safeName}.png`, pngBlob);
  zip.file(`${safeName}.json`, jsonText);

  if (htmlPlayerBuilder) {
    const pngDataUrl = canvas.toDataURL('image/png');
    zip.file(`${safeName}_player.html`, htmlPlayerBuilder(pngDataUrl));
  }

  if (includeIndividualFrames) {
    const folder = zip.folder('frames');
    const visible = frames.filter((f) => f.visible);
    visible.forEach((f, idx) => {
      const base64 = f.dataUrl.split(',')[1];
      if (base64 && folder) {
        folder.file(`${f.name || `frame_${String(idx + 1).padStart(3, '0')}`}.png`, base64, {
          base64: true,
        });
      }
    });
  }

  const content = await zip.generateAsync({ type: 'blob' });
  triggerDownload(content, `${safeName}_bundle.zip`);
}
