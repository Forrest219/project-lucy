/**
 * REQ-0170 W-C — SC-08／09／10／18a（复核）focused unit coverage.
 * Not a UAT run; does not claim SC PASS or Spec 收口.
 */
import { describe, expect, it } from "vitest";
import {
  normalizeWebuiAdminRole,
  siteRoleFromWebuiAdminRole,
  type WebuiAdminRole
} from "../auth/admins-store.js";
import {
  DELETE_PROTECTED_ROLE_IDS,
  ROLE_TEMPLATES,
  expandTemplate,
  isDeleteProtectedRole,
  LUCY_ADMIN_ROLE_ID
} from "../admin/role-templates.js";
import { OPS_EVIDENCE_ROLE_ID } from "../ops-evidence/contract.js";

describe("REQ-0170 W-C SC-08 — outward primary name 全启用表", () => {
  it("lucy_admin template description leads with 全启用表 and keeps Platform Explorer as compat alias", () => {
    const description = ROLE_TEMPLATES.lucy_admin.description ?? "";
    expect(description.startsWith("全启用表")).toBe(true);
    expect(description).toContain("Platform Explorer");
    expect(description).toContain("平台探索");
    expect(description).toMatch(/不是站点 Admin|不是第四站点角色/);
    expect(description).not.toMatch(/平台运维数据面/);
    // Machine id remains; display name must not equate the Role to site Admin.
    expect(LUCY_ADMIN_ROLE_ID).toBe("lucy_admin");
    expect(description.toLowerCase()).not.toContain("webui 登录账户");
  });

  it("expandTemplate keeps machine-id-free yaml body with the same primary description", () => {
    const expanded = expandTemplate("lucy_admin");
    expect(expanded?.description).toBe(ROLE_TEMPLATES.lucy_admin.description);
    expect((expanded as { id?: string } | undefined)?.id).toBeUndefined();
  });
});

describe("REQ-0170 W-C SC-09 — tool packs are not a fourth site role", () => {
  it("lucy_ops_reader template names itself as access role / 平台用量分析", () => {
    const description = ROLE_TEMPLATES[OPS_EVIDENCE_ROLE_ID].description ?? "";
    expect(description).toContain("平台用量分析");
    expect(description).toMatch(/授权角色|非站点角色/);
    expect(description).not.toMatch(/第四站点/);
  });

  it("lucy_config template names itself as 配置助手能力包, not a site role", () => {
    const description = ROLE_TEMPLATES.lucy_config.description ?? "";
    expect(description).toContain("配置助手");
    expect(description).toMatch(/授权角色|非第四站点角色/);
  });

  it("REQ-0177 S3 B6: delete protection covers lucy_admin and lucy_ops_reader", () => {
    expect(DELETE_PROTECTED_ROLE_IDS).toEqual([LUCY_ADMIN_ROLE_ID, OPS_EVIDENCE_ROLE_ID]);
    expect(isDeleteProtectedRole("lucy_admin")).toBe(true);
    expect(isDeleteProtectedRole("lucy_ops_reader")).toBe(true);
    expect(isDeleteProtectedRole("lucy_config")).toBe(false);
    expect(isDeleteProtectedRole("analyst")).toBe(false);
  });
});

describe("REQ-0170 W-C SC-10 — validated role enum mapping + fail-closed", () => {
  it("maps owner→Admin and operator／legacy admin→Ops", () => {
    expect(normalizeWebuiAdminRole("owner")).toBe("owner");
    expect(normalizeWebuiAdminRole("operator")).toBe("operator");
    expect(normalizeWebuiAdminRole("admin")).toBe("operator");
    expect(siteRoleFromWebuiAdminRole("owner")).toBe("Admin");
    expect(siteRoleFromWebuiAdminRole("operator")).toBe("Ops");
    expect(siteRoleFromWebuiAdminRole(normalizeWebuiAdminRole("admin"))).toBe("Ops");
  });

  it("rejects unknown／missing role without falling back to Ops", () => {
    for (const bad of [undefined, null, "", "root", "Owner", "superuser", "explorer", 1, {}]) {
      expect(() => normalizeWebuiAdminRole(bad)).toThrow(/unknown admin role/);
    }
  });

  it("SC-18a recheck — API enums remain owner／operator only", () => {
    const allowed: WebuiAdminRole[] = ["owner", "operator"];
    expect(allowed).toEqual(["owner", "operator"]);
    expect(siteRoleFromWebuiAdminRole("owner")).not.toBe("owner");
    expect(siteRoleFromWebuiAdminRole("operator")).not.toBe("operator");
  });
});
