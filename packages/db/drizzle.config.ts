import { defineConfig } from "drizzle-kit";
import path from "path";

const connectionString =
  process.env.POSTGRES_URL_NON_POOLING ??
  process.env.DATABASE_URL ??
  process.env.POSTGRES_URL;

if (!connectionString) {
  throw new Error("POSTGRES_URL or DATABASE_URL must be set");
}

const url = new URL(connectionString);

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: {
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
  },
});
