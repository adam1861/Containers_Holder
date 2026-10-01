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
  stack: Stack;
  containerId: string | null;
  level: number | null;
};

type SceneRuntime = {
  meshByContainerId: Map<string, THREE.Mesh>;
  positionByStackCode: Map<string, { x: number; z: number }>;
  containerHeight: number;
  zBaseMmByLevel: number[];
};

const containerPalette = ["#357d9a", "#3c91a1", "#457890", "#d38b53", "#477e70", "#5f87aa"];

function paletteFor(id: string): string {
  const number = Number(id.match(/\d+/)?.[0] ?? 0);
  return containerPalette[number % containerPalette.length];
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
    const pitchX = map.layout.gapXMm / 1000 + containerLength;
    const pitchY = map.layout.gapYMm / 1000 + containerWidth;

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

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(length, depth),
      new THREE.MeshStandardMaterial({ color: "#f6f8f7", roughness: 0.92, metalness: 0.02 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.012;
    floor.receiveShadow = true;
    scene.add(floor);

    const gridMaterial = new THREE.LineBasicMaterial({ color: "#d6e0df", transparent: true, opacity: 0.8 });
    const gridY = -0.009;
    for (let column = 0; column < map.layout.columnsX; column += 1) {
      const x = (column * pitchX + containerLength / 2) - length / 2;
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, gridY, -depth / 2),
        new THREE.Vector3(x, gridY, depth / 2),
      ]);
      scene.add(new THREE.Line(geometry, gridMaterial));
    }
    for (let row = 0; row < map.layout.rowsY; row += 1) {
      const z = (row * pitchY + containerWidth / 2) - depth / 2;
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-length / 2, gridY, z),
        new THREE.Vector3(length / 2, gridY, z),
      ]);
      scene.add(new THREE.Line(geometry, gridMaterial));
    }

    const borderPoints = [
      new THREE.Vector3(-length / 2, -0.007, -depth / 2),
      new THREE.Vector3(length / 2, -0.007, -depth / 2),
      new THREE.Vector3(length / 2, -0.007, depth / 2),
      new THREE.Vector3(-length / 2, -0.007, depth / 2),
      new THREE.Vector3(-length / 2, -0.007, -depth / 2),
    ];
    scene.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(borderPoints),
      new THREE.LineBasicMaterial({ color: "#9cacab", transparent: true, opacity: 0.8 }),
    ));

    const pickables: THREE.Object3D[] = [];
    const sharedContainerGeometry = new THREE.BoxGeometry(containerLength, containerHeight, containerWidth);
    const selectedMesh = { current: null as THREE.Mesh | null };
    const meshByContainerId = new Map<string, THREE.Mesh>();
    const positionByStackCode = new Map<string, { x: number; z: number }>();

    for (const stack of map.stacks) {
      const x = stack.xMm / 1000 - length / 2;
      const z = stack.yMm / 1000 - depth / 2;
      positionByStackCode.set(stack.code, { x, z });
      const positionTarget = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.min(pitchX * 0.9, length / map.layout.columnsX), Math.min(pitchY * 0.9, depth / map.layout.rowsY)),
        new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0, colorWrite: false, side: THREE.DoubleSide }),
      );
      positionTarget.rotation.x = -Math.PI / 2;
      positionTarget.position.set(x, 0.002, z);
      positionTarget.userData.pickData = { stack, containerId: null, level: null } satisfies PickData;
      scene.add(positionTarget);
      pickables.push(positionTarget);

      if (getStackHeight(stack) === 0) {
        const emptyMarker = new THREE.Mesh(
          new THREE.CircleGeometry(Math.min(containerWidth, containerLength) * 0.12, 24),
          new THREE.MeshBasicMaterial({ color: "#b7c5c3", transparent: true, opacity: 0.8 }),
        );
        emptyMarker.rotation.x = -Math.PI / 2;
        emptyMarker.position.set(x, -0.004, z);
        scene.add(emptyMarker);
      }

      stack.levels.forEach((containerId, levelIndex) => {
        if (!containerId) return;
        const material = new THREE.MeshStandardMaterial({
          color: paletteFor(containerId),
          roughness: 0.66,
          metalness: 0.08,
          emissive: "#000000",
        });
        const container = new THREE.Mesh(sharedContainerGeometry, material);
        const base = map.layout.zBaseMmByLevel[levelIndex] / 1000;
        container.position.set(x, base + containerHeight / 2, z);
        container.castShadow = true;
        container.receiveShadow = true;
        container.userData.pickData = { stack, containerId, level: levelIndex + 1 } satisfies PickData;
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(sharedContainerGeometry),
          new THREE.LineBasicMaterial({ color: "#183341", transparent: true, opacity: 0.44 }),
        );
        container.add(edges);
        scene.add(container);
        pickables.push(container);
        meshByContainerId.set(containerId, container);
      });
    }

    runtimeRef.current = {
      meshByContainerId,
      positionByStackCode,
      containerHeight,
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
      onSelect({
        stackCode: pickData.stack.code,
        containerId: pickData.containerId,
        level: pickData.level,
      });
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
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
          geometries.add(object.geometry);
          const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
          objectMaterials.forEach((material) => materials.add(material));
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
  }, [map, onSelect, resetKey]);

  useEffect(() => {
    if (!moveRequest) return;
    const runtime = runtimeRef.current;
    const movingMesh = runtime?.meshByContainerId.get(moveRequest.containerId);
    const destination = runtime?.positionByStackCode.get(moveRequest.toStackCode);
    if (!runtime || !movingMesh || !destination) {
      onMoveComplete(moveRequest);
      return;
    }

    const start = movingMesh.position.clone();
    const destinationBase = runtime.zBaseMmByLevel[moveRequest.toLevel - 1] / 1000;
    const finish = new THREE.Vector3(
      destination.x,
      destinationBase + runtime.containerHeight / 2,
      destination.z,
    );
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
