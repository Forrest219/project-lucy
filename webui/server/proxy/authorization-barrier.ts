import { noteResponseDenial } from "../security/response-commit.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { ClientRequest, ServerResponse } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { parse } from "yaml";
import {
  activeNarrowingGuards,
  admissionAgainstGuard,
  GUARD_SCHEMA_VERSION,
  POLICY_SCOPE_UNVERIFIED,
  type AuthorizationRef,
  type NarrowingGuard
} from "../runtime/authorization-write-liveness.js";
import {
  buildAdminPermissionContext,
  canonicalSourceKeyDisplay,
  resolveEffectivePermissionsBatchForAdmin,
  type EffectiveCapability,
  type EffectivePermissions,
  type SourceMapState
} from "./acl.js";
import { invalidateAccessConfigCache, type Identity } from "./identity.js";
import { stringifyInquiryResponse } from "./inquiry-feedback.js";
import { clearUpstreamSessionsMatching } from "./upstream-session.js";
import { lookupFinalRows } from "./agent-constraints.js";
import { yieldToEventLoop } from "../admin/yield-slices.js";

/**
 * T04-3 / Spec §3.3 — revocation send barrier.
 *
 * A narrowing operation (Token revoke, Agent disable / delete / permission
 * edit, Role edit) is persisted and committed by its admin writer first, then
 * calls `narrowAuthorization`, which in order:
 *   1. commits a new authorization version for the affected subjects;
 *   2. cancels their in-flight requests and streams (and aborts the upstream
 *      calls made on their behalf);
 *   3. clears the caches that could replay older authority (held upstream
 *      sessions, the access-config cache);
 * and only then resolves, so the admin response is the success the caller sees.
 *
 * Every request is stamped with the version sequence read *before* admission.
 * The response is wrapped so each content send point (`writeHead` / `write` /
 * `end`, which covers every SSE chunk) re-checks that stamp; a request
 * admitted under an older version is answered with an access-denied error or,
 * once headers are out, has its stream cut. Bytes already on the wire or in a
 * network buffer cannot be recalled — this barrier only stops new writes.
 *
 * Scope: version state is per process. Multi-replica propagation is out of scope.
 */

/** Detail string clients and audit see when the barrier refuses to send. */
export const AUTHORIZATION_REVOKED_DETAIL = "authorization_revoked";

export type NarrowingScope =
  | { kind: "all" }
  | { kind: "subjects"; agentIds: string[]; tokenHashes: string[] };

/** What the barrier needs to know about the caller of a request. */
export type BarrierSubject = { userId: string; tokenHashPrefix: string };

export interface BarrierHandle {
  readonly agentId: string;
  readonly tokenHash: string;
  /** False once a narrowing covering this request was committed (or it was cancelled). */
  isCurrent(): boolean;
  /** Bind a checked authorization tuple for REQ-0143 narrowing guards. */
  setAuthorizationRef(ref: AuthorizationRef): void;
  setAuthorizationRefs(refs: AuthorizationRef[]): void;
  /**
   * REQ-0171 §3 双阶段回执合同：声明本请求的响应是控制面写通道已校验的终态
   * 回执（已登记写工具的 typed envelope，不含任何查询／目录字节）。仅豁免
   * 「语义目录守卫（catalogSourceKeys）把没有具体元组的在途请求判为
   * unverified」这一条误切——主体／Token／全局收窄与显式元组判定（含 ops
   * 工具元组被吊销本身）全部保留生效。一旦绑定过具体（非通配）授权元组，
   * 本声明立即失效，目录围栏对携带数据面语义的响应保持全力。
   */
  markControlPlaneReceipt(): void;
  /** Best-effort admission at send time: legacy stamp, revoke, or unverified scope. */
  sendAdmission(): "allow" | "revoke" | "unverified";
  /** Register an upstream call so a narrowing can abort it. */
  trackUpstream(upstream: ClientRequest): void;
  release(): void;
}

export class AuthorizationRevokedError extends Error {
  constructor() {
    super(AUTHORIZATION_REVOKED_DETAIL);
    this.name = "AuthorizationRevokedError";
  }
}

// ---------------------------------------------------------------- version state

let sequence = 0;
let allNarrowedAt = 0;
const agentNarrowedAt = new Map<string, number>();
const tokenNarrowedAt = new Map<string, number>();
const inflight = new Set<GuardedRequest>();
const pendingAdmissions = new Set<AdmissionStamp>();

type AdmissionStamp = { sequence: number; retiredGuards: NarrowingGuard[]; release: () => void };

/** Read this *before* admission; pass it to `beginGuardedRequest`. */
export function currentAuthorizationSequence(): number {
  return sequence;
}

/** Keep narrowly scoped retirements while a request is still resolving identity. */
export function beginAuthorizationAdmission(): AdmissionStamp {
  const stamp: AdmissionStamp = {
    sequence,
    retiredGuards: [],
    release: () => { pendingAdmissions.delete(stamp); }
  };
  pendingAdmissions.add(stamp);
  return stamp;
}

