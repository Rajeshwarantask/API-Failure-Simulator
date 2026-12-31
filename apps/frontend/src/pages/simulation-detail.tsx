import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SimulationExecutionList } from "@/components/simulation-execution-list";
import { AuthContextSelector } from "@/components/auth-context-selector";
import { apiUrl } from "@/lib/api-url";
import { customFetch, type Simulation } from "@workspace/api-client-react";
import {
  Activity,
  Check,
  Clock3,
  Code2,
  Copy,
  Globe2,
  Pencil,
  Play,
  ShieldAlert,
  Zap,
} from "lucide-react";
import {
  getGetSimulationQueryKey,
  getListExecutionsQueryKey,
  useGetSimulation,
  useListExecutions,
  useRunSimulation,
  useUpdateSimulation,
} from "@workspace/api-client-react";
import { Link, useLocation, useParams } from "wouter";

import {
  formatDate,
  formatNumber,
  pct,
  errorText,
} from "@/lib/workspace-format";
import {
  PageHeading,
  Button,
  Panel,
  PanelTitle,
  LoadingBlocks,
  QueryError,
  Stat,
  Toggle,
  ConfigValue,
  CodeBlock,
} from "@/components/workspace-ui";

type IntegrationCredential = {
  keyPrefix: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  lastUsedAt?: string | null;
  lastUsedIp?: string | null;
};
type IntegrationPayload = {
  credential: IntegrationCredential | null;
  allowedOrigins: string[];
};

