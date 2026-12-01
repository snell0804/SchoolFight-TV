import type { ExportFormat, ParticleLayerConfig, SheetConfig, SpriteFrame } from '../types/sprite';
import {
  buildExportJson,
  computeSheetBounds,
  renderExportSheetCanvas,
  triggerDownload,
} from './imageProcessing';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * Generates a 100% self-contained standalone HTML5 Sprite Sheet animation player & inspector.
 * Embeds the Sprite Sheet PNG (Base64) and frame metadata JSON so it works offline by double-clicking.
 */
export function buildExportHtml(
  frames: SpriteFrame[],
  config: SheetConfig,
  format: ExportFormat,
  fps: number,
  sheetPngDataUrl: string
): string {
  const visibleFrames = frames.filter((f) => f.visible);
  const bounds = computeSheetBounds(visibleFrames, config);
  const gs = Math.max(0.1, config.globalScale);
  const sheetW = Math.max(1, Math.round(bounds.width * gs));
  const sheetH = Math.max(1, Math.round(bounds.height * gs));
  const cellW = Math.max(1, Math.round(config.cellWidth * gs));
  const cellH = Math.max(1, Math.round(config.cellHeight * gs));
  const safeName = (config.projectName || 'spritesheet').replace(/\s+/g, '_');
  const engineJson = buildExportJson(frames, config, format, fps);

  const spritePayload = {
    name: safeName,
    format,
    sheetWidth: sheetW,
    sheetHeight: sheetH,
    cellWidth: cellW,
    cellHeight: cellH,
    fps: Math.max(1, fps),
    pixelated: config.smoothing === 'pixelated',
    background: config.background,
    frames: visibleFrames.map((f, index) => ({
      index,
      name: f.name || `frame_${String(index + 1).padStart(3, '0')}`,
      x: Math.round(f.sheetX * gs),
      y: Math.round(f.sheetY * gs),
      w: cellW,
      h: cellH,
    })),
  };

  const title = escapeHtml(`${safeName} — Sprite Sheet 互動預覽`);

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0f1115;
      --panel: #14171d;
      --border: #252b37;
      --text: #e8ecf2;
      --muted: #8d96a5;
      --accent: #2563eb;
      --accent-hover: #1d4ed8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "Segoe UI", sans-serif;
      display: flex;
      flex-direction: column;
    }
    header {
      padding: 14px 20px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .title-group h1 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      letter-spacing: 0.01em;
    }
    .title-group p {
      margin: 3px 0 0;
      font-size: 12px;
      color: var(--muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    button, select {
      background: #1b202b;
      color: var(--text);
      border: 1px solid #2e3647;
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 12px;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s;
    }
    button:hover, select:hover { background: #252c3b; }
    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
      font-weight: 500;
    }
    button.primary:hover { background: var(--accent-hover); }
    button.active {
      background: rgba(37, 99, 235, 0.22);
      border-color: #3b82f6;
      color: #dbeafe;
    }
    main {
      flex: 1;
      max-width: 1120px;
      width: 100%;
      margin: 0 auto;
      padding: 20px;
      display: grid;
      grid-template-columns: 1fr;
      gap: 16px;
    }
    .stage-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .toolbar {
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: #11141a;
    }
    .group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .label {
      font-size: 12px;
      color: var(--muted);
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    .viewport {
      min-height: 360px;
      padding: 24px;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: auto;
    }
    .bg-checker {
      background-color: #161a22;
      background-image:
        linear-gradient(45deg, #212632 25%, transparent 25%),
        linear-gradient(-45deg, #212632 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #212632 75%),
        linear-gradient(-45deg, transparent 75%, #212632 75%);
      background-size: 16px 16px;
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    }
    .bg-dark { background: #0b0d11; }
    .bg-white { background: #ffffff; }
    .bg-green { background: #00ff00; }
    canvas {
      display: block;
      max-width: 100%;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
    }
    .pixelated { image-rendering: pixelated; }
    .frame-strip {
      padding: 12px 14px;
      border-top: 1px solid var(--border);
      background: #101319;
      display: flex;
      align-items: center;
      gap: 6px;
      overflow-x: auto;
    }
    .frame-btn {
      padding: 5px 10px;
      font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: nowrap;
      flex-shrink: 0;
    }
    input[type="range"] {
      accent-color: #3b82f6;
      cursor: pointer;
    }
    details {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    summary {
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      color: #d2d8e2;
      user-select: none;
    }
    pre {
      margin: 12px 0 0;
      padding: 12px;
      max-height: 280px;
      overflow: auto;
      background: #0b0d11;
      border: 1px solid var(--border);
      border-radius: 6px;
      font-size: 11px;
      line-height: 1.5;
      color: #b8c4d8;
    }
  </style>
</head>
<body>
  <header>
    <div class="title-group">
      <h1>${escapeHtml(safeName)}</h1>
      <p>${sheetW} × ${sheetH} px · 單幀 ${cellW} × ${cellH} px · 共 ${visibleFrames.length} 幀 · 預設 ${Math.max(1, fps)} FPS</p>
    </div>
    <div class="actions">
      <button type="button" id="btnDlPng">下載內嵌 PNG</button>
      <button type="button" id="btnDlJson">下載內嵌 JSON</button>
    </div>
  </header>

  <main>
    <section class="stage-card">
      <div class="toolbar">
        <div class="group">
          <button type="button" id="btnPlay" class="primary">暫停 (Space)</button>
          <button type="button" id="btnPrev">上一幀</button>
          <button type="button" id="btnNext">下一幀</button>
          <span id="frameIndicator" class="mono label">Frame 1 / ${Math.max(1, visibleFrames.length)}</span>
        </div>

        <div class="group">
          <label class="label mono">FPS: <strong id="fpsValue">${Math.max(1, fps)}</strong></label>
          <input type="range" id="fpsRange" min="1" max="60" value="${Math.max(1, Math.min(60, fps))}" />
          <select id="zoomSelect" title="縮放倍率">
            <option value="1">1x</option>
            <option value="2" selected>2x</option>
            <option value="3">3x</option>
            <option value="4">4x</option>
          </select>
          <button type="button" id="btnPingPong">循環：單向</button>
          <select id="bgSelect" title="預覽背景">
            <option value="bg-checker">透明棋盤</option>
            <option value="bg-dark">深色背景</option>
            <option value="bg-white">純白 #FFFFFF</option>
            <option value="bg-green">綠幕 #00FF00</option>
          </select>
          <button type="button" id="btnViewMode">檢視完整圖集</button>
        </div>
      </div>

      <div id="viewport" class="viewport bg-checker">
        <canvas id="stage" class="${config.smoothing === 'pixelated' ? 'pixelated' : ''}"></canvas>
      </div>

      <div id="frameStrip" class="frame-strip"></div>
    </section>

    <details>
      <summary>檢視內嵌遊戲引擎 JSON 資料 (${escapeHtml(format)})</summary>
      <pre id="jsonCode" class="mono"></pre>
    </details>
  </main>

  <script>
    const SHEET_DATA_URL = ${safeJsonForScript(sheetPngDataUrl)};
    const SPRITE = ${safeJsonForScript(spritePayload)};
    const ENGINE_JSON_TEXT = ${safeJsonForScript(engineJson)};

    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    const viewport = document.getElementById('viewport');
    const frameIndicator = document.getElementById('frameIndicator');
    const frameStrip = document.getElementById('frameStrip');
    const btnPlay = document.getElementById('btnPlay');
    const btnPrev = document.getElementById('btnPrev');
    const btnNext = document.getElementById('btnNext');
    const btnPingPong = document.getElementById('btnPingPong');
    const btnViewMode = document.getElementById('btnViewMode');
    const fpsRange = document.getElementById('fpsRange');
    const fpsValue = document.getElementById('fpsValue');
    const zoomSelect = document.getElementById('zoomSelect');
    const bgSelect = document.getElementById('bgSelect');
    document.getElementById('jsonCode').textContent = ENGINE_JSON_TEXT;

    let playing = true;
    let pingPong = false;
    let dir = 1;
    let showAtlas = false;
    let currentFrame = 0;
    let currentFps = SPRITE.fps || 12;
    let zoom = 2;
    let lastTime = 0;
    let acc = 0;

    const img = new Image();
    img.src = SHEET_DATA_URL;

    function buildStrip() {
      frameStrip.innerHTML = '';
      SPRITE.frames.forEach((f, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'frame-btn' + (idx === currentFrame ? ' active' : '');
        b.textContent = '#' + (idx + 1);
        b.title = f.name;
        b.addEventListener('click', () => {
          currentFrame = idx;
          playing = false;
          syncButtons();
          render();
        });
        frameStrip.appendChild(b);
      });
    }

    function syncButtons() {
      btnPlay.textContent = playing ? '暫停 (Space)' : '播放 (Space)';
      btnPingPong.textContent = pingPong ? '循環：來回' : '循環：單向';
      btnViewMode.textContent = showAtlas ? '切換回動畫播放' : '檢視完整圖集';
      frameIndicator.textContent = 'Frame ' + (currentFrame + 1) + ' / ' + Math.max(1, SPRITE.frames.length);
      const btns = frameStrip.querySelectorAll('.frame-btn');
      btns.forEach((el, i) => el.classList.toggle('active', i === currentFrame));
    }

    function render() {
      if (!img.complete || img.naturalWidth === 0 || SPRITE.frames.length === 0) return;
      if (showAtlas) {
        canvas.width = SPRITE.sheetWidth;
        canvas.height = SPRITE.sheetHeight;
        canvas.style.width = Math.min(SPRITE.sheetWidth, 960) + 'px';
        canvas.style.height = 'auto';
        ctx.imageSmoothingEnabled = !SPRITE.pixelated;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const f = SPRITE.frames[currentFrame];
        if (f) {
          ctx.strokeStyle = '#3b82f6';
          ctx.lineWidth = Math.max(2, Math.round(SPRITE.sheetWidth / 320));
          ctx.strokeRect(f.x, f.y, f.w, f.h);
        }
        return;
      }

      const f = SPRITE.frames[currentFrame] || SPRITE.frames[0];
      canvas.width = f.w;
      canvas.height = f.h;
      canvas.style.width = (f.w * zoom) + 'px';
      canvas.style.height = (f.h * zoom) + 'px';
      ctx.imageSmoothingEnabled = !SPRITE.pixelated;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
    }

    function stepFrame(delta) {
      const total = SPRITE.frames.length;
      if (total <= 1) return;
      if (pingPong && delta === 1) {
        let next = currentFrame + dir;
        if (next >= total) { dir = -1; next = total - 2; }
        else if (next < 0) { dir = 1; next = 1; }
        currentFrame = Math.max(0, Math.min(total - 1, next));
      } else {
        currentFrame = (currentFrame + delta + total) % total;
      }
      syncButtons();
      render();
    }

    function loop(ts) {
      if (!lastTime) lastTime = ts;
      const dt = ts - lastTime;
      lastTime = ts;
      if (playing && SPRITE.frames.length > 1) {
        acc += dt;
        const interval = 1000 / Math.max(1, currentFps);
        if (acc >= interval) {
          acc %= interval;
          stepFrame(1);
        }
      }
      requestAnimationFrame(loop);
    }

    btnPlay.addEventListener('click', () => { playing = !playing; syncButtons(); });
    btnPrev.addEventListener('click', () => { playing = false; stepFrame(-1); });
    btnNext.addEventListener('click', () => { playing = false; stepFrame(1); });
    btnPingPong.addEventListener('click', () => { pingPong = !pingPong; dir = 1; syncButtons(); });
    btnViewMode.addEventListener('click', () => { showAtlas = !showAtlas; syncButtons(); render(); });
    fpsRange.addEventListener('input', (e) => {
      currentFps = Number(e.target.value) || 12;
      fpsValue.textContent = String(currentFps);
    });
    zoomSelect.addEventListener('change', (e) => {
      zoom = Number(e.target.value) || 2;
      render();
    });
    bgSelect.addEventListener('change', (e) => {
      viewport.className = 'viewport ' + e.target.value;
    });

    document.getElementById('btnDlPng').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = SHEET_DATA_URL;
      a.download = SPRITE.name + '.png';
      a.click();
    });
    document.getElementById('btnDlJson').addEventListener('click', () => {
      const blob = new Blob([ENGINE_JSON_TEXT], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = SPRITE.name + '_' + SPRITE.format + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); playing = !playing; syncButtons(); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); playing = false; stepFrame(-1); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); playing = false; stepFrame(1); }
    });

    img.onload = () => {
      buildStrip();
      syncButtons();
      render();
      requestAnimationFrame(loop);
    };
  </script>
</body>
</html>
`;
}

export async function downloadHtml(
  frames: SpriteFrame[],
  config: SheetConfig,
  format: ExportFormat,
  fps: number,
  particleConfig?: ParticleLayerConfig
): Promise<void> {
  const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
  const pngDataUrl = canvas.toDataURL('image/png');
  const htmlText = buildExportHtml(frames, config, format, fps, pngDataUrl);
  const safeName = (config.projectName || 'spritesheet').replace(/\s+/g, '_');
  const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
  triggerDownload(blob, `${safeName}_player.html`);
}
