import { SimulationRecipes } from "@/components/simulation-recipes";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { FormState } from "@/simulation-form-types";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  GitBranch,
  Globe2,
  Radar,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import {
  getGetSimulationQueryKey,
  getListSimulationsQueryKey,
  useCreateSimulation,
  useGetSimulation,
  useUpdateSimulation,
} from "@workspace/api-client-react";
import { Link, useLocation, useParams } from "wouter";

import { failureOptions, errorText } from "@/lib/workspace-format";
import {
  PageHeading,
  Button,
  Panel,
  PanelTitle,
  LoadingBlocks,
  Field,
  Input,
  Textarea,
  Toggle,
} from "@/components/workspace-ui";

type KV = Record<string, string>;

const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const initialForm: FormState = {
  name: "",
  description: "",
  targetUrl: "",
  dashboardRequestPath: "",
  method: "GET",
  headers: "{}",
  queryParams: "{}",
  requestBody: "",
  failureType: "http_503",
  statusCode: "503",
  responseBody:
    '{\n  "error": "service_unavailable",\n  "message": "upstream dependency failed"\n}',
  latencyMs: "0",
  timeoutMs: "30000",
  probability: "100",
  conditionMethod: "",
  conditionPath: "",
  conditionHeaders: "{}",
  conditionQueryParams: "{}",
  conditionBodyContains: "",
  forwardRequest: false,
  forwardTimeoutMs: "10000",
  preserveHeaders: true,
  allowedOrigins: "",
  enabled: true,
};

function parseJsonMap(value: string): KV {
  const parsed = JSON.parse(value || "{}");
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.values(parsed).some((value) => typeof value !== "string")
  )
    throw new Error("Expected a JSON object");
  return parsed as KV;
}
function toForm(simulation: any): FormState {
  return {
    name: simulation.name ?? "",
    description: simulation.description ?? "",
    targetUrl: simulation.targetUrl ?? "",
    dashboardRequestPath: simulation.dashboardRequestPath ?? "",
    method: simulation.method ?? "GET",
    headers: JSON.stringify(simulation.headers ?? {}, null, 2),
    queryParams: JSON.stringify(simulation.queryParams ?? {}, null, 2),
    requestBody: simulation.requestBody ?? "",
    failureType: simulation.failureType ?? "none",
    statusCode: String(simulation.statusCode ?? ""),
    responseBody: simulation.responseBody ?? "",
    latencyMs: String(simulation.latencyMs ?? 0),
    timeoutMs: String(simulation.timeoutMs ?? 30000),
    probability: String(simulation.probability ?? 100),
    conditionMethod: simulation.conditions?.method ?? "",
    conditionPath: simulation.conditions?.path ?? "",
    conditionHeaders: JSON.stringify(
      simulation.conditions?.headers ?? {},
      null,
      2,
    ),
    conditionQueryParams: JSON.stringify(
      simulation.conditions?.queryParams ?? {},
      null,
      2,
    ),
    conditionBodyContains: simulation.conditions?.bodyContains ?? "",
    forwardRequest: Boolean(simulation.forwardRequest),
    forwardTimeoutMs: String(simulation.forwardTimeoutMs ?? 10000),
    preserveHeaders: simulation.preserveHeaders !== false,
    allowedOrigins: (simulation.allowedOrigins ?? []).join("\n"),
    enabled: simulation.enabled !== false,
  };
}

