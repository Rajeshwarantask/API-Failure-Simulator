import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.js";

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;

if (!connectionString) {
  throw new Error(
    "DATABASE_URL or POSTGRES_URL must be set. Did you forget to provision a database?",
  );
}

const url = new URL(connectionString);

export const pool = new Pool({
  max: 5,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
  statement_timeout: 15000,
  host: url.hostname,
  port: Number(url.port || 5432),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: url.pathname.slice(1),
  ssl: ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ? false
    : {
        rejectUnauthorized: true,
        ...(process.env.PG_CA_CERT ? { ca: process.env.PG_CA_CERT } : {}),
      },
});

export const db = drizzle(pool, { schema });

export * from "./schema/index.js";
