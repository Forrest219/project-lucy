/** L25-16 D8. Internal batch consumption authority. This module exposes no
 * tool, accepts no principal from a client, and never uses the builder as the
 * consumer. A duty delegation authorizes ONE audited maintenance package. */
import path from "node:path";
import { readAccessRecoveryState } from "./access-recovery.js";
import { getAuditDb } from "./admin/audit.js";
import { ACCESS_YAML_REL, readAccessYaml } from "./admin/access-config.js";
import { findAdminByUid, loadAdminsConfig, type AdminsConfig } from "./auth/admins-store.js";
import { delegationSnapshot, dutyState, matchesTarget, type DutyGrant, type DutyScope } from "./auth/duty-policy.js";
import { computePolicyDigest as digest } from "./config-digest.js";
import { collectOpsGrants, type OpsGrant } from "./ops/ops-grants.js";
import { resolveRoleIds } from "./proxy/acl.js";
import { isTokenRevoked } from "./proxy/audit.js";
import { createConfirmedTokenHashResolver, resolveAccessConfigPath, type AccessConfig } from "./proxy/identity.js";
import { resolveSemanticInstanceId } from "./semantic-scopes.js";

export const batchConsumption = { capability_id: "semantic.publish", action: "consume", view: "change" } as const;
const names = ["gov_semantic_publish", "lucy_ops_semantic_publish"];
export type ConsumerIdentity = { userId: string; tokenHash: string };
export type BatchAuthority = {
  validationId: string;
  planDigest: string;
  instanceId: string;
  batchId: string;
  scopeId: string;
  creator: string;
  creatorUid: string;
  effectiveTargets: string[];
  refs: Array<{ connectionId: string; schema: string; table: string }>;
  candidates: string[];
  /** Original impact and all candidate bytes. Older receipts are replay-only. */
  indexDigest?: string;
  expiresAt: string;
};

export class BatchHandoffDenied extends Error {
  readonly code = "ops_batch_not_owned";
  constructor() {
    super("无法核对本批次及受托授权，请由所有者检查范围、身份和有效期。");
  }
}

export function rejectHandoff(): never {
  throw new BatchHandoffDenied();
}

function objectKey(plan: BatchAuthority) {
  return plan.validationId + ":" + plan.planDigest;
}

export function publishConnections(targets: readonly string[]) {
  if (!targets.length) rejectHandoff();
  const ids = targets.map(target => {
    // Do not infer a connection from a Wiki, an exposure ledger or an unknown object.
    const match = /^semantic-layer\/([^/\\]+)\/(?:_schema\/)?([^/\\]+)\.yaml$/.exec(target);
    if (!match || match[1].startsWith(".") || match[1] === "*" || match[2].startsWith(".") ||
        /[\x00-\x1f\x7f%*]/.test(target)) rejectHandoff();
    return match[1];
  });
  return [...new Set(ids)].sort();
}

export function hasPublishGrants(grants: OpsGrant[], connections: string[]) {
  return connections.length > 0 && connections.every(id => grants.some(grant =>
    !grant.instance_scope && names.some(name => grant.tools.includes(name)) &&
    grant.asset_kinds.includes("semantic") && grant.asset_kinds.includes("publish") &&
    grant.connections?.includes(id)));
}

/** One basic duty must cover the whole delegated batch. Intersections for
 * different connections must never be recombined into a larger duty. */
export function coversBatch(grants: DutyGrant[], uid: string, key: string, connections: string[]) {
  return connections.length > 0 && grants.some(grant => grant.subject_account_uid === uid &&
    connections.every(connection_id => grant.scope.connection_ids?.includes(connection_id) &&
      matchesTarget(grant, { ...batchConsumption, object_key: key, connection_id })));
}

/** The builder proof comes from the independent stage audit plus immutable
 * account uid, not an actor selected by the consumer. */
export async function verifyBatchOrigin(plan: BatchAuthority, admins: AdminsConfig) {
  const rows = (await getAuditDb()).prepare(`
    SELECT actor, old_summary FROM config_change_log
    WHERE request_id = ? AND change_type='semantic_batch_staged' AND actor_type='ui_admin'
  `).all("stage_" + plan.batchId) as Array<{ actor: string; old_summary: string }>;
  if (rows.length !== 1 || rows[0].actor !== plan.creator) rejectHandoff();
  const details = JSON.parse(rows[0].old_summary);
  const builder = findAdminByUid(admins, plan.creatorUid);
  if (!builder?.enabled || builder.id !== plan.creator || !plan.creatorUid ||
      details.creatorUid !== plan.creatorUid || details.planDigest !== plan.planDigest ||
      details.validationId !== plan.validationId || details.instanceId !== plan.instanceId ||
      details.batchId !== plan.batchId || details.scopeId !== plan.scopeId ||
      details.status !== "staged" || details.publishEffect !== false) rejectHandoff();
}

