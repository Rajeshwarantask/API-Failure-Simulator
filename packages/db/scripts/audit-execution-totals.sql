-- Read-only, project-wide inventory for the database operator. No request data.
-- A match does not establish whether an execution was genuine.
WITH history AS (
  SELECT simulation_id, count(*) AS runs,
    count(*) FILTER (WHERE status = 'success') AS successes,
    count(*) FILTER (WHERE status IN ('failure','timeout')) AS failures,
    max(created_at) AS latest
  FROM public.executions
  GROUP BY simulation_id
)
SELECT count(*) AS simulations,
  count(*) FILTER (WHERE s.team_id IS NOT NULL) AS shared_simulations,
  (SELECT count(*) FROM public.executions) AS executions,
  (SELECT count(*) FROM public.integration_credentials) AS credentials,
  (SELECT count(*) FROM public.execution_request_contexts) AS captured_contexts,
  count(*) FILTER (WHERE s.request_count <> coalesce(h.runs, 0)
    OR s.success_count <> coalesce(h.successes, 0)
    OR s.failed_count <> coalesce(h.failures, 0)) AS counter_mismatches,
  count(*) FILTER (WHERE s.last_executed_at IS DISTINCT FROM h.latest) AS timestamp_mismatches,
  coalesce(sum(h.runs - h.failures - h.successes), 0) AS unknown_outcomes
FROM public.simulations s LEFT JOIN history h ON h.simulation_id = s.id;
