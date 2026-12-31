import { setTimeout as delay } from "node:timers/promises";
const { FAULTLINE_TRIAL_URL, FAULTLINE_TRIAL_KEY } = process.env;
for (let i = 0; i < 3; i++) {
  if (i) await delay(300 * i);
  const response = await fetch(FAULTLINE_TRIAL_URL, {
    method: "POST",
    headers: { "X-Faultline-Trial": FAULTLINE_TRIAL_KEY },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  await response.body?.cancel();
  if (response.ok) break;
  if (response.status !== 503 || i === 2) throw new Error("Recovery failed");
}
