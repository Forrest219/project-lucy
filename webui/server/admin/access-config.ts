import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type Database from "better-sqlite3";
import { beginConfigAuditIntent, auditedWriteFile, completeConfigAuditTerminal } from "./config-audit-write.js";
import {
  registerInFlightAccessConfigIntent,
  releaseInFlightAccessConfigIntent
} from "./config-audit-intents.js";
import { withPublishCoordinator, type PublishEntryKind } from "../publish-coordinator.js";
import { safeRemove, safeWriteAtomic } from "../fs-safe.js";
import { markPublishDurableBoundary } from "../runtime/publish-verification-timing.js";
import { yieldToEventLoop } from "./yield-slices.js";
import { loadContentPaths } from "../paths.js";
import {
  AccessRecoveryRequiredError,
  assertAccessWritesAllowed,
  markAccessRecoveryRequired,
  readAccessRecoveryMarkerState,
  readAccessRecoveryState,
  setInMemoryRecoveryRequiredSync
} from "../access-recovery.js";
import type { ConfigAuditAssetKind, ConfigAuditActorType, ConfigAuditWriteStatus } from "./audit.js";
import {
  embedRacsReceiptInSummary,
  mergeTerminalIntoRacsReceipt,
  parseRacsReceiptFromSummary
} from "./access-write-status.js";
import { getAuditDb, updateConfigChangeRow } from "./audit.js";
import { stableJson } from "../config-digest.js";
import { withDisplayWriteBarrier } from "../display-generation.js";
import {
  analyzeAccessWriteNarrowing,
  buildNarrowingGuard,
  closeRequestsCoveredByGuard,
  embedNarrowingGuardInSummary,
  narrowAuthorization,
  markCutoffRecoveryRequiredInSummary,
  markDownstreamDrainedInSummary,
  markNarrowingGuardReleasedInSummary,
  markProxyPolicyActivatedInSummary,
  parseNarrowingGuardFromSummary,
  AWL_CUTOFF_RECOVERY_REQUIRED_KEY,
  AWL_GUARD_SUMMARY_KEY,
  AWL_GUARD_RELEASED_KEY,
  type AccessConfigLike,
  type AccessWriteNarrowingAnalysis
} from "../proxy/authorization-barrier.js";
import {
  issueWriterPermit,
  currentAccessWriteCandidateOperationId,
  markWriterAdmitted,
  GUARD_SCHEMA_VERSION,
  putNarrowingGuard,
  releaseNarrowingGuard,
  retireWriterPermit,
  writerPermitStillValid,
  writerOverdue,
  withWriterPermit,
  type NarrowingGuard,
  type WriterPermit,
} from "../runtime/authorization-write-liveness.js";
import type { PolicyRuntimeStatus } from "../proxy/acl.js";
import type { GuardAck } from "../runtime/access-guard-ack.js";

export const ACCESS_YAML_REL = "webui/config/access.yaml";

const recoveryRecordKey = "awlRecoveryRecordId";
function accessWriteRecoveryPath(projectRoot: string): string {
  return path.join(projectRoot, ".ktx-ui", "access-write-recovery.json");
}

function bytesDigest(content: string | undefined): string | null {
  return content === undefined ? null : createHash("sha256").update(content).digest("hex");
}

async function persistAccessWriteRecoveryPoint(
  projectRoot: string, previous: string | undefined, next: string
): Promise<string> {
  const file = accessWriteRecoveryPath(projectRoot);
  const id = randomUUID();
  const temporary = `${file}.${id}.tmp`;
  const content = JSON.stringify({
    id, previous: previous ?? null, previousDigest: bytesDigest(previous), nextDigest: bytesDigest(next)
  });
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    markPublishDurableBoundary(projectRoot, "access_recovery_point");
    await writeFile(temporary, content, { mode: 0o600, flag: "wx", flush: true });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  return id;
}

