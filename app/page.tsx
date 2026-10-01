"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import WorkspaceScene from "@/components/WorkspaceScene";
import { getStackHeight, parseInitialWorkspace, type InitialWorkspace, type Selection } from "@/lib/workspace";

const distributionNames: Record<number, string> = {
  0: "Empty",
  1: "Single",
  2: "Double",
  3: "Triple",
  4: "Quadruple",
  5: "Quintuple",
};

export default function Home() {
  const [map, setMap] = useState<InitialWorkspace | null>(null);
  const [fileName, setFileName] = useState("Loading sample map…");
  const [isSample, setIsSample] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const applyMap = useCallback((parsed: InitialWorkspace, name: string, sample: boolean) => {
    setMap(parsed);
    setFileName(name);
    setIsSample(sample);
    setSelection(null);
    setError("");
    setResetKey((current) => current + 1);
  }, []);

  const loadSample = useCallback(async () => {
    try {
      const response = await fetch("/initialisation_aleatoire.json", { cache: "no-store" });
      if (!response.ok) throw new Error("The bundled sample map could not be loaded.");
      const parsed = parseInitialWorkspace(await response.json());
      applyMap(parsed, "initialisation_aleatoire.json", true);
    } catch (loadError) {
      setMap(null);
      setFileName("No map loaded");
      setError(loadError instanceof Error ? loadError.message : "The sample map could not be loaded.");
    }
  }, [applyMap]);

  useEffect(() => {
    void loadSample();
  }, [loadSample]);

  const importFile = useCallback(async (file: File) => {
    try {
      if (!file.name.toLowerCase().endsWith(".json")) {
        throw new Error("Choose a .json initial map file.");
      }
      const parsed = parseInitialWorkspace(JSON.parse(await file.text()));
      applyMap(parsed, file.name, false);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "The file could not be read.");
    }
  }, [applyMap]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (file) void importFile(file);
    event.currentTarget.value = "";
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void importFile(file);
  };

  const handleSelection = useCallback((next: Selection | null) => {
    setSelection(next);
  }, []);

  const stats = useMemo(() => {
    if (!map) return null;
    const heights = map.stacks.map(getStackHeight);
    const placed = heights.reduce((sum, height) => sum + height, 0);
    return {
      placed,
      empty: heights.filter((height) => height === 0).length,
      occupied: heights.filter((height) => height > 0).length,
      maxHeight: Math.max(0, ...heights),
      distribution: Array.from({ length: map.layout.maxLevels + 1 }, (_, height) => ({
        height,
        count: heights.filter((value) => value === height).length,
      })),
    };
  }, [map]);

  const selectedStack = map?.stacks.find((stack) => stack.code === selection?.stackCode) ?? null;
  const selectedHeight = selectedStack ? getStackHeight(selectedStack) : 0;
  const selectedContainers = selectedStack?.levels.filter((id): id is string => id !== null) ?? [];

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /><span /></div>
          <div className="brand-copy">
            <strong>PORTIQUE</strong>
            <span>WORKSPACE VIEWER</span>
          </div>
        </div>
        <div className="topbar-center"><span className="status-dot" /> Initial state preview</div>
        <div className="topbar-actions">
          <span className="local-badge">LOCAL</span>
          <button className="button button-primary" onClick={() => fileInputRef.current?.click()}>
            <span className="button-plus">＋</span> Import JSON
          </button>
          <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleFileChange} hidden />
        </div>
      </header>

      <div className="page-content">
        <section className="page-heading">
          <div>
            <div className="eyebrow"><span className="eyebrow-line" /> INITIAL WORKSPACE</div>
            <h1>Container map</h1>
            <p className="page-subtitle">Inspect your starting layout in a navigable 3D view.</p>
          </div>
          <div className="file-summary">
            <div className="file-icon" aria-hidden="true">{`{ }`}</div>
            <div className="file-summary-copy">
              <span className="file-caption">{isSample ? "SAMPLE INITIALIZATION" : "IMPORTED FILE"}</span>
              <strong title={fileName}>{fileName}</strong>
              <span>{map?.randomSeed ? `Seed ${map.randomSeed} · ` : ""}Millimeters</span>
            </div>
            <button className="text-button" onClick={() => fileInputRef.current?.click()} aria-label="Choose another JSON file">Change</button>
          </div>
        </section>

        {error && <div className="error-banner" role="alert"><span>!</span>{error}</div>}

        {map && stats ? (
          <>
            <section className="metric-grid" aria-label="Workspace summary">
              <article className="metric-card metric-card-highlight">
                <div className="metric-icon metric-icon-teal">▦</div>
                <div className="metric-copy"><span>Containers placed</span><strong>{stats.placed}<small> / {map.containers.length}</small></strong></div>
                <span className="metric-foot">UNIQUE IDS</span>
              </article>
              <article className="metric-card">
                <div className="metric-icon metric-icon-blue">⌗</div>
                <div className="metric-copy"><span>Base positions</span><strong>{map.stacks.length}<small> positions</small></strong></div>
                <span className="metric-foot">{map.layout.columnsX} × {map.layout.rowsY} GRID</span>
              </article>
              <article className="metric-card">
                <div className="metric-icon metric-icon-gold">◌</div>
                <div className="metric-copy"><span>Occupied piles</span><strong>{stats.occupied}<small> / {map.stacks.length}</small></strong></div>
                <span className="metric-foot">{stats.empty} EMPTY</span>
              </article>
              <article className="metric-card">
                <div className="metric-icon metric-icon-violet">↥</div>
                <div className="metric-copy"><span>Tallest pile</span><strong>{stats.maxHeight}<small> levels</small></strong></div>
                <span className="metric-foot">MAX {map.layout.maxLevels} LEVELS</span>
              </article>
            </section>

            <section className="dashboard-grid">
              <article className="viewer-card">
                <div className="viewer-header">
                  <div>
                    <div className="eyebrow">SPATIAL VIEW <span className="live-tag"><i /> READY</span></div>
                    <h2>Storage workspace</h2>
                    <p>{map.workspace.lengthXMm} × {map.workspace.widthYMm} mm <span className="dot-separator">·</span> {map.containerDimensions.lengthXMm} × {map.containerDimensions.widthYMm} × {map.containerDimensions.heightZMm} mm containers</p>
                  </div>
                  <button className="button button-secondary" onClick={() => setResetKey((current) => current + 1)}>
                    <span className="reset-icon">⟳</span> Reset view
                  </button>
                </div>

                <div
                  className={`scene-wrap${isDragging ? " scene-wrap-dragging" : ""}`}
                  onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
                  onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false); }}
                  onDrop={handleDrop}
                >
                  <WorkspaceScene map={map} onSelect={handleSelection} resetKey={resetKey} />
                  {isDragging && <div className="drop-overlay"><div className="drop-overlay-icon">↓</div><strong>Drop your JSON map</strong><span>The new initial state will replace this view.</span></div>}
                  <div className="scene-caption scene-caption-top"><span className="caption-pulse" /> 3D WORKSPACE <span className="caption-divider" /> {map.layout.columnsX} COLUMNS × {map.layout.rowsY} ROWS</div>
                  <div className="scene-caption scene-caption-bottom">Drag to orbit <b>·</b> Scroll to zoom <b>·</b> Select a pile for details</div>
                  <div className="axis-x"><span>X</span> 0 — {map.workspace.lengthXMm} mm</div>
                  <div className="axis-y"><span>Y</span> 0 — {map.workspace.widthYMm} mm</div>
                </div>
                <div className="viewer-footer">
                  <div className="legend"><span className="legend-swatch" /> Container <span className="legend-empty" /> Empty position</div>
                  <div className="footer-dimensions"><span>↔ X</span> {map.workspace.lengthXMm} mm <span className="footer-divider" /> <span>↕ Y</span> {map.workspace.widthYMm} mm</div>
                </div>
              </article>

              <aside className="inspector-column">
                <article className="inspector-card selection-card">
                  <div className="panel-heading">
                    <div><div className="eyebrow">INSPECTOR</div><h2>Selection</h2></div>
                    {selection && <span className="selected-indicator">SELECTED</span>}
                  </div>
                  {selectedStack ? (
                    <div className="selection-details">
                      <div className="selection-title-row">
                        <div className="stack-symbol">{selectedHeight === 0 ? "○" : "▤"}</div>
                        <div><span className="mini-label">BASE POSITION</span><strong>{selectedStack.code}</strong></div>
                      </div>
                      <div className="detail-grid">
                        <div><span>Position X</span><strong>{selectedStack.xMm} <small>mm</small></strong></div>
                        <div><span>Position Y</span><strong>{selectedStack.yMm} <small>mm</small></strong></div>
                        <div><span>Pile height</span><strong>{selectedHeight} <small>/ {map.layout.maxLevels}</small></strong></div>
                        <div><span>Available levels</span><strong>{map.layout.maxLevels - selectedHeight}</strong></div>
                      </div>
                      {selection?.containerId ? (
                        <div className="selected-container">
                          <span className="selected-container-swatch" />
                          <div><span className="mini-label">CONTAINER · LEVEL {selection.level}</span><strong>{selection.containerId}</strong></div>
                        </div>
                      ) : selectedContainers.length > 0 ? (
                        <div className="stack-list"><span className="mini-label">CONTAINERS · BOTTOM TO TOP</span><div>{selectedContainers.map((id, index) => <span className="container-chip" key={id}><i>{index + 1}</i>{id}</span>)}</div></div>
                      ) : (
                        <div className="empty-location-note">This base position is empty and available.</div>
                      )}
                    </div>
                  ) : (
                    <div className="selection-empty"><div className="selection-empty-icon">⌖</div><strong>No position selected</strong><p>Click a container or an empty marker in the 3D map to inspect its location.</p></div>
                  )}
                </article>

                <article className="inspector-card distribution-card">
                  <div className="panel-heading"><div><div className="eyebrow">INITIAL STATE</div><h2>Pile distribution</h2></div><span className="distribution-total">{map.stacks.length}<small> total</small></span></div>
                  <div className="distribution-list">
                    {stats.distribution.map(({ height, count }) => {
                      const percent = map.stacks.length > 0 ? (count / map.stacks.length) * 100 : 0;
                      return (
                        <div className="distribution-row" key={height}>
                          <span className="distribution-name"><i className={`height-dot height-${height}`} />{distributionNames[height] ?? `${height} levels`}</span>
                          <div className="distribution-track"><span style={{ width: `${percent}%` }} /></div>
                          <strong>{count}</strong>
                        </div>
                      );
                    })}
                  </div>
                  <div className="distribution-foot"><span>◈</span> Stacks are read from bottom to top</div>
                </article>

                <article className="source-card">
                  <div className="source-icon">JSON</div>
                  <div><strong>Local preview</strong><p>Your file is processed in this browser. Nothing is uploaded.</p></div>
                  <span className="source-check">✓</span>
                </article>
              </aside>
            </section>

            <footer className="page-footer"><span>PORTIQUE <i>·</i> INITIAL STATE VIEWER</span><span>WORKSPACE ORIGIN <b>LOWER LEFT</b></span></footer>
          </>
        ) : (
          <section className="empty-state-card">
            <div className="empty-state-icon">{`{ }`}</div>
            <div className="eyebrow">WAITING FOR A MAP</div>
            <h2>Import an initial workspace JSON</h2>
            <p>Choose your initialization file to build an interactive 3D view of the workspace and its container piles.</p>
            <button className="button button-primary" onClick={() => fileInputRef.current?.click()}>Choose JSON file</button>
            <span className="empty-state-hint">Expected format: positions, containers, dimensions, and levels in millimeters.</span>
          </section>
        )}
      </div>
    </main>
  );
}
