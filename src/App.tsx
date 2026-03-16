import { useState, useEffect, useCallback, useRef } from 'react';
import { createWorld } from './world/registry';
import { WorldCanvas } from './WorldCanvas';
import type { ViewportState, WorldDebugInfo } from './world/world';
import './App.css';

const { world, biomeLayer, elevationLayer } = createWorld(42);

const INITIAL_VIEWPORT: ViewportState = { centerX: 0, centerY: 0, radius: 512 };

function App() {
  const [viewport, setViewport] = useState<ViewportState>(INITIAL_VIEWPORT);
  const [debug, setDebug] = useState<WorldDebugInfo | null>(null);
  const [showDebug, setShowDebug] = useState(true);
  const debugTickRef = useRef<number>(0);

  // Update world on viewport change
  const handleViewportChange = useCallback((v: ViewportState) => {
    setViewport(v);
    world.setViewport(v);
  }, []);

  // Initial viewport set
  useEffect(() => {
    world.setViewport(INITIAL_VIEWPORT);
  }, []);

  // Poll debug info
  useEffect(() => {
    const tick = () => {
      setDebug(world.getDebugInfo());
      debugTickRef.current = requestAnimationFrame(tick);
    };
    debugTickRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(debugTickRef.current);
  }, []);

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', position: 'relative', background: '#111' }}>
      <WorldCanvas
        world={world}
        biomeLayer={biomeLayer}
        elevationLayer={elevationLayer}
        viewport={viewport}
        onViewportChange={handleViewportChange}
      />

      {/* Toggle debug overlay */}
      <button
        onClick={() => setShowDebug((s) => !s)}
        style={{
          position: 'absolute', top: 8, right: 8,
          background: 'rgba(0,0,0,0.6)', color: '#ccc',
          border: '1px solid #444', borderRadius: 4,
          padding: '4px 10px', cursor: 'pointer', fontFamily: 'monospace', fontSize: 12,
        }}
      >
        {showDebug ? 'Hide' : 'Show'} debug
      </button>

      {showDebug && debug && (
        <div style={{
          position: 'absolute', top: 8, left: 8,
          background: 'rgba(0,0,0,0.72)', color: '#ccc',
          fontFamily: 'monospace', fontSize: 11,
          padding: '10px 14px', borderRadius: 6,
          border: '1px solid #333', maxWidth: 320,
          pointerEvents: 'none',
        }}>
          <div style={{ color: '#7ec8e3', marginBottom: 4, fontWeight: 'bold' }}>Drifts of Decades</div>
          <div>center: ({debug.viewport.centerX.toFixed(0)}, {debug.viewport.centerY.toFixed(0)}) m</div>
          <div>radius: {debug.viewport.radius.toFixed(0)} m</div>
          <div>radius bounds: [{debug.radiusBounds.min.toFixed(0)}, {debug.radiusBounds.max.toFixed(0)}]</div>
          <div>active LoD: <span style={{ color: '#a8e6a3' }}>{debug.activeLod.layerName}</span> (≥{debug.activeLod.minRadius}m)</div>
          <div style={{ marginTop: 6, marginBottom: 2, color: '#aaa' }}>cache</div>
          <div>chunks cached: {debug.totalChunksCached}</div>
          <div>chunks pending: {debug.totalChunksPending}</div>
          <div>est. memory: {debug.totalMemoryEstimate}</div>
          <div style={{ marginTop: 6, marginBottom: 2, color: '#aaa' }}>layers</div>
          {debug.layers.map((l) => (
            <div key={l.name} style={{ color: l.isLeaf ? '#ffe08a' : '#999', marginBottom: 1 }}>
              {l.isLeaf ? '▶ ' : '  '}
              {l.name} (&times;{l.scale}) &mdash; {l.chunksCached}c / {l.chunksPending}p
            </div>
          ))}
          <div style={{ marginTop: 6, color: '#555', fontSize: 10 }}>
            drag: pan &middot; scroll: zoom &middot; arrows: move &middot; +/&ndash;: zoom
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