/** Call only when the newer policy and downstream cutoff have both been proved. */
export function fenceCommittedGuard(guard: NarrowingGuard): void {
  for (const stamp of pendingAdmissions) stamp.retiredGuards.push(guard);
  for (const request of inflight) request.fence(guard);
}

function narrowedAfter(agentId: string, tokenHash: string, stamp: number): boolean {
  return allNarrowedAt > stamp
    || (agentNarrowedAt.get(agentId) ?? 0) > stamp
    || (tokenNarrowedAt.get(tokenHash) ?? 0) > stamp;
}

/** Number of requests / streams currently guarded; narrowed to an Agent when given. */
export function inflightRequestCount(filter: { agentId?: string } = {}): number {
  let count = 0;
  for (const request of inflight) {
    if (filter.agentId === undefined || request.agentId === filter.agentId) count += 1;
  }
  return count;
}

// ---------------------------------------------------------------- guarded request

/**
 * REQ-0259 —— 撤权拒绝体。
 *
 * 数字码（-32003）、`id`（null）与既有 `authorization_revoked` 机器码保持不变；
 * 人类可见文本换成固定中文（原因／影响／下一步），反馈进 `error.data.feedback`。
 */
function deniedBody(): string {
  return stringifyInquiryResponse(
    {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32003,
        message: `Access denied: ${AUTHORIZATION_REVOKED_DETAIL}`,
        data: { reason: AUTHORIZATION_REVOKED_DETAIL }
      }
    },
    { origin: "local", reason: AUTHORIZATION_REVOKED_DETAIL, category: "authorization" }
  );
}

/**
 * REQ-0259 —— 策略范围未核验拒绝体。
 *
 * `policy_scope_unverified` 是**配置核验未完成**，不是“用户无权”：按 `availability`
 * 归类。
 * 既有的 `data`（`reason` / `retryable`）原样保留，数字码与 `id` 不变。
 *
 * 上下文里的 `retryable` **派生自 `POLICY_SCOPE_UNVERIFIED`**（即 `true`），
 * 不覆盖既有合同：策略范围未核验是**暂时**状态，同一请求在策略就绪后可重试，
 * 因此既不变成“必须找人”的硬性闸门，也不变成永久权限拒绝。
 */
export function policyScopeUnverifiedBody(requestId: string | number | null = null): string {
  return stringifyInquiryResponse(
    {
      jsonrpc: "2.0",
      id: requestId,
      error: {
        code: -32003,
        message: "Access denied: policy_scope_unverified",
        data: { ...POLICY_SCOPE_UNVERIFIED }
      }
    },
    {
      origin: "local",
      reason: "policy_scope_unverified",
      category: "availability",
      retryable: POLICY_SCOPE_UNVERIFIED.retryable
    }
  );
}

type SendMethods = {
  writeHead: (...args: unknown[]) => unknown;
  write: (...args: unknown[]) => boolean;
  end: (...args: unknown[]) => unknown;
};

class GuardedRequest implements BarrierHandle {
  private cancelled = false;
  private authorizationRefs: AuthorizationRef[] = [];
  private controlPlaneReceipt = false;
  private readonly upstreams = new Set<ClientRequest>();
  private readonly send: SendMethods;

  constructor(
    readonly agentId: string,
    readonly tokenHash: string,
    private readonly stamp: number,
    private readonly res: ServerResponse,
    private readonly retiredGuards: NarrowingGuard[],
    private readonly checksCatalogScope: boolean
  ) {
    const target = res as unknown as SendMethods;
    this.send = {
      writeHead: target.writeHead.bind(res),
      write: target.write.bind(res),
      end: target.end.bind(res)
    };
    target.writeHead = (...args: unknown[]) => {
      const admission = this.sendAdmission();
      if (admission === "allow") return this.send.writeHead(...args);
      this.blockSend(admission);
      return res;
    };
    target.write = (...args: unknown[]) => {
      const admission = this.sendAdmission();
      if (admission === "allow") return this.send.write(...args);
      this.blockSend(admission);
      return false;
    };
    target.end = (...args: unknown[]) => {
      const admission = this.sendAdmission();
      if (admission === "allow") return this.send.end(...args);
      this.blockSend(admission);
      return res;
    };
  }

  setAuthorizationRef(ref: AuthorizationRef): void {
    this.setAuthorizationRefs([ref]);
  }

  setAuthorizationRefs(refs: AuthorizationRef[]): void {
    this.authorizationRefs = refs;
  }

  markControlPlaneReceipt(): void {
    this.controlPlaneReceipt = true;
  }

  isCurrent(): boolean {
    return !this.cancelled && !narrowedAfter(this.agentId, this.tokenHash, this.stamp);
  }

  sendAdmission(): "allow" | "revoke" | "unverified" {
    if (this.cancelled || narrowedAfter(this.agentId, this.tokenHash, this.stamp)) return "revoke";
    let unverified = false;
    for (const guard of activeNarrowingGuards()) {
      const against = this.admissionFor(guard);
      if (against === "revoke") return against;
      if (against === "unverified") unverified = true;
    }
    for (const guard of this.retiredGuards) {
      const against = this.admissionFor(guard);
      if (against === "revoke") return against;
      if (against === "unverified") unverified = true;
    }
    return unverified ? "unverified" : "allow";
  }

