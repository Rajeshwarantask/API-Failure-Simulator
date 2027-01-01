import { X509Certificate } from "node:crypto";

// Keep migrations and the API on the same target with the same trust policy.
// Parse fields explicitly so URL options such as sslmode cannot downgrade TLS.
export function databaseOptions(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.DATABASE_URL?.trim() || env.POSTGRES_URL?.trim();
  if (!raw) throw new Error("Configure DATABASE_URL or POSTGRES_URL on the server.");
  const ca = env.DATABASE_CA_CERT?.trim().replaceAll("\\n", "\n");
  if (ca) {
    try { new X509Certificate(ca); }
    catch { throw new Error("DATABASE_CA_CERT must contain a valid PEM certificate."); }
  }
  try {
    const url = new URL(raw);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
        !url.username || url.pathname.length < 2 || url.hash) throw new Error();
    return {
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)),
      ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    };
  } catch {
    // URL parsing errors can include the full connection string.
    throw new Error("Invalid PostgreSQL connection URL. Check the server environment and percent-encode credentials.");
  }
}
