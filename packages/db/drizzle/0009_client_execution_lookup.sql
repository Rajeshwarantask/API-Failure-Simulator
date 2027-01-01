-- Only the integration status query needs this index. Existing rows have
-- no credential marker, so leave them out of the index.
CREATE INDEX "executions_client_lookup_idx" ON "executions"
  ("simulation_id", ("config_snapshot" #>> '{evaluation,integrationCredentialId}'), "id" DESC)
  WHERE ("config_snapshot" #>> '{evaluation,integrationCredentialId}') IS NOT NULL;
