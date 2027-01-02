import { useEffect, useRef, useState } from 'react';
import { CopyAction } from './copy-action';
import { ClientGuide } from './client-guide';
import { supportsGuide } from '@/lib/guided-client';
import { Code2, KeyRound, RefreshCw, X } from 'lucide-react';
import { Link } from 'wouter';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  customFetch, getClientRetryReport, getGetIntegrationQueryKey, getGetIntegrationUrl, getGetSimulationQueryKey,
  getListSimulationsQueryKey, useGetIntegration, type IntegrationStatus, type Simulation,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { browserOrigin, clientExample, deliveryState, type DeliveryWatch, requestUrl, suggestedPath, type Client } from '@/lib/client-connection';

type Props = {
  simulation: Simulation;
  base: string;
  refresh: (id: number) => void;
  formatDate: (value?: string | null) => string;
};

const clients: Client[] = ['cURL', 'Node.js', 'Browser'];
const hints: Record<Client, string> = {
  cURL: 'Paste into Bash. Enter the token at the hidden prompt or set FAULTLINE_TOKEN first.',
  'Node.js': 'Set FAULTLINE_TOKEN on your server. Run with Node.js 18 or later.',
  Browser: 'Use a trusted local test page. Enter a disposable token at the prompt and revoke it after testing. Keep permanent tokens on a server.',
};
const inputStyle = 'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-mono text-xs focus:border-primary focus:outline-none';

