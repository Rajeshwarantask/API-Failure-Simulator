import { createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db, executionRequestContextsTable, executionsTable, integrationCredentialsTable, simulationsTable } from "@workspace/db";
import { canAccessTeam, ensureUser, getAccessibleSimulation, requireUserId, simulationAccess } from "../lib/workspace.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";
import { failureStatuses } from "../engine/decide.js";
import { createSimulationExecutor } from "../engine/execute.js";
import { createDrizzleEngineDatabase } from "../engine/drizzleDatabase.js";
import { assessRetries } from "../engine/client-retries.js";
import { compareExecutions } from "../engine/compare.js";
import { reproduceExecution } from "../engine/replay.js";
import { recoveryVerdict, workflowStepAt } from "../engine/recovery.js";
import { applyProxyCors, normalizeOrigins } from "../lib/proxy-cors.js";
import { runTokenWork } from "../lib/token-work.js";
import { proxyHeaders } from "../lib/proxy-headers.js";
import { sendUpstreamTimeout } from "../lib/proxy-response.js";
import { MASK, redactExecutionData } from "../lib/redaction.js";
import { apiError, invalidField, invalidInput, InvalidStoredConditions } from "../lib/api-problem.js";
import { databaseId, pathHint, validRequestPath, validateSettings, validStoredConditions } from "../lib/request-validation.js";
import { deriveSeed, generateSeed } from "../engine/prng.js";
import { capturedProxyPath, capturedUpstreamQuery, decryptRequestContext, encryptRequestContext, requestContextExpiry } from "../lib/recovery-context.js";
import { capturedAuthenticationHeaders, mergeCapturedAuthenticationHeaders } from "../lib/captured-auth.js";
import { toFailureType, toHttpMethod, type RequestOverrides, type RunOverrides } from "../engine/types.js";

import {
  CompareExecutionsBody,
  CompareExecutionsParams,
  CreateRecoveryWorkflowBody,
  CreateRecoveryWorkflowParams,
  CreateSimulationBody,
  CreateSimulationResponse,
  DeleteSimulationParams,
  GetDashboardSummaryResponse,
  GetIntegrationResponse,
  GetClientRetryReportParams,
  GetClientRetryReportQueryParams,
  GetClientRetryReportResponse,
  GetExecutionParams,
  GetExecutionResponse,
  GetSimulationParams,
  GetSimulationResponse,
  ListExecutionsParams,
  ListExecutionsResponse,
  ListSimulationsResponse,
  ReplayExecutionBody,
  ReplayExecutionParams,
  ReplayExecutionResponse,
  RunSimulationBody,
  RunSimulationParams,
  RunSimulationResponse,
  UpdateSimulationBody,
  UpdateSimulationParams,
  UpdateSimulationResponse,
} from "@workspace/api-zod";

const router = Router();

const now = () => new Date();
const execute = createSimulationExecutor({ db: createDrizzleEngineDatabase(db) });
const executeSimulation: typeof execute = (simulation, overrides, request, options) => {
  if (!options?.offlineReplay && !validStoredConditions(simulation.conditions)) throw new InvalidStoredConditions();
  return execute(simulation, overrides, request, options);
};

router.param("id", (req, res, next, value) => {
  if (databaseId(value) !== null) return next();
  const execution = req.path.startsWith("/executions/");
  apiError(res, 400, {
    field: "id", error: execution ? "invalid_execution_id" : "invalid_simulation_id",
    message: "Use a positive integer ID up to 2147483647.",
  });
});

function endpointFor(id: number): string {
  return `/api/proxy/simulations/${id}`;
}

function createExecutionToken(): string {
  return `ft_live_${randomBytes(32).toString("base64url")}`;
}

function clientIp(req: Request): string | null {
  const forwarded = req.header("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || req.socket.remoteAddress || null;
}

function credentialSummary(credential: typeof integrationCredentialsTable.$inferSelect | undefined) {
  if (!credential || credential.revokedAt) return null;
  return { id: credential.id, keyPrefix: credential.keyPrefix, createdAt: credential.createdAt, expiresAt: credential.expiresAt, revokedAt: credential.revokedAt, lastUsedAt: credential.lastUsedAt, lastUsedIp: credential.lastUsedIp };
}

function tokenWorkBusy(res: Response) {
  res.set("Retry-After", "1");
  apiError(res, 429, {
    error: "token_verification_busy", message: "Too many token operations. Retry in one second.",
  });
}

function tokenFromRequest(req: Request): string | null {
  const header = req.header("x-faultline-token") ?? req.header("x-execution-token");
  if (header) return header.trim();
  return null;
}

function validWorkflow(steps: { attempts?: number }[]): boolean {
  return CreateRecoveryWorkflowBody.safeParse({ workflow: steps }).success &&
    steps.reduce((sum, step) => sum + (step.attempts ?? 1), 0) <= 100;
}

const invalidOrigins = "Enter exact HTTP or HTTPS origins without paths or wildcards.";
const invalidWorkflow = "Provide valid steps with 1 to 100 total attempts and delays up to 120000 ms.";

type Simulation = typeof simulationsTable.$inferSelect;
const ownerOnly = "Only the simulation owner can perform this action.";
const originMismatch = "Captured requests can only be reused with their original protocol, host and port.";

function sameOrigin(source: string, destination: string) {
  try { return new URL(source).origin === new URL(destination).origin; }
  catch { return false; }
}

function mapSimulation(simulation: Simulation, userId: string) {
  const canManage = simulation.ownerId === userId;
  return {
    ...(canManage ? simulation : redactExecutionData(simulation)),
    canManage,
    endpoint: endpointFor(simulation.id),
  };
}

async function resolveAuthenticationContext(userId: string, executionId: number, simulation: Simulation) {
  if (simulation.ownerId !== userId) return { error: "forbidden" as const };
  const source = await getExecution(userId, executionId, true);
  if (!source || source.source !== "external") return { error: "not_found" as const };
  const [contextRow] = await db.select().from(executionRequestContextsTable)
    .where(eq(executionRequestContextsTable.executionId, source.id)).limit(1);
  if (!contextRow) return { error: "expired" as const };
  if (contextRow.expiresAt <= now()) return { error: "expired" as const };
  let context: RequestOverrides & { targetUrl: string };
  try { context = decryptRequestContext(source.id, contextRow.encryptedContext); }
  catch { return { error: "unavailable" as const }; }
  if (!sameOrigin(context.targetUrl, simulation.targetUrl)) return { error: "origin" as const };
  const headers = capturedAuthenticationHeaders(context.headers);
  if (!headers.cookie && !headers.authorization) return { error: "no_credentials" as const };
  return { context, headers, expiresAt: contextRow.expiresAt };
}

async function getSimulation(userId: string, id: number) {
  return getAccessibleSimulation(userId, id);
}

async function getExecution(userId: string, id: number, ownerOnly = false) {
  const [execution] = await db.select({ execution: executionsTable }).from(executionsTable).innerJoin(simulationsTable, eq(executionsTable.simulationId, simulationsTable.id)).where(and(eq(executionsTable.id, id), ownerOnly ? eq(simulationsTable.ownerId, userId) : simulationAccess(userId))).limit(1);
  return redactExecutionData(execution?.execution);
}

router.get("/dashboard/executions", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const beforeId = databaseId(req.query.beforeId);
  if (!beforeId) {
    invalidField(res, "beforeId", "Use a positive integer ID up to 2147483647.");
    return;
  }
  const userId = requireUserId(req);
  const older = await db
    .select({ execution: executionsTable })
    .from(executionsTable)
    .innerJoin(simulationsTable, eq(executionsTable.simulationId, simulationsTable.id))
    .where(and(simulationAccess(userId), lt(executionsTable.id, beforeId)))
    .orderBy(desc(executionsTable.id))
    .limit(25)
    .then((rows) => rows.map((row) => row.execution));
  res.json(ListExecutionsResponse.parse(redactExecutionData(older)));
});

