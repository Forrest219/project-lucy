import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
// Load the route modules during collection. The first 200-table round trip
// otherwise pays for transforming the entire server graph inside its 5s limit.
import { registerRoleRoutes } from "../admin/roles";
import { registerRowPolicyRoutes } from "../admin/row-policy-routes";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * REQ-0172 Wave 1 remainder — SC-01 / SC-02：角色写入口的保存规范化。
 *
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md §1
 * （规范化顺序、精确等价键、落盘与诊断、上限计数），配对 Plan Wave 1。
 *
 * What is asserted here is BEHAVIOUR, not the existence of a function:
 *  - 形状验证之后按同一「精确去重」规则折叠目标角色内联谓词，预览与提交消费
 *    同一份规范化候选（候选摘要天然一致）；
 *  - 值类型、字符串大小写／空白、`in` 的原始有序列表、`eq` 与单值 `in`
 *    保持独立；不同选择器之间不互相折叠；
 *  - 模板引用形态原样保留，不展开、不迁移，只重写目标角色的内联列表；
 *  - 预览与写入成功响应携带可选项 `rowPolicyDiagnostics` 三个计数；
 *  - 去重后真实超 32 条互异谓词仍 fail-closed，detail 只附计数与上限，
 *    不含任何谓词值，且零写入；
 *  - 旧 YAML 不做读时写回：复制只规范化目标角色，源角色字节不动。
 */

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn(() => ({ get: vi.fn(() => undefined), all: vi.fn(() => []), run: vi.fn() })),
    exec: vi.fn(),
    pragma: vi.fn()
  })),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const WIDE_COUNT = 200;
const wideNames = Array.from({ length: WIDE_COUNT }, (_, i) => `wide_table_${String(i).padStart(3, "0")}`);
const FIN_TABLES = ["fin_ledger", ...wideNames];

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
${FIN_TABLES.map((table) => `      - fin.${table}`).join("\n")}
      - fin2.alt_ledger
`;

function schemaYaml(schema: string, tables: string[]): string {
  return `tables:
${tables
  .map(
    (table) => `  ${table}:
    table: ${schema}.${table}
    columns:
      - name: region
      - name: status`
  )
  .join("\n")}
`;
}

const TEMPLATE_BLOCK = `row_policy_templates:
  by_region:
    description: 按大区限定行
    predicates:
      - field: region
        op: eq
        value: East
`;

const LEGACY_DUPLICATED_ROLE_YAML = `  legacy_dup:
    description: legacy duplicated role
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: scoped
          row_policy:
            predicates:
              - { field: region, op: eq, value: East }
              - { field: region, op: eq, value: East }
              - { field: region, op: eq, value: East }
      tools:
        - lucy_query
`;

function accessYaml(options: { roles?: string; templates?: boolean } = {}): string {
  return `${options.templates === false ? "" : TEMPLATE_BLOCK}roles:
${options.roles ?? ""}users:
  - id: agent_a
    name: Agent A
    roles: []
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(accessYamlText: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-save-normalize-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYamlText, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    schemaYaml("fin", FIN_TABLES),
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", "fin2.yaml"),
    schemaYaml("fin2", ["alt_ledger"]),
    "utf8"
  );
  return root;
}

function accessPathOf(root: string): string {
  return path.join(root, "webui", "config", "access.yaml");
}

/** A minimal Admin app — mirrors p1-row-policy-templates.test.ts. */
function buildApp() {
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = {
      session: null,
      admin: {
        id: "admin_a",
        account_uid: "uid_admin_a",
        display_name: "Admin A",
        role: "owner",
        enabled: true,
        created_at: "2026-01-01T00:00:00.000Z"
      },
      stateUnavailable: false,
      authMode: "required"
    };
  });
  return app;
}

async function buildRoleApp(options: { withWizard?: boolean } = {}) {
  const app = buildApp();
  registerRoleRoutes(app);
  registerRowPolicyRoutes(app);
  if (options.withWizard) {
    const { registerRowPolicySetupWizardRoutes } = await import("../admin/row-policy-setup-wizard");
    registerRowPolicySetupWizardRoutes(app);
  }
  await app.ready();
  return app;
}

