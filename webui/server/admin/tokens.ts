import { createHash, randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseAccessYamlDocument, stringifyAccessYamlDocument } from "../yaml-parse-async.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  recheckRolesAgentWriteAccess,
  runRolesAgentPublishWindow
} from "./access-roles-agent-concurrent-edit.js";
import { auditedWriteFile, beginConfigAuditIntent, completeConfigAuditTerminal } from "./config-audit-write.js";
import { markAccessRecoveryRequired } from "../access-recovery.js";
import { withDisplayWriteBarrier } from "../display-generation.js";
import { adminListPageErrorBody, parseAdminListPageQuery, sliceAdminListPage } from "./admin-list-pagination.js";
import { readConnections, resolveProjectRoot } from "../project.js";
import { roleSetHasControlPlaneWriteBinding } from "./req0161-first-grant.js";
import {
  ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE,
  rolesTouchAllEnabledWidePackage,
  widePackageOptionsFromConnections
} from "./all-enabled-wide-package.js";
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
import { auditActorFields, stableWalOperationActorKey, trustedActorFromRequest } from "../security/request-actor.js";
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
import { DEFAULT_BRAND_SLUG, readBrandingState } from "../branding.js";
import { sha256Hex, stableJson } from "../config-digest.js";
import type { WalTokenChange } from "../access-store/wal-joint-rows.js";
import {
  DEFAULT_TOKEN_PROTOCOLS,
  evaluateDataApiDeploymentStatus,
  normalizeTokenProtocols,
  protocolsInclude,
  TokenProtocolError,
  type TokenProtocol
} from "../access-store/token-protocols.js";
import {
  computeIssuanceRequestDigestV2,
  type IssuanceCommitTransitionOutcome,
  type ListTokenIssuancesResult,
  type ReserveIssuanceParams,
  type TokenIssuancePublicView,
  type TokenIssuanceRow
} from "../access-store/wal-token-issuances.js";

const ACCESS_YAML_REL = "webui/config/access.yaml";

