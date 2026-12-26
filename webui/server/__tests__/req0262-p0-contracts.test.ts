import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MCP_GATEWAY_ERROR_ENVELOPE,
  TimeoutDiagnosticsRecorder
} from "../proxy/timeout-diagnostics";
import { computeSuiteHash, parseEvalSuite } from "../eval/suite-schema";
import { loadBrandingConfig } from "../branding";
import {
  BUILTIN_ROLE_ID_MAP,
  BUILTIN_CONNECTION_ID_MAP,
  isTelemetryConnectionId,
  isCatalogExplorerRoleId
} from "../../src/lib/builtinIds";
import { ROLE_TEMPLATES, isDeleteProtectedRole } from "../admin/role-templates";
import { verifyMcpContractProfileIdentity } from "../observability";

const tempRoots: string[] = [];
afterEach(async () => {
  vi.resetModules();
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("REQ-0262 SC-08 — canonical gateway error envelope enum", () => {
  it("pins originLayer=mcp_gateway and gateway_* timeout kinds", () => {
    expect(MCP_GATEWAY_ERROR_ENVELOPE).toEqual({
      originLayer: "mcp_gateway",
      inactivityTimeoutKind: "gateway_inactivity_timeout",
      hardDeadlineKind: "gateway_hard_deadline"
    });
    const profile = verifyMcpContractProfileIdentity({
      profile: "current-v1",
      serverInfoName: "semantic-mcp-gateway",
      originLayer: MCP_GATEWAY_ERROR_ENVELOPE.originLayer
    });
    expect(profile.passed).toBe(true);
    expect(profile.expectedOriginLayer).toBe("mcp_gateway");
  });

  it("timeout diagnostics records the canonical gateway trigger envelope", () => {
    const diag = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    diag.recordTrigger({
      kind: MCP_GATEWAY_ERROR_ENVELOPE.inactivityTimeoutKind,
      originLayer: MCP_GATEWAY_ERROR_ENVELOPE.originLayer,
      proven: true,
      detail: "upstream inactivity timeout"
    });
    diag.recordTrigger({
      kind: MCP_GATEWAY_ERROR_ENVELOPE.hardDeadlineKind,
      originLayer: MCP_GATEWAY_ERROR_ENVELOPE.originLayer,
      proven: true,
      detail: "upstream hard deadline"
    });
    const { payload } = diag.finalize();
    const triggers = payload.triggers as Array<{ kind: string; origin_layer: string }>;
    expect(triggers.map((item) => `${item.kind}:${item.origin_layer}`)).toEqual([
      "gateway_inactivity_timeout:mcp_gateway",
      "gateway_hard_deadline:mcp_gateway"
    ]);
  });
});

describe("REQ-0262 SC-09 — protocol contracts stay orthogonal to branding.yaml", () => {
  it("changing productName/brandSlug leaves Eval protocol keys, built-in IDs, and error enums unchanged", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "req0262-branding-"));
    tempRoots.push(root);
    await mkdir(path.join(root, "webui", "config"), { recursive: true });
    const baseline = await loadBrandingConfig(root);

    const neutralSuite = `eval_schema_version: 1
kind: eval_suite
suite_id: brand_check_v1
domain: brand_check
title: Brand Check
cases:
  - id: brand-case-1
    case_type: single_turn
    question: q
    expected_source: semantic_layer
`;
    const before = parseEvalSuite(neutralSuite);
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const hashBefore = computeSuiteHash(before.suite);
    const roleMapBefore = JSON.stringify(BUILTIN_ROLE_ID_MAP);
    const connMapBefore = JSON.stringify(BUILTIN_CONNECTION_ID_MAP);
    const envelopeBefore = JSON.stringify(MCP_GATEWAY_ERROR_ENVELOPE);

    await writeFile(
      path.join(root, "webui", "config", "branding.yaml"),
      `version: "1"\nproductName: "Acme Analytics"\nproductTitle: "Acme Analytics Console"\ntagline: "custom"\nbrandSlug: "acme-console"\n`,
      "utf8"
    );
    const rebranded = await loadBrandingConfig(root);
    expect(rebranded.productName).toBe("Acme Analytics");
    expect(rebranded.brandSlug).toBe("acme-console");
    expect(rebranded.productName).not.toBe(baseline.productName);

    const after = parseEvalSuite(neutralSuite);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(computeSuiteHash(after.suite)).toBe(hashBefore);
    expect(JSON.stringify(BUILTIN_ROLE_ID_MAP)).toBe(roleMapBefore);
    expect(JSON.stringify(BUILTIN_CONNECTION_ID_MAP)).toBe(connMapBefore);
    expect(JSON.stringify(MCP_GATEWAY_ERROR_ENVELOPE)).toBe(envelopeBefore);
    expect(isCatalogExplorerRoleId("system_catalog_explorer")).toBe(true);
    expect(isCatalogExplorerRoleId("lucy_admin")).toBe(true);
    expect(isTelemetryConnectionId("platform-telemetry")).toBe(true);
    expect(isTelemetryConnectionId("lucy-ops")).toBe(true);
    expect(isDeleteProtectedRole("system_catalog_explorer")).toBe(true);
    expect(Object.keys(ROLE_TEMPLATES)).toContain("lucy_admin");
    expect(Object.keys(ROLE_TEMPLATES)).not.toContain("acme");
    // Legacy YAML remains parseable and hash-stable across branding changes.
    const legacy = parseEvalSuite(neutralSuite.replace("eval_schema_version: 1", "lucy_eval_schema_version: 1").replace("kind: eval_suite", "kind: lucy_eval_suite"));
    expect(legacy.ok).toBe(true);
    if (legacy.ok) expect(computeSuiteHash(legacy.suite)).toBe(hashBefore);
  });
});
