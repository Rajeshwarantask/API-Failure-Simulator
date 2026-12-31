import { useMemo, useState } from "react";
import { Check, Copy, FlaskConical } from "lucide-react";
import type { ReactNode } from "react";

type Execution = {
  method: string;
  url: string;
  requestHeaders?: Record<string, string> | null;
  requestBody?: string | null;
  responseBody?: string | null;
  simulatedStatus?: number | null;
  status: string;
  failureType: string;
};

type Framework = "vitest" | "jest" | "playwright" | "pytest" | "junit";

const frameworkLabels: Record<Framework, string> = {
  vitest: "Vitest",
  jest: "Jest",
  playwright: "Playwright",
  pytest: "pytest",
  junit: "JUnit",
};

// Require explicit disposable fixtures. Never export the original destination, payload or credentials.
function generateTest(execution: Execution, framework: Framework) {
  const method = ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(
    execution.method,
  )
    ? execution.method
    : "GET";
  const transport = execution.simulatedStatus == null;
  const status = execution.simulatedStatus;
  const note =
    "Set FAULTLINE_TEST_URL to an isolated fixture including its request path. Supply synthetic data only.";
  if (framework === "pytest") {
    return `# ${note}
import os
import requests
import pytest

def test_faultline_contract():
    url = os.environ["FAULTLINE_TEST_URL"]
    options = dict(timeout=4, allow_redirects=False)
    ${transport ? 'with pytest.raises((requests.Timeout, requests.ConnectionError)):\n        requests.request("' + method + '", url, **options)' : 'response = requests.request("' + method + '", url, **options)\n    assert response.status_code == ' + status}`;
  }
  if (framework === "junit") {
    return `// ${note}
import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;
import java.net.http.*;
import java.net.URI;
import java.time.Duration;

class FaultLineRegressionTest {
  @Test void verifiesContract() throws Exception {
    var url = URI.create(System.getenv("FAULTLINE_TEST_URL"));
    var request = HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(4))
        .method("${method}", HttpRequest.BodyPublishers.noBody()).build();
    var client = HttpClient.newHttpClient();
    ${transport ? "assertThrows(java.io.IOException.class, () -> client.send(request, HttpResponse.BodyHandlers.discarding()));" : "assertEquals(" + status + ", client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode());"}
  }
}`;
  }
  const library =
    framework === "playwright"
      ? "@playwright/test"
      : framework === "jest"
        ? "@jest/globals"
        : "vitest";
  return `// ${note}
import { test, expect } from '${library}';

test('FaultLine ${method} contract', async () => {
  const url = new URL(process.env.FAULTLINE_TEST_URL || '');
  const response = fetch(url, {
    method: '${method}', redirect: 'manual', signal: AbortSignal.timeout(4000)
  });
  ${transport ? "await expect(response).rejects.toThrow();" : "expect((await response).status).toBe(" + status + ");"}
});`;
}

function ActionButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs font-semibold shadow-sm hover:bg-secondary"
    >
      <FlaskConical size={14} />
      {children}
    </button>
  );
}

export function RegressionTestGenerator({
  execution,
  open: controlledOpen,
  onOpenChange,
}: {
  execution: Execution;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [framework, setFramework] = useState<Framework>("vitest");
  const [copied, setCopied] = useState(false);
  const code = useMemo(
    () => generateTest(execution, framework),
    [execution, framework],
  );
  const copy = async () => {
    await navigator.clipboard?.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FlaskConical size={15} className="text-primary" /> Create
            regression test
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Generate a deterministic test from this execution&apos;s observed
            request and response.
          </p>
        </div>
        <ActionButton onClick={() => setOpen(!open)}>
          {open ? "Close generator" : "Create test"}
        </ActionButton>
      </div>
      {open && (
        <div className="space-y-4 bg-secondary/20 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <label
              className="text-xs font-semibold"
              htmlFor="regression-framework"
            >
              Framework
            </label>
            <select
              id="regression-framework"
              value={framework}
              onChange={(event) =>
                setFramework(event.target.value as Framework)
              }
              className="rounded-md border border-border bg-background px-3 py-2 text-xs"
            >
              {Object.entries(frameworkLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={copy}
              className="ml-auto inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-secondary"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copied" : "Copy code"}
            </button>
          </div>
          <pre className="max-h-[480px] overflow-auto rounded-lg border border-slate-700 bg-slate-950 p-4 font-mono text-[11px] leading-5 text-slate-200">
            <code>{code}</code>
          </pre>
        </div>
      )}
    </section>
  );
}

export { generateTest };
export type { Framework };
