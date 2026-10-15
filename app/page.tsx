"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import WorkspaceScene from "@/components/WorkspaceScene";
import LiveCameraPanel from "@/components/LiveCameraPanel";
import { applyMoveToMap, evaluateMove, getSimulationLengthXMm, getStackHeight, getTruckBayDisplayPosition, parseInitialWorkspace, type InitialWorkspace, type MoveRequest, type PlannedMove, type Selection } from "@/lib/workspace";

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
  const [isDatabaseBacked, setIsDatabaseBacked] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [containerCode, setContainerCode] = useState("");
  const [destinationCode, setDestinationCode] = useState("");
  const [mapPickTarget, setMapPickTargetValue] = useState<"container" | "destination">("container");
  const mapPickTargetRef = useRef<"container" | "destination">("container");
  const [moveRequest, setMoveRequest] = useState<MoveRequest | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [moveMessage, setMoveMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const moveIdRef = useRef(0);
  const movePlanRef = useRef<PlannedMove[]>([]);
  const mapAtMoveStartRef = useRef<InitialWorkspace | null>(null);

  const setMapPickTarget = useCallback((target: "container" | "destination") => {
    mapPickTargetRef.current = target;
    setMapPickTargetValue(target);
  }, []);

  const applyMap = useCallback((parsed: InitialWorkspace, name: string, sample: boolean, databaseBacked = false) => {
    setMap(parsed);
    setFileName(name);
    setIsSample(sample);
    setIsDatabaseBacked(databaseBacked);
    setSelection(null);
    setError("");
    setContainerCode("");
    setDestinationCode("");
    setMapPickTarget("container");
    setMoveRequest(null);
    setIsAnimating(false);
    setMoveMessage("");
    movePlanRef.current = [];
    setResetKey((current) => current + 1);
  }, [setMapPickTarget]);

  const loadSample = useCallback(async () => {
    try {
      const response = await fetch("/api/workspace", { cache: "no-store" });
      if (!response.ok) throw new Error("The database has no active workspace map.");
      const payload = await response.json() as { map: unknown };
      const parsed = parseInitialWorkspace(payload.map);
      applyMap(parsed, "Database workspace", true, true);
    } catch {
      try {
        const response = await fetch("/initialisation_aleatoire.json", { cache: "no-store" });
        if (!response.ok) throw new Error("The bundled sample map could not be loaded.");
        const parsed = parseInitialWorkspace(await response.json());
        applyMap(parsed, "initialisation_aleatoire.json", true, false);
        setMoveMessage("The database is unavailable. This JSON preview will not save movements.");
      } catch (loadError) {
        setMap(null);
        setFileName("No map loaded");
        setError(loadError instanceof Error ? loadError.message : "The sample map could not be loaded.");
      }
    }
  }, [applyMap]);

  useEffect(() => {
    void loadSample();
  }, [loadSample]);

  const importFile = useCallback(async (file: File) => {
    let parsed: InitialWorkspace;
    let sourceMap: unknown;
    try {
      if (!file.name.toLowerCase().endsWith(".json")) {
        throw new Error("Choose a .json initial map file.");
      }
      sourceMap = JSON.parse(await file.text());
      parsed = parseInitialWorkspace(sourceMap);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "The file could not be read.");
      return;
    }

    try {
      const response = await fetch("/api/workspace/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceFilename: file.name, map: sourceMap }),
      });
      const payload = await response.json() as { map?: unknown; error?: string };
      if (!response.ok || !payload.map) throw new Error(payload.error ?? "PostgreSQL could not import this map.");
      applyMap(parseInitialWorkspace(payload.map), file.name, false, true);
    } catch (saveError) {
      applyMap(parsed, file.name, false, false);
      setError(`Loaded as a browser preview, but not saved to PostgreSQL: ${saveError instanceof Error ? saveError.message : "database import failed"}`);
      setMoveMessage("Movements in this JSON preview will not be saved to PostgreSQL.");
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
    if (isAnimating) {
      setMoveMessage("Wait for the current movement simulation to finish before loading another map.");
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) void importFile(file);
  };

  const handleSelection = useCallback((next: Selection | null) => {
    setSelection(next);
    if (next && mapPickTargetRef.current === "destination") {
      setDestinationCode(next.locationCode);
    } else if (next?.containerId) {
      setContainerCode(next.containerId);
      setMapPickTarget("destination");
    }
    setMoveMessage("");
  }, [setMapPickTarget]);

  const stats = useMemo(() => {
    if (!map) return null;
    const heights = map.stacks.map(getStackHeight);
    const placedInStorage = heights.reduce((sum, height) => sum + height, 0);
    return {
      placed: placedInStorage + map.trucks.filter((truck) => truck.containerId !== null).length,
      empty: heights.filter((height) => height === 0).length,
      occupied: heights.filter((height) => height > 0).length,
      maxHeight: Math.max(0, ...heights),
      distribution: Array.from({ length: map.layout.maxLevels + 1 }, (_, height) => ({
        height,
        count: heights.filter((value) => value === height).length,
      })),
    };
  }, [map]);

  const moveCheck = useMemo(() => map
    ? evaluateMove(map, containerCode, destinationCode)
    : { ok: false as const, message: "Import a workspace map first.", request: null },
  [map, containerCode, destinationCode]);

  const handleSimulateMove = () => {
    if (!moveCheck.ok || isAnimating) return;
    if (!map) return;
    moveIdRef.current += 1;
    movePlanRef.current = moveCheck.steps;
    mapAtMoveStartRef.current = map;
    setMoveRequest({ ...moveCheck.steps[0], id: moveIdRef.current, stepIndex: 0, stepCount: moveCheck.steps.length });
    setIsAnimating(true);
    const blockerCount = moveCheck.steps.length - 1;
    setError("");
    setMoveMessage(blockerCount > 0
      ? `Clearing ${blockerCount} container${blockerCount === 1 ? "" : "s"} above ${moveCheck.request.containerId}…`
      : `Lifting ${moveCheck.request.containerId} above the workspace…`);
  };

  const handleMoveComplete = useCallback(async (request: MoveRequest) => {
    setMap((current) => current ? applyMoveToMap(current, request) : current);
    setSelection({
      locationType: request.toLocationType,
      locationCode: request.toLocationCode,
      containerId: request.containerId,
      level: request.toLevel,
    });

    const nextStepIndex = request.stepIndex + 1;
    if (nextStepIndex < movePlanRef.current.length) {
      const nextStep = movePlanRef.current[nextStepIndex];
      setMoveMessage(nextStep.containerId === request.containerId
        ? `The pile is clear. Moving ${request.containerId} to ${request.toLocationCode}…`
        : `Repositioning container ${nextStepIndex + 1} of ${request.stepCount - 1}: ${nextStep.containerId}…`);
      setMoveRequest({ ...nextStep, id: request.id, stepIndex: nextStepIndex, stepCount: request.stepCount });
      return;
    }

    setContainerCode(request.containerId);
    setDestinationCode("");
    if (isDatabaseBacked) {
      setMoveMessage("Movement complete. Saving the new placements to PostgreSQL…");
      try {
        const response = await fetch("/api/moves", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetContainerCode: request.containerId,
            destinationCode: request.toLocationCode,
            steps: movePlanRef.current,
          }),
        });
        const payload = await response.json() as { map?: unknown; error?: string };
        if (!response.ok || !payload.map) throw new Error(payload.error ?? "The database rejected the movement plan.");
        setMap(parseInitialWorkspace(payload.map));
        setIsDatabaseBacked(true);
        setMoveMessage(`Move saved to PostgreSQL · ${request.containerId} is now in ${request.toLocationCode}.`);
        setError("");
      } catch (saveError) {
        if (mapAtMoveStartRef.current) setMap(mapAtMoveStartRef.current);
        setSelection(null);
        setError(saveError instanceof Error ? saveError.message : "The movement could not be saved to PostgreSQL.");
        setMoveMessage("The database did not save the move. The map has been restored to its previous state.");
      }
    } else {
      setMoveMessage(`Move simulated in this JSON preview · ${request.containerId} is now in ${request.toLocationCode}. It was not saved to PostgreSQL.`);
    }
    movePlanRef.current = [];
    setMoveRequest(null);
    setIsAnimating(false);
  }, [isDatabaseBacked]);

  const selectedStack = map?.stacks.find((stack) => selection?.locationType === "storage" && stack.code === selection.locationCode) ?? null;
  const selectedHeight = selectedStack ? getStackHeight(selectedStack) : 0;
  const selectedContainers = selectedStack?.levels.filter((id): id is string => id !== null) ?? [];
  const selectedTruck = map?.trucks.find((truck) => selection?.locationType === "truck" && truck.id === selection.locationCode) ?? null;
  const selectedBay = map?.truckBays.find((bay) => bay.code === (
    selectedTruck?.bayCode ?? (selection?.locationType === "bay" ? selection.locationCode : "")
  )) ?? null;
  const simulationLengthMm = map ? getSimulationLengthXMm(map) : 0;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M6 26V7h20v19M6 12h20M11 12v14M21 12v14" />
              <path className="brand-hook" d="M16 7v7h-3" />
            </svg>
          </div>
          <div className="brand-copy">
            <strong>PORTIQUE</strong>
            <span>YARD OPERATIONS</span>
          </div>
        </div>
        <div className="topbar-center"><span className={`status-dot ${isDatabaseBacked ? "status-dot-live" : "status-dot-preview"}`} /> {isDatabaseBacked ? "LOCAL SYSTEM · MOVEMENTS SAVED" : "PREVIEW MODE · MOVEMENTS NOT SAVED"}</div>
        <div className="topbar-actions">
          <span className="local-badge">LOCAL</span>
          <button className="button button-primary" onClick={() => fileInputRef.current?.click()} disabled={isAnimating}>
            <span className="button-plus">＋</span> Import JSON
          </button>
          <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleFileChange} hidden />
        </div>
      </header>

      <div className="page-content">
        <section className="page-heading">
          <div>
            <div className="eyebrow"><span className="eyebrow-line" /> YARD MAP <span className="eyebrow-divider">/</span> OVERVIEW</div>
            <h1>Container map</h1>
              <p className="page-subtitle">Track storage and side truck lanes, then simulate transfers with the gantry.</p>
          </div>
          <div className="file-summary">
            <div className="file-icon" aria-hidden="true">{`{ }`}</div>
            <div className="file-summary-copy">
              <span className="file-caption">{isSample ? "SAMPLE INITIALIZATION" : "IMPORTED FILE"}</span>
              <strong title={fileName}>{fileName}</strong>
              <span>{map?.randomSeed ? `Seed ${map.randomSeed} · ` : ""}Millimeters</span>
            </div>
            <button className="text-button" onClick={() => fileInputRef.current?.click()} aria-label="Choose another JSON file" disabled={isAnimating}>Change</button>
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
                <div className="metric-icon metric-icon-gold">↔</div>
                <div className="metric-copy"><span>Gantry robot</span><strong>1<small> unit</small></strong></div>
                <span className="metric-foot">{map.trucks.length} TRUCKS · BOTH SIDES</span>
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
                    <h2>Storage and side truck lanes</h2>
                    <p>{map.workspace.widthYMm / 10} × {map.workspace.lengthXMm / 10} cm storage <span className="dot-separator">·</span> truck aprons left and right of the gantry</p>
                  </div>
                  <button className="button button-secondary" onClick={() => setResetKey((current) => current + 1)} disabled={isAnimating}>
                    <span className="reset-icon">⟳</span> Reset view
                  </button>
                </div>

                <div
                  className={`scene-wrap${isDragging ? " scene-wrap-dragging" : ""}`}
                  onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
                  onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false); }}
                  onDrop={handleDrop}
                >
                  <WorkspaceScene map={map} onSelect={handleSelection} moveRequest={moveRequest} onMoveComplete={handleMoveComplete} resetKey={resetKey} />
                  {isDragging && <div className="drop-overlay"><div className="drop-overlay-icon">↓</div><strong>Drop your JSON map</strong><span>The new initial state will replace this view.</span></div>}
                  <div className="scene-caption scene-caption-top"><span className="caption-pulse" /> 3D WORKSPACE <span className="caption-divider" /> {map.workspace.lengthXMm} mm STORAGE · {map.trucks.length} TRUCKS</div>
                  <div className="scene-caption scene-caption-bottom">Drag to orbit <b>·</b> Scroll to zoom <b>·</b> Select a pile, truck, or container</div>
                  <div className="axis-x"><span>X</span> 0 — {simulationLengthMm} mm</div>
                  <div className="axis-y"><span>Y</span> 0 — {map.workspace.lengthXMm} mm</div>
                </div>
                <div className="viewer-footer">
                  <div className="legend"><span className="legend-swatch" /> Container <span className="legend-empty" /> Empty location <span className="legend-truck" /> Truck <span className="legend-robot" /> Gantry robot</div>
                  <div className="footer-dimensions"><span>↔ X</span> {simulationLengthMm} mm <span className="footer-divider" /> <span>↕ Y</span> {map.workspace.lengthXMm} mm</div>
                </div>
              </article>

              <aside className="inspector-column">
                <LiveCameraPanel />
                <article className="inspector-card move-card">
                  <div className="panel-heading move-panel-heading">
                    <div><div className="eyebrow">TRANSFER SIMULATOR</div><h2>Move a container</h2></div>
                    <span className="move-route-icon">↗</span>
                  </div>
                  <div className="map-pick-controls" aria-label="Choose what a map click selects">
                    <span>MAP CLICKS SELECT</span>
                    <button type="button" className={mapPickTarget === "container" ? "map-pick-active" : ""} onClick={() => setMapPickTarget("container")} disabled={isAnimating}>Container</button>
                    <button type="button" className={mapPickTarget === "destination" ? "map-pick-active" : ""} onClick={() => setMapPickTarget("destination")} disabled={isAnimating}>Destination</button>
                  </div>
                  <div className="move-fields">
                    <label className="move-field" htmlFor="container-code">
                      <span>CONTAINER CODE {mapPickTarget === "container" && <i>MAP PICK</i>}</span>
                      <input
                        id="container-code"
                        list="container-code-list"
                        value={containerCode}
                        onFocus={() => setMapPickTarget("container")}
                        onChange={(event) => { setContainerCode(event.target.value); setMoveMessage(""); }}
                        placeholder="Type or choose a code"
                        autoComplete="off"
                        disabled={isAnimating}
                      />
                      <datalist id="container-code-list">{map.containers.map((container) => <option value={container.id} key={container.id} />)}</datalist>
                    </label>
                    <div className="move-path-indicator"><span /> <b>TO</b> <span /></div>
                    <label className="move-field" htmlFor="destination-code">
                      <span>DESTINATION · STORAGE OR TRUCK {mapPickTarget === "destination" && <i>MAP PICK</i>}</span>
                      <input
                        id="destination-code"
                        list="destination-code-list"
                        value={destinationCode}
                        onFocus={() => setMapPickTarget("destination")}
                        onChange={(event) => { setDestinationCode(event.target.value); setMoveMessage(""); }}
                        placeholder="Choose a pile or available truck"
                        autoComplete="off"
                        disabled={isAnimating}
                      />
                      <datalist id="destination-code-list">
                        {map.stacks.map((stack) => <option value={stack.code} key={stack.code} />)}
                        {map.trucks.map((truck) => <option value={truck.id} key={truck.id} label={truck.bayCode} />)}
                      </datalist>
                    </label>
                  </div>
                  <div className={`move-status${moveCheck.ok ? " move-status-ready" : ""}${moveMessage.startsWith("Move complete") ? " move-status-complete" : ""}`} aria-live="polite">
                    <span>{isAnimating ? <i className="move-spinner" /> : moveCheck.ok || moveMessage.startsWith("Move complete") ? "✓" : "·"}</span>
                    {moveMessage || moveCheck.message}
                  </div>
                  <button className="button button-primary move-submit" onClick={handleSimulateMove} disabled={!moveCheck.ok || isAnimating}>
                    {isAnimating ? "Simulating movement…" : "Simulate move"}<span>↗</span>
                  </button>
                  <p className="move-note">The gantry lifts and carries containers between piles and side lane trucks. Blockers are staged on open piles first.</p>
                </article>

                <article className="inspector-card selection-card">
                  <div className="panel-heading">
                    <div><div className="eyebrow">INSPECTOR</div><h2>Selection</h2></div>
                    {selection && <span className="selected-indicator">SELECTED</span>}
                  </div>
                  {selectedBay ? (
                    <div className="selection-details">
                      <div className="selection-title-row">
                        <div className="stack-symbol">{selectedTruck ? "▰" : "○"}</div>
                        <div><span className="mini-label">{selectedTruck ? `TRUCK · ${getTruckBayDisplayPosition(map, selectedBay).side.toUpperCase()} APRON` : "EMPTY TRUCK BAY"}</span><strong>{selectedTruck?.id ?? selectedBay.code}</strong></div>
                      </div>
                      <div className="detail-grid">
                        <div><span>Bay</span><strong>{selectedBay.code}</strong></div>
                        <div><span>Side</span><strong>{getTruckBayDisplayPosition(map, selectedBay).side}</strong></div>
                        <div><span>Truck</span><strong>{selectedTruck ? "Parked" : "Not assigned"}</strong></div>
                        <div><span>Cargo</span><strong>{selectedTruck?.containerId ? "Loaded" : "Available"}</strong></div>
                      </div>
                      {selectedTruck?.containerId ? (
                        <div className="selected-container">
                          <span className="selected-container-swatch" />
                          <div><span className="mini-label">CONTAINER ON TRUCK</span><strong>{selectedTruck.containerId}</strong></div>
                        </div>
                      ) : (
                        <div className="empty-location-note">{selectedTruck ? "This truck is ready to receive a container." : "This bay has no truck assigned."}</div>
                      )}
                    </div>
                  ) : selectedStack ? (
                    <div className="selection-details">
                      <div className="selection-title-row">
                        <div className="stack-symbol">{selectedHeight === 0 ? "○" : "▤"}</div>
                        <div><span className="mini-label">BASE POSITION</span><strong>{selectedStack.code}</strong></div>
                      </div>
                      <div className="detail-grid">
                        <div><span>Position X</span><strong>{selectedStack.xMm + (simulationLengthMm - map.zones.storage.lengthXMm) / 2 - map.zones.storage.originXMm} <small>mm</small></strong></div>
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
                    <div className="selection-empty"><div className="selection-empty-icon">⌖</div><strong>No position selected</strong><p>Click a pile, truck, or empty bay in the 3D map to inspect its location.</p></div>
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
                  <div className="source-icon">{isDatabaseBacked ? "PG" : "JSON"}</div>
                  <div>
                    <strong>{isDatabaseBacked ? "Connected database" : "Browser preview"}</strong>
                    <p>{isDatabaseBacked ? "Map and completed moves are stored in the connected database." : "This map stays in your browser; completed moves are not saved."}</p>
                  </div>
                  <span className={`source-check ${isDatabaseBacked ? "source-check-live" : "source-check-preview"}`} aria-label={isDatabaseBacked ? "Saved to database" : "Preview only"}>{isDatabaseBacked ? "✓" : "·"}</span>
                </article>
              </aside>
            </section>

            <footer className="page-footer"><span>PORTIQUE <i>·</i> YARD OPERATIONS</span><span>COORDINATES <b>LOWER LEFT ORIGIN</b></span></footer>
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
