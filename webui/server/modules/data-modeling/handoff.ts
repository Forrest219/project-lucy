/**
 * REQ-0248 (I1) — `data_handoff_prepare` read-only MCP tool implementation.
 *
 * Exports an ACL-pruned, zero-credential, zero-row `lucy-to-moz.handoff.v1.json`
 * context package for downstream data modeling engines.
 *
 * Strict REQ-0200 execution order:
 *   1. Module switch check (`modules.data_modeling.enabled`)
 *   2. Identity & tool-level ACL check (`checkToolChannelOnly`) BEFORE argument validation
 *   3. Optional SPI capability handshake check when a remote endpoint is configured
 *   4. Input parameter validation (`tables` 1..10, `business_question`, optional `requested_schedule` / `wiki_keys`)
 *   5. Per-table connection + table ACL check (fail-closed on any unauthorized table)
 *   6. Manifest/overlay read + P0-A field exposure pruning (`loadExposureSet` / `exposureDecision`)
 *   7. Row Policy key-only metadata extraction (`protected`, `policy_keys`, `source_roles`; zero literal values)
 *   8. Wiki `allowed_roles` validation (`canAccessWikiKey`, fail-closed)
 *   9. Recursive forbidden-key / secret / IP scan + `handoff.v1` contract validation + audit write
 */

import { mkdir, open, lstat } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { loadContentPaths } from "../../paths.js";
import { readUnifiedConnections, resolveProjectRoot } from "../../project.js";
import { normalizeSourceRef } from "../../source-name-registry.js";
import {
  checkToolChannelOnly,
  committedSourceMap,
  effectivePermissions,
  loadSourceMap,
  type EffectivePermissions,
  type SourceMapEntry,
  type SourceMapState
} from "../../proxy/acl.js";
import { lookupFinalRows } from "../../proxy/agent-constraints.js";
import { writeLog, type AccessLogEntry } from "../../proxy/audit.js";
import {
  FIELD_EXPOSURE_UNAVAILABLE,
  exposureDecision,
  loadExposureSet,
  loadServingGeneration,
  normalizeColumnName,
  type ActivatedSnapshot
} from "../../proxy/field-exposure.js";
import type { Identity } from "../../proxy/identity.js";
import { mergeRowGrants, type RowGrant } from "../../proxy/row-policy.js";
import { canAccessWikiKey, type WikiAclDecision, type WikiPage } from "../../proxy/wiki-acl.js";
import {
  DATA_HANDOFF_PREPARE_TOOL,
  HANDOFF_SCHEMA_VERSION, MODEL_HANDOFF, neutralWrites,
  isDataModelingEnabled,
  probeDataModelingCapabilities,
  resolveDataModelingBearerToken,
  resolveDataModelingEndpoint,
  resolveDataModelingTimeoutMs,
  type CapabilitiesProbeResult,
  type DataModelingCapabilitiesPayload,
  type DataModelingConfigOptions
} from "./config.js";

export const MAX_HANDOFF_TABLES = 10;
export const MAX_HANDOFF_WIKI_KEYS = 20;
export const MAX_WIKI_SUMMARY_CHARS = 400;
export const MAX_HANDOFF_INTAKE_TIMEOUT_MS = 2_000;

const SQL_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HANDOFF_ID_RE = /^[A-Za-z0-9_.-]+$/;

const FORBIDDEN_SECRET_EXACT = new Set([
  "password",
  "passwd",
  "secret",
  "token",
  "dsn",
  "api_key",
  "apikey",
  "access_key",
  "private_key",
  "connection_string",
  "host"
]);

const FORBIDDEN_SECRET_SUBSTRINGS = [
  "password",
  "secret",
  "private_key",
  "api_key",
  "access_token"
] as const;

const FORBIDDEN_SAMPLE_ROW_KEYS = new Set([
  "sample_rows",
  "raw_rows",
  "sample_data",
  "rows"
]);

const DSN_VALUE_RE =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|mssql|sqlserver|clickhouse|jdbc):\/\//i;
const PASSWORD_KV_RE = /\b(?:password|passwd|pwd)\s*=/i;
const PRIVATE_IPV4_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/;
const BEARER_OR_KEY_VALUE_RE =
  /\b(?:Bearer\s+[A-Za-z0-9._-]{8,}|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,})\b/i;

const ENGINE_ALIASES: Record<string, string> = {
  postgresql: "postgres",
  postgres: "postgres",
  pg: "postgres",
  starrocks: "starrocks",
  mysql: "mysql",
  doris: "doris",
  clickhouse: "clickhouse",
  duckdb: "duckdb",
  sqlite: "sqlite",
  sqlite3: "sqlite",
  hive: "hive"
};

export interface HandoffTableInput {
  connection_id: string;
  schema: string;
  table: string;
}

export interface HandoffPrepareInput {
  tables: HandoffTableInput[];
  business_question: string;
  requested_schedule?: string;
  wiki_keys?: string[];
  submit_async?: boolean;
}

export interface HandoffColumnSpec {
  name: string;
  type?: string;
  description?: string;
}

export interface HandoffRowPolicyConstraints {
  protected: boolean;
  policy_keys: string[];
  source_roles: string[];
}

export interface HandoffUpstreamTable {
  connection_id: string;
  engine: string;
  schema: string;
  table: string;
  grain?: string[];
  description?: string;
  columns: HandoffColumnSpec[];
  row_policy_constraints?: HandoffRowPolicyConstraints;
}

export interface HandoffWikiReference {
  key: string;
  title?: string;
  summary: string;
}

export interface HandoffV1Payload {
  schema_version: typeof HANDOFF_SCHEMA_VERSION;
  handoff_id: string;
  created_at: string;
  requester: {
    lucy_user_id: string;
    roles: string[];
  };
  business_question: string;
  requested_schedule?: string;
  upstream_tables: HandoffUpstreamTable[];
  wiki_references?: HandoffWikiReference[];
}

export interface TableSemanticMetadata {
  engine: string;
  description?: string;
  grain?: string[];
  columns: HandoffColumnSpec[];
}

export interface HandoffPrepareDependencies {
  checkToolChannel?: typeof checkToolChannelOnly;
  resolveEffectivePermissions?: typeof effectivePermissions;
  getSourceMap?: () => Promise<SourceMapState>;
  getExposureSnapshot?: () => Promise<ActivatedSnapshot>;
  loadTableMetadata?: (ref: {
    connectionId: string;
    schema: string;
    table: string;
    sourceEntry: SourceMapEntry;
  }) => Promise<TableSemanticMetadata>;
  checkWikiAccess?: (
    identity: Identity,
    key: string
  ) => Promise<{ page?: WikiPage; decision: WikiAclDecision }>;
  probeCapabilities?: () => Promise<CapabilitiesProbeResult>;
  capabilities?: DataModelingCapabilitiesPayload;
  writeAuditLog?: (entry: AccessLogEntry) => Promise<number | void>;
  now?: () => Date;
  persistIntake?: typeof freezeIntake;
  generateHandoffId?: (now: Date) => string;
}

