/**
 * REQ-0262 Wave P0-A — built-in role / telemetry connection ID v2 → v3
 * atomic, idempotent migration (and audited v3 → v2 rollback).
 *
 * Contract (Spec §2.3):
 *  - Root-level `builtin_id_schema_version: 3` (absent ⇒ 2) tracks the built-in
 *    ID generation. Role-level `permission_model_version: 1 | 2` is never
 *    touched or confused with it.
 *  - Collision pre-check is fail-closed: if a legacy and canonical built-in
 *    role coexist with non-equivalent definitions, nothing is written and an
 *    actionable diff is returned. Semantically equal duplicates are folded.
 *  - EffectivePermissions for every Agent are verified before any write.
 *  - Legacy mode writes access.yaml + ktx.yaml + telemetry asset directories.
 *    REQ-0171 WAL mode additionally commits rows + metadata inside one SQLite
 *    transaction so the WAL authority and the projected access.yaml never
 *    diverge.
 *  - A timestamped v2 backup (`access.yaml.v2.<ts>.bak`, plus `access.yaml.v2.bak`)
 *    and WAL checkpoint metadata are persisted before commit.
 *  - The whole migration runs under the shared single-instance publish lock.
 */

import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse, parseDocument, stringify, isMap } from "yaml";
import {
  BUILTIN_CONNECTION_ID_MAP,
  BUILTIN_CONNECTION_ID_REVERSE_MAP,
  BUILTIN_ID_SCHEMA_VERSION,
  BUILTIN_ROLE_ID_MAP,
  BUILTIN_ROLE_ID_REVERSE_MAP,
  FROZEN_BUILTIN_ID_MAP,
  LUCY_OPS_CONNECTION_ID_LEGACY,
  PLATFORM_TELEMETRY_CONNECTION_ID,
  builtinIdSchemaVersionOf,
  canonicalBuiltinConnectionId,
  canonicalBuiltinRoleId
} from "../../src/lib/builtinIds.js";

export {
  BUILTIN_CONNECTION_ID_MAP,
  BUILTIN_CONNECTION_ID_REVERSE_MAP,
  BUILTIN_ID_SCHEMA_VERSION,
  BUILTIN_ROLE_ID_MAP,
  BUILTIN_ROLE_ID_REVERSE_MAP,
  FROZEN_BUILTIN_ID_MAP,
  LUCY_ADMIN_ROLE_ID_LEGACY,
  LUCY_CONFIG_ROLE_ID_LEGACY,
  LUCY_OPS_CONNECTION_ID_LEGACY,
  LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY,
  LUCY_OPS_READER_ROLE_ID_LEGACY,
  PLATFORM_TELEMETRY_CONNECTION_ID,
  SYSTEM_CATALOG_EXPLORER_ROLE_ID,
  SYSTEM_USAGE_ANALYST_ROLE_ID,
  TEMPLATE_CONFIG_OPERATOR_ROLE_ID,
  TEMPLATE_OPS_OBSERVER_ROLE_ID,
  builtinIdSchemaVersionOf,
  canonicalBuiltinConnectionId,
  canonicalBuiltinRoleId
} from "../../src/lib/builtinIds.js";
import { computeCandidateDigest, stableJson } from "../config-digest.js";
import { stringifySafe } from "../yaml-safe.js";
import { loadContentPaths } from "../paths.js";
import { PUBLISH_COORDINATOR_LOCK_REL, acquirePublishCoordinatorLock, releasePublishCoordinatorLock } from "../publish-coordinator.js";
import { recordConfigChange } from "../admin/audit.js";
import { readAccessRecoveryState, assertAccessWritesAllowed } from "../access-recovery.js";
import type { AccessConfig } from "../proxy/identity.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import type { RoleResolutionResult } from "../proxy/acl.js";

export const ACCESS_YAML_REL = "webui/config/access.yaml";
export const KTX_YAML_REL = "ktx.yaml";
export const WAL_MIGRATION_BACKUP_REL = ".lucy-access";

export type BuiltInIdMigrationErrorCode =
  | "BUILTIN_ID_CONFLICT"
  | "BUILTIN_ID_SCHEMA_VERSION_INVALID"
  | "BUILTIN_ID_PERMISSION_MISMATCH"
  | "BUILTIN_ID_LOCK_BUSY"
  | "BUILTIN_ID_WAL_PENDING"
  | "BUILTIN_ID_WAL_VERIFY_FAILED"
  | "BUILTIN_ID_ACCESS_RECOVERY_REQUIRED"
  | "BUILTIN_ID_IO_FAILED";

export interface BuiltInIdConflict {
  kind: "role" | "connection";
  legacyId: string;
  canonicalId: string;
  message: string;
  legacyValue?: unknown;
  canonicalValue?: unknown;
}

export class BuiltInIdMigrationError extends Error {
  readonly code: BuiltInIdMigrationErrorCode;
  readonly conflicts?: BuiltInIdConflict[];
  readonly details?: Record<string, unknown>;

  constructor(code: BuiltInIdMigrationErrorCode, message: string, extra: { conflicts?: BuiltInIdConflict[]; details?: Record<string, unknown> } = {}) {
    super(message);
    this.name = "BuiltInIdMigrationError";
    this.code = code;
    this.conflicts = extra.conflicts;
    this.details = extra.details;
  }
}

type AccessDoc = Record<string, unknown> & {
  roles?: Record<string, unknown>;
  users?: Array<Record<string, unknown>>;
};

export interface AccessMigrationPlan {
  changed: boolean;
  fromVersion: 2 | 3;
  toVersion: 3 | 2;
  doc: AccessDoc;
  changedRoles: Array<{ from: string; to: string; action: "rename" | "dedupe" }>;
  changedAgents: Array<{ id: string; from: unknown; to: unknown }>;
  changedConnections: Array<{ from: string; to: string }>;
}

