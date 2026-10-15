"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { getSimulationLengthXMm, getStackHeight, getTruckBayDisplayPosition, type InitialWorkspace, type MoveRequest, type Selection } from "@/lib/workspace";

type WorkspaceSceneProps = {
  map: InitialWorkspace;
  onSelect: (selection: Selection | null) => void;
  moveRequest: MoveRequest | null;
  onMoveComplete: (request: MoveRequest) => void;
  resetKey: number;
};

type PickData = {
  locationType: Selection["locationType"];
  locationCode: string;
  containerId: string | null;
  level: number | null;
};

type SceneRuntime = {
  meshByContainerId: Map<string, THREE.Mesh>;
  positionByLocationCode: Map<string, { x: number; z: number }>;
  containerHeight: number;
  truckDeckHeight: number;
  zBaseMmByLevel: number[];
  gantry: {
    root: THREE.Group;
    trolley: THREE.Group;
    centerX: number;
    beamHeight: number;
    setSpreaderWorldY: (worldY: number) => void;
  };
};

const containerPalette = ["#347d86", "#d97749", "#6385a0", "#758f74", "#c69d56", "#64727d"];

function paletteFor(id: string): string {
  const number = Number(id.match(/\d+/)?.[0] ?? 0);
  return containerPalette[number % containerPalette.length];
}

function addGroundLine(scene: THREE.Scene, start: THREE.Vector3, end: THREE.Vector3, color: string, opacity = 0.75) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([start, end]),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity }),
  );
  scene.add(line);
}

function easeBetween(progress: number, start: number, end: number): number {
  const amount = THREE.MathUtils.clamp((progress - start) / (end - start), 0, 1);
  return amount * amount * (3 - 2 * amount);
}