export interface ExecuteHandoffOptions extends DataModelingConfigOptions {
  outboxRoot?: string;
  deps?: HandoffPrepareDependencies;
  fetchImpl?: typeof fetch;
  /** Set true when the caller (e.g. mcp-proxy) writes the consolidated access_log row itself. */
  skipAudit?: boolean;
  /** Request correlation metadata for standalone audit writes. */
  requestId?: string | number | null;
  lucySessionId?: string;
  lucyTurnId?: string;
  /** Force SPI capability probe even if endpoint is unset (for explicit handshake checks). */
  requireCapabilityHandshake?: boolean;
}

export type ExecuteHandoffResult =
  | {
      ok: true;
      handoffId: string;
      payload: HandoffV1Payload | NeutralHandoff;
      tables: string[];
      intake_status?: "accepted" | "duplicate" | "degraded_local_only";
      job_id?: string;
      product_id?: string | null;
      intake_reason?: string;
    }
  | {
      ok: false;
      reason: string;
      category: "authorization" | "input" | "governance";
      message: string;
      detail?: Record<string, unknown>;
    };

export function dataHandoffPrepareToolDescriptor(): Record<string, unknown> {
  return {
    name: DATA_HANDOFF_PREPARE_TOOL,
    description:
      "Prepare a governed, ACL-pruned, zero-credential source-table context handoff package for downstream data modeling.",
    inputSchema: {
      type: "object",
      properties: {
        tables: {
          type: "array",
          minItems: 1,
          maxItems: MAX_HANDOFF_TABLES,
          description: "1 to 10 authorized source tables to include in the handoff package.",
          items: {
            type: "object",
            properties: {
              connection_id: { type: "string", description: "Logical connection ID." },
              schema: { type: "string", description: "Database schema name." },
              table: { type: "string", description: "Physical table or source name." }
            },
            required: ["connection_id", "schema", "table"]
          }
        },
        business_question: {
          type: "string",
          description: "Business question motivating the downstream data product."
        },
        requested_schedule: {
          type: "string",
          description: "Optional desired refresh schedule (e.g. cron expression '0 6 * * *')."
        },
        wiki_keys: {
          type: "array",
          maxItems: MAX_HANDOFF_WIKI_KEYS,
          items: { type: "string" },
          description: "Optional authorized Wiki page keys to attach as business definition summaries."
        },
        resume_handoff_id: {
          type: "string",
          description: "After an unknown result, resubmit the same authorized inputs and original handoff ID to check that job first."
        },
        submit_async: {
          type: "boolean",
          description:
            "When true, asynchronously submits the generated handoff package to the data modeling intake queue with an idempotency key; defaults to false and never blocks or drops the package."
        }
      },
      required: ["tables", "business_question"]
    }
  };
}

export function normalizeEngineName(raw: string | undefined): string {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (!cleaned) return "unknown";
  return ENGINE_ALIASES[cleaned] ?? cleaned;
}

/**
 * Recursively scans any handoff payload for forbidden secret keys, sample-row keys,
 * connection URIs/DSNs, private IPv4 literals, or credential tokens.
 */
export function scanHandoffForForbiddenSecrets(obj: unknown, currentPath = ""): string[] {
  const hits: string[] = [];
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      hits.push(...scanHandoffForForbiddenSecrets(obj[i], `${currentPath}[${i}]`));
    }
    return hits;
  }
  if (obj && typeof obj === "object") {
    for (const [rawKey, value] of Object.entries(obj as Record<string, unknown>)) {
      const keyLower = rawKey.toLowerCase();
      const fullPath = currentPath ? `${currentPath}.${rawKey}` : rawKey;
      if (
        FORBIDDEN_SECRET_EXACT.has(keyLower) ||
        FORBIDDEN_SECRET_SUBSTRINGS.some((sub) => keyLower.includes(sub)) ||
        FORBIDDEN_SAMPLE_ROW_KEYS.has(keyLower)
      ) {
        hits.push(fullPath);
      }
      hits.push(...scanHandoffForForbiddenSecrets(value, fullPath));
    }
    return hits;
  }
  if (typeof obj === "string") {
    const label = currentPath || "<root>";
    if (DSN_VALUE_RE.test(obj) || PASSWORD_KV_RE.test(obj)) {
      hits.push(`${label}:dsn_or_password_literal`);
    }
    if (PRIVATE_IPV4_RE.test(obj)) {
      hits.push(`${label}:internal_ip_literal`);
    }
    if (BEARER_OR_KEY_VALUE_RE.test(obj)) {
      hits.push(`${label}:credential_token_literal`);
    }
  }
  return hits;
}

/**
 * Validates a handoff payload against the frozen `lucy-to-moz.handoff.v1` contract
 * (byte-compatible with `handoff.v1.schema.json` and downstream `load_and_validate_handoff`).
 */
