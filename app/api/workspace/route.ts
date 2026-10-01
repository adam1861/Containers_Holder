import { getDatabasePool } from "@/lib/database";
import { loadWorkspaceMap } from "@/lib/workspace-database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!process.env.DATABASE_URL) {
    return Response.json({ error: "The local PostgreSQL connection is not configured." }, { status: 503 });
  }
  let client;
  try {
    client = await getDatabasePool().connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const map = await loadWorkspaceMap(client);
    await client.query("COMMIT");
    return Response.json({ map }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    return Response.json({ error: "Could not load the active workspace from local PostgreSQL." }, { status: 503 });
  } finally {
    client?.release();
  }
}
