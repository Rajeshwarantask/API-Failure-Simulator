import { afterEach, expect, it, vi } from "vitest";
import { cleanupExpiredData, startRetentionCleanup } from "./retention.js";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  remove: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
  contexts: { expiresAt: "expires_at" },
}));

vi.mock("@workspace/db", () => ({
  db: { select: mocks.select, delete: mocks.remove },
  executionRequestContextsTable: mocks.contexts,
  usersTable: {}, simulationsTable: {}, teamsTable: {},
}));
vi.mock("./logger.js", () => ({ logger: { error: vi.fn() } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("starts no background deletion from a Vercel preview", () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(startRetentionCleanup()).toBeUndefined();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("keeps expiring captured credentials when simulation deletion is paused", async () => {
  vi.stubEnv("FAULTLINE_PAUSE_SIMULATION_RETENTION", "true");
  await cleanupExpiredData();
  expect(mocks.remove).toHaveBeenCalledTimes(1);
  expect(mocks.remove).toHaveBeenCalledWith(mocks.contexts);
  expect(mocks.select).not.toHaveBeenCalled();
});
