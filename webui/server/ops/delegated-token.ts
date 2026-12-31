/** REQ-0178. One legacy authority (ops_operations), one durable access write.
 * Plaintext lives only inside executeGroup. The MCP response and all durable
 * receipts are constructed from a small allowlist of metadata. */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { readAccessRecoveryState } from "../access-recovery.js";
import { evaluateAccessGovernanceGate } from "../access-governance-gate.js";
import { ACCESS_YAML_REL, readAccessYaml, runInAccessPublishWindow, writeAccessConfigFileWithAuditClosure,
  type YamlToken } from "../admin/access-config.js";
import { buildTokenDisplayHint, isValidTokenDisplayHint } from "../admin/token-display-hint.js";
import { assertStrictExtension, isAbsentExpiry, normalizeNewTokenExpiry } from "../admin/token-expiry-policy.js";
import { withAdminsWrite } from "../auth/admins-store.js";
import { computeAccessConfigDigest, getPolicyRuntimeStatus } from "../proxy/acl.js";
import { isTokenRevoked } from "../proxy/audit.js";
import { narrowAuthorization, tokenHashPrefixOf } from "../proxy/authorization-barrier.js";
import { notifyCompileDependencyChanging } from "../compile/invalidation.js";
import { canonicalConfiguredTokenHashes, invalidateAccessConfigCache, normalizeExpiresAtInput, type AccessConfig } from "../proxy/identity.js";
import { instanceBinding } from "../shared-operations.js";
import { stringifyAccessYamlDocument } from "../yaml-parse-async.js";
import { getOpsToolSpec } from "./control-plane.js";
import { openCredentialChannel } from "./credential-channel.js";
import { authorizeAgent, confirmation, type Verified } from "./delegated-agent.js";
import { computePlanDigest, runOpsCommit, runOpsPreview, type OpsGroupContext, type OpsPlan, type OpsToolAdapter } from "./ops-batch.js";
import { opsDeny, opsOk } from "./ops-envelope.js";
import { getOpsDatabase, loadOperationMembers, loadOperationRow, loadPlanRow, operationKey, opsExecutionId, planDigestOf, stableStringify } from "./ops-idempotency.js";
import { recoverPending } from "./ops-recovery.js";
import type { OpsToolInvocation } from "./ops-tools.js";

export const tokenApplyName = "gov_token_apply";
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const token_id = z.string().regex(/^[a-f0-9]{24}$/);
const expires_at = z.string().max(48);
const request = z.discriminatedUnion("action", [
  z.object({ ...confirmation, action: z.literal("issue"), label: identifier, expires_at,
    recipient_uid: identifier, channel_id: identifier }).strict(),
  z.object({ ...confirmation, action: z.literal("renew"), token_id, expires_at }).strict(),
  z.object({ ...confirmation, action: z.literal("revoke"), token_id }).strict()
]);
export type Target = z.infer<typeof request>;
type Channel = Awaited<ReturnType<typeof openCredentialChannel>>;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const tokenId = (id: string, hash: string) => sha(id + "\0" + hash).slice(0, 24);
const audit = { filePath: "ops/credential-lifecycle", changeType: "token_apply", assetKind: "governance" as const };
const auditId = (executionId: string) => `credential:${planDigestOf(executionId)}`;
const unavailable = () => opsDeny("ops_operation_recovery_required", undefined, "提交结果待核对，请用原操作号查询，勿重复签发。");
const denied = () => opsDeny("ops_grant_unmatched", undefined, "请核对普通助手、委托和逐项操作权限。高危目标由所有者在管理页面处理。");
const stale = () => opsDeny("ops_plan_stale", undefined, "目标、委托或接收端已变化，请重新预演。");
const conflict = () => opsDeny("IDEMPOTENCY_CONFLICT", { status: 409 });
const noChannel = () => opsDeny("private_delivery_unavailable", undefined,
  "未核实本人私有接收端，未签发。请由有权人员在管理页面办理并安全交接。");

export function metadata(agent: string, token: YamlToken) {
  return { token_id: tokenId(agent, token.hash), token_display_hint: isValidTokenDisplayHint(token.token_hint) ? token.token_hint : null,
    expires_at: token.expires_at ?? null };
}

