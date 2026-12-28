// @vitest-environment node

import { describe, expect, it } from "vitest";

// @ts-ignore lint fixture imports the script directly without generated declarations.
import { RULE_IDS, scanText } from "../../scripts/lint-ia-boundary.mjs";

// @ts-ignore The CLI and the WebUI share the static navigation parser.
import { navigation } from "../../scripts/ia-inventory.mjs";

describe("lint-ia-boundary.mjs", () => {
  it("resolves topLevelEntry once and ignores non-routing callbacks", () => {
    const fixture = 'const topLevelEntry = { label: "概览", to: "/overview", active: () => false }; ' +
      'export const navGroups = [{title: "状态", items: [topLevelEntry]}];';
    expect(navigation(fixture)).toEqual([["状态", "概览", "/overview"]]);
    expect(() => navigation(fixture.replace('"/overview"', "getPath()"))).toThrow();
  });

  it("flags a bare upload YAML action in the connection module", () => {
    const issues = scanText(
      "/repo/webui/src/pages/connections/ConnectionOverview.tsx",
      `<button>上传 YAML</button>`
    );

    expect(issues.map((issue: { ruleId: string }) => issue.ruleId)).toContain(RULE_IDS.CONNECTION_BARE_UPLOAD_YAML);
  });

  it("allows a typed Manifest upload action in the connection module", () => {
    const issues = scanText(
      "/repo/webui/src/pages/connections/ConnectionOverview.tsx",
      `<button>上传 Manifest</button>`
    );

    expect(issues).toEqual([]);
  });

  it("flags semantic modeling actions in the connection module", () => {
    const issues = scanText(
      "/repo/webui/src/pages/connections/ConnectionOverview.tsx",
      `<button>新增指标</button>`
    );

    expect(issues.map((issue: { ruleId: string }) => issue.ruleId)).toContain(
      RULE_IDS.CONNECTION_SEMANTIC_MODELING_ACTION
    );
  });

  it("flags connection onboarding actions in TableEditor", () => {
    const issues = scanText("/repo/webui/src/pages/TableEditor.tsx", `<button>添加 Schema</button>`);

    expect(issues.map((issue: { ruleId: string }) => issue.ruleId)).toContain(
      RULE_IDS.SEMANTIC_LAYER_CONNECTION_ACTION
    );
  });

  it("allows documentation that types YAML upload assets", () => {
    const issues = scanText(
      "/repo/webui/docs/example.md",
      `上传 YAML 资产：Schema Manifest 或 semantic overlay。`
    );

    expect(issues).toEqual([]);
  });
});