async function previewRowPolicy(
  app: Awaited<ReturnType<typeof buildRoleApp>>,
  roleId: string,
  role: unknown,
  tables = [{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]
) {
  const res = await app.inject({
    method: "POST",
    url: "/api/admin/roles/preview-row-policy",
    payload: { roleId, role, tables }
  });
  expect({ status: res.statusCode, body: res.json() }).toEqual(
    expect.objectContaining({ status: 200 })
  );
  return res.json().data as {
    ok: boolean;
    confirmation?: unknown;
    rowPolicyDiagnostics?: { inputPredicateCount: number; normalizedPredicateCount: number; duplicatePredicatesRemoved: number };
  };
}

async function previewConfirmation(
  app: Awaited<ReturnType<typeof buildRoleApp>>,
  roleId: string,
  role: unknown,
  tables?: Array<{ connection: string; schema: string; name: string }>
) {
  const data = await previewRowPolicy(app, roleId, role, tables);
  expect(data.ok).toBe(true);
  expect(data.confirmation).toBeDefined();
  return { confirmation: data.confirmation, data };
}

async function storedSelectors(roleId: string) {
  const config = parse(await readFile(accessPathOf(projectRoot), "utf8")) as {
    roles: Record<string, { allow?: { tableSelectors?: Array<Record<string, unknown>> } }>;
  };
  return config.roles[roleId]?.allow?.tableSelectors ?? [];
}

function wideRolePayload(predicates: unknown[], description = "宽角色") {
  return {
    description,
    permission_model_version: 2,
    allow: {
      connections: ["warehouse"],
      tableSelectors: [
        {
          connection: "warehouse",
          schema: "fin",
          names: [...wideNames],
          row_access: "scoped",
          row_policy: { predicates }
        }
      ],
      tools: ["lucy_query"]
    }
  };
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await makeProject(accessYaml({ roles: "" }));
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0172 SC-01 — exactDistinctRowPolicyPredicates 共享精确键", () => {
  it("折叠逐字节重复，保留值类型、大小写、空白与 in 原序", async () => {
    const { exactDistinctRowPolicyPredicates } = await import("../proxy/row-policy");
    const input = [
      { field: "region", op: "eq" as const, value: "1" },
      { field: "region", op: "eq" as const, value: 1 },
      { field: "region", op: "eq" as const, value: true },
      { field: "region", op: "eq" as const, value: "1" }, // 与首项逐字节相同 → 折叠
      { field: "region", op: "in" as const, values: ["1"] }, // 单值 in ≠ eq
      { field: "region", op: "in" as const, values: [1, 2] },
      { field: "region", op: "in" as const, values: [2, 1] }, // 值顺序不同 ≠
      { field: "status", op: "eq" as const, value: "a" },
      { field: "status", op: "eq" as const, value: " a" }, // 空白 ≠
      { field: "status", op: "eq" as const, value: "A" } // 大小写 ≠
    ];
    expect(exactDistinctRowPolicyPredicates(input)).toEqual([
      input[0],
      input[1],
      input[2],
      input[4],
      input[5],
      input[6],
      input[7],
      input[8],
      input[9]
    ]);
  });

  it("数值陷阱不混淆：NaN / ±Infinity / 0 / -0 各自独立，仅逐字重复折叠", async () => {
    const { exactDistinctRowPolicyPredicates } = await import("../proxy/row-policy");
    const specials = [NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -0];
    const input = [
      ...specials.map((value) => ({ field: "n", op: "eq" as const, value })),
      ...specials.map((value) => ({ field: "n", op: "eq" as const, value })) // 全部逐字重复
    ];
    const out = exactDistinctRowPolicyPredicates(input);
    expect(out).toHaveLength(5);
    expect(out.map((predicate) => predicate.value)).toEqual(specials);
  });
});

