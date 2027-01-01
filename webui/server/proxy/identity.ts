import { isTokenExpired } from "./token-expiry.js";
export { isTokenExpired } from "./token-expiry.js";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { resolveProjectRoot } from "../project.js";
import { countEntryPerf } from "../entry-performance-timing.js";
import { isTokenRevoked } from "./audit.js";
import { actorFromToken, evalMarkFromToken, type ActorKind } from "./question-experience.js";
import { parseAccessConfigTextInScope } from "./access-config-parse-scope.js";
import { OFF_THREAD_YAML_THRESHOLD_BYTES, parseAccessYamlDocument } from "../yaml-parse-async.js";
import { assertNoAdminPrincipalId } from "../admin/forbidden-admin-principal.js";
import {
  DEFAULT_TOKEN_PROTOCOLS,
  normalizeTokenProtocols,
  type TokenProtocol
} from "../access-store/token-protocols.js";

interface UserToken {
  hash?: string | Record<string, unknown>; // format: "sha256:<hex>"
  /** Pre-hash access.yaml field. Kept so smooth upgrades do not reject old tokens. */
  value?: string;
  label: string;
  created?: string;
  expires_at?: string | null | Date;
  device_name?: string | null;
  actor_id?: string | null;
  actor_kind?: string | null;
  /** Spec 162 / SC-16 — optional explicit eval mark. Absent ⇒ unmarked. */
  eval_mark?: boolean | null;
  /** REQ-0198 — allowed access protocols; absent defaults to ["mcp"]. */
  protocols?: readonly string[];
  /** REQ-0198 — fail-closed flag when stored WAL protocols column is corrupted. */
  protocols_corrupted?: boolean;
}

interface UserAllow {
  connections?: string[];
  tables?: string[];
  tools?: string[];
}

/** Spec 98 §7 — Role generation: 1 = legacy, 2 = explicit row access. */
export type PermissionModelVersion = 1 | 2;

/** Spec 98 §7 / Spec 99 — `all` or `scoped` (+ row_policy). */
export type RowAccess = "all" | "scoped";

interface TableSelector {
  connection?: string;
  schema: string;
  prefix?: string;
  names?: string[];
  row_access?: RowAccess;
  row_policy?: unknown;
}

interface RoleAllow {
  connections?: string[];
  tableSelectors?: TableSelector[];
  /** Spec 131 — catalog_bound: sources = source map ∩ connections ∩ enabled_tables. */
  source_scope?: "catalog_bound";
  tools?: string[];
  /**
   * L25-16 — 控制面授权维度（Spec §3.2.1）。
   *
   * 与 `tools`（数据面）**完全独立**：每条 grant 形如
   * `{ tools: [...], asset_kinds: [...], connections?: [...], instance_scope?: "read_only" }`。
   * 规范化与判定在 `webui/server/ops/ops-grants.ts`；此处只保留原始形状。
   */
  ops?: unknown[];
}

interface RoleConfig {
  description?: string;
  permission_model_version?: PermissionModelVersion;
  allow?: RoleAllow;
}

interface UserConfig {
  object_generation?: string;
  id: string;
  name?: string;
  enabled?: boolean;
  role?: string;
  roles?: string[];
  tokens: UserToken[];
  allow?: UserAllow;
  /**
   * L25-16 — 委托人（`admins.yaml` 中的管理员 id，Spec §3.2.2 规则 6）。
   *
   * 只用于**提升到 owner-only 操作**与审计归因，**不得扩大** `allow.ops` 已声明的
   * 域与连接范围（规则 7）。
   */
  delegated_from?: string;
  /** Spec 100 — Agent Constraints (compiled in acl; Role must not have this field). */
  constraints?: unknown;
  /** REQ-0119 — MCP workload identity; omit → interactive. */
  workloadClass?: "interactive" | "integration";
}

interface Defaults {
  deny_tools?: string[];
  known_tools?: string[];
  table_touching_tools?: string[];
  sensitive_metadata_tools?: string[];
  sensitive_table_prefixes?: string[];
}

export interface AccessConfig {
  roles?: Record<string, RoleConfig>;
  users: UserConfig[];
  defaults?: Defaults;
}

/**
 * REQ-0376 — minimal, request-local credential metadata for `self_identity_get`.
 * Non-sensitive only: no key, full hash, match fragment or `token_hint`.
 * Never written to ordinary logs.
 */
export interface CredentialMeta {
  createdRaw: string | null;
  expiresAtRaw: string | null;
  recordKey: string;
}