export function validateHandoffV1Payload(
  payload: unknown
): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, errors: ["payload must be a JSON object"] };
  }

  const secretHits = scanHandoffForForbiddenSecrets(payload);
  if (secretHits.length > 0) {
    errors.push(`forbidden secret/sensitive content detected: ${secretHits.join(", ")}`);
  }

  const doc = payload as Record<string, unknown>;
  if (doc.schema_version !== HANDOFF_SCHEMA_VERSION) {
    errors.push(`schema_version must be "${HANDOFF_SCHEMA_VERSION}"`);
  }
  if (typeof doc.handoff_id !== "string" || !HANDOFF_ID_RE.test(doc.handoff_id)) {
    errors.push("handoff_id must be a non-empty identifier");
  }
  if (typeof doc.created_at !== "string" || Number.isNaN(Date.parse(doc.created_at))) {
    errors.push("created_at must be a valid ISO-8601 date-time string");
  }
  if (typeof doc.business_question !== "string" || !doc.business_question.trim()) {
    errors.push("business_question must be a non-empty string");
  }
  if (doc.requested_schedule !== undefined && doc.requested_schedule !== null) {
    if (typeof doc.requested_schedule !== "string") {
      errors.push("requested_schedule must be a string when present");
    }
  }

  const requester = doc.requester;
  if (!requester || typeof requester !== "object" || Array.isArray(requester)) {
    errors.push("requester must be an object");
  } else {
    const reqObj = requester as Record<string, unknown>;
    if (typeof reqObj.lucy_user_id !== "string" || !reqObj.lucy_user_id.trim()) {
      errors.push("requester.lucy_user_id must be a non-empty string");
    }
    if (!Array.isArray(reqObj.roles) || !reqObj.roles.every((r) => typeof r === "string" && r.trim().length > 0)) {
      errors.push("requester.roles must be an array of non-empty strings");
    }
  }

  const upstream = doc.upstream_tables;
  if (!Array.isArray(upstream) || upstream.length < 1 || upstream.length > MAX_HANDOFF_TABLES) {
    errors.push(`upstream_tables must be an array of 1..${MAX_HANDOFF_TABLES} items`);
  } else {
    upstream.forEach((item, idx) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        errors.push(`upstream_tables[${idx}] must be an object`);
        return;
      }
      const tbl = item as Record<string, unknown>;
      for (const reqKey of ["connection_id", "engine", "schema", "table"] as const) {
        if (typeof tbl[reqKey] !== "string" || !String(tbl[reqKey]).trim()) {
          errors.push(`upstream_tables[${idx}].${reqKey} must be a non-empty string`);
        }
      }
      if (tbl.columns !== undefined) {
        if (!Array.isArray(tbl.columns)) {
          errors.push(`upstream_tables[${idx}].columns must be an array`);
        } else {
          for (let c = 0; c < tbl.columns.length; c += 1) {
            const col = tbl.columns[c];
            if (!col || typeof col !== "object" || Array.isArray(col)) {
              errors.push(`upstream_tables[${idx}].columns[${c}] must be an object`);
              continue;
            }
            const colObj = col as Record<string, unknown>;
            if (typeof colObj.name !== "string" || !colObj.name.trim()) {
              errors.push(`upstream_tables[${idx}].columns[${c}].name must be a non-empty string`);
            }
          }
        }
      }
      if (tbl.row_policy_constraints !== undefined) {
        const rpc = tbl.row_policy_constraints;
        if (!rpc || typeof rpc !== "object" || Array.isArray(rpc)) {
          errors.push(`upstream_tables[${idx}].row_policy_constraints must be an object`);
        } else {
          const rpcObj = rpc as Record<string, unknown>;
          if (typeof rpcObj.protected !== "boolean") {
            errors.push(`upstream_tables[${idx}].row_policy_constraints.protected must be boolean`);
          }
          if (!Array.isArray(rpcObj.policy_keys)) {
            errors.push(`upstream_tables[${idx}].row_policy_constraints.policy_keys must be an array`);
          } else if (rpcObj.protected && rpcObj.policy_keys.length === 0) {
            errors.push(`upstream_tables[${idx}].row_policy_constraints.policy_keys must be non-empty when protected=true`);
          } else {
            for (const key of rpcObj.policy_keys) {
              if (typeof key !== "string" || !SQL_IDENT_RE.test(key)) {
                errors.push(`upstream_tables[${idx}].row_policy_constraints.policy_keys contains invalid identifier: ${String(key)}`);
              }
            }
          }
          if (!Array.isArray(rpcObj.source_roles)) {
            errors.push(`upstream_tables[${idx}].row_policy_constraints.source_roles must be an array`);
          }
        }
      }
    });
  }

  if (doc.wiki_references !== undefined) {
    if (!Array.isArray(doc.wiki_references)) {
      errors.push("wiki_references must be an array when present");
    } else {
      doc.wiki_references.forEach((ref, idx) => {
        if (!ref || typeof ref !== "object" || Array.isArray(ref)) {
          errors.push(`wiki_references[${idx}] must be an object`);
          return;
        }
        const refObj = ref as Record<string, unknown>;
        if (typeof refObj.key !== "string" || !refObj.key.trim()) {
          errors.push(`wiki_references[${idx}].key must be a non-empty string`);
        }
        if (typeof refObj.summary !== "string") {
          errors.push(`wiki_references[${idx}].summary must be a string`);
        }
      });
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function defaultGenerateHandoffId(now: Date): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const suffix = randomBytes(4).toString("hex");
  return `ho_${yyyy}${mm}${dd}_${suffix}`;
}

function parseHandoffInput(rawArgs: unknown): { ok: true; input: HandoffPrepareInput } | { ok: false; message: string } {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return { ok: false, message: "Arguments must be a JSON object with tables and business_question." };
  }
  const args = rawArgs as Record<string, unknown>;
  const rawQuestion = args.business_question ?? args.businessQuestion;
  if (typeof rawQuestion !== "string" || !rawQuestion.trim()) {
    return { ok: false, message: "business_question must be a non-empty string." };
  }

  if (!Array.isArray(args.tables) || args.tables.length < 1 || args.tables.length > MAX_HANDOFF_TABLES) {
    return { ok: false, message: `tables must be an array of 1 to ${MAX_HANDOFF_TABLES} table coordinates.` };
  }

  const tables: HandoffTableInput[] = [];
  for (let i = 0; i < args.tables.length; i += 1) {
    const item = args.tables[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, message: `tables[${i}] must be an object with connection_id, schema, and table.` };
    }
    const rec = item as Record<string, unknown>;
    const connId = rec.connection_id ?? rec.connectionId;
    const schema = rec.schema;
    const table = rec.table;
    if (
      typeof connId !== "string" || !connId.trim() ||
      typeof schema !== "string" || !schema.trim() ||
      typeof table !== "string" || !table.trim()
    ) {
      return {
        ok: false,
        message: `tables[${i}] must contain non-empty string fields connection_id, schema, and table.`
      };
    }
    tables.push({
      connection_id: connId.trim(),
      schema: schema.trim(),
      table: table.trim()
    });
  }

  const rawSchedule = args.requested_schedule ?? args.requestedSchedule;
  let requested_schedule: string | undefined;
  if (rawSchedule !== undefined && rawSchedule !== null) {
    if (typeof rawSchedule !== "string" || !rawSchedule.trim()) {
      return { ok: false, message: "requested_schedule must be a non-empty string when provided." };
    }
    requested_schedule = rawSchedule.trim();
  }

  const rawWikiKeys = args.wiki_keys ?? args.wikiKeys;
  let wiki_keys: string[] | undefined;
  if (rawWikiKeys !== undefined) {
    if (!Array.isArray(rawWikiKeys) || rawWikiKeys.length > MAX_HANDOFF_WIKI_KEYS) {
      return { ok: false, message: `wiki_keys must be an array of at most ${MAX_HANDOFF_WIKI_KEYS} keys.` };
    }
    wiki_keys = [];
    for (let i = 0; i < rawWikiKeys.length; i += 1) {
      const k = rawWikiKeys[i];
      if (typeof k !== "string" || !k.trim()) {
        return { ok: false, message: `wiki_keys[${i}] must be a non-empty string.` };
      }
      wiki_keys.push(k.trim());
    }
  }

  const rawSubmitAsync = args.submit_async;
  const rawSubmitAsyncAlias = args.submitAsync;
  if (
    rawSubmitAsync !== undefined &&
    rawSubmitAsyncAlias !== undefined &&
    rawSubmitAsync !== rawSubmitAsyncAlias
  ) {
    return {
      ok: false,
      message: "Conflicting values provided for submit_async and submitAsync."
    };
  }
  const submitAsyncValue = rawSubmitAsync !== undefined ? rawSubmitAsync : rawSubmitAsyncAlias;
  let submit_async = false;
  if (submitAsyncValue !== undefined && submitAsyncValue !== null) {
    if (typeof submitAsyncValue !== "boolean") {
      return { ok: false, message: "submit_async must be a boolean when provided." };
    }
    submit_async = submitAsyncValue;
  }

  return {
    ok: true,
    input: {
      tables,
      business_question: rawQuestion.trim(),
      ...(requested_schedule ? { requested_schedule } : {}),
      ...(wiki_keys && wiki_keys.length > 0 ? { wiki_keys } : {}),
      ...(submit_async ? { submit_async: true } : {})
    }
  };
}

