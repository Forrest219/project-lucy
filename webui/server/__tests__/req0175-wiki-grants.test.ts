/**
 * REQ-0175 — OpsGrant 精确 Wiki 目标范围 / ACL 角色上限 / §5.2.1 写权全集单测。
 *
 * 覆盖 SC-04、SC-06、SC-10、SC-13、SC-14、SC-17 的授权判定面：
 * - 精确 key 与目录段前缀（`finance` 不匹配 `finance-old`）；
 * - Unicode NFC、`..`、`%2e%2e`、`\`、`//`、根 `/`、`./`、`*`/正则通配、NUL、纯空白前缀拒绝；
 * - 缺目标集 / 空前缀 / 空 ACL 角色上限 fail-closed（无隐式实例级）；
 * - 同一条完整 grant 原子覆盖（工具 + wiki 域 + 目标 + 目标角色），禁止跨 grant 拼接；
 * - 多角色按完整 grant 合并；
 * - 统一控制面写权谓词（首次获写 / 扩权 / 失权重授）纳入两个 Wiki 写工具。
 */
import { describe, expect, it } from "vitest";
import { getOpsToolSpec } from "../ops/control-plane.js";
import {
  grantCoversWikiKey,
  hasEffectiveControlPlaneWriteGrant,
  matchOpsGrantForTarget,
  normalizeOpsGrant,
  normalizeOpsWikiDirectoryPrefix,
  normalizeOpsWikiKey,
  normalizeOpsTargetRoles,
  type OpsGrant
} from "../ops/ops-grants.js";
import {
  isFirstControlPlaneWriteGrantTransition,
  roleSetHasControlPlaneWriteBinding
} from "../admin/req0161-first-grant.js";
import { roleCarriesOpsGrant, validateRoleShape } from "../admin/roles.js";

const CONTENT = getOpsToolSpec("gov_wiki_content_apply")!;
const ACCESS = getOpsToolSpec("gov_wiki_access_apply")!;

const contentGrant = (overrides: Partial<OpsGrant> = {}): OpsGrant => ({
  tools: ["gov_wiki_content_apply"],
  asset_kinds: ["wiki"],
  ...overrides
});

const accessGrant = (overrides: Partial<OpsGrant> = {}): OpsGrant => ({
  tools: ["gov_wiki_access_apply"],
  asset_kinds: ["wiki"],
  allowed_target_roles: ["demo_readonly"],
  ...overrides
});

describe("REQ-0175 stale-path / path normalization (SC-13)", () => {
  it("normalizes canonical keys with Unicode NFC and accepts only literal markdown paths", () => {
    expect(normalizeOpsWikiKey("finance/guide.md")).toBe("finance/guide.md");
    // NFC: composed vs decomposed are equivalent inputs (output is NFC).
    expect(normalizeOpsWikiKey("finance/café.md")).toBe("finance/café.md");
    expect(normalizeOpsWikiKey("finance/café.md")).toBe("finance/café.md");
  });

  it.each([
    "..",
    "../finance/guide.md",
    "finance/../secret.md",
    "%2e%2e/secret.md",
    "finance/%2E%2E/secret.md",
    "finance%2fguide.md",
    "finance\\guide.md",
    "finance//guide.md",
    "/finance/guide.md",
    "./finance/guide.md",
    "finance/./guide.md",
    "finance/*.md",
    "finance/[a-z].md",
    "finance/(a|b).md",
    "finance/guide\u0000.md",
    "   ",
    " finance/guide.md",
    "finance/guide.md ",
    "finance/guide.txt"
  ])("rejects unsafe / non-canonical key %s", (raw) => {
    expect(normalizeOpsWikiKey(raw)).toBeNull();
  });

  it("normalizes directory prefixes and rejects traversal / wildcards / blank prefixes", () => {
    expect(normalizeOpsWikiDirectoryPrefix("finance")).toBe("finance");
    expect(normalizeOpsWikiDirectoryPrefix("finance/")).toBe("finance");
    expect(normalizeOpsWikiDirectoryPrefix("finance/ops")).toBe("finance/ops");
    expect(normalizeOpsWikiDirectoryPrefix("finance/café")).toBe("finance/café");
    for (const bad of [
      "",
      "   ",
      "/",
      "/finance",
      "..",
      "finance/../other",
      "finance//ops",
      "finance\\ops",
      "finance/**",
      "finance/*",
      "finance/[a-z]",
      "finance/%2e%2e",
      "finance/\u0000",
      " .hidden",
      ".hidden",
      "finance/ ops"
    ]) {
      expect(normalizeOpsWikiDirectoryPrefix(bad)).toBeNull();
    }
  });

  it("normalizes allowed_target_roles strictly; only exact * is wildcard", () => {
    expect(normalizeOpsTargetRoles(["lucy_admin", "demo_readonly", "demo_readonly"])).toEqual([
      "demo_readonly",
      "lucy_admin"
    ]);
    expect(normalizeOpsTargetRoles(["*"])).toEqual(["*"]);
    for (const bad of [[], ["*", "demo_readonly"], ["finance*"], ["role/x"], ["  "], ["a", 1], "demo"]) {
      expect(normalizeOpsTargetRoles(bad)).toBeNull();
    }
  });
});

