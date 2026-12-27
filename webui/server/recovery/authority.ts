import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import Database from "better-sqlite3";
import { walBoundary, walScope, verifyWalReissue, type WalBoundary } from "./wal-reissue.js";
import { canonicalConfiguredTokenHashes } from "../proxy/identity.js";

export const LEGACY_ACCESS = "webui/config/access.yaml";
export const WAL_ACCESS = ".lucy-access/access.sqlite";
const AUDIT = ".ktx-ui/audit.sqlite";
const SECURITY = ".ktx-ui/security.sqlite";
const ADMINS = "webui/config/admins.yaml";
const INSTANCE = ".ktx-ui/semantic-instance-id";
const externalFiles = [
  "LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE", "LUCY_OIDC_CONFIG_FILE", "LUCY_OIDC_CLIENT_SECRET_FILE",
  "LUCY_SMTP_PROFILE_FILE", "LUCY_SMTP_PASSWORD_FILE", "LUCY_SMTP_CA_FILE"
];

export async function optionalFile(filename: string) {
  try {
    const info = await lstat(filename);
    if (!info.isFile() || info.nlink !== 1) throw new Error("recovery_file_unsafe");
    return info;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}

/** No absolute reference or raw secret is written into the manifest. */
export async function externalReferences() {
  const refs: Record<string, string> = {};
  for (const key of externalFiles) {
    const file = process.env[key];
    if (!file) continue;
    const info = await optionalFile(file);
    if (!info || ![0o400, 0o440, 0o600, 0o640].includes(info.mode & 0o777)) {
      throw new Error("recovery_external_reference_unverified");
    }
    refs[key] = createHash("sha256").update(await readFile(file)).digest("hex");
  }
  return refs;
}

export async function sameReplacementScope(root: string, current: string, agentId: string) {
  const scope = async (base: string) => {
    const wal = path.join(base, WAL_ACCESS);
    if (await optionalFile(wal)) {
      const admins = await readFile(path.join(base, ADMINS), "utf8");
      return JSON.stringify(["wal", readDb(wal, db => walScope(db, agentId)), admins]);
    }
    const doc = parse(await readFile(path.join(base, LEGACY_ACCESS), "utf8"));
    const agents = doc.users.filter((user: {id: string}) => user.id === agentId);
    if (agents.length !== 1 || agents[0].enabled === false) throw new Error("recovery_agent_unverified");
    const { tokens: _tokens, ...agent } = agents[0];
    const { users: _others, ...policy } = doc;
    const admins = await readFile(path.join(base, ADMINS), "utf8");
    return JSON.stringify([agent, policy, admins]);
  };
  return await scope(root) === await scope(current);
}

function has(db: Database.Database, table: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
}

function readDb<T>(filename: string, read: (db: Database.Database) => T): T {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try { return db.transaction(read)(db); }
  finally { db.close(); }
}

export async function accessAuthority(root: string) {
  const admins = await readFile(path.join(root, ADMINS), "utf8");
  const policy = parse(admins)?.duty_policy;
  const generation = policy === undefined ? 0 : policy?.generation;
  if (!Number.isSafeInteger(generation) || generation < 0 || (policy && generation === 0)) {
    throw new Error("recovery_duty_invalid");
  }
  const authority = createHash("sha256").update(admins);
  const tokens = new Set<string>();
  let revision = 0;
  let builtin = 2;
  const legacy = path.join(root, LEGACY_ACCESS);
  const wal = path.join(root, WAL_ACCESS);
  const hasLegacy = !!await optionalFile(legacy);
  const hasWal = !!await optionalFile(wal);
  if (!hasLegacy && !hasWal) throw new Error("recovery_access_missing");
  if (hasLegacy) {
    const text = await readFile(legacy, "utf8");
    const doc = parse(text);
    if (!doc || typeof doc !== "object") throw new Error("recovery_access_invalid");
    builtin = doc.builtin_id_schema_version ?? 2;
    authority.update(text);
    for (const user of doc.users ?? []) {
      for (const token of user.tokens ?? []) {
        const hashes = canonicalConfiguredTokenHashes(token);
        if (!hashes.length) throw new Error("recovery_invalid_credential");
        for (const hash of hashes) tokens.add(hash);
      }
    }
  }
  if (hasWal) readDb(wal, db => {
    if (!has(db, "authority_metadata")) throw new Error("recovery_wal_missing_authority");
    const row = db.prepare("SELECT * FROM authority_metadata WHERE singleton=1").get() as
      {policy_rev: number; access_document_metadata: string};
    revision = row.policy_rev;
    builtin = JSON.parse(row.access_document_metadata).builtin_id_schema_version ?? builtin;
    authority.update(JSON.stringify(row));
    for (const table of ["roles", "agents", "tokens", "row_policy_templates", "revocation_guards"]) {
      for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY 1`).iterate() as Iterable<{token_hash?: string}>) {
        if (table === "tokens" && row.token_hash) tokens.add(row.token_hash);
        authority.update(JSON.stringify(row));
      }
    }
  });
  if (builtin !== 2 && builtin !== 3) throw new Error("recovery_builtin_schema_invalid");
  return {
    summary: {
      mode: hasWal ? "wal" as const : "legacy" as const, builtin_id_schema_version: builtin,
      duty_generation: generation as number, policy_revision: revision, digest: authority.digest("hex")
    },
    tokens: [...tokens].sort()
  };
}

export async function verifyCurrentOwner(root: string, trustedRoot: string, uid: string) {
  const resolve = async (base: string) => {
    const doc = parse(await readFile(path.join(base, ADMINS), "utf8"));
    const people = doc.admins.filter((a: { account_uid?: string }) => a.account_uid === uid);
    const actor = people[0];
    if (people.length !== 1 || actor.role !== "owner" || actor.enabled !== true || !actor.password_hash || !actor.id) {
      throw new Error("recovery_owner_unconfirmed");
    }
    const present = readDb(path.join(base, SECURITY), db =>
      db.prepare("SELECT 1 FROM admin_account_state WHERE account_uid=? AND display_id=? AND status='enabled' AND tombstoned_at IS NULL")
        .get(uid, actor.id));
    if (!present) throw new Error("recovery_owner_unconfirmed");
    return { id: String(actor.id), password: actor.password_hash, instance: await readFile(path.join(base, INSTANCE), "utf8") };
  };
  const local = await resolve(root);
  const trusted = await resolve(trustedRoot);
  if (JSON.stringify(local) !== JSON.stringify(trusted)) throw new Error("recovery_owner_changed");
  return { id: local.id, uid };
}

/** Only monotone denials can be transferred from a known current source. */
export async function mergeDenials(target: string, source: string) {
  for (const rel of [AUDIT, WAL_ACCESS, SECURITY]) {
    const targetFile = path.join(target, rel);
    if (!await optionalFile(targetFile)) continue;
    const local = new Database(targetFile, { fileMustExist: true });
    try {
      readDb(path.join(source, rel), live => {
        local.transaction(() => {
          if (rel === SECURITY) {
            const apply = local.prepare(`UPDATE admin_account_state SET session_epoch=MAX(session_epoch, ?),
              status=CASE WHEN status='enabled' AND ?!='enabled' THEN ? ELSE status END,
              tombstoned_at=COALESCE(tombstoned_at, ?) WHERE account_uid=?`);
            for (const item of live.prepare("SELECT * FROM admin_account_state").iterate() as Iterable<Record<string, unknown>>) {
              apply.run(item.session_epoch, item.status, item.status, item.tombstoned_at, item.account_uid);
            }
          } else {
            const apply = local.prepare("INSERT OR IGNORE INTO revoked_tokens(token_hash,revoked_at,reason) VALUES (?,?,?)");
            for (const item of live.prepare("SELECT * FROM revoked_tokens").iterate() as Iterable<Record<string, unknown>>) {
              apply.run(item.token_hash, item.revoked_at, item.reason);
            }
          }
        }).immediate();
      });
    } finally { local.close(); }
  }
}

export async function walRestoreBoundary(root: string) {
  const file = path.join(root, WAL_ACCESS);
  return await optionalFile(file) ? readDb(file, walBoundary) : undefined;
}

export function auditBoundary(root: string): number {
  return readDb(path.join(root, AUDIT), db => has(db, "config_change_log")
    ? Number(db.prepare("SELECT COALESCE(MAX(id),0) FROM config_change_log").pluck().get()) : 0);
}

export async function importedRevoked(root: string, imported: string[]): Promise<boolean> {
  const outstanding = new Set(imported);
  const authority = await optionalFile(path.join(root, WAL_ACCESS)) ? WAL_ACCESS : AUDIT;
  const file = path.join(root, authority);
  if (!await optionalFile(file)) return false;
  readDb(file, db => {
    for (const row of db.prepare("SELECT token_hash FROM revoked_tokens").iterate() as Iterable<{ token_hash: string }>) {
      outstanding.delete(row.token_hash);
    }
  });
  return outstanding.size === 0;
}

/** A host operator cannot issue a grant. A replacement must have been
 * explicitly issued by the freshly authenticated owner after restore, with
 * runtime confirmation recorded in the existing governance audit. */
export async function verifyReplacement(
  root: string, imported: string[], boundary: number, owner: string, agentId: string, wal?: { ownerUid: string; boundary: WalBoundary }
): Promise<string> {
  if (!await importedRevoked(root, imported)) throw new Error("recovery_historical_credentials_not_revoked");
  const access = await accessAuthority(root);
  if (access.summary.mode === "wal") {
    if (!wal) throw new Error("recovery_wal_reissue_evidence_required");
    const hash = readDb(path.join(root, WAL_ACCESS), db => verifyWalReissue(db, imported, wal.boundary, wal.ownerUid, agentId));
    if (readDb(path.join(root, AUDIT), db => db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash=?").get(hash))) {
      throw new Error("recovery_issue_unconfirmed");
    }
    return hash;
  }
  if (wal) throw new Error("recovery_authority_changed");
  const config = parse(await readFile(path.join(root, LEGACY_ACCESS), "utf8"));
  const agents = config.users.filter((agent: { id: string; enabled?: boolean }) => agent.id === agentId && agent.enabled !== false);
  if (agents.length !== 1) throw new Error("recovery_agent_unconfirmed");
  const candidates = agents[0].tokens.filter((token: { hash?: string }) =>
    token.hash && !imported.includes(token.hash) && /^sha256:[0-9a-f]{64}$/.test(token.hash));
  if (candidates.length !== 1) throw new Error("recovery_replacement_ambiguous");
  const { hash, label } = candidates[0];
  const proof = readDb(path.join(root, AUDIT), db => db.prepare(`
    SELECT 1 FROM config_change_log
    WHERE id > ? AND actor = ? AND actor_type = 'ui_admin' AND session_id IS NOT NULL
      AND target_id = ? AND source = 'admin_tokens_api' AND change_type = 'token_create'
      AND write_status = 'committed' AND json_extract(new_summary, '$.label') = ?
      AND json_extract(new_summary, '$.hashPrefix') = ?
      AND NOT EXISTS (SELECT 1 FROM revoked_tokens WHERE token_hash = ?)
  `).get(boundary, owner, agentId, label, hash.slice(0, 19), hash));
  if (!proof) throw new Error("recovery_issue_unconfirmed");
  return hash;
}

export function requireSettledWriters(root: string) {
  readDb(path.join(root, SECURITY), db => {
    if (has(db, "security_events") && db.prepare(`
      SELECT 1 FROM security_events AS op WHERE op.phase='request_admitted' AND NOT EXISTS (
        SELECT 1 FROM security_events AS done WHERE done.operation_id=op.operation_id
          AND done.phase IN ('response_delivered','response_failed','interrupted')
      ) LIMIT 1`).get()) throw new Error("recovery_request_pending");
    for (const table of ["pending_operations", "wiki_access_operations"]) {
      if (has(db, table) && db.prepare(`SELECT 1 FROM ${table} WHERE state IN ('pending','needs_review') LIMIT 1`).get()) {
        throw new Error("recovery_pending_security_write");
      }
    }
    if (has(db, "wiki_access_batches") && db.prepare("SELECT 1 FROM wiki_access_batches WHERE status='pending' LIMIT 1").get()) {
      throw new Error("recovery_pending_wiki_batch");
    }
  });
  readDb(path.join(root, AUDIT), db => {
    if (has(db, "config_change_log") && db.prepare("SELECT 1 FROM config_change_log WHERE write_status='pending' LIMIT 1").get()) {
      throw new Error("recovery_pending_config_write");
    }
    if (has(db, "shared_operations") &&
        db.prepare("SELECT 1 FROM shared_operations WHERE status NOT IN ('completed','not_applied') LIMIT 1").get()) {
      throw new Error("recovery_pending_shared_operation");
    }
    for (const table of ["ops_operations", "ops_targets"]) {
      if (has(db, table) && db.prepare(`SELECT 1 FROM ${table} WHERE status NOT IN ('succeeded','failed') LIMIT 1`).get()) {
        throw new Error("recovery_pending_operations");
      }
    }
  });
}

/**
 * Keep the exact historical keys and plans in immutable, epoch-bound tables.
 * Production lookups only see the new live tables. Old plan IDs therefore
 * cannot authorize a new mutation on the restored instance.
 */
export function archiveOperationEpoch(root: string, instance: string, point: string) {
  const audit = new Database(path.join(root, AUDIT), { fileMustExist: true });
  try {
    return audit.transaction(() => {
      audit.exec(`CREATE TABLE IF NOT EXISTS recovery_epochs (
        restore_epoch INTEGER PRIMARY KEY AUTOINCREMENT, instance_binding TEXT NOT NULL, point TEXT NOT NULL
      )`);
      const next = Number(audit.prepare("SELECT COALESCE(MAX(restore_epoch),0)+1 FROM recovery_epochs").pluck().get());
      if (!Number.isSafeInteger(next) || next <= 0) throw new Error("recovery_epoch_invalid");
      const binding = `${instance}:${next}:${point}`;
      audit.prepare("INSERT INTO recovery_epochs VALUES (?,?,?)").run(next, binding, point);
      for (const table of ["ops_operations", "ops_targets", "ops_plans", "shared_operations"]) {
        if (!has(audit, table)) continue;
        const archive = `restored_${next}_${table}`;
        audit.exec(`CREATE TABLE ${archive} AS SELECT * FROM ${table};
          CREATE TRIGGER ${archive}_deny_update BEFORE UPDATE ON ${archive} BEGIN SELECT RAISE(ABORT, 'historical'); END;
          CREATE TRIGGER ${archive}_deny_delete BEFORE DELETE ON ${archive} BEGIN SELECT RAISE(ABORT, 'historical'); END;
          CREATE TRIGGER ${archive}_deny_insert BEFORE INSERT ON ${archive} BEGIN SELECT RAISE(ABORT, 'historical'); END;
          DELETE FROM ${table};`);
      }
      return next;
    }).immediate();
  } finally { audit.close(); }
}
