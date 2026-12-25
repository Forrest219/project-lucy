import { TokenExpiryPolicyError, resolveIssuedTokenExpiry } from "../admin/token-expiry-policy.js";

export const PORTAL_MAX_ACTIVE_TOKENS = 5;
export const PORTAL_DEFAULT_EXPIRES_IN = "30d";
export const PORTAL_MAX_TTL_DAYS = 90;

function utcDayEndMs(nowMs: number, plusDays: number): number {
  const now = new Date(nowMs);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + plusDays, 23, 59, 59, 999);
}

export function portalMaxExpiryIso(nowMs = Date.now()): string {
  return new Date(utcDayEndMs(nowMs, PORTAL_MAX_TTL_DAYS)).toISOString();
}

export function resolvePortalIssuedExpiry(
  expiresAt: unknown,
  expiresIn: unknown,
  nowMs = Date.now()
): string {
  const hasAt = typeof expiresAt === "string" ? expiresAt.trim().length > 0 : expiresAt != null && expiresAt !== "";
  const hasIn = typeof expiresIn === "string" ? expiresIn.trim().length > 0 : expiresIn != null && expiresIn !== "";
  const resolved = resolveIssuedTokenExpiry(
    expiresAt,
    hasAt || hasIn ? expiresIn : PORTAL_DEFAULT_EXPIRES_IN,
    nowMs
  );
  const max = utcDayEndMs(nowMs, PORTAL_MAX_TTL_DAYS);
  const ts = Date.parse(resolved);
  if (!Number.isFinite(ts) || ts <= nowMs) {
    throw new TokenExpiryPolicyError("EXPIRES_AT_INVALID", "expires_at must be in the future");
  }
  if (ts > max) {
    throw new TokenExpiryPolicyError("EXPIRES_AT_TOO_FAR", "门户凭证有效期不得超过第 90 个 UTC 日末");
  }
  if (typeof expiresIn === "string" && expiresIn.trim() && expiresIn.trim() !== "30d" && expiresIn.trim() !== "90d") {
    throw new TokenExpiryPolicyError("EXPIRES_IN_INVALID", "门户凭证仅支持 30d 或 90d");
  }
  return resolved;
}

export function assertPortalRenewal(currentExpiresAt: string | null | undefined, nextExpiresAt: string, nowMs = Date.now()): void {
  if (!currentExpiresAt) {
    throw Object.assign(new Error("永久凭证不可续期"), { status: 409, code: "TOKEN_PERMANENT" });
  }
  const current = Date.parse(currentExpiresAt);
  const next = Date.parse(nextExpiresAt);
  if (!Number.isFinite(current) || current <= nowMs) {
    throw Object.assign(new Error("已过期凭证不可续期"), { status: 409, code: "TOKEN_EXPIRED" });
  }
  if (!Number.isFinite(next) || next <= current) {
    throw Object.assign(new Error("续期必须严格延长有效期"), { status: 400, code: "EXPIRES_AT_NOT_EXTENDED" });
  }
  if (next > utcDayEndMs(nowMs, PORTAL_MAX_TTL_DAYS)) {
    throw Object.assign(new Error("续期不得超过第 90 个 UTC 日末"), { status: 400, code: "EXPIRES_AT_TOO_FAR" });
  }
}