router.get("/dashboard", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req);
  const simulations = await db.select({
    enabled: simulationsTable.enabled, requestCount: simulationsTable.requestCount,
    failedCount: simulationsTable.failedCount, successCount: simulationsTable.successCount,
  }).from(simulationsTable).where(simulationAccess(userId));
  const recent = await db.select({ execution: executionsTable }).from(executionsTable).innerJoin(simulationsTable, eq(executionsTable.simulationId, simulationsTable.id)).where(simulationAccess(userId)).orderBy(desc(executionsTable.createdAt)).limit(8).then(rows => rows.map(row => row.execution));
  const payload = {
    totalSimulations: simulations.length,
    activeSimulations: simulations.filter((item) => item.enabled).length,
    requestsExecuted: simulations.reduce((sum, item) => sum + item.requestCount, 0),
    failedRequests: simulations.reduce((sum, item) => sum + item.failedCount, 0),
    successfulRequests: simulations.reduce((sum, item) => sum + item.successCount, 0),
    recentRuns: redactExecutionData(recent),
  };
  res.json(GetDashboardSummaryResponse.parse(payload));
});

router.get("/simulations", async (req: AuthenticatedRequest, res): Promise<void> => {
  const simulations = await db.select().from(simulationsTable).where(simulationAccess(requireUserId(req))).orderBy(desc(simulationsTable.updatedAt));
  res.json(ListSimulationsResponse.parse(simulations.map(item => mapSimulation(item, requireUserId(req)))));
});

router.post("/simulations", async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = CreateSimulationBody.safeParse(req.body);
  if (!parsed.success) {
    invalidInput(res, parsed.error);
    return;
  }
  const data = parsed.data;
  if (!(await validateSettings(res, data, req.body?.conditions))) return;
  const allowedOrigins = data.allowedOrigins ?? [];
  const teamId = data.teamId ?? null;
  if (teamId !== null && !(await canAccessTeam(requireUserId(req), teamId))) {
    apiError(res, 403, { error: "You are not a member of that team." });
    return;
  }
  await ensureUser(requireUserId(req), req.userEmail);
  const [simulation] = await db
    .insert(simulationsTable)
    .values({
      ownerId: requireUserId(req),
      teamId,
      name: data.name,
      description: data.description ?? null,
      targetUrl: data.targetUrl,
      dashboardRequestPath: data.dashboardRequestPath ?? null,
      method: data.method,
      headers: data.headers ?? {},
      queryParams: data.queryParams ?? {},
      requestBody: data.requestBody ?? null,
      failureType: data.failureType ?? "http_500",
      statusCode: data.statusCode ?? failureStatuses[data.failureType ?? "http_500"] ?? 500,
      responseBody: data.responseBody ?? null,
      latencyMs: data.latencyMs ?? 0,
      timeoutMs: data.timeoutMs ?? 5000,
      probability: data.probability ?? 100,
      conditions: data.conditions ?? {},
      workflow: data.workflow ?? [],
      forwardRequest: data.forwardRequest ?? false,
      forwardTimeoutMs: data.forwardTimeoutMs ?? 10000,
      preserveHeaders: data.preserveHeaders ?? true,
      executionToken: null,
      allowedOrigins,
      enabled: data.enabled ?? true,
    })
    .returning();
  res.status(201).json(CreateSimulationResponse.parse(mapSimulation(simulation, requireUserId(req))));
});

router.get("/simulations/:id", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetSimulationParams.safeParse(req.params);
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  const simulation = await getSimulation(requireUserId(req), params.data.id);
  if (!simulation) {
    apiError(res, 404, { error: "Simulation not found" });
    return;
  }
  const executions = await db
    .select()
    .from(executionsTable)
    .where(eq(executionsTable.simulationId, simulation.id))
    .orderBy(desc(executionsTable.createdAt))
    .limit(20);
  res.json(GetSimulationResponse.parse({ ...mapSimulation(simulation, requireUserId(req)), executions: redactExecutionData(executions) }));
});

async function findCredential(simulationId: number) {
  // PostgreSQL now() is fixed at transaction start, before the rotation
  // lock. IDs are allocated on insert after the lock, in issuance order.
  const [credential] = await db.select().from(integrationCredentialsTable)
    .where(eq(integrationCredentialsTable.simulationId, simulationId))
    .orderBy(desc(integrationCredentialsTable.id)).limit(1);
  return credential;
}

