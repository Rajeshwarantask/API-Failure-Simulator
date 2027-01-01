import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { databaseOptions } from "./connection.js";
import * as schema from "./schema/index.js";

export const pool = new pg.Pool({
  ...databaseOptions(),
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
  max: process.env.VERCEL ? 4 : 10,
});

// pg removes the idle client. An unhandled error event would kill this instance.
pool.on("error", () => console.error("PostgreSQL idle connection closed unexpectedly"));

export const db = drizzle(pool, { schema });

export * from "./schema/index.js";
