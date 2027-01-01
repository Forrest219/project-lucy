/**
 * REQ-0393 (A1, ADJ-036): Personal static HTML report hosting domain service.
 * Implements:
 * - Owner author provisioning + exclusive 1:1 author<->agent binding + 15m one-time activation
 * - Independent author password login & session cookie (never elevates to admin)
 * - In-memory pre-approval capture candidate (15m non-renewable, zero DB write before author consent)
 * - Race-safe author approval / cancel-during-claim / atomic 3-receipt capture commit
 * - Dry-run preview plan (15m) -> atomic draft apply -> publish -> explicit author confirm -> stop / delete
 * - Single-process in-flight stream revocation barrier + durable T0 revocation & cleanup queue
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { assertPasswordPolicy, hashPassword, verifyPassword } from "../auth/password.js";
import {
  APP_HOSTING_LIMITS,
  APP_TEMPLATE_CONFIG_VERSION,
  type ApprovedReportSummary,
  type AuthoritativeReportRecord,
  type ViewerLease
} from "./config.js";
import {
  DEMO_EAST_CANONICAL_TRIPLET,
  resolveAuthorizedReleaseManifest,
  validateCaptureTriplet,
  type CaptureTripletInput,
  type ValidatedReleaseManifest
} from "./calendar-validator.js";
import {
  buildApprovedSummaryText,
  renderStaticSnapshotHtml,
  validateStaticHtmlTemplate
} from "./template-sanitizer.js";
import type { AppHostingStore } from "./store.js";

export type ServiceError = {
  ok: false;
  status: number;
  code: string;
  message: string;
  detail?: Record<string, unknown>;
};

export type ServiceResult<T> = ({ ok: true } & T) | ServiceError;

export type InMemoryCandidate = {
  correlationId: string;
  authorUid: string;
  bindingId: string;
  bindingGeneration: number;
  agentId: string;
  roleId: string;
  intentDigest: string;
  sourceKey: string;
  region: string;
  purpose: "personal_hosting";
  currentPeriod: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  metrics: string[];
  createdAtMs: number;
  expiresAtMs: number;
};

export type AuthorSummaryView = {
  authorUid: string;
  username: string;
  displayName: string;
  status: "pending_activation" | "active" | "disabled";
  bindingId: string | null;
  agentId: string | null;
  roleId: string | null;
  bindingGeneration: number | null;
  bindingStatus: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AuthenticatedViewer = {
  authorUid: string;
  username: string;
  displayName: string;
  sessionId: string;
  sessionGeneration: number;
  sessionExpiresAt: string;
  bindingId: string | null;
  bindingGeneration: number | null;
  agentId: string | null;
  roleId: string | null;
};

type TrackedStream = {
  id: string;
  authorUid: string;
  reportId: string;
  sourceKey: string;
  epochAtAdmit: number;
  res: ServerResponse;
};

function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function generateSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const suffix = randomBytes(5).toString("hex");
  return `${base || "sales-report"}-${suffix}`;
}

export class AppHostingService {
  readonly store: AppHostingStore;
  private readonly memoryCandidates = new Map<string, InMemoryCandidate>();
  private readonly inflightStreams = new Map<string, TrackedStream>();
  private readonly revokedSources = new Set<string>();
  private readonly extraManifests = new Map<string, ValidatedReleaseManifest>();
  private activeBuilds = 0;
  private activeReads = 0;

  constructor(store: AppHostingStore) {
    this.store = store;
  }

  registerAuthorizedManifest(manifest: ValidatedReleaseManifest): void {
    this.extraManifests.set(`${manifest.sourceKey}::${manifest.region}`, manifest);
  }

  clearMemoryCandidates(): void {
    this.memoryCandidates.clear();
  }

  private pruneExpiredCandidates(nowMs = Date.now()): void {
    for (const [key, cand] of this.memoryCandidates.entries()) {
      if (cand.expiresAtMs <= nowMs) {
        this.memoryCandidates.delete(key);
      }
    }
  }

  private ensureNotRecoveryFrozen(): ServiceError | null {
    const meta = this.store.getInstanceMeta();
    if (meta.recoveryFrozen) {
      return {
        ok: false,
        status: 503,
        code: "RECOVERY_REHOST_REQUIRED",
        message: "托管实例已触发保守恢复隔离，旧快照已废弃；请确认恢复状态后按当前权限重新托管",
        detail: { reason: meta.recoveryReason }
      };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 1. Owner Author Provisioning & Exclusive 1:1 Binding (SC-03, SC-04)
  // ---------------------------------------------------------------------------

  listRoleAuthors(roleId: string): AuthorSummaryView[] {
    const rows = this.store.db
      .prepare(
        `SELECT a.author_uid, a.username, a.display_name, a.status, a.created_at, a.updated_at,
                b.binding_id, b.agent_id, b.role_id, b.binding_generation, b.status AS binding_status
         FROM app_authors a
         LEFT JOIN app_author_bindings b ON b.author_uid = a.author_uid AND b.status = 'active'
         WHERE b.role_id = ? OR EXISTS (
           SELECT 1 FROM app_author_bindings b2 WHERE b2.author_uid = a.author_uid AND b2.role_id = ?
         )
         ORDER BY a.created_at DESC`
      )
      .all(roleId, roleId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      authorUid: String(r.author_uid),
      username: String(r.username),
      displayName: String(r.display_name),
      status: r.status as AuthorSummaryView["status"],
      bindingId: r.binding_id ? String(r.binding_id) : null,
      agentId: r.agent_id ? String(r.agent_id) : null,
      roleId: r.role_id ? String(r.role_id) : null,
      bindingGeneration: r.binding_generation ? Number(r.binding_generation) : null,
      bindingStatus: r.binding_status ? String(r.binding_status) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }));
  }

  provisionAuthor(input: {
    ownerActor: string;
    username: string;
    displayName: string;
    agentId: string;
    roleId: string;
    operationId?: string;
  }): ServiceResult<{
    author: AuthorSummaryView;
    activationToken: string;
    activationExpiresAt: string;
  }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const username = input.username.trim();
    const displayName = input.displayName.trim() || username;
    const agentId = input.agentId.trim();
    const roleId = input.roleId.trim();
    if (!/^[a-zA-Z0-9._-]{2,64}$/.test(username)) {
      return { ok: false, status: 400, code: "AUTHOR_USERNAME_INVALID", message: "作者账号仅允许 2-64 位字母、数字、._-" };
    }
    if (!agentId || !roleId) {
      return { ok: false, status: 400, code: "BINDING_PARAMS_MISSING", message: "必须指定专属 Agent 与角色" };
    }

    const existingUser = this.store.db
      .prepare("SELECT author_uid FROM app_authors WHERE username = ?")
      .get(username);
    if (existingUser) {
      return { ok: false, status: 409, code: "AUTHOR_USERNAME_CONFLICT", message: "作者账号已存在，禁止自动接管或覆盖" };
    }

    const existingAgentBinding = this.store.db
      .prepare("SELECT binding_id FROM app_author_bindings WHERE agent_id = ? AND status = 'active'")
      .get(agentId);
    if (existingAgentBinding) {
      return { ok: false, status: 409, code: "AGENT_ALREADY_BOUND", message: "该 Agent 已绑定其他作者，禁止共享或自动解绑" };
    }

    const now = new Date().toISOString();
    const activationToken = `act_${randomBytes(24).toString("hex")}`;
    const activationTokenHash = sha256Hex(activationToken);
    const activationExpiresAt = new Date(Date.now() + APP_HOSTING_LIMITS.activationTtlMs).toISOString();
    const authorUid = randomUUID();
    const bindingId = randomUUID();
    const opId = input.operationId || `provision-${randomUUID()}`;

    const tx = this.store.db.transaction(() => {
      this.store.db
        .prepare(
          `INSERT INTO app_authors
            (author_uid, username, display_name, password_hash, status, session_generation,
             activation_token_hash, activation_expires_at, created_by_owner, created_at, updated_at)
           VALUES (?, ?, ?, NULL, 'pending_activation', 1, ?, ?, ?, ?, ?)`
        )
        .run(authorUid, username, displayName, activationTokenHash, activationExpiresAt, input.ownerActor, now, now);

      this.store.db
        .prepare(
          `INSERT INTO app_author_bindings
            (binding_id, author_uid, agent_id, role_id, binding_generation, status, created_at, revoked_at)
           VALUES (?, ?, ?, ?, 1, 'active', ?, NULL)`
        )
        .run(bindingId, authorUid, agentId, roleId, now);

      this.store.recordAudit({
        action: "author_provision",
        actorKind: "owner",
        actorRef: input.ownerActor,
        targetRef: authorUid,
        operationId: opId,
        outcome: "ok"
      });
    });
    tx();

    return {
      ok: true,
      author: {
        authorUid,
        username,
        displayName,
        status: "pending_activation",
        bindingId,
        agentId,
        roleId,
        bindingGeneration: 1,
        bindingStatus: "active",
        createdAt: now,
        updatedAt: now
      },
      activationToken,
      activationExpiresAt
    };
  }

  resetAuthorActivation(input: {
    ownerActor: string;
    authorUid: string;
    operationId?: string;
  }): ServiceResult<{ activationToken: string; activationExpiresAt: string }> {
    const existing = this.store.db
      .prepare("SELECT author_uid, status FROM app_authors WHERE author_uid = ?")
      .get(input.authorUid) as { author_uid: string; status: string } | undefined;
    if (!existing) {
      return { ok: false, status: 404, code: "AUTHOR_NOT_FOUND", message: "作者不存在" };
    }

    const now = new Date().toISOString();
    const activationToken = `act_${randomBytes(24).toString("hex")}`;
    const activationTokenHash = sha256Hex(activationToken);
    const activationExpiresAt = new Date(Date.now() + APP_HOSTING_LIMITS.activationTtlMs).toISOString();
    const opId = input.operationId || `reset-${randomUUID()}`;

    // Cut in-flight streams and invalidate all existing sessions before ack
    this.cutInflightStreams({ authorUid: input.authorUid });
    const tx = this.store.db.transaction(() => {
      this.store.bumpRevocationEpoch();
      this.store.db
        .prepare(
          `UPDATE app_authors
           SET status = 'pending_activation', password_hash = NULL,
               session_generation = session_generation + 1,
               activation_token_hash = ?, activation_expires_at = ?, updated_at = ?
           WHERE author_uid = ?`
        )
        .run(activationTokenHash, activationExpiresAt, now, input.authorUid);
      this.store.db
        .prepare("UPDATE app_author_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE author_uid = ?")
        .run(now, input.authorUid);
      this.store.recordAudit({
        action: "author_reset_activation",
        actorKind: "owner",
        actorRef: input.ownerActor,
        targetRef: input.authorUid,
        operationId: opId,
        outcome: "ok"
      });
    });
    tx();

    return { ok: true, activationToken, activationExpiresAt };
  }

  disableAuthor(input: {
    ownerActor: string;
    authorUid: string;
    operationId?: string;
  }): ServiceResult<{ disabledAt: string; stoppedReports: number }> {
    const existing = this.store.db
      .prepare("SELECT author_uid FROM app_authors WHERE author_uid = ?")
      .get(input.authorUid);
    if (!existing) {
      return { ok: false, status: 404, code: "AUTHOR_NOT_FOUND", message: "作者不存在" };
    }

    const now = new Date().toISOString();
    const deadline = new Date(Date.now() + APP_HOSTING_LIMITS.cleanupDeadlineMs).toISOString();
    const opId = input.operationId || `disable-${randomUUID()}`;

    // 1. Cut active streams first (install protection before committing)
    this.cutInflightStreams({ authorUid: input.authorUid });
    for (const [k, cand] of this.memoryCandidates.entries()) {
      if (cand.authorUid === input.authorUid) this.memoryCandidates.delete(k);
    }

    let stoppedReports = 0;
    const tx = this.store.db.transaction(() => {
      const epoch = this.store.bumpRevocationEpoch();
      this.store.db
        .prepare(
          `UPDATE app_authors
           SET status = 'disabled', session_generation = session_generation + 1,
               activation_token_hash = NULL, activation_expires_at = NULL, updated_at = ?
           WHERE author_uid = ?`
        )
        .run(now, input.authorUid);
      this.store.db
        .prepare(
          `UPDATE app_author_bindings
           SET status = 'revoked', binding_generation = binding_generation + 1, revoked_at = ?
           WHERE author_uid = ? AND status = 'active'`
        )
        .run(now, input.authorUid);
      this.store.db
        .prepare("UPDATE app_author_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE author_uid = ?")
        .run(now, input.authorUid);
      this.store.db
        .prepare(
          `UPDATE app_capture_intents SET status = 'cancelled', version = version + 1, updated_at = ?
           WHERE author_uid = ? AND status IN ('approved','reading')`
        )
        .run(now, input.authorUid);
      const res = this.store.db
        .prepare(
          `UPDATE app_reports
           SET status = 'stopped', version = version + 1, revocation_epoch = ?,
               stopped_at = COALESCE(stopped_at, ?), cleanup_deadline = COALESCE(cleanup_deadline, ?), updated_at = ?
           WHERE author_uid = ? AND status IN ('draft','pending','active')`
        )
        .run(epoch, now, deadline, now, input.authorUid);
      stoppedReports = res.changes;

      this.store.db
        .prepare(
          `INSERT INTO app_revocation_events (operation_id, scope_kind, target_id, effective_at_t0, cleanup_deadline, reason)
           VALUES (?, 'author', ?, ?, ?, 'owner_disable_author')`
        )
        .run(opId, input.authorUid, now, deadline);

      this.store.recordAudit({
        action: "author_disable",
        actorKind: "owner",
        actorRef: input.ownerActor,
        targetRef: input.authorUid,
        operationId: opId,
        outcome: "ok"
      });
    });
    tx();

    // 2. Second pass cutoff in case any request raced before commit
    this.cutInflightStreams({ authorUid: input.authorUid });
    return { ok: true, disabledAt: now, stoppedReports };
  }

  // ---------------------------------------------------------------------------
  // 2. Independent Author Activation & Session Auth (never shares admin session)
  // ---------------------------------------------------------------------------

  async activateAuthor(input: {
    username: string;
    activationToken: string;
    password: string;
  }): Promise<ServiceResult<{ authorUid: string; username: string }>> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const username = input.username.trim();
    const token = input.activationToken.trim();
    try {
      assertPasswordPolicy(input.password);
    } catch (err) {
      return {
        ok: false,
        status: 400,
        code: "PASSWORD_POLICY_VIOLATION",
        message: err instanceof Error ? err.message : "密码不符合强度要求"
      };
    }

    const row = this.store.db
      .prepare(
        `SELECT author_uid, username, status, activation_token_hash, activation_expires_at
         FROM app_authors WHERE username = ?`
      )
      .get(username) as
      | {
          author_uid: string;
          username: string;
          status: string;
          activation_token_hash: string | null;
          activation_expires_at: string | null;
        }
      | undefined;

    if (!row || row.status !== "pending_activation" || !row.activation_token_hash || !row.activation_expires_at) {
      return { ok: false, status: 401, code: "ACTIVATION_INVALID", message: "激活凭据无效或已使用" };
    }
    if (Date.parse(row.activation_expires_at) <= Date.now()) {
      return { ok: false, status: 401, code: "ACTIVATION_EXPIRED", message: "一次性激活凭据已过期，请联系所有者重新生成" };
    }
    if (sha256Hex(token) !== row.activation_token_hash) {
      return { ok: false, status: 401, code: "ACTIVATION_INVALID", message: "激活凭据无效或已使用" };
    }

    const passwordHash = await hashPassword(input.password);
    const now = new Date().toISOString();
    const tx = this.store.db.transaction(() => {
      const upd = this.store.db
        .prepare(
          `UPDATE app_authors
           SET password_hash = ?, status = 'active', activation_token_hash = NULL,
               activation_expires_at = NULL, updated_at = ?
           WHERE author_uid = ? AND status = 'pending_activation'`
        )
        .run(passwordHash, now, row.author_uid);
      if (upd.changes !== 1) {
        throw new Error("ACTIVATION_RACE");
      }
      this.store.recordAudit({
        action: "author_activate",
        actorKind: "author",
        actorRef: row.author_uid,
        targetRef: row.author_uid,
        outcome: "ok"
      });
    });
    try {
      tx();
    } catch {
      return { ok: false, status: 401, code: "ACTIVATION_INVALID", message: "激活凭据无效或已使用" };
    }

    return { ok: true, authorUid: row.author_uid, username: row.username };
  }

  async loginAuthor(input: {
    username: string;
    password: string;
  }): Promise<ServiceResult<{ viewer: AuthenticatedViewer; sessionToken: string; expiresAt: string }>> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const username = input.username.trim();
    const row = this.store.db
      .prepare(
        `SELECT a.author_uid, a.username, a.display_name, a.password_hash, a.status, a.session_generation,
                b.binding_id, b.binding_generation, b.agent_id, b.role_id
         FROM app_authors a
         LEFT JOIN app_author_bindings b ON b.author_uid = a.author_uid AND b.status = 'active'
         WHERE a.username = ?`
      )
      .get(username) as
      | {
          author_uid: string;
          username: string;
          display_name: string;
          password_hash: string | null;
          status: string;
          session_generation: number;
          binding_id: string | null;
          binding_generation: number | null;
          agent_id: string | null;
          role_id: string | null;
        }
      | undefined;

    if (!row || row.status !== "active" || !row.password_hash) {
      return { ok: false, status: 401, code: "VIEWER_AUTH_INVALID", message: "作者账号或密码不正确" };
    }
    const valid = await verifyPassword(input.password, row.password_hash);
    if (!valid) {
      return { ok: false, status: 401, code: "VIEWER_AUTH_INVALID", message: "作者账号或密码不正确" };
    }

    const sessionId = randomUUID();
    const sessionToken = `vs_${randomBytes(32).toString("hex")}`;
    const tokenHash = sha256Hex(sessionToken);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + APP_HOSTING_LIMITS.viewerSessionTtlMs).toISOString();

    this.store.db
      .prepare(
        `INSERT INTO app_author_sessions (session_id, author_uid, session_generation, token_hash, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(sessionId, row.author_uid, row.session_generation, tokenHash, expiresAt, now);

    this.store.recordAudit({
      action: "author_login",
      actorKind: "author",
      actorRef: row.author_uid,
      targetRef: sessionId,
      outcome: "ok"
    });

    return {
      ok: true,
      sessionToken,
      expiresAt,
      viewer: {
        authorUid: row.author_uid,
        username: row.username,
        displayName: row.display_name,
        sessionId,
        sessionGeneration: row.session_generation,
        sessionExpiresAt: expiresAt,
        bindingId: row.binding_id,
        bindingGeneration: row.binding_generation,
        agentId: row.agent_id,
        roleId: row.role_id
      }
    };
  }

  authenticateViewerToken(sessionToken: string | null | undefined): AuthenticatedViewer | null {
    if (!sessionToken) return null;
    const tokenHash = sha256Hex(sessionToken);
    const row = this.store.db
      .prepare(
        `SELECT s.session_id, s.author_uid, s.session_generation AS s_gen, s.expires_at, s.revoked_at,
                a.username, a.display_name, a.status, a.session_generation AS a_gen,
                b.binding_id, b.binding_generation, b.agent_id, b.role_id
         FROM app_author_sessions s
         JOIN app_authors a ON a.author_uid = s.author_uid
         LEFT JOIN app_author_bindings b ON b.author_uid = a.author_uid AND b.status = 'active'
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          session_id: string;
          author_uid: string;
          s_gen: number;
          expires_at: string;
          revoked_at: string | null;
          username: string;
          display_name: string;
          status: string;
          a_gen: number;
          binding_id: string | null;
          binding_generation: number | null;
          agent_id: string | null;
          role_id: string | null;
        }
      | undefined;

    if (!row) return null;
    if (row.revoked_at) return null;
    if (row.status !== "active") return null;
    if (row.s_gen !== row.a_gen) return null;
    if (Date.parse(row.expires_at) <= Date.now()) return null;

    return {
      authorUid: row.author_uid,
      username: row.username,
      displayName: row.display_name,
      sessionId: row.session_id,
      sessionGeneration: row.a_gen,
      sessionExpiresAt: row.expires_at,
      bindingId: row.binding_id,
      bindingGeneration: row.binding_generation,
      agentId: row.agent_id,
      roleId: row.role_id
    };
  }

  logoutViewer(sessionToken: string | null | undefined): void {
    if (!sessionToken) return;
    const tokenHash = sha256Hex(sessionToken);
    const now = new Date().toISOString();
    const row = this.store.db
      .prepare("SELECT session_id, author_uid FROM app_author_sessions WHERE token_hash = ?")
      .get(tokenHash) as { session_id: string; author_uid: string } | undefined;
    if (!row) return;
    this.store.db
      .prepare("UPDATE app_author_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE session_id = ?")
      .run(now, row.session_id);
    this.cutInflightStreams({ authorUid: row.author_uid });
  }

  // ---------------------------------------------------------------------------
  // 3. Personal Capture Intent Consent & Atomic 3-Receipt Capture (SC-05, SC-11)
  // ---------------------------------------------------------------------------

  private resolveActiveAgentBinding(agentId: string): {
    authorUid: string;
    bindingId: string;
    bindingGeneration: number;
    agentId: string;
    roleId: string;
  } | null {
    const row = this.store.db
      .prepare(
        `SELECT b.author_uid, b.binding_id, b.binding_generation, b.agent_id, b.role_id
         FROM app_author_bindings b
         JOIN app_authors a ON a.author_uid = b.author_uid
         WHERE b.agent_id = ? AND b.status = 'active' AND a.status = 'active'`
      )
      .get(agentId) as
      | {
          author_uid: string;
          binding_id: string;
          binding_generation: number;
          agent_id: string;
          role_id: string;
        }
      | undefined;
    if (!row) return null;
    return {
      authorUid: row.author_uid,
      bindingId: row.binding_id,
      bindingGeneration: row.binding_generation,
      agentId: row.agent_id,
      roleId: row.role_id
    };
  }

  /**
   * Step 3a: Agent requests a personal hosting capture.
   * Without an approved correlationId, ONLY creates an in-memory bounded candidate (zero DB rows, zero data reads!).
   */
  requestCaptureCandidate(input: {
    agentId: string;
    purpose: string;
    sourceKey: string;
    region: string;
    currentPeriod: { start: string; end: string };
    previousPeriod: { start: string; end: string };
  }): ServiceResult<{
    state: "awaiting_author_consent";
    correlationId: string;
    expiresAt: string;
    nextStep: string;
  }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    if (input.purpose !== "personal_hosting") {
      return {
        ok: false,
        status: 400,
        code: "CAPTURE_PURPOSE_EXPLICIT_REQUIRED",
        message: "仅制作本地 HTML 时不得申请托管取数；明确要求本人托管才可发起"
      };
    }

    const binding = this.resolveActiveAgentBinding(input.agentId);
    if (!binding) {
      return { ok: false, status: 403, code: "AUTHOR_BINDING_REQUIRED", message: "当前 Agent 未绑定已激活的个人作者" };
    }

    if (this.revokedSources.has(input.sourceKey)) {
      return { ok: false, status: 403, code: "SOURCE_REVOKED", message: "目标数据源托管权限已收回" };
    }

    const manifest = resolveAuthorizedReleaseManifest(input.sourceKey, input.region, this.extraManifests);
    if (!manifest) {
      return {
        ok: false,
        status: 403,
        code: "SOURCE_MANIFEST_UNVERIFIED",
        message: "目标来源未登记授权发布清单（缺逐日完成依据），拒绝托管取数；普通问数不受影响"
      };
    }

    this.pruneExpiredCandidates();
    if (this.memoryCandidates.size >= APP_HOSTING_LIMITS.maxMemoryCandidates) {
      return { ok: false, status: 429, code: "CANDIDATE_CAPACITY_EXCEEDED", message: "待确认取数请求已达上限，请稍后重试" };
    }

    const correlationId = `cid_${randomBytes(12).toString("hex")}`;
    const nowMs = Date.now();
    const expiresAtMs = nowMs + APP_HOSTING_LIMITS.intentTtlMs;
    const scopeCanonical = JSON.stringify({
      sourceKey: input.sourceKey,
      region: input.region,
      currentPeriod: input.currentPeriod,
      previousPeriod: input.previousPeriod,
      metrics: ["sales", "profit", "orders", "categories"]
    });
    const intentDigest = sha256Hex(
      `${binding.authorUid}|${binding.bindingId}|${binding.bindingGeneration}|${scopeCanonical}`
    );

    const cand: InMemoryCandidate = {
      correlationId,
      authorUid: binding.authorUid,
      bindingId: binding.bindingId,
      bindingGeneration: binding.bindingGeneration,
      agentId: binding.agentId,
      roleId: binding.roleId,
      intentDigest,
      sourceKey: input.sourceKey,
      region: input.region,
      purpose: "personal_hosting",
      currentPeriod: { ...input.currentPeriod },
      previousPeriod: { ...input.previousPeriod },
      metrics: ["sales", "profit", "orders", "categories"],
      createdAtMs: nowMs,
      expiresAtMs
    };
    this.memoryCandidates.set(correlationId, cand);

    return {
      ok: true,
      state: "awaiting_author_consent",
      correlationId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      nextStep: `请作者登录 /apps，使用关联号 ${correlationId} 核对范围并点击「允许本次取数」，完成后回原对话说“继续”。`
    };
  }

  /**
   * Step 3b: Author looks up correlationId in `/apps`. Other authors get uniform 404 (no existence oracle).
   */
  inspectCaptureIntentForAuthor(viewer: AuthenticatedViewer, correlationId: string): ServiceResult<{
    intent: {
      correlationId: string;
      status: "pending_approval" | "approved" | "reading" | "consumed" | "cancelled" | "expired";
      agentId: string;
      roleId: string;
      purpose: string;
      sourceKey: string;
      region: string;
      currentPeriod: { start: string; end: string };
      previousPeriod: { start: string; end: string };
      metrics: string[];
      expiresAt: string;
      version: number;
      captureGroupId: string | null;
    };
  }> {
    this.pruneExpiredCandidates();
    const mem = this.memoryCandidates.get(correlationId);
    if (mem) {
      if (mem.authorUid !== viewer.authorUid) {
        return { ok: false, status: 404, code: "INTENT_NOT_FOUND", message: "未找到该关联号对应的取数请求" };
      }
      return {
        ok: true,
        intent: {
          correlationId: mem.correlationId,
          status: "pending_approval",
          agentId: mem.agentId,
          roleId: mem.roleId,
          purpose: mem.purpose,
          sourceKey: mem.sourceKey,
          region: mem.region,
          currentPeriod: mem.currentPeriod,
          previousPeriod: mem.previousPeriod,
          metrics: mem.metrics,
          expiresAt: new Date(mem.expiresAtMs).toISOString(),
          version: 0,
          captureGroupId: null
        }
      };
    }

    const row = this.store.db
      .prepare("SELECT * FROM app_capture_intents WHERE correlation_id = ? AND author_uid = ?")
      .get(correlationId, viewer.authorUid) as Record<string, unknown> | undefined;
    if (!row) {
      return { ok: false, status: 404, code: "INTENT_NOT_FOUND", message: "未找到该关联号对应的取数请求" };
    }
    const scope = JSON.parse(String(row.scope_json)) as {
      sourceKey: string;
      region: string;
      currentPeriod: { start: string; end: string };
      previousPeriod: { start: string; end: string };
      metrics: string[];
    };
    const expired =
      (row.status === "approved" || row.status === "reading") && Date.parse(String(row.expires_at)) <= Date.now();
    return {
      ok: true,
      intent: {
        correlationId: String(row.correlation_id),
        status: expired ? "expired" : (row.status as "approved" | "reading" | "consumed" | "cancelled" | "expired"),
        agentId: String(row.agent_id),
        roleId: String(row.role_id),
        purpose: "personal_hosting",
        sourceKey: scope.sourceKey,
        region: scope.region,
        currentPeriod: scope.currentPeriod,
        previousPeriod: scope.previousPeriod,
        metrics: scope.metrics,
        expiresAt: String(row.expires_at),
        version: Number(row.version),
        captureGroupId: row.capture_group_id ? String(row.capture_group_id) : null
      }
    };
  }

  /**
   * Step 3c: Author clicks "允许本次取数" in `/apps`. Persists durable approval (15m non-renewable).
   */
  approveCaptureIntent(viewer: AuthenticatedViewer, correlationId: string): ServiceResult<{
    correlationId: string;
    status: "approved";
    version: number;
    expiresAt: string;
    guidance: string;
  }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    this.pruneExpiredCandidates();
    const mem = this.memoryCandidates.get(correlationId);
    if (!mem || mem.authorUid !== viewer.authorUid) {
      return { ok: false, status: 404, code: "INTENT_NOT_FOUND", message: "未找到有效的待批准取数请求或已过期" };
    }
    if (!viewer.bindingId || viewer.bindingId !== mem.bindingId || viewer.bindingGeneration !== mem.bindingGeneration) {
      return { ok: false, status: 403, code: "BINDING_MISMATCH", message: "当前作者绑定代次已变更，请重新发起" };
    }

    const now = new Date().toISOString();
    const expiresAt = new Date(mem.expiresAtMs).toISOString();
    const scopeJson = JSON.stringify({
      sourceKey: mem.sourceKey,
      region: mem.region,
      currentPeriod: mem.currentPeriod,
      previousPeriod: mem.previousPeriod,
      metrics: mem.metrics
    });

    const tx = this.store.db.transaction(() => {
      this.store.db
        .prepare(
          `INSERT INTO app_capture_intents
            (correlation_id, author_uid, binding_id, binding_generation, agent_id, role_id,
             intent_digest, scope_json, status, version, expires_at, capture_group_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, ?, NULL, ?, ?)`
        )
        .run(
          mem.correlationId,
          mem.authorUid,
          mem.bindingId,
          mem.bindingGeneration,
          mem.agentId,
          mem.roleId,
          mem.intentDigest,
          scopeJson,
          expiresAt,
          now,
          now
        );
      this.store.recordAudit({
        action: "capture_intent_approve",
        actorKind: "author",
        actorRef: viewer.authorUid,
        targetRef: mem.correlationId,
        outcome: "approved"
      });
    });
    tx();
    this.memoryCandidates.delete(correlationId);

    return {
      ok: true,
      correlationId,
      status: "approved",
      version: 1,
      expiresAt,
      guidance: "已允许本次取数，请返回原对话输入「继续」完成报告生成与预览。"
    };
  }

  /**
   * Step 3d: Author cancels a capture intent.
   * Race-safe (fixes prior S2 first_failure!): matches immutable correlationId + authorUid + intentDigest,
   * NOT mutable internal state version, so an in-progress claim ('reading') STILL gets cancelled cleanly.
   * If already consumed (committed), explicitly reports ALREADY_CONSUMED_STOPLOSS (never fakes cancel!).
   */
  cancelCaptureIntent(viewer: AuthenticatedViewer, correlationId: string): ServiceResult<{
    correlationId: string;
    outcome: "cancelled_before_issue" | "already_consumed_stoploss";
    message: string;
  }> {
    this.pruneExpiredCandidates();
    const mem = this.memoryCandidates.get(correlationId);
    if (mem) {
      if (mem.authorUid !== viewer.authorUid) {
        return { ok: false, status: 404, code: "INTENT_NOT_FOUND", message: "未找到该关联号对应的取数请求" };
      }
      this.memoryCandidates.delete(correlationId);
      this.store.recordAudit({
        action: "capture_intent_cancel",
        actorKind: "author",
        actorRef: viewer.authorUid,
        targetRef: correlationId,
        outcome: "cancelled_before_issue"
      });
      return {
        ok: true,
        correlationId,
        outcome: "cancelled_before_issue",
        message: "已取消取数请求，未读取业务数据，未留下任何托管副本。"
      };
    }

    const row = this.store.db
      .prepare("SELECT * FROM app_capture_intents WHERE correlation_id = ? AND author_uid = ?")
      .get(correlationId, viewer.authorUid) as Record<string, unknown> | undefined;
    if (!row) {
      return { ok: false, status: 404, code: "INTENT_NOT_FOUND", message: "未找到该关联号对应的取数请求" };
    }

    const now = new Date().toISOString();

    const tx = this.store.db.transaction((): "cancelled_before_issue" | "already_consumed_stoploss" => {
      const fresh = this.store.db
        .prepare("SELECT status, intent_digest FROM app_capture_intents WHERE correlation_id = ? AND author_uid = ?")
        .get(correlationId, viewer.authorUid) as { status: string; intent_digest: string };

      if (fresh.status === "consumed") {
        return "already_consumed_stoploss";
      }
      if (fresh.status === "approved" || fresh.status === "reading") {
        this.store.db
          .prepare(
            `UPDATE app_capture_intents
             SET status = 'cancelled', version = version + 1, updated_at = ?
             WHERE correlation_id = ? AND author_uid = ? AND intent_digest = ? AND status IN ('approved','reading')`
          )
          .run(now, correlationId, viewer.authorUid, fresh.intent_digest);
      }
      this.store.recordAudit({
        action: "capture_intent_cancel",
        actorKind: "author",
        actorRef: viewer.authorUid,
        targetRef: correlationId,
        outcome: "cancelled_before_issue"
      });
      return "cancelled_before_issue";
    });
    const outcome = tx();

    if (outcome === "already_consumed_stoploss") {
      return {
        ok: true,
        correlationId,
        outcome,
        message: "该请求已完成取数并签发回执；请进入个人报告列表对已生成的草稿或报告执行停止或删除止损。"
      };
    }
    return {
      ok: true,
      correlationId,
      outcome: "cancelled_before_issue",
      message: "已取消取数授权；任何在途或迟到的签发将被拒绝，未产生托管回执。"
    };
  }

  /**
   * Step 3e: Agent executes controlled once-only capture after author consent.
   * - If already consumed: guarded replay of original group under current authority (0 extra source reads).
   * - Claim transitions approved -> reading in short transaction; validates triplet outside write lock;
   *   final atomic commit re-checks status == 'reading', expiry, and active binding before writing
   *   1 group + 3 slot receipts + consumed status. If author cancelled during claim, discards cleanly!
   */
  executeApprovedCapture(input: {
    agentId: string;
    correlationId: string;
    tripletOverride?: CaptureTripletInput;
    /** Optional hook for deterministic concurrency/cancellation testing between claim and commit. */
    beforeCommitHook?: () => void;
  }): ServiceResult<{
    groupId: string;
    replayed: boolean;
    receiptIds: { current: string; previous: string; categories: string };
    summary: ApprovedReportSummary;
    expiresAt: string;
  }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const binding = this.resolveActiveAgentBinding(input.agentId);
    if (!binding) {
      return { ok: false, status: 403, code: "AUTHOR_BINDING_REQUIRED", message: "当前 Agent 未绑定已激活作者" };
    }

    const row = this.store.db
      .prepare("SELECT * FROM app_capture_intents WHERE correlation_id = ?")
      .get(input.correlationId) as Record<string, unknown> | undefined;

    if (!row || String(row.author_uid) !== binding.authorUid || String(row.binding_id) !== binding.bindingId) {
      return { ok: false, status: 403, code: "CAPTURE_INTENT_DENIED", message: "缺少本人批准的取数意图或绑定不匹配" };
    }
    if (Number(row.binding_generation) !== binding.bindingGeneration) {
      return { ok: false, status: 403, code: "BINDING_GENERATION_CHANGED", message: "作者绑定代次已变更，原批准已失效" };
    }

    // Guarded replay if already consumed (0 extra source reads)
    if (row.status === "consumed" && row.capture_group_id) {
      const grp = this.store.db
        .prepare("SELECT * FROM app_capture_groups WHERE group_id = ? AND author_uid = ?")
        .get(String(row.capture_group_id), binding.authorUid) as Record<string, unknown> | undefined;
      if (!grp || grp.revoked_at || Date.parse(String(grp.expires_at)) <= Date.now()) {
        return { ok: false, status: 403, code: "CAPTURE_GROUP_EXPIRED_OR_REVOKED", message: "原取数回执已过期或失效，请重新发起" };
      }
      if (this.revokedSources.has(String(grp.source_key))) {
        return { ok: false, status: 403, code: "SOURCE_REVOKED", message: "来源权限已收回，禁止重放原回执" };
      }
      const receipts = this.store.db
        .prepare("SELECT receipt_id, slot_name FROM app_capture_receipts WHERE group_id = ?")
        .all(String(grp.group_id)) as Array<{ receipt_id: string; slot_name: string }>;
      const map: Record<string, string> = {};
      for (const r of receipts) map[r.slot_name] = r.receipt_id;
      return {
        ok: true,
        groupId: String(grp.group_id),
        replayed: true,
        receiptIds: {
          current: map.current,
          previous: map.previous,
          categories: map.categories
        },
        summary: JSON.parse(String(grp.summary_json)) as ApprovedReportSummary,
        expiresAt: String(grp.expires_at)
      };
    }

    if (row.status === "cancelled") {
      return { ok: false, status: 409, code: "CAPTURE_INTENT_CANCELLED", message: "作者已取消本次取数授权" };
    }
    if (row.status === "reading") {
      return { ok: false, status: 409, code: "CAPTURE_ALREADY_IN_PROGRESS", message: "该授权正在执行唯一一次取数" };
    }
    if (row.status !== "approved" || Date.parse(String(row.expires_at)) <= Date.now()) {
      return { ok: false, status: 409, code: "CAPTURE_INTENT_EXPIRED", message: "本次取数授权已过期，请重新获准" };
    }

    // 1. Short atomic claim: approved -> reading
    const now = new Date().toISOString();
    const claim = this.store.db
      .prepare(
        `UPDATE app_capture_intents
         SET status = 'reading', version = version + 1, updated_at = ?
         WHERE correlation_id = ? AND status = 'approved' AND expires_at > ?`
      )
      .run(now, input.correlationId, now);
    if (claim.changes !== 1) {
      return { ok: false, status: 409, code: "CAPTURE_CLAIM_CONFLICT", message: "取数授权状态已变化，禁止重复领取" };
    }

    const scope = JSON.parse(String(row.scope_json)) as {
      sourceKey: string;
      region: string;
      currentPeriod: { start: string; end: string };
      previousPeriod: { start: string; end: string };
    };

    const manifest = resolveAuthorizedReleaseManifest(scope.sourceKey, scope.region, this.extraManifests);
    if (!manifest || this.revokedSources.has(scope.sourceKey)) {
      this.store.db
        .prepare("UPDATE app_capture_intents SET status = 'expired', version = version + 1, updated_at = ? WHERE correlation_id = ?")
        .run(new Date().toISOString(), input.correlationId);
      return { ok: false, status: 403, code: "SOURCE_MANIFEST_UNVERIFIED", message: "来源发布清单不可用或已撤销，丢弃本次取数" };
    }

    // 2. Execute controlled single read & validate triplet
    const triplet: CaptureTripletInput = input.tripletOverride ?? {
      ...DEMO_EAST_CANONICAL_TRIPLET,
      manifestDigest: manifest.manifestDigest
    };
    const validated = validateCaptureTriplet(manifest, triplet);
    if (!validated.ok) {
      this.store.db
        .prepare("UPDATE app_capture_intents SET status = 'expired', version = version + 1, updated_at = ? WHERE correlation_id = ?")
        .run(new Date().toISOString(), input.correlationId);
      return { ok: false, status: 422, code: validated.code, message: validated.message };
    }

    if (input.beforeCommitHook) {
      input.beforeCommitHook();
    }

    // 3. Final atomic commit: re-verify status=='reading', not cancelled, not expired, binding still active
    const groupId = `grp_${randomUUID()}`;
    const receiptCurrent = `rcpt_${randomUUID()}`;
    const receiptPrevious = `rcpt_${randomUUID()}`;
    const receiptCategories = `rcpt_${randomUUID()}`;
    const commitNow = new Date().toISOString();
    const groupExpiresAt = new Date(Date.now() + APP_HOSTING_LIMITS.captureTtlMs).toISOString();

    let commitError: ServiceError | null = null;
    const commitTx = this.store.db.transaction(() => {
      const freshIntent = this.store.db
        .prepare("SELECT status, expires_at FROM app_capture_intents WHERE correlation_id = ?")
        .get(input.correlationId) as { status: string; expires_at: string } | undefined;
      const freshBinding = this.resolveActiveAgentBinding(input.agentId);

      if (!freshIntent || freshIntent.status !== "reading") {
        commitError = {
          ok: false,
          status: 409,
          code: "CAPTURE_CANCELLED_BEFORE_COMMIT",
          message: "作者在提交前已取消或作废本次授权，已丢弃结果且未签发回执"
        };
        return;
      }
      if (Date.parse(freshIntent.expires_at) <= Date.now()) {
        this.store.db
          .prepare("UPDATE app_capture_intents SET status = 'expired', version = version + 1, updated_at = ? WHERE correlation_id = ?")
          .run(commitNow, input.correlationId);
        commitError = { ok: false, status: 409, code: "CAPTURE_INTENT_EXPIRED", message: "授权在提交前已超时，结果已丢弃" };
        return;
      }
      if (!freshBinding || freshBinding.bindingGeneration !== binding.bindingGeneration || this.revokedSources.has(scope.sourceKey)) {
        commitError = { ok: false, status: 403, code: "AUTHORITY_CHANGED_BEFORE_COMMIT", message: "权限在提交前已变化，结果已丢弃" };
        return;
      }

      this.store.db
        .prepare(
          `INSERT INTO app_capture_groups
            (group_id, correlation_id, author_uid, binding_id, binding_generation, source_key, read_version,
             manifest_digest, lineage_json, summary_json, expires_at, revoked_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(
          groupId,
          input.correlationId,
          binding.authorUid,
          binding.bindingId,
          binding.bindingGeneration,
          manifest.sourceKey,
          manifest.readVersion,
          manifest.manifestDigest,
          JSON.stringify(validated.lineage),
          JSON.stringify(validated.summary),
          groupExpiresAt,
          commitNow
        );

      const insReceipt = this.store.db.prepare(
        `INSERT INTO app_capture_receipts (receipt_id, group_id, slot_name, payload_digest, created_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      insReceipt.run(receiptCurrent, groupId, "current", sha256Hex(JSON.stringify(validated.summary.current)), commitNow);
      insReceipt.run(receiptPrevious, groupId, "previous", sha256Hex(JSON.stringify(validated.summary.previous)), commitNow);
      insReceipt.run(receiptCategories, groupId, "categories", sha256Hex(JSON.stringify(validated.summary.categories)), commitNow);

      this.store.db
        .prepare(
          `UPDATE app_capture_intents
           SET status = 'consumed', version = version + 1, capture_group_id = ?, updated_at = ?
           WHERE correlation_id = ? AND status = 'reading'`
        )
        .run(groupId, commitNow, input.correlationId);

      this.store.recordAudit({
        action: "capture_group_commit",
        actorKind: "agent",
        actorRef: binding.agentId,
        targetRef: groupId,
        operationId: input.correlationId,
        outcome: "committed"
      });
    });
    commitTx();

    if (commitError) return commitError;

    return {
      ok: true,
      groupId,
      replayed: false,
      receiptIds: {
        current: receiptCurrent,
        previous: receiptPrevious,
        categories: receiptCategories
      },
      summary: validated.summary,
      expiresAt: groupExpiresAt
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Dual Dry-Run Apply & Publish -> Author Explicit Confirm -> Stop / Delete
  // ---------------------------------------------------------------------------

  async applySnapshotDraft(input: {
    agentId: string;
    operationId: string;
    captureGroupId: string;
    title: string;
    templateHtml: string;
    dryRun: boolean;
    planId?: string;
  }): Promise<
    ServiceResult<{
      dryRun: boolean;
      planId?: string;
      candidateDigest: string;
      report?: AuthoritativeReportRecord;
      previewUrl?: string;
    }>
  > {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    if (this.activeBuilds >= APP_HOSTING_LIMITS.buildConcurrency) {
      return { ok: false, status: 429, code: "BUILD_CONCURRENCY_EXCEEDED", message: "构建并发已满，请稍后重试" };
    }
    this.activeBuilds += 1;
    try {
      const binding = this.resolveActiveAgentBinding(input.agentId);
      if (!binding) {
        return { ok: false, status: 403, code: "AUTHOR_BINDING_REQUIRED", message: "当前 Agent 未绑定有效作者" };
      }

      // Quota check (unpurged objects <= 200)
      const countRow = this.store.db
        .prepare("SELECT COUNT(*) AS cnt FROM app_reports WHERE status NOT IN ('deleted')")
        .get() as { cnt: number };
      if (!input.dryRun && countRow.cnt >= APP_HOSTING_LIMITS.maxUnpurgedObjects) {
        return { ok: false, status: 429, code: "HOSTING_QUOTA_EXCEEDED", message: "实例未清理报告数已达上限，请先清理旧报告" };
      }

      const tpl = validateStaticHtmlTemplate(input.templateHtml);
      if (!tpl.ok) {
        return { ok: false, status: 422, code: tpl.code, message: tpl.message };
      }

      const grp = this.store.db
        .prepare("SELECT * FROM app_capture_groups WHERE group_id = ? AND author_uid = ?")
        .get(input.captureGroupId, binding.authorUid) as Record<string, unknown> | undefined;
      if (!grp || grp.revoked_at || Date.parse(String(grp.expires_at)) <= Date.now()) {
        return { ok: false, status: 403, code: "CAPTURE_GROUP_INVALID", message: "取数回执组无效、已过期或已撤销" };
      }
      if (this.revokedSources.has(String(grp.source_key))) {
        return { ok: false, status: 403, code: "SOURCE_REVOKED", message: "来源权限已收回，禁止构建报告" };
      }

      const receipts = this.store.db
        .prepare("SELECT slot_name FROM app_capture_receipts WHERE group_id = ?")
        .all(input.captureGroupId) as Array<{ slot_name: string }>;
      if (receipts.length !== 3) {
        return { ok: false, status: 422, code: "CAPTURE_RECEIPTS_INCOMPLETE", message: "三块回执不完整，禁止构建报告" };
      }

      const summary = JSON.parse(String(grp.summary_json)) as ApprovedReportSummary;
      const rendered = renderStaticSnapshotHtml(tpl, summary);
      if (Buffer.byteLength(rendered.html, "utf8") > APP_HOSTING_LIMITS.maxSnapshotBytes) {
        return { ok: false, status: 413, code: "SNAPSHOT_TOO_LARGE", message: "生成快照超过体积上限" };
      }

      const cleanTitle = input.title.trim().slice(0, 80) || "销售概览";
      const candidateDigest = sha256Hex(
        `${tpl.templateDigest}|${rendered.contentDigest}|${grp.manifest_digest}|${cleanTitle}`
      );
      const requestDigest = sha256Hex(`${input.captureGroupId}|${candidateDigest}`);

      // Check idempotent replay for commit
      if (!input.dryRun) {
        const prevReceipt = this.store.db
          .prepare(
            `SELECT request_digest, result_json FROM app_operation_receipts
             WHERE operation_id = ? AND author_uid = ? AND action_kind = 'apply'`
          )
          .get(input.operationId, binding.authorUid) as { request_digest: string; result_json: string } | undefined;
        if (prevReceipt) {
          if (prevReceipt.request_digest !== requestDigest) {
            return { ok: false, status: 409, code: "OPERATION_ID_CONFLICT", message: "同一操作号与既有提交参数冲突" };
          }
          const saved = JSON.parse(prevReceipt.result_json) as { reportId: string };
          const existingReport = this.store.db
            .prepare("SELECT * FROM app_reports WHERE report_id = ?")
            .get(saved.reportId) as Record<string, unknown> | undefined;
          if (!existingReport || existingReport.status === "stopped" || existingReport.status === "deleted") {
            return { ok: false, status: 403, code: "REPLAY_TARGET_REVOKED", message: "原报告已失效，禁止重放" };
          }
          const rec = this.store.mapReportRow(existingReport);
          return { ok: true, dryRun: false, candidateDigest, report: rec, previewUrl: `/apps/${rec.slug}` };
        }
      }

      const now = new Date().toISOString();
      if (input.dryRun) {
        const planId = `plan_${randomUUID()}`;
        const planExpiresAt = new Date(Date.now() + APP_HOSTING_LIMITS.previewPlanTtlMs).toISOString();
        this.store.db
          .prepare(
            `INSERT INTO app_preview_plans
              (plan_id, author_uid, binding_id, operation_kind, candidate_digest, payload_json, expires_at, consumed_at, created_at)
             VALUES (?, ?, ?, 'apply', ?, ?, ?, NULL, ?)`
          )
          .run(
            planId,
            binding.authorUid,
            binding.bindingId,
            candidateDigest,
            JSON.stringify({ captureGroupId: input.captureGroupId, title: cleanTitle }),
            planExpiresAt,
            now
          );
        this.store.recordAudit({
          action: "snapshot_apply_dry_run",
          actorKind: "agent",
          actorRef: binding.agentId,
          targetRef: planId,
          operationId: input.operationId,
          outcome: "previewed"
        });
        return { ok: true, dryRun: true, planId, candidateDigest };
      }

      // Commit requires a matching unexpired preview plan
      if (!input.planId) {
        return { ok: false, status: 400, code: "PREVIEW_PLAN_REQUIRED", message: "正式提交前必须先执行 dry_run 预演并携带 planId" };
      }
      const meta = this.store.getInstanceMeta();
      const reportId = `rep_${randomUUID()}`;
      const snapshotId = `snap_${randomUUID()}`;
      const slug = generateSlug(cleanTitle);
      const dependencyDigest = sha256Hex(String(grp.lineage_json));

      // Write snapshot file before commit (unreferenced file if tx rolls back -> never visible)
      await this.store.writeSnapshotFile(snapshotId, rendered.html);

      let commitErr: ServiceError | null = null;
      const commitTx = this.store.db.transaction(() => {
        const plan = this.store.db
          .prepare(
            `SELECT * FROM app_preview_plans
             WHERE plan_id = ? AND author_uid = ? AND operation_kind = 'apply'`
          )
          .get(input.planId, binding.authorUid) as Record<string, unknown> | undefined;
        if (!plan || plan.consumed_at || Date.parse(String(plan.expires_at)) <= Date.now()) {
          commitErr = { ok: false, status: 409, code: "PREVIEW_PLAN_INVALID", message: "预演计划不存在、已消费或已过期" };
          return;
        }
        if (String(plan.candidate_digest) !== candidateDigest) {
          commitErr = { ok: false, status: 409, code: "PREVIEW_DIGEST_MISMATCH", message: "提交内容与预演摘要不一致，禁止调包" };
          return;
        }

        this.store.db
          .prepare("UPDATE app_preview_plans SET consumed_at = ? WHERE plan_id = ?")
          .run(now, input.planId);

        this.store.db
          .prepare(
            `INSERT INTO app_reports
              (report_id, instance_id, instance_generation, slug, version, status, title,
               author_uid, binding_id, binding_generation, agent_id, role_id, snapshot_id,
               content_digest, dependency_digest, template_config_version, period_json,
               business_as_of, lineage_json, source_key, read_version, manifest_digest,
               approved_summary_json, revocation_epoch, operation_id,
               confirmed_at, stopped_at, deleted_at, cleanup_deadline, cleanup_verified_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, 1, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`
          )
          .run(
            reportId,
            meta.instanceId,
            meta.instanceGeneration,
            slug,
            cleanTitle,
            binding.authorUid,
            binding.bindingId,
            binding.bindingGeneration,
            binding.agentId,
            binding.roleId,
            snapshotId,
            rendered.contentDigest,
            dependencyDigest,
            APP_TEMPLATE_CONFIG_VERSION,
            JSON.stringify({ current: summary.currentPeriod, previous: summary.previousPeriod }),
            summary.businessAsOf,
            String(grp.lineage_json),
            summary.sourceKey,
            summary.readVersion,
            summary.manifestDigest,
            JSON.stringify(summary),
            meta.revocationEpoch,
            input.operationId,
            now,
            now
          );

        this.store.db
          .prepare(
            `INSERT INTO app_operation_receipts (operation_id, author_uid, action_kind, request_digest, result_json, created_at)
             VALUES (?, ?, 'apply', ?, ?, ?)`
          )
          .run(input.operationId, binding.authorUid, requestDigest, JSON.stringify({ reportId, slug }), now);

        this.store.recordAudit({
          action: "snapshot_apply_commit",
          actorKind: "agent",
          actorRef: binding.agentId,
          targetRef: reportId,
          operationId: input.operationId,
          outcome: "draft"
        });
      });
      commitTx();

      if (commitErr) {
        await this.store.deleteSnapshotFile(snapshotId);
        return commitErr;
      }

      const savedRow = this.store.db.prepare("SELECT * FROM app_reports WHERE report_id = ?").get(reportId) as Record<
        string,
        unknown
      >;
      const report = this.store.mapReportRow(savedRow);
      return { ok: true, dryRun: false, candidateDigest, report, previewUrl: `/apps/${report.slug}` };
    } finally {
      this.activeBuilds -= 1;
    }
  }

  publishDraftForConfirmation(input: {
    agentId: string;
    operationId: string;
    reportId: string;
    dryRun: boolean;
    planId?: string;
  }): ServiceResult<{
    dryRun: boolean;
    planId?: string;
    candidateDigest: string;
    report?: AuthoritativeReportRecord;
    confirmUrl?: string;
  }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const binding = this.resolveActiveAgentBinding(input.agentId);
    if (!binding) {
      return { ok: false, status: 403, code: "AUTHOR_BINDING_REQUIRED", message: "当前 Agent 未绑定有效作者" };
    }

    const row = this.store.db
      .prepare("SELECT * FROM app_reports WHERE report_id = ? AND author_uid = ?")
      .get(input.reportId, binding.authorUid) as Record<string, unknown> | undefined;
    if (!row) {
      return { ok: false, status: 404, code: "REPORT_NOT_FOUND", message: "草稿报告不存在" };
    }
    const report = this.store.mapReportRow(row);
    if (this.revokedSources.has(report.sourceKey)) {
      return { ok: false, status: 403, code: "SOURCE_REVOKED", message: "来源权限已收回，禁止提交待确认" };
    }

    const candidateDigest = sha256Hex(`${report.reportId}|${report.contentDigest}|${report.version}`);
    const requestDigest = sha256Hex(`publish|${report.reportId}|${report.contentDigest}`);

    if (!input.dryRun) {
      const prev = this.store.db
        .prepare(
          `SELECT request_digest, result_json FROM app_operation_receipts
           WHERE operation_id = ? AND author_uid = ? AND action_kind = 'publish'`
        )
        .get(input.operationId, binding.authorUid) as { request_digest: string; result_json: string } | undefined;
      if (prev) {
        if (prev.request_digest !== requestDigest) {
          return { ok: false, status: 409, code: "OPERATION_ID_CONFLICT", message: "重复操作号与原发布目标冲突" };
        }
        const cur = this.store.db.prepare("SELECT * FROM app_reports WHERE report_id = ?").get(report.reportId) as Record<
          string,
          unknown
        >;
        const mapped = this.store.mapReportRow(cur);
        if (mapped.status === "stopped" || mapped.status === "deleted") {
          return { ok: false, status: 403, code: "REPLAY_TARGET_REVOKED", message: "报告已失效，禁止重放" };
        }
        return { ok: true, dryRun: false, candidateDigest, report: mapped, confirmUrl: `/apps/${mapped.slug}` };
      }
    }

    if (report.status !== "draft") {
      return { ok: false, status: 409, code: "REPORT_NOT_DRAFT", message: `当前状态(${report.status})不可提交待确认` };
    }

    const now = new Date().toISOString();
    if (input.dryRun) {
      const planId = `plan_${randomUUID()}`;
      const planExpiresAt = new Date(Date.now() + APP_HOSTING_LIMITS.previewPlanTtlMs).toISOString();
      this.store.db
        .prepare(
          `INSERT INTO app_preview_plans
            (plan_id, author_uid, binding_id, operation_kind, candidate_digest, payload_json, expires_at, consumed_at, created_at)
           VALUES (?, ?, ?, 'publish', ?, ?, ?, NULL, ?)`
        )
        .run(planId, binding.authorUid, binding.bindingId, candidateDigest, JSON.stringify({ reportId: report.reportId }), planExpiresAt, now);
      return { ok: true, dryRun: true, planId, candidateDigest };
    }

    if (!input.planId) {
      return { ok: false, status: 400, code: "PREVIEW_PLAN_REQUIRED", message: "提交待确认前必须先执行 dry_run 预演" };
    }

    let err: ServiceError | null = null;
    const tx = this.store.db.transaction(() => {
      const plan = this.store.db
        .prepare(
          `SELECT * FROM app_preview_plans
           WHERE plan_id = ? AND author_uid = ? AND operation_kind = 'publish'`
        )
        .get(input.planId, binding.authorUid) as Record<string, unknown> | undefined;
      if (!plan || plan.consumed_at || Date.parse(String(plan.expires_at)) <= Date.now()) {
        err = { ok: false, status: 409, code: "PREVIEW_PLAN_INVALID", message: "发布预演计划无效或已过期" };
        return;
      }
      if (String(plan.candidate_digest) !== candidateDigest) {
        err = { ok: false, status: 409, code: "PREVIEW_DIGEST_MISMATCH", message: "发布摘要与预演不一致" };
        return;
      }
      this.store.db.prepare("UPDATE app_preview_plans SET consumed_at = ? WHERE plan_id = ?").run(now, input.planId);
      // Agent can ONLY move draft -> pending; NEVER activates directly!
      this.store.db
        .prepare(
          `UPDATE app_reports SET status = 'pending', version = version + 1, updated_at = ?
           WHERE report_id = ? AND status = 'draft'`
        )
        .run(now, report.reportId);
      this.store.db
        .prepare(
          `INSERT INTO app_operation_receipts (operation_id, author_uid, action_kind, request_digest, result_json, created_at)
           VALUES (?, ?, 'publish', ?, ?, ?)`
        )
        .run(input.operationId, binding.authorUid, requestDigest, JSON.stringify({ reportId: report.reportId }), now);
      this.store.recordAudit({
        action: "snapshot_publish_pending",
        actorKind: "agent",
        actorRef: binding.agentId,
        targetRef: report.reportId,
        operationId: input.operationId,
        outcome: "pending"
      });
    });
    tx();
    if (err) return err;

    const updated = this.store.mapReportRow(
      this.store.db.prepare("SELECT * FROM app_reports WHERE report_id = ?").get(report.reportId) as Record<string, unknown>
    );
    return { ok: true, dryRun: false, candidateDigest, report: updated, confirmUrl: `/apps/${updated.slug}` };
  }

  // ---------------------------------------------------------------------------
  // 5. Author Personal List, Meta, Bundle, Lease & Confirm/Stop/Delete Actions
  // ---------------------------------------------------------------------------

  listAuthorReports(viewer: AuthenticatedViewer): AuthoritativeReportRecord[] {
    const rows = this.store.db
      .prepare(
        `SELECT * FROM app_reports
         WHERE author_uid = ? AND status != 'deleted'
         ORDER BY updated_at DESC`
      )
      .all(viewer.authorUid) as Array<Record<string, unknown>>;
    return rows.map((r) => this.store.mapReportRow(r));
  }

  private getOwnedReportOrNull(viewer: AuthenticatedViewer, slug: string): AuthoritativeReportRecord | null {
    const row = this.store.db
      .prepare("SELECT * FROM app_reports WHERE slug = ? AND author_uid = ?")
      .get(slug, viewer.authorUid) as Record<string, unknown> | undefined;
    if (!row) return null;
    const rec = this.store.mapReportRow(row);
    if (rec.status === "deleted") return null;
    return rec;
  }

  getAuthorReportMeta(
    viewer: AuthenticatedViewer,
    slug: string
  ): ServiceResult<{
    report: AuthoritativeReportRecord;
    summary: ApprovedReportSummary;
    approvedSummaryText: string;
    canConfirm: boolean;
    canReadBundle: boolean;
  }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const report = this.getOwnedReportOrNull(viewer, slug);
    if (!report) {
      // Uniform non-oracle denial (SC-10)
      return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
    }
    if (this.revokedSources.has(report.sourceKey)) {
      return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
    }
    const summary = JSON.parse(report.approvedSummaryJson) as ApprovedReportSummary;
    const approvedSummaryText = buildApprovedSummaryText(summary);
    return {
      ok: true,
      report,
      summary,
      approvedSummaryText,
      canConfirm: report.status === "pending",
      canReadBundle: report.status === "pending" || report.status === "active"
    };
  }

  private issueLeaseForReport(viewer: AuthenticatedViewer, report: AuthoritativeReportRecord): ViewerLease {
    const meta = this.store.getInstanceMeta();
    const nowMs = Date.now();
    const leaseExpMs = nowMs + APP_HOSTING_LIMITS.leaseDurationMs;
    const sessExpMs = Date.parse(viewer.sessionExpiresAt);
    const earliestMs = Math.min(leaseExpMs, Number.isFinite(sessExpMs) ? sessExpMs : leaseExpMs);

    return {
      checkedAt: new Date(nowMs).toISOString(),
      earliestExpiry: new Date(earliestMs).toISOString(),
      leaseDurationMs: APP_HOSTING_LIMITS.leaseDurationMs,
      refreshAfterMs: APP_HOSTING_LIMITS.leaseRefreshMs,
      instanceId: meta.instanceId,
      instanceGeneration: meta.instanceGeneration,
      reportId: report.reportId,
      reportVersion: report.version,
      sessionGeneration: viewer.sessionGeneration,
      bindingGeneration: report.bindingGeneration,
      revocationEpoch: meta.revocationEpoch,
      contentDigest: report.contentDigest
    };
  }

  async getAuthorReportBundle(
    viewer: AuthenticatedViewer,
    slug: string
  ): Promise<
    ServiceResult<{
      report: AuthoritativeReportRecord;
      html: string;
      contentDigest: string;
      approvedSummaryText: string;
      summary: ApprovedReportSummary;
      lease: ViewerLease;
    }>
  > {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    if (this.activeReads >= APP_HOSTING_LIMITS.readConcurrency) {
      return { ok: false, status: 429, code: "READ_CONCURRENCY_EXCEEDED", message: "读取并发已满，请稍后重试" };
    }
    this.activeReads += 1;
    try {
      const report = this.getOwnedReportOrNull(viewer, slug);
      if (!report || (report.status !== "pending" && report.status !== "active")) {
        return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
      }
      if (this.revokedSources.has(report.sourceKey)) {
        return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
      }
      if (!viewer.bindingId || viewer.bindingId !== report.bindingId || viewer.bindingGeneration !== report.bindingGeneration) {
        return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
      }

      const html = await this.store.readSnapshotFile(report.snapshotId);
      if (!html) {
        return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
      }
      const actualDigest = sha256Hex(html);
      if (actualDigest !== report.contentDigest) {
        return { ok: false, status: 503, code: "SNAPSHOT_DIGEST_CORRUPTED", message: "快照完整性校验未通过，已阻断展示" };
      }

      const summary = JSON.parse(report.approvedSummaryJson) as ApprovedReportSummary;
      const lease = this.issueLeaseForReport(viewer, report);
      this.store.recordAudit({
        action: "report_bundle_read",
        actorKind: "author",
        actorRef: viewer.authorUid,
        targetRef: report.reportId,
        outcome: "ok"
      });

      return {
        ok: true,
        report,
        html,
        contentDigest: report.contentDigest,
        approvedSummaryText: buildApprovedSummaryText(summary),
        summary,
        lease
      };
    } finally {
      this.activeReads -= 1;
    }
  }

  verifyAuthorLease(
    viewer: AuthenticatedViewer,
    slug: string,
    expectedDigest?: string
  ): ServiceResult<{ lease: ViewerLease }> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const report = this.getOwnedReportOrNull(viewer, slug);
    if (!report || (report.status !== "pending" && report.status !== "active")) {
      return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
    }
    if (this.revokedSources.has(report.sourceKey)) {
      return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
    }
    if (!viewer.bindingId || viewer.bindingId !== report.bindingId || viewer.bindingGeneration !== report.bindingGeneration) {
      return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
    }
    if (expectedDigest && expectedDigest !== report.contentDigest) {
      return { ok: false, status: 409, code: "LEASE_DIGEST_MISMATCH", message: "报告内容摘要已变化，请重新加载" };
    }

    return { ok: true, lease: this.issueLeaseForReport(viewer, report) };
  }

  async performAuthorAction(input: {
    viewer: AuthenticatedViewer;
    slug: string;
    action: "confirm" | "stop" | "delete";
    expectedVersion?: number;
    operationId?: string;
  }): Promise<ServiceResult<{ report: AuthoritativeReportRecord }>> {
    const frozen = this.ensureNotRecoveryFrozen();
    if (frozen) return frozen;

    const report = this.getOwnedReportOrNull(input.viewer, input.slug);
    if (!report) {
      return { ok: false, status: 404, code: "REPORT_UNAVAILABLE", message: "当前不可查看" };
    }

    const opId = input.operationId || `act-${input.action}-${randomUUID()}`;
    const requestDigest = sha256Hex(`${input.slug}|${input.action}`);

    const prevReceipt = this.store.db
      .prepare(
        `SELECT request_digest FROM app_operation_receipts
         WHERE operation_id = ? AND author_uid = ? AND action_kind = ?`
      )
      .get(opId, input.viewer.authorUid, `author_${input.action}`) as { request_digest: string } | undefined;
    if (prevReceipt) {
      if (prevReceipt.request_digest !== requestDigest) {
        return { ok: false, status: 409, code: "OPERATION_ID_CONFLICT", message: "同一操作号参数冲突" };
      }
      const curRow = this.store.db.prepare("SELECT * FROM app_reports WHERE report_id = ?").get(report.reportId) as Record<
        string,
        unknown
      >;
      return { ok: true, report: this.store.mapReportRow(curRow) };
    }

    if (typeof input.expectedVersion === "number" && report.version !== input.expectedVersion) {
      return { ok: false, status: 409, code: "VERSION_CONFLICT", message: "报告状态已更新，请刷新后重试" };
    }

    const now = new Date().toISOString();
    const deadline = new Date(Date.now() + APP_HOSTING_LIMITS.cleanupDeadlineMs).toISOString();

    if (input.action === "confirm") {
      if (report.status !== "pending") {
        return { ok: false, status: 409, code: "CONFIRM_NOT_PENDING", message: "仅待确认状态的报告可执行确认托管" };
      }
      if (this.revokedSources.has(report.sourceKey)) {
        return { ok: false, status: 403, code: "SOURCE_REVOKED", message: "来源权限已收回，不可确认托管" };
      }
      if (
        !input.viewer.bindingId ||
        input.viewer.bindingId !== report.bindingId ||
        input.viewer.bindingGeneration !== report.bindingGeneration
      ) {
        return { ok: false, status: 403, code: "BINDING_INVALID", message: "作者绑定状态无效，不可确认托管" };
      }

      const tx = this.store.db.transaction(() => {
        this.store.db
          .prepare(
            `UPDATE app_reports
             SET status = 'active', version = version + 1, confirmed_at = ?, updated_at = ?
             WHERE report_id = ? AND status = 'pending'`
          )
          .run(now, now, report.reportId);
        this.store.db
          .prepare(
            `INSERT INTO app_operation_receipts (operation_id, author_uid, action_kind, request_digest, result_json, created_at)
             VALUES (?, ?, 'author_confirm', ?, ?, ?)`
          )
          .run(opId, input.viewer.authorUid, requestDigest, JSON.stringify({ reportId: report.reportId }), now);
        this.store.recordAudit({
          action: "report_author_confirm",
          actorKind: "author",
          actorRef: input.viewer.authorUid,
          targetRef: report.reportId,
          operationId: opId,
          outcome: "active"
        });
      });
      tx();
    } else if (input.action === "stop") {
      if (report.status !== "pending" && report.status !== "active" && report.status !== "stopped") {
        return { ok: false, status: 409, code: "STOP_INVALID_STATE", message: "当前状态不可执行停止托管" };
      }
      // Install protection & cut in-flight streams BEFORE committing authoritative denial
      this.cutInflightStreams({ reportId: report.reportId });
      const tx = this.store.db.transaction(() => {
        const epoch = this.store.bumpRevocationEpoch();
        this.store.db
          .prepare(
            `UPDATE app_reports
             SET status = 'stopped', version = version + 1, revocation_epoch = ?,
                 stopped_at = COALESCE(stopped_at, ?), cleanup_deadline = COALESCE(cleanup_deadline, ?), updated_at = ?
             WHERE report_id = ?`
          )
          .run(epoch, now, deadline, now, report.reportId);
        this.store.db
          .prepare(
            `INSERT INTO app_revocation_events (operation_id, scope_kind, target_id, effective_at_t0, cleanup_deadline, reason)
             VALUES (?, 'report', ?, ?, ?, 'author_stop')`
          )
          .run(opId, report.reportId, now, deadline);
        this.store.db
          .prepare(
            `INSERT INTO app_operation_receipts (operation_id, author_uid, action_kind, request_digest, result_json, created_at)
             VALUES (?, ?, 'author_stop', ?, ?, ?)`
          )
          .run(opId, input.viewer.authorUid, requestDigest, JSON.stringify({ reportId: report.reportId }), now);
        this.store.recordAudit({
          action: "report_author_stop",
          actorKind: "author",
          actorRef: input.viewer.authorUid,
          targetRef: report.reportId,
          operationId: opId,
          outcome: "stopped"
        });
      });
      tx();
      this.cutInflightStreams({ reportId: report.reportId });
      await this.store.deleteSnapshotFile(report.snapshotId);
      this.store.db
        .prepare("UPDATE app_reports SET cleanup_verified_at = ? WHERE report_id = ?")
        .run(new Date().toISOString(), report.reportId);
    } else if (input.action === "delete") {
      this.cutInflightStreams({ reportId: report.reportId });
      const tx = this.store.db.transaction(() => {
        const epoch = this.store.bumpRevocationEpoch();
        this.store.db
          .prepare(
            `UPDATE app_reports
             SET status = 'deleted', version = version + 1, revocation_epoch = ?,
                 deleted_at = COALESCE(deleted_at, ?), cleanup_deadline = COALESCE(cleanup_deadline, ?), updated_at = ?
             WHERE report_id = ?`
          )
          .run(epoch, now, deadline, now, report.reportId);
        this.store.db
          .prepare(
            `INSERT INTO app_revocation_events (operation_id, scope_kind, target_id, effective_at_t0, cleanup_deadline, reason)
             VALUES (?, 'report', ?, ?, ?, 'author_delete')`
          )
          .run(opId, report.reportId, now, deadline);
        this.store.db
          .prepare(
            `INSERT INTO app_operation_receipts (operation_id, author_uid, action_kind, request_digest, result_json, created_at)
             VALUES (?, ?, 'author_delete', ?, ?, ?)`
          )
          .run(opId, input.viewer.authorUid, requestDigest, JSON.stringify({ reportId: report.reportId }), now);
        this.store.recordAudit({
          action: "report_author_delete",
          actorKind: "author",
          actorRef: input.viewer.authorUid,
          targetRef: report.reportId,
          operationId: opId,
          outcome: "deleted"
        });
      });
      tx();
      this.cutInflightStreams({ reportId: report.reportId });
      await this.store.deleteSnapshotFile(report.snapshotId);
      this.store.db
        .prepare("UPDATE app_reports SET cleanup_verified_at = ? WHERE report_id = ?")
        .run(new Date().toISOString(), report.reportId);
    }

    const updated = this.store.mapReportRow(
      this.store.db.prepare("SELECT * FROM app_reports WHERE report_id = ?").get(report.reportId) as Record<string, unknown>
    );
    return { ok: true, report: updated };
  }

  // ---------------------------------------------------------------------------
  // 6. Source Revocation (T0 Barrier + 10m Cleanup Queue) & In-Flight Stream Cut
  // ---------------------------------------------------------------------------

  async revokeSourceAuthority(input: {
    ownerActor: string;
    sourceKey: string;
    operationId?: string;
  }): Promise<ServiceResult<{ effectiveAtT0: string; stoppedReports: number; purgedFiles: number }>> {
    const now = new Date().toISOString();
    const deadline = new Date(Date.now() + APP_HOSTING_LIMITS.cleanupDeadlineMs).toISOString();
    const opId = input.operationId || `src-revoke-${randomUUID()}`;

    // 1. Install in-process protection BEFORE authoritative commit
    this.revokedSources.add(input.sourceKey);
    this.cutInflightStreams({ sourceKey: input.sourceKey });
    for (const [k, cand] of this.memoryCandidates.entries()) {
      if (cand.sourceKey === input.sourceKey) this.memoryCandidates.delete(k);
    }

    const affectedSnapshots: Array<{ reportId: string; snapshotId: string }> = [];
    const tx = this.store.db.transaction(() => {
      const epoch = this.store.bumpRevocationEpoch();
      const rows = this.store.db
        .prepare(
          `SELECT report_id, snapshot_id FROM app_reports
           WHERE source_key = ? AND status IN ('draft','pending','active')`
        )
        .all(input.sourceKey) as Array<{ report_id: string; snapshot_id: string }>;

      for (const r of rows) {
        affectedSnapshots.push({ reportId: r.report_id, snapshotId: r.snapshot_id });
        this.store.db
          .prepare(
            `UPDATE app_reports
             SET status = 'stopped', version = version + 1, revocation_epoch = ?,
                 stopped_at = COALESCE(stopped_at, ?), cleanup_deadline = COALESCE(cleanup_deadline, ?), updated_at = ?
             WHERE report_id = ?`
          )
          .run(epoch, now, deadline, now, r.report_id);
      }

      this.store.db
        .prepare("UPDATE app_capture_groups SET revoked_at = COALESCE(revoked_at, ?) WHERE source_key = ?")
        .run(now, input.sourceKey);

      this.store.db
        .prepare(
          `INSERT INTO app_revocation_events (operation_id, scope_kind, target_id, effective_at_t0, cleanup_deadline, reason)
           VALUES (?, 'source', ?, ?, ?, 'source_authority_revoked')`
        )
        .run(opId, input.sourceKey, now, deadline);

      this.store.recordAudit({
        action: "source_authority_revoke",
        actorKind: "owner",
        actorRef: input.ownerActor,
        targetRef: input.sourceKey,
        operationId: opId,
        outcome: "stopped"
      });
    });
    tx();

    // 2. Second cutoff pass + immediate async online payload purge (well within 10m budget)
    this.cutInflightStreams({ sourceKey: input.sourceKey });
    let purgedFiles = 0;
    const purgedAt = new Date().toISOString();
    for (const item of affectedSnapshots) {
      const removed = await this.store.deleteSnapshotFile(item.snapshotId);
      if (removed) purgedFiles += 1;
      this.store.db
        .prepare("UPDATE app_reports SET cleanup_verified_at = ? WHERE report_id = ?")
        .run(purgedAt, item.reportId);
    }
    this.store.db
      .prepare("UPDATE app_revocation_events SET cleanup_completed_at = ? WHERE operation_id = ?")
      .run(purgedAt, opId);

    return {
      ok: true,
      effectiveAtT0: now,
      stoppedReports: affectedSnapshots.length,
      purgedFiles
    };
  }

  regrantSourceAuthority(sourceKey: string): void {
    // Regrant allows NEW captures/reports only; previously stopped/deleted reports NEVER resurrect!
    this.revokedSources.delete(sourceKey);
  }

  registerInflightStream(stream: Omit<TrackedStream, "id" | "epochAtAdmit">): () => void {
    const id = randomUUID();
    const epochAtAdmit = this.store.getInstanceMeta().revocationEpoch;
    this.inflightStreams.set(id, { ...stream, id, epochAtAdmit });
    return () => {
      this.inflightStreams.delete(id);
    };
  }

  cutInflightStreams(filter: { authorUid?: string; reportId?: string; sourceKey?: string }): number {
    let cut = 0;
    for (const [id, stream] of this.inflightStreams.entries()) {
      const matched =
        (filter.authorUid && stream.authorUid === filter.authorUid) ||
        (filter.reportId && stream.reportId === filter.reportId) ||
        (filter.sourceKey && stream.sourceKey === filter.sourceKey);
      if (!matched) continue;
      this.inflightStreams.delete(id);
      cut += 1;
      if (!stream.res.destroyed && !stream.res.writableEnded) {
        stream.res.destroy();
      }
    }
    return cut;
  }

  activeInflightCount(): number {
    return this.inflightStreams.size;
  }
}
