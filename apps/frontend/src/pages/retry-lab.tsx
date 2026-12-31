import { apiUrl } from "@/lib/api-url";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Download,
  FlaskConical,
  History,
  Play,
  Plus,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import {
  createTrial,
  getTrial,
  listTrials,
  finishTrial,
  type TrialPlan,
  type TrialReport,
  type TrialPlanStatusesItem,
} from "@workspace/api-client-react";

const presets: Record<string, TrialPlan> = {
  "Short outage": {
    statuses: [503, 503, 200],
    maxAttempts: 3,
    minGapMs: 250,
    deadlineMs: 3000,
  },
  "Rate limit": {
    statuses: [429, 200],
    maxAttempts: 2,
    minGapMs: 1000,
    deadlineMs: 4000,
  },
  "Gateway errors": {
    statuses: [502, 504, 502, 200],
    maxAttempts: 4,
    minGapMs: 500,
    deadlineMs: 5000,
  },
};
const failures = [429, 500, 502, 503, 504] as const;
const fields = [
  ["maxAttempts", "Attempt limit", 1, 25],
  ["minGapMs", "Minimum gap (ms)", 0, 30000],
  ["deadlineMs", "Deadline (ms)", 1, 300000],
] as const;
const secondary =
  "inline-flex gap-2 items-center justify-center bg-card border rounded-lg px-3 py-2 text-xs font-semibold hover:bg-secondary";
const input =
  "mt-2 w-full border rounded-lg p-2.5 bg-background text-sm mono-data";
function statusStyle(code: number) {
  return code === 200
    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
    : "bg-sidebar-accent text-sidebar-accent-foreground";
}
function sequence(plan: TrialPlan) {
  return plan.statuses.join(" → ");
}
function trialUrl(id: string) {
  return apiUrl("trials/" + id + "/attempt");
}

function exportReport(trial: TrialReport) {
  const file = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          {
            version: 1,
            plan: trial.plan,
            verdict: trial.verdict,
            checks: trial.checks,
            attempts: trial.attempts,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
  );
  const link = document.createElement("a");
  link.href = file;
  link.download = "faultline-" + trial.id.slice(0, 8) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(file), 1000);
}
function readPlan(text: string): TrialPlan {
  const { version, plan } = JSON.parse(text);
  if (
    version !== 1 ||
    !Array.isArray(plan?.statuses) ||
    plan.statuses.length < 2 ||
    plan.statuses.length > 10 ||
    plan.statuses.at(-1) !== 200 ||
    !plan.statuses
      .slice(0, -1)
      .every((code: (typeof failures)[number]) => failures.includes(code)) ||
    !fields.every(
      ([key, , min, max]) =>
        Number.isInteger(plan[key]) && plan[key] >= min && plan[key] <= max,
    )
  )
    throw new Error("Choose a valid FaultLine v1 retry report.");
  const { statuses, maxAttempts, minGapMs, deadlineMs } = plan;
  return { statuses, maxAttempts, minGapMs, deadlineMs };
}

