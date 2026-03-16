/**
 * viewport.ts — Viewport state management and chunk visibility math.
 */

import type { ViewportState } from '../world/world';

export const BASE_CHUNK_SIZE = 64; // meters per base chunk

export interface ScreenTransform {
  /** pixels per meter */
  pixelsPerMeter: number;
  /** screen pixel at the viewport center */
  centerPx: { x: number; y: number };
}

/** Convert a world-space position to screen pixels. */
export function worldToScreen(
  wx: number,
  wy: number,
  viewport: ViewportState,
  transform: ScreenTransform,
): { x: number; y: number } {
  const dx = wx - viewport.centerX;
  const dy = wy - viewport.centerY;
  return {
    x: transform.centerPx.x + dx * transform.pixelsPerMeter,
    y: transform.centerPx.y - dy * transform.pixelsPerMeter, // canvas y-axis is flipped
  };
}

/** Compute the screen transform from canvas size + viewport. */
export function computeTransform(
  canvasWidth: number,
  canvasHeight: number,
  viewport: ViewportState,
): ScreenTransform {
  // Fit the diameter (2*radius) within the shorter canvas dimension
  const pixelsPerMeter = Math.min(canvasWidth, canvasHeight) / (2 * viewport.radius);
  return {
    pixelsPerMeter,
    centerPx: { x: canvasWidth / 2, y: canvasHeight / 2 },
  };
}

/** Get the pixel size of one chunk at the given layer scale. */
export function chunkPixelSize(scale: number, pixelsPerMeter: number): number {
  return BASE_CHUNK_SIZE * scale * pixelsPerMeter;
}
