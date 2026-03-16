import { Layer, type DependencyProxy } from '../layer';
import { createSeededNoise, fbm } from '../noise';
import type { NoiseFunction2D } from 'simplex-noise';

/**
 * ElevationLayer — scale 8
 * Output: number in [0, 1] representing terrain elevation.
 */
export class ElevationLayer extends Layer<number> {
  readonly scale = 8;

  private readonly seed: number;
  private readonly noise: NoiseFunction2D;

  constructor(seed: number) {
    super();
    this.seed = seed;
    this.noise = createSeededNoise(this.seed ^ 0x1a2b3c4d);
  }

  protected async generate(
    cx: number,
    cy: number,
    _dep: <K extends never>(name: K) => DependencyProxy<never>,
  ): Promise<number> {
    const freq = 0.003;
    return fbm(this.noise, cx * freq, cy * freq, 7);
  }
}