router.get("/simulations/:id/integration", async (req: AuthenticatedRequest, res): Promise<void> => {
  const simulation = await getSimulation(requireUserId(req), Number(req.params.id));
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (simulation.ownerId !== requireUserId(req)) { apiError(res, 403, { error: ownerOnly }); return; }
  const current = await findCredential(simulation.id);
  const credential = current?.ownerId === simulation.ownerId ? credentialSummary(current) : null;
  // A token check alone does not prove a request ran. Only the proxy sets
  // this identifier in the snapshot committed alongside the counters.
  const [lastRequest] = credential?.lastUsedAt ? await db.select({
    id: executionsTable.id, method: executionsTable.method, status: executionsTable.status,
    simulatedStatus: executionsTable.simulatedStatus, createdAt: executionsTable.createdAt,
  }).from(executionsTable).where(and(
    eq(executionsTable.simulationId, simulation.id), eq(executionsTable.source, "external"),
    eq(executionsTable.tokenAuthenticated, true),
    sql`${executionsTable.configSnapshot} #>> '{evaluation,integrationCredentialId}' = ${String(credential.id)}`,
  )).orderBy(desc(executionsTable.id)).limit(1) : [];
  res.set("Cache-Control", "no-store").json(GetIntegrationResponse.parse({
    credential, lastRequest: lastRequest ?? null, allowedOrigins: simulation.allowedOrigins,
  }));
});

router.get("/simulations/:id/integration/retries/:runId", async (req: AuthenticatedRequest, res) => {
  res.set("Cache-Control", "no-store");
  const params = GetClientRetryReportParams.safeParse(req.params);
  const limits = GetClientRetryReportQueryParams.safeParse(req.query);
  if (!params.success) return invalidField(res, "runId", "Use the UUID sent with the client request.");
  if (!limits.success || [req.query.maxRetries, req.query.minGapMs].some(v => typeof v !== "string" || !/^\d+$/.test(v))) {
    return invalidField(res, "limits", "Use 0–99 retries and a minimum gap of 0–120000 ms.");
  }
  const userId = requireUserId(req);
  const simulation = await getSimulation(userId, params.data.id);
  if (!simulation) return apiError(res, 404, { error: "Simulation not found" });
  if (simulation.ownerId !== userId) return apiError(res, 403, { error: ownerOnly });
  const credential = await findCredential(simulation.id);
  if (!credential || credential.ownerId !== userId || credential.revokedAt || credential.expiresAt <= now()) {
    return apiError(res, 409, { error: "An active integration token is required." });
  }
  const e = executionsTable;
  const rows = await db.select({
    id: e.id, method: e.method, url: e.url, status: e.status, simulatedStatus: e.simulatedStatus,
    createdAt: e.createdAt, actualLatencyMs: e.actualLatencyMs,
    attempt: sql<number>`(${e.configSnapshot} #>> '{evaluation,clientRetry,attempt}')::integer`,
    arrival: sql<number>`${e.configSnapshot} #>> '{evaluation,clientRetry,arrival}'`.mapWith(Number),
    upstream: sql<boolean>`(${e.configSnapshot} #>> '{evaluation,usedUpstreamResult}') = 'true'`,
  }).from(e).where(and(
    eq(e.simulationId, simulation.id), eq(e.source, "external"), eq(e.tokenAuthenticated, true),
    sql`${e.configSnapshot} #>> '{evaluation,integrationCredentialId}' = ${String(credential.id)}`,
    sql`${e.configSnapshot} #>> '{evaluation,clientRetry,runId}' = ${params.data.runId.toLowerCase()}`,
  )).orderBy(e.id).limit(101);
  res.json(GetClientRetryReportResponse.parse(assessRetries(rows, limits.data)));
});

router.put("/simulations/:id/integration/origins", async (req: AuthenticatedRequest, res): Promise<void> => {
  const ownerId = requireUserId(req);
  const simulation = await getSimulation(ownerId, Number(req.params.id));
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (simulation.ownerId !== ownerId) { apiError(res, 403, { error: "Only the owner can change browser origins." }); return; }
  const origins = normalizeOrigins(req.body?.origins);
  if (!origins) { apiError(res, 400, { error: invalidOrigins }); return; }
  await db.update(simulationsTable).set({ allowedOrigins: origins, updatedAt: now() }).where(and(eq(simulationsTable.id, simulation.id), eq(simulationsTable.ownerId, ownerId)));
  res.json({ allowedOrigins: origins });
});

// Serialize rotations and revocations per simulation. Hash before taking
// the lock so unrelated requests do not wait for bcrypt inside a transaction.
async function changeCredential(req: AuthenticatedRequest, res: Response, revoke: boolean) {
  const ownerId = requireUserId(req);
  const simulation = await getSimulation(ownerId, Number(req.params.id));
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (simulation.ownerId !== ownerId) { apiError(res, 403, { error: ownerOnly }); return; }
  const token = revoke ? null : createExecutionToken();
  const keyHash = token && await runTokenWork(() => bcrypt.hash(token, 12));
  if (keyHash === undefined) { tokenWorkBusy(res); return; }
  const credential = await db.transaction(async tx => {
    const [locked] = await tx.select({ id: simulationsTable.id }).from(simulationsTable)
      .where(and(eq(simulationsTable.id, simulation.id), eq(simulationsTable.ownerId, ownerId))).for("update");
    if (!locked) return undefined;
    // An old tab must not silently rotate a token generated in another tab.
    if (token && req.header("if-none-match") === "*") {
      const [existing] = await tx.select({ id: integrationCredentialsTable.id }).from(integrationCredentialsTable)
        .where(and(eq(integrationCredentialsTable.simulationId, simulation.id),
          eq(integrationCredentialsTable.ownerId, ownerId), isNull(integrationCredentialsTable.revokedAt),
          gt(integrationCredentialsTable.expiresAt, now()))).limit(1);
      if (existing) return "exists" as const;
    }
    await tx.update(integrationCredentialsTable).set({ revokedAt: now() }).where(and(
      eq(integrationCredentialsTable.simulationId, simulation.id), isNull(integrationCredentialsTable.revokedAt)));
    if (!token || !keyHash) return null;
    const [issued] = await tx.insert(integrationCredentialsTable).values({
      simulationId: simulation.id, ownerId, keyPrefix: token.slice(0, 12), keyHash,
      expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    }).returning();
    return issued;
  });
  if (credential === "exists") {
    apiError(res, 412, { error: "token_already_active", message: "An active token already exists. Refresh before replacing it." }); return;
  }
  if (credential === undefined) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (credential === null) { res.status(204).end(); return; }
  res.set("Cache-Control", "no-store").status(201).json({ token, credential: credentialSummary(credential) });
}

