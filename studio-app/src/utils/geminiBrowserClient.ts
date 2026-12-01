import { GoogleGenAI } from '@google/genai';
import { hasExpressBackend } from './githubClient';

const GEMINI_KEY_STORAGE = 'schoolfight_gemini_api_key_v1';

export function loadStoredGeminiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveStoredGeminiKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = key.trim();
    if (clean) {
      localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch {
    // ignore storage quota errors
  }
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: 'image/png', data: dataUrl };
}

function pickAspectRatio(cols: number, rows: number): '1:1' | '4:3' | '3:4' | '16:9' {
  const ratio = cols / rows;
  if (ratio >= 1.65) return '16:9';
  if (ratio >= 1.2) return '4:3';
  if (ratio <= 0.8) return '3:4';
  return '1:1';
}

export interface GenerateSpriteSheetParams {
  prompt: string;
  referenceImage?: string | null;
  style: 'faithful' | 'pixel' | 'cel' | 'vector';
  cols: number;
  rows: number;
  bgMode: 'green' | 'magenta' | 'white';
  quality: 'standard' | 'pro';
  viewAngle: 'side' | 'three_quarter' | 'front';
  apiKey?: string;
}

export async function generateSpriteSheetDualMode(
  params: GenerateSpriteSheetParams
): Promise<{ imageDataUrl: string; modelUsed: string }> {
  const useBackend = await hasExpressBackend();
  const cleanKey = (params.apiKey ?? loadStoredGeminiKey()).trim();

  if (useBackend && !cleanKey) {
    const res = await fetch('/api/ai/generate-spritesheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'AI 生成請求失敗');
    }
    return { imageDataUrl: data.imageDataUrl, modelUsed: data.modelUsed || 'server' };
  }

  if (!cleanKey) {
    throw new Error(
      '目前為純前端靜態模式（GitHub Pages），請先在上方填入您的 Google AI Studio Gemini API Key（AIza...，僅儲存於本機瀏覽器），或直接匯入由 ChatGPT / Manus 生成的圖片進行自動去背切割。'
    );
  }

  const safeCols = Math.max(1, Math.min(8, Number(params.cols) || 5));
  const safeRows = Math.max(1, Math.min(8, Number(params.rows) || 2));
  const totalFrames = safeCols * safeRows;

  const styleDirectiveMap: Record<string, string> = {
    faithful:
      'Match the exact art style, 2% bold pure-black (#000000) outer outline, shading, colors, and chibi proportions of the uploaded reference character sheet.',
    pixel:
      'Crisp 2D game pixel art sprite style, clean dark outlines, readable silhouette, zero anti-aliasing halo on edges.',
    cel: '2D hand-drawn Japanese anime / cel-shaded game sprite style, bold pure-black (#000000) outer outline, flat vibrant shading, no painterly blur.',
    vector:
      'Clean modern 2D vector indie game art style, crisp bold shapes, consistent proportions, smooth flat colors.',
  };
  const styleDirective = styleDirectiveMap[params.style] || styleDirectiveMap.faithful;

  const bgDirective =
    params.bgMode === 'white'
      ? 'PURE SOLID FLAT WHITE (#FFFFFF) background everywhere with zero shadows, zero floor lines, zero gradients, and zero vignette.'
      : params.bgMode === 'magenta'
        ? 'PURE SOLID FLAT CHROMA-KEY MAGENTA (#FF00FF) background everywhere with zero shadows, zero floor lines, zero gradients, and zero vignette. Do NOT use neon magenta on the character.'
        : 'PURE SOLID FLAT CHROMA-KEY BRIGHT GREEN (#00FF00) background everywhere with zero shadows, zero floor lines, zero gradients, and zero vignette. Do NOT use bright neon green on the character.';

  const angleDirectiveMap: Record<string, string> = {
    side: 'Side-scrolling 2D beat-em-up profile / 3/4 side view facing right.',
    three_quarter: '2.5D top-down / 3/4 RPG action view.',
    front: 'Front-facing 2D game view.',
  };
  const angleDirective = angleDirectiveMap[params.viewAngle] || angleDirectiveMap.side;
  const userActionText = String(params.prompt || '').trim() || 'smooth looping run cycle animation';

  const instructionLines = [
    `Create a production-ready 2D game SPRITE SHEET arranged in a strict, mathematically uniform ${safeCols} columns by ${safeRows} rows grid (${totalFrames} total frames).`,
    params.referenceImage
      ? 'CRITICAL REFERENCE ADHERENCE: Use the attached character concept art / turnaround reference sheet as the EXACT character design. Faithfully preserve the character face, hairstyle, outfit details, colors, accessories, proportions, and weapons across EVERY SINGLE FRAME.'
      : 'Maintain 100% consistent character design, clothing, proportions, and colors across EVERY SINGLE FRAME.',
    `Action & Animation Sequence: ${userActionText}.`,
    `Camera Perspective: ${angleDirective}`,
    `Art Style: ${styleDirective}`,
    'Layout Rules (STRICT):',
    `- Arrange EXACTLY ${safeCols} frames horizontally per row and EXACTLY ${safeRows} rows vertically (${totalFrames} total frames), reading left-to-right, top-to-bottom as consecutive animation frames.`,
    `- Row breakdown: ${Array.from({ length: safeRows }, (_, r) => `Row ${r + 1} contains frames ${r * safeCols + 1}-${(r + 1) * safeCols}`).join('; ')}. Do NOT add extra frames or omit any frame.`,
    '- Every frame MUST occupy an equal-sized invisible cell with generous safe padding around the character so NO two frames ever overlap, touch, or clip.',
    '- Keep the character feet aligned on the exact same horizontal baseline and centered horizontally inside each invisible cell, maintaining consistent character height in every frame.',
    '- DO NOT draw grid lines, boxes, borders, dividers, frame numbers, arrows, text, watermarks, or cast ground shadows.',
    `- Background: ${bgDirective}`,
  ];

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
  if (params.referenceImage) {
    const parsed = parseDataUrl(params.referenceImage);
    parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
  }
  parts.push({ text: instructionLines.join('\n') });

  const ai = new GoogleGenAI({ apiKey: cleanKey });
  const aspectRatio = pickAspectRatio(safeCols, safeRows);
  const candidateModels =
    params.quality === 'pro'
      ? ['gemini-3-pro-image-preview', 'gemini-2.5-flash-image']
      : ['gemini-2.5-flash-image', 'gemini-3-pro-image-preview'];

  let lastErr: unknown = null;
  for (const model of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: { aspectRatio },
        },
      });
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType || 'image/png';
          return {
            imageDataUrl: `data:${mime};base64,${part.inlineData.data}`,
            modelUsed: model,
          };
        }
      }
      throw new Error('模型未回傳影像資料，請調整提示詞再試。');
    } catch (err) {
      lastErr = err;
    }
  }

  const rawMsg = lastErr instanceof Error ? lastErr.message : String(lastErr || '未知錯誤');
  throw new Error(`Gemini API 生成失敗：${rawMsg}`);
}

