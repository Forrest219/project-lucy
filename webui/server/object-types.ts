/**
 * REQ-0293 D1/D2 — Unified object type model, evidence metadata, and
 * single-source-of-truth per-driver object type whitelists shared across
 * `live-catalog.ts`, `live-tables.ts`, `schema-structure.ts`, and
 * `schema-structure-batch.ts`.
 *
 * Core invariant: unknown / unclassifiable objects MUST remain `"UNKNOWN"`
 * with evidence and MUST NEVER be silently folded into `"BASE TABLE"`.
 */

export type ObjectType = "BASE TABLE" | "VIEW" | "MATERIALIZED VIEW" | "UNKNOWN";

export type ObjectTypeEvidenceSource = "catalog" | "ddl" | "runtime_probe" | "unknown";

export type ObjectTypeEvidence = {
  source: ObjectTypeEvidenceSource;
  confidence: "high" | "low";
  observedAt: string;
  /** Machine-readable detail only (e.g. `sqlite:virtual`, `pg:relkind=m`). Never user copy. */
  detail?: string;
};

export type WhitelistProtocol =
  | "mysql"
  | "postgres"
  | "sqlserver"
  | "sqlite"
  | "clickhouse"
  | "duckdb"
  | "oracle";

export type DriverObjectTypeWhitelist = {
  protocol: WhitelistProtocol;
  /** SQL `IN (...)` literal for information_schema `table_type` (MySQL / SQL Server / DuckDB). */
  sqlTableTypeIn?: string;
  /** SQL `IN (...)` literal for PostgreSQL `pg_class.relkind`. */
  pgRelkindIn?: string;
  /** SQL `IN (...)` literal for SQLite `sqlite_master.type`. */
  sqliteTypeIn?: string;
  /** Object types supported by this driver's discovery whitelist. */
  supportedTypes: readonly ObjectType[];
};

const WHITELISTS: Readonly<Record<WhitelistProtocol, DriverObjectTypeWhitelist>> = {
  // Tier 1
  mysql: {
    protocol: "mysql",
    sqlTableTypeIn: "('BASE TABLE', 'VIEW')",
    supportedTypes: ["BASE TABLE", "VIEW"]
  },
  postgres: {
    protocol: "postgres",
    pgRelkindIn: "('r', 'p', 'v', 'm')",
    supportedTypes: ["BASE TABLE", "VIEW", "MATERIALIZED VIEW"]
  },
  sqlserver: {
    protocol: "sqlserver",
    sqlTableTypeIn: "('BASE TABLE', 'VIEW')",
    supportedTypes: ["BASE TABLE", "VIEW"]
  },
  sqlite: {
    protocol: "sqlite",
    sqliteTypeIn: "('table', 'view')",
    supportedTypes: ["BASE TABLE", "VIEW"]
  },
  // Tier 2 (non-regression; unchanged from baseline)
  clickhouse: {
    protocol: "clickhouse",
    supportedTypes: ["BASE TABLE", "VIEW"]
  },
  duckdb: {
    protocol: "duckdb",
    sqlTableTypeIn: "('BASE TABLE', 'VIEW')",
    supportedTypes: ["BASE TABLE", "VIEW"]
  },
  oracle: {
    protocol: "oracle",
    supportedTypes: ["BASE TABLE"]
  }
};

export function objectTypeWhitelist(protocol: WhitelistProtocol): DriverObjectTypeWhitelist {
  return WHITELISTS[protocol];
}

/**
 * Normalize a raw catalog/SQL type token into the closed `ObjectType` union.
 * Never folds unrecognized tokens into `"BASE TABLE"`.
 */
export function normalizeObjectType(
  raw: string | null | undefined,
  protocol?: string
): ObjectType {
  const token = String(raw ?? "").trim().toUpperCase();
  if (!token) return "UNKNOWN";

  if (protocol === "postgres") {
    const lower = token.toLowerCase();
    if (lower === "r" || lower === "p") return "BASE TABLE";
    if (lower === "v") return "VIEW";
    if (lower === "m") return "MATERIALIZED VIEW";
  }

  if (protocol === "sqlite") {
    const lower = token.toLowerCase();
    if (lower === "table") return "BASE TABLE";
    if (lower === "view") return "VIEW";
    if (lower === "virtual" || lower === "shadow") return "UNKNOWN";
  }

  if (token === "BASE TABLE" || token === "TABLE" || token === "MANAGED_TABLE" || token === "EXTERNAL_TABLE") {
    return "BASE TABLE";
  }
  if (token === "VIEW" || token === "VIRTUAL_VIEW" || token === "SYSTEM VIEW") {
    return "VIEW";
  }
  if (token === "MATERIALIZED VIEW" || token === "MATERIALIZED_VIEW") {
    return "MATERIALIZED VIEW";
  }
  return "UNKNOWN";
}

export function isViewLikeObjectType(objectType: ObjectType | undefined | null): boolean {
  return objectType === "VIEW" || objectType === "MATERIALIZED VIEW";
}

export function buildObjectTypeEvidence(
  source: ObjectTypeEvidenceSource,
  confidence: "high" | "low",
  observedAt: string,
  detail?: string
): ObjectTypeEvidence {
  return {
    source,
    confidence,
    observedAt,
    ...(detail ? { detail } : {})
  };
}