export async function prepare(auth: Verified, t: Target) {
  const { agent } = auth;
  const tokens = agent.tokens;
  if (t.action !== "revoke" && agent.enabled === false) return null;
  if (t.action === "issue" && tokens.some(token => token.label === t.label)) return null;
  const existing = t.action === "issue" ? [] : tokens.filter(token => tokenId(agent.id, token.hash) === t.token_id);
  const old = existing[0];
  if (t.action !== "issue") {
    if (existing.length !== 1 || !old || canonicalConfiguredTokenHashes(old).length !== 1 ||
        canonicalConfiguredTokenHashes(old)[0] !== old.hash) return null;
    if (t.action === "renew") {
      if (isAbsentExpiry(old.expires_at) || (auth.wal ? auth.revoked.includes(old.hash) : await isTokenRevoked(old.hash))) return null;
      assertStrictExtension(old.expires_at, t.expires_at);
    }
  }
  const label = t.action === "issue" ? t.label : old.label;
  const gate = evaluateAccessGovernanceGate({
    targetKind: "token", targetId: agent.id + ":" + label,
    ...(t.action !== "revoke" ? { newValue: { userId: agent.id, label, hashPrefix: null },
      highTrafficCalls7d: await (await import("../admin/tokens.js")).agentCallsLast7d(agent.id) } : {})
  });
  if (gate.decision !== "allow" && gate.decision !== "warn") return null;
  const after = { action: t.action, role_ids: auth.roles, warnings: gate.findings.map(x => x.code).sort(),
    ...(t.action === "issue" ? { label, recipient_uid: t.recipient_uid, channel_id: t.channel_id } : { token_id: t.token_id }),
    ...(t.action !== "revoke" ? { expires_at: t.expires_at } : { revoked: true }) };
  return { old, after, before: old ? metadata(agent.id, old) : { token_count: tokens.length } };
}

type Prepared = NonNullable<Awaited<ReturnType<typeof prepare>>> & {
  auth: Verified; t: Target; input: OpsToolInvocation; operationId: string; proof: string;
  requestDigest: string; instance: string; channel?: Channel; receipt?: Receipt;
};
type Receipt = ReturnType<typeof metadata> & { delivery?: "not_sent" | "unconfirmed" | "received" };

async function certificate(ctx: OpsGroupContext) {
  const rows = (await getOpsDatabase()).prepare(
    "SELECT write_status,new_summary FROM config_change_log WHERE request_id=? AND file_path=? AND actor=? AND actor_type='mcp_control_plane' AND target_id=?"
  ).all(auditId(ctx.executionId), ACCESS_YAML_REL, ctx.actor, ctx.members[0].id) as { write_status: string; new_summary: string }[];
  if (rows.length !== 1 || (await readAccessRecoveryState(ctx.projectRoot)).required) return "unknown";
  if (rows[0].write_status === "rolled_back") return "failed";
  if (rows[0].write_status !== "committed") return "unknown";
  const { config } = await readAccessYaml(ctx.projectRoot);
  const status = getPolicyRuntimeStatus();
  const summary = JSON.parse(rows[0].new_summary);
  if (status.degradedGlobal || status.accessConfigDigest !== computeAccessConfigDigest(config as AccessConfig)
    || summary.expected !== planDigestOf(config.users.find(u => u.id === ctx.members[0].id))) return "unknown";
  return "succeeded";
}