function deepEqual(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function cloneDoc(doc: unknown): AccessDoc {
  if (!isPlainObject(doc)) {
    throw new BuiltInIdMigrationError("BUILTIN_ID_SCHEMA_VERSION_INVALID", "access document root must be a mapping");
  }
  return structuredClone(doc) as AccessDoc;
}

function rewriteConnectionList(value: unknown, reverse: boolean): { value: unknown; changed: boolean } {
  if (!Array.isArray(value)) return { value, changed: false };
  const map = reverse ? BUILTIN_CONNECTION_ID_REVERSE_MAP : BUILTIN_CONNECTION_ID_MAP;
  let changed = false;
  const out = value.map((item) => {
    if (typeof item === "string" && hasOwn(map, item)) {
      changed = true;
      return map[item];
    }
    return item;
  });
  return { value: out, changed };
}

function rewriteConnectionField(container: Record<string, unknown>, key: string, reverse: boolean): boolean {
  const next = rewriteConnectionList(container[key], reverse);
  if (!next.changed) return false;
  container[key] = next.value;
  return true;
}

function rewriteRoleConnections(role: unknown, reverse: boolean): boolean {
  if (!isPlainObject(role)) return false;
  const allow = role.allow;
  if (!isPlainObject(allow)) return false;
  let changed = false;
  if (rewriteConnectionField(allow, "connections", reverse)) changed = true;
  if (Array.isArray(allow.tableSelectors)) {
    for (const selector of allow.tableSelectors) {
      if (isPlainObject(selector) && typeof selector.connection === "string") {
        const map = reverse ? BUILTIN_CONNECTION_ID_REVERSE_MAP : BUILTIN_CONNECTION_ID_MAP;
        if (hasOwn(map, selector.connection)) {
          selector.connection = map[selector.connection];
          changed = true;
        }
      }
    }
  }
  return changed;
}

function rewriteRoleReference(value: unknown, reverse: boolean): { value: unknown; changed: boolean } {
  const map = reverse ? BUILTIN_ROLE_ID_REVERSE_MAP : BUILTIN_ROLE_ID_MAP;
  if (typeof value === "string") {
    return hasOwn(map, value) ? { value: map[value], changed: true } : { value, changed: false };
  }
  if (Array.isArray(value)) {
    const seen = new Set<string>();
    let changed = false;
    const out: unknown[] = [];
    for (const item of value) {
      const mapped = typeof item === "string" && hasOwn(map, item) ? map[item] : item;
      if (mapped !== item) changed = true;
      if (typeof mapped === "string") {
        if (seen.has(mapped)) {
          changed = true;
          continue;
        }
        seen.add(mapped);
      }
      out.push(mapped);
    }
    return { value: out, changed };
  }
  return { value, changed: false };
}

function rewriteAgentRoleRefs(doc: AccessDoc, reverse: boolean): Array<{ id: string; from: unknown; to: unknown }> {
  const changedAgents: Array<{ id: string; from: unknown; to: unknown }> = [];
  if (!Array.isArray(doc.users)) return changedAgents;
  for (const user of doc.users) {
    if (!isPlainObject(user)) continue;
    const beforeRole = user.role;
    const beforeRoles = user.roles;
    let changed = false;
    if (hasOwn(user, "role")) {
      const next = rewriteRoleReference(user.role, reverse);
      if (next.changed) { user.role = next.value; changed = true; }
    }
    if (hasOwn(user, "roles")) {
      const next = rewriteRoleReference(user.roles, reverse);
      if (next.changed) { user.roles = next.value; changed = true; }
    }
    if (isPlainObject(user.allow)) {
      if (rewriteConnectionField(user.allow, "connections", reverse)) changed = true;
    }
    if (changed) {
      changedAgents.push({
        id: String(user.id ?? ""),
        from: beforeRoles !== undefined ? { role: beforeRole, roles: beforeRoles } : { role: beforeRole },
        to: beforeRoles !== undefined ? { role: user.role, roles: user.roles } : { role: user.role }
      });
    }
  }
  return changedAgents;
}

function transformRoles(
  doc: AccessDoc,
  legacyToCanonical: Readonly<Record<string, string>>,
  reverse: boolean,
  conflicts: BuiltInIdConflict[]
): { changedRoles: Array<{ from: string; to: string; action: "rename" | "dedupe" }>; changedConnections: Array<{ from: string; to: string }> } {
  const sourceMap = reverse ? BUILTIN_ROLE_ID_REVERSE_MAP : BUILTIN_ROLE_ID_MAP;
  const entries = Object.entries(sourceMap);
  const rolesObj = doc.roles;
  const changedRoles: Array<{ from: string; to: string; action: "rename" | "dedupe" }> = [];
  const changedConnections: Array<{ from: string; to: string }> = [];

  if (rolesObj !== undefined && !isPlainObject(rolesObj)) {
    throw new BuiltInIdMigrationError("BUILTIN_ID_SCHEMA_VERSION_INVALID", "access document roles must be a mapping");
  }
  if (isPlainObject(rolesObj)) {
    let next: Record<string, unknown> | null = null;
    const ensureMutable = () => {
      if (!next) next = { ...rolesObj };
      return next;
    };
    for (const [fromId, toId] of entries) {
      const hasFrom = hasOwn(rolesObj, fromId);
      const hasTo = hasOwn(rolesObj, toId);
      if (hasFrom && hasTo) {
        if (!deepEqual(rolesObj[fromId], rolesObj[toId])) {
          conflicts.push({
            kind: "role",
            legacyId: reverse ? toId : fromId,
            canonicalId: reverse ? fromId : toId,
            message: `built-in role ID collision: both ${fromId} and ${toId} exist with non-equivalent definitions`,
            legacyValue: reverse ? rolesObj[toId] : rolesObj[fromId],
            canonicalValue: reverse ? rolesObj[fromId] : rolesObj[toId]
          });
        } else {
          const mutable = ensureMutable();
          delete mutable[fromId];
          changedRoles.push({ from: fromId, to: toId, action: "dedupe" });
        }
      } else if (hasFrom) {
        const mutable = ensureMutable();
        const cloned: Record<string, unknown> = {};
        let placed = false;
        for (const [key, value] of Object.entries(mutable)) {
          if (key === fromId) {
            if (!hasOwn(mutable, toId)) {
              cloned[toId] = value;
              placed = true;
            }
          } else {
            cloned[key] = value;
          }
        }
        if (!placed && !hasOwn(cloned, toId)) cloned[toId] = mutable[fromId];
        next = cloned;
        changedRoles.push({ from: fromId, to: toId, action: "rename" });
      }
    }
    if (next) {
      // Rewrite telemetry connection references inside every role definition.
      for (const role of Object.values(next)) {
        if (isPlainObject(role) && rewriteRoleConnections(role, reverse)) {
          changedConnections.push({ from: reverse ? PLATFORM_TELEMETRY_CONNECTION_ID : LUCY_OPS_CONNECTION_ID_LEGACY, to: reverse ? LUCY_OPS_CONNECTION_ID_LEGACY : PLATFORM_TELEMETRY_CONNECTION_ID });
        }
      }
      doc.roles = next;
    } else {
      // Even without role renames, connection aliases inside role definitions move.
      const copy = structuredClone(rolesObj) as Record<string, unknown>;
      let touched = false;
      for (const role of Object.values(copy)) {
        if (isPlainObject(role) && rewriteRoleConnections(role, reverse)) touched = true;
      }
      if (touched) {
        doc.roles = copy;
        changedConnections.push({ from: reverse ? PLATFORM_TELEMETRY_CONNECTION_ID : LUCY_OPS_CONNECTION_ID_LEGACY, to: reverse ? LUCY_OPS_CONNECTION_ID_LEGACY : PLATFORM_TELEMETRY_CONNECTION_ID });
      }
    }
  }
  return { changedRoles, changedConnections };
}

/** Pure v2 → v3 planner. Throws only on malformed roots / conflicting aliases. */
export function planBuiltInIdMigration(doc: AccessDoc): AccessMigrationPlan {
  const version = builtinIdSchemaVersionOf(doc);
  if (version === null) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_SCHEMA_VERSION_INVALID",
      `builtin_id_schema_version must be 2 or 3 (got ${JSON.stringify((doc as Record<string, unknown>).builtin_id_schema_version)})`
    );
  }
  if (version === BUILTIN_ID_SCHEMA_VERSION) {
    return {
      changed: false,
      fromVersion: 3,
      toVersion: 3,
      doc: cloneDoc(doc),
      changedRoles: [],
      changedAgents: [],
      changedConnections: []
    };
  }
  const next = cloneDoc(doc);
  const conflicts: BuiltInIdConflict[] = [];
  const { changedRoles, changedConnections } = transformRoles(next, BUILTIN_ROLE_ID_MAP, false, conflicts);
  if (conflicts.length > 0) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_CONFLICT",
      conflicts.map((item) => item.message).join("; "),
      { conflicts, details: { diff: formatConflicts(conflicts) } }
    );
  }
  const changedAgents = rewriteAgentRoleRefs(next, false);
  const connectionsChanged = changedConnections.length > 0;
  next.builtin_id_schema_version = BUILTIN_ID_SCHEMA_VERSION;
  return {
    changed: changedRoles.length > 0 || changedAgents.length > 0 || connectionsChanged || doc.builtin_id_schema_version !== BUILTIN_ID_SCHEMA_VERSION,
    fromVersion: 2,
    toVersion: 3,
    doc: next,
    changedRoles,
    changedAgents,
    changedConnections
  };
}

