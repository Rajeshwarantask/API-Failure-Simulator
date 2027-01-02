import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { AuthGate } from '@/components/auth-gate';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import SettingsPage from '@/pages/settings';
import { DeveloperActions } from '@/components/developer-actions';
import { DashboardRecentRuns } from '@/components/dashboard-recent-runs';
import { SimulationExecutionList } from '@/components/simulation-execution-list';
import { AuthContextSelector } from '@/components/auth-context-selector';
import type { FormState } from '@/simulation-form-types';
import { guidedScenario } from '@/lib/guided-client';
import { CopyAction } from '@/components/copy-action';
import { IntegrationPanel } from '@/components/integration-panel';
import { SimulationRecipes } from '@/components/simulation-recipes';
import { applyRecipe } from '@/lib/simulation-recipes';
import { methods, simulationInput } from '@/lib/simulation-input';
import { suggestedPath } from '@/lib/client-connection';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Circle,
  Clock3,
  Code2,
  Copy,
  Database,
  ExternalLink,
  GitBranch,
  GitCompare,
  Globe2,
  History,
  Menu,
  Pencil,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Server,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { buildPlan, draftStep, recoveryDraft, outcomeLabels } from '@/lib/recovery';
import { dashboardRun, parseRunSeed, validDashboardPath } from '@/lib/dashboard-run';
import type { Execution, ExecutionComparison, FailureType, RecoveryWorkflowResult, ReplayInput, Simulation } from '@workspace/api-client-react';
import {
  customFetch,
  getGetDashboardSummaryQueryKey,
  getGetExecutionQueryKey,
  getGetSimulationQueryKey,
  getHealthCheckQueryKey,
  getListExecutionsQueryKey,
  getListSimulationsQueryKey,
  useCompareExecutions,
  useCreateRecoveryWorkflow,
  useCreateSimulation,
  useDeleteSimulation,
  useGetDashboardSummary,
  useGetExecution,
  useGetSimulation,
  useHealthCheck,
  useListExecutions,
  useListSimulations,
  useReplayExecution,
  useRunSimulation,
  useUpdateSimulation,
} from '@workspace/api-client-react';
import {
  Route,
  Switch,
  Link,
  useLocation,
  useParams,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

function refreshExecutionViews(id: number) {
  for (const queryKey of [
    getListSimulationsQueryKey(), getGetSimulationQueryKey(id),
    getListExecutionsQueryKey(id), getGetDashboardSummaryQueryKey(),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}



const failureOptions = [
  ['none', 'No failure'], ['http_400', '400 Bad Request'], ['http_401', '401 Unauthorized'], ['http_403', '403 Forbidden'],
  ['http_404', '404 Not Found'], ['http_429', '429 Rate Limited'], ['http_500', '500 Internal Error'], ['http_502', '502 Bad Gateway'],
  ['http_503', '503 Service Unavailable'], ['timeout', 'Timeout'], ['latency', 'Added latency'], ['connection_failure', 'Connection failure'],
  ['malformed_json', 'Malformed JSON'], ['empty_response', 'Empty response'], ['duplicate_response', 'Duplicate response'],
] as const;
const initialForm: FormState = {
  name: '', description: '', targetUrl: '', dashboardRequestPath: '', method: 'GET', headers: '{}', queryParams: '{}', requestBody: '',
  failureType: 'http_503', statusCode: '503', responseBody: '',
  latencyMs: '0', timeoutMs: '30000', probability: '100', conditionMethod: '', conditionPath: '', conditionHeaders: '{}', conditionQueryParams: '{}', conditionBodyContains: '', forwardRequest: false, forwardTimeoutMs: '10000', preserveHeaders: true, allowedOrigins: '', enabled: true,
};

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}
function formatNumber(value = 0) { return new Intl.NumberFormat('en-US').format(Number.isFinite(value) ? value : 0); }
function pct(failed: number, total: number) { return Number.isFinite(failed) && Number.isFinite(total) && total > 0 ? `${((failed / total) * 100).toFixed(1)}%` : '0.0%'; }
function errorText(error: unknown) { return error instanceof Error ? error.message : 'The API returned an unexpected response.'; }
function toForm(simulation: any): FormState {
  return {
    name: simulation.name ?? '', description: simulation.description ?? '', targetUrl: simulation.targetUrl ?? '', dashboardRequestPath: simulation.dashboardRequestPath ?? '', method: simulation.method ?? 'GET',
    headers: JSON.stringify(simulation.headers ?? {}, null, 2), queryParams: JSON.stringify(simulation.queryParams ?? {}, null, 2),
    requestBody: simulation.requestBody ?? '', failureType: simulation.failureType ?? 'none', statusCode: String(simulation.statusCode ?? ''),
    responseBody: simulation.responseBody ?? '', latencyMs: String(simulation.latencyMs ?? 0), timeoutMs: String(simulation.timeoutMs ?? 30000),
    probability: String(simulation.probability ?? 100), conditionMethod: simulation.conditions?.method ?? '', conditionPath: simulation.conditions?.path ?? '', conditionHeaders: JSON.stringify(simulation.conditions?.headers ?? {}, null, 2), conditionQueryParams: JSON.stringify(simulation.conditions?.queryParams ?? {}, null, 2), conditionBodyContains: simulation.conditions?.bodyContains ?? '', forwardRequest: Boolean(simulation.forwardRequest), forwardTimeoutMs: String(simulation.forwardTimeoutMs ?? 10000),
    preserveHeaders: simulation.preserveHeaders !== false, allowedOrigins: (simulation.allowedOrigins ?? []).join('\n'), enabled: simulation.enabled !== false,
  };
}

function Logo({ compact = false }: { compact?: boolean }) {
  return <Link href="/" data-testid="link-home" className="group flex items-center gap-3">
    <img
      src="/faultline-api-logo.png"
      alt="FaultLine API logo"
      className="size-9 rounded-xl object-cover shadow-sm"
    />
    {!compact && <span className="text-[13px] font-semibold tracking-[.08em] text-foreground">FaultLine API</span>}
  </Link>;
}

function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const health = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), refetchInterval: 30000, retry: false } });
  const ready = !health.isError && health.data?.status === 'ok';
  const nav = [
    { href: '/', label: 'Overview', icon: Activity },
    { href: '/simulations', label: 'Simulations', icon: SlidersHorizontal },
    { href: '/recovery', label: 'Recovery', icon: GitBranch },
    { href: '/settings', label: 'Settings', icon: Settings2 },
  ];
  return <div className="flex min-h-[100dvh] bg-background text-foreground">
    <header className="fixed inset-x-0 top-0 z-50 flex h-[64px] items-center justify-between border-b border-border bg-background/95 px-5 shadow-sm backdrop-blur md:px-8">
      <div className="flex items-center gap-3">
        <button aria-label="Toggle workspace navigation" data-testid="button-toggle-sidebar-mobile" onClick={() => setMobileOpen(value => !value)} className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground md:hidden"><Menu size={17} /></button>
        <Logo />
      </div>
      <div className="flex size-7 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-secondary-foreground">OP</div>
    </header>
    <aside className={`${mobileOpen ? 'translate-x-0' : '-translate-x-full'} ${sidebarCollapsed ? 'md:w-[68px]' : 'md:w-[240px]'} fixed inset-y-0 left-0 top-[64px] z-40 flex w-[240px] flex-col border-r border-sidebar-border bg-sidebar transition-[width,transform] duration-200 md:translate-x-0`}>
      <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-sidebar-border px-4">
        {!sidebarCollapsed && <span className="text-[11px] font-semibold text-sidebar-foreground/45">Workspace</span>}
        <button aria-label="Toggle workspace navigation" data-testid="button-toggle-sidebar" onClick={() => { if (window.innerWidth < 768) setMobileOpen(value => !value); else setSidebarCollapsed(value => !value); }} className={`rounded-lg p-2 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground ${sidebarCollapsed ? 'mx-auto' : ''}`}><Menu size={17} /></button>
      </div>
      <div className="flex-1 px-3 py-5">
        <nav className="flex flex-col gap-1">
          {nav.map(({ href, label, icon: Icon }) => <Link key={href} href={href} title={sidebarCollapsed ? label : undefined} onClick={() => setMobileOpen(false)} data-testid={`link-nav-${label.toLowerCase()}`} className={`group flex items-center gap-3 rounded-lg py-2.5 text-sm ${sidebarCollapsed ? 'justify-center px-2' : 'px-3'} ${location === href ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground' : 'text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'}`}>
            <Icon size={15} strokeWidth={1.8} />{!sidebarCollapsed && <span>{label}</span>}{!sidebarCollapsed && href === '/simulations' && <span className="ml-auto text-[10px] text-sidebar-foreground/35">Library</span>}
          </Link>)}
        </nav>
      </div>
      <div className={`mt-auto ${sidebarCollapsed ? 'p-3' : 'p-4'}`}>
        <div className={`rounded-xl border border-sidebar-border bg-sidebar-accent/35 ${sidebarCollapsed ? 'flex justify-center p-3' : 'p-3'}`} title={sidebarCollapsed ? 'Simulator gateway operational' : undefined}>
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-2'}`}><span className={`size-2 shrink-0 rounded-full ${ready ? 'bg-primary pulse-dot' : health.isError ? 'bg-destructive' : 'bg-sidebar-foreground/30'}`} />{!sidebarCollapsed && <span className="text-xs text-sidebar-foreground/70">Simulator gateway</span>}</div>
          {!sidebarCollapsed && <div className="mt-2 flex items-center justify-between"><span className="eyebrow text-sidebar-foreground/35">Status</span><span className={`mono-data text-[10px] ${health.isError ? 'text-destructive' : 'text-primary'}`}>{health.isError ? 'UNAVAILABLE' : ready ? 'OPERATIONAL' : 'CHECKING'}</span></div>}
        </div>
        {!sidebarCollapsed && <div className="mt-4 flex items-center gap-2 px-2 text-[10px] text-sidebar-foreground/35"><Code2 size={13} /> {import.meta.env.DEV ? 'Local development' : 'FaultLine API'}</div>}
      </div>
    </aside>
    {mobileOpen && <button aria-label="Close menu" data-testid="button-close-menu" onClick={() => setMobileOpen(false)} className="fixed inset-0 top-[64px] z-30 bg-slate-950/40 md:hidden" />}
    <main className={`min-h-[100dvh] min-w-0 flex-1 pt-[64px] transition-[padding] duration-200 ${sidebarCollapsed ? 'md:pl-[68px]' : 'md:pl-[240px]'}`}>
      <div className="app-grid min-h-[calc(100dvh-64px)] min-w-0"><div className="page-enter mx-auto min-w-0 max-w-[1480px] px-5 py-8 md:px-10 md:py-9">{children}</div></div>
    </main>
  </div>;
}

