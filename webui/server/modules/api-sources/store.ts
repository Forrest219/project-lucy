import { randomUUID } from "node:crypto";
import { open, mkdir, lstat, constants } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { computeCandidateDigest as digest } from "../../config-digest.js";
import type { ApiContract } from "./contract.js";
import { targetDigest, refreshTargets } from "./targets.js";

export { isValidApiGrant, type ApiGrant } from "./grants.js";

export type ActiveAsset = {
  asset_id: string;
  revision: string;
  grant_epoch: number;
  contract_digest: string;
  contract: ApiContract;
};
export type Asset = {
  asset_id: string;
  version: number;
  draft: ApiContract;
  active: ActiveAsset | null;
  previous: ApiContract | null;
  pending_operation_id?: string;
  can_disable?: boolean;
};
type StoredAsset = Asset & { epoch: number; deleted?: boolean; quarantined?: boolean };
export type Action = "publish" | "disable" | "rollback" | "delete";
type Proof = {
  actor: string;
  version: number;
  action: Action;
  contract_digest: string;
  completed_at: number;
  expires_at: number;
};
type Preview = {
  preview_id: string;
  actor: string;
  asset_id: string;
  version: number;
  action: Action;
  proof?: Proof;
  expires_at: number;
  impact_digest: string;
};
export type Receipt = {
  operation_id: string; asset_id: string;
  status: "pending" | "active" | "disabled" | "aborted" | "deleted";
  revision?: string;
};
type Intent = {
  preview: Preview;
  receipt: Receipt;
  stage: "protect" | "activate" | "done";
  writer_generation: number;
  actor: string;
  audit_id: number;
};
export class SourceWriteError extends Error {
  constructor(readonly code: string, readonly status: number, message: string) { super(message); }
}
function conflict(): never {
  throw new SourceWriteError("VERSION_CONFLICT", 409, "声明、授权影响或试查凭据已变化，请刷新后重新核验和预览。");
}
function missing(): never {
  throw new SourceWriteError("API_SOURCE_NOT_FOUND", 404, "未找到操作或回执。");
}
function unavailable(): never {
  throw new SourceWriteError("API_SOURCES_UNAVAILABLE", 503, "API 数据源暂不可用，请稍后重试。");
}
export function apiSourcesEnabled() { return process.env.LUCY_API_SOURCES_ENABLED === "1"; }
export function deploymentDigest(contract: ApiContract) {
  return digest({ contract, target: targetDigest(contract) });
}
function current(asset: ActiveAsset) {
  try { return asset.contract_digest === deploymentDigest(asset.contract); }
  catch { return false; }
}
const PROOF_MS = 300_000;
const LEASE_MS = 5_000;
function validUntil(expires: number, now = Date.now()) {
  return now < expires && expires <= now + PROOF_MS;
}

// Authority is local to the Lucy instance. A short IMMEDIATE transaction is
// the single writer for this domain. It never spans upstream I/O or ACK waits.
let handle: Database.Database | undefined;
function database(): Database.Database {
  if (!handle?.open) unavailable();
  return handle;
}

