import { ORIGINAL_SYNC } from "./config.js";
/**
 * REQ-0250 (I3) — Bounded-Timeout, Circuit-Breaker-Isolated Freshness & Status Read-Model Cache.
 *
 * Consumes external data-modeling engine read-only SPI (`SPEC-006`):
 *   - `GET /spi/products/<id>/freshness`
 *   - `GET /spi/products/<id>/status`
 *
 * Guarantees:
 * - Strictly disabled (`false`) by default: zero background timers, zero network I/O, zero overhead.
 * - Single `data_query_run` lookup (`lookupCachedFreshnessForSources`) is strictly synchronous
 *   in-memory map lookup — NEVER performs live network round-trips or adds query latency (SC-02).
 * - Bounded timeout (`<= 2000ms`) + circuit breaker isolation: upstream failures or timeouts
 *   honestly degrade `freshness_state` to `"unknown"` (`data_as_of: null`, never fabricating
 *   timestamps) and NEVER impact `/api/health`, `/api/livez`, or online data QA (SC-02, SC-09).
 * - `freshness_state === "stale_error"` attaches explicit SLA-breach warning metadata (SC-03).
 * - Clean `false <-> true` toggle lifecycle with zero leaked timers (SC-04, SC-12).
 * - Zero hardcoded internal engine codenames in customer-visible strings (SC-11).
 */

import {
  isDataModelingEnabled,
  resolveDataModelingBearerToken,
  resolveDataModelingEndpoint,
  resolveDataModelingTimeoutMs,
  type DataModelingConfigOptions
} from "./config.js";
import type { StagedBatchRecord, StagingStore } from "./staging.js";

export type FreshnessState = "fresh" | "stale_warn" | "stale_error" | "unknown";

export type ProductLifecycleStage =
  | "draft"
  | "building"
  | "in_review"
  | "scheduled_paused"
  | "prod_ready"
  | "degraded"
  | "blocked";

export type ProductSyncState = "not_pushed" | "staged" | "published" | "push_failed";

export interface DerivedFromSummary {
  product_id: string;
  upstream_tables: string[];
}

export interface FreshnessViewDetail {
  schema: string;
  name: string;
  last_refreshed_at: string | null;
  row_count: number | null;
}

export interface FreshnessSnapshot {
  product_id: string;
  data_as_of: string | null;
  freshness_state: FreshnessState;
  derived_from: DerivedFromSummary;
  sla_warning?: string;
  checked_at: string | null;
  views: FreshnessViewDetail[];
  fetched_at: string;
}

export function confirmationFields(body: Record<string, unknown>) {
  if (body.awaiting_confirmation !== true) return {};
  const missing = Array.isArray(body.missing_fields) ? body.missing_fields : [];
  return {
    awaiting_confirmation: true as const,
    missing_fields: ["status", "name", "business_question", "grain", "owner", "developer", "reviewer",
      "sources", "definitions", "acceptance.method", "outputs", "confirmed.by", "confirmed.at", "open_questions", "inherited_row_policy_keys", "card"]
      .filter(field => missing.includes(field))
  };
}

export interface ProductLifecycleStatus {
  awaiting_confirmation?: true;
  missing_fields?: string[];
  product_id: string;
  product_name?: string;
  status: ProductLifecycleStage;
  handoff_id: string | null;
  last_prod_run_at: string | null;
  next_scheduled_at: string | null;
  freshness_state: FreshnessState;
  sync_state: ProductSyncState;
  data_as_of: string | null;
  sla_warning?: string;
  gate_summary?: Record<string, unknown> | null;
  batch_id?: string | null;
  updated_at: string;
}

export interface ModeledViewRegistration {
  product_id: string;
  product_name?: string;
  schema: string;
  view_name: string;
  upstream_tables: string[];
  handoff_id?: string | null;
  batch_id?: string | null;
  batch_status?: StagedBatchRecord["status"];
  revision_id?: string;
}

export interface AnswerVerifiabilityFreshnessLookup {
  data_as_of: string | null;
  freshness_state: FreshnessState;
  derived_from: DerivedFromSummary;
  freshness_warning?: string;
}