router.post(["/simulations/:id/integration/token", "/simulations/:id/integration/token/regenerate"],
  (req: AuthenticatedRequest, res) => changeCredential(req, res, false));
router.post("/simulations/:id/integration/token/revoke",
  (req: AuthenticatedRequest, res) => changeCredential(req, res, true));

router.patch("/simulations/:id", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = UpdateSimulationParams.safeParse(req.params);
  const parsed = UpdateSimulationBody.safeParse(req.body);
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  if (!parsed.success) {
    invalidInput(res, parsed.error);
    return;
  }
  const userId = requireUserId(req);
  const existing = await getSimulation(userId, params.data.id);
  if (!existing) {
    apiError(res, 404, { error: "Simulation not found" });
    return;
  }
  if (existing.ownerId !== userId) { apiError(res, 403, { error: ownerOnly }); return; }
  if (!(await validateSettings(res, parsed.data, req.body?.conditions))) return;
  const { failureType, statusCode } = parsed.data;
  if (failureType && statusCode === undefined && failureStatuses[failureType] !== undefined) {
    parsed.data.statusCode = failureStatuses[failureType];
  }
  const [simulation] = await db
    .update(simulationsTable)
    .set({ ...parsed.data, updatedAt: now() })
    .where(and(eq(simulationsTable.id, existing.id), eq(simulationsTable.ownerId, requireUserId(req))))
    .returning();
  if (!simulation) {
    apiError(res, 404, { error: "Simulation not found" });
    return;
  }
  res.json(UpdateSimulationResponse.parse(mapSimulation(simulation, requireUserId(req))));
});

router.delete("/simulations/:id", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = DeleteSimulationParams.safeParse(req.params);
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  const existing = await getSimulation(requireUserId(req), params.data.id);
  if (!existing) {
    apiError(res, 404, { error: "Simulation not found" });
    return;
  }
  if (existing.ownerId !== requireUserId(req)) { apiError(res, 403, { error: ownerOnly }); return; }
  const [simulation] = await db
    .delete(simulationsTable)
    .where(and(eq(simulationsTable.id, existing.id), eq(simulationsTable.ownerId, requireUserId(req))))
    .returning();
  if (!simulation) {
    apiError(res, 404, { error: "Simulation not found" });
    return;
  }
  res.sendStatus(204);
});

router.get("/simulations/:id/executions", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = ListExecutionsParams.safeParse(req.params);
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  const simulation = await getSimulation(requireUserId(req), params.data.id);
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  const executions = await db
    .select()
    .from(executionsTable)
    .where(eq(executionsTable.simulationId, simulation.id))
    .orderBy(desc(executionsTable.createdAt))
    .limit(100);
  res.json(ListExecutionsResponse.parse(redactExecutionData(executions)));
});

