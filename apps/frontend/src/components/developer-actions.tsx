import { useMemo, useState } from 'react';
import { Check, Clipboard, Code2, Copy, FlaskConical, ShieldQuestion, WandSparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { generateTest, type Framework } from './regression-test-generator';

import type { Execution } from '@workspace/api-client-react';

type View = 'copy' | 'handle' | 'why' | 'test' | null;
const sensitive = /authorization|cookie|set-cookie|x-api-key/i;
function headersOf(execution: Execution, mask: boolean) { return Object.fromEntries(Object.entries(execution.requestHeaders ?? {}).map(([key, value]) => [key, mask && sensitive.test(key) ? '[REDACTED]' : value])); }
function bodyLiteral(body?: string | null) { if (!body) return undefined; try { return JSON.stringify(JSON.parse(body), null, 2); } catch { return JSON.stringify(body); } }
function requestCode(execution: Execution, format: string, mask: boolean) {
  const headers = headersOf(execution, mask); const body = bodyLiteral(execution.requestBody); const lines = Object.entries(headers).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n');
  if (format === 'curl') return [`curl -X ${execution.method} ${JSON.stringify(execution.url)}`, ...Object.entries(headers).map(([key, value]) => `  -H ${JSON.stringify(`${key}: ${value}`)}`), ...(body ? [`  --data ${JSON.stringify(body)}`] : [])].join(' \\\n');
  if (format === 'axios') return `import axios from 'axios';\n\nawait axios.request({\n  method: ${JSON.stringify(execution.method)},\n  url: ${JSON.stringify(execution.url)},\n  headers: {\n${lines}\n  },${body ? `\n  data: ${body.replace(/\n/g, '\n  ')},` : ''}\n});`;
  if (format === 'python') return `import requests\n\nresponse = requests.request(\n    ${JSON.stringify(execution.method)},\n    ${JSON.stringify(execution.url)},\n    headers=${JSON.stringify(headers, null, 4)},${body ? `\n    data=${JSON.stringify(execution.requestBody)},` : ''}\n)`;
  if (format === 'raw') { const url = new URL(execution.url); return `${execution.method} ${url.pathname}${url.search} HTTP/1.1\n${Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join('\n')}\n\n${execution.requestBody ?? ''}`; }
  return `const response = await fetch(${JSON.stringify(execution.url)}, {\n  method: ${JSON.stringify(execution.method)},\n  headers: {\n${lines}\n  },${body ? `\n  body: ${JSON.stringify(execution.requestBody)},` : ''}\n});`;
}
function errorTemplate(execution: Execution, language: string, client: string) {
  const failure = execution.failureType.replaceAll('_', ' '); const status = execution.simulatedStatus ?? 'the failure status';
  if (language !== 'typescript' || client !== 'fetch') return `Template unavailable for ${language} + ${client}. Select TypeScript + fetch.`;
  const retryable = ['http_408', 'http_429', 'http_500', 'http_502', 'http_503', 'timeout', 'connection_failure'].includes(execution.failureType);
  return `try {\n  const response = await fetch(${JSON.stringify(execution.url)}, { method: ${JSON.stringify(execution.method)} });\n  if (!response.ok) throw new Error(${JSON.stringify(`${failure} (${status})`)});\n} catch (error) {\n  // FaultLine template: ${retryable ? 'retryable' : 'non-retryable'} failure\n  ${retryable ? 'await retryWithBackoff(() => request());' : 'return handleClientError(error);'}\n}`;
}
async function copyText(text: string) {
  if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return; }
  const field = document.createElement('textarea'); field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0'; document.body.append(field); field.select();
  const copied = document.execCommand('copy'); field.remove(); if (!copied) throw new Error('Clipboard access is unavailable.');
}
function ActionButton({ icon, children, onClick, active }: { icon: ReactNode; children: ReactNode; onClick: () => void; active?: boolean }) { return <button type="button" onClick={onClick} aria-expanded={active} className={`inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold shadow-sm ${active ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-card hover:bg-secondary'}`}>{icon}{children}</button>; }
function CopyButton({ text, label, onFeedback }: { text: string; label: string; onFeedback?: (message: string, error: boolean) => void }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copy = async () => { try { if (!text) throw new Error('There is no content to copy.'); await copyText(text); setStatus('copied'); onFeedback?.(`${label} copied.`, false); } catch { setStatus('error'); onFeedback?.(`Could not copy ${label.toLowerCase()}. Check clipboard permissions and try again.`, true); } window.setTimeout(() => setStatus('idle'), 1800); };
  return <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-semibold hover:bg-secondary" aria-label={`Copy ${label}`}>{status === 'copied' ? <Check size={13} /> : <Copy size={13} />}{status === 'copied' ? 'Copied' : status === 'error' ? 'Copy failed' : `Copy ${label}`}</button>;
}
function ExecutionExplanation({ execution }: { execution: Execution }) {
  const measured = execution.timeline[0]?.elapsedMs !== undefined;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4 text-sm">
        <p>Stored seed <strong>{execution.seed ?? 'unavailable'}</strong></p>
        <p className="mt-2">
          {execution.failureType === 'none' ? 'No fault injected' : execution.failureType.replaceAll('_', ' ')}
          {' · '}{execution.status}{execution.simulatedStatus != null && ` · HTTP ${execution.simulatedStatus}`}
        </p>
      </div>
      {!measured && <p className="text-xs text-muted-foreground">Older runs have illustrative timing and limited condition details.</p>}
      {execution.timeline.map((event, index) => (
        <div key={index} className="flex gap-3 text-xs">
          <span className="mt-1 size-2 rounded-full bg-primary" />
          <span>
            <strong>{event.label}</strong>
            {event.elapsedMs !== undefined && <span className="ml-2 text-muted-foreground">+{event.elapsedMs} ms</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

export function DeveloperActions({ execution }: { execution: Execution }) {
  const [view, setView] = useState<View>(null); const [language, setLanguage] = useState('typescript'); const [client, setClient] = useState('fetch'); const [framework, setFramework] = useState<Framework>('vitest'); const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const code = useMemo(() => view === 'handle' ? errorTemplate(execution, language, client) : view === 'test' ? generateTest(execution, framework) : '', [execution, view, language, client, framework]);
  const toggle = (next: Exclude<View, null>) => { setFeedback(null); setView(current => current === next ? null : next); };
  const copyRequest = async () => { try { await copyText(requestCode(execution, 'curl', true)); setFeedback({ message: 'Request copied.', error: false }); } catch { setFeedback({ message: 'Could not copy request. Check clipboard permissions and try again.', error: true }); } };
  return <Panel title="Developer actions" icon={<WandSparkles size={15} />}><div className="flex flex-wrap gap-2 p-5"><ActionButton icon={<Clipboard size={14} />} active={false} onClick={() => void copyRequest()}>Copy request</ActionButton><ActionButton icon={<Code2 size={14} />} active={view === 'handle'} onClick={() => toggle('handle')}>{view === 'handle' ? 'Close handler' : 'Handle this error'}</ActionButton><ActionButton icon={<ShieldQuestion size={14} />} active={view === 'why'} onClick={() => toggle('why')}>{view === 'why' ? 'Close explanation' : 'Why did this fail?'}</ActionButton><ActionButton icon={<FlaskConical size={14} />} active={view === 'test'} onClick={() => toggle('test')}>{view === 'test' ? 'Close test' : 'Create test'}</ActionButton></div>{feedback && <p role={feedback.error ? 'alert' : 'status'} className={`px-5 pb-3 text-xs ${feedback.error ? 'text-destructive' : 'text-primary'}`}>{feedback.message}</p>}{view && <div className="border-t border-border bg-secondary/20 p-5">{view === 'why' ? <ExecutionExplanation execution={execution} /> : <div className="space-y-4"><div className="flex flex-wrap items-center gap-2">{view === 'test' ? <><label className="text-xs font-semibold" htmlFor="regression-framework">Framework</label><select id="regression-framework" value={framework} onChange={event => setFramework(event.target.value as Framework)} className="rounded-md border border-border bg-background px-3 py-2 text-xs">{[['vitest','Vitest'],['jest','Jest'],['playwright','Playwright'],['pytest','pytest'],['junit','JUnit']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></> : <><label className="sr-only" htmlFor="error-language">Language</label><select id="error-language" value={language} onChange={event => setLanguage(event.target.value)} className="rounded-md border border-border bg-background px-3 py-2 text-xs"><option value="typescript">TypeScript</option><option value="javascript">JavaScript</option><option value="python">Python</option></select><label className="sr-only" htmlFor="error-client">Client</label><select id="error-client" value={client} onChange={event => setClient(event.target.value)} className="rounded-md border border-border bg-background px-3 py-2 text-xs"><option value="fetch">fetch</option><option value="axios">Axios</option></select></>}<div className="ml-auto"><CopyButton text={code} label={view === 'test' ? 'code' : 'request code'} onFeedback={(message, error) => setFeedback({ message, error })} /></div></div><pre className="max-h-[480px] overflow-auto rounded-lg border border-slate-700 bg-slate-950 p-4 font-mono text-[11px] leading-5 text-slate-200"><code>{code}</code></pre></div>}</div>}</Panel>;
}
function Panel({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) { return <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"><header className="flex items-center gap-2 border-b border-border px-5 py-4 text-sm font-semibold">{icon}{title}</header>{children}</section>; }