/** Run at startup before opening either listener, after the old process has exited. */
export async function reconcileInterruptedAccessWrite(projectRoot: string): Promise<void> {
  if ((await readAccessRecoveryMarkerState(projectRoot)).required) return;
  const db = await getAuditDb();
  const pending = db.prepare(
    "SELECT id, new_summary FROM config_change_log WHERE file_path = ? AND write_status = 'pending' LIMIT 2"
  ).all(ACCESS_YAML_REL) as { id: number; new_summary: string | null }[];
  const [row] = pending;
  if (pending.length !== 1 || !row?.new_summary) return;
  const summary = JSON.parse(row.new_summary) as Record<string, unknown>;
  const id = summary[recoveryRecordKey];
  if (typeof id !== "string") return;
  const file = accessWriteRecoveryPath(projectRoot);
  const point = JSON.parse(await readFile(file, "utf8")) as {
    id?: unknown; previous?: unknown; previousDigest?: unknown; nextDigest?: unknown;
  };
  if (point.id !== id || typeof point.previous !== "string"
    || bytesDigest(point.previous) !== point.previousDigest || typeof point.nextDigest !== "string") return;
  const current = bytesDigest(await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf8"));
  if (current !== point.previousDigest && current !== point.nextDigest) return;
  if (current !== point.previousDigest) {
    await safeWriteAtomic(await loadContentPaths(), projectRoot, ACCESS_YAML_REL, point.previous);
  }
  const { commitEffectivePolicy, computeAccessConfigDigest, evaluateRuntimeAck } = await import("../proxy/acl.js");
  const { parseAccessYamlDocument } = await import("../yaml-parse-async.js");
  const digest = computeAccessConfigDigest(await parseAccessYamlDocument(point.previous) as Parameters<typeof computeAccessConfigDigest>[0]);
  const runtime = await commitEffectivePolicy();
  if (!evaluateRuntimeAck(runtime, digest)) return;
  await completeConfigAuditTerminal(row.id, {
    writeStatus: "rolled_back",
    errorReason: "interrupted_access_write_rolled_back",
    newSummary: markNarrowingGuardReleasedInSummary(mergeRacsTerminalIntoAuditNewSummary(summary, {
      runtimeAck: false, effectiveDigest: digest, writeStatus: "rolled_back"
    }))
  });
  await rm(file, { force: true }).catch(() => undefined);
}

export class AccessVersionConflictError extends Error {
  readonly code = "VERSION_CONFLICT";
  readonly statusCode = 409;

  constructor() {
    super("yaml has been modified by another source, please refresh");
    this.name = "AccessVersionConflictError";
  }
}

export const ROLE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface YamlToken {
  hash: string;
  label: string;
  created: string;
  expires_at?: string | null;
  device_name?: string | null;
  /** Spec lucy-20261102-token-display-hint — fixed plaintext truncation for UI核对. */
  token_hint?: string | null;
  actor_id?: string | null;
  actor_kind?: "person" | "automation" | null;
}

export interface YamlUser {
  /** Server-generated lifetime marker; never accepted from an Agent patch. */
  object_generation?: string;
  id: string;
  name: string;
  note?: string;
  enabled?: boolean;
  role?: string;
  /** Multi-role assignment, resolved together with the legacy singular role. */
  roles?: string[];
  tokens: YamlToken[];
  allow?: {
    tables: string[];
    tools: string[];
    connections?: string[];
  };
  /**
   * L25-16 — 委托人（`admins.yaml` 中的管理员 id，Spec §3.2.2 规则 6）。
   * 只用于 owner-only 操作的委托校验与审计归因，不放大 `allow.ops` 的域与连接范围。
   */
  delegated_from?: string;
  /** REQ-0119 — MCP workload identity; omit / missing → interactive. */
  workloadClass?: "interactive" | "integration";
}

/** Spec 98 §7 — Role generation; Admin writes always persist `2`. */
export type YamlPermissionModelVersion = 1 | 2;

/** Spec 98 §7 / Spec 99 — `all` or `scoped` (+ row_policy). */
export type YamlRowAccess = "all" | "scoped";

export interface YamlRowPolicy {
  /**
   * Lucy v0.25 P1-1 §3.1 — 行策略模板引用。
   *
   * 引用存在时，模板谓词与内联谓词在**同一条选择器内 AND**；模板名只作溯源，不改变
   * 展开后的语义。引用形态在写入配置时保留，运行时在行策略编译器之前展开
   * （`proxy/acl.ts` 的模板展开钩子），所以配置文件里不会留下展开后的产物。
   */
  template?: string;
  /**
   * 内联谓词（v1 单组 AND）。引用模板时可缺省（此时模板谓词单独生效）；不引用模板时必须非空。
   */
  predicates?: Array<{
    field: string;
    op: "eq" | "in" | "not_in";
    value?: string | number | boolean;
    values?: Array<string | number | boolean>;
  }>;
  /**
   * REQ-0273 — v2 结构化分组（OR-of-AND），与 `predicates` 互斥。
   */
  version?: 2;
  any_of?: Array<{
    all_of: Array<{
      field: string;
      op: "eq" | "in" | "not_in";
      value?: string | number | boolean;
      values?: Array<string | number | boolean>;
    }>;
  }>;
}

export type YamlTableSelector =
  | { connection?: string; schema: string; names: string[]; row_access?: YamlRowAccess; row_policy?: YamlRowPolicy }
  | { connection?: string; schema: string; prefix: string; row_access?: YamlRowAccess; row_policy?: YamlRowPolicy };

export interface YamlRole {
  description?: string;
  permission_model_version?: YamlPermissionModelVersion;
  allow?: {
    connections?: string[];
    source_scope?: "catalog_bound";
    tableSelectors?: YamlTableSelector[];
    tools?: string[];
    /**
     * L25-16 — 控制面授权维度（Spec §3.2.1）。与 `tools`（数据面）完全独立。
     * 形状：`{ tools: string[]; asset_kinds: string[]; connections?: string[]; instance_scope?: "read_only" }[]`
     */
    ops?: YamlOpsGrant[];
  };
  /**
   * REQ-0377 — server-managed compile disclosure bindings persisted alongside
   * `allow.tools` in the same controlled write transaction. Clients never
   * submit binding content directly (see compile confirmation API in T3).
   */
  compileDisclosure?: import("../compile/disclosure.js").CompileDisclosure;
}

/** L25-16 — `allow.ops[]` 的单条 grant（Spec §3.2.1）。 */
export interface YamlOpsGrant {
  actions?: string[];
  tools: string[];
  asset_kinds: string[];
  connections?: string[];
  instance_scope?: "read_only";
  /** REQ-0175 — 精确 Wiki key 集合（规范化）。 */
  wiki_keys?: string[];
  /** REQ-0175 — Wiki 目录段前缀集合（规范化，无尾部 `/`）。 */
  wiki_path_prefixes?: string[];
  /** REQ-0175 — `gov_wiki_access_apply` 可变更的目标角色上限。 */
  allowed_target_roles?: string[];
  wiki_initial_readers?: import("../ops/ops-grants.js").WikiInitialReaders;
}

export interface YamlAccessConfig {
  roles?: Record<string, YamlRole>;
  users: YamlUser[];
  defaults?: {
    deny_tools?: string[];
    known_tools?: string[];
    table_touching_tools?: string[];
    sensitive_metadata_tools?: string[];
    sensitive_table_prefixes?: string[];
  };
}

export interface AccessFile {
  config: YamlAccessConfig;
  raw: string;
  version: string;
  /** access.yaml mtime from the single stat inside readAccessYaml */
  mtimeMs: number;
}

function computeVersion(raw: string, mtimeMs: number): string {
  const hash = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  return `${mtimeMs.toFixed(0)}-${hash}`;
}

export async function readAccessYaml(projectRoot: string): Promise<AccessFile> {
  const filePath = path.join(projectRoot, ACCESS_YAML_REL);
  const raw = await readFile(filePath, "utf-8");
  const s = await stat(filePath);
  const { parseAccessYamlDocument } = await import("../yaml-parse-async.js");
  const config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
  if (!config.users) config.users = [];
  return { config, raw, version: computeVersion(raw, s.mtimeMs), mtimeMs: s.mtimeMs };
}

export async function readAccessYamlVersion(projectRoot: string): Promise<{ raw: string; version: string }> {
  const filePath = path.join(projectRoot, ACCESS_YAML_REL);
  const raw = await readFile(filePath, "utf-8");
  const s = await stat(filePath);
  return { raw, version: computeVersion(raw, s.mtimeMs) };
}

/**
 * Spec 174 §3.2 — the display barrier covers persist → policy commit/ack →
 * optional direct rollback, so no intermediate access version is published.
 */
export async function writeAccessYaml(
  ...args: Parameters<typeof writeAccessYamlInBarrier>
): ReturnType<typeof writeAccessYamlInBarrier> {
  return withDisplayWriteBarrier(["P"], () => writeAccessYamlInBarrier(...args));
}

export interface AccessConfigAuditIntent {
  enabled: boolean;
  changeType: string;
  targetId?: string;
  oldSummary?: unknown;
  newSummary?: unknown;
  diff?: string;
  requestId?: string;
  source?: string;
  actorType?: ConfigAuditActorType;
  actor?: string;
  actorIp?: string;
  sessionId?: string | null;
  idempotencyKey?: string;
  operation?: string;
  assetKind?: ConfigAuditAssetKind;
  /** Optional optimistic-concurrency token captured by the read/ preview path. */
  expectedVersion?: string;
}

/**
 * Spec §14.3.2 — the three terminal states of an access-configuration write.
 *
 * They must never be mixed:
 *  - `committed`         — the candidate IS the current effective configuration,
 *  - `rolled_back`       — the old configuration AND the old policy were verified
 *                          back; the candidate was NOT saved,
 *  - `recovery_required` — the affected reads and the subsequent writes are
 *                          blocked; the state could not be proven either way.
 */
export type AccessWriteStatus = "committed" | "rolled_back" | "guard_sync_unavailable" | "recovery_required";

export interface AccessConfigWriteResult {
  /** The terminal state. */
  status: AccessWriteStatus;
  /**
   * Whether the candidate has been confirmed as the CURRENT effective
   * configuration. Only `committed` may report `true`.
   *
   * Spec §14.3.2: `written:false` does NOT prove that the disk never changed —
   * whether a partial write happened is disclosed separately.
   */
  written: boolean;
  /** The runtime confirmed the candidate. Only `committed` may report `true`. */
  runtimeAck: boolean;
  /** The gate is closed: reads and further writes are blocked. */
  recoveryRequired: boolean;
  auditId?: number;
  policyVersion: string;
  policyRuntimeAck: boolean;
  /** The digest of the candidate that was the TARGET of this write. */
  candidateDigest?: string;
  /** The digest the runtime actually serves after the operation. */
  effectiveDigest?: string;
  /** Whether the durable recovery marker could be persisted. */
  recoveryMarker?: "persisted" | "unconfirmed";
  /**
   * The terminal audit fact.
   *
   * Spec §14.3.2: a `rolled_back` outcome reports `rolled_back`（终结审计已写入）
   * or `unconfirmed`（补写失败，不得声称终结审计已完成）; a `recovery_required`
   * outcome reports `persisted` or `unconfirmed`.
   */
  terminalAudit?: "persisted" | "rolled_back" | "unconfirmed";
  /** The failure that caused a non-committed outcome. */
  failureReason?: string;
  /** The recovery failure, when the outcome is `recovery_required`. */
  recoveryFailureReason?: string;
  /** Historical alias: true for `rolled_back`. */
  rolledBack?: boolean;
}

/**
 * Spec §14.2.2 — run a role / row-policy save inside the shared publish window.
 *
 * The window covers: the permission and recovery re-check, the access and
 * compile-input baseline re-read, the candidate rebuild, the final preview and
 * the confirmation comparison, the durable intent, the configuration write, the
 * runtime swap, the terminal audit and the failure recovery.
 *
 * A read-only preview, an independent validation and a report query stay
 * OUTSIDE the window and may run in parallel.
 */
export async function runInAccessPublishWindow<T>(
  kind: PublishEntryKind,
  projectRoot: string,
  fn: () => Promise<T>
): Promise<T> {
  return withPublishCoordinator(kind, fn, { projectRoot });
}

function mergeRacsTerminalIntoAuditNewSummary(
  newSummary: unknown,
  terminal: {
    runtimeAck: boolean;
    effectiveDigest?: string;
    writeStatus: ConfigAuditWriteStatus;
  }
): unknown {
  if (newSummary === undefined || newSummary === null) return newSummary;
  const receipt = parseRacsReceiptFromSummary(newSummary);
  if (!receipt) return newSummary;
  const merged = mergeTerminalIntoRacsReceipt(receipt, terminal);
  const base =
    typeof newSummary === "object" && !Array.isArray(newSummary)
      ? (newSummary as Record<string, unknown>)
      : {};
  return embedRacsReceiptInSummary(base, merged);
}

async function writeAccessYamlInBarrier(
  projectRoot: string,
  config: YamlAccessConfig,
  audit?: AccessConfigAuditIntent,
  guardSync?: AccessWriteGuardSync,
  writeOptions?: { content?: string; beforeFileWrite?: () => Promise<void> }
): Promise<AccessConfigWriteResult> {
  const toWrite: YamlAccessConfig = {
    ...config,
    users: config.users.map((u) => ({
      ...u,
      tokens: u.tokens.map(({ ...t }) => t)
    }))
  };
  const content = writeOptions?.content ?? await (async () => {
    const { stringifyAccessYamlDocument } = await import("../yaml-parse-async.js");
    return stringifyAccessYamlDocument(toWrite);
  })();
  return writeAccessConfigFileWithAuditClosure(projectRoot, ACCESS_YAML_REL, content, audit, {
    source: audit?.source ?? "admin_access_config_api",
    expectedVersion: audit?.expectedVersion,
    guardSync: resolveAccessWriteGuardSync(guardSync),
    beforeFileWrite: writeOptions?.beforeFileWrite,
    onCommitted: async () => {
      // REQ-0143 narrowing is applied inside the shared audit closure after guard activation.
      const { recordCommittedAccessWrite } = await import("./row-policy-recovery-runtime.js");
      await recordCommittedAccessWrite(projectRoot, toWrite, audit);
    }
  });
}

/** Cross-process guard contract for audited access.yaml writes. */
export interface AccessWriteGuardSync {
  activate(guard: NarrowingGuard, auditId: number): Promise<GuardAck>;
  releaseUncommitted(guard: NarrowingGuard, auditId: number): Promise<void>;
  /**
   * REQ-0171 N-01 — Proxy must confirm the committed policy is active before
   * `runtimeAck:true`. Missing method ⇒ honesty keeps runtimeAck false.
   */
  confirmCommittedPolicy?(input: {
    expectedVersion: string;
    expectedDigest: string;
    operationId?: string;
    legacyAuditId?: number;
  }): Promise<{ runtimeAck: boolean; policyRev?: number }>;
  confirmCutoff?(guard: NarrowingGuard, auditId: number, policyRev: number): Promise<boolean>;
  /** Release only after durable drained proof is readable by the Proxy. */
  releaseCommitted?(guard: NarrowingGuard, auditId: number): Promise<void>;
}

/** Patch a committed audit summary in place (activation / drain / release markers). */
function patchCommittedAuditSummary(
  database: Database.Database,
  auditId: number,
  mutate: (summary: Record<string, unknown>) => Record<string, unknown>
): boolean {
  return database.transaction(() => {
    const row = database.prepare(
      "SELECT write_status, new_summary FROM config_change_log WHERE id = ? AND file_path = ?"
    ).get(auditId, ACCESS_YAML_REL) as {
      write_status: ConfigAuditWriteStatus;
      new_summary: string | null;
    } | undefined;
    if (row?.write_status !== "committed" || !row.new_summary) return false;
    let summary: unknown;
    try {
      summary = JSON.parse(row.new_summary);
    } catch {
      return false;
    }
    if (!summary || typeof summary !== "object" || Array.isArray(summary)) return false;
    updateConfigChangeRow(database, {
      id: auditId,
      writeStatus: "committed",
      newSummary: mutate({ ...(summary as Record<string, unknown>) })
    });
    return true;
  }).immediate();
}

/**
 * REQ-0171 R2-W2／T06 — process-wide default remote guard sync for the sole
 * control-plane writer (split runtime). Explicit `guardSync` on a write still
 * wins. Cleared on split shutdown so monolithic tests stay local-only.
 */
let configuredAccessWriteGuardSync: AccessWriteGuardSync | undefined;

export function configureAccessWriteGuardSync(
  sync: AccessWriteGuardSync | undefined
): void {
  configuredAccessWriteGuardSync = sync;
}

export function getConfiguredAccessWriteGuardSync(): AccessWriteGuardSync | undefined {
  return configuredAccessWriteGuardSync;
}

function resolveAccessWriteGuardSync(
  explicit: AccessWriteGuardSync | undefined
): AccessWriteGuardSync | undefined {
  return explicit ?? configuredAccessWriteGuardSync;
}

/**
 * Lucy v0.25 (L25-14 §3.4/§5.3, L25-11 §7.2) — the shared access-configuration write
 * closure. Both the Role / row-policy writer and the Agent writer go through it, so
 * there is exactly one durable-audit contract for `access.yaml`:
 *
 *   durable intent → compile candidate → atomic write → durable terminal → publish policy
 *
 * - The intent is persisted BEFORE any configuration is written. No intent ⇒ no write.
 * - The terminal is persisted after the write and before the policy swap. A terminal
 *   failure restores and verifies the previous configuration.
 * - A revert that cannot be verified leaves the recovery gate closed: the runtime
 *   degrades globally and further writes are rejected.
 */
export async function writeAccessConfigFileWithAuditClosure(
  projectRoot: string,
  relPath: string,
  content: string,
  audit: AccessConfigAuditIntent | undefined,
  options: {
    source: string;
    assetKind?: ConfigAuditAssetKind;
    /** Which publish-window entry class this write belongs to. */
    kind?: PublishEntryKind;
    expectedVersion?: string;
    onCommitted?: (previousRaw: string | undefined) => Promise<void>;
    guardSync?: AccessWriteGuardSync;
    /** Recheck a delegated writer immediately before the first file effect. */
    beforeFileWrite?: () => Promise<void>;
    /**
     * P1-75 — synchronous hook run on any failure BEFORE the rollback / recovery
     * gate touches disk or runtime, so read eligibility is withdrawn first.
     */
    onFailureBeforeRollback?: () => void;
  }
): Promise<AccessConfigWriteResult> {
  // ── shared publish window (L25-11 D4 / L25-14 D6) ────────────────────────
  // The whole write → commit → terminal sequence runs inside the publish window, so a
  // role / row-policy save can never interleave with a semantic-asset publish or a
  // manual reindex.
  return withPublishCoordinator(
    options.kind ?? "role_policy_save",
    async () => {
      const permit = issueWriterPermit();
      try {
        return await withWriterPermit(permit, () =>
          writeAccessConfigFileWithAuditClosureInner(projectRoot, relPath, content, audit, options, permit)
        );
      } finally {
        retireWriterPermit(permit);
      }
    },
    { projectRoot }
  );
}

async function writeAccessConfigFileWithAuditClosureInner(
  projectRoot: string,
  relPath: string,
  content: string,
  audit: AccessConfigAuditIntent | undefined,
  options: {
    source: string;
    assetKind?: ConfigAuditAssetKind;
    kind?: PublishEntryKind;
    expectedVersion?: string;
    onCommitted?: (previousRaw: string | undefined) => Promise<void>;
    onFailureBeforeRollback?: () => void;
    guardSync?: AccessWriteGuardSync;
    /** Recheck a delegated writer immediately before the first file effect. */
    beforeFileWrite?: () => Promise<void>;
  },
  writerPermit: WriterPermit
): Promise<AccessConfigWriteResult> {
  // Lucy v0.25 (L25-14 §5.3) — an unresolved recovery blocks every further write.
  assertAccessWritesAllowed(await readAccessRecoveryState(projectRoot));

  const requirePermit = (allowOverdue = false): void => {
    if (!writerPermitStillValid(writerPermit) || (!allowOverdue && writerOverdue())) {
      throw new Error("writer_permit_invalid: 写入许可已失效");
    }
  };

  // D-21: compare the preview token after entering the shared publish window.
  // A stale candidate can no longer overwrite a newer Role or Agent save.
  if (options.expectedVersion !== undefined) {
    const current = await readAccessYamlVersion(projectRoot);
    if (current.version !== options.expectedVersion) throw new AccessVersionConflictError();
  }

  const paths = await loadContentPaths();
  const accessPath = path.join(projectRoot, relPath);
  let previousRaw: string | undefined;
  try {
    previousRaw = await readFile(accessPath, "utf-8");
  } catch (error) {
    const code = error && typeof error === "object" ? (error as NodeJS.ErrnoException).code : undefined;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      throw error;
    }
    previousRaw = undefined;
  }

  const {
    commitEffectivePolicy,
    computeAccessConfigDigest,
    evaluateRuntimeAck
  } = await import("../proxy/acl.js");
  // Parse the outgoing bytes ONCE and reuse that projection for the digest,
  // the recovery point, the narrowing analysis and the policy commit. A large
  // access document (hundreds of Roles) previously got parsed 4-5 times per
  // write, each parse off-thread on 2C containers.
  const { parseAccessYamlDocument } = await import("../yaml-parse-async.js");
  const parsedContent = await parseAccessYamlDocument(content) as Parameters<typeof computeAccessConfigDigest>[0];
  const parsedPrevious = previousRaw === undefined
    ? undefined
    : await parseAccessYamlDocument(previousRaw) as Parameters<typeof computeAccessConfigDigest>[0];
  // Digest of the exact YAML bytes we are about to persist (post-stringify parse).
  const expectedDigest = computeAccessConfigDigest(parsedContent);
  await yieldToEventLoop();

  /**
   * Spec §14.3.1 — the recovery point.
   *
   * It captures the exact bytes on disk AND the digest of the policy that was
   * effective before the attempt, so a rollback can be VERIFIED against both.
   */
  const recoveryPoint = {
    raw: previousRaw,
    accessConfigDigest: parsedPrevious === undefined
      ? ""
      : computeAccessConfigDigest(parsedPrevious)
  };
  await yieldToEventLoop();

  let narrowingAnalysis: AccessWriteNarrowingAnalysis = { scope: null, guard: null };
  if (previousRaw !== undefined && parsedPrevious !== undefined) {
    try {
      narrowingAnalysis = await analyzeAccessWriteNarrowing(
        parsedPrevious as AccessConfigLike,
        parsedContent as AccessConfigLike
      );
    } catch {
      narrowingAnalysis = {
        scope: { kind: "all" },
        guard: { schemaVersion: GUARD_SCHEMA_VERSION, effect: "unverified", affected: [], allUnverified: true }
      };
    }
  }
  await yieldToEventLoop();

  const pendingWriteOperationId = audit?.idempotencyKey?.startsWith("racs-v1:")
    ? audit.idempotencyKey
    : audit?.requestId ?? audit?.idempotencyKey;

  let activeNarrowingGuard: ReturnType<typeof buildNarrowingGuard> | undefined;
  if (audit?.enabled && narrowingAnalysis.guard) {
    activeNarrowingGuard = buildNarrowingGuard({
      operationId: pendingWriteOperationId ?? randomUUID(),
      writerGeneration: writerPermit.writerGeneration,
      versionRef: recoveryPoint.accessConfigDigest,
      policyRef: expectedDigest,
      guard: narrowingAnalysis.guard
    });
  }

  let effectiveAudit = audit;
  const recoverableWrite = audit?.enabled && relPath === ACCESS_YAML_REL;
  const clearRecoveryPoint = () => recoverableWrite
    ? rm(accessWriteRecoveryPath(projectRoot), { force: true }).catch(() => undefined)
    : Promise.resolve();
  if (audit?.enabled && (activeNarrowingGuard || recoverableWrite)) {
    const summary = audit.newSummary && typeof audit.newSummary === "object" && !Array.isArray(audit.newSummary)
      ? { ...audit.newSummary as Record<string, unknown> } : {};
    if (recoverableWrite) {
      summary[recoveryRecordKey] = await persistAccessWriteRecoveryPoint(projectRoot, previousRaw, content);
    }
    effectiveAudit = {
      ...audit,
      newSummary: activeNarrowingGuard ? embedNarrowingGuardInSummary(summary, activeNarrowingGuard) : summary
    };
  }

  // R2-W2／T06: when a remote data-plane guardSync is present, the live fence
  // lives on the proxy after ACK — do not putNarrowingGuard on the control
  // process before remote activate (Spec §3 pre-admit ordering).
  const guardSync = resolveAccessWriteGuardSync(options.guardSync);
  let localNarrowingGuardInstalled = false;

  const activatePersistedNarrowingGuard = (): void => {
    if (!activeNarrowingGuard) return;
    putNarrowingGuard(activeNarrowingGuard);
    localNarrowingGuardInstalled = true;
  };

  const releasePersistedNarrowingGuard = (): boolean => {
    if (!activeNarrowingGuard) return true;
    if (!localNarrowingGuardInstalled) return true;
    const released = releaseNarrowingGuard(
      activeNarrowingGuard.operationId,
      activeNarrowingGuard.writerGeneration
    );
    if (released) localNarrowingGuardInstalled = false;
    return released;
  };

  // ── durable intent: persisted BEFORE any configuration is written ──────────
  let intentId: number | undefined;
  if (effectiveAudit?.enabled) {
    requirePermit();
    markPublishDurableBoundary(projectRoot, "access_audit_intent");
    const intent = await beginConfigAuditIntent(
      projectRoot,
      relPath,
      {
        enabled: true,
        changeType: effectiveAudit.changeType,
        assetKind: effectiveAudit.assetKind ?? options.assetKind ?? "governance",
        operation: effectiveAudit.operation,
        actor: effectiveAudit.actor,
        actorType: effectiveAudit.actorType ?? "ui_admin",
        actorIp: effectiveAudit.actorIp,
        sessionId: effectiveAudit.sessionId,
        source: effectiveAudit.source ?? options.source,
        targetId: effectiveAudit.targetId,
        oldSummary: effectiveAudit.oldSummary,
        newSummary: effectiveAudit.newSummary,
        diff: effectiveAudit.diff,
        requestId: effectiveAudit.requestId,
        idempotencyKey: effectiveAudit.idempotencyKey
      },
      { newText: content }
    );
    intentId = intent.intentId;
    if (intentId === undefined) {
      await clearRecoveryPoint();
      throw new Error("audit_intent_unavailable: 配置审计意图未持久化，本次未写入任何配置");
    }
    registerInFlightAccessConfigIntent(intentId);
    if (!guardSync) activatePersistedNarrowingGuard();
  }

  /**
   * Spec §14.3.1 — `closeForRecovery`.
   *
   * The FIRST step must not await: the in-memory latch is set synchronously so
   * the affected data plane and every subsequent access write are blocked
   * immediately. Only then are the durable steps attempted, and each of them may
   * fail on its own — a failure is COLLECTED, never rethrown in a way that
   * bypasses the `RECOVERY_REQUIRED` result.
   */
  const closeForRecovery = async (
    originalFailure: unknown,
    recoveryFailure: unknown
  ): Promise<AccessConfigWriteResult> => {
    const originalReason = originalFailure instanceof Error ? originalFailure.message : String(originalFailure);
    const recoveryReason = recoveryFailure instanceof Error ? recoveryFailure.message : String(recoveryFailure);

    // ── step 1: the synchronous in-memory latch (no await) ──────────────────
    const latch = setInMemoryRecoveryRequiredSync({
      reason: `recovery_failed:${originalReason}:${recoveryReason}`,
      operationId: intentId === undefined ? undefined : String(intentId)
    });

    // ── step 2: the durable marker (atomic; its failure is collected) ──────
    let recoveryMarker: "persisted" | "unconfirmed" = "unconfirmed";
    try {
      await markAccessRecoveryRequired(projectRoot, {
        reason: latch.reason ?? "recovery_required",
        operationId: latch.operationId
      });
      recoveryMarker = "persisted";
    } catch {
      // The marker could not be written. The in-memory latch stays closed.
      recoveryMarker = "unconfirmed";
    }

    // ── step 3: the runtime degrade (its rejection is collected) ───────────
    let degradeState: "persisted" | "unconfirmed" = "unconfirmed";
    try {
      await commitEffectivePolicy();
      degradeState = "persisted";
    } catch {
      degradeState = "unconfirmed";
    }

    // ── step 4: the terminal audit (its failure is collected) ─────────────
    let terminalAudit: "persisted" | "unconfirmed" = "unconfirmed";
    try {
      await completeConfigAuditTerminal(intentId, {
        writeStatus: "failed",
        errorReason: `recovery_required:${originalReason}:${recoveryReason}`,
        newSummary: mergeRacsTerminalIntoAuditNewSummary(audit?.newSummary, {
          runtimeAck: false,
          writeStatus: "failed"
        })
      });
      terminalAudit = "persisted";
    } catch {
      terminalAudit = "unconfirmed";
    } finally {
      releaseInFlightAccessConfigIntent(intentId);
    }

    return {
      status: "recovery_required",
      written: false,
      runtimeAck: false,
      recoveryRequired: true,
      auditId: intentId,
      policyVersion: "",
      policyRuntimeAck: false,
      candidateDigest: expectedDigest,
      effectiveDigest: undefined,
      recoveryMarker,
      terminalAudit,
      failureReason: originalReason,
      recoveryFailureReason: recoveryReason
    };
  };

  // A failed remote activation must never fall into rollbackOrClose(), which
  // would itself replace the authority file. No business write has started.
  if (guardSync && activeNarrowingGuard && intentId !== undefined) {
    const sync = guardSync;
    const guard = activeNarrowingGuard;
    const auditId = intentId;
    const ack = await sync.activate(guard, auditId).catch((): GuardAck => ({ status: "unknown" }));
    if (ack.status !== "active") {
      retireWriterPermit(writerPermit);
      options.onFailureBeforeRollback?.();
      let aborted = false;
      try {
        const current = await readFile(accessPath, "utf8");
        if (current === recoveryPoint.raw) aborted = recordGuardSyncAbort(await getAuditDb(), auditId, guard);
      } catch {
        // Only a positive durable comparison can produce a confirmed no-commit receipt.
      }
      if (!aborted) {
        return closeForRecovery(new Error(ACCESS_GUARD_SYNC_UNAVAILABLE), new Error("guard_abort_unconfirmed"));
      }
      releaseInFlightAccessConfigIntent(auditId);
      await clearRecoveryPoint();
      releasePersistedNarrowingGuard();
      await sync.releaseUncommitted(guard, auditId).catch(() => {
        console.warn("[access-guard] aborted operation needs remote guard reconciliation");
      });
      return {
        status: "guard_sync_unavailable", written: false, runtimeAck: false, recoveryRequired: false,
        auditId, policyVersion: "", policyRuntimeAck: false, candidateDigest: expectedDigest,
        effectiveDigest: recoveryPoint.accessConfigDigest, terminalAudit: "rolled_back",
        failureReason: ACCESS_GUARD_SYNC_UNAVAILABLE
      };
    }
  }

  /**
   * Spec §14.3.1 — `rollbackOrClose`.
   *
   * The rollback restores the previous bytes and re-commits the previous policy,
   * and then VERIFIES that the runtime really serves the recovery point. A
   * rollback that cannot be verified is not a rollback — it escalates to
   * `closeForRecovery`.
   */
  const rollbackOrClose = async (
    originalFailure: unknown
  ): Promise<AccessConfigWriteResult> => {
    const originalReason = originalFailure instanceof Error ? originalFailure.message : String(originalFailure);
    // P1-75 — withdraw read eligibility first, then the existing rollback / recovery gate.
    options.onFailureBeforeRollback?.();
    try {
      requirePermit(true);
      if (recoveryPoint.raw !== undefined) {
        await safeWriteAtomic(paths, projectRoot, relPath, recoveryPoint.raw);
      } else {
        await safeRemove(paths, projectRoot, relPath);
      }
    } catch (restoreError) {
      return closeForRecovery(originalFailure, restoreError);
    }

    let rollbackStatus: PolicyRuntimeStatus;
    try {
      requirePermit(true);
      rollbackStatus = await commitEffectivePolicy();
    } catch (commitError) {
      return closeForRecovery(originalFailure, commitError);
    }

    // Verification is a direct fact — the runtime now reflects the restored bytes.
    // It must NOT reuse `evaluateRuntimeAck`, whose policy is "the caller may not be
    // acked", and which would turn a successful rollback into a false recovery alarm.
    const rollbackVerified = rollbackStatus.accessConfigDigest === recoveryPoint.accessConfigDigest;
    if (!rollbackVerified) {
      return closeForRecovery(
        originalFailure,
        new Error(
          `rollback_unverified:expected=${recoveryPoint.accessConfigDigest}:actual=${rollbackStatus.accessConfigDigest}`
        )
      );
    }

    // The rolled_back terminal may itself fail — that is disclosed, never faked.
    // Release the guard only after that terminal is durable. An unconfirmed rollback keeps it.
    let terminalAudit: "rolled_back" | "unconfirmed" = "unconfirmed";
    try {
      requirePermit(true);
      await completeConfigAuditTerminal(intentId, {
        writeStatus: "rolled_back",
        errorReason: originalReason,
        newSummary: markNarrowingGuardReleasedInSummary(mergeRacsTerminalIntoAuditNewSummary(effectiveAudit?.newSummary, {
          runtimeAck: false,
          effectiveDigest: rollbackStatus.accessConfigDigest,
          writeStatus: "rolled_back"
        }))
      });
      terminalAudit = "rolled_back";
      await clearRecoveryPoint();
      if (writerPermitStillValid(writerPermit)) {
        releasePersistedNarrowingGuard();
        // The durable rolled_back terminal proves no candidate remains effective.
        // A split writer must also clear the exact guard it installed on Proxy.
        if (guardSync && activeNarrowingGuard && intentId !== undefined) {
          await guardSync.releaseUncommitted(activeNarrowingGuard, intentId).catch(() => {
            console.warn("[access-guard] rolled-back operation needs remote guard reconciliation");
          });
        }
      }
    } catch {
      terminalAudit = "unconfirmed";
    } finally {
      releaseInFlightAccessConfigIntent(intentId);
    }

    return {
      status: "rolled_back",
      written: false,
      runtimeAck: false,
      recoveryRequired: false,
      auditId: intentId,
      policyVersion: rollbackStatus.policyVersion,
      policyRuntimeAck: false,
      candidateDigest: expectedDigest,
      effectiveDigest: rollbackStatus.accessConfigDigest,
      recoveryMarker: undefined,
      terminalAudit,
      failureReason: originalReason,
      rolledBack: true
    };
  };

  /**
   * Spec §14.3.1 — `writeCommitTerminalOrRecover`.
   *
   * The write, the FIRST runtime commit and the committed terminal are all
   * inside one protected region: `commitEffectivePolicy` is a rejectable async
   * call and must never sit on an unprotected call site.
   */
  let committedStatus: PolicyRuntimeStatus | undefined;
  try {
    markWriterAdmitted(writerPermit);
    if (effectiveAudit?.enabled) {
      const { awaitRoleSaveUatPreCommitHold } = await import("../runtime/role-save-uat-hold.js");
      await awaitRoleSaveUatPreCommitHold(effectiveAudit.changeType);
    }
    const status = await commitEffectivePolicy({
      content,
      parsedConfig: parsedContent,
      candidateOperationId: currentAccessWriteCandidateOperationId(),
      beforePublish: async (candidateStatus) => {
        requirePermit();
        if (!evaluateRuntimeAck(candidateStatus, expectedDigest)) {
          throw new Error("runtime_ack_failed: 运行态策略未确认本次写入");
        }
        if (options.beforeFileWrite) {
          await options.beforeFileWrite();
          requirePermit();
        }
        markPublishDurableBoundary(projectRoot, "access_file_write");
        await auditedWriteFile(
          projectRoot,
          relPath,
          content,
          audit
            ? {
                // The audit flag is the CALLER's flag. Hard-coding `true` here used
                // to create a SECOND intent (the one the block above already
                // persisted) whose terminal was never written — an unterminated
                // intent that the recovery gate correctly reads as an unresolved
                // write (spec §14.3.1).
                enabled: audit.enabled,
                changeType: audit.changeType,
                assetKind: audit.assetKind ?? options.assetKind ?? "governance",
                operation: audit.operation,
                actor: audit.actor,
                actorType: audit.actorType ?? "ui_admin",
                actorIp: audit.actorIp,
                sessionId: audit.sessionId,
                source: audit.source ?? options.source,
                targetId: audit.targetId,
                oldSummary: audit.oldSummary,
                newSummary: audit.newSummary,
                diff: audit.diff,
                requestId: audit.requestId,
                idempotencyKey: audit.idempotencyKey
              }
            : undefined,
          { intentId, deferTerminal: true }
        );
        requirePermit();
        // Remote guardSync: keep the narrowing guard unreleased and do not claim
        // runtimeAck from the local control-plane commit alone (REQ-0171 N-01).
        const terminalSummary = mergeRacsTerminalIntoAuditNewSummary(effectiveAudit?.newSummary, {
          runtimeAck: !guardSync,
          effectiveDigest: candidateStatus.accessConfigDigest,
          writeStatus: "committed"
        });
        await completeConfigAuditTerminal(intentId, {
          writeStatus: "committed",
          diff: effectiveAudit?.diff,
          oldSummary: effectiveAudit?.oldSummary,
          newSummary: guardSync
            ? terminalSummary
            : markNarrowingGuardReleasedInSummary(terminalSummary)
        });
        requirePermit(true);
      }
    });
    releaseInFlightAccessConfigIntent(intentId);
    committedStatus = status;
    // The file was written atomically from `content`: comparing the bytes on
    // disk avoids re-parsing the whole document just to recompute a digest we
    // already know from those exact bytes. Any byte difference still falls back
    // to the parsed digest so the failure semantics are unchanged.
    const onDiskRaw = await readFile(accessPath, "utf8");
    const onDiskDigest = onDiskRaw === content
      ? expectedDigest
      : computeAccessConfigDigest(await parseAccessYamlDocument(onDiskRaw) as Parameters<typeof computeAccessConfigDigest>[0]);
    if (onDiskDigest !== expectedDigest || !evaluateRuntimeAck(committedStatus, expectedDigest)) {
      throw new Error("runtime_ack_failed: 运行态策略未确认本次写入");
    }
    await clearRecoveryPoint();
  } catch (error) {
    // The write, the first commit or the committed terminal failed. The candidate
    // must not stay in place without a valid terminal record: revert and
    // re-commit the old policy, or close the gate.
    return rollbackOrClose(error);
  }

  let runtimeAck = !guardSync;
  let recoveryRequired = false;
  let writeStatus: AccessWriteStatus = "committed";

  if (guardSync) {
    const sync = guardSync;
    let activatedPolicyRev: number | undefined;
    try {
      const { captureCommittedAclPreparation } = await import("../proxy/acl.js");
      const { writeAclPreparationFile } = await import("../access-store/acl-preparation-file.js");
      const { serialize } = await import("node:v8");
      const prepared = captureCommittedAclPreparation();
      const verified = await readAccessYamlVersion(projectRoot);
      if (prepared && prepared.accessConfigDigest === expectedDigest) {
        await writeAclPreparationFile(projectRoot, verified.version, serialize(prepared));
      }
      if (typeof sync.confirmCommittedPolicy === "function") {
        const confirmed = await sync.confirmCommittedPolicy({
          expectedVersion: verified.version,
          expectedDigest,
          operationId: activeNarrowingGuard?.operationId,
          legacyAuditId: intentId
        }).catch(() => ({ runtimeAck: false as const, policyRev: undefined }));
        runtimeAck = confirmed.runtimeAck === true;
        if (runtimeAck && typeof confirmed.policyRev === "number") {
          activatedPolicyRev = confirmed.policyRev;
        }
      }
    } catch {
      runtimeAck = false;
    }

    if (runtimeAck && activatedPolicyRev !== undefined && intentId !== undefined) {
      const database = await getAuditDb();
      patchCommittedAuditSummary(database, intentId, (summary) =>
        markProxyPolicyActivatedInSummary(
          mergeRacsTerminalIntoAuditNewSummary(summary, {
            runtimeAck: true,
            effectiveDigest: expectedDigest,
            writeStatus: "committed"
          }),
          activatedPolicyRev!
        )
      );
    }

    if (runtimeAck && activeNarrowingGuard && intentId !== undefined) {
      const cutoff = sync.confirmCutoff;
      const drained = activatedPolicyRev !== undefined && typeof cutoff === "function"
        ? await cutoff(activeNarrowingGuard, intentId, activatedPolicyRev).catch(() => false)
        : false;
      if (!drained) {
        // Spec §3: activated but cutoff unproven — keep remote guard; authority stays committed.
        // Persist a durable recovery marker so idempotency replay / status cannot fake full success.
        patchCommittedAuditSummary(await getAuditDb(), intentId, (summary) =>
          markCutoffRecoveryRequiredInSummary(summary)
        );
        writeStatus = "recovery_required";
        recoveryRequired = true;
      } else {
        const database = await getAuditDb();
        patchCommittedAuditSummary(database, intentId, (summary) =>
          markDownstreamDrainedInSummary(summary)
        );
        // Spec §3 Step 4: only durable-mark release after the remote release is confirmed.
        // A failed or missing releaseCommitted must not claim awlNarrowingGuardReleased.
        let remoteReleased = false;
        if (typeof sync.releaseCommitted === "function") {
          try {
            await sync.releaseCommitted(activeNarrowingGuard, intentId);
            remoteReleased = true;
          } catch {
            console.warn("[access-guard] committed operation needs remote guard reconciliation after cutoff");
          }
        } else {
          console.warn("[access-guard] committed drain lacks releaseCommitted; keeping remote guard");
        }
        if (remoteReleased) {
          patchCommittedAuditSummary(await getAuditDb(), intentId, (summary) =>
            markNarrowingGuardReleasedInSummary(summary)
          );
          if (writerPermitStillValid(writerPermit)) {
            releasePersistedNarrowingGuard();
          }
        } else {
          writeStatus = "recovery_required";
          recoveryRequired = true;
        }
      }
    }
  } else {
    if (activeNarrowingGuard) {
      closeRequestsCoveredByGuard(activeNarrowingGuard);
    } else if (narrowingAnalysis.scope) {
      await narrowAuthorization(narrowingAnalysis.scope);
    }
    if (writerPermitStillValid(writerPermit)) {
      releasePersistedNarrowingGuard();
    }
  }

  await options.onCommitted?.(previousRaw);

  return {
    status: writeStatus,
    written: true,
    runtimeAck,
    recoveryRequired,
    auditId: intentId,
    policyVersion: committedStatus?.policyVersion ?? "",
    policyRuntimeAck: runtimeAck,
    candidateDigest: expectedDigest,
    effectiveDigest: committedStatus?.accessConfigDigest,
    recoveryMarker: undefined,
    terminalAudit: "persisted"
  };
}