/** Called on both owner preview and commit. Invalid or mixed scopes cannot
 * expand the signed batch, even if a later grant is wider. */
export async function checkHandoffScope(
  projectRoot: string, admins: AdminsConfig, grants: OpsGrant[], scope: DutyScope, uid?: string
) {
  if (scope.object_keys?.length !== 1 || !scope.connection_ids?.length ||
      Object.keys(scope).some(key => !["object_keys", "connection_ids"].includes(key))) rejectHandoff();
  const [validationId] = scope.object_keys[0].split(":");
  const { readBatchAuthority } = await import("./semantic-assets.js");
  const plan = await readBatchAuthority(projectRoot, validationId);
  await verifyBatchOrigin(plan, admins);
  const connections = publishConnections(plan.effectiveTargets);
  const state = dutyState(admins);
  if (state.policy.mode !== "legacy" || scope.object_keys[0] !== objectKey(plan) ||
      digest([...scope.connection_ids].sort()) !== digest(connections) ||
      !hasPublishGrants(grants, connections)) rejectHandoff();
  if (uid && !coversBatch(state.policy.duty_grants, uid, objectKey(plan), connections)) rejectHandoff();
}

export type BatchConsumptionReceipt = BatchAuthority & {
  consumer: string;
  consumerGeneration: string;
  issuer: string;
  delegationId: string;
  dutyDigest: string;
  confirmationDigest: string;
};

/** Scoped to the local, file-authoritative service. An IPC or WAL caller must
 * provide a separately verified authority before any such channel is opened. */
export async function authorizeBatchConsumption(
  projectRoot: string, identity: ConsumerIdentity, plan: BatchAuthority
): Promise<BatchConsumptionReceipt> {
  if (process.env.LUCY_SPLIT_WAL_READONLY_TEST === "1" || (await readAccessRecoveryState(projectRoot)).required ||
      await resolveAccessConfigPath() !== path.resolve(projectRoot, ACCESS_YAML_REL) ||
      await resolveSemanticInstanceId(projectRoot) !== plan.instanceId ||
      !identity.tokenHash || await isTokenRevoked(identity.tokenHash)) rejectHandoff();
  const access = await readAccessYaml(projectRoot);
  const config = access.config as AccessConfig;
  const session = createConfirmedTokenHashResolver(config, [])(identity.tokenHash);
  if (!session.ok || session.identity.userId !== identity.userId ||
      names.some(name => access.config.defaults?.deny_tools?.includes(name))) rejectHandoff();
  const users = config.users.filter(user => user.id === identity.userId);
  const agent = users[0];
  if (users.length !== 1 || !agent.object_generation || agent.enabled === false) rejectHandoff();
  const assigned = resolveRoleIds(agent);
  const ids = publishConnections(plan.effectiveTargets);
  if (!assigned.ok) rejectHandoff();
  const grants = collectOpsGrants(config, assigned.roleIds);
  if (!hasPublishGrants(grants, ids)) rejectHandoff();
  const admins = await loadAdminsConfig({ projectRoot, fresh: true });
  await verifyBatchOrigin(plan, admins);
  const state = dutyState(admins);
  if (!admins.preservedRoot?.duty_policy || state.activation?.phase !== "active" ||
      state.policy.mode !== "legacy") rejectHandoff();
  const authority = delegationSnapshot(admins);
  // authorize() returns one intersection per basic duty for bound tickets.
  const ticket = authority.authorize(agent, {
    ...batchConsumption, object_key: objectKey(plan), connection_id: ids[0]
  }).find(d => ids.every(id => d.scope.connection_ids?.includes(id)) &&
    d.scope.object_keys?.length === 1 && d.scope.object_keys[0] === objectKey(plan) &&
    (!d.subject_account_uid || coversBatch(state.policy.duty_grants, d.subject_account_uid, objectKey(plan), ids)));
  if (!ticket) rejectHandoff();
  const issuer = findAdminByUid(admins, ticket.issuer_account_uid);
  if (!issuer?.enabled || issuer.role !== "owner") rejectHandoff();
  const binding = {
    validationId: plan.validationId, batchId: plan.batchId, scopeId: plan.scopeId,
    planDigest: plan.planDigest, instanceId: plan.instanceId, creator: plan.creator,
    creatorUid: plan.creatorUid, effectiveTargets: plan.effectiveTargets,
    refs: plan.refs, candidates: plan.candidates, expiresAt: plan.expiresAt,
    ...(plan.indexDigest ? { indexDigest: plan.indexDigest } : {}),
    consumer: identity.userId, consumerGeneration: agent.object_generation, issuer: issuer.id,
    delegationId: ticket.delegation_id, dutyDigest: state.policy.digest
  };
  return { ...binding, confirmationDigest: digest({ binding, grants, roles: assigned.roleIds }) };
}
