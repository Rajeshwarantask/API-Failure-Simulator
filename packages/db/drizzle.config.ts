import { defineConfig } from "drizzle-kit";
import path from "path";
import { databaseOptions } from "./src/connection";

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: databaseOptions(),
});
