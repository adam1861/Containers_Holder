import { getDatabasePool } from "@/lib/database";
import { prepareWorkspaceImport, saveWorkspaceImport } from "@/lib/workspace-import-database";
import { loadWorkspaceMap } from "@/lib/workspace-database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  if (!process.env.DATABASE_URL) {
    return Response.json({ error: "The PostgreSQL connection is not configured." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The initialization request must contain valid JSON." }, { status: 400 });
  }
  if (!isObject(body) || typeof body.sourceFilename !== "string" ||
      !body.sourceFilename.trim() || body.sourceFilename.length > 240 || typeof body.map !== "object" || body.map === null) {
    return Response.json({ error: "Choose a valid JSON initialization map." }, { status: 400 });
  }

  let importPlan: ReturnType<typeof prepareWorkspaceImport>;
  try {
    importPlan = prepareWorkspaceImport(body.map, body.sourceFilename);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The initialization map is invalid." }, { status: 400 });
  }

  let client;
  try {
    client = await getDatabasePool().connect();
    await client.query("BEGIN");
    await saveWorkspaceImport(client, importPlan);
    const map = await loadWorkspaceMap(client);
    await client.query("COMMIT");
    return Response.json({ map }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    return Response.json({ error: "The initialization map could not be imported into PostgreSQL." }, { status: 503 });
  } finally {
    client?.release();
  }
}
