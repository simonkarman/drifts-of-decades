/**
 * world.ts — World class with setViewport, LoD, DAG validation, getDebugInfo
 */

import { type AnyLayer, type AccessPolicy, defaultAccessPolicy, chunkKey, type ChunkKey } from './layer';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ViewportState {
  centerX: number; // world-space meters
  centerY: number;
  radius: number;  // half-width of visible area, meters
}

export interface LodEntry {
  minRadius: number;
  layer: AnyLayer;
}

export interface WorldConfig {
  seed: number;
  lod: LodEntry[];                     // sorted ascending by minRadius
  accessPolicy?: AccessPolicy;
  radiusBounds?: { min: number; max: number };
}

export interface LayerDebugInfo {
  name: string;
  scale: number;
  isLeaf: boolean;
  chunksCached: number;
  chunksPending: number;
  refCountStats: { min: number; max: number; mean: number };
}

export interface WorldDebugInfo {
  viewport: ViewportState;
  radiusBounds: { min: number; max: number };
  activeLod: { minRadius: number; layerName: string };
  totalChunksCached: number;
  totalChunksPending: number;
  totalMemoryEstimate: string;
  layers: LayerDebugInfo[];
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------

export class World {
  private readonly config: Required<WorldConfig> & { accessPolicy: AccessPolicy };
  private readonly radiusBounds: { min: number; max: number };

  private viewport: ViewportState = { centerX: 0, centerY: 0, radius: 0 };
  private activeLodIndex = 0;
  private visibleChunks = new Set<ChunkKey>();

  /** All layers in dependency-order (topological, roots first). */
  private readonly allLayers: AnyLayer[];

  constructor(config: WorldConfig) {
    if (config.lod.length === 0) throw new Error('World requires at least one LoD entry.');

    // Sort lod ascending
    const lod = [...config.lod].sort((a, b) => a.minRadius - b.minRadius);

    // Derive radius bounds
    const derivedMin = lod[0].minRadius * 0.9;
    const derivedMax = lod[lod.length - 1].minRadius * 1.1;
    const radiusBounds = config.radiusBounds ?? { min: derivedMin, max: derivedMax };

    this.config = {
      ...config,
      lod,
      accessPolicy: config.accessPolicy ?? defaultAccessPolicy,
      radiusBounds,
    };

    this.radiusBounds = radiusBounds;

    // Collect all unique layers via DFS from all leaf layers
    this.allLayers = this._collectLayers();

    // Validate DAG (cycle detection + scale compatibility)
    this._validateDag();

    // Wire all layers (inject deps + access policy)
    this._wireLayers();
  }

  // ----- DAG utilities -----

  private _collectLayers(): AnyLayer[] {
    const seen = new Set<AnyLayer>();
    const order: AnyLayer[] = [];

    const visit = (layer: AnyLayer) => {
      if (seen.has(layer)) return;
      seen.add(layer);
      for (const dep of layer.getDependencies()) {
        visit(dep);
      }
      order.push(layer);
    };

    for (const entry of this.config.lod) {
      visit(entry.layer);
    }

    return order; // topological: dependencies before dependents
  }

  private _validateDag(): void {
    // Cycle detection via DFS with coloring
    const WHITE = 0, GRAY = 1, BLACK = 2;
    const color = new Map<AnyLayer, number>();

    const dfs = (layer: AnyLayer, stack: AnyLayer[]) => {
      color.set(layer, GRAY);
      for (const dep of layer.getDependencies()) {
        if (color.get(dep) === GRAY) {
          const cycle = [...stack, layer, dep].map((l) => l.name).join(' → ');
          throw new Error(`Cycle detected in layer DAG: ${cycle}`);
        }
        if (!color.has(dep) || color.get(dep) === WHITE) {
          dfs(dep, [...stack, layer]);
        }
        // Scale compatibility: dep.scale must be >= layer.scale
        if (dep.scale < layer.scale) {
          throw new Error(
            `Scale compatibility violation: "${layer.name}" (scale ${layer.scale}) ` +
              `depends on "${dep.name}" (scale ${dep.scale}). ` +
              `Dependencies must have equal or larger scale.`,
          );
        }
      }
      color.set(layer, BLACK);
    };

    for (const layer of this.allLayers) {
      if (!color.has(layer) || color.get(layer) === WHITE) {
        dfs(layer, []);
      }
    }
  }

  private _wireLayers(): void {
    // Each layer's _wire() needs to be called with its actual deps object.
    // We stored deps on the layer objects directly by having them declared in
    // the subclass constructor. The framework wires the access policy here.
    // Deps are already passed as constructor arguments to subclasses (see layer stubs).
    // We only need to inject the access policy.
    for (const layer of this.allLayers) {
      // Deps were set in the subclass constructor via _setDeps()
      layer._injectPolicy(this.config.accessPolicy);
    }
  }