export async function prepareApiSourceStore() {
  let file = process.env.LUCY_API_SOURCES_DB;
  if (!file) {
    const { resolveProjectRoot } = await import("../../project-read.js");
    try { file = path.join(await resolveProjectRoot(), ".ktx-ui/api-sources.sqlite"); }
    catch (err) {
      if (!apiSourcesEnabled()) return false;
      throw err;
    }
  }
  if (!path.isAbsolute(file)) unavailable();
  if (handle?.open && handle.name === file) return true;
  if (!apiSourcesEnabled()) {
    try { await lstat(file); }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw err;
    }
  }
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  if ((await lstat(path.dirname(file))).isSymbolicLink()) unavailable();
  const fd = await open(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  await fd.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      const stat = await lstat(file + suffix);
      if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 ||
        (process.getuid && stat.uid !== process.getuid())) unavailable();
    } catch (err) {
      if (!suffix || (err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  if (handle?.open && handle.name === file) return true;
  if (handle?.open) handle.close();
  const db = new Database(file, { timeout: 100 });
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = FULL");
    db.exec(`
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY, connection TEXT NOT NULL COLLATE NOCASE, source TEXT NOT NULL COLLATE NOCASE, data TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS named_assets ON assets(connection,source)
        WHERE json_extract(data,'$.deleted') IS NULL;
      CREATE TABLE IF NOT EXISTS proofs (asset_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS previews (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS intents (
        generation INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, key_digest TEXT UNIQUE, data TEXT NOT NULL, terminal INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS audit_queue (id INTEGER PRIMARY KEY, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS senders (epoch TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS acknowledgements (
        epoch TEXT NOT NULL, op TEXT NOT NULL, stamp TEXT NOT NULL, PRIMARY KEY(epoch, op));
    `);
    handle = db;
    return true;
  } catch (err) {
    db.close();
    throw err;
  }
}
function read<T>(row: unknown): T | undefined {
  return row ? JSON.parse((row as {data: string}).data) as T : undefined;
}
function lookup(id: string) {
  return read<StoredAsset>(database().prepare("SELECT data FROM assets WHERE id=?").get(id));
}
function requireAsset(id: string, version?: number) {
  const item = lookup(id);
  if (!item || item.deleted) missing();
  if (version !== undefined && (item.version !== version || item.pending_operation_id)) conflict();
  return item;
}
function writeAsset(a: StoredAsset) {
  database().prepare("INSERT INTO assets VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data")
    .run(a.asset_id, a.draft.connection_id, a.draft.source, JSON.stringify(a));
}
function allAssets() {
  return database().prepare("SELECT data FROM assets WHERE json_extract(data,'$.deleted') IS NULL")
    .all().map(row => read<StoredAsset>(row)!);
}
function projection(a: StoredAsset): Asset {
  // Never show a new revision as active before the runtime has accepted it.
  const { epoch: _, deleted: __, quarantined, ...view } = a;
  view.can_disable = !!a.active && !a.pending_operation_id;
  if (quarantined || view.pending_operation_id || (view.active && !current(view.active))) view.active = null;
  return view;
}
export function inspectAssets(): Asset[] { return allAssets().map(projection); }
export function inspectAsset(id: string): Asset { return projection(requireAsset(id)); }

// A confirmed deployment drift must outlive a restart or restoring an old
// credential file. Only a newly trialed revision can clear this quarantine.
export async function refreshApiSourceAuthority() {
  if (!apiSourcesEnabled()) return;
  await refreshTargets();
  const changed = allAssets().filter(a => a.active && !a.quarantined && !current(a.active));
  if (!changed.length) return;
  database().transaction(() => {
    for (const before of changed) {
      const a = lookup(before.asset_id);
      if (a?.active && a.active.revision === before.active?.revision && !a.quarantined) {
        writeAsset({...a,quarantined:true});
        database().prepare("DELETE FROM proofs WHERE asset_id=?").run(a.asset_id);
      }
    }
  }).immediate();
  cancelUnusable();
}

function sameName(a: string, b: string) { return a.toLowerCase() === b.toLowerCase(); }
export function saveDraft(draft: ApiContract, edit?: {asset_id: string; version: number}): Asset {
  return database().transaction(() => {
    const existing = edit && requireAsset(edit.asset_id, edit.version);
    if (existing && (existing.draft.connection_id !== draft.connection_id || existing.draft.source !== draft.source)) conflict();
    for (const sibling of allAssets()) {
      if (existing?.asset_id === sibling.asset_id || !sameName(sibling.draft.connection_id, draft.connection_id)) continue;
      if (sibling.draft.connection_id !== draft.connection_id || sameName(sibling.draft.source, draft.source)
        || sibling.draft.target_id !== draft.target_id || (sibling.active && sibling.active.contract.target_id !== draft.target_id)) conflict();
    }
    const item: StoredAsset = {
      ...(existing ?? {asset_id: randomUUID(), active: null, previous: null, epoch: 0}),
      draft, version: (existing?.version ?? 0) + 1
    };
    writeAsset(item);
    database().prepare("DELETE FROM proofs WHERE asset_id=?").run(item.asset_id);
    return projection(item);
  }).immediate();
}

export function candidate(id: string, version: number, action: Action) {
  const a = requireAsset(id, version);
  if (action === "rollback" && !a.previous) conflict();
  if (action === "disable" && !a.active) conflict();
  if (action === "delete" && a.active) conflict();
  return action === "rollback" ? a.previous! : a.draft;
}
export function resetTrial(id: string, version: number) {
  database().transaction(() => {
    requireAsset(id, version);
    database().prepare("DELETE FROM proofs WHERE asset_id=?").run(id);
  }).immediate();
}
export function completeTrial(id: string, version: number, action: Action, actor: string, contractDigest: string) {
  return database().transaction(() => {
    if (deploymentDigest(candidate(id, version, action)) !== contractDigest) conflict();
    const now = Date.now();
    const proof: Proof = {
      actor, version, action, contract_digest: contractDigest, completed_at: now, expires_at: now + PROOF_MS
    };
    database().prepare("INSERT OR REPLACE INTO proofs VALUES (?,?)").run(id, JSON.stringify(proof));
    return proof.expires_at;
  }).immediate();
}
function verifyProof(id: string, version: number, action: Action, actor: string, contract: ApiContract) {
  if (action === "disable" || action === "delete") return;
  const proof = read<Proof>(database().prepare("SELECT data FROM proofs WHERE asset_id=?").get(id));
  if (!proof || proof.actor !== actor || proof.action !== action || proof.version !== version ||
    !validUntil(proof.expires_at) || deploymentDigest(contract) !== proof.contract_digest) {
    throw new SourceWriteError("TRIAL_REQUIRED", 409, "请先使用当前正式凭据完成隔离试查，证明有效期 5 分钟。");
  }
  return proof;
}
export function previewAsset(id: string, version: number, action: Action, actor: string, impactDigest: string) {
  return database().transaction(() => {
    const c = candidate(id, version, action);
    const proof = verifyProof(id, version, action, actor, c);
    const p: Preview = {
      preview_id: randomUUID(), actor, asset_id: id, version, action, proof,
      expires_at: proof?.expires_at ?? Date.now() + PROOF_MS, impact_digest: impactDigest
    };
    database().prepare("DELETE FROM previews WHERE expires<=?").run(Date.now());
    database().prepare("INSERT INTO previews VALUES (?,?,?)").run(p.preview_id, p.expires_at, JSON.stringify(p));
    return { preview_id: p.preview_id, expires_at: p.expires_at };
  }).immediate();
}

function lookupIntent(id: string, actor: string): Intent {
  const op = read<Intent>(database().prepare("SELECT data FROM intents WHERE id=?").get(id));
  if (!op || op.actor !== actor) missing();
  return op;
}
function persistIntent(op: Intent) {
  database().prepare("UPDATE intents SET data=?,terminal=? WHERE id=?")
    .run(JSON.stringify(op), op.stage === "done" ? 1 : 0, op.receipt.operation_id);
  if (op.stage === "done") database().prepare("DELETE FROM acknowledgements WHERE op=?").run(op.receipt.operation_id);
}

export function receipt(id: string, actor: string): Receipt & {preview_id?: string; action?: Action} {
  const op = lookupIntent(id, actor);
  // A read never promotes a pending intent. Only the initiating owner
  // may resume the original commit after a browser refresh.
  return op.stage === "protect" ? {...op.receipt, preview_id:op.preview.preview_id, action:op.preview.action} : op.receipt;
}

export function beginCommit(assetId: string, actor: string, previewId: string, key: string, impactDigest: string, auditId: number) {
  const db = database();
  return db.transaction(() => {
    const keyDigest = digest([actor, key]);
    const replay = read<Intent>(db.prepare("SELECT data FROM intents WHERE key_digest=?").get(keyDigest));
    if (replay) {
      if (replay.preview.preview_id !== previewId || replay.preview.asset_id !== assetId || replay.actor !== actor) conflict();
      return replay.receipt;
    }
    const preview = read<Preview>(db.prepare("SELECT data FROM previews WHERE id=?").get(previewId));
    if (!preview || preview.actor !== actor || preview.asset_id !== assetId || preview.impact_digest !== impactDigest
      || !validUntil(preview.expires_at)) conflict();
    const a = requireAsset(assetId, preview.version);
    const c = candidate(assetId, a.version, preview.action);
    const proof = verifyProof(assetId, a.version, preview.action, actor, c);
    if (digest({proof}) !== digest({proof: preview.proof})) conflict();
    const opId = randomUUID();
    const result = db.prepare("INSERT INTO intents (id,key_digest,data) VALUES (?,?,'{}')").run(opId, keyDigest);
    const op: Intent = {
      preview, actor, audit_id: auditId, stage: "protect", writer_generation: Number(result.lastInsertRowid),
      receipt: { operation_id: opId, asset_id: assetId, status: "pending" }
    };
    persistIntent(op);
    writeAsset({...a, pending_operation_id: opId});
    return op.receipt;
  }).immediate();
}

// The stamp commits to both phases separately. A new sender can never be
// admitted on another process's ACK or on its own previous process epoch.
function stamp(op: Intent) {
  return digest([op.receipt.operation_id, op.writer_generation, op.stage, op.preview, op.receipt.revision]);
}
function haveAcks(op: Intent) {
  const now = Date.now();
  const rows = database().prepare(`
    SELECT a.stamp FROM senders s LEFT JOIN acknowledgements a ON s.epoch=a.epoch AND a.op=?
    WHERE s.expires>? AND s.expires<=?
  `).all(op.receipt.operation_id, now, now + LEASE_MS) as { stamp: string | null }[];
  return rows.length > 0 && rows.every(row => row.stamp === stamp(op));
}
function pendingIntents(): Intent[] {
  return database().prepare("SELECT data FROM intents WHERE terminal=0").all().map(r => read<Intent>(r)!);
}
function end(op: Intent, a: StoredAsset, status: Receipt["status"]) {
  op.receipt.status = status;
  database().prepare("INSERT OR REPLACE INTO audit_queue VALUES (?,?)").run(op.audit_id, status === "aborted" ? "failed" : "committed");
  op.stage = "done";
  delete a.pending_operation_id;
  writeAsset(a);
  persistIntent(op);
}

function step(opId: string, actor: string, impactDigest?: string) {
  return database().transaction(() => {
    const op = lookupIntent(opId, actor);
    if (op.stage === "done") return op;
    const a = lookup(op.preview.asset_id);
    if (!a || a.pending_operation_id !== opId) conflict();
    const p = op.preview;
    const action = p.action;
    if (op.stage === "protect") {
      if (!validUntil(p.expires_at) || a.version !== p.version ||
        (impactDigest !== undefined && p.impact_digest !== impactDigest)) {
        end(op, a, "aborted");
        return op;
      }
      // Background recovery must never promote an uncommitted intent.
      if (impactDigest === undefined || !haveAcks(op)) return op;
      const c = action === "rollback" ? a.previous : a.draft;
      try {
        if (!c || digest({proof: verifyProof(a.asset_id, a.version, action, actor, c)}) !== digest({proof: p.proof})) conflict();
      } catch {
        end(op, a, "aborted");
        return op;
      }
      delete a.quarantined;
      a.epoch++;
      a.version++;
      a.previous = a.active?.contract ?? a.previous;
      a.active = p.proof ? {
        asset_id: a.asset_id, contract_digest: p.proof.contract_digest,
        grant_epoch: a.epoch, revision: String(a.epoch), contract: c
      } : null;
      op.receipt.revision = String(a.epoch);
      op.stage = "activate";
      writeAsset(a);
      persistIntent(op);
      database().prepare("DELETE FROM proofs WHERE asset_id=?").run(a.asset_id);
    } else if (haveAcks(op) || (a.active && (a.quarantined || !current(a.active)))) {
      if (a.active && (a.quarantined || !current(a.active))) {
        a.active = null;
        end(op, a, "aborted");
      } else {
        if (action === "delete") a.deleted = true;
        end(op, a, a.deleted ? "deleted" : a.active ? "active" : "disabled");
      }
    }
    return op;
  }).immediate();
}

export async function advanceCommit(
  id: string, actor: string, recheckAndApply: (apply: (impactDigest: string) => void) => Promise<void>
): Promise<{ receipt: Receipt; auditId: number }> {
  const deadline = performance.now() + 1_500;
  let op = lookupIntent(id, actor);
  while (op.stage !== "done" && performance.now() < deadline) {
    if (sender) heartbeat();
    if (op.stage === "protect" && !haveAcks(op)) {
      await new Promise(resolve => setTimeout(resolve, 40));
      op = lookupIntent(id, actor);
      continue;
    }
    if (op.stage === "protect") await recheckAndApply(impact => { op = step(id, actor, impact); });
    else op = step(id, actor);
    if (op.receipt.status === "pending") await new Promise(resolve => setTimeout(resolve, 40));
  }
  return { receipt: op.receipt, auditId: op.audit_id };
}

export function pendingAudit() {
  return database().prepare("SELECT id,status FROM audit_queue ORDER BY id LIMIT 100").all() as {id:number;status:"failed"|"committed"}[];
}
export function confirmAudit(id: number) {
  database().prepare("DELETE FROM audit_queue WHERE id=?").run(id);
}
export async function reconcilePending() {
  if (!pendingIntents().length) return [];
  await refreshTargets();
  return pendingIntents().map(row => step(row.receipt.operation_id, row.actor))
    .filter(row => row.stage === "done").map(row => ({receipt: row.receipt, auditId: row.audit_id}));
}

// An expired or stopped sender is incapable of answering, even after an
// event-loop pause. It must reconcile every durable fence before rejoining.
const watched = new Set<{asset: ActiveAsset; cancel: () => void}>();
let sender: {epoch: string; refs: number; timer: NodeJS.Timeout; validUntil: number} | undefined;
function cancelUnusable(force = false) {
  for (const item of watched) {
    if (force || !isActiveAsset(item.asset)) {
      watched.delete(item);
      try { item.cancel(); } catch { /* current authority still denies every subsequent write */ }
    }
  }
}
function heartbeat() {
  const s = sender;
  if (!s) return;
  try {
    if (s.validUntil <= Date.now()) cancelUnusable(true);
    else cancelUnusable();
    const db = database();
    db.transaction(() => {
      const now = Date.now();
      db.prepare("DELETE FROM senders WHERE expires<=? OR expires>?").run(now, now + LEASE_MS);
      db.prepare("INSERT OR REPLACE INTO senders VALUES (?,?)").run(s.epoch, now + LEASE_MS);
      for (const op of pendingIntents()) {
        const item = lookup(op.receipt.asset_id);
        if (!item || item.pending_operation_id !== op.receipt.operation_id) continue;
        const impaired = [...watched].some(w => w.asset.asset_id === item.asset_id);
        if (impaired) continue;
        if (op.stage === "activate" && item.active && (item.quarantined || !current(item.active))) {
          // Split proxy may have been idle since the preceding phase.
          void refreshTargets().catch(() => {});
          continue;
        }
        db.prepare("INSERT OR REPLACE INTO acknowledgements VALUES (?,?,?)").run(s.epoch, op.receipt.operation_id, stamp(op));
      }
      s.validUntil = now + LEASE_MS;
    }).immediate();
  } catch {
    s.validUntil = 0;
    cancelUnusable(true);
  }
}
export async function startApiSourceRuntime(): Promise<() => void> {
  const opened = await prepareApiSourceStore();
  if (!apiSourcesEnabled()) {
    if (opened) {
      const db = database();
      db.transaction(() => {
        for (const a of allAssets()) {
          if (!a.active && !a.pending_operation_id) continue;
          a.active = null;
          a.epoch++;
          a.version++;
          if (a.pending_operation_id) {
            const op = read<Intent>(db.prepare("SELECT data FROM intents WHERE id=?").get(a.pending_operation_id));
            if (op) end(op, a, "aborted");
          }
          writeAsset(a);
        }
        db.exec("DELETE FROM proofs; DELETE FROM previews;");
      }).immediate();
    }
    return () => {};
  }
  await refreshApiSourceAuthority();
  if (!sender) {
    sender = {epoch: randomUUID(), refs: 0, timer: setInterval(heartbeat, 150).unref(), validUntil: 0};
    heartbeat();
  }
  const s = sender;
  s.refs++;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--s.refs) return;
    clearInterval(s.timer);
    sender = undefined;
    cancelUnusable(true);
    try { database().prepare("DELETE FROM senders WHERE epoch=?").run(s.epoch); }
    catch { /* expiry will retire the old epoch */ }
  };
}

export function listActiveAssets(): ActiveAsset[] {
  if (!apiSourcesEnabled()) return [];
  try {
    return allAssets().flatMap(a => a.active && !a.quarantined && !a.pending_operation_id && current(a.active) ? [a.active] : []);
  } catch { return []; }
}
export function isActiveAsset(asset: ActiveAsset) {
  if (!apiSourcesEnabled() || !sender || sender.validUntil <= Date.now() || sender.validUntil > Date.now() + LEASE_MS) return false;
  try {
    const a = lookup(asset.asset_id);
    return !!a?.active && !a.deleted && !a.quarantined && !a.pending_operation_id && a.active.revision === asset.revision &&
      a.active.grant_epoch === asset.grant_epoch && a.active.contract_digest === asset.contract_digest &&
      current(asset) && database().prepare("SELECT 1 FROM senders WHERE epoch=? AND expires>?").get(sender.epoch, Date.now()) !== undefined;
  } catch { return false; }
}
export function watchActiveAsset(asset: ActiveAsset, cancel: () => void): () => void {
  const item = {asset, cancel};
  if (!isActiveAsset(asset)) cancel();
  else watched.add(item);
  return () => { watched.delete(item); };
}
