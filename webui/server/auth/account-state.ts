import { createHash, randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import {
  findAdmin,
  findAdminByUid,
  loadAdminsConfig,
  saveAdminsConfig,
  withAdminsWrite,
  type WebuiAdminRecord
} from "./admins-store.js";
import {
  newSessionJti,
  parseSessionClaims,
  readSessionClaims,
  readSessionCookiePair,
  sealSession,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  SessionKeyError,
  type SessionClaims
} from "./session.js";
import { getSecurityStore } from "../security/instance.js";
import { hashSessionJti, type SecurityStore } from "../security/store.js";
import type { SecurityFailure } from "../security/types.js";
import { dailySqlite, dailyWriterEnabled, isDailyWriteUnavailable } from "../runtime/daily-writer.js";
import { securityWrite } from "../security/daily-write.js";

/**
 * Durable admin session + account state (Spec §3.2, §2 admin_account_state / admin_sessions).
 *
 * Every protected request consults the security store and a fresh read of admins.yaml;
 * the 5-second admins display cache is never used for a security decision.
 * Any store failure is `unavailable` (503), never "not logged in" and never "allowed".
 */

/** `lastSeenAt` is refreshed at most this often, so a busy session does not fsync on every request. */
const TOUCH_INTERVAL_MS = 60 * 1000;

export type AuthState =
  | { kind: "none" }
  | { kind: "unavailable" }
  /** Both session cookies were present but disagree / one is dead: fail-closed 401 + clear both. */
  | { kind: "conflict" }
  | { kind: "ok"; claims: SessionClaims; admin: WebuiAdminRecord };

async function openStore(): Promise<SecurityStore | null> {
  const store = await getSecurityStore();
  return store.ok ? store.value : null;
}

type ClaimsValidation =
  | { kind: "ok"; admin: WebuiAdminRecord }
  | { kind: "none" }
  | { kind: "unavailable" };

declare module "fastify" {
  interface FastifyRequest {
    /** Set by the online recovery gate only on otherwise read-only requests. */
    lucySessionWrite?: () => (() => void) | "frozen" | null;
  }
}

async function validateSessionClaims(
  claims: SessionClaims, store: SecurityStore, request: FastifyRequest
): Promise<ClaimsValidation> {
  const jtiHash = hashSessionJti(claims.jti);
  const validation = store.validateSession(jtiHash);
  if (!validation.ok) return { kind: "unavailable" };
  if (!validation.value.valid) return { kind: "none" };

  const session = validation.value.session;
  if (session.accountUid !== claims.uid || session.issuedEpoch !== claims.ep) return { kind: "none" };

  const now = Date.now();
  if (now - session.lastSeenAt >= SESSION_IDLE_MS) {
    // Idle expiry is final: revoke so a later clock change cannot revive the cookie.
    const leave = request.lucySessionWrite?.();
    if (leave === null || leave === "frozen") return { kind: "unavailable" };
    try {
      if (dailyWriterEnabled()) {
        const revoked = await dailySqlite(store.database, "auth-session", () => store.revokeSession(jtiHash))
          .catch((error) => {
            if (isDailyWriteUnavailable(error)) return null;
            throw error;
          });
        if (revoked === null) return { kind: "unavailable" };
        return revoked.ok ? { kind: "none" } : { kind: "unavailable" };
      }
      return store.revokeSession(jtiHash).ok ? { kind: "none" } : { kind: "unavailable" };
    }
    finally { leave?.(); }
  }

  let admin: WebuiAdminRecord | undefined;
  try {
    admin = findAdminByUid(await loadAdminsConfig({ fresh: true }), claims.uid);
  } catch {
    return { kind: "none" }; // corrupt/unreadable admins config: nobody is authenticated (fail closed)
  }
  if (!admin || !admin.enabled) return { kind: "none" };

  if (now - session.lastSeenAt >= TOUCH_INTERVAL_MS) {
    // A frozen read may use the existing valid session but cannot extend its
    // idle deadline. A later request will check expiry again before touching.
    const leave = request.lucySessionWrite?.();
    if (leave === null) return { kind: "unavailable" };
    if (leave !== "frozen") {
      try {
        if (dailyWriterEnabled()) {
          // A closed maintenance gate keeps the existing valid session but does not extend its idle deadline.
          const touched = await dailySqlite(store.database, "auth-session", () => store.touchSession(jtiHash))
            .catch((error) => {
              if (isDailyWriteUnavailable(error)) return null;
              throw error;
            });
          if (touched !== null && !touched.ok) return { kind: "unavailable" };
        } else if (!store.touchSession(jtiHash).ok) {
          return { kind: "unavailable" };
        }
      }
      finally { leave?.(); }
    }
  }
  return { kind: "ok", admin };
}

/**
 * Resolve the request cookie(s) to a live session and a currently enabled account.
 *
 * REQ-0262 SC-03 dual-cookie contract:
 * - only `console_admin_session` or only legacy `lucy_admin_session`: verify as usual;
 * - both present: BOTH must verify and point at the same durable session (uid/jti/ep);
 *   an invalid/expired/revoked cookie or a different principal is fail-closed (`conflict`).
 */
export async function authenticateSession(request: FastifyRequest): Promise<AuthState> {
  const pair = readSessionCookiePair(request);
  if (pair.canonical === undefined && pair.legacy === undefined) return { kind: "none" };

  if (pair.canonical !== undefined && pair.legacy !== undefined) {
    let canonicalClaims: SessionClaims | null;
    let legacyClaims: SessionClaims | null;
    try {
      [canonicalClaims, legacyClaims] = await Promise.all([
        parseSessionClaims(pair.canonical),
        parseSessionClaims(pair.legacy)
      ]);
    } catch (error) {
      if (error instanceof SessionKeyError) return { kind: "unavailable" };
      throw error;
    }
    if (
      !canonicalClaims ||
      !legacyClaims ||
      canonicalClaims.uid !== legacyClaims.uid ||
      canonicalClaims.jti !== legacyClaims.jti ||
      canonicalClaims.ep !== legacyClaims.ep
    ) {
      return { kind: "conflict" };
    }
    const store = await openStore();
    if (!store) return { kind: "unavailable" };
    const result = await validateSessionClaims(canonicalClaims, store, request);
    if (result.kind === "unavailable") return { kind: "unavailable" };
    if (result.kind === "none") return { kind: "conflict" };
    return { kind: "ok", claims: canonicalClaims, admin: result.admin };
  }

  let claims: SessionClaims | null;
  try {
    claims = await readSessionClaims(request);
  } catch (error) {
    if (error instanceof SessionKeyError) return { kind: "unavailable" };
    throw error;
  }
  if (!claims) return { kind: "none" };

  const store = await openStore();
  if (!store) return { kind: "unavailable" };
  const result = await validateSessionClaims(claims, store, request);
  if (result.kind === "unavailable") return { kind: "unavailable" };
  if (result.kind === "none") return { kind: "none" };
  return { kind: "ok", claims, admin: result.admin };
}

export type IssueOutcome =
  | { ok: true; token: string; exp: number }
  | { ok: false; status: 401 | 503 };

/** Local password is the only credential v2.0 can fingerprint. */
export type LocalPasswordCredential = {
  kind: "local_password";
  passwordHash: string;
};

export type IssueSessionInput = {
  credential?: LocalPasswordCredential;
  /**
   * Reserved for a future identity-provider logout hint.
   * The security store stays on schema v1, so this value is not persisted and is never sealed into the v2 cookie.
   */
  logoutHint?: string;
};

const credentialFingerprint = (passwordHash: string) =>
  createHash("sha256").update(passwordHash).digest("hex").slice(0, 32);

function localPasswordHash(admin: WebuiAdminRecord, input: IssueSessionInput): string | undefined {
  if (input.credential?.kind === "local_password") return input.credential.passwordHash;
  return admin.password_hash;
}

/** Persist a new session row (and the account row if needed), then sign the cookie that points at it. */
export async function issueSession(admin: WebuiAdminRecord, input: IssueSessionInput = {}): Promise<IssueOutcome> {
  const accountUid = admin.account_uid;
  if (!accountUid) return { ok: false, status: 503 };
  const store = await openStore();
  if (!store) return { ok: false, status: 503 };

  const passwordHash = localPasswordHash(admin, input);
  // logoutHint stays off the cookie and out of schema v1. v2.5 can persist it on admin_sessions.
  void input.logoutHint;
  const account = await securityWrite(store, "security-account", () => store.upsertAccount({
    accountUid,
    displayId: admin.id,
    ...(passwordHash ? { credentialFingerprint: credentialFingerprint(passwordHash) } : {})
  }));
  if (!account.ok) return refusal(account);

  const jti = newSessionJti();
  const jtiHash = hashSessionJti(jti);
  const absoluteExpiry = Date.now() + SESSION_ABSOLUTE_MS;
  const created = await securityWrite(store, "auth-session", () =>
    store.createSession({ jtiHash, accountUid, absoluteExpiry }));
  if (!created.ok) return refusal(created);

  try {
    const exp = Math.floor(absoluteExpiry / 1000);
    const token = await sealSession({
      v: 2,
      jti,
      uid: accountUid,
      ep: created.value.issuedEpoch,
      iat: Math.floor(Date.now() / 1000),
      exp
    });
    return { ok: true, token, exp };
  } catch (error) {
    await securityWrite(store, "auth-session", () => store.revokeSession(jtiHash)).catch(() => undefined);
    if (error instanceof SessionKeyError) return { ok: false, status: 503 };
    throw error;
  }
}

/**
 * Revokes a session that was issued but never delivered to a browser.
 *
 * Spec §6.2: when the durable login event cannot be written, the session that
 * was already persisted must not survive in the ledger.
 */
export async function revokeUndeliveredSession(token: string): Promise<boolean> {
  let claims: SessionClaims | null;
  try {
    claims = await parseSessionClaims(token);
  } catch {
    return false;
  }
  if (!claims) return false;
  const store = await openStore();
  if (!store) return false;
  return (await securityWrite(store, "auth-session", () => store.revokeSession(hashSessionJti(claims.jti)))).ok;
}

/** A tombstoned/disabled account is a refused login (401); everything else is store unavailability. */
function refusal(result: SecurityFailure): { ok: false; status: 401 | 503 } {
  return { ok: false, status: result.code === "SECURITY_CONFLICT" ? 401 : 503 };
}

export type LogoutOutcome = "revoked" | "none" | "unavailable";

/**
 * Durably revoke every verifiable session presented by the request (canonical
 * and/or legacy cookie). The caller may only clear cookies after `revoked`/`none`.
 */
export async function revokeRequestSession(request: FastifyRequest): Promise<LogoutOutcome> {
  const pair = readSessionCookiePair(request);
  const tokens = [pair.canonical, pair.legacy].filter((token): token is string => Boolean(token));
  // Note: an empty cookie value carries no verifiable jti; clearSessionCookie still
  // expires both names after logout.
  if (tokens.length === 0) return "none";

  const claimsList: SessionClaims[] = [];
  for (const token of tokens) {
    let claims: SessionClaims | null;
    try {
      claims = await parseSessionClaims(token);
    } catch (error) {
      if (error instanceof SessionKeyError) return "none"; // no session can have been verified under an unusable key
      throw error;
    }
    if (claims) claimsList.push(claims);
  }
  if (claimsList.length === 0) return "none";

  const store = await openStore();
  if (!store) return "unavailable";
  const seen = new Set<string>();
  let revokedAny = false;
  for (const claims of claimsList) {
    const jtiHash = hashSessionJti(claims.jti);
    if (seen.has(jtiHash)) continue;
    seen.add(jtiHash);
    if (!(await securityWrite(store, "auth-session", () => store.revokeSession(jtiHash))).ok) return "unavailable";
    revokedAny = true;
  }
  return revokedAny ? "revoked" : "none";
}

// ---- account lifecycle: narrow first, then write config -------------------

export type NarrowKind = "revoke_sessions" | "disable" | "tombstone";

/**
 * Called BEFORE admins.yaml is written (Spec §3.2): raises the epoch / disables / tombstones the
 * account so old sessions are dead even if the later config write fails.
 * Returns false when the store cannot record it; the caller must refuse the change (503).
 */
export async function narrowAccount(admin: WebuiAdminRecord, kind: NarrowKind): Promise<boolean> {
  const accountUid = admin.account_uid;
  if (!accountUid) return true; // never logged in → no session can exist for it
  const store = await openStore();
  if (!store) return false;
  if (!(await securityWrite(store, "security-account", () =>
    store.upsertAccount({ accountUid, displayId: admin.id }))).ok) return false;
  if (kind === "disable") {
    return (await securityWrite(store, "security-account", () => store.setAccountStatus(accountUid, "disabled"))).ok;
  }
  if (kind === "tombstone") {
    return (await securityWrite(store, "security-account", () => store.tombstoneAccount(accountUid))).ok;
  }
  return (await securityWrite(store, "security-account", () => store.bumpSessionEpoch(accountUid))).ok;
}

/** Called AFTER the config write that enables an account; enabling never revives old sessions. */
export async function enableAccount(admin: WebuiAdminRecord): Promise<boolean> {
  const accountUid = admin.account_uid;
  if (!accountUid) return true;
  const store = await openStore();
  if (!store) return false;
  if (!(await securityWrite(store, "security-account", () =>
    store.upsertAccount({ accountUid, displayId: admin.id }))).ok) return false;
  return (await securityWrite(store, "security-account", () => store.setAccountStatus(accountUid, "enabled"))).ok;
}

// ---- legacy uid migration -------------------------------------------------

/**
 * Controlled, audited migration: give a legacy account its immutable `account_uid` (once).
 * Shares the admins.yaml write queue so a login cannot overwrite a contact email.
 */
export function ensureAccountUid(adminId: string): Promise<WebuiAdminRecord | null> {
  return withAdminsWrite(async () => {
    const config = await loadAdminsConfig({ fresh: true });
    const found = findAdmin(config, adminId);
    if (!found || found.account_uid) return found ?? null;
    const migrated: WebuiAdminRecord = { ...found, account_uid: randomUUID() };
    await saveAdminsConfig(
      { ...config, admins: config.admins.map((a) => (a.id === adminId ? migrated : a)) },
      {
        changeType: "admin_uid_migrate",
        actor: "system",
        targetId: adminId,
        oldSummary: { id: adminId, hasAccountUid: false },
        newSummary: { id: adminId, hasAccountUid: true }
      }
    );
    return migrated;
  });
}