router.get("/auth-contexts", async (req: AuthenticatedRequest, res): Promise<void> => {
  const userId = requireUserId(req);
  const destinationId = databaseId(req.query.simulationId);
  if (req.query.simulationId !== undefined && destinationId === null) {
    invalidField(res, "simulationId", "Use a positive integer ID up to 2147483647."); return;
  }
  const destination = destinationId ? await getSimulation(userId, destinationId) : undefined;
  if (req.query.simulationId !== undefined && destination?.ownerId !== userId) {
    apiError(res, 404, { error: "Owned simulation not found." }); return;
  }
  const nowAt = now();
  const executions = await db.select({ execution: executionsTable, simulationName: simulationsTable.name })
    .from(executionsTable)
    .innerJoin(simulationsTable, eq(executionsTable.simulationId, simulationsTable.id))
    .where(and(eq(simulationsTable.ownerId, userId), gt(executionsTable.createdAt, new Date(nowAt.getTime() - 16 * 60 * 1000))))
    .orderBy(desc(executionsTable.createdAt));
  const contexts = await Promise.all(executions.filter(({ execution }) => execution.source === "external").map(async ({ execution, simulationName }) => {
    const [context] = await db.select().from(executionRequestContextsTable)
      .where(eq(executionRequestContextsTable.executionId, execution.id)).limit(1);
    let contextStatus: "available" | "expired" | "unavailable" = !context ? "expired"
      : context.expiresAt <= nowAt ? "expired" : "available";
    let hasAuthentication = false;
    let authFingerprint: string | null = null;
    if (context && context.expiresAt > nowAt) {
      try {
        const secureContext = decryptRequestContext(execution.id, context.encryptedContext);
        if (destination && !sameOrigin(secureContext.targetUrl, destination.targetUrl)) contextStatus = "unavailable";
        const headers = capturedAuthenticationHeaders(secureContext.headers);
        hasAuthentication = Boolean(headers.cookie || headers.authorization);
        const key = process.env.FAULTLINE_CONTEXT_SECRET || process.env.SUPABASE_JWT_SECRET;
        if (hasAuthentication && key) authFingerprint = createHmac("sha256", key)
          .update(JSON.stringify(headers)).digest("hex");
        else contextStatus = "unavailable";
      } catch { contextStatus = "unavailable"; }
    }
    let path = execution.url;
    try { path = new URL(execution.url).pathname; } catch { path = execution.url.split("?")[0] ?? ""; }
    return { id: execution.id, simulationName, method: execution.method, path, createdAt: execution.createdAt,
      contextStatus, expiresAt: context?.expiresAt ?? null, hasAuthentication, authFingerprint };
  }));
  contexts.sort((a, b) => Number(b.contextStatus === "available" && b.hasAuthentication) - Number(a.contextStatus === "available" && a.hasAuthentication)
    || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const seenAuthentication = new Set<string>();
  const visibleContexts = contexts.filter((context) => {
    if (!context.authFingerprint) return true;
    if (seenAuthentication.has(context.authFingerprint)) return false;
    seenAuthentication.add(context.authFingerprint);
    return true;
  }).map(({ authFingerprint: _fingerprint, ...context }) => context);
  res.json(visibleContexts);
});

router.get("/simulations/:id/captured-requests", async (req: AuthenticatedRequest, res): Promise<void> => {
  const simulation = await getSimulation(requireUserId(req), Number(req.params.id));
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (simulation.ownerId !== requireUserId(req)) { apiError(res, 403, { error: ownerOnly }); return; }
  const executions = await db.select().from(executionsTable)
    .where(eq(executionsTable.simulationId, simulation.id))
    .orderBy(desc(executionsTable.createdAt)).limit(100);
  const nowAt = now();
  const captured = await Promise.all(executions.filter((execution) => execution.source === "external").map(async (execution) => {
    const [context] = await db.select().from(executionRequestContextsTable)
      .where(eq(executionRequestContextsTable.executionId, execution.id)).limit(1);
    const authExpected = execution.tokenAuthenticated || Object.keys(execution.requestHeaders ?? {}).some((name) => ["cookie", "authorization"].includes(name.toLowerCase()));
    let contextStatus: "available" | "expired" | "unavailable" = !context ? (authExpected ? "expired" : "unavailable")
      : context.expiresAt <= nowAt ? "expired" : "available";
    let hasAuthentication = Object.keys(execution.requestHeaders ?? {}).some((name) => ["cookie", "authorization"].includes(name.toLowerCase()));
    if (context && context.expiresAt > nowAt) {
      try {
        const secureContext = decryptRequestContext(execution.id, context.encryptedContext);
        hasAuthentication = hasAuthentication || Boolean(secureContext.headers?.cookie?.trim() || secureContext.headers?.authorization?.trim());
      } catch {
        contextStatus = "unavailable";
      }
    }
    let path = execution.url;
    try { path = new URL(execution.url).pathname; } catch { path = execution.url.split("?")[0] ?? ""; }
    return { id: execution.id, method: execution.method, path, createdAt: execution.createdAt,
      contextStatus, expiresAt: context?.expiresAt ?? null, hasAuthentication };
  }));
  res.json(captured);
});

router.post("/simulations/:id/executions", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = RunSimulationParams.safeParse(req.params);
  const parsed = RunSimulationBody.safeParse(req.body ?? {});
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  if (!parsed.success) {
    invalidInput(res, parsed.error);
    return;
  }
  const { seed, failureType, latencyMs, statusCode, responseBody, workflowAttempt } = parsed.data;
  const overrides: RunOverrides = { seed, failureType, latencyMs, statusCode, responseBody, workflowAttempt };
  const simulation = await getSimulation(requireUserId(req), params.data.id);
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (workflowAttempt !== undefined && (failureType !== undefined || !workflowStepAt(simulation.workflow, workflowAttempt))) {
    apiError(res, 400, { error: "Select an existing workflow attempt without overriding the failure type." }); return;
  }
  const pathSuffix = parsed.data.pathSuffix?.trim();
  if (parsed.data.sourceExecutionId !== undefined && (pathSuffix || parsed.data.attachCapturedAuthentication)) {
    invalidField(res, "sourceExecutionId", "Choose a captured request or a dashboard path with optional authentication."); return;
  }
  if (parsed.data.sourceExecutionId !== undefined) {
    const userId = requireUserId(req);
    if (simulation.ownerId !== userId) { apiError(res, 403, { error: ownerOnly }); return; }
    const sourceExecution = await getExecution(userId, parsed.data.sourceExecutionId);
    if (!sourceExecution || sourceExecution.simulationId !== params.data.id || sourceExecution.source !== "external") {
      apiError(res, 404, { error: "Captured request not found for this simulation" }); return;
    }
    const [contextRow] = await db.select().from(executionRequestContextsTable)
      .where(eq(executionRequestContextsTable.executionId, sourceExecution.id)).limit(1);
    if (!contextRow || contextRow.expiresAt <= now()) {
      apiError(res, 410, { error: "Captured request context expired or is unavailable. Send a new authenticated request through the proxy, then select it here." }); return;
    }
    let captured: RequestOverrides & { targetUrl: string };
    try { captured = decryptRequestContext(sourceExecution.id, contextRow.encryptedContext); }
    catch { apiError(res, 410, { error: "Captured request context is unavailable. Send a new authenticated request through the proxy, then select it here." }); return; }
    if (!sameOrigin(captured.targetUrl, simulation.targetUrl)) { apiError(res, 403, { error: originMismatch }); return; }
    const capturedPath = capturedProxyPath(captured.pathSuffix, captured.queryParams?.path, simulation.id);
    if (!capturedPath) { apiError(res, 422, { error: "The captured request does not include a valid API path." }); return; }
    const requestOverrides: RequestOverrides = {
      method: captured.method,
      headers: captured.headers,
      queryParams: captured.queryParams ? capturedUpstreamQuery(captured.queryParams, simulation.id) : {},
      requestBody: captured.requestBody,
      pathSuffix: capturedPath,
      source: "dashboard",
      tokenAuthenticated: sourceExecution.tokenAuthenticated,
    };
    const execution = await executeSimulation(simulation, overrides, requestOverrides);
    res.status(201).json(RunSimulationResponse.parse(execution));
    return;
  }
  if (simulation.ownerId !== requireUserId(req) && pathSuffix !== simulation.dashboardRequestPath) {
    apiError(res, 403, { error: "Team members can run only the saved dashboard path." }); return;
  }
  if (!pathSuffix) {
    apiError(res, 400, { error: "An API request path is required for Dashboard Run now." });
    return;
  }
  if (!validRequestPath(pathSuffix)) {
    invalidField(res, "pathSuffix", pathHint);
    return;
  }
  let configuredHeaders = simulation.headers;
  if (parsed.data.attachCapturedAuthentication) {
    const authExecutionId = parsed.data.authSourceExecutionId;
    if (!authExecutionId) {
      apiError(res, 400, { error: "Select a captured authentication context before running this request." }); return;
    }
    const resolved = await resolveAuthenticationContext(requireUserId(req), authExecutionId, simulation);
    if (resolved.error === "origin" || resolved.error === "forbidden") {
      apiError(res, 403, { error: resolved.error === "origin" ? originMismatch : ownerOnly }); return;
    }
    if (resolved.error === "not_found") { apiError(res, 404, { error: "Captured authentication context not found." }); return; }
    if (resolved.error === "expired") { apiError(res, 410, { error: "Authentication context expired before execution. Capture a fresh authenticated request, then try again." }); return; }
    if (resolved.error === "unavailable") { apiError(res, 410, { error: "Authentication context is unavailable. Capture a fresh authenticated request, then try again." }); return; }
    if (resolved.error === "no_credentials") { apiError(res, 422, { error: "The selected context has no reusable cookie or authorization header." }); return; }
    if (resolved.expiresAt <= now()) { apiError(res, 410, { error: "Authentication context expired before execution. Capture a fresh authenticated request, then try again." }); return; }
    configuredHeaders = mergeCapturedAuthenticationHeaders(simulation.headers, resolved.headers);
  }
  const execution = await executeSimulation(simulation, overrides, {
    pathSuffix,
    headers: configuredHeaders,
    queryParams: capturedUpstreamQuery(simulation.queryParams ?? {}, simulation.id),
  });
  res.status(201).json(RunSimulationResponse.parse(execution));
});

