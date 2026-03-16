import { Layer, type DependencyProxy } from '../layer';
import { createSeededNoise, fbm } from '../noise';
import type { NoiseFunction2D } from 'simplex-noise';

/**
 * TemperatureLayer — scale 8
 * Output: number in [0, 1]. 0 = cold, 1 = hot.
 */
export class TemperatureLayer extends Layer<number> {
  readonly scale = 8;

  private readonly seed: number;
  private readonly noise: NoiseFunction2D;

  constructor(seed: number) {
    super();
    this.seed = seed;
    this.noise = createSeededNoise(this.seed ^ 0xdeadbeef);
  }

  protected async generate(
    cx: number,
    cy: number,
    _dep: <K extends never>(name: K) => DependencyProxy<never>,
  ): Promise<number> {
    const freq = 0.002;
    const latBias = 1 - Math.min(1, Math.abs(cy * 0.001));
    const noise = fbm(this.noise, cx * freq, cy * freq, 5);
    return Math.max(0, Math.min(1, noise * 0.6 + latBias * 0.4));
  }
}