  fence(guard: NarrowingGuard): void {
    // Keep scope available until request completion, including when it has not
    // reached the point where it binds its checked authorization tuple yet.
    this.retiredGuards.push(guard);
  }

  admissionFor(guard: NarrowingGuard): "allow" | "revoke" | "unverified" {
    const against = admissionAgainstGuard(guard, this.agentId, this.tokenHash, this.authorizationRefs, this.checksCatalogScope);
    if (against !== "unverified" || !this.controlPlaneReceipt ||
      this.authorizationRefs.some((ref) => ref.sourceKey !== "*")) {
      return against;
    }
    // 终态控制面回执仅屏蔽目录范围（catalogSourceKeys）对通配／无元组请求的
    // 未验判定；主体／Token／全局收窄与逐主体受影响元组（含 ops 工具本身被
    // 吊销）按 `checksCatalogScope = false` 的评估继续全部生效。
    return admissionAgainstGuard(guard, this.agentId, this.tokenHash, this.authorizationRefs, false) === "allow"
      ? "allow"
      : "unverified";
  }

  trackUpstream(upstream: ClientRequest): void {
    if (!this.isCurrent()) {
      upstream.destroy(new AuthorizationRevokedError());
      return;
    }
    this.upstreams.add(upstream);
    upstream.once("close", () => this.upstreams.delete(upstream));
  }

  /** Close the client side synchronously. Upstream cleanup cannot delay the cutoff. */
  cancel(admission: "revoke" | "unverified" = "revoke"): void {
    this.cancelled = true;
    const upstreams = [...this.upstreams];
    this.upstreams.clear();
    try {
      this.blockSend(admission);
      if (this.downstreamCut()) this.release();
    } finally {
      if (upstreams.length > 0) setImmediate(() => {
        for (const upstream of upstreams) {
          if (upstream.destroyed) continue;
          const timeout = setTimeout(() => {
            console.warn("[mcp-guard] upstream cancellation transport remained open for 5000ms");
          }, 5_000);
          timeout.unref();
          upstream.once("close", () => clearTimeout(timeout));
          upstream.destroy(new AuthorizationRevokedError());
        }
      });
    }
  }

  downstreamCut(): boolean {
    return this.res.destroyed || this.res.writableEnded;
  }

  release(): void {
    inflight.delete(this);
  }

  private blockSend(admission: "revoke" | "unverified"): void {
    if (admission === "unverified") this.denyUnverified();
    else this.deny();
  }

