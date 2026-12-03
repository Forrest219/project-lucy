import { computeCandidateDigest } from "../config-digest.js";
import { buildAdminPermissionContext, resolveEffectivePermissionsBatchForAdmin, type RoleResolutionResult } from "../proxy/acl.js";
import { canonicalConfiguredTokenHashes, parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import type { captureLegacyMigrationBackup } from "./wal-migration-backup.js";
import type { MigrationImportPayload, MigrationTokenRecord } from "./wal-migration-import.js";

function grantDigest(result: RoleResolutionResult): string {
  if (!result.ok) return computeCandidateDigest({ denied: result.reason });
  const { snapshotHash, rolesJson, resolvedJson, ...capabilities } = result.permissions;
  return computeCandidateDigest(capabilities);
}

/** Build the portable rows and prove the full effective ACL before taking a writer lock. */
export async function prepareLegacyMigration(backup: Awaited<ReturnType<typeof captureLegacyMigrationBackup>>) {
  const { snapshot, sourceDigest } = backup;
  if (snapshot.recovery.required || snapshot.guards.length > 0) throw new Error("migration_legacy_safety_state_unresolved");
  const source = parseAccessConfigText(snapshot.raw);
  const { users, roles = {}, row_policy_templates: templates, ...documentMetadata } = source as typeof source & {
    row_policy_templates?: Record<string, Record<string, unknown>>;
  };
  const rolesForStorage = Object.entries(roles).map(([id, role]) => ({ id, enabled: true, spec: { ...role } }));
  const rowPolicyTemplates = Object.entries(templates ?? {}).map(([id, spec]) => ({ id, name: id, spec }));
  const tokenRows: MigrationTokenRecord[] = [];
  const canonicalUsers: typeof users = [];
  const agents = users.map((user, ordinal) => {
    const { id, enabled, tokens, ...bindings } = user;
    const credentialRecords = [];
    for (const token of tokens ?? []) {
      if (typeof token.created !== "string" || token.created.length === 0) throw new Error("migration_token_issue_time_unverified");
      const hashes = canonicalConfiguredTokenHashes(token);
      if (hashes.length === 0) throw new Error("migration_token_hash_unverified");
      const tokenDisplay = {
        label: token.label,
        ...(token.device_name !== undefined ? { device_name: token.device_name } : {}),
        ...(token.actor_id !== undefined ? { actor_id: token.actor_id } : {}),
        ...(token.actor_kind !== undefined ? { actor_kind: token.actor_kind } : {}),
        ...(token.eval_mark !== undefined ? { eval_mark: token.eval_mark } : {})
      };
      const expiresAt = token.expires_at instanceof Date ? token.expires_at.toISOString() : token.expires_at ?? null;
      for (const hash of hashes) {
        tokenRows.push({ hash, agentId: id, issuedAt: token.created, expiresAt,
          metadata: { ...tokenDisplay, ordinal: credentialRecords.length } });
        credentialRecords.push({ ...tokenDisplay, hash, created: token.created, expires_at: expiresAt });
      }
    }
    canonicalUsers.push({ ...bindings, id, enabled: enabled !== false, tokens: credentialRecords });
    return { id, enabled: enabled !== false, bindings: { ...bindings, ordinal } };
  });
  const canonical = parseAccessConfigText(stringifySafe({ ...documentMetadata, roles, users: canonicalUsers,
    ...(rowPolicyTemplates.length > 0 ? { row_policy_templates: templates } : {}) }, { lineWidth: 0 }));
  const before = await buildAdminPermissionContext(source);
  if (before.sourceMap.compileError) throw new Error("migration_source_map_unverified");
  const after = await buildAdminPermissionContext(canonical, { sourceMap: before.sourceMap, enabledTables: before.enabledTables });
  const ids = agents.map((agent) => agent.id);
  const first = await resolveEffectivePermissionsBatchForAdmin(ids, before);
  const second = await resolveEffectivePermissionsBatchForAdmin(ids, after);
  const digestCache = new WeakMap<RoleResolutionResult, string>();
  const signature = (results: Map<string, RoleResolutionResult>) => computeCandidateDigest(ids.map((id) => {
    const result = results.get(id);
    if (!result) throw new Error("migration_acl_entry_missing");
    let digest = digestCache.get(result);
    if (!digest) {
      digest = grantDigest(result);
      digestCache.set(result, digest);
    }
    return [id, digest];
  }));
  const capabilityDigest = signature(first);
  if (capabilityDigest !== signature(second)) throw new Error("migration_acl_digest_changed");
  const payload: MigrationImportPayload = {
    sourceDigest, documentMetadata, roles: rolesForStorage, agents, tokens: tokenRows, rowPolicyTemplates,
    revokedTokens: snapshot.revokedTokens, recoveryRequired: false, guards: [],
    deps: { catalogRev: 0, sourceMapVersion: after.sourceMapVersion, enabledTablesDigest: after.enabledTablesDigest }
  };
  return { payload, digests: { capabilityDigest, accessConfigDigest: after.accessConfigDigest } };
}
