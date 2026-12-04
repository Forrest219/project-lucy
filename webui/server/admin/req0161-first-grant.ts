/**
 * REQ-0161 §5.1/§5.2 — 首次 W-A（Wave-1 写工具）授予的共同提交不变量。
 *
 * 适用边界：Token 签发／续期／吊销、Agent PATCH（绑定／启停）与 DELETE、Role PATCH
 * 提交段这些**管理面门禁**统一复用本模块；判定口径基于共同提交窗口内重读的最新完整
 * ACL（前后候选各一份），多角色取并集。
 *
 * W-A 写授权的存在性按**结构精确的声明域**判定（复审 1）：同一条 grant 同时列出
 * Wave-1 写工具名、覆盖其资产种类、且给出显式连接清单（无通配、非 `read_only`）即
 * 视为绑定 W-A 写授权，**即使该连接当前不在 ktx.yaml**（休眠 grant）。原因：连接
 * 集经由 ktx.yaml 独立流程变更，不经 ACL 发布窗口；若按实际连接集判定，休眠声明
 * 可绕过首次授予吊销核对在事后被连接新增静默激活。复制流程的连接候选校验与真实
 * MCP 执行仍按实际连接精确核对（`hasWaveAWriteGrant` 的 `connectionIds` 实参口径），
 * 不在本模块放宽。
 *
 * 提交不变量（Spec §5.2 规则 1／3）：任一 Agent 从无 W-A 写权限转为可写时（含失权后
 * 重新授予），其此次转换前已签发的全部 Token——包括已过期 Token 与停用 Agent 的
 * Token——都须已进入持久吊销记录。核对必须用权威的 SQLite `revoked_tokens` 持久表，
 * 不信任 Token 自带时间戳、任何缓存或进程内乐观状态；查询失败按 fail-closed 拒绝
 * 且不向调用方回显存储层原文。拒绝发生在任何配置写入或持久意图之前。
 *
 * 已授予后的 Token（所有者在 W-A 生效后签发的控制面凭据）不阻断后续生命周期：
 * 启停与删除只要求 owner 复核（§5.1），不做吊销核对；纯启停不构成授予轴转换。
 * 停用／启用／删除 W-A 绑定 Agent 的 owner 判定同样以窗口内最新 ACL 为准。
 */
import type { FastifyReply } from "fastify";
import { getAuditDb } from "./audit.js";
import { hasWaveAWriteGrant, type OpsAccessConfigLike } from "../ops/ops-grants.js";

/**
 * 管理面唯一的 W-A 绑定判定：给定角色集合是否绑定 Wave-1 写授权的**声明域**。
 *
 * 复用 `hasWaveAWriteGrant(config, roleIds, null)` 的声明域分支：对每条 grant 自行
 * 声明的显式连接逐条做同一精确匹配（工具、资产种类、连接须由同一条 grant 覆盖，
 * 禁止跨 grant 拼接，`read_only` 实例范围不计）。连接是否存在于 ktx.yaml 不影响
 * 本判定——结构精确的声明域一经写入即视为绑定。
 */
export function roleSetHasWaveAWriteBinding(
  config: OpsAccessConfigLike | undefined,
  roleIds: readonly string[]
): boolean {
  return hasWaveAWriteGrant(config, roleIds, null);
}

/**
 * 单个主体在给定前后完整 ACL 下是否发生「首次 W-A 写授权」转换。
 *
 * 转换判定只看授予轴（角色集合解析出的 W-A 写授权有→无），与 Agent 当前启停状态
 * 无关（Spec 对「前一刻启用 vs 停用」同等安全处理：停用 Agent 获得绑定也算授予）。
 * 前后同为可写不是转换（W-A 期间的凭据由 §5.1 owner 门禁管理）。
 */
export function isFirstWaveAGrantTransition(input: {
  previousConfig: OpsAccessConfigLike | undefined;
  previousRoleIds: readonly string[];
  candidateConfig: OpsAccessConfigLike | undefined;
  candidateRoleIds: readonly string[];
}): boolean {
  const wasWritable = roleSetHasWaveAWriteBinding(input.previousConfig, input.previousRoleIds);
  if (wasWritable) return false;
  return roleSetHasWaveAWriteBinding(input.candidateConfig, input.candidateRoleIds);
}