  // ----- LoD selection -----

  private _selectLodIndex(radius: number): number {
    const lod = this.config.lod;
    // Find the last entry whose minRadius <= radius
    let idx = 0;
    for (let i = 0; i < lod.length; i++) {
      if (lod[i].minRadius <= radius) idx = i;
    }
    return idx;
  }

  getActiveLod(): LodEntry {
    return this.config.lod[this.activeLodIndex];
  }

  // ----- Visible chunk computation -----

  private _visibleChunkKeys(layer: AnyLayer, viewport: ViewportState): Set<ChunkKey> {
    const BASE_CHUNK_SIZE = 64; // meters
    const chunkSize = BASE_CHUNK_SIZE * layer.scale;
    const { centerX, centerY, radius } = viewport;

    const minCx = Math.floor((centerX - radius) / chunkSize);
    const maxCx = Math.floor((centerX + radius) / chunkSize);
    const minCy = Math.floor((centerY - radius) / chunkSize);
    const maxCy = Math.floor((centerY + radius) / chunkSize);

    const keys = new Set<ChunkKey>();
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        keys.add(chunkKey(cx, cy));
      }
    }
    return keys;
  }

  getVisibleChunks(): Array<{ cx: number; cy: number }> {
    return [...this.visibleChunks].map((key) => {
      const [cx, cy] = key.split(',').map(Number);
      return { cx, cy };
    });
  }

  // ----- setViewport -----

  setViewport(state: ViewportState): void {
    // 1. Clamp radius
    const clampedRadius = Math.max(
      this.radiusBounds.min,
      Math.min(this.radiusBounds.max, state.radius),
    );
    const viewport: ViewportState = { ...state, radius: clampedRadius };
    this.viewport = viewport;

    // 2. Select LoD
    const newLodIndex = this._selectLodIndex(clampedRadius);
    const lodChanged = newLodIndex !== this.activeLodIndex;

    if (lodChanged) {
      // 4. Release all chunks from the previous leaf layer
      const prevLeaf = this.config.lod[this.activeLodIndex].layer;
      for (const key of this.visibleChunks) {
        const [cx, cy] = key.split(',').map(Number);
        prevLeaf.release(cx, cy);
      }
      this.visibleChunks.clear();
      this.activeLodIndex = newLodIndex;
    }

    const activeLayer = this.config.lod[this.activeLodIndex].layer;

    // 3 & 5. Diff visible chunks
    const newVisible = this._visibleChunkKeys(activeLayer, viewport);

    // Chunks no longer visible → release
    for (const key of this.visibleChunks) {
      if (!newVisible.has(key)) {
        const [cx, cy] = key.split(',').map(Number);
        activeLayer.release(cx, cy);
      }
    }

    // Newly visible chunks → get
    for (const key of newVisible) {
      if (!this.visibleChunks.has(key)) {
        const [cx, cy] = key.split(',').map(Number);
        // Fire-and-forget; rendering picks up from cache each frame
        activeLayer.get(cx, cy).catch((err) => {
          console.error(`[World] Failed to load chunk (${cx},${cy}) from "${activeLayer.name}":`, err);
        });
      }
    }

    this.visibleChunks = newVisible;
  }

  // ----- Debug info -----

  getDebugInfo(): WorldDebugInfo {
    const activeLodEntry = this.config.lod[this.activeLodIndex];
    const leafName = activeLodEntry.layer.name;

    let totalCached = 0;
    let totalPending = 0;

    const layers: LayerDebugInfo[] = this.allLayers.map((layer) => {
      totalCached += layer.chunksCached;
      totalPending += layer.chunksPending;
      return {
        name: layer.name,
        scale: layer.scale,
        isLeaf: layer === activeLodEntry.layer,
        chunksCached: layer.chunksCached,
        chunksPending: layer.chunksPending,
        refCountStats: layer.refCountStats,
      };
    });

    // Very rough memory estimate: 200 bytes per chunk entry average
    const estimatedBytes = totalCached * 200;
    const totalMemoryEstimate =
      estimatedBytes < 1024 * 1024
        ? `${(estimatedBytes / 1024).toFixed(1)} KB`
        : `${(estimatedBytes / (1024 * 1024)).toFixed(2)} MB`;

    return {
      viewport: this.viewport,
      radiusBounds: this.radiusBounds,
      activeLod: { minRadius: activeLodEntry.minRadius, layerName: leafName },
      totalChunksCached: totalCached,
      totalChunksPending: totalPending,
      totalMemoryEstimate,
      layers,
    };
  }
}
