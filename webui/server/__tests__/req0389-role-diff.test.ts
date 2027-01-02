/**
 * REQ-0389 SC-01 / E9 — 仅改备注时预览和保存不得因键序重排产生虚假的授权差异。
 *
 * v2 合法既有原件允许 `description`、`allow`、`permission_model_version` 排列；
 * 仅传 description 时拟落盘角色必须保留 existing 的原键序（缺失 description 时
 * 在末尾新增），不得把 allow 重排到 permission_model_version 之后导致 diff 显示
 * 大量授权变更。同时 v1 迁移仍须执行，不得绕过校验。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const DIFF_ACCESS_YAML = `roles:
  v2_ordered_role:
    description: Original v2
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
        - sl_validate
        - wiki_search
      ops:
        - tools:
            - gov_semantic_publish
          asset_kinds:
            - semantic
            - publish
          connections:
            - mysql-aliyun
    permission_model_version: 2
  no_description_role:
    allow:
      connections:
        - mysql-aliyun
      tools:
        - sl_validate
    permission_model_version: 2
  v1_migration_role:
    description: Original v1
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - sl_validate
users:
  - id: v2_agent
    name: V2 Agent
    role: v2_ordered_role
    enabled: true
    tokens: []
defaults:
  deny_tools:
    - sql_execution
    - sql_dialect_notes
`;

type PersistedRole = {
  description?: string;
  permission_model_version?: number;
  allow?: Record<string, unknown>;
};

let projectRoot: string;
let prevRoot: string | undefined;

async function makeProject(yamlContent = DIFF_ACCESS_YAML) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0389-diff-"));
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
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yamlContent, "utf8");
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

async function readAccessYaml(): Promise<string> {
  return readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
}

function roleBlockLines(yamlText: string, roleId: string): string[] {
  const lines = yamlText.split("\n");
  const start = lines.findIndex((line) => line === `  ${roleId}:`);
  if (start === -1) throw new Error(`role ${roleId} not found`);
  const block: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() && !line.startsWith("    ")) break;
    block.push(line);
  }
  return block;
}

function topLevelKeyOrder(yamlText: string, roleId: string): string[] {
  return roleBlockLines(yamlText, roleId)
    .filter((line) => /^    [A-Za-z_]+:/.test(line))
    .map((line) => line.trim().split(":")[0]);
}

function changedDiffLines(diff: string): string[] {
  return diff.split("\n").filter((line) => line.startsWith("+") || line.startsWith("-"));
}

function contextDiffLines(diff: string): string[] {
  return diff.split("\n").filter((line) => line.startsWith(" ")).map((line) => line.slice(1));
}

function reconstructedLines(diff: string, side: "old" | "new"): string {
  const prefix = side === "old" ? "-" : "+";
  return diff.split("\n")
    .filter((line) => line.startsWith(" ") || line.startsWith(prefix))
    .map((line) => line.slice(1))
    .join("\n");
}

function persistedRole(yamlText: string, roleId: string): PersistedRole | undefined {
  const parsed = parseYaml(yamlText) as { roles?: Record<string, PersistedRole> };
  return parsed.roles?.[roleId];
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

describe("REQ-0389 E9 角色备注 diff 与键序", () => {
  it("v2 原件（description, allow, permission_model_version）仅改备注时预览无授权重排", async () => {
    const beforeRaw = await readAccessYaml();
    const beforeRole = persistedRole(beforeRaw, "v2_ordered_role");
    expect(topLevelKeyOrder(beforeRaw, "v2_ordered_role"))
      .toEqual(["description", "allow", "permission_model_version"]);

    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/v2_ordered_role",
        payload: { dryRun: true, patch: { description: "Changed v2" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposedYaml = dry.json().data.proposedYaml as string;
      const changed = changedDiffLines(dry.json().data.diff as string);
      expect(changed).toEqual([
        "-    description: Original v2",
        "+    description: Changed v2"
      ]);
      expect(changed.join("\n")).not.toContain("allow");
      expect(changed.join("\n")).not.toContain("permission_model_version");
      expect(topLevelKeyOrder(proposedYaml, "v2_ordered_role"))
        .toEqual(["description", "allow", "permission_model_version"]);
      expect(persistedRole(proposedYaml, "v2_ordered_role")?.allow).toEqual(beforeRole?.allow);

      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/v2_ordered_role",
        payload: {
          dryRun: false,
          version: dry.json().data.version,
          patch: { description: "Changed v2" }
        }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      const afterRaw = await readAccessYaml();
      expect(topLevelKeyOrder(afterRaw, "v2_ordered_role"))
        .toEqual(["description", "allow", "permission_model_version"]);
      const afterRole = persistedRole(afterRaw, "v2_ordered_role");
      expect(afterRole?.description).toBe("Changed v2");
      expect(afterRole?.allow).toEqual(beforeRole?.allow);
      expect(afterRaw).toContain("gov_semantic_publish");
      expect(afterRaw).not.toContain("ops_semantic_publish");
    } finally {
      await app.close();
    }
  });

  it("原件缺失 description 键时保留原键序并在末尾新增说明", async () => {
    const beforeRaw = await readAccessYaml();
    const beforeRole = persistedRole(beforeRaw, "no_description_role");
    expect(topLevelKeyOrder(beforeRaw, "no_description_role"))
      .toEqual(["allow", "permission_model_version"]);

    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/no_description_role",
        payload: { dryRun: true, patch: { description: "Added description" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposedYaml = dry.json().data.proposedYaml as string;
      expect(topLevelKeyOrder(proposedYaml, "no_description_role"))
        .toEqual(["allow", "permission_model_version", "description"]);
      expect(persistedRole(proposedYaml, "no_description_role")?.allow).toEqual(beforeRole?.allow);
      const diff = dry.json().data.diff as string;
      const changed = changedDiffLines(diff);
      expect(changed).toEqual(["+    description: Added description"]);
      expect(reconstructedLines(diff, "old")).toBe(beforeRaw);
      expect(reconstructedLines(diff, "new")).toBe(proposedYaml);
      expect(contextDiffLines(diff)).toContain("  v1_migration_role:");
      expect(contextDiffLines(diff)).toContain("    description: Original v1");

      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/no_description_role",
        payload: {
          dryRun: false,
          version: dry.json().data.version,
          patch: { description: "Added description" }
        }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      const afterRaw = await readAccessYaml();
      expect(topLevelKeyOrder(afterRaw, "no_description_role"))
        .toEqual(["allow", "permission_model_version", "description"]);
      expect(persistedRole(afterRaw, "no_description_role")?.description).toBe("Added description");
    } finally {
      await app.close();
    }
  });

  it("v1 原件仅改备注仍执行迁移，不因键序保持绕过 v1 迁移", async () => {
    const beforeRaw = await readAccessYaml();
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/v1_migration_role",
        payload: { dryRun: true, patch: { description: "Migrated only description" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposedYaml = dry.json().data.proposedYaml as string;
      const proposed = parseYaml(proposedYaml) as {
        roles: Record<string, PersistedRole>;
      };
      expect(proposed.roles.v1_migration_role.permission_model_version).toBe(2);
      const selectors = proposed.roles.v1_migration_role.allow?.tableSelectors as Array<Record<string, unknown>>;
      expect(selectors?.[0]?.row_access).toBe("all");
      expect(proposed.roles.v1_migration_role.description).toBe("Migrated only description");
      const diff = dry.json().data.diff as string;
      const changed = changedDiffLines(diff);
      expect(changed).toContain("-    description: Original v1");
      expect(changed).toContain("+    description: Migrated only description");
      expect(changed).toContain("+          row_access: all");
      expect(changed).toContain("+    permission_model_version: 2");
      expect(reconstructedLines(diff, "old")).toBe(beforeRaw);
      expect(reconstructedLines(diff, "new")).toBe(proposedYaml);
    } finally {
      await app.close();
    }
  });

  it("v2 说明改为多行时 diff 精确展示说明行，后续角色与授权行保持上下文", async () => {
    const beforeRaw = await readAccessYaml();
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/v2_ordered_role",
        payload: { dryRun: true, patch: { description: "Changed v2\nsecond line" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposedYaml = dry.json().data.proposedYaml as string;
      const diff = dry.json().data.diff as string;
      expect(changedDiffLines(diff)).toEqual([
        "-    description: Original v2",
        "+    description: |-",
        "+      Changed v2",
        "+      second line"
      ]);
      expect(reconstructedLines(diff, "old")).toBe(beforeRaw);
      expect(reconstructedLines(diff, "new")).toBe(proposedYaml);
      const context = contextDiffLines(diff);
      expect(context).toContain("    allow:");
      expect(context).toContain("        - mysql-aliyun");
      expect(context).toContain("    permission_model_version: 2");
      expect(context).toContain("  v1_migration_role:");
      const proposed = parseYaml(proposedYaml) as { roles: Record<string, PersistedRole> };
      expect(proposed.roles.v2_ordered_role.description).toBe("Changed v2\nsecond line");
    } finally {
      await app.close();
    }
  });

  it("多行说明改回单行时 diff 精确展示被替换的说明行，后续角色与授权行保持上下文", async () => {
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:
  multiline_role:
    description: |-
      Line one
      Line two
      Line three
    allow:
      connections:
        - mysql-aliyun
      tools:
        - sl_validate
    permission_model_version: 2
users: []
defaults:
  deny_tools:
    - sql_execution
`,
      "utf8"
    );
    const beforeRaw = await readAccessYaml();
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/multiline_role",
        payload: { dryRun: true, patch: { description: "Single line" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposedYaml = dry.json().data.proposedYaml as string;
      const diff = dry.json().data.diff as string;
      expect(changedDiffLines(diff)).toEqual([
        "-    description: |-",
        "+    description: Single line",
        "-      Line one",
        "-      Line two",
        "-      Line three"
      ]);
      expect(reconstructedLines(diff, "old")).toBe(beforeRaw);
      expect(reconstructedLines(diff, "new")).toBe(proposedYaml);
      const context = contextDiffLines(diff);
      expect(context).toContain("    allow:");
      expect(context).toContain("    permission_model_version: 2");
      const proposed = parseYaml(proposedYaml) as { roles: Record<string, PersistedRole> };
      expect(proposed.roles.multiline_role.description).toBe("Single line");
    } finally {
      await app.close();
    }
  });
});