export interface Identity {
  userId: string;
  tokenLabel: string;
  tokenHashPrefix: string;
  client?: string;
  clientVersion?: string;
  deviceName?: string;
  actorId?: string;
  actorKind?: ActorKind;
  /** Spec 162 / SC-16 — Token's explicit `eval_mark`. Never inferred. */
  evalMark?: boolean;
  /** REQ-0119 — resolved from Agent config on each admission (hot-read). */
  workloadClass?: "interactive" | "integration";
  /** REQ-0376 — request-local, non-sensitive credential projection metadata. */
  credentialMeta?: CredentialMeta;
  /** REQ-0198 — canonicalized access protocols permitted for this Token. */
  protocols?: readonly TokenProtocol[];
}

export type IdentifyFailureReason =
  | "missing_bearer"
  | "token_unrecognized"
  | "token_revoked"
  | "token_expired"
  | "token_ambiguous"
  | "token_protocols_corrupted";

export type IdentifyResult =
  | { ok: true; identity: Identity }
  | {
      ok: false;
      reason: IdentifyFailureReason;
      tokenHashPrefix?: string;
      userId?: string;
      tokenLabel?: string;
    };

let configCache: AccessConfig | null = null;
let configCachePath = "";
let configLoadedAt = 0;
let configTokenIndex: BuiltTokenIndex | null = null;
let configTokenIndexFor: AccessConfig | null = null;
let configCacheGeneration = 0;
let inflightLoad: { configPath: string; generation: number; promise: Promise<AccessConfig> } | null = null;
const CACHE_TTL = 30_000;
const SESSION_CLIENT_TTL = 24 * 60 * 60 * 1000;

function clearConfigCacheIfGeneration(generation: number): void {
  if (generation !== configCacheGeneration) return;
  configCache = null;
  configCachePath = "";
  configLoadedAt = 0;
  configTokenIndex = null;
  configTokenIndexFor = null;
}

export async function resolveAccessConfigPath(): Promise<string> {
  const override = process.env.LUCY_ACCESS_CONFIG_PATH?.trim();
  if (override) return path.resolve(override);
  const projectRoot = await resolveProjectRoot();
  return path.join(projectRoot, "webui", "config", "access.yaml");
}

async function loadConfig(options: { fresh?: boolean } = {}): Promise<AccessConfig> {
  const now = Date.now();
  const entryGeneration = options.fresh ? ++configCacheGeneration : configCacheGeneration;
  if (options.fresh) {
    inflightLoad = null;
  }
  const configPath = await resolveAccessConfigPath();
  if (!options.fresh && configCache && configCachePath === configPath && now - configLoadedAt < CACHE_TTL) {
    return configCache;
  }
  if (
    !options.fresh &&
    inflightLoad &&
    inflightLoad.configPath === configPath &&
    inflightLoad.generation === configCacheGeneration
  ) {
    return inflightLoad.promise;
  }
  const generation = options.fresh ? entryGeneration : configCacheGeneration;
  const loadPromise = (async (): Promise<AccessConfig> => {
    let content: string;
    try {
      content = await readFile(configPath, "utf-8");
    } catch (err) {
      clearConfigCacheIfGeneration(generation);
      throw err;
    }
    countEntryPerf("accessReads");
    let parsed: unknown;
    try {
      parsed = await parseAccessYamlDocument(content);
    } catch (err) {
      clearConfigCacheIfGeneration(generation);
      throw err;
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as AccessConfig).users)) {
      clearConfigCacheIfGeneration(generation);
      throw new Error("invalid_access_config_shape");
    }
    // REQ-0170 SC-05 / REQ-0266 AC-A1 — refuse mistaken admin_principal_id before caching
    // and clear any prior cache so corrupted/invalid inputs never fall back to stale permissions.
    try {
      assertNoAdminPrincipalId(parsed);
    } catch (err) {
      clearConfigCacheIfGeneration(generation);
      throw err;
    }
    const validated = parsed as AccessConfig;
    if (generation === configCacheGeneration) {
      configCache = validated;
      configCachePath = configPath;
      configLoadedAt = Date.now();
      configTokenIndex = null;
      configTokenIndexFor = null;
    }
    return validated;
  })();
  const entry = { configPath, generation, promise: loadPromise };
  inflightLoad = options.fresh ? null : entry;
  try {
    return await loadPromise;
  } finally {
    if (inflightLoad === entry) {
      inflightLoad = null;
    }
  }
}

/** Spec 174 §3.1 — parse access.yaml text without touching the runtime config cache. */
export function parseAccessConfigText(content: string): AccessConfig {
  return parseAccessConfigTextInScope(content, parseAccessConfigTextFresh);
}