/**
 * Spec §14.3.2 — the three terminal states as an API result.
 *
 * The three states must never be mixed:
 *
 * | state              | HTTP | `ok`    | `written` | `runtimeAck` | `recoveryRequired` |
 * |--------------------|------|---------|-----------|--------------|--------------------|
 * | `committed`        | 200  | `true`  | `true`    | `true`       | `false`            |
 * | `rolled_back`      | 500  | `false` | `false`   | `false`      | `false`            |
 * | `recovery_required`| 503  | `false` | `false`   | `false`      | `true`             |
 *
 * `written` only means 「the candidate has been confirmed as the CURRENT
 * effective configuration」. It does NOT mean that nothing was ever written:
 * whether a partial write happened is disclosed by `attemptedWrite` and the
 * actual digest that is in effect.
 */
export const ACCESS_GUARD_SYNC_UNAVAILABLE = "ACCESS_GUARD_SYNC_UNAVAILABLE";

/**
 * Persist the exact pre-write abort after the sole writer fenced the operation
 * and verified the previous access document. Never infer an abort from an
 * absent row or rewrite another terminal outcome.
 */
export function recordGuardSyncAbort(
  database: Database.Database,
  auditId: number,
  guard: NarrowingGuard
): boolean {
  return database.transaction(() => {
    const row = database.prepare(
      "SELECT write_status, new_summary FROM config_change_log WHERE id = ? AND file_path = ?"
    ).get(auditId, ACCESS_YAML_REL) as {
      write_status: ConfigAuditWriteStatus;
      new_summary: string | null;
    } | undefined;
    if (row?.write_status !== "pending" || !row.new_summary) return false;

    let summary: unknown;
    try {
      summary = JSON.parse(row.new_summary);
    } catch {
      return false;
    }
    const durableGuard = parseNarrowingGuardFromSummary(summary);
    if (!durableGuard || stableJson(durableGuard) !== stableJson(guard)) return false;

    updateConfigChangeRow(database, {
      id: auditId,
      writeStatus: "rolled_back",
      errorReason: ACCESS_GUARD_SYNC_UNAVAILABLE,
      newSummary: markNarrowingGuardReleasedInSummary(mergeRacsTerminalIntoAuditNewSummary(summary, {
        runtimeAck: false, effectiveDigest: guard.versionRef, writeStatus: "rolled_back"
      }))
    });
    return true;
  }).immediate();
}

