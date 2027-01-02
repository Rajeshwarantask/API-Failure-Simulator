import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { getClientRetryReport, getGetIntegrationQueryKey } from '@workspace/api-client-react';
import { guidedLimits, guidedScript, matchesGuide } from '@/lib/guided-client';
import { Button } from './ui/button';
import { CopyAction } from './copy-action';

type Props = {
  base: string;
  simulationId: number;
  credentialId?: number;
  refresh: (id: number) => void;
};

function previousRun(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function ClientGuide({ base, simulationId, credentialId, refresh }: Props) {
  const cache = useQueryClient();
  const key = `faultline:guide:${simulationId}:${credentialId}`;
  const [runId, setRunId] = useState<string>(() => {
    const saved = previousRun(key);
    return saved && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(saved) ? saved : crypto.randomUUID();
  });
  const script = guidedScript(base, runId);
  const check = useMutation({
    mutationFn: () => getClientRetryReport(simulationId, runId, guidedLimits),
    retry: false,
    onSuccess: report => {
      if (report.attempts.length) refresh(simulationId);
      void cache.invalidateQueries({ queryKey: getGetIntegrationQueryKey(simulationId) });
    },
  });
  const report = check.data;
  useEffect(() => {
    if (!credentialId) return;
    // Only the public correlation ID survives navigation in this tab.
    try { sessionStorage.setItem(key, runId); } catch { /* Storage may be disabled. */ }
  }, [credentialId, key, runId]);

  return <>
    <div className="space-y-3 py-4">
      <h3 className="text-sm font-semibold">2. Run the sample client</h3>
      <div className="grid grid-cols-3 gap-2" aria-label="Expected responses">
        {['503', '503', '200'].map((status, i) => <div key={i} className="rounded-lg border bg-secondary/40 p-2">
          <span className="block text-muted-foreground">{['First call', 'Retry 1', 'Retry 2'][i]}</span>
          <span className="font-mono font-semibold">HTTP {status}</span>
        </div>)}
      </div>
      <p>The sample retries GET /orders only on 503, waiting 250 ms and then 500 ms. All three responses are simulated.</p>
      {credentialId && script ? <>
        <p>Save the code as <code>retry.mjs</code>. Put <code>FAULTLINE_TOKEN</code> in a private <code>.env</code> file in the same folder. Run once with Node.js 20.6+.</p>
        <div className="flex flex-wrap justify-between gap-2 text-primary">
          <CopyAction label="Copy retry script" value={script} />
          <button type="button" disabled={check.isPending} className="font-semibold hover:underline" onClick={() => {
            const next = crypto.randomUUID();
            check.reset();
            setRunId(next);
          }}>New run ID</button>
        </div>
        <details>
          <summary className="cursor-pointer font-medium">View retry.mjs</summary>
          <pre tabIndex={0} className="code-surface mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg p-3 text-[11px] text-teal-200">{script}</pre>
        </details>
        <code className="code-surface block break-all rounded-lg p-3 text-teal-200">node --env-file=.env retry.mjs</code>
        <p className="break-all text-muted-foreground">Run ID · {runId}</p>
        <p>For another test, generate a new ID and copy the updated script.</p>
      </> : <p className="text-muted-foreground">Generate a token to get the script for this simulation.</p>}
    </div>
    <div className="space-y-3 py-4">
      <h3 className="text-sm font-semibold">3. Verify the recorded attempts</h3>
      <p>After the script finishes, check for two retries with gaps of at least 250 ms. Gaps include network and storage time.</p>
      <Button size="sm" disabled={!credentialId || !script || check.isPending} onClick={() => check.mutate()}>
        {check.isPending ? 'Checking…' : 'Check this run'}
      </Button>
      <div aria-live="polite">
        {check.isError && <p role="alert" className="text-destructive">Couldn’t read this run. Check your active token and try again.</p>}
        {report && <div className="space-y-2 rounded-lg border bg-secondary/40 p-3">
          <strong>{matchesGuide(report) ? 'Recorded statuses and gaps match the sample' :
            report.attempts.length ? 'Expected sequence unconfirmed' : 'No saved attempts yet'}</strong>
          <p>{report.reason}</p>
          <ol className="divide-y">
            {report.attempts.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-x-2 py-2">
              <Link href={`/executions/${row.id}`} className="font-semibold text-primary">Attempt {row.attempt} ↗</Link>
              <span>{row.httpStatus === null ? row.status : `HTTP ${row.httpStatus}`}</span>
              {row.gapMs !== null && <span>{row.gapMs < 0 ? 'Overlap or clock skew' : `${row.gapMs} ms gap`}</span>}
            </li>)}
          </ol>
          <p>{matchesGuide(report) ? 'Next, choose Use your own client to test your application’s retry logic.' :
            'Compare the run ID with the terminal output. Check again after the client finishes.'}</p>
        </div>}
      </div>
    </div>
  </>;
}
