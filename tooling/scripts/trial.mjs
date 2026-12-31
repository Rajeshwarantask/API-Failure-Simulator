import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";

async function run() {
  const [file, separator, program, ...args] = process.argv.slice(2);
  if (!file || separator !== "--" || !program) {
    throw new Error(
      "Usage: node tooling/scripts/trial.mjs plan.json -- command [args...]",
    );
  }
  const { FAULTLINE_URL, FAULTLINE_SESSION } = process.env;
  if (!FAULTLINE_SESSION || !URL.canParse(FAULTLINE_URL)) {
    throw new Error(
      "Provide FAULTLINE_URL and a short-lived FAULTLINE_SESSION.",
    );
  }
  const url = new URL(FAULTLINE_URL);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "127.0.0.1")
    )
  ) {
    throw new Error(
      "FAULTLINE_URL must be a trusted HTTPS origin or local http://127.0.0.1 with a port.",
    );
  }
  if ((await stat(file)).size > 65536) throw new Error("Plan exceeds 64 KiB.");
  const { version, plan } = JSON.parse(await readFile(file, "utf8"));
  if (version !== 1 || !Array.isArray(plan?.statuses))
    throw new Error("Expected a FaultLine v1 report or plan.");
  const { statuses, maxAttempts, minGapMs, deadlineMs } = plan;
  const base = url.origin + "/api/trials";
  async function post(path, body) {
    const response = await fetch(base + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + FAULTLINE_SESSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error("Trial API returned HTTP " + response.status);
    return response.json();
  }
  const { trial, key } = await post("", {
    statuses,
    maxAttempts,
    minGapMs,
    deadlineMs,
  });
  const path = "/" + trial.id;
  const env = {
    ...process.env,
    FAULTLINE_TRIAL_URL: base + path + "/attempt",
    FAULTLINE_TRIAL_KEY: key,
  };
  delete env.FAULTLINE_SESSION;
  delete env.FAULTLINE_URL;
  let passed = false;
  try {
    passed = await new Promise((resolve, reject) => {
      const child = spawn(program, args, {
        env,
        stdio: ["ignore", 2, 2],
        timeout: 540000,
        killSignal: "SIGKILL",
      });
      child.once("error", () =>
        reject(new Error("Cannot launch trial command.")),
      );
      child.once("close", (code) => resolve(code === 0));
    });
  } finally {
    const { plan, verdict, checks, attempts } = await post(
      path + "/finish",
      {},
    );
    console.log(
      JSON.stringify({ version: 1, plan, verdict, checks, attempts }, null, 2),
    );
    if (!passed || verdict !== "passed") process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(
    error instanceof SyntaxError
      ? "Invalid JSON in plan or API response."
      : error.message,
  );
  process.exitCode = 1;
});
