import type { ParticleLayerConfig } from '../types/sprite';

/** Fast deterministic seeded PRNG (Mulberry32) */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 255,
      g: parseInt(clean[1] + clean[1], 16) || 255,
      b: parseInt(clean[2] + clean[2], 16) || 255,
    };
  }
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return { r: 255, g: 224, b: 102 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped.toFixed(3)})`;
}

/**
 * Draws a 4-point game sparkle star centered at (cx, cy).
 */
function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  rotation: number,
  pixelated: boolean
) {
  if (pixelated) {
    const r = Math.max(2, Math.round(outerR));
    const core = Math.max(1, Math.round(innerR));
    const x = Math.round(cx);
    const y = Math.round(cy);
    ctx.fillRect(x - r, y - Math.floor(core / 2), r * 2 + 1, core);
    ctx.fillRect(x - Math.floor(core / 2), y - r, core, r * 2 + 1);
    return;
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const radius = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Renders deterministic animated game VFX particles (sparkle, smoke, speedlines)
 * inside a rectangular frame region (x, y, width, height).
 */
export function drawParticleLayer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  frameIndex: number,
  totalFrames: number,
  config: ParticleLayerConfig,
  pixelated = false
): void {
  if (config.type === 'none' || width <= 0 || height <= 0) return;

  const intensity = Math.max(0.15, Math.min(1, config.intensity));
  const safeTotal = Math.max(1, totalFrames);
  const phase = (frameIndex % safeTotal) / safeTotal; // [0, 1)
  const unit = Math.min(width, height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.translate(x, y);

  if (config.type === 'sparkle') {
    const count = Math.round(5 + intensity * 11);
    const baseRng = createRng(config.seed * 7919 + 101);

    for (let i = 0; i < count; i++) {
      const anchorX = (0.14 + baseRng() * 0.72) * width;
      const anchorY = (0.14 + baseRng() * 0.72) * height;
      const lifeOffset = baseRng();
      const maxSize = (0.045 + baseRng() * 0.085) * unit * (0.7 + intensity * 0.5);
      const driftX = (baseRng() - 0.5) * width * 0.14;
      const driftY = -(0.04 + baseRng() * 0.14) * height;
      const rotSpeed = (baseRng() - 0.5) * 1.4;

      // Smooth looping twinkle curve per particle
      const localT = (phase + lifeOffset) % 1;
      const pulse = Math.sin(localT * Math.PI); // 0 -> 1 -> 0
      if (pulse < 0.08) continue;

      const px = anchorX + driftX * localT;
      const py = anchorY + driftY * localT;
      const radius = maxSize * pulse;
      const alpha = Math.min(1, pulse * (0.65 + intensity * 0.35));

      // Soft outer glow halo
      if (!pixelated) {
        const grad = ctx.createRadialGradient(px, py, 0, px, py, radius * 1.5);
        grad.addColorStop(0, rgba(config.color, alpha * 0.55));
        grad.addColorStop(1, rgba(config.color, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Colored star burst
      ctx.fillStyle = rgba(config.color, alpha);
      drawFourPointStar(ctx, px, py, radius, radius * 0.24, localT * rotSpeed, pixelated);

      // Crisp white hot core
      ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.9).toFixed(3)})`;
      drawFourPointStar(ctx, px, py, radius * 0.52, radius * 0.15, localT * rotSpeed, pixelated);
    }

    // Micro glint dots
    const dotCount = Math.round(4 + intensity * 8);
    for (let i = 0; i < dotCount; i++) {
      const dx = (0.1 + baseRng() * 0.8) * width;
      const dy = (0.12 + baseRng() * 0.76) * height;
      const offset = baseRng();
      const localT = (phase + offset) % 1;
      const pulse = Math.sin(localT * Math.PI);
      if (pulse < 0.15) continue;

      const r = Math.max(1.2, unit * 0.015 * pulse * (0.8 + intensity * 0.5));
      ctx.fillStyle = rgba(config.color, pulse * 0.85);
      if (pixelated) {
        const s = Math.max(2, Math.round(r * 2));
        ctx.fillRect(Math.round(dx), Math.round(dy - localT * height * 0.08), s, s);
      } else {
        ctx.beginPath();
        ctx.arc(dx, dy - localT * height * 0.08, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (config.type === 'smoke') {
    const puffCount = Math.round(6 + intensity * 10);
    const baseRng = createRng(config.seed * 3571 + 313);

    for (let i = 0; i < puffCount; i++) {
      // Spawn primarily around character feet & lower trailing area (classic dash/jump dust)
      const startX = (0.2 + baseRng() * 0.55) * width;
      const startY = (0.68 + baseRng() * 0.22) * height;
      const offset = baseRng();
      const driftX = (-0.18 - baseRng() * 0.22) * width;
      const driftY = (-0.12 - baseRng() * 0.28) * height;
      const baseR = (0.045 + baseRng() * 0.065) * unit * (0.75 + intensity * 0.55);

      const localT = (phase + offset) % 1;
      const fade = Math.sin(localT * Math.PI); // smooth emerge + dissipate
      if (fade < 0.06) continue;

      const cx = startX + driftX * localT;
      const cy = startY + driftY * localT;
      const radius = baseR * (0.55 + localT * 0.95);
      const alpha = fade * (0.32 + intensity * 0.42);

      if (pixelated) {
        const step = Math.max(2, Math.round(unit / 32));
        const px = Math.round(cx / step) * step;
        const py = Math.round(cy / step) * step;
        const pr = Math.max(step, Math.round(radius / step) * step);

        // Outer puff body
        ctx.fillStyle = rgba(config.color, alpha * 0.78);
        ctx.fillRect(px - pr, py - Math.round(pr * 0.65), pr * 2, Math.round(pr * 1.3));
        ctx.fillRect(px - Math.round(pr * 0.65), py - pr, Math.round(pr * 1.3), pr * 2);
        // Brighter top highlight
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.35).toFixed(3)})`;
        ctx.fillRect(
          px - Math.round(pr * 0.5),
          py - Math.round(pr * 0.6),
          Math.round(pr * 0.8),
          Math.round(pr * 0.45)
        );
      } else {
        // Multi-lobe stylized 2D game smoke puff
        ctx.fillStyle = rgba(config.color, alpha * 0.65);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.arc(cx - radius * 0.48, cy + radius * 0.14, radius * 0.7, 0, Math.PI * 2);
        ctx.arc(cx + radius * 0.45, cy + radius * 0.1, radius * 0.64, 0, Math.PI * 2);
        ctx.fill();

        // Soft upper rim highlight
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.35).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx - radius * 0.12, cy - radius * 0.2, radius * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (config.type === 'speedlines') {
    const lineCount = Math.round(6 + intensity * 12);
    const baseRng = createRng(config.seed * 6133 + 509);

    for (let i = 0; i < lineCount; i++) {
      const yPos = (0.1 + baseRng() * 0.8) * height;
      const offset = baseRng();
      const len = (0.2 + baseRng() * 0.36) * width * (0.75 + intensity * 0.45);
      const thickness = Math.max(1.2, (0.008 + baseRng() * 0.016) * unit * (0.7 + intensity * 0.5));
      const slope = (baseRng() - 0.5) * 0.08 * height;

      // High-speed right-to-left streak loop
      const localT = (phase * 1.5 + offset) % 1;
      const headX = width * 1.15 - localT * (width * 1.35);
      const tailX = headX + len;
      const alpha = Math.sin(localT * Math.PI) * (0.45 + intensity * 0.5);
      if (alpha < 0.06) continue;

      if (pixelated) {
        const step = Math.max(2, Math.round(unit / 40));
        const px = Math.round(headX / step) * step;
        const py = Math.round(yPos / step) * step;
        const pw = Math.max(step * 2, Math.round(len / step) * step);
        const ph = Math.max(1, Math.round(thickness));
        ctx.fillStyle = rgba(config.color, alpha);
        ctx.fillRect(px, py, pw, ph);
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.7).toFixed(3)})`;
        ctx.fillRect(px, py, Math.max(step, Math.round(pw * 0.35)), Math.max(1, Math.floor(ph * 0.6)));
      } else {
        const grad = ctx.createLinearGradient(headX, yPos, tailX, yPos + slope);
        grad.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.95).toFixed(3)})`);
        grad.addColorStop(0.28, rgba(config.color, alpha));
        grad.addColorStop(1, rgba(config.color, 0));

        ctx.strokeStyle = grad;
        ctx.lineWidth = thickness;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(headX, yPos);
        ctx.lineTo(tailX, yPos + slope);
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}
