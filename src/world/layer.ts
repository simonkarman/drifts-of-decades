/**
 * layer.ts — Layer<TOutput, TDeps> base class
 *
 * - Async generation with in-flight deduplication
 * - Per-chunk cache
 * - Reference counting for cache eviction
 * - Coordinate mapping for cross-scale dependency access
 * - Access policy enforcement
 * - Dependency edge tracking
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ChunkKey = string; // "cx,cy"

export type AccessPolicy = (
  generatingLayerName: string,
  generatingChunk: { cx: number; cy: number },
  requestedChunk: { cx: number; cy: number },
  requestedLayerName: string,
) => boolean;

/** Default policy: Chebyshev distance ≤ 1 in caller coordinate space. */
export const defaultAccessPolicy: AccessPolicy = (
  _genLayerName,
  genChunk,
  reqChunk,
  _reqLayerName,
) => {
  const dx = Math.abs(genChunk.cx - reqChunk.cx);
  const dy = Math.abs(genChunk.cy - reqChunk.cy);
  return Math.max(dx, dy) <= 1;
};

export function chunkKey(cx: number, cy: number): ChunkKey {
  return `${cx},${cy}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyLayer = Layer<any>;

// ---------------------------------------------------------------------------
// DependencyProxy
// ---------------------------------------------------------------------------

export class DependencyProxy<TOutput> {
  private depLayer: Layer<TOutput>;
  private callerScale: number;
  private callerName: string;
  private callerChunk: { cx: number; cy: number };
  private accessPolicy: AccessPolicy;
  private edgeRecorder: (dep: AnyLayer, depKey: ChunkKey) => void;

  constructor(
    depLayer: Layer<TOutput>,
    callerScale: number,
    callerName: string,
    callerChunk: { cx: number; cy: number },
    accessPolicy: AccessPolicy,
    edgeRecorder: (dep: AnyLayer, depKey: ChunkKey) => void,
  ) {
    this.depLayer = depLayer;
    this.callerScale = callerScale;
    this.callerName = callerName;
    this.callerChunk = callerChunk;
    this.accessPolicy = accessPolicy;
    this.edgeRecorder = edgeRecorder;
  }

  private mapCoord(cx: number, cy: number): { cx: number; cy: number } {
    const factor = this.depLayer.scale / this.callerScale;
    return {
      cx: Math.floor(cx / factor),
      cy: Math.floor(cy / factor),
    };
  }

  async get(cx: number, cy: number): Promise<TOutput> {
    const mapped = this.mapCoord(cx, cy);

    if (!this.accessPolicy(this.callerName, this.callerChunk, { cx, cy }, this.depLayer.name)) {
      throw new Error(
        `Access policy violation: layer "${this.callerName}" at ` +
          `(${this.callerChunk.cx},${this.callerChunk.cy}) ` +
          `tried to read "${this.depLayer.name}" at (${cx},${cy}) ` +
          `(mapped: (${mapped.cx},${mapped.cy}))`,
      );
    }

    this.edgeRecorder(this.depLayer as AnyLayer, chunkKey(mapped.cx, mapped.cy));
    return this.depLayer.get(mapped.cx, mapped.cy);
  }

  async getNeighborhood(cx: number, cy: number, radius: number): Promise<TOutput[][]> {
    const results: TOutput[][] = [];
    for (let dy = -radius; dy <= radius; dy++) {
      const row: TOutput[] = [];
      for (let dx = -radius; dx <= radius; dx++) {
        row.push(await this.get(cx + dx, cy + dy));
      }
      results.push(row);
    }
    return results;
  }
}

// ---------------------------------------------------------------------------
// Layer base class
// ---------------------------------------------------------------------------

/**
 * TDeps is a record mapping dep names → their output type.
 * e.g. { elevation: number; landmass: Landmass }
 * Subclasses pass dep layer instances to super() keyed by the same names.
 */
export abstract class Layer<TOutput, TDeps extends Record<string, unknown> = Record<string, never>> {
  abstract readonly scale: number;

  get name(): string {
    return this.constructor.name;
  }

  // Dep layers stored as unknown; accessed via _getDepLayer() internally
  private readonly _depLayers: Record<string, AnyLayer>;

  constructor(depLayers: Record<string, AnyLayer> = {}) {
    this._depLayers = depLayers;
  }

  // Access policy injected by World
  private _accessPolicy: AccessPolicy = defaultAccessPolicy;

  _injectPolicy(policy: AccessPolicy): void {
    this._accessPolicy = policy;
  }

  /** Returns all direct dependency layer instances. */
  getDependencies(): AnyLayer[] {
    return Object.values(this._depLayers);
  }

  // ----- Cache -----
  private readonly _cache = new Map<ChunkKey, TOutput>();
  private readonly _inFlight = new Map<ChunkKey, Promise<TOutput>>();
  private readonly _refCounts = new Map<ChunkKey, number>();
  private readonly _depEdges = new Map<ChunkKey, Array<{ layer: AnyLayer; key: ChunkKey }>>();

  // ----- Subclass API -----

  /**
   * Subclasses implement this to produce a chunk value.
   *
   * Call `dep('name').get(cx, cy)` to read a dependency.
   * The `dep` function returns a `DependencyProxy<DepOutput>` where DepOutput
   * is `TDeps[K]`.
   */
  protected abstract generate(
    cx: number,
    cy: number,
    dep: <K extends string & keyof TDeps>(name: K) => DependencyProxy<TDeps[K]>,
  ): Promise<TOutput>;

  // ----- Public API -----

  async get(cx: number, cy: number): Promise<TOutput> {
    const key = chunkKey(cx, cy);

    if (this._cache.has(key)) return this._cache.get(key)!;
    if (this._inFlight.has(key)) return this._inFlight.get(key)!;

    const edges: Array<{ layer: AnyLayer; key: ChunkKey }> = [];

    const edgeRecorder = (depLayer: AnyLayer, depKey: ChunkKey) => {
      edges.push({ layer: depLayer, key: depKey });
    };

    const depAccessor = <K extends string & keyof TDeps>(name: K): DependencyProxy<TDeps[K]> => {
      const depLayer = this._depLayers[name];
      if (!depLayer) throw new Error(`Layer "${this.name}": unknown dependency "${name}"`);
      return new DependencyProxy<TDeps[K]>(
        depLayer as Layer<TDeps[K]>,
        this.scale,
        this.name,
        { cx, cy },
        this._accessPolicy,
        edgeRecorder,
      );
    };

    const promise = (async () => {
      const result = await this.generate(cx, cy, depAccessor);

      this._cache.set(key, result);
      this._refCounts.set(key, 0);
      this._depEdges.set(key, edges);

      for (const edge of edges) {
        edge.layer._incRef(edge.key);
      }

      this._inFlight.delete(key);
      return result;
    })();

    this._inFlight.set(key, promise);
    return promise;
  }

  getCached(cx: number, cy: number): TOutput | undefined {
    return this._cache.get(chunkKey(cx, cy));
  }

  isCached(cx: number, cy: number): boolean {
    return this._cache.has(chunkKey(cx, cy));
  }

  isPending(cx: number, cy: number): boolean {
    return this._inFlight.has(chunkKey(cx, cy));
  }

  release(cx: number, cy: number): void {
    this._decRef(chunkKey(cx, cy));
  }

  // ----- Ref counting -----

  _incRef(key: ChunkKey): void {
    this._refCounts.set(key, (this._refCounts.get(key) ?? 0) + 1);
  }

  _decRef(key: ChunkKey): void {
    const current = this._refCounts.get(key) ?? 0;
    if (current <= 1) {
      this._evict(key);
    } else {
      this._refCounts.set(key, current - 1);
    }
  }

  private _evict(key: ChunkKey): void {
    const edges = this._depEdges.get(key) ?? [];
    for (const edge of edges) {
      edge.layer._decRef(edge.key);
    }
    this._cache.delete(key);
    this._refCounts.delete(key);
    this._depEdges.delete(key);
  }

  // ----- Stats -----

  get chunksCached(): number { return this._cache.size; }
  get chunksPending(): number { return this._inFlight.size; }

  get refCountStats(): { min: number; max: number; mean: number } {
    const vals = [...this._refCounts.values()];
    if (vals.length === 0) return { min: 0, max: 0, mean: 0 };
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return { min, max, mean };
  }
}
