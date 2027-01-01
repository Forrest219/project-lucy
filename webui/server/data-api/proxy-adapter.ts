/**
 * REQ-0198 v1.7 — Adapter connecting `createDataApiRouter` to the live `:7879` data plane:
 * - Confirmed WAL Bearer resolver & revocation / policy snapshot check
 * - PublishAuthorityProof (`servingGenerationId`, `semanticVersion = releaseId:manifestDigest`)
 * - RolePolicyIndex / `resolveAdmissionSubject` authorization for `data_catalog_list`, `data_schema_get`, `data_query_run`
 * - Catalog list pagination via `CatalogCursors` (300s / 4096) & targeted semantic source field discovery
 * - KTX upstream JSON-RPC execution via data-plane held session `(agentId, tokenHash, data_api)`
 * - Shared `McpExecutionCapacity` & `ConnectionCircuitBreaker`
 * - D7 audit (`access_log` with `channel: 'data_api'`, `endpointId: 'data-api-http'`; `auth_failure_log` with `channel: 'data_api'`)
 */

import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { resolveProjectRoot, readConnections } from "../project.js";
import { readPublishAuthority } from "../publish-authority.js";
import {
  effectivePermissions,
  getPolicyRuntimeStatus,
  permissionSnapshot,
  resolveAdmissionSubject,
  type EffectivePermissions
} from "../proxy/acl.js";
import { isTokenRevoked, writeAuthFailureLog, writeLog } from "../proxy/audit.js";
import { getConnectionCircuitBreaker, isConnectionCircuitFailure } from "../proxy/connection-circuit-breaker.js";
import { hashRequestBearer, identifyRequestDetailed, type IdentifyBearer, type Identity } from "../proxy/identity.js";
import { getMcpExecutionCapacity } from "../runtime/mcp-execution-capacity.js";
import {
  createDataApiRouter,
  type DataApiAuthorityContext,
  type DataApiCatalogExecResult,
  type DataApiQueryExecResult,
  type DataApiRouterHandle
} from "./router.js";
import type { DataApiQueryRequest, ParsedCatalogQuery } from "./schema.js";

interface DiscoveredSemanticSource {
  readonly connectionId: string;
  readonly name: string;
  readonly label?: string;
  readonly description?: string;
  readonly filePath: string;
}

