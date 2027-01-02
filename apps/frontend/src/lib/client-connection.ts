import { validDashboardPath } from './dashboard-run.ts';

export type Client = 'cURL' | 'Node.js' | 'Browser';

// Use a trusted proxy prefix and a relative path. URL normalization must never
// move a token-bearing request outside the selected simulation.
export function requestUrl(base: string, input: string) {
  const path = input.trim();
  if (!validDashboardPath(path)) return null;
  try {
    const prefix = new URL(base);
    const url = new URL(base + path);
    if (url.origin !== prefix.origin || !url.pathname.startsWith(prefix.pathname + '/')) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function suggestedPath(targetUrl: string) {
  try {
    const url = new URL(targetUrl);
    return url.pathname !== '/' && ['http:', 'https:'].includes(url.protocol) ? url.pathname : '';
  } catch {
    return '';
  }
}

export function browserOrigin(input: string) {
  try {
    const url = new URL(input.trim());
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

// The snippets contain no saved headers, query strings, payloads or secrets.
// Safe to share in an issue or commit as part of a server-side test fixture.
export function clientExample(client: Client, url: string, method: string, workflow: boolean) {
  const sendBody = ['POST', 'PUT', 'PATCH'].includes(method);
  if (client === 'cURL') {
    const quotedUrl = "'" + url.replaceAll("'", "'\\''") + "'";
    const flags = [
      `curl -i --globoff -X ${method} ${quotedUrl}`,
      '-H @-',
      ...(workflow ? ["-H 'X-Faultline-Attempt: 1'"] : []),
      ...(sendBody ? ["-H 'Content-Type: application/json'", '--data-raw "$body"'] : []),
    ];
    return [
      '(',
      '  token="${FAULTLINE_TOKEN:-}"',
      '  if [[ -z "$token" ]]; then',
      '    read -rsp "FaultLine token: " token',
      '    echo',
      '  fi',
      '  [[ -n "$token" ]] || exit 1',
      ...(sendBody ? ["  body='{}'", '  body="${FAULTLINE_BODY:-$body}"'] : []),
      '  printf "X-Faultline-Token: %s\\n" "$token" |',
      '    ' + flags.join(' \\\n      '),
      ')',
    ].join('\n');
  }
  const browser = client === 'Browser';
  return [
    '(async () => {',
    browser ? '  const token = prompt("FaultLine test token");' : '  const token = process.env.FAULTLINE_TOKEN;',
    '  if (!token) throw new Error("Missing FaultLine token");',
    `  const url = ${JSON.stringify(url)};`,
    '  const response = await fetch(url, {',
    `    method: "${method}",`,
    '    redirect: "manual",',
    '    headers: {',
    '      "X-Faultline-Token": token,',
    ...(workflow ? ['      "X-Faultline-Attempt": "1",'] : []),
    ...(sendBody ? ['      "Content-Type": "application/json",'] : []),
    '    },',
    ...(sendBody ? [browser ? '    body: JSON.stringify({}),' : '    body: process.env.FAULTLINE_BODY ?? "{}",'] : []),
    '  });',
    '  const id = response.headers.get("X-Faultline-Execution-Id");',
    '  console.log("HTTP", response.status, id ? "FaultLine execution #" + id : "No execution ID. Check delivery in FaultLine.");',
    '  console.log(await response.text());',
    '})().catch(error => {',
    '  console.error(error.message, "Check delivery in FaultLine. A dropped connection may be intentional.");',
    ...(browser ? [] : ['  process.exitCode = 1;']),
    '});',
  ].join('\n');
}

export type DeliveryWatch = {
  credentialId: number;
  baselineId: number;
  deadline: number;
};

export function deliveryState(
  watch: DeliveryWatch,
  credential: { id: number; expiresAt: string } | null | undefined,
  latestId: number | null,
  now: number,
) {
  if (!credential || credential.id !== watch.credentialId || !(Date.parse(credential.expiresAt) > now)) {
    return 'inactive';
  }
  if (now >= watch.deadline) return 'timeout';
  if (latestId !== null && latestId > watch.baselineId) return 'received';
  return 'waiting';
}
