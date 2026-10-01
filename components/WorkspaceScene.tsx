"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { getStackHeight, type InitialWorkspace, type MoveRequest, type Selection, type Stack } from "@/lib/workspace";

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
};

const containerPalette = ["#357d9a", "#3c91a1", "#457890", "#d38b53", "#477e70", "#5f87aa"];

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

export default function WorkspaceScene({ map, onSelect, moveRequest, onMoveComplete, resetKey }: WorkspaceSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<SceneRuntime | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const length = map.workspace.lengthXMm / 1000;
    const depth = map.workspace.widthYMm / 1000;
    const containerLength = map.containerDimensions.lengthXMm / 1000;
    const containerWidth = map.containerDimensions.widthYMm / 1000;
    const containerHeight = map.containerDimensions.heightZMm / 1000;
    const truckLength = map.truckLayout.lengthXMm / 1000;
    const truckWidth = map.truckLayout.widthYMm / 1000;
    const storageLength = map.zones.storage.lengthXMm / 1000;
    const storageX0 = map.zones.storage.originXMm / 1000 - length / 2;
    const transportX0 = map.zones.transport.originXMm / 1000 - length / 2;
    const cargoOffsetX = (containerLength - truckLength) / 2;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#eef3f2");
    const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 30);
    const cameraScale = Math.max(length, depth);
    camera.position.set(cameraScale * 1.35, cameraScale * 1.2, cameraScale * 1.45);
    camera.lookAt(0, 0.05, 0);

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
    controls.target.set(0, 0.04, 0);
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

    const addZoneFloor = (xMm: number, lengthMm: number, color: string) => {
      const zoneFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(lengthMm / 1000, depth),
        new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0.02 }),
      );
      zoneFloor.rotation.x = -Math.PI / 2;
      zoneFloor.position.set((xMm + lengthMm / 2) / 1000 - length / 2, -0.012, 0);
      zoneFloor.receiveShadow = true;
      scene.add(zoneFloor);
    };
    addZoneFloor(map.zones.storage.originXMm, map.zones.storage.lengthXMm, "#f6f8f7");
    addZoneFloor(map.zones.transport.originXMm, map.zones.transport.lengthXMm, "#eaf2ef");

    const gridMaterial = new THREE.LineBasicMaterial({ color: "#d6e0df", transparent: true, opacity: 0.8 });
    const gridY = -0.009;
    const uniqueColumns = [...new Set(map.stacks.map((stack) => stack.xMm))];
    const uniqueRows = [...new Set(map.stacks.map((stack) => stack.yMm))];
    for (const xMm of uniqueColumns) {
      const x = xMm / 1000 - length / 2;
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, gridY, -depth / 2),
        new THREE.Vector3(x, gridY, depth / 2),
      ]), gridMaterial));
    }
    for (const yMm of uniqueRows) {
      const z = yMm / 1000 - depth / 2;
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(storageX0, gridY, z),
        new THREE.Vector3(storageX0 + storageLength, gridY, z),
      ]), gridMaterial));
    }

    const borderY = -0.007;
    const leftX = -length / 2;
    const rightX = length / 2;
    const frontZ = -depth / 2;
    const backZ = depth / 2;
    addGroundLine(scene, new THREE.Vector3(leftX, borderY, frontZ), new THREE.Vector3(rightX, borderY, frontZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(rightX, borderY, frontZ), new THREE.Vector3(rightX, borderY, backZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(rightX, borderY, backZ), new THREE.Vector3(leftX, borderY, backZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(leftX, borderY, backZ), new THREE.Vector3(leftX, borderY, frontZ), "#9cacab");
    addGroundLine(scene, new THREE.Vector3(transportX0, borderY, frontZ), new THREE.Vector3(transportX0, borderY, backZ), "#4d8e80", 0.95);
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
      locationType: "storage" | "truck",
      locationCode: string,
      level: number | null,
    ) => {
      const geometry = sharedContainerGeometry;
      const container = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color: paletteFor(containerId), roughness: 0.66, metalness: 0.08, emissive: "#000000",
      }));
      container.position.set(x, baseY + containerHeight / 2, z);
      container.castShadow = true;
      container.receiveShadow = true;
      container.userData.pickData = { locationType, locationCode, containerId, level } satisfies PickData;
      container.add(new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry),
        new THREE.LineBasicMaterial({ color: "#183341", transparent: true, opacity: 0.44 }),
      ));
      scene.add(container);
      pickables.push(container);
      meshByContainerId.set(containerId, container);
    };

    for (const stack of map.stacks) {
      const x = stack.xMm / 1000 - length / 2;
      const z = stack.yMm / 1000 - depth / 2;
      positionByLocationCode.set(stack.code, { x, z });
      const target = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.min(0.105, storageLength / map.layout.columnsX), Math.min(0.065, depth / map.layout.rowsY)),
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

    for (const bay of map.truckBays) {
      const bayX = bay.xMm / 1000 - length / 2;
      const bayZ = bay.yMm / 1000 - depth / 2;
      const bayMark = new THREE.Mesh(
        new THREE.PlaneGeometry(truckLength, truckWidth),
        new THREE.MeshBasicMaterial({ color: bay.truckId ? "#d1e2dc" : "#dfeae7", transparent: true, opacity: bay.truckId ? 0.8 : 0.52, side: THREE.DoubleSide }),
      );
      bayMark.rotation.x = -Math.PI / 2;
      bayMark.position.set(bayX, 0.001, bayZ);
      bayMark.userData.pickData = { locationType: "bay", locationCode: bay.code, containerId: null, level: null } satisfies PickData;
      scene.add(bayMark);
      pickables.push(bayMark);
      const bayEdge = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(truckLength, 0.001, truckWidth)),
        new THREE.LineBasicMaterial({ color: bay.truckId ? "#7fa99d" : "#a7bcb6", transparent: true, opacity: 0.8 }),
      );
      bayEdge.position.set(bayX, 0.003, bayZ);
      scene.add(bayEdge);
      if (!bay.truckId) continue;

      const truck = map.trucks.find((entry) => entry.id === bay.truckId);
      if (!truck) continue;
      const truckGroup = new THREE.Group();
      truckGroup.position.set(bayX, 0, bayZ);
      const bodyGeometry = new THREE.BoxGeometry(truckLength, 0.025, truckWidth);
      const chassis = new THREE.Mesh(bodyGeometry, new THREE.MeshStandardMaterial({ color: "#537970", roughness: 0.7, metalness: 0.15 }));
      chassis.position.y = 0.0125;
      chassis.castShadow = true;
      chassis.receiveShadow = true;
      chassis.userData.pickData = { locationType: "truck", locationCode: truck.id, containerId: truck.containerId, level: null } satisfies PickData;
      truckGroup.add(chassis);
      pickables.push(chassis);

      const cab = new THREE.Mesh(
        new THREE.BoxGeometry(0.045, 0.042, truckWidth * 0.88),
        new THREE.MeshStandardMaterial({ color: "#88aaa1", roughness: 0.62, metalness: 0.1 }),
      );
      cab.position.set(truckLength / 2 - 0.0225, 0.046, 0);
      cab.castShadow = true;
      cab.userData.pickData = { locationType: "truck", locationCode: truck.id, containerId: truck.containerId, level: null } satisfies PickData;
      truckGroup.add(cab);
      pickables.push(cab);

      for (const axleX of [-truckLength * 0.31, truckLength * 0.3]) {
        for (const sideZ of [-truckWidth * 0.48, truckWidth * 0.48]) {
          const wheel = new THREE.Mesh(
            new THREE.CylinderGeometry(0.011, 0.011, 0.008, 16),
            new THREE.MeshStandardMaterial({ color: "#344847", roughness: 0.92 }),
          );
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(axleX, 0.012, sideZ);
          truckGroup.add(wheel);
        }
      }
      scene.add(truckGroup);

      const cargoX = bayX + cargoOffsetX;
      positionByLocationCode.set(truck.id, { x: cargoX, z: bayZ });
      positionByLocationCode.set(bay.code, { x: cargoX, z: bayZ });
      if (truck.containerId) {
        addContainer(truck.containerId, cargoX, bayZ, map.truckLayout.deckZMm / 1000, "truck", truck.id, null);
      }
    }

    runtimeRef.current = {
      meshByContainerId,
      positionByLocationCode,
      containerHeight,
      truckDeckHeight: map.truckLayout.deckZMm / 1000,
      zBaseMmByLevel: map.layout.zBaseMmByLevel,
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
        hit.object.material.emissive.set("#69e3c1");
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
    const destination = runtime?.positionByLocationCode.get(moveRequest.toLocationCode);
    if (!runtime || !movingMesh || !destination) {
      onMoveComplete(moveRequest);
      return;
    }

    const start = movingMesh.position.clone();
    const destinationBase = moveRequest.toLocationType === "truck"
      ? runtime.truckDeckHeight
      : runtime.zBaseMmByLevel[(moveRequest.toLevel ?? 1) - 1] / 1000;
    const finish = new THREE.Vector3(destination.x, destinationBase + runtime.containerHeight / 2, destination.z);
    const clearance = moveRequest.clearanceMm / 1000;
    const arcHeight = Math.max(0.08, clearance - (start.y + finish.y) / 2);
    const durationMs = 1500;
    let startedAt = 0;
    let frame = 0;

    const animateMove = (time: number) => {
      if (startedAt === 0) startedAt = time;
      const progress = Math.min((time - startedAt) / durationMs, 1);
      const eased = progress * progress * (3 - 2 * progress);
      const arc = Math.sin(Math.PI * eased) * arcHeight;
      movingMesh.position.set(
        start.x + (finish.x - start.x) * eased,
        start.y + (finish.y - start.y) * eased + arc,
        start.z + (finish.z - start.z) * eased,
      );
      movingMesh.rotation.z = Math.sin(Math.PI * eased) * 0.035;
      movingMesh.rotation.x = Math.sin(Math.PI * eased) * 0.018;
      if (progress < 1) {
        frame = window.requestAnimationFrame(animateMove);
        return;
      }
      movingMesh.position.copy(finish);
      movingMesh.rotation.set(0, 0, 0);
      onMoveComplete(moveRequest);
    };
    frame = window.requestAnimationFrame(animateMove);
    return () => window.cancelAnimationFrame(frame);
  }, [moveRequest, onMoveComplete]);

  return <div className="workspace-canvas" ref={mountRef} aria-label="Interactive 3D workspace map" />;
}