/** Pure v3 → v2 rollback planner. */
export function planBuiltInIdRollback(doc: AccessDoc): AccessMigrationPlan {
  const version = builtinIdSchemaVersionOf(doc);
  if (version === null) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_SCHEMA_VERSION_INVALID",
      `builtin_id_schema_version must be 2 or 3 (got ${JSON.stringify((doc as Record<string, unknown>).builtin_id_schema_version)})`
    );
  }
  if (version === 2) {
    return {
      changed: false,
      fromVersion: 2,
      toVersion: 2,
      doc: cloneDoc(doc),
      changedRoles: [],
      changedAgents: [],
      changedConnections: []
    };
  }
  const next = cloneDoc(doc);
  const conflicts: BuiltInIdConflict[] = [];
  const { changedRoles, changedConnections } = transformRoles(next, BUILTIN_ROLE_ID_REVERSE_MAP, true, conflicts);
  if (conflicts.length > 0) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_CONFLICT",
      conflicts.map((item) => item.message).join("; "),
      { conflicts, details: { diff: formatConflicts(conflicts) } }
    );
  }
  const changedAgents = rewriteAgentRoleRefs(next, true);
  next.builtin_id_schema_version = 2;
  return {
    changed: changedRoles.length > 0 || changedAgents.length > 0 || changedConnections.length > 0 || doc.builtin_id_schema_version !== 2,
    fromVersion: 3,
    toVersion: 2,
    doc: next,
    changedRoles,
    changedAgents,
    changedConnections
  };
}

function formatConflicts(conflicts: BuiltInIdConflict[]): string {
  return conflicts.map((item) => [
    `CONFLICT ${item.kind}: ${item.legacyId} vs ${item.canonicalId}`,
    `  - ${item.legacyId}: ${JSON.stringify(item.legacyValue)}`,
    `  - ${item.canonicalId}: ${JSON.stringify(item.canonicalValue)}`
  ].join("\n")).join("\n");
}

// ─── ktx.yaml connection key plan ────────────────────────────────────────────

export interface KtxMigrationPlan {
  changed: boolean;
  docText?: string;
  connectionsChanged: Array<{ from: string; to: string; action: "rename" | "dedupe" }>;
}

export function planKtxConnectionIdMigration(raw: string, reverse: boolean): KtxMigrationPlan {
  const doc = parseDocument(raw, { keepSourceTokens: true });
  if (doc.errors.length > 0) {
    throw new BuiltInIdMigrationError("BUILTIN_ID_SCHEMA_VERSION_INVALID", `ktx.yaml parse error: ${doc.errors[0]?.message ?? "unknown"}`);
  }
  const connections = doc.get("connections", true);
  if (!isMap(connections)) return { changed: false, connectionsChanged: [] };
  const json = connections.toJSON() as Record<string, unknown>;
  const map = reverse ? BUILTIN_CONNECTION_ID_REVERSE_MAP : BUILTIN_CONNECTION_ID_MAP;
  const conflicts: BuiltInIdConflict[] = [];
  const changes: Array<{ from: string; to: string; action: "rename" | "dedupe" }> = [];
  for (const [fromId, toId] of Object.entries(map)) {
    const hasFrom = hasOwn(json, fromId);
    const hasTo = hasOwn(json, toId);
    if (hasFrom && hasTo) {
      if (!deepEqual(json[fromId], json[toId])) {
        conflicts.push({
          kind: "connection",
          legacyId: reverse ? toId : fromId,
          canonicalId: reverse ? fromId : toId,
          message: `connection ID collision: both ${fromId} and ${toId} exist with non-equivalent definitions`,
          legacyValue: reverse ? json[toId] : json[fromId],
          canonicalValue: reverse ? json[fromId] : json[toId]
        });
      } else {
        changes.push({ from: fromId, to: toId, action: "dedupe" });
      }
    } else if (hasFrom) {
      changes.push({ from: fromId, to: toId, action: "rename" });
    }
  }
  if (conflicts.length > 0) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_CONFLICT",
      conflicts.map((item) => item.message).join("; "),
      { conflicts, details: { diff: formatConflicts(conflicts) } }
    );
  }
  if (changes.length === 0) return { changed: false, connectionsChanged: [] };
  for (const change of changes) {
    const value = connections.get(change.from, true);
    if (change.action === "rename" && !connections.has(change.to)) {
      // Preserve order: rebuild the connections map around the renamed key.
      const entries = connections.items.map((pair) => [String((pair as { key?: unknown }).key?.toString?.() ?? ""), pair]);
      for (const [, pair] of entries) {
        const key = (pair as { key?: { value?: unknown } }).key?.value;
        if (key === change.from) {
          connections.delete(change.from);
          connections.set(change.to, value);
          break;
        }
      }
    } else if (connections.has(change.from)) {
      connections.delete(change.from);
    }
  }
  return {
    changed: true,
    docText: doc.toString(),
    connectionsChanged: changes.map(({ from, to, action }) => ({ from, to, action }))
  };
}

// ─── EffectivePermissions invariant ──────────────────────────────────────────

function normalizeReasonText(text: string): string {
  let out = text;
  for (const [legacy, canonical] of Object.entries(BUILTIN_ROLE_ID_MAP)) out = out.split(legacy).join(canonical);
  for (const [legacy, canonical] of Object.entries(BUILTIN_CONNECTION_ID_MAP)) out = out.split(legacy).join(canonical);
  return out;
}

