"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";

const INPUT_SIZE = 640;
const MODEL_STORE = "portique-yolo-model";
const MODEL_KEY = "active";
const MASK_COLORS = ["#ef7545", "#20a38d", "#438dcb", "#b47ac7", "#d8a638"];

type CameraFrame = HTMLImageElement | HTMLVideoElement;
type CameraFramesRef = RefObject<[CameraFrame | null, CameraFrame | null]>;
type Detection = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  score: number;
  classId: number;
  coefficients: Float32Array | null;
};
type Letterbox = { scale: number; padX: number; padY: number; width: number; height: number };
type StoredModel = { fileName: string; bytes: ArrayBuffer };
type OrtModule = typeof import("onnxruntime-web");

function openModelStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(MODEL_STORE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("models");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open browser model storage."));
  });
}

async function storeModel(model: StoredModel | null) {
  const database = await openModelStore();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("models", "readwrite");
    if (model) transaction.objectStore("models").put(model, MODEL_KEY);
    else transaction.objectStore("models").delete(MODEL_KEY);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(transaction.error ?? new Error("Could not save the model.")); };
  });
}

async function readStoredModel() {
  const database = await openModelStore();
  return new Promise<StoredModel | undefined>((resolve, reject) => {
    const request = database.transaction("models", "readonly").objectStore("models").get(MODEL_KEY);
    request.onsuccess = () => { database.close(); resolve(request.result as StoredModel | undefined); };
    request.onerror = () => { database.close(); reject(request.error ?? new Error("Could not read the saved model.")); };
  });
}

async function loadRuntime() {
  const ort = await import("onnxruntime-web");
  ort.env.wasm.wasmPaths = "/onnxruntime/";
  ort.env.wasm.numThreads = 1;
  return ort;
}

function frameSize(frame: CameraFrame) {
  return frame instanceof HTMLVideoElement
    ? { width: frame.videoWidth, height: frame.videoHeight, ready: frame.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA }
    : { width: frame.naturalWidth, height: frame.naturalHeight, ready: frame.complete };
}

function calculateLetterbox(frame: CameraFrame): Letterbox {
  const { width, height } = frameSize(frame);
  const scale = Math.min(INPUT_SIZE / width, INPUT_SIZE / height);
  const scaledWidth = Math.round(width * scale);
  const scaledHeight = Math.round(height * scale);
  return {
    scale,
    padX: (INPUT_SIZE - scaledWidth) / 2,
    padY: (INPUT_SIZE - scaledHeight) / 2,
    width: scaledWidth,
    height: scaledHeight,
  };
}

function makeInput(frame: CameraFrame, letterbox: Letterbox, ort: OrtModule) {
  const canvas = document.createElement("canvas");
  canvas.width = INPUT_SIZE;
  canvas.height = INPUT_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser could not create an image-processing canvas.");
  context.fillStyle = "rgb(114, 114, 114)";
  context.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  context.drawImage(frame, letterbox.padX, letterbox.padY, letterbox.width, letterbox.height);
  const pixels = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const planeSize = INPUT_SIZE * INPUT_SIZE;
  const input = new Float32Array(planeSize * 3);
  for (let pixel = 0; pixel < planeSize; pixel += 1) {
    input[pixel] = pixels[pixel * 4] / 255;
    input[planeSize + pixel] = pixels[pixel * 4 + 1] / 255;
    input[planeSize * 2 + pixel] = pixels[pixel * 4 + 2] / 255;
  }
  return new ort.Tensor("float32", input, [1, 3, INPUT_SIZE, INPUT_SIZE]);
}

function intersectionOverUnion(a: Detection, b: Detection) {
  const width = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const height = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const intersection = width * height;
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  return intersection / Math.max(1, areaA + areaB - intersection);
}

