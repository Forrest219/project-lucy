import { randomUUID } from "node:crypto";
import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { resolveProjectRoot } from "../project.js";

export type PortalAccount = {
  id: string;
  account_uid: string;
  display_name: string;
  password_hash?: string;
  enabled: boolean;
  session_version: number;
  created_at: string;
  oidc_issuer?: string;
  oidc_sub?: string;
  oidc_email?: string;
};

export type PortalBinding = {
  binding_id: string;
  account_uid: string;
  bound_agent_id: string;
  agent_instance_id: string;
  started_at: string;
  ended_at: string | null;
  status: "active" | "closing" | "closed";
  token_set_version: number;
};

export type PortalTokenOwnership = {
  token_id: string;
  token_hash: string;
  account_uid: string;
  binding_id: string;
  agent_id: string;
  agent_instance_id: string;
  label: string;
  created_at: string;
  revoked_at: string | null;
};

export type PortalEvent = {
  event_id: string;
  operation_id: string;
  kind: string;
  ts: string;
  result: string;
  actor_id: string;
  actor_kind: "member" | "owner";
  target_agent_id: string | null;
  binding_id: string | null;
  token_id: string | null;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS portal_accounts (
  id TEXT PRIMARY KEY,
  account_uid TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  oidc_issuer TEXT,
  oidc_sub TEXT,
  oidc_email TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_accounts_oidc
  ON portal_accounts(oidc_issuer, oidc_sub)
  WHERE oidc_issuer IS NOT NULL AND oidc_sub IS NOT NULL;
CREATE TABLE IF NOT EXISTS portal_agent_instances (
  agent_id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_bindings (
  binding_id TEXT PRIMARY KEY,
  account_uid TEXT NOT NULL,
  bound_agent_id TEXT NOT NULL,
  agent_instance_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'closing', 'closed')),
  token_set_version INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_bindings_active_account
  ON portal_bindings(account_uid) WHERE status IN ('active', 'closing');
CREATE UNIQUE INDEX IF NOT EXISTS portal_bindings_active_agent
  ON portal_bindings(bound_agent_id) WHERE status IN ('active', 'closing');
CREATE TABLE IF NOT EXISTS portal_token_ownership (
  token_id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  account_uid TEXT NOT NULL,
  binding_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  agent_instance_id TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS portal_events (
  event_id TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ts TEXT NOT NULL,
  result TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  target_agent_id TEXT,
  binding_id TEXT,
  token_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_events_dedupe
  ON portal_events(operation_id, kind, IFNULL(token_id, ''), IFNULL(binding_id, ''));
`;

let db: Database.Database | null = null;
let dbPath: string | null = null;
let reader: Database.Database | null = null;
let readerPath: string | null = null;
let writeChain: Promise<unknown> = Promise.resolve();

function closeHandle(handle: Database.Database | null): void {
  if (!handle) return;
  try {
    handle.close();
  } catch {
    // best effort
  }
}

export function resetPortalStoreForTests(): void {
  closeHandle(db);
  closeHandle(reader);
  db = null;
  dbPath = null;
  reader = null;
  readerPath = null;
}

async function resolveStorePath(): Promise<string> {
  const override = process.env.LUCY_PORTAL_STORE_PATH?.trim();
  if (override) return path.resolve(override);
  const root = await resolveProjectRoot();
  return path.join(root, ".lucy-access", "access.sqlite");
}

export function isPortalStoreMissingError(error: unknown): boolean {
  return error instanceof Error && error.message === "PORTAL_STORE_UNAVAILABLE";
}

export async function openPortalStore(): Promise<Database.Database> {
  const nextPath = await resolveStorePath();
  if (db && dbPath === nextPath) return db;
  if (db) {
    db.close();
    db = null;
  }
  const override = process.env.LUCY_PORTAL_STORE_PATH?.trim();
  if (!override) {
    try {
      await access(nextPath);
    } catch {
      throw new Error("PORTAL_STORE_UNAVAILABLE");
    }
  }
  await mkdir(path.dirname(nextPath), { recursive: true });
  const opened = new Database(nextPath);
  opened.pragma("busy_timeout = 5000");
  opened.pragma("foreign_keys = ON");
  opened.exec(SCHEMA);
  db = opened;
  dbPath = nextPath;
  return opened;
}

async function openPortalReader(): Promise<Database.Database | null> {
  const nextPath = await resolveStorePath();
  if (reader && readerPath === nextPath) return reader;
  closeHandle(reader);
  reader = null;
  readerPath = null;
  try {
    await access(nextPath);
  } catch {
    return null;
  }
  try {
    const opened = new Database(nextPath, { readonly: true, fileMustExist: true });
    opened.pragma("query_only = ON");
    opened.pragma("busy_timeout = 5000");
    reader = opened;
    readerPath = nextPath;
    return opened;
  } catch {
    return null;
  }
}

export async function withPortalWriteLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function accountFromRow(row: Record<string, unknown>): PortalAccount {
  return {
    id: String(row.id),
    account_uid: String(row.account_uid),
    display_name: String(row.display_name),
    ...(typeof row.password_hash === "string" && row.password_hash ? { password_hash: row.password_hash } : {}),
    enabled: Number(row.enabled) === 1,
    session_version: Number(row.session_version),
    created_at: String(row.created_at),
    ...(typeof row.oidc_issuer === "string" && row.oidc_issuer ? { oidc_issuer: row.oidc_issuer } : {}),
    ...(typeof row.oidc_sub === "string" && row.oidc_sub ? { oidc_sub: row.oidc_sub } : {}),
    ...(typeof row.oidc_email === "string" && row.oidc_email ? { oidc_email: row.oidc_email } : {})
  };
}

function bindingFromRow(row: Record<string, unknown>): PortalBinding {
  return {
    binding_id: String(row.binding_id),
    account_uid: String(row.account_uid),
    bound_agent_id: String(row.bound_agent_id),
    agent_instance_id: String(row.agent_instance_id),
    started_at: String(row.started_at),
    ended_at: row.ended_at ? String(row.ended_at) : null,
    status: row.status as PortalBinding["status"],
    token_set_version: Number(row.token_set_version)
  };
}

export async function listPortalAccounts(): Promise<PortalAccount[]> {
  const store = await openPortalStore();
  return (store.prepare("SELECT * FROM portal_accounts ORDER BY id").all() as Record<string, unknown>[]).map(accountFromRow);
}

export async function findPortalAccountById(id: string): Promise<PortalAccount | undefined> {
  const store = await openPortalStore();
  const row = store.prepare("SELECT * FROM portal_accounts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? accountFromRow(row) : undefined;
}

export async function findPortalAccountByUid(uid: string): Promise<PortalAccount | undefined> {
  const store = await openPortalStore();
  const row = store.prepare("SELECT * FROM portal_accounts WHERE account_uid = ?").get(uid) as Record<string, unknown> | undefined;
  return row ? accountFromRow(row) : undefined;
}

export async function findPortalAccountByOidc(issuer: string, sub: string): Promise<PortalAccount | undefined> {
  const store = await openPortalStore();
  const row = store
    .prepare("SELECT * FROM portal_accounts WHERE oidc_issuer = ? AND oidc_sub = ?")
    .get(issuer, sub) as Record<string, unknown> | undefined;
  return row ? accountFromRow(row) : undefined;
}

export async function insertPortalAccount(account: PortalAccount): Promise<void> {
  const store = await openPortalStore();
  store
    .prepare(
      `INSERT INTO portal_accounts
        (id, account_uid, display_name, password_hash, enabled, session_version, created_at, oidc_issuer, oidc_sub, oidc_email)
       VALUES (@id, @account_uid, @display_name, @password_hash, @enabled, @session_version, @created_at, @oidc_issuer, @oidc_sub, @oidc_email)`
    )
    .run({
      id: account.id,
      account_uid: account.account_uid,
      display_name: account.display_name,
      password_hash: account.password_hash ?? null,
      enabled: account.enabled ? 1 : 0,
      session_version: account.session_version,
      created_at: account.created_at,
      oidc_issuer: account.oidc_issuer ?? null,
      oidc_sub: account.oidc_sub ?? null,
      oidc_email: account.oidc_email ?? null
    });
}

export async function updatePortalAccount(
  id: string,
  patch: Partial<Pick<PortalAccount, "display_name" | "password_hash" | "enabled" | "session_version" | "oidc_issuer" | "oidc_sub" | "oidc_email">>
): Promise<PortalAccount | undefined> {
  const current = await findPortalAccountById(id);
  if (!current) return undefined;
  const next: PortalAccount = { ...current, ...patch };
  const store = await openPortalStore();
  store
    .prepare(
      `UPDATE portal_accounts
       SET display_name = @display_name, password_hash = @password_hash, enabled = @enabled,
           session_version = @session_version, oidc_issuer = @oidc_issuer, oidc_sub = @oidc_sub, oidc_email = @oidc_email
       WHERE id = @id`
    )
    .run({
      id,
      display_name: next.display_name,
      password_hash: next.password_hash ?? null,
      enabled: next.enabled ? 1 : 0,
      session_version: next.session_version,
      oidc_issuer: next.oidc_issuer ?? null,
      oidc_sub: next.oidc_sub ?? null,
      oidc_email: next.oidc_email ?? null
    });
  return next;
}

export async function deletePortalAccount(id: string): Promise<void> {
  const store = await openPortalStore();
  store.prepare("DELETE FROM portal_accounts WHERE id = ?").run(id);
}

export async function ensureAgentInstance(agentId: string): Promise<string> {
  const store = await openPortalStore();
  const existing = store.prepare("SELECT instance_id FROM portal_agent_instances WHERE agent_id = ?").get(agentId) as
    | { instance_id: string }
    | undefined;
  if (existing) return existing.instance_id;
  const instanceId = randomUUID();
  store.prepare("INSERT INTO portal_agent_instances (agent_id, instance_id) VALUES (?, ?)").run(agentId, instanceId);
  return instanceId;
}

export async function rotateAgentInstance(agentId: string): Promise<string> {
  const store = await openPortalStore();
  const instanceId = randomUUID();
  store
    .prepare(
      `INSERT INTO portal_agent_instances (agent_id, instance_id) VALUES (?, ?)
       ON CONFLICT(agent_id) DO UPDATE SET instance_id = excluded.instance_id`
    )
    .run(agentId, instanceId);
  return instanceId;
}

export async function getActiveBindingByAccountUid(accountUid: string): Promise<PortalBinding | undefined> {
  const store = await openPortalStore();
  const row = store
    .prepare("SELECT * FROM portal_bindings WHERE account_uid = ? AND status IN ('active', 'closing')")
    .get(accountUid) as Record<string, unknown> | undefined;
  return row ? bindingFromRow(row) : undefined;
}

export async function getActiveBindingByAgentId(agentId: string): Promise<PortalBinding | undefined> {
  const store = await openPortalStore();
  const row = store
    .prepare("SELECT * FROM portal_bindings WHERE bound_agent_id = ? AND status IN ('active', 'closing')")
    .get(agentId) as Record<string, unknown> | undefined;
  return row ? bindingFromRow(row) : undefined;
}

export async function listActiveBindings(): Promise<PortalBinding[]> {
  const store = await openPortalStore();
  return (
    store.prepare("SELECT * FROM portal_bindings WHERE status IN ('active', 'closing')").all() as Record<string, unknown>[]
  ).map(bindingFromRow);
}

export async function getBinding(bindingId: string): Promise<PortalBinding | undefined> {
  const store = await openPortalStore();
  const row = store.prepare("SELECT * FROM portal_bindings WHERE binding_id = ?").get(bindingId) as
    | Record<string, unknown>
    | undefined;
  return row ? bindingFromRow(row) : undefined;
}

export async function insertBinding(binding: PortalBinding): Promise<void> {
  const store = await openPortalStore();
  store
    .prepare(
      `INSERT INTO portal_bindings
        (binding_id, account_uid, bound_agent_id, agent_instance_id, started_at, ended_at, status, token_set_version)
       VALUES (@binding_id, @account_uid, @bound_agent_id, @agent_instance_id, @started_at, @ended_at, @status, @token_set_version)`
    )
    .run(binding);
}

export async function updateBinding(
  bindingId: string,
  patch: Partial<Pick<PortalBinding, "status" | "ended_at" | "token_set_version">>
): Promise<void> {
  const current = await getBinding(bindingId);
  if (!current) return;
  const store = await openPortalStore();
  store
    .prepare(
      `UPDATE portal_bindings SET status = @status, ended_at = @ended_at, token_set_version = @token_set_version WHERE binding_id = @binding_id`
    )
    .run({
      binding_id: bindingId,
      status: patch.status ?? current.status,
      ended_at: patch.ended_at === undefined ? current.ended_at : patch.ended_at,
      token_set_version: patch.token_set_version ?? current.token_set_version
    });
}

export async function bumpTokenSetVersion(bindingId: string): Promise<number> {
  const current = await getBinding(bindingId);
  if (!current) return 0;
  const next = current.token_set_version + 1;
  await updateBinding(bindingId, { token_set_version: next });
  return next;
}

export async function insertOwnership(row: PortalTokenOwnership): Promise<void> {
  const store = await openPortalStore();
  store
    .prepare(
      `INSERT INTO portal_token_ownership
        (token_id, token_hash, account_uid, binding_id, agent_id, agent_instance_id, label, created_at, revoked_at)
       VALUES (@token_id, @token_hash, @account_uid, @binding_id, @agent_id, @agent_instance_id, @label, @created_at, @revoked_at)`
    )
    .run(row);
}

export async function findOwnershipByTokenId(tokenId: string): Promise<PortalTokenOwnership | undefined> {
  const store = await openPortalStore();
  const row = store.prepare("SELECT * FROM portal_token_ownership WHERE token_id = ?").get(tokenId) as
    | Record<string, unknown>
    | undefined;
  return row ? ownershipFromRow(row) : undefined;
}

export async function findOwnershipByHash(tokenHash: string): Promise<PortalTokenOwnership | undefined> {
  const store = await openPortalStore();
  const row = store.prepare("SELECT * FROM portal_token_ownership WHERE token_hash = ?").get(tokenHash) as
    | Record<string, unknown>
    | undefined;
  return row ? ownershipFromRow(row) : undefined;
}

export async function listOwnershipByBinding(bindingId: string): Promise<PortalTokenOwnership[]> {
  const store = await openPortalStore();
  return (
    store.prepare("SELECT * FROM portal_token_ownership WHERE binding_id = ? ORDER BY created_at DESC").all(bindingId) as Record<
      string,
      unknown
    >[]
  ).map(ownershipFromRow);
}

export async function markOwnershipRevoked(tokenId: string, revokedAt: string): Promise<void> {
  const store = await openPortalStore();
  store.prepare("UPDATE portal_token_ownership SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL").run(revokedAt, tokenId);
}

function ownershipFromRow(row: Record<string, unknown>): PortalTokenOwnership {
  return {
    token_id: String(row.token_id),
    token_hash: String(row.token_hash),
    account_uid: String(row.account_uid),
    binding_id: String(row.binding_id),
    agent_id: String(row.agent_id),
    agent_instance_id: String(row.agent_instance_id),
    label: String(row.label),
    created_at: String(row.created_at),
    revoked_at: row.revoked_at ? String(row.revoked_at) : null
  };
}

export async function recordPortalEvent(event: Omit<PortalEvent, "event_id"> & { event_id?: string }): Promise<void> {
  const store = await openPortalStore();
  try {
    store
      .prepare(
        `INSERT INTO portal_events
          (event_id, operation_id, kind, ts, result, actor_id, actor_kind, target_agent_id, binding_id, token_id)
         VALUES (@event_id, @operation_id, @kind, @ts, @result, @actor_id, @actor_kind, @target_agent_id, @binding_id, @token_id)`
      )
      .run({
        event_id: event.event_id ?? randomUUID(),
        operation_id: event.operation_id,
        kind: event.kind,
        ts: event.ts,
        result: event.result,
        actor_id: event.actor_id,
        actor_kind: event.actor_kind,
        target_agent_id: event.target_agent_id,
        binding_id: event.binding_id,
        token_id: event.token_id
      });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("UNIQUE")) throw error;
  }
}

export async function listPortalEvents(): Promise<PortalEvent[]> {
  const store = await openPortalStore();
  return store.prepare("SELECT * FROM portal_events ORDER BY ts DESC").all() as PortalEvent[];
}

const tokenIdByHash = new Map<string, { tokenId: string; expiresAt: number }>();

export function rememberTokenId(tokenHash: string, tokenId: string): void {
  tokenIdByHash.set(tokenHash, { tokenId, expiresAt: Date.now() + 30_000 });
}

export async function lookupTokenIdByHash(tokenHash: string): Promise<string | undefined> {
  const cached = tokenIdByHash.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) return cached.tokenId;
  try {
    const store = await openPortalReader();
    if (!store) return undefined;
    const table = store
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'portal_token_ownership'")
      .get() as { ok: number } | undefined;
    if (!table) return undefined;
    const row = store.prepare("SELECT token_id FROM portal_token_ownership WHERE token_hash = ?").get(tokenHash) as
      | { token_id: string }
      | undefined;
    if (!row?.token_id) return undefined;
    rememberTokenId(tokenHash, row.token_id);
    return row.token_id;
  } catch {
    return undefined;
  }
}

const TOKEN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPortalTokenId(value: string): boolean {
  return TOKEN_ID_RE.test(value);
}
