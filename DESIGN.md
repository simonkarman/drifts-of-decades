# Drifts of Decades — Design Document

> Greatness is just a moment in the drift.

> **Current status:** Milestones 1–5 complete. Layer Engine, World & LoD, Noise Layers, Derived Layers, Canvas Viewport all implemented. Starting Milestone 6 — Rich Layers.



Drifts of Decades is an **infinitely explorable procedural world**. The world is built from a layered generation system where higher-level layers (forests, settlements, rivers) depend on lower-level layers (landmass, temperature, humidity). The map is explored freely by panning and zooming.

The world engine is designed as a **hosted API** — a self-contained system that can run anywhere: in the browser, in a Node.js server, or split across both. The initial implementation runs entirely client-side for simplicity, but the architecture deliberately keeps world logic decoupled from transport so that generation can be moved server-side (or shared between client and server) without redesigning the core.

---

## 2. Core Concept: The Layer System

The world is generated lazily through a **dependency graph of layers**. Each layer:

- Covers the infinite 2D plane, divided into **chunks** of a fixed grid size.
- Produces a typed **resource** for each chunk (e.g. `Tree[]`, `number`, `Landmass`).
- Declares its **dependencies** — other layers whose data it needs before it can generate.
- Is only computed **on demand** and cached forever after.

When a chunk at the "deepest" layer is needed, the system walks the dependency graph upward and loads whatever is missing — then caches everything along the way so that moving one chunk over reuses most of the already-loaded data.

---

## 3. Technology Stack

| Concern | Choice |
|---|---|
| Language | TypeScript (strict) |
| Runtime | Browser (initial); architecture supports Node.js hosting |
| UI Framework | React + Vite |
| Rendering | HTML Canvas (2D) |
| Noise / RNG | Seeded deterministic (e.g. `simplex-noise` or custom) |

The world engine (`World`, all `Layer` subclasses, caching, LoD logic) has **no browser dependencies** — it is pure TypeScript with no DOM or `window` references. This means the same code can run in Node.js unchanged. The only browser-specific code lives in the render layer and the React viewport component.

When hosted server-side, `setViewport()` becomes a remote call and chunk data is streamed to the client rather than generated locally. The `World` API surface (`setViewport`, `getDebugInfo`, LoD config) remains identical regardless of where generation runs.

---

## 4. Chunk Coordinates

The world uses an infinite integer grid. A chunk is identified by `(cx, cy)` where both are unbounded signed integers.

```
  ...  (-1,1)  (0,1)  (1,1)  ...
  ...  (-1,0)  (0,0)  (1,0)  ...
  ...  (-1,-1) (0,-1) (1,-1) ...
```

Each layer defines its own **scale** — the number of world-space "base units" one of its chunks covers. Scale must be a positive integer multiple of the base unit. A layer with scale 4 means one of its chunks covers the same area as 4×4 base chunks.

Larger scale = fewer, coarser chunks. Dependencies must always have equal or larger scale than the layer depending on them (coarse-to-fine generation order).

---

## 5. Layer API Design

### 5.1 Core Interface

Each layer is a class that extends a generic `Layer<TOutput, TDeps>` base. `TOutput` is the type this layer produces per chunk. `TDeps` is a record mapping dependency names to layer instances.

```typescript
export class ForestLayer extends Layer<Tree[], {
  landmass: LandmassLayer;
  temperature: TemperatureLayer;
  humidity: HumidityLayer;
}> {
  readonly scale = 1; // one forest chunk = one base chunk

  async generate(cx: number, cy: number): Promise<Tree[]> {
    const landmass = await this.dep('landmass').get(cx, cy);
    const temp     = await this.dep('temperature').get(cx, cy);
    const humid    = await this.dep('humidity').get(cx, cy);

    // landmass: Landmass, temp: number, humid: number
    // compute and return Tree[] for this chunk
    return computeTrees(cx, cy, landmass, temp, humid);
  }
}
```

The public API for consumers is also async:

```typescript
const trees: Tree[] = await forestLayer.get(3, -2);
```

### 5.2 Neighbor Access