function assertParsedAccessConfig(parsed: unknown): AccessConfig {
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as AccessConfig).users)) {
    throw new Error("invalid_access_config_shape");
  }
  // REQ-0170 SC-05 — report path and refuse; never silently map to Admin MCP.
  assertNoAdminPrincipalId(parsed);
  return parsed as AccessConfig;
}

function parseAccessConfigTextFresh(content: string): AccessConfig {
  return assertParsedAccessConfig(parse(content) as unknown);
}

/** Async access parse: documents at the large-file threshold stay off the event loop. */
export async function parseAccessConfigTextAsync(content: string): Promise<AccessConfig> {
  if (content.length < OFF_THREAD_YAML_THRESHOLD_BYTES) {
    return parseAccessConfigText(content);
  }
  return assertParsedAccessConfig(await parseAccessYamlDocument(content));
}

export async function getAccessConfig(options: { fresh?: boolean } = {}): Promise<AccessConfig> {
  return loadConfig(options);
}

/** Drop in-memory access.yaml cache so revoke / create take effect immediately. */
export function invalidateAccessConfigCache(): void {
  configCacheGeneration += 1;
  inflightLoad = null;
  configCache = null;
  configCachePath = "";
  configLoadedAt = 0;
  configTokenIndex = null;
  configTokenIndexFor = null;
}

/** Test / runtime helper: seed the in-memory access.yaml cache without disk I/O. */
export function primeAccessConfigCache(config: AccessConfig, configPath?: string): void {
  configCacheGeneration += 1;
  inflightLoad = null;
  configCache = config;
  if (configPath) configCachePath = configPath;
  configLoadedAt = Date.now();
  configTokenIndex = null;
  configTokenIndexFor = null;
}

function hashToken(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function configuredTokenHashes(token: UserToken): string[] {
  const hashes: string[] = [];
  const raw = token.hash;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return hashes;
    hashes.push(trimmed);
    if (!trimmed.toLowerCase().startsWith("sha256:")) hashes.push(`sha256:${trimmed}`);
    return hashes;
  }
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) {
      if (key.toLowerCase() !== "sha256") continue;
      if (typeof value === "string" || typeof value === "number") {
        hashes.push(`sha256:${String(value).trim()}`);
      }
    }
  }
  return hashes;
}

/** Canonical credential records for migration of both hashed and legacy access documents. */
export function canonicalConfiguredTokenHashes(token: AccessConfig["users"][number]["tokens"][number]): string[] {
  const hashes = configuredTokenHashes(token).map((value) => value.toLowerCase());
  if (token.value) hashes.push(hashToken(token.value));
  return [...new Set(hashes.filter((value) => /^sha256:[0-9a-f]{64}$/.test(value)))];
}

function plaintextTokenMatches(configured: string | undefined, presented: string): boolean {
  if (!configured) return false;
  const left = Buffer.from(configured);
  const right = Buffer.from(presented);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Token expiry enforcement (WO-202608-62 / Spec 07 `token_expired`).
 * - null/empty → never expires
 * - unparseable → fail-closed (treat as expired)
 * - date-only `YYYY-MM-DD` → end of that UTC day
 */
/** Normalize create-token input to ISO-8601 or null. Throws on invalid non-empty values. */
export function normalizeExpiresAtInput(raw: string | null | undefined): string | null {
  if (raw == null || raw === "") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return `${raw}T23:59:59.999Z`;
  }
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) {
    const err = new Error("expires_at must be a valid ISO-8601 timestamp or YYYY-MM-DD date");
    (err as Error & { code?: string; statusCode?: number }).code = "EXPIRES_AT_INVALID";
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  return new Date(ts).toISOString();
}

type SessionClientInfo = {
  clientName: string;
  clientVersion?: string;
  lastSeen: number;
};

// session/user/token -> client info (populated from MCP initialize handshake)
const sessionClients = new Map<string, SessionClientInfo>();

function sessionClientKey(sessionId: string, userId: string, tokenLabel: string): string {
  return `${sessionId}:${userId}:${tokenLabel}`;
}

function purgeExpiredSessionClients(now = Date.now()): void {
  for (const [key, value] of sessionClients.entries()) {
    if (now - value.lastSeen > SESSION_CLIENT_TTL) sessionClients.delete(key);
  }
}

export function setSessionClient(
  sessionId: string,
  userId: string,
  tokenLabel: string,
  clientName: string,
  clientVersion?: string
): void {
  const now = Date.now();
  purgeExpiredSessionClients(now);
  sessionClients.set(sessionClientKey(sessionId, userId, tokenLabel), {
    clientName,
    clientVersion: clientVersion || undefined,
    lastSeen: now
  });
}