  /** Error response before any byte went out; otherwise cut the stream. */
  private deny(): void {
    const { res } = this;
    if (res.writableEnded || res.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const body = deniedBody();
    noteResponseDenial(res, AUTHORIZATION_REVOKED_DETAIL, Buffer.byteLength(body));
    this.send.writeHead(403, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    this.send.end(body);
  }

  private denyUnverified(): void {
    const { res } = this;
    if (res.writableEnded || res.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const body = policyScopeUnverifiedBody(null);
    noteResponseDenial(res, "policy_scope_unverified", Buffer.byteLength(body));
    this.send.writeHead(403, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    this.send.end(body);
  }
}

/**
 * Register a request with the barrier and guard its response's send points.
 * `stamp` must have been read via `currentAuthorizationSequence()` before the
 * identity it belongs to was resolved.
 */
export function beginGuardedRequest(subject: BarrierSubject, res: ServerResponse, stamp: number | AdmissionStamp,
  options: { checksCatalogScope?: boolean } = {}): BarrierHandle {
  const request = new GuardedRequest(subject.userId, subject.tokenHashPrefix,
    typeof stamp === "number" ? stamp : stamp.sequence, res,
    typeof stamp === "number" ? [] : stamp.retiredGuards, options.checksCatalogScope !== false);
  inflight.add(request);
  if (typeof stamp !== "number") stamp.release();
  const release = () => request.release();
  res.once("close", release);
  res.once("finish", release);
  return request;
}

// ---------------------------------------------------------------- request context

const requestContext = new AsyncLocalStorage<BarrierHandle>();

export function runWithBarrier<T>(handle: BarrierHandle, fn: () => T): T {
  return requestContext.run(handle, fn);
}

export function currentBarrierHandle(): BarrierHandle | undefined {
  return requestContext.getStore();
}

// ---------------------------------------------------------------- narrowing

function matches(request: GuardedRequest, scope: NarrowingScope): boolean {
  if (scope.kind === "all") return true;
  return scope.agentIds.includes(request.agentId) || scope.tokenHashes.includes(request.tokenHash);
}

export function closeRequestsCoveredByGuard(guard: NarrowingGuard): void {
  for (const request of [...inflight]) {
    const admission = request.admissionFor(guard);
    if (admission !== "allow") request.cancel(admission);
  }
}

/** A local cutoff receipt never waits for an upstream cancellation to complete. */
export async function awaitAffectedOldStreamsDrained(
  guard: NarrowingGuard,
  budgetMs = 2_000
): Promise<boolean> {
  const budget = Number.isFinite(budgetMs) ? Math.max(0, Math.min(2_000, budgetMs)) : 2_000;
  const deadline = performance.now() + budget;
  for (;;) {
    const pending = [...inflight].filter((request) =>
      !request.downstreamCut() && request.admissionFor(guard) !== "allow"
    );
    if (pending.length === 0) return true;
    for (const request of pending) {
      const admission = request.admissionFor(guard);
      if (admission === "allow") continue;
      try {
        request.cancel(admission);
      } catch {
        // Keep the request registered until the local cutoff is provable.
      }
    }
    if (pending.every((request) => request.downstreamCut())) return true;
    const remaining = deadline - performance.now();
    if (remaining <= 0) return false;
    await wait(Math.min(remaining, 20));
  }
}

/**
 * Commit a narrowing. Call only after the narrower authority is durably
 * persisted and compiled; resolves after in-flight work is cancelled and
 * caches are cleared. A failing step does not skip the remaining ones — the new
 * version stays committed — and is rethrown so the caller never reports success.
 */
export async function narrowAuthorization(scope: NarrowingScope): Promise<void> {
  const stamp = ++sequence;
  if (scope.kind === "all") {
    allNarrowedAt = stamp;
  } else {
    for (const agentId of scope.agentIds) agentNarrowedAt.set(agentId, stamp);
    for (const tokenHash of scope.tokenHashes) tokenNarrowedAt.set(tokenHash, stamp);
  }

  const failures: unknown[] = [];
  const step = (action: () => void): void => {
    try {
      action();
    } catch (error) {
      failures.push(error);
    }
  };
  for (const request of [...inflight]) {
    if (matches(request, scope)) step(() => request.cancel());
  }
  step(() => {
    clearUpstreamSessionsMatching(scope.kind === "all"
      ? { all: true }
      : { agentIds: scope.agentIds, tokenHashes: scope.tokenHashes });
  });
  step(() => invalidateAccessConfigCache());

  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "authorization_barrier_failed");
}

// ---------------------------------------------------------------- scope derivation

type TokenLike = { hash?: unknown; value?: unknown; expires_at?: unknown };
type UserLike = { id: string; tokens?: ReadonlyArray<TokenLike> };
export type AccessConfigLike = {
  users?: ReadonlyArray<UserLike>;
  roles?: unknown;
  defaults?: unknown;
  row_policy_templates?: unknown;
};

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** `Identity.tokenHashPrefix` form (`sha256:` + 12 hex) of a configured token, if derivable. */
export function tokenHashPrefixOf(token: TokenLike): string | null {
  const normalize = (hash: string): string => {
    const lower = hash.trim().toLowerCase();
    return (lower.startsWith("sha256:") ? lower : `sha256:${lower}`).slice(0, 19);
  };
  const raw = token.hash;
  if (typeof raw === "string" && raw.trim()) return normalize(raw);
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key.toLowerCase() === "sha256" && (typeof value === "string" || typeof value === "number")) {
        return normalize(String(value));
      }
    }
  }
  if (typeof token.value === "string" && token.value) {
    return `sha256:${createHash("sha256").update(token.value).digest("hex")}`.slice(0, 19);
  }
  return null;
}

/** Everything about an Agent that grants authority; display-only fields are excluded. */
function agentAuthority(user: UserLike): string {
  const { tokens: _tokens, name: _name, note: _note, ...rest } = user as UserLike & { name?: unknown; note?: unknown };
  return stable(rest);
}

function narrowedTokens(before: UserLike, after: UserLike): { tokenHashes: string[]; agentWide: boolean } {
  const nextByHash = new Map<string, TokenLike>();
  for (const token of after.tokens ?? []) {
    const prefix = tokenHashPrefixOf(token);
    if (prefix) nextByHash.set(prefix, token);
  }
  const tokenHashes: string[] = [];
  for (const token of before.tokens ?? []) {
    const prefix = tokenHashPrefixOf(token);
    if (!prefix) return { tokenHashes: [], agentWide: true };
    const kept = nextByHash.get(prefix);
    if (!kept || stable(kept.expires_at ?? null) !== stable(token.expires_at ?? null)) tokenHashes.push(prefix);
  }
  return { tokenHashes, agentWide: false };
}

import { revokedApiRefs } from "../modules/api-sources/branches.js";

type YamlRoleLike = {
  allow?: {
    tools?: string[];
    ops?: string[];
    api_sources?: unknown[];
    tableSelectors?: unknown[];
    connections?: string[];
    source_scope?: string;
  };
};

type UserWithRoles = UserLike & { role?: string; roles?: string[]; allow?: { tools?: string[]; tables?: string[] } };

function assignedRoleIds(user: UserWithRoles): string[] {
  const direct = Array.isArray(user.roles) ? user.roles : user.role ? [user.role] : [];
  return [...new Set(direct.filter((item): item is string => typeof item === "string" && item.trim().length > 0))].sort();
}

function usersBoundToRole(config: AccessConfigLike, roleId: string): string[] {
  const ids: string[] = [];
  for (const user of config.users ?? []) {
    if (assignedRoleIds(user as UserWithRoles).includes(roleId)) ids.push(user.id);
  }
  return ids;
}

