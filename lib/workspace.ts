export type Stack = {
  code: string;
  xMm: number;
  yMm: number;
  levels: Array<string | null>;
};

export type WorkspaceZone = {
  code: "STORAGE" | "TRANSPORT";
  name: string;
  originXMm: number;
  originYMm: number;
  lengthXMm: number;
  widthYMm: number;
};

export type TruckBay = {
  code: string;
  bayNumber: number;
  xMm: number;
  yMm: number;
  truckId: string | null;
};

export type Truck = {
  id: string;
  bayCode: string;
  containerId: string | null;
};

export type InitialWorkspace = {
  name: string;
  randomSeed: string | null;
  units: "mm";
  workspace: {
    lengthXMm: number;
    widthYMm: number;
    heightZMm: number | null;
  };
  zones: {
    storage: WorkspaceZone;
    transport: WorkspaceZone;
  };
  containerDimensions: {
    lengthXMm: number;
    widthYMm: number;
    heightZMm: number;
  };
  layout: {
    columnsX: number;
    rowsY: number;
    basePositions: number;
    maxLevels: number;
    gapXMm: number;
    gapYMm: number;
    zBaseMmByLevel: number[];
  };
  truckLayout: {
    lengthXMm: number;
    widthYMm: number;
    deckZMm: number;
    bayCount: number;
  };
  containers: Array<{ id: string }>;
  stacks: Stack[];
  truckBays: TruckBay[];
  trucks: Truck[];
};

export type Selection = {
  locationType: "storage" | "truck" | "bay";
  locationCode: string;
  containerId: string | null;
  level: number | null;
};

export type PlannedMove = {
  containerId: string;
  fromLocationType: "storage" | "truck";
  fromLocationCode: string;
  toLocationType: "storage" | "truck";
  toLocationCode: string;
  fromLevel: number | null;
  toLevel: number | null;
  clearanceMm: number;
};

export type MoveRequest = PlannedMove & { id: number; stepIndex: number; stepCount: number };

export type MoveCheck =
  | { ok: true; message: string; request: PlannedMove; steps: PlannedMove[] }
  | { ok: false; message: string; request: null };

type JsonObject = Record<string, unknown>;

function asObject(value: unknown, label: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`The ${label} section must be an object.`);
  }
  return value as JsonObject;
}

function asArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`The ${label} section must be an array.`);
  return value;
}