export function accessWriteStatusHttpCode(status: AccessWriteStatus): number {
  switch (status) {
    case "committed":
      return 200;
    case "rolled_back":
      return 500;
    case "guard_sync_unavailable":
    case "recovery_required":
      return 503;
  }
}

export function accessWriteStatusErrorCode(
  status: AccessWriteStatus
): string | undefined {
  switch (status) {
    case "committed":
      return undefined;
    case "rolled_back":
      return "ROW_POLICY_SAVE_ROLLED_BACK";
    case "guard_sync_unavailable":
      return ACCESS_GUARD_SYNC_UNAVAILABLE;
    case "recovery_required":
      return "ACCESS_RECOVERY_REQUIRED";
  }
}

/** Read durable guards without mutating this process's in-memory registry. */
export function collectPersistedNarrowingGuards(
  database: Pick<Database.Database, "prepare">,
  options: { requireProof?: boolean } = {}
): NarrowingGuard[] {
  const rows = database
    .prepare(
      `SELECT new_summary
         FROM config_change_log
        WHERE file_path = ?
          AND write_status IN ('pending', 'committed')
        ORDER BY id DESC`
    )
    .all(ACCESS_YAML_REL) as Array<{ new_summary: string | null }>;
  const collected: NarrowingGuard[] = [];
  for (const row of rows) {
    if (row.new_summary === null) continue;
    let summary: unknown;
    try {
      summary = JSON.parse(row.new_summary);
    } catch {
      if (options.requireProof) throw new Error("malformed_access_audit_summary");
      continue;
    }
    const guard = parseNarrowingGuardFromSummary(summary);
    if (guard) {
      collected.push(guard);
    } else if (
      options.requireProof && summary && typeof summary === "object" && !Array.isArray(summary) &&
      Object.hasOwn(summary, AWL_GUARD_SUMMARY_KEY) &&
      (summary as Record<string, unknown>)[AWL_GUARD_RELEASED_KEY] !== true
    ) {
      throw new Error("malformed_persisted_narrowing_guard");
    }
  }
  return collected;
}