router.get("/executions/:id", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetExecutionParams.safeParse(req.params);
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  const execution = await getExecution(requireUserId(req), params.data.id);
  if (!execution) {
    apiError(res, 404, { error: "Execution not found" });
    return;
  }
  res.json(GetExecutionResponse.parse(execution));
});

router.post("/executions/:id/compare", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = CompareExecutionsParams.safeParse(req.params);
  const body = CompareExecutionsBody.safeParse(req.body);
  if (!params.success) { invalidInput(res, params.error); return; }
  if (!body.success) { invalidInput(res, body.error); return; }
  const userId = requireUserId(req);
  const original = await getExecution(userId, params.data.id);
  const replay = await getExecution(userId, body.data.replayExecutionId);
  if (!original || !replay) { apiError(res, 404, { error: "Execution not found" }); return; }
  res.json(compareExecutions(original, replay));
});

router.post("/simulations/:id/recovery", async (req: AuthenticatedRequest, res): Promise<void> => {
  const userId = requireUserId(req);
  const params = CreateRecoveryWorkflowParams.safeParse(req.params);
  const body = CreateRecoveryWorkflowBody.safeParse(req.body ?? {});
  if (!params.success) { invalidInput(res, params.error); return; }
  if (!body.success) { invalidInput(res, body.error); return; }
  const simulation = await getSimulation(userId, params.data.id);
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  const pathSuffix = simulation.dashboardRequestPath?.trim();
  if (!pathSuffix || !validRequestPath(pathSuffix)) {
    apiError(res, 422, { error: "Set a valid Dashboard Request Path in the selected simulation before starting a recovery workflow." }); return;
  }
  const workflow = body.data.workflow ?? simulation.workflow;
  if (!workflow.length) {
    apiError(res, 422, { error: "Add at least one step or save a workflow on this simulation." }); return;
  }
  if (!validWorkflow(workflow)) { apiError(res, 400, { error: invalidWorkflow }); return; }
  const baseSeed = body.data.seed ?? generateSeed();
  let requestOverrides: RequestOverrides = { pathSuffix };
  const attachAuthentication = body.data.attachCapturedAuthentication === true;
  const authSourceExecutionId = body.data.authSourceExecutionId;
  if (attachAuthentication) {
    if (!authSourceExecutionId) {
      apiError(res, 400, { error: "Select a captured authentication context before starting the recovery workflow." }); return;
    }
    const resolved = await resolveAuthenticationContext(userId, authSourceExecutionId, simulation);
    if (resolved.error === "origin" || resolved.error === "forbidden") {
      apiError(res, 403, { error: resolved.error === "origin" ? originMismatch : ownerOnly }); return;
    }
    if (resolved.error === "not_found") { apiError(res, 404, { error: "Captured authentication context not found." }); return; }
    if (resolved.error === "expired") { apiError(res, 410, { error: "Authentication context expired before execution. Capture a fresh authenticated request, then try again." }); return; }
    if (resolved.error === "unavailable") { apiError(res, 410, { error: "Authentication context is unavailable. Capture a fresh authenticated request, then try again." }); return; }
    if (resolved.error === "no_credentials") { apiError(res, 422, { error: "The selected context has no reusable cookie or authorization header." }); return; }
    if (resolved.expiresAt <= now()) { apiError(res, 410, { error: "Authentication context expired before execution." }); return; }
    requestOverrides = { pathSuffix, headers: mergeCapturedAuthenticationHeaders(simulation.headers, resolved.headers) };
  }
  let attemptIndex = 0;
  const executions = [];
  let finalUpstreamStatus: number | null = null;
  for (const step of workflow) {
    const attempts = step.attempts ?? 1;
    const rule = { ...step, statusCode: step.statusCode ?? undefined, failureType: toFailureType(step.failureType) };
    for (let attempt = 0; attempt < attempts; attempt++) {
      // Preserve an in-flight result, but never start another upstream call
      // after the recovery client disconnects.
      if (res.destroyed) return;
      if (attemptIndex > 0 && attachAuthentication && authSourceExecutionId) {
        const currentContext = await resolveAuthenticationContext(userId, authSourceExecutionId, simulation);
        if (currentContext.error) {
          const reason = currentContext.error === "expired" ? "expired" : currentContext.error === "not_found" ? "no longer accessible" : "unavailable";
          apiError(res, currentContext.error === "not_found" ? 404 : currentContext.error === "no_credentials" ? 422 : 410, {
            error: `Authentication context became ${reason} during the recovery workflow; remaining attempts were not run.`, executions,
          });
          return;
        }
        if (currentContext.expiresAt <= now()) {
          apiError(res, 410, { error: "Authentication context expired during the recovery workflow; remaining attempts were not run.", executions });
          return;
        }
        requestOverrides = { pathSuffix, headers: mergeCapturedAuthenticationHeaders(simulation.headers, currentContext.headers) };
      }
      if (res.destroyed) return;
      const execution = await executeSimulation(simulation, {
        ...rule,
        workflow: [{ ...rule, attempts: 1 }],
        seed: deriveSeed(baseSeed, attemptIndex++),
      }, requestOverrides);
      finalUpstreamStatus = execution.configSnapshot?.evaluation?.usedUpstreamResult ? execution.simulatedStatus : null;
      executions.push(RunSimulationResponse.parse(execution));
    }
  }
  res.status(201).json({ executions, seed: baseSeed, ...recoveryVerdict(executions, finalUpstreamStatus) });
});