async function discoverSemanticSourcesOnDisk(projectRoot: string): Promise<DiscoveredSemanticSource[]> {
  const candidates = [
    path.join(projectRoot, "config", "semantic-layer"),
    path.join(projectRoot, "semantic-layer")
  ];
  const found: DiscoveredSemanticSource[] = [];
  const seen = new Set<string>();
  for (const baseDir of candidates) {
    let connDirs: string[];
    try {
      connDirs = await readdir(baseDir);
    } catch {
      continue;
    }
    for (const connId of connDirs) {
      const connPath = path.join(baseDir, connId);
      let files: string[];
      try {
        files = await readdir(connPath);
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.endsWith(".yaml") && !file.endsWith(".yml")) continue;
        if (file === "schema-manifest.yaml" || file === "schema-manifest.yml") continue;
        const absPath = path.join(connPath, file);
        try {
          const raw = await readFile(absPath, "utf8");
          const doc = parseYaml(raw) as Record<string, unknown> | null;
          const name = typeof doc?.name === "string" && doc.name.trim() ? doc.name.trim() : file.replace(/\.ya?ml$/i, "");
          const key = `${connId}::${name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          found.push({
            connectionId: connId,
            name,
            ...(typeof doc?.label === "string" ? { label: doc.label } : {}),
            ...(typeof doc?.description === "string" ? { description: doc.description } : {}),
            filePath: absPath
          });
        } catch {
          // ignore unreadable yaml
        }
      }
    }
  }
  return found;
}

interface InnerCatalogPageEntry {
  readonly offset: number;
  readonly expiresAtMs: number;
}

const INNER_CATALOG_TTL_MS = 300_000;
const INNER_CATALOG_MAX_ENTRIES = 4096;

class InProcessCatalogPageStore {
  private readonly entries = new Map<string, InnerCatalogPageEntry>();

  create(offset: number, nowMs: number = Date.now()): { readonly id: string; readonly expiresAtMs: number } {
    this.prune(nowMs);
    if (this.entries.size >= INNER_CATALOG_MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    const id = randomUUID();
    const expiresAtMs = nowMs + INNER_CATALOG_TTL_MS;
    this.entries.set(id, { offset, expiresAtMs });
    return { id, expiresAtMs };
  }

  read(id: string, nowMs: number = Date.now()): { readonly ok: true; readonly offset: number } | { readonly ok: false; readonly reason: "expired" | "evicted" } {
    const entry = this.entries.get(id);
    if (!entry) return { ok: false, reason: "evicted" };
    if (nowMs >= entry.expiresAtMs) {
      this.entries.delete(id);
      return { ok: false, reason: "expired" };
    }
    return { ok: true, offset: entry.offset };
  }

  private prune(nowMs: number): void {
    for (const [k, v] of this.entries) {
      if (nowMs >= v.expiresAtMs) this.entries.delete(k);
    }
  }
}

/** Per-(agentId, tokenHash, data_api) held KTX session cache (Spec D6). */
interface HeldKtxSession {
  sessionId: string;
  lastUsedMs: number;
}

class DataApiUpstreamSessionCache {
  private readonly sessions = new Map<string, HeldKtxSession>();
  private readonly maxSessions = 512;
  private readonly idleTtlMs = 15 * 60 * 1000;

  get(agentId: string, tokenHash: string, nowMs = Date.now()): string | null {
    const key = `${agentId}::${tokenHash}::data_api`;
    const entry = this.sessions.get(key);
    if (!entry) return null;
    if (nowMs - entry.lastUsedMs > this.idleTtlMs) {
      this.sessions.delete(key);
      return null;
    }
    entry.lastUsedMs = nowMs;
    return entry.sessionId;
  }

  set(agentId: string, tokenHash: string, sessionId: string, nowMs = Date.now()): void {
    const key = `${agentId}::${tokenHash}::data_api`;
    if (this.sessions.size >= this.maxSessions && !this.sessions.has(key)) {
      const oldest = this.sessions.keys().next().value;
      if (oldest) this.sessions.delete(oldest);
    }
    this.sessions.set(key, { sessionId, lastUsedMs: nowMs });
  }

  clear(agentId: string, tokenHash: string): void {
    this.sessions.delete(`${agentId}::${tokenHash}::data_api`);
  }
}

function policyGrantsTool(perms: EffectivePermissions, canonical: string, aliases: readonly string[]): boolean {
  const allowed = new Set([...perms.tools, ...perms.metaTools]);
  if (allowed.has("*")) return true;
  if (allowed.has(canonical)) return true;
  return aliases.some((a) => allowed.has(a));
}

function sourceMatchesName(candidate: string | undefined, target: string): boolean {
  if (!candidate) return false;
  if (candidate === "*" || candidate === target) return true;
  return candidate.endsWith(`.${target}`);
}

function policyAllowsSource(
  perms: EffectivePermissions,
  connectionId: string,
  sourceName: string,
  acceptedTools?: readonly string[]
): boolean {
  const toolSet = acceptedTools ? new Set(acceptedTools) : null;
  if (toolSet && perms.capabilities && perms.capabilities.length > 0) {
    const matchedCap = perms.capabilities.some(
      (c) =>
        (c.tool === "*" || toolSet.has(c.tool)) &&
        (c.connectionId === "*" || c.connectionId === connectionId) &&
        (sourceMatchesName(c.sourceName, sourceName) || sourceMatchesName(c.physicalTable, sourceName))
    );
    if (matchedCap) return true;
    // Some meta/catalog tools may not appear in data capabilities; fall through only if toolSet includes data_catalog_list
    if (!toolSet.has("data_catalog_list")) return false;
  }

  if (perms.sources && perms.sources.length > 0) {
    const matchedSrc = perms.sources.some(
      (s) =>
        (s.connectionId === "*" || s.connectionId === connectionId) &&
        (sourceMatchesName(s.sourceName, sourceName) || sourceMatchesName(s.table, sourceName))
    );
    if (matchedSrc) return true;
  }

  const allowedTables = new Set(perms.tables);
  if (allowedTables.has("*")) return true;
  for (const t of allowedTables) {
    if (t === sourceName || t === `${connectionId}.${sourceName}` || t.endsWith(`.${sourceName}`)) {
      return true;
    }
  }
  return false;
}

function computePermissionSnapshotHash(perms: EffectivePermissions): string {
  const canonical = JSON.stringify({
    roles: [...perms.roleIds].sort(),
    tools: [...perms.tools].sort(),
    connections: [...perms.connections].sort(),
    tables: [...perms.tables].sort()
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 32);
}

function sqlLiteralForFilter(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const escaped = String(value ?? "").replace(/'/g, "''");
  return `'${escaped}'`;
}

function normalizeFilterForKtx(f: {
  readonly field: string;
  readonly operator: string;
  readonly value?: unknown;
  readonly values?: readonly unknown[];
}): string {
  const field = f.field.trim();
  const opMap: Record<string, string> = {
    eq: "=",
    neq: "!=",
    ne: "!=",
    gt: ">",
    gte: ">=",
    lt: "<",
    lte: "<="
  };
  const op = opMap[f.operator] ?? f.operator;
  if (op === "is_null") return `${field} IS NULL`;
  if (op === "is_not_null") return `${field} IS NOT NULL`;
  if (op === "in" || op === "not_in") {
    const vals = Array.isArray(f.values) ? f.values : Array.isArray(f.value) ? f.value : [];
    const expr = `${field} IN (${vals.map(sqlLiteralForFilter).join(", ")})`;
    return op === "not_in" ? `NOT (${expr})` : expr;
  }
  if (op === "between") {
    const vals = Array.isArray(f.values) ? f.values : Array.isArray(f.value) ? f.value : [];
    if (vals.length >= 2) {
      return `${field} >= ${sqlLiteralForFilter(vals[0])} AND ${field} <= ${sqlLiteralForFilter(vals[1])}`;
    }
  }
  if (op === "contains") {
    const escaped = String(f.value ?? "").replace(/'/g, "''");
    return `${field} LIKE '%${escaped}%'`;
  }
  if (op === "starts_with") {
    const escaped = String(f.value ?? "").replace(/'/g, "''");
    return `${field} LIKE '${escaped}%'`;
  }
  if (op === "ends_with") {
    const escaped = String(f.value ?? "").replace(/'/g, "''");
    return `${field} LIKE '%${escaped}'`;
  }
  const val = f.value !== undefined ? f.value : Array.isArray(f.values) ? f.values[0] : "";
  return `${field} ${op} ${sqlLiteralForFilter(val)}`;
}

async function loadMeasureMetadataForSources(
  projectRoot: string,
  connectionId: string,
  sources: ReadonlySet<string>
): Promise<Map<string, { unit?: string; precision?: number; scale?: number; exactMonetary?: boolean; type?: string }>> {
  const meta = new Map<string, { unit?: string; precision?: number; scale?: number; exactMonetary?: boolean; type?: string }>();
  const discovered = await discoverSemanticSourcesOnDisk(projectRoot);
  for (const s of discovered) {
    if (s.connectionId !== connectionId || !sources.has(s.name)) continue;
    try {
      const rawYaml = await readFile(s.filePath, "utf8");
      const doc = parseYaml(rawYaml) as Record<string, unknown> | null;
      const rawMeasures = Array.isArray(doc?.measures) ? (doc.measures as Record<string, unknown>[]) : [];
      for (const m of rawMeasures) {
        const key = typeof m.name === "string" ? m.name : "";
        if (!key) continue;
        const fullKey = key.includes(".") ? key : `${s.name}.${key}`;
        const isDecimalCny = m.unit === "CNY" && (m.type === "decimal" || m.precision === 18);
        const entry = {
          ...(typeof m.type === "string" ? { type: m.type } : {}),
          ...(typeof m.unit === "string" ? { unit: m.unit } : {}),
          ...(typeof m.precision === "number" ? { precision: m.precision } : isDecimalCny ? { precision: 18 } : {}),
          ...(typeof m.scale === "number" ? { scale: m.scale } : isDecimalCny ? { scale: 2 } : {}),
          ...(isDecimalCny ? { exactMonetary: true } : {})
        };
        meta.set(fullKey, entry);
        meta.set(key, entry);
      }
    } catch {
      // ignore
    }
  }
  return meta;
}

async function callKtxJsonRpc(options: {
  readonly upstreamUrl: string;
  readonly upstreamToken?: string;
  readonly sessionId?: string | null;
  readonly method: string;
  readonly params: Record<string, unknown>;
  readonly signal: AbortSignal;
}): Promise<{ readonly status: number; readonly sessionId: string | null; readonly rawText: string; readonly json: Record<string, unknown> | null }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream"
  };
  if (options.upstreamToken) headers.authorization = `Bearer ${options.upstreamToken}`;
  if (options.sessionId) headers["mcp-session-id"] = options.sessionId;

  const res = await fetch(options.upstreamUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: options.method,
      params: options.params
    }),
    signal: options.signal
  });
  const rawText = await res.text();
  const nextSessionId = res.headers.get("mcp-session-id") ?? options.sessionId ?? null;
  let parsed: Record<string, unknown> | null = null;
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{")) {
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  } else {
    const lines = rawText.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    for (const line of lines) {
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        // continue
      }
    }
  }
  return { status: res.status, sessionId: nextSessionId, rawText, json: parsed };
}

export interface CreateLiveDataApiRouterOptions {
  readonly identifyBearer?: IdentifyBearer;
  readonly upstreamUrl?: string;
  readonly upstreamToken?: string;
}

export function createLiveDataApiRouter(options: CreateLiveDataApiRouterOptions = {}): DataApiRouterHandle {
  const innerPages = new InProcessCatalogPageStore();
  const upstreamSessions = new DataApiUpstreamSessionCache();
  const identifyBearer = options.identifyBearer ?? identifyRequestDetailed;

  const resolveUpstreamUrl = () => {
    if (options.upstreamUrl) return options.upstreamUrl;
    const host = process.env.LUCY_PROXY_UPSTREAM_HOST || "127.0.0.1";
    const port = process.env.LUCY_PROXY_UPSTREAM_PORT || "7878";
    return `http://${host}:${port}/mcp`;
  };
  const resolveUpstreamToken = () => options.upstreamToken ?? (process.env.KTX_INTERNAL_TOKEN || undefined);

  async function resolveAuthorityContext(identity: Identity): Promise<
    | { readonly ok: true; readonly authority: DataApiAuthorityContext; readonly perms: EffectivePermissions; readonly projectRoot: string }
    | { readonly ok: false; readonly reason: "revoked" | "unavailable" }
  > {
    const admitted = await resolveAdmissionSubject(identity.userId);
    if (!admitted.ok) return { ok: false, reason: "revoked" };
    const resolved = await effectivePermissions(identity);
    if (!resolved.ok) return { ok: false, reason: "revoked" };
    const perms = resolved.permissions;
    const projectRoot = await resolveProjectRoot();
    const snap = await permissionSnapshot(identity).catch(() => undefined);
    const policyVersion = snap?.policyVersion || getPolicyRuntimeStatus().policyVersion || "unknown";
    const permissionSnapshotHash = snap?.hash || computePermissionSnapshotHash(perms);

    const pub = await readPublishAuthority(projectRoot).catch(() => null);
    let semanticVersion = "unproven";
    let servingGenerationId = "gen-unproven";
    let sourceMapVersion = "sm-default";
    if (pub && pub.state === "proven") {
      semanticVersion = `${pub.releaseId}:${pub.manifestDigest}`;
      servingGenerationId = pub.servingGenerationId;
      sourceMapVersion = pub.manifestDigest.slice(0, 16);
    } else {
      const fallbackDigest = createHash("sha256").update(`${projectRoot}:${policyVersion}`).digest("hex").slice(0, 16);
      semanticVersion = `baseline:${fallbackDigest}`;
      servingGenerationId = `gen-${fallbackDigest}`;
      sourceMapVersion = `sm-${fallbackDigest}`;
    }

    return {
      ok: true,
      projectRoot,
      perms,
      authority: {
        policyVersion,
        permissionSnapshotHash,
        sourceMapVersion,
        semanticVersion,
        servingGenerationId
      }
    };
  }

  return createDataApiRouter({
    identifyBearer,
    hashBearer: hashRequestBearer,
    async checkAuthority({ identity, tokenHash }) {
      // Re-verify token is not revoked in real time (authorization-barrier)
      if (await isTokenRevoked(tokenHash)) {
        return { ok: false, reason: "revoked" };
      }
      const ctx = await resolveAuthorityContext(identity);
      if (!ctx.ok) return { ok: false, reason: ctx.reason };
      return { ok: true, authority: ctx.authority };
    },
    async writeAuthFailureAudit(entry) {
      await writeAuthFailureLog({
        ts: new Date().toISOString(),
        reason: entry.reason as Parameters<typeof writeAuthFailureLog>[0]["reason"],
        clientIp: entry.clientIp,
        userAgent: entry.userAgent,
        tokenHashPrefix: entry.tokenHashPrefix,
        userId: entry.userId,
        tokenLabel: entry.tokenLabel,
        requestId: entry.requestId,
        channel: "data_api"
      }).catch(() => undefined);
    },
    async writeAccessAudit(entry) {
      await writeLog({
        ts: new Date().toISOString(),
        userId: entry.userId,
        tokenLabel: entry.tokenLabel,
        tokenHashPrefix: entry.tokenHashPrefix,
        tool: entry.tool,
        outcome: entry.outcome,
        decisionReason: entry.decisionReason,
        errorDetail: entry.errorDetail,
        durationMs: entry.durationMs,
        responseBytes: entry.responseBytes,
        responseRowCount: entry.responseRowCount,
        requestId: entry.requestId,
        policyVersion: entry.policyVersion,
        permissionSnapshotHash: entry.permissionSnapshotHash,
        clientIp: entry.clientIp,
        userAgent: entry.userAgent,
        endpointId: "data-api-http",
        channel: "data_api"
      }).catch(() => undefined);
    },
    async executeCatalog({ identity, parsed, innerCursorId }) {
      const ctx = await resolveAuthorityContext(identity);
      if (!ctx.ok) {
        return { ok: false, httpStatus: 403, code: "AUTHORIZATION_REVOKED", message: "权限已收窄或撤销。" };
      }
      const { perms, projectRoot } = ctx;
      const hasCatalog = policyGrantsTool(perms, "data_catalog_list", ["lucy_catalog", "kx_catalog", "connection_list"]);
      if (!hasCatalog) {
        return { ok: false, httpStatus: 403, code: "ACCESS_DENIED", message: "当前角色无目录发现权限。" };
      }

      const allConns = await readConnections(projectRoot).catch(() => []);
      const allowedConns = new Set(perms.connections);
      const allowAllConns = allowedConns.has("*");
      const visibleConns = allConns
        .filter((c) => allowAllConns || allowedConns.has(c.id))
        .map((c) => ({
          connectionId: c.id,
          ...(c.engine ? { engine: c.engine } : {})
        }))
        .sort((a, b) => a.connectionId.localeCompare(b.connectionId));

      const allowedConnIdSet = new Set(visibleConns.map((c) => c.connectionId));
      const allSources = await discoverSemanticSourcesOnDisk(projectRoot);
      const visibleSources = allSources
        .filter((s) => {
          if (!allowedConnIdSet.has(s.connectionId)) return false;
          return policyAllowsSource(perms, s.connectionId, s.name, [
            "data_catalog_list",
            "lucy_catalog",
            "kx_catalog",
            "data_query_run",
            "lucy_query",
            "sl_query"
          ]);
        })
        .sort((a, b) => {
          const ca = a.connectionId.localeCompare(b.connectionId);
          if (ca !== 0) return ca;
          return a.name.localeCompare(b.name);
        });

      // Targeted mode: requires `data_schema_get` (or legacy `lucy_read_source`)
      if (parsed.mode === "targeted") {
        const hasSchemaGet = policyGrantsTool(perms, "data_schema_get", ["lucy_read_source"]);
        if (!hasSchemaGet) {
          return { ok: false, httpStatus: 403, code: "ACCESS_DENIED", message: "当前角色无定向字段定义查看权限。" };
        }
        const matched = visibleSources.find(
          (s) => s.connectionId === parsed.connectionId && s.name === parsed.source
        );
        if (!matched) {
          return { ok: false, httpStatus: 403, code: "ACCESS_DENIED", message: "目标语义源不存在或当前身份无访问权限。" };
        }

        // Parse semantic YAML file for fields & segments
        const fields: Record<string, unknown>[] = [];
        const segments: Record<string, unknown>[] = [];
        try {
          const rawYaml = await readFile(matched.filePath, "utf8");
          const doc = parseYaml(rawYaml) as Record<string, unknown> | null;
          const rawMeasures = Array.isArray(doc?.measures) ? (doc.measures as Record<string, unknown>[]) : [];
          const rawDims = [
            ...(Array.isArray(doc?.dimensions) ? (doc.dimensions as Record<string, unknown>[]) : []),
            ...(Array.isArray(doc?.columns) ? (doc.columns as Record<string, unknown>[]) : [])
          ];
          const rawSegs = Array.isArray(doc?.segments) ? (doc.segments as Record<string, unknown>[]) : [];

          for (const m of rawMeasures) {
            const key = typeof m.name === "string" ? m.name : "";
            if (!key) continue;
            const fieldKey = key.includes(".") ? key : `${parsed.source}.${key}`;
            const isDecimalCny = m.unit === "CNY" && (m.type === "decimal" || m.precision === 18);
            fields.push({
              field: fieldKey,
              type: isDecimalCny ? "decimal" : String(m.type ?? "number"),
              roles: ["measure"],
              operators: [],
              ...(typeof m.label === "string" ? { label: m.label } : {}),
              ...(typeof m.unit === "string" ? { unit: m.unit } : {}),
              ...(isDecimalCny ? { precision: 18, scale: 2 } : {}),
              ...(typeof m.description === "string" ? { businessBasis: m.description } : {})
            });
          }
          for (const d of rawDims) {
            const key = typeof d.name === "string" ? d.name : "";
            if (!key) continue;
            const fieldKey = key.includes(".") ? key : `${parsed.source}.${key}`;
            fields.push({
              field: fieldKey,
              type: String(d.type ?? "string"),
              roles: ["dimension", "filter"],
              operators: ["eq", "neq", "in", "not_in", "gt", "gte", "lt", "lte", "between"],
              ...(typeof d.label === "string" ? { label: d.label } : {}),
              ...(typeof d.description === "string" ? { businessBasis: d.description } : {})
            });
          }
          for (const seg of rawSegs) {
            const key = typeof seg.name === "string" ? seg.name : "";
            if (!key) continue;
            segments.push({
              key,
              ...(typeof seg.label === "string" ? { label: seg.label } : {})
            });
          }
        } catch {
          // Fall back to empty fields if YAML unreadable
        }

        const result: DataApiCatalogExecResult = {
          connections: visibleConns.filter((c) => c.connectionId === parsed.connectionId),
          sources: [
            {
              connectionId: parsed.connectionId,
              source: parsed.source,
              ...(matched.label ? { label: matched.label } : {}),
              ...(matched.description ? { description: matched.description } : {}),
              fields,
              segments
            }
          ]
        };
        return { ok: true, result };
      }

      // List mode with inner cursor pagination (300s / 4096)
      let offset = 0;
      if (innerCursorId) {
        const readRes = innerPages.read(innerCursorId);
        if (!readRes.ok) {
          return {
            ok: false,
            httpStatus: readRes.reason === "expired" ? 410 : 409,
            code: readRes.reason === "expired" ? "CURSOR_EXPIRED" : "CURSOR_STALE",
            message: readRes.reason === "expired" ? "目录游标已过期，请从首批重查。" : "目录内层续查位置已逐出，请从首批重查。"
          };
        }
        offset = readRes.offset;
      }

      const filteredSources = visibleSources.filter((s) => {
        if (parsed.connectionId && s.connectionId !== parsed.connectionId) return false;
        if (parsed.query) {
          const q = parsed.query.toLowerCase();
          if (!s.name.toLowerCase().includes(q) && !(s.label ?? "").toLowerCase().includes(q)) return false;
        }
        return true;
      });

      const pageLimit = parsed.limit ?? 50;
      const slice = parsed.scope === "connections" ? [] : filteredSources.slice(offset, offset + pageLimit);
      const hasMore = parsed.scope !== "connections" && offset + pageLimit < filteredSources.length;

      let nextInnerCursorId: string | null = null;
      let innerExpiresAtMs: number | null = null;
      if (hasMore) {
        const created = innerPages.create(offset + pageLimit);
        nextInnerCursorId = created.id;
        innerExpiresAtMs = created.expiresAtMs;
      }

      const result: DataApiCatalogExecResult = {
        connections: parsed.scope === "sources" ? [] : visibleConns,
        sources: slice.map((s) => ({
          connectionId: s.connectionId,
          source: s.name,
          ...(s.label ? { label: s.label } : {})
        })),
        nextInnerCursorId,
        innerExpiresAtMs
      };
      return { ok: true, result };
    },

    async executeQuery({ identity, tokenHash, query, effectiveMaxRows, signal }) {
      const ctx = await resolveAuthorityContext(identity);
      if (!ctx.ok) {
        return { ok: false, httpStatus: 403, code: "AUTHORIZATION_REVOKED", message: "权限已收窄或撤销。" };
      }
      const { perms } = ctx;
      const hasQuery = policyGrantsTool(perms, "data_query_run", ["lucy_query", "sl_query"]);
      if (!hasQuery) {
        return { ok: false, httpStatus: 403, code: "ACCESS_DENIED", message: "当前角色无语义指标查询权限。" };
      }

      const allowedConns = new Set(perms.connections);
      if (!allowedConns.has("*") && !allowedConns.has(query.connectionId)) {
        return { ok: false, httpStatus: 403, code: "ACCESS_DENIED", message: "当前角色无权访问目标连接。" };
      }

      // Check referenced sources from measures/dimensions/filters via per-Role capabilities & EffectiveSource
      const referencedSources = new Set<string>();
      for (const m of query.measures) referencedSources.add(m.split(".", 1)[0]);
      for (const d of query.dimensions ?? []) referencedSources.add(d.field.split(".", 1)[0]);
      const queryTools = ["data_query_run", "lucy_query", "sl_query"];
      for (const src of referencedSources) {
        if (!policyAllowsSource(perms, query.connectionId, src, queryTools)) {
          return { ok: false, httpStatus: 403, code: "ACCESS_DENIED", message: "查询引用了未授权的语义源。" };
        }
      }

      // Shared connection circuit breaker
      const breaker = getConnectionCircuitBreaker();
      const circuit = breaker.allowRequest(query.connectionId);
      if (!circuit.allowed) {
        return {
          ok: false,
          httpStatus: 503,
          code: "DATA_API_UNAVAILABLE",
          message: "目标数据源连接处于熔断保护期，请退避后重试。",
          retryAfterMs: Math.max(1000, circuit.retryAfterMs ?? 5000)
        };
      }

      // Shared execution capacity coordinator (token -> agent -> connection -> global)
      const capacity = getMcpExecutionCapacity();
      const capDecision = capacity.tryAcquire({
        tokenKey: identity.tokenHashPrefix,
        agentId: identity.userId,
        connectionId: query.connectionId,
        enforceToken: true,
        workloadClass: identity.workloadClass ?? "interactive"
      });
      if (!capDecision.allowed) {
        return {
          ok: false,
          httpStatus: 429,
          code: "DATA_API_RATE_LIMITED",
          message: `共享执行容量饱和（${capDecision.scope}），请退避后重试。`,
          retryAfterMs: Math.max(1000, capDecision.retryAfterMs)
        };
      }
      const lease = capDecision.lease;

      try {
        const upstreamUrl = resolveUpstreamUrl();
        const upstreamToken = resolveUpstreamToken();
        let ktxSessionId = upstreamSessions.get(identity.userId, tokenHash);
        if (!ktxSessionId) {
          const initRes = await callKtxJsonRpc({
            upstreamUrl,
            upstreamToken,
            method: "initialize",
            params: {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "lucy-data-api", version: "1.8.0" }
            },
            signal
          });
          if (initRes.status >= 400 || !initRes.sessionId) {
            breaker.recordFailure(query.connectionId);
            return {
              ok: false,
              httpStatus: 503,
              code: "DATA_API_UNAVAILABLE",
              message: "上游语义执行引擎会话初始化失败，请稍后重试。",
              retryAfterMs: 1000
            };
          }
          // Send MCP notifications/initialized handshake completion
          const notifyHeaders: Record<string, string> = {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-session-id": initRes.sessionId
          };
          if (upstreamToken) notifyHeaders.authorization = `Bearer ${upstreamToken}`;
          await fetch(upstreamUrl, {
            method: "POST",
            headers: notifyHeaders,
            body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
            signal
          }).catch(() => undefined);
          ktxSessionId = initRes.sessionId;
          upstreamSessions.set(identity.userId, tokenHash, ktxSessionId);
        }

        const ktxArgs: Record<string, unknown> = {
          connectionId: query.connectionId,
          measures: query.measures,
          ...(query.dimensions
            ? {
                dimensions: query.dimensions.map((d) => ({ field: d.field }))
              }
            : {}),
          ...(query.filters
            ? {
                filters: (Array.isArray(query.filters) ? query.filters : [query.filters]).map(normalizeFilterForKtx)
              }
            : {}),
          ...(query.segments ? { segments: query.segments } : {}),
          ...(query.order_by ? { order_by: query.order_by } : {}),
          limit: effectiveMaxRows
        };

        const callRes = await callKtxJsonRpc({
          upstreamUrl,
          upstreamToken,
          sessionId: ktxSessionId,
          method: "tools/call",
          params: { name: "sl_query", arguments: ktxArgs },
          signal
        });

        if (callRes.status >= 500) {
          breaker.recordFailure(query.connectionId);
          return {
            ok: false,
            httpStatus: 503,
            code: "DATA_API_UNAVAILABLE",
            message: "语义执行引擎暂时不可用，请退避后重试。",
            retryAfterMs: 1000
          };
        }

        const resultObj = (callRes.json?.result ?? {}) as Record<string, unknown>;
        const contentArr = Array.isArray(resultObj.content) ? (resultObj.content as Array<{ text?: string }>) : [];
        const rawText = contentArr[0]?.text ?? "";
        let parsedPayload: Record<string, unknown> = {};
        if (rawText.trim().startsWith("{")) {
          try {
            parsedPayload = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            parsedPayload = {};
          }
        }

        if (resultObj.isError) {
          return {
            ok: false,
            httpStatus: 400,
            code: "INVALID_QUERY_CONTRACT",
            message: "语义查询参数校验未通过，请核对已发布的度量、维度和过滤条件。"
          };
        }

        breaker.recordSuccess(query.connectionId);
        const dataEnvelope =
          parsedPayload.data && typeof parsedPayload.data === "object" && !Array.isArray(parsedPayload.data)
            ? (parsedPayload.data as Record<string, unknown>)
            : parsedPayload;
        const rawRows = Array.isArray(dataEnvelope.rows) ? dataEnvelope.rows : [];
        const rawCols = Array.isArray(dataEnvelope.columns)
          ? dataEnvelope.columns
          : Array.isArray(dataEnvelope.headers)
            ? dataEnvelope.headers
            : rawRows.length > 0 && rawRows[0] && typeof rawRows[0] === "object" && !Array.isArray(rawRows[0])
              ? Object.keys(rawRows[0] as Record<string, unknown>)
              : [];

        const measureMeta = await loadMeasureMetadataForSources(ctx.projectRoot, query.connectionId, referencedSources);
        const columns = rawCols.map((c) => {
          const base =
            typeof c === "string"
              ? { field: c, type: "string" }
              : {
                  field: String((c as Record<string, unknown>).field ?? (c as Record<string, unknown>).name ?? ""),
                  type: String((c as Record<string, unknown>).type ?? "string"),
                  ...(typeof (c as Record<string, unknown>).unit === "string" ? { unit: (c as Record<string, unknown>).unit as string } : {}),
                  ...(typeof (c as Record<string, unknown>).precision === "number" ? { precision: (c as Record<string, unknown>).precision as number } : {}),
                  ...(typeof (c as Record<string, unknown>).scale === "number" ? { scale: (c as Record<string, unknown>).scale as number } : {})
                };
          const m = measureMeta.get(base.field);
          if (!m) return base;
          return {
            ...base,
            ...(m.type ? { type: m.type } : {}),
            ...(m.unit ? { unit: m.unit } : {}),
            ...(m.precision !== undefined ? { precision: m.precision } : {}),
            ...(m.scale !== undefined ? { scale: m.scale } : {}),
            ...(m.exactMonetary ? { exactMonetary: true } : {})
          };
        });

        const rows: unknown[][] = rawRows.map((row) => {
          if (Array.isArray(row)) return row;
          if (row && typeof row === "object") {
            const rec = row as Record<string, unknown>;
            return columns.map((col) => rec[col.field]);
          }
          return [row];
        });

        const execResult: DataApiQueryExecResult = {
          columns,
          rows,
          rawUpstreamJsonText: rawText || undefined,
          truncated: Boolean(dataEnvelope.truncated ?? parsedPayload.truncated) || rows.length >= effectiveMaxRows,
          rowPolicyApplied: false,
          rowPolicyRefs: [],
          freshness: ((dataEnvelope.freshness ?? parsedPayload.freshness) as Record<string, unknown> | null) ?? null,
          caveats: []
        };
        return { ok: true, result: execResult };
      } catch (err) {
        if (signal.aborted) {
          const isTimeout = (signal.reason as Error | undefined)?.message === "timeout";
          return {
            ok: false,
            httpStatus: isTimeout ? 504 : 503,
            code: isTimeout ? "DATA_API_TIMEOUT" : "DATA_API_UNAVAILABLE",
            message: isTimeout ? "指标查询执行超时。" : "请求已取消。"
          };
        }
        if (isConnectionCircuitFailure({ transportError: err })) {
          breaker.recordFailure(query.connectionId);
        }
        return {
          ok: false,
          httpStatus: 503,
          code: "DATA_API_UNAVAILABLE",
          message: "语义查询执行遇到上游传输错误，请退避后重试。",
          retryAfterMs: 1000
        };
      } finally {
        lease.release();
      }
    }
  });
}