function normalizeSourceKeyMap(map: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!map) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(map)) {
    const sep = key.indexOf("\0");
    if (sep > 0) {
      const connectionId = canonicalBuiltinConnectionId(key.slice(0, sep));
      out[`${connectionId}${key.slice(sep)}`] = value;
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function permissionEquivalenceSignature(result: RoleResolutionResult): string {
  if (!result.ok) {
    return computeCandidateDigest({ ok: false, reason: normalizeReasonText(result.reason) });
  }
  const p = result.permissions;
  return computeCandidateDigest({
    ok: true,
    roleIds: p.roleIds.map(canonicalBuiltinRoleId),
    tools: p.tools,
    tables: p.tables,
    connections: p.connections.map(canonicalBuiltinConnectionId),
    sources: p.sources.map((source) => ({ ...source, connectionId: canonicalBuiltinConnectionId(source.connectionId) })),
    capabilities: p.capabilities.map((cap) => ({ ...cap, connectionId: canonicalBuiltinConnectionId(cap.connectionId) })),
    metaTools: p.metaTools,
    opsTools: p.opsTools,
    opsGrants: p.opsGrants,
    roleMetaTools: p.roleMetaTools
      ? Object.fromEntries(Object.entries(p.roleMetaTools).map(([roleId, tools]) => [canonicalBuiltinRoleId(roleId), tools]))
      : undefined,
    agentConstraintsBySource: normalizeSourceKeyMap(p.agentConstraintsBySource as Record<string, unknown> | undefined),
    finalRowsBySource: normalizeSourceKeyMap(p.finalRowsBySource as Record<string, unknown> | undefined)
  });
}

function parseDocForPreview(doc: AccessDoc): AccessConfig {
  const withUsers = { ...doc, users: Array.isArray(doc.users) ? doc.users : [] };
  return parseAccessConfigText(stringifySafe(withUsers, { lineWidth: 0 }));
}

export async function verifyPermissionEquivalence(beforeDoc: AccessDoc, afterDoc: AccessDoc): Promise<void> {
  const { buildAdminPermissionContext, resolveEffectivePermissionsBatchForAdmin, computeAccessConfigDigest } = await import("../proxy/acl.js");
  const beforeConfig = parseDocForPreview(beforeDoc);
  const afterConfig = parseDocForPreview(afterDoc);
  const userIds = [...new Set((beforeConfig.users ?? []).map((user) => user.id).filter((id): id is string => typeof id === "string"))];
  const beforeContext = await buildAdminPermissionContext(beforeConfig);
  const afterContext = {
    ...beforeContext,
    config: afterConfig,
    accessConfigDigest: computeAccessConfigDigest(afterConfig)
  };
  const beforeResults = await resolveEffectivePermissionsBatchForAdmin(userIds, beforeContext);
  const afterResults = await resolveEffectivePermissionsBatchForAdmin(userIds, afterContext);
  const mismatches: string[] = [];
  for (const userId of userIds) {
    const before = beforeResults.get(userId);
    const after = afterResults.get(userId);
    if (!before || !after) {
      mismatches.push(`${userId}: missing result`);
      continue;
    }
    if (permissionEquivalenceSignature(before) !== permissionEquivalenceSignature(after)) {
      mismatches.push(`${userId}: ${before.ok ? "ok" : before.reason} → ${after.ok ? "ok" : after.reason}`);
    }
  }
  if (mismatches.length > 0) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_PERMISSION_MISMATCH",
      `EffectivePermissions invariant failed for ${mismatches.length} agent(s): ${mismatches.join("; ")}`,
      { details: { mismatches } }
    );
  }
}