function SimulationForm({ id, existing }: { id?: number; existing?: any }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(
    existing ? toForm(existing) : initialForm,
  );
  const [error, setError] = useState("");
  const [, setLocation] = useLocation();
  const create = useCreateSimulation();
  const update = useUpdateSimulation();
  const isPending = create.isPending || update.isPending;

  const set = (key: keyof FormState, value: string | boolean) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    let target: URL;
    try {
      target = new URL(form.targetUrl.trim());
      if (!["http:", "https:"].includes(target.protocol)) throw new Error();
    } catch {
      setError("Enter a valid HTTP or HTTPS target URL.");
      return;
    }
    if (!form.name.trim()) {
      setError("A simulation name is required.");
      return;
    }
    const dashboardRequestPath = form.dashboardRequestPath.trim();
    if (
      dashboardRequestPath &&
      (!dashboardRequestPath.startsWith("/") ||
        dashboardRequestPath.startsWith("//") ||
        /[?#\\\\]/.test(dashboardRequestPath))
    ) {
      setError(
        "Dashboard Request Path must be a relative API path beginning with / and must not include a query string or full URL.",
      );
      return;
    }
    const probability = Number(form.probability);
    const latencyMs = Number(form.latencyMs);
    const timeoutMs = Number(form.timeoutMs);
    if (!Number.isFinite(probability) || probability < 0 || probability > 100) {
      setError("Probability must be between 0 and 100.");
      return;
    }
    if (
      [latencyMs, timeoutMs, Number(form.forwardTimeoutMs)].some(
        (ms) => !Number.isInteger(ms) || ms < 0 || ms > 30000,
      )
    ) {
      setError(
        "Use whole milliseconds between 0 and 30,000 for delays and timeouts.",
      );
      return;
    }
    let headers: KV;
    let queryParams: KV;
    let conditionHeaders: KV;
    let conditionQueryParams: KV;
    try {
      headers = parseJsonMap(form.headers);
      queryParams = parseJsonMap(form.queryParams);
      conditionHeaders = parseJsonMap(form.conditionHeaders);
      conditionQueryParams = parseJsonMap(form.conditionQueryParams);
      if (form.requestBody.trim()) JSON.parse(form.requestBody);
      if (form.responseBody.trim() && form.failureType !== "malformed_json")
        JSON.parse(form.responseBody);
    } catch {
      setError(
        "Use JSON objects with string values for headers and query parameters. Check the request and response JSON.",
      );
      return;
    }
    const allowedOrigins = form.allowedOrigins
      .split(/[\n,]/)
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (
      allowedOrigins.some(
        (origin) => !/^https?:\/\/[^\s/]+(?::\d+)?$/.test(origin),
      )
    ) {
      setError(
        "Allowed origins must be full origins such as https://app.example.com, one per line.",
      );
      return;
    }
    const payload = {
      name: form.name.trim(),
      description: form.description,
      targetUrl: target.toString(),
      dashboardRequestPath: dashboardRequestPath || undefined,
      method: form.method,
      headers,
      queryParams,
      requestBody: form.requestBody,
      conditions: {
        method: form.conditionMethod || undefined,
        path: form.conditionPath || undefined,
        headers: conditionHeaders,
        queryParams: conditionQueryParams,
        bodyContains: form.conditionBodyContains || undefined,
      },
      failureType: form.failureType,
      statusCode: form.statusCode ? Number(form.statusCode) : undefined,
      responseBody: form.responseBody,
      latencyMs,
      timeoutMs,
      probability,
      forwardRequest: form.forwardRequest,
      forwardTimeoutMs: Number(form.forwardTimeoutMs) || 0,
      preserveHeaders: form.preserveHeaders,
      allowedOrigins,
      enabled: form.enabled,
    };
    const done = (sim: any) => {
      queryClient.invalidateQueries({ queryKey: getListSimulationsQueryKey() });
      if (sim?.id) {
        queryClient.invalidateQueries({
          queryKey: getGetSimulationQueryKey(sim.id),
        });
        setLocation(`/simulations/${sim.id}`);
      }
    };
    if (id)
      update.mutate(
        { id, data: payload as any },
        { onSuccess: done, onError: (e) => setError(errorText(e)) },
      );
    else
      create.mutate(
        { data: payload as any },
        { onSuccess: done, onError: (e) => setError(errorText(e)) },
      );
  };
  return (
    <>
      {!existing && !id && (
        <SimulationRecipes
          onSelect={(patch) =>
            setForm((prev) => ({
              ...prev,
              latencyMs: "0",
              timeoutMs: "30000",
              responseBody: "",
              forwardRequest: false,
              ...patch,
            }))
          }
        />
      )}
      <form onSubmit={submit} className="space-y-6">
        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
            <AlertTriangle size={14} /> {error}
          </div>
        )}
        <Panel>
          <PanelTitle
            icon={Settings2}
            title="Basic information"
            meta="identity & target"
          />
          <div className="grid gap-5 p-5 md:grid-cols-2">
            <Field label="Simulation name">
              <Input
                data-testid="input-simulation-name"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Checkout API / upstream outage"
              />
            </Field>
            <Field
              label="Target URL"
              hint="Backend base URL; request paths are added per call"
            >
              <Input
                data-testid="input-target-url"
                value={form.targetUrl}
                onChange={(e) => set("targetUrl", e.target.value)}
                placeholder="https://api.example.com"
              />
            </Field>
            <Field label="Description" className="md:col-span-2">
              <Textarea
                data-testid="input-simulation-description"
                rows={2}
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
                placeholder="What production behavior does this scenario reproduce?"
                className="font-sans"
              />
            </Field>
          </div>
        </Panel>
        <Panel>
          <PanelTitle
            icon={Globe2}
            title="Request configuration"
            meta="YOUR APPLICATION → FAULTLINE"
          />
          <p className="px-5 pt-4 text-xs text-muted-foreground">
            Configure the request sent to Faultline&apos;s simulator endpoint.
          </p>
          <div className="grid gap-5 p-5 md:grid-cols-2">
            <Field
              label="Dashboard Request Path"
              hint="used by Dashboard Run now"
            >
              <Input
                data-testid="input-dashboard-request-path"
                value={form.dashboardRequestPath}
                onChange={(e) => set("dashboardRequestPath", e.target.value)}
                placeholder="/api/task/send/alltask"
              />
              <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                Used by Dashboard Run now. Browser-originated application
                requests automatically supply their own API paths through the
                FaultLine proxy.
              </p>
            </Field>
            <Field label="Incoming method" hint="request sent to Faultline">
              <select
                data-testid="select-method"
                value={form.method}
                onChange={(e) => set("method", e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
              >
                {methods.map((method) => (
                  <option key={method}>{method}</option>
                ))}
              </select>
            </Field>
            <Field label="Request body" hint="Body sent to the simulator.">
              <Textarea
                data-testid="input-request-body"
                rows={5}
                value={form.requestBody}
                onChange={(e) => set("requestBody", e.target.value)}
                placeholder={'{\n  "cartId": "cart_123"\n}'}
              />
            </Field>
            <Field label="Headers" hint="JSON object">
              <Textarea
                data-testid="input-request-headers"
                rows={5}
                value={form.headers}
                onChange={(e) => set("headers", e.target.value)}
              />
            </Field>
            <Field label="Query parameters" hint="JSON object">
              <Textarea
                data-testid="input-query-params"
                rows={5}
                value={form.queryParams}
                onChange={(e) => set("queryParams", e.target.value)}
              />
            </Field>
          </div>
        </Panel>
        <Panel>
          <PanelTitle
            icon={Radar}
            title="Conditional matching"
            meta="only inject when matched"
          />
          <p className="px-5 pt-4 text-xs text-muted-foreground">
            Leave fields empty to match every request. Header and query rules
            use exact key/value matches.
          </p>
          <div className="grid gap-5 p-5 md:grid-cols-2">
            <Field label="Match method">
              <select
                value={form.conditionMethod}
                onChange={(e) => set("conditionMethod", e.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="">Any method</option>
                {methods.map((method) => (
                  <option key={method}>{method}</option>
                ))}
              </select>
            </Field>
            <Field label="Match path" hint="Exact path, for example /checkout">
              <Input
                value={form.conditionPath}
                onChange={(e) => set("conditionPath", e.target.value)}
                placeholder="/api/orders"
              />
            </Field>
            <Field label="Match headers" hint="JSON object">
              <textarea
                value={form.conditionHeaders}
                onChange={(e) => set("conditionHeaders", e.target.value)}
                className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
              />
            </Field>
            <Field label="Match query parameters" hint="JSON object">
              <textarea
                value={form.conditionQueryParams}
                onChange={(e) => set("conditionQueryParams", e.target.value)}
                className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
              />
            </Field>
            <Field label="Body contains" hint="Optional substring">
              <Input
                value={form.conditionBodyContains}
                onChange={(e) => set("conditionBodyContains", e.target.value)}
                placeholder="payment_intent"
              />
            </Field>
          </div>
        </Panel>
        <Panel>
          <PanelTitle
            icon={ShieldAlert}
            title="Failure injection"
            meta="FAULTLINE → TARGET"
          />
          <p className="px-5 pt-4 text-xs text-muted-foreground">
            Choose what Faultline injects before or while forwarding to the
            upstream target.
          </p>
          <div className="grid gap-5 p-5 md:grid-cols-2 lg:grid-cols-4">
            <Field label="Failure mode" className="lg:col-span-2">
              <select
                data-testid="select-failure-type"
                value={form.failureType}
                onChange={(e) => {
                  const value = e.target.value;
                  const status = value.startsWith("http_")
                    ? value.slice(5)
                    : "";
                  setForm((prev) => ({
                    ...prev,
                    failureType: value,
                    statusCode: status,
                  }));
                }}
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
              >
                {failureOptions.map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Probability" hint="0–100%">
              <div className="relative">
                <Input
                  data-testid="input-probability"
                  type="number"
                  min="0"
                  max="100"
                  value={form.probability}
                  onChange={(e) => set("probability", e.target.value)}
                />
                <span className="absolute right-3 top-2.5 font-mono text-xs text-muted-foreground">
                  %
                </span>
              </div>
            </Field>
            {form.failureType.startsWith("http_") && (
              <Field label="Status code" hint="selected automatically">
                <Input
                  data-testid="input-status-code"
                  type="number"
                  value={form.statusCode}
                  readOnly
                />
              </Field>
            )}
            {form.failureType === "latency" && (
              <Field label="Added latency" hint="milliseconds">
                <Input
                  data-testid="input-latency-ms"
                  type="number"
                  min="0"
                  value={form.latencyMs}
                  onChange={(e) => set("latencyMs", e.target.value)}
                />
              </Field>
            )}
            {form.failureType === "timeout" && (
              <Field label="Timeout threshold" hint="milliseconds">
                <Input
                  data-testid="input-timeout-ms"
                  type="number"
                  min="0"
                  value={form.timeoutMs}
                  onChange={(e) => set("timeoutMs", e.target.value)}
                />
              </Field>
            )}
            {form.failureType === "malformed_json" && (
              <Field
                label="Injected response body"
                hint="Body returned when the failure is injected."
                className="md:col-span-2 lg:col-span-4"
              >
                <Textarea
                  data-testid="input-response-body"
                  rows={6}
                  value={form.responseBody}
                  onChange={(e) => set("responseBody", e.target.value)}
                />
              </Field>
            )}
            {form.failureType === "duplicate_response" && (
              <Field
                label="Duplicate-response configuration"
                hint="Response returned more than once."
                className="md:col-span-2 lg:col-span-4"
              >
                <Textarea
                  data-testid="input-response-body"
                  rows={6}
                  value={form.responseBody}
                  onChange={(e) => set("responseBody", e.target.value)}
                />
              </Field>
            )}
            {form.failureType === "connection_failure" && (
              <p className="md:col-span-2 lg:col-span-4 text-xs text-muted-foreground">
                This produces a network-level failure with no HTTP response.
              </p>
            )}
          </div>
        </Panel>
        <Panel>
          <PanelTitle
            icon={GitBranch}
            title="Forwarding & lifecycle"
            meta="runtime behavior"
          />
          <div className="grid gap-5 p-5 md:grid-cols-2">
            <div className="space-y-5">
              <Toggle
                checked={form.forwardRequest}
                onChange={(v) => set("forwardRequest", v)}
                label="Forward request to target after decision"
                testId="toggle-forward-request"
              />
              <div className={!form.forwardRequest ? "opacity-50" : ""}>
                <Toggle
                  checked={form.preserveHeaders}
                  onChange={(v) => set("preserveHeaders", v)}
                  label="Preserve upstream response headers"
                  testId="toggle-preserve-headers"
                />
                <p className="ml-12 mt-1 text-[11px] text-muted-foreground">
                  Copy upstream response headers to the simulator response where
                  safe.
                </p>
              </div>
              <Toggle
                checked={form.enabled}
                onChange={(v) => set("enabled", v)}
                label="Scenario enabled"
                testId="toggle-simulation-enabled"
              />
            </div>
            <Field label="Forward timeout" hint="milliseconds">
              <Input
                data-testid="input-forward-timeout"
                type="number"
                min="0"
                disabled={!form.forwardRequest}
                value={form.forwardTimeoutMs}
                onChange={(e) => set("forwardTimeoutMs", e.target.value)}
              />
            </Field>
            <Field
              label="Allowed browser origins"
              hint="one per line or *"
              className="md:col-span-2"
            >
              <Textarea
                data-testid="input-allowed-origins"
                rows={3}
                value={form.allowedOrigins}
                onChange={(e) => set("allowedOrigins", e.target.value)}
                placeholder={"http://localhost:5173\nhttps://app.example.com"}
              />
              <p className="mt-2 text-[11px] text-muted-foreground">
                Register the exact frontend origins that may call this proxy.
                Use <code>*</code> only for non-credentialed requests.
              </p>
            </Field>
          </div>
        </Panel>
        <div className="flex flex-col-reverse justify-between gap-3 sm:flex-row sm:items-center">
          <Link
            href={id ? `/simulations/${id}` : "/simulations"}
            data-testid="link-cancel-form"
            className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold text-muted-foreground shadow-sm hover:bg-secondary hover:text-foreground"
          >
            <ArrowLeft size={14} /> Cancel
          </Link>
          <Button
            type="submit"
            disabled={isPending}
            data-testid="button-submit-simulation"
          >
            {isPending ? (
              <RefreshCw size={14} className="animate-spin" />
            ) : (
              <Check size={14} />
            )}
            {isPending ? "Saving…" : id ? "Save changes" : "Create simulation"}
          </Button>
        </div>
      </form>
    </>
  );
}

export function SimulationEditor({ edit = false }: { edit?: boolean }) {
  const params = useParams<{ id?: string }>();
  const duplicateParams = new URLSearchParams(window.location.search);
  const duplicateRequested = !edit && duplicateParams.has("duplicate");
  const duplicateValue = duplicateRequested
    ? duplicateParams.get("duplicate")
    : null;
  const duplicateId = duplicateValue ? Number(duplicateValue) : undefined;
  const id = params.id ? Number(params.id) : undefined;
  const validDuplicateId =
    duplicateId !== undefined &&
    Number.isInteger(duplicateId) &&
    duplicateId > 0;
  const sourceId = edit ? id : validDuplicateId ? duplicateId : undefined;
  const { data, isLoading, isError } = useGetSimulation(sourceId ?? 0, {
    query: {
      enabled: Boolean(sourceId),
      queryKey: getGetSimulationQueryKey(sourceId ?? 0),
    },
  });
  if (sourceId && isLoading) return <LoadingBlocks />;
  if (edit && (!data?.canManage || isError))
    return (
      <Panel className="p-6">
        <p role="alert">
          This simulation is unavailable or you do not have permission to edit
          it.
        </p>
        <Link href="/simulations" className="text-primary text-sm">
          Back to simulations
        </Link>
      </Panel>
    );
  const duplicate = Boolean(!edit && sourceId && data && !isError);
  const duplicateFailed =
    duplicateRequested && (!validDuplicateId || isError || !data);
  return (
    <>
      <PageHeading
        breadcrumbs={[
          { label: "Workspace" },
          { label: "Simulations", href: "/simulations" },
          {
            label: edit
              ? "Edit simulation"
              : duplicateRequested
                ? "Duplicate simulation"
                : "New simulation",
          },
        ]}
        title={
          edit
            ? "Edit simulation"
            : duplicateRequested
              ? "Duplicate simulation"
              : "New simulation"
        }
        description={
          edit
            ? "Tune the decision logic without losing the execution history."
            : duplicate
              ? "Start with this configuration, then adjust the scenario before creating a new simulation."
              : "Define a deterministic request path, then decide exactly how it should fail."
        }
      />
      {duplicateFailed && (
        <div
          role="status"
          className="mb-5 rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground"
        >
          The source simulation could not be loaded. Start with a blank form
          instead.
        </div>
      )}
      <SimulationForm
        key={String(edit) + "-" + sourceId}
        id={edit ? id : undefined}
        existing={
          duplicate && data
            ? {
                ...data,
                name: `${data.name} (copy)`,
                requestCount: 0,
                failedCount: 0,
                successCount: 0,
              }
            : edit
              ? data
              : undefined
        }
      />
    </>
  );
}