/** True when every prior entry still appears in the next list (pure widening along this axis). */
function stringListSubset(prior: string[] | undefined, next: string[] | undefined): boolean {
  const nextSet = new Set((next ?? []).map((item) => stable(item)));
  for (const item of prior ?? []) {
    if (!nextSet.has(stable(item))) return false;
  }
  return true;
}

function roleYamlOnlyWidens(before: YamlRoleLike | undefined, after: YamlRoleLike | undefined): boolean {
  const beforeAllow = before?.allow;
  const afterAllow = after?.allow;
  if (!beforeAllow || !afterAllow) return false;
  if (stable(beforeAllow.api_sources) !== stable(afterAllow.api_sources)) return false;
  const { tools: beforeTools, ops: beforeOps, connections: beforeConnections, tableSelectors: beforeSelectors, ...beforeOther } = beforeAllow;
  const { tools: afterTools, ops: afterOps, connections: afterConnections, tableSelectors: afterSelectors, ...afterOther } = afterAllow;
  if (!stringListSubset(beforeTools, afterTools) || !stringListSubset(beforeOps, afterOps)
    || !stringListSubset(beforeConnections, afterConnections) || stable(beforeOther) !== stable(afterOther)) return false;
  const { allow: _beforeAllow, description: _beforeDescription, ...beforeRole } = before as YamlRoleLike & { description?: unknown };
  const { allow: _afterAllow, description: _afterDescription, ...afterRole } = after as YamlRoleLike & { description?: unknown };
  if (stable(beforeRole) !== stable(afterRole)) return false;
  const remaining = new Set((afterSelectors ?? []).map(stable));
  return (beforeSelectors ?? []).every((prior) => {
    if (remaining.has(stable(prior))) return true;
    if (!prior || typeof prior !== "object" || Array.isArray(prior)) return false;
    const { names, ...rest } = prior as { names?: string[]; row_access?: string };
    if (!Array.isArray(names) || (rest.row_access && rest.row_access !== "all")) return false;
    return (afterSelectors ?? []).some((next) => {
      if (!next || typeof next !== "object" || Array.isArray(next)) return false;
      const { names: nextNames, ...nextRest } = next as { names?: string[] };
      return Array.isArray(nextNames) && stable(rest) === stable(nextRest) && stringListSubset(names, nextNames);
    });
  });
}

function yamlListsTool(user: UserWithRoles, tool: string, config: AccessConfigLike): boolean {
  if (user.allow?.tools?.includes(tool)) return true;
  for (const roleId of assignedRoleIds(user)) {
    const role = (config.roles as Record<string, YamlRoleLike> | undefined)?.[roleId];
    if (role?.allow?.tools?.includes(tool)) return true;
  }
  return false;
}

function roleConfigSubjects(before: AccessConfigLike, after: AccessConfigLike): Set<string> {
  const affected = new Set<string>();
  const beforeRoles = (before.roles ?? {}) as Record<string, YamlRoleLike>;
  const afterRoles = (after.roles ?? {}) as Record<string, YamlRoleLike>;
  const sharedChanged = stable(before.defaults) !== stable(after.defaults)
    || stable(before.row_policy_templates) !== stable(after.row_policy_templates);
  for (const roleId of Object.keys(beforeRoles)) {
    if (!(roleId in afterRoles)) {
      for (const userId of usersBoundToRole(before, roleId)) affected.add(userId);
      continue;
    }
    if (!sharedChanged && (stable(beforeRoles[roleId]) === stable(afterRoles[roleId])
      || roleYamlOnlyWidens(beforeRoles[roleId], afterRoles[roleId]))) continue;
    for (const userId of new Set([...usersBoundToRole(before, roleId), ...usersBoundToRole(after, roleId)])) {
      affected.add(userId);
    }
  }
  const beforeDeny = new Set((before.defaults as { deny_tools?: string[] } | undefined)?.deny_tools ?? []);
  const afterDeny = new Set((after.defaults as { deny_tools?: string[] } | undefined)?.deny_tools ?? []);
  for (const tool of afterDeny) {
    if (beforeDeny.has(tool)) continue;
    for (const user of before.users ?? []) {
      if (yamlListsTool(user as UserWithRoles, tool, before)) affected.add(user.id);
    }
  }
  return affected;
}

function rowGrantRef(grant: EffectiveCapability["rowGrant"]): string {
  return grant.kind === "all" ? "all" : grant.digest;
}

export function authorizationRefFromCapability(
  subjectId: string, capability: EffectiveCapability, permissions?: EffectivePermissions
): AuthorizationRef {
  return {
    subjectId,
    tool: capability.tool,
    sourceKey: canonicalSourceKeyDisplay(capability),
    rowGrantRef: rowGrantRef(lookupFinalRows(
      permissions?.finalRowsBySource, capability.connectionId, capability.sourceName, capability.rowGrant
    ))
  };
}

