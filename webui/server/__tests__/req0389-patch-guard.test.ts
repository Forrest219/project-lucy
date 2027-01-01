/**
 * REQ-0389 CR 修复回归：
 * 1. patch.allow 为 null / 数组 / 非对象时必须 400，不得经 mergeStoredOpsForPatch
 *    展开后保留 ops 却静默清空 tools；
 * 2. patch.allow 原值深相同回传 ops（含 gov_semantic_publish 字面量）同时修改 tools
 *    时，ops 必须原样保留，仅真正编辑 ops 时才规范化；
 * 3. splitWalRoleWrite 专用备注入口 GET 省略 baseObjectVersion，仅返回 version；
 *    普通入口保留 baseObjectVersion。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import type { SplitWalRoleWritePort } from "../runtime/split-wal-role-write.js";
import type { YamlAccessConfig } from "../admin/access-config.js";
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

const PATCH_GUARD_ACCESS_YAML = `roles:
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
users:
  - id: pub_agent
    name: Pub Agent
    role: pub_role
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

async function makeProject(yamlContent = PATCH_GUARD_ACCESS_YAML) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0389-guard-"));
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

describe("REQ-0389 CR 残缺 malformed patch.allow 必须 400", () => {
  it("null、数组与非对象 patch.allow 在 dryRun 与提交均返回 400 且不清空工具", async () => {
    const before = await persistedRole("ops_plus_wiki");
    const app = buildServer();
    await app.ready();
    try {
      const malformed: unknown[] = [null, [], ["wiki_search"], "wiki_search", 7, true];
      for (const badAllow of malformed) {
        for (const dryRun of [true, false]) {
          const res = await app.inject({
            method: "PATCH",
            url: "/api/admin/roles/ops_plus_wiki",
            payload: { dryRun, patch: { description: "malformed", allow: badAllow } }
          });
          expect(res.statusCode, `${JSON.stringify(badAllow)} dryRun=${dryRun}: ${res.payload}`).toBe(400);
          expect(res.json().error.code).toBe("BAD_REQUEST");
        }
      }
      const after = await persistedRole("ops_plus_wiki");
      expect(after).toEqual(before);
      expect(after?.allow?.tools).toEqual(["wiki_search"]);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 CR 未变 ops 原值回传 + tools 变化", () => {
  it("深相同的 ops 回传时保留 gov_semantic_publish 字面量，仅真正改动 ops 才规范化", async () => {
    const before = await persistedRole("pub_role");
    const app = buildServer();
    await app.ready();
    try {
      const echoedOps = before?.allow?.ops;
      expect(echoedOps).toEqual([
        {
          tools: ["gov_semantic_publish"],
          asset_kinds: ["semantic", "publish"],
          connections: ["mysql-aliyun"]
        }
      ]);
      const payload = {
        description: "Shorter tools with echoed ops",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [
            { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
          ],
          tools: ["sl_validate"],
          ops: echoedOps
        }
      };
      const dry = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: true, patch: payload }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposed = parseYaml(dry.json().data.proposedYaml) as {
        roles: Record<string, PersistedRole>;
      };
      expect(proposed.roles.pub_role.allow?.tools).toEqual(["sl_validate"]);
      expect(proposed.roles.pub_role.allow?.ops).toEqual(echoedOps);
      expect(dry.json().data.proposedYaml).toContain("gov_semantic_publish");
      expect(dry.json().data.proposedYaml).not.toContain("ops_semantic_publish");

      const committed = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: false, version: dry.json().data.version, patch: payload }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      const after = await persistedRole("pub_role");
      expect(after?.allow?.tools).toEqual(["sl_validate"]);
      expect(after?.allow?.ops).toEqual(echoedOps);
      expect((after?.allow?.ops?.[0]?.tools as string[])).toEqual(["gov_semantic_publish"]);

      // 对照：真正编辑 ops（改 connections）仍按现行规则规范化为 ops_semantic_publish。
      const editedOps = await app.inject({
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
              tools: ["sl_validate"],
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
      expect(editedOps.statusCode, editedOps.payload).toBe(200);
      const edited = await persistedRole("pub_role");
      expect((edited?.allow?.ops?.[0]?.tools as string[])).toEqual(["ops_semantic_publish"]);
      expect(edited?.allow?.ops?.[0]?.connections).toEqual(["poc-mysql-aliyun"]);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 CR 专用备注入口 GET 白名单与普通入口版本字段", () => {
  function splitPort(yamlContent: string): SplitWalRoleWritePort {
    return {
      readSnapshot: async () => ({
        config: parseYaml(yamlContent) as YamlAccessConfig,
        raw: yamlContent,
        version: "wal-7-split",
        mtimeMs: 1_700_000_000_000,
        policyRev: 7
      }),
      commitDescriptionPatch: vi.fn(async () => ({ kind: "authority_unavailable" }) as never),
      reconcilePendingReceipt: vi.fn(async () => true),
      close: vi.fn()
    };
  }

  it("splitWalRoleWrite 专用入口 GET 省略 baseObjectVersion、保留 version 且 PATCH 白名单不变", async () => {
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: splitPort(PATCH_GUARD_ACCESS_YAML) });
    await app.ready();
    try {
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/pub_role" });
      expect(detail.statusCode, detail.payload).toBe(200);
      expect(detail.json().data.version).toBe("wal-7-split");
      expect(detail.json().data).not.toHaveProperty("baseObjectVersion");

      const withBase = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: true, baseObjectVersion: "v", patch: { description: "x" } }
      });
      expect(withBase.statusCode, withBase.payload).toBe(400);
      expect(withBase.json().error.message).toBe("body.baseObjectVersion is not editable");

      const withAllow = await app.inject({
        method: "PATCH",
        url: "/api/admin/roles/pub_role",
        payload: { dryRun: true, patch: { description: "x", allow: {} } }
      });
      expect(withAllow.statusCode, withAllow.payload).toBe(400);
      expect(withAllow.json().error.message).toBe("patch.allow is not editable");
    } finally {
      await app.close();
    }
  });

  it("普通入口 GET 保留 baseObjectVersion", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/pub_role" });
      expect(detail.statusCode, detail.payload).toBe(200);
      expect(typeof detail.json().data.baseObjectVersion).toBe("string");
      expect(detail.json().data.baseObjectVersion.length).toBeGreaterThan(0);
      expect(typeof detail.json().data.version).toBe("string");
    } finally {
      await app.close();
    }
  });
});