export default function WorkspaceScene({ map, onSelect, moveRequest, onMoveComplete, resetKey }: WorkspaceSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<SceneRuntime | null>(null);
  const gantryPoseRef = useRef<{ x: number; z: number } | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    // Turn the storage footprint by 90° in the 3D view: its long X dimension
    // now follows the gantry's rail travel (world Z), while trucks stay on both
    // sides of the span (world X).
    const lengthMm = getSimulationLengthXMm(map);
    const length = lengthMm / 1000;
    const depthMm = Math.max(map.workspace.widthYMm, map.workspace.lengthXMm);
    const depth = depthMm / 1000;
    const storage = map.zones.storage;
    const storageWidthXmm = storage.widthYMm;
    const storageLengthZmm = map.workspace.lengthXMm;
    const storageWidthX = storageWidthXmm / 1000;
    const storageLengthZ = storageLengthZmm / 1000;
    const storageDisplayScaleZ = storageLengthZmm / storage.lengthXMm;
    const storageDisplayOriginXmm = (lengthMm - storageWidthXmm) / 2;
    const storageDisplayOriginZmm = (depthMm - storageLengthZmm) / 2;
    const storageX0 = storageDisplayOriginXmm / 1000 - length / 2;
    const storageX1 = storageX0 + storageWidthX;
    const storageZ0 = storageDisplayOriginZmm / 1000 - depth / 2;
    const storageZ1 = storageZ0 + storageLengthZ;
    const containerLength = map.containerDimensions.lengthXMm / 1000;
    const containerWidth = map.containerDimensions.widthYMm / 1000;
    const containerHeight = map.containerDimensions.heightZMm / 1000;
    const railInsetMm = map.truckLayout.lengthXMm / 2;
    const leftTrackMm = Math.max(0, storageDisplayOriginXmm - railInsetMm);
    const rightTrackMm = Math.min(lengthMm, storageDisplayOriginXmm + storageWidthXmm + railInsetMm);
    const leftTrackX = leftTrackMm / 1000 - length / 2;
    const rightTrackX = rightTrackMm / 1000 - length / 2;
    const gantryCenterX = (leftTrackX + rightTrackX) / 2;
    const gantrySpan = rightTrackX - leftTrackX;
    const tallestPossibleTop = Math.max(
      0,
      ...map.layout.zBaseMmByLevel.map((base) => base + map.containerDimensions.heightZMm),
    ) / 1000;
    const beamHeight = Math.max(0.42, tallestPossibleTop + 0.2);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#eceee6");
    const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 30);
    const cameraScale = Math.max(length, depth);
    camera.position.set(cameraScale * 1.35, cameraScale * 1.3, cameraScale * 1.45);
    camera.lookAt(0, beamHeight * 0.22, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.target.set(0, beamHeight * 0.22, 0);
    controls.minDistance = cameraScale * 0.72;
    controls.maxDistance = cameraScale * 3.3;
    controls.maxPolarAngle = Math.PI / 2.02;
    controls.update();

    scene.add(new THREE.HemisphereLight("#ffffff", "#cbd7d5", 2.05));
    const keyLight = new THREE.DirectionalLight("#fff6e8", 3.0);
    keyLight.position.set(-0.7, 1.8, 0.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -1.2;
    keyLight.shadow.camera.right = 1.2;
    keyLight.shadow.camera.top = 1.2;
    keyLight.shadow.camera.bottom = -1.2;
    scene.add(keyLight);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(length, depth),
      new THREE.MeshStandardMaterial({ color: "#e4ebe4", roughness: 0.94 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.016;
    ground.receiveShadow = true;
    scene.add(ground);

    const storageFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(storageWidthX, storageLengthZ),
      new THREE.MeshStandardMaterial({ color: "#f4f3eb", roughness: 0.92, metalness: 0.02 }),
    );
    storageFloor.rotation.x = -Math.PI / 2;
    storageFloor.position.set(storageX0 + storageWidthX / 2, -0.012, storageZ0 + storageLengthZ / 2);
    storageFloor.receiveShadow = true;
    scene.add(storageFloor);

    const gridMaterial = new THREE.LineBasicMaterial({ color: "#cdd5cc", transparent: true, opacity: 0.8 });
    const gridY = -0.009;
    const uniqueColumns = [...new Set(map.stacks.map((stack) => stack.xMm))];
    const uniqueRows = [...new Set(map.stacks.map((stack) => stack.yMm))];
    for (const columnXmm of uniqueColumns) {
      const columnOffsetMm = columnXmm - storage.originXMm - storage.lengthXMm / 2;
      const z = (storageDisplayOriginZmm + storageLengthZmm / 2 - columnOffsetMm * storageDisplayScaleZ) / 1000 - depth / 2;
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(storageX0, gridY, z),
        new THREE.Vector3(storageX1, gridY, z),
      ]), gridMaterial));
    }
    for (const rowYmm of uniqueRows) {
      const x = (storageDisplayOriginXmm + rowYmm - storage.originYMm) / 1000 - length / 2;
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, gridY, storageZ0),
        new THREE.Vector3(x, gridY, storageZ1),
      ]), gridMaterial));
    }

    const borderY = -0.007;
    const workspaceLeftX = -length / 2;
    const workspaceRightX = length / 2;
    const frontZ = -depth / 2;
    const backZ = depth / 2;
    addGroundLine(scene, new THREE.Vector3(workspaceLeftX, borderY, frontZ), new THREE.Vector3(workspaceRightX, borderY, frontZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(workspaceRightX, borderY, frontZ), new THREE.Vector3(workspaceRightX, borderY, backZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(workspaceRightX, borderY, backZ), new THREE.Vector3(workspaceLeftX, borderY, backZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(workspaceLeftX, borderY, backZ), new THREE.Vector3(workspaceLeftX, borderY, frontZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(storageX0, borderY, storageZ0), new THREE.Vector3(storageX1, borderY, storageZ0), "#dd7748", 0.95);
    addGroundLine(scene, new THREE.Vector3(storageX0, borderY, storageZ1), new THREE.Vector3(storageX1, borderY, storageZ1), "#dd7748", 0.95);

    // Two linked portal frames sit at the front and rear of the gantry. Keep
    // their four uprights visibly separated while staying inside the scene.
    const supportLegOffsetZ = Math.min(0.22, depth * 0.44);
    const railBedMaterial = new THREE.MeshStandardMaterial({ color: "#9bb8ae", roughness: 0.72, metalness: 0.08 });
    const railMaterial = new THREE.MeshStandardMaterial({ color: "#183338", roughness: 0.5, metalness: 0.48 });
    for (const trackX of [leftTrackX, rightTrackX]) {
      const bed = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, depth + supportLegOffsetZ * 2 + 0.02), railBedMaterial);
      bed.position.set(trackX, 0, 0);
      bed.receiveShadow = true;
      scene.add(bed);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, depth + supportLegOffsetZ * 2 + 0.04), railMaterial);
      rail.position.set(trackX, 0.011, 0);
      rail.castShadow = true;
      scene.add(rail);
      for (const tieIndex of Array.from({ length: map.layout.columnsX + 1 }, (_, index) => index)) {
        const tie = new THREE.Mesh(
          new THREE.BoxGeometry(0.075, 0.006, 0.018),
          new THREE.MeshStandardMaterial({ color: "#738985", roughness: 0.8 }),
        );
        tie.position.set(trackX, 0.004, -depth / 2 + (depth * tieIndex) / map.layout.columnsX);
        scene.add(tie);
      }
    }

    const gantryHome = gantryPoseRef.current ?? { x: gantryCenterX, z: 0 };
    const gantryRoot = new THREE.Group();
    gantryRoot.position.set(gantryCenterX, 0, gantryHome.z);
    scene.add(gantryRoot);

    const gantryOrange = new THREE.MeshStandardMaterial({ color: "#e57545", roughness: 0.53, metalness: 0.12 });
    const gantryNavy = new THREE.MeshStandardMaterial({ color: "#183338", roughness: 0.54, metalness: 0.24 });
    const gantrySteel = new THREE.MeshStandardMaterial({ color: "#78948f", roughness: 0.48, metalness: 0.42 });
    const gantryWheel = new THREE.MeshStandardMaterial({ color: "#293f40", roughness: 0.88, metalness: 0.08 });
    const gantryCable = new THREE.MeshStandardMaterial({ color: "#334c4b", roughness: 0.6, metalness: 0.42 });
    const leftLocalX = leftTrackX - gantryCenterX;
    const rightLocalX = rightTrackX - gantryCenterX;

    const truckCargoOffsetMm = map.truckLayout.lengthXMm * (1 / 2 + 1 / 6);
    const leftTruckOutreachMm = leftTrackMm - truckCargoOffsetMm;
    const rightTruckOutreachMm = lengthMm - rightTrackMm - truckCargoOffsetMm;
    const gantryCantilever = Math.max(0.2, Math.max(leftTruckOutreachMm, rightTruckOutreachMm) / 1000 + 0.015);
    const beamLength = gantrySpan + gantryCantilever * 2;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(beamLength, 0.072, 0.105), gantryOrange);
    beam.position.y = beamHeight;
    beam.castShadow = true;
    beam.receiveShadow = true;
    gantryRoot.add(beam);
    const beamCap = new THREE.Mesh(new THREE.BoxGeometry(beamLength + 0.012, 0.012, 0.112), gantryNavy);
    beamCap.position.y = beamHeight + 0.042;
    beamCap.castShadow = true;
    gantryRoot.add(beamCap);

    // Low safety rails along the bridge give the top of the crane the same
    // industrial catwalk silhouette as the reference.
    for (const railZ of [-0.078, 0.078]) {
      const handrail = new THREE.Mesh(new THREE.BoxGeometry(beamLength * 0.78, 0.006, 0.006), gantryNavy);
      handrail.position.set(0, beamHeight + 0.088, railZ);
      handrail.castShadow = true;
      gantryRoot.add(handrail);
      for (const fraction of [-0.46, -0.23, 0, 0.23, 0.46]) {
        const railPost = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.043, 0.006), gantryNavy);
        railPost.position.set(beamLength * fraction, beamHeight + 0.066, railZ);
        gantryRoot.add(railPost);
      }
    }

    for (const localX of [leftLocalX, rightLocalX]) {
      const legHeight = beamHeight - 0.018;
      const footHeight = 0.064;
      // Each side is one rectangular two-post frame; the pair of frames is
      // tied together by the main bridge beam above.
      const sideFrame = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.058, supportLegOffsetZ * 2 + 0.055), gantryOrange);
      sideFrame.position.set(localX, beamHeight - 0.05, 0);
      sideFrame.castShadow = true;
      sideFrame.receiveShadow = true;
      gantryRoot.add(sideFrame);

      const lowerTie = new THREE.Mesh(
        new THREE.BoxGeometry(0.072, 0.026, supportLegOffsetZ * 2 + 0.055),
        gantryOrange,
      );
      lowerTie.position.set(localX, footHeight - 0.005, 0);
      lowerTie.castShadow = true;
      lowerTie.receiveShadow = true;
      gantryRoot.add(lowerTie);

      for (const legZ of [-supportLegOffsetZ, supportLegOffsetZ]) {
        // Keep all four legs plumb and independent; no A-frame braces.
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.052, legHeight - footHeight, 0.05), gantryOrange);
        leg.position.set(localX, (footHeight + legHeight) / 2, legZ);
        leg.castShadow = true;
        leg.receiveShadow = true;
        gantryRoot.add(leg);

        for (const wheelOffsetZ of [-0.038, 0.038]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.018, 16), gantryWheel);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(localX, 0.025, legZ + wheelOffsetZ);
          wheel.castShadow = true;
          gantryRoot.add(wheel);
        }
        const bogie = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.026, 0.1), gantryNavy);
        bogie.position.set(localX, 0.043, legZ);
        bogie.castShadow = true;
        gantryRoot.add(bogie);
        const footPlate = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.02, 0.13), gantryOrange);
        footPlate.position.set(localX, 0.055, legZ);
        footPlate.castShadow = true;
        footPlate.receiveShadow = true;
        gantryRoot.add(footPlate);
      }
    }

    const trolley = new THREE.Group();
    trolley.position.set(gantryHome.x - gantryCenterX, beamHeight + 0.075, 0);
    gantryRoot.add(trolley);
    const trolleyBody = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.055, 0.11), gantryNavy);
    trolleyBody.castShadow = true;
    trolley.add(trolleyBody);
    for (const wheelX of [-0.052, 0.052]) {
      for (const wheelZ of [-0.038, 0.038]) {
        const trolleyWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.018, 12), gantryWheel);
        trolleyWheel.rotation.x = Math.PI / 2;
        trolleyWheel.position.set(wheelX, -0.012, wheelZ);
        trolley.add(trolleyWheel);
      }
    }
    const trolleySignal = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshStandardMaterial({ color: "#1d7167", emissive: "#1d7167", emissiveIntensity: 0.24 }));
    trolleySignal.position.set(0.034, 0.025, 0);
    trolley.add(trolleySignal);

    const spreader = new THREE.Group();
    trolley.add(spreader);
    const spreaderFrame = new THREE.Mesh(
      new THREE.BoxGeometry(containerLength * 0.88, 0.012, containerWidth * 0.9),
      gantrySteel,
    );
    spreaderFrame.castShadow = true;
    spreader.add(spreaderFrame);
    for (const endX of [-containerLength * 0.38, containerLength * 0.38]) {
      const twistLock = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.022, 0.016), gantryOrange);
      twistLock.position.set(endX, -0.014, 0);
      twistLock.castShadow = true;
      spreader.add(twistLock);
    }

    const cableOffsets = [
      [-containerLength * 0.36, -containerWidth * 0.32],
      [-containerLength * 0.36, containerWidth * 0.32],
      [containerLength * 0.36, -containerWidth * 0.32],
      [containerLength * 0.36, containerWidth * 0.32],
    ];
    const cables = cableOffsets.map(([offsetX, offsetZ]) => {
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 1, 6), gantryCable);
      cable.position.set(offsetX, -0.06, offsetZ);
      cable.scale.y = 0.12;
      trolley.add(cable);
      return cable;
    });
    const setSpreaderWorldY = (worldY: number) => {
      const relativeY = worldY - trolley.position.y;
      spreader.position.y = relativeY;
      const cableLength = Math.max(0.012, -relativeY);
      cables.forEach((cable, index) => {
        cable.position.set(cableOffsets[index][0], -cableLength / 2, cableOffsets[index][1]);
        cable.scale.y = cableLength;
      });
    };
    setSpreaderWorldY(beamHeight - 0.12);

    const pickables: THREE.Object3D[] = [];
    const sharedContainerGeometry = new THREE.BoxGeometry(containerLength, containerHeight, containerWidth);
    const selectedMesh = { current: null as THREE.Mesh | null };
    const meshByContainerId = new Map<string, THREE.Mesh>();
    const positionByLocationCode = new Map<string, { x: number; z: number }>();

    const addContainer = (
      containerId: string,
      x: number,
      z: number,
      baseY: number,
      locationType: Selection["locationType"],
      locationCode: string,
      level: number | null,
    ) => {
      const container = new THREE.Mesh(sharedContainerGeometry, new THREE.MeshStandardMaterial({
        color: paletteFor(containerId), roughness: 0.66, metalness: 0.08, emissive: "#000000",
      }));
      container.position.set(x, baseY + containerHeight / 2, z);
      container.rotation.y = locationType === "storage" ? Math.PI / 2 : 0;
      container.castShadow = true;
      container.receiveShadow = true;
      container.userData.pickData = { locationType, locationCode, containerId, level } satisfies PickData;
      container.add(new THREE.LineSegments(
        new THREE.EdgesGeometry(sharedContainerGeometry),
        new THREE.LineBasicMaterial({ color: "#183341", transparent: true, opacity: 0.44 }),
      ));
      scene.add(container);
      pickables.push(container);
      meshByContainerId.set(containerId, container);
    };

    for (const stack of map.stacks) {
      const x = (storageDisplayOriginXmm + stack.yMm - storage.originYMm) / 1000 - length / 2;
      const columnOffsetMm = stack.xMm - storage.originXMm - storage.lengthXMm / 2;
      const z = (storageDisplayOriginZmm + storageLengthZmm / 2 - columnOffsetMm * storageDisplayScaleZ) / 1000 - depth / 2;
      positionByLocationCode.set(stack.code, { x, z });
      const target = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.min(0.065, storageWidthX / map.layout.rowsY), storageLengthZ / map.layout.columnsX),
        new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0, colorWrite: false, side: THREE.DoubleSide }),
      );
      target.rotation.x = -Math.PI / 2;
      target.position.set(x, 0.002, z);
      target.userData.pickData = { locationType: "storage", locationCode: stack.code, containerId: null, level: null } satisfies PickData;
      scene.add(target);
      pickables.push(target);

      if (getStackHeight(stack) === 0) {
        const marker = new THREE.Mesh(
          new THREE.CircleGeometry(Math.min(containerWidth, containerLength) * 0.12, 24),
          new THREE.MeshBasicMaterial({ color: "#b7c5c3", transparent: true, opacity: 0.8 }),
        );
        marker.rotation.x = -Math.PI / 2;
        marker.position.set(x, -0.004, z);
        scene.add(marker);
      }
      stack.levels.forEach((containerId, levelIndex) => {
        if (!containerId) return;
        addContainer(containerId, x, z, map.layout.zBaseMmByLevel[levelIndex] / 1000, "storage", stack.code, levelIndex + 1);
      });
    }

    const truckLength = map.truckLayout.lengthXMm / 1000;
    const truckWidth = map.truckLayout.widthYMm / 1000;
    const truckDeckHeight = map.truckLayout.deckZMm / 1000;
    const truckMaterials = {
      chassis: new THREE.MeshStandardMaterial({ color: "#183338", roughness: 0.68, metalness: 0.2 }),
      cab: new THREE.MeshStandardMaterial({ color: "#f0eee5", roughness: 0.52, metalness: 0.06 }),
      glass: new THREE.MeshStandardMaterial({ color: "#274653", roughness: 0.3, metalness: 0.18 }),
      wheels: new THREE.MeshStandardMaterial({ color: "#26383a", roughness: 0.9 }),
      bay: new THREE.MeshStandardMaterial({ color: "#d8e5df", roughness: 0.93, metalness: 0.02 }),
    };
    const truckByBayCode = new Map(map.trucks.map((truck) => [truck.bayCode, truck]));
    for (const bay of map.truckBays) {
      const displayPosition = getTruckBayDisplayPosition(map, bay);
      const bayXmm = displayPosition.side === "left"
        ? leftTrackMm - map.truckLayout.lengthXMm / 2
        : rightTrackMm + map.truckLayout.lengthXMm / 2;
      const cargoXMm = bayXmm + (displayPosition.side === "left" ? 1 : -1) * (truckLength / 6);
      const x = bayXmm / 1000 - length / 2;
      const z = displayPosition.yMm / 1000 - map.workspace.widthYMm / 2000;
      const cargoX = cargoXMm / 1000 - length / 2;
      positionByLocationCode.set(bay.code, { x: cargoX, z });

      const bayPadGeometry = new THREE.BoxGeometry(truckLength + 0.024, 0.004, truckWidth + 0.018);
      const bayPad = new THREE.Mesh(bayPadGeometry, truckMaterials.bay);
      bayPad.position.set(x, -0.005, z);
      bayPad.receiveShadow = true;
      bayPad.userData.pickData = { locationType: "bay", locationCode: bay.code, containerId: null, level: null } satisfies PickData;
      scene.add(bayPad);
      pickables.push(bayPad);

      const bayEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(bayPadGeometry),
        new THREE.LineBasicMaterial({ color: "#9bafa9", transparent: true, opacity: 0.85 }),
      );
      bayEdges.position.copy(bayPad.position);
      scene.add(bayEdges);

      const truck = truckByBayCode.get(bay.code);
      if (!truck) continue;
      positionByLocationCode.set(truck.id, { x: cargoX, z });
      const outward = displayPosition.side === "left" ? -1 : 1;
      const truckPickData = { locationType: "truck", locationCode: truck.id, containerId: truck.containerId, level: null } satisfies PickData;

      const chassis = new THREE.Mesh(new THREE.BoxGeometry(truckLength * 0.92, 0.014, truckWidth * 0.76), truckMaterials.chassis);
      chassis.position.set(x, truckDeckHeight - 0.007, z);
      chassis.castShadow = true;
      chassis.receiveShadow = true;
      chassis.userData.pickData = truckPickData;
      scene.add(chassis);
      pickables.push(chassis);

      for (const axleX of [-truckLength * 0.31, truckLength * 0.31]) {
        for (const wheelSide of [-1, 1]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.009, 12), truckMaterials.wheels);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(x + axleX, -0.003, z + wheelSide * (truckWidth * 0.49));
          wheel.castShadow = true;
          wheel.userData.pickData = truckPickData;
          scene.add(wheel);
          pickables.push(wheel);
        }
      }

      const cabLength = Math.min(0.038, truckLength * 0.28);
      const cabX = x + outward * truckLength * 0.32;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(cabLength, 0.035, truckWidth * 0.82), truckMaterials.cab);
      cab.position.set(cabX, truckDeckHeight + 0.0175, z);
      cab.castShadow = true;
      cab.receiveShadow = true;
      cab.userData.pickData = truckPickData;
      scene.add(cab);
      pickables.push(cab);

      const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.017, truckWidth * 0.62), truckMaterials.glass);
      windshield.position.set(cabX + outward * cabLength * 0.47, truckDeckHeight + 0.024, z);
      windshield.userData.pickData = truckPickData;
      scene.add(windshield);
      pickables.push(windshield);

      if (truck.containerId) {
        addContainer(truck.containerId, cargoX, z, truckDeckHeight, "truck", truck.id, null);
      }
    }

    runtimeRef.current = {
      meshByContainerId,
      positionByLocationCode,
      containerHeight,
      truckDeckHeight,
      zBaseMmByLevel: map.layout.zBaseMmByLevel,
      gantry: { root: gantryRoot, trolley, centerX: gantryCenterX, beamHeight, setSpreaderWorldY },
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerStart: { x: number; y: number } | null = null;
    const setPointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    };
    const clearSelected = () => {
      const material = selectedMesh.current?.material;
      if (material instanceof THREE.MeshStandardMaterial) {
        material.emissive.set("#000000");
        material.emissiveIntensity = 1;
      }
      selectedMesh.current = null;
    };
    const handlePointerDown = (event: PointerEvent) => {
      pointerStart = { x: event.clientX, y: event.clientY };
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (!pointerStart) return;
      const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
      pointerStart = null;
      if (moved > 5) return;
      setPointer(event);
      const hit = raycaster.intersectObjects(pickables, false)[0];
      if (!hit) {
        clearSelected();
        onSelect(null);
        return;
      }
      const pickData = hit.object.userData.pickData as PickData | undefined;
      if (!pickData) return;
      clearSelected();
      if (pickData.containerId && hit.object instanceof THREE.Mesh && hit.object.material instanceof THREE.MeshStandardMaterial) {
        hit.object.material.emissive.set("#f28b4c");
        hit.object.material.emissiveIntensity = 0.44;
        selectedMesh.current = hit.object;
      }
      onSelect({ ...pickData });
    };
    const handlePointerMove = (event: PointerEvent) => {
      setPointer(event);
      const hit = raycaster.intersectObjects(pickables, false)[0];
      renderer.domElement.style.cursor = hit ? "pointer" : "grab";
    };
    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);

    const resizeObserver = new ResizeObserver(() => {
      if (!mount.clientWidth || !mount.clientHeight) return;
      camera.aspect = mount.clientWidth / mount.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.clientWidth, mount.clientHeight, false);
    });
    resizeObserver.observe(mount);
    if (mount.clientWidth && mount.clientHeight) {
      camera.aspect = mount.clientWidth / mount.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.clientWidth, mount.clientHeight, false);
    }

    let frame = 0;
    const render = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = window.requestAnimationFrame(render);
    };
    render();

    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      controls.dispose();
      runtimeRef.current = null;
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
          geometries.add(object.geometry);
          const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
          objectMaterials.forEach((material) => {
            materials.add(material);
            Object.values(material).forEach((value) => {
              if (value instanceof THREE.Texture) textures.add(value);
            });
          });
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      textures.forEach((texture) => texture.dispose());
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
  }, [map, onSelect, resetKey]);

  useEffect(() => {
    if (!moveRequest) return;
    const runtime = runtimeRef.current;
    const movingMesh = runtime?.meshByContainerId.get(moveRequest.containerId);
    const source = runtime?.positionByLocationCode.get(moveRequest.fromLocationCode);
    const destination = runtime?.positionByLocationCode.get(moveRequest.toLocationCode);
    if (!runtime || !movingMesh || !source || !destination) {
      onMoveComplete(moveRequest);
      return;
    }

    const gantry = runtime.gantry;
    const startX = movingMesh.position.x;
    const startZ = movingMesh.position.z;
    const startY = movingMesh.position.y;
    const startRotationY = movingMesh.rotation.y;
    const finishRotationY = moveRequest.toLocationType === "storage" ? Math.PI / 2 : 0;
    const destinationBase = moveRequest.toLocationType === "truck"
      ? runtime.truckDeckHeight * 1000
      : runtime.zBaseMmByLevel[(moveRequest.toLevel ?? 1) - 1] ?? 0;
    const finishY = destinationBase / 1000 + runtime.containerHeight / 2;
    const highY = Math.max(moveRequest.clearanceMm / 1000, startY, finishY);
    const idleSpreaderY = gantry.beamHeight - 0.12;
    const pickupSpreaderY = startY + runtime.containerHeight / 2 + 0.008;
    const dropSpreaderY = finishY + runtime.containerHeight / 2 + 0.008;
    const initialGantryX = gantry.centerX + gantry.trolley.position.x;
    const initialGantryZ = gantry.root.position.z;
    const durationMs = 3900;
    let startedAt = 0;
    let frame = 0;

    const setRobotPose = (x: number, z: number, spreaderY: number) => {
      gantry.root.position.z = z;
      gantry.trolley.position.x = x - gantry.centerX;
      gantry.setSpreaderWorldY(spreaderY);
    };
    const animateMove = (time: number) => {
      if (startedAt === 0) startedAt = time;
      const progress = Math.min((time - startedAt) / durationMs, 1);

      if (progress < 0.15) {
        const amount = easeBetween(progress, 0, 0.15);
        setRobotPose(
          THREE.MathUtils.lerp(initialGantryX, source.x, amount),
          THREE.MathUtils.lerp(initialGantryZ, source.z, amount),
          idleSpreaderY,
        );
      } else if (progress < 0.29) {
        const amount = easeBetween(progress, 0.15, 0.29);
        setRobotPose(source.x, source.z, THREE.MathUtils.lerp(idleSpreaderY, pickupSpreaderY, amount));
      } else if (progress < 0.43) {
        const amount = easeBetween(progress, 0.29, 0.43);
        const containerY = THREE.MathUtils.lerp(startY, highY, amount);
        movingMesh.position.set(source.x, containerY, source.z);
        setRobotPose(source.x, source.z, containerY + runtime.containerHeight / 2 + 0.008);
      } else if (progress < 0.77) {
        const amount = easeBetween(progress, 0.43, 0.77);
        const containerX = THREE.MathUtils.lerp(source.x, destination.x, amount);
        const containerZ = THREE.MathUtils.lerp(source.z, destination.z, amount);
        movingMesh.position.set(containerX, highY, containerZ);
        movingMesh.rotation.y = THREE.MathUtils.lerp(startRotationY, finishRotationY, amount);
        setRobotPose(containerX, containerZ, highY + runtime.containerHeight / 2 + 0.008);
      } else if (progress < 0.92) {
        const amount = easeBetween(progress, 0.77, 0.92);
        const containerY = THREE.MathUtils.lerp(highY, finishY, amount);
        movingMesh.position.set(destination.x, containerY, destination.z);
        movingMesh.rotation.y = finishRotationY;
        setRobotPose(destination.x, destination.z, containerY + runtime.containerHeight / 2 + 0.008);
      } else {
        const amount = easeBetween(progress, 0.92, 1);
        movingMesh.position.set(destination.x, finishY, destination.z);
        setRobotPose(destination.x, destination.z, THREE.MathUtils.lerp(dropSpreaderY, idleSpreaderY, amount));
      }

      if (progress < 1) {
        frame = window.requestAnimationFrame(animateMove);
        return;
      }
      movingMesh.position.set(destination.x, finishY, destination.z);
      movingMesh.rotation.set(0, finishRotationY, 0);
      movingMesh.userData.pickData = {
        locationType: moveRequest.toLocationType,
        locationCode: moveRequest.toLocationCode,
        containerId: moveRequest.containerId,
        level: moveRequest.toLevel,
      } satisfies PickData;
      gantryPoseRef.current = { x: destination.x, z: destination.z };
      onMoveComplete(moveRequest);
    };
    frame = window.requestAnimationFrame(animateMove);
    return () => window.cancelAnimationFrame(frame);
  }, [moveRequest, onMoveComplete]);

  return <div className="workspace-canvas" ref={mountRef} aria-label="Interactive 3D workspace map with gantry robot" />;
}