function numberAt(value: unknown, label: string, allowNull = false): number | null {
  if (allowNull && value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a number${allowNull ? " or null" : ""}.`);
  }
  return value;
}

function positiveNumber(value: unknown, label: string): number {
  const result = numberAt(value, label);
  if (result === null || result <= 0) throw new Error(`${label} must be greater than zero.`);
  return result;
}

function parseZone(value: unknown, label: string): WorkspaceZone {
  const record = asObject(value, label);
  const code = record.code;
  if (code !== "STORAGE" && code !== "TRANSPORT") {
    throw new Error(`${label}.code must be STORAGE or TRANSPORT.`);
  }
  if (typeof record.name !== "string" || !record.name.trim()) {
    throw new Error(`${label}.name must be a non-empty string.`);
  }
  const originXMm = numberAt(record.origin_x_mm, `${label}.origin_x_mm`);
  const originYMm = numberAt(record.origin_y_mm, `${label}.origin_y_mm`);
  if (originXMm === null || originYMm === null || originXMm < 0 || originYMm < 0) {
    throw new Error(`${label} origins must be zero or greater.`);
  }
  return {
    code,
    name: record.name,
    originXMm,
    originYMm,
    lengthXMm: positiveNumber(record.length_x_mm, `${label}.length_x_mm`),
    widthYMm: positiveNumber(record.width_y_mm, `${label}.width_y_mm`),
  };
}

export function parseInitialWorkspace(input: unknown): InitialWorkspace {
  const root = asObject(input, "root");
  if (root.units !== "mm") {
    throw new Error('This viewer expects coordinates and dimensions in millimeters ("units": "mm").');
  }

  const rawWorkspace = asObject(root.workspace, "workspace");
  const rawDimensions = asObject(root.container_dimensions, "container_dimensions");
  const rawLayout = asObject(root.layout, "layout");
  const rawTransportLayout = asObject(root.transport_layout, "transport_layout");
  const rawZones = asArray(root.zones, "zones").map((zone, index) => parseZone(zone, `zones[${index}]`));
  const storage = rawZones.find((zone) => zone.code === "STORAGE");
  const transport = rawZones.find((zone) => zone.code === "TRANSPORT");
  if (rawZones.length !== 2 || !storage || !transport) {
    throw new Error("The map must define exactly one STORAGE zone and one TRANSPORT zone.");
  }

  const rawContainers = asArray(root.containers, "containers");
  const rawStacks = asArray(root.stacks, "stacks");
  const rawBays = asArray(root.truck_bays, "truck_bays");
  const rawTrucks = asArray(root.trucks, "trucks");

  const lengthXMm = positiveNumber(rawWorkspace.length_x_mm, "workspace.length_x_mm");
  const widthYMm = positiveNumber(rawWorkspace.width_y_mm, "workspace.width_y_mm");
  const heightZMm = numberAt(rawWorkspace.height_z_mm, "workspace.height_z_mm", true);
  const containerLengthXMm = positiveNumber(rawDimensions.length_x_mm, "container_dimensions.length_x_mm");
  const containerWidthYMm = positiveNumber(rawDimensions.width_y_mm, "container_dimensions.width_y_mm");
  const containerHeightZMm = positiveNumber(rawDimensions.height_z_mm, "container_dimensions.height_z_mm");
  const columnsX = positiveNumber(rawLayout.columns_x, "layout.columns_x");
  const rowsY = positiveNumber(rawLayout.rows_y, "layout.rows_y");
  const maxLevels = positiveNumber(rawLayout.max_levels, "layout.max_levels");
  if (![columnsX, rowsY, maxLevels].every(Number.isInteger)) {
    throw new Error("The grid dimensions and maximum number of levels must be whole numbers.");
  }
  if (storage.originXMm !== 0 || storage.originYMm !== 0 ||
      transport.originXMm !== storage.lengthXMm || transport.originYMm !== 0 ||
      storage.widthYMm !== widthYMm || transport.widthYMm !== widthYMm ||
      storage.lengthXMm + transport.lengthXMm !== lengthXMm) {
    throw new Error("Storage and transport zones must join across X and cover the workspace width.");
  }

  const basePositions = rawLayout.base_positions === undefined
    ? rawStacks.length
    : positiveNumber(rawLayout.base_positions, "layout.base_positions");
  if (rawStacks.length !== basePositions || rawStacks.length !== columnsX * rowsY) {
    throw new Error(`The file declares ${basePositions} base positions but does not match the ${columnsX} × ${rowsY} grid.`);
  }

  const containers = rawContainers.map((item, index) => {
    const record = asObject(item, `containers[${index}]`);
    if (typeof record.id !== "string" || record.id.trim() === "") {
      throw new Error(`containers[${index}].id must be a non-empty string.`);
    }
    return { id: record.id };
  });
  const knownIds = new Set(containers.map((container) => container.id));
  if (knownIds.size !== containers.length) throw new Error("The container list contains duplicate IDs.");

  const usedIds = new Set<string>();
  const stackCodes = new Set<string>();
  const stacks = rawStacks.map((item, index): Stack => {
    const record = asObject(item, `stacks[${index}]`);
    if (typeof record.code !== "string" || record.code.trim() === "") {
      throw new Error(`stacks[${index}].code must be a non-empty string.`);
    }
    if (stackCodes.has(record.code)) throw new Error(`The pile code ${record.code} appears more than once.`);
    stackCodes.add(record.code);
    const xMm = numberAt(record.x_mm, `stacks[${index}].x_mm`);
    const yMm = numberAt(record.y_mm, `stacks[${index}].y_mm`);
    if (xMm === null || yMm === null ||
        xMm - containerLengthXMm / 2 < storage.originXMm ||
        xMm + containerLengthXMm / 2 > storage.lengthXMm ||
        yMm - containerWidthYMm / 2 < storage.originYMm ||
        yMm + containerWidthYMm / 2 > storage.widthYMm) {
      throw new Error(`${record.code} must fit inside the storage zone.`);
    }

    const rawLevels = asArray(record.levels, `stacks[${index}].levels`);
    if (rawLevels.length > maxLevels) throw new Error(`${record.code} has more levels than the layout allows (${maxLevels}).`);
    let reachedEmptyLevel = false;
    const levels: Array<string | null> = Array.from({ length: maxLevels }, (_, levelIndex) => {
      const value = rawLevels[levelIndex] ?? null;
      if (value === null) {
        reachedEmptyLevel = true;
        return null;
      }
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`${record.code}, level ${levelIndex + 1} must be a container ID or null.`);
      }
      if (reachedEmptyLevel) throw new Error(`${record.code} has a container above an empty level.`);
      if (!knownIds.has(value)) throw new Error(`${record.code} refers to unknown container ${value}.`);
      if (usedIds.has(value)) throw new Error(`Container ${value} is assigned more than once.`);
      usedIds.add(value);
      return value;
    });
    return { code: record.code, xMm, yMm, levels };
  });

  const zBases = Array.isArray(rawLayout.z_base_mm_by_level)
    ? rawLayout.z_base_mm_by_level.map((value, index) => positiveOrZero(value, `layout.z_base_mm_by_level[${index}]`))
    : [];
  const zBaseMmByLevel = Array.from({ length: maxLevels }, (_, index) => zBases[index] ?? index * containerHeightZMm);
  if (zBaseMmByLevel.some((height, index) => index > 0 && height <= zBaseMmByLevel[index - 1])) {
    throw new Error("Container level heights must increase from the bottom level upward.");
  }

  const truckLengthXMm = positiveNumber(rawTransportLayout.truck_length_x_mm, "transport_layout.truck_length_x_mm");
  const truckWidthYMm = positiveNumber(rawTransportLayout.truck_width_y_mm, "transport_layout.truck_width_y_mm");
  const deckZMm = positiveOrZero(rawTransportLayout.deck_z_mm, "transport_layout.deck_z_mm");
  const bayCount = positiveNumber(rawTransportLayout.truck_bay_count, "transport_layout.truck_bay_count");
  if (!Number.isInteger(bayCount) || rawBays.length !== bayCount) {
    throw new Error(`The map must contain all ${bayCount} truck bays.`);
  }
  if (truckLengthXMm > transport.lengthXMm || truckWidthYMm > transport.widthYMm) {
    throw new Error("A truck must fit inside the transport zone.");
  }
  const bayCodes = new Set<string>();
  const bayNumbers = new Set<number>();
  const bays = rawBays.map((item, index): TruckBay => {
    const record = asObject(item, `truck_bays[${index}]`);
    const code = record.code;
    const bayNumber = record.bay_number;
    const xMm = numberAt(record.x_mm, `truck_bays[${index}].x_mm`);
    const yMm = numberAt(record.y_mm, `truck_bays[${index}].y_mm`);
    if (typeof code !== "string" || !code.trim() || bayCodes.has(code)) {
      throw new Error(`truck_bays[${index}].code must be unique and non-empty.`);
    }
    if (typeof bayNumber !== "number" || !Number.isInteger(bayNumber) || bayNumber < 1 || bayNumber > bayCount || bayNumbers.has(bayNumber)) {
      throw new Error(`truck_bays[${index}].bay_number must be a unique number from 1 to ${bayCount}.`);
    }
    if (xMm === null || yMm === null ||
        xMm - truckLengthXMm / 2 < transport.originXMm ||
        xMm + truckLengthXMm / 2 > transport.originXMm + transport.lengthXMm ||
        yMm - truckWidthYMm / 2 < transport.originYMm ||
        yMm + truckWidthYMm / 2 > transport.widthYMm) {
      throw new Error(`${code} must fit inside the transport zone.`);
    }
    const truckId = record.truck_id;
    if (truckId !== null && (typeof truckId !== "string" || !truckId.trim())) {
      throw new Error(`${code}.truck_id must be a truck ID or null.`);
    }
    bayCodes.add(code);
    bayNumbers.add(bayNumber);
    return { code, bayNumber, xMm, yMm, truckId: truckId as string | null };
  });

  const trucks = rawTrucks.map((item, index): Truck => {
    const record = asObject(item, `trucks[${index}]`);
    if (typeof record.id !== "string" || !record.id.trim()) throw new Error(`trucks[${index}].id must be non-empty.`);
    if (typeof record.bay_code !== "string" || !bayCodes.has(record.bay_code)) {
      throw new Error(`${record.id} must refer to one of the declared truck bays.`);
    }
    const bay = bays.find((entry) => entry.code === record.bay_code);
    if (bay?.truckId !== record.id) throw new Error(`${record.id} and ${record.bay_code} must refer to each other.`);
    const containerId = record.container_id;
    if (containerId !== null && (typeof containerId !== "string" || !knownIds.has(containerId))) {
      throw new Error(`${record.id}.container_id must be a known container or null.`);
    }
    if (containerId !== null && usedIds.has(containerId)) throw new Error(`Container ${containerId} is assigned more than once.`);
    if (containerId !== null) usedIds.add(containerId);
    return { id: record.id, bayCode: record.bay_code, containerId: containerId as string | null };
  });
  if (new Set(trucks.map((truck) => truck.id)).size !== trucks.length) throw new Error("The truck list contains duplicate IDs.");
  if (new Set(trucks.map((truck) => truck.bayCode)).size !== trucks.length) throw new Error("A bay can hold only one truck.");
  const truckIds = new Set(trucks.map((truck) => truck.id));
  if (bays.some((bay) => bay.truckId !== null && !truckIds.has(bay.truckId))) {
    throw new Error("Every occupied bay must refer to a truck in the truck list.");
  }

  const lengthEnd = storage.originXMm + storage.lengthXMm;
  const transportEnd = transport.originXMm + transport.lengthXMm;
  if (lengthEnd > lengthXMm || transportEnd > lengthXMm || storage.widthYMm > widthYMm) {
    throw new Error("A zone falls outside the declared workspace dimensions.");
  }

  return {
    name: typeof root.name === "string" ? root.name : "Initial workspace",
    randomSeed: typeof root.random_seed === "string" || typeof root.random_seed === "number" ? String(root.random_seed) : null,
    units: "mm",
    workspace: { lengthXMm, widthYMm, heightZMm },
    zones: { storage, transport },
    containerDimensions: {
      lengthXMm: containerLengthXMm,
      widthYMm: containerWidthYMm,
      heightZMm: containerHeightZMm,
    },
    layout: {
      columnsX,
      rowsY,
      basePositions,
      maxLevels,
      gapXMm: numberAt(rawLayout.gap_x_mm, "layout.gap_x_mm") ?? 0,
      gapYMm: numberAt(rawLayout.gap_y_mm, "layout.gap_y_mm") ?? 0,
      zBaseMmByLevel,
    },
    truckLayout: { lengthXMm: truckLengthXMm, widthYMm: truckWidthYMm, deckZMm, bayCount },
    containers,
    stacks,
    truckBays: bays,
    trucks,
  };
}

function positiveOrZero(value: unknown, label: string): number {
  const result = numberAt(value, label);
  if (result === null || result < 0) throw new Error(`${label} cannot be negative.`);
  return result;
}

export function getStackHeight(stack: Stack): number {
  return stack.levels.reduce((count, id) => count + (id === null ? 0 : 1), 0);
}

export function getSimulationLengthXMm(map: InitialWorkspace): number {
  const twoTruckAprons = map.zones.storage.lengthXMm + 2 * (map.truckLayout.lengthXMm + 100);
  return Math.max(map.workspace.lengthXMm, twoTruckAprons);
}

export function getTruckBayDisplayPosition(map: InitialWorkspace, bay: TruckBay): {
  side: "left" | "right";
  xMm: number;
  yMm: number;
  cargoXMm: number;
} {
  const leftBayCount = Math.floor(map.truckLayout.bayCount / 2);
  const side = bay.bayNumber <= leftBayCount ? "left" : "right";
  const bayIndex = side === "left" ? bay.bayNumber - 1 : bay.bayNumber - leftBayCount - 1;
  const sideBayCount = side === "left" ? leftBayCount : map.truckLayout.bayCount - leftBayCount;
  const simulationLengthXMm = getSimulationLengthXMm(map);
  const xMm = side === "left" ? map.truckLayout.lengthXMm / 2 : simulationLengthXMm - map.truckLayout.lengthXMm / 2;
  const yMm = ((bayIndex + 1) * map.workspace.widthYMm) / (sideBayCount + 1);
  const cargoXMm = xMm + (side === "left" ? 1 : -1) * (map.truckLayout.lengthXMm / 6);
  return { side, xMm, yMm, cargoXMm };
}

export function evaluateMove(map: InitialWorkspace, containerInput: string, destinationInput: string): MoveCheck {
  const requestedId = containerInput.trim().toUpperCase();
  const requestedDestination = destinationInput.trim().toUpperCase();
  if (!requestedId) return { ok: false, message: "Enter or choose a container code.", request: null };
  const container = map.containers.find((item) => item.id.toUpperCase() === requestedId);
  if (!container) return { ok: false, message: `Container ${requestedId} is not in this workspace file.`, request: null };

  if (!requestedDestination) return { ok: false, message: "Enter or choose a storage position or truck.", request: null };
  const requestedDestinationStack = map.stacks.find((stack) => stack.code.toUpperCase() === requestedDestination);
  const selectedBay = map.truckBays.find((bay) => bay.code.toUpperCase() === requestedDestination);
  const requestedDestinationTruck = map.trucks.find((truck) => truck.id.toUpperCase() === requestedDestination)
    ?? (selectedBay?.truckId ? map.trucks.find((truck) => truck.id === selectedBay.truckId) : undefined);
  if (!requestedDestinationStack && !requestedDestinationTruck) {
    if (selectedBay) return { ok: false, message: `${selectedBay.code} is empty; choose a bay that currently has a truck.`, request: null };
    return { ok: false, message: `Destination ${requestedDestination} does not exist in this workspace.`, request: null };
  }

  const originalSourceStack = map.stacks.find((stack) => stack.levels.includes(container.id));
  const originalSourceTruck = map.trucks.find((truck) => truck.containerId === container.id);
  if (!originalSourceStack && !originalSourceTruck) {
    return { ok: false, message: `${container.id} is not assigned to a pile or a truck.`, request: null };
  }

  const fromLocationType = originalSourceStack ? "storage" : "truck";
  const fromLocationCode = originalSourceStack?.code ?? originalSourceTruck!.id;
  const toLocationType = requestedDestinationStack ? "storage" : "truck";
  const toLocationCode = requestedDestinationStack?.code ?? requestedDestinationTruck!.id;
  if (fromLocationType === toLocationType && fromLocationCode === toLocationCode) {
    return { ok: false, message: "Choose a different destination from the container's current position.", request: null };
  }

  if (requestedDestinationTruck && requestedDestinationTruck.containerId) {
    const bay = map.truckBays.find((item) => item.code === requestedDestinationTruck.bayCode);
    return { ok: false, message: `${requestedDestinationTruck.id}${bay ? ` (${bay.code})` : ""} already carries ${requestedDestinationTruck.containerId}.`, request: null };
  }
  if (toLocationType === "truck" && (
    map.containerDimensions.lengthXMm > map.truckLayout.lengthXMm ||
    map.containerDimensions.widthYMm > map.truckLayout.widthYMm
  )) {
    return { ok: false, message: `${container.id} does not fit on this truck.`, request: null };
  }

  const stacks = map.stacks.map((stack) => ({ ...stack, levels: [...stack.levels] }));
  const trucks = map.trucks.map((truck) => ({ ...truck }));
  const steps: PlannedMove[] = [];

  const getClearance = () => {
    const highestPileTopMm = Math.max(0, ...stacks.flatMap((stack) => stack.levels.flatMap((id, index) => (
      id === null ? [] : [map.layout.zBaseMmByLevel[index] + map.containerDimensions.heightZMm]
    ))));
    const highestTruckTopMm = trucks.some((truck) => truck.containerId !== null)
      ? map.truckLayout.deckZMm + map.containerDimensions.heightZMm
      : 0;
    const clearanceMm = Math.max(highestPileTopMm, highestTruckTopMm) + map.containerDimensions.heightZMm / 2 + 80;
    if (map.workspace.heightZMm !== null && clearanceMm + map.containerDimensions.heightZMm / 2 > map.workspace.heightZMm) {
      return null;
    }
    return clearanceMm;
  };

  if (originalSourceStack) {
    const sourceStack = stacks.find((stack) => stack.code === originalSourceStack.code)!;
    const selectedIndex = sourceStack.levels.indexOf(container.id);
    const blockers = sourceStack.levels.slice(selectedIndex + 1, getStackHeight(sourceStack)).filter((id): id is string => id !== null).reverse();

    for (const blockerId of blockers) {
      const currentSource = stacks.find((stack) => stack.levels.includes(blockerId))!;
      const availableStacks = stacks
        .filter((stack) => stack.code !== currentSource.code && stack.code !== toLocationCode && getStackHeight(stack) < map.layout.maxLevels)
        .sort((left, right) => {
          const leftDistance = Math.hypot(left.xMm - currentSource.xMm, left.yMm - currentSource.yMm);
          const rightDistance = Math.hypot(right.xMm - currentSource.xMm, right.yMm - currentSource.yMm);
          return leftDistance - rightDistance || left.code.localeCompare(right.code);
        });
      const intermediateDestination = availableStacks[0];
      if (!intermediateDestination) {
        return { ok: false, message: `No free storage level is available to clear ${blockerId} above ${container.id}.`, request: null };
      }
      const fromIndex = currentSource.levels.indexOf(blockerId);
      const destinationHeight = getStackHeight(intermediateDestination);
      const destinationBaseMm = map.layout.zBaseMmByLevel[destinationHeight];
      if (destinationBaseMm === undefined || (map.workspace.heightZMm !== null && destinationBaseMm + map.containerDimensions.heightZMm > map.workspace.heightZMm)) {
        return { ok: false, message: `${intermediateDestination.code} has no safe level for ${blockerId}.`, request: null };
      }
      const clearanceMm = getClearance();
      if (clearanceMm === null) {
        return { ok: false, message: "There is not enough free height for the overhead movement simulation.", request: null };
      }
      steps.push({
        containerId: blockerId,
        fromLocationType: "storage",
        fromLocationCode: currentSource.code,
        toLocationType: "storage",
        toLocationCode: intermediateDestination.code,
        fromLevel: fromIndex + 1,
        toLevel: destinationHeight + 1,
        clearanceMm,
      });
      currentSource.levels[fromIndex] = null;
      intermediateDestination.levels[destinationHeight] = blockerId;
    }
  }

  const currentSourceStack = stacks.find((stack) => stack.levels.includes(container.id));
  const currentSourceTruck = trucks.find((truck) => truck.containerId === container.id);
  const currentDestinationStack = requestedDestinationStack
    ? stacks.find((stack) => stack.code === requestedDestinationStack.code)
    : undefined;
  let toLevel: number | null = null;
  if (currentDestinationStack) {
    const destinationHeight = getStackHeight(currentDestinationStack);
    if (destinationHeight >= map.layout.maxLevels) {
      return { ok: false, message: `${currentDestinationStack.code} is already at its ${map.layout.maxLevels}-level limit.`, request: null };
    }
    const destinationBaseMm = map.layout.zBaseMmByLevel[destinationHeight];
    if (destinationBaseMm === undefined || (map.workspace.heightZMm !== null && destinationBaseMm + map.containerDimensions.heightZMm > map.workspace.heightZMm)) {
      return { ok: false, message: `There is not enough room above ${currentDestinationStack.code}.`, request: null };
    }
    toLevel = destinationHeight + 1;
  }
  const clearanceMm = getClearance();
  if (clearanceMm === null) {
    return { ok: false, message: "There is not enough free height for the overhead movement simulation.", request: null };
  }

  const finalStep: PlannedMove = {
    containerId: container.id,
    fromLocationType: currentSourceStack ? "storage" : "truck",
    fromLocationCode: currentSourceStack?.code ?? currentSourceTruck!.id,
    toLocationType,
    toLocationCode,
    fromLevel: currentSourceStack ? currentSourceStack.levels.indexOf(container.id) + 1 : null,
    toLevel,
    clearanceMm,
  };
  steps.push(finalStep);

  const sourceLabel = originalSourceStack?.code ?? originalSourceTruck!.id;
  const destinationBay = requestedDestinationTruck
    ? map.truckBays.find((bay) => bay.code === requestedDestinationTruck.bayCode)
    : null;
  const destinationLabel = requestedDestinationTruck
    ? `${requestedDestinationTruck.id}${destinationBay ? ` (${destinationBay.code})` : ""}`
    : toLocationCode;
  const blockerCount = steps.length - 1;
  const stagingNote = blockerCount > 0
    ? ` ${blockerCount} container${blockerCount === 1 ? "" : "s"} above it will be moved to the nearest available storage piles first.`
    : "";
  return {
    ok: true,
    message: `Ready to move ${container.id} from ${sourceLabel} to ${destinationLabel}.${stagingNote}`,
    request: finalStep,
    steps,
  };
}

export function applyMoveToMap(map: InitialWorkspace, move: PlannedMove): InitialWorkspace {
  const stacks = map.stacks.map((stack) => ({ ...stack, levels: [...stack.levels] }));
  if (move.fromLocationType === "storage") {
    const source = stacks.find((stack) => stack.code === move.fromLocationCode);
    if (source && move.fromLevel !== null) source.levels[move.fromLevel - 1] = null;
  }
  if (move.toLocationType === "storage") {
    const destination = stacks.find((stack) => stack.code === move.toLocationCode);
    if (destination && move.toLevel !== null) destination.levels[move.toLevel - 1] = move.containerId;
  }
  const trucks = map.trucks.map((truck) => ({
    ...truck,
    containerId: move.fromLocationType === "truck" && truck.id === move.fromLocationCode
      ? null
      : move.toLocationType === "truck" && truck.id === move.toLocationCode
        ? move.containerId
        : truck.containerId,
  }));
  return { ...map, stacks, trucks };
}