type BreadcrumbItem = { label: string; href?: string };
function PageHeading({ breadcrumbs, title, description, actions }: { breadcrumbs: BreadcrumbItem[]; title: string; description?: string; actions?: ReactNode }) {
  return <div className="mb-7 flex flex-col justify-between gap-5 border-b border-border/80 pb-7 lg:flex-row lg:items-end"><div>
    <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {breadcrumbs.map((crumb, index) => <span key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
        {index > 0 && <ChevronRight size={13} className="text-muted-foreground/40" />}
        {crumb.href ? <Link href={crumb.href} className="transition-colors hover:text-primary">{crumb.label}</Link> : <span className={index === breadcrumbs.length - 1 ? 'font-medium text-foreground/75' : ''}>{crumb.label}</span>}
      </span>)}
    </nav>
    <h1 className="page-title text-[32px] font-bold tracking-[-.045em] text-foreground md:text-[40px]">{title}</h1>
    {description && <p className="mt-2 max-w-2xl text-[13px] leading-6 text-muted-foreground">{description}</p>}
  </div>{actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}</div>;
}

function Button({ children, variant = 'primary', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  const variants = { primary: 'border border-primary bg-primary text-primary-foreground hover:bg-primary/85', secondary: 'border border-border bg-card text-foreground hover:bg-secondary', ghost: 'border border-transparent text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground', danger: 'border border-destructive/40 text-destructive hover:bg-destructive/10' };
  return <button {...props} className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold tracking-wide shadow-sm disabled:cursor-not-allowed disabled:opacity-45 ${variants[variant]} ${className}`}>{children}</button>;
}
function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' }) {
  const tones = { neutral: 'border-border bg-secondary text-muted-foreground', good: 'border-primary/25 bg-primary/10 text-primary', warn: 'border-accent/35 bg-accent/15 text-accent-foreground', bad: 'border-destructive/25 bg-destructive/10 text-destructive' };
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[.1em] ${tones[tone]}`}><span className={`size-1.5 rounded-full ${tone === 'good' ? 'bg-primary' : tone === 'bad' ? 'bg-destructive' : tone === 'warn' ? 'bg-accent' : 'bg-muted-foreground/50'}`} />{children}</span>;
}
function Panel({ children, className = '' }: { children: ReactNode; className?: string }) { return <section className={`surface-panel rounded-xl border border-border bg-card shadow-sm ${className}`}>{children}</section>; }
function PanelTitle({ icon: Icon, title, meta }: { icon?: any; title: string; meta?: ReactNode }) { return <div className="panel-title flex items-center justify-between px-5 py-3.5"><div className="flex items-center gap-2.5">{Icon && <Icon size={14} className="text-primary" />}<h2>{title}</h2></div>{meta && <div className="eyebrow text-muted-foreground">{meta}</div>}</div>; }
function WorkspaceLoader() {
  return (
    <div className="workspace-loading" role="status" aria-label="Loading workspace">
      <svg className="rocket-loader" viewBox="-200 -160 400 320" aria-hidden="true">
        <use href="#rocket-art" />
      </svg>
    </div>
  );
}
function QueryError({ message, retry }: { message?: string; retry: () => void }) { return <div role="alert" className="hazard-strip p-7"><div className="flex items-start gap-3"><AlertTriangle className="mt-0.5 text-destructive" size={20} /><div><p className="text-sm font-semibold">Could not load workspace data</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{message || 'Try again in a moment.'}</p><Button variant="danger" onClick={retry} data-testid="button-retry" className="mt-4"><RefreshCw size={13} /> Retry request</Button></div></div></div>; }
function ConfirmDialog({ name, pending, onCancel, onConfirm }: { name: string; pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 p-5 backdrop-blur-sm" role="presentation">
    <button aria-label="Close delete dialog" className="absolute inset-0 cursor-default" onClick={onCancel} />
    <div role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title" className="relative w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
      <div className="flex items-start gap-4"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive"><Trash2 size={18} /></span><div><h2 id="delete-dialog-title" className="text-base font-bold">Delete simulation?</h2><p className="mt-1.5 text-sm leading-6 text-muted-foreground">This will permanently remove <span className="font-semibold text-foreground">“{name}”</span> and its execution history.</p></div></div>
      <div className="mt-6 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onCancel} data-testid="button-cancel-delete">Cancel</Button><Button type="button" variant="danger" disabled={pending} onClick={onConfirm} data-testid="button-confirm-delete">{pending ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />} {pending ? 'Deleting…' : 'Delete simulation'}</Button></div>
    </div>
  </div>;
}

function Stat({ label, value, detail, tone = 'default', icon: Icon }: { label: string; value: ReactNode; detail?: string; tone?: 'default' | 'teal' | 'amber' | 'red'; icon?: any }) {
  const toneMap = { default: 'text-foreground', teal: 'text-primary', amber: 'text-accent-foreground', red: 'text-destructive' };
  return <div className={`metric-tile rounded-xl border border-border bg-card px-5 py-5 shadow-sm ${tone === 'red' ? 'border-t-2 border-t-destructive' : tone === 'teal' ? 'border-t-2 border-t-primary' : ''}`}><div className="flex items-start justify-between"><span className="eyebrow font-semibold text-muted-foreground">{label}</span>{Icon && <Icon size={15} className="text-muted-foreground/50" />}</div><div className={`mono-data mt-3 text-3xl font-semibold tracking-[-.05em] ${toneMap[tone]}`}>{value}</div>{detail && <div className="mt-2 text-[11px] text-muted-foreground">{detail}</div>}</div>;
}

function StartClientTest() {
  const create = useCreateSimulation();
  const [, navigate] = useLocation();
  return <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
    <div>
      <h2 className="text-sm font-semibold">Will your client retry a 503?</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">Create a personal GET /orders simulation. Run a Node.js sample through two 503s and a simulated 200. Forwarding stays off.</p>
    </div>
    <Button variant="secondary" disabled={create.isPending} onClick={() => create.mutate({ data: guidedScenario }, {
      onSuccess: simulation => {
        refreshExecutionViews(simulation.id);
        navigate(`/simulations/${simulation.id}?review=client`);
      },
    })}><Code2 size={14} />{create.isPending ? 'Creating…' : 'Create client test'}</Button>
    {create.isError && <p role="alert" className="text-xs text-destructive">{errorText(create.error)}</p>}
  </div>;
}

function FirstSimulation() {
  const create = useCreateSimulation();
  const [, navigate] = useLocation();

  function start() {
    create.mutate({ data: {
      name: 'Orders · service unavailable', method: 'GET', targetUrl: 'https://orders.invalid',
      dashboardRequestPath: '/orders', failureType: 'http_503', statusCode: 503,
      probability: 100, forwardRequest: false, teamId: null,
    } }, { onSuccess: simulation => {
      refreshExecutionViews(simulation.id);
      navigate(`/simulations/${simulation.id}?review=run`);
    } });
  }

  return <Panel className="overflow-hidden">
    <PanelTitle icon={Zap} title="Your first failure test" meta="Forwarding off" />
    <div className="grid items-center gap-6 p-5 md:grid-cols-2 md:p-7">
      <div className="space-y-3">
        <h2 className="text-xl font-bold tracking-tight">What happens when orders go offline?</h2>
        <p className="text-sm leading-6 text-muted-foreground">Create a personal simulation, then run it to record a 503. Open the trace to try a second attempt without the fault. No external API or token is needed.</p>
        <Button onClick={start} disabled={create.isPending}><Plus size={14} />{create.isPending ? 'Creating…' : 'Create 503 simulation'}</Button>
        {create.isError && <p role="alert" className="text-xs text-destructive">{errorText(create.error)}</p>}
      </div>
      <div className="rounded-xl border border-border bg-secondary/30 p-5">
        <div className="eyebrow text-muted-foreground">Planned request</div>
        <p className="mt-3 font-mono text-sm"><span className="font-bold text-primary">GET</span> /orders</p>
        <p className="mt-3 border-t border-border pt-3 font-mono text-sm">503 Service Unavailable</p>
        <p className="mt-2 text-xs text-muted-foreground">100% injection · Simulation only</p>
      </div>
    </div>
  </Panel>;
}

function Dashboard() {
  const { data, isLoading, isError, error, refetch } = useGetDashboardSummary({ query: { queryKey: getGetDashboardSummaryQueryKey(), retry: false, refetchInterval: 10000 } });
  const list = useListSimulations({ query: { queryKey: getListSimulationsQueryKey(), retry: false } });
  const simulations = list.data ?? [];
  const retryWorkspace = () => {
    void refetch();
    void list.refetch();
    void queryClient.invalidateQueries({ queryKey: getHealthCheckQueryKey() });
  };
  const runs = Array.isArray(data?.recentRuns) ? data.recentRuns : [];
  const [seenRecentRuns, setSeenRecentRuns] = useState<any[]>([]);
  useEffect(() => {
    if (runs.length > 0) {
      setSeenRecentRuns((previous) => {
        const byId = new Map([...previous, ...runs].map((run) => [run.id, run]));
        return [...byId.values()].sort((a, b) => b.id - a.id);
      });
    }
  }, [runs]);
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  useEffect(() => {
    if (historyCursor === null && runs.length > 0) setHistoryCursor(runs[runs.length - 1].id);
  }, [historyCursor, runs]);
  const olderRuns = useInfiniteQuery({
    queryKey: ['dashboard-execution-history', historyCursor],
    initialPageParam: historyCursor ?? 0,
    enabled: historyCursor !== null,
    queryFn: ({ pageParam }) => customFetch<any[]>(`/api/dashboard/executions?beforeId=${pageParam}`),
    getNextPageParam: (lastPage) => lastPage.length === 25 ? lastPage[lastPage.length - 1].id : undefined,
  });
  const historicalRuns = olderRuns.data?.pages.flat() ?? [];
  const visibleIds = new Set([...runs, ...seenRecentRuns].map((run) => run.id));
  const visibleRuns = [...runs, ...seenRecentRuns.filter((item) => !runs.some((run) => run.id === item.id)), ...historicalRuns.filter((item) => !visibleIds.has(item.id))].sort((a, b) => b.id - a.id);
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Overview' }]} title="Break it. Observe recovery." description="Inject controlled faults into known request paths, then inspect what your software actually does under pressure." actions={<Link href="/simulations/new" data-testid="link-create-simulation" className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/85"><Plus size={15} /> New simulation</Link>} />
    {isError || list.isError ? <QueryError message={errorText(error ?? list.error)} retry={retryWorkspace} />
      : isLoading || list.isLoading ? <WorkspaceLoader />
      : data?.totalSimulations === 0 && list.data?.length === 0 ? <><StartClientTest /><FirstSimulation /></>
      : <div className="space-y-6">
       <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr_1fr]"><Stat label="Total simulations" value={formatNumber(data?.totalSimulations)} detail={`${data?.activeSimulations ?? 0} enabled now`} icon={SlidersHorizontal} /><Stat label="Requests executed" value={formatNumber(data?.requestsExecuted)} detail="across all scenarios" tone="teal" icon={Zap} /><Stat label="Failed executions" value={formatNumber(data?.failedRequests)} detail={`${pct(data?.failedRequests ?? 0, data?.requestsExecuted ?? 0)} of executions`} tone="red" icon={ShieldAlert} /><Stat label="Successful executions" value={formatNumber(data?.successfulRequests)} detail="including simulated successes" tone="teal" icon={Check} /></div>
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,.9fr)]">
        <DashboardRecentRuns runs={runs} visibleRuns={visibleRuns} formatDate={formatDate} isFetchingOlder={olderRuns.isFetchingNextPage} onScroll={(event) => { const element = event.currentTarget; if (element.scrollHeight - element.scrollTop - element.clientHeight < 96 && olderRuns.hasNextPage && !olderRuns.isFetchingNextPage) void olderRuns.fetchNextPage(); }} />
        <Panel className="self-start"><PanelTitle icon={Radar} title="Simulation fleet" meta={`${simulations.length} configured`} /><div className="p-5"><div className="mb-5 flex items-end justify-between"><div><div className="mono-data text-4xl font-semibold">{data?.activeSimulations ?? 0}<span className="text-lg text-muted-foreground">/{data?.totalSimulations ?? 0}</span></div><div className="mt-1 text-xs text-muted-foreground">active scenarios</div></div><Badge tone={simulations.length > 0 ? 'good' : 'neutral'}>{simulations.length > 0 ? 'nominal' : 'unconfigured'}</Badge></div><div className="h-2 bg-secondary"><div className="h-full bg-primary" style={{ width: `${Number.isFinite(data?.activeSimulations) && Number.isFinite(data?.totalSimulations) && (data?.totalSimulations ?? 0) > 0 ? Math.max(0, Math.min(100, (data!.activeSimulations / data!.totalSimulations) * 100)) : 0}%` }} /></div><div className="mt-5 space-y-3">{simulations.length === 0 ? <div className="py-6 text-center"><p className="text-sm font-semibold">No simulations yet</p><Link href="/simulations/new" className="mt-3 inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/85"><Plus size={13} /> New simulation</Link></div> : simulations.map((sim: any) => <Link href={`/simulations/${sim.id}`} key={sim.id} data-testid={`link-fleet-${sim.id}`} className="flex items-center justify-between border-b border-border/70 pb-3 text-xs last:border-0 last:pb-0"><span className="flex min-w-0 items-center gap-2"><span className={`size-1.5 shrink-0 rounded-full ${sim.enabled ? 'bg-primary pulse-dot' : 'bg-muted-foreground/40'}`} /><span className="truncate">{sim.name}</span></span><span className="mono-data text-muted-foreground">{formatNumber(sim.requestCount)}</span></Link>)}</div></div></Panel>
      </div>
       <Panel><PanelTitle icon={History} title="Recent simulations" meta="configured scenarios" /><div className="overflow-x-auto divide-y divide-border scrollbar-thin">{simulations.slice(0, 3).map((sim: any) => <Link href={`/simulations/${sim.id}`} key={sim.id} data-testid={`card-recent-simulation-${sim.id}`} className="group grid w-max min-w-full gap-3 whitespace-nowrap px-5 py-4 hover:bg-secondary/45 md:grid-cols-[120px_minmax(0,1fr)_170px_120px] md:items-center"><Badge tone={sim.enabled ? 'good' : 'neutral'}>{sim.enabled ? 'enabled' : 'paused'}</Badge><div className="min-w-0"><h3 className="truncate text-sm font-semibold">{sim.name}</h3><p title={sim.targetUrl} className="mt-1 whitespace-nowrap font-mono text-[11px] text-muted-foreground">{sim.method} {sim.targetUrl}</p></div><span className="mono-data text-[10px] text-muted-foreground">#{String(sim.id).padStart(4, '0')} / {formatDate(sim.updatedAt)}</span><span className="text-right text-[11px] font-semibold text-primary opacity-70 transition-opacity group-hover:opacity-100">Inspect <ChevronRight className="inline" size={13} /></span></Link>)}{simulations.length === 0 && <EmptyState icon={Database} title="No simulations yet" description="Create a simulation to start injecting failures." action={<Link href="/simulations/new" data-testid="link-empty-create" className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/85"><Plus size={13} /> New simulation</Link>} />}</div></Panel>
    </div>}
  </>;
}