describe("REQ-0172 SC-01/SC-02 — 200 表宽角色保存规范化", () => {
  it("200 表共享 1 条谓词：预览与提交同一候选，落盘 1 条，二次保存幂等", async () => {
    const app = await buildRoleApp();
    const role = wideRolePayload([{ field: "region", op: "eq", value: "East" }]);

    const preview = await previewConfirmation(app, "wide_role", role, [
      { connection: "warehouse", schema: "fin", name: wideNames[0] }
    ]);
    expect(preview.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 1,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 0
    });

    const create = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "wide_role", role, rowPolicyConfirmation: preview.confirmation }
    });
    expect(create.statusCode).toBe(200);
    expect(create.json().data.written).toBe(true);
    expect(create.json().data.role.sourceCount).toBe(WIDE_COUNT);
    expect(create.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 1,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 0
    });

    const stored = await storedSelectors("wide_role");
    expect(stored).toHaveLength(1);
    expect(stored[0].names).toHaveLength(WIDE_COUNT);
    expect((stored[0].row_policy as { predicates: unknown[] }).predicates).toEqual([
      { field: "region", op: "eq", value: "East" }
    ]);

    // 二次往返：PATCH 仅改描述，候选重新规范化的结果完全一致（幂等）。
    const second = await previewConfirmation(app, "wide_role", {
      description: "第二次保存",
      permission_model_version: 2,
      allow: (parse(await readFile(accessPathOf(projectRoot), "utf8")) as never as {
        roles: Record<string, { allow: unknown }>;
      }).roles.wide_role.allow
    });
    expect(second.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 1,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 0
    });
    const patch = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/wide_role",
      payload: {
        dryRun: false,
        patch: { description: "第二次保存" },
        rowPolicyConfirmation: second.confirmation
      }
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.written).toBe(true);
    expect(patch.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 1,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 0
    });
    const storedAfter = await storedSelectors("wide_role");
    expect((storedAfter[0].row_policy as { predicates: unknown[] }).predicates).toHaveLength(1);
    await app.close();
  });

  it("旧式手工载荷 200 表 × 200 重复谓词：精确折叠后成功，按规范化结果落盘", async () => {
    const app = await buildRoleApp();
    const role = wideRolePayload(
      Array.from({ length: WIDE_COUNT }, () => ({ field: "region", op: "eq", value: "East" })),
      "旧客户端宽角色"
    );

    const preview = await previewConfirmation(app, "wide_role", role, [
      { connection: "warehouse", schema: "fin", name: wideNames[0] }
    ]);
    expect(preview.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: WIDE_COUNT,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: WIDE_COUNT - 1
    });

    const create = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "wide_role", role, rowPolicyConfirmation: preview.confirmation }
    });
    expect(create.statusCode).toBe(200);
    expect(create.json().data.written).toBe(true);
    expect(create.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: WIDE_COUNT,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: WIDE_COUNT - 1
    });
    const stored = await storedSelectors("wide_role");
    expect(stored).toHaveLength(1);
    expect((stored[0].row_policy as { predicates: unknown[] }).predicates).toEqual([
      { field: "region", op: "eq", value: "East" }
    ]);
    await app.close();
  });

  it("in/类型/大小写/空白保持独立，旧式 value 数组与 values 互相折叠", async () => {
    const app = await buildRoleApp();
    const predicates = [
      { field: "region", op: "eq", value: "1" },
      { field: "region", op: "eq", value: 1 },
      { field: "region", op: "eq", value: true },
      { field: "region", op: "eq", value: "1" }, // 精确重复
      { field: "region", op: "in", values: ["1"] },
      { field: "region", op: "in", values: [1, 2] },
      { field: "region", op: "in", values: [2, 1] },
      { field: "region", op: "in", values: [1, 2] }, // 精确重复
      { field: "region", op: "in", value: [1, 2] }, // 旧式 value 数组 → 解析后与上同形 → 折叠
      { field: "status", op: "eq", value: "a" },
      { field: "status", op: "eq", value: " a" },
      { field: "status", op: "eq", value: "A" }
    ];
    const role = wideRolePayload(predicates, "类型矩阵");
    const preview = await previewConfirmation(app, "typed_role", role, [
      { connection: "warehouse", schema: "fin", name: wideNames[0] }
    ]);
    expect(preview.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 12,
      normalizedPredicateCount: 9,
      duplicatePredicatesRemoved: 3
    });

    const create = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "typed_role", role, rowPolicyConfirmation: preview.confirmation }
    });
    expect(create.statusCode).toBe(200);
    const stored = await storedSelectors("typed_role");
    expect((stored[0].row_policy as { predicates: unknown[] }).predicates).toEqual([
      { field: "region", op: "eq", value: "1" },
      { field: "region", op: "eq", value: 1 },
      { field: "region", op: "eq", value: true },
      { field: "region", op: "in", values: ["1"] },
      { field: "region", op: "in", values: [1, 2] },
      { field: "region", op: "in", values: [2, 1] },
      { field: "status", op: "eq", value: "a" },
      { field: "status", op: "eq", value: " a" },
      { field: "status", op: "eq", value: "A" }
    ]);
    await app.close();
  });
});