function adapterFor(p?: Prepared): OpsToolAdapter {
  return {
    toolName: tokenApplyName,
    operationAudit: () => audit,
    parseTargets: args => [request.parse(args).target_id],
    targetId: id => String(id), connectionId: () => "",
    async buildPlan() {
      if (!p) throw new Error("missing_authority");
      const id = p.t.target_id;
      return { perTarget: [{ id, groupId: "credential", connectionId: "", writeSet: ["credentials"],
        payload: { instance: p.instance, binding: p.auth.binding, request_digest: p.requestDigest, proof: p.proof },
        before: p.before, after: p.after, blockers: [], audit: { ...audit, targetId: id } }],
        groups: [{ id: "credential", memberIds: [id], sharedFiles: ["credentials"] }] };
    },
    async executeGroup(ctx) {
      if (!p || ctx.members.length !== 1 || ctx.members[0].payload.proof !== p.proof) throw new Error("ops_plan_stale");
      try { return await writeCredential(ctx, p); }
      catch { throw new Error("credential_write_unconfirmed"); }
    },
    async rollbackGroup(ctx) { return { complete: await certificate(ctx) === "failed" }; },
    recoverReceipt: operation_state => ({ operation_state }),
    async verifyGroup(ctx) { return { members: [{ id: ctx.members[0].id, state: await certificate(ctx) }] }; }
  };
}

async function writeCredential(ctx: OpsGroupContext, p: Prepared) {
  const { auth, input, t, old, channel } = p;
  const { agent, access, ticket } = auth;
  const db = await getOpsDatabase();
  const plain = t.action === "issue" ? randomBytes(32).toString("hex") : "";
  const token: YamlToken = t.action === "issue"
    ? { label: t.label, created: new Date().toISOString().slice(0, 10), hash: "sha256:" + sha(plain),
        token_hint: buildTokenDisplayHint(plain), expires_at: t.expires_at }
    : t.action === "renew" ? { ...old, expires_at: t.expires_at } : old;
  const tokens = t.action === "issue" ? [...agent.tokens, token] : t.action === "renew"
    ? agent.tokens.map(item => item === old ? token : item) : agent.tokens.filter(item => item !== old);
  const updated = { ...agent, tokens };
  const candidate = { ...access.config, users: access.config.users.map(item => item.id === agent.id ? updated : item) };
  const info = metadata(agent.id, token);
  notifyCompileDependencyChanging({
    kind: "role_write",
    reason: "delegated_credential_write",
    allSources: true,
    projectRoot: ctx.projectRoot
  });
  const result = await writeAccessConfigFileWithAuditClosure(ctx.projectRoot, ACCESS_YAML_REL,
    await stringifyAccessYamlDocument(candidate), {
      enabled: true, actor: ctx.actor, actorType: "mcp_control_plane", requestId: auditId(ctx.executionId),
      changeType: "token_" + t.action, targetId: agent.id, oldSummary: p.before,
      newSummary: { ...info, operation_id: p.operationId, request_digest: p.requestDigest,
        delegation_id: ticket.delegation_id, issuer_account_uid: ticket.issuer_account_uid,
        subject_account_uid: ticket.subject_account_uid ?? null, expected: planDigestOf(updated) }
    }, {
      source: "mcp:gov_token_apply", expectedVersion: access.version, kind: "agent_save",
      beforeFileWrite: async () => {
        await channel?.check();
        if ((await authorizeAgent(input, t))?.proof !== auth.proof) throw new Error("ops_plan_stale");
        if (t.action !== "revoke") normalizeNewTokenExpiry(t.expires_at);
        if (t.action === "renew" && await isTokenRevoked(old.hash)) throw new Error("revoked");
        if (t.action === "revoke") {
          // Deny first. Even if the file has to roll back, a revoked credential never comes back to life.
          db.prepare("INSERT OR IGNORE INTO revoked_tokens (token_hash,revoked_at,reason) VALUES (?,?,?)")
            .run(old.hash, new Date().toISOString(), "manual_revoke");
          const prefix = tokenHashPrefixOf(old);
          await narrowAuthorization({ kind: "subjects", agentIds: prefix ? [] : [agent.id], tokenHashes: prefix ? [prefix] : [] });
        }
      }
    });
  invalidateAccessConfigCache();
  if (result.status !== "committed" || result.runtimeAck !== true || result.recoveryRequired) throw new Error();
  ctx.setEffectPhase(agent.id, "activated");
  p.receipt = info;
  if (t.action === "issue" && channel) {
    p.receipt.delivery = "not_sent";
    try {
      const fresh = await authorizeAgent(input, t);
      if (fresh?.binding !== auth.binding || fresh.stamp !== auth.stamp ||
          planDigestOf(fresh.access.config) !== planDigestOf(candidate) || await isTokenRevoked(token.hash)) return p.receipt;
      const final = await authorizeAgent(input, t);
      if (final?.proof !== fresh.proof || await isTokenRevoked(token.hash)) return p.receipt;
      const limit = Math.min(auth.credentialExpiry, Date.parse(ticket.expires_at), Date.parse(t.expires_at));
      const sent = p.receipt;
      if (await channel.deliver(p.operationId, plain, limit, () => { sent.delivery = "unconfirmed"; })) sent.delivery = "received";
    } catch { /* A private disconnect cannot undo a committed issuance. */ }
  }
  return p.receipt;
}

