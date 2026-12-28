/** REQ-0178 — C3 for the split WAL writer. Preview is ephemeral. A restart
 * invalidates unused previews, but never loses a committed operation receipt. */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { runInAccessPublishWindow, type YamlUser } from "../admin/access-config.js";
import { getAuditDb } from "../admin/audit.js";
import { prepareDelegatedAgent } from "../admin/agents.js";
import { deriveWalTokenOperationId } from "../admin/tokens.js";
import { buildTokenDisplayHint } from "../admin/token-display-hint.js";
import { normalizeNewTokenExpiry } from "../admin/token-expiry-policy.js";
import { normalizeExpiresAtInput } from "../proxy/identity.js";
import { withAdminsWrite } from "../auth/admins-store.js";
import { instanceBinding } from "../shared-operations.js";
import type { DelegatedReceipt } from "../access-store/wal-delegated-receipt.js";
import type { WalTokenChange } from "../access-store/wal-joint-rows.js";
import { authorizeAgent, change, type Change } from "./delegated-agent.js";
import { prepare, metadata, receipt, type Target } from "./delegated-token.js";
import { openCredentialChannel } from "./credential-channel.js";
import { opsDeny, opsOk } from "./ops-envelope.js";
import { planDigestOf, stableStringify } from "./ops-idempotency.js";
import type { OpsToolInvocation } from "./ops-tools.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const stale = () => opsDeny("ops_plan_stale", undefined, "预演已过期或授权、接收端发生变化，请重新预演。");
const denied = () => opsDeny("ops_grant_unmatched", undefined, "请核对目标、委托和操作授权。高危操作请由所有者在管理页面办理。");
const uncertain = (operation_id?: string) => opsDeny("ops_operation_recovery_required", { operation_id },
  "请用原操作号核对结果，勿重复签发。确认未交付时，先吊销再重新办理。");