// ─── filesystem / WAL helpers ────────────────────────────────────────────────

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function timestampSlug(date: Date): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function atomicWriteText(target: string, content: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.tmp-${randomUUID()}`);
  try {
    await writeFile(tmp, content, "utf8");
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readRawIfExists(target: string): Promise<string | undefined> {
  try {
    return await readFile(target, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

interface DirRenameRecord {
  from: string;
  to: string;
}

async function renameTelemetryDirs(projectRoot: string, contentPaths: Awaited<ReturnType<typeof loadContentPaths>>, reverse: boolean): Promise<{ records: DirRenameRecord[]; conflicts: BuiltInIdConflict[] }> {
  const fromName = reverse ? PLATFORM_TELEMETRY_CONNECTION_ID : LUCY_OPS_CONNECTION_ID_LEGACY;
  const toName = reverse ? LUCY_OPS_CONNECTION_ID_LEGACY : PLATFORM_TELEMETRY_CONNECTION_ID;
  const roots = new Set<string>([
    path.join(projectRoot, "semantic-layer"),
    path.join(projectRoot, "skills"),
    path.join(projectRoot, "wiki"),
    contentPaths.semanticLayer,
    contentPaths.skills,
    contentPaths.wiki
  ]);
  const records: DirRenameRecord[] = [];
  const conflicts: BuiltInIdConflict[] = [];
  for (const root of roots) {
    const from = path.join(root, fromName);
    const to = path.join(root, toName);
    if (!(await pathExists(from))) continue;
    if (await pathExists(to)) {
      conflicts.push({
        kind: "connection",
        legacyId: reverse ? toName : fromName,
        canonicalId: reverse ? fromName : toName,
        message: `telemetry asset directory collision: both ${from} and ${to} exist`
      });
      continue;
    }
    await rename(from, to);
    records.push({ from, to });
  }
  return { records, conflicts };
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listFilesRecursive(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

function rewriteTelemetryAssetText(text: string, reverse: boolean): string {
  const roleMap = reverse ? BUILTIN_ROLE_ID_REVERSE_MAP : BUILTIN_ROLE_ID_MAP;
  const connMap = reverse ? BUILTIN_CONNECTION_ID_REVERSE_MAP : BUILTIN_CONNECTION_ID_MAP;
  let out = text;
  for (const [from, to] of Object.entries(roleMap)) out = out.split(from).join(to);
  for (const [from, to] of Object.entries(connMap)) out = out.split(from).join(to);
  return out;
}

async function rewriteTelemetryDirContents(
  records: DirRenameRecord[],
  reverse: boolean
): Promise<{ originals: Map<string, string> }> {
  const originals = new Map<string, string>();
  for (const record of records) {
    for (const file of await listFilesRecursive(record.to)) {
      const original = await readFile(file, "utf8");
      const next = rewriteTelemetryAssetText(original, reverse);
      if (next === original) continue;
      originals.set(file, original);
      await atomicWriteText(file, next);
    }
  }
  return { originals };
}

async function undoFileRewrites(originals: Map<string, string>): Promise<void> {
  for (const [file, original] of originals) {
    await atomicWriteText(file, original).catch(() => undefined);
  }
}

async function undoDirRenames(records: DirRenameRecord[]): Promise<void> {
  for (const record of [...records].reverse()) {
    try {
      await rename(record.to, record.from);
    } catch {
      /* best effort compensation */
    }
  }
}

async function writeBackupCopies(projectRoot: string, accessRaw: string | undefined, label: "v2" | "v3", timestamp: string): Promise<{ timestampedPath: string; latestPath: string }> {
  const configDir = path.join(projectRoot, "webui", "config");
  await mkdir(configDir, { recursive: true });
  const timestampedPath = path.join(configDir, `access.yaml.${label}.${timestamp}.bak`);
  const latestPath = path.join(configDir, `access.yaml.${label}.bak`);
  const content = accessRaw ?? "";
  await writeFile(timestampedPath, content, { encoding: "utf8", mode: 0o600 });
  await writeFile(latestPath, content, { encoding: "utf8", mode: 0o600 });
  return { timestampedPath, latestPath };
}

// ─── WAL authority ───────────────────────────────────────────────────────────

interface WalStateInfo {
  enabled: boolean;
  pending?: boolean;
  policyRev?: number;
  accessCommitRev?: number;
  documentDigest?: string;
}

async function readWalState(projectRoot: string): Promise<WalStateInfo> {
  const { readWalMigrationStatus } = await import("../access-store/wal-migration-status.js");
  const status = await readWalMigrationStatus(projectRoot);
  if (status === "absent") return { enabled: false };
  if (status === "pending") return { enabled: true, pending: true };
  const { openPrivateAccessReader } = await import("../access-store/wal-location.js");
  const { readWalAccessDocument } = await import("../access-store/wal-document.js");
  const { canonicalAccessDocumentDigest } = await import("../access-store/wal-write-service.js");
  const reader = await openPrivateAccessReader(projectRoot);
  try {
    const doc = readWalAccessDocument(reader.db);
    const rev = reader.db.prepare("SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev FROM authority_metadata WHERE singleton = 1").get() as { policyRev: number; accessCommitRev: number };
    return { enabled: true, policyRev: rev.policyRev, accessCommitRev: rev.accessCommitRev, documentDigest: canonicalAccessDocumentDigest(doc) };
  } finally {
    reader.close();
  }
}

async function readWalDocument(projectRoot: string): Promise<{ doc: AccessDoc; policyRev: number; accessCommitRev: number; rawRoles: Array<{ role_id: string; enabled: 0 | 1; spec: string; object_version: number }>; rawAgents: Array<{ agent_id: string; bindings: string; object_version: number }> }> {
  const { openPrivateAccessWriter } = await import("../access-store/wal-location.js");
  const { readWalAccessDocument } = await import("../access-store/wal-document.js");
  const conn = await openPrivateAccessWriter(projectRoot);
  try {
    const db = conn.db;
    const doc = readWalAccessDocument(db) as AccessDoc;
    const rev = db.prepare("SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev FROM authority_metadata WHERE singleton = 1").get() as { policyRev: number; accessCommitRev: number };
    const rawRoles = db.prepare("SELECT role_id, enabled, spec, object_version FROM roles").all() as Array<{ role_id: string; enabled: 0 | 1; spec: string; object_version: number }>;
    const rawAgents = db.prepare("SELECT agent_id, bindings, object_version FROM agents").all() as Array<{ agent_id: string; bindings: string; object_version: number }>;
    return { doc, policyRev: rev.policyRev, accessCommitRev: rev.accessCommitRev, rawRoles, rawAgents };
  } finally {
    conn.close();
  }
}

/**
 * Check collisions against raw WAL rows (disabled roles included) before any
 * write. Returns the legacy→canonical row rename map.
 */
function checkWalRawRoleCollisions(
  rawRoles: Array<{ role_id: string; spec: string }>,
  reverse: boolean
): { conflicts: BuiltInIdConflict[]; renames: Array<{ from: string; to: string }>; dedupes: Array<{ from: string; to: string }> } {
  const map = reverse ? BUILTIN_ROLE_ID_REVERSE_MAP : BUILTIN_ROLE_ID_MAP;
  const byId = new Map(rawRoles.map((row) => [row.role_id, row]));
  const conflicts: BuiltInIdConflict[] = [];
  const renames: Array<{ from: string; to: string }> = [];
  const dedupes: Array<{ from: string; to: string }> = [];
  for (const [fromId, toId] of Object.entries(map)) {
    const fromRow = byId.get(fromId);
    const toRow = byId.get(toId);
    if (fromRow && toRow) {
      const left = JSON.parse(fromRow.spec);
      const right = JSON.parse(toRow.spec);
      if (!deepEqual(left, right)) {
        conflicts.push({
          kind: "role",
          legacyId: reverse ? toId : fromId,
          canonicalId: reverse ? fromId : toId,
          message: `built-in role ID collision in WAL authority: both ${fromId} and ${toId} exist with non-equivalent definitions`,
          legacyValue: left,
          canonicalValue: right
        });
      } else {
        dedupes.push({ from: fromId, to: toId });
      }
    } else if (fromRow) {
      renames.push({ from: fromId, to: toId });
    }
  }
  return { conflicts, renames, dedupes };
}

async function commitWalMigration(
  projectRoot: string,
  beforeDoc: AccessDoc,
  plan: AccessMigrationPlan,
  options: { reverse: boolean; timestamp: string; expectedPolicyRev: number; expectedDocumentDigest: string; rawRoles: Array<{ role_id: string; enabled: 0 | 1; spec: string; object_version: number }>; rawAgents: Array<{ agent_id: string; bindings: string; object_version: number }> }
): Promise<{ policyRev: number; checkpointPath: string; operationId: string }> {
  const { openPrivateAccessWriter } = await import("../access-store/wal-location.js");
  const { readWalAccessDocument } = await import("../access-store/wal-document.js");
  const { canonicalAccessDocumentDigest } = await import("../access-store/wal-write-service.js");
  const conn = await openPrivateAccessWriter(projectRoot);
  const db = conn.db;
  try {
    const rawCollision = checkWalRawRoleCollisions(options.rawRoles, options.reverse);
    if (rawCollision.conflicts.length > 0) {
      throw new BuiltInIdMigrationError("BUILTIN_ID_CONFLICT", rawCollision.conflicts.map((c) => c.message).join("; "), {
        conflicts: rawCollision.conflicts,
        details: { diff: formatConflicts(rawCollision.conflicts) }
      });
    }
    const roleRenames = new Map<string, string>();
    for (const item of [...rawCollision.renames, ...rawCollision.dedupes]) roleRenames.set(item.from, item.to);

    const operationId = `builtin-id-${options.reverse ? "rollback-v2" : "migrate-v3"}-${options.timestamp}-${randomUUID().slice(0, 8)}`;
    const recordedAt = new Date().toISOString();
    const nextDoc = plan.doc;
    const afterConfigForDigest = parseDocForPreview(nextDoc);
    const afterDocumentDigest = computeCandidateDigest(afterConfigForDigest);
    const oldDocumentDigest = canonicalAccessDocumentDigest(beforeDoc);

    const outcome = db.transaction(() => {
      const migration = db.prepare("SELECT status FROM migration_state WHERE singleton = 1").pluck().get() as string | undefined;
      if (migration !== "completed") {
        throw new BuiltInIdMigrationError("BUILTIN_ID_WAL_PENDING", "WAL authority migration is not completed");
      }
      const currentRev = db.prepare("SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev, catalog_rev AS catalogRev, row_policy_template_rev AS templateRev, guard_watermark AS guardWatermark FROM authority_metadata WHERE singleton = 1").get() as {
        policyRev: number; accessCommitRev: number; catalogRev: number; templateRev: number; guardWatermark: number;
      };
      const currentDeps = db.prepare("SELECT source_map_version AS sourceMapVersion, enabled_tables_digest AS enabledTablesDigest FROM policy_revisions WHERE policy_rev = ?").get(currentRev.policyRev) as { sourceMapVersion: string; enabledTablesDigest: string } | undefined;
      const sourceMapVersion = currentDeps?.sourceMapVersion ?? "builtin-id-migration";
      const enabledTablesDigest = currentDeps?.enabledTablesDigest ?? "builtin-id-migration";
      const currentDoc = readWalAccessDocument(db) as AccessDoc;
      if (currentRev.policyRev !== options.expectedPolicyRev || canonicalAccessDocumentDigest(currentDoc) !== options.expectedDocumentDigest ||
          canonicalAccessDocumentDigest(currentDoc) !== oldDocumentDigest) {
        throw new BuiltInIdMigrationError("BUILTIN_ID_CONFLICT", "WAL authority changed while migration was being prepared");
      }
      const nextPolicyRev = currentRev.policyRev + 1;
      const nextAccessRev = currentRev.accessCommitRev + 1;

      // 1) Roles: rename/dedupe raw rows (including disabled rows).
      const changedRoleIds: string[] = [];
      for (const row of options.rawRoles) {
        const target = roleRenames.get(row.role_id);
        if (target === undefined) continue;
        const targetExists = options.rawRoles.some((other) => other.role_id === target && other.role_id !== row.role_id);
        if (targetExists) {
          db.prepare("DELETE FROM roles WHERE role_id = ?").run(row.role_id);
        } else {
          const nextSpec = plan.doc.roles && isPlainObject(plan.doc.roles[target]) ? plan.doc.roles[target] : JSON.parse(row.spec);
          db.prepare("UPDATE roles SET role_id = ?, spec = ?, object_version = object_version + 1, updated_commit_rev = ?, updated_at = ? WHERE role_id = ?")
            .run(target, JSON.stringify(nextSpec), nextAccessRev, recordedAt, row.role_id);
        }
        changedRoleIds.push(target);
      }
      // Also refresh specs of roles whose allow.connections changed but key did not.
      if (isPlainObject(plan.doc.roles)) {
        for (const [roleId, roleSpec] of Object.entries(plan.doc.roles)) {
          if (changedRoleIds.includes(roleId)) continue;
          const prior = options.rawRoles.find((row) => row.role_id === roleId);
          if (!prior) continue;
          const nextSpecJson = JSON.stringify(roleSpec);
          if (stableJson(JSON.parse(prior.spec)) !== stableJson(roleSpec)) {
            db.prepare("UPDATE roles SET spec = ?, object_version = object_version + 1, updated_commit_rev = ?, updated_at = ? WHERE role_id = ?")
              .run(nextSpecJson, nextAccessRev, recordedAt, roleId);
            changedRoleIds.push(roleId);
          }
        }
      }

      // 2) Agents: rewrite role bindings on the raw row (preserve ordinal etc).
      const changedAgentIds: string[] = [];
      const nextUsers = new Map<string, Record<string, unknown>>();
      if (Array.isArray(plan.doc.users)) {
        for (const user of plan.doc.users) {
          if (isPlainObject(user) && typeof user.id === "string") nextUsers.set(user.id, user);
        }
      }
      for (const row of options.rawAgents) {
        const nextUser = nextUsers.get(row.agent_id);
        if (!nextUser) continue;
        const bindings = JSON.parse(row.bindings) as Record<string, unknown>;
        const nextBindings: Record<string, unknown> = { ...bindings };
        if (hasOwn(nextUser, "role")) nextBindings.role = nextUser.role;
        else delete nextBindings.role;
        if (hasOwn(nextUser, "roles")) nextBindings.roles = nextUser.roles;
        else delete nextBindings.roles;
        if (isPlainObject(nextUser.allow)) nextBindings.allow = nextUser.allow;
        if (stableJson(bindings) !== stableJson(nextBindings)) {
          db.prepare("UPDATE agents SET bindings = ?, object_version = object_version + 1, updated_commit_rev = ?, updated_at = ? WHERE agent_id = ?")
            .run(JSON.stringify(nextBindings), nextAccessRev, recordedAt, row.agent_id);
          changedAgentIds.push(row.agent_id);
        }
      }

      // 3) Root metadata (includes builtin_id_schema_version; never role rows).
      const { roles: _roles, users: _users, row_policy_templates: _templates, ...documentMetadata } = plan.doc;
      const metadataJson = JSON.stringify(documentMetadata);
      if (["roles", "users", "tokens", "row_policy_templates"].some((key) => hasOwn(documentMetadata, key))) {
        throw new BuiltInIdMigrationError("BUILTIN_ID_WAL_VERIFY_FAILED", "document metadata contains forbidden keys");
      }

      // 4) Revision + idempotency + audit rows.
      const requestDigest = sha256Hex(stableJson({ kind: "builtin-id-migration", from: plan.fromVersion, to: plan.toVersion, before: oldDocumentDigest, after: afterDocumentDigest }));
      const receipt = { operationId, policyRev: nextPolicyRev, persisted: true, runtimeAck: false };
      db.prepare(`INSERT INTO idempotency_keys
        (operation_id, actor, request_digest, status, policy_rev, persisted, runtime_ack, receipt, created_at, updated_at)
        VALUES (?, 'builtin-id-migration', ?, 'committed', ?, 1, 0, ?, ?, ?)`)
        .run(operationId, requestDigest, nextPolicyRev, JSON.stringify(receipt), recordedAt, recordedAt);
      db.prepare(`INSERT INTO policy_revisions
        (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev, operation_id, access_config_digest,
         source_map_version, enabled_tables_digest, guard_watermark, changed_role_ids, changed_agent_ids, participating_revs, committed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(nextPolicyRev, currentRev.policyRev, nextAccessRev, currentRev.catalogRev, currentRev.templateRev, operationId,
          afterDocumentDigest, sourceMapVersion, enabledTablesDigest, currentRev.guardWatermark,
          JSON.stringify([...new Set(changedRoleIds)].sort()), JSON.stringify([...new Set(changedAgentIds)].sort()),
          JSON.stringify({ policyRev: currentRev.policyRev, accessCommitRev: currentRev.accessCommitRev, catalogRev: currentRev.catalogRev, templateRev: currentRev.templateRev }),
          recordedAt);
      db.prepare("UPDATE authority_metadata SET policy_rev = ?, access_commit_rev = ?, access_document_metadata = ?, updated_at = ? WHERE singleton = 1")
        .run(nextPolicyRev, nextAccessRev, metadataJson, recordedAt);
      db.prepare("INSERT INTO config_change_log (operation_id, actor, kind, status, summary, recorded_at) VALUES (?, 'builtin-id-migration', 'builtin_id_migration', 'committed', ?, ?)")
        .run(operationId, JSON.stringify(receipt), recordedAt);
      // Record the activation-stage marker so subsequent WAL writes are not
      // blocked by a runtime-ack gate left by an offline migration.
      const acked = { ...receipt, runtimeAck: true };
      db.prepare("UPDATE idempotency_keys SET runtime_ack = 1, receipt = ?, updated_at = ? WHERE operation_id = ?")
        .run(JSON.stringify(acked), recordedAt, operationId);
      db.prepare("INSERT INTO config_change_log (operation_id, actor, kind, status, summary, recorded_at) VALUES (?, 'builtin-id-migration', 'builtin_id_migration', 'runtime_activated', ?, ?)")
        .run(operationId, JSON.stringify(acked), recordedAt);

      // 5) Post-commit verification inside the transaction: the projected
      // document must equal the planned canonical document.
      const projected = readWalAccessDocument(db) as AccessDoc;
      if (stableJson(projected) !== stableJson(nextDoc)) {
        throw new BuiltInIdMigrationError("BUILTIN_ID_WAL_VERIFY_FAILED", "WAL projected document does not match the migration plan");
      }
      return { policyRev: nextPolicyRev, operationId };
    }).immediate();

    await mkdir(path.join(projectRoot, WAL_MIGRATION_BACKUP_REL), { recursive: true, mode: 0o700 }).catch(() => undefined);
    const checkpointPath = path.join(projectRoot, WAL_MIGRATION_BACKUP_REL, `builtin-id-migration-${options.reverse ? "v3-to-v2" : "v2-to-v3"}-${options.timestamp}.json`);
    await writeFile(checkpointPath, `${JSON.stringify({
      format: 1,
      direction: options.reverse ? "v3-to-v2" : "v2-to-v3",
      timestamp: options.timestamp,
      operationId: outcome.operationId,
      previousPolicyRev: options.expectedPolicyRev,
      newPolicyRev: outcome.policyRev,
      previousDocumentDigest: options.expectedDocumentDigest,
      newDocumentDigest: afterDocumentDigest,
      previousDocument: beforeDoc
    }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    return { ...outcome, checkpointPath };
  } finally {
    conn.close();
  }
}

// ─── public orchestrator ─────────────────────────────────────────────────────

export interface BuiltInIdMigrationOptions {
  dryRun?: boolean;
  now?: () => Date;
  actor?: string;
}

export interface BuiltInIdMigrationResult {
  status: "migrated" | "rolled_back" | "noop";
  dryRun: boolean;
  fromVersion: 2 | 3;
  toVersion: 2 | 3;
  changedRoles: Array<{ from: string; to: string; action: "rename" | "dedupe" }>;
  changedAgents: Array<{ id: string; from: unknown; to: unknown }>;
  changedConnections: Array<{ from: string; to: string }>;
  backupPath?: string;
  backupLatestPath?: string;
  walSynced: boolean;
  walCheckpointPath?: string;
  auditId?: number;
  permissionsVerified: boolean;
}

interface OrchestrationInput {
  projectRoot: string;
  reverse: boolean;
  options: BuiltInIdMigrationOptions;
}

async function runMigration(input: OrchestrationInput): Promise<BuiltInIdMigrationResult> {
  const projectRoot = path.resolve(input.projectRoot);
  const now = input.options.now?.() ?? new Date();
  const timestamp = timestampSlug(now);
  const dryRun = input.options.dryRun === true;
  const accessPath = path.join(projectRoot, ACCESS_YAML_REL);
  // ACL preview / content paths / audit resolve the active project from env;
  // bind it to the migration target for this call and restore afterwards.
  const previousProjectRootEnv = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;

  const lock = dryRun ? null : await acquirePublishCoordinatorLock(projectRoot, "role_policy_save", {}, { operationId: `builtin-id-${input.reverse ? "rollback" : "migrate"}-${timestamp}` });
  if (!dryRun && !lock?.acquired) {
    throw new BuiltInIdMigrationError(
      "BUILTIN_ID_LOCK_BUSY",
      `single-instance config write lock is busy (${path.join(projectRoot, PUBLISH_COORDINATOR_LOCK_REL)})`
    );
  }
  try {
    if (!dryRun) {
      try {
        assertAccessWritesAllowed(await readAccessRecoveryState(projectRoot));
      } catch (error) {
        throw new BuiltInIdMigrationError(
          "BUILTIN_ID_ACCESS_RECOVERY_REQUIRED",
          `access recovery gate blocks migration: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    const walState = await readWalState(projectRoot);
    if (walState.enabled && walState.pending) {
      throw new BuiltInIdMigrationError("BUILTIN_ID_WAL_PENDING", "WAL authority exists but its legacy import is incomplete");
    }

    const accessRaw = await readRawIfExists(accessPath);
    let beforeDoc: AccessDoc;
    let walRaw: Awaited<ReturnType<typeof readWalDocument>> | undefined;
    if (walState.enabled) {
      walRaw = await readWalDocument(projectRoot);
      beforeDoc = walRaw.doc;
    } else {
      if (accessRaw === undefined) {
        return {
          status: "noop",
          dryRun,
          fromVersion: 2,
          toVersion: input.reverse ? 2 : 3,
          changedRoles: [],
          changedAgents: [],
          changedConnections: [],
          walSynced: false,
          permissionsVerified: true
        };
      }
      const parsed: unknown = accessRaw.trim().length === 0 ? {} : parse(accessRaw);
      if (!isPlainObject(parsed)) {
        throw new BuiltInIdMigrationError("BUILTIN_ID_SCHEMA_VERSION_INVALID", "access.yaml root must be a mapping");
      }
      beforeDoc = parsed as AccessDoc;
    }

    const version = builtinIdSchemaVersionOf(beforeDoc);
    if (version === null) {
      throw new BuiltInIdMigrationError("BUILTIN_ID_SCHEMA_VERSION_INVALID", "builtin_id_schema_version must be 2 or 3");
    }
    const alreadyTarget = input.reverse ? version === 2 : version === 3;
    if (alreadyTarget) {
      return {
        status: "noop",
        dryRun,
        fromVersion: version,
        toVersion: version,
        changedRoles: [],
        changedAgents: [],
        changedConnections: [],
        walSynced: Boolean(walState.enabled),
        permissionsVerified: true
      };
    }

    // WAL raw-role collisions (disabled roles included) are checked before planning.
    if (walRaw) {
      const rawCollision = checkWalRawRoleCollisions(walRaw.rawRoles, input.reverse);
      if (rawCollision.conflicts.length > 0) {
        throw new BuiltInIdMigrationError("BUILTIN_ID_CONFLICT", rawCollision.conflicts.map((c) => c.message).join("; "), {
          conflicts: rawCollision.conflicts,
          details: { diff: formatConflicts(rawCollision.conflicts) }
        });
      }
    }

    const accessPlan = input.reverse ? planBuiltInIdRollback(beforeDoc) : planBuiltInIdMigration(beforeDoc);

    // ktx.yaml connection plan (collision pre-check is part of the plan).
    const ktxPath = path.join(projectRoot, KTX_YAML_REL);
    const ktxRaw = await readRawIfExists(ktxPath);
    const ktxPlan = ktxRaw === undefined ? { changed: false, connectionsChanged: [] } : planKtxConnectionIdMigration(ktxRaw, input.reverse);
    const ktxConnectionsChanged = ktxPlan.connectionsChanged.map(({ from, to }) => ({ from, to }));
    const allConnectionsChanged = [
      ...accessPlan.changedConnections,
      ...ktxConnectionsChanged
    ];
    const changed = accessPlan.changed || ktxPlan.changed;

    // Verify all agents' effective permissions before touching disk.
    await verifyPermissionEquivalence(beforeDoc, accessPlan.doc);

    if (dryRun) {
      return {
        status: input.reverse ? "rolled_back" : "migrated",
        dryRun: true,
        fromVersion: accessPlan.fromVersion,
        toVersion: accessPlan.toVersion,
        changedRoles: accessPlan.changedRoles,
        changedAgents: accessPlan.changedAgents,
        changedConnections: allConnectionsChanged,
        walSynced: Boolean(walState.enabled),
        permissionsVerified: true
      };
    }

    if (!changed) {
      return {
        status: "noop",
        dryRun: false,
        fromVersion: accessPlan.fromVersion,
        toVersion: accessPlan.toVersion,
        changedRoles: [],
        changedAgents: [],
        changedConnections: [],
        walSynced: Boolean(walState.enabled),
        permissionsVerified: true
      };
    }

    // Preflight directory collisions before writing anything.
    const contentPaths = await loadContentPaths();
    const dirNames = { from: input.reverse ? PLATFORM_TELEMETRY_CONNECTION_ID : LUCY_OPS_CONNECTION_ID_LEGACY, to: input.reverse ? LUCY_OPS_CONNECTION_ID_LEGACY : PLATFORM_TELEMETRY_CONNECTION_ID };
    const dirRoots = new Set<string>([
      path.join(projectRoot, "semantic-layer"),
      path.join(projectRoot, "skills"),
      path.join(projectRoot, "wiki"),
      contentPaths.semanticLayer,
      contentPaths.skills,
      contentPaths.wiki
    ]);
    const dirConflicts: BuiltInIdConflict[] = [];
    for (const root of dirRoots) {
      const from = path.join(root, dirNames.from);
      const to = path.join(root, dirNames.to);
      if ((await pathExists(from)) && (await pathExists(to))) {
        dirConflicts.push({
          kind: "connection",
          legacyId: input.reverse ? dirNames.to : dirNames.from,
          canonicalId: input.reverse ? dirNames.from : dirNames.to,
          message: `telemetry asset directory collision: both ${from} and ${to} exist`
        });
      }
    }
    if (dirConflicts.length > 0) {
      throw new BuiltInIdMigrationError("BUILTIN_ID_CONFLICT", dirConflicts.map((c) => c.message).join("; "), {
        conflicts: dirConflicts,
        details: { diff: formatConflicts(dirConflicts) }
      });
    }

    // Backups before any mutation.
    const backupRaw = walState.enabled ? (accessRaw ?? `${stringifySafe(beforeDoc, { lineWidth: 0 })}`) : accessRaw;
    const backup = await writeBackupCopies(projectRoot, backupRaw, input.reverse ? "v3" : "v2", timestamp);

    const newAccessText = `${stringifySafe(accessPlan.doc, { lineWidth: 0 })}`;
    const dirRecords: DirRenameRecord[] = [];
    let dirFileOriginals = new Map<string, string>();
    let ktxWritten = false;
    let accessWritten = false;
    let walResult: { policyRev: number; checkpointPath: string; operationId: string } | undefined;
    const oldAccessRaw = accessRaw;
    const oldKtxRaw = ktxRaw;
    try {
      for (const root of dirRoots) {
        const from = path.join(root, dirNames.from);
        const to = path.join(root, dirNames.to);
        if (!(await pathExists(from))) continue;
        await rename(from, to);
        dirRecords.push({ from, to });
      }
      if (dirRecords.length > 0) {
        dirFileOriginals = (await rewriteTelemetryDirContents(dirRecords, input.reverse)).originals;
      }
      if (ktxPlan.changed && ktxPlan.docText !== undefined) {
        await atomicWriteText(ktxPath, ktxPlan.docText);
        ktxWritten = true;
      }
      // WAL commit happens before the projected access.yaml write so a failed
      // authority commit leaves no file/authority divergence.
      if (walRaw && walState.enabled) {
        walResult = await commitWalMigration(projectRoot, beforeDoc, accessPlan, {
          reverse: input.reverse,
          timestamp,
          expectedPolicyRev: walRaw.policyRev,
          expectedDocumentDigest: walState.documentDigest ?? "",
          rawRoles: walRaw.rawRoles,
          rawAgents: walRaw.rawAgents
        });
      }
      await atomicWriteText(accessPath, newAccessText);
      accessWritten = true;
    } catch (error) {
      // Compensate all completed file mutations; the original v2 files and
      // authority stay usable.
      await undoFileRewrites(dirFileOriginals);
      await undoDirRenames(dirRecords);
      if (ktxWritten && oldKtxRaw !== undefined) await atomicWriteText(ktxPath, oldKtxRaw).catch(() => undefined);
      if (accessWritten && oldAccessRaw !== undefined) await atomicWriteText(accessPath, oldAccessRaw).catch(() => undefined);
      throw error;
    }

    // Audit record (best effort fallback to a local JSONL ledger so the
    // migration is always auditable even when the audit DB is unavailable).
    let auditId: number | undefined;
    const auditSummary = {
      fromVersion: accessPlan.fromVersion,
      toVersion: accessPlan.toVersion,
      changedRoles: accessPlan.changedRoles,
      changedAgents: accessPlan.changedAgents,
      changedConnections: allConnectionsChanged,
      walSynced: Boolean(walResult),
      backupPath: backup.timestampedPath
    };
    try {
      auditId = await recordConfigChange({
        filePath: ACCESS_YAML_REL,
        changeType: "builtin_id_migration",
        actor: input.options.actor ?? "builtin-id-migration",
        actorType: "ui_admin",
        source: "builtin_id_migration_cli",
        assetKind: "governance",
        operation: input.reverse ? "builtin_ids_v3_to_v2" : "builtin_ids_v2_to_v3",
        targetId: "builtin_ids",
        oldSummary: { builtin_id_schema_version: accessPlan.fromVersion },
        newSummary: auditSummary
      });
    } catch {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true }).catch(() => undefined);
      await writeFile(
        path.join(projectRoot, ".ktx-ui", "builtin-id-migration.audit.jsonl"),
        `${JSON.stringify({ ts: now.toISOString(), ...auditSummary })}\n`,
        { encoding: "utf8", flag: "a" }
      ).catch(() => undefined);
    }

    return {
      status: input.reverse ? "rolled_back" : "migrated",
      dryRun: false,
      fromVersion: accessPlan.fromVersion,
      toVersion: accessPlan.toVersion,
      changedRoles: accessPlan.changedRoles,
      changedAgents: accessPlan.changedAgents,
      changedConnections: allConnectionsChanged,
      backupPath: backup.timestampedPath,
      backupLatestPath: backup.latestPath,
      walSynced: Boolean(walResult),
      walCheckpointPath: walResult?.checkpointPath,
      auditId,
      permissionsVerified: true
    };
  } finally {
    if (!dryRun && lock?.acquired) {
      await releasePublishCoordinatorLock(projectRoot, lock.holder).catch(() => undefined);
    }
    if (previousProjectRootEnv === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousProjectRootEnv;
  }
}