export interface SourceLookupRef {
  schema?: string | null;
  sourceName?: string;
  table?: string;
  physicalTable?: string;
}

export interface DataModelingCacheDiagnostics {
  activeTimerCount: number;
  cachedFreshnessCount: number;
  cachedStatusCount: number;
  registeredViewCount: number;
  registeredProductCount: number;
  circuitOpen: boolean;
  consecutiveFailures: number;
}

export interface RefreshSpiOptions extends DataModelingConfigOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

export interface StartRefreshOptions extends RefreshSpiOptions {
  intervalMs?: number;
  store?: StagingStore;
  productIds?: string[];
}

export const MAX_FRESHNESS_SPI_TIMEOUT_MS = 2_000;
export const DEFAULT_FRESHNESS_REFRESH_INTERVAL_MS = 60_000;
export const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3;
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 30_000;

export const STALE_ERROR_SLA_WARNING =
  "该加工表物理新鲜度已超出 SLA 阈值（stale_error），数据口径可能存在滞后，请结合最新水位核对结果。";

const VALID_FRESHNESS_STATES = new Set<FreshnessState>([
  "fresh",
  "stale_warn",
  "stale_error",
  "unknown"
]);

const VALID_LIFECYCLE_STAGES = new Set<ProductLifecycleStage>([
  "draft",
  "building",
  "in_review",
  "scheduled_paused",
  "prod_ready",
  "degraded",
  "blocked"
]);

