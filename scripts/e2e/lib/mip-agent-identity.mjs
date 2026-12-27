/**
 * REQ-0331 P1-B — MIP Agent formal identity binding.
 *
 * The five positive business question-bank cases (QB-BIZ-01, QB-FOLLOW-01/02/03,
 * QB-JOIN-01) are single-identity allow cases that originally used
 * COMPAT_TOKEN_READONLY. They run on the independent least-privilege business
 * identity (COMPAT_TOKEN_BUSINESS / uat_compat_business_mysql). Every other
 * case keeps its original allow identity selection; deny/restricted controls
 * are untouched, and the read-only role stays uat_compat_readonly_mysql.
 * Missing/empty/duplicated credentials fail closed (no token).
 */
import { resolveTokenRef } from "./mcp-compatibility-client.mjs";

export const BUSINESS_ROLE = "uat_compat_business_mysql";
export const READONLY_ROLE = "uat_compat_readonly_mysql";
const BUSINESS_TOKEN_REF = "env:COMPAT_TOKEN_BUSINESS";
const READONLY_TOKEN_REF = "env:COMPAT_TOKEN_READONLY";
const BUSINESS_CASE_IDS = new Set([
  "QB-BIZ-01",
  "QB-FOLLOW-01",
  "QB-FOLLOW-02",
  "QB-FOLLOW-03",
  "QB-JOIN-01"
]);
const ROLE_ALIASES = new Map([
  ["demo_readonly", READONLY_ROLE],
  ["uat_compat_readonly_mysql", READONLY_ROLE],
  ["uat_compat_business_mysql", BUSINESS_ROLE]
]);

function identitiesOf(testCase) {
  return Array.isArray(testCase?.identities) ? testCase.identities : [];
}

function allowIdentity(testCase) {
  return identitiesOf(testCase).find((identity) => identity?.expect?.outcome === "allow") ?? null;
}

/** Only the canonical `env:COMPAT_TOKEN_READONLY` ref counts; anything else must not be redirected. */
function isReadonlyTokenRef(tokenRef) {
  return tokenRef === READONLY_TOKEN_REF;
}

function isBusinessRoutedCase(testCase) {
  if (!BUSINESS_CASE_IDS.has(testCase?.id)) return false;
  const identities = identitiesOf(testCase);
  if (identities.length !== 1) return false;
  const [identity] = identities;
  return identity?.expect?.outcome === "allow" && isReadonlyTokenRef(identity?.tokenRef);
}

/** @returns {string|undefined} token, or undefined to fail closed. */
export function formalTokenForCase(testCase, compat) {
  if (isBusinessRoutedCase(testCase)) {
    const business = resolveTokenRef(BUSINESS_TOKEN_REF, compat);
    const readonly = resolveTokenRef(READONLY_TOKEN_REF, compat);
    if (!business.ok || !readonly.ok || business.token === readonly.token) return undefined;
    return business.token;
  }
  const identity = allowIdentity(testCase);
  if (!identity) return undefined;
  const resolved = resolveTokenRef(identity.tokenRef, compat);
  return resolved.ok ? resolved.token : undefined;
}

/** @returns {string} role name; unknown roles never become an admin role. */
export function formalRoleForCase(testCase) {
  if (isBusinessRoutedCase(testCase)) return BUSINESS_ROLE;
  const allow = allowIdentity(testCase);
  if (allow) {
    if (ROLE_ALIASES.has(allow.role)) return ROLE_ALIASES.get(allow.role);
    if (isReadonlyTokenRef(allow.tokenRef)) return READONLY_ROLE;
    const role = typeof allow.role === "string" ? allow.role.trim() : "";
    return role && !/admin/i.test(role) ? role : "unknown";
  }
  if (identitiesOf(testCase).some((identity) => isReadonlyTokenRef(identity?.tokenRef))) {
    return READONLY_ROLE;
  }
  return "unknown";
}
