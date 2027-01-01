import { Check, ChevronRight, Clock3, History, Play, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';

import type { Execution } from '@workspace/api-client-react';

export function SimulationExecutionList({
  executions,
  formatDate,
  onRun,
}: {
  executions: Execution[];
  formatDate: (value?: string | null) => string;
  onRun: () => void;
}) {
  return (
    <section className="surface-panel flex min-w-0 flex-col rounded-xl border border-border bg-card shadow-sm max-h-[60vh] lg:max-h-[calc(100dvh-6rem)]">
      <div className="panel-title flex items-center justify-between px-5 py-3.5">
        <div className="flex items-center gap-2.5"><History size={14} className="text-primary" /><h2>Recent executions</h2></div>
        <div className="eyebrow text-muted-foreground">{executions.length} latest</div>
      </div>
      {executions.length === 0 ? (
        <div className="px-6 py-14 text-center">
          <History size={22} className="mx-auto text-muted-foreground/50" />
          <p className="mx-auto mt-3 max-w-sm text-xs leading-5 text-muted-foreground">No executions yet. Click Run now.</p>
          <div className="mt-4"><Button onClick={onRun} data-testid="button-empty-run"><Play size={13} /> Run now</Button></div>
        </div>
      ) : (
        <div className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain scroll-smooth scrollbar-thin" data-testid="simulation-executions-scroll">
          <div className="min-w-0 divide-y divide-border">
            {executions.map((execution) => <SimulationRunRow key={execution.id} execution={execution} formatDate={formatDate} />)}
          </div>
        </div>
      )}
    </section>
  );
}

function SimulationRunRow({ execution, formatDate }: { execution: Execution; formatDate: (value?: string | null) => string }) {
  const statusTone = execution.status;
  const statusClasses = statusTone === 'success' ? 'border-[hsl(var(--chart-5)/.3)] bg-[hsl(var(--chart-5)/.1)] text-[hsl(var(--chart-5))]' : statusTone === 'timeout' ? 'border-accent/35 bg-accent/10 text-accent-foreground' : 'border-destructive/30 bg-destructive/10 text-destructive';
  const statusTextClass = statusTone === 'success' ? 'text-[hsl(var(--chart-5))]' : statusTone === 'timeout' ? 'text-accent-foreground' : 'text-destructive';

  return (
    <Link href={`/executions/${execution.id}`} data-testid={`link-execution-${execution.id}`} className="group flex w-full items-stretch gap-4 pl-5 hover:bg-secondary focus-visible:bg-secondary">
      <span className={`my-4 flex size-7 shrink-0 items-center justify-center self-center rounded-lg border ${statusClasses}`}><span className="sr-only">{statusTone}</span>{statusTone === 'success' ? <Check size={14} /> : statusTone === 'timeout' ? <Clock3 size={14} /> : <X size={14} />}</span>
      <span className="min-w-0 flex-1 self-center overflow-hidden py-4"><span className="flex min-w-0 items-center gap-2"><span className="mono-data shrink-0 text-[11px] font-semibold">{execution.method}</span><span title={execution.url} className="min-w-0 whitespace-nowrap truncate font-mono text-xs text-muted-foreground">{execution.url}</span></span><span className="mt-1 block text-[11px] text-muted-foreground"><span className="font-mono text-foreground">#{execution.id}</span> · {formatDate(execution.createdAt)} <span className="mx-1 text-border">/</span> {execution.failureType === 'none' ? 'no fault injected' : execution.failureType.replaceAll('_', ' ')} <span className="mx-1 text-border">/</span> <span className="font-semibold text-foreground/70">{execution.source === 'external' ? 'external app' : 'dashboard run'}</span></span></span>
      <span className="sticky right-0 z-10 ml-auto flex flex-[0_0_82px] items-center justify-between gap-2 border-l border-border bg-card py-2 pl-2.5 pr-3 text-right shadow-[-6px_0_10px_-10px_rgba(0,0,0,0.45)] group-hover:bg-secondary group-focus-visible:bg-secondary"><span><span className={`mono-data block text-xs font-semibold ${statusTextClass}`}>{execution.simulatedStatus ?? '—'}</span><span className="mono-data text-[10px] text-muted-foreground">{execution.actualLatencyMs}ms</span></span><ChevronRight size={15} className="shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" /></span>
    </Link>
  );
}