/** REQ-0143 — restore in-memory narrowing guards before MCP admission opens. */
export async function rebuildNarrowingGuardsFromAudit(): Promise<number> {
  const database = await getAuditDb();
  const guards = collectPersistedNarrowingGuards(database);
  for (const guard of guards) {
    putNarrowingGuard(guard);
  }
  return guards.length;
}

export function accessWriteStatusMessage(status: AccessWriteStatus): string {
  switch (status) {
    case "committed":
      return "保存成功：新配置已生效。";
    case "rolled_back":
      return "保存未生效：新变更已回滚，旧配置与旧策略已核验恢复。";
    case "guard_sync_unavailable":
      return "访问控制保护暂不可用，本次配置未提交。请核对操作回执后重试。";
    case "recovery_required":
      return "保存中断：受影响读取与后续写入已阻断，需要人工核验恢复。";
  }
}

/**
 * Build the API envelope for an access-configuration write.
 *
 * The UI must not derive success from the HTTP status alone, from
 * `runtimeAck` alone, or from the local draft state: only `committed` is a
 * success.
 */
export async function respondRacsIdempotencyReplay(
  auditId: number,
  extra: Record<string, unknown> = {}
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const database = await getAuditDb();
  const row = database
    .prepare(
      `SELECT write_status, new_summary, error_reason
         FROM config_change_log
        WHERE id = ?`
    )
    .get(auditId) as
    | { write_status: ConfigAuditWriteStatus; new_summary: string | null; error_reason: string | null }
    | undefined;
  if (!row) {
    return {
      statusCode: 409,
      body: { ok: false, error: { code: "RACS_REPLAY_RECORD_MISSING", message: "幂等记录不存在。" } }
    };
  }
  let parsedSummary: unknown = null;
  if (row.new_summary) {
    try {
      parsedSummary = JSON.parse(row.new_summary) as unknown;
    } catch {
      parsedSummary = null;
    }
  }
  const receipt = parseRacsReceiptFromSummary(parsedSummary);
  const terminal = receipt?.terminal;
  if (row.write_status === "pending") {
    return {
      statusCode: 409,
      body: {
        ok: false,
        error: {
          code: "RACS_OPERATION_IN_PROGRESS",
          message: "同 operationId 的保存仍在进行，请稍后只读核对结果。"
        },
        data: { ...extra, auditId, racsReplay: true, status: "pending" }
      }
    };
  }
  let accessResult: AccessConfigWriteResult;
  const summaryRecord =
    parsedSummary && typeof parsedSummary === "object" && !Array.isArray(parsedSummary)
      ? (parsedSummary as Record<string, unknown>)
      : null;
  const cutoffRecoveryRequired = summaryRecord?.[AWL_CUTOFF_RECOVERY_REQUIRED_KEY] === true;
  if (row.write_status === "committed" && terminal?.writeStatus === "committed" && cutoffRecoveryRequired) {
    // Spec §3 Step 4 cutoff-fail: persisted + runtimeAck may both be true, but not settled success.
    accessResult = {
      status: "recovery_required",
      written: true,
      runtimeAck: terminal.runtimeAck === true,
      recoveryRequired: true,
      auditId,
      policyVersion: "",
      policyRuntimeAck: terminal.runtimeAck === true,
      candidateDigest: receipt?.candidateConfigDigest,
      effectiveDigest: terminal.effectiveDigest,
      terminalAudit: "persisted"
    };
  } else if (row.write_status === "committed" && terminal?.writeStatus === "committed" && terminal.runtimeAck) {
    accessResult = {
      status: "committed",
      written: true,
      runtimeAck: true,
      recoveryRequired: false,
      auditId,
      policyVersion: "",
      policyRuntimeAck: true,
      candidateDigest: receipt?.candidateConfigDigest,
      effectiveDigest: terminal.effectiveDigest
    };
  } else if (row.write_status === "committed" && terminal?.writeStatus === "committed") {
    // Spec §3: persisted=true, runtimeAck=false — return the durable receipt for poll / MCP replay.
    accessResult = {
      status: "committed",
      written: true,
      runtimeAck: false,
      recoveryRequired: false,
      auditId,
      policyVersion: "",
      policyRuntimeAck: false,
      candidateDigest: receipt?.candidateConfigDigest,
      effectiveDigest: terminal.effectiveDigest,
      terminalAudit: "persisted"
    };
  } else if (row.write_status === "rolled_back") {
    const guardAbort = row.error_reason === ACCESS_GUARD_SYNC_UNAVAILABLE &&
      parsedSummary && typeof parsedSummary === "object" &&
      (parsedSummary as Record<string, unknown>)[AWL_GUARD_RELEASED_KEY] === true;
    accessResult = {
      status: guardAbort ? "guard_sync_unavailable" : "rolled_back",
      written: false,
      runtimeAck: false,
      recoveryRequired: false,
      auditId,
      policyVersion: "",
      policyRuntimeAck: false,
      candidateDigest: receipt?.candidateConfigDigest,
      effectiveDigest: terminal?.effectiveDigest,
      failureReason: row.error_reason ?? undefined,
      rolledBack: true,
      terminalAudit: terminal?.writeStatus === "rolled_back" ? "rolled_back" : "unconfirmed"
    };
  } else if (row.write_status === "failed") {
    accessResult = {
      status: "rolled_back",
      written: false,
      runtimeAck: false,
      recoveryRequired: false,
      auditId,
      policyVersion: "",
      policyRuntimeAck: false,
      candidateDigest: receipt?.candidateConfigDigest,
      failureReason: row.error_reason ?? undefined,
      terminalAudit: "unconfirmed"
    };
  } else {
    return {
      statusCode: 409,
      body: {
        ok: false,
        error: {
          code: "RACS_REPLAY_OUTCOME_UNKNOWN",
          message: "同 operationId 的终态证据不完整，请只读核对保存结果。"
        },
        data: { ...extra, auditId, racsReplay: true, writeStatus: row.write_status }
      }
    };
  }
  return accessWriteResponseBody(accessResult, { ...extra, auditId, racsReplay: true });
}

