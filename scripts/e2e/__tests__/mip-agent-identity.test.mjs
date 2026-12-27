import test from "node:test";
import assert from "node:assert/strict";

import { formalRoleForCase, formalTokenForCase } from "../lib/mip-agent-identity.mjs";

const compat = {
  COMPAT_TOKEN_READONLY: "readonly-fixture-token",
  COMPAT_TOKEN_BUSINESS: "business-fixture-token",
  COMPAT_TOKEN_DEMO_OPS: "ops-fixture-token"
};

const readonlyCase = (id, extra = {}) => ({
  id,
  identities: [
    { id: "allow_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }
  ],
  ...extra
});

const BUSINESS_CASES = ["QB-BIZ-01", "QB-FOLLOW-01", "QB-FOLLOW-02", "QB-FOLLOW-03", "QB-JOIN-01"];

test("the five positive business cases bind the independent business token and role", () => {
  for (const id of BUSINESS_CASES) {
    const testCase = readonlyCase(id);
    assert.equal(formalTokenForCase(testCase, compat), compat.COMPAT_TOKEN_BUSINESS, id);
    assert.equal(formalRoleForCase(testCase), "uat_compat_business_mysql", id);
  }
});

test("missing, empty or non-distinct business credentials fail closed", () => {
  const testCase = readonlyCase("QB-BIZ-01");
  assert.equal(formalTokenForCase(testCase, { COMPAT_TOKEN_READONLY: compat.COMPAT_TOKEN_READONLY }), undefined);
  assert.equal(
    formalTokenForCase(testCase, { COMPAT_TOKEN_READONLY: compat.COMPAT_TOKEN_READONLY, COMPAT_TOKEN_BUSINESS: "   " }),
    undefined
  );
  assert.equal(
    formalTokenForCase(testCase, { COMPAT_TOKEN_READONLY: compat.COMPAT_TOKEN_READONLY, COMPAT_TOKEN_BUSINESS: compat.COMPAT_TOKEN_READONLY }),
    undefined
  );
  assert.equal(formalRoleForCase(testCase), "uat_compat_business_mysql");
});

test("other read-only cases keep the restricted token and read-only role", () => {
  const testCase = readonlyCase("QB-BIZ-02a");
  assert.equal(formalTokenForCase(testCase, compat), compat.COMPAT_TOKEN_READONLY);
  assert.equal(formalRoleForCase(testCase), "uat_compat_readonly_mysql");
});

test("a multi-identity case is not rerouted to the business identity", () => {
  const testCase = readonlyCase("QB-BIZ-01", {
    identities: [
      { id: "deny_no_query", role: "compat_fixture_no_lucy_query", tokenRef: "env:COMPAT_TOKEN_NO_QUERY", expect: { outcome: "deny" } },
      { id: "allow_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }
    ]
  });
  assert.equal(formalTokenForCase(testCase, compat), compat.COMPAT_TOKEN_READONLY);
  assert.equal(formalRoleForCase(testCase), "uat_compat_readonly_mysql");
});

test("deny/restricted controls are untouched", () => {
  const denyOnly = {
    id: "QB-JOIN-02",
    identities: [
      { id: "deny_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "deny" } }
    ]
  };
  assert.equal(formalTokenForCase(denyOnly, compat), undefined);
  assert.equal(formalRoleForCase(denyOnly), "uat_compat_readonly_mysql");

  const paired = {
    id: "QB-ACL-02a",
    identities: [
      { id: "deny_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "deny" } },
      { id: "allow_ops", role: "demo_ops", tokenRef: "env:COMPAT_TOKEN_DEMO_OPS", expect: { outcome: "allow" } }
    ]
  };
  assert.equal(formalTokenForCase(paired, compat), compat.COMPAT_TOKEN_DEMO_OPS);
  assert.equal(formalRoleForCase(paired), "demo_ops");
});

test("unknown or admin-like roles are never forged into an admin role", () => {
  const unknown = {
    id: "QB-X-01",
    identities: [{ id: "allow", role: "", tokenRef: "env:SOME_TOKEN", expect: { outcome: "allow" } }]
  };
  assert.equal(formalRoleForCase(unknown), "unknown");
  const adminLike = {
    id: "QB-X-02",
    identities: [{ id: "allow", role: "lucy_admin", tokenRef: "env:SOME_TOKEN", expect: { outcome: "allow" } }]
  };
  assert.notEqual(formalRoleForCase(adminLike), "lucy_admin");
  assert.equal(formalRoleForCase(adminLike), "unknown");
  assert.equal(formalTokenForCase(unknown, { SOME_TOKEN: "some-token" }), "some-token");
});

test("non-canonical read-only token refs are not redirected", () => {
  const bare = {
    id: "QB-BIZ-01",
    identities: [{ role: "", tokenRef: "COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }]
  };
  assert.equal(formalTokenForCase(bare, compat), compat.COMPAT_TOKEN_READONLY);
  assert.equal(formalRoleForCase(bare), "unknown");

  const prefixed = {
    id: "QB-BIZ-01",
    identities: [{ role: "", tokenRef: "env:X:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }]
  };
  assert.equal(formalTokenForCase(prefixed, { ...compat, "X:COMPAT_TOKEN_READONLY": "other-token" }), "other-token");
  assert.equal(formalRoleForCase(prefixed), "unknown");

  const denyBare = {
    id: "QB-ACL-03",
    identities: [{ role: "demo_readonly", tokenRef: "COMPAT_TOKEN_READONLY", expect: { outcome: "deny" } }]
  };
  assert.equal(formalRoleForCase(denyBare), "unknown");
});

test("token resolution follows resolveTokenRef boundaries", () => {
  const testCase = readonlyCase("QB-BIZ-02a");
  assert.equal(formalTokenForCase(testCase, { COMPAT_TOKEN_READONLY: "" }), undefined);
  assert.equal(formalTokenForCase(testCase, {}), undefined);
  assert.equal(formalTokenForCase({ id: "QB-BIZ-02a", identities: [{ role: "demo_readonly", tokenRef: "COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }] }, compat), compat.COMPAT_TOKEN_READONLY);
});
