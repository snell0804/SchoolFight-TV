import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('伺服器尚未設定 GEMINI_API_KEY，請於 Settings > Secrets 面板確認金鑰。');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: 'image/png', data: dataUrl };
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'API 金鑰權限不足或無效，請於 AI Studio 的 Settings > Secrets 面板確認已設定有效的付費版金鑰。',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: '目前 API 配額已達上限 (429)，請稍後再試或於 Settings > Secrets 確認已連結啟用計費的 API 金鑰。',
    };
  }
  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 500, message: raw };
  }
  return {
    status: 500,
    message: `AI 生成失敗：${raw}`,
  };
}

function pickAspectRatio(cols: number, rows: number): '1:1' | '4:3' | '3:4' | '16:9' {
  const ratio = cols / rows;
  if (ratio >= 1.65) return '16:9';
  if (ratio >= 1.2) return '4:3';
  if (ratio <= 0.8) return '3:4';
  return '1:1';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  async function buildStandaloneStudioHtml(): Promise<string> {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    const assetsDir = path.join(distDir, 'assets');

    if (!fs.existsSync(indexHtmlPath)) {
      const { build } = await import('vite');
      await build({ root: __dirname, logLevel: 'silent' });
    }

    if (!fs.existsSync(indexHtmlPath)) {
      throw new Error('找不到已編譯的前端檔案，請稍後再試。');
    }

    let html = fs.readFileSync(indexHtmlPath, 'utf-8');

    // Remove modulepreload links pointing to local /assets/
    html = html.replace(/<link[^>]+rel=["']modulepreload["'][^>]*>\s*/gi, '');

    // Inline local stylesheet links regardless of attribute order
    html = html.replace(/<link\b[^>]*>/gi, (tag: string) => {
      if (!/\brel=["']stylesheet["']/i.test(tag)) return tag;
      const hrefMatch = /\bhref=["'](?:\.?\/)?assets\/([^"']+)["']/i.exec(tag);
      if (!hrefMatch) return tag;
      const safeFile = path.basename(hrefMatch[1]);
      const fullPath = path.join(assetsDir, safeFile);
      if (!fs.existsSync(fullPath)) return '';
      const css = fs.readFileSync(fullPath, 'utf-8').replace(/<\/style/gi, '<\\/style');
      return `<style>\n${css}\n</style>`;
    });

    // Inline local module script tags (<script ... src="/assets/..."></script>)
    html = html.replace(
      /<script\b[^>]*src=["'](?:\.?\/)?assets\/([^"']+)["'][^>]*><\/script>/gi,
      (_match, fileName: string) => {
        const safeFile = path.basename(fileName);
        const fullPath = path.join(assetsDir, safeFile);
        if (!fs.existsSync(fullPath)) return '';
        const js = fs.readFileSync(fullPath, 'utf-8').replace(/<\/script/gi, '<\\/script');
        return `<script type="module">\n${js}\n</script>`;
      }
    );

    return html;
  }

  // 0. Export Standalone Single-File HTML of the SpriteForge Studio Frontend
  app.get('/api/export/studio-html', async (_req, res) => {
    try {
      const html = await buildStandaloneStudioHtml();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SpriteForge_Studio_Offline.html"');
      res.send(html);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? `單檔 HTML 打包失敗：${err.message}` : '單檔 HTML 打包失敗',
      });
    }
  });

  // 1. AI Sprite Sheet Generation (supports optional Character Concept Art / Turnaround Sheet reference)
  app.post('/api/ai/generate-spritesheet', async (req, res) => {
    try {
      const {
        prompt = '',
        referenceImage,
        style = 'pixel',
        cols = 4,
        rows = 2,
        bgMode = 'green',
        quality = 'standard',
        viewAngle = 'side',
      } = req.body ?? {};

      const safeCols = Math.max(1, Math.min(8, Number(cols) || 4));
      const safeRows = Math.max(1, Math.min(8, Number(rows) || 2));
      const totalFrames = safeCols * safeRows;

      const ai = createGeminiClient();
      const model =
        quality === 'pro' ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';

      const styleDirectiveMap: Record<string, string> = {
        faithful:
          'Match the exact art style, line weight, shading, colors, and proportions of the uploaded reference character sheet.',
        pixel:
          'Crisp 2D game pixel art sprite style, clean dark outlines, readable silhouette, zero anti-aliasing halo on edges.',
        cel: '2D hand-drawn Japanese anime / cel-shaded game sprite style, sharp clean linework, flat vibrant shading, no painterly blur.',
        vector:
          'Clean modern 2D vector indie game art style, crisp bold shapes, consistent proportions, smooth flat colors.',
      };
      const styleDirective = styleDirectiveMap[style] || styleDirectiveMap.faithful;

      const bgDirective =
        bgMode === 'white'
          ? 'PURE SOLID FLAT WHITE (#FFFFFF) background everywhere with zero shadows, zero floor lines, zero gradients, and zero vignette.'
          : 'PURE SOLID FLAT CHROMA-KEY BRIGHT GREEN (#00FF00) background everywhere with zero shadows, zero floor lines, zero gradients, and zero vignette. Do NOT use bright neon green on the character.';

      const angleDirectiveMap: Record<string, string> = {
        side: 'Side-scrolling 2D platformer profile view facing right.',
        three_quarter: '2.5D top-down / 3/4 RPG action view.',
        front: 'Front-facing 2D game view.',
      };
      const angleDirective = angleDirectiveMap[viewAngle] || angleDirectiveMap.side;

      const userActionText = String(prompt).trim() || 'smooth looping run cycle animation';

      const instructionLines = [
        `Create a production-ready 2D game SPRITE SHEET arranged in a strict, mathematically uniform ${safeCols} columns by ${safeRows} rows grid (${totalFrames} total frames).`,
        referenceImage
          ? 'CRITICAL REFERENCE ADHERENCE: Use the attached character concept art / turnaround reference sheet as the EXACT character design. Faithfully preserve the character face, hairstyle, outfit details, colors, accessories, proportions, and weapons across EVERY SINGLE FRAME.'
          : 'Maintain 100% consistent character design, clothing, proportions, and colors across EVERY SINGLE FRAME.',
        `Action & Animation Sequence: ${userActionText}.`,
        `Camera Perspective: ${angleDirective}`,
        `Art Style: ${styleDirective}`,
        `Layout Rules (STRICT):`,
        `- Arrange EXACTLY ${safeCols} frames horizontally per row and EXACTLY ${safeRows} rows vertically (${totalFrames} total frames), reading left-to-right, top-to-bottom as consecutive animation frames.`,
        `- Row breakdown: ${Array.from({ length: safeRows }, (_, r) => `Row ${r + 1} contains frames ${r * safeCols + 1}-${(r + 1) * safeCols}`).join('; ')}. Do NOT add extra frames or omit any frame.`,
        `- Every frame MUST occupy an equal-sized invisible cell with generous padding around the character so NO two frames ever overlap or touch.`,
        `- Keep the character feet aligned on the exact same horizontal baseline and centered horizontally inside each invisible cell, maintaining consistent character height in every frame.`,
        `- DO NOT draw grid lines, boxes, borders, dividers, frame numbers, arrows, text, watermarks, or cast ground shadows.`,
        `- Background: ${bgDirective}`,
      ];

      const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];

      if (referenceImage && typeof referenceImage === 'string') {
        const parsed = parseDataUrl(referenceImage);
        parts.push({
          inlineData: {
            mimeType: parsed.mimeType,
            data: parsed.data,
          },
        });
      }

      parts.push({ text: instructionLines.join('\n') });

      const aspectRatio = pickAspectRatio(safeCols, safeRows);
      const imageConfig: { aspectRatio: string; imageSize?: string } = { aspectRatio };
      if (model === 'gemini-nano-banana-2.1') {
        imageConfig.imageSize = '2K';
      }

      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          imageConfig,
        },
      });

      let imageDataUrl = '';
      let mimeType = 'image/png';
      let notes = '';

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data && !imageDataUrl) {
          mimeType = part.inlineData.mimeType || 'image/png';
          imageDataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
        } else if (part.text) {
          notes += part.text;
        }
      }

      if (!imageDataUrl) {
        return res.status(502).json({
          error: 'AI 未回傳圖像資料，請嘗試調整提示詞或重新生成。',
          notes,
        });
      }

      res.json({
        imageDataUrl,
        mimeType,
        modelUsed: model,
        cols: safeCols,
        rows: safeRows,
        notes: notes.trim(),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. AI Smart Frame Interpolation (In-betweening between Frame A and Frame B)
  app.post('/api/ai/interpolate-frame', async (req, res) => {
    try {
      const {
        frameA,
        frameB,
        t = 0.5,
        actionHint = '',
        bgMode = 'green',
      } = req.body ?? {};

      if (!frameA || !frameB) {
        return res.status(400).json({ error: '缺少起始幀或結束幀影像資料。' });
      }

      const ai = createGeminiClient();
      const model = 'gemini-3.1-flash-lite-image';

      const parsedA = parseDataUrl(frameA);
      const parsedB = parseDataUrl(frameB);
      const ratioPct = Math.round(Math.max(0.05, Math.min(0.95, Number(t) || 0.5)) * 100);

      const bgColorSpec =
        bgMode === 'white'
          ? 'PURE SOLID FLAT WHITE (#FFFFFF) background'
          : 'PURE SOLID FLAT CHROMA-KEY BRIGHT GREEN (#00FF00) background';

      const prompt = [
        'You are a master 2D game animator performing clean IN-BETWEENING (frame interpolation).',
        'Image 1 is the START animation frame (0%). Image 2 is the END animation frame (100%).',
        `Generate ONE SINGLE sprite frame representing the exact intermediate pose at ${ratioPct}% progress from Image 1 toward Image 2.`,
        actionHint ? `Motion context: ${actionHint}.` : '',
        'STRICT REQUIREMENTS:',
        '- Output ONLY ONE single centered character sprite (NOT a grid, NOT two characters side by side).',
        '- Preserve the exact character design, art style, pixel density/line weight, colors, proportions, and scale from Image 1 and Image 2.',
        '- Smoothly interpolate limbs, torso, clothing, hair, and weapons along a natural motion arc between Image 1 and Image 2.',
        '- Keep the exact same framing, camera angle, and foot baseline as Image 1 and Image 2.',
        `- Use a ${bgColorSpec} with zero shadows, zero text, and zero borders.`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model,
        contents: {
          parts: [
            { inlineData: { mimeType: parsedA.mimeType, data: parsedA.data } },
            { inlineData: { mimeType: parsedB.mimeType, data: parsedB.data } },
            { text: prompt },
          ],
        },
        config: {
          imageConfig: {
            aspectRatio: '1:1',
          },
        },
      });

      let imageDataUrl = '';
      let mimeType = 'image/png';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data && !imageDataUrl) {
          mimeType = part.inlineData.mimeType || 'image/png';
          imageDataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
        }
      }

      if (!imageDataUrl) {
        return res.status(502).json({ error: 'AI 補幀未回傳影像結果。' });
      }

      res.json({ imageDataUrl, mimeType });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // 3. GitHub Cloud Repository Read/Write Proxy (Default: snell0804/SchoolFight-TV)
  // =========================================================================
  const DEFAULT_GH_OWNER = 'snell0804';
  const DEFAULT_GH_REPO = 'SchoolFight-TV';
  const DEFAULT_GH_BRANCH = 'main';
  const IDENTIFIER_RE = /^[A-Za-z0-9_.-]{1,100}$/;

  function validateRepoParams(rawOwner: unknown, rawRepo: unknown, rawBranch: unknown) {
    const owner = String(rawOwner || DEFAULT_GH_OWNER).trim();
    const repo = String(rawRepo || DEFAULT_GH_REPO).trim();
    const branch = String(rawBranch || DEFAULT_GH_BRANCH).trim();

    if (!IDENTIFIER_RE.test(owner) || !IDENTIFIER_RE.test(repo) || !/^[A-Za-z0-9_./-]{1,100}$/.test(branch) || branch.includes('..')) {
      throw new Error('儲存庫名稱或分支格式無效。');
    }
    return { owner, repo, branch };
  }

  function sanitizeRepoPath(rawPath: unknown): string {
    const cleaned = String(rawPath ?? '').trim().replace(/^\/+|\/+$/g, '');
    if (!cleaned) return '';
    if (
      cleaned.includes('..') ||
      cleaned.includes('\\') ||
      cleaned.includes('\0') ||
      /[\r\n]/.test(cleaned)
    ) {
      throw new Error('檔案路徑包含不允許的字元。');
    }
    return cleaned;
  }

  function encodeRepoPath(repoPath: string): string {
    if (!repoPath) return '';
    return repoPath
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function resolveGithubToken(req: express.Request): string | null {
    const headerToken = req.header('x-github-token')?.trim();
    if (headerToken) return headerToken;
    const envToken = process.env.GITHUB_TOKEN?.trim();
    return envToken || null;
  }

  function buildGithubHeaders(token: string | null, accept = 'application/vnd.github+json'): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      'User-Agent': 'SpriteForge-Studio',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  app.get('/api/github/status', (_req, res) => {
    res.json({
      hasServerToken: Boolean(process.env.GITHUB_TOKEN?.trim()),
      defaultOwner: DEFAULT_GH_OWNER,
      defaultRepo: DEFAULT_GH_REPO,
      defaultBranch: DEFAULT_GH_BRANCH,
    });
  });

  app.post('/api/github/verify', async (req, res) => {
    try {
      const { owner, repo, branch } = validateRepoParams(
        req.body?.owner,
        req.body?.repo,
        req.body?.branch
      );
      const token = resolveGithubToken(req);

      const repoRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        { headers: buildGithubHeaders(token) }
      );
      const repoData = (await repoRes.json()) as Record<string, unknown>;
      if (!repoRes.ok) {
        return res.status(repoRes.status).json({
          error:
            repoRes.status === 401
              ? 'GitHub API Token 無效或已過期，請重新確認金鑰。'
              : repoRes.status === 404
                ? `找不到儲存庫 ${owner}/${repo}（若為私人儲存庫，請先輸入具備權限的 Token）。`
                : String(repoData.message || '無法連線至 GitHub 儲存庫。'),
        });
      }

      let login: string | null = null;
      if (token) {
        const userRes = await fetch('https://api.github.com/user', {
          headers: buildGithubHeaders(token),
        });
        if (userRes.ok) {
          const userData = (await userRes.json()) as { login?: string };
          login = userData.login ?? null;
        }
      }

      const permissions = (repoData.permissions as { push?: boolean; admin?: boolean } | undefined) ?? {};
      res.json({
        authenticated: Boolean(token && (login || permissions.push)),
        login,
        owner,
        repo,
        branch,
        isPrivate: Boolean(repoData.private),
        canPush: Boolean(permissions.push || permissions.admin),
        htmlUrl: String(repoData.html_url || `https://github.com/${owner}/${repo}`),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '連線驗證失敗',
      });
    }
  });

  app.get('/api/github/contents', async (req, res) => {
    try {
      const { owner, repo, branch } = validateRepoParams(
        req.query.owner,
        req.query.repo,
        req.query.branch
      );
      const repoPath = sanitizeRepoPath(req.query.path);
      const token = resolveGithubToken(req);

      const encodedPath = encodeRepoPath(repoPath);
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

      const ghRes = await fetch(apiUrl, { headers: buildGithubHeaders(token) });
      const data = await ghRes.json();

      if (!ghRes.ok) {
        const msg = typeof data?.message === 'string' ? data.message : '讀取儲存庫內容失敗';
        return res.status(ghRes.status).json({
          error:
            ghRes.status === 403
              ? 'GitHub API 速率受限或權限不足，建議輸入 GitHub Personal Access Token 提高配額。'
              : ghRes.status === 404
                ? `找不到路徑：/${repoPath}`
                : msg,
        });
      }

      const makeRawUrl = (p: string) =>
        `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${p}`;
      const makePagesUrl = (p: string) =>
        `https://${owner}.github.io/${repo}/${p}`;

      if (Array.isArray(data)) {
        const items = data
          .map((entry: Record<string, unknown>) => {
            const p = String(entry.path || '');
            return {
              name: String(entry.name || ''),
              path: p,
              type: String(entry.type || 'file'),
              size: Number(entry.size || 0),
              sha: String(entry.sha || ''),
              htmlUrl: String(entry.html_url || ''),
              rawUrl: makeRawUrl(p),
              pagesUrl: makePagesUrl(p),
            };
          })
          .sort((a, b) => {
            if (a.type === 'dir' && b.type !== 'dir') return -1;
            if (a.type !== 'dir' && b.type === 'dir') return 1;
            return a.name.localeCompare(b.name, undefined, { numeric: true });
          });

        return res.json({ kind: 'dir', path: repoPath, items });
      }

      const fileObj = data as Record<string, unknown>;
      const filePath = String(fileObj.path || repoPath);
      const ext = filePath.split('.').pop()?.toLowerCase() || '';
      const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
      const isText = [
        'json',
        'txt',
        'md',
        'js',
        'ts',
        'tsx',
        'jsx',
        'css',
        'html',
        'xml',
        'yaml',
        'yml',
        'csv',
        'toml',
        'ini',
        'svg',
      ].includes(ext);

      let textContent: string | null = null;
      if (isText && typeof fileObj.content === 'string' && fileObj.encoding === 'base64') {
        textContent = Buffer.from(fileObj.content.replace(/\n/g, ''), 'base64').toString('utf-8');
      }

      return res.json({
        kind: 'file',
        file: {
          name: String(fileObj.name || ''),
          path: filePath,
          size: Number(fileObj.size || 0),
          sha: String(fileObj.sha || ''),
          htmlUrl: String(fileObj.html_url || ''),
          rawUrl: makeRawUrl(filePath),
          pagesUrl: makePagesUrl(filePath),
          isImage,
          isText,
          textContent,
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '讀取檔案失敗',
      });
    }
  });

  app.get('/api/github/raw', async (req, res) => {
    try {
      const { owner, repo, branch } = validateRepoParams(
        req.query.owner,
        req.query.repo,
        req.query.branch
      );
      const repoPath = sanitizeRepoPath(req.query.path);
      if (!repoPath) {
        return res.status(400).json({ error: '缺少檔案路徑。' });
      }
      const ext = repoPath.split('.').pop()?.toLowerCase() || '';
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
      };
      const mime = mimeMap[ext];
      if (!mime) {
        return res.status(400).json({ error: '僅允許代理讀取 PNG / JPG / WebP / GIF 圖片檔。' });
      }

      const token = resolveGithubToken(req);
      const encodedPath = encodeRepoPath(repoPath);
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

      const ghRes = await fetch(apiUrl, {
        headers: buildGithubHeaders(token, 'application/vnd.github.raw'),
      });
      if (!ghRes.ok) {
        return res.status(ghRes.status).json({ error: '無法讀取雲端圖片檔案。' });
      }

      const buf = Buffer.from(await ghRes.arrayBuffer());
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '讀取圖片失敗' });
    }
  });

  app.put('/api/github/file', async (req, res) => {
    try {
      const token = resolveGithubToken(req);
      if (!token) {
        return res.status(401).json({
          error: '寫入或修改 GitHub 檔案需要提供具備 Contents 寫入權限的 GitHub Token (API Key)。',
        });
      }

      const { owner, repo, branch } = validateRepoParams(
        req.body?.owner,
        req.body?.repo,
        req.body?.branch
      );
      const repoPath = sanitizeRepoPath(req.body?.path);
      if (!repoPath) {
        return res.status(400).json({ error: '請指定有效的目標檔案路徑。' });
      }

      const message = String(req.body?.message || `Update ${repoPath} via SpriteForge Studio`).trim();
      const sha = typeof req.body?.sha === 'string' && req.body.sha.trim() ? req.body.sha.trim() : undefined;

      let contentBase64 = '';
      if (typeof req.body?.contentBase64 === 'string') {
        contentBase64 = req.body.contentBase64.replace(/^data:[^;]+;base64,/, '');
      } else if (typeof req.body?.textContent === 'string') {
        contentBase64 = Buffer.from(req.body.textContent, 'utf-8').toString('base64');
      } else {
        return res.status(400).json({ error: '缺少檔案寫入內容。' });
      }

      const encodedPath = encodeRepoPath(repoPath);
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;

      // If sha was not supplied by caller, check if file already exists to obtain current sha for seamless overwrite
      let resolvedSha = sha;
      if (!resolvedSha) {
        const checkRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, {
          headers: buildGithubHeaders(token),
        });
        if (checkRes.ok) {
          const existing = (await checkRes.json()) as { sha?: string };
          if (existing?.sha) resolvedSha = existing.sha;
        }
      }

      const payload: Record<string, string> = {
        message,
        content: contentBase64,
        branch,
      };
      if (resolvedSha) payload.sha = resolvedSha;

      const ghRes = await fetch(apiUrl, {
        method: 'PUT',
        headers: {
          ...buildGithubHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const result = (await ghRes.json()) as Record<string, unknown>;
      if (!ghRes.ok) {
        return res.status(ghRes.status).json({
          error:
            ghRes.status === 401 || ghRes.status === 403
              ? '寫入失敗：Token 權限不足（請確認 Token 具備 repo 或 Contents: Read & Write 權限）。'
              : ghRes.status === 409
                ? '檔案版本衝突（SHA 已變更），請重新整理檔案後再儲存。'
                : String(result.message || '寫入 GitHub 失敗'),
        });
      }

      const contentMeta = (result.content as { sha?: string; path?: string } | undefined) ?? {};
      const commitMeta = (result.commit as { sha?: string; html_url?: string } | undefined) ?? {};
      const finalPath = contentMeta.path || repoPath;

      res.json({
        ok: true,
        sha: contentMeta.sha || '',
        path: finalPath,
        commitSha: commitMeta.sha || '',
        commitUrl: commitMeta.html_url || '',
        rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${finalPath}`,
        pagesUrl: `https://${owner}.github.io/${repo}/${finalPath}`,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '儲存檔案至 GitHub 失敗' });
    }
  });

  app.delete('/api/github/file', async (req, res) => {
    try {
      const token = resolveGithubToken(req);
      if (!token) {
        return res.status(401).json({
          error: '刪除 GitHub 檔案需要提供具備寫入權限的 GitHub Token (API Key)。',
        });
      }

      const { owner, repo, branch } = validateRepoParams(
        req.body?.owner,
        req.body?.repo,
        req.body?.branch
      );
      const repoPath = sanitizeRepoPath(req.body?.path);
      const sha = String(req.body?.sha || '').trim();
      const message = String(req.body?.message || `Delete ${repoPath} via SpriteForge Studio`).trim();

      if (!repoPath || !sha) {
        return res.status(400).json({ error: '缺少檔案路徑或 SHA 版本識別碼。' });
      }

      const encodedPath = encodeRepoPath(repoPath);
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;
      const ghRes = await fetch(apiUrl, {
        method: 'DELETE',
        headers: {
          ...buildGithubHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message, sha, branch }),
      });
      const result = (await ghRes.json()) as Record<string, unknown>;
      if (!ghRes.ok) {
        return res.status(ghRes.status).json({
          error: String(result.message || '刪除 GitHub 檔案失敗'),
        });
      }

      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '刪除檔案失敗' });
    }
  });

  // One-Click Integration Deployment into SchoolFight-TV GitHub Pages
  app.post('/api/github/deploy-studio', async (req, res) => {
    try {
      const token = resolveGithubToken(req);
      if (!token) {
        return res.status(401).json({
          error: '整合部署至 SchoolFight-TV 需要先輸入具備寫入權限的 GitHub API Key (Token)。',
        });
      }

      const { owner, repo, branch } = validateRepoParams(
        req.body?.owner,
        req.body?.repo,
        req.body?.branch
      );
      const toolFilePath = sanitizeRepoPath(req.body?.toolFilePath || 'spriteforge.html') || 'spriteforge.html';
      if (!toolFilePath.toLowerCase().endsWith('.html')) {
        return res.status(400).json({ error: '工具網頁檔名必須以 .html 結尾（例如 spriteforge.html）。' });
      }
      const injectIntoIndex = req.body?.injectIntoIndex !== false;

      const studioHtml = await buildStandaloneStudioHtml();
      const headers = buildGithubHeaders(token);

      // 1. Upload / Update spriteforge.html in the target GitHub repo
      const encodedToolPath = encodeRepoPath(toolFilePath);
      const toolApiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedToolPath}`;
      let toolSha: string | undefined;
      const toolCheck = await fetch(`${toolApiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
      if (toolCheck.ok) {
        const existing = (await toolCheck.json()) as Record<string, unknown>;
        if (typeof existing?.sha === 'string') toolSha = existing.sha;
      }

      const toolPayload: Record<string, unknown> = {
        message: `Integrate SpriteForge Studio (${toolFilePath}) into ${repo}`,
        content: Buffer.from(studioHtml, 'utf-8').toString('base64'),
        branch,
      };
      if (toolSha) toolPayload.sha = toolSha;

      const toolPutRes = await fetch(toolApiUrl, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(toolPayload),
      });
      const toolPutJson = (await toolPutRes.json()) as Record<string, unknown>;
      if (!toolPutRes.ok) {
        return res.status(toolPutRes.status).json({
          error: String(toolPutJson.message || `上傳 ${toolFilePath} 至 GitHub 失敗`),
        });
      }

      // 2. Optionally inject toolbar button into SchoolFight-TV/index.html
      let indexUpdated = false;
      let indexAlreadyHadButton = false;

      if (injectIntoIndex) {
        const indexApiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/index.html`;
        const idxGetRes = await fetch(`${indexApiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
        if (idxGetRes.ok) {
          const idxJson = (await idxGetRes.json()) as Record<string, unknown>;
          const idxSha = typeof idxJson.sha === 'string' ? idxJson.sha : '';
          let origHtml = '';
          if (typeof idxJson.content === 'string') {
            origHtml = Buffer.from(idxJson.content.replace(/\s+/g, ''), 'base64').toString('utf-8');
          } else if (typeof idxJson.download_url === 'string') {
            const rawIdx = await fetch(idxJson.download_url, { headers });
            if (rawIdx.ok) origHtml = await rawIdx.text();
          }

          if (origHtml) {
            const btnHref = `./${toolFilePath}`;
            const btnMarkup = `<a id="btnSpriteForge" href="${btnHref}" class="btn gear-btn" style="text-decoration:none;display:inline-flex;align-items:center;" title="開啟 SpriteForge Studio 精靈表工坊：智慧切割、置中校正、洋蔥皮、粒子特效與雲端同步覆寫">✂️ 精靈表工坊</a>`;

            if (/id=["']btnSpriteForge["']/i.test(origHtml)) {
              indexAlreadyHadButton = true;
              // Update href if user chose a different filename
              const updatedHrefHtml = origHtml.replace(
                /(<a\b[^>]*id=["']btnSpriteForge["'][^>]*\bhref=["'])[^"']*(["'][^>]*>)/i,
                `$1${btnHref}$2`
              );
              if (updatedHrefHtml !== origHtml && idxSha) {
                const idxPut = await fetch(indexApiUrl, {
                  method: 'PUT',
                  headers: { ...headers, 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    message: `Update SpriteForge Studio link (${toolFilePath}) in index.html`,
                    content: Buffer.from(updatedHrefHtml, 'utf-8').toString('base64'),
                    sha: idxSha,
                    branch,
                  }),
                });
                if (idxPut.ok) indexUpdated = true;
              }
            } else {
              let nextHtml = origHtml;
              if (/(<a\b[^>]*id=["']btnAssetEditor["'][^>]*>[\s\S]*?<\/a>)/i.test(origHtml)) {
                nextHtml = origHtml.replace(
                  /(<a\b[^>]*id=["']btnAssetEditor["'][^>]*>[\s\S]*?<\/a>)/i,
                  `$1\n        ${btnMarkup}`
                );
              } else if (/(<div\b[^>]*class=["'][^"']*toolbar[^"']*["'][^>]*>)/i.test(origHtml)) {
                nextHtml = origHtml.replace(
                  /(<div\b[^>]*class=["'][^"']*toolbar[^"']*["'][^>]*>)/i,
                  `$1\n        ${btnMarkup}`
                );
              }

              if (nextHtml !== origHtml && idxSha) {
                const idxPut = await fetch(indexApiUrl, {
                  method: 'PUT',
                  headers: { ...headers, 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    message: `Add SpriteForge Studio toolbar button to SchoolFight-TV index.html`,
                    content: Buffer.from(nextHtml, 'utf-8').toString('base64'),
                    sha: idxSha,
                    branch,
                  }),
                });
                if (idxPut.ok) indexUpdated = true;
              }
            }
          }
        }
      }

      res.json({
        ok: true,
        toolPath: toolFilePath,
        toolPagesUrl: `https://${owner}.github.io/${repo}/${encodedToolPath}`,
        gamePagesUrl: `https://${owner}.github.io/${repo}/`,
        indexUpdated,
        indexAlreadyHadButton,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '部署整合至遊戲失敗',
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SpriteForge Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
