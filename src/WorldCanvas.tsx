/**
 * WorldCanvas.tsx — React canvas component with pan/zoom and world rendering.
 */

import { useEffect, useRef, useCallback } from 'react';
import type { World, ViewportState } from './world/world';
import type { BiomeLayer } from './world/layers/biome';
import type { ElevationLayer } from './world/layers/elevation';
import { computeTransform } from './render/viewport';
import {
  renderBiomeChunk,
  renderElevationChunk,
  renderPlaceholder,
} from './render/renderers/chunks';

interface Props {
  world: World;
  biomeLayer: BiomeLayer;
  elevationLayer: ElevationLayer;
  viewport: ViewportState;
  onViewportChange: (v: ViewportState) => void;
}

export function WorldCanvas({ world, biomeLayer, elevationLayer, viewport, onViewportChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);
  const isDragging = useRef(false);
  const lastMouse = useRef({ x: 0, y: 0 });

  // ----- Draw loop -----
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, W, H);

    const transform = computeTransform(W, H, viewport);
    const lod = world.getActiveLod();
    const chunks = world.getVisibleChunks();

    for (const { cx, cy } of chunks) {
      const isElevationLeaf = lod.layer === elevationLayer;

      if (isElevationLeaf) {
        const data = elevationLayer.getCached(cx, cy);
        if (data !== undefined) {
          renderElevationChunk(ctx, cx, cy, data, viewport, transform, lod.layer.scale);
        } else {
          renderPlaceholder(ctx, cx, cy, viewport, transform, lod.layer.scale);
        }
      } else {
        const data = biomeLayer.getCached(cx, cy);
        if (data !== undefined) {
          renderBiomeChunk(ctx, cx, cy, data, viewport, transform, lod.layer.scale);
        } else {
          renderPlaceholder(ctx, cx, cy, viewport, transform, lod.layer.scale);
        }
      }
    }

    // Grid lines (faint)
    const { pixelsPerMeter, centerPx } = transform;
    const BASE = 64 * lod.layer.scale;
    const pxSize = BASE * pixelsPerMeter;
    if (pxSize > 8) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 0.5;
      // Draw a few grid lines around center
      const startX = centerPx.x - Math.ceil(W / pxSize / 2) * pxSize - ((viewport.centerX % BASE) * pixelsPerMeter);
      const startY = centerPx.y - Math.ceil(H / pxSize / 2) * pxSize + ((viewport.centerY % BASE) * pixelsPerMeter);
      for (let x = startX; x < W + pxSize; x += pxSize) {
        ctx.beginPath(); ctx.moveTo(Math.round(x), 0); ctx.lineTo(Math.round(x), H); ctx.stroke();
      }
      for (let y = startY; y < H + pxSize; y += pxSize) {
        ctx.beginPath(); ctx.moveTo(0, Math.round(y)); ctx.lineTo(W, Math.round(y)); ctx.stroke();
      }
    }

    rafRef.current = requestAnimationFrame(draw);
  }, [viewport, world, biomeLayer, elevationLayer]);

  useEffect(() => {
    rafRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafRef.current);
  }, [draw]);

  // ----- Resize observer -----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        canvas.width = entry.contentRect.width;
        canvas.height = entry.contentRect.height;
      }
    });
    ro.observe(canvas);
    // Set initial size
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    return () => ro.disconnect();
  }, []);

  // ----- Input: drag to pan -----
  const onMouseDown = useCallback((e: React.MouseEvent) => {
    isDragging.current = true;
    lastMouse.current = { x: e.clientX, y: e.clientY };
  }, []);

  const onMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dx = e.clientX - lastMouse.current.x;
    const dy = e.clientY - lastMouse.current.y;
    lastMouse.current = { x: e.clientX, y: e.clientY };

    const transform = computeTransform(canvas.width, canvas.height, viewport);
    const metersPerPixel = 1 / transform.pixelsPerMeter;

    onViewportChange({
      ...viewport,
      centerX: viewport.centerX - dx * metersPerPixel,
      centerY: viewport.centerY + dy * metersPerPixel, // y-axis flipped
    });
  }, [viewport, onViewportChange]);

  const onMouseUp = useCallback(() => { isDragging.current = false; }, []);

  // ----- Input: scroll to zoom -----
  const onWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    onViewportChange({ ...viewport, radius: viewport.radius * factor });
  }, [viewport, onViewportChange]);

  // ----- Input: keyboard arrows -----
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const step = viewport.radius * 0.2;
      switch (e.key) {
        case 'ArrowLeft':  onViewportChange({ ...viewport, centerX: viewport.centerX - step }); break;
        case 'ArrowRight': onViewportChange({ ...viewport, centerX: viewport.centerX + step }); break;
        case 'ArrowUp':    onViewportChange({ ...viewport, centerY: viewport.centerY + step }); break;
        case 'ArrowDown':  onViewportChange({ ...viewport, centerY: viewport.centerY - step }); break;
        case '+': case '=': onViewportChange({ ...viewport, radius: viewport.radius / 1.3 }); break;
        case '-': onViewportChange({ ...viewport, radius: viewport.radius * 1.3 }); break;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [viewport, onViewportChange]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', height: '100%', display: 'block', cursor: isDragging.current ? 'grabbing' : 'grab' }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onWheel={onWheel}
    />
  );
}
