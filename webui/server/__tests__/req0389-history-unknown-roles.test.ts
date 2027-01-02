/**
 * REQ-0389 SC-04 — 普通写入口的历史未分类工具边界与预演错误不吞。
 *
 * 覆盖：
 *   - 仅含历史未分类工具的正式角色：明确的纯 description 补丁可保存备注且
 *     原件 allow 原样保留，运行时 ACL 仍整角色拒绝（未分类工具不会被执行）；
 *   - 空 patch / 非法 description 类型不得触发历史未分类例外；
 *   - ACL 预演失败不得被「仅含未知工具」条件吞掉（选择器零匹配、未声明连接、
 *     缺失行策略模板等错误仍返回 400）；
 *   - 已登记但不在策略已知列表的别名（ops_role_apply）不算历史未分类，纯备注
 *     保存也拒绝。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import type { Identity } from "../proxy/identity";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ACCESS_YAML = `roles:
  only_unknown_role:
    description: Only unknown
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: all
      tools:
        - unknown_custom_x
  only_unknown_zero_match:
    description: Zero match
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - missing_table
          row_access: all
      tools:
        - unknown_custom_x
  only_unknown_undeclared_connection:
    description: Undeclared connection
    permission_model_version: 2
    allow:
      connections:
        - other-conn
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: all
      tools:
        - unknown_custom_x
  registered_alias_role:
    description: Registered alias in tools
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: all
      tools:
        - lucy_query
        - ops_role_apply
  mixed_unknown_alias_role:
    description: Mixed unknown and known aliases
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: all
      tools:
        - lucy_query
        - sl_validate
        - unknown_custom_x
        - unknown_custom_x
users:
  - id: only_unknown_agent
    name: Only Unknown Agent
    role: only_unknown_role
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;

type PersistedRole = {
  description?: string;
  allow?: {
    connections?: string[];
    tableSelectors?: unknown[];
    tools?: string[];
  };
};

let projectRoot: string;
let prevRoot: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0389-history-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`,
    "utf8"
  );
  return root;
}

async function persistedRole(roleId: string): Promise<PersistedRole | undefined> {
  const raw = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
  const parsed = parseYaml(raw) as { roles?: Record<string, PersistedRole> };
  return parsed.roles?.[roleId];
}

function identity(userId: string): Identity {
  return { userId, tokenLabel: "req0389", tokenHashPrefix: "req0389" };
}

beforeEach(async () => {
  projectRoot = await makeProject();
  prevRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("REQ-0389 SC-04 普通入口：历史未分类工具的备注编辑边界", () => {
  it("仅含未知工具的正式角色：纯 description 补丁可保存且原件保留，运行时仍整角色拒绝", async () => {
    const before = await persistedRole("only_unknown_role");
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/only_unknown_role",
        payload: { dryRun: true, patch: { description: "Renamed only unknown" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      expect(dry.json().data.proposedYaml).toContain("unknown_custom_x");

      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/only_unknown_role",
        payload: { dryRun: false, patch: { description: "Renamed only unknown" } }
      });
      expect(committed.statusCode, committed.payload).toBe(200);

      const after = await persistedRole("only_unknown_role");
      expect(after?.description).toBe("Renamed only unknown");
      expect(after?.allow).toEqual(before?.allow);
      expect(after?.allow?.tools).toEqual(["unknown_custom_x"]);

      const acl = await import("../proxy/acl.js");
      await acl.commitEffectivePolicy();
      await expect(acl.check(identity("only_unknown_agent"), "unknown_custom_x", {}))
        .resolves.toEqual({ allowed: false, reason: "tool_unclassified:unknown_custom_x" });
      await expect(acl.check(identity("only_unknown_agent"), "lucy_query", {}))
        .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:only_unknown_role" });
    } finally {
      await app.close();
    }
  });

  it("空 patch 与非法 description 类型不得触发历史未分类例外", async () => {
    const app = buildServer();
    await app.ready();
    try {
      for (const patch of [{}, { description: 123 }, { description: null }]) {
        const res = await app.inject({
          method: "PATCH",
          url: "/api/admin/roles/only_unknown_role",
          payload: { dryRun: true, patch }
        });
        expect(res.statusCode, `${JSON.stringify(patch)} -> ${res.payload}`).toBe(400);
        expect(res.json().error.code).toBe("INVALID_ROLE");
      }
    } finally {
      await app.close();
    }
  });

  it("预演不吞掉选择器零匹配、未声明连接与缺失行策略模板等错误", async () => {
    const app = buildServer();
    await app.ready();
    try {
      for (const roleId of [
        "only_unknown_zero_match",
        "only_unknown_undeclared_connection"
      ]) {
        const res = await app.inject({
          method: "PATCH",
          url: `/api/admin/roles/${roleId}`,
          payload: { dryRun: true, patch: { description: "should not pass" } }
        });
        expect(res.statusCode, `${roleId} -> ${res.payload}`).toBe(400);
        expect(res.json().error).toBeDefined();
      }
    } finally {
      await app.close();
    }
  });

  it("缺失行策略模板的角色纯改备注仍返回 400，不被历史未分类例外吞掉", async () => {
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:
  only_unknown_missing_template:
    description: Missing template
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: scoped
          row_policy:
            template: missing_template
      tools:
        - unknown_custom_x
users: []
defaults:
  deny_tools: []
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/only_unknown_missing_template",
        payload: { dryRun: true, patch: { description: "should not pass" } }
      });
      expect(res.statusCode, res.payload).toBe(400);
      expect(res.json().error).toBeDefined();
    } finally {
      await app.close();
    }
  });

  it("已登记但不在策略已知列表的别名不算历史未分类，纯备注保存也拒绝", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/registered_alias_role",
        payload: { dryRun: true, patch: { description: "alias rename" } }
      });
      expect(res.statusCode, res.payload).toBe(400);
      expect(res.json().error.code).toBe("INVALID_ROLE");
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 SC-04/E7 GET 角色详情：基于原件的 unclassifiedTools 名单", () => {
  it("仅含历史未分类工具的原件返回该名单，不依赖 /api/admin/mcp-tools 目录", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/admin/roles/only_unknown_role"
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.json().data.unclassifiedTools).toEqual(["unknown_custom_x"]);
    } finally {
      await app.close();
    }
  });

  it("混合角色只列出真正未分类工具并去重，已知工具与别名不误报", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/admin/roles/mixed_unknown_alias_role"
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.json().data.unclassifiedTools).toEqual(["unknown_custom_x"]);
    } finally {
      await app.close();
    }
  });

  it("已登记但不在策略已知列表的别名不算历史未分类，名单为空", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/admin/roles/registered_alias_role"
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.json().data.unclassifiedTools).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