describe("REQ-0175 OpsGrant normalization (fail-closed)", () => {
  it("accepts and canonicalizes wiki scope fields", () => {
    const result = normalizeOpsGrant({
      tools: ["gov_wiki_content_apply", "gov_wiki_access_apply"],
      asset_kinds: ["wiki"],
      wiki_keys: ["finance/b.md", "finance/a.md", "finance/a.md"],
      wiki_path_prefixes: ["finance/", "finance"],
      allowed_target_roles: ["lucy_admin", "demo_readonly"]
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.wiki_keys).toEqual(["finance/a.md", "finance/b.md"]);
      expect(result.value.wiki_path_prefixes).toEqual(["finance"]);
      expect(result.value.allowed_target_roles).toEqual(["demo_readonly", "lucy_admin"]);
    }
  });

  it.each([
    [{ wiki_keys: [] }, "ops_grant_wiki_keys_invalid"],
    [{ wiki_keys: ["../evil.md"] }, "ops_grant_wiki_keys_invalid"],
    [{ wiki_keys: ["%2e%2e/evil.md"] }, "ops_grant_wiki_keys_invalid"],
    [{ wiki_path_prefixes: [] }, "ops_grant_wiki_path_prefixes_invalid"],
    [{ wiki_path_prefixes: ["*"] }, "ops_grant_wiki_path_prefixes_invalid"],
    [{ allowed_target_roles: [] }, "ops_grant_allowed_target_roles_invalid"],
    [{ allowed_target_roles: ["finance*"] }, "ops_grant_allowed_target_roles_invalid"]
  ])("rejects malformed wiki scope %j", (extra, reason) => {
    const result = normalizeOpsGrant({
      tools: ["gov_wiki_content_apply"],
      asset_kinds: ["wiki"],
      ...extra
    });
    expect(result).toMatchObject({ ok: false, reason });
  });
});