`this.dep('landmass').get(cx, cy)` also supports neighbor reads:

```typescript
const northNeighbor = await this.dep('landmass').get(cx, cy + 1);
const ring = await this.dep('landmass').getNeighborhood(cx, cy, radius);
```

Every `get()` call is a cache-first lookup. If the chunk is not yet generated, it is generated asynchronously, recursively. This means calling `get()` on a dependency will itself trigger that dependency's dependencies, all the way up the graph, with `await` at each step.

Neighbor reads are **bounded** by the world's `accessPolicy`. The default policy allows reads within a radius of 1 chunk from the chunk currently being generated. Policies are configurable per layer or globally:

```typescript
const world = new World({
  accessPolicy: (generatingLayer, generatingChunk, requestedChunk) => {
    const dist = chebyshevDistance(generatingChunk, requestedChunk);
    return dist <= 2; // allow reads up to 2 chunks away
  }
});
```

A policy violation throws at runtime so it is caught early during development.

### 5.3 Scale Mapping

When a layer with scale 1 accesses a dependency with scale 4, coordinates are automatically mapped:

```typescript
// ForestLayer (scale 1) accessing ClimateZoneLayer (scale 4)
// chunk (3, 3) in scale-1 space → chunk (0, 0) in scale-4 space
const zone = await this.dep('climateZone').get(cx, cy); // coordinate mapping is transparent
```

The framework maps `(cx, cy) → (floor(cx / factor), floor(cy / factor))` automatically, where `factor = dep.scale / this.scale`.

**Scale compatibility rule** (enforced at startup): a dependency's `scale` must be ≥ the depending layer's `scale`. You can only depend on layers that are coarser or equal in resolution — never finer. This ensures the generation order is always coarse → fine, preventing circular scale dependencies.

### 5.4 The Dependency Graph (not a tree)

Dependencies form a **directed acyclic graph (DAG)**, not a strict tree. Multiple layers can share the same dependency:

```
ElevationLayer (scale 4)
    ├── used by: RiverLayer (scale 1)
    └── used by: BiomeLayer (scale 2)
                    └── used by: ForestLayer (scale 1)
```

When `ForestLayer` needs chunk (0,0) and `RiverLayer` also needs chunk (0,0), both share the same cached `ElevationLayer` chunk. The cache is per-layer-per-chunk — there is no redundant computation.

---

## 6. Caching & Lazy Loading

### 6.1 Cache

Each layer instance holds a `Map<string, TOutput>` where the key is `"cx,cy"`. Once a chunk is generated it is never regenerated (the world is static).

### 6.2 Load Lifecycle

```
await get(cx, cy)
  └── cache hit? → return cached value immediately (increment ref count)
  └── cache miss:
        check accessPolicy — throw if this read is not permitted
        if another Promise for this chunk is already in flight → await that (dedup)
        kick off all dependency fetches concurrently:
          await Promise.all(deps.map(dep => dep.get(mapped_cx, mapped_cy)))
        result = await generate(cx, cy)   ← user's async generate function
        store result in cache, initialise ref count = 0
        return result
```

The **in-flight deduplication** step is important: if two consumers simultaneously request the same chunk, only one `generate()` call is made and both awaiters receive the same result. This is implemented by storing `Promise<TOutput>` in the cache as soon as generation starts, not only when it completes.

Because each dependency is independently cache-first, there is no ordering requirement between them — they can all be requested simultaneously via `Promise.all`. Any that are already cached resolve instantly; any that are in-flight are deduplicated automatically; only genuine cache misses do real work.

### 6.3 The "Pyramid" Shape

When the viewport shows chunk `(0, 0)` at the leaf layer (e.g. `ForestLayer`), the following gets loaded (example with 3 layers):

```
ForestLayer (scale 1):       (0,0) and neighbors
  └── BiomeLayer (scale 2):  (0,0) → maps to coarser chunk, + its neighbors
        └── ElevationLayer (scale 4): coarser again, + its neighbors
```

When the viewport shifts one chunk to `(1, 0)`, most of this pyramid is already cached. Only the right-edge column of each layer needs new generation. The cache effectively acts as a sliding window with no explicit eviction needed for a static world.