function Builder({
  plan,
  setPlan,
  start,
  busy,
}: {
  plan: TrialPlan;
  setPlan: (p: TrialPlan) => void;
  start: () => void;
  busy: boolean;
}) {
  const update = (statuses: TrialPlanStatusesItem[]) =>
    setPlan({ ...plan, statuses });
  return (
    <form
      className="surface-panel p-5 sm:p-6 space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        start();
      }}
    >
      <div>
        <h2 className="text-base font-bold">Response sequence</h2>
        <p className="text-xs leading-relaxed text-muted-foreground mt-1">
          Each POST advances one step. Success repeats until you finish the
          trial.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {Object.entries(presets).map(([name, p]) => (
          <button
            type="button"
            className={secondary}
            key={name}
            onClick={() => setPlan(p)}
          >
            {name}
          </button>
        ))}
      </div>
      <ol className="grid gap-2">
        {plan.statuses.map((status, i) => (
          <li key={i} className="flex gap-3 items-center p-3 border rounded-lg">
            <span className="mono-data text-xs text-muted-foreground">
              {String(i + 1).padStart(2, "0")}
            </span>
            {status === 200 ? (
              <span
                className={
                  "text-sm font-semibold px-3 py-1 rounded " +
                  statusStyle(status)
                }
              >
                200 · OK
              </span>
            ) : (
              <select
                aria-label={"Response " + (i + 1)}
                className={
                  "rounded py-1 px-2 text-sm font-semibold " +
                  statusStyle(status)
                }
                value={status}
                onChange={(e) =>
                  update(
                    plan.statuses.map((s, j) =>
                      i === j
                        ? (Number(e.target.value) as TrialPlanStatusesItem)
                        : s,
                    ),
                  )
                }
              >
                {failures.map((n, j) => (
                  <option key={n} value={n}>
                    {n} ·{" "}
                    {
                      [
                        "Rate limit",
                        "Server error",
                        "Bad gateway",
                        "Unavailable",
                        "Gateway timeout",
                      ][j]
                    }
                  </option>
                ))}
              </select>
            )}
            {status !== 200 && (
              <button
                type="button"
                className="ml-auto"
                aria-label={"Remove step " + (i + 1)}
                onClick={() => update(plan.statuses.filter((_, j) => i !== j))}
                disabled={plan.statuses.length === 2}
              >
                <X size={15} />
              </button>
            )}
          </li>
        ))}
      </ol>
      <button
        className={secondary}
        type="button"
        disabled={plan.statuses.length >= 10}
        onClick={() => update([...plan.statuses.slice(0, -1), 503, 200])}
      >
        <Plus size={14} />
        Add failure
      </button>
      <div className="border-t pt-5">
        <h2 className="text-base font-bold">Retry assertions</h2>
        <div className="grid gap-3 sm:grid-cols-3 mt-4">
          {fields.map(([key, label, min, max]) => (
            <label key={key} className="text-xs font-semibold">
              {label}
              <input
                type="number"
                required
                min={min}
                max={max}
                value={Number.isNaN(plan[key]) ? "" : plan[key]}
                onChange={(e) =>
                  setPlan({ ...plan, [key]: e.currentTarget.valueAsNumber })
                }
                className={input}
              />
            </label>
          ))}
        </div>
      </div>
      {(plan.maxAttempts < plan.statuses.length ||
        plan.minGapMs * (plan.statuses.length - 1) > plan.deadlineMs) && (
        <p className="hazard-strip text-sm p-3">
          This sequence cannot pass with those limits. You can still run it as a
          negative test.
        </p>
      )}
      <button disabled={busy} className="fl-action" data-testid="start-trial">
        <FlaskConical size={16} />
        Start trial
      </button>
    </form>
  );
}