export interface InterpolateFrameParams {
  frameA: string;
  frameB: string;
  t: number;
  actionHint?: string;
  bgMode?: 'green' | 'magenta' | 'white';
  apiKey?: string;
}

export async function interpolateFrameDualMode(
  params: InterpolateFrameParams
): Promise<{ imageDataUrl: string }> {
  const useBackend = await hasExpressBackend();
  const cleanKey = (params.apiKey ?? loadStoredGeminiKey()).trim();

  if (useBackend && !cleanKey) {
    const res = await fetch('/api/ai/interpolate-frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'AI 補幀生成失敗');
    }
    return { imageDataUrl: data.imageDataUrl };
  }

  if (!cleanKey) {
    throw new Error(
      '請先輸入 Google AI Studio Gemini API Key（僅儲存於本機瀏覽器），或改選下方免金鑰的「極速光流位移補幀」引擎。'
    );
  }

  const parsedA = parseDataUrl(params.frameA);
  const parsedB = parseDataUrl(params.frameB);
  const ratioPct = Math.round(Math.max(0.05, Math.min(0.95, Number(params.t) || 0.5)) * 100);
  const bgColorSpec =
    params.bgMode === 'white'
      ? 'PURE SOLID FLAT WHITE (#FFFFFF) background'
      : params.bgMode === 'magenta'
        ? 'PURE SOLID FLAT CHROMA-KEY MAGENTA (#FF00FF) background'
        : 'PURE SOLID FLAT CHROMA-KEY BRIGHT GREEN (#00FF00) background';

  const prompt = [
    'You are a master 2D game animator performing clean IN-BETWEENING (frame interpolation).',
    'Image 1 is the START animation frame (0%). Image 2 is the END animation frame (100%).',
    `Generate ONE SINGLE sprite frame representing the exact intermediate pose at ${ratioPct}% progress from Image 1 toward Image 2.`,
    params.actionHint ? `Motion context: ${params.actionHint}.` : '',
    'STRICT REQUIREMENTS:',
    '- Output ONLY ONE single centered character sprite (NOT a grid, NOT two characters side by side).',
    '- Preserve the exact character design, art style, pixel density/line weight, colors, proportions, and scale from Image 1 and Image 2.',
    '- Smoothly interpolate limbs, torso, clothing, hair, and weapons along a natural motion arc between Image 1 and Image 2.',
    '- Keep the exact same framing, camera angle, and foot baseline as Image 1 and Image 2.',
    `- Use a ${bgColorSpec} with zero shadows, zero text, and zero borders.`,
  ]
    .filter(Boolean)
    .join('\n');

  const ai = new GoogleGenAI({ apiKey: cleanKey });
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-image',
    contents: {
      parts: [
        { inlineData: { mimeType: parsedA.mimeType, data: parsedA.data } },
        { inlineData: { mimeType: parsedB.mimeType, data: parsedB.data } },
        { text: prompt },
      ],
    },
    config: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio: '1:1' },
    },
  });

  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType || 'image/png';
      return { imageDataUrl: `data:${mime};base64,${part.inlineData.data}` };
    }
  }
  throw new Error('AI 補幀未回傳影像結果。');
}
