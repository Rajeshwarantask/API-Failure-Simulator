import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { executionsTable, simulationsTable, usersTable } from "@workspace/db/schema";
import { createDrizzleEngineDatabase } from "./drizzleDatabase.js";
import { compareExecutions } from "./compare.js";
import { reproduceExecution } from "./replay.js";
import { createSimulationExecutor } from "./execute.js";

// Opt in explicitly. Never fall back to the application's configured database.
const target = process.env.FAULTLINE_TEST_DATABASE_URL;

describe.skipIf(!target)("execution accounting in PostgreSQL", () => {
  const ownerId = randomUUID();
  let database: typeof import("@workspace/db") | undefined;

  beforeAll(async () => {
    const url = new URL(target!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/faultline_test") {
      throw new Error("Use a disposable faultline_test database on 127.0.0.1.");
    }
    vi.stubEnv("DATABASE_URL", target);
    database = await import("@workspace/db");
    await database.db.insert(usersTable).values({ id: ownerId, email: ownerId + "@example.invalid" });
  });

  afterAll(async () => {
    try {
      if (database) await database.db.delete(usersTable).where(eq(usersTable.id, ownerId));
    } finally {
      await database?.pool.end();
      vi.unstubAllEnvs();
    }
  });

  async function fixture(requestCount = 0) {
    const { db } = database!;
    const [simulation] = await db.insert(simulationsTable).values({
      ownerId, name: "Accounting", targetUrl: "https://example.invalid", method: "GET",
      failureType: "none", requestCount, successCount: requestCount,
    }).returning();
    const adapter = createDrizzleEngineDatabase(db);
    const run = createSimulationExecutor({
      db: adapter,
      sleep: async () => {},
      fetch: async () => new Response("Unavailable", { status: 503 }),
    });
    const totals = async () => {
      const [row] = await db.select().from(simulationsTable).where(eq(simulationsTable.id, simulation.id));
      const rows = await db.select({ status: executionsTable.status }).from(executionsTable)
        .where(eq(executionsTable.simulationId, simulation.id));
      return { ...row, rows: rows.length };
    };
    return { simulation, run, totals, adapter };
  }

  it("replays persisted decisions, bodies and measured events after the simulation changes", async () => {
    const { simulation, run, totals } = await fixture();
    const original = await run({
      ...simulation, method: "POST", requestBody: '{"item":42}',
      conditions: { method: "POST", bodyContains: "item", path: "/orders" },
    }, { seed: 0, failureType: "http_429", responseBody: "busy" }, { pathSuffix: "/orders" });
    const [stored] = await database!.db.select().from(executionsTable).where(eq(executionsTable.id, original.id));
    expect(stored.timeline.at(-1)?.elapsedMs).toBe(stored.actualLatencyMs);
    const replay = await reproduceExecution(stored, { ...simulation, enabled: false }, {}, run);
    expect(replay).toMatchObject({ simulatedStatus: 429, seed: 0, method: "POST", requestBody: '{"item":42}' });
    expect(compareExecutions(stored, replay).differences).toMatchObject({
      status: false, timeline: false, response: false, failureType: false,
    });
    expect(await totals()).toMatchObject({ rows: 2, requestCount: 2, failedCount: 2 });
  });

  it("counts concurrent runs once each using the final outcome", async () => {
    const { simulation, run, totals } = await fixture();
    await Promise.all(Array.from({ length: 12 }, (_, i) =>
      run(simulation, { failureType: i % 3 === 0 ? "none" : "http_503" })));
    expect(await totals()).toMatchObject({ rows: 12, requestCount: 12, successCount: 4, failedCount: 8 });
  });

  it("counts every step when recovery reuses one simulation snapshot", async () => {
    const { simulation, run, totals } = await fixture();
    const malformed = await run(simulation, { failureType: "malformed_json", statusCode: 200 });
    expect(malformed).toMatchObject({ status: "failure", simulatedStatus: 200 });
    await run(simulation, { failureType: "timeout" });
    await run(simulation);
    expect(await totals()).toMatchObject({ rows: 3, requestCount: 3, successCount: 1, failedCount: 2 });
  });

  it("counts an upstream 503 as failed even without an injected fault", async () => {
    const { simulation, run, totals } = await fixture();
    const result = await run({ ...simulation, forwardRequest: true });
    expect(result).toMatchObject({ status: "failure", simulatedStatus: 503, failureType: "none" });
    expect(await totals()).toMatchObject({ requestCount: 1, successCount: 0, failedCount: 1 });
  });

  it("keeps the latest start time when an older run finishes last", async () => {
    const { simulation, totals, adapter } = await fixture();
    const latest = new Date(simulation.updatedAt.getTime() + 1000);
    for (const time of [latest, simulation.updatedAt]) {
      await createSimulationExecutor({ db: adapter, now: () => time })(simulation);
    }
    expect(await totals()).toMatchObject({ lastExecutedAt: latest, updatedAt: latest });
  });

  it("rolls back the execution if incrementing the integer counter fails", async () => {
    const maxInt = 2_147_483_647;
    const { simulation, run, totals } = await fixture(maxInt);
    // PostgreSQL numeric_value_out_of_range, wrapped by Drizzle.
    await expect(run(simulation)).rejects.toMatchObject({ cause: { code: "22003" } });
    expect(await totals()).toMatchObject({ rows: 0, requestCount: maxInt, lastExecutedAt: null });
  });
});
