/**
 * noise.ts — Seeded noise utilities using simplex-noise
 */

import { createNoise2D } from 'simplex-noise';
import type { NoiseFunction2D } from 'simplex-noise';

/** Simple seeded PRNG (mulberry32) for seeding the noise functions. */
function mulberry32(seed: number): () => number {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Create a seeded 2D noise function. */
export function createSeededNoise(seed: number): NoiseFunction2D {
  return createNoise2D(mulberry32(seed));
}

/**
 * Sample fractal Brownian motion noise at (x, y).
 * Returns a value in [0, 1].
 */
export function fbm(
  noise: NoiseFunction2D,
  x: number,
  y: number,
  octaves = 6,
  lacunarity = 2.0,
  gain = 0.5,
): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1.0;
  let max = 0;

  for (let i = 0; i < octaves; i++) {
    value += noise(x * frequency, y * frequency) * amplitude;
    max += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }

  // Normalize to [0, 1]
  return (value / max + 1) / 2;
}
