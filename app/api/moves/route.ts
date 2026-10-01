import { getDatabasePool } from "@/lib/database";
import { MovementPlanError, saveMovementPlan } from "@/lib/movement-database";
import type { PlannedMove } from "@/lib/workspace";
import { loadWorkspaceMap } from "@/lib/workspace-database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStep(value: unknown): PlannedMove | null {
  if (!isObject(value)) return null;
  const validLocationType = (type: unknown): type is "storage" | "truck" => type === "storage" || type === "truck";
  const validLevel = (level: unknown): level is number | null => level === null || (typeof level === "number" && Number.isInteger(level) && level > 0);
  if (typeof value.containerId !== "string" || !value.containerId.trim() ||
      !validLocationType(value.fromLocationType) || typeof value.fromLocationCode !== "string" || !value.fromLocationCode.trim() ||
      !validLocationType(value.toLocationType) || typeof value.toLocationCode !== "string" || !value.toLocationCode.trim() ||
      !validLevel(value.fromLevel) || !validLevel(value.toLevel) ||
      typeof value.clearanceMm !== "number" || !Number.isFinite(value.clearanceMm) || value.clearanceMm < 0) {
    return null;
  }
  return {
    containerId: value.containerId,
    fromLocationType: value.fromLocationType,
    fromLocationCode: value.fromLocationCode,
    toLocationType: value.toLocationType,
    toLocationCode: value.toLocationCode,
    fromLevel: value.fromLevel,
    toLevel: value.toLevel,
    clearanceMm: value.clearanceMm,
  };
}

export async function POST(request: Request) {
  if (!process.env.DATABASE_URL) {
    return Response.json({ error: "The local PostgreSQL connection is not configured." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The movement request must contain valid JSON." }, { status: 400 });
  }
  if (!isObject(body) || typeof body.targetContainerCode !== "string" || !body.targetContainerCode.trim() ||
      typeof body.destinationCode !== "string" || !body.destinationCode.trim() || !Array.isArray(body.steps)) {
    return Response.json({ error: "Choose a container and destination, then submit a movement plan." }, { status: 400 });
  }
  const steps = body.steps.map(parseStep);
  if (steps.some((step) => step === null)) {
    return Response.json({ error: "The movement plan contains an invalid step." }, { status: 400 });
  }

  let client;
  try {
    client = await getDatabasePool().connect();
    await client.query("BEGIN");
    const jobId = await saveMovementPlan(
      client,
      body.targetContainerCode,
      body.destinationCode,
      steps as PlannedMove[],
    );
    const map = await loadWorkspaceMap(client);
    await client.query("COMMIT");
    return Response.json({ jobId, map }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof MovementPlanError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return Response.json({ error: "PostgreSQL could not save the completed movement." }, { status: 500 });
  } finally {
    client?.release();
  }
}