function rawSubmitAsyncRequested(rawArgs: unknown): boolean {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return false;
  const args = rawArgs as Record<string, unknown>;
  return args.submit_async === true || args.submitAsync === true;
}

function findSourceMapEntry(
  sourceMap: SourceMapState,
  req: HandoffTableInput
): SourceMapEntry | undefined {
  const conn = normalizeSourceRef(req.connection_id);
  const schema = normalizeSourceRef(req.schema);
  const table = normalizeSourceRef(req.table);
  const qualified = `${schema}.${table}`;

  // 1. Exact reverse match on (conn, schema.table)
  const revQualified = sourceMap.reverse.get(`${conn}\0${qualified}`);
  if (revQualified) return revQualified;

  // 2. Reverse match on (conn, table) with matching schema
  const revBare = sourceMap.reverse.get(`${conn}\0${table}`);
  if (revBare && normalizeSourceRef(revBare.schema) === schema) return revBare;

  // 3. Forward match on (conn, sourceName) with matching schema
  const fwd = sourceMap.forward.get(`${conn}\0${table}`);
  if (fwd && normalizeSourceRef(fwd.schema) === schema) return fwd;

  // 4. Scan matching connection + schema + table suffix
  for (const entry of sourceMap.forward.values()) {
    if (normalizeSourceRef(entry.connectionId) !== conn) continue;
    if (normalizeSourceRef(entry.schema) !== schema) continue;
    const phys = normalizeSourceRef(entry.physicalTable);
    const barePhys = phys.includes(".") ? phys.slice(phys.lastIndexOf(".") + 1) : phys;
    if (phys === qualified || barePhys === table || normalizeSourceRef(entry.sourceName) === table) {
      return entry;
    }
  }
  return undefined;
}

function isTableAuthorizedForPermissions(
  permissions: EffectivePermissions,
  entry: SourceMapEntry
): boolean {
  const conn = normalizeSourceRef(entry.connectionId);
  const src = normalizeSourceRef(entry.sourceName);
  const phys = normalizeSourceRef(entry.physicalTable);

  const connAllowed =
    permissions.connections.includes("*") ||
    permissions.connections.some((c) => normalizeSourceRef(c) === conn);

  if (permissions.tables.includes("*") && connAllowed) {
    return true;
  }

  for (const cap of permissions.capabilities) {
    if (normalizeSourceRef(cap.connectionId) !== conn) continue;
    const capSrc = normalizeSourceRef(cap.sourceName);
    const capPhys = normalizeSourceRef(cap.physicalTable);
    if (capSrc === src || capPhys === phys) {
      return true;
    }
  }

  return false;
}

function resolveEffectiveRowGrantForTable(
  permissions: EffectivePermissions,
  entry: SourceMapEntry
): RowGrant {
  const conn = normalizeSourceRef(entry.connectionId);
  const src = normalizeSourceRef(entry.sourceName);
  const phys = normalizeSourceRef(entry.physicalTable);

  let mergedCapGrant: RowGrant | undefined;
  for (const cap of permissions.capabilities) {
    if (normalizeSourceRef(cap.connectionId) !== conn) continue;
    const capSrc = normalizeSourceRef(cap.sourceName);
    const capPhys = normalizeSourceRef(cap.physicalTable);
    if (capSrc === src || capPhys === phys) {
      mergedCapGrant = mergedCapGrant
        ? mergeRowGrants(mergedCapGrant, cap.rowGrant)
        : cap.rowGrant;
    }
  }

  return lookupFinalRows(
    permissions.finalRowsBySource,
    entry.connectionId,
    entry.sourceName,
    mergedCapGrant ?? { kind: "all" }
  );
}

function extractRowPolicyConstraints(
  grant: RowGrant,
  roleIds: readonly string[]
): HandoffRowPolicyConstraints | undefined {
  if (grant.kind !== "scoped") return undefined;

  const keySet = new Set<string>();
  for (const pred of grant.predicates) {
    if (typeof pred.field === "string" && SQL_IDENT_RE.test(pred.field.trim())) {
      keySet.add(pred.field.trim());
    }
  }
  for (const arm of grant.orArms) {
    for (const pred of arm) {
      if (typeof pred.field === "string" && SQL_IDENT_RE.test(pred.field.trim())) {
        keySet.add(pred.field.trim());
      }
    }
  }
  const policy_keys = [...keySet].sort();
  if (policy_keys.length === 0) return undefined;

  const source_roles = [...new Set(roleIds.filter((r) => typeof r === "string" && r.trim().length > 0))].sort();
  return {
    protected: true,
    policy_keys,
    source_roles
  };
}

function extractWikiSummary(body: string): string {
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#") && !line.startsWith(">"));
  const joined = lines.join(" ").replace(/\s+/g, " ").trim();
  if (joined.length <= MAX_WIKI_SUMMARY_CHARS) return joined;
  return `${joined.slice(0, MAX_WIKI_SUMMARY_CHARS - 3).trimEnd()}...`;
}