router.post("/executions/:id/replay", async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = ReplayExecutionParams.safeParse(req.params);
  const parsed = ReplayExecutionBody.safeParse(req.body ?? {});
  if (!params.success) {
    invalidInput(res, params.error);
    return;
  }
  if (!parsed.success) {
    invalidInput(res, parsed.error);
    return;
  }
  const execution = await getExecution(requireUserId(req), params.data.id);
  if (!execution) {
    apiError(res, 404, { error: "Execution not found" });
    return;
  }
  const simulation = await getSimulation(requireUserId(req), execution.simulationId);
  if (!simulation) {
    apiError(res, 404, { error: "Simulation not found" });
    return;
  }
  const workflowAttempt = parsed.data.failureType === undefined ? execution.configSnapshot?.overrides?.workflowAttempt : undefined;
  if (parsed.data.mode === "reexecute" && workflowAttempt !== undefined && !workflowStepAt(simulation.workflow, workflowAttempt)) {
    apiError(res, 409, { error: "This attempt no longer exists in the current workflow. Select a failure type or reproduce the original." });
    return;
  }
  const replayOverrides: RunOverrides = {
    workflowAttempt,
    failureType: parsed.data.failureType,
    statusCode: parsed.data.statusCode,
    latencyMs: parsed.data.latencyMs,
    responseBody: parsed.data.responseBody,
    seed: parsed.data.seed,
  };
  const snapshotPath = (execution.configSnapshot as { request?: { pathSuffix?: string } } | null)?.request?.pathSuffix;
  const originalPath = new URL(execution.url).pathname;
  let requestOverrides: RequestOverrides = {
    method: toHttpMethod(execution.method),
    headers: execution.requestHeaders,
    queryParams: execution.requestQuery,
    requestBody: execution.requestBody,
    pathSuffix: snapshotPath || originalPath,
  };
  const mode = parsed.data.mode ?? "reproduce";
  if (mode === "reexecute" && simulation.ownerId !== requireUserId(req)) {
    apiError(res, 403, { error: ownerOnly }); return;
  }
  const savedRequest = JSON.stringify(requestOverrides);
  const masked = savedRequest.includes(MASK) || savedRequest.includes(encodeURIComponent(MASK));
  if (mode === "reexecute" && execution.source !== "external" && masked) {
    apiError(res, 409, { error: "This request contains redacted fields. Start a new run with the saved configuration." }); return;
  }
  if (mode === "reexecute" && execution.source === "external") {
    const [contextRow] = await db.select().from(executionRequestContextsTable).where(and(
      eq(executionRequestContextsTable.executionId, execution.id),
      gt(executionRequestContextsTable.expiresAt, now()),
    )).limit(1);
    if (!contextRow && (execution.tokenAuthenticated || masked)) {
      apiError(res, 410, { error: "The captured authentication context expired or is unavailable. Capture a new authenticated request before reexecuting." });
      return;
    }
    if (contextRow) {
      try {
        const captured = decryptRequestContext(execution.id, contextRow.encryptedContext);
        if (!sameOrigin(captured.targetUrl, simulation.targetUrl)) { apiError(res, 403, { error: originMismatch }); return; }
        requestOverrides = {
          ...captured,
          source: "dashboard",
          tokenAuthenticated: false,
          requestIp: null,
          targetUrl: simulation.targetUrl,
          method: toHttpMethod(execution.method),
          pathSuffix: snapshotPath || captured.pathSuffix || originalPath,
          queryParams: captured.queryParams ?? execution.requestQuery,
          requestBody: captured.requestBody ?? execution.requestBody,
        };
      } catch {
        apiError(res, 410, { error: "The captured authentication context is unavailable. Capture a new authenticated request before reexecuting." });
        return;
      }
    }
  }
  if (mode === "reproduce" && (execution.seed === null || execution.configSnapshot === null)) {
    apiError(res, 409, { error: "Deterministic replay is unavailable for this older execution. Select reexecute mode." });
    return;
  }
  const replay = mode === "reproduce"
    ? await reproduceExecution(execution, simulation, {}, executeSimulation)
    : await executeSimulation(simulation, replayOverrides, requestOverrides);
  res.status(201).json(ReplayExecutionResponse.parse(replay));
});

