// The old seedIfEmpty inserted these settings and invented counters (removed
// in ba2b799). Match the entire stored record, never just a name or domain.
const defaults = {
  team_id: null, dashboard_request_path: null, conditions: {}, workflow: [],
  execution_token: null, allowed_origins: [], last_executed_at: null,
};
const body = value => JSON.stringify(value, null, 2);
export const examples = [
  {
    ...defaults, name: "Payments · upstream 500",
    description: "Exercise retry and customer messaging when the payments provider is unavailable.",
    target_url: "https://api.stripe.com/v1/payment_intents", method: "POST",
    headers: { "content-type": "application/json", "x-client-version": "2026.09" }, query_params: {},
    request_body: body({ amount: 2400, currency: "usd" }), failure_type: "http_500", status_code: 500,
    response_body: body({ error: { type: "api_error", message: "The upstream service is unavailable." } }),
    latency_ms: 820, timeout_ms: 5000, probability: 100, forward_request: true,
    forward_timeout_ms: 3500, preserve_headers: true, enabled: true,
    request_count: 48, failed_count: 37, success_count: 11,
  },
  {
    ...defaults, name: "Search · rate limit",
    description: "Check that the search client backs off and respects Retry-After.",
    target_url: "https://api.acme-search.dev/v2/query", method: "GET",
    headers: { accept: "application/json" }, query_params: { q: "reliability", limit: "20" },
    request_body: null, failure_type: "http_429", status_code: 429,
    response_body: body({ error: "rate_limited", retryAfter: 30 }),
    latency_ms: 120, timeout_ms: 3000, probability: 65, forward_request: false,
    forward_timeout_ms: 3000, preserve_headers: true, enabled: true,
    request_count: 19, failed_count: 13, success_count: 6,
  },
  {
    ...defaults, name: "Profile · timeout recovery",
    description: "Validate request cancellation and recovery when a profile service stalls.",
    target_url: "https://profiles.internal.example/v1/me", method: "GET",
    headers: { accept: "application/json", authorization: "Bearer <token>" }, query_params: {},
    request_body: null, failure_type: "timeout", status_code: null, response_body: null,
    latency_ms: 0, timeout_ms: 8000, probability: 100, forward_request: false,
    forward_timeout_ms: 5000, preserve_headers: false, enabled: false,
    request_count: 7, failed_count: 7, success_count: 0,
  },
];

export async function reviewExamples(pool, owner, ids = []) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(owner ?? "")) {
    throw Error("Specify one owner UUID.");
  }
  if (new Set(ids).size !== ids.length || ids.some(id => !Number.isInteger(id) || id < 1 || id > 2147483647)) {
    throw Error("Expected distinct positive IDs.");
  }
  const client = await pool.connect();
  try {
    await client.query(ids.length ? "BEGIN" : "BEGIN READ ONLY");
    // Fail if row-level policies would hide any related history from this role.
    await client.query("SET LOCAL row_security = off");
    await client.query("SET LOCAL lock_timeout = '3s'");
    if (ids.length) {
      // Wait for pending FK inserts before checking history in a fresh snapshot.
      await client.query("SELECT id FROM public.simulations WHERE owner_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR UPDATE", [owner, ids]);
    }
    const { rows } = await client.query(`
      SELECT s.id, s.name, s.request_count FROM public.simulations s
      WHERE s.owner_id = $1 AND s.created_at = s.updated_at
        AND (to_jsonb(s) - ARRAY['owner_id','id','created_at','updated_at'])
          IN (SELECT value FROM jsonb_array_elements($2::jsonb))
        AND NOT EXISTS (SELECT 1 FROM public.executions e WHERE e.simulation_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM public.integration_credentials c WHERE c.simulation_id = s.id)
      ORDER BY s.id`, [owner, JSON.stringify(examples)]);
    if (ids.length) {
      if (!ids.every(id => rows.some(row => row.id === id))) throw Error("Selection no longer matches.");
      const result = await client.query("DELETE FROM public.simulations WHERE owner_id = $1 AND id = ANY($2::int[])", [owner, ids]);
      if (result.rowCount !== ids.length) throw Error("Unexpected deletion count.");
    }
    await client.query("COMMIT");
    return ids.length ? rows.filter(row => ids.includes(row.id)) : rows;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
