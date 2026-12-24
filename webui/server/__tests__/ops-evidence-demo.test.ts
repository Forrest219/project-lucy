/**
 * Spec 149 §6.1 / WO T8 — Docker demo 模板的演示运维问数 Agent。
 *
 * 覆盖：SC-15。断言只读**模板文件**，不依赖已有 `lucy-demo-data` 卷。
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { OPS_EVIDENCE_SOURCE_NAMES } from "../ops-evidence/contract";
import { ROLE_TEMPLATES } from "../admin/role-templates";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ACCESS_YAML_PATH = path.join(
  REPO_ROOT,
  "examples/docker-demo/project-template/webui/config/access.yaml"
);

interface DemoAccessConfig {
  roles: Record<string, {
    description?: string;
    permission_model_version?: number;
    allow?: {
      connections?: string[];
      source_scope?: string;
      tableSelectors?: Array<{ connection?: string; schema?: string; names?: string[]; row_access?: string }>;
      tools?: string[];
      ops?: Array<{ tools?: string[]; asset_kinds?: string[]; connections?: string[] }>;
    };
  }>;
  users: Array<{
    id: string;
    name?: string;
    enabled?: boolean;
    tokens?: Array<{ hash?: string; label?: string }>;
    role?: string;
    roles?: string[];
  }>;
}

describe("Spec 149 §6.1 — Docker demo 模板", () => {
  it("SC-15: 存在 demo_ops 与只授权 lucy-ops 的正式 Role", async () => {
    const raw = await readFile(ACCESS_YAML_PATH, "utf8");
    const config = parse(raw) as DemoAccessConfig;

    const opsRole = config.roles.lucy_ops_reader;
    expect(opsRole, "demo 模板必须带同名正式 Role").toBeDefined();
    expect(opsRole.allow?.connections).toEqual(["lucy-ops"]);
    expect(opsRole.allow?.source_scope).toBeUndefined();
    expect(opsRole.allow?.tableSelectors).toHaveLength(1);
    expect(opsRole.allow?.tableSelectors?.[0].connection).toBe("lucy-ops");
    expect(opsRole.allow?.tableSelectors?.[0].schema).toBe("main");
    // 存量 demo 12 表不自动扩到 16；新装模板才含全部 sourceName。
    expect(opsRole.allow?.tableSelectors?.[0].names).toEqual([
      "ops_calls",
      "ops_call_tables",
      "ops_agents",
      "ops_tokens",
      "ops_agent_activity",
      "ops_question_kpi_agents",
      "ops_grant_paths",
      "ops_access_paths",
      "ops_edge_signals",
      "ops_map_nodes",
      "ops_map_meta",
      "ops_table_adoption"
    ]);
    expect(opsRole.allow?.tableSelectors?.[0].names).not.toEqual([...OPS_EVIDENCE_SOURCE_NAMES]);
    expect(opsRole.allow?.tableSelectors?.[0].names).toContain("ops_agents");
    // 四个只读通道工具。
    for (const tool of ["wiki_search", "wiki_get", "skill_search", "skill_get"]) {
      expect(opsRole.allow?.tools, tool).toContain(tool);
    }

    const demoOps = config.users.find((user) => user.id === "demo_ops");
    expect(demoOps, "demo 模板必须带演示运维问数 Agent").toBeDefined();
    expect(demoOps?.role).toBe("lucy_ops_reader");
    expect(demoOps?.tokens?.[0].label).toBe("demo-ops");
    expect(demoOps?.tokens?.[0].hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("SC-15: demo_readonly 仍只有三张示例表，lucy_admin 的星号不变", async () => {
    const raw = await readFile(ACCESS_YAML_PATH, "utf8");
    const config = parse(raw) as DemoAccessConfig;

    const demoReadonly = config.roles.demo_readonly;
    expect(demoReadonly.allow?.connections).toEqual(["demo-mysql"]);
    expect(demoReadonly.allow?.tableSelectors?.[0].names).toEqual([
      "superstore_orders",
      "superstore_returns",
      "superstore_people"
    ]);

    const admin = config.roles.lucy_admin;
    expect(admin.allow?.connections).toEqual(["*"]);
    expect(admin.allow?.source_scope).toBe("catalog_bound");
  });

  it("SC-15: 明文 Token 不进仓库（模板只存哈希）", async () => {
    const raw = await readFile(ACCESS_YAML_PATH, "utf8");
    expect(raw).not.toContain("lucy-demo-ops-token");
  });
});

describe("REQ-0161 §2/§4 — lucy_config 配置运维种子与参考模板", () => {
  it("正式 Role 两条 scope（governance/semantic）绑定 demo-mysql，demo_config 只绑定且无凭据", async () => {
    const raw = await readFile(ACCESS_YAML_PATH, "utf8");
    const config = parse(raw) as DemoAccessConfig;

    const configRole = config.roles.lucy_config;
    expect(configRole, "demo 模板必须带 lucy_config 正式 Role").toBeDefined();
    // 纯配置 Role：省略数据面 tools、数据连接与通配符（REQ-0161 §4）。
    expect(configRole.allow?.tools).toBeUndefined();
    expect(configRole.allow?.connections).toBeUndefined();
    expect(configRole.allow?.tableSelectors).toBeUndefined();
    expect(configRole.allow?.source_scope).toBeUndefined();
    expect(configRole.allow?.ops).toEqual([
      {
        tools: ["lucy_ops_connection_tables"],
        asset_kinds: ["governance"],
        connections: ["demo-mysql"]
      },
      {
        tools: ["lucy_ops_source_import"],
        asset_kinds: ["semantic"],
        connections: ["demo-mysql"]
      }
    ]);

    const demoConfig = config.users.find((user) => user.id === "demo_config");
    expect(demoConfig, "demo 模板必须带演示配置运维 Agent").toBeDefined();
    expect(demoConfig?.role).toBe("lucy_config");
    expect(demoConfig?.roles).toBeUndefined();
    expect(demoConfig?.enabled).toBe(true);
    // 初始无凭据，由所有者在现有 Token 管理入口按实例签发。
    expect(demoConfig?.tokens).toEqual([]);
  });

  it("参考模板只含两条 scope 的 grant，授权连接待实例选择（模板无连接）", () => {
    const template = ROLE_TEMPLATES.lucy_config;
    expect(template, "role-templates 必须带 lucy_config 参考模板").toBeDefined();
    // 纯配置模板：省略数据面 tools、数据连接与通配符（REQ-0161 §4）。
    expect(template.allow?.tools).toBeUndefined();
    expect(template.allow?.connections).toBeUndefined();
    expect(template.allow?.tableSelectors).toBeUndefined();
    expect(template.allow?.source_scope).toBeUndefined();
    expect(template.allow?.ops).toHaveLength(2);
    const [tables, sourceImport] = template.allow?.ops ?? [];
    expect(tables).toEqual({ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] });
    expect(sourceImport).toEqual({ tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"] });
    // 模板 grant 不带连接；现有通用匹配唯有精确连接命中才授权（fail-closed）。
    expect(tables?.connections).toBeUndefined();
    expect(sourceImport?.connections).toBeUndefined();
  });
});
