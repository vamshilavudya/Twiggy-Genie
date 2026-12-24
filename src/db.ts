import pg from "pg";
import { PGlite } from "@electric-sql/pglite";

export type Query = (sql: string, params?: unknown[]) => Promise<any[]>;

// Postgres in production; embedded Postgres (PGlite) for local work and tests.
export async function connect(url = process.env.DATABASE_URL, dir?: string): Promise<Query> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url });
    return async (sql, params) => (await pool.query(sql, params)).rows;
  }
  const db = new PGlite(dir);
  return async (sql, params) =>
    params ? (await db.query(sql, params)).rows as any[] : (await db.exec(sql)).at(-1)?.rows ?? [];
}