### 6.4 Cache Eviction via Reference Counting

The cache uses **reference counting** to know when a chunk — at any layer — is no longer needed.

**Rules:**
- When a chunk is loaded into cache its ref count starts at **0**.
- When chunk `A` at layer `L` is loaded, it increments the ref count of every dependency chunk it used during `generate()`. The framework records this set automatically — every `dep.get()` call during generation registers a dependency edge `A → dep_chunk`.
- When a leaf-layer chunk is **unloaded** (viewport moved away), it decrements the ref count of every dependency chunk it holds a reference to. If a dependency chunk's ref count reaches 0, it is evicted — which in turn decrements *its* dependencies, cascading up the graph.

**Viewport-driven unloading:**

Eviction is triggered by two events:
1. **Panning** — chunks that scroll out of the visible radius are `release()`d.
2. **LoD switch** — when the active leaf layer changes (zoom crosses a threshold), *all* chunks from the previous leaf layer are immediately `release()`d before loading from the new leaf layer.

In both cases, because intermediate layers are shared via ref counting, any upstream chunk that is still referenced by the new leaf layer's loaded chunks is automatically retained. Shared intermediate work is never thrown away unnecessarily.

**Why reference counting and not render-key tagging?**
Tagging would require the framework to intercept every `dep.get()` call during every render frame — not just during initial generation — to stay accurate. Reference counting only needs to track edges at generation time, which is a single well-defined moment. It is also more correct: a dependency chunk can be shared by multiple leaf chunks at varying scales, and ref counting handles that naturally.

---

## 7. Viewport, LoD & Rendering

### 7.1 Viewport State

The client communicates its current view to the world as a **position + radius**, not as a raw chunk list. The world owns all logic for determining which chunks to load or evict.

```typescript
interface ViewportState {
  centerX: number; // world-space, meters
  centerY: number; // world-space, meters
  radius:  number; // world-space, meters — half-width of the visible area
}
```

`radius` increases as the player zooms out. The world uses it to select the appropriate **Level of Detail (LoD)** and to compute the bounded set of visible chunks.

### 7.2 Level of Detail (LoD)

The `World` is configured with an ordered list of LoD levels. Each level binds a leaf layer to a minimum radius threshold. The world picks the **coarsest leaf layer whose `minRadius` is ≤ the current radius** — i.e. the finest detail that still makes sense at the current zoom.

```typescript
const world = new World({
  seed: 42,
  lod: [
    { minRadius:    0, layer: settlementLayer }, // zoomed in: full detail
    { minRadius:  500, layer: forestLayer      }, // medium zoom
    { minRadius: 2000, layer: biomeLayer       }, // zoomed out: biome overview
    { minRadius: 8000, layer: elevationLayer   }, // continent view
  ],
  accessPolicy: ...,
});
```

The list must be sorted by `minRadius` ascending. At radius 0 the finest layer is always active; as radius grows, coarser leaf layers take over.

**Radius bounds** are derived automatically from the LoD config:
- `minRadius` is clamped to **90% of the first LoD level's `minRadius`** (i.e. 90% of 0 = 0 by default for the finest level).
- `maxRadius` defaults to **110% of the last LoD level's `minRadius`**.
- Both can be overridden explicitly in the `World` config.

```typescript
const world = new World({
  // ...
  radiusBounds: { min: 0, max: 12000 }, // optional explicit override
});
```

Any `radius` passed to `setViewport()` is silently clamped to `[minRadius, maxRadius]` — no error, just clamped.

Note that intermediate layers (e.g. `BiomeLayer`, `ElevationLayer`) are naturally shared between LoD levels — they are not recomputed when switching LoDs, only the leaf changes.

### 7.3 World API

The single entry point for the client is:

```typescript
world.setViewport({ centerX, centerY, radius }); // radius is clamped to radiusBounds
```

Internally this does everything:
1. Clamps `radius` to `[radiusBounds.min, radiusBounds.max]`.
2. Selects the active LoD leaf layer from the `lod` config.
3. Computes the set of visible chunks for that layer's scale from the given center + radius.
4. If the LoD level changed since the last call:
   - `release()` all chunks from the previous leaf layer → cascades ref-count eviction.
   - Clears the previous pending set.
