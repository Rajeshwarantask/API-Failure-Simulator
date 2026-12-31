import { useState } from "react";
import { DeveloperActions } from "@/components/developer-actions";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  GitBranch,
  GitCompare,
  Globe2,
  History,
  Play,
  RefreshCw,
  Server,
} from "lucide-react";
import type { FailureType, ReplayInput } from "@workspace/api-client-react";
import {
  getGetExecutionQueryKey,
  getGetSimulationQueryKey,
  getListExecutionsQueryKey,
  useCompareExecutions,
  useGetExecution,
  useGetSimulation,
  useListExecutions,
  useReplayExecution,
} from "@workspace/api-client-react";
import { Link, useLocation, useParams } from "wouter";

import { failureOptions, formatDate, errorText } from "@/lib/workspace-format";
import {
  PageHeading,
  Button,
  Badge,
  Panel,
  PanelTitle,
  LoadingBlocks,
  QueryError,
  EmptyState,
  Field,
  Input,
  Textarea,
  ConfigValue,
  CodeBlock,
} from "@/components/workspace-ui";

function Inspector({ id }: { id: number }) {
  const { data, isLoading, isError, error, refetch } = useGetExecution(id, {
    query: { queryKey: getGetExecutionQueryKey(id) },
  });
  const { data: simulation } = useGetSimulation(data?.simulationId ?? 0, {
    query: {
      enabled: Boolean(data?.simulationId),
      queryKey: getGetSimulationQueryKey(data?.simulationId ?? 0),
    },
  });
  if (isLoading) return <LoadingBlocks />;
  if (isError || !data)
    return <QueryError message={errorText(error)} retry={() => refetch()} />;
  const success = data.status === "success";
  return (
    <>
      <PageHeading
        breadcrumbs={[
          { label: "Workspace" },
          { label: "Simulations", href: "/simulations" },
          { label: `Execution #${String(data.id).padStart(4, "0")}` },
        ]}
        title={`Execution #${String(data.id).padStart(4, "0")}`}
        description="The complete request-to-decision trace for one simulator run."
        actions={
          <>
            <Link
              href={`/executions/${id}/compare`}
              data-testid="link-compare-execution"
              className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold shadow-sm hover:bg-secondary"
            >
              <GitCompare size={14} /> Compare
            </Link>
            <Link
              href={`/executions/${id}/replay`}
              data-testid="link-replay-execution"
              className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold shadow-sm hover:bg-secondary"
            >
              <History size={14} /> Replay
            </Link>
            <Link
              href={`/simulations/${data.simulationId}`}
              data-testid="link-inspector-simulation"
              className="inline-flex items-center gap-2 rounded-md border border-transparent px-3.5 py-2 text-xs font-semibold text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground"
            >
              <ArrowLeft size={14} /> Simulation
            </Link>
          </>
        }
      />
      <div className="mb-6 flex min-w-0 flex-wrap items-center gap-3">
        <Badge
          tone={success ? "good" : data.status === "timeout" ? "warn" : "bad"}
        >
          {data.status}
        </Badge>
        <span className="text-xs text-muted-foreground">
          Source: Dashboard · Run now
        </span>
        <span
          title={data.url}
          className="min-w-0 break-all mono-data text-xs text-muted-foreground"
        >
          {data.method} {data.url}
        </span>
        <span className="ml-auto mono-data text-xs text-muted-foreground">
          {data.actualLatencyMs}ms / {formatDate(data.createdAt)}
        </span>
      </div>
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-6">
          <DeveloperActions execution={data} simulation={simulation} />
          <Panel>
            <PanelTitle
              icon={Server}
              title="Response"
              meta={
                data.simulatedStatus
                  ? `HTTP ${data.simulatedStatus}`
                  : "forwarded"
              }
            />
            <div className="space-y-4 p-5">
              <div className="flex items-center gap-3">
                <span
                  className={`mono-data text-2xl font-semibold ${success ? "text-primary" : "text-destructive"}`}
                >
                  {data.simulatedStatus ?? "—"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {data.failureType === "none"
                    ? "pass-through response"
                    : data.failureType.replaceAll("_", " ")}
                </span>
              </div>
              <CodeBlock title="Response headers" data={data.responseHeaders} />
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                  {data.failureType === "none"
                    ? "Upstream response · forwarded from target"
                    : "Injected response · configured value"}
                </div>
                <CodeBlock
                  title="Response body"
                  data={data.responseBody}
                  empty="No response body returned"
                />
              </div>
            </div>
          </Panel>
        </div>
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelTitle
              icon={GitBranch}
              title="Simulated timeline (illustrative)"
              meta={`${data.timeline?.length ?? 0} events`}
            />
            <div className="p-5">
              {data.timeline?.length ? (
                <div className="relative space-y-0 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-px before:bg-border">
                  {data.timeline.map((event: any, index: number) => (
                    <div
                      key={`${event.label}-${index}`}
                      className="relative flex gap-4 py-3"
                    >
                      <span
                        className={`z-10 mt-1.5 size-2 shrink-0 rounded-full border-2 border-card ${event.tone === "danger" ? "bg-destructive" : event.tone === "warning" ? "bg-accent" : event.tone === "success" ? "bg-primary" : "bg-muted-foreground"}`}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">{event.label}</p>
                        <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                          {formatDate(event.timestamp)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={GitBranch}
                  title="No timeline events"
                  description="The API returned an execution without timeline details."
                />
              )}
            </div>
          </Panel>
          <Panel>
            <PanelTitle
              icon={ArrowRight}
              title="Request"
              meta="received by simulator"
            />
            <div className="space-y-4 p-5">
              <div className="flex items-center gap-3">
                <Badge>{data.method}</Badge>
                <span
                  title={data.url}
                  className="min-w-0 break-all font-mono text-xs"
                >
                  {data.url}
                </span>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <CodeBlock title="Headers" data={data.requestHeaders} />
                <CodeBlock title="Query" data={data.requestQuery} />
              </div>
              <CodeBlock title="Body" data={data.requestBody} />
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
export function ExecutionInspector() {
  const params = useParams<{ id: string }>();
  return <Inspector id={Number(params.id)} />;
}

export function Replay() {
  const params = useParams<{ id: string }>();
  const executionId = Number(params.id);
  const {
    data: execution,
    isLoading,
    isError,
    error,
    refetch,
  } = useGetExecution(executionId, {
    query: { queryKey: getGetExecutionQueryKey(executionId) },
  });
  const replay = useReplayExecution();
  const [, setLocation] = useLocation();
  const [mode, setMode] = useState<NonNullable<ReplayInput["mode"]> | null>(
    null,
  );
  const [failureType, setFailureType] = useState<FailureType | "">("");
  const [statusCode, setStatusCode] = useState("");
  const [latencyMs, setLatencyMs] = useState("");
  const [responseBody, setResponseBody] = useState("");
  const [seed, setSeed] = useState("");
  if (isLoading) return <LoadingBlocks />;
  if (isError)
    return <QueryError message={errorText(error)} retry={() => refetch()} />;
  if (!execution)
    return (
      <QueryError message="Execution not found." retry={() => refetch()} />
    );
  const legacyExecution = execution.seed === null;
  const selectedMode = mode ?? (legacyExecution ? "reexecute" : "reproduce");
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const data: ReplayInput =
      selectedMode === "reproduce"
        ? { mode: selectedMode }
        : {
            mode: selectedMode,
            failureType: failureType || undefined,
            statusCode: statusCode ? Number(statusCode) : undefined,
            latencyMs: latencyMs ? Number(latencyMs) : undefined,
            responseBody: responseBody || undefined,
            seed:
              selectedMode === "reexecute" && seed ? Number(seed) : undefined,
          };
    replay.mutate(
      { id: executionId, data },
      { onSuccess: (next) => setLocation(`/executions/${next.id}`) },
    );
  };
  return (
    <>
      <PageHeading
        breadcrumbs={[
          { label: "Workspace" },
          { label: "Simulations", href: "/simulations" },
          { label: "Executions", href: `/executions/${execution.id}` },
          { label: "Replay" },
        ]}
        title="Replay editor"
        description="Reproduce the stored decision without upstream calls, or reexecute against the latest simulation configuration."
        actions={
          <Link
            href={`/executions/${execution.id}`}
            data-testid="link-replay-source"
            className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold text-muted-foreground shadow-sm hover:bg-secondary hover:text-foreground"
          >
            <ArrowLeft size={14} /> Source execution
          </Link>
        }
      />
      <form onSubmit={submit} className="grid gap-6 xl:grid-cols-[1fr_330px]">
        <Panel>
          <PanelTitle
            icon={RefreshCw}
            title="Override decision"
            meta="override fields apply in reexecute mode"
          />
          <div className="grid gap-5 p-5 sm:grid-cols-2">
            <Field
              label="Replay mode"
              hint="Reproduce uses the stored seed and snapshot; reexecute uses the latest scenario."
            >
              <select
                data-testid="select-replay-mode"
                value={selectedMode}
                onChange={(event) =>
                  setMode(
                    event.target.value === "reexecute"
                      ? "reexecute"
                      : "reproduce",
                  )
                }
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm"
              >
                <option value="reproduce" disabled={legacyExecution}>
                  Reproduce — stored config, no upstream
                </option>
                <option value="reexecute">
                  Reexecute — latest config, may call upstream
                </option>
              </select>
              {legacyExecution && (
                <p className="mt-2 text-xs text-muted-foreground">
                  This older execution has no saved replay seed; reexecute uses
                  the current simulation settings.
                </p>
              )}
            </Field>
            <Field label="Failure mode">
              <select
                data-testid="select-replay-failure-type"
                value={failureType}
                onChange={(e) =>
                  setFailureType(
                    failureOptions.find(
                      ([value]) => value === e.target.value,
                    )?.[0] ?? "",
                  )
                }
                disabled={selectedMode === "reproduce"}
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
              >
                <option value="">Use scenario default</option>
                {failureOptions.map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status code">
              <Input
                data-testid="input-replay-status-code"
                value={statusCode}
                onChange={(e) => setStatusCode(e.target.value)}
                disabled={selectedMode === "reproduce"}
                type="number"
                placeholder="Scenario default"
              />
            </Field>
            <Field label="Latency" hint="milliseconds">
              <Input
                data-testid="input-replay-latency"
                value={latencyMs}
                onChange={(e) => setLatencyMs(e.target.value)}
                disabled={selectedMode === "reproduce"}
                type="number"
                placeholder="Scenario default"
              />
            </Field>
            <Field
              label="Custom seed"
              hint={
                selectedMode === "reproduce"
                  ? "Reproduce always uses the stored seed."
                  : "Blank generates a secure random seed."
              }
            >
              <Input
                data-testid="input-replay-seed"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                type="number"
                min="0"
                max="4294967295"
                disabled={selectedMode === "reproduce"}
                placeholder={
                  selectedMode === "reproduce"
                    ? "Stored seed"
                    : "Generated automatically"
                }
              />
            </Field>
            <div className="sm:col-span-2">
              <Field
                label="Custom injection response"
                hint="blank uses scenario default"
              >
                <Textarea
                  data-testid="input-replay-response-body"
                  rows={12}
                  value={responseBody}
                  onChange={(e) => setResponseBody(e.target.value)}
                  disabled={selectedMode === "reproduce"}
                />
              </Field>
            </div>
          </div>
        </Panel>
        <div className="space-y-6">
          <Panel>
            <PanelTitle icon={Globe2} title="Request snapshot" />
            <div className="space-y-4 p-5">
              <ConfigValue label="Method" value={execution.method} mono />
              <ConfigValue label="URL" value={execution.url} mono />
              <ConfigValue
                label="Source"
                value={`Execution #${execution.id}`}
              />
            </div>
          </Panel>
          <div className="rounded-xl border border-accent/35 bg-accent/10 p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-accent-foreground">
              <AlertTriangle size={14} /> Replay is a new execution
            </div>
            <p className="mt-2 text-xs leading-5 text-accent-foreground/75">
              {selectedMode === "reproduce"
                ? "Replays the stored snapshot and seed; upstream calls are disabled."
                : "Uses the latest simulation configuration and may call upstream."}{" "}
              Overrides affect only this new execution.
            </p>
            <Button
              type="submit"
              disabled={replay.isPending}
              data-testid="button-run-replay"
              className="mt-5 w-full"
            >
              {replay.isPending ? (
                <RefreshCw size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}{" "}
              Run replay
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}

export function Compare({ id }: { id: number }) {
  const { data: source } = useGetExecution(id, {
    query: { queryKey: getGetExecutionQueryKey(id) },
  });
  const { data: executions = [] } = useListExecutions(
    source?.simulationId ?? 0,
    {
      query: {
        enabled: Boolean(source?.simulationId),
        queryKey: getListExecutionsQueryKey(source?.simulationId ?? 0),
      },
    },
  );
  const comparableExecutions = executions.filter(
    (execution: any) => execution.id !== id,
  );
  const compare = useCompareExecutions();
  const [otherId, setOtherId] = useState("");
  const [result, setResult] = useState<any>(null);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (otherId)
      compare.mutate(
        { id, data: { replayExecutionId: Number(otherId) } },
        { onSuccess: setResult },
      );
  };
  return (
    <>
      <PageHeading
        breadcrumbs={[
          { label: "Workspace" },
          { label: "Execution comparison" },
        ]}
        title="Compare executions"
        description="Inspect status, latency, failure type, response, and timeline changes between two runs."
      />
      <Panel>
        <PanelTitle
          icon={GitCompare}
          title="Select executions"
          meta={`source #${id}`}
        />
        <form
          onSubmit={submit}
          className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end"
        >
          <Field label="Compare with" className="flex-1">
            <select
              value={otherId}
              onChange={(e) => setOtherId(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm"
            >
              <option value="">Choose an execution</option>
              {comparableExecutions.map((execution: any) => (
                <option key={execution.id} value={execution.id}>
                  #{execution.id} · {execution.status} ·{" "}
                  {execution.actualLatencyMs}ms
                </option>
              ))}
            </select>
            {comparableExecutions.length === 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                No other executions available to compare.{" "}
                <Link
                  href={`/simulations/${source?.simulationId}`}
                  className="font-semibold text-primary"
                >
                  Open simulation
                </Link>{" "}
                to run another.
              </p>
            )}
          </Field>
          <Button type="submit" disabled={!otherId || compare.isPending}>
            {compare.isPending ? "Comparing…" : "Compare runs"}{" "}
            <GitCompare size={14} />
          </Button>
        </form>
      </Panel>
      {result && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Panel>
            <PanelTitle
              icon={GitCompare}
              title="Difference summary"
              meta="original → selected"
            />
            <div className="grid gap-3 p-5 sm:grid-cols-2">
              {[
                ["Status", result.differences.status ? "Changed" : "Same"],
                [
                  "Latency",
                  `${result.original.actualLatencyMs}ms → ${result.replay.actualLatencyMs}ms (${result.differences.latencyMs >= 0 ? "+" : ""}${result.differences.latencyMs}ms)`,
                ],
                [
                  "Failure type",
                  result.differences.failureType ? "Changed" : "Same",
                ],
                ["Response", result.differences.response ? "Changed" : "Same"],
                ["Timeline", result.differences.timeline ? "Changed" : "Same"],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-lg border border-border p-3"
                >
                  <div className="eyebrow text-muted-foreground">{label}</div>
                  <div className="mt-1 text-sm font-semibold">{value}</div>
                </div>
              ))}
            </div>
          </Panel>
          <Panel>
            <PanelTitle icon={History} title="Execution details" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div>
                <div className="eyebrow text-muted-foreground">Original</div>
                <div className="mt-2 text-sm">
                  #{result.original.id} · {result.original.status}
                </div>
                <CodeBlock
                  title="Response"
                  data={result.original.responseBody}
                />
              </div>
              <div>
                <div className="eyebrow text-muted-foreground">Selected</div>
                <div className="mt-2 text-sm">
                  #{result.replay.id} · {result.replay.status}
                </div>
                <CodeBlock title="Response" data={result.replay.responseBody} />
              </div>
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}
