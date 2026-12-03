import { createHash, randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { stringifySafe } from "../yaml-safe";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  recheckRolesAgentWriteAccess,
  runRolesAgentPublishWindow
} from "./access-roles-agent-concurrent-edit.js";
import { auditedWriteFile, beginConfigAuditIntent, completeConfigAuditTerminal } from "./config-audit-write.js";
import { markAccessRecoveryRequired } from "../access-recovery.js";
import { withDisplayWriteBarrier } from "../display-generation.js";
import { adminListPageErrorBody, parseAdminListPageQuery, sliceAdminListPage } from "./admin-list-pagination.js";
import { resolveProjectRoot } from "../project.js";
import { roleSetHasWaveAWriteBinding } from "./req0161-first-grant.js";
import { getAuditDb } from "./audit.js";
import type { TokenUsageSnapshot, YamlAccessConfig, YamlToken, YamlUser } from "./agents.js";
import { getLastBusinessUseMap, getLastUsedMap } from "./agents.js";
import {
  evaluateAccessGovernanceGate,
  evaluateGovernanceOverride,
  recordAccessGovernanceGateEvent,
  type AccessGovernanceApprover,
  type AccessGovernanceGateDecision,
  type AccessGovernanceOverrideRequest
} from "../access-governance-gate.js";
import { resolveRoleIds } from "../proxy/acl.js";
import { invalidateAccessConfigCache, isTokenExpired } from "../proxy/identity.js";
import { narrowAuthorization, tokenHashPrefixOf } from "../proxy/authorization-barrier.js";
import { actorIdFromRequest, requireOwnerForOps } from "../auth/guard.js";
import { auditActorFields, trustedActorFromRequest } from "../security/request-actor.js";
import {
  assertStrictExtension,
  expiryNormalizedEqual,
  normalizeNewTokenExpiry,
  resolveIssuedTokenExpiry,
  TokenExpiryPolicyError
} from "./token-expiry-policy.js";
import { buildTokenDisplayHint, isValidTokenDisplayHint } from "./token-display-hint.js";
import { resolveMcpEndpoint } from "../runtime-config.js";
import { buildClientConfigs } from "../../src/lib/setupAssistant.js";

const ACCESS_YAML_REL = "webui/config/access.yaml";

