"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import StereoVisionPanel from "@/components/StereoVisionPanel";
import YoloDetectionPanel from "@/components/YoloDetectionPanel";
import type { StereoPairSnapshot } from "@/lib/stereo-vision";

type ViewMode = "both" | 0 | 1;
type CameraAngle = "unknown" | "front" | "overhead" | "oblique";
type InspectionGoal = "short-face" | "top-face" | "long-face" | "scene" | "depth";
type CameraStream = MediaStream | null;
type CameraMediaElement = HTMLImageElement | HTMLVideoElement;

const cameraAngles: Record<CameraAngle, { label: string; bestFor: string; limitation: string }> = {
  unknown: { label: "Unassigned", bestFor: "Set the camera placement", limitation: "No angle recommendation yet." },
  front: { label: "Frontal", bestFor: "Short face and container doors", limitation: "Depth is ambiguous; piles can hide the rear." },
  overhead: { label: "Overhead", bestFor: "Yard layout and top faces", limitation: "Stack height and vertical depth can be ambiguous." },
  oblique: { label: "Side / oblique", bestFor: "Long faces and scene perspective", limitation: "Measurements depend on angle; occlusion remains possible." },
};

const inspectionGoals: Record<InspectionGoal, { label: string; role: CameraAngle | "stereo" }> = {
  "short-face": { label: "Short face / doors", role: "front" },
  "top-face": { label: "Top face", role: "overhead" },
  "long-face": { label: "Long face", role: "oblique" },
  scene: { label: "Overall yard scene", role: "overhead" },
  depth: { label: "Depth from two cameras", role: "stereo" },
};

const streamCameras = [
  {
    label: process.env.NEXT_PUBLIC_CAMERA_1_LABEL || "Camera 01",
    coverage: process.env.NEXT_PUBLIC_CAMERA_1_COVERAGE || "Coverage not mapped",
    url: process.env.NEXT_PUBLIC_CAMERA_1_URL?.trim() || "",
    kind: process.env.NEXT_PUBLIC_CAMERA_1_KIND || "mjpeg",
  },
  {
    label: process.env.NEXT_PUBLIC_CAMERA_2_LABEL || "Camera 02",
    coverage: process.env.NEXT_PUBLIC_CAMERA_2_COVERAGE || "Coverage not mapped",
    url: process.env.NEXT_PUBLIC_CAMERA_2_URL?.trim() || "",
    kind: process.env.NEXT_PUBLIC_CAMERA_2_KIND || "mjpeg",
  },
];

const hasStreamSource = streamCameras.some((camera) => camera.url.length > 0);
const cameraSlots = [0, 1] as const;

function stopStream(stream: CameraStream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function deviceOptionLabel(device: MediaDeviceInfo, index: number, allDevices: MediaDeviceInfo[]) {
  const label = device.label || `Camera device ${index + 1}`;
  const matchingDevices = allDevices.filter((candidate) => candidate.label === device.label);
  if (!device.label || matchingDevices.length < 2) return label;
  const duplicateNumber = matchingDevices.findIndex((candidate) => candidate.deviceId === device.deviceId) + 1;
  return `${label} · ${duplicateNumber}`;
}

function cameraOpenError(error: unknown) {
  if (!(error instanceof DOMException)) return "The browser could not open this camera. Check its connection and browser permissions.";
  if (error.name === "NotAllowedError" || error.name === "SecurityError") {
    return "Camera access was denied. Allow camera access for this site, then try again.";
  }
  if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
    return "This camera is no longer available. Refresh the camera list and select it again.";
  }
  if (error.name === "NotReadableError" || error.name === "AbortError") {
    return "The camera could not start. It may be busy or need to be reconnected.";
  }
  return `The browser could not open this camera (${error.name}). Check its connection and try again.`;
}

