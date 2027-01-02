// Exercise the actual Vercel bundle in separate processes with and without
// the disposable cluster's CA. No network requests to Supabase or Vercel.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";

const url = new URL(process.env.FAULTLINE_TEST_DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/faultline_test");
assert.equal(process.env.DATABASE_URL, url.href);
const trusted = Boolean(process.env.DATABASE_CA_CERT);
const secret = randomUUID();
Object.assign(process.env, {
  NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", LOG_LEVEL: "silent",
  SUPABASE_URL: "https://identity.invalid", SUPABASE_JWT_SECRET: secret,
});
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const payload = encode({
  sub: randomUUID(), aud: "authenticated", role: "authenticated",
  iss: "https://identity.invalid/auth/v1", exp: Math.floor(Date.now() / 1000) + 60,
});
const data = encode({ alg: "HS256" }) + "." + payload;
const token = data + "." + createHmac("sha256", secret).update(data).digest("base64url");
const { default: app } = await import("../../apps/api/dist/app.mjs");
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  for (const path of ["healthz", "dashboard", "simulations"]) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
      headers: { authorization: "Bearer " + token },
    });
    assert.equal(response.status, trusted ? 200 : 503, path);
    const body = await response.json();
    if (!trusted) assert.equal(body.code, "database_tls", path);
    else if (path === "simulations") assert.deepEqual(body, []);
    else if (path === "dashboard") assert.equal(body.totalSimulations, 0);
    else assert.equal(body.status, "ok");
  }
  console.log(trusted ? "Verified trusted workspace reads" : "Verified untrusted workspace rejection");
} finally {
  server.close();
  server.closeAllConnections();
}