export function getSessionClient(
  sessionId: string | undefined,
  userId: string,
  tokenLabel: string
): SessionClientInfo | undefined {
  if (!sessionId) return undefined;
  const now = Date.now();
  purgeExpiredSessionClients(now);
  const key = sessionClientKey(sessionId, userId, tokenLabel);
  const value = sessionClients.get(key);
  if (!value) return undefined;
  value.lastSeen = now;
  return value;
}

export type IdentifyBearer = (
  authHeader: string | undefined,
  sessionId?: string
) => Promise<IdentifyResult>;

type IndexedToken = {
  userId: string;
  token: UserToken;
  workloadClass: Identity["workloadClass"];
  recordKey: string;
};

type CachedIndexedToken = IndexedToken & {
  legacyOnly: boolean;
};

type BuiltTokenIndex = {
  tokenIndex: Map<string, CachedIndexedToken>;
  ambiguousHashes: Set<string>;
};

function buildTokenIndex(
  config: AccessConfig,
  cloneTokens: boolean
): BuiltTokenIndex {
  const tokenIndex = new Map<string, CachedIndexedToken>();
  const ambiguousHashes = new Set<string>();
  for (let userIndex = 0; userIndex < config.users.length; userIndex++) {
    const user = config.users[userIndex];
    const userId = user.id;
    const workloadClass = user.workloadClass;
    const tokens = user.tokens ?? [];
    for (let entryIndex = 0; entryIndex < tokens.length; entryIndex++) {
      const token = tokens[entryIndex];
      const recordKey = `${userId}#${userIndex}:${entryIndex}`;
      const hashes = configuredTokenHashes(token);
      const hasLegacyValue = Boolean(token.value);
      let indexedToken: UserToken | undefined;
      let hashEntry: CachedIndexedToken | undefined;
      for (let i = 0; i < hashes.length; i++) {
        const normalized = hashes[i].toLowerCase();
        const existing = tokenIndex.get(normalized);
        if (existing) {
          // Same record's multiple representations were deduplicated; a
          // collision across distinct records rejects the whole card.
          if (existing.recordKey !== recordKey) ambiguousHashes.add(normalized);
          continue;
        }
        if (!hashEntry) {
          indexedToken = cloneTokens
            ? {
                label: token.label,
                created: token.created,
                expires_at: token.expires_at instanceof Date ? new Date(token.expires_at) : token.expires_at,
                device_name: token.device_name,
                actor_id: token.actor_id,
                actor_kind: token.actor_kind,
                eval_mark: token.eval_mark,
                ...(token.protocols !== undefined ? { protocols: [...token.protocols] } : {}),
                ...(token.protocols_corrupted ? { protocols_corrupted: true } : {})
              }
            : token;
          hashEntry = { userId, workloadClass, recordKey, token: indexedToken, legacyOnly: false };
        }
        tokenIndex.set(normalized, hashEntry);
      }
      if (hasLegacyValue) {
        const legacyHash = hashToken(token.value!);
        const existing = tokenIndex.get(legacyHash);
        if (existing) {
          if (existing.recordKey !== recordKey) ambiguousHashes.add(legacyHash);
        } else {
          const tok =
            indexedToken ??
            (cloneTokens
              ? {
                  label: token.label,
                  created: token.created,
                  expires_at: token.expires_at instanceof Date ? new Date(token.expires_at) : token.expires_at,
                  device_name: token.device_name,
                  actor_id: token.actor_id,
                  actor_kind: token.actor_kind,
                  eval_mark: token.eval_mark
                }
              : token);
          tokenIndex.set(legacyHash, { userId, workloadClass, recordKey, token: tok, legacyOnly: true });
        }
      }
    }
  }
  return { tokenIndex, ambiguousHashes };
}

function getCachedTokenIndex(config: AccessConfig): BuiltTokenIndex {
  if (configTokenIndex && configTokenIndexFor === config) {
    return configTokenIndex;
  }
  const index = buildTokenIndex(config, false);
  if (config === configCache) {
    configTokenIndex = index;
    configTokenIndexFor = config;
  }
  return index;
}

function bearerToken(authHeader: string | undefined): string | undefined {
  return authHeader?.startsWith("Bearer ") ? authHeader.slice(7) || undefined : undefined;
}

export function hashRequestBearer(authHeader: string | undefined): string | undefined {
  const value = bearerToken(authHeader);
  return value ? hashToken(value) : undefined;
}

function credentialCreatedRaw(token: UserToken): string | null {
  const value = token.created as unknown;
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  return String(value);
}

function credentialExpiresAtRaw(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  if (typeof value === "string") return value;
  return String(value);
}

