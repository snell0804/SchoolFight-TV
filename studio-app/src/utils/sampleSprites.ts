import type { SpriteFrame } from '../types/sprite';
import { uid } from './imageProcessing';

export interface SamplePreset {
  id: string;
  label: string;
  description: string;
  fps: number;
  cellWidth: number;
  cellHeight: number;
  columns: number;
  generate: () => SpriteFrame[];
}

/**
 * Helper to paint crisp pixel-art blocks on a logical 32x32 grid scaled to 128x128
 */
function createPixelCanvas(size = 128, grid = 32) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const px = size / grid;

  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x * px), Math.round(y * px), Math.round(w * px), Math.round(h * px));
  };

  return { canvas, rect };
}

/** 1. Azure Knight 8-frame running animation */
function buildKnightRunFrames(): SpriteFrame[] {
  const count = 8;
  const cellW = 128;
  const cellH = 128;
  const cols = 4;
  const padding = 4;

  const frames: SpriteFrame[] = [];
  for (let i = 0; i < count; i++) {
    const phase = (i / count) * Math.PI * 2;
    const bob = Math.round(Math.abs(Math.sin(phase)) * -2);
    const legSwing = Math.round(Math.sin(phase) * 3.5);
    const armSwing = Math.round(-Math.sin(phase) * 3);
    const capeWave = Math.round(Math.cos(phase) * 2);

    const { canvas, rect } = createPixelCanvas(128, 32);

    // Subtle ground contact oval shadow (semi-transparent dark)
    rect(11, 29, 10, 1, 'rgba(10,14,22,0.35)');

    // Flowing red cape behind body
    rect(6 - Math.max(0, capeWave), 13 + bob, 6 + Math.abs(capeWave), 9, '#991B1B');
    rect(7 - Math.max(0, capeWave), 13 + bob, 4 + Math.abs(capeWave), 7, '#DC2626');
    rect(5 - capeWave, 19 + bob, 3, 4, '#B91C1C');

    // Back leg
    rect(14 - legSwing, 22 + bob, 3, 6, '#1E293B');
    rect(14 - legSwing, 26 + bob, 4, 3, '#475569');

    // Torso / Steel Armor
    rect(11, 13 + bob, 9, 10, '#1E293B');
    rect(12, 14 + bob, 7, 8, '#3B82F6');
    rect(13, 15 + bob, 5, 5, '#60A5FA');
    rect(11, 20 + bob, 9, 2, '#F59E0B'); // Gold belt

    // Front leg
    rect(15 + legSwing, 22 + bob, 3, 6, '#334155');
    rect(15 + legSwing, 26 + bob, 4, 3, '#94A3B8');

    // Helmet & Visor
    rect(11, 5 + bob, 10, 9, '#1E293B');
    rect(12, 6 + bob, 8, 7, '#CBD5E1');
    rect(13, 7 + bob, 6, 3, '#F8FAFC');
    rect(15, 9 + bob, 5, 2, '#0F172A'); // Visor slit
    rect(17, 9 + bob, 2, 1, '#38BDF8'); // Glowing visor eye

    // Plume on helmet
    rect(10 - Math.round(capeWave * 0.5), 3 + bob, 5, 3, '#EF4444');
    rect(12, 4 + bob, 4, 2, '#F87171');

    // Sword & Front Arm
    rect(16 + armSwing, 15 + bob, 4, 4, '#94A3B8');
    // Sword hilt
    rect(19 + armSwing, 14 + bob, 2, 5, '#F59E0B');
    // Sword blade pointing forward-up
    rect(21 + armSwing, 15 + bob, 7, 2, '#E2E8F0');
    rect(22 + armSwing, 15 + bob, 6, 1, '#FFFFFF');
    rect(28 + armSwing, 15 + bob, 1, 1, '#94A3B8');

    const col = i % cols;
    const row = Math.floor(i / cols);
    frames.push({
      id: uid('knight'),
      name: `knight_run_${String(i + 1).padStart(2, '0')}`,
      dataUrl: canvas.toDataURL('image/png'),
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
    });
  }
  return frames;
}

