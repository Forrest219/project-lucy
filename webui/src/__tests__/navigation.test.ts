// Shared sidebar config invariants.
// Spec 143: Runtime Status group owns 系统概览 + 调用监控; no pinned top-level entry.

import { describe, expect, it } from "vitest";
import { NAV_ICONS } from "../app/navIcons";
import {
  findGroupIdForPathname,
  navGroups,
  visibleNavGroups,
  topLevelEntry,
  type NavIconKey,
  type NavItem
} from "../app/navigation";

describe("navigation (shared sidebar config)", () => {
  it("topLevelEntry remains the overview alias used by Runtime Status", () => {
    expect(topLevelEntry.id).toBe("overview");
    expect(topLevelEntry.label).toBe("系统概览");
    expect(topLevelEntry.to).toBe("/overview");
    expect(topLevelEntry.iconKey).toBe("overview");
    expect(topLevelEntry.active("/overview")).toBe(true);
    expect(topLevelEntry.active("/catalog")).toBe(false);
    expect(navGroups[0]?.items[0]).toBe(topLevelEntry);
  });

  it("navGroups has exactly 8 first-level groups in canonical order", () => {
    expect(navGroups.length).toBe(8);
    const titles = navGroups.map((g) => g.title);
    expect(titles).toEqual([
      "运行状态",
      "数据接入",
      "数据加工",
      "业务上下文",
      "语义发布",
      "质量评测",
      "访问治理",
      "系统设置"
    ]);
  });

  it("only exposes readable observation pages and highlights their details", () => {
    expect(visibleNavGroups([])).toHaveLength(7);
    expect(visibleNavGroups(["run.read"])).toHaveLength(7);
    expect(visibleNavGroups(["product.read"])[2].items.map(i => i.label)).toEqual(["数据产品"]);
    expect(visibleNavGroups(["product.read", "run.read"])).toEqual(navGroups);
    for (const path of ["/modeling/products/p012", "/modeling/runs/r_1"]) {
      expect(findGroupIdForPathname(path)).toBe("data-modeling");
    }
  });

  it("every group has a unique stable id", () => {
    const ids = navGroups.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      "runtime-status",
      "connections",
      "data-modeling",
      "semantic-modeling",
      "publish",
      "evaluation",
      "governance",
      "system-settings"
    ]);
  });

  it("every nav item has a unique stable id across navGroups", () => {
    const ids = navGroups.flatMap((g) => g.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every nav iconKey has a sidebar component", () => {
    for (const group of navGroups) {
      for (const item of group.items) {
        expect(NAV_ICONS[item.iconKey]).toBeTruthy();
      }
    }
  });

  it("every nav item declares an iconKey and the keys are unique per item", () => {
    const iconKeys: NavIconKey[] = [];
    for (const group of navGroups) {
      for (const item of group.items) iconKeys.push(item.iconKey);
    }
    expect(new Set(iconKeys).size).toBe(iconKeys.length);
  });

  it("navGroups contains 30 second-level items in total", () => {
    const totalItems = navGroups.reduce((sum, g) => sum + g.items.length, 0);
    expect(totalItems).toBe(30);
  });

  it("flat sidebar entries match Spec 143 Runtime Status IA", () => {
    const flat: Array<Pick<NavItem, "id" | "label" | "to"> & { group: string }> = navGroups.flatMap(
      (g) => g.items.map((item) => ({ group: g.title, id: item.id, label: item.label, to: item.to }))
    );
    expect(flat.length).toBe(30);
    expect(flat).toEqual([
      { group: "运行状态", id: "overview", label: "系统概览", to: "/overview" },
      { group: "运行状态", id: "ops-calls", label: "调用监控", to: "/ops/calls" },
      { group: "运行状态", id: "admin-governance", label: "使用概况", to: "/admin/usage" },
      { group: "运行状态", id: "admin-ops-steps", label: "运维步骤", to: "/admin/ops-steps" },
      { group: "数据接入", id: "connections-overview", label: "连接概览", to: "/connections" },
      { group: "数据接入", id: "connections-enabled-tables", label: "启用表范围", to: "/connections/enabled-tables" },
      { group: "数据加工", id: "modeling-products", label: "数据产品", to: "/modeling/products" },
      { group: "数据加工", id: "modeling-runs", label: "加工运行", to: "/modeling/runs" },
      { group: "业务上下文", id: "semantic-catalog", label: "语义资产", to: "/catalog" },
      { group: "业务上下文", id: "semantic-wiki", label: "业务 Wiki", to: "/wiki" },
      { group: "业务上下文", id: "semantic-skills", label: "业务 Skill", to: "/skills" },
      { group: "业务上下文", id: "semantic-metrics", label: "指标清单", to: "/metrics" },
      { group: "语义发布", id: "publish-workbench", label: "发布工作台", to: "/publish/workbench" },
      { group: "语义发布", id: "publish-history", label: "发布记录", to: "/publish/history" },
      { group: "质量评测", id: "eval-cases", label: "评测用例", to: "/eval/cases" },
      { group: "质量评测", id: "eval-runs", label: "运行历史", to: "/eval/runs" },
      { group: "质量评测", id: "eval-monitor", label: "趋势监控", to: "/eval/monitor" },
      { group: "质量评测", id: "eval-field-questions", label: "现场提问", to: "/eval/field-questions" },
      { group: "质量评测", id: "eval-security-candidates", label: "安全评测候选", to: "/eval/security-candidates" },
      { group: "访问治理", id: "admin-agents", label: "Agent", to: "/admin/agents" },
      { group: "访问治理", id: "admin-tokens", label: "Token 凭据", to: "/admin/tokens" },
      { group: "访问治理", id: "admin-roles", label: "角色权限", to: "/admin/roles" },
      { group: "访问治理", id: "admin-row-policies", label: "行权限视图", to: "/admin/row-policies" },
      { group: "访问治理", id: "admin-access-map", label: "访问关系图", to: "/admin/access-map" },
      { group: "访问治理", id: "admin-audit", label: "访问日志", to: "/admin/audit" },
      { group: "访问治理", id: "admin-mcp-playground", label: "MCP 调试台", to: "/admin/mcp-playground" },
      { group: "访问治理", id: "admin-config-audit", label: "配置审计", to: "/admin/config-audit" },
      { group: "系统设置", id: "admin-branding", label: "品牌外观", to: "/admin/branding" },
      { group: "系统设置", id: "admin-accounts", label: "登录账户", to: "/admin/accounts" },
      { group: "系统设置", id: "admin-version", label: "版本信息", to: "/admin/version" }
    ]);
  });

  it("every path is unique across navGroups items", () => {
    const paths = navGroups.flatMap((g) => g.items.map((i) => i.to));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("no navGroups item uses an obsolete 06-navigation-ia.md path", () => {
    const forbiddenPaths = ["/onboarding", "/connections/whitelist"];
    const allPaths = navGroups.flatMap((g) => g.items.map((i) => i.to));
    for (const path of forbiddenPaths) {
      expect(allPaths).not.toContain(path);
    }
  });

  it("SC-02 侧栏「登录账户」指向 /admin/accounts，旧路径不再是侧栏目标", () => {
    const accounts = navGroups
      .flatMap((g) => g.items)
      .find((item) => item.id === "admin-accounts");
    expect(accounts?.label).toBe("登录账户");
    expect(accounts?.to).toBe("/admin/accounts");
    // 当前页高亮这条。
    expect(accounts?.active("/admin/accounts")).toBe(true);
    expect(accounts?.active("/admin/other")).toBe(false);

    const allPaths = navGroups.flatMap((g) => g.items.map((i) => i.to));
    expect(allPaths).not.toContain("/admin/admins");
  });

  it("every nav item has a non-empty description for command palette context", () => {
    for (const group of navGroups) {
      for (const item of group.items) {
        expect(typeof item.description).toBe("string");
        expect((item.description ?? "").trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps command palette descriptions aligned with the approved PageHeader copy", () => {
    const descriptions = new Map(
      navGroups.flatMap((group) => group.items).map((item) => [item.id, item.description])
    );
    expect(Object.fromEntries(descriptions)).toEqual({
      overview: "确认系统可用，处理当前待办。",
      "ops-calls": "准实时查看 MCP 工具调用量、成败与请求时效。",
      "connections-overview": "管理数据库连接、Schema 与 Schema Manifest，并查看连通性和本地目录同步状态。",
      "connections-enabled-tables": "配置各连接进入语义层的表范围，并审阅保存前变更。",
      "modeling-products": "查看数据产品、发布状态和数据时效。",
      "modeling-runs": "追踪加工进度，定位失败步骤和日志。",
      "semantic-catalog": "管理表、字段、指标、分群与关联等结构化语义资产。",
      "semantic-wiki": "管理业务口径、指标说明与分析指引等业务文档。",
      "semantic-skills": "查看受治理的业务 Skill 资产及其发布状态与角色授权。",
      "semantic-metrics": "管理业务指标定义、计算口径、数据绑定与认证状态。",
      "publish-workbench": "审阅并校验语义与 Wiki 变更，同步索引后使其对 Agent 生效。",
      "publish-history": "查看历次语义发布的变更范围、执行结果与操作记录。",
      "eval-cases": "管理数据问答与语义质量的评测用例及预期结果。",
      "eval-runs": "查看评测运行记录、通过率、结果明细与失败诊断。",
      "eval-monitor": "监控评测通过率、失败集中度与质量漂移趋势。",
      "eval-field-questions": "审定访问日志里反复出现的业务问法，补问法后收成评测用例。",
      "eval-security-candidates": "从访问拒绝日志中提取权限与数据隔离场景，审定后转为安全评测用例。",
      "admin-governance": "查看 Agent、Token、数据表的活跃率，以及 WebUI 页面访问情况。",
      "admin-ops-steps": "按操作号查看进行中、已结束的运维步骤及写入降级。",
      "admin-agents": "管理 Agent 身份、角色、Token 及数据访问边界。",
      "admin-tokens": "全局查看、签发与定向吊销 Agent 访问凭据。",
      "admin-roles": "管理角色的数据库连接、数据表与 MCP 工具授权范围。",
      "admin-row-policies": "按表反查角色的行策略与 Agent 的最终行约束。",
      "admin-access-map": "查看授权路径与实际访问路径的对应关系。",
      "admin-audit": "按问询和工具调用追溯 Agent 访问行为、权限裁决与执行耗时。",
      "admin-mcp-playground": "检查 Agent 能不能连上，或者能不能查某张表。",
      "admin-config-audit": "查看各类配置与内容资产的写入记录、变更内容和操作者。",
      "admin-branding": "配置客户 Logo、产品名称与品牌副标题。",
      "admin-accounts": "管理 WebUI 登录账户，并配置所有者或运维角色。",
      "admin-version": "查看产品版本、构建提交和随包 KTX 版本。"
    });
  });

  it("nav item keywords (when present) never contain an empty string", () => {
    for (const group of navGroups) {
      for (const item of group.items) {
        if (item.keywords === undefined) continue;
        expect(Array.isArray(item.keywords)).toBe(true);
        for (const kw of item.keywords) {
          expect(typeof kw).toBe("string");
          expect(kw.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("nav item descriptions fit within the command palette single-line budget", () => {
    const DESCRIPTION_CHAR_BUDGET = 96;
    for (const group of navGroups) {
      for (const item of group.items) {
        const value = item.description ?? "";
        let width = 0;
        for (const ch of value) {
          width += /[\u3400-\u9fff\uf900-\ufaff]/.test(ch) ? 2 : 1;
        }
        expect(width, `description for "${item.label}" is too long`).toBeLessThanOrEqual(
          DESCRIPTION_CHAR_BUDGET
        );
      }
    }
  });

  describe("findGroupIdForPathname", () => {
    it("returns undefined for routes outside the sidebar IA", () => {
      expect(findGroupIdForPathname("/help")).toBeUndefined();
      expect(findGroupIdForPathname("/not-a-real-route")).toBeUndefined();
    });

    it("returns the owning group id for representative routes", () => {
      expect(findGroupIdForPathname("/overview")).toBe("runtime-status");
      expect(findGroupIdForPathname("/ops/calls")).toBe("runtime-status");
      expect(findGroupIdForPathname("/admin/usage")).toBe("runtime-status");
      expect(findGroupIdForPathname("/admin/ops-steps")).toBe("runtime-status");
      expect(findGroupIdForPathname("/connections")).toBe("connections");
      expect(findGroupIdForPathname("/connections/enabled-tables")).toBe("connections");
      expect(findGroupIdForPathname("/connections/whitelist")).toBe("connections");
      expect(findGroupIdForPathname("/catalog")).toBe("semantic-modeling");
      expect(findGroupIdForPathname("/catalog/foo/bar/baz")).toBe("semantic-modeling");
      expect(findGroupIdForPathname("/joins/foo/bar/baz")).toBe("semantic-modeling");
      expect(findGroupIdForPathname("/wiki")).toBe("semantic-modeling");
      expect(findGroupIdForPathname("/skills")).toBe("semantic-modeling");
      expect(findGroupIdForPathname("/metrics")).toBe("semantic-modeling");
      expect(findGroupIdForPathname("/publish/workbench")).toBe("publish");
      expect(findGroupIdForPathname("/publish/history")).toBe("publish");
      expect(findGroupIdForPathname("/eval/cases")).toBe("evaluation");
      expect(findGroupIdForPathname("/eval/runs/abc")).toBe("evaluation");
      expect(findGroupIdForPathname("/eval/monitor")).toBe("evaluation");
      expect(findGroupIdForPathname("/admin/agents")).toBe("governance");
      expect(findGroupIdForPathname("/admin/tokens")).toBe("governance");
      expect(findGroupIdForPathname("/admin/roles")).toBe("governance");
      expect(findGroupIdForPathname("/admin/audit")).toBe("governance");
      expect(findGroupIdForPathname("/admin/mcp-playground")).toBe("governance");
      expect(findGroupIdForPathname("/admin/config-audit")).toBe("governance");
      expect(findGroupIdForPathname("/admin/branding")).toBe("system-settings");
      expect(findGroupIdForPathname("/admin/accounts")).toBe("system-settings");
      expect(findGroupIdForPathname("/admin/version")).toBe("system-settings");
    });
  });
});
