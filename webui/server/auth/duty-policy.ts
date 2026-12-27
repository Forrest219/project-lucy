import { z } from "zod";
import { connectionIdsEquivalent, isBuiltinRoleId, isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import { computePolicyDigest as digest } from "../config-digest.js";
import { findAdminByUid, loadAdminsConfig, type AdminsConfig } from "./admins-store.js";
import { isDelegatedTuple, sameTuple, tupleKind, type DutyTuple } from "./duty-registry.js";

export const dutyId = z.string().min(1).max(256).refine(s => s.trim() === s && !/[\x00-\x1f\x7f*%\\]/.test(s));
const objectKey = dutyId.refine(s => !s.startsWith("/") && !s.includes("//")
  && s.normalize("NFC") === s && !s.split("/").some(part => part === "." || part === ".."));
const ids = z.array(dutyId).max(1000);
const source = z.object({ connection_id: dutyId, source: dutyId }).strict();
export const dutyScope = z.object({
  connection_ids: ids.optional(),
  object_keys: z.array(objectKey).max(1000).optional(),
  instance_read: z.literal(true).optional(),
  role_ids: ids.optional(),
  agent_ids: ids.optional(),
  allowed_row_policy_templates: ids.optional(),
  allowed_sources: z.array(source.extend({ capability: dutyId })).optional(),
  allowed_constraints: z.array(source.extend({ column: dutyId, allowed_values: ids.min(1) })).optional()
}).strict();
export const dutyCapabilities = z.array(z.object({
  capability_id: dutyId, action: dutyId, view: dutyId
}).strict()).min(1).max(512);
type Authority = { capabilities: DutyTuple[]; scope: z.infer<typeof dutyScope> };
export function validDuty({ capabilities, scope: s }: Authority) {
  return capabilities.every(c => {
    switch (tupleKind(c)) {
      case "instance": return s.instance_read === true;
      case "connection": return !!s.connection_ids?.length;
      case "runtime": return !!s.object_keys?.includes("mcp-runtime") && !!s.connection_ids?.length;
      case "wiki": return !!s.object_keys?.some(k => k.startsWith("wiki/") && k.length > 5);
      case "metric": return !!s.object_keys?.length && (c.capability_id !== "source.metadata" || !!s.connection_ids?.length);
      case "mcp":
        return !!s.object_keys?.length && !s.object_keys.some(k => k.includes("/"))
          && !s.role_ids?.some(isBuiltinRoleId) && !s.connection_ids?.some(isTelemetryConnectionId)
          && !s.allowed_sources?.some(x => isTelemetryConnectionId(x.connection_id))
          && !s.allowed_constraints?.some(x => isTelemetryConnectionId(x.connection_id));
      default: return false;
    }
  });
}
export const dutyGrant = z.object({
  grant_id: dutyId, subject_account_uid: dutyId, revision: z.number().int().positive(),
  capabilities: dutyCapabilities, scope: dutyScope
}).strict().refine(validDuty);
const delegation = z.object({
  delegation_id: dutyId, issuer_account_uid: dutyId, delegate_agent_id: dutyId,
  object_generation: dutyId, relationship: z.enum(["bound", "unbound"]), subject_account_uid: dutyId.optional(),
  revision: z.number().int().positive(), status: z.enum(["active", "revoked"]),
  effective_at: z.string().datetime({offset:true}), expires_at: z.string().datetime({offset:true}),
  capabilities: dutyCapabilities, scope: dutyScope
}).strict().refine(d => (d.relationship === "bound") === !!d.subject_account_uid
  && d.capabilities.every(isDelegatedTuple) && validDuty(d));
export type DutyGrant = z.infer<typeof dutyGrant>;
export type DutyScope = z.infer<typeof dutyScope>;
export type McpDelegation = z.infer<typeof delegation>;
export type DutyTarget = DutyTuple & { connection_id?: string; object_key?: string };

const policyShape = z.object({
  schema_version: z.literal(1), mode: z.enum(["legacy", "enforced"]),
  generation: z.number().int().nonnegative(), digest: dutyId,
  duty_grants: z.array(dutyGrant), mcp_delegations: z.array(delegation)
}).strict();
export type DutyPolicy = z.infer<typeof policyShape>;
const receiptShape = z.object({
  key_hash: dutyId, request_hash: dutyId, operation_id: dutyId, generation: z.number().int(), digest: dutyId,
  delegation_id: dutyId.optional()
}).strict();
export type Receipt = z.infer<typeof receiptShape>;
export const activationShape = z.object({
  operation_id: dutyId, from_generation: z.number().int(), target_generation: z.number().int(),
  digest: dutyId, phase: z.enum(["pending_runtime", "active", "aborted"]),
  previous: policyShape.optional()
}).strict();
export type Activation = z.infer<typeof activationShape>;
export type DutyState = { policy: DutyPolicy; activation?: Activation; receipts: Receipt[] };

export function sealPolicy(input: Omit<DutyPolicy, "digest"> | DutyPolicy): DutyPolicy {
  const { schema_version, generation, mode, duty_grants, mcp_delegations } = input;
  const data = { schema_version, generation, mode,
    duty_grants: [...duty_grants].sort((a,b) => a.grant_id < b.grant_id ? -1 : a.grant_id === b.grant_id ? 0 : 1),
    mcp_delegations };
  return { ...data, digest: digest(data) };
}

export function checkedPolicy(raw: unknown) {
  const p = policyShape.parse(raw);
  const bindings = new Map<string, string>();
  for (const d of p.mcp_delegations) {
    if (d.status !== "active") continue;
    const identity = JSON.stringify([d.object_generation, d.relationship, d.subject_account_uid]);
    const existing = bindings.get(d.delegate_agent_id);
    if (existing && existing !== identity) throw new Error("DUTY_BINDING_CONFLICT");
    bindings.set(d.delegate_agent_id, identity);
  }
  if (sealPolicy(p).digest !== p.digest || new Set(p.duty_grants.map(g => g.grant_id)).size !== p.duty_grants.length
      || new Set(p.mcp_delegations.map(d => d.delegation_id)).size !== p.mcp_delegations.length) throw new Error("DUTY_POLICY_CORRUPT");
  return p;
}

/** The root envelope, account rows and activation record are published in one audited file. */
export function dutyState(config: AdminsConfig): DutyState {
  const raw = config.preservedRoot?.duty_policy;
  const rows = config.admins.flatMap(a => {
    if (a.preserved?.duty_grants === undefined) return [];
    const grants = z.array(dutyGrant).parse(a.preserved.duty_grants);
    if (grants.some(g => g.subject_account_uid !== a.account_uid)) throw new Error("DUTY_UID_MISMATCH");
    return grants;
  });
  if (raw === undefined && !rows.length && !config.preservedRoot?.duty_grants) {
    return { policy: sealPolicy({ schema_version: 1, generation: 0, mode: "legacy", duty_grants: [], mcp_delegations: [] }), receipts: [] };
  }
  if (!raw || typeof raw !== "object" || config.preservedRoot?.duty_grants !== undefined)
    throw new Error("DUTY_POLICY_CORRUPT");
  const { activation: rawActivation, receipts: rawReceipts, ...rest } = raw as Record<string, unknown>;
  if ("duty_grants" in rest) throw new Error("DUTY_DUPLICATE_AUTHORITY");
  const policy = checkedPolicy({ mcp_delegations: [], ...rest, duty_grants: rows });
  const activation = activationShape.optional().parse(rawActivation);
  if (activation && (activation.target_generation !== policy.generation || activation.digest !== policy.digest))
    throw new Error("DUTY_ACTIVATION_MISMATCH");
  if (activation?.phase === "pending_runtime" && checkedPolicy(activation.previous).generation !== activation.from_generation)
    throw new Error("DUTY_PREVIOUS_MISMATCH");
  const receipts = z.array(receiptShape).default([]).parse(rawReceipts);
  return { policy, activation, receipts };
}

export function storeDutyState(config: AdminsConfig, state: DutyState): AdminsConfig {
  const { duty_grants, ...root } = checkedPolicy(state.policy);
  const next = {
    ...config,
    preservedRoot: { ...config.preservedRoot, duty_policy: { ...root, receipts: state.receipts,
      ...(state.activation ? { activation: state.activation } : {}) } },
    admins: config.admins.map(a => ({ ...a, preserved: { ...a.preserved,
      duty_grants: duty_grants.filter(g => g.subject_account_uid === a.account_uid) } }))
  };
  dutyState(next);
  return next;
}

export function matchesTarget(grant: Authority, target: DutyTarget): boolean {
  if (!tupleKind(target) || !grant.capabilities.some(c => sameTuple(c, target))) return false;
  const { scope } = grant;
  if (target.capability_id === "source.metadata" && (!target.connection_id || !target.object_key)) return false;
  if (tupleKind(target) === "connection" && !target.connection_id) return false;
  if (tupleKind(target) === "metric" && !target.object_key) return false;
  if (target.connection_id !== undefined && (!dutyId.safeParse(target.connection_id).success
    || !scope.connection_ids?.some(id => connectionIdsEquivalent(id, target.connection_id!)))) return false;
  if (target.object_key !== undefined && (!objectKey.safeParse(target.object_key).success
    || !scope.object_keys?.some(key => objectKey.safeParse(key).success && (target.object_key === key
      || (key.endsWith("/") && target.object_key!.startsWith(key)))))) return false;
  if (target.object_key === undefined && target.connection_id === undefined)
    return tupleKind(target) === "instance" && scope.instance_read === true;
  if ((tupleKind(target) === "wiki" || tupleKind(target) === "mcp") && !target.object_key) return false;
  return true;
}
export function matchesDuty(grants: DutyGrant[], uid: string, target: DutyTarget): boolean {
  return !!uid && grants.some(g => g.subject_account_uid === uid && matchesTarget(g, target));
}

/** Only unchanged subjects continue during pending activation. Never use the previous grant as a fallback. */
export function effectiveDuty(state: DutyState): DutyPolicy {
  const { policy, activation } = state;
  if (activation?.phase !== "pending_runtime") return policy;
  const previous = activation.previous!;
  return { ...policy, mode: policy.mode === "legacy" && previous.mode === "legacy" ? "legacy" : "enforced",
    duty_grants: policy.duty_grants.filter(g => previous.mode === "enforced" && previous.duty_grants.some(p => digest(g) === digest(p))),
    mcp_delegations: policy.mcp_delegations.filter(d => previous.mcp_delegations.some(p => digest(d) === digest(p))) };
}
export async function loadDutyPolicy(projectRoot: string) {
  return effectiveDuty(dutyState(await loadAdminsConfig({ projectRoot, fresh: true })));
}

function intersect(left: DutyScope, right: DutyScope): DutyScope {
  const shared = (a?: string[], b?: string[]) => a?.filter(v => b?.includes(v)) ?? [];
  return {
    object_keys: shared(left.object_keys, right.object_keys), role_ids: shared(left.role_ids, right.role_ids),
    agent_ids: shared(left.agent_ids, right.agent_ids), connection_ids: shared(left.connection_ids, right.connection_ids),
    allowed_row_policy_templates: shared(left.allowed_row_policy_templates, right.allowed_row_policy_templates),
    allowed_sources: left.allowed_sources?.filter(s => right.allowed_sources?.some(t => digest(s) === digest(t))) ?? [],
    allowed_constraints: left.allowed_constraints?.flatMap(s => (right.allowed_constraints ?? [])
      .filter(t => t.connection_id === s.connection_id && t.source === s.source && t.column === s.column)
      .map(t => ({ ...s, allowed_values: shared(s.allowed_values, t.allowed_values) })).filter(t => t.allowed_values.length)) ?? []
  };
}
export async function resolveDelegations(projectRoot: string, delegateAgentId: string, target: DutyTarget,
  verifiedAgent?: { id: string; object_generation?: string; enabled?: boolean }): Promise<McpDelegation[]> {
  if (!isDelegatedTuple(target) || !target.object_key) return [];
  const users = verifiedAgent ? [verifiedAgent] : (await (await import("../admin/access-config.js")).readAccessYaml(projectRoot)).config.users;
  const agents = users.filter(u => u.id === delegateAgentId);
  if (agents.length !== 1 || !agents[0].object_generation || agents[0].enabled === false) return [];
  const config = await loadAdminsConfig({ projectRoot, fresh: true });
  return delegationSnapshot(config).authorize(agents[0], target);
}

/** A list response must be derived from one authority generation, including account validity. */
export function delegationSnapshot(config: AdminsConfig) {
  const p = effectiveDuty(dutyState(config));
  const now = Date.now();
  const active = p.mcp_delegations.filter(d => d.status === "active" && now >= Date.parse(d.effective_at)
    && now < Date.parse(d.expires_at) && (!d.subject_account_uid || findAdminByUid(config, d.subject_account_uid)?.enabled));
  const stamp = digest({ policy: p, active: active.map(d => d.delegation_id) });
  function authorize(agent: { id: string; object_generation?: string; enabled?: boolean }, target: DutyTarget) {
    if (!isDelegatedTuple(target) || !target.object_key || !agent.object_generation || agent.enabled === false) return [];
    return active.flatMap(d => {
      if (d.delegate_agent_id !== agent.id || d.object_generation !== agent.object_generation || !matchesTarget(d, target)) return [];
      if (d.relationship === "unbound") return [d];
      return p.duty_grants.filter(g => g.subject_account_uid === d.subject_account_uid && matchesTarget(g, target))
        .map(g => ({ ...d, scope: intersect(g.scope, d.scope) }));
    });
  }
  return { active, stamp, authorize };
}

/** Called by the original account write inside the same admins.yaml critical section. */
export function withdrawAccountDuty(before: AdminsConfig, next: AdminsConfig, uid?: string) {
  if (!uid || !before.preservedRoot?.duty_policy) return next;
  const state = dutyState(before);
  const p = state.policy;
  if (!p.duty_grants.some(g => g.subject_account_uid === uid)
      && !p.mcp_delegations.some(d => d.subject_account_uid === uid && d.status === "active")) return next;
  if (state.activation?.phase === "pending_runtime") throw new Error("DUTY_PENDING_RUNTIME");
  const policy = sealPolicy({ ...p, generation: p.generation + 1,
    duty_grants: p.duty_grants.filter(g => g.subject_account_uid !== uid),
    mcp_delegations: p.mcp_delegations.map(d => d.subject_account_uid === uid && d.status === "active"
      ? { ...d, status: "revoked", revision: d.revision + 1 } : d) });
  return storeDutyState(next, { policy, receipts: state.receipts });
}
