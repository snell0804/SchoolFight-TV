import React, { useEffect, useRef } from 'react';
import type { ParticleLayerConfig } from '../types/sprite';
import { drawParticleLayer } from '../utils/particleRenderer';

interface ParticleOverlayCanvasProps {
  width: number;
  height: number;
  frameIndex: number;
  totalFrames: number;
  particleConfig: ParticleLayerConfig;
  pixelated?: boolean;
  className?: string;
}

export const ParticleOverlayCanvas: React.FC<ParticleOverlayCanvasProps> = ({
  width,
  height,
  frameIndex,
  totalFrames,
  particleConfig,
  pixelated = false,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    ctx.clearRect(0, 0, w, h);
    if (particleConfig.type === 'none') return;

    drawParticleLayer(ctx, 0, 0, w, h, frameIndex, totalFrames, particleConfig, pixelated);
  }, [width, height, frameIndex, totalFrames, particleConfig, pixelated]);

  if (particleConfig.type === 'none') return null;

  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-none block ${className}`}
      style={{ width: '100%', height: '100%' }}
    />
  );
};
