import { spawn } from "node:child_process";
import path from "node:path";
import { getDatabasePool } from "@/lib/database";
import { parseInitialWorkspace } from "@/lib/workspace";
import { loadWorkspaceMap } from "@/lib/workspace-database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function runImporter(payload: unknown, sourceFilename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const projectRoot = process.cwd();
    const pythonPath = path.join(projectRoot, ".venv", "Scripts", "python.exe");
    const importerPath = path.join(projectRoot, "database", "import_initial_map.py");
    const child = spawn(pythonPath, [
      importerPath,
      "-",
      "--workspace-code",
      "ROBOTIC-MAIN",
      "--source-filename",
      sourceFilename,
    ], { cwd: projectRoot, env: process.env, stdio: ["pipe", "ignore", "pipe"] });
    let errorOutput = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { errorOutput += chunk; });
    child.once("error", () => reject(new Error("The local JSON importer could not be started.")));
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(errorOutput.trim().split(/\r?\n/).at(-1) || "The local database rejected this initialization map."));
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

export async function POST(request: Request) {
  if (!process.env.DATABASE_URL) {
    return Response.json({ error: "The local PostgreSQL connection is not configured." }, { status: 503 });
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

  try {
    parseInitialWorkspace(body.map);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The initialization map is invalid." }, { status: 400 });
  }

  let client;
  try {
    await runImporter(body.map, path.basename(body.sourceFilename));
    client = await getDatabasePool().connect();
    const map = await loadWorkspaceMap(client);
    return Response.json({ map }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "The initialization map could not be imported into local PostgreSQL." }, { status: 503 });
  } finally {
    client?.release();
  }
}
