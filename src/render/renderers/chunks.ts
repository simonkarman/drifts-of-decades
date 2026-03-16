/**
 * renderers/biome.ts — Render function for BiomeLayer chunks.
 */

import type { Biome } from '../../world/layers/biome';
import type { ScreenTransform } from '../viewport';
import type { ViewportState } from '../../world/world';
import { worldToScreen, chunkPixelSize, BASE_CHUNK_SIZE } from '../viewport';

const BIOME_COLORS: Record<Biome, string> = {
  deep_ocean:       '#1a3a5c',
  shallow_ocean:    '#2e6b9e',
  tundra:           '#b0c4c8',
  taiga:            '#4a6741',
  grassland:        '#7caa4e',
  shrubland:        '#a0924e',
  temperate_forest: '#3a7d44',
  tropical_forest:  '#1d6b1d',
  desert:           '#d4a855',
  savanna:          '#c8a84b',
  snow_mountain:    '#e8e8e8',
  mountain:         '#7a7060',
};

export function renderBiomeChunk(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  data: Biome,
  viewport: ViewportState,
  transform: ScreenTransform,
  layerScale: number,
): void {
  const size = chunkPixelSize(layerScale, transform.pixelsPerMeter);
  const worldX = cx * BASE_CHUNK_SIZE * layerScale;
  const worldY = (cy + 1) * BASE_CHUNK_SIZE * layerScale; // top-left in world coords (y inverted)

  const screen = worldToScreen(worldX, worldY, viewport, transform);

  ctx.fillStyle = BIOME_COLORS[data] ?? '#888';
  ctx.fillRect(Math.round(screen.x), Math.round(screen.y), Math.ceil(size) + 1, Math.ceil(size) + 1);

  // Debug label at large zoom
  if (size > 60) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = `${Math.min(10, size / 6)}px monospace`;
    ctx.fillText(`${cx},${cy}`, screen.x + 4, screen.y + 14);
    ctx.fillText(data, screen.x + 4, screen.y + 26);
  }
}

export function renderElevationChunk(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  data: number,
  viewport: ViewportState,
  transform: ScreenTransform,
  layerScale: number,
): void {
  const size = chunkPixelSize(layerScale, transform.pixelsPerMeter);
  const worldX = cx * BASE_CHUNK_SIZE * layerScale;
  const worldY = (cy + 1) * BASE_CHUNK_SIZE * layerScale;
  const screen = worldToScreen(worldX, worldY, viewport, transform);

  const gray = Math.round(data * 255);
  ctx.fillStyle = `rgb(${gray},${gray},${gray})`;
  ctx.fillRect(Math.round(screen.x), Math.round(screen.y), Math.ceil(size) + 1, Math.ceil(size) + 1);

  if (size > 60) {
    ctx.fillStyle = data > 0.5 ? 'black' : 'white';
    ctx.font = `${Math.min(10, size / 6)}px monospace`;
    ctx.fillText(`${cx},${cy}`, screen.x + 4, screen.y + 14);
    ctx.fillText(data.toFixed(3), screen.x + 4, screen.y + 26);
  }
}

export function renderPlaceholder(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  viewport: ViewportState,
  transform: ScreenTransform,
  layerScale: number,
): void {
  const size = chunkPixelSize(layerScale, transform.pixelsPerMeter);
  const worldX = cx * BASE_CHUNK_SIZE * layerScale;
  const worldY = (cy + 1) * BASE_CHUNK_SIZE * layerScale;
  const screen = worldToScreen(worldX, worldY, viewport, transform);

  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(Math.round(screen.x), Math.round(screen.y), Math.ceil(size) + 1, Math.ceil(size) + 1);
  ctx.strokeStyle = '#444';
  ctx.lineWidth = 0.5;
  ctx.strokeRect(Math.round(screen.x), Math.round(screen.y), Math.ceil(size) + 1, Math.ceil(size) + 1);

  if (size > 40) {
    ctx.fillStyle = '#666';
    ctx.font = `${Math.min(10, size / 6)}px monospace`;
    ctx.fillText(`${cx},${cy}`, screen.x + 4, screen.y + 14);
  }
}