async function handleProxy(req: Request, res: import("express").Response): Promise<void> {
  const arrival = Date.now();
  const id = databaseId(req.params.id ?? req.params[0]);
  if (!id) {
    apiError(res, 400, { field: "id", error: "invalid_simulation_id", message: "Invalid simulation id" });
    return;
  }
  const dashboardUser = (req as AuthenticatedRequest).userId;
  const dashboardSession = Boolean(dashboardUser);
  const [simulation] = await db.select().from(simulationsTable)
    .where(dashboardUser ? simulationAccess(dashboardUser, id) : eq(simulationsTable.id, id)).limit(1);
  if (!simulation) { apiError(res, 404, { error: "Simulation not found" }); return; }
  if (!applyProxyCors(req, res, simulation.allowedOrigins)) return;
  const suppliedToken = tokenFromRequest(req);
  let integrationCredentialId: number | undefined;
  if (dashboardSession && simulation.ownerId !== dashboardUser) { apiError(res, 403, { error: ownerOnly }); return; }
  if (!dashboardSession) {
    if (!suppliedToken) {
      apiError(res, 401, { error: "token_required", message: "Integration token required" });
      return;
    }
    const credential = await findCredential(simulation.id);
    if (!credential || credential.ownerId !== simulation.ownerId) {
      apiError(res, 401, { error: "invalid_token", message: "Invalid integration token" });
      return;
    }
    if (credential.revokedAt) {
      apiError(res, 401, { error: "token_revoked", message: "Integration token has been revoked" });
      return;
    }
    if (credential.expiresAt.getTime() <= Date.now()) {
      apiError(res, 401, { error: "token_expired", message: "Integration token has expired" });
      return;
    }
    const matches = Buffer.byteLength(suppliedToken) <= 72 && suppliedToken.startsWith(credential.keyPrefix)
      && await runTokenWork(() => bcrypt.compare(suppliedToken, credential.keyHash));
    if (matches === undefined) { tokenWorkBusy(res); return; }
    if (!matches) {
      apiError(res, 401, { error: "invalid_token", message: "Invalid integration token" });
      return;
    }
    integrationCredentialId = credential.id;
  }
  const attemptHeader = req.header("x-faultline-attempt");
  const runId = req.header("x-faultline-run-id")?.toLowerCase();
  if (runId !== undefined && (dashboardSession || !GetClientRetryReportParams.shape.runId.safeParse(runId).success)) {
    return invalidField(res, "runId", "Use a UUID with a client integration token.");
  }
  if (runId && !attemptHeader) return invalidField(res, "workflowAttempt", "Number client attempts from 1 to 100.");
  const attempt = attemptHeader === undefined ? undefined : Number(attemptHeader);
  // Tracking alone must not change the injection decision on a single-rule simulation.
  const workflowAttempt = runId && !simulation.workflow.length ? undefined : attempt;
  if (attemptHeader !== undefined && (!/^[1-9]\d*$/.test(attemptHeader) || Number(attemptHeader) > 100 ||
      (workflowAttempt !== undefined && !workflowStepAt(simulation.workflow, workflowAttempt)))) {
    apiError(res, 400, { error: "invalid_workflow_attempt", message: "Use an existing saved workflow attempt starting at 1, or omit X-Faultline-Attempt." }); return;
  }
  if (integrationCredentialId !== undefined) {
    const [active] = await db.update(integrationCredentialsTable).set({ lastUsedAt: now(), lastUsedIp: clientIp(req) })
      .where(and(eq(integrationCredentialsTable.id, integrationCredentialId), isNull(integrationCredentialsTable.revokedAt),
        gt(integrationCredentialsTable.expiresAt, now()))).returning({ id: integrationCredentialsTable.id });
    if (!active) { apiError(res, 401, { error: "invalid_token", message: "Integration token no longer active" }); return; }
  }
  // Dashboard credentials authenticate FaultLine itself, never the test target.
  const incoming = dashboardSession ? { ...req.headers, authorization: undefined, cookie: undefined } : req.headers;
  const headers = proxyHeaders(simulation.headers, incoming);
  const queryParams: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === "string") queryParams[key] = value;
  }
  const suffix = capturedProxyPath(typeof req.params[1] === "string" ? req.params[1] : undefined, queryParams.path, simulation.id) ?? "/";
  if (!validRequestPath(suffix)) {
    invalidField(res, "pathSuffix", pathHint); return;
  }
  const upstreamQueryParams = capturedUpstreamQuery(queryParams, simulation.id);
  const body = req.body && typeof req.body === "object" ? JSON.stringify(req.body) : typeof req.body === "string" ? req.body : null;
  const capturedRequest = {
    method: req.method,
    headers,
    queryParams: upstreamQueryParams,
    requestBody: body,
    pathSuffix: suffix,
    source: dashboardSession ? "dashboard" as const : "external" as const,
    tokenAuthenticated: !dashboardSession,
    requestIp: clientIp(req),
  };
  const execution = await executeSimulation(simulation, { workflowAttempt }, capturedRequest, {
    preserveRawResponseHeaders: true, integrationCredentialId,
    clientRetry: runId && attempt ? { runId, attempt, arrival } : undefined,
  });
  res.set("X-Faultline-Execution-Id", String(execution.id));
  if (!dashboardSession) {
    try {
      const context = { ...capturedRequest, targetUrl: simulation.targetUrl };
      const encryptedContext = encryptRequestContext(execution.id, context);
      const expiresAt = requestContextExpiry();
      await db.delete(executionRequestContextsTable).where(lt(executionRequestContextsTable.expiresAt, now()));
      await db.insert(executionRequestContextsTable).values({ executionId: execution.id, encryptedContext, expiresAt }).onConflictDoUpdate({
        target: executionRequestContextsTable.executionId,
        set: { encryptedContext, expiresAt },
      });
    } catch {
      // Request execution must not fail if the optional short-lived replay context cannot be saved.
    }
  }
  if (execution.status === "timeout" && execution.configSnapshot?.evaluation?.usedUpstreamResult) {
    sendUpstreamTimeout(res, execution.failureType);
    return;
  }
  if (execution.status === "timeout" || execution.failureType === "connection_failure") {
    res.destroy();
    return;
  }
  if (execution.simulatedStatus === null) {
    res.setHeader("x-simulator-rule", execution.failureType);
    apiError(res, 502, { error: "upstream_request_failed", message: "The upstream request failed." });
    return;
  }
  const responseHeaders = "proxyResponseHeaders" in execution ? execution.proxyResponseHeaders : execution.responseHeaders;
  res.status(execution.simulatedStatus);
  for (const [key, value] of Object.entries(responseHeaders)) {
    if (key === "vary") res.vary(String(value));
    else res.setHeader(key, value);
  }
  res.send(("proxyResponseBody" in execution ? execution.proxyResponseBody : execution.responseBody) ?? "");
}

router.all(/^\/proxy\/simulations\/([^/]+)(\/.*)?$/, handleProxy);

export default router;