function DeviceVideo({ stream, label, onMediaElement }: { stream: MediaStream; label: string; onMediaElement: (element: CameraMediaElement | null) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const assignVideoRef = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element;
    onMediaElement(element);
  }, [onMediaElement]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return <video ref={assignVideoRef} autoPlay muted playsInline aria-label={`${label} live feed`} />;
}

function FeedScreen({
  camera,
  stream,
  streamMode,
  onStreamStatus,
  onMediaElement,
}: {
  camera: (typeof streamCameras)[number];
  stream: CameraStream;
  streamMode: boolean;
  onStreamStatus: (online: boolean) => void;
  onMediaElement: (element: CameraMediaElement | null) => void;
}) {
  if (streamMode && camera.url) {
    if (camera.kind === "video" || camera.kind === "hls") {
      return (
        <video
          src={camera.url}
          autoPlay
          muted
          playsInline
          controls
          ref={onMediaElement}
          aria-label={`${camera.label} live feed`}
          onPlaying={() => onStreamStatus(true)}
          onError={() => onStreamStatus(false)}
        />
      );
    }

    return <img ref={onMediaElement} src={camera.url} alt={`${camera.label} live feed`} onLoad={() => onStreamStatus(true)} onError={() => onStreamStatus(false)} />;
  }

  if (!streamMode && stream) return <DeviceVideo stream={stream} label={camera.label} onMediaElement={onMediaElement} />;

  return (
    <div className="camera-feed-empty">
      <span aria-hidden="true">◎</span>
      <strong>Camera offline</strong>
      <small>{streamMode ? "Add a browser-compatible stream URL" : "Enable browser cameras to begin"}</small>
    </div>
  );
}

