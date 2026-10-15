import type { PoolClient } from "pg";
import { parseInitialWorkspace, type InitialWorkspace } from "@/lib/workspace";

type JsonObject = Record<string, unknown>;

export type WorkspaceImportPlan = {
  workspace: InitialWorkspace;
  sourcePayload: JsonObject;
  sourceFilename: string;
  schemaVersion: number;
  randomSeed: string | null;
  edgeMarginXMm: number;
  edgeMarginYMm: number;
  coordinateReference: string;
  orientation: string;
  gridPositions: Array<{ code: string; column: number; row: number }>;
};

function objectAt(value: unknown, label: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as JsonObject;
}

function optionalNonNegativeNumber(value: unknown, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a finite number greater than or equal to zero.`);
  }
  return value;
}

export function prepareWorkspaceImport(payload: unknown, sourceFilename: string): WorkspaceImportPlan {
  const workspace = parseInitialWorkspace(payload);
  const sourcePayload = objectAt(payload, "root");
  const rawLayout = objectAt(sourcePayload.layout, "layout");
  const rawDimensions = objectAt(sourcePayload.container_dimensions, "container_dimensions");
  const schemaVersion = sourcePayload.schema_version;
  if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion) || schemaVersion < 2) {
    throw new Error("The importer requires a version 2 initialization map with storage and transport zones.");
  }

  const randomSeed = sourcePayload.random_seed;
  if (randomSeed !== undefined && randomSeed !== null &&
      typeof randomSeed !== "string" && typeof randomSeed !== "number") {
    throw new Error("random_seed must be a string, number, or null.");
  }
  const coordinateReference = rawLayout.xy_coordinate_reference ?? "center of container footprint";
  if (typeof coordinateReference !== "string" || !coordinateReference.trim()) {
    throw new Error("layout.xy_coordinate_reference must be a non-empty string.");
  }
  const orientation = rawDimensions.orientation ?? "";
  if (typeof orientation !== "string") {
    throw new Error("container_dimensions.orientation must be a string.");
  }

  const gridPositions = workspace.stacks.map((stack) => {
    const match = /^X(\d+)-Y(\d+)$/i.exec(stack.code);
    if (!match) throw new Error(`Position code ${stack.code} must use the X01-Y01 format.`);
    const column = Number(match[1]);
    const row = Number(match[2]);
    if (column < 1 || column > workspace.layout.columnsX || row < 1 || row > workspace.layout.rowsY) {
      throw new Error(`Position ${stack.code} falls outside the declared grid.`);
    }
    return { code: stack.code, column, row };
  });
  const gridCells = new Set(gridPositions.map(({ column, row }) => `${column}:${row}`));
  if (gridCells.size !== gridPositions.length) {
    throw new Error("Two storage positions use the same grid cell.");
  }

  for (let index = 0; index < workspace.truckBays.length; index += 1) {
    for (const other of workspace.truckBays.slice(index + 1)) {
      if (Math.abs(workspace.truckBays[index].xMm - other.xMm) < workspace.truckLayout.lengthXMm &&
          Math.abs(workspace.truckBays[index].yMm - other.yMm) < workspace.truckLayout.widthYMm) {
        throw new Error(`Truck bays ${workspace.truckBays[index].code} and ${other.code} overlap.`);
      }
    }
  }

  const safeFilename = sourceFilename.replace(/[\\/:]/g, "_").slice(0, 240) || "initial-map.json";
  return {
    workspace,
    sourcePayload,
    sourceFilename: safeFilename,
    schemaVersion,
    randomSeed: randomSeed === undefined || randomSeed === null ? null : String(randomSeed),
    edgeMarginXMm: optionalNonNegativeNumber(rawLayout.edge_margin_x_mm, 0, "layout.edge_margin_x_mm"),
    edgeMarginYMm: optionalNonNegativeNumber(rawLayout.edge_margin_y_mm, 0, "layout.edge_margin_y_mm"),
    coordinateReference,
    orientation,
    gridPositions,
  };
}

export async function saveWorkspaceImport(client: PoolClient, plan: WorkspaceImportPlan): Promise<void> {
  const { workspace } = plan;
  const workspaceResult = await client.query<{ id: string }>(
    `INSERT INTO workspaces (
       code, name, length_x_mm, width_y_mm, height_z_mm,
       columns_x, rows_y, gap_x_mm, gap_y_mm,
       edge_margin_x_mm, edge_margin_y_mm, max_levels, units, xy_coordinate_reference
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'mm', $13)
     ON CONFLICT (code) DO UPDATE SET
       name = EXCLUDED.name,
       length_x_mm = EXCLUDED.length_x_mm,
       width_y_mm = EXCLUDED.width_y_mm,
       height_z_mm = EXCLUDED.height_z_mm,
       columns_x = EXCLUDED.columns_x,
       rows_y = EXCLUDED.rows_y,
       gap_x_mm = EXCLUDED.gap_x_mm,
       gap_y_mm = EXCLUDED.gap_y_mm,
       edge_margin_x_mm = EXCLUDED.edge_margin_x_mm,
       edge_margin_y_mm = EXCLUDED.edge_margin_y_mm,
       max_levels = EXCLUDED.max_levels,
       xy_coordinate_reference = EXCLUDED.xy_coordinate_reference,
       updated_at = now()
     RETURNING id::text AS id`,
    [
      "ROBOTIC-MAIN", workspace.name, workspace.workspace.lengthXMm, workspace.workspace.widthYMm,
      workspace.workspace.heightZMm, workspace.layout.columnsX, workspace.layout.rowsY,
      workspace.layout.gapXMm, workspace.layout.gapYMm, plan.edgeMarginXMm, plan.edgeMarginYMm,
      workspace.layout.maxLevels, plan.coordinateReference,
    ],
  );
  const workspaceId = workspaceResult.rows[0].id;

  const containerTypeResult = await client.query<{ id: string }>(
    `INSERT INTO container_types (code, name, length_x_mm, width_y_mm, height_z_mm, orientation_description)
     VALUES ('STANDARD', 'Standard container', $1, $2, $3, $4)
     ON CONFLICT (code) DO UPDATE SET
       length_x_mm = EXCLUDED.length_x_mm,
       width_y_mm = EXCLUDED.width_y_mm,
       height_z_mm = EXCLUDED.height_z_mm,
       orientation_description = EXCLUDED.orientation_description,
       updated_at = now()
     RETURNING id::text AS id`,
    [workspace.containerDimensions.lengthXMm, workspace.containerDimensions.widthYMm, workspace.containerDimensions.heightZMm, plan.orientation],
  );
  const containerTypeId = containerTypeResult.rows[0].id;

  const zoneIds = new Map<string, string>();
  for (const zone of [workspace.zones.storage, workspace.zones.transport]) {
    const result = await client.query<{ id: string }>(
      `INSERT INTO workspace_zones (workspace_id, code, name, origin_x_mm, origin_y_mm, length_x_mm, width_y_mm)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (workspace_id, code) DO UPDATE SET
         name = EXCLUDED.name,
         origin_x_mm = EXCLUDED.origin_x_mm,
         origin_y_mm = EXCLUDED.origin_y_mm,
         length_x_mm = EXCLUDED.length_x_mm,
         width_y_mm = EXCLUDED.width_y_mm
       RETURNING id::text AS id`,
      [workspaceId, zone.code, zone.name, zone.originXMm, zone.originYMm, zone.lengthXMm, zone.widthYMm],
    );
    zoneIds.set(zone.code, result.rows[0].id);
  }

  const truckTypeResult = await client.query<{ id: string }>(
    `INSERT INTO truck_types (code, name, length_x_mm, width_y_mm, deck_z_mm, max_containers)
     VALUES ('STANDARD-TRUCK', 'Standard transport truck', $1, $2, $3, 1)
     ON CONFLICT (code) DO UPDATE SET
       length_x_mm = EXCLUDED.length_x_mm,
       width_y_mm = EXCLUDED.width_y_mm,
       deck_z_mm = EXCLUDED.deck_z_mm,
       max_containers = EXCLUDED.max_containers,
       updated_at = now()
     RETURNING id::text AS id`,
    [workspace.truckLayout.lengthXMm, workspace.truckLayout.widthYMm, workspace.truckLayout.deckZMm],
  );
  const truckTypeId = truckTypeResult.rows[0].id;

  await client.query("UPDATE workspace_imports SET is_active = FALSE WHERE workspace_id = $1", [workspaceId]);
  const importResult = await client.query<{ id: string }>(
    `INSERT INTO workspace_imports (
       workspace_id, source_filename, map_name, schema_version, random_seed, is_active, source_payload
     ) VALUES ($1, $2, $3, $4, $5, FALSE, $6::jsonb)
     RETURNING id::text AS id`,
    [workspaceId, plan.sourceFilename, workspace.name, plan.schemaVersion, plan.randomSeed, JSON.stringify(plan.sourcePayload)],
  );
  const importId = importResult.rows[0].id;

  await client.query("DELETE FROM placements WHERE workspace_id = $1", [workspaceId]);
  await client.query("UPDATE positions SET is_active = FALSE WHERE workspace_id = $1", [workspaceId]);
  await client.query("UPDATE truck_bays SET is_active = FALSE WHERE workspace_id = $1", [workspaceId]);
  await client.query("UPDATE trucks SET is_active = FALSE WHERE workspace_id = $1", [workspaceId]);
  await client.query("UPDATE containers SET is_active = FALSE WHERE workspace_id = $1", [workspaceId]);

  const levelNumbers = workspace.layout.zBaseMmByLevel.map((_, index) => index + 1);
  await client.query(
    `INSERT INTO workspace_levels (workspace_id, level_number, z_base_mm)
     SELECT $1::bigint, level.level_number, level.z_base_mm
       FROM unnest($2::integer[], $3::numeric[]) AS level(level_number, z_base_mm)
     ON CONFLICT (workspace_id, level_number) DO UPDATE SET z_base_mm = EXCLUDED.z_base_mm`,
    [workspaceId, levelNumbers, workspace.layout.zBaseMmByLevel],
  );

  const gridByCode = new Map(plan.gridPositions.map((position) => [position.code, position]));
  const positionCodes = workspace.stacks.map((position) => position.code);
  await client.query(
    `INSERT INTO positions (workspace_id, zone_id, code, grid_column, grid_row, x_mm, y_mm, is_active)
     SELECT $1::bigint, $2::bigint, src.code, src.grid_column, src.grid_row, src.x_mm, src.y_mm, TRUE
       FROM unnest($3::text[], $4::integer[], $5::integer[], $6::numeric[], $7::numeric[])
         AS src(code, grid_column, grid_row, x_mm, y_mm)`,
    [
      workspaceId, zoneIds.get("STORAGE"), positionCodes,
      positionCodes.map((code) => gridByCode.get(code)!.column),
      positionCodes.map((code) => gridByCode.get(code)!.row),
      workspace.stacks.map((position) => position.xMm),
      workspace.stacks.map((position) => position.yMm),
    ],
  );
  await client.query(
    `INSERT INTO containers (workspace_id, type_id, code, is_active)
     SELECT $1::bigint, $2::bigint, src.code, TRUE
       FROM unnest($3::text[]) AS src(code)
     ON CONFLICT (workspace_id, code) DO UPDATE SET
       type_id = EXCLUDED.type_id,
       is_active = TRUE`,
    [workspaceId, containerTypeId, workspace.containers.map((container) => container.id)],
  );
  await client.query(
    `INSERT INTO trucks (workspace_id, type_id, code, is_active)
     SELECT $1::bigint, $2::bigint, src.code, TRUE
       FROM unnest($3::text[]) AS src(code)
     ON CONFLICT (workspace_id, code) DO UPDATE SET
       type_id = EXCLUDED.type_id,
       is_active = TRUE`,
    [workspaceId, truckTypeId, workspace.trucks.map((truck) => truck.id)],
  );
  await client.query(
    `INSERT INTO truck_bays (
       workspace_id, zone_id, code, bay_number, x_mm, y_mm,
       length_x_mm, width_y_mm, truck_id, is_active
     )
     SELECT $1::bigint, $2::bigint, src.code, src.bay_number, src.x_mm, src.y_mm,
            $3::numeric, $4::numeric, t.id, TRUE
       FROM unnest($5::text[], $6::integer[], $7::numeric[], $8::numeric[], $9::text[])
         AS src(code, bay_number, x_mm, y_mm, truck_code)
       LEFT JOIN trucks t ON t.workspace_id = $1::bigint AND t.code = src.truck_code`,
    [
      workspaceId, zoneIds.get("TRANSPORT"), workspace.truckLayout.lengthXMm, workspace.truckLayout.widthYMm,
      workspace.truckBays.map((bay) => bay.code), workspace.truckBays.map((bay) => bay.bayNumber),
      workspace.truckBays.map((bay) => bay.xMm), workspace.truckBays.map((bay) => bay.yMm),
      workspace.truckBays.map((bay) => bay.truckId),
    ],
  );

  const storagePlacements = workspace.stacks.flatMap((stack) => stack.levels.flatMap((containerCode, index) => (
    containerCode === null ? [] : [{ containerCode, positionCode: stack.code, level: index + 1 }]
  )));
  if (storagePlacements.length > 0) {
    await client.query(
      `INSERT INTO placements (container_id, workspace_id, position_id, level_number, truck_id)
       SELECT c.id, $1::bigint, p.id, src.level_number, NULL
         FROM unnest($2::text[], $3::text[], $4::integer[])
           AS src(container_code, position_code, level_number)
         JOIN containers c ON c.workspace_id = $1::bigint AND c.code = src.container_code
         JOIN positions p ON p.workspace_id = $1::bigint AND p.code = src.position_code`,
      [
        workspaceId, storagePlacements.map((placement) => placement.containerCode),
        storagePlacements.map((placement) => placement.positionCode),
        storagePlacements.map((placement) => placement.level),
      ],
    );
  }
  const truckPlacements = workspace.trucks.flatMap((truck) => truck.containerId === null
    ? []
    : [{ truckCode: truck.id, containerCode: truck.containerId }]);
  if (truckPlacements.length > 0) {
    await client.query(
      `INSERT INTO placements (container_id, workspace_id, position_id, level_number, truck_id)
       SELECT c.id, $1::bigint, NULL, NULL, t.id
         FROM unnest($2::text[], $3::text[]) AS src(container_code, truck_code)
         JOIN containers c ON c.workspace_id = $1::bigint AND c.code = src.container_code
         JOIN trucks t ON t.workspace_id = $1::bigint AND t.code = src.truck_code`,
      [
        workspaceId, truckPlacements.map((placement) => placement.containerCode),
        truckPlacements.map((placement) => placement.truckCode),
      ],
    );
  }

  await client.query("UPDATE workspace_imports SET is_active = TRUE WHERE id = $1", [importId]);
}