function EmptyState({ icon: Icon, title, description, action }: { icon: any; title: string; description: string; action?: ReactNode }) { return <div className="px-6 py-14 text-center"><Icon size={22} className="mx-auto text-muted-foreground/50" /><h3 className="mt-3 text-sm font-semibold">{title}</h3><p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">{description}</p>{action && <div className="mt-4">{action}</div>}</div>; }

function Simulations() {
  const { data, isLoading, isError, error, refetch } = useListSimulations({ query: { queryKey: getListSimulationsQueryKey(), retry: false } });
  const simulations = data ?? [];
  const del = useDeleteSimulation();
  const run = useRunSimulation();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<{
    message: string;
    error?: boolean;
    editId?: number;
    executionId?: number;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string } | null>(null);
  const filtered = useMemo(() => simulations.filter(sim => `${sim.name} ${sim.targetUrl} ${sim.failureType}`.toLowerCase().includes(search.toLowerCase())), [simulations, search]);
  const remove = () => { if (!deleteTarget) return; del.mutate({ id: deleteTarget.id }, { onSuccess: () => { setNotice({ message: 'Simulation deleted' }); setDeleteTarget(null); queryClient.invalidateQueries({ queryKey: getListSimulationsQueryKey() }); } }); };
  const execute = (simulation: Simulation, openReplay = false) => {
    const request = dashboardRun(simulation);
    if (!request) {
      setNotice({ error: true, editId: simulation.id, message: 'Set a valid Dashboard Request Path before running this simulation.' });
      return;
    }
    setNotice(null);
    run.mutate(request, {
      onSuccess: execution => {
        refreshExecutionViews(simulation.id);
        if (openReplay) {
          setLocation(`/executions/${execution.id}/replay`);
          return;
        }
        setNotice({ message: `Run #${execution.id} recorded · ${execution.status}`, executionId: execution.id });
      },
      onError: error => setNotice({ error: true, message: errorText(error) }),
    });
  };
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Simulations', href: '/simulations' }]} title="Failure scenarios" description="Configure repeatable failure behavior and run it against a known request shape." actions={<Link href="/simulations/new" data-testid="link-new-simulation" className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/85"><Plus size={15} /> New simulation</Link>} />
     {!isLoading && !isError && <StartClientTest />}
     {notice && (
       <div role={notice.error ? 'alert' : 'status'} className={`mb-4 flex items-center justify-between rounded-lg border px-4 py-3 text-xs ${notice.error ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-border bg-secondary text-foreground'}`}>
         <span className="flex flex-wrap items-center gap-2">
           {notice.message}
           {notice.editId && <Link className="underline" href={`/simulations/${notice.editId}/edit`}>Edit simulation</Link>}
           {notice.executionId && <Link className="text-primary underline" href={`/executions/${notice.executionId}`}>Inspect execution</Link>}
         </span>
         <button aria-label="Dismiss notice" className="rounded-md p-1 hover:bg-primary/10" data-testid="button-dismiss-notice" onClick={() => setNotice(null)}><X size={14} /></button>
       </div>
     )}
     <Panel>{(isLoading || isError || simulations.length > 0) && <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between"><label className="relative block w-full sm:max-w-sm"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><input data-testid="input-search-simulations" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, URL, failure type…" className="w-full rounded-md border border-border bg-background py-2.5 pl-9 pr-3 text-xs outline-none placeholder:text-muted-foreground/60 focus:border-primary" /></label><div className="flex items-center gap-3 text-[11px] text-muted-foreground"><span className="mono-data">{filtered.length} shown</span><span className="h-4 w-px bg-border" /><span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-primary" /> enabled</span></div></div>}
       {isLoading ? <div className="p-4"><WorkspaceLoader /></div> : isError ? <div className="p-5"><QueryError message={errorText(error)} retry={() => refetch()} /></div> : filtered.length === 0 ? <EmptyState icon={Search} title={search ? 'No matching simulations' : 'No simulations yet'} description={search ? 'Try a different search term.' : 'Create one to start injecting failures.'} action={!search && <Link href="/simulations/new" data-testid="link-list-empty-create" className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/85"><Plus size={13} /> New simulation</Link>} /> : <div className="overflow-x-auto divide-y divide-border scrollbar-thin">{filtered.map(sim => <div key={sim.id} data-testid={`row-simulation-${sim.id}`} className="group grid w-full min-w-0 gap-4 px-5 py-5 hover:bg-secondary/30 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_130px_auto] lg:items-center"><div className="flex min-w-0 items-start gap-3"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${sim.enabled ? 'bg-primary pulse-dot' : 'bg-muted-foreground/35'}`} /><div className="min-w-0"><Link href={`/simulations/${sim.id}`} data-testid={`link-simulation-${sim.id}`} className="block max-w-full truncate text-sm font-semibold hover:text-primary">{sim.name}</Link><div title={sim.targetUrl} className="mt-1 min-w-0 truncate whitespace-nowrap font-mono text-[11px] text-muted-foreground">{sim.method} {sim.targetUrl}</div></div></div><div className="flex items-center gap-2"><Badge tone={sim.failureType === 'none' ? 'neutral' : 'bad'}>{sim.failureType.replaceAll('_', ' ')}</Badge>{sim.probability < 100 && <span className="mono-data text-[10px] text-muted-foreground">{sim.probability}%</span>}</div><div className="flex items-center gap-5 text-[11px] lg:block"><div className="mono-data font-semibold">{formatNumber(sim.requestCount)} <span className="font-sans font-normal text-muted-foreground">runs</span></div><div className="mt-1 text-muted-foreground">{formatNumber(sim.failedCount)} failures</div></div><div className="flex items-center justify-end gap-1"><Button variant="ghost" title="Run simulation" disabled={run.isPending} onClick={() => execute(sim)} data-testid={`button-run-simulation-${sim.id}`}><Play size={14} /> <span className="hidden xl:inline">Run</span></Button><Button variant="ghost" aria-label="Run and open replay" title="Run and open replay" disabled={run.isPending} onClick={() => execute(sim, true)} data-testid={`button-replay-simulation-${sim.id}`}><History size={14} /><span className="hidden xl:inline">Run &amp; open replay</span></Button>{sim.canManage ? <><Link href={`/simulations/${sim.id}/edit`} data-testid={`link-edit-simulation-${sim.id}`} className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"><Pencil size={14} /></Link><button onClick={() => setDeleteTarget({ id: sim.id, name: sim.name })} data-testid={`button-delete-simulation-${sim.id}`} className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 size={14} /></button></> : <Badge>Shared</Badge>}</div></div>)}</div>}
     </Panel>
     {deleteTarget && <ConfirmDialog name={deleteTarget.name} pending={del.isPending} onCancel={() => setDeleteTarget(null)} onConfirm={remove} />}
  </>;
}