describe("REQ-0175 exact target matching and same-grant atomicity (SC-04/06/13/14)", () => {
  it("matches exact keys and directory descendants; rejects same-name sibling prefix collision", () => {
    const grants = [contentGrant({ wiki_path_prefixes: ["finance"] })];
    expect(
      matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance/guide.md" }).matched
    ).toBe(true);
    expect(
      matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance/ops/deep.md" }).matched
    ).toBe(true);
    expect(
      matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance-old/guide.md" })
    ).toMatchObject({ matched: false, reasons: ["wiki_scope_out_of_scope"] });
    expect(
      matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "other/finance/guide.md" })
    ).toMatchObject({ matched: false, reasons: ["wiki_scope_out_of_scope"] });
  });

  it("exact key grant matches only that key (no implicit instance fallback)", () => {
    const grants = [contentGrant({ wiki_keys: ["finance/a.md"] })];
    expect(grantCoversWikiKey(grants[0]!, "finance/a.md")).toBe(true);
    expect(grantCoversWikiKey(grants[0]!, "finance/b.md")).toBe(false);
    expect(matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance/a.md" }).matched).toBe(true);
    expect(matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance/b.md" }).matched).toBe(false);
  });

  it("missing target scope or missing target key fails closed", () => {
    expect(
      matchOpsGrantForTarget([contentGrant()], CONTENT, "", { wikiKey: "finance/a.md" })
    ).toMatchObject({ matched: false, reasons: ["wiki_scope_absent"] });
    expect(
      matchOpsGrantForTarget([contentGrant({ wiki_keys: ["finance/a.md"] })], CONTENT, "")
    ).toMatchObject({ matched: false, reasons: ["wiki_scope_absent"] });
  });

  it("forbids cross-grant stitching: tool, wiki kind, target and roles must be on one grant", () => {
    const stitched = [
      // grant A: right tool + target but wrong kind
      contentGrant({ asset_kinds: ["semantic"], wiki_keys: ["finance/a.md"] }),
      // grant B: right kind + target but different tool
      { tools: ["lucy_ops_wiki_inventory"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"] } as OpsGrant
    ];
    expect(
      matchOpsGrantForTarget(stitched, CONTENT, "", { wikiKey: "finance/a.md" }).matched
    ).toBe(false);

    const accessSplit = [
      accessGrant({ wiki_keys: ["finance/a.md"], allowed_target_roles: undefined }),
      { ...accessGrant({ wiki_keys: ["finance/a.md"], allowed_target_roles: ["lucy_admin"] }), tools: ["gov_wiki_content_apply"] }
    ];
    expect(
      matchOpsGrantForTarget(accessSplit, ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["lucy_admin"]
      }).matched
    ).toBe(false);
  });

  it("merges multiple roles only when each target is covered by its own complete grant", () => {
    const grants = [
      contentGrant({ wiki_keys: ["finance/a.md"] }),
      contentGrant({ wiki_path_prefixes: ["ops"] })
    ];
    expect(
      matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance/a.md" }).matched
    ).toBe(true);
    expect(matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "ops/runbook.md" }).matched).toBe(true);
    expect(matchOpsGrantForTarget(grants, CONTENT, "", { wikiKey: "finance/other.md" }).matched).toBe(false);
  });

  it("separates content and ACL tools strictly", () => {
    expect(
      matchOpsGrantForTarget([contentGrant({ wiki_keys: ["finance/a.md"] })], ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["demo_readonly"]
      }).matched
    ).toBe(false);
    expect(
      matchOpsGrantForTarget([accessGrant({ wiki_keys: ["finance/a.md"] })], CONTENT, "", {
        wikiKey: "finance/a.md"
      }).matched
    ).toBe(false);
  });

  it("ACL grants require allowed_target_roles covering every requested role (including *)", () => {
    const grant = accessGrant({ wiki_path_prefixes: ["finance"], allowed_target_roles: ["demo_readonly"] });
    expect(
      matchOpsGrantForTarget([grant], ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["demo_readonly"]
      }).matched
    ).toBe(true);
    expect(
      matchOpsGrantForTarget([grant], ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["lucy_admin"]
      })
    ).toMatchObject({ matched: false, reasons: ["target_role_out_of_scope"] });
    expect(
      matchOpsGrantForTarget([grant], ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["*"]
      })
    ).toMatchObject({ matched: false, reasons: ["target_role_out_of_scope"] });
    const missingRoles = accessGrant({ wiki_path_prefixes: ["finance"], allowed_target_roles: undefined });
    expect(
      matchOpsGrantForTarget([missingRoles], ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["demo_readonly"]
      })
    ).toMatchObject({ matched: false, reasons: ["access_role_scope_absent"] });
    const starGrant = accessGrant({ wiki_keys: ["finance/a.md"], allowed_target_roles: ["*"] });
    expect(
      matchOpsGrantForTarget([starGrant], ACCESS, "", {
        wikiKey: "finance/a.md",
        targetRoles: ["*"]
      }).matched
    ).toBe(true);
  });
});

