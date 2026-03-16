import { Layer, type DependencyProxy, type AnyLayer } from '../layer';
import type { Landmass } from './landmass';
import type { LandmassLayer } from './landmass';
import type { TemperatureLayer } from './temperature';
import type { HumidityLayer } from './humidity';

export type Biome =
  | 'deep_ocean'
  | 'shallow_ocean'
  | 'tundra'
  | 'taiga'
  | 'grassland'
  | 'shrubland'
  | 'temperate_forest'
  | 'tropical_forest'
  | 'desert'
  | 'savanna'
  | 'snow_mountain'
  | 'mountain';

type BiomeDeps = {
  landmass: Landmass;
  temperature: number;
  humidity: number;
};

/**
 * BiomeLayer — scale 2
 * Output: Biome
 * Depends on: LandmassLayer (scale 4), TemperatureLayer (scale 8), HumidityLayer (scale 8)
 */
export class BiomeLayer extends Layer<Biome, BiomeDeps> {
  readonly scale = 2;

  constructor(deps: { landmass: LandmassLayer; temperature: TemperatureLayer; humidity: HumidityLayer }) {
    super(deps as Record<string, AnyLayer>);
  }

  protected async generate(
    cx: number,
    cy: number,
    dep: <K extends keyof BiomeDeps>(name: K) => DependencyProxy<BiomeDeps[K]>,
  ): Promise<Biome> {
    const [landmass, temp, humid] = await Promise.all([
      dep('landmass').get(cx, cy),
      dep('temperature').get(cx, cy),
      dep('humidity').get(cx, cy),
    ]);

    if (landmass === 'ocean') {
      return temp < 0.3 ? 'deep_ocean' : 'shallow_ocean';
    }

    if (temp < 0.2) return humid > 0.5 ? 'tundra' : 'snow_mountain';
    if (temp < 0.4) return humid > 0.6 ? 'taiga' : humid > 0.3 ? 'temperate_forest' : 'mountain';
    if (temp < 0.6) return humid > 0.7 ? 'temperate_forest' : humid > 0.4 ? 'grassland' : 'shrubland';
    if (temp < 0.8) return humid > 0.6 ? 'tropical_forest' : humid > 0.3 ? 'savanna' : 'desert';
    return humid > 0.5 ? 'tropical_forest' : 'desert';
  }
}
