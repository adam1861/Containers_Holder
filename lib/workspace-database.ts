import type { PoolClient } from "pg";

type JsonObject = Record<string, unknown>;

function asObject(value: unknown, label: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`The active database map has an invalid ${label} section.`);
  }
  return value as JsonObject;
}

function asObjectArray(value: unknown, label: string): JsonObject[] {
  if (!Array.isArray(value)) throw new Error(`The active database map has an invalid ${label} list.`);
  return value.map((item, index) => asObject(item, `${label}[${index}]`));
}

export async function loadWorkspaceMap(client: PoolClient, workspaceCode = "ROBOTIC-MAIN"): Promise<JsonObject> {
  const imported = await client.query<{ workspace_id: string; source_payload: unknown }>(
    `SELECT w.id::text AS workspace_id, i.source_payload
       FROM workspaces w
       JOIN workspace_imports i ON i.workspace_id = w.id AND i.is_active
      WHERE w.code = $1`,
    [workspaceCode],
  );
  if (!imported.rowCount) throw new Error("No active initialization map exists in the local database.");
  const workspaceId = imported.rows[0].workspace_id;
  const map = structuredClone(asObject(imported.rows[0].source_payload, "source_payload"));
  const layout = asObject(map.layout, "layout");
  const maxLevels = Number(layout.max_levels);
  const stacks = asObjectArray(map.stacks, "stacks");
  const stackByCode = new Map<string, JsonObject>();
  for (const stack of stacks) {
    if (typeof stack.code !== "string") throw new Error("A storage position has no code.");
    stack.levels = Array.from({ length: maxLevels }, () => null);
    stackByCode.set(stack.code, stack);
  }

  const bayRows = await client.query<{
    code: string;
    bay_number: number;
    x_mm: number;
    y_mm: number;
    truck_code: string | null;
  }>(
    `SELECT b.code, b.bay_number, b.x_mm::float8 AS x_mm, b.y_mm::float8 AS y_mm, t.code AS truck_code
       FROM truck_bays b
       LEFT JOIN trucks t ON t.workspace_id = b.workspace_id AND t.id = b.truck_id AND t.is_active
      WHERE b.workspace_id = $1 AND b.is_active
      ORDER BY b.bay_number`,
    [workspaceId],
  );
  map.truck_bays = bayRows.rows.map((bay) => ({
    code: bay.code,
    bay_number: bay.bay_number,
    x_mm: bay.x_mm,
    y_mm: bay.y_mm,
    truck_id: bay.truck_code,
  }));
  const trucks = bayRows.rows.flatMap((bay) => bay.truck_code
    ? [{ id: bay.truck_code, bay_code: bay.code, container_id: null as string | null }]
    : []);
  const truckByCode = new Map(trucks.map((truck) => [truck.id, truck]));

  const placements = await client.query<{
    container_code: string;
    position_code: string | null;
    level_number: number | null;
    truck_code: string | null;
  }>(
    `SELECT c.code AS container_code, p.code AS position_code, pl.level_number, t.code AS truck_code
       FROM placements pl
       JOIN containers c ON c.workspace_id = pl.workspace_id AND c.id = pl.container_id AND c.is_active
       LEFT JOIN positions p ON p.workspace_id = pl.workspace_id AND p.id = pl.position_id AND p.is_active
       LEFT JOIN trucks t ON t.workspace_id = pl.workspace_id AND t.id = pl.truck_id AND t.is_active
      WHERE pl.workspace_id = $1
      ORDER BY p.grid_column NULLS LAST, p.grid_row NULLS LAST, pl.level_number NULLS LAST, c.code`,
    [workspaceId],
  );
  for (const placement of placements.rows) {
    if (placement.position_code !== null) {
      const stack = stackByCode.get(placement.position_code);
      if (!stack || placement.level_number === null) throw new Error(`Container ${placement.container_code} references an unknown storage level.`);
      (stack.levels as unknown[])[placement.level_number - 1] = placement.container_code;
    } else if (placement.truck_code !== null) {
      const truck = truckByCode.get(placement.truck_code);
      if (!truck) throw new Error(`Container ${placement.container_code} references an unknown truck.`);
      truck.container_id = placement.container_code;
    }
  }
  map.stacks = stacks;
  map.trucks = trucks;
  return map;
}
