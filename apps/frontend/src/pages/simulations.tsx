import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  History,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  getListSimulationsQueryKey,
  useDeleteSimulation,
  useListSimulations,
  useRunSimulation,
} from "@workspace/api-client-react";
import { Link, useLocation } from "wouter";

import { formatNumber, errorText } from "@/lib/workspace-format";
import {
  PageHeading,
  Button,
  Badge,
  Panel,
  LoadingBlocks,
  QueryError,
  EmptyState,
} from "@/components/workspace-ui";

function ConfirmDialog({
  name,
  pending,
  onCancel,
  onConfirm,
}: {
  name: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 p-5 backdrop-blur-sm"
      role="presentation"
    >
      <button
        aria-label="Close delete dialog"
        className="absolute inset-0 cursor-default"
        onClick={onCancel}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        className="relative w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl"
      >
        <div className="flex items-start gap-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
            <Trash2 size={18} />
          </span>
          <div>
            <h2 id="delete-dialog-title" className="text-base font-bold">
              Delete simulation?
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
              This will permanently remove{" "}
              <span className="font-semibold text-foreground">“{name}”</span>{" "}
              and its execution history.
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={onCancel}
            data-testid="button-cancel-delete"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={pending}
            onClick={onConfirm}
            data-testid="button-confirm-delete"
          >
            {pending ? (
              <RefreshCw size={14} className="animate-spin" />
            ) : (
              <Trash2 size={14} />
            )}{" "}
            {pending ? "Deleting…" : "Delete simulation"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function Simulations() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useListSimulations({
    query: { queryKey: getListSimulationsQueryKey() },
  });
  const simulations = data ?? [];
  const del = useDeleteSimulation();
  const run = useRunSimulation();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("recent");
  const [notice, setNotice] = useState<{
    message: string;
    failed: boolean;
  } | null>(null);
  const notify = (message: string, failed = false) =>
    setNotice({ message, failed });
  const [deleteTarget, setDeleteTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const filtered = simulations.filter(
    (sim) =>
      (status === "all" || sim.enabled === (status === "enabled")) &&
      [
        sim.name,
        sim.targetUrl,
        sim.method,
        sim.dashboardRequestPath,
        sim.failureType,
        sim.failureType.replaceAll("_", " "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "failures")
    filtered.sort((a, b) => b.failedCount - a.failedCount);
  if (sort === "runs") filtered.sort((a, b) => b.requestCount - a.requestCount);
  const remove = () => {
    if (!deleteTarget) return;
    del.mutate(
      { id: deleteTarget.id },
      {
        onSuccess: () => {
          notify("Simulation deleted");
          setDeleteTarget(null);
          void queryClient.invalidateQueries({
            queryKey: getListSimulationsQueryKey(),
          });
        },
        onError: (e) => {
          notify(errorText(e), true);
          setDeleteTarget(null);
        },
      },
    );
  };
  const execute = (
    simulation: { id: number; dashboardRequestPath?: string | null },
    replay = false,
  ) => {
    const pathSuffix = simulation.dashboardRequestPath?.trim();
    if (!pathSuffix) {
      notify(
        "Ask the owner to set a dashboard request path before running this scenario.",
        true,
      );
      return;
    }
    run.mutate(
      { id: simulation.id, data: { pathSuffix } },
      {
        onSuccess: (execution) => {
          notify("Run #" + execution.id + " completed");
          void queryClient.invalidateQueries();
          if (replay) setLocation("/executions/" + execution.id + "/replay");
        },
        onError: (error) => notify(errorText(error), true),
      },
    );
  };
  return (
    <>
      <PageHeading
        breadcrumbs={[
          { label: "Workspace" },
          { label: "Simulations", href: "/simulations" },
        ]}
        title="Failure scenarios"
        description="Configure repeatable failure behavior and run it against a known request shape."
        actions={
          <Link
            href="/simulations/new"
            data-testid="link-new-simulation"
            className="fl-action"
          >
            <Plus size={15} /> New simulation
          </Link>
        }
      />
      {notice && (
        <div
          role={notice.failed ? "alert" : "status"}
          className={
            "mb-4 flex gap-3 items-center rounded-lg border p-3 text-sm " +
            (notice.failed
              ? "border-destructive/25 text-destructive bg-destructive/5"
              : "text-emerald-700 dark:text-emerald-300 border-emerald-600/25 bg-emerald-500/5")
          }
        >
          {notice.failed ? <AlertTriangle size={16} /> : <Check size={16} />}
          {notice.message}
          <button
            className="ml-auto"
            aria-label="Dismiss"
            data-testid="button-dismiss-notice"
            onClick={() => setNotice(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}
      <Panel>
        {simulations.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 p-4 text-xs border-b">
            <label className="relative flex-auto min-w-40">
              <Search
                size={15}
                className="absolute left-3 top-3 text-muted-foreground"
              />
              <input
                className="bg-background border rounded-lg w-full py-2.5 pl-9 pr-3"
                data-testid="input-search-simulations"
                aria-label="Search simulations"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, method, URL or failure…"
              />
            </label>
            <select
              className="p-2.5 bg-card border rounded-lg"
              aria-label="Filter status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="enabled">Enabled</option>
              <option value="paused">Paused</option>
            </select>
            <select
              className="p-2.5 bg-card border rounded-lg"
              aria-label="Sort simulations"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="recent">Recently updated</option>
              <option value="name">Name A–Z</option>
              <option value="runs">Most runs</option>
              <option value="failures">Most failures</option>
            </select>
            <span
              className="mono-data text-muted-foreground"
              aria-live="polite"
            >
              {filtered.length} of {simulations.length}
            </span>
          </div>
        )}
        {isLoading ? (
          <div className="p-4">
            <LoadingBlocks />
          </div>
        ) : isError ? (
          <div className="p-5">
            <QueryError message={errorText(error)} retry={() => refetch()} />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Search}
            title={
              simulations.length
                ? "No matching simulations"
                : "No simulations yet"
            }
            description={
              simulations.length
                ? "Try another search or status."
                : "Create one to start injecting failures."
            }
            action={
              simulations.length ? (
                <button
                  className="text-primary text-sm"
                  onClick={() => {
                    setSearch("");
                    setStatus("all");
                  }}
                >
                  Clear filters
                </button>
              ) : (
                <Link
                  href="/simulations/new"
                  data-testid="link-list-empty-create"
                  className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/85"
                >
                  <Plus size={13} /> New simulation
                </Link>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto divide-y divide-border scrollbar-thin">
            {filtered.map((sim) => (
              <div
                key={sim.id}
                data-testid={`row-simulation-${sim.id}`}
                className="group grid w-full min-w-0 gap-4 px-5 py-5 hover:bg-secondary/30 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_90px_auto] lg:items-center"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    aria-label={sim.enabled ? "Enabled" : "Paused"}
                    role="img"
                    className={`mt-1.5 size-2 shrink-0 rounded-full ${sim.enabled ? "bg-primary pulse-dot" : "bg-muted-foreground/35"}`}
                  />
                  <div className="min-w-0">
                    <Link
                      href={`/simulations/${sim.id}`}
                      data-testid={`link-simulation-${sim.id}`}
                      className="block max-w-full truncate text-sm font-semibold hover:text-primary"
                    >
                      {sim.name}
                    </Link>
                    <div
                      title={sim.targetUrl}
                      className="mt-1 min-w-0 truncate whitespace-nowrap font-mono text-[11px] text-muted-foreground"
                    >
                      {sim.method} {sim.targetUrl}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={sim.failureType === "none" ? "neutral" : "bad"}>
                    {sim.failureType.replaceAll("_", " ")}
                  </Badge>
                  {sim.probability < 100 && (
                    <span className="mono-data text-[10px] text-muted-foreground">
                      {sim.probability}%
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-5 text-[11px] lg:block">
                  <div className="mono-data font-semibold">
                    {formatNumber(sim.requestCount)}{" "}
                    <span className="font-sans font-normal text-muted-foreground">
                      runs
                    </span>
                  </div>
                  <div className="mt-1 text-muted-foreground">
                    {formatNumber(sim.failedCount)} failures
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1">
                  <Button
                    variant="ghost"
                    title="Run simulation"
                    disabled={run.isPending}
                    onClick={() => execute(sim)}
                    data-testid={`button-run-simulation-${sim.id}`}
                  >
                    <Play size={14} />{" "}
                    <span className="hidden xl:inline">Run</span>
                  </Button>
                  <Button
                    variant="ghost"
                    title="Run and open replay"
                    disabled={run.isPending}
                    onClick={() => execute(sim, true)}
                    data-testid={`button-replay-simulation-${sim.id}`}
                  >
                    <History size={14} />
                    <span className="hidden xl:inline">Replay</span>
                  </Button>
                  {sim.canManage ? (
                    <>
                      <Link
                        aria-label={"Edit " + sim.name}
                        href={`/simulations/${sim.id}/edit`}
                        data-testid={`link-edit-simulation-${sim.id}`}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                      >
                        <Pencil size={14} />
                      </Link>
                      <button
                        aria-label={"Delete " + sim.name}
                        onClick={() =>
                          setDeleteTarget({ id: sim.id, name: sim.name })
                        }
                        data-testid={`button-delete-simulation-${sim.id}`}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      Shared
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
      {deleteTarget && (
        <ConfirmDialog
          name={deleteTarget.name}
          pending={del.isPending}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={remove}
        />
      )}
    </>
  );
}