describe("REQ-0172 SC-01 — 作用域隔离与模板引用保留", () => {
  it("模板引用形态原样保留，内联谓词单独精确去重", async () => {
    const app = await buildRoleApp();
    const role = {
      description: "模板加内联",
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["fin_ledger"],
            row_access: "scoped",
            row_policy: {
              template: "by_region",
              predicates: [
                { field: "status", op: "eq", value: "SETTLED" },
                { field: "status", op: "eq", value: "SETTLED" },
                { field: "status", op: "eq", value: "SETTLED" }
              ]
            }
          }
        ],
        tools: ["lucy_query"]
      }
    };
    const preview = await previewConfirmation(app, "tpl_role", role);
    expect(preview.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 3,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 2
    });
    const create = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "tpl_role", role, rowPolicyConfirmation: preview.confirmation }
    });
    expect(create.statusCode).toBe(200);
    const stored = await storedSelectors("tpl_role");
    expect(stored[0].row_policy).toEqual({
      predicates: [{ field: "status", op: "eq", value: "SETTLED" }],
      template: "by_region"
    });
    await app.close();
  });

  it("不同选择器携带同形谓词各自保留：按作用域折叠，不跨选择器合并", async () => {
    const app = await buildRoleApp();
    const role = {
      description: "双 Schema",
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["fin_ledger"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
          },
          {
            connection: "warehouse",
            schema: "fin2",
            names: ["alt_ledger"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
          }
        ],
        tools: ["lucy_query"]
      }
    };
    const preview = await previewConfirmation(app, "scoped_pair", role);
    expect(preview.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 2,
      normalizedPredicateCount: 2,
      duplicatePredicatesRemoved: 0
    });
    const create = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "scoped_pair", role, rowPolicyConfirmation: preview.confirmation }
    });
    expect(create.statusCode).toBe(200);
    const stored = await storedSelectors("scoped_pair");
    expect(stored).toHaveLength(2);
    expect((stored[0].row_policy as { predicates: unknown[] }).predicates).toHaveLength(1);
    expect((stored[1].row_policy as { predicates: unknown[] }).predicates).toHaveLength(1);
    await app.close();
  });
});