function parsePredictions(
  values: Float32Array,
  predictionShape: readonly number[],
  prototypeValues: Float32Array | null,
  prototypeShape: readonly number[] | null,
  confidenceThreshold: number,
  letterbox: Letterbox,
  sourceWidth: number,
  sourceHeight: number,
) {
  const channelFirst = predictionShape[1] < predictionShape[2];
  const channels = predictionShape[channelFirst ? 1 : 2];
  const predictionCount = predictionShape[channelFirst ? 2 : 1];
  const prototypeChannels = prototypeShape?.[1] ?? 0;
  const prototypeHeight = prototypeShape?.[2] ?? 0;
  const prototypeWidth = prototypeShape?.[3] ?? 0;
  const classCount = channels - 4 - (prototypeValues ? prototypeChannels : 0);
  if (classCount < 1) throw new Error("The model output is not a supported YOLOv8/YOLO11 detection or segmentation output.");

  const at = (channel: number, prediction: number) => channelFirst
    ? values[channel * predictionCount + prediction]
    : values[prediction * channels + channel];
  const detections: Detection[] = [];
  for (let prediction = 0; prediction < predictionCount; prediction += 1) {
    let classId = 0;
    let score = 0;
    for (let candidateClass = 0; candidateClass < classCount; candidateClass += 1) {
      const candidateScore = at(4 + candidateClass, prediction);
      if (candidateScore > score) { score = candidateScore; classId = candidateClass; }
    }
    if (score < confidenceThreshold) continue;

    const centerX = at(0, prediction);
    const centerY = at(1, prediction);
    const boxWidth = at(2, prediction);
    const boxHeight = at(3, prediction);
    const x1 = Math.max(0, (centerX - boxWidth / 2 - letterbox.padX) / letterbox.scale);
    const y1 = Math.max(0, (centerY - boxHeight / 2 - letterbox.padY) / letterbox.scale);
    const x2 = Math.min(sourceWidth, (centerX + boxWidth / 2 - letterbox.padX) / letterbox.scale);
    const y2 = Math.min(sourceHeight, (centerY + boxHeight / 2 - letterbox.padY) / letterbox.scale);
    if (x2 <= x1 || y2 <= y1) continue;

    let coefficients: Float32Array | null = null;
    if (prototypeValues && prototypeChannels > 0) {
      coefficients = new Float32Array(prototypeChannels);
      for (let mask = 0; mask < prototypeChannels; mask += 1) coefficients[mask] = at(4 + classCount + mask, prediction);
    }
    detections.push({ x1, y1, x2, y2, score, classId, coefficients });
  }

  detections.sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const detection of detections) {
    if (kept.some((chosen) => chosen.classId === detection.classId && intersectionOverUnion(chosen, detection) > 0.45)) continue;
    kept.push(detection);
    if (kept.length >= 40) break;
  }
  return { detections: kept, classCount, prototypeWidth, prototypeHeight };
}