function compareEffectivePermissions(
  subjectId: string,
  before: EffectivePermissions,
  after: EffectivePermissions,
  revokeRefs: AuthorizationRef[],
  unverifiedRefs: AuthorizationRef[]
): void {
  revokeRefs.push(...revokedApiRefs(subjectId, before.apiBranches, after.apiBranches));
  const afterByToolSource = new Map<string, EffectiveCapability>();
  for (const cap of after.capabilities) afterByToolSource.set(`${cap.tool}|${canonicalSourceKeyDisplay(cap)}`, cap);
  for (const cap of before.capabilities) {
    const ref = authorizationRefFromCapability(subjectId, cap, before);
    const key = `${cap.tool}|${canonicalSourceKeyDisplay(cap)}`;
    const next = afterByToolSource.get(key);
    if (!next) {
      revokeRefs.push(ref);
      continue;
    }
    const beforeGrant = lookupFinalRows(before.finalRowsBySource, cap.connectionId, cap.sourceName, cap.rowGrant);
    const afterGrant = lookupFinalRows(after.finalRowsBySource, next.connectionId, next.sourceName, next.rowGrant);
    if (beforeGrant.kind === "all" && afterGrant.kind === "scoped") {
      revokeRefs.push(ref);
      continue;
    }
    if (beforeGrant.kind === "scoped" && afterGrant.kind === "scoped" && beforeGrant.digest !== afterGrant.digest) {
      unverifiedRefs.push(ref);
    }
  }
}

export type AccessWriteNarrowingAnalysis = {
  scope: NarrowingScope | null;
  guard: Omit<NarrowingGuard, "operationId" | "writerGeneration" | "versionRef" | "policyRef"> | null;
};

export async function analyzeAccessWriteNarrowing(
  before: AccessConfigLike,
  after: AccessConfigLike,
  options: { sourceMap?: SourceMapState } = {}
): Promise<AccessWriteNarrowingAnalysis> {
  const scope = await narrowingScopeBetweenAsync(before, after);
  const candidateUsers = new Set<string>();
  if (scope?.kind === "subjects") {
    for (const agentId of scope.agentIds) candidateUsers.add(agentId);
  } else if (scope?.kind === "all") {
    for (const user of before.users ?? []) candidateUsers.add(user.id);
  }
  for (const userId of roleConfigSubjects(before, after)) candidateUsers.add(userId);
  const tokenHashes = scope?.kind === "subjects" ? scope.tokenHashes : [];
  if (candidateUsers.size === 0) {
    return { scope, guard: tokenHashes.length
      ? { schemaVersion: GUARD_SCHEMA_VERSION, effect: "revoke", affected: [], tokenHashes }
      : null };
  }

  // 复用调用方预热的 source map，避免 save 路径再付一次全量构建
  // （REQ-0260 缺陷 B：8,000 表冷盘约 2.2s）。
  const candidateContext = await buildAdminPermissionContext(
    after as never,
    options.sourceMap ? { sourceMap: options.sourceMap } : {}
  );
  const beforeContext = { ...candidateContext, config: before as never };

  const userIds = [...candidateUsers].sort();
  const [beforeResolved, afterResolved] = await Promise.all([
    resolveEffectivePermissionsBatchForAdmin(userIds, beforeContext),
    resolveEffectivePermissionsBatchForAdmin(userIds, candidateContext, { reusePreparedRoles: true })
  ]);
  const revokeRefs: AuthorizationRef[] = [];
  const unverifiedRefs: AuthorizationRef[] = [];
  const revokedSubjects: string[] = [];
  const unverifiedSubjects: string[] = [];
  const nextByUserId = new Map((after.users ?? []).map((user) => [user.id, user as UserLike & { enabled?: boolean }]));
  for (const userId of userIds) {
    const nextUser = nextByUserId.get(userId);
    if (!nextUser || nextUser.enabled === false) {
      revokedSubjects.push(userId);
      continue;
    }
    const prior = beforeResolved.get(userId);
    const next = afterResolved.get(userId);
    if (!prior?.ok || !next?.ok) {
      unverifiedSubjects.push(userId);
      continue;
    }
    compareEffectivePermissions(userId, prior.permissions, next.permissions, revokeRefs, unverifiedRefs);
    const beforeTools = new Set([...prior.permissions.tools, ...(prior.permissions.opsTools ?? [])]);
    for (const tool of beforeTools) {
      if (next.permissions.tools.includes(tool) || next.permissions.opsTools?.includes(tool)) continue;
      revokeRefs.push({ subjectId: userId, tool, sourceKey: "*", rowGrantRef: "all" });
    }
  }
  const affected = [...new Map([
    ...unverifiedRefs.map((ref) => ({ ...ref, effect: "unverified" as const })),
    ...revokeRefs.map((ref) => ({ ...ref, effect: "revoke" as const }))
  ].map((ref) => [JSON.stringify([ref.subjectId,ref.tool,ref.sourceKey,ref.rowGrantRef]), ref])).values()];
  if (affected.length === 0 && !revokedSubjects.length && !unverifiedSubjects.length && !tokenHashes.length) {
    return { scope: null, guard: null };
  }
  const effect = revokeRefs.length > 0 ? "revoke" as const : "unverified" as const;
  const narrowedSubjects = new Set<string>();
  const narrowedTokens = new Set<string>();
  for (const ref of affected) narrowedSubjects.add(ref.subjectId);
  if (scope?.kind === "subjects") {
    for (const agentId of scope.agentIds) narrowedSubjects.add(agentId);
    for (const tokenHash of scope.tokenHashes) narrowedTokens.add(tokenHash);
  }
  const narrowedScope: NarrowingScope | null =
    narrowedSubjects.size + narrowedTokens.size > 0
      ? { kind: "subjects", agentIds: [...narrowedSubjects].sort(), tokenHashes: [...narrowedTokens].sort() }
      : null;
  return {
    scope: narrowedScope,
    guard: {
      schemaVersion: GUARD_SCHEMA_VERSION,
      effect,
      affected,
      revokedSubjects,
      unverifiedSubjects,
      tokenHashes
    }
  };
}