/** 2. Ember Mage 8-frame arcane cast idle */
function buildMageCastFrames(): SpriteFrame[] {
  const count = 8;
  const cellW = 128;
  const cellH = 128;
  const cols = 4;
  const padding = 4;

  const frames: SpriteFrame[] = [];
  for (let i = 0; i < count; i++) {
    const phase = (i / count) * Math.PI * 2;
    const floatY = Math.round(Math.sin(phase) * 1.5);
    const flamePulse = Math.round(Math.cos(phase * 2) * 1.2);
    const orbY = Math.round(Math.sin(phase) * 2);

    const { canvas, rect } = createPixelCanvas(128, 32);

    // Shadow
    rect(10, 29, 12, 1, 'rgba(10,14,22,0.35)');

    // Robe
    rect(10, 14 + floatY, 11, 14, '#312E81');
    rect(11, 15 + floatY, 9, 12, '#4F46E5');
    rect(14, 15 + floatY, 3, 12, '#F59E0B'); // Gold stole
    rect(10, 26 + floatY, 11, 2, '#1E1B4B');

    // Head & Hood
    rect(11, 7 + floatY, 9, 8, '#312E81');
    rect(12, 8 + floatY, 7, 6, '#0F172A');
    rect(14, 10 + floatY, 2, 2, '#FBBF24'); // Left eye
    rect(17, 10 + floatY, 2, 2, '#FBBF24'); // Right eye

    // Pointy wizard hat brim + tip
    rect(8, 7 + floatY, 15, 2, '#4338CA');
    rect(10, 4 + floatY, 10, 3, '#4F46E5');
    rect(11, 2 + floatY, 6, 2, '#6366F1');
    rect(9 + Math.round(flamePulse * 0.5), 1 + floatY, 3, 2, '#818CF8');

    // Arcane Staff
    rect(23, 8 + floatY, 2, 20, '#78350F');
    rect(23, 9 + floatY, 1, 18, '#B45309');

    // Floating Fire Orb at top of staff
    const orbSize = 4 + (flamePulse > 0 ? 1 : 0);
    rect(22, 4 + orbY, orbSize, orbSize, '#EA580C');
    rect(23, 5 + orbY, Math.max(2, orbSize - 2), Math.max(2, orbSize - 2), '#FACC15');
    rect(23, 3 + orbY - Math.max(0, flamePulse), 2, 2, '#FB923C');

    // Magic ember particles orbiting
    const px1 = Math.round(15 + Math.cos(phase) * 9);
    const py1 = Math.round(16 + Math.sin(phase) * 4);
    rect(px1, py1, 2, 2, '#FDE047');

    const col = i % cols;
    const row = Math.floor(i / cols);
    frames.push({
      id: uid('mage'),
      name: `mage_cast_${String(i + 1).padStart(2, '0')}`,
      dataUrl: canvas.toDataURL('image/png'),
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
    });
  }
  return frames;
}

/** 3. Emerald Slime 10-frame bouncy jump cycle (great for testing 10 -> 20~40 AI expansion!) */
function buildSlimeBounceFrames(): SpriteFrame[] {
  const count = 10;
  const cellW = 128;
  const cellH = 128;
  const cols = 5;
  const padding = 4;

  // Handcrafted squash-and-stretch profile for 10 frames
  const profiles = [
    { w: 16, h: 10, y: 19 }, // 0: rest
    { w: 18, h: 8, y: 21 },  // 1: anticipation squash
    { w: 20, h: 7, y: 22 },  // 2: max squash
    { w: 13, h: 13, y: 15 }, // 3: launch stretch
    { w: 12, h: 14, y: 9 },  // 4: rising
    { w: 14, h: 12, y: 6 },  // 5: apex hang
    { w: 13, h: 13, y: 9 },  // 6: falling
    { w: 12, h: 14, y: 14 }, // 7: landing impact
    { w: 19, h: 7, y: 22 },  // 8: impact squash
    { w: 17, h: 9, y: 20 },  // 9: recover
  ];

  return profiles.map((p, i) => {
    const { canvas, rect } = createPixelCanvas(128, 32);
    const x = Math.round((32 - p.w) / 2);

    // Ground shadow shrinks as slime jumps higher
    const shadowW = Math.max(8, Math.round(p.w - (19 - p.y) * 0.45));
    rect(Math.round((32 - shadowW) / 2), 29, shadowW, 1, 'rgba(10,14,22,0.35)');

    // Outer dark green outline
    rect(x, p.y + 1, p.w, p.h - 1, '#065F46');
    rect(x + 2, p.y, p.w - 4, p.h, '#065F46');

    // Main jelly body
    rect(x + 1, p.y + 2, p.w - 2, p.h - 3, '#10B981');
    rect(x + 2, p.y + 1, p.w - 4, p.h - 2, '#34D399');

    // Gloss highlight
    rect(x + 3, p.y + 2, 3, 2, '#A7F3D0');
    rect(x + 3, p.y + 2, 1, 1, '#FFFFFF');

    // Cute eyes
    const eyeY = p.y + Math.max(3, Math.floor(p.h * 0.45));
    rect(x + Math.floor(p.w * 0.32), eyeY, 2, 2, '#064E3B');
    rect(x + Math.floor(p.w * 0.62), eyeY, 2, 2, '#064E3B');

    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      id: uid('slime'),
      name: `slime_bounce_${String(i + 1).padStart(2, '0')}`,
      dataUrl: canvas.toDataURL('image/png'),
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
}

export const SAMPLE_PRESETS: SamplePreset[] = [
  {
    id: 'knight_run',
    label: '蒼藍騎士・跑步 (8幀)',
    description: '橫向捲軸像素角色跑步循環',
    fps: 12,
    cellWidth: 128,
    cellHeight: 128,
    columns: 4,
    generate: buildKnightRunFrames,
  },
  {
    id: 'slime_bounce',
    label: '翠綠史萊姆・彈跳 (10幀)',
    description: '10幀擠壓拉伸循環，適合測試 AI 補幀至 20~40 幀',
    fps: 12,
    cellWidth: 128,
    cellHeight: 128,
    columns: 5,
    generate: buildSlimeBounceFrames,
  },
  {
    id: 'mage_cast',
    label: '烈焰法師・施法 (8幀)',
    description: '浮空法師與火焰法杖施法待機',
    fps: 10,
    cellWidth: 128,
    cellHeight: 128,
    columns: 4,
    generate: buildMageCastFrames,
  },
];