async function defaultLoadTableMetadata(ref: {
  connectionId: string;
  schema: string;
  table: string;
  sourceEntry: SourceMapEntry;
}): Promise<TableSemanticMetadata> {
  let engine = "unknown";
  try {
    const root = await resolveProjectRoot();
    const connections = await readUnifiedConnections(root);
    const matched = connections.find(
      (c) => normalizeSourceRef(c.id) === normalizeSourceRef(ref.connectionId)
    );
    if (matched) {
      const rawType = matched.engine ?? matched.driver ?? matched.wireProtocol;
      engine = normalizeEngineName(rawType);
    }
  } catch {
    // Keep engine as "unknown" if connections metadata is unavailable.
  }

  const paths = await loadContentPaths();
  const schemaFileName = ref.sourceEntry.schemaDisplay ?? ref.sourceEntry.schema;
  const manifestPath = path.join(paths.semanticLayer, ref.connectionId, "_schema", `${schemaFileName}.yaml`);

  const columnsByName = new Map<string, HandoffColumnSpec>();
  let description: string | undefined;
  let grain: string[] | undefined;

  try {
    const rawManifest = await readFile(manifestPath, "utf-8");
    const parsed = parseYaml(rawManifest) as { tables?: Record<string, Record<string, unknown>> } | null;
    const tables = parsed?.tables;
    if (tables && typeof tables === "object") {
      const targetTable = Object.entries(tables).find(
        ([srcName]) => normalizeSourceRef(srcName) === normalizeSourceRef(ref.sourceEntry.sourceName)
      )?.[1];
      if (targetTable && typeof targetTable === "object") {
        const descs = targetTable.descriptions as Record<string, unknown> | undefined;
        const dbDesc = typeof descs?.db === "string" ? descs.db.trim() : typeof targetTable.description === "string" ? targetTable.description.trim() : "";
        if (dbDesc) description = dbDesc;

        const rawCols = targetTable.columns;
        if (Array.isArray(rawCols)) {
          for (const col of rawCols) {
            if (!col || typeof col !== "object") continue;
            const c = col as Record<string, unknown>;
            const name = typeof c.name === "string" ? c.name.trim() : "";
            if (!name) continue;
            const type = typeof c.type === "string" ? c.type.trim() : typeof c.data_type === "string" ? c.data_type.trim() : undefined;
            const colDescs = c.descriptions as Record<string, unknown> | undefined;
            const colDesc =
              typeof colDescs?.db === "string"
                ? colDescs.db.trim()
                : typeof c.description === "string"
                  ? c.description.trim()
                  : undefined;
            columnsByName.set(normalizeColumnName(name), {
              name,
              ...(type ? { type } : {}),
              ...(colDesc ? { description: colDesc } : {})
            });
          }
        } else if (rawCols && typeof rawCols === "object") {
          for (const [colName, colDef] of Object.entries(rawCols as Record<string, unknown>)) {
            const name = colName.trim();
            if (!name) continue;
            const c = colDef && typeof colDef === "object" ? (colDef as Record<string, unknown>) : {};
            const type = typeof c.type === "string" ? c.type.trim() : typeof c.data_type === "string" ? c.data_type.trim() : undefined;
            const colDesc = typeof c.description === "string" ? c.description.trim() : undefined;
            columnsByName.set(normalizeColumnName(name), {
              name,
              ...(type ? { type } : {}),
              ...(colDesc ? { description: colDesc } : {})
            });
          }
        }
      }
    }
  } catch {
    // Manifest absent or unreadable; continue with overlay if available.
  }

  // Try overlay `<semanticLayer>/<conn>/<sourceName>.yaml` for grain & enriched descriptions
  const overlayPath = path.join(paths.semanticLayer, ref.connectionId, `${ref.sourceEntry.sourceName}.yaml`);
  try {
    const rawOverlay = await readFile(overlayPath, "utf-8");
    const parsed = parseYaml(rawOverlay) as Record<string, unknown> | null;
    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.grain)) {
        const cleanGrain = parsed.grain
          .filter((g): g is string => typeof g === "string" && g.trim().length > 0)
          .map((g) => g.trim());
        if (cleanGrain.length > 0) grain = cleanGrain;
      }
      if (!description && typeof parsed.description === "string" && parsed.description.trim()) {
        description = parsed.description.trim();
      }
      if (Array.isArray(parsed.columns)) {
        for (const col of parsed.columns) {
          if (!col || typeof col !== "object") continue;
          const c = col as Record<string, unknown>;
          const name = typeof c.name === "string" ? c.name.trim() : "";
          if (!name) continue;
          const key = normalizeColumnName(name);
          const existing = columnsByName.get(key);
          const colDescs = c.descriptions as Record<string, unknown> | undefined;
          const overlayDesc =
            typeof colDescs?.ai === "string"
              ? colDescs.ai.trim()
              : typeof colDescs?.db === "string"
                ? colDescs.db.trim()
                : typeof c.description === "string"
                  ? c.description.trim()
                  : undefined;
          const type = existing?.type ?? (typeof c.type === "string" ? c.type.trim() : undefined);
          columnsByName.set(key, {
            name: existing?.name ?? name,
            ...(type ? { type } : {}),
            ...(overlayDesc || existing?.description ? { description: overlayDesc ?? existing?.description } : {})
          });
        }
      }
    }
  } catch {
    // Overlay is optional.
  }

  return {
    engine,
    ...(description ? { description } : {}),
    ...(grain ? { grain } : {}),
    columns: [...columnsByName.values()]
  };
}

async function emitAudit(
  writer: (entry: AccessLogEntry) => Promise<number | void>,
  identity: Identity,
  startedAt: number,
  options: ExecuteHandoffOptions,
  record: {
    outcome: "ok" | "denied" | "error";
    tables?: string[];
    handoffId?: string;
    reason?: string;
    submitAsync?: boolean;
    intakeStatus?: string;
    intakeReason?: string;
    productId?: string | null;
    jobId?: string;
  }
): Promise<void> {
  if (options.skipAudit) return;
  try {
    await writer({
      ts: new Date(startedAt).toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: DATA_HANDOFF_PREPARE_TOOL,
      tables: record.tables && record.tables.length > 0 ? record.tables : undefined,
      argsSummary: {
        ...(record.handoffId ? { handoff_id: record.handoffId } : {}),
        ...(record.tables ? { table_count: record.tables.length } : {}),
        ...(record.submitAsync !== undefined ? { submit_async: record.submitAsync } : {}),
        ...(record.intakeStatus ? { intake_status: record.intakeStatus } : {}),
        ...(record.intakeReason ? { intake_reason: record.intakeReason } : {}),
        ...(record.productId !== undefined ? { product_id: record.productId } : {}),
        ...(record.jobId ? { job_id: record.jobId } : {})
      },
      outcome: record.outcome,
      errorDetail: record.reason,
      durationMs: Math.max(0, Date.now() - startedAt),
      requestId: options.requestId ?? `handoff_${startedAt}`,
      lucySessionId: options.lucySessionId,
      lucyTurnId: options.lucyTurnId
    });
  } catch {
    // Never mask primary tool result on best-effort standalone audit write error.
  }
}