function integrationRequest<T = IntegrationPayload>(
  id: number,
  path = "",
  init?: RequestInit,
) {
  return customFetch<T>("/api/simulations/" + id + "/integration" + path, {
    ...init,
    redirect: "error",
  });
}
function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-5 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl"
      >
        <h2 id="confirm-title" className="text-lg font-bold">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {message}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function IntegrationPanel({
  id,
  simulation,
}: {
  id: number;
  simulation: Simulation;
}) {
  const [error, setError] = useState("");
  const [integration, setIntegration] = useState<IntegrationPayload | null>(
    null,
  );
  const [oneTimeToken, setOneTimeToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    "regenerate" | "revoke" | null
  >(null);
  const [newOrigin, setNewOrigin] = useState("");
  async function load() {
    setError("");
    try {
      setIntegration(await integrationRequest(id));
    } catch (e) {
      setIntegration(null);
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, [id]);
  const issue = async (path = "/token") => {
    setError("");
    setBusy(true);
    try {
      const result = await integrationRequest<{
        token: string;
        credential: IntegrationCredential;
      }>(id, path, { method: "POST" });
      setOneTimeToken(result.token);
      setIntegration({
        credential: result.credential,
        allowedOrigins: integration?.allowedOrigins ?? [],
      });
    } catch (e) {
      setError(errorText(e));
      setConfirmAction(null);
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    setError("");
    setBusy(true);
    try {
      await integrationRequest(id, "/token/revoke", { method: "POST" });
      setConfirmAction(null);
      await load();
    } catch (e) {
      setError(errorText(e));
      setConfirmAction(null);
    } finally {
      setBusy(false);
    }
  };
  const saveOrigins = async (origins: string[]) => {
    const clean = [
      ...new Set(origins.map((origin) => origin.trim()).filter(Boolean)),
    ];
    setError("");
    setBusy(true);
    try {
      const result = await integrationRequest<{ allowedOrigins: string[] }>(
        id,
        "/origins",
        {
          method: "PUT",
          body: JSON.stringify({ origins: clean }),
        },
      );
      setIntegration((current) => ({
        credential: current?.credential ?? null,
        allowedOrigins: result.allowedOrigins,
      }));
      setNewOrigin("");
    } catch (e) {
      setError(errorText(e));
      setConfirmAction(null);
    } finally {
      setBusy(false);
    }
  };
  const tokenExample = `${integration?.credential?.keyPrefix ?? "ft_live_"}••••••••••••••••••••`;
  const endpoint = apiUrl("proxy/simulations/" + id);
  const snippet = [
    "const token = process.env.FAULTLINE_TOKEN;",
    'if (!token) throw new Error("Missing FAULTLINE_TOKEN");',
    "const response = await fetch(" +
      JSON.stringify(endpoint + (simulation.dashboardRequestPath || "/")) +
      ", {",
    "  method: " + JSON.stringify(simulation.method) + ",",
    '  redirect: "error",',
    '  headers: { "X-Faultline-Token": token },',
    "});",
    "console.log(response.status);",
  ].join("\n");
  if (!integration)
    return (
      <Panel className="p-5 text-sm">
        {error ? (
          <div role="alert">
            {error} <Button onClick={load}>Retry integration</Button>
          </div>
        ) : (
          "Loading integration…"
        )}
      </Panel>
    );
  return (
    <Panel>
      <PanelTitle
        icon={Code2}
        title="Integration"
        meta="CONNECT YOUR APPLICATION"
      />
      <div className="max-w-full min-w-0 space-y-6 p-5">
        <div>
          {error && (
            <p role="alert" className="mb-3 text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="eyebrow text-muted-foreground">Execution Token</div>
          {integration?.credential ? (
            <div className="mt-3 space-y-3">
              <code className="block overflow-x-auto rounded-md border border-border bg-secondary/50 p-3 font-mono text-xs scrollbar-thin">
                {tokenExample}
              </code>
              <div className="grid gap-3 text-xs text-muted-foreground sm:grid-cols-2">
                <ConfigValue
                  label="Created"
                  value={formatDate(integration.credential.createdAt)}
                />
                <ConfigValue
                  label="Expires"
                  value={formatDate(integration.credential.expiresAt)}
                />
                <ConfigValue
                  label="Last used"
                  value={formatDate(integration.credential.lastUsedAt)}
                />
                <ConfigValue
                  label="Last used IP"
                  value={integration.credential.lastUsedIp ?? "—"}
                  mono
                />
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setConfirmAction("regenerate")}
                >
                  Regenerate
                </Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => setConfirmAction("revoke")}
                >
                  Revoke
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
              <span className="text-sm text-muted-foreground">
                No active integration token.
              </span>
              <Button disabled={busy} onClick={() => void issue()}>
                Generate token
              </Button>
            </div>
          )}
        </div>
        <div>
          <div className="eyebrow text-muted-foreground">
            Allowed Browser Origins
          </div>
          {(integration?.allowedOrigins ?? []).length ? (
            <div className="mt-3 flex min-w-0 flex-wrap gap-2">
              {integration?.allowedOrigins.map((origin) => (
                <span
                  key={origin}
                  className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 font-mono text-xs"
                >
                  <span
                    title={origin}
                    className="min-w-0 overflow-x-auto whitespace-nowrap scrollbar-thin"
                  >
                    {origin}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${origin}`}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      void saveOrigins(
                        (integration?.allowedOrigins ?? []).filter(
                          (value) => value !== origin,
                        ),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              No origins registered. Credentialed browser requests require at
              least one registered origin.{" "}
              <Link
                href={`/simulations/${id}/edit`}
                className="font-semibold text-primary"
              >
                Add origins in Edit simulation.
              </Link>
            </p>
          )}
          <div className="mt-3 flex min-w-0 gap-2">
            <input
              value={newOrigin}
              onChange={(event) => setNewOrigin(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (newOrigin.trim())
                    void saveOrigins([
                      ...(integration?.allowedOrigins ?? []),
                      newOrigin,
                    ]);
                }
              }}
              placeholder="https://your-app.example"
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-xs outline-none focus:border-primary"
            />
            <Button
              variant="secondary"
              disabled={busy || !newOrigin.trim()}
              onClick={() =>
                void saveOrigins([
                  ...(integration?.allowedOrigins ?? []),
                  newOrigin,
                ])
              }
            >
              Add origin
            </Button>
          </div>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="eyebrow text-muted-foreground">
              Connect your application
            </div>
            <button
              type="button"
              className="text-xs font-semibold text-primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(snippet);
                } catch {
                  setError("Could not copy code.");
                  return;
                }
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
            >
              {copied ? "Copied" : "Copy code"}
            </button>
          </div>
          <CodeBlock title="Integration example" data={snippet} />
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Run this example in Node.js with FAULTLINE_TOKEN in your
            environment. Keep the token out of browser bundles and source
            control. Add any synthetic request body and headers your scenario
            needs.
          </p>
        </div>
      </div>
      {confirmAction === "regenerate" && (
        <ConfirmModal
          title="Regenerate execution token?"
          message="Regenerating will immediately invalidate your current token. Any applications using it will stop working."
          confirmLabel="Regenerate token"
          busy={busy}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => {
            setConfirmAction(null);
            void issue("/token/regenerate");
          }}
        />
      )}
      {confirmAction === "revoke" && (
        <ConfirmModal
          title="Revoke execution token?"
          message="Revoking will immediately invalidate your token. You will need to generate a new token to restore access."
          confirmLabel="Revoke token"
          busy={busy}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => void revoke()}
        />
      )}
      {oneTimeToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-5 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl"
          >
            <h2 className="text-lg font-bold">Your new execution token</h2>
            {error && <p role="alert">{error}</p>}
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Copy this token now. For security reasons it will not be shown
              again after you close this dialog.
            </p>
            <code className="mt-4 block break-all rounded-md border border-border bg-secondary/50 p-4 font-mono text-xs">
              {oneTimeToken}
            </code>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(oneTimeToken);
                  } catch {
                    setError("Copy failed. Select the token manually.");
                  }
                }}
              >
                Copy token
              </Button>
              <Button onClick={() => setOneTimeToken(null)}>
                I have copied my token
              </Button>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}

function Detail({ id }: { id: number }) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useGetSimulation(id, {
    query: { queryKey: getGetSimulationQueryKey(id) },
  });
  const { data: recentExecutions = [] } = useListExecutions(id, {
    query: { queryKey: getListExecutionsQueryKey(id) },
  });
  const run = useRunSimulation();
  const update = useUpdateSimulation();
  const [, setLocation] = useLocation();
  const [copied, setCopied] = useState(false);
  const [runError, setRunError] = useState("");
  const [runPanelOpen, setRunPanelOpen] = useState(false);
  const [attachCapturedAuthentication, setAttachCapturedAuthentication] =
    useState(false);
  const [authContextId, setAuthContextId] = useState("");
  if (isLoading) return <LoadingBlocks />;
  if (isError || !data)
    return <QueryError message={errorText(error)} retry={() => refetch()} />;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(apiUrl("proxy/simulations/" + id));
    } catch {
      setRunError("Could not copy the endpoint.");
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const toggle = () =>
    update.mutate(
      { id, data: { enabled: !data.enabled } },
      {
        onError: (e) => setRunError(errorText(e)),
        onSuccess: () =>
          queryClient.invalidateQueries({
            queryKey: getGetSimulationQueryKey(id),
          }),
      },
    );
  const runNow = () => {
    if (!runPanelOpen) {
      setRunPanelOpen(true);
      return;
    }
    setRunError("");
    if (!data.dashboardRequestPath?.trim()) {
      setRunError(
        "Set a Dashboard Request Path in Edit Simulation before using Run now.",
      );
      return;
    }
    if (attachCapturedAuthentication && !authContextId) {
      setRunError("Select a captured authentication context first.");
      return;
    }
    run.mutate(
      {
        id,
        data: {
          pathSuffix: data.dashboardRequestPath,
          attachCapturedAuthentication,
          authSourceExecutionId: attachCapturedAuthentication
            ? Number(authContextId)
            : undefined,
        },
      },
      {
        onSuccess: (execution) => setLocation(`/executions/${execution.id}`),
        onError: (error) => setRunError(errorText(error)),
      },
    );
  };
  return (
    <>
      <PageHeading
        breadcrumbs={[
          { label: "Workspace" },
          { label: "Simulations", href: "/simulations" },
          { label: data.name },
        ]}
        title={data.name}
        description={data.description ?? "No description provided."}
        actions={
          <>
            {data.canManage && (
              <Button
                variant="secondary"
                onClick={() => setLocation(`/simulations/${id}/edit`)}
                data-testid="button-detail-edit"
              >
                <Pencil size={14} /> Edit
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => setLocation(`/simulations/new?duplicate=${id}`)}
              data-testid="button-detail-duplicate"
            >
              <Copy size={14} /> Duplicate
            </Button>
            <Button
              onClick={runNow}
              disabled={run.isPending}
              data-testid="button-detail-run"
            >
              <Play size={14} /> {runPanelOpen ? "Execute run" : "Run now"}
            </Button>
          </>
        }
      />
      {runPanelOpen && (
        <Panel className="mb-5">
          <PanelTitle
            icon={Play}
            title="Run now"
            meta="SAVED REQUEST CONFIGURATION"
          />
          <div className="space-y-4 p-5">
            <p className="text-xs leading-5 text-muted-foreground">
              Uses the saved Target URL, Dashboard Request Path, method, custom
              headers, query parameters, and request body.
            </p>
            <div className="rounded-lg border border-border p-4">
              <Toggle
                checked={attachCapturedAuthentication}
                onChange={setAttachCapturedAuthentication}
                label="Attach captured authentication"
                testId="toggle-attach-captured-authentication"
              />
              {attachCapturedAuthentication && (
                <div className="mt-4">
                  <AuthContextSelector
                    id="dashboard-auth-context"
                    selectedId={authContextId}
                    onChange={setAuthContextId}
                    enabled={attachCapturedAuthentication}
                  />
                </div>
              )}
            </div>
          </div>
        </Panel>
      )}
      {runError && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          {runError}
        </div>
      )}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Executions"
          value={formatNumber(data.requestCount)}
          detail="total runs"
          icon={Activity}
        />
        <Stat
          label="Failed"
          value={formatNumber(data.failedCount)}
          detail={`${pct(data.failedCount, data.requestCount)} failure rate`}
          tone="red"
          icon={ShieldAlert}
        />
        <Stat
          label="Successful"
          value={formatNumber(data.successCount)}
          detail="completed successfully"
          tone="teal"
          icon={Check}
        />
        <Stat
          label="Last executed"
          value={
            <span className="text-2xl">{formatDate(data.lastExecutedAt)}</span>
          }
          detail={`updated ${formatDate(data.updatedAt)}`}
          icon={Clock3}
        />
      </div>
      <div className="grid min-w-0 items-stretch gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)]">
        <div className="space-y-6">
          <Panel>
            <PanelTitle
              icon={Zap}
              title="Generated simulator endpoint"
              meta="YOUR APPLICATION → FAULTLINE"
            />
            <div className="scanline code-surface p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="eyebrow text-teal-300/70">
                  Configured method · {data.method}
                </span>
                <button
                  onClick={copy}
                  data-testid="button-copy-endpoint"
                  className="flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? "Copied" : "Copy endpoint"}
                </button>
              </div>
              <code
                data-testid="text-generated-endpoint"
                className="block break-all font-mono text-sm leading-6 text-teal-300"
              >
                {apiUrl("proxy/simulations/" + id)}
              </code>
            </div>
            <div className="flex items-center justify-between border-t border-border px-5 py-3">
              <span className="text-xs text-muted-foreground">
                Route availability
              </span>
              {data.canManage ? (
                <Toggle
                  checked={data.enabled}
                  onChange={toggle}
                  label={data.enabled ? "Enabled" : "Paused"}
                  testId="toggle-detail-enabled"
                />
              ) : (
                <span className="text-xs">
                  {data.enabled ? "Enabled" : "Paused"} · Shared
                </span>
              )}
            </div>
          </Panel>
          {data.canManage && (
            <IntegrationPanel key={id} id={id} simulation={data} />
          )}
          <Panel>
            <PanelTitle
              icon={Globe2}
              title="Configuration"
              meta={`${data.method} request`}
            />
            <div className="grid gap-x-8 gap-y-5 p-5 sm:grid-cols-2">
              <ConfigValue label="Target URL" value={data.targetUrl} mono />
              <ConfigValue label="Upstream method" value={data.method} mono />
              <ConfigValue
                label="Failure mode"
                value={data.failureType.replaceAll("_", " ")}
              />
              {String(data.failureType).startsWith("http_") && (
                <ConfigValue
                  label="Status code"
                  value={data.statusCode ?? "Inherited"}
                  mono
                />
              )}
              {data.failureType === "latency" && (
                <ConfigValue
                  label="Added latency"
                  value={`${data.latencyMs}ms`}
                  mono
                />
              )}
              {data.failureType === "timeout" && (
                <ConfigValue
                  label="Timeout"
                  value={`${data.timeoutMs}ms`}
                  mono
                />
              )}
              <ConfigValue
                label="Probability"
                value={`${data.probability}%`}
                mono
              />
              <ConfigValue
                label="Forwarding"
                value={
                  data.forwardRequest
                    ? `enabled / ${data.forwardTimeoutMs}ms`
                    : "disabled"
                }
              />
            </div>
          </Panel>
        </div>
        <div className="relative min-w-0 lg:h-full lg:min-h-[24rem]">
          <SimulationExecutionList
            executions={recentExecutions}
            formatDate={formatDate}
            onRun={runNow}
          />
        </div>
      </div>
    </>
  );
}

export function SimulationDetail() {
  const params = useParams<{ id: string }>();
  return <Detail key={params.id} id={Number(params.id)} />;
}