export interface FirstGrantAgentView {
  agentId: string;
  /** 以窗口内最新 ACL 解析的完整角色集（多角色并集）。 */
  previousRoleIds: readonly string[];
  candidateRoleIds: readonly string[];
  /** 窗口内最新的既有 Token 清单；到期与否、Agent 启停均不排除。 */
  tokens: ReadonlyArray<{ hash?: string }>;
}

export interface FirstGrantBlockingAgent {
  agentId: string;
  /** 未进入持久吊销记录的既有 Token 的哈希前缀（与 Token 列表同一披露口径）。 */
  hashPrefixes: string[];
}

export type FirstGrantVerdict =
  | { ok: true; transitioningAgents: string[] }
  | {
      ok: false;
      code: "FIRST_GRANT_TOKENS_NOT_REVOKED";
      blockingAgents: FirstGrantBlockingAgent[];
    }
  | { ok: false; code: "FIRST_GRANT_REVOCATION_LOOKUP_FAILED" };

/**
 * 对全部受影响 Agent 逐一执行首次授予核对（Role 级变更须原子覆盖所有绑定 Agent）。
 *
 * 任一 Agent 存在未持久吊销的既有 Token ⇒ 整笔拒绝；吊销查询失败 ⇒ fail-closed 拒绝；
 * 两者都不得写出任何配置或持久意图。返回 `transitioningAgents` 供审计/响应引用。
 */
export async function enforceFirstGrantRevocationInvariant(input: {
  previousConfig: OpsAccessConfigLike | undefined;
  candidateConfig: OpsAccessConfigLike | undefined;
  agents: readonly FirstGrantAgentView[];
}): Promise<FirstGrantVerdict> {
  const transitioning = input.agents.filter((agent) =>
    isFirstWaveAGrantTransition({
      previousConfig: input.previousConfig,
      previousRoleIds: agent.previousRoleIds,
      candidateConfig: input.candidateConfig,
      candidateRoleIds: agent.candidateRoleIds
    })
  );
  if (transitioning.length === 0) return { ok: true, transitioningAgents: [] };

  let isDurableRevoked: (tokenHash: string) => boolean;
  try {
    const db = await getAuditDb();
    const stmt = db.prepare("SELECT 1 AS hit FROM revoked_tokens WHERE token_hash = ?");
    isDurableRevoked = (tokenHash: string) => Boolean(stmt.get(tokenHash));
  } catch (error) {
    // 不向调用方回显存储层原文；真实原因仅留在服务端日志。
    console.error("[req0161] revoked_tokens lookup failed", error);
    return { ok: false, code: "FIRST_GRANT_REVOCATION_LOOKUP_FAILED" };
  }

  const blockingAgents: FirstGrantBlockingAgent[] = [];
  for (const agent of transitioning) {
    const unrevoked: string[] = [];
    for (const token of agent.tokens) {
      if (!token?.hash) continue;
      let revoked: boolean;
      try {
        revoked = isDurableRevoked(token.hash);
      } catch (error) {
        console.error("[req0161] revoked_tokens lookup failed", error);
        return { ok: false, code: "FIRST_GRANT_REVOCATION_LOOKUP_FAILED" };
      }
      if (!revoked) unrevoked.push(token.hash.slice(0, 19));
    }
    if (unrevoked.length > 0) {
      blockingAgents.push({ agentId: agent.agentId, hashPrefixes: unrevoked });
    }
  }
  if (blockingAgents.length > 0) {
    return { ok: false, code: "FIRST_GRANT_TOKENS_NOT_REVOKED", blockingAgents };
  }
  return { ok: true, transitioningAgents: transitioning.map((agent) => agent.agentId) };
}

/**
 * 首次授予核对的统一拒绝响应。调用方必须在任何配置写入与持久意图之前调用；
 * 响应采用既有「可重读、重新预览」的冲突语义，撤销完成后可按原请求重提。
 */
export function sendFirstGrantRejection(
  reply: FastifyReply,
  verdict: Extract<FirstGrantVerdict, { ok: false }>
): FastifyReply {
  if (verdict.code === "FIRST_GRANT_REVOCATION_LOOKUP_FAILED") {
    return reply.status(503).send({
      ok: false,
      error: {
        code: verdict.code,
        message: "无法确认吊销持久记录，已拒绝授予控制面写权限；请稍后重试。"
      }
    });
  }
  return reply.status(409).send({
    ok: false,
    error: {
      code: verdict.code,
      message: "首次授予控制面写权限前，须先在现有入口吊销该 Agent 的全部既有 Token。",
      detail: { blockingAgents: verdict.blockingAgents }
    }
  });
}
