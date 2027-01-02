// Drizzle wraps driver failures with SQL and parameter values. Only return
// known categories, never the raw exception, message, host or query text.
const problems = {
  database_schema: {
    codes: ["42P01", "42703", "3F000", "42883"],
    message: "The workspace database schema is incomplete. Ask the operator to check pending migrations.",
  },
  database_access: {
    codes: ["42501", "28P01", "28000", "3D000", "42P17", "25006"],
    message: "FaultLine cannot access the workspace database. Check the server connection and database role.",
  },
  database_tls: {
    codes: ["SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED"],
    message: "FaultLine could not verify the database certificate. Check the server's trusted CA and database hostname.",
  },
  database_unavailable: {
    codes: ["08000", "08001", "08003", "08006", "53300", "57P01", "57P02", "57P03", "57014",
      "ETIMEDOUT", "ENETUNREACH", "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "EPIPE"],
    message: "The workspace database is unavailable. Retry shortly or check the database pooler.",
  },
};

export class StorageTransactionError extends Error {}

export function storageProblem(error: unknown) {
  let current = error;
  let query = error instanceof StorageTransactionError;
  for (let depth = 0; depth < 6 && current instanceof Error; depth++) {
    // Network errors from upstream HTTP calls must not be labelled as DB failures.
    if ("query" in current && "params" in current) query = true;
    if ("code" in current && typeof current.code === "string") {
      const reason = current.code;
      const driverError = "severity" in current && /^[0-9A-Z]{5}$/.test(reason);
      for (const [code, problem] of Object.entries(problems)) {
        if ((query || driverError) && problem.codes.includes(reason)) {
          return { code, reason, message: problem.message };
        }
      }
    }
    if (query && ["timeout exceeded when trying to connect", "Connection terminated due to connection timeout",
      "Connection terminated unexpectedly", "Connection terminated"].includes(current.message)) {
      return { code: "database_unavailable", reason: "connection_closed", message: problems.database_unavailable.message };
    }
    current = current.cause;
  }
  return undefined;
}
