import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getAuditDb } from "../admin/audit.js";
import type { WalTokenRoutePort } from "../admin/tokens.js";
import { buildTokenDisplayHint } from "../admin/token-display-hint.js";
import { TokenExpiryPolicyError } from "../admin/token-expiry-policy.js";
import { resolveMcpEndpoint } from "../runtime-config.js";
import { isTokenExpired } from "../proxy/identity.js";
import { narrowAuthorization } from "../proxy/authorization-barrier.js";
import { describeAgentPrivilege, isGovernanceWalAvailable, tokenOccupiesQuota } from "./eligibility.js";
import { portalWalTokenMutationIdentity } from "./wal-identity.js";
import {
  PORTAL_MAX_ACTIVE_TOKENS,
  assertPortalRenewal,
  resolvePortalIssuedExpiry
} from "./expiry.js";
import {
  dbOutcomesForFilter,
  isTokenHashPrefix,
  mapAuditOutcome,
  projectMemberPermissions,
  sanitizeArgsSummary
} from "./projection.js";
import { requirePortalRead, revalidateMemberRelease } from "./subject.js";
import {
  bumpTokenSetVersion,
  findOwnershipByTokenId,
  getActiveBindingByAccountUid,
  insertOwnership,
  isPortalTokenId,
  listOwnershipByBinding,
  markOwnershipRevoked,
  recordPortalEvent,
  rememberTokenId,
  withPortalWriteLock,
  type PortalBinding,
  type PortalTokenOwnership
} from "./store.js";

export type PortalRoutesOptions = { wal?: WalTokenRoutePort };

function noStore(reply: FastifyReply): void {
  reply.header("Cache-Control", "private, no-store");
}

function hashToken(plain: string): string {
  return "sha256:" + createHash("sha256").update(plain).digest("hex");
}

function hashPrefix(fullHash: string): string {
  return fullHash.slice(0, 19);
}

function publicDecisionReason(raw: unknown, outcome: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  if (text.length > 160 || text.includes("\n") || /compiler|role_ids|SELECT /i.test(text)) {
    return mapAuditOutcome(outcome) === "deny" ? "denied" : null;
  }
  return text;
}

async function currentBinding(accountUid: string): Promise<PortalBinding | undefined> {
  return getActiveBindingByAccountUid(accountUid);
}

async function requireActiveBinding(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ accountUid: string; binding: PortalBinding } | null> {
  const member = await requirePortalRead(request, reply);
  if (!member) return null;
  if (!(await revalidateMemberRelease(request, reply, { accountUid: member.account.account_uid, sessionVersion: member.account.session_version }))) {
    return null;
  }
  const binding = await currentBinding(member.account.account_uid);
  if (!binding || binding.status !== "active") {
    await reply.status(403).send({
      ok: false,
      error: { code: "PORTAL_UNBOUND", message: "当前账号未绑定 Agent，请联系所有者" }
    });
    return null;
  }
  return { accountUid: member.account.account_uid, binding };
}

function clientConfigs(endpoint: string, token: string): Record<string, { label: string; filename: string; snippet: string }> {
  const server = {
    mcpServers: {
      "lucy-data-agent": {
        type: "http",
        url: endpoint,
        headers: { Authorization: `Bearer ${token}` }
      }
    }
  };
  const cursor = {
    mcpServers: {
      "lucy-data-agent": {
        url: endpoint,
        headers: { Authorization: `Bearer ${token}` }
      }
    }
  };
  return {
    claude_desktop: {
      label: "Claude Desktop",
      filename: "claude_desktop_config.json",
      snippet: JSON.stringify(server, null, 2)
    },
    cursor: {
      label: "Cursor",
      filename: "mcp.json",
      snippet: JSON.stringify(cursor, null, 2)
    },
    generic_mcp: {
      label: "通用 MCP",
      filename: "mcp-http.json",
      snippet: JSON.stringify(
        { name: "lucy-data-agent", type: "http", url: endpoint, headers: { Authorization: `Bearer ${token}` } },
        null,
        2
      )
    }
  };
}