function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) { return <label className={`block ${className}`}><span className="mb-2 flex items-center justify-between text-xs font-semibold"><span>{label}</span>{hint && <span className="font-mono text-[10px] font-normal text-muted-foreground">{hint}</span>}</span>{children}</label>; }
function Input({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) { return <input {...props} className={`w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/10 ${className}`} />; }
function Textarea({ className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea {...props} className={`w-full resize-y rounded-md border border-input bg-background px-3 py-2.5 font-mono text-xs leading-5 outline-none placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/10 ${className}`} />; }
function Toggle({ checked, onChange, label, testId }: { checked: boolean; onChange: (value: boolean) => void; label: string; testId: string }) { return <button type="button" role="switch" aria-checked={checked} aria-label={label} data-testid={testId} onClick={() => onChange(!checked)} className="flex items-center gap-3 text-left"><span className={`relative h-5 w-9 rounded-full border ${checked ? 'border-primary bg-primary' : 'border-input bg-secondary'}`}><span className={`absolute top-0.5 size-3.5 rounded-full bg-card shadow-sm transition-transform ${checked ? 'translate-x-[17px]' : 'translate-x-0.5'}`} /></span><span className="text-xs">{label}</span></button>; }

function SimulationForm({ id, existing }: { id?: number; existing?: any }) {
  const [form, setForm] = useState<FormState>(existing ? toForm(existing) : initialForm);
  const [error, setError] = useState('');
  const [, setLocation] = useLocation();
  const create = useCreateSimulation();
  const targetPath = suggestedPath(form.targetUrl);
  const [team, setTeam] = useState('');
  const workspace = useQuery({
    queryKey: ['/api/workspace'],
    queryFn: () => customFetch<{ teams: { id: number; name: string }[] }>('/api/workspace'),
    enabled: !id,
  });
  const update = useUpdateSimulation();
  const isPending = create.isPending || update.isPending;
  useEffect(() => { if (existing) setForm(toForm(existing)); }, [existing]);
  const set = (key: keyof FormState, value: string | boolean) => setForm(prev => ({ ...prev, [key]: value }));
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    const mode = failureOptions.find(([value]) => value === form.failureType);
    if (!mode) { setError('Choose a supported failure mode.'); return; }
    let payload;
    try { payload = simulationInput(form, mode[0]); }
    catch (error) { setError(errorText(error)); return; }
    const done = (sim: Simulation) => { queryClient.invalidateQueries({ queryKey: getListSimulationsQueryKey() }); if (sim?.id) { queryClient.invalidateQueries({ queryKey: getGetSimulationQueryKey(sim.id) }); setLocation(`/simulations/${sim.id}`); } };
    if (id) update.mutate({ id, data: payload }, { onSuccess: done, onError: e => setError(errorText(e)) });
    else create.mutate({ data: { ...payload, teamId: team ? Number(team) : null } }, { onSuccess: done, onError: e => setError(errorText(e)) });
  };
  return <>
    <form onSubmit={submit} className="space-y-6">
    {!id && !existing && <SimulationRecipes onSelect={recipe => {
      setError('');
      setForm(previous => applyRecipe(previous, recipe));
    }} />}
    <Panel><PanelTitle icon={Settings2} title="Basic information" meta="identity & target" /><div className="grid gap-5 p-5 md:grid-cols-2">{!id && !!workspace.data?.teams.length && <Field label="Share with" hint="Team members can run saved requests and read execution history. Use test data only.">
      <select value={team} onChange={e => setTeam(e.target.value)} className="w-full rounded-md border border-input bg-background p-2 text-sm">
        <option value="">Personal workspace</option>
        {workspace.data.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </Field>}<Field label="Simulation name"><Input data-testid="input-simulation-name" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Checkout API / upstream outage" /></Field><Field label="Target URL" hint="Base URL of your test API"><Input data-testid="input-target-url" value={form.targetUrl} onChange={e => set('targetUrl', e.target.value)} placeholder="https://api.example.com" />
      {targetPath && targetPath !== form.dashboardRequestPath && <button type="button" className="mt-2 break-all text-left text-xs font-medium text-primary" onClick={() => set('dashboardRequestPath', targetPath)}>Use {targetPath} as the request path</button>}
    </Field><Field label="Description" className="md:col-span-2"><Textarea data-testid="input-simulation-description" rows={2} value={form.description} onChange={e => set('description', e.target.value)} placeholder="What production behavior does this scenario reproduce?" className="font-sans" /></Field></div></Panel>
    <Panel><PanelTitle icon={Globe2} title="Request configuration" meta="YOUR APPLICATION → FAULTLINE" /><p className="px-5 pt-4 text-xs text-muted-foreground">Configure the request sent to Faultline&apos;s simulator endpoint.</p><div className="grid gap-5 p-5 md:grid-cols-2"><Field label="Dashboard Request Path" hint="used by Dashboard Run now"><Input data-testid="input-dashboard-request-path" value={form.dashboardRequestPath} onChange={e => set('dashboardRequestPath', e.target.value)} placeholder="/api/task/send/alltask" /><p className="mt-2 text-[11px] leading-5 text-muted-foreground">Used for dashboard runs and client examples. Your app supplies its own path when calling the proxy.</p></Field><Field label="Incoming method" hint="request sent to Faultline"><select data-testid="select-method" value={form.method} onChange={e => set('method', e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary">{methods.map(method => <option key={method}>{method}</option>)}</select></Field><Field label="Request body" hint="Body sent to the simulator."><Textarea data-testid="input-request-body" rows={5} value={form.requestBody} onChange={e => set('requestBody', e.target.value)} placeholder={'{\n  "cartId": "cart_123"\n}'} /></Field><Field label="Headers" hint="JSON object"><Textarea data-testid="input-request-headers" rows={5} value={form.headers} onChange={e => set('headers', e.target.value)} /></Field><Field label="Query parameters" hint="JSON object"><Textarea data-testid="input-query-params" rows={5} value={form.queryParams} onChange={e => set('queryParams', e.target.value)} /></Field></div></Panel>
    <Panel><PanelTitle icon={Radar} title="Conditional matching" meta="only inject when matched" /><p className="px-5 pt-4 text-xs text-muted-foreground">Leave fields empty to match every request. Header names ignore case. Header values, query keys and query values must match exactly.</p><div className="grid gap-5 p-5 md:grid-cols-2"><Field label="Match method"><select value={form.conditionMethod} onChange={e => set('conditionMethod', e.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"><option value="">Any method</option>{methods.map(method => <option key={method}>{method}</option>)}</select></Field><Field label="Match path" hint="Exact path, for example /checkout"><Input value={form.conditionPath} onChange={e => set('conditionPath', e.target.value)} placeholder="/api/orders" /></Field><Field label="Match headers" hint="JSON object"><textarea value={form.conditionHeaders} onChange={e => set('conditionHeaders', e.target.value)} className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs" /></Field><Field label="Match query parameters" hint="JSON object"><textarea value={form.conditionQueryParams} onChange={e => set('conditionQueryParams', e.target.value)} className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs" /></Field><Field label="Body contains" hint="Optional substring"><Input value={form.conditionBodyContains} onChange={e => set('conditionBodyContains', e.target.value)} placeholder="payment_intent" /></Field></div></Panel><Panel><PanelTitle icon={ShieldAlert} title="Failure injection" meta="FAULTLINE → TARGET" /><p className="px-5 pt-4 text-xs text-muted-foreground">Choose what Faultline injects before or while forwarding to the upstream target.</p><div className="grid gap-5 p-5 md:grid-cols-2 lg:grid-cols-4"><Field label="Failure mode" className="lg:col-span-2"><select data-testid="select-failure-type" value={form.failureType} onChange={e => { const value = e.target.value; const status = value.startsWith('http_') ? value.slice(5) : ['empty_response', 'malformed_json'].includes(value) ? '200' : ''; setForm(prev => ({ ...prev, failureType: value, statusCode: status })); }} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary">{failureOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></Field><Field label="Probability" hint="0–100%"><div className="relative"><Input data-testid="input-probability" type="number" min="0" max="100" value={form.probability} onChange={e => set('probability', e.target.value)} /><span className="absolute right-3 top-2.5 font-mono text-xs text-muted-foreground">%</span></div></Field>{form.failureType.startsWith('http_') && <Field label="Status code" hint="selected automatically"><Input data-testid="input-status-code" type="number" value={form.failureType.slice(5)} readOnly /></Field>}{form.failureType === 'latency' && <Field label="Added latency" hint="milliseconds"><Input data-testid="input-latency-ms" type="number" min="0" value={form.latencyMs} onChange={e => set('latencyMs', e.target.value)} /></Field>}{form.failureType === 'timeout' && <Field label="Timeout threshold" hint="milliseconds"><Input data-testid="input-timeout-ms" type="number" min="0" value={form.timeoutMs} onChange={e => set('timeoutMs', e.target.value)} /></Field>}{form.failureType.startsWith('http_') && <Field label="Custom response body" hint="Optional JSON. Leave blank for this HTTP fault’s default response." className="md:col-span-2 lg:col-span-4">
      <Textarea data-testid="input-response-body" rows={4} value={form.responseBody} onChange={e => set('responseBody', e.target.value)} />
    </Field>}
    {form.failureType === 'malformed_json' && <p className="text-xs text-muted-foreground">Returns HTTP {form.statusCode || 200} with a fixed, incomplete JSON document so you can test a parser failure.</p>}
    {form.failureType === 'empty_response' && <p className="text-xs text-muted-foreground">Returns HTTP {form.statusCode || 200} with an empty body.</p>}
    {form.failureType === 'duplicate_response' && <p className="text-xs text-muted-foreground">Models a duplicate response attempt with one HTTP 502 diagnostic. HTTP allows one final response per request.</p>}
    {form.failureType === 'connection_failure' && <p className="md:col-span-2 lg:col-span-4 text-xs text-muted-foreground">This produces a network-level failure with no HTTP response.</p>}</div></Panel>
    <Panel><PanelTitle icon={GitBranch} title="Forwarding & lifecycle" meta="runtime behavior" /><div className="grid gap-5 p-5 md:grid-cols-2"><div className="space-y-5"><Toggle checked={form.forwardRequest} onChange={v => set('forwardRequest', v)} label="Forward request to target after decision" testId="toggle-forward-request" /><p className="ml-12 text-[11px] text-muted-foreground">When off, dashboard runs, integrations and recovery steps stay local. Attaching credentials does not enable forwarding.</p><div className={!form.forwardRequest ? 'opacity-50' : ''}><Toggle checked={form.preserveHeaders} onChange={v => set('preserveHeaders', v)} label="Preserve upstream response headers" testId="toggle-preserve-headers" /><p className="ml-12 mt-1 text-[11px] text-muted-foreground">Keep compatible upstream headers and cookies. FaultLine manages connection, encoding and CORS headers.</p></div><Toggle checked={form.enabled} onChange={v => set('enabled', v)} label="Scenario enabled" testId="toggle-simulation-enabled" /></div><Field label="Forward timeout" hint="milliseconds"><Input data-testid="input-forward-timeout" type="number" min="0" disabled={!form.forwardRequest} value={form.forwardTimeoutMs} onChange={e => set('forwardTimeoutMs', e.target.value)} /></Field><Field label="Allowed browser origins" hint="one exact origin per line" className="md:col-span-2"><Textarea data-testid="input-allowed-origins" rows={3} value={form.allowedOrigins} onChange={e => set('allowedOrigins', e.target.value)} placeholder={'http://localhost:5173\nhttps://app.example.com'} /><p className="mt-2 text-[11px] text-muted-foreground">Enter exact HTTP or HTTPS origins without paths. Wildcards are unsupported.</p></Field></div></Panel>
    {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"><AlertTriangle size={14} /> {error}</div>}
    <div className="flex flex-col-reverse justify-between gap-3 sm:flex-row sm:items-center"><Link href={id ? `/simulations/${id}` : '/simulations'} data-testid="link-cancel-form" className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold text-muted-foreground shadow-sm hover:bg-secondary hover:text-foreground"><ArrowLeft size={14} /> Cancel</Link><Button type="submit" disabled={isPending} data-testid="button-submit-simulation">{isPending ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}{isPending ? 'Saving…' : id ? 'Save changes' : 'Create simulation'}</Button></div>
  </form>
  </>;
}

function SimulationEditor({ edit = false }: { edit?: boolean }) {
  const params = useParams<{ id?: string }>();
  const duplicateParams = new URLSearchParams(window.location.search);
  const duplicateRequested = !edit && duplicateParams.has('duplicate');
  const duplicateValue = duplicateRequested ? duplicateParams.get('duplicate') : null;
  const duplicateId = duplicateValue ? Number(duplicateValue) : undefined;
  const id = params.id ? Number(params.id) : undefined;
  const validDuplicateId = duplicateId !== undefined && Number.isInteger(duplicateId) && duplicateId > 0;
  const sourceId = edit ? id : (validDuplicateId ? duplicateId : undefined);
  const { data, isLoading, isError } = useGetSimulation(sourceId ?? 0, { query: { enabled: Boolean(sourceId), queryKey: getGetSimulationQueryKey(sourceId ?? 0) } });
  if (sourceId && isLoading) return <WorkspaceLoader />;
  if (sourceId && data && !data.canManage) return <p>Only the owner can edit or duplicate a shared simulation.</p>;
  const duplicate = Boolean(!edit && sourceId && data && !isError);
  const duplicateFailed = duplicateRequested && (!validDuplicateId || isError || !data);
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Simulations', href: '/simulations' }, { label: edit ? 'Edit simulation' : duplicateRequested ? 'Duplicate simulation' : 'New simulation' }]} title={edit ? 'Edit simulation' : duplicateRequested ? 'Duplicate simulation' : 'New simulation'} description={edit ? 'Tune the decision logic without losing the execution history.' : duplicate ? 'Start with this configuration, then adjust the scenario before creating a new simulation.' : 'Define a deterministic request path, then decide exactly how it should fail.'} />{duplicateFailed && <div role="status" className="mb-5 rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">The source simulation could not be loaded. Start with a blank form instead.</div>}<SimulationForm id={edit ? id : undefined} existing={duplicate && data ? { ...data, name: `${data.name} (copy)`, requestCount: 0, failedCount: 0, successCount: 0 } : edit ? data : undefined} /></>;
}

function proxyEndpoint(simulation: Simulation) {
  const configured = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  return new URL(`${configured || ''}${simulation.endpoint}`, window.location.origin).href;
}

function ConfirmModal({ title, message, confirmLabel, onConfirm, onCancel, busy = false }: { title: string; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void; busy?: boolean }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-5 backdrop-blur-sm"><div role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl"><h2 id="confirm-title" className="text-lg font-bold">{title}</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">{message}</p><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button><Button variant="danger" disabled={busy} onClick={onConfirm}>{confirmLabel}</Button></div></div></div>;
}

function Detail({ id }: { id: number }) {
  const { data, isLoading, isError, error, refetch } = useGetSimulation(id, { query: { queryKey: getGetSimulationQueryKey(id) } });
  const { data: recentExecutions = [] } = useListExecutions(id, { query: { queryKey: getListExecutionsQueryKey(id) } });
  const run = useRunSimulation();
  const update = useUpdateSimulation();
  const [, setLocation] = useLocation();
  const [runError, setRunError] = useState('');
  const [runSeed, setRunSeed] = useState('');
  const [workflowAttempt, setWorkflowAttempt] = useState('');
  const [runPanelOpen, setRunPanelOpen] = useState(() => new URLSearchParams(window.location.search).get('review') === 'run');
  const [attachCapturedAuthentication, setAttachCapturedAuthentication] = useState(false);
  const [authContextId, setAuthContextId] = useState('');
  if (isLoading) return <WorkspaceLoader />;
  if (isError || !data) return <QueryError message={errorText(error)} retry={() => refetch()} />;

  const toggle = () => update.mutate({ id, data: { enabled: !data.enabled } }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetSimulationQueryKey(id) }) });
  const runNow = () => {
    if (!runPanelOpen) { setRunPanelOpen(true); return; }
    setRunError('');
    const request = dashboardRun(data);
    if (!request) { setRunError('Set a valid Dashboard Request Path in Edit Simulation before using Run now.'); return; }
    if (attachCapturedAuthentication && !authContextId) { setRunError('Select a captured authentication context first.'); return; }
    if (data.workflow?.length && workflowAttempt && (!Number.isInteger(Number(workflowAttempt)) || Number(workflowAttempt) < 1 ||
        Number(workflowAttempt) > data.workflow.reduce((total, step) => total + (step.attempts ?? 1), 0))) {
      setRunError('Select an attempt in the saved workflow.'); return;
    }
    const seed = parseRunSeed(runSeed);
    if (seed === null) { setRunError('Enter a whole number between 0 and 4294967295 or leave the seed blank.'); return; }
    run.mutate({ id, data: {
      ...request.data,
      seed,
      workflowAttempt: data.workflow?.length && workflowAttempt ? Number(workflowAttempt) : undefined,
      attachCapturedAuthentication,
      authSourceExecutionId: attachCapturedAuthentication ? Number(authContextId) : undefined,
    } }, {
      onSuccess: execution => {
        refreshExecutionViews(id);
        setLocation(`/executions/${execution.id}`);
      },
      onError: error => setRunError(errorText(error)),
    });
  };
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Simulations', href: '/simulations' }, { label: data.name }]} title={data.name} description={data.description ?? 'No description provided.'} actions={<>{data.canManage ? <><Button variant="secondary" onClick={() => setLocation(`/simulations/${id}/edit`)} data-testid="button-detail-edit"><Pencil size={14} /> Edit</Button><Button variant="secondary" onClick={() => setLocation(`/simulations/new?duplicate=${id}`)} data-testid="button-detail-duplicate"><Copy size={14} /> Duplicate</Button></> : <Badge>Shared · owner manages settings</Badge>}<Button onClick={runNow} disabled={run.isPending} data-testid="button-detail-run"><Play size={14} /> {runPanelOpen ? 'Execute run' : 'Run now'}</Button></>} />
    {runPanelOpen && <Panel className="mb-5"><PanelTitle icon={Play} title="Run now" meta="SAVED REQUEST CONFIGURATION" /><div className="space-y-4 p-5"><p className="text-xs leading-5 text-muted-foreground">{data.method} {data.dashboardRequestPath} · {data.forwardRequest ? 'Forwarding is enabled. This run may reach the upstream service.' : 'Forwarding is off. This run stays in FaultLine.'} Select Execute run to record the result using your saved request settings.</p>
      {Boolean(data.workflow?.length) && <Field label="Saved workflow attempt" hint="Starts at 1">
        <Input data-testid="input-run-attempt" type="number" min="1" value={workflowAttempt}
          onChange={event => setWorkflowAttempt(event.target.value)} placeholder="1" />
      </Field>}
      <Field label="Seed (optional)" hint="Use the same seed and settings to repeat a failure decision. Leave blank to generate one.">
        <Input data-testid="input-run-seed" inputMode="numeric" value={runSeed} onChange={event => setRunSeed(event.target.value)} placeholder="0 to 4294967295" />
      </Field>
      {data.canManage ? <><div className="rounded-lg border border-border p-4"><Toggle checked={attachCapturedAuthentication} onChange={setAttachCapturedAuthentication} label="Attach captured authentication" testId="toggle-attach-captured-authentication" />{attachCapturedAuthentication && <div className="mt-4"><AuthContextSelector simulationId={id} id="dashboard-auth-context" selectedId={authContextId} onChange={setAuthContextId} enabled={attachCapturedAuthentication} /></div>}</div></> : null}</div></Panel>}
    {runError && <div role="alert" className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">{runError}</div>}
    <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Stat label="Executions" value={formatNumber(data.requestCount)} detail="total runs" icon={Activity} /><Stat label="Failed executions" value={formatNumber(data.failedCount)} detail={`${pct(data.failedCount, data.requestCount)} failure rate`} tone="red" icon={ShieldAlert} /><Stat label="Successful executions" value={formatNumber(data.successCount)} detail="including simulated successes" tone="teal" icon={Check} /><Stat label="Last executed" value={<span className="text-2xl">{formatDate(data.lastExecutedAt)}</span>} detail={`updated ${formatDate(data.updatedAt)}`} icon={Clock3} /></div>
     <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)]">
       <div className="min-w-0 space-y-6"><Panel><PanelTitle icon={Zap} title="Proxy base URL" meta="YOUR APP → FAULTLINE" /><div className="scanline code-surface p-5"><div className="mb-3 flex items-center justify-between"><span className="eyebrow text-teal-300/70">Append your API path</span><span data-testid="button-copy-endpoint" className="text-teal-200"><CopyAction label="Copy base URL" value={proxyEndpoint(data)} /></span></div><code data-testid="text-generated-endpoint" className="block break-all font-mono text-sm leading-6 text-teal-300">{proxyEndpoint(data)}</code></div><div className="flex items-center justify-between border-t border-border px-5 py-3"><span className="text-xs text-muted-foreground">Fault injection</span>{data.canManage ? <><Toggle checked={data.enabled} onChange={toggle} label={data.enabled ? 'Enabled' : 'Paused'} testId="toggle-detail-enabled" /></> : <span>{data.enabled ? 'Enabled' : 'Paused'}</span>}</div></Panel>{data.canManage ? <><IntegrationPanel key={id} simulation={data} base={proxyEndpoint(data)} refresh={refreshExecutionViews} formatDate={formatDate} /></> : null}<Panel><PanelTitle icon={Globe2} title="Configuration" meta={`${data.method} request`} /><div className="grid gap-x-8 gap-y-5 p-5 sm:grid-cols-2"><ConfigValue label="Target URL" value={data.targetUrl} mono /><ConfigValue label="Upstream method" value={data.method} mono /><ConfigValue label="Failure mode" value={data.failureType.replaceAll('_', ' ')} />{String(data.failureType).startsWith('http_') && <ConfigValue label="Status code" value={data.failureType.slice(5)} mono />}{data.failureType === 'latency' && <ConfigValue label="Added latency" value={`${data.latencyMs}ms`} mono />}{data.failureType === 'timeout' && <ConfigValue label="Timeout" value={`${data.timeoutMs}ms`} mono />}<ConfigValue label="Probability" value={`${data.probability}%`} mono /><ConfigValue label="Forwarding" value={data.forwardRequest ? `enabled / ${data.forwardTimeoutMs}ms` : 'disabled'} /></div></Panel></div>
             <div className="min-w-0 lg:sticky lg:top-20"><SimulationExecutionList executions={recentExecutions} formatDate={formatDate} onRun={runNow} /></div>
    </div>
  </>;
}

function SimulationDetail() {
  const params = useParams<{ id: string }>();
  return <Detail id={Number(params.id)} />;
}
function ConfigValue({ label, value, mono = false }: { label: string; value: ReactNode; mono?: boolean }) { return <div><div className="eyebrow text-muted-foreground">{label}</div><div className={`mt-1 truncate text-sm ${mono ? 'font-mono text-xs' : ''}`}>{value}</div></div>; }

function CodeBlock({ title, data, empty = '—' }: { title: string; data: unknown; empty?: string }) {
  const [copyStatus, setCopyStatus] = useState('');
  const text = data == null ? '' : typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const copy = async () => {
    try {
      if (!text) throw new Error('Nothing to copy');
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else { const field = document.createElement('textarea'); field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0'; document.body.append(field); field.select(); const copied = document.execCommand('copy'); field.remove(); if (!copied) throw new Error('Clipboard unavailable'); }
      setCopyStatus(`${title} copied.`);
    } catch { setCopyStatus(`Could not copy ${title.toLowerCase()}. Check clipboard permissions.`); }
    window.setTimeout(() => setCopyStatus(''), 1800);
  };
  return <div className="code-surface min-w-0 overflow-hidden rounded-lg border"><div className="flex min-w-0 items-center justify-between gap-3 border-b border-slate-700 px-4 py-2.5"><span className="eyebrow text-slate-400">{title}</span><button type="button" onClick={() => void copy()} className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-slate-400 hover:text-white">{copyStatus.endsWith('copied.') ? <Check size={13} /> : <Copy size={13} />}{copyStatus.endsWith('copied.') ? 'Copied' : 'Copy'}</button></div><pre className="max-h-64 max-w-full overflow-x-auto overflow-y-auto whitespace-pre p-4 font-mono text-[11px] leading-5">{text || empty}</pre>{copyStatus && <p role={copyStatus.startsWith('Could not') ? 'alert' : 'status'} className={`border-t border-slate-700 px-4 py-2 text-[11px] ${copyStatus.startsWith('Could not') ? 'text-destructive' : 'text-primary'}`}>{copyStatus}</p>}</div>;
}
function Inspector({ id }: { id: number }) {
  const { data, isLoading, isError, error, refetch } = useGetExecution(id, { query: { queryKey: getGetExecutionQueryKey(id) } });
  const [, setLocation] = useLocation();
  if (isLoading) return <WorkspaceLoader />;
  if (isError || !data) return <QueryError message={errorText(error)} retry={() => refetch()} />;
  const success = data.status === 'success';
  const measured = data.timeline[0]?.elapsedMs !== undefined;
  const offlineResult = data.timeline.some(event => event.label === 'Recorded upstream result reused offline');
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Simulations', href: '/simulations' }, { label: `Execution #${String(data.id).padStart(4, '0')}` }]} title={`Execution #${String(data.id).padStart(4, '0')}`} description="The complete request-to-decision trace for one simulator run." actions={<><Link href={`/executions/${id}/compare`} data-testid="link-compare-execution" className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold shadow-sm hover:bg-secondary"><GitCompare size={14} /> Compare</Link><Link href={`/executions/${id}/replay`} data-testid="link-replay-execution" className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold shadow-sm hover:bg-secondary"><History size={14} /> Replay</Link><Link href={`/simulations/${data.simulationId}`} data-testid="link-inspector-simulation" className="inline-flex items-center gap-2 rounded-md border border-transparent px-3.5 py-2 text-xs font-semibold text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground"><ArrowLeft size={14} /> Simulation</Link></>} />
    <div className="mb-6 flex min-w-0 flex-wrap items-center gap-3"><Badge tone={success ? 'good' : data.status === 'timeout' ? 'warn' : 'bad'}>{data.status}</Badge><span className="text-xs text-muted-foreground">{data.source === 'external' ? 'External app' : 'Dashboard'} · Seed {data.seed ?? 'unavailable'}</span>{offlineResult && <Badge tone="warn">Offline · recorded upstream result</Badge>}<span title={data.url} className="min-w-0 break-all mono-data text-xs text-muted-foreground">{data.method} {data.url}</span><span className="ml-auto mono-data text-xs text-muted-foreground">{data.actualLatencyMs}ms / {formatDate(data.createdAt)}</span></div>
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-2">
      <div className="min-w-0 space-y-6">
        {!success && <Panel className="p-5">
          <h2 className="text-sm font-bold">Try the next attempt</h2>
          <p className="my-2 text-xs leading-5 text-muted-foreground">{data.failureType === 'none'
            ? 'No fault was injected. Review a fresh attempt using the saved simulation.'
            : 'Test this fault followed by an attempt without injection. Review the request and forwarding settings before running.'}</p>
          <Link href={`/executions/${data.id}/recovery`} className="inline-flex items-center gap-2 text-sm font-semibold text-primary"><GitBranch size={15} /> Plan recovery</Link>
        </Panel>}
        <DeveloperActions execution={data} />
        <Panel><PanelTitle icon={Server} title="Response" meta={data.simulatedStatus ? `HTTP ${data.simulatedStatus}` : 'No HTTP response'} /><div className="space-y-4 p-5"><div className="flex items-center gap-3"><span className={`mono-data text-2xl font-semibold ${success ? 'text-primary' : 'text-destructive'}`}>{data.simulatedStatus ?? '—'}</span><span className="text-xs text-muted-foreground">{data.failureType === 'none' ? 'no fault injected' : data.failureType.replaceAll('_', ' ')}</span></div><CodeBlock title="Response headers" data={data.responseHeaders} /><div><div className="mb-2 text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">Recorded response body</div><CodeBlock title="Response body" data={data.responseBody} empty="No response body returned" /></div></div></Panel>
      </div>
      <div className="min-w-0 space-y-6">
        <Panel><PanelTitle icon={GitBranch} title={measured ? "Execution timeline" : "Legacy timeline (illustrative)"} meta={`${data.timeline?.length ?? 0} events`} /><div className="p-5">{data.timeline?.length ? <div className="relative space-y-0 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-px before:bg-border">{data.timeline.map((event, index) => <div key={`${event.label}-${index}`} className="relative flex gap-4 py-3"><span className={`z-10 mt-1.5 size-2 shrink-0 rounded-full border-2 border-card ${event.tone === 'danger' ? 'bg-destructive' : event.tone === 'warning' ? 'bg-accent' : event.tone === 'success' ? 'bg-primary' : 'bg-muted-foreground'}`} /><div className="min-w-0"><p className="text-xs font-semibold">{event.label}</p><p className="mt-1 font-mono text-[10px] text-muted-foreground">{event.elapsedMs !== undefined ? `+${event.elapsedMs} ms` : formatDate(event.timestamp)}</p></div></div>)}</div> : <EmptyState icon={GitBranch} title="No timeline events" description="The API returned an execution without timeline details." />}</div></Panel>
        <Panel><PanelTitle icon={ArrowRight} title="Request" meta="received by simulator" /><div className="space-y-4 p-5"><div className="flex items-center gap-3"><Badge>{data.method}</Badge><span title={data.url} className="min-w-0 break-all font-mono text-xs">{data.url}</span></div><div className="grid gap-4 sm:grid-cols-2"><CodeBlock title="Headers" data={data.requestHeaders} /><CodeBlock title="Query" data={data.requestQuery} /></div><CodeBlock title="Body" data={data.requestBody} /></div></Panel>
      </div>
    </div>
  </>;
}
function ExecutionInspector() { const params = useParams<{ id: string }>(); return <Inspector id={Number(params.id)} />; }

function Replay() {
  const params = useParams<{ id: string }>();
  const executionId = Number(params.id);
  const { data: execution, isLoading, isError, error, refetch } = useGetExecution(executionId, { query: { queryKey: getGetExecutionQueryKey(executionId) } });
  const parentId = execution?.simulationId ?? 0;
  const { data: parent } = useGetSimulation(parentId, { query: { enabled: !!parentId, queryKey: getGetSimulationQueryKey(parentId) } });
  const replay = useReplayExecution();
  const [, setLocation] = useLocation();
  const [mode, setMode] = useState<NonNullable<ReplayInput['mode']> | null>(null);
  const [failureType, setFailureType] = useState<FailureType | ''>('');
  const [statusCode, setStatusCode] = useState('');
  const [latencyMs, setLatencyMs] = useState('');
  const [responseBody, setResponseBody] = useState('');
  const [seed, setSeed] = useState('');
  if (isLoading) return <WorkspaceLoader />;
  if (isError) return <QueryError message={errorText(error)} retry={() => refetch()} />;
  if (!execution) return <QueryError message="Execution not found." retry={() => refetch()} />;
  const legacyExecution = execution.seed === null;
  const selectedMode = mode ?? (legacyExecution ? 'reexecute' : 'reproduce');
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const data: ReplayInput = selectedMode === 'reproduce' ? { mode: selectedMode } : {
      mode: selectedMode,
      failureType: failureType || undefined,
      statusCode: statusCode ? Number(statusCode) : undefined,
      latencyMs: latencyMs ? Number(latencyMs) : undefined,
      responseBody: responseBody || undefined,
      seed: seed ? Number(seed) : undefined,
    };
    replay.mutate({ id: executionId, data }, {
      onSuccess: next => {
        refreshExecutionViews(next.simulationId);
        setLocation(`/executions/${next.id}`);
      },
    });
  };
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Simulations', href: '/simulations' }, { label: 'Executions', href: `/executions/${execution.id}` }, { label: 'Replay' }]} title="Replay editor" description="Reproduce the stored decision without upstream calls, or reexecute against the latest simulation configuration." actions={<Link href={`/executions/${execution.id}`} data-testid="link-replay-source" className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-xs font-semibold text-muted-foreground shadow-sm hover:bg-secondary hover:text-foreground"><ArrowLeft size={14} /> Source execution</Link>} /><form onSubmit={submit} className="grid gap-6 xl:grid-cols-[1fr_330px]"><Panel><PanelTitle icon={RefreshCw} title="Override decision" meta="override fields apply in reexecute mode" /><div className="grid gap-5 p-5 sm:grid-cols-2"><Field label="Replay mode" hint="Reproduce uses the stored seed and snapshot. Reexecute uses the latest scenario."><select data-testid="select-replay-mode" value={selectedMode} onChange={event => setMode(event.target.value === 'reexecute' ? 'reexecute' : 'reproduce')} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm"><option value="reproduce" disabled={legacyExecution}>Reproduce — stored config, no upstream</option><option value="reexecute" disabled={!parent?.canManage}>Reexecute — latest config, may call upstream</option></select>{parent && !parent.canManage && <p className="mt-2 text-xs">Only the owner can reexecute live requests.</p>}{legacyExecution && <p className="mt-2 text-xs text-muted-foreground">This older execution has no saved replay seed; reexecute uses the current simulation settings.</p>}</Field><Field label="Failure mode"><select data-testid="select-replay-failure-type" value={failureType} onChange={e => setFailureType(failureOptions.find(([value]) => value === e.target.value)?.[0] ?? '')} disabled={selectedMode === 'reproduce'} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"><option value="">Use scenario default</option>{failureOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></Field><Field label="Status code"><Input data-testid="input-replay-status-code" value={statusCode} onChange={e => setStatusCode(e.target.value)} disabled={selectedMode === 'reproduce'} type="number" placeholder="Scenario default" /></Field><Field label="Latency" hint="milliseconds"><Input data-testid="input-replay-latency" value={latencyMs} onChange={e => setLatencyMs(e.target.value)} disabled={selectedMode === 'reproduce'} type="number" placeholder="Scenario default" /></Field><Field label="Custom seed" hint={selectedMode === 'reproduce' ? 'Reproduce always uses the stored seed.' : 'Blank generates a secure random seed.'}><Input data-testid="input-replay-seed" value={seed} onChange={e => setSeed(e.target.value)} type="number" min="0" max="4294967295" disabled={selectedMode === 'reproduce'} placeholder={selectedMode === 'reproduce' ? 'Stored seed' : 'Generated automatically'} /></Field><div className="sm:col-span-2"><Field label="Custom injection response" hint="blank uses scenario default"><Textarea data-testid="input-replay-response-body" rows={12} value={responseBody} onChange={e => setResponseBody(e.target.value)} disabled={selectedMode === 'reproduce'} /></Field></div></div></Panel><div className="space-y-6"><Panel><PanelTitle icon={Globe2} title="Request snapshot" /><div className="space-y-4 p-5"><ConfigValue label="Method" value={execution.method} mono /><ConfigValue label="URL" value={execution.url} mono /><ConfigValue label="Source" value={`Execution #${execution.id}`} /></div></Panel><div className="rounded-xl border border-accent/35 bg-accent/10 p-5"><div className="flex items-center gap-2 text-xs font-semibold text-accent-foreground"><AlertTriangle size={14} /> Replay is a new execution</div><p className="mt-2 text-xs leading-5 text-accent-foreground/75">{selectedMode === 'reproduce' ? 'Repeats the saved decision offline. For forwarded requests, FaultLine reuses the recorded upstream result and measures this run separately.' : 'Uses the latest simulation configuration and may call upstream. Overrides affect only this new execution.'}</p>{replay.isError && <p role="alert" className="mt-3 text-xs text-destructive">{errorText(replay.error)}</p>}<Button type="submit" disabled={replay.isPending || (selectedMode === 'reexecute' && !parent?.canManage)} data-testid="button-run-replay" className="mt-5 w-full">{replay.isPending ? <RefreshCw size={14} className="animate-spin" /> : <Play size={14} />} Run replay</Button></div></div></form></>;
}

function ExecutionRecovery() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, isError, error, refetch } = useGetExecution(Number(id));
  if (isLoading) return <WorkspaceLoader />;
  if (isError || !data) return <QueryError message={errorText(error)} retry={() => refetch()} />;
  if (!recoveryDraft(data)) return <Link href={`/executions/${data.id}`}>This execution succeeded. Return to the trace.</Link>;
  return <Recovery key={data.id} source={data} />;
}

function Recovery({ source }: { source?: Execution }) {
  const { data: simulations = [], isLoading, isError, error, refetch } = useListSimulations();
  const [simulationId, setSimulationId] = useState(source ? String(source.simulationId) : '');
  const [seed, setSeed] = useState('');
  const [attachCapturedAuthentication, setAttachCapturedAuthentication] = useState(false);
  const [authContextId, setAuthContextId] = useState('');
  const [steps, setSteps] = useState(() => (source && recoveryDraft(source)) || [draftStep({ failureType: 'http_503' })]);
  const [result, setResult] = useState<RecoveryWorkflowResult | { error: string; executions: Execution[] } | null>(null);
  const workflow = useCreateRecoveryWorkflow();
  const save = useUpdateSimulation();
  const [saveAction, setSaveAction] = useState<'save' | 'clear' | null>(null);
  const selected = simulations.find(simulation => String(simulation.id) === simulationId);
  const requestPath = selected?.dashboardRequestPath?.trim();
  const validPath = Boolean(requestPath && validDashboardPath(requestPath));
  const plan = buildPlan(steps, Boolean(selected?.forwardRequest));
  const baseSeed = parseRunSeed(seed);

  function persistWorkflow() {
    if (!selected || !saveAction || (!plan && saveAction === 'save')) return;
    const next = saveAction === 'clear' ? [] : plan?.workflow;
    setSaveAction(null);
    save.mutate({ id: selected.id, data: { workflow: next } }, {
      onSuccess: updated => {
        queryClient.setQueryData<Simulation[]>(getListSimulationsQueryKey(), previous =>
          previous?.map(simulation => simulation.id === updated.id ? updated : simulation));
        void queryClient.invalidateQueries({ queryKey: getGetSimulationQueryKey(updated.id) });
        void queryClient.invalidateQueries({ queryKey: getListSimulationsQueryKey() });
      },
    });
  }

  function selectSimulation(id: string) {
    save.reset();
    const saved = simulations.find(simulation => String(simulation.id) === id)?.workflow;
    const fromSource = source && id === String(source.simulationId) ? recoveryDraft(source) : null;
    setSteps(fromSource ?? (saved?.length ? saved.map(draftStep) : [draftStep({ failureType: 'http_503' })]));
    setSimulationId(id);
    setAuthContextId('');
    setAttachCapturedAuthentication(false);
    setResult(null);
  }

  function updateStep(index: number, patch: Partial<ReturnType<typeof draftStep>>) {
    setSteps(current => current.map((step, i) => i === index ? { ...step, ...patch } : step));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !validPath || !plan || baseSeed === null || workflow.isPending) return;
    if (attachCapturedAuthentication && !authContextId) {
      setResult({ error: 'Select a captured authentication context before starting recovery.', executions: [] });
      return;
    }
    setResult(null);
    workflow.mutate({ id: selected.id, data: {
      seed: baseSeed,
      attachCapturedAuthentication,
      authSourceExecutionId: attachCapturedAuthentication ? Number(authContextId) : undefined,
      workflow: plan.workflow,
    } }, {
      onSuccess: setResult,
      onError: error => {
        const partial = (error as { data?: { executions?: Execution[] } }).data?.executions;
        setResult({ error: errorText(error), executions: Array.isArray(partial) ? partial : [] });
      },
      onSettled: () => refreshExecutionViews(selected.id),
    });
  }

  if (isLoading) return <WorkspaceLoader />;
  if (isError) return <QueryError message={errorText(error)} retry={() => refetch()} />;
  return <>
    <PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Recovery' }]} title="Recovery workflows"
      description="Run ordered attempts. Recovery requires a failure or timeout followed by a final live 2xx response." />
    {source && simulationId === String(source.simulationId) && <div className="mb-5 rounded-lg border border-primary/25 bg-primary/5 p-4 text-sm">
      <Link className="font-semibold text-primary" href={`/executions/${source.id}`}>Draft from execution #{source.id}</Link>
      <p className="mt-1 text-xs leading-5">These are new attempts using the current simulation settings. The original execution is excluded from the verdict. FaultLine runs these attempts itself, so they do not measure your client’s retry policy. Running the draft leaves your saved workflow unchanged.</p>
    </div>}
    {saveAction && <ConfirmModal
      title={saveAction === 'save' ? 'Save these workflow steps?' : 'Clear saved workflow?'}
      message={saveAction === 'save'
        ? 'This replaces the saved workflow. Single runs and proxy requests will default to the first step. Your seed and authentication selection stay private to this run.'
        : 'Single runs and proxy requests will use the simulation’s original rule. The steps stay in the editor for this session.'}
      confirmLabel={saveAction === 'save' ? 'Confirm save' : 'Confirm clear'}
      onConfirm={persistWorkflow} onCancel={() => setSaveAction(null)} />}
    <form onSubmit={submit} onChange={() => { setResult(null); save.reset(); }}>
      <fieldset disabled={workflow.isPending || save.isPending} className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel className="overflow-hidden">
          <PanelTitle icon={GitBranch} title="Workflow steps" meta="ordered execution" />
          <div className="space-y-5 p-5 md:p-6">
            <Field label="Simulation">
              <select data-testid="select-recovery-simulation" value={simulationId} onChange={event => selectSimulation(event.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm">
                <option value="">{simulations.length === 0 ? 'No simulations yet' : 'Choose a simulation'}</option>
                {simulations.map(sim => <option key={sim.id} value={sim.id}>{sim.name}</option>)}
              </select>
            </Field>
            {!simulations.length && <Link href="/simulations/new" className="text-xs font-semibold text-primary">Create a simulation</Link>}
            {selected && <div className="space-y-2 rounded-lg border border-border bg-secondary/20 p-4 text-xs text-muted-foreground">
              <p className="break-all font-mono text-foreground">{selected.method} {requestPath || 'Request path not configured'}</p>
              <p>Uses the saved headers, query parameters and body. Each step sets its own fault.</p>
              {Boolean(selected.workflow?.length) && <p>Saved workflow active. Edits apply to this run until you save them.</p>}
              {!validPath && <p role="alert" className="text-destructive">Set a valid Dashboard Request Path first.</p>}
              <p>{selected.forwardRequest ? 'Forwarding enabled.' : 'Forwarding is off. Responses are simulated.'}{' '}
                {selected.canManage ? <><Link href={`/simulations/${selected.id}/edit`} className="font-semibold text-primary">Edit simulation</Link></> : null}
              </p>
            </div>}
            {selected?.canManage ? <><div className="rounded-lg border border-border p-4">
              <Toggle checked={attachCapturedAuthentication} onChange={checked => {
                setResult(null);
                setAttachCapturedAuthentication(checked);
                if (!checked) setAuthContextId('');
              }} label="Attach captured authentication" testId="toggle-recovery-attach-authentication" />
              {attachCapturedAuthentication && <div className="mt-4">
                <AuthContextSelector simulationId={selected.id} id="recovery-auth-context" selectedId={authContextId} onChange={setAuthContextId} enabled />
              </div>}
            </div></> : null}
            {steps.map((step, index) => <div key={index} className="rounded-xl border border-border bg-background p-4 shadow-sm md:p-5">
              <div className="mb-4 flex items-center justify-between">
                <span className="eyebrow text-muted-foreground">Attempt group {index + 1}</span>
                {steps.length > 1 && <button type="button" className="text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => { setResult(null); save.reset(); setSteps(current => current.filter((_, i) => i !== index)); }}>Remove</button>}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Failure mode">
                  <select value={step.failureType} onChange={event => updateStep(index, {
                    failureType: event.target.value as FailureType, statusCode: undefined,
                  })} className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs">
                    {failureOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Field>
                <Field label="Attempts"><Input type="number" required min="1" max="100" value={step.attempts}
                  onChange={event => updateStep(index, { attempts: event.target.value })} /></Field>
                <Field label="Latency (ms)"><Input type="number" min="0" max="120000" placeholder="Inherit" value={step.latencyMs}
                  onChange={event => updateStep(index, { latencyMs: event.target.value })} /></Field>
              </div>
              {step.statusCode != null && <p className="mt-2 text-xs text-muted-foreground">Saved HTTP override {step.statusCode}</p>}
            </div>)}
            <Button type="button" variant="secondary" disabled={steps.length >= 100} onClick={() => {
              setResult(null);
              save.reset();
              setSteps(current => [...current, draftStep({ failureType: 'none' })]);
            }} className="w-full border-dashed sm:w-auto"><Plus size={14} /> Add step</Button>
            {selected?.canManage && <div className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" disabled={!plan} onClick={() => setSaveAction('save')}>
                  {save.isPending ? 'Saving…' : 'Save workflow'}
                </Button>
                {Boolean(selected.workflow?.length) && <Button type="button" variant="ghost"
                  onClick={() => setSaveAction('clear')}>Clear saved workflow</Button>}
              </div>
              {save.isError && <p role="alert" className="text-xs text-destructive">{errorText(save.error)}</p>}
              {save.isSuccess && <p role="status" className="text-xs text-muted-foreground">
                {save.data.workflow?.length ? 'Workflow saved.' : 'Saved workflow cleared.'}
              </p>}
            </div>}
          </div>
        </Panel>
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelTitle icon={SlidersHorizontal} title="Run settings" />
            <div className="space-y-4 p-5">
              <Field label="Custom seed" hint="optional"><Input inputMode="numeric" value={seed}
                onChange={event => setSeed(event.target.value)} placeholder="Generated automatically" /></Field>
              {baseSeed === null && <p role="alert" className="text-xs text-destructive">Use a whole number from 0 to 4294967295.</p>}
              {!plan && <p role="alert" className="text-xs text-destructive">Use 1–100 total attempts and delays of 0–120000 ms.</p>}
              {selected && plan && <div className="space-y-2 text-xs text-muted-foreground">
                <p>{plan.attempts} {plan.attempts === 1 ? 'attempt' : 'attempts'} · {plan.upstreamCalls} planned upstream {plan.upstreamCalls === 1 ? 'call' : 'calls'}</p>
                {plan.upstreamCalls > 0 && selected.method !== 'GET' &&
                  <p className="text-accent-foreground">Repeated {selected.method} requests can change upstream data. Use a test target.</p>}
              </div>}
              <Button type="submit" disabled={!selected || !validPath || !plan || baseSeed === null || workflow.isPending} className="w-full">
                {workflow.isPending ? 'Running…' : 'Run recovery workflow'} <Play size={14} />
              </Button>
            </div>
          </Panel>
          {result && <Panel className="min-w-0 overflow-hidden">
            <PanelTitle icon={History} title="Attempt history" meta={`${result.executions.length} recorded`} />
            {'error' in result
              ? <p role="alert" className="border-b border-destructive/20 bg-destructive/5 px-4 py-3 text-xs text-destructive">{result.error}</p>
              : <div role="status" className="space-y-3 border-b border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge tone={result.recovered ? 'good' : result.outcome === 'failed' || result.authenticationFailure ? 'bad' : 'warn'}>
                      {outcomeLabels[result.outcome]}
                    </Badge>
                    <span className="mono-data text-xs">Seed {result.seed}</span>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">{result.message}</p>
                </div>}
            <div className="divide-y divide-border">
              {result.executions.map(execution => <RecoveryExecutionRow key={execution.id} execution={execution} />)}
            </div>
          </Panel>}
        </div>
      </fieldset>
    </form>
  </>;
}

function RecoveryExecutionRow({ execution }: { execution: Execution }) {
  const statusTone = execution.status;
  const statusClasses = statusTone === 'success' ? 'border-[hsl(var(--chart-5)/.3)] bg-[hsl(var(--chart-5)/.1)] text-[hsl(var(--chart-5))]' : statusTone === 'timeout' ? 'border-accent/35 bg-accent/10 text-accent-foreground' : 'border-destructive/30 bg-destructive/10 text-destructive';
  const statusTextClass = statusTone === 'success' ? 'text-[hsl(var(--chart-5))]' : statusTone === 'timeout' ? 'text-accent-foreground' : 'text-destructive';
  const traceOutcome = execution.timeline?.find(event => event.label === 'Upstream not called' || event.label === 'Upstream request failed' || event.label?.startsWith('Upstream responded with HTTP '))?.label;
  const failureWasInjected = execution.failureType !== 'none' && execution.failureType !== 'latency';
  const traceSummary = traceOutcome === 'Upstream not called' ? failureWasInjected ? 'Injected failure before upstream execution' : 'Upstream not called (forwarding disabled)' : traceOutcome === 'Upstream request failed' ? 'Upstream completion uncertain — inspect the trace before retrying' : traceOutcome;
  return <Link href={`/executions/${execution.id}`} data-testid={`link-execution-${execution.id}`} className="group flex w-full min-w-0 items-center gap-4 overflow-hidden px-5 py-4 hover:bg-secondary/45"><span className={`flex size-7 shrink-0 items-center justify-center rounded-lg border ${statusClasses}`}><span className="sr-only">{statusTone}</span>{statusTone === 'success' ? <Check size={14} /> : statusTone === 'timeout' ? <Clock3 size={14} /> : <X size={14} />}</span><span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-2"><span className="mono-data shrink-0 text-[11px] font-semibold">{execution.method}</span><span title={execution.url} className="min-w-0 truncate font-mono text-xs text-muted-foreground">{execution.url}</span></span><span className="mt-1 block text-[11px] text-muted-foreground">{formatDate(execution.createdAt)} <span className="mx-1 text-border">/</span> {execution.failureType === 'none' ? 'no fault injected' : execution.failureType.replaceAll('_', ' ')} <span className="mx-1 text-border">/</span> <span className="font-semibold text-foreground/70">{execution.source === 'external' ? 'external app' : 'dashboard run'}</span></span>{traceSummary && <span className="mt-1 block text-[11px] text-muted-foreground">{traceSummary}</span>}</span><span className="ml-auto shrink-0 border-l border-border bg-card py-1 pl-3 text-right"><span className={`mono-data block text-xs font-semibold ${statusTextClass}`}>{execution.simulatedStatus ?? '—'}</span><span className="mono-data text-[10px] text-muted-foreground">{execution.actualLatencyMs}ms</span></span><ChevronRight size={15} className="shrink-0 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" /></Link>;
}

function Compare({ id }: { id: number }) {
  const { data: source } = useGetExecution(id, { query: { queryKey: getGetExecutionQueryKey(id) } });
  const { data: executions = [] } = useListExecutions(source?.simulationId ?? 0, { query: { enabled: Boolean(source?.simulationId), queryKey: getListExecutionsQueryKey(source?.simulationId ?? 0) } });
  const comparableExecutions = executions.filter(execution => execution.id !== id);
  const compare = useCompareExecutions();
  const [otherId, setOtherId] = useState('');
  const [result, setResult] = useState<ExecutionComparison | null>(null);
  const submit = (event: React.FormEvent) => { event.preventDefault(); if (otherId) compare.mutate({ id, data: { replayExecutionId: Number(otherId) } }, { onSuccess: setResult }); };
  return <><PageHeading breadcrumbs={[{ label: 'Workspace' }, { label: 'Execution comparison' }]} title="Compare executions" description="Compare outcomes and event order. Latency is shown separately so timestamps alone never count as a change." /><Panel><PanelTitle icon={GitCompare} title="Select executions" meta={`source #${id}`} /><form onSubmit={submit} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end"><Field label="Compare with" className="flex-1"><select value={otherId} onChange={e => { setOtherId(e.target.value); setResult(null); compare.reset(); }} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm"><option value="">Choose an execution</option>{comparableExecutions.map(execution => <option key={execution.id} value={execution.id}>#{execution.id} · {execution.status} · {execution.actualLatencyMs}ms</option>)}</select>{comparableExecutions.length === 0 && <p className="mt-2 text-xs text-muted-foreground">No other executions available to compare. <Link href={`/simulations/${source?.simulationId}`} className="font-semibold text-primary">Open simulation</Link> to run another.</p>}</Field><Button type="submit" disabled={!otherId || compare.isPending}>{compare.isPending ? 'Comparing…' : 'Compare runs'} <GitCompare size={14} /></Button></form>{compare.isError && <p role="alert" className="px-5 pb-4 text-xs text-destructive">{errorText(compare.error)}</p>}</Panel>{result && <div className="mt-6 grid gap-6 lg:grid-cols-2"><Panel><PanelTitle icon={GitCompare} title="Difference summary" meta="original → selected" /><div className="grid gap-3 p-5 sm:grid-cols-2">{[['Outcome or HTTP status', result.differences.status ? 'Changed' : 'Same'], ['Latency', `${result.original.actualLatencyMs}ms → ${result.replay.actualLatencyMs}ms (${result.differences.latencyMs >= 0 ? '+' : ''}${result.differences.latencyMs}ms)`], ['Failure type', result.differences.failureType ? 'Changed' : 'Same'], ['Response body', result.differences.response ? 'Changed' : 'Same'], ['Event sequence', result.differences.timeline ? 'Changed' : 'Same']].map(([label, value]) => <div key={label} className="rounded-lg border border-border p-3"><div className="eyebrow text-muted-foreground">{label}</div><div className="mt-1 text-sm font-semibold">{value}</div></div>)}</div></Panel><Panel><PanelTitle icon={History} title="Execution details" /><div className="grid gap-4 p-5 sm:grid-cols-2"><div><div className="eyebrow text-muted-foreground">Original</div><div className="mt-2 text-sm">#{result.original.id} · {result.original.status} · {result.original.simulatedStatus ?? "No HTTP response"}</div><CodeBlock title="Response" data={result.original.responseBody} /></div><div><div className="eyebrow text-muted-foreground">Selected</div><div className="mt-2 text-sm">#{result.replay.id} · {result.replay.status} · {result.replay.simulatedStatus ?? "No HTTP response"}</div><CodeBlock title="Response" data={result.replay.responseBody} /></div></div></Panel></div>}</>;
}

function Router() {
  return <RoutedErrorBoundary><Shell><Switch>
    <Route path="/" component={Dashboard} />
    <Route path="/simulations/new" component={() => <SimulationEditor />} />
    <Route path="/simulations/:id/edit" component={() => <SimulationEditor edit />} />
    <Route path="/simulations/:id" component={SimulationDetail} />
    <Route path="/simulations" component={Simulations} />
    <Route path="/recovery" component={() => <Recovery />} />
    <Route path="/executions/:id/recovery" component={ExecutionRecovery} />
    <Route path="/settings" component={SettingsPage} />
    <Route path="/executions/:id/compare" component={() => { const params = useParams<{ id: string }>(); return <Compare id={Number(params.id)} />; }} />
    <Route path="/executions/:id/replay" component={Replay} />
    <Route path="/executions/:id" component={ExecutionInspector} />
    <Route component={NotFound} />
  </Switch></Shell></RoutedErrorBoundary>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
<QueryClientProvider client={queryClient}>
  <AuthGate>
  <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
  </TooltipProvider>
  </AuthGate>
  </QueryClientProvider>
  );
}

export default App;