describe("REQ-0172 SC-02 — 真实超 32 条互异谓词仍 fail-closed 且计数精确", () => {
  it("32 条互异合法，33 条互异按现行错误码拒绝并附计数与上限，零写入且不含谓词值", async () => {
    const app = await buildRoleApp();
    const makePredicates = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ field: "region", op: "eq", value: `v${i}` }));

    // 32 — 合法上限值。
    const okRole = {
      description: "32 条边界",
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["fin_ledger"],
            row_access: "scoped",
            row_policy: { predicates: makePredicates(32) }
          }
        ],
        tools: ["lucy_query"]
      }
    };
    const okConfirmation = await previewConfirmation(app, "limit_32", okRole);
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "limit_32", role: okRole, rowPolicyConfirmation: okConfirmation.confirmation }
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 32,
      normalizedPredicateCount: 32,
      duplicatePredicatesRemoved: 0
    });

    // 33 — 互异谓词真实超限。dryRun 与 commit 都被拒。
    const overflowRole = {
      ...okRole,
      description: "33 条超限",
      allow: {
        ...okRole.allow,
        tableSelectors: [
          { ...okRole.allow.tableSelectors[0], row_policy: { predicates: makePredicates(33) } }
        ]
      }
    };
    const before = await readFile(accessPathOf(projectRoot), "utf8");
    for (const dryRun of [true, false]) {
      const res = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        payload: { dryRun, roleId: "limit_33", role: overflowRole }
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().ok).toBe(false);
      expect(res.json().error.code).toBe("INVALID_ROLE");
      expect(res.json().error.message).toBe("final_rows_limit_exceeded");
      expect(res.json().error.detail).toEqual({
        reason: "final_rows_limit_exceeded",
        axis: "predicates_per_dnf_arm",
        count: 33,
        limit: 32
      });
      // 计数与上限之外的泄漏检查：detail 不携带任何字段名或谓词值。
      const errorJson = JSON.stringify(res.json().error);
      expect(errorJson).not.toContain("region");
      expect(errorJson).not.toContain("v31");
    }
    // 预览路由同一拒绝形状（规范化在两侧一致发生）。
    const preview = await app.inject({
      method: "POST",
      url: "/api/admin/roles/preview-row-policy",
      payload: {
        roleId: "limit_33",
        role: overflowRole,
        tables: [{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]
      }
    });
    expect(preview.statusCode).toBe(400);
    expect(preview.json().error.code).toBe("INVALID_ROLE");
    expect(preview.json().error.detail).toEqual({
      reason: "final_rows_limit_exceeded",
      axis: "predicates_per_dnf_arm",
      count: 33,
      limit: 32
    });

    // 零写入：access.yaml 逐字节不变。
    expect(await readFile(accessPathOf(projectRoot), "utf8")).toBe(before);
    await app.close();
  });
});