const VALID_SYNC_STATES = new Set<ProductSyncState>([
  "not_pushed",
  "staged",
  "published",
  "push_failed"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeViewKey(schema: string | null | undefined, name: string): string {
  const cleanName = name.trim().toLowerCase();
  const cleanSchema = typeof schema === "string" && schema.trim() ? schema.trim().toLowerCase() : "";
  return cleanSchema ? `${cleanSchema}.${cleanName}` : cleanName;
}

function normalizeFreshnessState(raw: unknown): FreshnessState {
  if (typeof raw === "string" && VALID_FRESHNESS_STATES.has(raw as FreshnessState)) {
    return raw as FreshnessState;
  }
  return "unknown";
}

function normalizeLifecycleStage(raw: unknown): ProductLifecycleStage {
  if (typeof raw === "string" && VALID_LIFECYCLE_STAGES.has(raw as ProductLifecycleStage)) {
    return raw as ProductLifecycleStage;
  }
  return "degraded";
}

function normalizeSyncState(raw: unknown): ProductSyncState {
  if (typeof raw === "string" && VALID_SYNC_STATES.has(raw as ProductSyncState)) {
    return raw as ProductSyncState;
  }
  return "not_pushed";
}

function normalizeOptionalIso(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function boundedSpiTimeoutMs(options: RefreshSpiOptions): number {
  const configured =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : resolveDataModelingTimeoutMs(options);
  return Math.max(1, Math.min(MAX_FRESHNESS_SPI_TIMEOUT_MS, configured));
}

// ─── Runtime Singleton State ────────────────────────────────────────────────

interface CircuitBreakerState {
  consecutiveFailures: number;
  openedUntilMs: number | null;
  failureThreshold: number;
  cooldownMs: number;
}

const registeredViewsByKey = new Map<string, ModeledViewRegistration>();
const registeredProductsById = new Map<
  string,
  {
    product_id: string;
    product_name?: string;
    handoff_id: string | null;
    batch_id: string | null;
    batch_status?: StagedBatchRecord["status"];
    revision_id?: string;
    upstream_tables: string[];
  }
>();
const freshnessByProductId = new Map<string, FreshnessSnapshot>();
const statusByProductId = new Map<string, ProductLifecycleStatus>();

let refreshTimer: ReturnType<typeof setInterval> | null = null;
let refreshInFlight = false;

const circuit: CircuitBreakerState = {
  consecutiveFailures: 0,
  openedUntilMs: null,
  failureThreshold: DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
  cooldownMs: DEFAULT_CIRCUIT_COOLDOWN_MS
};

function isCircuitOpen(nowMs: number): boolean {
  if (circuit.openedUntilMs === null) return false;
  if (nowMs >= circuit.openedUntilMs) {
    // Cooldown elapsed: allow half-open probe
    circuit.openedUntilMs = null;
    return false;
  }
  return true;
}

function recordCircuitSuccess(): void {
  circuit.consecutiveFailures = 0;
  circuit.openedUntilMs = null;
}

function recordCircuitFailure(nowMs: number): void {
  circuit.consecutiveFailures += 1;
  if (circuit.consecutiveFailures >= circuit.failureThreshold) {
    circuit.openedUntilMs = nowMs + circuit.cooldownMs;
  }
}

export function configureDataModelingCircuitBreaker(opts: {
  failureThreshold?: number;
  cooldownMs?: number;
}): void {
  if (typeof opts.failureThreshold === "number" && opts.failureThreshold >= 1) {
    circuit.failureThreshold = Math.floor(opts.failureThreshold);
  }
  if (typeof opts.cooldownMs === "number" && opts.cooldownMs >= 0) {
    circuit.cooldownMs = Math.floor(opts.cooldownMs);
  }
}

// ─── Registration & Cache Mutation Helpers ──────────────────────────────────

export function registerModeledView(reg: ModeledViewRegistration): void {
  const cleanUpstream = [...new Set(reg.upstream_tables.map((t) => t.trim()).filter(Boolean))];
  const normalized: ModeledViewRegistration = {
    ...reg,
    product_id: reg.product_id.trim(),
    schema: reg.schema.trim(),
    view_name: reg.view_name.trim(),
    upstream_tables: cleanUpstream
  };
  if (!normalized.product_id || !normalized.view_name) return;

  const qualifiedKey = normalizeViewKey(normalized.schema, normalized.view_name);
  const bareKey = normalizeViewKey(null, normalized.view_name);
  registeredViewsByKey.set(qualifiedKey, normalized);
  registeredViewsByKey.set(bareKey, normalized);

  const existingProd = registeredProductsById.get(normalized.product_id);
  if (existingProd?.batch_id !== normalized.batch_id || existingProd?.batch_status !== normalized.batch_status) {
    statusByProductId.delete(normalized.product_id);
  }
  const mergedUpstream = [
    ...new Set([...(existingProd?.upstream_tables ?? []), ...cleanUpstream])
  ];
  registeredProductsById.set(normalized.product_id, {
    product_id: normalized.product_id,
    product_name: normalized.product_name ?? existingProd?.product_name,
    handoff_id: normalized.handoff_id ?? (normalized.batch_id ? null : existingProd?.handoff_id ?? null),
    batch_id: normalized.batch_id ?? existingProd?.batch_id ?? null,
    batch_status: normalized.batch_status ?? existingProd?.batch_status,
    revision_id: normalized.revision_id,
    upstream_tables: mergedUpstream
  });
}

// As in the admin workbench, the local receipt owns Lucy approval only.
// A runner's private receipt store may be invisible to the read-only SPI.
export function resolvedSyncState(productId: string, body: Record<string, unknown>, fallback?: ProductSyncState) {
  const old = body[ORIGINAL_SYNC];
  if (old != null && body.sync_state != null && old !== body.sync_state) return "push_failed" as const;
  return localApprovalSyncState(productId, body) ?? normalizeSyncState(body.sync_state ?? old ?? fallback);
}

export function localApprovalSyncState(productId: string, body: Record<string, unknown>): ProductSyncState | undefined {
  const local = registeredProductsById.get(productId);
  if (!local?.batch_id || !local.handoff_id || local.handoff_id !== body.handoff_id ||
      (body.batch_id != null && body.batch_id !== local.batch_id) ||
      (body.revision_id != null && body.revision_id !== local.revision_id) ||
      body.awaiting_confirmation === true) return undefined;
  if (local.batch_status === "approved_published") return "published";
  if (local.batch_status === "staged") return "staged";
  return undefined;
}

export function registerModeledProductFromBatch(batch: StagedBatchRecord): void {
  const product = batch.bundle.product;
  const receipt = {
    product_id: product.id, product_name: product.name, handoff_id: product.handoff_id ?? null,
    batch_id: batch.batchId, batch_status: batch.status, revision_id: product.revision_id
  };
  const schema = batch.bundle.target_storage.schema;
  for (const view of batch.bundle.target_storage.views) {
    registerModeledView({
      ...receipt,
      schema,
      view_name: view.name,
      upstream_tables: view.upstream_lineage ?? []
    });
  }
}

export async function hydrateModeledProductsFromStaging(store: StagingStore): Promise<number> {
  const batches = await store.listBatches();
  // Both stores return newest first. Apply the current receipt last so an
  // older submission cannot replace its batch or handoff in the cache.
  for (const batch of [...batches].reverse()) {
    if (batch.status === "rejected") continue;
    registerModeledProductFromBatch(batch);
  }
  return batches.length;
}

export function setCachedFreshnessSnapshot(snapshot: FreshnessSnapshot): void {
  const normalized: FreshnessSnapshot = {
    ...snapshot,
    freshness_state: normalizeFreshnessState(snapshot.freshness_state),
    data_as_of: snapshot.freshness_state === "unknown" ? null : normalizeOptionalIso(snapshot.data_as_of),
    sla_warning:
      snapshot.freshness_state === "stale_error"
        ? snapshot.sla_warning || STALE_ERROR_SLA_WARNING
        : undefined
  };
  freshnessByProductId.set(normalized.product_id, normalized);
}

const statusScopes = new WeakMap<ProductLifecycleStatus, string>();

export function setCachedProductStatus(status: ProductLifecycleStatus, scope?: string): void {
  const normalized: ProductLifecycleStatus = {
    ...status,
    status: normalizeLifecycleStage(status.status),
    freshness_state: normalizeFreshnessState(status.freshness_state),
    sync_state: normalizeSyncState(status.sync_state),
    sla_warning:
      status.freshness_state === "stale_error"
        ? status.sla_warning || STALE_ERROR_SLA_WARNING
        : undefined
  };
  if (scope) statusScopes.set(normalized, scope);
  statusByProductId.set(normalized.product_id, normalized);
}

export function getCachedFreshnessSnapshot(productId: string): FreshnessSnapshot | undefined {
  return freshnessByProductId.get(productId);
}

export function getCachedProductStatus(productId: string, scope?: string): ProductLifecycleStatus | undefined {
  const cached = statusByProductId.get(productId);
  return cached && (!scope || statusScopes.get(cached) === scope) ? cached : undefined;
}

export function listCachedProductStatuses(): ProductLifecycleStatus[] {
  return [...statusByProductId.values()].sort((a, b) => a.product_id.localeCompare(b.product_id));
}

// ─── Strictly Synchronous Lookup for `data_query_run` (SC-01, SC-02, SC-03) ──

/**
 * Strictly synchronous in-memory lookup for `answer_verifiability` projection.
 *
 * - When `modules.data_modeling.enabled === false`: returns `undefined` immediately (zero overhead).
 * - When none of `sources` matches a registered externally-modeled view: returns `undefined`.
 * - When a source matches a registered externally-modeled view:
 *   - Returns cached `data_as_of`, `freshness_state`, `derived_from` (and `freshness_warning` when `stale_error`).
 *   - If cache entry is missing/unavailable: honestly degrades to `freshness_state: "unknown"`,
 *     `data_as_of: null` — NEVER triggers network I/O and NEVER fabricates timestamps.
 */
export function lookupCachedFreshnessForSources(
  sources: ReadonlyArray<SourceLookupRef>,
  options: DataModelingConfigOptions = {}
): AnswerVerifiabilityFreshnessLookup | undefined {
  if (!isDataModelingEnabled(options)) {
    return undefined;
  }
  if (!Array.isArray(sources) || sources.length === 0 || registeredViewsByKey.size === 0) {
    return undefined;
  }

  let matched: ModeledViewRegistration | undefined;
  for (const src of sources) {
    const candidates: string[] = [];
    const tableName = typeof src.table === "string" && src.table.trim()
      ? src.table.trim()
      : typeof src.physicalTable === "string" && src.physicalTable.trim()
        ? src.physicalTable.trim()
        : "";
    const sourceName = typeof src.sourceName === "string" ? src.sourceName.trim() : "";

    if (tableName) {
      if (src.schema) candidates.push(normalizeViewKey(src.schema, tableName));
      candidates.push(normalizeViewKey(null, tableName));
    }
    if (sourceName) {
      if (src.schema) candidates.push(normalizeViewKey(src.schema, sourceName));
      candidates.push(normalizeViewKey(null, sourceName));
    }

    for (const key of candidates) {
      const hit = registeredViewsByKey.get(key);
      if (hit) {
        matched = hit;
        break;
      }
    }
    if (matched) break;
  }

  if (!matched) {
    return undefined;
  }

  const derived_from: DerivedFromSummary = {
    product_id: matched.product_id,
    upstream_tables: [...matched.upstream_tables]
  };

  const cached = freshnessByProductId.get(matched.product_id);
  if (!cached) {
    return {
      data_as_of: null,
      freshness_state: "unknown",
      derived_from
    };
  }

  const freshness_state = normalizeFreshnessState(cached.freshness_state);
  const data_as_of = freshness_state === "unknown" ? null : cached.data_as_of;
  return {
    data_as_of,
    freshness_state,
    derived_from: {
      product_id: matched.product_id,
      upstream_tables:
        cached.derived_from.upstream_tables.length > 0
          ? [...cached.derived_from.upstream_tables]
          : derived_from.upstream_tables
    },
    ...(freshness_state === "stale_error"
      ? { freshness_warning: cached.sla_warning || STALE_ERROR_SLA_WARNING }
      : {})
  };
}

// ─── Bounded-Timeout SPI Fetchers (Never Throw) ─────────────────────────────

async function fetchSpiJson(
  url: string,
  options: RefreshSpiOptions
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; reason: string; httpStatus?: number }
> {
  const nowMs = (options.now ?? (() => new Date()))().getTime();
  if (isCircuitOpen(nowMs)) {
    return { ok: false, reason: "circuit_open" };
  }

  const timeoutMs = boundedSpiTimeoutMs(options);
  const token = resolveDataModelingBearerToken(options);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = { accept: "application/json" };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
    const response = await fetchFn(url, {
      method: "GET",
      headers,
      signal: controller.signal
    });

    if (!response.ok) {
      // A batch can exist only in Lucy. Missing product data must not trip
      // the shared engine circuit and suppress other products' refreshes.
      if (response.status !== 404) recordCircuitFailure(nowMs);
      return {
        ok: false,
        reason: response.status === 401 || response.status === 403 ? "auth_failed" : "http_error",
        httpStatus: response.status
      };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      recordCircuitFailure(nowMs);
      return { ok: false, reason: "invalid_json" };
    }

    if (!isRecord(body)) {
      recordCircuitFailure(nowMs);
      return { ok: false, reason: "invalid_payload" };
    }

    recordCircuitSuccess();
    return { ok: true, data: body };
  } catch (err) {
    recordCircuitFailure(nowMs);
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.message.toLowerCase().includes("abort"));
    return { ok: false, reason: isAbort ? "timeout" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

export interface RefreshProductResult<T> {
  ok: boolean;
  degraded: boolean;
  reason?: string;
  snapshot: T;
}

/**
 * Fetches `GET /spi/products/<id>/freshness` with bounded timeout (`<= 2000ms`)
 * and updates local read-model cache. On any error/timeout, degrades honestly to
 * `freshness_state: "unknown"`, `data_as_of: null` without throwing.
 */
export async function refreshProductFreshness(
  productId: string,
  options: RefreshSpiOptions = {}
): Promise<RefreshProductResult<FreshnessSnapshot>> {
  const now = (options.now ?? (() => new Date()))();
  const prodMeta = registeredProductsById.get(productId);
  const upstreamTables = prodMeta ? [...prodMeta.upstream_tables] : [];

  const degradedSnapshot = (reason: string): RefreshProductResult<FreshnessSnapshot> => {
    const snap: FreshnessSnapshot = {
      product_id: productId,
      data_as_of: null,
      freshness_state: "unknown",
      derived_from: { product_id: productId, upstream_tables: upstreamTables },
      checked_at: null,
      views: [],
      fetched_at: now.toISOString()
    };
    setCachedFreshnessSnapshot(snap);
    return { ok: false, degraded: true, reason, snapshot: snap };
  };

  if (!isDataModelingEnabled(options)) {
    return degradedSnapshot("module_disabled");
  }

  const endpoint = resolveDataModelingEndpoint(options);
  if (!endpoint) {
    return degradedSnapshot("endpoint_not_configured");
  }

  const url = `${endpoint}/spi/products/${encodeURIComponent(productId)}/freshness`;
  const fetched = await fetchSpiJson(url, options);
  if (!fetched.ok) {
    return degradedSnapshot(fetched.reason);
  }

  const body = fetched.data;
  const freshnessState = normalizeFreshnessState(body.freshness_state);
  const dataAsOf = freshnessState === "unknown" ? null : normalizeOptionalIso(body.data_as_of);
  const views: FreshnessViewDetail[] = Array.isArray(body.views)
    ? body.views
        .filter((v): v is Record<string, unknown> => isRecord(v))
        .map((v) => ({
          schema: typeof v.schema === "string" ? v.schema : "",
          name: typeof v.name === "string" ? v.name : "",
          last_refreshed_at: normalizeOptionalIso(v.last_refreshed_at),
          row_count: typeof v.row_count === "number" && Number.isFinite(v.row_count) ? v.row_count : null
        }))
        .filter((v) => v.name.length > 0)
    : [];

  const snap: FreshnessSnapshot = {
    product_id: productId,
    data_as_of: dataAsOf,
    freshness_state: freshnessState,
    derived_from: { product_id: productId, upstream_tables: upstreamTables },
    ...(freshnessState === "stale_error" ? { sla_warning: STALE_ERROR_SLA_WARNING } : {}),
    checked_at: normalizeOptionalIso(body.checked_at),
    views,
    fetched_at: now.toISOString()
  };
  setCachedFreshnessSnapshot(snap);
  return { ok: true, degraded: false, snapshot: snap };
}

/**
 * Fetches `GET /spi/products/<id>/status` with bounded timeout (`<= 2000ms`)
 * and updates local read-model cache. Never throws.
 */
export async function refreshProductStatus(
  productId: string,
  options: RefreshSpiOptions = {}
): Promise<RefreshProductResult<ProductLifecycleStatus>> {
  const now = (options.now ?? (() => new Date()))();
  const prodMeta = registeredProductsById.get(productId);
  const existingFreshness = freshnessByProductId.get(productId);
  const localSyncState: ProductSyncState =
    prodMeta?.batch_status === "approved_published"
      ? "published"
      : prodMeta?.batch_status === "staged"
        ? "staged"
        : "not_pushed";

  const degradedStatus = (reason: string): RefreshProductResult<ProductLifecycleStatus> => {
    const fallback: ProductLifecycleStatus = {
      product_id: productId,
      product_name: prodMeta?.product_name,
      status: "degraded",
      handoff_id: prodMeta?.handoff_id ?? null,
      last_prod_run_at: null,
      next_scheduled_at: null,
      freshness_state: "unknown",
      sync_state: localSyncState,
      data_as_of: null,
      batch_id: prodMeta?.batch_id ?? null,
      updated_at: now.toISOString()
    };
    setCachedProductStatus(fallback);
    return { ok: false, degraded: true, reason, snapshot: fallback };
  };

  if (!isDataModelingEnabled(options)) {
    return degradedStatus("module_disabled");
  }

  const endpoint = resolveDataModelingEndpoint(options);
  if (!endpoint) {
    return degradedStatus("endpoint_not_configured");
  }

  const url = `${endpoint}/spi/products/${encodeURIComponent(productId)}/status`;
  const fetched = await fetchSpiJson(url, options);
  if (!fetched.ok) {
    return degradedStatus(fetched.reason);
  }

  const body = fetched.data;
  if (body.product_id !== productId || (prodMeta?.handoff_id && body.handoff_id != null &&
      body.handoff_id !== prodMeta.handoff_id)) return degradedStatus("identity_mismatch");
  const freshnessState = normalizeFreshnessState(body.freshness_state);
  const syncState = resolvedSyncState(productId, body, localSyncState);
  const gateSummary = isRecord(body.gate_summary)
    ? { ...body.gate_summary }
    : body.gate_summary === null
      ? null
      : undefined;
  const statusObj: ProductLifecycleStatus = {
    ...confirmationFields(body),
    product_id: productId,
    product_name: prodMeta?.product_name,
    status: normalizeLifecycleStage(body.status),
    handoff_id: normalizeOptionalIso(body.handoff_id) ?? prodMeta?.handoff_id ?? null,
    last_prod_run_at: normalizeOptionalIso(body.last_prod_run_at),
    next_scheduled_at: normalizeOptionalIso(body.next_scheduled_at),
    freshness_state: freshnessState,
    sync_state: syncState,
    data_as_of: freshnessState === "unknown" ? null : existingFreshness?.data_as_of ?? null,
    ...(freshnessState === "stale_error" ? { sla_warning: STALE_ERROR_SLA_WARNING } : {}),
    ...(gateSummary !== undefined ? { gate_summary: gateSummary } : {}),
    batch_id: prodMeta?.batch_id ?? null,
    updated_at: now.toISOString()
  };
  setCachedProductStatus(statusObj);
  return { ok: true, degraded: false, snapshot: statusObj };
}

export async function refreshAllModeledProducts(
  options: StartRefreshOptions = {}
): Promise<{
  refreshed: number;
  engineUnavailable: boolean;
  statuses: ProductLifecycleStatus[];
}> {
  if (!isDataModelingEnabled(options)) {
    return { refreshed: 0, engineUnavailable: false, statuses: [] };
  }

  if (options.store) {
    await hydrateModeledProductsFromStaging(options.store).catch(() => 0);
  }

  const productIds = [
    ...new Set([
      ...(options.productIds ?? []),
      ...registeredProductsById.keys()
    ])
  ].sort();

  let engineUnavailable = false;
  let refreshed = 0;

  for (const productId of productIds) {
    const [freshRes, statusRes] = await Promise.all([
      refreshProductFreshness(productId, options),
      refreshProductStatus(productId, options)
    ]);
    if (freshRes.degraded || statusRes.degraded) {
      engineUnavailable = true;
    } else {
      refreshed += 1;
    }
    // Sync data_as_of from freshness snapshot onto status snapshot
    const cachedFresh = freshnessByProductId.get(productId);
    const cachedStatus = statusByProductId.get(productId);
    if (cachedFresh && cachedStatus) {
      setCachedProductStatus({
        ...cachedStatus,
        data_as_of: cachedFresh.data_as_of,
        freshness_state: cachedFresh.freshness_state,
        sla_warning: cachedFresh.sla_warning
      });
    }
  }

  return {
    refreshed,
    engineUnavailable,
    statuses: listCachedProductStatuses()
  };
}

// ─── Background Refresh Lifecycle Manager (SC-04, SC-12) ────────────────────

export function startDataModelingFreshnessRefresh(
  options: StartRefreshOptions = {}
): { started: boolean; reason: "started" | "disabled" } {
  if (!isDataModelingEnabled(options)) {
    stopDataModelingFreshnessRefresh();
    return { started: false, reason: "disabled" };
  }

  // Always clear any existing timer first to guarantee zero leaked timers.
  if (refreshTimer !== null) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }

  const intervalMs =
    typeof options.intervalMs === "number" && Number.isFinite(options.intervalMs) && options.intervalMs >= 50
      ? Math.floor(options.intervalMs)
      : DEFAULT_FRESHNESS_REFRESH_INTERVAL_MS;

  const tick = () => {
    if (!isDataModelingEnabled(options)) {
      stopDataModelingFreshnessRefresh();
      return;
    }
    if (refreshInFlight) return;
    refreshInFlight = true;
    void refreshAllModeledProducts(options)
      .catch(() => undefined)
      .finally(() => {
        refreshInFlight = false;
      });
  };

  refreshTimer = setInterval(tick, intervalMs);
  refreshTimer.unref?.();
  // Kick off an immediate non-blocking hydration + refresh on startup so modeled
  // views are populated without waiting for the first interval tick.
  void (options.store
    ? Promise.resolve(options.store)
    : import("./staging.js").then((m) => m.createDefaultStagingStore())
  )
    .then((store: StagingStore) => hydrateModeledProductsFromStaging(store))
    .then(() => {
      tick();
    })
    .catch(() => undefined);
  return { started: true, reason: "started" };
}

export function stopDataModelingFreshnessRefresh(): void {
  if (refreshTimer !== null) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
  refreshInFlight = false;
  freshnessByProductId.clear();
  statusByProductId.clear();
  registeredViewsByKey.clear();
  registeredProductsById.clear();
  circuit.consecutiveFailures = 0;
  circuit.openedUntilMs = null;
}

/**
 * Reconciles background refresh timers & in-memory state when `modules.data_modeling.enabled`
 * toggles between `false` and `true` (SC-12).
 */
export function reconcileDataModelingToggle(
  options: StartRefreshOptions = {}
): { enabled: boolean; activeTimerCount: number } {
  if (!isDataModelingEnabled(options)) {
    stopDataModelingFreshnessRefresh();
    return { enabled: false, activeTimerCount: 0 };
  }
  if (refreshTimer === null) {
    startDataModelingFreshnessRefresh(options);
  }
  return { enabled: true, activeTimerCount: refreshTimer !== null ? 1 : 0 };
}

export function getDataModelingCacheDiagnostics(nowMs = Date.now()): DataModelingCacheDiagnostics {
  return {
    activeTimerCount: refreshTimer !== null ? 1 : 0,
    cachedFreshnessCount: freshnessByProductId.size,
    cachedStatusCount: statusByProductId.size,
    registeredViewCount: registeredViewsByKey.size,
    registeredProductCount: registeredProductsById.size,
    circuitOpen: isCircuitOpen(nowMs),
    consecutiveFailures: circuit.consecutiveFailures
  };
}

// ─── AI Flywheel Read-Only Input Extractor (Spec §5: REQ-030-025 / REQ-0116) ─

export interface FlywheelJoinGraphEdgeCandidate {
  from_table: string;
  to_view: string;
  schema: string;
  product_id: string;
}

export interface FlywheelEvalRegressionCandidate {
  product_id: string;
  view_name: string;
  schema: string;
  grain: string[];
  upstream_lineage: string[];
  check_result: string;
  row_policy_preservation: string;
}

export interface FlywheelInputsFromBatch {
  batch_id: string;
  publish_id: string;
  product_id: string;
  handoff_id: string | null;
  evidence_summary: StagedBatchRecord["bundle"]["evidence_summary"];
  join_graph_candidates: FlywheelJoinGraphEdgeCandidate[];
  eval_regression_candidates: FlywheelEvalRegressionCandidate[];
  requires_human_confirmation: true;
  auto_mutate_eval_baseline: false;
}

/**
 * Pure read-only extraction of `evidence_summary` and `upstream_lineage` from a
 * staged/published batch for `REQ-030-025` (Eval table selection) and `REQ-0116`
 * (Auto Join Graph inference). Never mutates live eval baselines automatically.
 */
export function extractFlywheelInputsFromBatch(batch: StagedBatchRecord): FlywheelInputsFromBatch {
  const { product, target_storage, evidence_summary } = batch.bundle;
  const join_graph_candidates: FlywheelJoinGraphEdgeCandidate[] = [];
  const eval_regression_candidates: FlywheelEvalRegressionCandidate[] = [];

  for (const view of target_storage.views) {
    const upstream = [...(view.upstream_lineage ?? [])];
    for (const fromTable of upstream) {
      join_graph_candidates.push({
        from_table: fromTable,
        to_view: `${target_storage.schema}.${view.name}`,
        schema: target_storage.schema,
        product_id: product.id
      });
    }
    eval_regression_candidates.push({
      product_id: product.id,
      view_name: view.name,
      schema: target_storage.schema,
      grain: [...(view.grain ?? [])],
      upstream_lineage: upstream,
      check_result: evidence_summary.check_result,
      row_policy_preservation: evidence_summary.row_policy_preservation
    });
  }

  return {
    batch_id: batch.batchId,
    publish_id: batch.publishId,
    product_id: product.id,
    handoff_id: product.handoff_id ?? null,
    evidence_summary: { ...evidence_summary },
    join_graph_candidates,
    eval_regression_candidates,
    requires_human_confirmation: true,
    auto_mutate_eval_baseline: false
  };
}
