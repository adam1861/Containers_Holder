export type Stack = {
  code: string;
  xMm: number;
  yMm: number;
  levels: Array<string | null>;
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
  containers: Array<{ id: string }>;
  stacks: Stack[];
};

export type Selection = {
  stackCode: string;
  containerId: string | null;
  level: number | null;
};

export type PlannedMove = {
  containerId: string;
  fromStackCode: string;
  toStackCode: string;
  fromLevel: number;
  toLevel: number;
  clearanceMm: number;
};

export type MoveRequest = PlannedMove & { id: number };

export type MoveCheck =
  | { ok: true; message: string; request: PlannedMove }
  | { ok: false; message: string; request: null };

type JsonObject = Record<string, unknown>;

function asObject(value: unknown, label: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`The ${label} section must be an object.`);
  }
  return value as JsonObject;
}

function asArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`The ${label} section must be an array.`);
  }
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

export function parseInitialWorkspace(input: unknown): InitialWorkspace {
  const root = asObject(input, "root");
  if (root.units !== "mm") {
    throw new Error('This viewer expects coordinates and dimensions in millimeters ("units": "mm").');
  }

  const rawWorkspace = asObject(root.workspace, "workspace");
  const rawDimensions = asObject(root.container_dimensions, "container_dimensions");
  const rawLayout = asObject(root.layout, "layout");
  const rawContainers = asArray(root.containers, "containers");
  const rawStacks = asArray(root.stacks, "stacks");

  const lengthXMm = positiveNumber(rawWorkspace.length_x_mm, "workspace.length_x_mm");
  const widthYMm = positiveNumber(rawWorkspace.width_y_mm, "workspace.width_y_mm");
  const heightZMm = numberAt(rawWorkspace.height_z_mm, "workspace.height_z_mm", true);
  const containerLengthXMm = positiveNumber(rawDimensions.length_x_mm, "container_dimensions.length_x_mm");
  const containerWidthYMm = positiveNumber(rawDimensions.width_y_mm, "container_dimensions.width_y_mm");
  const containerHeightZMm = positiveNumber(rawDimensions.height_z_mm, "container_dimensions.height_z_mm");
  const columnsX = positiveNumber(rawLayout.columns_x, "layout.columns_x");
  const rowsY = positiveNumber(rawLayout.rows_y, "layout.rows_y");
  const maxLevels = positiveNumber(rawLayout.max_levels, "layout.max_levels");

  if (!Number.isInteger(columnsX) || !Number.isInteger(rowsY) || !Number.isInteger(maxLevels)) {
    throw new Error("The grid dimensions and maximum number of levels must be whole numbers.");
  }

  const basePositions = rawLayout.base_positions === undefined
    ? rawStacks.length
    : positiveNumber(rawLayout.base_positions, "layout.base_positions");
  if (rawStacks.length !== basePositions) {
    throw new Error(`The file declares ${basePositions} base positions but contains ${rawStacks.length}.`);
  }

  const containers = rawContainers.map((item, index) => {
    const record = asObject(item, `containers[${index}]`);
    if (typeof record.id !== "string" || record.id.trim() === "") {
      throw new Error(`containers[${index}].id must be a non-empty string.`);
    }
    return { id: record.id };
  });
  const knownIds = new Set(containers.map((container) => container.id));
  if (knownIds.size !== containers.length) {
    throw new Error("The container list contains duplicate IDs.");
  }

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
    if (xMm === null || yMm === null) throw new Error(`stacks[${index}] needs valid X and Y coordinates.`);

    const rawLevels = asArray(record.levels, `stacks[${index}].levels`);
    if (rawLevels.length > maxLevels) {
      throw new Error(`${record.code} has more levels than the layout allows (${maxLevels}).`);
    }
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
      if (reachedEmptyLevel) {
        throw new Error(`${record.code} has a container above an empty level.`);
      }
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

  return {
    name: typeof root.name === "string" ? root.name : "Initial workspace",
    randomSeed: typeof root.random_seed === "string" || typeof root.random_seed === "number" ? String(root.random_seed) : null,
    units: "mm",
    workspace: { lengthXMm, widthYMm, heightZMm },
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
    containers,
    stacks,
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

export function evaluateMove(map: InitialWorkspace, containerInput: string, destinationInput: string): MoveCheck {
  const requestedId = containerInput.trim().toUpperCase();
  const requestedDestination = destinationInput.trim().toUpperCase();
  if (!requestedId) return { ok: false, message: "Enter or choose a container code.", request: null };

  const container = map.containers.find((item) => item.id.toUpperCase() === requestedId);
  if (!container) return { ok: false, message: `Container ${requestedId} is not in this workspace file.`, request: null };

  const source = map.stacks.find((stack) => stack.levels.some((id) => id === container.id));
  if (!source) return { ok: false, message: `${container.id} is not assigned to a pile.`, request: null };

  const sourceLevelIndex = source.levels.findIndex((id) => id === container.id);
  if (sourceLevelIndex !== getStackHeight(source) - 1) {
    return { ok: false, message: `${container.id} is blocked by a container above it. Only the top container can move.`, request: null };
  }
  if (!requestedDestination) {
    return { ok: false, message: "Enter or choose a destination pile.", request: null };
  }

  const destination = map.stacks.find((stack) => stack.code.toUpperCase() === requestedDestination);
  if (!destination) return { ok: false, message: `Pile ${requestedDestination} does not exist in this workspace.`, request: null };
  if (destination.code === source.code) {
    return { ok: false, message: "Choose a different pile from the container's current position.", request: null };
  }

  const destinationHeight = getStackHeight(destination);
  if (destinationHeight >= map.layout.maxLevels) {
    return { ok: false, message: `${destination.code} is already at its ${map.layout.maxLevels}-level limit.`, request: null };
  }

  const destinationBaseMm = map.layout.zBaseMmByLevel[destinationHeight];
  if (destinationBaseMm === undefined) {
    return { ok: false, message: `${destination.code} has no available level in the layout.`, request: null };
  }
  const containerHeightMm = map.containerDimensions.heightZMm;
  if (map.workspace.heightZMm !== null && destinationBaseMm + containerHeightMm > map.workspace.heightZMm) {
    return { ok: false, message: `There is not enough workspace height above ${destination.code}.`, request: null };
  }

  const stackTops = map.stacks.flatMap((stack) => stack.levels.flatMap((id, index) => (
    id === null ? [] : [map.layout.zBaseMmByLevel[index] + containerHeightMm]
  )));
  const highestPileTopMm = stackTops.length > 0 ? Math.max(...stackTops) : 0;
  const clearanceMm = highestPileTopMm + containerHeightMm / 2 + 80;
  if (map.workspace.heightZMm !== null && clearanceMm + containerHeightMm / 2 > map.workspace.heightZMm) {
    return { ok: false, message: "There is not enough free height for the overhead movement simulation.", request: null };
  }

  return {
    ok: true,
    message: `Ready to move ${container.id} from ${source.code} to ${destination.code}.`,
    request: {
      containerId: container.id,
      fromStackCode: source.code,
      toStackCode: destination.code,
      fromLevel: sourceLevelIndex + 1,
      toLevel: destinationHeight + 1,
      clearanceMm,
    },
  };
}
