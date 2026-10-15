"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { estimateDepthMm, matchRectifiedPoint, type StereoPairSnapshot, type StereoPointMatch } from "@/lib/stereo-vision";

type StereoVisionPanelProps = {
  pair: StereoPairSnapshot | null;
  onCapture: () => void;
  captureError: string;
};

type PixelPoint = { x: number; y: number };

export default function StereoVisionPanel({ pair, onCapture, captureError }: StereoVisionPanelProps) {
  const [baselineMm, setBaselineMm] = useState("");
  const [focalLengthPx, setFocalLengthPx] = useState("");
  const [maxDisparity, setMaxDisparity] = useState("96");
  const [isRectified, setIsRectified] = useState(false);
  const [swapCameras, setSwapCameras] = useState(false);
  const [point, setPoint] = useState<PixelPoint | null>(null);
  const [match, setMatch] = useState<StereoPointMatch | null>(null);
  const [analysisMessage, setAnalysisMessage] = useState("");

  useEffect(() => {
    setPoint(null);
    setMatch(null);
    setAnalysisMessage("");
  }, [pair, swapCameras]);

  const leftData = pair ? (swapCameras ? pair.rightData : pair.leftData) : null;
  const rightData = pair ? (swapCameras ? pair.leftData : pair.rightData) : null;
  const leftPreview = pair ? (swapCameras ? pair.rightPreview : pair.leftPreview) : "";
  const rightPreview = pair ? (swapCameras ? pair.leftPreview : pair.rightPreview) : "";
  const leftLabel = pair ? (swapCameras ? pair.rightLabel : pair.leftLabel) : "Left camera";
  const rightLabel = pair ? (swapCameras ? pair.leftLabel : pair.rightLabel) : "Right camera";
  const baseline = Number(baselineMm);
  const focalLength = Number(focalLengthPx);
  const disparityLimit = Number(maxDisparity);
  const depthMm = match ? estimateDepthMm(focalLength, baseline, match.disparityPx) : null;

  function selectLeftPoint(event: MouseEvent<HTMLButtonElement>) {
    if (!pair) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = Math.round(((event.clientX - bounds.left) / bounds.width) * pair.width);
    const y = Math.round(((event.clientY - bounds.top) / bounds.height) * pair.height);
    setPoint({
      x: Math.max(0, Math.min(pair.width - 1, x)),
      y: Math.max(0, Math.min(pair.height - 1, y)),
    });
    setMatch(null);
    setAnalysisMessage("");
  }

  function analyzePoint() {
    if (!pair || !leftData || !rightData || !point) return;
    if (!isRectified) {
      setAnalysisMessage("Confirmez que les deux vues sont rectifiées et alignées horizontalement.");
      return;
    }
    if (!Number.isFinite(baseline) || baseline <= 0 || !Number.isFinite(focalLength) || focalLength <= 0) {
      setAnalysisMessage("Saisissez le baseline mesuré et la focale horizontale calibrée en pixels.");
      return;
    }
    if (!Number.isInteger(disparityLimit) || disparityLimit < 1) {
      setAnalysisMessage("La disparité maximale doit être un nombre entier supérieur à zéro.");
      return;
    }

    const pointMatch = matchRectifiedPoint(
      leftData,
      rightData,
      pair.width,
      pair.height,
      point,
      disparityLimit,
    );
    if (!pointMatch) {
      setMatch(null);
      setAnalysisMessage("Aucun appariement fiable. Choisissez un point texturé, visible dans les deux vues et éloigné des bords.");
      return;
    }
    setMatch(pointMatch);
    setAnalysisMessage("");
  }

  return (
    <details className="stereo-analysis-card">
      <summary>
        <span className="stereo-eyebrow">STÉRÉOVISION</span>
        <strong>Estimer la profondeur 3D</strong>
        <small>Capturer, apparier un point, calculer la disparité</small>
      </summary>
      <div className="stereo-analysis-body">
        <div className="stereo-calibration-fields">
          <label>
            <span>BASELINE ENTRE CAMÉRAS (MM)</span>
            <input type="number" min="1" step="any" value={baselineMm} onChange={(event) => setBaselineMm(event.target.value)} placeholder="Mesurer la distance optique" />
          </label>
          <label>
            <span>FOCALE HORIZONTALE fx (PX)</span>
            <input type="number" min="1" step="any" value={focalLengthPx} onChange={(event) => setFocalLengthPx(event.target.value)} placeholder="À la résolution de la capture" />
          </label>
          <label>
            <span>DISPARITÉ MAX. (PX)</span>
            <input type="number" min="1" max={pair?.width ?? 640} step="1" value={maxDisparity} onChange={(event) => setMaxDisparity(event.target.value)} />
          </label>
        </div>

        <label className="stereo-rectified-check">
          <input type="checkbox" checked={isRectified} onChange={(event) => { setIsRectified(event.target.checked); setMatch(null); }} />
          <span>Les vues se chevauchent et sont rectifiées : un même point apparaît sur la même ligne.</span>
        </label>

        <div className="stereo-actions">
          <button type="button" className="camera-connect-button" onClick={onCapture}>Capturer les deux vues</button>
          <button type="button" className="camera-disconnect-button" onClick={() => setSwapCameras((value) => !value)} disabled={!pair}>
            Inverser gauche/droite
          </button>
        </div>

        {captureError && <p className="camera-error" role="status">{captureError}</p>}
        {pair && (
          <>
            <div className="stereo-capture-meta">
              Capture {new Date(pair.capturedAt).toLocaleTimeString()} · {pair.width} × {pair.height} px
            </div>
            <div className="stereo-image-pair">
              <div>
                <span>GAUCHE · {leftLabel}</span>
                <button type="button" className="stereo-image-button" onClick={selectLeftPoint} aria-label="Choisir le point à mesurer dans l’image gauche">
                  <img src={leftPreview} alt="Capture de la caméra gauche" style={{ aspectRatio: `${pair.width} / ${pair.height}` }} />
                  {point && <i className="stereo-point-marker" style={{ left: `${(point.x / pair.width) * 100}%`, top: `${(point.y / pair.height) * 100}%` }} />}
                </button>
              </div>
              <div>
                <span>DROITE · {rightLabel}</span>
                <div className="stereo-image-output">
                  <img src={rightPreview} alt="Capture de la caméra droite" style={{ aspectRatio: `${pair.width} / ${pair.height}` }} />
                  {match && <i className="stereo-point-marker" style={{ left: `${(match.xRight / pair.width) * 100}%`, top: `${((point?.y ?? 0) / pair.height) * 100}%` }} />}
                </div>
              </div>
            </div>
            <p className="stereo-point-hint">Cliquez sur un détail visible dans les deux images pour le sélectionner dans la vue gauche.</p>
            <button type="button" className="stereo-analyze-button" onClick={analyzePoint} disabled={!point || !isRectified}>
              Calculer la disparité et la profondeur
            </button>
          </>
        )}

        {analysisMessage && <p className="camera-error" role="status">{analysisMessage}</p>}
        {match && depthMm !== null && (
          <div className={`stereo-result${match.confidence < 0.12 ? " stereo-result-low" : ""}`} aria-live="polite">
            <span>PROFONDEUR ESTIMÉE</span>
            <strong>{Math.round(depthMm).toLocaleString()} mm</strong>
            <small>Disparité {match.disparityPx.toFixed(2)} px · appariement indicatif {Math.round(match.confidence * 100)}%</small>
          </div>
        )}

        <p className="stereo-limit-note">
          Estimation d’un point par appariement horizontal. Elle suppose des caméras calibrées, rectifiées et quasi synchronisées; elle ne produit pas encore un masque ni un nuage 3D complet.
        </p>
      </div>
    </details>
  );
}