function identifyMatchedToken(
  { userId, token, workloadClass, recordKey }: IndexedToken,
  tokenHashPrefix: string,
  sessionId?: string
): IdentifyResult {
  if (isTokenExpired(token.expires_at)) {
    return { ok: false, reason: "token_expired", tokenHashPrefix, userId, tokenLabel: token.label };
  }
  if (token.protocols_corrupted) {
    return { ok: false, reason: "token_protocols_corrupted", tokenHashPrefix, userId, tokenLabel: token.label };
  }
  let protocols: readonly TokenProtocol[] = DEFAULT_TOKEN_PROTOCOLS;
  if (token.protocols !== undefined) {
    try {
      protocols = normalizeTokenProtocols(token.protocols, { allowUndefined: false });
    } catch {
      return { ok: false, reason: "token_protocols_corrupted", tokenHashPrefix, userId, tokenLabel: token.label };
    }
  }
  const sessionClient = getSessionClient(sessionId, userId, token.label);
  const actor = actorFromToken(token);
  return {
    ok: true,
    identity: {
      userId,
      tokenLabel: token.label,
      tokenHashPrefix,
      client: sessionClient?.clientName,
      clientVersion: sessionClient?.clientVersion,
      deviceName: token.device_name ?? undefined,
      actorId: actor.actorId,
      actorKind: actor.actorKind,
      evalMark: evalMarkFromToken(token) || undefined,
      workloadClass: workloadClass === "integration" ? "integration" : "interactive",
      protocols,
      credentialMeta: {
        createdRaw: credentialCreatedRaw(token),
        expiresAtRaw: credentialExpiresAtRaw(token.expires_at),
        recordKey
      }
    }
  };
}

/** Exact hash lookup for authenticated private IPC, pinned to one confirmed snapshot. */
export function createConfirmedTokenHashResolver(
  config: AccessConfig,
  revokedTokenHashes: Iterable<string>
): (tokenHash: string, sessionId?: string) => IdentifyResult {
  const revoked = new Set(revokedTokenHashes);
  const { tokenIndex, ambiguousHashes } = buildTokenIndex(config, true);
  return (tokenHash, sessionId) => {
    const tokenHashPrefix = tokenHash.slice(0, 19);
    if (revoked.has(tokenHash)) return { ok: false, reason: "token_revoked", tokenHashPrefix };
    if (ambiguousHashes.has(tokenHash)) return { ok: false, reason: "token_ambiguous", tokenHashPrefix };
    const matched = tokenIndex.get(tokenHash);
    return matched
      ? identifyMatchedToken(matched, tokenHashPrefix, sessionId)
      : { ok: false, reason: "token_unrecognized", tokenHashPrefix };
  };
}

/** Immutable Bearer lookup for a single confirmed authority snapshot. */
export function createConfirmedBearerResolver(config: AccessConfig, revokedTokenHashes: Iterable<string>): IdentifyBearer {
  const resolve = createConfirmedTokenHashResolver(config, revokedTokenHashes);
  return async (authHeader, sessionId) => {
    const tokenHash = hashRequestBearer(authHeader);
    return tokenHash ? resolve(tokenHash, sessionId) : { ok: false, reason: "missing_bearer" };
  };
}

export async function identifyRequestDetailed(
  authHeader: string | undefined,
  sessionId?: string
): Promise<IdentifyResult> {
  const token = bearerToken(authHeader);
  if (!token) return { ok: false, reason: "missing_bearer" };
  const tokenHash = hashToken(token);
  const tokenHashPrefix = tokenHash.slice(0, 19);

  if (await isTokenRevoked(tokenHash)) {
    return { ok: false, reason: "token_revoked", tokenHashPrefix };
  }

  const config = await loadConfig();
  const { tokenIndex, ambiguousHashes } = getCachedTokenIndex(config);
  if (ambiguousHashes.has(tokenHash)) {
    return { ok: false, reason: "token_ambiguous", tokenHashPrefix };
  }
  const matched = tokenIndex.get(tokenHash);
  if (!matched) {
    return { ok: false, reason: "token_unrecognized", tokenHashPrefix };
  }
  if (matched.legacyOnly && !plaintextTokenMatches(matched.token.value, token)) {
    return { ok: false, reason: "token_unrecognized", tokenHashPrefix };
  }
  return identifyMatchedToken(matched, tokenHashPrefix, sessionId);
}

export async function identifyRequest(
  authHeader: string | undefined,
  sessionId?: string
): Promise<Identity | null> {
  const result = await identifyRequestDetailed(authHeader, sessionId);
  return result.ok ? result.identity : null;
}
