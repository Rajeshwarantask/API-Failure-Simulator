const { chromium } = require("playwright");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");

// The identity provider is stubbed. Dashboard and proxy requests use the bundled API.
module.exports = async function checkBrowser(api, userId, token, scenarioId) {
  const root = resolve("apps/frontend");
  const frontend = createRequire(resolve(root, "package.json"));
  const { createServer } = await import(frontend.resolve("vite"));
  process.env.SUPABASE_PUBLISHABLE_KEY = "local-test-only";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "local-test-only";
  process.env.NODE_ENV = "development";
  const server = await createServer({
    root,
    server: {
      host: "127.0.0.1",
      port: 5189,
      proxy: { "/api": new URL(api).origin },
    },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "127.0.0.1") return route.continue();
      if (url.hostname !== "identity.invalid") return route.abort();
      const user = {
        id: userId,
        email: "test@example.invalid",
        user_metadata: {},
        app_metadata: {},
      };
      return route.fulfill({
        json: url.pathname.endsWith("/token")
          ? {
              access_token: token,
              refresh_token: "local-only",
              expires_in: 300,
              token_type: "bearer",
              user,
            }
          : user,
      });
    });
    const capture = async (name) => {
      if (!process.env.FL_SCREENSHOTS) return;
      await page.waitForTimeout(400);
      await page.screenshot({ path: "/tmp/" + name + ".png" });
    };
    await page.goto("http://127.0.0.1:5189/simulations");
    await page.locator('input[type="email"]').waitFor();
    await capture("login");
    await page.locator('input[type="email"]').fill("test@example.invalid");
    await page.locator('input[type="password"]').fill("local-test-only");
    await page.locator('button[type="submit"]').click();
    await page.getByLabel("Filter status").selectOption("paused");
    await page.getByText("No matching simulations").waitFor();
    await page.getByText("Clear filters").click();
    await page.getByTestId("input-search-simulations").fill("/orders");
    const run = page.waitForResponse(
      (resp) =>
        resp.url().endsWith("/simulations/" + scenarioId + "/executions") &&
        resp.request().method() === "POST",
    );
    await page.getByTestId("button-run-simulation-" + scenarioId).click();
    const response = await run;
    assert.equal(response.status(), 201);
    assert.equal(response.request().postDataJSON().pathSuffix, "/orders");
    assert.equal((await response.json()).simulatedStatus, 503);
    await page
      .getByText(/Run #\d+ completed/)
      .first()
      .waitFor();
    await capture("library");
    await page.getByTestId("link-simulation-" + scenarioId).click();
    await page.getByText("Generate token", { exact: true }).waitFor();
    const endpoint =
      "http://127.0.0.1:5189/api/proxy/simulations/" + scenarioId;
    assert.equal(
      await page.getByTestId("text-generated-endpoint").textContent(),
      endpoint,
    );
    await page.getByText(endpoint + "/orders", { exact: false }).waitFor();
    await page.getByTestId("button-detail-edit").click();
    assert.equal(
      await page.getByTestId("input-simulation-name").inputValue(),
      "Isolation",
    );
    await page.getByTestId("input-simulation-name").fill("Updated scenario");
    const save = page.waitForResponse((r) => r.request().method() === "PATCH");
    await page.getByTestId("button-submit-simulation").click();
    assert.equal((await save).status(), 200);
    await page.getByRole("heading", { name: "Updated scenario" }).waitFor();
    await page.getByTestId("link-nav-simulations").click();
    await page.getByTestId("link-new-simulation").click();
    await page
      .getByLabel("Choose a simulation recipe")
      .selectOption("rate-limit");
    assert.equal(
      await page.getByTestId("select-failure-type").inputValue(),
      "http_429",
    );
    await page.getByTestId("link-nav-recovery").click();
    await page.getByRole("heading", { name: "Recovery workflows" }).waitFor();
    await page.getByTestId("link-nav-overview").click();
    await page.getByText("Execution latency").waitFor();
    await capture("overview");
    await page.keyboard.press("Control+k");
    await page.getByLabel("Search workspace").fill("retry lab");
    await page.keyboard.press("Enter");
    await page.getByTestId("start-trial").waitFor();
    await capture("builder");
    await page
      .locator("input[type=file]")
      .setInputFiles({
        name: "invalid.json",
        mimeType: "application/json",
        buffer: Buffer.from('{"version":1,"plan":{"statuses":[200]}}'),
      });
    await page.getByText(/Choose a valid FaultLine/).waitFor();
    await page.getByLabel("Minimum gap (ms)").fill("0");
    await page.getByLabel("Deadline (ms)").fill("30000");
    await page.getByTestId("start-trial").click();
    for (const status of [503, 503, 200]) {
      const req = page.waitForResponse((r) => r.url().endsWith("/attempt"), {
        timeout: 10000,
      });
      await page.getByTestId("send-attempt").click();
      assert.equal((await req).status(), status);
    }
    await page.getByTestId("finish-trial").click();
    await page
      .getByTestId("trial-verdict")
      .filter({ hasText: "passed" })
      .waitFor();
    assert.equal(
      await page.getByTestId("trial-verdict").textContent(),
      "passed",
    );
    await capture("evidence");
    const file = page.waitForEvent("download");
    await page.getByText("Export report").click();
    const downloaded = await file;
    const report = JSON.parse(
      require("node:fs").readFileSync(await downloaded.path(), "utf8"),
    );
    assert.deepEqual(Object.keys(report).sort(), [
      "attempts",
      "checks",
      "plan",
      "verdict",
      "version",
    ]);
    await page
      .locator("input[type=file]")
      .setInputFiles(await downloaded.path());
    await page.getByTestId("start-trial").waitFor();
    await page.getByLabel("Toggle dark mode").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("mobile");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByLabel("Open navigation").click();
    await page.getByTestId("link-nav-overview").click();
    await page.getByText("Execution latency").waitFor();
    await capture("mobile-overview");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log("Chromium sign-in and run passed with simulated identity");
  } finally {
    await browser?.close();
    await server.close();
  }
};