describe("REQ-0172 SC-01/SC-02 — 复制往返与旧配置零迁移", () => {
  it("复制 API 创建的规范化角色：目标落盘仍 1 条", async () => {
    const app = await buildRoleApp();
    const sourceRole = wideRolePayload([{ field: "region", op: "eq", value: "East" }], "复制源");
    const sourceConfirmation = await previewConfirmation(app, "src_role", sourceRole, [
      { connection: "warehouse", schema: "fin", name: wideNames[0] }
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "src_role", role: sourceRole, rowPolicyConfirmation: sourceConfirmation.confirmation }
    });
    expect(created.statusCode).toBe(200);

    const copyCandidate = {
      description: "复制目标",
      permission_model_version: 2,
      allow: (parse(await readFile(accessPathOf(projectRoot), "utf8")) as never as {
        roles: Record<string, { allow: unknown }>;
      }).roles.src_role.allow
    };
    const copyConfirmation = await previewConfirmation(app, "copied_role", copyCandidate, [
      { connection: "warehouse", schema: "fin", name: wideNames[0] }
    ]);
    const copy = await app.inject({
      method: "POST",
      url: "/api/admin/roles/src_role/copy",
      payload: {
        dryRun: false,
        newRoleId: "copied_role",
        description: "复制目标",
        role: copyCandidate,
        rowPolicyConfirmation: copyConfirmation.confirmation
      }
    });
    expect(copy.statusCode).toBe(200);
    expect(copy.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 1,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 0
    });
    const stored = await storedSelectors("copied_role");
    expect((stored[0].row_policy as { predicates: unknown[] }).predicates).toEqual([
      { field: "region", op: "eq", value: "East" }
    ]);
    await app.close();
  });

  it("复制携带旧式重复谓词的存量角色：目标规范落盘，源角色字节不迁移", async () => {
    await rm(projectRoot, { recursive: true, force: true });
    projectRoot = await makeProject(accessYaml({ roles: LEGACY_DUPLICATED_ROLE_YAML }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const before = await readFile(accessPathOf(projectRoot), "utf8");

    const app = await buildRoleApp();
    const copyCandidate = {
      description: "legacy duplicated role",
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["fin_ledger"],
            row_access: "scoped",
            row_policy: {
              predicates: [
                { field: "region", op: "eq", value: "East" },
                { field: "region", op: "eq", value: "East" },
                { field: "region", op: "eq", value: "East" }
              ]
            }
          }
        ],
        tools: ["lucy_query"]
      }
    };
    const copyConfirmation = await previewConfirmation(app, "legacy_copy", copyCandidate);
    expect(copyConfirmation.data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 3,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 2
    });
    const copy = await app.inject({
      method: "POST",
      url: "/api/admin/roles/legacy_dup/copy",
      payload: {
        dryRun: false,
        newRoleId: "legacy_copy",
        role: copyCandidate,
        rowPolicyConfirmation: copyConfirmation.confirmation
      }
    });
    expect(copy.statusCode).toBe(200);
    expect(copy.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 3,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 2
    });

    const config = parse(await readFile(accessPathOf(projectRoot), "utf8")) as {
      roles: Record<string, { allow: { tableSelectors: Array<{ row_policy: { predicates: unknown[] } }> } }>;
    };
    // 目标角色规范化落盘……
    expect(config.roles.legacy_copy.allow.tableSelectors[0].row_policy.predicates).toEqual([
      { field: "region", op: "eq", value: "East" }
    ]);
    // ……但存量源角色零迁移：旧的重复列表原样保留（读时写回被禁止）。
    expect(config.roles.legacy_dup.allow.tableSelectors[0].row_policy.predicates).toHaveLength(3);
    // 除新增角色键外文件无其它改动。
    const afterRoleIds = Object.keys(config.roles).sort();
    expect(afterRoleIds).toEqual(["legacy_copy", "legacy_dup"]);
    expect(before).toContain("legacy_dup");
    await app.close();
  });
});

describe("REQ-0172 SC-01 — 命名选择器规范化的既有匹配语义", () => {
  it("大小写混合名与物理名别名均按既有规则匹配（SQL Server 行为不变）", async () => {
    const app = await buildRoleApp();
    const role = {
      description: "别名匹配",
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            // 混合大小写按 normalizeRef 命中 sourceName；物理全名命中 physicalTable。
            names: ["Wide_Table_000", "fin.wide_table_001"],
            row_access: "all"
          }
        ],
        tools: ["lucy_query"]
      }
    };
    const create = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "alias_role", role }
    });
    expect(create.statusCode).toBe(200);
    // 两个名字各自命中一张表（一张走 sourceName，一张走 physical 别名）。
    expect(create.json().data.role.sourceCount).toBe(2);
    // 无内联行策略 → 不产生诊断字段（响应字段保持可选）。
    expect(create.json().data.rowPolicyDiagnostics).toBeUndefined();
    await app.close();
  });
});

describe("REQ-0172 SC-02 — 行策略向导沿用既有转发路径的同一规范化", () => {
  it("向导 dryRun 透传规范化候选的内联计数诊断", async () => {
    const app = await buildRoleApp({ withWizard: true });
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/setup-wizard",
      payload: {
        dryRun: true,
        agentId: "agent_a",
        connectionId: "warehouse",
        schema: "fin",
        sourceName: "fin_ledger",
        predicates: [
          { field: "region", op: "eq", value: "East" },
          { field: "region", op: "eq", value: "East" }
        ]
      }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.rowPolicyDiagnostics).toEqual({
      inputPredicateCount: 2,
      normalizedPredicateCount: 1,
      duplicatePredicatesRemoved: 1
    });
    await app.close();
  });
});