function hashToken(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

/** Token 签发/续期的响应头口径；recheck 的第二道 auth 钩会以 no-store 覆盖，须在复核后重施。 */
function applyTokenCredentialNoStoreHeaders(reply: FastifyReply): void {
  reply.header("Cache-Control", "private, no-store");
  reply.header("Pragma", "no-cache");
  reply.header("Expires", "0");
}

/**
 * REQ-0161（Spec `lucy-20261202-lucy-config-control-plane-role-spec` §5.1，复审 1）—
 * 目标 Agent 按**共享窗口内最新已提交 ACL** 解析全部正式 Role（多角色并集、
 * 无 `delegated_from` 同样判定、停用 Agent 也不豁免），以
 * `roleSetHasWaveAWriteBinding` 的**结构精确声明域**口径判定是否绑定任一项
 * Wave-1 控制面写授权：同一条 grant 同时列出写工具名、覆盖资产种类并给出显式
 * 连接清单（无通配、非 `read_only`）即计为绑定，**即使该连接当前不在 ktx.yaml**
 * （休眠声明不可绕开管理面门禁）；复制候选与真实 MCP 执行仍按实际连接精确核对。
 */
function agentHoldsWaveAWriteGrant(config: YamlAccessConfig, user: YamlUser): boolean {
  const resolved = resolveRoleIds(user);
  if (!resolved.ok || resolved.roleIds.length === 0) return false;
  return roleSetHasWaveAWriteBinding(config, resolved.roleIds);
}

/** access.yaml 当前字节是否仍等于写入前快照（先态可证明），用于区分「未落盘」与「未知闭环」。 */
async function accessYamlMatchesPriorBytes(projectRoot: string, priorRaw: string): Promise<boolean> {
  try {
    return (await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf-8")) === priorRaw;
  } catch {
    return false;
  }
}

/**
 * REQ-0161（复审 3）— W-A 凭据模糊失败的统一收束：先持久精确恢复标记，再写终态；
 * 标记未能持久化时保持原 durable pending 意图（进程内 latch 已关闭，重启后由
 * pending 收束），不提前终结意图、不声明成功。
 */
async function markWaveARecoveryOrKeepPending(
  projectRoot: string,
  markerReason: string
): Promise<boolean> {
  try {
    await markAccessRecoveryRequired(projectRoot, { reason: markerReason });
    return true;
  } catch {
    return false;
  }
}

type TokenListRow = {
  hashPrefix: string;
  tokenHint: string | null;
  label: string;
  created: string;
  expires_at: string | null;
  device_name: string | null;
  agent: { id: string; name: string; enabled: boolean; roles: string[] };
  last_used?: string;
  last_business_use?: string;
  last_tool?: string;
  last_outcome?: string;
  last_ip?: string | null;
  last_user_agent?: string | null;
  last_client?: string | null;
  last_client_version?: string | null;
  last_device_name_seen?: string | null;
  distinct_ips_7d?: number;
  status: "available" | "expired" | "agent_disabled";
};

/** Same non-sensitive row as GET /api/admin/tokens. Never includes plaintext. */
export function projectTokenListRow(
  user: YamlUser,
  token: YamlToken,
  nowMs: number,
  usage?: TokenUsageSnapshot,
  lastBusinessUse?: string
): TokenListRow {
  const hashPrefix = token.hash ? token.hash.slice(0, 19) : "";
  const isAgentEnabled = user.enabled !== false;
  const resolvedRoles = resolveRoleIds(user);
  const expired = isTokenExpired(token.expires_at, nowMs);
  let status: TokenListRow["status"] = "available";
  if (!isAgentEnabled) status = "agent_disabled";
  else if (expired) status = "expired";
  return {
    hashPrefix,
    tokenHint: isValidTokenDisplayHint(token.token_hint) ? token.token_hint : null,
    label: token.label,
    created: token.created,
    expires_at: token.expires_at ?? null,
    device_name: token.device_name ?? null,
    agent: {
      id: user.id,
      name: user.name || user.id,
      enabled: isAgentEnabled,
      roles: resolvedRoles.ok ? resolvedRoles.roleIds : []
    },
    last_used: usage?.lastUsed,
    last_business_use: lastBusinessUse,
    last_tool: usage?.lastTool,
    last_outcome: usage?.lastOutcome,
    last_ip: usage?.lastIp ?? null,
    last_user_agent: usage?.lastUserAgent ?? null,
    last_client: usage?.lastClient ?? null,
    last_client_version: usage?.lastClientVersion ?? null,
    last_device_name_seen: usage?.lastDeviceNameSeen ?? null,
    distinct_ips_7d: usage?.distinctIps7d,
    status
  };
}

function defaultActor(request?: FastifyRequest): AccessGovernanceApprover {
  return {
    actorKind: "admin",
    actorId: request ? actorIdFromRequest(request) : "local-admin",
    identityProvider: "webui-local"
  };
}

async function commitPolicyRuntimeAck(content: string): Promise<{
  policyVersion: string;
  policyRuntimeAck: boolean;
  runtimeAck: boolean;
}> {
  const {
    commitEffectivePolicy,
    computeAccessConfigDigest,
    evaluateRuntimeAck
  } = await import("../proxy/acl.js");
  const expectedDigest = computeAccessConfigDigest(
    parse(content) as Parameters<typeof computeAccessConfigDigest>[0]
  );
  const status = await commitEffectivePolicy();
  const policyRuntimeAck = evaluateRuntimeAck(status, expectedDigest);
  return {
    policyVersion: status.policyVersion,
    policyRuntimeAck,
    runtimeAck: policyRuntimeAck
  };
}

async function writeGateTrace(
  decision: AccessGovernanceGateDecision,
  override: { ok: boolean } | undefined,
  overrideRequest: AccessGovernanceOverrideRequest | undefined,
  actor: AccessGovernanceApprover
): Promise<void> {
  try {
    const db = await getAuditDb();
    recordAccessGovernanceGateEvent({
      database: db,
      decision,
      overrideEvaluation: override ? { ok: override.ok } : undefined,
      overrideRequest,
      actor
    });
  } catch (error) {
    // Hot store failure is non-fatal, but the missing Trace / Evidence chain
    // must be visible to operators.
    console.error("[lucy-admin] failed to write access governance gate trace", {
      targetKind: decision.targetKind,
      targetId: decision.targetId ?? null,
      traceId: decision.traceId,
      decision: decision.decision,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

/**
 * Read the recent access_log call count for an Agent. Used to escalate
 * Token creation to P1 review when the Agent is high-traffic. Returns 0
 * when the audit db is unavailable (e.g. unit tests with a mocked
 * `getAuditDb`); the gate then classifies the Token as P0/P2 only based on
 * its own inputs.
 */
async function agentCallsLast7d(userId: string): Promise<number> {
  try {
    const db = await getAuditDb();
    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM access_log
         WHERE user_id = ? AND ts >= datetime('now','-7 days')`
      )
      .get(userId) as { cnt: number | null } | undefined;
    return row?.cnt ?? 0;
  } catch {
    return 0;
  }
}

export function registerTokenRoutes(app: FastifyInstance) {
  // GET /api/admin/tokens
  app.get<{
    Querystring: {
      userId?: string;
      search?: string;
      status?: "all" | "available" | "expired" | "agent_disabled";
      page?: string;
      pageSize?: string;
    };
  }>("/api/admin/tokens", async (request, reply) => {
    const pageParsed = parseAdminListPageQuery(request.query);
    if (!pageParsed.ok) {
      return reply.status(400).send(adminListPageErrorBody(pageParsed));
    }
    const projectRoot = await resolveProjectRoot();
    const filePath = path.join(projectRoot, ACCESS_YAML_REL);
    let config: YamlAccessConfig = { users: [] };
    try {
      const raw = await readFile(filePath, "utf-8");
      config = parse(raw) as YamlAccessConfig;
      if (!config.users) config.users = [];
    } catch {
      config = { users: [] };
    }

    const users = config.users || [];
    const userIds = users.map((u) => u.id);
    const [lastUsedMap, lastBusinessUseMap] = await Promise.all([
      getLastUsedMap(userIds),
      getLastBusinessUseMap(userIds)
    ]);

    const now = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    type TokenInventoryItem = {
      hashPrefix: string;
      /** Spec lucy-20261102-token-display-hint — human核对片段；非法／缺失为 null。 */
      tokenHint: string | null;
      label: string;
      created: string;
      expires_at: string | null;
      device_name: string | null;
      agent: {
        id: string;
        name: string;
        enabled: boolean;
        roles: string[];
      };
      /** 最近 MCP 访问 — any access_log row for this token. */
      last_used?: string;
      /**
       * Spec 189 §6 — 最近业务使用: the latest Default Usage Call of this
       * token. Protocol traffic and default-view-excluded eval probes do not
       * update it.
       */
      last_business_use?: string;
      last_tool?: string;
      last_outcome?: string;
      last_ip?: string | null;
      last_user_agent?: string | null;
      last_client?: string | null;
      last_client_version?: string | null;
      last_device_name_seen?: string | null;
      distinct_ips_7d?: number;
      status: "available" | "expired" | "agent_disabled";
    };

    const allTokens: TokenInventoryItem[] = [];

    for (const user of users) {
      const userUsage = lastUsedMap.get(user.id);
      const userBusinessUse = lastBusinessUseMap.get(user.id);

      for (const t of user.tokens || []) {
        const hashPrefix = t.hash ? t.hash.slice(0, 19) : "";
        const usage = hashPrefix ? userUsage?.get(hashPrefix) : undefined;
        allTokens.push(
          projectTokenListRow(user, t, now, usage, userUsage ? userBusinessUse?.get(hashPrefix) : undefined)
        );
      }
    }

    const totalTokens = allTokens.length;
    const availableTokens = allTokens.filter((t) => t.status === "available").length;
    // Spec 189 §6 — "近 7 天业务活跃 Token" is judged by the **business use**
    // time. A token whose only recent traffic was a handshake or a
    // default-view-excluded eval probe is not business-active, even though
    // `last_used` (最近 MCP 访问) is recent.
    const activeLast7dTokens = allTokens.filter((t) => {
      if (!t.last_business_use) return false;
      const ts = Date.parse(t.last_business_use);
      return !Number.isNaN(ts) && now - ts <= sevenDaysMs;
    }).length;
    const expiringSoonTokens = allTokens.filter((t) => {
      if (t.status !== "available" || !t.expires_at) return false;
      const ts = Date.parse(t.expires_at);
      return !Number.isNaN(ts) && ts > now && ts - now <= thirtyDaysMs;
    }).length;
    const expiredTokens = allTokens.filter((t) => t.status === "expired").length;

    let filtered = allTokens;
    const { userId, search, status } = request.query || {};

    if (userId) {
      filtered = filtered.filter((t) => t.agent.id === userId);
    }
    if (status && status !== "all") {
      filtered = filtered.filter((t) => t.status === status);
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (t) =>
          t.label.toLowerCase().includes(q) ||
          (t.device_name && t.device_name.toLowerCase().includes(q)) ||
          t.agent.id.toLowerCase().includes(q) ||
          t.agent.name.toLowerCase().includes(q) ||
          t.agent.roles.some((r) => r.toLowerCase().includes(q)) ||
          (t.last_device_name_seen && t.last_device_name_seen.toLowerCase().includes(q)) ||
          (t.last_client && t.last_client.toLowerCase().includes(q)) ||
          (t.tokenHint && t.tokenHint.toLowerCase().includes(q))
      );
    }

    const paged = sliceAdminListPage(filtered, pageParsed.page, pageParsed.pageSize);
    return {
      ok: true,
      data: {
        tokens: paged.items,
        page: paged.page,
        stats: {
          totalTokens,
          availableTokens,
          activeLast7dTokens,
          expiringSoonTokens,
          expiredTokens
        }
      }
    };
  });

  // POST /api/admin/agents/:userId/tokens
  app.post<{
    Params: { userId: string };
    Body: {
      dryRun?: boolean;
      label: string;
      device_name?: string | null;
      expires_at?: string;
      expires_in?: string;
      includeClientConfigs?: boolean;
      override?: AccessGovernanceOverrideRequest;
    };
  }>("/api/admin/agents/:userId/tokens", async (request, reply) => {
    const t0 = Date.now();
    const { userId } = request.params;
    const { label } = request.body ?? {};
    const deviceNameRaw = request.body?.device_name;
    const dryRun = request.body?.dryRun === true;
    const includeClientConfigs = request.body?.includeClientConfigs === true;
    applyTokenCredentialNoStoreHeaders(reply);

    let expires_at: string;
    try {
      expires_at = resolveIssuedTokenExpiry(request.body?.expires_at, request.body?.expires_in, t0);
    } catch (error) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: error instanceof TokenExpiryPolicyError ? error.code : "EXPIRES_AT_INVALID",
          message: error instanceof Error ? error.message : "expires_at invalid"
        }
      });
    }

    if (!label || typeof label !== "string" || label.trim().length === 0) {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "label is required" } });
    }

    const deviceName =
      typeof deviceNameRaw === "string" && deviceNameRaw.trim().length > 0
        ? deviceNameRaw.trim().slice(0, 128)
        : null;

    const projectRoot = await resolveProjectRoot();
    const executeIssue = async (reply: FastifyReply) => {
      const filePath = path.join(projectRoot, ACCESS_YAML_REL);
      const raw = await readFile(filePath, "utf-8");
      const config = parse(raw) as YamlAccessConfig;
      if (!config.users) config.users = [];

      const userIndex = config.users.findIndex((u) => u.id === userId);
      if (userIndex === -1) {
        return reply.status(404).send({ ok: false, error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` } });
      }

      const user = config.users[userIndex];

      // REQ-0161 §5.1 — 绑定 Wave-1 写授权的 Agent 的 Token 仅所有者可签发：
      // 门禁先于重复标签提示与任何签发写入，避免向运维泄露既有凭据信息。
      const holdsWaveAWrite = agentHoldsWaveAWriteGrant(config, user);
      if (holdsWaveAWrite) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可为绑定控制面写授权的 Agent 签发 Token"))) return;
      }

      const taken = user.tokens.find((t) => t.label === label);
      if (taken) {
        const [lastUsedMap, lastBusinessUseMap] = await Promise.all([
          getLastUsedMap([user.id]),
          getLastBusinessUseMap([user.id])
        ]);
        const hashPrefix = taken.hash ? taken.hash.slice(0, 19) : "";
        const usage = hashPrefix ? lastUsedMap.get(user.id)?.get(hashPrefix) : undefined;
        const businessUse = lastUsedMap.get(user.id) ? lastBusinessUseMap.get(user.id)?.get(hashPrefix) : undefined;
        return reply.status(409).send({
          ok: false,
          error: {
            code: "TOKEN_LABEL_TAKEN",
            message: `Token label '${label}' already exists for this agent`,
            detail: {
              existingToken: projectTokenListRow(user, taken, Date.now(), usage, businessUse)
            }
          }
        });
      }

      // L25-16 / G13 — 为**已有委托**的 Agent 签发 Token 必须 owner：
      // 否则 operator 可以借「委托链」给一个已被委托的 Agent 增发凭证，
      // 而该 Agent 的控制面操作将以 owner 身份生效。
      if (user.delegated_from) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可为已有委托的 Agent 签发 Token"))) return;
      }

      // Access Governance Gate — Token create escalates to P1 when the
      // owning Agent is high-traffic. We feed the gate an empty `newValue`
      // so the rules that look at sources / roles stay neutral; the high-
      // traffic P1 trigger is the only signal we expect here.
      const callsLast7d = await agentCallsLast7d(userId);
      const gate = evaluateAccessGovernanceGate({
        targetKind: "token",
        targetId: `${userId}:${label}`,
        newValue: { userId, label, hashPrefix: null },
        highTrafficCalls7d: callsLast7d
      });

      if (dryRun) {
        return {
          ok: true,
          data: {
            dryRun: true,
            gate,
            proposed: {
              userId,
              label,
              device_name: deviceName,
              expires_at
            }
          }
        };
      }

      if (gate.decision === "block") {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_BLOCKED",
            message: "Access Governance Gate blocked this token create",
            detail: { gate }
          }
        });
      }

      if (gate.decision === "override_required") {
        const override = evaluateGovernanceOverride(request.body?.override, gate);
        if (!override.ok) {
          await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
          return reply.status(409).send({
            ok: false,
            error: {
              code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
              message: `Override required: ${override.reason ?? "missing override fields"}`,
              detail: { gate, override }
            }
          });
        }
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
      } else {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      }

      let clientConfigEndpoint: string | undefined;
      if (includeClientConfigs) {
        const endpoint = resolveMcpEndpoint();
        if (endpoint.status !== "configured" || !endpoint.url) {
          return reply.status(503).send({
            ok: false,
            error: {
              code: "MCP_ENDPOINT_UNAVAILABLE",
              message: "公开 MCP 地址未配置为可签发端点，本次未签发 Token",
              detail: { status: endpoint.status, diagnostics: endpoint.diagnostics }
            }
          });
        }
        clientConfigEndpoint = endpoint.url;
      }

      // Full plaintext only in the HTTP response; YAML may store fixed truncation hint.
      const plainToken = randomBytes(32).toString("hex");
      const tokenHash = hashToken(plainToken);
      const tokenHint = buildTokenDisplayHint(plainToken);
      const created = new Date().toISOString().slice(0, 10);

      const newToken = {
        hash: tokenHash,
        label,
        created,
        token_hint: tokenHint,
        ...(deviceName ? { device_name: deviceName } : {}),
        expires_at
      };

      const updatedUser = { ...user, tokens: [...user.tokens, newToken] };
      const newUsers = [...config.users];
      newUsers[userIndex] = updatedUser;
      const newConfig: YamlAccessConfig = { ...config, users: newUsers };
      const content = stringifySafe(newConfig, { lineWidth: 0 });

      // REQ-0161 §5.2.4（复审 3）— W-1 写授权凭据：先持久化意图，再写 ACL，再确认
      // 运行态，最后写终态；运行确认前不交付明文（不回包 token/hash/clientConfigs、
      // 不声明完成）。模糊失败分两类收束：写入字节级未落盘 ⇒ 先态可证明，按
      // rolled_back 终态返回（不留凭据行）；磁盘已经为候选或不可证明 ⇒ 先持久精确
      // 恢复标记、再写终态；标记未能持久化时保留原 durable pending 意图，重启后由
      // pending 意图收束，任何路径都不交付明文。
      if (holdsWaveAWrite) {
        const oldSummary = { tokenCount: user.tokens.length };
        const newSummary = {
          tokenCount: updatedUser.tokens.length,
          label,
          device_name: deviceName,
          hashPrefix: tokenHash.slice(0, 19),
          token_hint: tokenHint,
          expires_at
        };
        const intent = await beginConfigAuditIntent(
          projectRoot,
          ACCESS_YAML_REL,
          {
            enabled: true,
            changeType: "token_create",
            assetKind: "governance",
            ...auditActorFields(trustedActorFromRequest(request)),
            source: "admin_tokens_api",
            targetId: userId,
            oldSummary,
            newSummary
          },
          { newText: content }
        );
        if (intent.intentId === undefined) {
          return reply.status(500).send({
            ok: false,
            error: {
              code: "AUDIT_INTENT_UNAVAILABLE",
              message: "签发意图未能持久化，未写入任何凭据或配置"
            }
          });
        }
        const intentId = intent.intentId;
        try {
          const runtime = await withDisplayWriteBarrier(["P"], async () => {
            await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, undefined, {
              intentId,
              deferTerminal: true
            });
            invalidateAccessConfigCache();
            return commitPolicyRuntimeAck(content);
          });
          if (runtime.runtimeAck !== true) {
            throw new Error("runtime ack not confirmed for Wave-1 credential issue");
          }
          await completeConfigAuditTerminal(intentId, { writeStatus: "committed", oldSummary, newSummary });
          return {
            ok: true,
            data: {
              written: true,
              token: plainToken,
              hash: tokenHash,
              token_hint: tokenHint,
              label,
              device_name: deviceName,
              created,
              expires_at,
              ...runtime,
              gate,
              ...(clientConfigEndpoint
                ? { clientConfigs: buildClientConfigs(clientConfigEndpoint, plainToken) }
                : {})
            }
          };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          if (await accessYamlMatchesPriorBytes(projectRoot, raw)) {
            // 写入未落盘：先态可证明，等价于可证明回滚，终态记 failed 即可。
            await completeConfigAuditTerminal(intentId, { writeStatus: "failed", errorReason: reason }).catch(
              () => undefined
            );
            return reply.status(503).send({
              ok: false,
              error: {
                code: "RUNTIME_ACK_FAILED",
                message: "凭据未写入、配置保持签发前状态，明文未交付；请重试签发",
                detail: { label, expires_at, runtimeAck: false }
              }
            });
          }
          const marked = await markWaveARecoveryOrKeepPending(projectRoot, `token_create_unconfirmed:${userId}:${label}`);
          if (!marked) {
            // 标记未持久化：保留 pending 意图，重启后凭 pending 收束。
            return reply.status(503).send({
              ok: false,
              error: {
                code: "ACCESS_RECOVERY_REQUIRED",
                message: "凭据写入闭环不可证明且恢复标记未能持久化；实例已按待恢复处理，请完成既有恢复核验",
                detail: { label, expires_at, runtimeAck: false, recoveryRequired: true }
              }
            });
          }
          await completeConfigAuditTerminal(intentId, { writeStatus: "failed", errorReason: reason }).catch(
            () => undefined
          );
          return reply.status(503).send({
            ok: false,
            error: {
              code: "ACCESS_RECOVERY_REQUIRED",
              message:
                "凭据可能已写入但运行策略未确认，控制面写授权明文凭据不在未确认时交付；" +
                "实例已标记访问配置待恢复，请完成既有恢复核验后吊销该凭据并由所有者重新签发",
              detail: { label, expires_at, runtimeAck: false, recoveryRequired: true }
            }
          });
        }
      }

      // Spec 174 §3.2 — display barrier spans write + runtime commit.
      const runtime = await withDisplayWriteBarrier(["P"], async () => {
        await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, {
          enabled: true,
          changeType: "token_create",
          assetKind: "governance",
          ...auditActorFields(trustedActorFromRequest(request)),
          source: "admin_tokens_api",
          targetId: userId,
          oldSummary: { tokenCount: user.tokens.length },
          newSummary: {
            tokenCount: updatedUser.tokens.length,
            label,
            device_name: deviceName,
            hashPrefix: tokenHash.slice(0, 19),
            token_hint: tokenHint,
            expires_at
          }
        });
        invalidateAccessConfigCache();
        return commitPolicyRuntimeAck(content);
      });

      return {
        ok: true,
        data: {
          written: true,
          token: plainToken,
          hash: tokenHash,
          token_hint: tokenHint,
          label,
          device_name: deviceName,
          created,
          expires_at,
          ...runtime,
          gate,
          ...(clientConfigEndpoint
            ? { clientConfigs: buildClientConfigs(clientConfigEndpoint, plainToken) }
            : {})
        }
      };
    };
    // REQ-0161 §5.2 — 预览不进共享窗口；提交动作与 Role/Agent 共用 agent_save 发布窗口，
    // 窗口起于读取当前配置与委托 owner 复核之前，覆盖写盘与运行态确认。
    return dryRun
      ? executeIssue(reply)
      : runRolesAgentPublishWindow("agent_save", projectRoot, reply, async (deferred) => {
          // REQ-0161 §5.2 — 共享窗口内先重读当前管理员权限与待恢复状态，再执行签发。
          if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
          // 复核钩的第二道 auth 会以 no-store 覆盖响应头，复核通过后按原口径重施。
          applyTokenCredentialNoStoreHeaders(deferred);
          return executeIssue(deferred);
        });
  });

  // DELETE /api/admin/agents/:userId/tokens/:label
  app.delete<{
    Params: { userId: string; label: string };
    Body?: { override?: AccessGovernanceOverrideRequest };
  }>("/api/admin/agents/:userId/tokens/:label", async (request, reply) => {
    const { userId, label } = request.params;
    const projectRoot = await resolveProjectRoot();
    const executeRevoke = async (reply: FastifyReply) => {
      const filePath = path.join(projectRoot, ACCESS_YAML_REL);
      const raw = await readFile(filePath, "utf-8");
      const config = parse(raw) as YamlAccessConfig;
      if (!config.users) config.users = [];

      const userIndex = config.users.findIndex((u) => u.id === userId);
      if (userIndex === -1) {
        return reply.status(404).send({ ok: false, error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` } });
      }

      const user = config.users[userIndex];

      // REQ-0161 §5.1 — 绑定 Wave-1 写授权的 Agent 的 Token 仅所有者可吊销：
      // 门禁先于凭据存在性提示与任何吊销写入。
      const holdsWaveAWrite = agentHoldsWaveAWriteGrant(config, user);
      if (holdsWaveAWrite) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可吊销绑定控制面写授权的 Agent 的 Token"))) return;
      }

      const token = user.tokens.find((t) => t.label === label);
      if (!token) {
        return reply.status(404).send({ ok: false, error: { code: "TOKEN_NOT_FOUND", message: `Token '${label}' not found` } });
      }

      // Access Governance Gate — Token revoke is a P2 cleanup. We still
      // classify so the trace / evidence chain captures the decision.
      const gate = evaluateAccessGovernanceGate({
        targetKind: "token",
        targetId: `${userId}:${label}`
      });

      if (gate.decision === "block") {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_BLOCKED",
            message: "Access Governance Gate blocked this token revoke",
            detail: { gate }
          }
        });
      }

      if (gate.decision === "override_required") {
        const override = evaluateGovernanceOverride(request.body?.override, gate);
        if (!override.ok) {
          await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
          return reply.status(409).send({
            ok: false,
            error: {
              code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
              message: `Override required: ${override.reason ?? "missing override fields"}`,
              detail: { gate, override }
            }
          });
        }
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
      } else {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      }

      const revokedAt = new Date().toISOString();

      const updatedUser = { ...user, tokens: user.tokens.filter((t) => t.label !== label) };
      const newUsers = [...config.users];
      newUsers[userIndex] = updatedUser;
      const newConfig: YamlAccessConfig = { ...config, users: newUsers };
      const content = stringifySafe(newConfig, { lineWidth: 0 });

      // REQ-0161 §5.2.4 — W-1 写授权凭据吊销：先持久化意图，再持久化吊销（吊销失败
      // 不推进 ACL/授权），再更新 ACL、确认运行策略并使会话失效，最后写持久终态。
      // 吊销一旦持久绝不回滚；运行/审计闭环失败标记精确恢复状态并阻断受影响写。
      if (holdsWaveAWrite) {
        const oldSummary = { tokenCount: user.tokens.length, label, hashPrefix: token.hash.slice(0, 19) };
        const newSummary = { tokenCount: updatedUser.tokens.length, label };
        const intent = await beginConfigAuditIntent(
          projectRoot,
          ACCESS_YAML_REL,
          {
            enabled: true,
            changeType: "token_revoke",
            assetKind: "governance",
            ...auditActorFields(trustedActorFromRequest(request)),
            source: "admin_tokens_api",
            targetId: userId,
            oldSummary,
            newSummary
          },
          { newText: content }
        );
        if (intent.intentId === undefined) {
          return reply.status(500).send({
            ok: false,
            error: { code: "AUDIT_INTENT_UNAVAILABLE", message: "吊销意图未能持久化，未执行任何吊销或配置变更" }
          });
        }
        const intentId = intent.intentId;

        // 不可撤销一步：吊销落盘。失败时尚无任何配置变更，闭环可证明，直接失败返回。
        try {
          const db = await getAuditDb();
          db.prepare("INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)").run(
            token.hash, revokedAt, "manual_revoke"
          );
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          await completeConfigAuditTerminal(intentId, { writeStatus: "failed", errorReason: reason }).catch(
            () => undefined
          );
          return reply.status(500).send({
            ok: false,
            error: { code: "TOKEN_REVOKE_WRITE_FAILED", message: "吊销未能持久化，未推进 ACL 或运行授权" }
          });
        }

        const failUnconfirmedRevoke = async (cause: unknown): Promise<unknown> => {
          const reason = cause instanceof Error ? cause.message : String(cause);
          // 尽力先收窄会话：吊销不回滚，已吊销 Token 必须继续拒绝。
          try {
            const revokedHash = tokenHashPrefixOf(token);
            await narrowAuthorization({
              kind: "subjects",
              agentIds: revokedHash ? [] : [userId],
              tokenHashes: revokedHash ? [revokedHash] : []
            });
          } catch {
            // 收窄失败并入待恢复闭环。
          }
          // 复审 3：先持久精确恢复标记，再写终态；标记失败保留原 durable pending。
          const marked = await markWaveARecoveryOrKeepPending(projectRoot, `token_revoke_unconfirmed:${userId}:${label}`);
          if (marked) {
            await completeConfigAuditTerminal(intentId, { writeStatus: "failed", errorReason: reason }).catch(
              () => undefined
            );
          }
          return reply.status(503).send({
            ok: false,
            error: {
              code: "ACCESS_RECOVERY_REQUIRED",
              message: "吊销已持久但未能确认运行终态，实例已标记访问配置待恢复；请完成既有恢复核验后重试",
              detail: { label, runtimeAck: false, recoveryRequired: true }
            }
          });
        };

        let runtime: Awaited<ReturnType<typeof commitPolicyRuntimeAck>>;
        try {
          runtime = await withDisplayWriteBarrier(["P"], async () => {
            await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, undefined, {
              intentId,
              deferTerminal: true
            });
            invalidateAccessConfigCache();
            return commitPolicyRuntimeAck(content);
          });
        } catch (error) {
          return failUnconfirmedRevoke(error);
        }
        if (runtime.runtimeAck !== true) {
          return failUnconfirmedRevoke(new Error("runtime ack not confirmed for Wave-1 credential revoke"));
        }
        try {
          const revokedHash = tokenHashPrefixOf(token);
          await narrowAuthorization({
            kind: "subjects",
            agentIds: revokedHash ? [] : [userId],
            tokenHashes: revokedHash ? [revokedHash] : []
          });
        } catch (error) {
          return failUnconfirmedRevoke(error);
        }
        try {
          await completeConfigAuditTerminal(intentId, { writeStatus: "committed", oldSummary, newSummary });
        } catch (error) {
          return failUnconfirmedRevoke(error);
        }
        return { ok: true, data: { written: true, revokedAt, ...runtime, gate } };
      }

      // Write revoked_tokens to sqlite — must succeed before yaml is updated
      const db = await getAuditDb();
      db.prepare("INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)").run(
        token.hash, revokedAt, "manual_revoke"
      );

      // Spec 174 §3.2 — display barrier spans write + runtime commit.
      const runtime = await withDisplayWriteBarrier(["P"], async () => {
        await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, {
          enabled: true,
          changeType: "token_revoke",
          assetKind: "governance",
          ...auditActorFields(trustedActorFromRequest(request)),
          source: "admin_tokens_api",
          targetId: userId,
          oldSummary: { tokenCount: user.tokens.length, label, hashPrefix: token.hash.slice(0, 19) },
          newSummary: { tokenCount: updatedUser.tokens.length, label }
        });
        invalidateAccessConfigCache();
        const committed = await commitPolicyRuntimeAck(content);
        // T04-3 / Spec §3.3 — revocation is durable (revoked_tokens + access.yaml) and
        // committed; cancel this Token's in-flight work before reporting success.
        const revokedHash = tokenHashPrefixOf(token);
        await narrowAuthorization({
          kind: "subjects",
          agentIds: revokedHash ? [] : [userId],
          tokenHashes: revokedHash ? [revokedHash] : []
        });
        return committed;
      });

      return { ok: true, data: { written: true, revokedAt, ...runtime, gate } };
    };
    // REQ-0161 §5.2 — 吊销与 Role/Agent 共用 agent_save 发布窗口，覆盖吊销落盘、
    // ACL 更新与运行态确认完成。
    return runRolesAgentPublishWindow("agent_save", projectRoot, reply, async (deferred) => {
      // REQ-0161 §5.2 — 共享窗口内先重读当前管理员权限与待恢复状态，再执行吊销。
      if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
      return executeRevoke(deferred);
    });
  });

  // POST /api/admin/agents/:userId/tokens/:label/renew
  // Spec lucy-20261101-token-renewal — extend expires_at only; no plaintext rotation.
  app.post<{
    Params: { userId: string; label: string };
    Body: {
      dryRun?: boolean;
      repair?: boolean;
      expires_at: string;
      override?: AccessGovernanceOverrideRequest;
    };
  }>("/api/admin/agents/:userId/tokens/:label/renew", async (request, reply) => {
    const { userId, label } = request.params;
    const dryRun = request.body?.dryRun === true;
    const repairRequested = request.body?.repair === true;
    applyTokenCredentialNoStoreHeaders(reply);

    let expires_at: string;
    try {
      expires_at = normalizeNewTokenExpiry(request.body?.expires_at);
    } catch (error) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: error instanceof TokenExpiryPolicyError ? error.code : "EXPIRES_AT_INVALID",
          message: error instanceof Error ? error.message : "expires_at invalid"
        }
      });
    }

    const projectRoot = await resolveProjectRoot();
    const executeRenew = async (reply: FastifyReply) => {
      const filePath = path.join(projectRoot, ACCESS_YAML_REL);
      const raw = await readFile(filePath, "utf-8");
      const config = parse(raw) as YamlAccessConfig;
      if (!config.users) config.users = [];

      const userIndex = config.users.findIndex((u) => u.id === userId);
      if (userIndex === -1) {
        return reply.status(404).send({
          ok: false,
          error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` }
        });
      }

      const user = config.users[userIndex];

      // REQ-0161 §5.1 — 绑定 Wave-1 写授权的 Agent 的 Token 仅所有者可续期：
      // 门禁先于凭据存在性提示、吊销核对与任何状态写入。
      const holdsWaveAWrite = agentHoldsWaveAWriteGrant(config, user);
      if (holdsWaveAWrite) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可续期绑定控制面写授权的 Agent 的 Token"))) return;
      }

      const token = user.tokens.find((t) => t.label === label);
      if (!token) {
        return reply.status(404).send({
          ok: false,
          error: { code: "TOKEN_NOT_FOUND", message: `Token '${label}' not found` }
        });
      }

      let revokedHit = false;
      try {
        const db = await getAuditDb();
        const row = db
          .prepare("SELECT 1 AS hit FROM revoked_tokens WHERE token_hash = ?")
          .get(token.hash) as { hit?: number } | undefined;
        revokedHit = Boolean(row);
      } catch (error) {
        return reply.status(500).send({
          ok: false,
          error: {
            code: "REVOKED_LOOKUP_FAILED",
            message: error instanceof Error ? error.message : "revoked_tokens lookup failed"
          }
        });
      }
      if (revokedHit) {
        return reply.status(409).send({
          ok: false,
          error: {
            code: "TOKEN_REVOKED_NOT_RENEWABLE",
            message: "已撤销的 Token 不能续期"
          }
        });
      }

      if (user.delegated_from) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可为已有委托的 Agent 续期 Token"))) {
          return;
        }
      }

      // Repair is only the ack/runtime retry: disk already equals the request AND
      // the client sets body.repair. An equal expiry without that flag is not an
      // extension (SC-14) and must not succeed as an empty write.
      const diskEqualsRequested = expiryNormalizedEqual(token.expires_at ?? null, expires_at);
      const isRepair = diskEqualsRequested && repairRequested;
      if (!isRepair) {
        try {
          assertStrictExtension(token.expires_at ?? null, expires_at);
        } catch (error) {
          return reply.status(400).send({
            ok: false,
            error: {
              code: error instanceof TokenExpiryPolicyError ? error.code : "EXPIRES_AT_NOT_EXTENDED",
              message: error instanceof Error ? error.message : "expires_at must extend"
            }
          });
        }
      }

      const callsLast7d = await agentCallsLast7d(userId);
      const gate = evaluateAccessGovernanceGate({
        targetKind: "token",
        targetId: `${userId}:${label}`,
        newValue: { userId, label, hashPrefix: token.hash.slice(0, 19) },
        highTrafficCalls7d: callsLast7d
      });

      const oldExpires = token.expires_at ?? null;

      if (dryRun) {
        return {
          ok: true,
          data: {
            dryRun: true,
            gate,
            proposed: {
              userId,
              label,
              expires_at,
              old_expires_at: oldExpires,
              repair: isRepair
            }
          }
        };
      }

      if (gate.decision === "block") {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_BLOCKED",
            message: "Access Governance Gate blocked this token renew",
            detail: { gate }
          }
        });
      }

      if (gate.decision === "override_required") {
        const override = evaluateGovernanceOverride(request.body?.override, gate);
        if (!override.ok) {
          await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
          return reply.status(409).send({
            ok: false,
            error: {
              code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
              message: `Override required: ${override.reason ?? "missing override fields"}`,
              detail: { gate, override }
            }
          });
        }
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
      } else {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      }

      const updatedTokens = user.tokens.map((t) =>
        t.label === label ? { ...t, expires_at } : t
      );
      const updatedUser = { ...user, tokens: updatedTokens };
      const newUsers = [...config.users];
      newUsers[userIndex] = updatedUser;
      const newConfig: YamlAccessConfig = { ...config, users: newUsers };
      const content = stringifySafe(newConfig, { lineWidth: 0 });

      // REQ-0161 §5.2.4 — W-1 写授权凭据续期：意图先行，ACL 与运行确认后写终态。
      // 运行态或审计闭环失败属于未知闭环：标记恢复状态并阻断受影响写，不走普通
      // repair 快路，不声明成功。
      if (holdsWaveAWrite) {
        const oldSummary = { label, hashPrefix: token.hash.slice(0, 19), expires_at: oldExpires };
        const newSummary = { label, hashPrefix: token.hash.slice(0, 19), expires_at, repair: isRepair };
        const intent = await beginConfigAuditIntent(
          projectRoot,
          ACCESS_YAML_REL,
          {
            enabled: true,
            changeType: "token_renew",
            assetKind: "governance",
            ...auditActorFields(trustedActorFromRequest(request)),
            source: "admin_tokens_api",
            targetId: userId,
            oldSummary,
            newSummary
          },
          { newText: content }
        );
        if (intent.intentId === undefined) {
          return reply.status(500).send({
            ok: false,
            error: { code: "AUDIT_INTENT_UNAVAILABLE", message: "续期意图未能持久化，未写入任何凭据或配置" }
          });
        }
        const intentId = intent.intentId;
        try {
          const runtime = await withDisplayWriteBarrier(["P"], async () => {
            await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, undefined, {
              intentId,
              deferTerminal: true
            });
            invalidateAccessConfigCache();
            return commitPolicyRuntimeAck(content);
          });
          if (runtime.runtimeAck !== true) {
            throw new Error("runtime ack not confirmed for Wave-1 credential renew");
          }
          await completeConfigAuditTerminal(intentId, { writeStatus: "committed", oldSummary, newSummary });
          return {
            ok: true,
            data: {
              written: true,
              label,
              old_expires_at: oldExpires,
              expires_at,
              repair: isRepair,
              ...runtime,
              gate
            }
          };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          // 复审 3：先持久精确恢复标记，再写终态；标记失败保留原 durable pending。
          const marked = await markWaveARecoveryOrKeepPending(projectRoot, `token_renew_unconfirmed:${userId}:${label}`);
          if (marked) {
            await completeConfigAuditTerminal(intentId, { writeStatus: "failed", errorReason: reason }).catch(
              () => undefined
            );
          }
          return reply.status(503).send({
            ok: false,
            error: {
              code: "ACCESS_RECOVERY_REQUIRED",
              message: "续期未能确认运行终态，实例已标记访问配置待恢复；请完成既有恢复核验后由所有者重试",
              detail: { label, runtimeAck: false, recoveryRequired: true }
            }
          });
        }
      }

      try {
        const runtime = await withDisplayWriteBarrier(["P"], async () => {
          await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, {
            enabled: true,
            changeType: "token_renew",
            assetKind: "governance",
            ...auditActorFields(trustedActorFromRequest(request)),
            source: "admin_tokens_api",
            targetId: userId,
            oldSummary: {
              label,
              hashPrefix: token.hash.slice(0, 19),
              expires_at: oldExpires
            },
            newSummary: {
              label,
              hashPrefix: token.hash.slice(0, 19),
              expires_at,
              repair: isRepair
            }
          });
          invalidateAccessConfigCache();
          return commitPolicyRuntimeAck(content);
        });

        if (!runtime.runtimeAck) {
          return reply.status(503).send({
            ok: false,
            error: {
              code: "RUNTIME_ACK_FAILED",
              message: "Token expiry updated but runtime ack failed; retry renew with the same expires_at",
              detail: {
                expires_at,
                runtimeAck: false,
                repairSuggested: true
              }
            }
          });
        }

        return {
          ok: true,
          data: {
            written: true,
            label,
            old_expires_at: oldExpires,
            expires_at,
            repair: isRepair,
            ...runtime,
            gate
          }
        };
      } catch (error) {
        return reply.status(500).send({
          ok: false,
          error: {
            code: "TOKEN_RENEW_WRITE_FAILED",
            message: error instanceof Error ? error.message : "token renew write failed",
            detail: {
              expires_at,
              runtimeAck: false,
              repairSuggested: true
            }
          }
        });
      }
    };
    // REQ-0161 §5.2 — 续期与 Role/Agent 共用 agent_save 发布窗口，覆盖吊销核对、
    // ACL 更新与运行态确认完成；预览不进窗口。
    return dryRun
      ? executeRenew(reply)
      : runRolesAgentPublishWindow("agent_save", projectRoot, reply, async (deferred) => {
          // REQ-0161 §5.2 — 共享窗口内先重读当前管理员权限与待恢复状态，再执行续期。
          if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
          // 复核钩的第二道 auth 会以 no-store 覆盖响应头，复核通过后按原口径重施。
          applyTokenCredentialNoStoreHeaders(deferred);
          return executeRenew(deferred);
        });
  });
}