/** Migrate built-in role / telemetry connection IDs from v2 to v3. */
export async function migrateBuiltInIdsV2ToV3(
  projectRoot: string,
  options: BuiltInIdMigrationOptions = {}
): Promise<BuiltInIdMigrationResult> {
  return runMigration({ projectRoot, reverse: false, options });
}

/** Audited rollback from v3 back to v2. */
export async function rollbackBuiltInIdsV3ToV2(
  projectRoot: string,
  options: BuiltInIdMigrationOptions = {}
): Promise<BuiltInIdMigrationResult> {
  return runMigration({ projectRoot, reverse: true, options });
}

/** Alias used by operator runbooks. */
export const downgradeBuiltInIdsV3ToV2 = rollbackBuiltInIdsV3ToV2;

export async function readBuiltInIdSchemaVersion(projectRoot: string): Promise<{ version: 2 | 3 | null; source: "wal" | "access.yaml" | "absent" }> {
  const wal = await readWalState(projectRoot);
  if (wal.enabled && !wal.pending) {
    const walRaw = await readWalDocument(projectRoot);
    return { version: builtinIdSchemaVersionOf(walRaw.doc), source: "wal" };
  }
  const raw = await readRawIfExists(path.join(projectRoot, ACCESS_YAML_REL));
  if (raw === undefined) return { version: null, source: "absent" };
  try {
    const parsed = parse(raw);
    return { version: builtinIdSchemaVersionOf(parsed), source: "access.yaml" };
  } catch {
    return { version: null, source: "access.yaml" };
  }
}

