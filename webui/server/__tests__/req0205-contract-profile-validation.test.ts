import { describe, expect, it } from "vitest";
import { verifyMcpContractProfileIdentity } from "../observability.js";
import {
  CURRENT_V1_MANIFEST,
  R1_FROZEN_V1_MANIFEST,
  computeManifestSha256,
  evaluateExactToolSurface,
  getProfileManifest,
  validateProfileSmokeEvidence,
  // @ts-expect-error ESM mjs module under scripts/smoke
} from "../../../scripts/smoke/mcp-contract-profiles/manifests.mjs";

describe("REQ-0205: Dual-Profile Independent Gold Manifest & Unified Evidence Validator", () => {
  it("SC-01/SC-03: r1-frozen-v1 holds exact 6 R1 tools and current-v1 holds 8–12 orthogonal representative cases", () => {
    const r1Names = R1_FROZEN_V1_MANIFEST.expectedTools.map((t: { name: string }) => t.name);
    expect(r1Names).toEqual([
      "lucy_catalog",
      "lucy_read_source",
      "lucy_query",
      "lucy_explain_query",
      "lucy_freshness",
      "lucy_begin_question",
    ]);
    expect(R1_FROZEN_V1_MANIFEST.toolProfileHeader).toBe("legacy");
    expect(R1_FROZEN_V1_MANIFEST.expectedServerInfoName).toBe("semantic-mcp-gateway");

    expect(CURRENT_V1_MANIFEST.cases.length).toBeGreaterThanOrEqual(8);
    expect(CURRENT_V1_MANIFEST.cases.length).toBeLessThanOrEqual(12);
    expect(CURRENT_V1_MANIFEST.baselineCanonicalCount).toEqual({
      defaultTools: 23,
      conditionalSessionBegin: 1,
      totalEntries: 24,
    });
  });

  it("SC-04/SC-07: exact tool surface rejects extra, missing, duplicate, and forbidden tools (no subset fallback)", () => {
    const expected = ["lucy_catalog", "lucy_read_source", "lucy_query", "lucy_explain_query", "lucy_freshness", "lucy_begin_question"];

    expect(evaluateExactToolSurface({ actualTools: expected, expectedTools: expected, forbiddenTools: ["connection_list"] }).ok).toBe(true);

    const extraRes = evaluateExactToolSurface({
      actualTools: [...expected, "connection_list"],
      expectedTools: expected,
      forbiddenTools: ["connection_list"],
    });
    expect(extraRes.ok).toBe(false);
    expect(extraRes.extraTools).toEqual(["connection_list"]);
    expect(extraRes.forbiddenHits).toEqual(["connection_list"]);

    const dupRes = evaluateExactToolSurface({
      actualTools: [...expected, "lucy_query"],
      expectedTools: expected,
    });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.duplicateTools).toEqual(["lucy_query"]);

    const missingRes = evaluateExactToolSurface({
      actualTools: expected.slice(0, 5),
      expectedTools: expected,
    });
    expect(missingRes.ok).toBe(false);
    expect(missingRes.missingTools).toEqual(["lucy_begin_question"]);
  });

  it("SC-02/SC-08/SC-10: unified evidence validator preserves PASS, FAIL, BLOCKED, rejects bad hash & unprofiled auto-upgrade", () => {
    const r1 = getProfileManifest("r1-frozen-v1")!;
    const c1 = getProfileManifest("current-v1")!;

    const passR1 = validateProfileSmokeEvidence({
      profile: "r1-frozen-v1",
      manifestSha256: r1.sha256,
      actualTools: R1_FROZEN_V1_MANIFEST.expectedTools.map((t: { name: string }) => t.name),
      serverInfoName: "semantic-mcp-gateway",
      originLayer: "mcp_gateway",
      checks: { initialize: true, toolSurface: true, freshness: true, beginQuestion: true },
    });
    expect(passR1.status).toBe("PASS");

    const blockedR1 = validateProfileSmokeEvidence({
      profile: "r1-frozen-v1",
      manifestSha256: r1.sha256,
      status: "BLOCKED",
      blockedReasons: ["LUCY_QUESTION_BUDGET is not off"],
    });
    expect(blockedR1.status).toBe("BLOCKED");

    const badHash = validateProfileSmokeEvidence({
      profile: "current-v1",
      caseId: "C01-default-canonical-qa",
      manifestSha256: "0000deadbeef",
      actualTools: ["data_catalog_list", "data_schema_get", "data_query_run", "data_query_explain"],
      serverInfoName: "semantic-mcp-gateway",
      originLayer: "mcp_gateway",
      checks: { initialize: true, toolSurface: true },
    });
    expect(badHash.status).toBe("FAIL");
    expect(badHash.errors.some((e: string) => e.includes("manifestSha256 mismatch"))).toBe(true);

    const passCurrent = validateProfileSmokeEvidence({
      profile: "current-v1",
      caseId: "C01-default-canonical-qa",
      manifestSha256: computeManifestSha256(CURRENT_V1_MANIFEST),
      actualTools: ["data_catalog_list", "data_schema_get", "data_query_run", "data_query_explain"],
      serverInfoName: "semantic-mcp-gateway",
      originLayer: "mcp_gateway",
      checks: { initialize: true, toolSurface: true },
    });
    expect(passCurrent.status).toBe("PASS");

    // Legacy evidence without profile cannot auto-upgrade unless explicit legacy reader is enabled
    const rejectedLegacy = validateProfileSmokeEvidence({ passed: true });
    expect(rejectedLegacy.status).toBe("FAIL");
    const explicitLegacy = validateProfileSmokeEvidence({ passed: true }, { allowLegacyReader: true });
    expect(explicitLegacy.status).toBe("LEGACY_PASS");
  });

  it("SC-08 (R1 P0-2): observability.ts separates MCP serverInfoName/originLayer from historical target", () => {
    const currentOk = verifyMcpContractProfileIdentity({
      profile: "current-v1",
      serverInfoName: "semantic-mcp-gateway",
      originLayer: "mcp_gateway",
    });
    expect(currentOk.passed).toBe(true);

    const wrongName = verifyMcpContractProfileIdentity({
      profile: "current-v1",
      serverInfoName: "lucy-mcp-proxy",
      originLayer: "mcp_gateway",
    });
    expect(wrongName.passed).toBe(false);
    expect(wrongName.errors).toContain('serverInfoName must be "semantic-mcp-gateway"');

    const legacyOk = verifyMcpContractProfileIdentity({
      profile: "r1-frozen-v1",
      serverInfoName: "lucy-mcp-proxy",
      originLayer: "lucy_proxy",
      historicalLegacyReader: true,
    });
    expect(legacyOk.passed).toBe(true);
  });
});
