-- Read-only Supabase SQL Editor check. Returns only schema metadata.
-- This checks the selected database, not the Vercel connection or its role.
WITH expected(table_name, columns) AS (
  VALUES
    ('faultline_users', 'id display_name email retention_weeks created_at updated_at'),
    ('teams', 'id name code_hash team_code owner_id retention_weeks created_at'),
    ('team_members', 'team_id user_id created_at'),
    ('simulations', 'id owner_id team_id name description target_url dashboard_request_path method headers query_params request_body failure_type status_code response_body latency_ms timeout_ms probability conditions workflow forward_request forward_timeout_ms preserve_headers execution_token allowed_origins enabled request_count failed_count success_count last_executed_at created_at updated_at'),
    ('integration_credentials', 'id simulation_id owner_id key_prefix key_hash created_at expires_at revoked_at last_used_at last_used_ip'),
    ('executions', 'id seed config_snapshot owner_id team_id simulation_id method url request_headers request_query request_body source token_authenticated request_ip failure_type simulated_status response_headers response_body actual_latency_ms status timeline created_at'),
    ('execution_request_contexts', 'execution_id encrypted_context expires_at')
), checked AS (
  SELECT e.table_name, c.oid, c.relrowsecurity,
    ARRAY(
      SELECT required_name
      FROM unnest(string_to_array(e.columns, ' ')) AS required(required_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = required_name
          AND a.attnum > 0 AND NOT a.attisdropped
      )
    ) AS missing_columns
  FROM expected e
  LEFT JOIN pg_catalog.pg_class c
    ON c.relnamespace = 'public'::regnamespace AND c.relname = e.table_name AND c.relkind IN ('r', 'p')
)
SELECT table_name,
  CASE WHEN oid IS NULL THEN 'missing table'
       WHEN cardinality(missing_columns) > 0 THEN 'missing columns'
       WHEN NOT relrowsecurity THEN 'check RLS'
       WHEN has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE')
         OR has_table_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, DELETE')
         THEN 'check browser grants'
       ELSE 'ok' END AS status,
  CASE WHEN oid IS NOT NULL THEN missing_columns END AS missing_columns
FROM checked
ORDER BY table_name;
