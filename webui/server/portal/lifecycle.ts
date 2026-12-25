import { randomUUID } from "node:crypto";
import { getSecurityStore } from "../security/instance.js";
import type { WalTokenRoutePort } from "../admin/tokens.js";
import { portalWalTokenMutationIdentity } from "./wal-identity.js";
import { evaluateBindEligibility, isGovernanceWalAvailable } from "./eligibility.js";
import {
  bumpTokenSetVersion,
  ensureAgentInstance,
  getActiveBindingByAccountUid,
  getActiveBindingByAgentId,
  insertBinding,
  listOwnershipByBinding,
  markOwnershipRevoked,
  recordPortalEvent,
  rotateAgentInstance,
  updateBinding,
  updatePortalAccount,
  withPortalWriteLock,
  type PortalAccount,
  type PortalBinding
} from "./store.js";

export type CloseImpact = {
  operation: string;
  ownerUid: string;
  sessionVersion: number;
  accountId: string;
  bindingId: string;
  bindingVersion: number;
  agentInstanceId: string;
  tokenSetVersion: number;
};

async function invalidateMemberSessions(account: PortalAccount): Promise<void> {
  const store = await getSecurityStore();
  if (!store.ok) return;
  store.value.upsertAccount({ accountUid: account.account_uid, displayId: account.id });
  store.value.bumpSessionEpoch(account.account_uid);
}

export async function bindMemberToAgent(input: {
  account: PortalAccount;
  agentId: string;
  wal?: WalTokenRoutePort;
  actorId: string;
  actorKind: "owner";
  operationId: string;
}): Promise<{ ok: true; binding: PortalBinding } | { ok: false; status: number; code: string; message: string }> {
  if (!(await isGovernanceWalAvailable())) {
    return { ok: false, status: 503, code: "PORTAL_WAL_REQUIRED", message: "门户配置需要治理 WAL 可用" };
  }
  return withPortalWriteLock(async () => {
    const existingAccount = await getActiveBindingByAccountUid(input.account.account_uid);
    if (existingAccount) {
      return { ok: false, status: 409, code: "ACCOUNT_AGENT_ALREADY_BOUND", message: "该普通用户已绑定其他 Agent" };
    }
    const eligibility = await evaluateBindEligibility(input.agentId, input.wal);
    if (!eligibility.ok) {
      return { ok: false, status: eligibility.status, code: eligibility.code, message: eligibility.message };
    }
    const instanceId = await ensureAgentInstance(input.agentId);
    const binding: PortalBinding = {
      binding_id: randomUUID(),
      account_uid: input.account.account_uid,
      bound_agent_id: input.agentId,
      agent_instance_id: instanceId,
      started_at: new Date().toISOString(),
      ended_at: null,
      status: "active",
      token_set_version: 1
    };
    await insertBinding(binding);
    await recordPortalEvent({
      operation_id: input.operationId,
      kind: "bind",
      ts: binding.started_at,
      result: "ok",
      actor_id: input.actorId,
      actor_kind: input.actorKind,
      target_agent_id: input.agentId,
      binding_id: binding.binding_id,
      token_id: null
    });
    return { ok: true, binding };
  });
}

async function revokeBindingTokens(
  binding: PortalBinding,
  wal: WalTokenRoutePort | undefined,
  actor: string,
  actorIsOwner: boolean,
  operationId: string,
  actorKind: "member" | "owner"
): Promise<{ ok: true } | { ok: false; status: number; code: string; message: string }> {
  const owned = await listOwnershipByBinding(binding.binding_id);
  for (const row of owned) {
    if (row.revoked_at) continue;
    const snapshot = wal ? await wal.readSnapshot() : null;
    const agent = snapshot?.agents.find((item) => item.id === binding.bound_agent_id);
    const token = agent?.tokens.find((item) => item.hash === row.token_hash);
    if (wal && token && agent) {
      const outcome = await wal.mutateToken({
        ...portalWalTokenMutationIdentity(actor, "revoke", {
          tokenId: row.token_id,
          tokenHash: row.token_hash,
          agentObjectVersion: agent.objectVersion,
          reason: "binding_close"
        }),
        actor,
        actorIsOwner,
        expectedVersion: agent.objectVersion,
        change: {
          op: "revoke",
          tokenHash: row.token_hash,
          expect: { agentId: binding.bound_agent_id, issuedAt: token.created, expiresAt: token.expires_at },
          reason: "binding_close"
        }
      });
      if (outcome.status !== "committed" && outcome.status !== "replayed") {
        return { ok: false, status: 503, code: "BINDING_CLOSE_PENDING", message: "关闭批次尚未完成凭证撤销" };
      }
    } else if (wal && !token) {
      await markOwnershipRevoked(row.token_id, new Date().toISOString());
    } else if (!wal) {
      return { ok: false, status: 503, code: "PORTAL_WAL_REQUIRED", message: "门户写入需要治理 WAL" };
    }
    const revokedAt = new Date().toISOString();
    await markOwnershipRevoked(row.token_id, revokedAt);
    await bumpTokenSetVersion(binding.binding_id);
    await recordPortalEvent({
      operation_id: operationId,
      kind: "revoke",
      ts: revokedAt,
      result: "ok",
      actor_id: actor,
      actor_kind: actorKind,
      target_agent_id: binding.bound_agent_id,
      binding_id: binding.binding_id,
      token_id: row.token_id
    });
  }
  return { ok: true };
}

export async function closeBinding(input: {
  account: PortalAccount;
  wal?: WalTokenRoutePort;
  actor: string;
  actorIsOwner: boolean;
  actorKind: "member" | "owner";
  operationId: string;
  rotateInstance?: boolean;
}): Promise<{ ok: true } | { ok: false; status: number; code: string; message: string }> {
  return withPortalWriteLock(async () => {
    const binding = await getActiveBindingByAccountUid(input.account.account_uid);
    if (!binding) return { ok: true };
    await updateBinding(binding.binding_id, { status: "closing" });
    await invalidateMemberSessions(input.account);
    const revoked = await revokeBindingTokens(
      binding,
      input.wal,
      input.actor,
      input.actorIsOwner,
      input.operationId,
      input.actorKind
    );
    if (!revoked.ok) return revoked;
    const ended = new Date().toISOString();
    await updateBinding(binding.binding_id, { status: "closed", ended_at: ended });
    if (input.rotateInstance) await rotateAgentInstance(binding.bound_agent_id);
    await recordPortalEvent({
      operation_id: input.operationId,
      kind: "unbind",
      ts: ended,
      result: "ok",
      actor_id: input.actor,
      actor_kind: input.actorKind,
      target_agent_id: binding.bound_agent_id,
      binding_id: binding.binding_id,
      token_id: null
    });
    return { ok: true };
  });
}

export async function disableMemberAccount(account: PortalAccount): Promise<void> {
  await updatePortalAccount(account.id, {
    enabled: false,
    session_version: account.session_version + 1
  });
  await invalidateMemberSessions(account);
}

export { getActiveBindingByAgentId };