5. Diffs the new visible chunk set against the current one:
   - Chunks no longer visible → `release()`.
   - Newly visible chunks → `get()` → added to pending set.

The client never calls `get()` or `release()` directly — `setViewport()` is the only API surface.

**Debug info** is available at any time via:

```typescript
const info: WorldDebugInfo = world.getDebugInfo();
```

`WorldDebugInfo` exposes:

```typescript
interface WorldDebugInfo {
  // Viewport
  viewport:        ViewportState;         // current { centerX, centerY, radius }
  radiusBounds:    { min: number; max: number };
  activeLod:       { minRadius: number; layerName: string };

  // Across all layers
  totalChunksCached:  number;  // sum of cached chunks across every layer
  totalChunksPending: number;  // sum of in-flight promises across every layer
  totalMemoryEstimate: string; // rough human-readable estimate, e.g. "4.2 MB"

  // Per-layer breakdown
  layers: LayerDebugInfo[];
}

interface LayerDebugInfo {
  name:          string;   // layer class name or user-assigned label
  scale:         number;
  isLeaf:        boolean;  // true if currently the active LoD leaf
  chunksCached:  number;
  chunksPending: number;
  refCountStats: {
    min: number;
    max: number;
    mean: number;
  };
}
```

`getDebugInfo()` is cheap — it reads counters maintained incrementally by the cache, not computed on demand.

### 7.4 Rendering Pipeline

The renderer is given the current `ViewportState` and the active LoD leaf layer each frame. It draws from the layer's cache for whatever is available, and placeholders for what is still pending.

```
on viewport change:
  world.setViewport({ centerX, centerY, radius })
  ← world handles all load/evict/LoD-switch logic internally

each animation frame:
  lod    = world.getActiveLod()             ← current leaf layer + its scale
  chunks = world.getVisibleChunks()         ← the current bounded visible set

  for each chunk in chunks:
    data = lod.layer.getCached(cx, cy)
    if data   → renderChunk(ctx, lod.layer, cx, cy, data)
    if !data  → renderPlaceholder(ctx, cx, cy)   ← e.g. grey tile with "(cx,cy)"
```

Each leaf layer has its own `renderChunk` function registered with the renderer. Intermediate layers are never rendered directly.

### 7.5 Pan & Zoom

- **Pan**: mouse drag or arrow keys → update `centerX / centerY`.
- **Zoom**: scroll wheel → update `radius`.
- Both call `world.setViewport()` on change.
- **Minimap** (future): renders the world at the coarsest LoD level regardless of current zoom.

---

## 8. Example Layer Stack (planned)

Layers are listed from least dependent (top) to most dependent (bottom). Layers marked **[LoD leaf]** are registered as leaf layers at a specific zoom radius.

| Layer | Scale | Output | Dependencies | LoD leaf at |
|---|---|---|---|---|
| `ElevationLayer` | 8 | `number` (0–1) | *(none)* | radius ≥ 8000 |
| `TemperatureLayer` | 8 | `number` (0–1) | *(none)* | — |
| `HumidityLayer` | 8 | `number` (0–1) | *(none)* | — |
| `LandmassLayer` | 4 | `'ocean' \| 'land'` | `ElevationLayer` | — |
| `BiomeLayer` | 2 | `Biome` enum | `LandmassLayer`, `TemperatureLayer`, `HumidityLayer` | radius ≥ 2000 |
| `RiverLayer` | 1 | `RiverSegment[]` | `ElevationLayer`, `LandmassLayer` | — |
| `ForestLayer` | 1 | `Tree[]` | `BiomeLayer`, `HumidityLayer` | radius ≥ 500 |
| `SettlementLayer` | 1 | `Settlement \| null` | `BiomeLayer`, `RiverLayer`, `ForestLayer` | radius ≥ 0 |

Note that `ForestLayer` and `RiverLayer` are *also* direct dependencies of `SettlementLayer`, so at the finest LoD their chunks are loaded as part of the pyramid anyway — switching to `ForestLayer` as the leaf simply means those chunks are already cached.