const conflict = () => opsDeny("IDEMPOTENCY_CONFLICT", { status: 409 });
function tokenAction(value: Change | Target): value is Target {
  return value.action === "issue" || value.action === "renew" || value.action === "revoke";
}
export async function invokeDelegatedWal(input: OpsToolInvocation, t: Change | Target, key: string | null) {
  const port = input.credentialWal;
  if (!port || !input.authority?.confirmWrite) return denied();
  const run = async () => {
    const auth = await authorizeAgent(input, t);
    if (!auth?.wal || !auth.agent.object_generation) return denied();
    const { agent, ticket } = auth;
    const { action, target_id, dry_run, plan_id, confirm_digest, idempotency_key: _, ...candidate } = t;
    if ("expires_at" in t && "expires_at" in candidate) {
      try { candidate.expires_at = t.expires_at = normalizeExpiresAtInput(t.expires_at.trim()) ?? ""; }
      catch { return opsDeny("invalid_arguments"); }
    }
    const actor = "mcp:" + input.userId;
    const instance = await instanceBinding(input.projectRoot, await getAuditDb());
    const namespace = tokenAction(t) ? "op.gov.token_apply" : "op.gov.agent_apply";
    const identity = {
      operationId: deriveWalTokenOperationId(stableStringify([instance, actor, namespace, key])),
      keyHash: sha(stableStringify([instance, namespace, key])), actor,
      requestDigest: sha(stableStringify({ action, target_agent_id: target_id, normalized_candidate:
        tokenAction(t) ? candidate : change(t) }))
    };
    const { operationId, requestDigest } = identity;
    const answer = (record: DelegatedReceipt, delivery: "not_sent" | "unconfirmed" | "received", replayed: boolean) => {
      if (record.action !== action || record.target !== target_id || record.binding !== auth.binding) return stale();
      if (record.plan !== plan_id || record.confirm !== confirm_digest) return opsDeny("ops_confirm_digest_mismatch");
      if (tokenAction(t))
        return record.token ? receipt(t, operationId, { ...record.token, delivery }, replayed) : uncertain(operationId);
      return opsOk({ operation_state: "succeeded", operation_id: operationId, agent_id: target_id, action,
        ...change(t), runtimeAck: true, replayed, message: replayed ? "原操作已生效，当前状态请另行核对。" : "已更新，请由本人核对业务访问。" });
    };
    if (!dry_run) {
      const prior = port.lookup(identity);
      if (prior.status === "committed") return answer(prior.metadata, prior.delivery, true);
      if (["conflict", "actor_mismatch", "payload_mismatch"].includes(prior.status)) return conflict();
      if (prior.status === "not_committed") return opsDeny("ops_write_rolled_back");
      if (prior.status !== "missing") return uncertain(operationId);
    }
    const plan = dry_run ? randomUUID() : plan_id!;
    const preview = dry_run ? null : port.preview(plan);
    if (!dry_run && (!preview || preview.deadline <= Date.now() || preview.digest !== confirm_digest)) return stale();
    const deadline = preview?.deadline ?? Math.min(Date.now() + 300000, auth.credentialExpiry, Date.parse(ticket.expires_at));
    let updated: YamlUser = agent;
    let before: unknown, after: unknown;
    let tokenPlan: Awaited<ReturnType<typeof prepare>> = null;
    let channel: Awaited<ReturnType<typeof openCredentialChannel>> | undefined;
    try {
      if (tokenAction(t)) {
        try {
          if (t.action !== "revoke") t.expires_at = normalizeNewTokenExpiry(t.expires_at);
          tokenPlan = await prepare(auth, t);
        } catch { return opsDeny("invalid_arguments"); }
        if (!tokenPlan) return denied();
        ({ before, after } = tokenPlan);
        if (t.action === "issue") {
          if (t.recipient_uid === input.userId || t.recipient_uid === auth.delegatedFrom) return denied();
          try {
            channel = await openCredentialChannel({ target_id, target_generation: agent.object_generation!,
              recipient_uid: t.recipient_uid, channel_id: t.channel_id });
          } catch {
            return opsDeny("private_delivery_unavailable", undefined, "本人私有端未核实，未签发。请由有权人员在管理页面安全交接。");
          }
        }
      } else {
        if (action === "toggle" && (agent.enabled !== false) === t.enabled) return opsDeny("ops_no_change");
        const patch = await prepareDelegatedAgent(auth.access.config, agent, change(t));
        if (!patch) return denied();
        updated = patch.updated;
        before = { enabled: agent.enabled !== false, role_ids: auth.roles };
        after = patch.after;
      }
      const digest = planDigestOf({ plan, proof: auth.proof, instance, requestDigest, deadline, before, after, channel: channel?.stamp });
      if (!dry_run && digest !== preview?.digest) return stale();
      if (!dry_run) await channel?.check();
      if ((await authorizeAgent(input, t))?.proof !== auth.proof) return stale();
      if (dry_run) {
        if (!port.remember(plan, digest, deadline)) return opsDeny("ops_plan_capacity");
        return opsOk({ mode: "preview", plan_id: plan, confirm_digest: digest,
          expires_at: new Date(deadline).toISOString(), targets: [{ id: target_id, before, after }] });
      }
      const { getOpsToolSpec } = await import("./control-plane.js");
      const recheck = await input.authority!.confirmWrite!({ actor: input.userId, tool: getOpsToolSpec(input.toolName)!,
        targets: [{ id: target_id, connectionId: "" }] });
      if (!recheck.ok) return denied();
      const record: DelegatedReceipt = {
        action, target: target_id, binding: auth.binding, plan, confirm: digest,
        keyHash: identity.keyHash, issuer: ticket.issuer_account_uid, subject: ticket.subject_account_uid ?? null,
        delegation: ticket.delegation_id, validUntil: Math.min(deadline, "expires_at" in t ? Date.parse(t.expires_at) : deadline)
      };
      let mutation: WalTokenChange | undefined, plaintext = "";
      if (t.action === "issue") {
        plaintext = randomBytes(32).toString("hex");
        const token = { hash: "sha256:" + sha(plaintext), label: t.label, token_hint: buildTokenDisplayHint(plaintext),
          created: new Date().toISOString(), expires_at: t.expires_at };
        mutation = { op: "issue", tokenHash: token.hash, agentId: target_id, issuedAt: token.created,
          expiresAt: t.expires_at, metadata: { label: t.label, token_hint: token.token_hint } };
        record.token = metadata(target_id, token);
      } else if (tokenPlan && (t.action === "renew" || t.action === "revoke")) {
        const old = tokenPlan.old;
        const expect = { agentId: target_id, issuedAt: old.created, expiresAt: old.expires_at ?? null };
        mutation = t.action === "renew" ? { op: "renew", tokenHash: old.hash, expect, expiresAt: t.expires_at }
          : { op: "revoke", tokenHash: old.hash, expect, reason: "manual_revoke" };
        record.token = metadata(target_id, t.action === "renew" ? { ...old, expires_at: t.expires_at } : old);
      }
      const result = await port.submit(identity, record, auth.wal, updated, mutation);
      if (!result || result.status === "refused") return stale();
      if (result.status === "not_committed") return opsDeny("ops_write_rolled_back");
      if (result.status !== "committed" || !result.receipt.runtimeAck) return uncertain(operationId);
      const rev = result.receipt.policyRev;
      const durable = port.lookup(identity);
      if (durable.status !== "committed" || durable.policyRev !== rev) return uncertain(operationId);
      const fresh = await authorizeAgent(input, t);
      if (fresh?.binding !== auth.binding || fresh.stamp !== auth.stamp ||
          fresh.wal?.policyRev !== rev || fresh.wal.policyRevision?.operationId !== operationId) return uncertain(operationId);
      if (channel && mutation?.op === "issue" && fresh.agent.tokens.some(v => v.hash === mutation.tokenHash) &&
          !fresh.revoked.includes(mutation.tokenHash)) {
        try {
          if (await channel.deliver(operationId, plaintext, record.validUntil,
            () => port.mark(identity, rev, "unconfirmed"))) await port.mark(identity, rev, "received");
        } catch { /* Keep the most recent durable dispatch state, never resend. */ }
      }
      const final = port.lookup(identity);
      return final.status === "committed" ? answer(final.metadata, final.delivery, false) : uncertain(operationId);
    } finally { channel?.close(); }
  };
  try {
    return await (t.dry_run ? run() : runInAccessPublishWindow("agent_save", input.projectRoot, () => withAdminsWrite(run)));
  } catch { return uncertain(); }
}