export default function LiveCameraPanel() {
  const [viewMode, setViewMode] = useState<ViewMode>("both");
  const [streamMode, setStreamMode] = useState(hasStreamSource);
  const [cameraAngleRoles, setCameraAngleRoles] = useState<[CameraAngle, CameraAngle]>(["unknown", "unknown"]);
  const [inspectionGoal, setInspectionGoal] = useState<InspectionGoal>("scene");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<[string, string]>(["", ""]);
  const [deviceStreams, setDeviceStreams] = useState<[CameraStream, CameraStream]>([null, null]);
  const deviceStreamsRef = useRef<[CameraStream, CameraStream]>([null, null]);
  const [streamOnline, setStreamOnline] = useState<[boolean, boolean]>([false, false]);
  const [isConnecting, setIsConnecting] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [angleNotice, setAngleNotice] = useState("");
  const [stereoPair, setStereoPair] = useState<StereoPairSnapshot | null>(null);
  const [stereoCaptureError, setStereoCaptureError] = useState("");
  const mediaElementsRef = useRef<[CameraMediaElement | null, CameraMediaElement | null]>([null, null]);
  const setFirstMediaElement = useCallback((element: CameraMediaElement | null) => {
    mediaElementsRef.current[0] = element;
  }, []);
  const setSecondMediaElement = useCallback((element: CameraMediaElement | null) => {
    mediaElementsRef.current[1] = element;
  }, []);
  const mediaElementCallbacks = [setFirstMediaElement, setSecondMediaElement] as const;

  useEffect(() => () => {
    deviceStreamsRef.current.forEach(stopStream);
  }, []);

  function replaceDeviceStreams(nextStreams: [CameraStream, CameraStream]) {
    deviceStreamsRef.current.forEach((stream, slot) => {
      if (stream && stream !== nextStreams[slot]) stopStream(stream);
    });
    deviceStreamsRef.current = nextStreams;
    setDeviceStreams(nextStreams);
  }

  const liveCount = streamMode
    ? streamCameras.filter((camera, index) => camera.url && streamOnline[index]).length
    : deviceStreams.filter(Boolean).length;

  const detectionFeedLabels = cameraSlots.map((slot) => {
    if (streamMode) return streamCameras[slot].label;
    const device = devices.find((candidate) => candidate.deviceId === selectedDeviceIds[slot]);
    return device ? deviceOptionLabel(device, devices.indexOf(device), devices) : streamCameras[slot].label;
  }) as [string, string];
  const detectionFeedsAvailable = cameraSlots.map((slot) => streamMode
    ? Boolean(streamCameras[slot].url && streamOnline[slot])
    : Boolean(deviceStreams[slot])) as [boolean, boolean];

  async function connectBrowserCameras() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("This browser cannot access camera devices. Use HTTPS or open the app on localhost.");
      return;
    }

    setIsConnecting(true);
    setCameraError("");
    let permissionStream: MediaStream | null = null;
    const openedStreams: [CameraStream, CameraStream] = [null, null];
    try {
      permissionStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      stopStream(permissionStream);
      permissionStream = null;

      const cameraDevices = (await navigator.mediaDevices.enumerateDevices())
        .filter((device) => device.kind === "videoinput");
      setDevices(cameraDevices);

      if (cameraDevices.length === 0) {
        setSelectedDeviceIds(["", ""]);
        replaceDeviceStreams([null, null]);
        setCameraError("No camera devices were found on this computer.");
        return;
      }

      const deviceIds: [string, string] = [cameraDevices[0]?.deviceId || "", cameraDevices[1]?.deviceId || ""];
      setSelectedDeviceIds(deviceIds);
      replaceDeviceStreams([null, null]);
      const opened = await Promise.all(cameraDevices.slice(0, 2).map(async (device) => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: device.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        } catch {
          return null;
        }
      }));
      openedStreams[0] = opened[0] ?? null;
      openedStreams[1] = opened[1] ?? null;
      if (opened.some((stream) => !stream)) {
        setCameraError("One camera could not be opened. Choose another device or check its connection.");
      }

      replaceDeviceStreams(openedStreams);
      if (openedStreams.every((stream) => !stream)) {
        setCameraError("The selected camera devices could not be opened.");
      } else if (cameraDevices.length === 1) {
        setCameraError("One camera is available. Connect the second camera to show both views.");
      }
    } catch {
      stopStream(permissionStream);
      openedStreams.forEach(stopStream);
      setCameraError("Camera permission was denied or no camera could be opened.");
    } finally {
      setIsConnecting(false);
    }
  }

  async function chooseDevice(slot: 0 | 1, event: ChangeEvent<HTMLSelectElement>) {
    const deviceId = event.target.value;
    if (deviceId === selectedDeviceIds[slot]) return;
    setCameraError("");
    setIsConnecting(true);
    const previousDeviceId = selectedDeviceIds[slot];
    const streamsWithoutPrevious: [CameraStream, CameraStream] = [...deviceStreamsRef.current];
    streamsWithoutPrevious[slot] = null;
    replaceDeviceStreams(streamsWithoutPrevious);

    const openDevice = (id: string) => navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: id }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });

    try {
      const nextStream = deviceId ? await openDevice(deviceId) : null;
      const nextStreams: [CameraStream, CameraStream] = [...deviceStreamsRef.current];
      nextStreams[slot] = nextStream;
      replaceDeviceStreams(nextStreams);
      setSelectedDeviceIds((current) => {
        const next: [string, string] = [...current];
        next[slot] = deviceId;
        return next;
      });
    } catch (error) {
      let restoredStream: CameraStream = null;
      if (previousDeviceId) {
        try {
          restoredStream = await openDevice(previousDeviceId);
        } catch {
          // Keep the slot offline when its previous device can no longer be reopened.
        }
      }
      const restoredStreams: [CameraStream, CameraStream] = [...deviceStreamsRef.current];
      restoredStreams[slot] = restoredStream;
      replaceDeviceStreams(restoredStreams);
      setCameraError(`${cameraOpenError(error)}${restoredStream ? " The previous camera feed was restored." : ""}`);
    } finally {
      setIsConnecting(false);
    }
  }

  function disconnectBrowserCameras() {
    replaceDeviceStreams([null, null]);
    setSelectedDeviceIds(["", ""]);
    setCameraError("");
  }

  function chooseRecommendedAngle() {
    const requiredRole = inspectionGoals[inspectionGoal].role;
    setAngleNotice("");
    if (requiredRole === "stereo") {
      setViewMode("both");
      const availableCount = streamMode
        ? streamCameras.filter((camera, index) => camera.url && streamOnline[index]).length
        : deviceStreams.filter(Boolean).length;
      setAngleNotice(availableCount === 2
        ? "Both live views selected. Stereo depth still needs overlap, calibration and rectification."
        : "Both views selected; connect two live cameras before capturing a stereo pair.");
      return;
    }
    const isAvailable = (slot: number) => streamMode
      ? Boolean(streamCameras[slot].url && streamOnline[slot])
      : Boolean(deviceStreams[slot]);
    const slot = cameraAngleRoles.findIndex((role, index) => role === requiredRole && isAvailable(index));
    if (slot < 0) {
      const hasAssignedAngle = cameraAngleRoles.includes(requiredRole);
      setAngleNotice(hasAssignedAngle
        ? `The assigned ${cameraAngles[requiredRole].label.toLowerCase()} camera is offline.`
        : `Assign a live camera to the ${cameraAngles[requiredRole].label.toLowerCase()} view to use this recommendation.`);
      return;
    }
    setViewMode(slot as 0 | 1);
    setAngleNotice(`${streamCameras[slot].label} selected for ${inspectionGoals[inspectionGoal].label.toLowerCase()}.`);
  }

  function captureStereoPair() {
    setStereoCaptureError("");
    const [leftElement, rightElement] = mediaElementsRef.current;
    if (!leftElement || !rightElement) {
      setStereoCaptureError("Start both camera feeds before capturing a stereo pair.");
      return;
    }

    const getDimensions = (element: CameraMediaElement) => element instanceof HTMLVideoElement
      ? { width: element.videoWidth, height: element.videoHeight }
      : { width: element.naturalWidth, height: element.naturalHeight };
    const leftDimensions = getDimensions(leftElement);
    const rightDimensions = getDimensions(rightElement);
    if (!leftDimensions.width || !leftDimensions.height || !rightDimensions.width || !rightDimensions.height) {
      setStereoCaptureError("One feed has not produced a frame yet. Wait for both feeds and try again.");
      return;
    }
    const leftAspect = leftDimensions.width / leftDimensions.height;
    const rightAspect = rightDimensions.width / rightDimensions.height;
    if (Math.abs(leftAspect - rightAspect) > 0.025) {
      setStereoCaptureError("The camera feeds have different aspect ratios. Configure matching resolutions before stereo capture.");
      return;
    }

    const scale = Math.min(
      1,
      640 / Math.min(leftDimensions.width, rightDimensions.width),
      360 / Math.min(leftDimensions.height, rightDimensions.height),
    );
    const width = Math.max(32, Math.floor(Math.min(leftDimensions.width, rightDimensions.width) * scale));
    const height = Math.max(32, Math.floor(width / leftAspect));
    const readFrame = (element: CameraMediaElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("The browser could not create an image-processing canvas.");
      context.drawImage(element, 0, 0, width, height);
      return { data: context.getImageData(0, 0, width, height).data, preview: canvas.toDataURL("image/jpeg", 0.86) };
    };

    try {
      const left = readFrame(leftElement);
      const right = readFrame(rightElement);
      setStereoPair({
        width,
        height,
        leftData: left.data,
        rightData: right.data,
        leftPreview: left.preview,
        rightPreview: right.preview,
        leftLabel: `${streamCameras[0].label} · ${cameraAngles[cameraAngleRoles[0]].label}`,
        rightLabel: `${streamCameras[1].label} · ${cameraAngles[cameraAngleRoles[1]].label}`,
        capturedAt: Date.now(),
      });
    } catch {
      setStereoCaptureError("The browser could not read one feed for analysis. Network camera servers must allow CORS for canvas processing.");
    }
  }

  return (
    <article className="inspector-card camera-card">
      <div className="panel-heading camera-panel-heading">
        <div><div className="eyebrow">LIVE CAMERAS</div><h2>Yard view</h2></div>
        <span className={`camera-live-status${liveCount ? " camera-live-status-on" : ""}`}>
          <i />{liveCount ? `${liveCount} LIVE` : "OFFLINE"}
        </span>
      </div>

      <div className="camera-view-options" role="group" aria-label="Camera layout">
        <button type="button" aria-pressed={viewMode === "both"} className={viewMode === "both" ? "camera-view-active" : ""} onClick={() => setViewMode("both")}>Both</button>
        <button type="button" aria-pressed={viewMode === 0} className={viewMode === 0 ? "camera-view-active" : ""} onClick={() => setViewMode(0)}>1 · {cameraAngles[cameraAngleRoles[0]].label}</button>
        <button type="button" aria-pressed={viewMode === 1} className={viewMode === 1 ? "camera-view-active" : ""} onClick={() => setViewMode(1)}>2 · {cameraAngles[cameraAngleRoles[1]].label}</button>
      </div>

      {!hasStreamSource && (
        <div className="camera-connect-row">
          <button type="button" className="camera-connect-button" onClick={connectBrowserCameras} disabled={isConnecting}>
            {isConnecting ? "Connecting…" : deviceStreams.some(Boolean) ? "Refresh cameras" : "Connect cameras"}
          </button>
          {deviceStreams.some(Boolean) && <button type="button" className="camera-disconnect-button" onClick={disconnectBrowserCameras}>Disconnect</button>}
        </div>
      )}

      {hasStreamSource && (
        <div className="camera-source-tabs" role="group" aria-label="Camera source">
          <button type="button" className={streamMode ? "camera-view-active" : ""} aria-pressed={streamMode} onClick={() => { setStreamOnline([false, false]); setStreamMode(true); }}>Stream URLs</button>
          <button type="button" className={!streamMode ? "camera-view-active" : ""} aria-pressed={!streamMode} onClick={() => { setStreamOnline([false, false]); setStreamMode(false); }}>This computer</button>
        </div>
      )}

      <div className={`camera-feed-grid${viewMode !== "both" ? " camera-feed-grid-single" : ""}`}>
        {cameraSlots.map((slot) => {
          const camera = streamCameras[slot];
          const selectedDevice = devices.find((device) => device.deviceId === selectedDeviceIds[slot]);
          const selectedDeviceIndex = selectedDevice ? devices.indexOf(selectedDevice) : -1;
          const deviceLabel = selectedDevice ? deviceOptionLabel(selectedDevice, selectedDeviceIndex, devices) : undefined;
          const title = !streamMode && deviceLabel ? deviceLabel : camera.label;
          const stream = streamMode ? null : deviceStreams[slot];
          const hidden = viewMode !== "both" && viewMode !== slot;
          return (
            <section className={`camera-feed-card${hidden ? " camera-feed-card-hidden" : ""}`} key={slot} aria-label={title}>
              <div className="camera-feed-heading">
                <strong>{title}</strong>
                <span>{streamMode ? camera.coverage : stream ? "LOCAL DEVICE" : "NO SIGNAL"}</span>
              </div>
              <label className="camera-role-field">
                <span>ANGLE</span>
                <select
                  className="camera-device-select"
                  aria-label={`Set view angle for ${camera.label}`}
                  value={cameraAngleRoles[slot]}
                  onChange={(event) => {
                    const angle = event.target.value as CameraAngle;
                    setCameraAngleRoles((current) => {
                      const next: [CameraAngle, CameraAngle] = [...current];
                      next[slot] = angle;
                      return next;
                    });
                    setAngleNotice("");
                  }}
                >
                  <option value="unknown">Choose angle</option>
                  <option value="front">Frontal</option>
                  <option value="overhead">Overhead</option>
                  <option value="oblique">Side / oblique</option>
                </select>
              </label>
              <div className="camera-feed-screen">
                <FeedScreen
                  camera={camera}
                  stream={stream}
                  streamMode={streamMode}
                  onMediaElement={mediaElementCallbacks[slot]}
                  onStreamStatus={(online) => setStreamOnline((current) => {
                    const next: [boolean, boolean] = [...current];
                    next[slot] = online;
                    return next;
                  })}
                />
                {stream && !streamMode && <span className="camera-feed-live"><i />LIVE</span>}
              </div>
              {!streamMode && devices.length > 0 && !hidden && (
                <select
                  className="camera-device-select"
                  aria-label={`Select device for ${camera.label}`}
                  value={selectedDeviceIds[slot]}
                  onChange={(event) => void chooseDevice(slot, event)}
                >
                  <option value="">Choose a camera</option>
                  {devices.map((device) => (
                    <option
                      key={device.deviceId}
                      value={device.deviceId}
                      disabled={isConnecting || selectedDeviceIds[1 - slot] === device.deviceId}
                    >
                      {deviceOptionLabel(device, devices.indexOf(device), devices)}
                    </option>
                  ))}
                </select>
              )}
            </section>
          );
        })}
      </div>

      <details className="camera-angle-details">
        <summary>Compare view strengths and limits</summary>
        <div className="camera-angle-tools">
          <label className="camera-goal-field">
            <span>WHAT DO YOU NEED TO SEE?</span>
            <select value={inspectionGoal} onChange={(event) => { setInspectionGoal(event.target.value as InspectionGoal); setAngleNotice(""); }}>
              {Object.entries(inspectionGoals).map(([value, goal]) => <option value={value} key={value}>{goal.label}</option>)}
            </select>
          </label>
          <button type="button" className="camera-recommend-button" onClick={chooseRecommendedAngle}>Use recommended view</button>
          {angleNotice && <p className="camera-angle-notice" role="status">{angleNotice}</p>}
          <div className="camera-angle-reference">
            {(["front", "overhead", "oblique"] as const).map((angle) => (
              <article key={angle}>
                <strong>{cameraAngles[angle].label}</strong>
                <span>Best: {cameraAngles[angle].bestFor}</span>
                <small>Limit: {cameraAngles[angle].limitation}</small>
              </article>
            ))}
          </div>
          <p className="camera-panel-note">Recommendations use the roles you assign; the app does not yet detect occlusion from image content.</p>
        </div>
      </details>

      <YoloDetectionPanel
        mediaElementsRef={mediaElementsRef}
        feedLabels={detectionFeedLabels}
        feedsAvailable={detectionFeedsAvailable}
      />

      <StereoVisionPanel pair={stereoPair} onCapture={captureStereoPair} captureError={stereoCaptureError} />

      {cameraError && <p className="camera-error" role="status">{cameraError}</p>}
      <p className="camera-panel-note">
        Use Both to compare the angles, or focus one camera. Assign each camera's physical view above to make recommendations useful.
      </p>
      {hasStreamSource && !streamMode && devices.length === 0 && (
        <button type="button" className="camera-connect-button camera-secondary-connect" onClick={connectBrowserCameras} disabled={isConnecting}>
          {isConnecting ? "Connecting…" : "Find local cameras"}
        </button>
      )}
      {hasStreamSource && !streamMode && deviceStreams.some(Boolean) && (
        <button type="button" className="camera-disconnect-button camera-secondary-connect" onClick={disconnectBrowserCameras}>Disconnect local cameras</button>
      )}
    </article>
  );
}