export const tokenRecoveryAdapter = adapterFor();

export function receipt(t: Target, operation_id: string, info: Receipt, replayed: boolean) {
  return opsOk({ operation_state: "succeeded", operation_id, target_id: t.target_id,
    action: t.action, token_id: info.token_id, token_display_hint: info.token_display_hint,
    expires_at: info.expires_at, runtimeAck: true, replayed,
    ...(t.action === "issue" ? { plaintext_already_delivered: true, delivery: info.delivery ?? "unconfirmed",
      message: info.delivery === "received" ? "已交付，待本人验证业务访问。" :
        (info.delivery === "not_sent" ? "已创建，未交付。" : "已创建，接收未确认。") +
          "不可再次领取，确认无法接收时先吊销再用新操作号签发。" }
      : { message: t.action === "revoke" ? "已吊销，请复核旧凭据失效。" : "仅延长到期时间，密钥未改变。" }) });
}

export async function invokeTokenChange(input: OpsToolInvocation, key: string | null) {
  const parsed = request.safeParse(input.args);
  if (!parsed.success) return opsDeny("invalid_arguments");
  const t = parsed.data;
  if (!t.dry_run && (!key || !t.plan_id || !t.confirm_digest)) return opsDeny("ops_confirmation_required");
  if (input.credentialWal && input.authority && !input.dataPlane)
    return (await import("./delegated-wal.js")).invokeDelegatedWal(input, t, key);
  if (input.authority || input.dataPlane) return opsDeny("ACCESS_CONTROL_WRITER_UNAVAILABLE", undefined, "请由有权人员在管理页面办理。");
  const run = async () => {
    const auth = await authorizeAgent(input, t);
    if (!auth) return denied();
    const db = await getOpsDatabase();
    const actor = "mcp:" + input.userId;
    const base = { projectRoot: input.projectRoot, actor, delegatedFrom: auth.delegatedFrom };
    const binding = await instanceBinding(input.projectRoot, db);
    const operationId = key ? (await import("../admin/tokens.js")).deriveWalTokenOperationId(
      stableStringify([binding, actor, "op.gov.token_apply", key])) : "";
    if (t.action !== "revoke") {
      try { t.expires_at = normalizeExpiresAtInput(t.expires_at.trim()) ?? ""; }
      catch { return opsDeny("invalid_arguments"); }
    }
    const { action, target_id, dry_run, plan_id, confirm_digest, idempotency_key: _, ...candidate } = t;
    const requestDigest = sha(stableStringify({ action, target_agent_id: target_id, normalized_candidate: candidate }));
    const commit = { ...base, tool: getOpsToolSpec(tokenApplyName)!, grants: auth.grants,
      idempotencyKey: key!, planId: plan_id!, confirmDigest: confirm_digest!, requestTargetIds: [target_id] };
    let plan: OpsPlan | undefined;
    if (!dry_run) {
      const row = loadOperationRow(db, operationKey(key!, tokenApplyName));
      const stored = row ?? loadPlanRow(db, plan_id!);
      plan = stored?.plan as unknown as OpsPlan | undefined;
      if (!plan || plan.toolName !== tokenApplyName || plan.actor !== actor) return row ? conflict() : denied();
      if (plan.perTarget.length !== 1 || plan.perTarget[0].payload.request_digest !== requestDigest) return conflict();
      if (plan.planId !== plan_id || plan.planDigest !== stored?.planDigest ||
          computePlanDigest(plan) !== plan.planDigest || confirm_digest !== plan.planDigest)
        return opsDeny("ops_confirm_digest_mismatch");
      const member = plan.perTarget[0];
      if (member.payload.binding !== auth.binding || member.payload.instance !== binding) return stale();
      if (row) {
        const members = loadOperationMembers(db, row.operationKey);
        const prior = members[0];
        if (members.length !== 1 || prior.targetId !== target_id || prior.attempt !== row.attempt) return unavailable();
        if (row.status !== "succeeded" && row.status !== "failed") {
          await recoverPending({ ...base, database: db, opKey: row.operationKey, opRec: row,
            adapter: tokenRecoveryAdapter, execSet: row.execSet,
            members: [{ target: member, targetKey: prior.targetKey, state: prior.status, attempt: prior.attempt,
              auditId: prior.auditId, result: prior.result, prior }] });
        }
        const current = loadOperationRow(db, row.operationKey);
        if (current?.status === "failed") return opsDeny("ops_write_rolled_back");
        if (current?.status !== "succeeded") return unavailable();
        const rows = db.prepare("SELECT new_summary FROM config_change_log WHERE request_id=? AND actor=? AND file_path=? AND target_id=? AND write_status='committed'")
          .all(auditId(opsExecutionId(row.operationKey, row.attempt, "credential")),
            actor, ACCESS_YAML_REL, target_id) as { new_summary: string }[];
        if (rows.length !== 1) return unavailable();
        const info = JSON.parse(rows[0].new_summary);
        if (info.operation_id !== operationId || info.request_digest !== requestDigest || !token_id.safeParse(info.token_id).success) return unavailable();
        const detail = (prior.result as { detail?: Receipt } | null)?.detail;
        const delivery = detail?.token_id === info.token_id && detail?.delivery === "not_sent" ? "not_sent" :
          detail?.token_id === info.token_id && detail?.delivery === "received" ? "received" : "unconfirmed";
        return receipt(t, operationId, { ...info, delivery }, true);
      }
      if (Date.parse(plan.expiresAt) <= Date.now()) return stale();
      if (db.prepare("SELECT 1 FROM ops_targets t JOIN ops_operations o USING(operation_key) WHERE o.tool_name=? AND t.target_id=? AND o.status NOT IN ('succeeded','failed') LIMIT 1")
        .get(tokenApplyName, target_id)) return unavailable();
    }
    let prepared: Awaited<ReturnType<typeof prepare>>;
    try {
      if (t.action !== "revoke") t.expires_at = normalizeNewTokenExpiry(t.expires_at);
      prepared = await prepare(auth, t);
    } catch { return opsDeny("invalid_arguments", undefined, "请核对有效期与凭据状态，续期仅允许延长。"); }
    if (!prepared) return denied();
    let channel: Channel | undefined;
    try {
      if (t.action === "issue") {
        if (t.recipient_uid === input.userId || t.recipient_uid === auth.delegatedFrom) return denied();
        try {
          channel = await openCredentialChannel({ target_id, target_generation: auth.agent.object_generation!,
            recipient_uid: t.recipient_uid, channel_id: t.channel_id });
        } catch { return noChannel(); }
      }
      const proof = planDigestOf({ authority: auth.proof, binding, channel: channel?.stamp, after: prepared.after });
      if ((plan && plan.perTarget[0].payload.proof !== proof) || (await authorizeAgent(input, t))?.proof !== auth.proof) return stale();
      const p: Prepared = { ...prepared, auth, t, input, operationId, requestDigest, proof, channel, instance: binding };
      const adapter = adapterFor(p);
      if (dry_run) return runOpsPreview({ ...base, request: input.args, adapter });
      const result = await runOpsCommit({ ...commit, adapter });
      if (!result.ok) return result;
      if (result.data.operation_state === "failed") return opsDeny("ops_write_rolled_back");
      if (result.data.warning || result.data.operation_state !== "succeeded" || !p.receipt) return unavailable();
      return receipt(t, operationId, p.receipt, false);
    } finally { channel?.close(); }
  };
  try {
    return await (t.dry_run ? run() : runInAccessPublishWindow("agent_save", input.projectRoot, () => withAdminsWrite(run)));
  } catch { return unavailable(); }
}