type NeutralHandoff = Omit<HandoffV1Payload, "requester" | "schema_version"> & {
  schema_version: typeof MODEL_HANDOFF;
  requester: { user_id: string; roles: string[] };
};

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function intakeFile(options: ExecuteHandoffOptions, id: string) {
  if (!HANDOFF_ID_RE.test(id) || id.length > 160) throw Error("Invalid handoff id");
  const root = options.outboxRoot ?? await resolveProjectRoot();
  const dir = path.join(root, ".ktx-ui", "handoff-outbox");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const folder of [path.dirname(dir), dir]) {
    if ((await lstat(folder)).isSymbolicLink()) throw Error("Invalid handoff directory");
  }
  return path.join(dir, id + ".json");
}

function intakeTarget(options: ExecuteHandoffOptions) {
  const env = options.env ?? process.env;
  return fingerprint([resolveDataModelingEndpoint(options), env.DW_AUTH_DOMAIN, env.DW_CONFIG_GENERATION]);
}

async function freezeIntake(options: ExecuteHandoffOptions, payload: HandoffV1Payload | NeutralHandoff) {
  const file = await intakeFile(options, payload.handoff_id);
  const data = JSON.stringify({target: intakeTarget(options), key: "handoff:" + payload.handoff_id,
    digest: fingerprint(payload), payload});
  const fd = await open(file, "wx", 0o600);
  try { await fd.writeFile(data); await fd.sync(); } finally { await fd.close(); }
  const folder = await open(path.dirname(file), "r");
  try { await folder.sync(); } finally { await folder.close(); }
}

function neutralEnvelope(payload: HandoffV1Payload): NeutralHandoff {
  return { ...payload, schema_version: MODEL_HANDOFF,
      requester: { user_id: payload.requester.lucy_user_id, roles: payload.requester.roles } };
}

async function originalIntake(options: ExecuteHandoffOptions, current: HandoffV1Payload) {
  const file = await intakeFile(options, current.handoff_id);
  if ((await lstat(file)).isSymbolicLink()) throw Error("Invalid snapshot");
  const saved = JSON.parse(await readFile(file,"utf8"));
  const expected = saved.payload.schema_version === MODEL_HANDOFF ? neutralEnvelope(current) : current;
  expected.created_at = saved.payload.created_at;
  if (saved.target !== intakeTarget(options) || saved.key !== "handoff:" + current.handoff_id ||
      saved.digest !== fingerprint(saved.payload) || saved.digest !== fingerprint(expected)) {
    throw Error("Snapshot mismatch");
  }
  return expected;
}

export function auditCorrelation(sessionId?: string, turnId?: string) {
  return { lucySessionId: sessionId, lucyTurnId: turnId };
}

interface HandoffIntakeOutcome {
  sent?: NeutralHandoff;
  intake_status: "accepted" | "duplicate" | "degraded_local_only";
  job_id?: string;
  product_id?: string | null;
  intake_reason?: string;
}

function boundedIntakeProbeOptions(
  options: ExecuteHandoffOptions,
  timeoutMs: number
): Parameters<typeof probeDataModelingCapabilities>[0] {
  return {
    config: {
      modules: {
        data_modeling: {
          enabled: isDataModelingEnabled(options),
          endpoint: resolveDataModelingEndpoint(options),
          bearerToken: resolveDataModelingBearerToken(options),
          timeoutMs
        }
      }
    },
    env: options.env ?? process.env,
    fetchImpl: options.fetchImpl ?? globalThis.fetch
  };
}

/**
 * Optional async handoff submission (`submit_async: true`).
 *
 * Never throws and never loses the generated handoff package: any capability gap,
 * timeout, unreachable engine, or non-2xx response degrades to `degraded_local_only`.
 */
