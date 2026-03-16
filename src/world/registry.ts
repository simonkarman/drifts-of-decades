/**
 * registry.ts — Creates and wires all layers and the World instance.
 */

import { World } from './world';
import { ElevationLayer } from './layers/elevation';
import { TemperatureLayer } from './layers/temperature';
import { HumidityLayer } from './layers/humidity';
import { LandmassLayer } from './layers/landmass';
import { BiomeLayer } from './layers/biome';

export function createWorld(seed = 42) {
  const elevationLayer = new ElevationLayer(seed);
  const temperatureLayer = new TemperatureLayer(seed);
  const humidityLayer = new HumidityLayer(seed);
  const landmassLayer = new LandmassLayer({ elevation: elevationLayer });
  const biomeLayer = new BiomeLayer({ landmass: landmassLayer, temperature: temperatureLayer, humidity: humidityLayer });

  const world = new World({
    seed,
    lod: [
      { minRadius: 0,    layer: biomeLayer     },
      { minRadius: 8000, layer: elevationLayer },
    ],
  });

  return { world, elevationLayer, temperatureLayer, humidityLayer, landmassLayer, biomeLayer };
}