function renderDetections(
  canvas: HTMLCanvasElement,
  frame: CameraFrame,
  detections: Detection[],
  prototypeValues: Float32Array | null,
  prototypeWidth: number,
  prototypeHeight: number,
  classNames: string[],
  letterbox: Letterbox,
) {
  const dimensions = frameSize(frame);
  const drawScale = Math.min(1, 960 / dimensions.width);
  const width = Math.max(1, Math.round(dimensions.width * drawScale));
  const height = Math.max(1, Math.round(dimensions.height * drawScale));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not render the detection preview.");
  context.drawImage(frame, 0, 0, width, height);

  const modelToPreview = drawScale / letterbox.scale;
  if (prototypeValues && prototypeWidth && prototypeHeight) {
    for (const detection of detections) {
      if (!detection.coefficients) continue;
      const color = MASK_COLORS[detection.classId % MASK_COLORS.length];
      const colorValue = Number.parseInt(color.slice(1), 16);
      const red = (colorValue >> 16) & 255;
      const green = (colorValue >> 8) & 255;
      const blue = colorValue & 255;
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = prototypeWidth;
      maskCanvas.height = prototypeHeight;
      const maskContext = maskCanvas.getContext("2d");
      if (!maskContext) continue;
      const maskImage = maskContext.createImageData(prototypeWidth, prototypeHeight);
      const minX = Math.max(0, Math.floor((detection.x1 * letterbox.scale + letterbox.padX) / INPUT_SIZE * prototypeWidth));
      const maxX = Math.min(prototypeWidth, Math.ceil((detection.x2 * letterbox.scale + letterbox.padX) / INPUT_SIZE * prototypeWidth));
      const minY = Math.max(0, Math.floor((detection.y1 * letterbox.scale + letterbox.padY) / INPUT_SIZE * prototypeHeight));
      const maxY = Math.min(prototypeHeight, Math.ceil((detection.y2 * letterbox.scale + letterbox.padY) / INPUT_SIZE * prototypeHeight));
      const prototypePlane = prototypeWidth * prototypeHeight;
      for (let y = minY; y < maxY; y += 1) {
        for (let x = minX; x < maxX; x += 1) {
          const pixel = y * prototypeWidth + x;
          let logit = 0;
          for (let channel = 0; channel < detection.coefficients.length; channel += 1) {
            logit += detection.coefficients[channel] * prototypeValues[channel * prototypePlane + pixel];
          }
          if (logit > 0) {
            const offset = pixel * 4;
            maskImage.data[offset] = red;
            maskImage.data[offset + 1] = green;
            maskImage.data[offset + 2] = blue;
            maskImage.data[offset + 3] = 100;
          }
        }
      }
      maskContext.putImageData(maskImage, 0, 0);
      const destinationSize = INPUT_SIZE * modelToPreview;
      context.drawImage(
        maskCanvas,
        -letterbox.padX * modelToPreview,
        -letterbox.padY * modelToPreview,
        destinationSize,
        destinationSize,
      );
    }
  }

  context.lineWidth = Math.max(2, width / 480);
  context.font = `600 ${Math.max(12, width / 48)}px Arial, sans-serif`;
  for (const detection of detections) {
    const x = detection.x1 * drawScale;
    const y = detection.y1 * drawScale;
    const boxWidth = (detection.x2 - detection.x1) * drawScale;
    const boxHeight = (detection.y2 - detection.y1) * drawScale;
    const color = MASK_COLORS[detection.classId % MASK_COLORS.length];
    context.strokeStyle = color;
    context.strokeRect(x, y, boxWidth, boxHeight);
    const name = classNames[detection.classId] || `Class ${detection.classId}`;
    const caption = `${name} ${(detection.score * 100).toFixed(0)}%`;
    const textWidth = context.measureText(caption).width;
    const textHeight = Math.max(16, width / 34);
    context.fillStyle = color;
    context.fillRect(x, Math.max(0, y - textHeight), textWidth + 10, textHeight);
    context.fillStyle = "#fff";
    context.fillText(caption, x + 5, Math.max(textHeight - 3, y - 4));
  }
}