export function registerPortalRoutes(app: FastifyInstance, options?: PortalRoutesOptions): void {
  const wal = options?.wal;

  app.get("/api/me/profile", async (request, reply) => {
    noStore(reply);
    const member = await requirePortalRead(request, reply);
    if (!member) return;
    if (!(await revalidateMemberRelease(request, reply, { accountUid: member.account.account_uid, sessionVersion: member.account.session_version }))) {
      return;
    }
    const binding = await currentBinding(member.account.account_uid);
    const walOk = await isGovernanceWalAvailable();
    if (!binding) {
      return {
        ok: true,
        data: {
          id: member.account.id,
          display_name: member.account.display_name,
          role: "member",
          bound_agent: null,
          degraded_reason: "unbound",
          max_active_tokens: PORTAL_MAX_ACTIVE_TOKENS,
          can_issue: false,
          stats: {
            active_tokens: 0,
            expiring_7d: 0,
            quota_occupied: 0,
            tables: null,
            tools: null,
            calls_24h: 0
          }
        }
      };
    }
    const agent = await describeAgentPrivilege(binding.bound_agent_id, wal);
    const paused = !agent?.enabled;
    const owned = (await listOwnershipByBinding(binding.binding_id)).filter((row) => !row.revoked_at);
    const snapshotTokens = agent?.tokens ?? [];
    const activeOwned = owned.filter((row) => {
      const token = snapshotTokens.find((item) => item.hash === row.token_hash);
      return token ? tokenOccupiesQuota(token, Boolean(row.revoked_at)) : false;
    });
    const now = Date.now();
    const expiring = activeOwned.filter((row) => {
      const token = snapshotTokens.find((item) => item.hash === row.token_hash);
      if (!token?.expires_at) return false;
      const ts = Date.parse(token.expires_at);
      return Number.isFinite(ts) && ts > now && ts - now <= 7 * 24 * 60 * 60 * 1000;
    }).length;
    let tables: number | null = null;
    let tools: number | null = null;
    let permissionReason: string | null = null;
    if (!paused && agent) {
      const projected = await projectMemberPermissions(agent.id, false);
      if ("pending" in projected) permissionReason = "pending";
      else if ("unknown" in projected) permissionReason = projected.reason;
      else {
        tables = projected.tableCount;
        tools = projected.toolCount;
      }
    }
    let calls24h = 0;
    try {
      const db = await getAuditDb();
      const ids = owned.map((row) => row.token_id);
      if (ids.length > 0) {
        const placeholders = ids.map(() => "?").join(",");
        const row = db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM access_log
             WHERE user_id = ? AND token_id IN (${placeholders})
               AND ts >= datetime('now','-1 day')`
          )
          .get(binding.bound_agent_id, ...ids) as { cnt: number };
        calls24h = row?.cnt ?? 0;
      }
    } catch {
      calls24h = 0;
    }
    const privileged = Boolean(agent && (agent.holdsWrite || agent.holdsWide || agent.delegated_from));
    const canIssue =
      walOk &&
      Boolean(agent?.enabled) &&
      !privileged &&
      binding.status === "active" &&
      activeOwned.length < PORTAL_MAX_ACTIVE_TOKENS;
    return {
      ok: true,
      data: {
        id: member.account.id,
        display_name: member.account.display_name,
        role: "member",
        bound_agent: agent
          ? { id: agent.id, name: agent.name, enabled: agent.enabled, eligible_for_self_service: !privileged && agent.enabled }
          : { id: binding.bound_agent_id, name: binding.bound_agent_id, enabled: false, eligible_for_self_service: false },
        degraded_reason: !agent ? "agent_missing" : paused ? "agent_disabled" : privileged ? "agent_privileged" : permissionReason,
        max_active_tokens: PORTAL_MAX_ACTIVE_TOKENS,
        can_issue: canIssue,
        stats: {
          active_tokens: paused ? 0 : activeOwned.length,
          expiring_7d: paused ? 0 : expiring,
          quota_occupied: activeOwned.length,
          tables,
          tools,
          calls_24h: calls24h
        }
      }
    };
  });

  app.get("/api/me/tokens", async (request, reply) => {
    noStore(reply);
    const ctx = await requireActiveBinding(request, reply);
    if (!ctx) return;
    const agent = await describeAgentPrivilege(ctx.binding.bound_agent_id, wal);
    const owned = await listOwnershipByBinding(ctx.binding.binding_id);
    const snapshotTokens = agent?.tokens ?? [];
    let lastUsed = new Map<string, string>();
    try {
      const db = await getAuditDb();
      const rows = db
        .prepare(
          `SELECT token_id AS token_id, MAX(ts) AS last_used FROM access_log
           WHERE user_id = ? AND token_id IS NOT NULL GROUP BY token_id`
        )
        .all(ctx.binding.bound_agent_id) as Array<{ token_id: string; last_used: string }>;
      lastUsed = new Map(rows.map((row) => [row.token_id, row.last_used]));
    } catch {
      lastUsed = new Map();
    }
    const tokens = owned.map((row) => {
      const token = snapshotTokens.find((item) => item.hash === row.token_hash);
      const revoked = Boolean(row.revoked_at) || Boolean(token?.durablyRevoked) || !token;
      const expired = token ? isTokenExpired(token.expires_at) : false;
      const status = revoked ? "revoked" : expired ? "expired" : agent && !agent.enabled ? "agent_disabled" : "active";
      return {
        token_id: row.token_id,
        label: row.label,
        device_name: token?.device_name ?? null,
        hash_prefix: hashPrefix(row.token_hash),
        token_hint: token?.token_hint ?? null,
        created: row.created_at,
        expires_at: token?.expires_at ?? null,
        last_used_at: lastUsed.get(row.token_id) ?? null,
        status,
        actions: {
          renew: status === "active" || status === "agent_disabled" ? status === "active" : false,
          revoke: !revoked
        }
      };
    });
    const used = tokens.filter((row) => row.status === "active" || row.status === "agent_disabled").length;
    return {
      ok: true,
      data: {
        max_active_tokens: PORTAL_MAX_ACTIVE_TOKENS,
        used,
        tokens
      }
    };
  });

  app.post<{ Body: { label?: string; device_name?: string; expires_in?: string; expires_at?: string } }>(
    "/api/me/tokens",
    async (request, reply) => {
      noStore(reply);
      const ctx = await requireActiveBinding(request, reply);
      if (!ctx) return;
      if (!(await isGovernanceWalAvailable()) || !wal) {
        return reply.status(503).send({ ok: false, error: { code: "PORTAL_WAL_REQUIRED", message: "门户签发需要治理 WAL" } });
      }
      const label = request.body?.label?.trim() ?? "";
      if (!label) return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "需要凭证标签" } });
      let expires_at: string;
      try {
        expires_at = resolvePortalIssuedExpiry(request.body?.expires_at, request.body?.expires_in);
      } catch (error) {
        const code = error instanceof TokenExpiryPolicyError ? error.code : "EXPIRES_AT_INVALID";
        return reply.status(400).send({
          ok: false,
          error: { code, message: error instanceof Error ? error.message : "有效期无效" }
        });
      }
      const endpoint = resolveMcpEndpoint();
      if (!endpoint.url) {
        return reply.status(503).send({
          ok: false,
          error: { code: "MCP_ENDPOINT_UNAVAILABLE", message: "公开 MCP 地址未配置，本次未签发 Token" }
        });
      }
      return withPortalWriteLock(async () => {
        const binding = await getActiveBindingByAccountUid(ctx.accountUid);
        if (!binding || binding.binding_id !== ctx.binding.binding_id || binding.status !== "active") {
          return reply.status(401).send({ ok: false, error: { code: "AUTH_REQUIRED", message: "会话或绑定已失效" } });
        }
        const agent = await describeAgentPrivilege(binding.bound_agent_id, wal);
        if (!agent) return reply.status(503).send({ ok: false, error: { code: "AGENT_PRIVILEGE_UNAVAILABLE", message: "无法判定 Agent 资格" } });
        if (!agent.enabled) return reply.status(403).send({ ok: false, error: { code: "BOUND_AGENT_DISABLED", message: "绑定 Agent 已禁用，不能签发" } });
        if (agent.holdsWrite || agent.holdsWide || agent.delegated_from) {
          return reply.status(403).send({ ok: false, error: { code: "AGENT_PRIVILEGED_FOR_SELF_SERVICE", message: "高权限 Agent 不能自助签发" } });
        }
        const snapshot = await wal.readSnapshot();
        const walAgent = snapshot?.agents.find((row) => row.id === binding.bound_agent_id);
        if (!walAgent) return reply.status(503).send({ ok: false, error: { code: "WAL_UNAVAILABLE", message: "治理快照不可用" } });
        const owned = (await listOwnershipByBinding(binding.binding_id)).filter((row) => !row.revoked_at);
        const occupying = owned.filter((row) => {
          const token = walAgent.tokens.find((item) => item.hash === row.token_hash);
          return token ? tokenOccupiesQuota(token, false) : false;
        });
        if (occupying.length >= PORTAL_MAX_ACTIVE_TOKENS) {
          return reply.status(409).send({ ok: false, error: { code: "TOKEN_QUOTA_EXCEEDED", message: "每个 Agent 最多 5 枚有效凭证" } });
        }
        const plain = randomBytes(32).toString("hex");
        const tokenHash = hashToken(plain);
        const tokenId = randomUUID();
        const created = new Date().toISOString().slice(0, 10);
        const issueIdentity = portalWalTokenMutationIdentity(ctx.accountUid, "issue", {
          agentId: binding.bound_agent_id,
          label,
          expiresAt: expires_at,
          tokenHash,
          agentObjectVersion: walAgent.objectVersion
        });
        const outcome = await wal.mutateToken({
          ...issueIdentity,
          actor: ctx.accountUid,
          actorIsOwner: false,
          expectedVersion: walAgent.objectVersion,
          change: {
            op: "issue",
            tokenHash,
            agentId: binding.bound_agent_id,
            issuedAt: created,
            expiresAt: expires_at,
            metadata: {
              label,
              token_hint: buildTokenDisplayHint(plain),
              ...(request.body?.device_name ? { device_name: String(request.body.device_name) } : {})
            }
          }
        });
        if (outcome.status !== "committed") {
          return reply.status(outcome.status === "conflict" ? 409 : 503).send({
            ok: false,
            error: { code: "TOKEN_ISSUE_FAILED", message: "签发未完成，请刷新列表后重试" }
          });
        }
        try {
          await insertOwnership({
            token_id: tokenId,
            token_hash: tokenHash,
            account_uid: ctx.accountUid,
            binding_id: binding.binding_id,
            agent_id: binding.bound_agent_id,
            agent_instance_id: binding.agent_instance_id,
            label,
            created_at: new Date().toISOString(),
            revoked_at: null
          });
          rememberTokenId(tokenHash, tokenId);
          await bumpTokenSetVersion(binding.binding_id);
          await recordPortalEvent({
            operation_id: tokenId,
            kind: "issue",
            ts: new Date().toISOString(),
            result: "ok",
            actor_id: ctx.accountUid,
            actor_kind: "member",
            target_agent_id: binding.bound_agent_id,
            binding_id: binding.binding_id,
            token_id: tokenId
          });
        } catch {
          const latest = await wal.readSnapshot();
          const latestAgent = latest?.agents.find((row) => row.id === binding.bound_agent_id);
          const issued = latestAgent?.tokens.find((item) => item.hash === tokenHash);
          if (latestAgent && issued) {
            await wal.mutateToken({
              ...portalWalTokenMutationIdentity(ctx.accountUid, "revoke", {
                tokenHash,
                agentId: binding.bound_agent_id,
                reason: "ownership_commit_failed"
              }),
              actor: ctx.accountUid,
              actorIsOwner: false,
              expectedVersion: latestAgent.objectVersion,
              change: {
                op: "revoke",
                tokenHash,
                expect: { agentId: binding.bound_agent_id, issuedAt: issued.created, expiresAt: issued.expires_at },
                reason: "ownership_commit_failed"
              }
            });
          }
          return reply.status(503).send({
            ok: false,
            error: { code: "TOKEN_OWNERSHIP_PENDING", message: "签发结果不明，请先查看列表并撤销未取到的凭证" }
          });
        }
        const member = request.lucyAdmin?.member;
        if (!member || !(await revalidateMemberRelease(request, reply, {
          accountUid: ctx.accountUid,
          sessionVersion: member.session_version,
          bindingId: binding.binding_id
        }))) {
          return;
        }
        return reply.status(201).send({
          ok: true,
          data: {
            token_id: tokenId,
            token: plain,
            label,
            expires_at,
            hash_prefix: hashPrefix(tokenHash),
            configs: clientConfigs(endpoint.url as string, plain)
          }
        });
      });
    }
  );

  app.patch<{ Params: { tokenId: string }; Body: { expires_at?: string } }>(
    "/api/me/tokens/:tokenId/renew",
    async (request, reply) => {
      noStore(reply);
      const ctx = await requireActiveBinding(request, reply);
      if (!ctx) return;
      const tokenId = request.params.tokenId;
      if (!isPortalTokenId(tokenId)) {
        return reply.status(400).send({ ok: false, error: { code: "TOKEN_ID_INVALID", message: "凭证标识格式无效" } });
      }
      if (!wal) return reply.status(503).send({ ok: false, error: { code: "PORTAL_WAL_REQUIRED", message: "门户续期需要治理 WAL" } });
      const expiresAtRaw = request.body?.expires_at;
      if (!expiresAtRaw) return reply.status(400).send({ ok: false, error: { code: "EXPIRES_AT_REQUIRED", message: "续期只接受 expires_at" } });
      let nextExpiry: string;
      try {
        nextExpiry = resolvePortalIssuedExpiry(expiresAtRaw, undefined);
      } catch (error) {
        return reply.status(400).send({
          ok: false,
          error: { code: error instanceof TokenExpiryPolicyError ? error.code : "EXPIRES_AT_INVALID", message: error instanceof Error ? error.message : "有效期无效" }
        });
      }
      return withPortalWriteLock(async () => {
        const owned = await findOwnershipByTokenId(tokenId);
        if (!owned || owned.binding_id !== ctx.binding.binding_id || owned.account_uid !== ctx.accountUid) {
          return reply.status(404).send({ ok: false, error: { code: "TOKEN_NOT_FOUND", message: "凭证不存在" } });
        }
        if (owned.revoked_at) return reply.status(409).send({ ok: false, error: { code: "TOKEN_REVOKED", message: "已撤销凭证不可续期" } });
        const agent = await describeAgentPrivilege(ctx.binding.bound_agent_id, wal);
        if (!agent?.enabled) return reply.status(403).send({ ok: false, error: { code: "BOUND_AGENT_DISABLED", message: "绑定 Agent 已禁用，不能续期" } });
        if (agent.holdsWrite || agent.holdsWide || agent.delegated_from) {
          return reply.status(403).send({ ok: false, error: { code: "AGENT_PRIVILEGED_FOR_SELF_SERVICE", message: "高权限 Agent 不能自助续期" } });
        }
        const snapshot = await wal.readSnapshot();
        const walAgent = snapshot?.agents.find((row) => row.id === ctx.binding.bound_agent_id);
        const token = walAgent?.tokens.find((item) => item.hash === owned.token_hash);
        if (!walAgent || !token) return reply.status(503).send({ ok: false, error: { code: "TOKEN_OWNERSHIP_UNPROVEN", message: "无法证明凭证归属" } });
        try {
          assertPortalRenewal(token.expires_at, nextExpiry);
        } catch (error) {
          const err = error as { status?: number; code?: string; message?: string };
          return reply.status(err.status ?? 400).send({ ok: false, error: { code: err.code ?? "EXPIRES_AT_INVALID", message: err.message ?? "续期无效" } });
        }
        const outcome = await wal.mutateToken({
          ...portalWalTokenMutationIdentity(ctx.accountUid, "renew", {
            tokenId,
            tokenHash: owned.token_hash,
            expiresAt: nextExpiry,
            agentObjectVersion: walAgent.objectVersion
          }),
          actor: ctx.accountUid,
          actorIsOwner: false,
          expectedVersion: walAgent.objectVersion,
          change: {
            op: "renew",
            tokenHash: owned.token_hash,
            expect: { agentId: ctx.binding.bound_agent_id, issuedAt: token.created, expiresAt: token.expires_at },
            expiresAt: nextExpiry
          }
        });
        if (outcome.status !== "committed" && outcome.status !== "replayed") {
          return reply.status(409).send({ ok: false, error: { code: "TOKEN_RENEW_FAILED", message: "续期未完成" } });
        }
        await bumpTokenSetVersion(ctx.binding.binding_id);
        await recordPortalEvent({
          operation_id: `${tokenId}:renew`,
          kind: "renew",
          ts: new Date().toISOString(),
          result: "ok",
          actor_id: ctx.accountUid,
          actor_kind: "member",
          target_agent_id: ctx.binding.bound_agent_id,
          binding_id: ctx.binding.binding_id,
          token_id: tokenId
        });
        return { ok: true, data: { token_id: tokenId, expires_at: nextExpiry } };
      });
    }
  );

  app.delete<{ Params: { tokenId: string } }>("/api/me/tokens/:tokenId", async (request, reply) => {
    noStore(reply);
    const ctx = await requireActiveBinding(request, reply);
    if (!ctx) return;
    const tokenId = request.params.tokenId;
    if (!isPortalTokenId(tokenId)) {
      return reply.status(400).send({ ok: false, error: { code: "TOKEN_ID_INVALID", message: "凭证标识格式无效" } });
    }
    if (!wal) return reply.status(503).send({ ok: false, error: { code: "PORTAL_WAL_REQUIRED", message: "门户撤销需要治理 WAL" } });
    return withPortalWriteLock(async () => {
      const owned = await findOwnershipByTokenId(tokenId);
      if (!owned || owned.binding_id !== ctx.binding.binding_id || owned.account_uid !== ctx.accountUid) {
        return reply.status(404).send({ ok: false, error: { code: "TOKEN_NOT_FOUND", message: "凭证不存在" } });
      }
      if (owned.revoked_at) return reply.status(204).send();
      const snapshot = await wal.readSnapshot();
      const walAgent = snapshot?.agents.find((row) => row.id === ctx.binding.bound_agent_id);
      const token = walAgent?.tokens.find((item) => item.hash === owned.token_hash);
      if (!walAgent) return reply.status(503).send({ ok: false, error: { code: "TOKEN_OWNERSHIP_UNPROVEN", message: "无法证明凭证归属" } });
      if (token) {
        const outcome = await wal.mutateToken({
          ...portalWalTokenMutationIdentity(ctx.accountUid, "revoke", {
            tokenId,
            tokenHash: owned.token_hash,
            agentObjectVersion: walAgent.objectVersion
          }),
          actor: ctx.accountUid,
          actorIsOwner: false,
          expectedVersion: walAgent.objectVersion,
          change: {
            op: "revoke",
            tokenHash: owned.token_hash,
            expect: { agentId: ctx.binding.bound_agent_id, issuedAt: token.created, expiresAt: token.expires_at },
            reason: "member_revoke"
          }
        });
        if (outcome.status !== "committed" && outcome.status !== "replayed") {
          return reply.status(503).send({ ok: false, error: { code: "TOKEN_REVOKE_PENDING", message: "撤销尚未完成" } });
        }
      }
      await markOwnershipRevoked(tokenId, new Date().toISOString());
      await bumpTokenSetVersion(ctx.binding.binding_id);
      try {
        await narrowAuthorization({ kind: "subjects", agentIds: [ctx.binding.bound_agent_id], tokenHashes: [owned.token_hash] });
      } catch {
        // barrier best-effort after durable revoke; WAL already recorded revocation
      }
      await recordPortalEvent({
        operation_id: `${tokenId}:revoke`,
        kind: "revoke",
        ts: new Date().toISOString(),
        result: "ok",
        actor_id: ctx.accountUid,
        actor_kind: "member",
        target_agent_id: ctx.binding.bound_agent_id,
        binding_id: ctx.binding.binding_id,
        token_id: tokenId
      });
      return reply.status(204).send();
    });
  });

  app.get("/api/me/permissions", async (request, reply) => {
    noStore(reply);
    const ctx = await requireActiveBinding(request, reply);
    if (!ctx) return;
    const agent = await describeAgentPrivilege(ctx.binding.bound_agent_id, wal);
    if (!agent) return reply.status(503).send({ ok: false, error: { code: "PERMISSIONS_UNAVAILABLE", message: "权限快照不可用" } });
    const projected = await projectMemberPermissions(agent.id, !agent.enabled);
    if ("pending" in projected) {
      return reply.status(503).send({ ok: false, error: { code: "PERMISSIONS_PENDING", message: "权限正在发布，请稍后重试" } });
    }
    if ("unknown" in projected) {
      return { ok: true, data: { basis: "committed", state: "unknown", reason: projected.reason, tableCount: null, toolCount: null, resources: [], tools: { query: [], semanticRead: [], wikiRead: [], write: [], meta: [] } } };
    }
    return { ok: true, data: projected };
  });

  app.get<{
    Querystring: {
      from?: string;
      to?: string;
      tool?: string;
      outcome?: string;
      token_hash_prefix?: string;
      limit?: string;
      cursor?: string;
    };
  }>("/api/me/audit", async (request, reply) => {
    noStore(reply);
    const ctx = await requireActiveBinding(request, reply);
    if (!ctx) return;
    const limitRaw = request.query.limit ?? "50";
    const limit = Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return reply.status(400).send({ ok: false, error: { code: "LIMIT_INVALID", message: "limit 须为 1–200" } });
    }
    const from = request.query.from?.trim() ?? "";
    const to = request.query.to?.trim() ?? "";
    if (from && !Number.isFinite(Date.parse(from))) {
      return reply.status(400).send({ ok: false, error: { code: "FROM_INVALID", message: "from 须为 UTC 时间" } });
    }
    if (to && !Number.isFinite(Date.parse(to))) {
      return reply.status(400).send({ ok: false, error: { code: "TO_INVALID", message: "to 须为 UTC 时间" } });
    }
    const outcomeFilter = request.query.outcome?.trim() ?? "";
    const mapped = dbOutcomesForFilter(outcomeFilter);
    if (outcomeFilter && mapped === null) {
      return reply.status(400).send({ ok: false, error: { code: "OUTCOME_INVALID", message: "结果筛选值无效" } });
    }
    const prefix = request.query.token_hash_prefix?.trim() ?? "";
    if (prefix && !isTokenHashPrefix(prefix)) {
      return reply.status(400).send({ ok: false, error: { code: "TOKEN_PREFIX_INVALID", message: "凭证前缀格式无效" } });
    }
    const owned = await listOwnershipByBinding(ctx.binding.binding_id);
    const tokenIds = owned.map((row) => row.token_id);
    if (tokenIds.length === 0) {
      return { ok: true, data: { rows: [], next_cursor: null } };
    }
    let cursorTs: string | null = null;
    let cursorId: number | null = null;
    let cutoffId: number | null = null;
    if (request.query.cursor) {
      try {
        const parsed = JSON.parse(Buffer.from(request.query.cursor, "base64url").toString("utf8")) as {
          binding_id?: string;
          ts?: string;
          id?: number;
          cutoff?: number;
          from?: string;
          to?: string;
          tool?: string;
          outcome?: string;
          prefix?: string;
        };
        if (parsed.binding_id !== ctx.binding.binding_id) {
          return reply.status(400).send({ ok: false, error: { code: "CURSOR_INVALID", message: "游标与当前绑定批次不匹配" } });
        }
        if (
          (parsed.from ?? "") !== from
          || (parsed.to ?? "") !== to
          || (parsed.tool ?? "") !== (request.query.tool ?? "")
          || (parsed.outcome ?? "") !== outcomeFilter
          || (parsed.prefix ?? "") !== prefix
        ) {
          return reply.status(400).send({ ok: false, error: { code: "CURSOR_INVALID", message: "游标与当前筛选条件不匹配" } });
        }
        cursorTs = parsed.ts ?? null;
        cursorId = parsed.id ?? null;
        cutoffId = parsed.cutoff ?? null;
      } catch {
        return reply.status(400).send({ ok: false, error: { code: "CURSOR_INVALID", message: "游标无效" } });
      }
    }
    const db = await getAuditDb();
    const placeholders = tokenIds.map(() => "?").join(",");
    const where: string[] = [`user_id = ?`, `token_id IN (${placeholders})`];
    const params: unknown[] = [ctx.binding.bound_agent_id, ...tokenIds];
    if (from) {
      where.push("ts >= ?");
      params.push(from);
    }
    if (to) {
      where.push("ts < ?");
      params.push(to);
    }
    if (request.query.tool) {
      where.push("tool = ?");
      params.push(request.query.tool);
    }
    if (mapped === "unknown") {
      where.push(`(outcome IS NULL OR outcome NOT IN ('ok','denied','error','budget_stop'))`);
    } else if (Array.isArray(mapped)) {
      where.push(`outcome IN (${mapped.map(() => "?").join(",")})`);
      params.push(...mapped);
    }
    if (prefix) {
      where.push("token_hash_prefix = ?");
      params.push(prefix);
    }
    if (cutoffId != null) {
      where.push("id <= ?");
      params.push(cutoffId);
    }
    if (cursorTs && cursorId != null) {
      where.push("(ts < ? OR (ts = ? AND id < ?))");
      params.push(cursorTs, cursorTs, cursorId);
    }
    const rows = db
      .prepare(
        `SELECT id, ts, tool, outcome, eval_mark, tables, token_hash_prefix, args_summary, args_truncated, decision_reason
         FROM access_log WHERE ${where.join(" AND ")}
         ORDER BY ts DESC, id DESC LIMIT ?`
      )
      .all(...params, limit + 1) as Array<Record<string, unknown>>;
    const page = rows.slice(0, limit);
    const firstCutoff = cutoffId ?? (page[0] ? Number(page[0].id) : null);
    const agent = await describeAgentPrivilege(ctx.binding.bound_agent_id, wal);
    const projected = agent ? await projectMemberPermissions(agent.id, !agent.enabled) : { unknown: true as const, reason: "permissions_unreadable" };
    const allowedTables = "resources" in projected
      ? new Set(projected.resources.map((item) => item.sourceName))
      : null;
    const data = page.map((row) => {
      const summary = sanitizeArgsSummary(row.args_summary, row.args_truncated);
      const rawTables = typeof row.tables === "string" ? row.tables.split(",").map((item) => item.trim()).filter(Boolean) : [];
      const tables = allowedTables
        ? rawTables.filter((name) => allowedTables.has(name) || [...allowedTables].some((allowed) => name.endsWith(`.${allowed}`) || name === allowed))
        : [];
      const tablesHidden = rawTables.length > 0 && tables.length !== rawTables.length;
      return {
        ts: row.ts,
        tool: row.tool,
        outcome: mapAuditOutcome(row.outcome),
        eval_mark: row.eval_mark === 1 ? true : row.eval_mark === 0 ? false : null,
        tables,
        tables_note: tablesHidden || !allowedTables ? "tables_unverified" : null,
        token_hash_prefix: row.token_hash_prefix,
        args_summary: summary.summary,
        args_truncated: summary.truncated,
        args_note: summary.note ?? null,
        reason: publicDecisionReason(row.decision_reason, row.outcome)
      };
    });
    const last = page[page.length - 1];
    const next =
      rows.length > limit && last
        ? Buffer.from(
            JSON.stringify({
              binding_id: ctx.binding.binding_id,
              ts: last.ts,
              id: last.id,
              cutoff: firstCutoff,
              from,
              to,
              tool: request.query.tool ?? "",
              outcome: outcomeFilter,
              prefix
            })
          ).toString("base64url")
        : null;
    return { ok: true, data: { rows: data, next_cursor: next } };
  });
}
