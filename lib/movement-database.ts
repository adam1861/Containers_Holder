import type { PoolClient } from "pg";
import type { PlannedMove } from "@/lib/workspace";

export class MovementPlanError extends Error {}

type StoredLocation = {
  type: "storage" | "truck";
  code: string;
  level: number | null;
};

export async function saveMovementPlan(
  client: PoolClient,
  targetContainerCode: string,
  destinationCode: string,
  steps: PlannedMove[],
): Promise<string> {
  if (steps.length === 0 || steps.length > 50) {
    throw new MovementPlanError("The movement plan must contain between 1 and 50 steps.");
  }
  if (steps.at(-1)?.containerId !== targetContainerCode) {
    throw new MovementPlanError("The final step must move the selected container.");
  }
  if (steps.slice(0, -1).some((step) => step.containerId === targetContainerCode)) {
    throw new MovementPlanError("The selected container must be moved only in the final step.");
  }

  const workspaceResult = await client.query<{
    id: string;
    max_levels: number;
    active_import_id: string;
  }>(
    `SELECT w.id::text AS id, w.max_levels, i.id::text AS active_import_id
       FROM workspaces w
       JOIN workspace_imports i ON i.workspace_id = w.id AND i.is_active
      WHERE w.code = 'ROBOTIC-MAIN'
      FOR UPDATE OF w`,
  );
  if (!workspaceResult.rowCount) throw new MovementPlanError("No active workspace map exists in the local database.");
  const { id: workspaceId, max_levels: maxLevels, active_import_id: importId } = workspaceResult.rows[0];

  const containerRows = await client.query<{ id: string; code: string }>(
    `SELECT id::text AS id, code
       FROM containers
      WHERE workspace_id = $1 AND is_active`,
    [workspaceId],
  );
  const containerIdByCode = new Map(containerRows.rows.map((row) => [row.code, row.id]));
  const positionRows = await client.query<{ id: string; code: string }>(
    `SELECT id::text AS id, code
       FROM positions
      WHERE workspace_id = $1 AND is_active`,
    [workspaceId],
  );
  const positionIdByCode = new Map(positionRows.rows.map((row) => [row.code, row.id]));
  const truckRows = await client.query<{ id: string; code: string; bay_code: string }>(
    `SELECT t.id::text AS id, t.code, b.code AS bay_code
       FROM trucks t
       JOIN truck_bays b
         ON b.workspace_id = t.workspace_id AND b.truck_id = t.id AND b.is_active
      WHERE t.workspace_id = $1 AND t.is_active`,
    [workspaceId],
  );
  const truckIdByCode = new Map(truckRows.rows.map((row) => [row.code, row.id]));

  const stacks = new Map<string, string[]>();
  for (const code of positionIdByCode.keys()) stacks.set(code, []);
  const truckLoads = new Map<string, string | null>([...truckIdByCode.keys()].map((code) => [code, null]));
  const currentLocationByContainer = new Map<string, StoredLocation>();
  const placementRows = await client.query<{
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
      ORDER BY p.grid_column NULLS LAST, p.grid_row NULLS LAST, pl.level_number NULLS LAST`,
    [workspaceId],
  );
  for (const placement of placementRows.rows) {
    if (placement.position_code !== null && placement.level_number !== null) {
      const stack = stacks.get(placement.position_code);
      if (!stack || placement.level_number !== stack.length + 1) {
        throw new MovementPlanError(`Storage pile ${placement.position_code} is not in a valid level order.`);
      }
      stack.push(placement.container_code);
      currentLocationByContainer.set(placement.container_code, {
        type: "storage", code: placement.position_code, level: placement.level_number,
      });
    } else if (placement.truck_code !== null) {
      if (!truckLoads.has(placement.truck_code) || truckLoads.get(placement.truck_code) !== null) {
        throw new MovementPlanError(`Truck ${placement.truck_code} has an invalid load state.`);
      }
      truckLoads.set(placement.truck_code, placement.container_code);
      currentLocationByContainer.set(placement.container_code, { type: "truck", code: placement.truck_code, level: null });
    }
  }

  const initialTargetLocation = currentLocationByContainer.get(targetContainerCode);
  if (!initialTargetLocation) throw new MovementPlanError(`${targetContainerCode} is not currently placed in the database.`);
  if (steps.length > 1 && initialTargetLocation.type !== "storage") {
    throw new MovementPlanError("Intermediate clearing steps are only valid for a storage pile.");
  }
  const movingCodes = new Set<string>();

  for (const [index, step] of steps.entries()) {
    if (!containerIdByCode.has(step.containerId)) {
      throw new MovementPlanError(`Container ${step.containerId} is not active in this workspace.`);
    }
    if (movingCodes.has(step.containerId)) {
      throw new MovementPlanError(`Container ${step.containerId} appears in more than one movement step.`);
    }
    movingCodes.add(step.containerId);
    const current = currentLocationByContainer.get(step.containerId);
    if (!current || current.type !== step.fromLocationType || current.code !== step.fromLocationCode || current.level !== step.fromLevel) {
      throw new MovementPlanError(`Container ${step.containerId} is no longer at ${step.fromLocationCode}. Reload the workspace and try again.`);
    }
    if (step.fromLocationType === step.toLocationType && step.fromLocationCode === step.toLocationCode) {
      throw new MovementPlanError(`Container ${step.containerId} must move to a different location.`);
    }

    if (index < steps.length - 1) {
      if (step.containerId === targetContainerCode ||
          step.fromLocationType !== "storage" || step.fromLocationCode !== initialTargetLocation.code ||
          step.toLocationType !== "storage" || step.toLevel === null || step.fromLevel === null ||
          step.fromLevel <= (initialTargetLocation.level ?? 0)) {
        throw new MovementPlanError("Containers above the selected container must be moved to storage first.");
      }
    } else if (step.containerId !== targetContainerCode) {
      throw new MovementPlanError("The selected container must be the last container moved.");
    }

    if (step.fromLocationType === "storage") {
      const source = stacks.get(step.fromLocationCode);
      if (!source || step.fromLevel !== source.length || source.at(-1) !== step.containerId) {
        throw new MovementPlanError(`Container ${step.containerId} is blocked in ${step.fromLocationCode}.`);
      }
      source.pop();
    } else {
      if (step.fromLevel !== null || truckLoads.get(step.fromLocationCode) !== step.containerId) {
        throw new MovementPlanError(`Container ${step.containerId} is not loaded on ${step.fromLocationCode}.`);
      }
      truckLoads.set(step.fromLocationCode, null);
    }

    if (step.toLocationType === "storage") {
      const destination = stacks.get(step.toLocationCode);
      if (!destination) throw new MovementPlanError(`Storage pile ${step.toLocationCode} is not active.`);
      if (step.toLevel !== destination.length + 1 || step.toLevel > maxLevels) {
        throw new MovementPlanError(`Storage pile ${step.toLocationCode} has no space for the planned level.`);
      }
      destination.push(step.containerId);
    } else {
      if (!truckIdByCode.has(step.toLocationCode)) {
        throw new MovementPlanError(`Truck ${step.toLocationCode} is not present in an active bay.`);
      }
      if (step.toLevel !== null || truckLoads.get(step.toLocationCode) !== null) {
        throw new MovementPlanError(`Truck ${step.toLocationCode} already carries a container or has an invalid level.`);
      }
      truckLoads.set(step.toLocationCode, step.containerId);
    }
    currentLocationByContainer.set(step.containerId, {
      type: step.toLocationType,
      code: step.toLocationCode,
      level: step.toLevel,
    });
  }

  const finalStep = steps.at(-1)!;
  if (finalStep.toLocationCode.toUpperCase() !== destinationCode.toUpperCase()) {
    throw new MovementPlanError("The saved destination does not match the final movement step.");
  }

  const destinationPositionId = finalStep.toLocationType === "storage"
    ? positionIdByCode.get(finalStep.toLocationCode)
    : null;
  const destinationTruckId = finalStep.toLocationType === "truck"
    ? truckIdByCode.get(finalStep.toLocationCode)
    : null;
  const targetContainerId = containerIdByCode.get(targetContainerCode)!;
  const job = await client.query<{ id: string }>(
    `INSERT INTO move_jobs (
       workspace_id, import_id, target_container_id, destination_position_id, destination_truck_id,
       status, started_at, completed_at
     ) VALUES ($1, $2, $3, $4, $5, 'completed', now(), now())
     RETURNING id::text AS id`,
    [workspaceId, importId, targetContainerId, destinationPositionId, destinationTruckId],
  );
  const jobId = job.rows[0].id;

  for (const [index, step] of steps.entries()) {
    await client.query(
      `INSERT INTO move_steps (
         job_id, workspace_id, step_number, container_id,
         from_position_id, from_level, from_truck_id,
         to_position_id, to_level, to_truck_id,
         status, started_at, completed_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'completed', now(), now()
       )`,
      [
        jobId,
        workspaceId,
        index + 1,
        containerIdByCode.get(step.containerId),
        step.fromLocationType === "storage" ? positionIdByCode.get(step.fromLocationCode) : null,
        step.fromLevel,
        step.fromLocationType === "truck" ? truckIdByCode.get(step.fromLocationCode) : null,
        step.toLocationType === "storage" ? positionIdByCode.get(step.toLocationCode) : null,
        step.toLevel,
        step.toLocationType === "truck" ? truckIdByCode.get(step.toLocationCode) : null,
      ],
    );
  }

  const movedIds = [...movingCodes].map((code) => containerIdByCode.get(code)!);
  await client.query("DELETE FROM placements WHERE workspace_id = $1 AND container_id = ANY($2::bigint[])", [workspaceId, movedIds]);
  for (const code of movingCodes) {
    const location = currentLocationByContainer.get(code)!;
    await client.query(
      `INSERT INTO placements (container_id, workspace_id, position_id, level_number, truck_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        containerIdByCode.get(code),
        workspaceId,
        location.type === "storage" ? positionIdByCode.get(location.code) : null,
        location.level,
        location.type === "truck" ? truckIdByCode.get(location.code) : null,
      ],
    );
  }

  return jobId;
}
