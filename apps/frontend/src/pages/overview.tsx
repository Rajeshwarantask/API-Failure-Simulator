import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CircleCheck,
  Clock3,
  FlaskConical,
  Plus,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import {
  listActivity,
  type ActivityRun,
  getGetOverviewQueryKey,
  useGetOverview,
} from "@workspace/api-client-react";
import { DashboardRecentRuns } from "@/components/dashboard-recent-runs";

const date = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const number = new Intl.NumberFormat("en");
function Latency({ runs }: { runs: ActivityRun[] }) {
  const [range, setRange] = useState(8);
  const [hover, setHover] = useState<number>();
  const sample = runs.slice(0, range).reverse();
  const times = sample.map((r) => r.actualLatencyMs).sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1];
  const max = Math.max(1, ...times);
  const selected = sample.find((r) => r.id === hover);
  return (
    <section className="surface-panel min-w-0 p-5 flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Clock3 size={16} className="text-primary" />
        <h2 className="text-sm font-bold">Execution latency</h2>
        <select
          aria-label="Chart sample size"
          className="ml-auto border text-xs rounded-md bg-card p-1.5"
          value={range}
          onChange={(e) => setRange(Number(e.target.value))}
        >
          {[8, 16, 32].map((n) => (
            <option key={n} value={n}>
              Last {n}
            </option>
          ))}
        </select>
      </div>
      {!times.length ? (
        <p className="my-auto py-12 text-sm text-center text-muted-foreground">
          Run a simulation to chart response times.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-2">
            <strong className="text-2xl tracking-tight">
              {number.format(selected?.actualLatencyMs ?? p95)} ms
            </strong>
            <span className="text-xs text-muted-foreground">
              {selected
                ? "Run #" + selected.id + " · " + selected.status
                : "95th percentile · " + sample.length + " runs"}
            </span>
          </div>
          <div className="relative ml-10 flex items-end gap-1.5 h-28 grow border-b">
            {[0, 0.5, 1].map((t) => (
              <div
                key={t}
                className="absolute left-0 right-0 border-t border-dashed pointer-events-none"
                style={{ bottom: t * 100 + "%" }}
              >
                <span className="absolute right-full mr-2 -top-2 text-[10px] mono-data text-muted-foreground">
                  {Math.round(max * t)}
                </span>
              </div>
            ))}
            {sample.map((r) => (
              <Link
                key={r.id}
                href={"/executions/" + r.id}
                aria-label={
                  "Inspect run " +
                  r.id +
                  ", " +
                  r.actualLatencyMs +
                  " ms, " +
                  r.status
                }
                onMouseEnter={() => setHover(r.id)}
                onFocus={() => setHover(r.id)}
                onBlur={() => setHover(undefined)}
                onMouseLeave={() => setHover(undefined)}
                className="h-full relative flex-1 flex justify-center items-end group"
              >
                <div
                  className={
                    "max-w-10 w-full rounded-t-md min-h-1 transition-opacity group-hover:opacity-70 " +
                    (r.status === "success" ? "bg-accent" : "bg-primary")
                  }
                  style={{ height: (r.actualLatencyMs / max) * 100 + "%" }}
                />
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="bg-accent size-2 rounded-sm" />
            Success
            <span className="ml-2 bg-primary size-2 rounded-sm" />
            Failure or timeout<span className="ml-auto">Latest →</span>
          </div>
        </>
      )}
    </section>
  );
}

export function Dashboard() {
  const summary = useGetOverview({
    query: {
      queryKey: getGetOverviewQueryKey(),
      refetchInterval: 10000,
    },
  });
  const data = summary.data;
  const newest = data?.recentRuns ?? [];
  const before = newest.at(-1)?.id;
  const history = useInfiniteQuery({
    queryKey: ["activity", before],
    enabled: false,
    initialPageParam: before ?? 0,
    queryFn: ({ pageParam }) => listActivity({ beforeId: pageParam }),
    getNextPageParam: (last) =>
      last.length === 32 ? last.at(-1)?.id : undefined,
  });
  const runs = [...newest, ...(history.data?.pages.flat() ?? [])];
  if (summary.isError)
    return (
      <button className="hazard-strip p-5" onClick={() => summary.refetch()}>
        Overview unavailable. Retry
      </button>
    );
  if (!data)
    return (
      <div
        className="loading-line"
        role="status"
        aria-label="Loading overview"
      />
    );
  const metrics = [
    {
      label: "Simulations",
      value: data.totalSimulations,
      icon: SlidersHorizontal,
      detail: data.activeSimulations + " enabled",
      color: "text-accent",
    },
    {
      label: "Executions",
      value: data.requestsExecuted,
      icon: Activity,
      detail: "All scenarios",
      color: "text-primary",
    },
    {
      label: "Successful",
      value: data.successfulRequests,
      icon: CircleCheck,
      detail: "Completed successfully",
      color: "text-emerald-600",
    },
    {
      label: "Failed",
      value: data.failedRequests,
      icon: TriangleAlert,
      detail: "Includes timeouts",
      color: "text-destructive",
    },
  ];
  return (
    <div className="space-y-5">
      <div className="flex gap-4 flex-wrap items-center justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-[-.045em]">
            Workspace overview
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Lifetime totals and recent runs for your accessible simulations.
          </p>
        </div>
        <Link
          href="/simulations/new"
          data-testid="link-create-simulation"
          className="fl-action"
        >
          <Plus size={16} />
          New simulation
        </Link>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {metrics.map(({ label, value, detail, icon: Icon, color }) => (
          <div key={label} className="surface-panel p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              {label}
              <Icon size={16} className={color} />
            </div>
            <div className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
              {number.format(value)}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <Latency runs={runs} />
        <section className="trial-promo flex flex-col justify-between gap-5 rounded-xl p-6 text-white">
          <p className="eyebrow flex gap-2 items-center text-orange-300">
            <FlaskConical size={16} /> Retry Lab
          </p>
          <div>
            <h2 className="font-bold text-2xl tracking-tight">
              Does your client recover?
            </h2>
            <p className="max-w-sm mt-2 text-sm leading-relaxed text-slate-300">
              Simulate an outage and check actual retries against time and
              attempt limits.
            </p>
          </div>
          <div className="flex gap-2 items-center mono-data text-xs">
            {[503, 503, 200].map((n, i) => (
              <div key={i} className="flex gap-2 items-center">
                {i > 0 && <ArrowRight size={14} className="text-slate-400" />}
                <span
                  className={
                    "border rounded-md px-3 py-1.5 " +
                    (n === 200
                      ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
                      : "border-orange-400/40 bg-orange-400/10 text-orange-200")
                  }
                >
                  {n}
                </span>
              </div>
            ))}
          </div>
          <Link
            href="/trials"
            className="flex w-fit gap-2 text-sm font-bold items-center hover:underline"
          >
            Open Retry Lab <ArrowUpRight size={16} />
          </Link>
        </section>
      </div>
      <div className="grid gap-5 items-start xl:grid-cols-[1.65fr_1fr]">
        <div className="min-w-0">
          <DashboardRecentRuns
            runs={newest}
            visibleRuns={runs}
            formatDate={(v) => (v ? date.format(new Date(v)) : "—")}
            isFetchingOlder={history.isFetchingNextPage}
          />
          {newest.length === 32 &&
            (!history.data || history.hasNextPage || history.isError) && (
              <button
                className="mt-3 text-xs font-semibold text-primary"
                disabled={history.isFetching}
                onClick={() => history.fetchNextPage()}
              >
                {history.isError ? "Retry history" : "Load older runs"}
              </button>
            )}
        </div>
        <section className="surface-panel min-w-0">
          <div className="panel-title px-5 flex items-center justify-between">
            <h2>Recent simulations</h2>
            <Link
              href="/simulations"
              className="text-xs font-semibold text-accent-foreground"
            >
              View all →
            </Link>
          </div>
          {data.simulations.length ? (
            data.simulations.map((sim) => (
              <Link
                className="flex gap-3 items-center p-4 border-b last:border-0 hover:bg-secondary"
                key={sim.id}
                href={"/simulations/" + sim.id}
              >
                <span className="mono-data text-[10px] rounded bg-secondary px-2 py-1">
                  {sim.method}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm truncate font-semibold">{sim.name}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {sim.failureType.replaceAll("_", " ")} · {sim.probability}%
                  </p>
                </div>
                <span className="text-xs text-muted-foreground">
                  {sim.enabled ? "Enabled" : "Paused"}
                </span>
              </Link>
            ))
          ) : (
            <p className="p-6 text-sm text-muted-foreground">
              Create your first simulation to see it here.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