export default function YoloDetectionPanel({
  mediaElementsRef,
  feedLabels,
  feedsAvailable,
}: {
  mediaElementsRef: CameraFramesRef;
  feedLabels: [string, string];
  feedsAvailable: [boolean, boolean];
}) {
  const [modelName, setModelName] = useState("");
  const [classNamesText, setClassNamesText] = useState("Dessus, Côté long, Côté court");
  const [confidenceThreshold, setConfidenceThreshold] = useState(0.35);
  const [cameraSlot, setCameraSlot] = useState<0 | 1>(0);
  const [isLoadingModel, setIsLoadingModel] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [liveDetection, setLiveDetection] = useState(false);
  const [error, setError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [detections, setDetections] = useState<Detection[]>([]);
  const [frameTime, setFrameTime] = useState<number | null>(null);
  const [classCount, setClassCount] = useState(0);
  const mediaElementsRefInternal = useRef(mediaElementsRef);
  mediaElementsRefInternal.current = mediaElementsRef;
  const sessionRef = useRef<import("onnxruntime-web").InferenceSession | null>(null);
  const runtimeRef = useRef<OrtModule | null>(null);
  const modelBytesRef = useRef<Uint8Array | null>(null);
  const inferenceInFlightRef = useRef(false);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const runInferenceRef = useRef<() => Promise<void>>(async () => {});

  const classNames = classNamesText.split(",").map((name) => name.trim()).filter(Boolean);

  const createSession = useCallback(async (bytes: Uint8Array) => {
    const ort = runtimeRef.current ?? await loadRuntime();
    runtimeRef.current = ort;
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    return session;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void readStoredModel().then(async (saved) => {
      if (!saved || cancelled) return;
      setIsLoadingModel(true);
      try {
        const bytes = new Uint8Array(saved.bytes);
        const session = await createSession(bytes);
        if (cancelled) { await session.release(); return; }
        sessionRef.current = session;
        modelBytesRef.current = bytes;
        setModelName(saved.fileName);
      } catch {
        if (!cancelled) setError("The saved model could not be loaded. Choose a compatible YOLO segmentation ONNX file.");
      } finally {
        if (!cancelled) setIsLoadingModel(false);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [createSession]);

  async function handleModelFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setIsLoadingModel(true);
    setError("");
    setSaveNotice("");
    try {
      if (file.size > 1024 * 1024 * 1024) throw new Error("Choose an ONNX file smaller than 1 GB for browser inference.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const nextSession = await createSession(bytes);
      const previousSession = sessionRef.current;
      sessionRef.current = nextSession;
      modelBytesRef.current = bytes;
      setModelName(file.name);
      setDetections([]);
      setFrameTime(null);
      await previousSession?.release();
      try {
        await storeModel({ fileName: file.name, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
        setSaveNotice("Saved in this browser for next time.");
      } catch {
        setSaveNotice("Loaded for this session. Browser storage could not save the model.");
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this ONNX model.");
    } finally {
      setIsLoadingModel(false);
    }
  }

  const clearModel = useCallback(async () => {
    setLiveDetection(false);
    await sessionRef.current?.release();
    sessionRef.current = null;
    modelBytesRef.current = null;
    setModelName("");
    setDetections([]);
    setFrameTime(null);
    setClassCount(0);
    setError("");
    setSaveNotice("");
    await storeModel(null).catch(() => {});
  }, []);

  const runInference = useCallback(async () => {
    const session = sessionRef.current;
    const ort = runtimeRef.current;
    const frame = mediaElementsRefInternal.current.current[cameraSlot];
    if (!session || !ort || !frame || inferenceInFlightRef.current) return;
    const dimensions = frameSize(frame);
    if (!dimensions.ready || !dimensions.width || !dimensions.height) {
      setError("The selected camera has not produced a readable frame yet.");
      return;
    }
    inferenceInFlightRef.current = true;
    setIsRunning(true);
    setError("");
    try {
      const letterbox = calculateLetterbox(frame);
      const input = makeInput(frame, letterbox, ort);
      const results = await session.run({ [session.inputNames[0]]: input });
      const prediction = Object.values(results).find((output) => output.dims.length === 3);
      const prototypes = Object.values(results).find((output) => output.dims.length === 4);
      if (!prediction) throw new Error("No YOLO detection output was found. Export an Ultralytics YOLO11-seg model to ONNX with nms=False.");
      const predictionValues = prediction.data as Float32Array;
      const prototypeValues = prototypes ? prototypes.data as Float32Array : null;
      const parsed = parsePredictions(
        predictionValues,
        prediction.dims,
        prototypeValues,
        prototypes?.dims ?? null,
        confidenceThreshold,
        letterbox,
        dimensions.width,
        dimensions.height,
      );
      if (outputCanvasRef.current) {
        renderDetections(
          outputCanvasRef.current,
          frame,
          parsed.detections,
          prototypeValues,
          parsed.prototypeWidth,
          parsed.prototypeHeight,
          classNames,
          letterbox,
        );
      }
      setDetections(parsed.detections);
      setClassCount(parsed.classCount);
      setFrameTime(Date.now());
      if (!prototypes) setSaveNotice("Boxes detected. This ONNX model has no segmentation masks.");
    } catch (inferenceError) {
      const message = inferenceError instanceof Error ? inferenceError.message : "YOLO could not process this camera frame.";
      setError(/taint|cross-origin|securityerror/i.test(message)
        ? `${message} Network camera servers must allow CORS for browser image analysis.`
        : message);
      setLiveDetection(false);
    } finally {
      inferenceInFlightRef.current = false;
      setIsRunning(false);
    }
  }, [cameraSlot, classNamesText, confidenceThreshold]);

  runInferenceRef.current = runInference;
  useEffect(() => {
    if (!liveDetection || !sessionRef.current || !feedsAvailable[cameraSlot]) return;
    void runInferenceRef.current();
    const timer = window.setInterval(() => { void runInferenceRef.current(); }, 1100);
    return () => window.clearInterval(timer);
  }, [cameraSlot, feedsAvailable, liveDetection, modelName]);

  useEffect(() => () => { void sessionRef.current?.release(); }, []);

  const detectionCounts = detections.reduce<Record<string, number>>((counts, detection) => {
    const name = classNames[detection.classId] || `Class ${detection.classId}`;
    counts[name] = (counts[name] ?? 0) + 1;
    return counts;
  }, {});

  return (
    <section className="yolo-detection-panel" aria-labelledby="yolo-detection-title">
      <div className="yolo-panel-heading">
        <div>
          <div className="eyebrow">VISION IA</div>
          <h3 id="yolo-detection-title">YOLO container detection</h3>
          <p>Segmentation des conteneurs depuis le flux caméra sélectionné.</p>
        </div>
        <span className={`yolo-model-status${sessionRef.current ? " yolo-model-status-ready" : ""}`}>
          <i />{isLoadingModel ? "LOADING" : sessionRef.current ? "MODEL READY" : "NO MODEL"}
        </span>
      </div>

      <input ref={fileInputRef} className="yolo-file-input" type="file" accept=".onnx,application/onnx" onChange={(event) => void handleModelFile(event)} />
      <div className="yolo-model-actions">
        <button type="button" className="camera-connect-button" onClick={() => fileInputRef.current?.click()} disabled={isLoadingModel}>
          {isLoadingModel ? "Loading model…" : modelName ? "Replace ONNX model" : "Load YOLO ONNX model"}
        </button>
        {modelName && <button type="button" className="camera-disconnect-button" onClick={() => void clearModel()}>Remove model</button>}
      </div>
      {modelName && <p className="yolo-model-name" title={modelName}>{modelName} · stored in this browser</p>}

      <div className="yolo-settings-grid">
        <label>
          <span>CAMERA INPUT</span>
          <select value={cameraSlot} onChange={(event) => setCameraSlot(Number(event.target.value) as 0 | 1)}>
            {feedLabels.map((label, slot) => <option value={slot} key={slot} disabled={!feedsAvailable[slot as 0 | 1]}>{label}{feedsAvailable[slot as 0 | 1] ? "" : " · offline"}</option>)}
          </select>
        </label>
        <label>
          <span>CONFIDENCE · {(confidenceThreshold * 100).toFixed(0)}%</span>
          <input type="range" min="0.1" max="0.9" step="0.05" value={confidenceThreshold} onChange={(event) => setConfidenceThreshold(Number(event.target.value))} />
        </label>
        <label className="yolo-label-field">
          <span>CLASS NAMES (COMMA SEPARATED)</span>
          <input type="text" value={classNamesText} onChange={(event) => setClassNamesText(event.target.value)} placeholder="container, pallet…" />
        </label>
      </div>

      <div className="yolo-run-actions">
        <button type="button" className="camera-recommend-button" onClick={() => void runInference()} disabled={!sessionRef.current || !feedsAvailable[cameraSlot] || isRunning || isLoadingModel}>
          {isRunning ? "Analyzing…" : "Analyze frame"}
        </button>
        <button type="button" className={`camera-recommend-button${liveDetection ? " yolo-live-active" : ""}`} onClick={() => setLiveDetection((running) => !running)} disabled={!sessionRef.current || !feedsAvailable[cameraSlot] || isLoadingModel}>
          {liveDetection ? "Stop live detection" : "Start live detection"}
        </button>
      </div>

      {modelName && (
        <div className="yolo-results">
          <div className="yolo-result-heading">
            <strong>{detections.length} detected region{detections.length === 1 ? "" : "s"}</strong>
            <span>{classCount ? `${classCount} model classes` : ""}{frameTime ? ` · ${new Date(frameTime).toLocaleTimeString()}` : "Waiting for a frame"}</span>
          </div>
          <canvas ref={outputCanvasRef} className="yolo-preview-canvas" aria-label="YOLO detection preview" />
          {Object.keys(detectionCounts).length > 0 && (
            <ul className="yolo-class-counts">
              {Object.entries(detectionCounts).map(([name, count]) => <li key={name}><span>{name}</span><strong>{count}</strong></li>)}
            </ul>
          )}
        </div>
      )}

      {saveNotice && <p className="yolo-save-note" role="status">{saveNotice}</p>}
      {error && <p className="camera-error" role="status">{error}</p>}
      <p className="camera-panel-note">
        Runs locally in this browser. Load the trained Ultralytics YOLO11-seg ONNX export; Blender validation does not replace testing with real containers.
      </p>
    </section>
  );
}