function Evidence({ trial }: { trial: TrialReport }) {
  return (
    <div className="space-y-5 min-w-0">
      <section className="surface-panel overflow-hidden">
        <header className="flex gap-3 justify-between items-center p-5">
          <h2 className="font-bold">Request timeline</h2>
          <span
            className={
              "mono-data text-xs uppercase px-2 py-1 rounded " +
              (trial.verdict === "running"
                ? "bg-accent/10 text-accent-foreground"
                : trial.verdict === "passed"
                  ? statusStyle(200)
                  : "bg-destructive/10 text-destructive")
            }
            role="status"
            data-testid="trial-verdict"
          >
            {trial.verdict}
          </span>
        </header>
        <div className="px-5 pb-4 text-xs text-muted-foreground">
          Planned · {sequence(trial.plan)}
        </div>
        <div className="overflow-auto max-h-72">
          <table className="text-left w-full text-xs mono-data">
            <thead className="bg-secondary">
              <tr>
                {["Try", "HTTP", "Gap", "Elapsed"].map((t) => (
                  <th key={t} className="px-4 py-3">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trial.attempts.map(({ status, gapMs, elapsedMs }, i) => (
                <tr key={i} className="border-t">
                  <td className="p-4">{i + 1}</td>
                  <td>
                    <span
                      className={
                        "mx-3 px-2 py-1 rounded " + statusStyle(status)
                      }
                    >
                      {status}
                    </span>
                  </td>
                  <td className="p-4">
                    {gapMs === null ? "—" : gapMs + " ms"}
                  </td>
                  <td className="p-4">{elapsedMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!trial.attempts.length && (
          <p className="px-5 py-8 text-sm text-muted-foreground">
            {trial.verdict === "running"
              ? "Waiting for your first request…"
              : "No requests received."}
          </p>
        )}
      </section>
      <section className="surface-panel p-5">
        <h2 className="font-bold mb-3">Assertions</h2>
        {trial.checks.map((c) => (
          <div
            key={c.label}
            className="flex items-center gap-2 text-xs py-3 border-t"
          >
            <span
              className={
                "font-bold w-14 capitalize " +
                (c.result === "fail"
                  ? "text-destructive"
                  : c.result === "pass"
                    ? "text-emerald-600"
                    : "text-muted-foreground")
              }
            >
              {c.result}
            </span>
            <span className="flex-1">{c.label}</span>
            <span className="mono-data">{c.observed}</span>
          </div>
        ))}
        <p className="text-muted-foreground text-xs leading-relaxed mt-2">
          Gaps include network time. The deadline starts on the first request.
          Finish the trial after your client stops retrying.
        </p>
      </section>
    </div>
  );
}

export function RetryLab() {
  const cache = useQueryClient();
  const [plan, setPlan] = useState(presets["Short outage"]);
  const [id, select] = useState("");
  const secret = useRef<{ id: string; key: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [notice, message] = useState("");
  const [busy, setBusy] = useState(false);
  const history = useQuery({
    queryKey: ["trials"],
    queryFn: () => listTrials(),
    refetchInterval: 15000,
  });
  const current = useQuery({
    queryKey: ["trial", id],
    queryFn: () => getTrial(id),
    enabled: !!id,
    refetchInterval: (q) =>
      q.state.data?.verdict === "running" ? 2000 : false,
  });
  const trial = current.data;
  const key = secret.current?.id === id ? secret.current.key : undefined;
  useEffect(() => {
    message("");
  }, [id]);
  async function work(action: () => Promise<void>) {
    message("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      message(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  function refresh(data: TrialReport) {
    cache.setQueryData(["trial", data.id], data);
    void cache.invalidateQueries({ queryKey: ["trials"] });
  }
  async function start() {
    const result = await createTrial(plan);
    secret.current = { id: result.trial.id, key: result.key };
    refresh(result.trial);
    select(result.trial.id);
  }
  async function send() {
    if (!key) return;
    const response = await fetch(trialUrl(id), {
      method: "POST",
      headers: { "X-Faultline-Trial": key },
      credentials: "omit",
      redirect: "error",
    });
    await current.refetch();
    if (!response.headers.get("X-Faultline-Attempt"))
      throw new Error(
        "The attempt was not accepted. Check expiry and rate limits.",
      );
  }
  function copy(text: string) {
    void work(async () => {
      await navigator.clipboard.writeText(text);
      message("Copied to clipboard.");
    });
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="text-3xl tracking-tight font-extrabold">Retry Lab</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Test real retry traffic with isolated HTTP responses. No requests
            reach your upstream.
          </p>
        </div>
        <input
          ref={file}
          hidden
          type="file"
          accept=".json"
          onChange={(e) => {
            const selected = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (selected)
              void work(async () => {
                if (selected.size > 65536)
                  throw new Error("File exceeds 64 KB");
                setPlan(readPlan(await selected.text()));
                select("");
              });
          }}
        />
        <button
          className={secondary}
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          <Upload size={14} />
          Import plan
        </button>
      </div>
      {notice && (
        <p role="status" className="status-strip p-4 text-sm">
          {notice}
        </p>
      )}
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] items-start gap-5">
        <div className="space-y-5 min-w-0 max-lg:contents">
          {trial && (
            <section className="surface-panel p-5 space-y-4 max-lg:order-first">
              <div className="flex justify-between items-center">
                <h2 className="font-bold">
                  Trial{" "}
                  <span className="mono-data text-xs">#{id.slice(0, 8)}</span>
                </h2>
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => {
                    setPlan(trial.plan);
                    select("");
                  }}
                >
                  <RotateCcw size={14} />
                  Use plan
                </button>
              </div>
              {trial.verdict === "running" && (
                <>
                  <p className="text-xs text-muted-foreground">
                    Expires at {new Date(trial.expiresAt).toLocaleTimeString()}{" "}
                    · 25 requests maximum
                  </p>
                  <code className="block code-surface rounded-lg p-3 text-xs break-all">
                    POST {trialUrl(id)}
                  </code>
                  {key ? (
                    <>
                      <div className="flex gap-2 flex-wrap">
                        <button
                          className={secondary}
                          onClick={() => copy(trialUrl(id))}
                        >
                          <Copy size={14} />
                          URL
                        </button>
                        <button className={secondary} onClick={() => copy(key)}>
                          <Copy size={14} />
                          Trial key
                        </button>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        Send the key in <code>X-Faultline-Trial</code> from your
                        test client. Save it now. Leaving this page or starting
                        another trial clears it.
                      </p>
                      <button
                        data-testid="send-attempt"
                        className={secondary}
                        disabled={busy}
                        onClick={() => work(send)}
                      >
                        <Play size={14} />
                        Send one request
                      </button>
                    </>
                  ) : (
                    <p className="text-sm">
                      The key is no longer displayed. Continue from your client
                      or start a fresh trial.
                    </p>
                  )}
                  <button
                    className="fl-action w-full"
                    disabled={busy}
                    data-testid="finish-trial"
                    onClick={() =>
                      work(async () => {
                        const final = await finishTrial(id);
                        await cache.cancelQueries({ queryKey: ["trial", id] });
                        refresh(final);
                        if (secret.current?.id === id) secret.current = null;
                      })
                    }
                  >
                    <Check size={16} />
                    Finish & evaluate
                  </button>
                </>
              )}
              <button className={secondary} onClick={() => exportReport(trial)}>
                <Download size={14} />
                Export report
              </button>
            </section>
          )}
          <section className="surface-panel p-5 max-lg:order-last">
            <h2 className="font-bold flex gap-2 items-center mb-3">
              <History size={16} className="text-primary" />
              Recent trials
            </h2>
            {history.isError ? (
              <button className={secondary} onClick={() => history.refetch()}>
                Retry history
              </button>
            ) : history.data?.length ? (
              history.data.map((item) => (
                <button
                  key={item.id}
                  disabled={busy}
                  onClick={() => select(item.id)}
                  className={
                    "w-full flex gap-3 items-center justify-between text-left border-t py-3 text-xs " +
                    (item.id === id
                      ? "text-accent-foreground"
                      : "hover:text-primary")
                  }
                >
                  <span className="min-w-0">
                    <span className="block truncate mono-data">
                      {sequence(item.plan)}
                    </span>
                    <span className="text-muted-foreground">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </span>
                  <strong className="capitalize">{item.verdict}</strong>
                </button>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                Your latest trials will appear here.
              </p>
            )}
          </section>
        </div>
        <div className="min-w-0">
          {!id ? (
            <Builder
              plan={plan}
              setPlan={setPlan}
              busy={busy}
              start={() => work(start)}
            />
          ) : current.isError ? (
            <button className={secondary} onClick={() => current.refetch()}>
              Retry loading trial
            </button>
          ) : trial ? (
            <Evidence trial={trial} />
          ) : (
            <p>Loading trial…</p>
          )}
        </div>
      </div>
    </div>
  );
}
