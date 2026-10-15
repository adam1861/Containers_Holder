import { Pool } from "pg";

const globalForDatabase = globalThis as typeof globalThis & { roboticDatabasePool?: Pool };

export function getDatabasePool(): Pool {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing.");
  if (!globalForDatabase.roboticDatabasePool) {
    globalForDatabase.roboticDatabasePool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    });
  }
  return globalForDatabase.roboticDatabasePool;
}