export function accessWriteResponseBody(
  result: AccessConfigWriteResult,
  extra: Record<string, unknown> = {}
): { statusCode: number; body: Record<string, unknown> } {
  const errorCode = accessWriteStatusErrorCode(result.status);
  const base = {
    status: result.status,
    written: result.written,
    // Spec §3 cutoff-fail recovery keeps authority committed (persisted:true) with runtimeAck.
    persisted: result.written === true &&
      (result.status === "committed" || result.status === "recovery_required"),
    runtimeAck: result.runtimeAck,
    recoveryRequired: result.recoveryRequired,
    ...extra
  };
  if (!errorCode) {
    return { statusCode: 200, body: { ok: true, data: base } };
  }
  return {
    statusCode: accessWriteStatusHttpCode(result.status),
    body: {
      ok: false,
      written: result.written,
      runtimeAck: result.runtimeAck,
      recoveryRequired: result.recoveryRequired,
      error: {
        code: errorCode,
        message: accessWriteStatusMessage(result.status),
        detail: {
          status: result.status,
          auditId: result.auditId,
          candidateDigest: result.candidateDigest,
          effectiveDigest: result.effectiveDigest,
          failureReason: result.failureReason,
          recoveryFailureReason: result.recoveryFailureReason,
          recoveryMarker: result.recoveryMarker ?? "unconfirmed",
          terminalAudit: result.terminalAudit ?? "unconfirmed"
        }
      },
      data: base
    }
  };
}

