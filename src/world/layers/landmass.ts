import { Layer, type DependencyProxy, type AnyLayer } from '../layer';
import type { ElevationLayer } from './elevation';

export type Landmass = 'ocean' | 'land';

const LAND_THRESHOLD = 0.48;

type LandmassDeps = { elevation: number };

/**
 * LandmassLayer — scale 4
 * Output: 'ocean' | 'land'
 * Depends on: ElevationLayer (scale 8)
 */
export class LandmassLayer extends Layer<Landmass, LandmassDeps> {
  readonly scale = 4;

  constructor(deps: { elevation: ElevationLayer }) {
    super(deps as Record<string, AnyLayer>);
  }

  protected async generate(
    cx: number,
    cy: number,
    dep: <K extends keyof LandmassDeps>(name: K) => DependencyProxy<LandmassDeps[K]>,
  ): Promise<Landmass> {
    const elevation = await dep('elevation').get(cx, cy);
    return elevation >= LAND_THRESHOLD ? 'land' : 'ocean';
  }
}