async function submitHandoffIntake(
  payload: HandoffV1Payload,
  options: ExecuteHandoffOptions,
  deps: HandoffPrepareDependencies,
  original?: NeutralHandoff | HandoffV1Payload
): Promise<HandoffIntakeOutcome> {
  let sent = original?.schema_version === MODEL_HANDOFF ? original : undefined;
  const degraded = (reason: string): HandoffIntakeOutcome => ({
    sent,
    intake_status: "degraded_local_only",
    intake_reason: reason
  });

  const endpoint = resolveDataModelingEndpoint(options);
  if (!endpoint) {
    return degraded("data_modeling_endpoint_not_configured");
  }

  // The capability probe and POST share one deadline. Never start a write
  // after the request budget was exhausted by the probe.
  const budgetMs = Math.max(1, Math.min(MAX_HANDOFF_INTAKE_TIMEOUT_MS, resolveDataModelingTimeoutMs(options)));
  const deadline = Date.now() + budgetMs;
  let capabilities = deps.capabilities;
  if (!capabilities) {
    let probe: CapabilitiesProbeResult;
    try {
      probe = deps.probeCapabilities
        ? await deps.probeCapabilities()
        : await probeDataModelingCapabilities(boundedIntakeProbeOptions(options, budgetMs));
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || err.message.toLowerCase().includes("abort"));
      return degraded(isAbort ? "handoff_intake_timeout" : "handoff_intake_unreachable");
    }
    if (!probe.ok) {
      return degraded(probe.reason);
    }
    capabilities = probe.capabilities;
  }
  const supportsIntake = capabilities.operations.some(
    (op) =>
      Boolean(op) &&
      typeof op === "object" &&
      !Array.isArray(op) &&
      (op as Record<string, unknown>).id === "handoff_intake" &&
      (op as Record<string, unknown>).status === "supported"
  );
  if (!supportsIntake) {
    return degraded("handoff_intake_unsupported");
  }

  if (!original && neutralWrites(options) && capabilities.handoff_schema_versions.includes(MODEL_HANDOFF)) {
    sent = neutralEnvelope(payload);
  }
  if (!capabilities.handoff_schema_versions.includes((sent ?? payload).schema_version)) {
    return degraded("unsupported_handoff_version");
  }
  if (!original) {
    try { await (deps.persistIntake ?? freezeIntake)(options, sent ?? payload); }
    catch { return degraded("handoff_snapshot_conflict"); }
  }
  const timeoutMs = deadline - Date.now();
  if (timeoutMs <= 0) return degraded("handoff_intake_timeout");
  const token = resolveDataModelingBearerToken(options);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
      "Idempotency-Key": `handoff:${payload.handoff_id}`
    };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    if (original) {
      const lookup = await fetchFn(endpoint + "/spi/handoffs/" + payload.handoff_id, {
        method:"GET", headers, signal:controller.signal
      });
      if (lookup.ok) {
        const job = await lookup.json();
        if (job.handoff_id !== payload.handoff_id || typeof job.job_id !== "string" ||
            !HANDOFF_ID_RE.test(job.job_id)) return degraded("handoff_intake_invalid_response");
        return {sent, intake_status:"duplicate", job_id:job.job_id};
      }
      if (lookup.status !== 404) return degraded("handoff_lookup_unavailable");
    }
    const response = await fetchFn(`${endpoint}/spi/handoffs`, {
      method: "POST",
      headers,
      body: JSON.stringify(sent ?? payload),
      signal: controller.signal
    });

    if (response.status !== 200 && response.status !== 202) {
      return degraded(`handoff_intake_http_${response.status}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return degraded(controller.signal.aborted ? "handoff_intake_timeout" : "handoff_intake_invalid_response");
    }
    if (Date.now() >= deadline) return degraded("handoff_intake_timeout");
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return degraded("handoff_intake_invalid_response");
    }
    const rec = body as Record<string, unknown>;
    if (
      (rec.status !== "accepted" && rec.status !== "duplicate") ||
      rec.handoff_id !== payload.handoff_id ||
      typeof rec.job_id !== "string" || !HANDOFF_ID_RE.test(rec.job_id) ||
      (rec.product_id != null && (typeof rec.product_id !== "string" || !HANDOFF_ID_RE.test(rec.product_id)))
    ) {
      return degraded("handoff_intake_invalid_response");
    }

    return {
      sent, intake_status: rec.status,
      job_id: rec.job_id,
      ...(rec.product_id !== undefined ? { product_id: rec.product_id } : {})
    };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.message.toLowerCase().includes("abort"));
    return degraded(isAbort ? "handoff_intake_timeout" : "handoff_intake_unreachable");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes `data_handoff_prepare` following strict REQ-0200 and REQ-0248 guardrails.
 */
export async function executeDataHandoffPrepare(
  identity: Identity,
  rawArgs: unknown,
  options: ExecuteHandoffOptions = {}
): Promise<ExecuteHandoffResult> {
  const startedAt = Date.now();
  const deps = options.deps ?? {};
  const auditWriter = deps.writeAuditLog ?? writeLog;

  // 1. Module switch check — zero footprint, zero external probes when disabled (SC-11)
  if (!isDataModelingEnabled(options)) {
    return {
      ok: false,
      reason: "tool_unavailable",
      category: "governance",
      message: "Tool data_handoff_prepare is unavailable because the data modeling module is disabled."
    };
  }

  // 2. Identity & tool-level ACL check BEFORE parameter validation (REQ-0200 / SC-01)
  const checkChannel = deps.checkToolChannel ?? checkToolChannelOnly;
  const channelDecision = await checkChannel(identity, DATA_HANDOFF_PREPARE_TOOL);
  if (!channelDecision.allowed) {
    const reason = channelDecision.reason ?? "tool_forbidden";
    await emitAudit(auditWriter, identity, startedAt, options, {
      outcome: "denied",
      reason
    });
    return {
      ok: false,
      reason,
      category: "authorization",
      message: `Access denied: ${reason}`
    };
  }

  // 3. Optional SPI capability handshake check (SC-12)
  // When `submit_async` is requested, capability/intake failures must degrade to
  // `degraded_local_only` after package generation rather than blocking the handoff.
  const submitAsyncRequested = rawSubmitAsyncRequested(rawArgs);
  const configuredEndpoint = resolveDataModelingEndpoint(options);
  if (
    !submitAsyncRequested &&
    (options.requireCapabilityHandshake || configuredEndpoint || deps.probeCapabilities)
  ) {
    const probe = deps.probeCapabilities
      ? await deps.probeCapabilities()
      : await probeDataModelingCapabilities(options);
    if (!probe.ok) {
      await emitAudit(auditWriter, identity, startedAt, options, {
        outcome: "error",
        reason: probe.reason
      });
      return {
        ok: false,
        reason: probe.reason,
        category: "governance",
        message: probe.message,
        detail: {
          status: probe.status,
          ...(probe.supportedHandoffVersions ? { supported_handoff_versions: probe.supportedHandoffVersions } : {})
        }
      };
    }
  }

  // 4. Validate input parameters
  const parsed = parseHandoffInput(rawArgs);
  if (!parsed.ok) {
    await emitAudit(auditWriter, identity, startedAt, options, {
      outcome: "error",
      reason: "invalid_arguments"
    });
    return {
      ok: false,
      reason: "invalid_arguments",
      category: "input",
      message: parsed.message
    };
  }
  const input = parsed.input;

  // 5. Resolve effective permissions & source map, then verify per-table ACL (fail-closed / SC-02)
  const resolvePerms = deps.resolveEffectivePermissions ?? effectivePermissions;
  const permResult = await resolvePerms(identity);
  if (!permResult.ok) {
    await emitAudit(auditWriter, identity, startedAt, options, {
      outcome: "denied",
      reason: permResult.reason
    });
    return {
      ok: false,
      reason: permResult.reason,
      category: "authorization",
      message: `Access denied: ${permResult.reason}`
    };
  }
  const permissions = permResult.permissions;

  const sourceMap = deps.getSourceMap
    ? await deps.getSourceMap()
    : await committedSourceMap().catch(() => loadSourceMap());

  const resolvedTables: Array<{ input: HandoffTableInput; entry: SourceMapEntry }> = [];
  for (const tbl of input.tables) {
    const entry = findSourceMapEntry(sourceMap, tbl);
    if (!entry || !isTableAuthorizedForPermissions(permissions, entry)) {
      await emitAudit(auditWriter, identity, startedAt, options, {
        outcome: "denied",
        tables: input.tables.map((t) => `${t.connection_id}.${t.schema}.${t.table}`),
        reason: "table_forbidden"
      });
      return {
        ok: false,
        reason: "table_forbidden",
        category: "authorization",
        message: "One or more requested tables are not authorized for handoff export."
      };
    }
    resolvedTables.push({ input: tbl, entry });
  }

  // 6 & 7. Read manifest/overlay, apply P0-A column exposure pruning (SC-03), extract Row Policy keys (SC-05)
  const exposureSnapshot = deps.getExposureSnapshot
    ? await deps.getExposureSnapshot()
    : await loadServingGeneration();
  const loadMeta = deps.loadTableMetadata ?? defaultLoadTableMetadata;

  const upstreamTables: HandoffUpstreamTable[] = [];
  const auditTableNames: string[] = [];

  for (const { input: tbl, entry } of resolvedTables) {
    const exposureSet = loadExposureSet(
      entry.connectionId,
      entry.schema,
      entry.sourceName,
      exposureSnapshot
    );
    const expVerdict = exposureDecision(exposureSet, DATA_HANDOFF_PREPARE_TOOL, {
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName
    });
    if (!expVerdict.allow) {
      await emitAudit(auditWriter, identity, startedAt, options, {
        outcome: "denied",
        tables: input.tables.map((t) => `${t.connection_id}.${t.schema}.${t.table}`),
        reason: FIELD_EXPOSURE_UNAVAILABLE
      });
      return {
        ok: false,
        reason: FIELD_EXPOSURE_UNAVAILABLE,
        category: "governance",
        message: "Field exposure policy is unavailable for one or more requested tables."
      };
    }

    const meta = await loadMeta({
      connectionId: entry.connectionId,
      schema: entry.schema,
      table: tbl.table,
      sourceEntry: entry
    });

    const excluded = expVerdict.mode === "trimmed" ? expVerdict.excluded : undefined;
    const exposedColumns = excluded
      ? meta.columns.filter((col) => !excluded.has(normalizeColumnName(col.name)))
      : [...meta.columns];

    const exposedGrain = meta.grain
      ? (excluded ? meta.grain.filter((g) => !excluded.has(normalizeColumnName(g))) : [...meta.grain])
      : undefined;

    const rowGrant = resolveEffectiveRowGrantForTable(permissions, entry);
    const rowPolicyConstraints = extractRowPolicyConstraints(rowGrant, permissions.roleIds);

    const physTableName = entry.physicalTable.includes(".")
      ? entry.physicalTable.slice(entry.physicalTable.lastIndexOf(".") + 1)
      : entry.physicalTable;

    upstreamTables.push({
      connection_id: tbl.connection_id,
      engine: normalizeEngineName(meta.engine),
      schema: tbl.schema,
      table: physTableName || tbl.table,
      ...(exposedGrain && exposedGrain.length > 0 ? { grain: exposedGrain } : {}),
      ...(meta.description ? { description: meta.description } : {}),
      columns: exposedColumns.map((c) => ({
        name: c.name,
        ...(c.type ? { type: c.type } : {}),
        ...(c.description ? { description: c.description } : {})
      })),
      ...(rowPolicyConstraints ? { row_policy_constraints: rowPolicyConstraints } : {})
    });
    auditTableNames.push(`${tbl.connection_id}.${tbl.schema}.${physTableName || tbl.table}`);
  }

  // 8. Validate wiki_keys against allowed_roles (SC-04, fail-closed)
  let wikiReferences: HandoffWikiReference[] | undefined;
  if (input.wiki_keys && input.wiki_keys.length > 0) {
    const checkWiki = deps.checkWikiAccess ?? ((id, key) => canAccessWikiKey(id, key, "read"));
    wikiReferences = [];
    for (const key of input.wiki_keys) {
      const { page, decision } = await checkWiki(identity, key);
      if (!decision.allowed || !page) {
        await emitAudit(auditWriter, identity, startedAt, options, {
          outcome: "denied",
          tables: auditTableNames,
          reason: "wiki_forbidden"
        });
        return {
          ok: false,
          reason: "wiki_forbidden",
          category: "authorization",
          message: "One or more requested Wiki references are not authorized or unavailable."
        };
      }
      wikiReferences.push({
        key: page.key,
        ...(page.title ? { title: page.title } : {}),
        summary: extractWikiSummary(page.body)
      });
    }
  }

  // 9. Assemble payload, run recursive secret/IP scan & schema validation (SC-06, SC-07)
  const now = deps.now ? deps.now() : new Date();
  const resume = (rawArgs as {resume_handoff_id?: unknown}).resume_handoff_id;
  if (resume !== undefined && (typeof resume !== "string" || !HANDOFF_ID_RE.test(resume) ||
      !input.submit_async || resume.length > 160)) {
    return {ok:false, category:"input", reason:"invalid_arguments", message:"Invalid resume request."};
  }
  const handoffId = resume ?? (deps.generateHandoffId ? deps.generateHandoffId(now) : defaultGenerateHandoffId(now));
  const payload: HandoffV1Payload = {
    schema_version: HANDOFF_SCHEMA_VERSION,
    handoff_id: handoffId,
    created_at: now.toISOString(),
    requester: {
      lucy_user_id: identity.userId,
      roles: [...new Set(permissions.roleIds)].sort()
    },
    business_question: input.business_question,
    ...(input.requested_schedule ? { requested_schedule: input.requested_schedule } : {}),
    upstream_tables: upstreamTables,
    ...(wikiReferences && wikiReferences.length > 0 ? { wiki_references: wikiReferences } : {})
  };

  const secretHits = scanHandoffForForbiddenSecrets(payload);
  if (secretHits.length > 0) {
    await emitAudit(auditWriter, identity, startedAt, options, {
      outcome: "error",
      tables: auditTableNames,
      handoffId,
      reason: "handoff_secret_scan_failed"
    });
    return {
      ok: false,
      reason: "handoff_secret_scan_failed",
      category: "governance",
      message: "Handoff export blocked by credential and sensitive-value guardrail."
    };
  }

  const schemaCheck = validateHandoffV1Payload(payload);
  if (!schemaCheck.ok) {
    await emitAudit(auditWriter, identity, startedAt, options, {
      outcome: "error",
      tables: auditTableNames,
      handoffId,
      reason: "handoff_schema_invalid"
    });
    return {
      ok: false,
      reason: "handoff_schema_invalid",
      category: "governance",
      message: "Generated handoff payload failed schema contract validation."
    };
  }

  // 9.5 Optional async handoff intake delivery (SC-06, SC-07)
  let intake: HandoffIntakeOutcome | undefined;
  if (input.submit_async === true) {
    let original;
    if (resume) {
      try {
        original = await originalIntake(options, payload);
        payload.created_at = original.created_at;
      } catch {
        return {ok:false, category:"governance", reason:"handoff_snapshot_conflict",
          message:"Cannot verify the original request under the current access rules."};
      }
    }
    intake = await submitHandoffIntake(payload, options, deps, original);
  }

  // 10. Audit write (SC-08)
  await emitAudit(auditWriter, identity, startedAt, options, {
    outcome: "ok",
    tables: auditTableNames,
    handoffId,
    ...(input.submit_async === true
      ? {
          submitAsync: true,
          intakeStatus: intake?.intake_status,
          intakeReason: intake?.intake_reason,
          productId: intake?.product_id,
          jobId: intake?.job_id
        }
      : {})
  });

  return {
    ok: true,
    handoffId,
    payload: intake?.sent ?? payload,
    tables: auditTableNames,
    ...(intake
      ? {
          intake_status: intake.intake_status,
          ...(intake.job_id ? { job_id: intake.job_id } : {}),
          ...(intake.product_id !== undefined ? { product_id: intake.product_id } : {}),
          ...(intake.intake_reason ? { intake_reason: intake.intake_reason } : {})
        }
      : {})
  };
}
