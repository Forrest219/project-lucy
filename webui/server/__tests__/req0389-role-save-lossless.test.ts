/**
 * REQ-0389 — 角色保存无损与非授权编辑隔离（普通写入口 PATCH /api/admin/roles/:roleId）。
 *
 * SC-01/03：仅改 description（无 patch.allow）时，allow.tools（含 sl_validate、顺序）
 * 与 allow.ops（含 gov_semantic_publish 字面量）逐项保留，proposedYaml 与落盘文件一致。
 * SC-02：patch.allow 存在但省略已有 tools 时 400 BAD_REQUEST，不写入、不清权；
 * 显式完整列表（缩短/撤权）正常生效并走完预演确认。
 * SC-04：含历史未分类工具的角色仅改备注成功且原 allow 原样保留；运行时 ACL 仍
 * fail-closed 拒绝未分类工具；显式编辑仍含未分类项时保持 400。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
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

const ALL_TEMPLATE_SOURCES = [
  "kx_dim_company",
  "kx_dim_financial_item",
  "kx_fact_financial_amount",
  "kx_vw_balance_sheet_detail",
  "kx_vw_cash_flow_statement_detail",
  "kx_vw_income_statement_detail",
  "superstore_orders",
  "superstore_people",
  "superstore_returns"
];
const POC_R1_TEMPLATE_SOURCES = [
  "poc_metric_catalog",
  "poc_app_active_daily",
  "poc_ad_revenue_daily",
  "poc_ad_revenue_by_type_daily",
  "poc_ceo_metric_snapshot"
];
const OPS_EVIDENCE_TEMPLATE_SOURCES = ["ops_calls", "ops_call_tables"];

const LOSS_ACCESS_YAML = `roles:
  pub_role:
    description: Original pub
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
  ops_plus_wiki:
    description: Original ops wiki
    permission_model_version: 2
    allow:
      tools:
        - wiki_search
      ops:
        - tools:
            - gov_semantic_publish
          asset_kinds:
            - semantic
            - publish
          connections:
            - mysql-aliyun
  unknown_tool_role:
    description: Original unknown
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
        - unknown_custom_x
users:
  - id: pub_agent
    name: Pub Agent
    role: pub_role
    enabled: true
    tokens: []
  - id: unknown_agent
    name: Unknown Agent
    role: unknown_tool_role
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
  allow?: {
    connections?: string[];
    tableSelectors?: unknown[];
    tools?: string[];
    ops?: Array<Record<string, unknown>>;
  };
};

let projectRoot: string;
let prevRoot: string | undefined;

async function makeProject(yamlContent = LOSS_ACCESS_YAML) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0389-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "poc-mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "lucy-ops", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
${ALL_TEMPLATE_SOURCES.map((source) => `      - dataforai.${source}`).join("\n")}
  poc-mysql-aliyun:
    driver: mysql
    enabled_tables:
${POC_R1_TEMPLATE_SOURCES.map((source) => `      - data_agent_poc.${source}`).join("\n")}
  lucy-ops:
    driver: sqlite
    readonly: true
    enabled_tables:
${OPS_EVIDENCE_TEMPLATE_SOURCES.map((source) => `      - ${source}`).join("\n")}
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yamlContent, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    `tables:
${ALL_TEMPLATE_SOURCES.map((source) => `  ${source}:\n    table: dataforai.${source}`).join("\n")}
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "poc-mysql-aliyun", "_schema", "data_agent_poc.yaml"),
    `tables:
${POC_R1_TEMPLATE_SOURCES.map((source) => `  ${source}:\n    table: data_agent_poc.${source}`).join("\n")}
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "lucy-ops", "_schema", "main.yaml"),
    `tables:
${OPS_EVIDENCE_TEMPLATE_SOURCES.map((source) => `  ${source}:\n    table: ${source}`).join("\n")}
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

describe("REQ-0389 SC-01/SC-03 普通入口：仅改备注保留 allow 字面量与顺序", () => {
  it("dryRun 与落盘均保留 gov_semantic_publish 字面量及 tools 顺序", async () => {
    const before = await persistedRole("pub_role");
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: true, patch: { description: "Only description" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposed = parseYaml(dry.json().data.proposedYaml) as {
        roles: Record<string, PersistedRole>;
      };
      expect(proposed.roles.pub_role.description).toBe("Only description");
      expect(proposed.roles.pub_role.allow).toEqual(before?.allow);
      expect(dry.json().data.proposedYaml).toContain("gov_semantic_publish");
      expect(dry.json().data.proposedYaml).not.toContain("ops_semantic_publish");
      const changedLines = (dry.json().data.diff as string).split("\n")
        .filter((line) => line.startsWith("+") || line.startsWith("-"));
      expect(changedLines.join("\n")).toContain("Only description");
      expect(changedLines.join("\n")).not.toContain("tools:");

      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: {
          dryRun: false,
          version: dry.json().data.version,
          patch: { description: "Only description" }
        }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      const after = await persistedRole("pub_role");
      expect(after?.description).toBe("Only description");
      expect(after?.allow).toEqual(before?.allow);
      expect(after?.allow?.tools).toEqual(["sl_validate", "wiki_search"]);
      expect((after?.allow?.ops?.[0]?.tools as string[])).toEqual(["gov_semantic_publish"]);
    } finally {
      await app.close();
    }
  });

  it("显式编辑 allow.ops 时按现行规则规范化落盘（gov_semantic_publish → ops_semantic_publish）", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: {
          dryRun: false,
          patch: {
            description: "Edited ops",
            allow: {
              connections: ["mysql-aliyun"],
              tableSelectors: [
                { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
              ],
              tools: ["sl_validate", "wiki_search"],
              ops: [
                {
                  tools: ["gov_semantic_publish"],
                  asset_kinds: ["semantic", "publish"],
                  connections: ["poc-mysql-aliyun"]
                }
              ]
            }
          }
        }
      });
      expect(res.statusCode, res.payload).toBe(200);
      const after = await persistedRole("pub_role");
      expect((after?.allow?.ops?.[0]?.tools as string[])).toEqual(["ops_semantic_publish"]);
    } finally {
      await app.close();
    }
  });

  it("显式编辑 allow.tools 但省略 allow.ops 时，未改的 ops 字面量仍保留", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: {
          dryRun: false,
          patch: {
            description: "Shorter tools",
            allow: {
              connections: ["mysql-aliyun"],
              tableSelectors: [
                { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
              ],
              tools: ["sl_validate"]
            }
          }
        }
      });
      expect(res.statusCode, res.payload).toBe(200);
      const after = await persistedRole("pub_role");
      expect(after?.allow?.tools).toEqual(["sl_validate"]);
      expect((after?.allow?.ops?.[0]?.tools as string[])).toEqual(["gov_semantic_publish"]);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 SC-02 普通入口：残缺 allow 拒绝静默清权", () => {
  it("省略已有 tools 的 patch.allow 在 dryRun 与提交均返回 400 且不写入", async () => {
    const before = await persistedRole("ops_plus_wiki");
    const app = buildServer();
    await app.ready();
    try {
      for (const dryRun of [true, false]) {
        const res = await app.inject({
          method: "PATCH",
          url: "/api/admin/roles/ops_plus_wiki",
          payload: { dryRun, patch: { description: "edited", allow: {} } }
        });
        expect(res.statusCode, res.payload).toBe(400);
        expect(res.json().error.code).toBe("BAD_REQUEST");
      }
      const after = await persistedRole("ops_plus_wiki");
      expect(after).toEqual(before);
      expect(after?.allow?.tools).toEqual(["wiki_search"]);

      // 原凭据仍可通过运行时 ACL 调用 wiki_search。
      const acl = await import("../proxy/acl.js");
      await acl.commitEffectivePolicy();
      await expect(acl.authorizeAndRewrite(identity("pub_agent"), "wiki_search", { query: "x" }))
        .resolves.toEqual({ allowed: true });
    } finally {
      await app.close();
    }
  });

  it("显式提交合法完整列表（撤除一个工具）经预演与提交正常生效", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const payload = {
        description: "Revoke wiki",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [
            { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
          ],
          tools: ["sl_validate"]
        }
      };
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: true, patch: payload }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: false, version: dry.json().data.version, patch: payload }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      const after = await persistedRole("pub_role");
      expect(after?.allow?.tools).toEqual(["sl_validate"]);
      expect((after?.allow?.ops?.[0]?.tools as string[])).toEqual(["gov_semantic_publish"]);
    } finally {
      await app.close();
    }
  });

  it("预演后授权被他人变更，旧版本提交 409 且不覆盖新权限", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: true, patch: { description: "stale description" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const staleVersion = dry.json().data.version as string;

      const other = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: {
          dryRun: false,
          version: staleVersion,
          patch: {
            allow: {
              connections: ["mysql-aliyun"],
              tableSelectors: [
                { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
              ],
              tools: ["sl_validate"]
            }
          }
        }
      });
      expect(other.statusCode, other.payload).toBe(200);

      const stale = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: false, version: staleVersion, patch: { description: "stale description" } }
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe("VERSION_CONFLICT");
      const after = await persistedRole("pub_role");
      expect(after?.description).toBe("Original pub");
      expect(after?.allow?.tools).toEqual(["sl_validate"]);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 SC-04 普通入口：含历史未分类工具的备注编辑边界", () => {
  it("仅改备注保存成功并原样保留 allow，运行时 ACL 仍拒绝未分类工具", async () => {
    const before = await persistedRole("unknown_tool_role");
    const app = buildServer();
    await app.ready();
    try {
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/unknown_tool_role",
        payload: { dryRun: true, patch: { description: "Renamed unknown" } }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      expect(dry.json().data.proposedYaml).toContain("unknown_custom_x");

      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/unknown_tool_role",
        payload: {
          dryRun: false,
          version: dry.json().data.version,
          patch: { description: "Renamed unknown" }
        }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      const after = await persistedRole("unknown_tool_role");
      expect(after?.description).toBe("Renamed unknown");
      expect(after?.allow).toEqual(before?.allow);
      expect(after?.allow?.tools).toEqual(["lucy_query", "unknown_custom_x"]);

      const acl = await import("../proxy/acl.js");
      await acl.commitEffectivePolicy();
      await expect(acl.authorizeAndRewrite(identity("unknown_agent"), "unknown_custom_x", {}))
        .resolves.toEqual({ allowed: false, reason: "tool_unclassified:unknown_custom_x" });
      await expect(acl.authorizeAndRewrite(identity("unknown_agent"), "lucy_query", {
        connectionId: "mysql-aliyun",
        measures: ["superstore_orders.amount"]
      })).resolves.toMatchObject({ allowed: true });
    } finally {
      await app.close();
    }
  });

  it("显式编辑 allow 后仍含未分类工具时返回 400；显式清理后正常生效", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const rejected = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/unknown_tool_role",
        payload: {
          dryRun: true,
          patch: {
            description: "still unknown",
            allow: {
              connections: ["mysql-aliyun"],
              tableSelectors: [
                { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
              ],
              tools: ["lucy_query", "unknown_custom_x"]
            }
          }
        }
      });
      expect(rejected.statusCode, rejected.payload).toBe(400);
      expect(rejected.json().error.code).toBe("INVALID_ROLE");

      const cleaned = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/unknown_tool_role",
        payload: {
          dryRun: false,
          patch: {
            description: "cleaned",
            allow: {
              connections: ["mysql-aliyun"],
              tableSelectors: [
                { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
              ],
              tools: ["lucy_query"]
            }
          }
        }
      });
      expect(cleaned.statusCode, cleaned.payload).toBe(200);
      const after = await persistedRole("unknown_tool_role");
      expect(after?.allow?.tools).toEqual(["lucy_query"]);
    } finally {
      await app.close();
    }
  });
});
