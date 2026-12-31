import { useState } from "react";
import { AuthContextSelector } from "@/components/auth-context-selector";
import {
  Check,
  ChevronRight,
  Clock3,
  GitBranch,
  History,
  Play,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  getGetSimulationQueryKey,
  getListSimulationsQueryKey,
  useCreateRecoveryWorkflow,
  useGetSimulation,
  useListSimulations,
} from "@workspace/api-client-react";
import { Link } from "wouter";

import { failureOptions, formatDate, errorText } from "@/lib/workspace-format";
import {
  PageHeading,
  Button,
  Badge,
  Panel,
  PanelTitle,
  Field,
  Input,
  Toggle,
} from "@/components/workspace-ui";

export function Recovery() {
  const { data: simulationData } = useListSimulations({
    query: { queryKey: getListSimulationsQueryKey() },
  });
  const simulations = Array.isArray(simulationData) ? simulationData : [];
  const [simulationId, setSimulationId] = useState("");
  const [seed, setSeed] = useState("");
  const [attachCapturedAuthentication, setAttachCapturedAuthentication] =
    useState(false);
  const [authContextId, setAuthContextId] = useState("");
  const selectedSimulation = simulations.find(
    (simulation: any) => String(simulation.id) === simulationId,
  );
  const simulationNumber = Number(simulationId) || 0;
  const { data: simulationDetail } = useGetSimulation(simulationNumber, {
    query: {
      enabled: Boolean(simulationNumber),
      queryKey: getGetSimulationQueryKey(simulationNumber),
    },
  });
  const [steps, setSteps] = useState([
    { failureType: "http_503", attempts: "1", latencyMs: "0" },
  ]);
  const [result, setResult] = useState<any>(null);
  const workflow = useCreateRecoveryWorkflow();
  const addStep = () =>
    setSteps((current) => [
      ...current,
      { failureType: "none", attempts: "1", latencyMs: "0" },
    ]);
  const updateStep = (
    index: number,
    key: keyof (typeof steps)[number],
    value: string,
  ) =>
    setSteps((current) =>
      current.map((step, stepIndex) =>
        stepIndex === index ? { ...step, [key]: value } : step,
      ),
    );
  const requestPath = simulationDetail?.dashboardRequestPath?.trim();
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!simulationId) return;
    if (
      !requestPath ||
      !requestPath.startsWith("/") ||
      requestPath.startsWith("//") ||
      /[?#\\\\]/.test(requestPath)
    ) {
      setResult({
        error:
          "Set a valid Dashboard Request Path in the selected simulation before starting recovery.",
      });
      return;
    }
    if (attachCapturedAuthentication && !authContextId) {
      setResult({
        error:
          "Select a captured authentication context before starting recovery.",
      });
      return;
    }
    setResult(null);
    workflow.mutate(
      {
        id: Number(simulationId),
        data: {
          seed: seed ? Number(seed) : undefined,
          attachCapturedAuthentication,
          authSourceExecutionId: attachCapturedAuthentication
            ? Number(authContextId)
            : undefined,
          workflow: steps.map((step) => ({
            failureType: step.failureType as any,
            attempts: Number(step.attempts) || 1,
            latencyMs: Number(step.latencyMs) || 0,
          })),
        },
      },
      {
        onSuccess: setResult,
        onError: (error) =>
          setResult({
            error: errorText(error),
            executions: (error as any)?.data?.executions ?? [],
          }),
      },
    );
  };
  return (
    <>
      <PageHeading
        breadcrumbs={[{ label: "Workspace" }, { label: "Recovery" }]}
        title="Recovery workflows"
        description="Define sequential failure and recovery attempts, then inspect every execution produced by the workflow."
      />
      <form
        onSubmit={submit}
        className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]"
      >
        <Panel className="overflow-hidden">
          <PanelTitle
            icon={GitBranch}
            title="Workflow steps"
            meta="ordered execution"
          />
          <div className="space-y-5 p-5 md:p-6">
            <Field label="Simulation">
              <select
                data-testid="select-recovery-simulation"
                value={simulationId}
                onChange={(event) => {
                  setSimulationId(event.target.value);
                  setAuthContextId("");
                  setResult(null);
                }}
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm"
              >
                <option value="">
                  {simulations.length === 0
                    ? "No simulations yet"
                    : "Choose a simulation"}
                </option>
                {simulations.map((simulation: any) => (
                  <option key={simulation.id} value={simulation.id}>
                    {simulation.name}
                  </option>
                ))}
              </select>
            </Field>
            {simulations.length === 0 && (
              <p className="-mt-3 text-xs text-muted-foreground">
                Create a simulation before starting a recovery workflow.{" "}
                <Link
                  href="/simulations/new"
                  className="font-semibold text-primary"
                >
                  New simulation
                </Link>
                .
              </p>
            )}
            {selectedSimulation && (
              <div className="rounded-lg border border-border bg-secondary/20 p-4">
                <p className="text-xs font-semibold">Request configuration</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  Loaded from: {selectedSimulation.name}
                </p>
                <p className="mt-1 font-mono text-sm">
                  {selectedSimulation.method}{" "}
                  {selectedSimulation.dashboardRequestPath ||
                    "Request path not configured"}
                </p>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  Method, path, headers, query parameters, and body are
                  inherited from this simulation.
                </p>
                {!requestPath && (
                  <p role="alert" className="mt-2 text-xs text-destructive">
                    Edit this simulation to set a valid Dashboard Request Path.
                  </p>
                )}
              </div>
            )}
            <div className="rounded-lg border border-border p-4">
              <Toggle
                checked={attachCapturedAuthentication}
                onChange={(checked) => {
                  setAttachCapturedAuthentication(checked);
                  if (!checked) setAuthContextId("");
                }}
                label="Attach captured authentication"
                testId="toggle-recovery-attach-authentication"
              />
              {attachCapturedAuthentication && (
                <div className="mt-4">
                  <AuthContextSelector
                    id="recovery-auth-context"
                    selectedId={authContextId}
                    onChange={setAuthContextId}
                    enabled={attachCapturedAuthentication}
                  />
                </div>
              )}
            </div>
            {steps.map((step, index) => (
              <div
                key={index}
                className="group rounded-xl border border-border bg-background p-4 shadow-sm transition-colors hover:border-primary/30 md:p-5"
              >
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-6 items-center justify-center rounded-full bg-primary/10 font-mono text-[10px] font-semibold text-primary">
                      {index + 1}
                    </span>
                    <span className="eyebrow text-muted-foreground">
                      Attempt group {index + 1}
                    </span>
                  </div>
                  {steps.length > 1 && (
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        setSteps((current) =>
                          current.filter((_, stepIndex) => stepIndex !== index),
                        )
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Failure mode">
                    <select
                      value={step.failureType}
                      onChange={(event) =>
                        updateStep(index, "failureType", event.target.value)
                      }
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs"
                    >
                      {failureOptions.map(([value, label]) => (
                        <option value={value} key={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Attempts">
                    <Input
                      type="number"
                      min="1"
                      max="100"
                      value={step.attempts}
                      onChange={(event) =>
                        updateStep(index, "attempts", event.target.value)
                      }
                    />
                  </Field>
                  <Field label="Latency (ms)">
                    <Input
                      type="number"
                      min="0"
                      value={step.latencyMs}
                      onChange={(event) =>
                        updateStep(index, "latencyMs", event.target.value)
                      }
                    />
                  </Field>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={addStep}
              className="w-full border-dashed sm:w-auto"
            >
              <Plus size={14} /> Add step
            </Button>
          </div>
        </Panel>
        <div className="space-y-6">
          <Panel>
            <PanelTitle
              icon={SlidersHorizontal}
              title="Determinism"
              meta="optional"
            />
            <div className="p-5">
              <Field
                label="Custom seed"
                hint="blank generates a secure random seed"
              >
                <Input
                  type="number"
                  value={seed}
                  onChange={(event) => setSeed(event.target.value)}
                  placeholder="Generated automatically"
                />
              </Field>
              <Button
                type="submit"
                disabled={!simulationId || !requestPath || workflow.isPending}
                className="mt-5 w-full"
              >
                {workflow.isPending ? "Running…" : "Run recovery workflow"}{" "}
                <Play size={14} />
              </Button>
            </div>
          </Panel>
          {result && (
            <Panel className="min-w-0 overflow-hidden">
              <PanelTitle
                icon={History}
                title="Attempt history"
                meta={`${result.executions?.length ?? 0} ${(result.executions?.length ?? 0) === 1 ? "execution" : "executions"}`}
              />
              {result.error && (
                <p
                  role="alert"
                  className="border-b border-destructive/20 bg-destructive/5 px-4 py-3 text-xs text-destructive"
                >
                  {result.error}
                </p>
              )}
              {result.message && (
                <p
                  role="status"
                  className="border-b border-accent/30 bg-accent/10 px-4 py-3 text-xs text-accent-foreground"
                >
                  {result.message}
                </p>
              )}
              <div className="min-w-0 overflow-hidden divide-y divide-border">
                {result.executions?.map((execution: any) => (
                  <RecoveryExecutionRow
                    key={execution.id}
                    execution={execution}
                  />
                ))}
              </div>
              {!result.error && (
                <div className="border-t border-border p-4">
                  <Badge tone={result.recovered ? "good" : "bad"}>
                    {result.recovered
                      ? "recovered"
                      : result.authenticationFailure
                        ? "authentication failed"
                        : "not recovered"}
                  </Badge>
                </div>
              )}
            </Panel>
          )}
        </div>
      </form>
    </>
  );
}

function RecoveryExecutionRow({ execution }: { execution: any }) {
  const statusCode =
    typeof execution.simulatedStatus === "number"
      ? execution.simulatedStatus
      : Number(execution.simulatedStatus);
  const statusTone =
    Number.isFinite(statusCode) && statusCode >= 200 && statusCode < 300
      ? "success"
      : Number.isFinite(statusCode) && statusCode >= 400
        ? "failure"
        : execution.status === "timeout"
          ? "timeout"
          : execution.status === "success"
            ? "success"
            : "failure";
  const statusClasses =
    statusTone === "success"
      ? "border-[hsl(var(--chart-5)/.3)] bg-[hsl(var(--chart-5)/.1)] text-[hsl(var(--chart-5))]"
      : statusTone === "timeout"
        ? "border-accent/35 bg-accent/10 text-accent-foreground"
        : "border-destructive/30 bg-destructive/10 text-destructive";
  const statusTextClass =
    statusTone === "success"
      ? "text-[hsl(var(--chart-5))]"
      : statusTone === "timeout"
        ? "text-accent-foreground"
        : "text-destructive";
  const traceOutcome = execution.timeline?.find(
    (event: any) =>
      event.label === "Upstream not called" ||
      event.label === "Upstream request failed" ||
      event.label?.startsWith("Upstream responded with HTTP "),
  )?.label;
  const failureWasInjected = execution.timeline?.some(
    (event: any) => event.label === "Failure injected",
  );
  const traceSummary =
    traceOutcome === "Upstream not called"
      ? failureWasInjected
        ? "Injected failure before upstream execution"
        : "Upstream not called (forwarding disabled)"
      : traceOutcome === "Upstream request failed"
        ? "Upstream completion uncertain — inspect the trace before retrying"
        : traceOutcome;
  return (
    <Link
      href={`/executions/${execution.id}`}
      data-testid={`link-execution-${execution.id}`}
      className="group flex w-full min-w-0 items-center gap-4 overflow-hidden px-5 py-4 hover:bg-secondary/45"
    >
      <span
        className={`flex size-7 shrink-0 items-center justify-center rounded-lg border ${statusClasses}`}
      >
        {statusTone === "success" ? (
          <Check size={14} />
        ) : statusTone === "timeout" ? (
          <Clock3 size={14} />
        ) : (
          <X size={14} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="mono-data shrink-0 text-[11px] font-semibold">
            {execution.method}
          </span>
          <span
            title={execution.url}
            className="min-w-0 truncate font-mono text-xs text-muted-foreground"
          >
            {execution.url}
          </span>
        </span>
        <span className="mt-1 block text-[11px] text-muted-foreground">
          {formatDate(execution.createdAt)}{" "}
          <span className="mx-1 text-border">/</span>{" "}
          {execution.failureType === "none"
            ? "pass-through"
            : execution.failureType.replaceAll("_", " ")}{" "}
          <span className="mx-1 text-border">/</span>{" "}
          <span className="font-semibold text-foreground/70">
            {execution.source === "external" ? "external app" : "dashboard run"}
          </span>
        </span>
        {traceSummary && (
          <span className="mt-1 block text-[11px] text-muted-foreground">
            {traceSummary}
          </span>
        )}
      </span>
      <span className="ml-auto shrink-0 border-l border-border bg-card py-1 pl-3 text-right">
        <span
          className={`mono-data block text-xs font-semibold ${statusTextClass}`}
        >
          {execution.simulatedStatus ?? "—"}
        </span>
        <span className="mono-data text-[10px] text-muted-foreground">
          {execution.actualLatencyMs}ms
        </span>
      </span>
      <ChevronRight
        size={15}
        className="shrink-0 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
      />
    </Link>
  );
}