export function buildNarrowingGuard(input: {
  operationId: string;
  writerGeneration: number;
  versionRef: string;
  policyRef: string;
  guard: NonNullable<AccessWriteNarrowingAnalysis["guard"]>;
}): NarrowingGuard {
  return {
    ...input.guard,
    operationId: input.operationId,
    writerGeneration: input.writerGeneration,
    versionRef: input.versionRef,
    policyRef: input.policyRef
  };
}

/**
 * Which subjects lose or may lose authority between two access configs, or null
 * when nothing was narrowed. Role edits map to subjects that reference the role;
 * pure widening and pure additions do not cancel unrelated in-flight work.
 */
async function roleConfigSubjectsAsync(before: AccessConfigLike, after: AccessConfigLike): Promise<Set<string>> {
  const affected = new Set<string>();
  const beforeRoles = (before.roles ?? {}) as Record<string, YamlRoleLike>;
  const afterRoles = (after.roles ?? {}) as Record<string, YamlRoleLike>;
  const sharedChanged = stable(before.defaults) !== stable(after.defaults)
    || stable(before.row_policy_templates) !== stable(after.row_policy_templates);
  let sliceStarted = performance.now();
  for (const roleId of Object.keys(beforeRoles)) {
    if (!(roleId in afterRoles)) {
      for (const userId of usersBoundToRole(before, roleId)) affected.add(userId);
    } else if (!sharedChanged && (stable(beforeRoles[roleId]) === stable(afterRoles[roleId])
      || roleYamlOnlyWidens(beforeRoles[roleId], afterRoles[roleId]))) {
      // unchanged or widened
    } else {
      for (const userId of new Set([...usersBoundToRole(before, roleId), ...usersBoundToRole(after, roleId)])) {
        affected.add(userId);
      }
    }
    if (performance.now() - sliceStarted >= 8) {
      await yieldToEventLoop();
      sliceStarted = performance.now();
    }
  }
  const beforeDeny = new Set((before.defaults as { deny_tools?: string[] } | undefined)?.deny_tools ?? []);
  const afterDeny = new Set((after.defaults as { deny_tools?: string[] } | undefined)?.deny_tools ?? []);
  for (const tool of afterDeny) {
    if (beforeDeny.has(tool)) continue;
    for (const user of before.users ?? []) {
      if (yamlListsTool(user as UserWithRoles, tool, before)) affected.add(user.id);
    }
  }
  return affected;
}

async function narrowingScopeBetweenAsync(before: AccessConfigLike, after: AccessConfigLike): Promise<NarrowingScope | null> {
  const nextUsers = new Map((after.users ?? []).map((user) => [user.id, user] as const));
  const agentIds = new Set<string>(await roleConfigSubjectsAsync(before, after));
  const tokenHashes = new Set<string>();
  for (const user of before.users ?? []) {
    const next = nextUsers.get(user.id);
    if (!next) {
      agentIds.add(user.id);
      continue;
    }
    if (agentAuthority(user) !== agentAuthority(next)) {
      agentIds.add(user.id);
      continue;
    }
    const tokens = narrowedTokens(user, next);
    if (tokens.agentWide) agentIds.add(user.id);
    for (const hash of tokens.tokenHashes) tokenHashes.add(hash);
  }
  if (agentIds.size === 0 && tokenHashes.size === 0) return null;
  return { kind: "subjects", agentIds: [...agentIds].sort(), tokenHashes: [...tokenHashes].sort() };
}

export function narrowingScopeBetween(before: AccessConfigLike, after: AccessConfigLike): NarrowingScope | null {
  const nextUsers = new Map((after.users ?? []).map((user) => [user.id, user] as const));
  const agentIds = new Set<string>(roleConfigSubjects(before, after));
  const tokenHashes = new Set<string>();
  for (const user of before.users ?? []) {
    const next = nextUsers.get(user.id);
    if (!next) {
      agentIds.add(user.id);
      continue;
    }
    if (agentAuthority(user) !== agentAuthority(next)) {
      agentIds.add(user.id);
      continue;
    }
    const tokens = narrowedTokens(user, next);
    if (tokens.agentWide) agentIds.add(user.id);
    for (const hash of tokens.tokenHashes) tokenHashes.add(hash);
  }
  if (agentIds.size === 0 && tokenHashes.size === 0) return null;
  return { kind: "subjects", agentIds: [...agentIds].sort(), tokenHashes: [...tokenHashes].sort() };
}

/**
 * Scope for an access.yaml write, from the file content it replaced. An
 * unreadable previous file cannot be diffed, so it narrows everyone.
 */