The LoD config for this stack:

```typescript
lod: [
  { minRadius:    0, layer: settlementLayer },
  { minRadius:  500, layer: forestLayer     },
  { minRadius: 2000, layer: biomeLayer      },
  { minRadius: 8000, layer: elevationLayer  },
]
```

---

## 9. Repository Structure

```
drifts-of-decades/
└── src/
    ├── world/
    │   ├── layer.ts          # Layer<TOutput, TDeps> base class + cache + get()
    │   ├── registry.ts       # Layer registry / world root that wires layers together
    │   └── layers/
    │       ├── elevation.ts
    │       ├── temperature.ts
    │       ├── humidity.ts
    │       ├── landmass.ts
    │       ├── biome.ts
    │       ├── river.ts
    │       ├── forest.ts
    │       └── settlement.ts
    ├── render/
    │   ├── canvas.ts         # Canvas setup, animation loop
    │   ├── viewport.ts       # Viewport state + chunk visibility math
    │   └── renderers/        # Per-layer or per-data-type render functions
    ├── App.tsx
    └── main.tsx
```

---

## 10. Decisions

| Question | Decision |
|---|---|
| Async generation | **Yes** — `generate()` returns `Promise<TOutput>`, `get()` returns `Promise<TOutput>`. This keeps the main thread free during expensive generation and allows yielding between layers. |
| Dirty / invalidation | Not in scope for now. The world is static; every cached value is permanent. |
| Chunk sizing | No pixel-based sizing. The world is metric. Default chunk size is **64×64 meters**. Layers are not required to use a grid internally — their output is just a typed value for that region. |
| Dependency validation | Yes, **at startup** (runtime DAG validation: cycle detection + scale compatibility). Compile-time safety via TypeScript generics where possible (see §5). Scale compatibility means: a dependency's scale must be ≥ the depending layer's scale — you can only depend upward (coarser or equal), never downward (finer). |
| Radius bounds | Derived automatically from the LoD config: min defaults to 90% of the first level's `minRadius`, max to 110% of the last level's `minRadius`. Explicitly overridable via `radiusBounds` in the `World` config. Radius is silently clamped — no error thrown. |
| Debug info | `world.getDebugInfo()` returns a `WorldDebugInfo` snapshot: current viewport + active LoD, total cached/pending chunk counts across all layers, estimated memory, and a per-layer breakdown (name, scale, isLeaf, cached, pending, ref count stats). All counters are maintained incrementally — `getDebugInfo()` itself is O(1). |
| Level of Detail | Configured as an ordered list of `{ minRadius, layer }`. The world selects the coarsest leaf layer whose `minRadius ≤ current radius`. On LoD switch, the previous leaf layer's chunks are immediately evicted; shared intermediate chunks are retained via ref counting. |
| Visuals (initial) | No rendering polish needed. A debug view per leaf layer showing chunk coords + JSON output is sufficient for the first milestones. Each leaf layer registers its own `renderChunk` function. |

---

## 11. Milestones

| # | Milestone | Description |
|---|---|---|
| 1 | **Layer Engine** | `Layer` base class, `get()` / `release()`, async caching with in-flight dedup, `Promise.all` dependency fetching, ref counting, access policy |
| 2 | **World & LoD** | `World` class with `setViewport()`, radius clamping, LoD config, DAG validation, `getDebugInfo()` |
| 3 | **Noise Layers** | `ElevationLayer`, `TemperatureLayer`, `HumidityLayer` using seeded noise |
| 4 | **Derived Layers** | `LandmassLayer`, `BiomeLayer` depending on noise layers |
| 5 | **Canvas Viewport** | React canvas, pan/zoom via `setViewport()`, debug render (coords + JSON), placeholder tiles |
| 6 | **Rich Layers** | `RiverLayer`, `ForestLayer`, `SettlementLayer` |
| 7 | **LoD Switching** | Multiple leaf layers registered, zoom-driven LoD transitions, per-leaf render functions |
| 8 | **Visual Polish** | Color schemes, icons, zoom-aware detail rendering |