export function IntegrationPanel({ simulation, base, refresh, formatDate }: Props) {
  const { id } = simulation;
  const [manual, setManual] = useState(false);
  const guideAvailable = supportsGuide(simulation) && typeof crypto.randomUUID === 'function';
  const guided = guideAvailable && !manual;
  const panel = useRef<HTMLElement>(null);
  const api = getGetIntegrationUrl(id);
  const cache = useQueryClient();
  const queryKey = getGetIntegrationQueryKey(id);
  const [client, setClient] = useState<Client>('cURL');
  const [path, setPath] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');
  const [token, setToken] = useState('');
  const [confirm, setConfirm] = useState<'regenerate' | 'revoke' | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [checked, setChecked] = useState(false);
  const [watch, setWatch] = useState<DeliveryWatch | null>(null);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState('');
  const query = useGetIntegration(id, { query: {
    queryKey, retry: false,
    refetchInterval: watch ? 3000 : false,
  } });
  const { credential, lastRequest, allowedOrigins = [] } = query.data ?? {};
  useEffect(() => {
    if (query.data && new URLSearchParams(window.location.search).get('review') === 'client') {
      panel.current?.scrollIntoView({ block: 'start' });
    }
  }, [query.isLoading]);
  const previous = useRef<number | null | undefined>(undefined);
  const latestId = lastRequest?.id ?? null;
  useEffect(() => {
    if (!query.data) return;
    if (latestId && previous.current !== undefined && previous.current !== latestId) refresh(id);
    previous.current = latestId;
  }, [id, latestId, query.data, refresh]);

  useEffect(() => {
    if (!watch) return;
    const state = deliveryState(watch, credential, latestId, Date.now());
    if (query.isError || state !== 'waiting') {
      setWatch(null);
      if (query.isError || state === 'inactive') setNotice('Watch stopped. Check your current token and try again.');
      else if (state === 'timeout') setNotice('No new delivery confirmed in 60 seconds. Check again if the request is still running.');
      else setNotice(`New client request recorded as execution #${latestId}.`);
      return;
    }
    const timer = window.setTimeout(() => {
      setWatch(null);
      setNotice('No new delivery confirmed in 60 seconds. Check again if the request is still running.');
    }, watch.deadline - Date.now());
    return () => window.clearTimeout(timer);
  }, [watch, credential, latestId, query.isError]);

  async function startWatch() {
    setChecked(false);
    setNotice('');
    setStarting(true);
    // Establish a fresh baseline so a cached execution cannot confirm a new delivery.
    const result = await query.refetch();
    setStarting(false);
    const current = result.data?.credential;
    if (!result.isSuccess || !current || current.id !== credential?.id) {
      setNotice('Could not start watching. Check the current token and try again.');
      return;
    }
    setWatch({ credentialId: current.id, baselineId: result.data.lastRequest?.id ?? 0, deadline: Date.now() + 60000 });
  }

  const expired = !!credential && Date.parse(credential.expiresAt) <= Date.now();
  const active = !!credential && !expired;
  const route = path ?? (simulation.dashboardRequestPath?.trim() || suggestedPath(simulation.targetUrl) || '/');
  const url = requestUrl(base, route);
  const workflow = !!simulation.workflow?.length;
  const example = url ? clientExample(client, url, simulation.method, workflow) : '';
  const normalized = browserOrigin(origin);

  async function perform(action: () => Promise<void>) {
    setWatch(null);
    setNotice('');
    setBusy(true);
    setProblem('');
    try {
      await cache.cancelQueries({ queryKey });
      await action();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not update this connection.');
      await query.refetch();
    } finally {
      setBusy(false);
    }
  }

  function changeToken(action: 'issue' | 'regenerate' | 'revoke') {
    setConfirm(null);
    void perform(async () => {
      const path = action === 'issue' ? '/token' : '/token/' + action;
      const result = await customFetch<{ token: string; credential: IntegrationStatus['credential'] } | null>(api + path, {
        method: 'POST', headers: action === 'issue' ? { 'If-None-Match': '*' } : {},
      });
      // The token itself lives only in this dialog, never in the shared query cache.
      setToken(result?.token ?? '');
      setChecked(false);
      cache.setQueryData<IntegrationStatus>(queryKey, {
        credential: result?.credential ?? null, lastRequest: null, allowedOrigins,
      });
    });
  }

  function saveOrigins(origins: string[]) {
    void perform(async () => {
      const result = await customFetch<{ allowedOrigins: string[] }>(api + '/origins', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ origins }),
      });
      cache.setQueryData<IntegrationStatus>(queryKey, current => current && { ...current, ...result });
      setOrigin('');
      void cache.invalidateQueries({ queryKey: getGetSimulationQueryKey(id) });
      void cache.invalidateQueries({ queryKey: getListSimulationsQueryKey() });
    });
  }

  if (query.isLoading) return <p role="status" className="p-4 text-xs">Checking token status…</p>;
  if (query.isError || !query.data) return <div role="alert" className="surface-panel rounded-xl p-5 text-sm">
    Connection settings unavailable. <button className="text-primary" onClick={() => void query.refetch()}>Try again</button>
  </div>;

  return <section ref={panel} id="connect-app" className="scroll-mt-20 surface-panel min-w-0 rounded-xl border border-border bg-card shadow-sm">
    <div className="panel-title flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
      <h2 className="flex items-center gap-2"><Code2 size={15} className="text-primary" />Connect your app</h2>
      <span className="eyebrow text-muted-foreground">{simulation.forwardRequest ? 'Forwarding on' : 'Simulation only'}</span>
    </div>
    <div className="divide-y divide-border px-5 text-xs leading-5">
      {guideAvailable && <div className="flex flex-wrap items-center justify-between gap-2 py-3">
        <strong>{guided ? 'Guided retry test' : 'Manual setup'}</strong>
        <button className="font-semibold text-primary hover:underline" type="button" onClick={() => {
          setWatch(null);
          setNotice('');
          setManual(!manual);
        }}>{guided ? 'Use your own client' : 'Show guided test'}</button>
      </div>}
      <div className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">1. Get a test token</h3>
          {active && credential
            ? <code className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-1"><KeyRound size={12} />{credential.keyPrefix}••••</code>
            : <Button size="sm" disabled={starting || busy} onClick={() => changeToken('issue')}>Generate token</Button>}
        </div>
        {expired && <p className="mt-2 text-destructive">This token expired. Generate a new one before connecting.</p>}
        {!active && <p className="mt-1 text-muted-foreground">Only this simulation accepts the token. You’ll see the full value once.</p>}
        {credential && <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">Manage token · expires {formatDate(credential.expiresAt)}</summary>
          <p className="my-2 break-words">Created {formatDate(credential.createdAt)} · Last authenticated {formatDate(credential.lastUsedAt)} · IP {credential.lastUsedIp || '—'}</p>
          <div className="flex gap-4">
            <button disabled={starting || busy} className="font-semibold text-foreground" onClick={() => setConfirm('regenerate')}>Regenerate</button>
            <button disabled={starting || busy} className="font-semibold text-destructive" onClick={() => setConfirm('revoke')}>Revoke</button>
          </div>
        </details>}
        {problem && <p role="alert" className="mt-2 text-destructive">{problem}</p>}
      </div>

      {guided ? <ClientGuide key={credential?.id ?? 'setup'} base={base} simulationId={id}
        credentialId={active ? credential?.id : undefined} refresh={refresh} /> : <>
      <div className="space-y-3 py-4">
        <h3 className="text-sm font-semibold">2. Send a request</h3>
        <div className="flex gap-1 rounded-lg bg-secondary p-1" role="group" aria-label="Client examples">
          {clients.map(item => <button key={item} type="button" aria-pressed={item === client}
            onClick={() => setClient(item)} className={`flex-1 rounded-md py-1.5 font-semibold ${item === client ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{item}</button>)}
        </div>
        <p className="text-muted-foreground">{hints[client]}</p>
        <details key={client} open={client === 'Browser'} className="text-muted-foreground">
          <summary className="cursor-pointer font-medium">Allowed browser origins ({allowedOrigins.length})</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {allowedOrigins.map(item => <span key={item} className="flex max-w-full items-center gap-2 rounded-md bg-secondary px-2 py-1">
              <span className="break-all font-mono">{item}</span>
              <button disabled={starting || busy} aria-label={`Remove ${item}`} onClick={() => saveOrigins(allowedOrigins.filter(value => value !== item))}><X size={13} /></button>
            </span>)}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={event => {
            event.preventDefault();
            if (normalized && !allowedOrigins.includes(normalized)) saveOrigins([...allowedOrigins, normalized]);
          }}>
            <input aria-label="Browser origin" placeholder="http://localhost:5173" value={origin} className={inputStyle} onChange={event => setOrigin(event.target.value)} />
            <Button size="sm" variant="outline" disabled={starting || busy || !normalized || allowedOrigins.includes(normalized)}>Add origin</Button>
          </form>
          <p className="mt-1">{normalized && allowedOrigins.includes(normalized) ? 'Already allowed.' : 'Add the exact origin of your browser app, including its port. Leave out paths.'}</p>
        </details>
        <label className="flex items-center gap-2"><span className="font-mono font-semibold text-primary">{simulation.method}</span>
          <input aria-label="Client request path" className={inputStyle} spellCheck={false} value={route} onChange={event => setPath(event.target.value)} />
        </label>
        {url ? <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-primary">
            <CopyAction label="Copy request URL" value={url} />
            <CopyAction label="Copy code" value={example} />
          </div>
          <pre tabIndex={0} className="code-surface scrollbar-thin max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg p-4 font-mono text-[11px] leading-5 text-teal-200"><code>{example}</code></pre>
        </> : <p role="alert" className="text-destructive">Use a relative path like /orders without a query, fragment or dot segments.</p>}
        <p className="text-muted-foreground">For your own client, replace its API base URL with the proxy base above. Keep your path and query. Send the token in <code>X-Faultline-Token</code>.</p>
        {workflow && <p className="text-muted-foreground">Increment <code>X-Faultline-Attempt</code> on each retry. Start at 1 for each new request.</p>}
        {simulation.method !== 'GET' && <p className="text-muted-foreground">{simulation.method === 'DELETE' ? 'This example sends no body.' : 'The example sends {} by default. Replace it with test data.'} {simulation.forwardRequest && <strong className="text-destructive">Forwarding can modify the target. Only use a test environment.</strong>}</p>}
      </div>

      <div className="space-y-2 py-4" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">3. Confirm delivery</h3>
          <div className="flex flex-wrap gap-2">
          {watch ? <Button size="sm" variant="outline" onClick={() => setWatch(null)}>Stop watching</Button>
            : <Button size="sm" disabled={!active || starting || busy || query.isFetching} onClick={startWatch}>
              {starting ? 'Checking latest request…' : 'Watch for next request'}
            </Button>}
          <Button size="sm" variant="outline" disabled={!active || starting || busy || query.isFetching} onClick={async () => {
            setNotice('');
            const result = await query.refetch();
            if (result.isSuccess) setChecked(true);
          }}><RefreshCw size={13} className={query.isFetching ? 'animate-spin' : ''} />Check for request</Button>
          </div>
        </div>
        {watch ? <p className="flex items-center gap-2 font-semibold text-primary">
          <span className="size-2 shrink-0 rounded-full bg-primary motion-safe:animate-pulse" />
          Watching for 60 seconds. Send a request from your client now.
        </p> : notice && <p className="font-semibold">{notice}</p>}
        {active && lastRequest ? <div className="rounded-lg border border-primary/25 bg-primary/5 p-3">
          <Link href={`/executions/${lastRequest.id}`} className="font-semibold text-primary">View execution #{lastRequest.id} →</Link>
          <p>{lastRequest.method} · {lastRequest.simulatedStatus === null ? lastRequest.status : `HTTP ${lastRequest.simulatedStatus} · ${lastRequest.status}`} · {formatDate(lastRequest.createdAt)}</p>
          <p className="text-muted-foreground">{watch ? 'Previous request on this token.' : 'Latest request recorded with this token.'} Match the ID to the response header.</p>
        </div> : !watch && !notice && <p className="text-muted-foreground">{checked ? 'No request recorded for this token yet. Check the URL, token and browser origin, then retry after the request finishes.' : 'Send a request from your client and check here. Dashboard runs and replays are excluded.'}</p>}
        <p className="text-muted-foreground">Even an injected error confirms delivery. Look for <code className="break-all">X-Faultline-Execution-Id</code>. Dropped connections have no response header. Check here instead.</p>
      </div>
      {active && credential && <RetryCheck key={credential.id} simulation={simulation} />}
      </>}
    </div>
    <Dialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(null); }}>
      <DialogContent>
        <DialogTitle>{confirm === 'revoke' ? 'Revoke token?' : 'Regenerate token?'}</DialogTitle>
        <DialogDescription>Every client using this token will immediately lose access.</DialogDescription>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="destructive" onClick={() => confirm && changeToken(confirm)}>{confirm === 'revoke' ? 'Revoke token' : 'Regenerate token'}</Button>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={!!token} onOpenChange={open => { if (!open) setToken(''); }}>
      <DialogContent onPointerDownOutside={event => event.preventDefault()}>
        <DialogTitle>Save your execution token</DialogTitle>
        <DialogDescription>Copy the token or both settings for your test server’s private .env file. Never commit this file. You won’t see the token again.</DialogDescription>
        <code className="break-all rounded-lg bg-secondary p-3 text-xs">{token}</code>
        <div className="flex flex-wrap items-center justify-between gap-3 text-primary">
          <CopyAction label="Copy token" value={token} />
          <CopyAction label="Copy .env settings" value={`FAULTLINE_BASE_URL=${base}\nFAULTLINE_TOKEN=${token}`} />
          <Button size="sm" onClick={() => setToken('')}>Continue to setup</Button>
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}

function RetryCheck({ simulation }: Pick<Props, 'simulation'>) {
  const [runId, setRunId] = useState<string>(() => crypto.randomUUID?.() ?? '');
  const [limit, setLimit] = useState('2');
  const [gap, setGap] = useState('0');
  const check = useMutation({
    mutationFn: () => getClientRetryReport(simulation.id, runId, {
      maxRetries: Number(limit), minGapMs: Number(gap),
    }),
    retry: false,
  });
  const input = 'mt-1 block w-full min-w-0 rounded-md border bg-background px-2 py-1.5';
  return <details className="py-4">
    <summary className="cursor-pointer text-sm font-semibold">Check client retries</summary>
    <p className="mt-2 text-muted-foreground">Use one run ID per operation. Add both headers alongside your token. Start at 1 and increase the attempt number on each retry.</p>
    <p className="mt-1">{simulation.workflow?.length
      ? 'Each number selects a saved workflow attempt. Include enough steps for every retry.'
      : 'Each attempt uses the same rule. To test recovery, save a workflow ending in No failure.'}
      {!simulation.forwardRequest && ' Forwarding is off. A simulated success cannot verify live recovery.'}</p>
    <form onSubmit={event => { event.preventDefault(); check.mutate(); }}>
      <fieldset disabled={check.isPending} className="mt-3 min-w-0 space-y-3" onChange={() => check.reset()}>
        <label className="block">X-Faultline-Run-Id
          <input className={input + ' font-mono'} required pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
            title="Enter a UUID" value={runId} onChange={e => setRunId(e.target.value.trim())} />
        </label>
        <div className="flex flex-wrap items-center gap-3 text-primary">
          {runId && <CopyAction label="Copy first attempt headers" value={`X-Faultline-Run-Id: ${runId}\nX-Faultline-Attempt: 1`} />}
          {typeof crypto.randomUUID === 'function' && <button type="button" className="font-semibold hover:underline"
            onClick={() => { check.reset(); setRunId(crypto.randomUUID()); }}>New run ID</button>}
        </div>
        <p>Increment <code>X-Faultline-Attempt</code> from 1 to 100. Check after your client finishes.</p>
        <div className="grid grid-cols-2 gap-3">
          <label>Max retries<input className={input} required type="number" min="0" max="99" value={limit} onChange={e => setLimit(e.target.value)} /></label>
          <label>Min gap (ms)<input className={input} required type="number" min="0" max="120000" value={gap} onChange={e => setGap(e.target.value)} /></label>
        </div>
        <Button size="sm" type="submit">{check.isPending ? 'Checking…' : 'Check retries'}</Button>
      </fieldset>
    </form>
    <div aria-live="polite">
      {check.isError && <p className="mt-3 text-destructive">Couldn’t read the report. Check the UUID and active token, then try again.</p>}
      {check.data && <div className="mt-3 rounded-lg border bg-secondary/40 p-3">
        <strong className="capitalize">{check.data.verdict}</strong>
        <p>{check.data.reason}</p>
        <ol className="divide-y">
          {check.data.attempts.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-x-2 py-2">
            <Link href={`/executions/${row.id}`} className="font-semibold text-primary">Attempt {row.attempt} ↗</Link>
            <span>{row.httpStatus === null ? row.status : `HTTP ${row.httpStatus}`} · {row.upstream ? 'Upstream' : 'Simulated'}</span>
            {row.gapMs !== null && <span>{row.gapMs < 0 ? 'Overlap or clock skew' : `${row.gapMs} ms gap`}</span>}
          </li>)}
        </ol>
      </div>}
    </div>
    <p className="mt-2 text-muted-foreground">Only saved requests on this token count. Check again for later attempts. Gaps include storage and network time, so client sleep may be shorter.</p>
  </details>;
}
