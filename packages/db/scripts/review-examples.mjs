import { pool } from "../dist/index.js";
import { reviewExamples } from "./legacy-examples.mjs";

const [owner, action, ...selection] = process.argv.slice(2);
if (action !== undefined && (action !== "--remove" || !selection.length || selection.some(id => !/^[1-9]\d*$/.test(id)))) {
  throw Error("Usage: examples <owner-uuid> [--remove <id> ...]");
}
try {
  const rows = await reviewExamples(pool, owner, selection.map(Number));
  console.log(action ? "Removed untouched examples" : "Preview only. No changes made.");
  console.table(rows);
} catch {
  console.error("Unable to review or remove examples. Verify the owner UUID, database access and schema, then preview again.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
