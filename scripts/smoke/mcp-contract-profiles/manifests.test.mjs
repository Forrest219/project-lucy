import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_V1_MANIFEST,
  R1_FROZEN_V1_MANIFEST,
  computeManifestSha256,
  evaluateExactToolSurface,
  getProfileManifest,
  validateProfileSmokeEvidence,
} from "./manifests.mjs";

test("r1-frozen-v1 manifest pins exact 6 tools and legacy header", () => {
  const entry = getProfileManifest("r1-frozen-v1");
  assert.ok(entry);
  assert.equal(entry.manifest.toolProfileHeader, "legacy");
  assert.deepEqual(
    entry.manifest.expectedTools.map((t) => t.name),
    [
      "lucy_catalog",
      "lucy_read_source",
      "lucy_query",
      "lucy_explain_query",
      "lucy_freshness",
      "lucy_begin_question",
    ]
  );
  assert.equal(entry.sha256, computeManifestSha256(R1_FROZEN_V1_MANIFEST));
});

test("current-v1 manifest has 8-12 orthogonal representative cases", () => {
  const entry = getProfileManifest("current-v1");
  assert.ok(entry);
  assert.ok(entry.manifest.cases.length >= 8 && entry.manifest.cases.length <= 12);
  assert.equal(entry.sha256, computeManifestSha256(CURRENT_V1_MANIFEST));
});

test("evaluateExactToolSurface rejects missing, extra, duplicate, and forbidden tools", () => {
  const expected = ["data_catalog_list", "data_schema_get", "data_query_run"];
  assert.equal(evaluateExactToolSurface({ actualTools: expected, expectedTools: expected }).ok, true);
  assert.equal(evaluateExactToolSurface({ actualTools: [...expected, "sql_execution"], expectedTools: expected, forbiddenTools: ["sql_execution"] }).ok, false);
  assert.equal(evaluateExactToolSurface({ actualTools: [...expected, "data_query_run"], expectedTools: expected }).ok, false);
  assert.equal(evaluateExactToolSurface({ actualTools: expected.slice(0, 2), expectedTools: expected }).ok, false);
});

test("validateProfileSmokeEvidence enforces fail-closed PASS / FAIL / BLOCKED and legacy reader isolation", () => {
  const r1 = getProfileManifest("r1-frozen-v1");
  const blocked = validateProfileSmokeEvidence({
    profile: "r1-frozen-v1",
    manifestSha256: r1.sha256,
    status: "BLOCKED",
    blockedReasons: ["fixture missing"],
  });
  assert.equal(blocked.status, "BLOCKED");

  const unprofiled = validateProfileSmokeEvidence({ passed: true });
  assert.equal(unprofiled.status, "FAIL");
  const legacyAllowed = validateProfileSmokeEvidence({ passed: true }, { allowLegacyReader: true });
  assert.equal(legacyAllowed.status, "LEGACY_PASS");
});