function hashToken(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

async function brandedClientConfigs(endpoint: string, token: string) {
  const projectRoot = await resolveProjectRoot();
  const state = await readBrandingState(projectRoot);
  const brandSlug =
    state.status === "corrupted" || state.status === "unreadable" ? DEFAULT_BRAND_SLUG : state.view.brandSlug;
  return buildClientConfigs(endpoint, token, undefined, brandSlug);
}

/** Token 签发/续期的响应头口径；recheck 的第二道 auth 钩会以 no-store 覆盖，须在复核后重施。 */
function applyTokenCredentialNoStoreHeaders(reply: FastifyReply): void {
  reply.header("Cache-Control", "private, no-store");
  reply.header("Pragma", "no-cache");
  reply.header("Expires", "0");
}

/**
 * REQ-0161 §5.1／§5.2.1 + REQ-0170 SC-21 —
 * 目标 Agent 按**共享窗口内最新已提交 ACL** 解析全部正式 Role（多角色并集），
 * 以统一控制面写权谓词（Wave-1 ∪ 概念写，`write: true`）判定是否绑定有效写授权。
 */
function agentHoldsControlPlaneWriteGrant(config: YamlAccessConfig, user: YamlUser): boolean {
  const resolved = resolveRoleIds(user);
  if (!resolved.ok || resolved.roleIds.length === 0) return false;
  return roleSetHasControlPlaneWriteBinding(config, resolved.roleIds);
}

/** REQ-0170 SC-06 — Agent 是否绑定全启用表／等价宽包。 */
async function agentHoldsAllEnabledWidePackage(
  config: YamlAccessConfig,
  user: YamlUser
): Promise<boolean> {
  const resolved = resolveRoleIds(user);
  if (!resolved.ok || resolved.roleIds.length === 0) return false;
  const projectRoot = await resolveProjectRoot();
  const wideOptions = widePackageOptionsFromConnections(await readConnections(projectRoot));
  return rolesTouchAllEnabledWidePackage(config.roles, resolved.roleIds, wideOptions);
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
  protocols: readonly TokenProtocol[];
  protocols_corrupted?: boolean;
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
    protocols: token.protocols_corrupted
      ? []
      : (token.protocols && token.protocols.length > 0 ? [...token.protocols] : [...DEFAULT_TOKEN_PROTOCOLS]),
    ...(token.protocols_corrupted ? { protocols_corrupted: true } : {}),
    status
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * REQ-0171 T09 / REQ-0161 §5.2 — 可选的显式 WAL 路由端口。
 *
 * 默认（未注入端口）行为与既有 access.yaml 路径字节级一致；唯有当集成方在
 * 路由注册处显式传入 `options.wal` 时，规范化请求才改经 WAL 执行：
 * GET /api/admin/tokens（快照/凭据读）、POST issue、DELETE revoke、
 * POST renew（被端口精确覆盖的原子签发/吊销/续期）。既有的持久化意图/回滚
 * 收束路径（REQ-0161 §5.2.4）只在缺省模式下存在，WAL 模式一律不经 yaml 写。
 *
 * 端口合同（lead 以 WalAccessWriteService 接线时须满足）：
 * - `readSnapshot` 返回 WAL 读连接上**已提交、经校验**的快照；
 *   `holdsWaveAWrite` 必须由端口按 REQ-0161 §5.2.1 统一写权谓词
 *   （`hasEffectiveControlPlaneWriteGrant`：Wave-1 ∪ 概念写）就已提交 Role 集求值；
 *   `holdsAllEnabledWide` **必填 boolean**，按 REQ-0170 SC-06 宽包判定（结构
 *   `lucy_admin`／`catalog_bound+*`，或覆盖全部业务连接的 catalog_bound）；不允许
 *   第二套匹配规则。字段缺失／非 boolean 与 snapshot null 同口径：路由 503
 *   fail-closed，禁止 `Boolean(undefined)→false` 放行运维签发／续期／吊销；
 *   `objectVersion` 为该 Agent 行当前已提交的 object_version。返回 null 或
 *   抛错即视为 WAL 不可用：路由一律 503 安全失败，绝不回退文件源，也绝不
 *   冒称空清单。
 * - `mutateToken` 一次性原子提交（全有或全无）所覆盖的签发/吊销/续期，仅携带
 *   哈希（绝不含明文）；`change` 的结构即 access-store 的 `WalTokenChange`，
 *   端口内部以其构造 `prepareWalJointRows` 的 `tokens[]`。
 * - 幂等：`operationId` + `actor` + `requestDigest` 唯一标识一次规范请求；
 *   同一三元组的重放必须返回前次已证明的命运（已提交 ⇒ `replayed`，回显同一
 *   非敏感结果，且回显绝不含明文），不得二次生效；异名同 ID ⇒ `conflict`。
 * - `expectedVersion` 是快照读出的目标 Agent object_version；端口须把它连同
 *   `change` 内封存的旧行身份作为 CAS 基线，无法证明先态时返回 `conflict`。
 *   `forbidden` / `joint_commit_rejected` 对应内核的同源拒绝。
 * - `unavailable` 只允许在可证明未发生任何持久写入时返回；提交中途的不确定
 *   失败应由操作认领核对命运，不得谎报 unavailable。
 * - 回执里的 `ack` 为运行策略确认；`null` 表示该确认不在本端口证明范围——
 *   真实 WAL 持久化与运行确认（含会话收窄、ACL 缓存失效）由写管线另行承担，
 *   本路由 WAL 分支不直接调用 `narrowAuthorization` / `invalidateAccessConfigCache`。
 *
 * 生命周期口径：expires 策略、校验与字段语义完全沿用现有实现，WAL 分支不做
 * 任何变更；仅当端口返回 `committed` / `replayed`（可证明已提交）路由才交付
 * 结果；明文只在首次成功签发（`committed`）的响应中按既有策略交付一次，
 * 绝不进入持久重放回执或日志。
 */
export interface WalTokenSnapshotToken {
  readonly hash: string;
  readonly label: string;
  readonly created: string;
  readonly expires_at: string | null;
  readonly token_hint: string | null;
  readonly device_name: string | null;
  readonly protocols?: readonly TokenProtocol[];
  readonly protocols_corrupted?: boolean;
  /** 端口联查持久吊销记录的结果；缺省视为 false（WAL 语义下已吊销行通常已不可见）。 */
  readonly durablyRevoked?: boolean;
}

export interface WalTokenSnapshotAgent {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly roles: readonly string[];
  readonly delegated_from?: string;
  /** 见 `WalTokenRoutePort` 合同：§5.2.1 统一控制面写权谓词的求值结论。 */
  readonly holdsWaveAWrite: boolean;
  /**
   * REQ-0170 SC-06 — 绑定全启用表／等价宽包。端口合同必填；路由侧缺失即 503
   * fail-closed，不得当作 false。
   */
  readonly holdsAllEnabledWide: boolean;
  /** 该 Agent 行当前已提交的 object_version（路由原样回传为期望版本）。 */
  readonly objectVersion: number;
  readonly tokens: readonly WalTokenSnapshotToken[];
}

export interface WalTokenSnapshot {
  readonly agents: readonly WalTokenSnapshotAgent[];
}

export interface WalTokenPolicyAck {
  readonly policyVersion: string;
  readonly policyRuntimeAck: boolean;
}

/** 已提交事实的非敏感回显；绝不含明文。 */
export interface WalTokenMutationResult {
  readonly agentId: string;
  readonly label: string;
  readonly hashPrefix?: string;
  readonly expires_at?: string | null;
  readonly revokedAt?: string;
}

export type WalTokenMutationConflictReason = "object_version_changed" | "forbidden" | "joint_commit_rejected";

type WalTokenMutationApplied<S extends "committed" | "replayed"> = {
  readonly status: S;
  readonly policyRev: number;
  readonly ack: WalTokenPolicyAck | null;
  readonly result: WalTokenMutationResult;
};

export type WalTokenMutationOutcome = { readonly operationId?: string } & (
  | WalTokenMutationApplied<"committed">
  | WalTokenMutationApplied<"replayed">
  | { readonly status: "conflict"; readonly reason: WalTokenMutationConflictReason }
  | { readonly status: "unavailable"; readonly reason: string });

export interface WalTokenRouteMutation {
  /** 稳定操作 ID：同一规范请求（同 actor、同元组、同状态缝）的重放产生同一 ID。 */
  readonly operationId: string;
  /** `stableWalOperationActorKey` 派生的稳定可信操作者键，不取客户端入参。 */
  readonly actor: string;
  /** 路由按既有 `requireOwnerForOps` 语义封存的所有者资格；内核在提交事务内复核。 */
  readonly actorIsOwner: boolean;
  /** 规范请求元组的 sha256：不含明文、不含运行期随机生成的时间戳。 */
  readonly requestDigest: string;
  /** 快照读出的目标 Agent 已提交 object_version，作为该变更的期望版本。 */
  readonly expectedVersion: number;
  /** 覆盖的原子变更；结构即 `WalTokenChange`，仅含哈希（旧+新身份），绝不含明文。 */
  readonly change: WalTokenChange;
}

export interface WalTokenIssuancePort {
  reserve(params: ReserveIssuanceParams): TokenIssuancePublicView;
  get(
    query: { readonly operationId: string; readonly actor: string; readonly agentId: string },
    nowMs?: number
  ): { readonly row: TokenIssuanceRow; readonly view: TokenIssuancePublicView } | null;
  list(
    query: { readonly actor: string; readonly agentId: string; readonly limit?: number; readonly cursor?: string | null },
    nowMs?: number
  ): ListTokenIssuancesResult;
  claimForCommit(input: {
    readonly operationId: string;
    readonly actor: string;
    readonly agentId: string;
    readonly requestDigest: string;
    readonly tokenHash: string;
    readonly nowMs?: number;
  }): IssuanceCommitTransitionOutcome;
  releaseUncommittedClaim(operationId: string, tokenHash: string, nowMs?: number): void;
  markCommitted(input: {
    readonly operationId: string;
    readonly policyRev: number;
    readonly runtimeAck: boolean;
    readonly nowMs?: number;
  }): void;
  verifyConditionalRevoke(input: {
    readonly issuanceOperationId: string;
    readonly agentId: string;
    readonly targetTokenHash: string;
  }): { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" | "target_mismatch" | "already_revoked" };
  markRevokedByTokenHash(tokenHash: string, nowMs?: number): void;
}

export interface WalTokenRoutePort {
  readSnapshot(): Promise<WalTokenSnapshot | null>;
  mutateToken(mutation: WalTokenRouteMutation): Promise<WalTokenMutationOutcome>;
  readonly issuances?: WalTokenIssuancePort;
}

export interface AdminTokenRoutesOptions {
  /** 可选 WAL 端口；缺省时所有路径保持既有 access.yaml 行为。 */
  readonly wal?: WalTokenRoutePort;
}

function walSnapshotAgentToYamlUser(agent: WalTokenSnapshotAgent): YamlUser {
  return {
    id: agent.id,
    name: agent.name,
    enabled: agent.enabled,
    roles: [...agent.roles],
    ...(agent.delegated_from ? { delegated_from: agent.delegated_from } : {}),
    tokens: agent.tokens.map((token) => ({
      hash: token.hash,
      label: token.label,
      created: token.created,
      expires_at: token.expires_at,
      token_hint: token.token_hint,
      device_name: token.device_name,
      ...(token.protocols ? { protocols: [...token.protocols] } : {}),
      ...(token.protocols_corrupted ? { protocols_corrupted: true } : {})
    }))
  };
}

/** WAL 读取安全失败：不可用即 503，绝不回退文件源、绝不冒称空清单。 */
async function readWalSnapshotSafe(reply: FastifyReply, walPort: WalTokenRoutePort): Promise<WalTokenSnapshot | null> {
  try {
    const snapshot = await walPort.readSnapshot();
    if (snapshot && Array.isArray(snapshot.agents)) return snapshot;
  } catch {
    // fall through — fail safe
  }
  await reply.status(503).send({
    ok: false,
    error: { code: "WAL_TOKEN_ROUTE_UNAVAILABLE", message: "凭据 WAL 读库暂不可用，未读取或修改任何凭据；请稍后重试" }
  });
  return null;
}

/**
 * REQ-0170 SC-06／SC-21 — WAL 快照宽包／控制面写门闩。
 * 字段必须是明确 boolean；缺失／undefined 一律 503 fail-closed，
 * 禁止 `Boolean(undefined)→false` 让运维绕过 Owner 门禁。
 */
async function readWalHoldsAllEnabledWide(
  reply: FastifyReply,
  walAgent: WalTokenSnapshotAgent | undefined
): Promise<boolean | null> {
  if (typeof walAgent?.holdsAllEnabledWide === "boolean") return walAgent.holdsAllEnabledWide;
  await reply.status(503).send({
    ok: false,
    error: {
      code: "WAL_TOKEN_ROUTE_UNAVAILABLE",
      message: "凭据 WAL 宽包判定字段缺失，未签发／续期／吊销任何凭据；请稍后重试"
    }
  });
  return null;
}

async function readWalHoldsWaveAWrite(
  reply: FastifyReply,
  walAgent: WalTokenSnapshotAgent | undefined
): Promise<boolean | null> {
  if (typeof walAgent?.holdsWaveAWrite === "boolean") return walAgent.holdsWaveAWrite;
  await reply.status(503).send({
    ok: false,
    error: {
      code: "WAL_TOKEN_ROUTE_UNAVAILABLE",
      message: "凭据 WAL 控制面写判定字段缺失，未签发／续期／吊销任何凭据；请稍后重试"
    }
  });
  return null;
}

/** 稳定可信操作者键 + 所有者资格封存（与 requireOwnerForOps 完全同口径）。 */
function walActorSeal(request: FastifyRequest): { actor: string; actorIsOwner: boolean } {
  const trusted = trustedActorFromRequest(request);
  const ctx = request.lucyAdmin;
  return {
    actor: stableWalOperationActorKey(trusted),
    // open 模式的唯一管理者即实例所有者本人（requireOwnerForOps 同款判定）。
    actorIsOwner: ctx?.authMode === "open" || ctx?.admin?.role === "owner"
  };
}

/**
 * 稳定操作身份：同一 actor 对同一规范请求元组的重放得到同一 operationId。
 * 元组含状态缝（签发为目标 Agent 对象版本及已提交哈希全集；吊销/续期为旧凭据哈希），
 * 使「吊销后重新签发」等真实新操作获得新 ID，而纯重放自然去重。运行期生成的
 * 随机时间戳（created / revokedAt）不参与——重放不得因时钟漂移产生新操作。
 */
function walOperationIdentity(
  actor: string,
  kind: WalTokenChange["op"],
  tuple: Record<string, unknown>
): { operationId: string; requestDigest: string } {
  const requestDigest = sha256Hex(stableJson({ scope: "lucy-admin-tokens", kind, ...tuple }));
  return { operationId: deriveWalTokenOperationId(`${actor}\n${requestDigest}`), requestDigest };
}

export function deriveWalTokenOperationId(seed: string): string {
  const bytes = Buffer.from(sha256Hex(seed).slice(0, 32), "hex");
  // RFC 9562 UUIDv8 leaves these bits available for the hash-based identity.
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function walAckFields(ack: WalTokenPolicyAck | null): Record<string, unknown> {
  // 运行确认不可证明时不出键，绝不把未知状态写成已确认。
  return ack
    ? { policyVersion: ack.policyVersion, policyRuntimeAck: ack.policyRuntimeAck, runtimeAck: ack.policyRuntimeAck }
    : {};
}

async function callWalPortMutation(
  walPort: WalTokenRoutePort,
  mutation: WalTokenRouteMutation
): Promise<WalTokenMutationOutcome> {
  try {
    return await walPort.mutateToken(mutation);
  } catch {
    return { status: "unavailable", reason: "wal_port_error" };
  }
}

function walUnconfirmedMutationReply(reply: FastifyReply, operationId: string, persisted?: true) {
  return reply.status(503).send({
    ok: false,
    error: {
      code: "WAL_TOKEN_WRITE_UNCONFIRMED",
      message: "凭据操作已持久但运行策略尚未确认，本次不交付明文；请使用操作编号核对后按恢复流程处理。",
      detail: {
        operationId,
        ...(persisted ? { persisted: true } : {}),
        runtimeAck: false,
        recoveryRequired: true,
        nextStep: "请使用 data.operationId 核对持久状态；确认未交付明文后，吊销该凭据并使用新幂等键重新签发。"
      }
    },
    data: { operationId, ...(persisted ? { persisted, runtimeAck: false } : {}) }
  });
}

function walUnavailableMutationReply(
  reply: FastifyReply, operationId: string, reason: string
) {
  if (reason === "WRITE_TRANSACTION_ROLLED_BACK") {
    return reply.status(503).send({
      ok: false,
      error: { code: "WAL_TOKEN_WRITE_ROLLED_BACK", message: "凭据操作未提交，请重试。" },
      data: { operationId }
    });
  }
  return walUnconfirmedMutationReply(reply, operationId);
}

function walConflictReply(reply: FastifyReply, reason: WalTokenMutationConflictReason) {
  return reply.status(409).send({
    ok: false,
    error: {
      code: "OBJECT_VERSION_CHANGED",
      message: "目标凭据或代理状态已变化，请重新读取、重新预览后重试",
      detail: { reason }
    }
  });
}

function walUnavailableReply(reply: FastifyReply, message: string) {
  return reply.status(503).send({
    ok: false,
    error: { code: "WAL_TOKEN_ROUTE_UNAVAILABLE", message }
  });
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
    await parseAccessYamlDocument(content) as Parameters<typeof computeAccessConfigDigest>[0]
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
export async function agentCallsLast7d(userId: string): Promise<number> {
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

export function registerTokenRoutes(app: FastifyInstance, options?: AdminTokenRoutesOptions) {
  // REQ-0171 T09 — 缺省为 undefined：既有 access.yaml 行为一字节不变。
  const walPort = options?.wal;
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
    let users: YamlUser[];
    if (walPort) {
      const snapshot = await readWalSnapshotSafe(reply, walPort);
      if (!snapshot) return;
      users = snapshot.agents.map(walSnapshotAgentToYamlUser);
    } else {
      const filePath = path.join(projectRoot, ACCESS_YAML_REL);
      let config: YamlAccessConfig = { users: [] };
      try {
        const raw = await readFile(filePath, "utf-8");
        config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
        if (!config.users) config.users = [];
      } catch {
        config = { users: [] };
      }
      users = config.users || [];
    }
    const userIds = users.map((u) => u.id);
    const [lastUsedMap, lastBusinessUseMap] = await Promise.all([
      getLastUsedMap(userIds, undefined, users),
      getLastBusinessUseMap(users)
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
    const dataApiStatus = evaluateDataApiDeploymentStatus();
    return {
      ok: true,
      data: {
        tokens: paged.items,
        page: paged.page,
        dataApiStatus,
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

  // REQ-0198 §2.5.1 (B1) — POST /api/admin/agents/:userId/token-issuances
  app.post<{
    Params: { userId: string };
    Body: {
      label: string;
      device_name?: string | null;
      expires_at?: string;
      expires_in?: string;
      protocols?: unknown;
      includeClientConfigs?: boolean;
      override?: AccessGovernanceOverrideRequest;
    };
  }>("/api/admin/agents/:userId/token-issuances", async (request, reply) => {
    const t0 = Date.now();
    const { userId } = request.params;
    applyTokenCredentialNoStoreHeaders(reply);

    const deployment = evaluateDataApiDeploymentStatus();
    if (!deployment.enabled || !walPort?.issuances) {
      return reply.status(503).send({
        ok: false,
        error: {
          code: "DATA_API_NOT_ENABLED",
          message: deployment.enabled
            ? "当前控制面未挂接 WAL 签发操作存储，无法预约操作号"
            : deployment.message
        }
      });
    }

    const label = request.body?.label;
    if (!label || typeof label !== "string" || label.trim().length === 0) {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "label is required" } });
    }

    let protocols: readonly TokenProtocol[];
    try {
      protocols = normalizeTokenProtocols(request.body?.protocols, { allowUndefined: true });
    } catch (err) {
      return reply.status(400).send({
        ok: false,
        error: { code: "INVALID_PROTOCOLS", message: err instanceof Error ? err.message : "invalid protocols" }
      });
    }

    let credentialExpiresAt: string;
    try {
      credentialExpiresAt = resolveIssuedTokenExpiry(request.body?.expires_at, request.body?.expires_in, t0);
    } catch (error) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: error instanceof TokenExpiryPolicyError ? error.code : "EXPIRES_AT_INVALID",
          message: error instanceof Error ? error.message : "expires_at invalid"
        }
      });
    }

    const snapshot = await readWalSnapshotSafe(reply, walPort);
    if (!snapshot) return;
    const walAgent = snapshot.agents.find((a) => a.id === userId);
    if (!walAgent) {
      return reply.status(404).send({ ok: false, error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` } });
    }

    const holdsControlPlaneWrite = await readWalHoldsWaveAWrite(reply, walAgent);
    if (holdsControlPlaneWrite === null) return;
    if (holdsControlPlaneWrite) {
      if (!(await requireOwnerForOps(request, reply, "仅所有者可为绑定控制面写授权的 Agent 签发 Token"))) return;
    }
    const holdsWide = await readWalHoldsAllEnabledWide(reply, walAgent);
    if (holdsWide === null) return;
    if (holdsWide) {
      if (!(await requireOwnerForOps(request, reply, ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE))) return;
    }
    if (walAgent.delegated_from) {
      if (!(await requireOwnerForOps(request, reply, "仅所有者可为已有委托的 Agent 签发 Token"))) return;
    }

    const deviceNameRaw = request.body?.device_name;
    const deviceName =
      typeof deviceNameRaw === "string" && deviceNameRaw.trim().length > 0
        ? deviceNameRaw.trim().slice(0, 128)
        : null;
    const expiryInput =
      request.body?.expires_at !== undefined
        ? { kind: "absolute" as const, value: request.body.expires_at }
        : request.body?.expires_in !== undefined
          ? { kind: "relative_days" as const, value: request.body.expires_in }
          : { kind: "default" as const, value: null };

    const { actor } = walActorSeal(request);
    const reserved = walPort.issuances.reserve({
      actor,
      agentId: userId,
      expectedAgentVersion: walAgent.objectVersion,
      digestInput: {
        agentId: userId,
        label,
        deviceName,
        expiryInput,
        protocols,
        includeClientConfigs: request.body?.includeClientConfigs === true,
        governanceOverride: (request.body?.override as Record<string, unknown> | undefined) ?? null
      },
      credentialExpiresAt,
      nowMs: t0
    });
    return reply.status(201).send({ ok: true, data: reserved });
  });

  // REQ-0198 §2.5.1 (B1) — GET /api/admin/agents/:userId/token-issuances
  app.get<{
    Params: { userId: string };
    Querystring: { limit?: string; cursor?: string };
  }>("/api/admin/agents/:userId/token-issuances", async (request, reply) => {
    applyTokenCredentialNoStoreHeaders(reply);
    if (!walPort?.issuances) {
      return reply.status(503).send({
        ok: false,
        error: { code: "WAL_TOKEN_ROUTE_UNAVAILABLE", message: "当前实例未启用 WAL 签发操作核对" }
      });
    }
    const { userId } = request.params;
    const { actor } = walActorSeal(request);
    const limit = request.query?.limit ? Number(request.query.limit) : undefined;
    const listed = walPort.issuances.list({
      actor,
      agentId: userId,
      limit: Number.isFinite(limit) ? limit : undefined,
      cursor: request.query?.cursor ?? null
    });
    return { ok: true, data: listed };
  });

  // REQ-0198 §2.5.1 (B1) — GET /api/admin/agents/:userId/token-issuances/:operationId
  app.get<{
    Params: { userId: string; operationId: string };
  }>("/api/admin/agents/:userId/token-issuances/:operationId", async (request, reply) => {
    applyTokenCredentialNoStoreHeaders(reply);
    if (!walPort?.issuances) {
      return reply.status(503).send({
        ok: false,
        error: { code: "WAL_TOKEN_ROUTE_UNAVAILABLE", message: "当前实例未启用 WAL 签发操作核对" }
      });
    }
    const { userId, operationId } = request.params;
    const { actor } = walActorSeal(request);
    const found = walPort.issuances.get({ operationId, actor, agentId: userId });
    if (!found) {
      return reply.status(404).send({
        ok: false,
        error: { code: "ISSUANCE_NOT_FOUND", message: "未找到对应的签发操作记录" }
      });
    }
    return { ok: true, data: found.view };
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
      protocols?: unknown;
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
    const idempotencyKeyHeader = request.headers["idempotency-key"];
    const issuanceOperationId =
      typeof idempotencyKeyHeader === "string" && idempotencyKeyHeader.trim().length > 0
        ? idempotencyKeyHeader.trim()
        : null;
    applyTokenCredentialNoStoreHeaders(reply);

    let protocols: readonly TokenProtocol[];
    try {
      protocols = normalizeTokenProtocols(request.body?.protocols, { allowUndefined: true });
    } catch (err) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: err instanceof TokenProtocolError ? "INVALID_PROTOCOLS" : "BAD_REQUEST",
          message: err instanceof Error ? err.message : "invalid protocols"
        }
      });
    }
    const wantsDataApi = protocolsInclude(protocols, "data_api");
    const wantsMcp = protocolsInclude(protocols, "mcp");
    const deployment = evaluateDataApiDeploymentStatus();

    // Spec §5 & §2.5.1 (6): REST or dual-protocol requests are refused when deployment is not enabled;
    // when enabled, non-dryRun REST/dual-protocol formal commits require a reserved Idempotency-Key.
    if (wantsDataApi && !deployment.enabled) {
      return reply.status(503).send({
        ok: false,
        error: {
          code: "DATA_API_NOT_ENABLED",
          message: deployment.message
        }
      });
    }
    if (wantsDataApi && !dryRun && !issuanceOperationId) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "IDEMPOTENCY_KEY_REQUIRED",
          message: "签发包含语义数据 API 的凭据须先通过 POST /token-issuances 预约操作号并携带 Idempotency-Key"
        }
      });
    }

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
      let raw = "";
      let config: YamlAccessConfig;
      let walAgents: readonly WalTokenSnapshotAgent[] = [];
      if (walPort) {
        const snapshot = await readWalSnapshotSafe(reply, walPort);
        if (!snapshot) return;
        walAgents = snapshot.agents;
        config = { users: walAgents.map(walSnapshotAgentToYamlUser) };
      } else {
        const filePath = path.join(projectRoot, ACCESS_YAML_REL);
        raw = await readFile(filePath, "utf-8");
        config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
        if (!config.users) config.users = [];
      }

      const userIndex = config.users.findIndex((u) => u.id === userId);
      if (userIndex === -1) {
        return reply.status(404).send({ ok: false, error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` } });
      }

      const user = config.users[userIndex];
      const walAgent = walPort ? walAgents.find((a) => a.id === userId) : undefined;

      // REQ-0161 §5.1／§5.2.1 + REQ-0170 SC-06／SC-21 — 绑定控制面写或全启用表宽包的
      // Agent 的 Token 仅所有者可签发。门禁先于重复标签提示与任何签发写入。
      const holdsControlPlaneWrite = walPort
        ? await readWalHoldsWaveAWrite(reply, walAgent)
        : agentHoldsControlPlaneWriteGrant(config, user);
      if (holdsControlPlaneWrite === null) return;
      if (holdsControlPlaneWrite) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可为绑定控制面写授权的 Agent 签发 Token"))) return;
      }
      const holdsWide = walPort
        ? await readWalHoldsAllEnabledWide(reply, walAgent)
        : await agentHoldsAllEnabledWidePackage(config, user);
      if (holdsWide === null) return;
      if (holdsWide) {
        if (!(await requireOwnerForOps(request, reply, ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE))) return;
      }

      // REQ-0198 §2.5.1 (B1): When Idempotency-Key is present, verify operation & digest BEFORE label check
      // so committed replays return current status (no plaintext) rather than 409 TOKEN_LABEL_TAKEN.
      let reservedIssuanceDigest: string | null = null;
      let reservedIssuanceExpectedVersion: number | null = null;
      if (issuanceOperationId && !dryRun) {
        if (!walPort?.issuances) {
          return reply.status(503).send({
            ok: false,
            error: { code: "WAL_TOKEN_ROUTE_UNAVAILABLE", message: "当前实例不支持基于操作号的签发提交" }
          });
        }
        const { actor } = walActorSeal(request);
        const expiryInput =
          request.body?.expires_at !== undefined
            ? { kind: "absolute" as const, value: request.body.expires_at }
            : request.body?.expires_in !== undefined
              ? { kind: "relative_days" as const, value: request.body.expires_in }
              : { kind: "default" as const, value: null };
        const computed = computeIssuanceRequestDigestV2({
          agentId: userId,
          label,
          deviceName,
          expiryInput,
          protocols,
          includeClientConfigs,
          governanceOverride: (request.body?.override as Record<string, unknown> | undefined) ?? null
        });
        const found = walPort.issuances.get({ operationId: issuanceOperationId, actor, agentId: userId }, t0);
        if (!found) {
          return reply.status(404).send({
            ok: false,
            error: { code: "ISSUANCE_NOT_FOUND", message: "未找到对应的签发操作记录" }
          });
        }
        if (found.row.request_digest !== computed.requestDigest) {
          return reply.status(409).send({
            ok: false,
            error: { code: "ISSUE_REQUEST_CONFLICT", message: "签发请求参数与已预约操作号不一致" }
          });
        }
        if (found.row.status === "pending" || found.row.status === "active" || found.row.status === "revoked") {
          return reply.status(found.row.status === "pending" ? 202 : 200).send({
            ok: true,
            data: {
              replayed: true,
              issuance: found.view,
              operationId: found.view.operationId,
              label: found.view.label,
              protocols: found.view.protocols,
              policyRev: found.view.policyRev
            }
          });
        }
        if (found.view.status === "expired") {
          return reply.status(410).send({
            ok: false,
            error: { code: "ISSUANCE_EXPIRED", message: "签发操作预约已过期，请重新申请操作号" }
          });
        }
        reservedIssuanceDigest = computed.requestDigest;
        reservedIssuanceExpectedVersion = found.row.expected_agent_version;
        if (found.row.credential_expires_at) {
          expires_at = found.row.credential_expires_at;
        }
      }

      const taken = user.tokens.find((t) => t.label === label);
      if (taken) {
        const [lastUsedMap, lastBusinessUseMap] = await Promise.all([
          getLastUsedMap([user.id], undefined, [user]),
          getLastBusinessUseMap([user])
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
      let partialDelivery: { mcpConfigFailed: true; message: string } | undefined;
      if (includeClientConfigs && wantsMcp) {
        const endpoint = resolveMcpEndpoint();
        if (endpoint.status !== "configured" || !endpoint.url) {
          if (wantsDataApi) {
            // Spec §2.5 (4): Dual-protocol partial delivery — still issue once and preserve REST examples.
            partialDelivery = {
              mcpConfigFailed: true,
              message: "凭据已签发，MCP 配置未生成"
            };
          } else {
            return reply.status(503).send({
              ok: false,
              error: {
                code: "MCP_ENDPOINT_UNAVAILABLE",
                message: "公开 MCP 地址未配置为可签发端点，本次未签发 Token",
                detail: { status: endpoint.status, diagnostics: endpoint.diagnostics }
              }
            });
          }
        } else {
          clientConfigEndpoint = endpoint.url;
        }
      }

      const dataApiBaseUrl = (() => {
        const mcpEp = resolveMcpEndpoint();
        if (mcpEp.url) {
          try {
            const u = new URL(mcpEp.url);
            return `${u.origin}/api/v1/data`;
          } catch {
            // fall through
          }
        }
        const host = process.env.LUCY_PROXY_HOST || "127.0.0.1";
        const port = process.env.LUCY_PROXY_PORT || "7879";
        return `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}/api/v1/data`;
      })();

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
        expires_at,
        protocols: [...protocols]
      };

      // REQ-0171 T09 + REQ-0198 §2.5.1 — WAL 模式：候选生成不变，持久化改由端口一次性原子提交。
      if (walPort) {
        if (!walAgent) {
          return walUnavailableReply(reply, "凭据 WAL 快照缺少目标代理，本次未签发 Token");
        }
        const { actor, actorIsOwner } = walActorSeal(request);
        if (issuanceOperationId && walPort.issuances && reservedIssuanceDigest) {
          const claim = walPort.issuances.claimForCommit({
            operationId: issuanceOperationId,
            actor,
            agentId: userId,
            requestDigest: reservedIssuanceDigest,
            tokenHash,
            nowMs: Date.now()
          });
          if (claim.kind === "not_found") {
            return reply.status(404).send({ ok: false, error: { code: "ISSUANCE_NOT_FOUND", message: "未找到对应的签发操作记录" } });
          }
          if (claim.kind === "conflict") {
            return reply.status(409).send({ ok: false, error: { code: "ISSUE_REQUEST_CONFLICT", message: "签发请求参数与已预约操作号不一致" } });
          }
          if (claim.kind === "expired") {
            return reply.status(410).send({ ok: false, error: { code: "ISSUANCE_EXPIRED", message: "签发操作预约已过期，请重新申请操作号" } });
          }
          if (claim.kind === "already_committed") {
            return reply.status(claim.view.status === "pending" ? 202 : 200).send({
              ok: true,
              data: {
                replayed: true,
                issuance: claim.view,
                operationId: claim.view.operationId,
                label: claim.view.label,
                protocols: claim.view.protocols,
                policyRev: claim.view.policyRev
              }
            });
          }
        }
        const identity = issuanceOperationId && reservedIssuanceDigest
          ? { operationId: issuanceOperationId, requestDigest: reservedIssuanceDigest }
          : walOperationIdentity(actor, "issue", {
              agentId: userId,
              label,
              device_name: deviceName,
              expires_at,
              agentObjectVersion: walAgent.objectVersion,
              committedTokenHashes: user.tokens.map((t) => t.hash).sort()
            });
        const outcome = await callWalPortMutation(walPort, {
          ...identity,
          actor,
          actorIsOwner,
          expectedVersion: reservedIssuanceExpectedVersion ?? walAgent.objectVersion,
          change: {
            op: "issue",
            tokenHash,
            agentId: userId,
            issuedAt: created,
            expiresAt: expires_at,
            protocols,
            metadata: {
              label,
              token_hint: tokenHint,
              ...(deviceName ? { device_name: deviceName } : {})
            }
          }
        });
        if (outcome.status === "committed" || outcome.status === "replayed") {
          const confirmed = outcome.ack?.policyRuntimeAck === true;
          if (issuanceOperationId && walPort.issuances) {
            walPort.issuances.markCommitted({
              operationId: issuanceOperationId,
              policyRev: outcome.policyRev,
              runtimeAck: confirmed
            });
          }
          if (!confirmed) {
            return walUnconfirmedMutationReply(reply, outcome.operationId ?? identity.operationId, true);
          }
        } else if (issuanceOperationId && walPort.issuances && outcome.status === "conflict") {
          walPort.issuances.releaseUncommittedClaim(issuanceOperationId, tokenHash);
        }
        if (outcome.status === "committed") {
          let clientConfigs: unknown;
          if (clientConfigEndpoint) {
            try {
              clientConfigs = await brandedClientConfigs(clientConfigEndpoint, plainToken);
            } catch {
              if (wantsDataApi) {
                partialDelivery = { mcpConfigFailed: true, message: "凭据已签发，MCP 配置未生成" };
              }
            }
          }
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
              protocols: [...protocols],
              operationId: outcome.operationId ?? identity.operationId,
              policyRev: outcome.policyRev,
              ...walAckFields(outcome.ack),
              gate,
              ...(clientConfigs ? { clientConfigs } : {}),
              ...(partialDelivery ? { partialDelivery } : {}),
              ...(wantsDataApi
                ? {
                    dataApiExamples: {
                      baseUrl: dataApiBaseUrl,
                      openApiUrl: `${dataApiBaseUrl}/openapi.json`,
                      catalogUrl: `${dataApiBaseUrl}/catalog`,
                      queryUrl: `${dataApiBaseUrl}/query`
                    }
                  }
                : {})
            }
          };
        }
        if (outcome.status === "replayed") {
          // 幂等重放：丢弃本次新候选，不回包任何明文或新哈希。
          return {
            ok: true,
            data: {
              written: true,
              replayed: true,
              label: outcome.result.label ?? label,
              device_name: deviceName,
              expires_at: outcome.result.expires_at ?? expires_at,
              protocols: [...protocols],
              operationId: outcome.operationId ?? identity.operationId,
              policyRev: outcome.policyRev,
              ...walAckFields(outcome.ack),
              gate
            }
          };
        }
        if (outcome.status === "conflict") return walConflictReply(reply, outcome.reason);
        return walUnavailableMutationReply(reply, outcome.operationId ?? identity.operationId, outcome.reason);
      }

      const updatedUser = { ...user, tokens: [...user.tokens, newToken] };
      const newUsers = [...config.users];
      newUsers[userIndex] = updatedUser;
      const newConfig: YamlAccessConfig = { ...config, users: newUsers };
      const content = await stringifyAccessYamlDocument(newConfig);

      // REQ-0161 §5.2.4（复审 3）+ REQ-0178 S3 — 所有普通凭据签发（含控制面写授权）：
      // 先持久化意图，再写 ACL，再确认运行态，最后写终态；仅持久且 runtimeAck===true
      // 时交付一次明文（不回包 token/hash/clientConfigs、不声明完成）。模糊失败分两类
      // 收束：写入字节级未落盘 ⇒ 先态可证明，按 rolled_back 终态返回（不留凭据行）；
      // 磁盘已经为候选或不可证明 ⇒ 先持久精确恢复标记、再写终态；标记未能持久化时保留
      // 原 durable pending 意图，重启后由 pending 意图收束，任何路径都不交付明文。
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
        // Spec 174 §3.2 — display barrier spans write + runtime commit.
        const runtime = await withDisplayWriteBarrier(["P"], async () => {
          await auditedWriteFile(projectRoot, ACCESS_YAML_REL, content, undefined, {
            intentId,
            deferTerminal: true
          });
          invalidateAccessConfigCache();
          return commitPolicyRuntimeAck(content);
        });
        if (runtime.runtimeAck !== true) {
          throw new Error("runtime ack not confirmed for credential issue");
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
              ? { clientConfigs: await brandedClientConfigs(clientConfigEndpoint, plainToken) }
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
              detail: { label, expires_at, runtimeAck: false, retryable: true }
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
              "凭据可能已写入但运行策略未确认，明文不在未确认时交付；" +
              "实例已标记访问配置待恢复，请完成既有恢复核验后吊销该凭据并由所有者重新签发",
            detail: { label, expires_at, runtimeAck: false, recoveryRequired: true }
          }
        });
      }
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
    Querystring?: { issuanceOperationId?: string };
    Body?: { dryRun?: boolean; issuanceOperationId?: string; override?: AccessGovernanceOverrideRequest };
  }>("/api/admin/agents/:userId/tokens/:label", async (request, reply) => {
    const { userId, label } = request.params;
    const dryRun = request.body?.dryRun === true;
    const conditionalIssuanceOpId =
      request.query?.issuanceOperationId?.trim() || request.body?.issuanceOperationId?.trim() || null;
    const projectRoot = await resolveProjectRoot();
    const executeRevoke = async (reply: FastifyReply) => {
      let config: YamlAccessConfig;
      let walAgents: readonly WalTokenSnapshotAgent[] = [];
      if (walPort) {
        const snapshot = await readWalSnapshotSafe(reply, walPort);
        if (!snapshot) return;
        walAgents = snapshot.agents;
        config = { users: walAgents.map(walSnapshotAgentToYamlUser) };
      } else {
        const filePath = path.join(projectRoot, ACCESS_YAML_REL);
        const raw = await readFile(filePath, "utf-8");
        config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
        if (!config.users) config.users = [];
      }

      const userIndex = config.users.findIndex((u) => u.id === userId);
      if (userIndex === -1) {
        return reply.status(404).send({ ok: false, error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` } });
      }

      const user = config.users[userIndex];
      const walAgent = walPort ? walAgents.find((a) => a.id === userId) : undefined;

      // REQ-0161 §5.1／§5.2.1 + REQ-0170 SC-06／SC-21
      const holdsControlPlaneWrite = walPort
        ? await readWalHoldsWaveAWrite(reply, walAgent)
        : agentHoldsControlPlaneWriteGrant(config, user);
      if (holdsControlPlaneWrite === null) return;
      if (holdsControlPlaneWrite) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可吊销绑定控制面写授权的 Agent 的 Token"))) return;
      }
      const holdsWide = walPort
        ? await readWalHoldsAllEnabledWide(reply, walAgent)
        : await agentHoldsAllEnabledWidePackage(config, user);
      if (holdsWide === null) return;
      if (holdsWide) {
        if (!(await requireOwnerForOps(request, reply, ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE))) return;
      }

      const token = user.tokens.find((t) => t.label === label);
      if (!token) {
        return reply.status(404).send({ ok: false, error: { code: "TOKEN_NOT_FOUND", message: `Token '${label}' not found` } });
      }
      if (conditionalIssuanceOpId && walPort?.issuances) {
        const verified = walPort.issuances.verifyConditionalRevoke({
          issuanceOperationId: conditionalIssuanceOpId,
          agentId: userId,
          targetTokenHash: token.hash
        });
        if (!verified.ok) {
          return reply.status(409).send({
            ok: false,
            error: {
              code: "CONDITIONAL_REVOKE_CONFLICT",
              message:
                verified.reason === "target_mismatch"
                  ? "目标标签已指向其他凭据，拒绝按原签发操作号误吊销"
                  : verified.reason === "already_revoked"
                    ? "原签发凭据已吊销"
                    : "未找到对应的原签发操作号"
            }
          });
        }
      }

      // Access Governance Gate — Token revoke is a P2 cleanup. We still
      // classify so the trace / evidence chain captures the decision.
      const gate = evaluateAccessGovernanceGate({
        targetKind: "token",
        targetId: `${userId}:${label}`
      });

      // REQ-0178 S3 — revoke dryRun preview：不落盘、不写 revoked_tokens、不窄化
      // 授权，只返回将被吊销的凭据身份与影响面（与 issue/renew 的 dryRun 风格一致）。
      if (dryRun) {
        const previewHashPrefix = tokenHashPrefixOf(token) ?? (token.hash ? token.hash.slice(0, 19) : null);
        const tokenHint = isValidTokenDisplayHint(token.token_hint) ? token.token_hint : null;
        const resolvedPreviewRoles = resolveRoleIds(user);
        return {
          ok: true,
          data: {
            dryRun: true,
            gate,
            proposed: {
              userId,
              label,
              token_id: previewHashPrefix,
              hashPrefix: previewHashPrefix,
              token_hint: tokenHint,
              created: token.created,
              expires_at: token.expires_at ?? null,
              device_name: token.device_name ?? null
            },
            impact: {
              agentId: userId,
              roles: resolvedPreviewRoles.ok ? resolvedPreviewRoles.roleIds : [],
              holdsControlPlaneWrite,
              holdsAllEnabledWidePackage: holdsWide,
              revokedTokenHashes: previewHashPrefix ? [previewHashPrefix] : [],
              narrowedSubjects: previewHashPrefix
                ? { kind: "subjects", tokenHashes: [previewHashPrefix], agentIds: [] }
                : { kind: "subjects", tokenHashes: [], agentIds: [userId] },
              remainingTokenCount: Math.max(0, user.tokens.filter((candidate) => candidate.label !== label).length),
              revokedRecordsWritten: false,
              authorizationNarrowed: false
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

      // REQ-0171 T09 — WAL 模式：吊销行与 ACL 移除由端口在同一事务内原子完成，
      // 不经本路由的 revoked_tokens 直插、yaml 写与持久化意图/回滚收束；
      // 会话收窄与运行确认由 WAL 写管线承担（ack 不可证明时不出键）。
      if (walPort) {
        if (!walAgent) {
          return walUnavailableReply(reply, "凭据 WAL 快照缺少目标代理，未执行任何吊销");
        }
        const { actor, actorIsOwner } = walActorSeal(request);
        const identity = walOperationIdentity(actor, "revoke", {
          agentId: userId,
          label,
          oldTokenHash: token.hash
        });
        const outcome = await callWalPortMutation(walPort, {
          ...identity,
          actor,
          actorIsOwner,
          expectedVersion: walAgent.objectVersion,
          change: {
            op: "revoke",
            tokenHash: token.hash,
            expect: { agentId: userId, issuedAt: token.created, expiresAt: token.expires_at ?? null },
            reason: "manual_revoke"
          }
        });
        if (outcome.status === "committed" || outcome.status === "replayed") {
          if (walAgent.holdsWaveAWrite && outcome.ack?.policyRuntimeAck !== true) {
            return walUnconfirmedMutationReply(reply, outcome.operationId ?? identity.operationId, true);
          }
          return {
            ok: true,
            data: {
              written: true,
              ...(outcome.status === "replayed" ? { replayed: true } : {}),
              revokedAt: outcome.result.revokedAt ?? revokedAt,
              operationId: outcome.operationId ?? identity.operationId,
              policyRev: outcome.policyRev,
              ...walAckFields(outcome.ack),
              gate
            }
          };
        }
        if (outcome.status === "conflict") return walConflictReply(reply, outcome.reason);
        return walUnavailableMutationReply(reply, outcome.operationId ?? identity.operationId, outcome.reason);
      }

      const updatedUser = { ...user, tokens: user.tokens.filter((t) => t.label !== label) };
      const newUsers = [...config.users];
      newUsers[userIndex] = updatedUser;
      const newConfig: YamlAccessConfig = { ...config, users: newUsers };
      const content = await stringifyAccessYamlDocument(newConfig);

      // REQ-0161 §5.2.4 — 控制面写授权凭据吊销：先持久化意图，再持久化吊销（吊销失败
      // 不推进 ACL/授权），再更新 ACL、确认运行策略并使会话失效，最后写持久终态。
      // 吊销一旦持久绝不回滚；运行/审计闭环失败标记精确恢复状态并阻断受影响写。
      if (holdsControlPlaneWrite) {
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
    // ACL 更新与运行态确认完成。REQ-0178 S3 — dryRun 预览不写盘，不进共享窗口。
    return dryRun
      ? executeRevoke(reply)
      : runRolesAgentPublishWindow("agent_save", projectRoot, reply, async (deferred) => {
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
      let config: YamlAccessConfig;
      let walAgents: readonly WalTokenSnapshotAgent[] = [];
      if (walPort) {
        const snapshot = await readWalSnapshotSafe(reply, walPort);
        if (!snapshot) return;
        walAgents = snapshot.agents;
        config = { users: walAgents.map(walSnapshotAgentToYamlUser) };
      } else {
        const filePath = path.join(projectRoot, ACCESS_YAML_REL);
        const raw = await readFile(filePath, "utf-8");
        config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
        if (!config.users) config.users = [];
      }

      const userIndex = config.users.findIndex((u) => u.id === userId);
      if (userIndex === -1) {
        return reply.status(404).send({
          ok: false,
          error: { code: "AGENT_NOT_FOUND", message: `Agent '${userId}' not found` }
        });
      }

      const user = config.users[userIndex];
      const walAgent = walPort ? walAgents.find((a) => a.id === userId) : undefined;

      // REQ-0161 §5.1／§5.2.1 + REQ-0170 SC-06／SC-21
      const holdsControlPlaneWrite = walPort
        ? await readWalHoldsWaveAWrite(reply, walAgent)
        : agentHoldsControlPlaneWriteGrant(config, user);
      if (holdsControlPlaneWrite === null) return;
      if (holdsControlPlaneWrite) {
        if (!(await requireOwnerForOps(request, reply, "仅所有者可续期绑定控制面写授权的 Agent 的 Token"))) return;
      }
      const holdsWide = walPort
        ? await readWalHoldsAllEnabledWide(reply, walAgent)
        : await agentHoldsAllEnabledWidePackage(config, user);
      if (holdsWide === null) return;
      if (holdsWide) {
        if (!(await requireOwnerForOps(request, reply, ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE))) return;
      }

      const token = user.tokens.find((t) => t.label === label);
      if (!token) {
        return reply.status(404).send({
          ok: false,
          error: { code: "TOKEN_NOT_FOUND", message: `Token '${label}' not found` }
        });
      }

      let revokedHit = false;
      if (walPort) {
        // WAL 模式：吊销核对由快照的持久吊销联查承担；快照不可用已在读取处 503。
        revokedHit = walAgent?.tokens.find((t) => t.label === label)?.durablyRevoked === true;
      } else {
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

      // REQ-0171 T09 — WAL 模式：续期由端口一次性原子提交；expires 语义
      // （严格延长 / repair）在上方共用段已按既有策略先行判定，此处不放宽。
      if (walPort) {
        if (!walAgent) {
          return walUnavailableReply(reply, "凭据 WAL 快照缺少目标代理，未写入任何续期");
        }
        const { actor, actorIsOwner } = walActorSeal(request);
        const identity = walOperationIdentity(actor, "renew", {
          agentId: userId,
          label,
          oldTokenHash: token.hash,
          newExpiresAt: expires_at,
          repair: isRepair
        });
        const outcome = await callWalPortMutation(walPort, {
          ...identity,
          actor,
          actorIsOwner,
          expectedVersion: walAgent.objectVersion,
          change: {
            op: "renew",
            tokenHash: token.hash,
            expect: { agentId: userId, issuedAt: token.created, expiresAt: token.expires_at ?? null },
            expiresAt: expires_at
          }
        });
        if (outcome.status === "committed" || outcome.status === "replayed") {
          if (walAgent.holdsWaveAWrite && outcome.ack?.policyRuntimeAck !== true) {
            return walUnconfirmedMutationReply(reply, outcome.operationId ?? identity.operationId, true);
          }
          return {
            ok: true,
            data: {
              written: true,
              ...(outcome.status === "replayed" ? { replayed: true } : {}),
              label,
              old_expires_at: oldExpires,
              expires_at: outcome.result.expires_at ?? expires_at,
              repair: isRepair,
              operationId: outcome.operationId ?? identity.operationId,
              policyRev: outcome.policyRev,
              ...walAckFields(outcome.ack),
              gate
            }
          };
        }
        if (outcome.status === "conflict") return walConflictReply(reply, outcome.reason);
        return walUnavailableMutationReply(reply, outcome.operationId ?? identity.operationId, outcome.reason);
      }

      const updatedTokens = user.tokens.map((t) =>
        t.label === label ? { ...t, expires_at } : t
      );
      const updatedUser = { ...user, tokens: updatedTokens };
      const newUsers = [...config.users];
      newUsers[userIndex] = updatedUser;
      const newConfig: YamlAccessConfig = { ...config, users: newUsers };
      const content = await stringifyAccessYamlDocument(newConfig);

      // REQ-0161 §5.2.4 — 控制面写授权凭据续期：意图先行，ACL 与运行确认后写终态。
      // 运行态或审计闭环失败属于未知闭环：标记恢复状态并阻断受影响写，不走普通
      // repair 快路，不声明成功。
      if (holdsControlPlaneWrite) {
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