describe("REQ-0175 §5.2.1 unified control-plane write predicate (SC-10/17)", () => {
  const configWith = (ops: unknown) => ({
    roles: { wiki_ops: { allow: { ops: [ops] } } }
  });

  it("counts valid wiki content and ACL grants as effective control-plane write grants", () => {
    const contentConfig = configWith({
      tools: ["gov_wiki_content_apply"],
      asset_kinds: ["wiki"],
      wiki_keys: ["finance/a.md"]
    });
    const accessConfig = configWith({
      tools: ["gov_wiki_access_apply"],
      asset_kinds: ["wiki"],
      wiki_path_prefixes: ["finance"],
      allowed_target_roles: ["demo_readonly"]
    });
    expect(hasEffectiveControlPlaneWriteGrant(contentConfig, ["wiki_ops"], null)).toBe(true);
    expect(hasEffectiveControlPlaneWriteGrant(accessConfig, ["wiki_ops"], null)).toBe(true);
    expect(roleSetHasControlPlaneWriteBinding(contentConfig, ["wiki_ops"])).toBe(true);
  });

  it("does NOT count malformed or partial wiki grants as effective write permission", () => {
    const malformed = [
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"] }, // missing target scope
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_keys: [] },
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_keys: ["../evil.md"] },
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"], instance_scope: "read_only" },
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["semantic"], wiki_keys: ["finance/a.md"] },
      // access tool missing allowed_target_roles
      { tools: ["gov_wiki_access_apply"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"] },
      // read-only inventory probe is not a write tool
      { tools: ["lucy_ops_wiki_inventory"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"] }
    ];
    for (const grant of malformed) {
      expect(hasEffectiveControlPlaneWriteGrant(configWith(grant), ["wiki_ops"], null)).toBe(false);
    }
  });

  it("role shape validation accepts precise wiki grants and rejects missing/unsafe scopes (SC-07/13/14)", () => {
    const validContent = validateRoleShape({
      allow: {
        ops: [
          {
            tools: ["gov_wiki_content_apply"],
            asset_kinds: ["wiki"],
            wiki_keys: ["finance/a.md"],
            wiki_path_prefixes: ["finance/"]
          }
        ]
      }
    });
    expect(validContent.ok).toBe(true);
    if (validContent.ok) {
      const grant = validContent.value.allow?.ops?.[0];
      expect(grant?.wiki_keys).toEqual(["finance/a.md"]);
      expect(grant?.wiki_path_prefixes).toEqual(["finance"]);
    }
    expect(
      validateRoleShape({
        allow: {
          ops: [
            {
              tools: ["gov_wiki_access_apply"],
              asset_kinds: ["wiki"],
              wiki_keys: ["finance/a.md"],
              allowed_target_roles: ["demo_readonly"]
            }
          ]
        }
      }).ok
    ).toBe(true);

    const invalidShapes = [
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"] }, // missing target scope
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_keys: ["../evil.md"] },
      { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_path_prefixes: ["finance*"] },
      { tools: ["gov_wiki_access_apply"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"] }, // missing allowed_target_roles
      {
        tools: ["gov_wiki_access_apply"],
        asset_kinds: ["wiki"],
        wiki_keys: ["finance/a.md"],
        allowed_target_roles: ["*", "demo_readonly"]
      }
    ];
    for (const ops of invalidShapes) {
      const result = validateRoleShape({ allow: { ops: [ops] } });
      expect(result.ok, JSON.stringify(ops)).toBe(false);
    }

    // Every role carrying an ops grant (including the wiki tools) is owner-gated (SC-07).
    expect(roleCarriesOpsGrant({ allow: { ops: [{ tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"] }] } })).toBe(true);
  });

  it("first grant / expansion / post-revocation re-grant follow §5.2.1 with wiki tools", () => {
    const contentOnly = configWith({
      tools: ["gov_wiki_content_apply"],
      asset_kinds: ["wiki"],
      wiki_path_prefixes: ["finance"]
    });
    const contentAndAccess = configWith({
      tools: ["gov_wiki_content_apply", "gov_wiki_access_apply"],
      asset_kinds: ["wiki"],
      wiki_path_prefixes: ["finance"],
      allowed_target_roles: ["demo_readonly"]
    });
    // No write → wiki content write: first grant transition.
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: contentOnly,
        candidateRoleIds: ["wiki_ops"]
      })
    ).toBe(true);
    // Content write → add ACL write: expansion, no re-revocation.
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: contentOnly,
        previousRoleIds: ["wiki_ops"],
        candidateConfig: contentAndAccess,
        candidateRoleIds: ["wiki_ops"]
      })
    ).toBe(false);
    // Lost grant → re-grant: first grant again.
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: ["wiki_ops"],
        candidateConfig: contentOnly,
        candidateRoleIds: ["wiki_ops"]
      })
    ).toBe(true);
  });
});