export type { BaseObjectVersion, AccessObjectKind, GovernanceEffectFacts } from "./access-object-version.js";
export {
  ACCESS_OBJECT_VERSION_VOCABULARY,
  ABSENT_OBJECT_MARKER,
  baseObjectVersionForAbsence,
  baseObjectVersionsEqual,
  canonicalizeAgentWritable,
  canonicalizeRoleWritable,
  canonicalizeWritableValue,
  collectAgentPreviewDependencies,
  collectRolePreviewDependencies,
  computeAgentBaseObjectVersion,
  computeAgentObjectDigest,
  computeCandidateConfigDigest,
  computePreviewDependenciesDigest,
  computePreviewEffectDigest,
  computeRoleBaseObjectVersion,
  computeRoleObjectDigest,
  digestNormalizedPatch,
  serializeBaseObjectVersion,
  unrelatedRoleChangeDoesNotAlterAgentDependencies
} from "./access-object-version.js";

export {
  MIXED_VERSION_PROTOCOL_CODE,
  PREVIEW_INPUT_CHANGED_CODE,
  assertAgentObjectBaseline,
  assertPreviewTokenMatches,
  assertRoleCreateAbsenceBaseline,
  assertRoleObjectBaseline,
  attachRacsReceiptToNewSummary,
  buildRolesAgentRacsReceipt,
  computeRoleAgentPreviewBinding,
  evaluateRolesAgentRacsIdempotencyClaim,
  governanceFactsFromGate,
  mapConcurrentEditError,
  mapRacsIdempotencyRejectToHttp,
  mergeConfigWithAgent,
  mergeConfigWithRole,
  readAgentBaseObjectVersion,
  readRoleBaseObjectVersion,
  resolveAccessWriteVersionMode,
  resolveCompileInputsDigest,
  resolveRolesAgentRacsOperation,
  type AccessWriteProtocolFields,
  type AccessWriteVersionMode,
  type RolesAgentRacsOperationResolution
} from "./access-roles-agent-concurrent-edit.js";

export function makeDiff(oldYaml: string, newYaml: string): string {
  const oldLines = oldYaml.split("\n");
  const newLines = newYaml.split("\n");
  const lines: string[] = [];
  const maxLen = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < maxLen; i += 1) {
    const o = oldLines[i];
    const n = newLines[i];
    if (o === undefined) {
      lines.push(`+${n}`);
    } else if (n === undefined) {
      lines.push(`-${o}`);
    } else if (o !== n) {
      lines.push(`-${o}`);
      lines.push(`+${n}`);
    } else {
      lines.push(` ${o}`);
    }
  }
  return lines.join("\n");
}
