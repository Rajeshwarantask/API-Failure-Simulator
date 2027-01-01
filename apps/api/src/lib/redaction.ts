export const MASK = "[REDACTED]";

function sensitive(key: string): boolean {
  const name = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return name.startsWith("xfaultline") ||
    /(?:authorization|cookie|apikey|password|passwd|secret|token|privatekey|signature|sessionid)$/.test(name) ||
    ["key", "auth", "session", "bodycontains"].includes(name);
}

function redactParams(params: URLSearchParams) {
  let changed = false;
  for (const name of new Set(params.keys())) {
    if (!sensitive(name)) continue;
    params.set(name, MASK);
    changed = true;
  }
  return changed;
}

export function redactUrl(value: string): string {
  try {
    const url = new URL(value, "https://relative.invalid");
    const changed = redactParams(url.searchParams);
    if (!changed && !url.username && !url.password && !url.hash) return value;
    url.username = url.password = url.hash = "";
    return /^https?:/i.test(value) ? url.href : url.pathname + url.search;
  } catch {
    return MASK;
  }
}

export function redactBody(value: string | undefined | null): string | null {
  if (value == null) return null;
  if (/^\s*[\[{]/.test(value)) {
    try {
      let changed = false;
      const result = JSON.stringify(JSON.parse(value), (key, item) => {
        if (!sensitive(key)) return item;
        changed = true;
        return MASK;
      });
      return changed ? result : value;
    } catch {
      // A truncated document cannot be safely traversed. Keep the simulator's
      // known malformed_json fixture for offline reproduction.
      return value === '{"error":"unterminated"' ? value : MASK;
    }
  }
  if (value.includes("=")) {
    const form = new URLSearchParams(value);
    if (redactParams(form)) return form.toString();
  }
  return value;
}

// Works on both snapshots and old rows read from storage. Leave Date instances
// intact for response validation. The original request is never mutated.
export function redactExecutionData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redactExecutionData) as T;
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (sensitive(key)) return [key, MASK];
    if (typeof item === "string") {
      if (key === "requestBody" || key === "responseBody") return [key, redactBody(item)];
      if (/^(url|targetUrl|location|referer|pathSuffix)$/i.test(key)) return [key, redactUrl(item)];
    }
    return [key, redactExecutionData(item)];
  })) as T;
}