export function narrowingScopeForWrite(previousRaw: string | undefined, next: AccessConfigLike): NarrowingScope | null {
  if (previousRaw === undefined) return null;
  let previous: unknown;
  try {
    previous = parse(previousRaw);
  } catch {
    return { kind: "all" };
  }
  if (!previous || typeof previous !== "object") return { kind: "all" };
  return narrowingScopeBetween(previous as AccessConfigLike, next);
}

export const AWL_GUARD_SUMMARY_KEY = "awlNarrowingGuard";
export const AWL_GUARD_RELEASED_KEY = "awlNarrowingGuardReleased";
/** Durable Proxy activation proof for legacy YAML writes (REQ-0171 N-01). */
export const AWL_PROXY_POLICY_ACTIVATED_KEY = "awlProxyPolicyActivated";
export const AWL_PROXY_POLICY_REV_KEY = "awlProxyPolicyRev";
/** Durable downstream-cutoff proof; required before remote releaseCommitted. */
export const AWL_DOWNSTREAM_DRAINED_KEY = "awlDownstreamDrained";
/**
 * Durable cutoff-fail recovery proof (Spec §3 Step 4): authority stays committed /
 * runtimeAck may be true, but the remote guard must not be treated as fully settled.
 */
export const AWL_CUTOFF_RECOVERY_REQUIRED_KEY = "awlCutoffRecoveryRequired";

export function markNarrowingGuardReleasedInSummary(summary: unknown): Record<string, unknown> {
  const base = summary && typeof summary === "object" && !Array.isArray(summary)
    ? { ...(summary as Record<string, unknown>) }
    : {};
  base[AWL_GUARD_RELEASED_KEY] = true;
  return base;
}

export function markProxyPolicyActivatedInSummary(
  summary: unknown,
  policyRev: number
): Record<string, unknown> {
  const base = summary && typeof summary === "object" && !Array.isArray(summary)
    ? { ...(summary as Record<string, unknown>) }
    : {};
  base[AWL_PROXY_POLICY_ACTIVATED_KEY] = true;
  base[AWL_PROXY_POLICY_REV_KEY] = policyRev;
  return base;
}

export function markDownstreamDrainedInSummary(summary: unknown): Record<string, unknown> {
  const base = summary && typeof summary === "object" && !Array.isArray(summary)
    ? { ...(summary as Record<string, unknown>) }
    : {};
  base[AWL_DOWNSTREAM_DRAINED_KEY] = true;
  return base;
}

export function markCutoffRecoveryRequiredInSummary(summary: unknown): Record<string, unknown> {
  const base = summary && typeof summary === "object" && !Array.isArray(summary)
    ? { ...(summary as Record<string, unknown>) }
    : {};
  base[AWL_CUTOFF_RECOVERY_REQUIRED_KEY] = true;
  return base;
}

export function embedNarrowingGuardInSummary(summary: Record<string, unknown> | undefined, guard: NarrowingGuard): Record<string, unknown> {
  return { ...(summary ?? {}), [AWL_GUARD_SUMMARY_KEY]: guard };
}

export function bindMcpAuthorizationRefs(refs: AuthorizationRef[]): void {
  currentBarrierHandle()?.setAuthorizationRefs(refs);
}

function isGuardEffect(value: unknown): value is NarrowingGuard["effect"] {
  return value === "revoke" || value === "unverified";
}

function isStoredAuthorizationRef(value: unknown): value is AuthorizationRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Partial<AuthorizationRef>;
  return typeof ref.subjectId === "string" && ref.subjectId.length > 0 &&
    typeof ref.tool === "string" && ref.tool.length > 0 &&
    typeof ref.sourceKey === "string" && ref.sourceKey.length > 0 &&
    typeof ref.rowGrantRef === "string" &&
    (ref.effect === undefined || isGuardEffect(ref.effect));
}

function isOptionalStringArray(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.length > 0));
}

export function parseNarrowingGuardFromSummary(summary: unknown): NarrowingGuard | null {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return null;
  const record = summary as Record<string, unknown>;
  if (record[AWL_GUARD_RELEASED_KEY] === true) return null;
  const raw = record[AWL_GUARD_SUMMARY_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const guard = raw as Partial<NarrowingGuard>;
  if (
    guard.schemaVersion !== GUARD_SCHEMA_VERSION ||
    typeof guard.operationId !== "string" || guard.operationId.length === 0 ||
    typeof guard.writerGeneration !== "number" || !Number.isSafeInteger(guard.writerGeneration) || guard.writerGeneration < 0 ||
    typeof guard.versionRef !== "string" || typeof guard.policyRef !== "string" ||
    !isGuardEffect(guard.effect) || !Array.isArray(guard.affected) ||
    !guard.affected.every(isStoredAuthorizationRef) ||
    !isOptionalStringArray(guard.catalogSourceKeys) ||
    !isOptionalStringArray(guard.tokenHashes) ||
    !isOptionalStringArray(guard.revokedSubjects) ||
    !isOptionalStringArray(guard.unverifiedSubjects) ||
    (guard.allUnverified !== undefined && typeof guard.allUnverified !== "boolean")
  ) {
    return null;
  }
  return guard as NarrowingGuard;
}
