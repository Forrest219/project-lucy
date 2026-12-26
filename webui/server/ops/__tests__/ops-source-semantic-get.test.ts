/**
 * REQ-0264 — `gov_source_semantic_get` 单表语义只读（SC-01 / SC-02 / SC-03 / SC-12）。
 *
 * 覆盖：
 * - ACL 可见性与调用同源（已配置连接集合、connections:["*"] 不列出、无 grant/探针包不列出）；
 * - 两类拒绝码 ops_not_granted:<tool> 与 ops_grant_unmatched（未授权先于存在性、无表名泄露）；
 * - list / detail / history / diff 四视图、分页 cursor/limit、overlay 5 版保留、unified diff、
 *   256 KiB 截断与 64 KiB candidate 上限、不存在目标 ops_semantic_target_not_found；
 * - 只读零落盘、detail 独立原始 manifest_yaml 与 overlay_yaml（不合并冒充）。
 */

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  allowedToolNames,
  check as aclCheck,
  resetEffectivePolicyForTests
} from "../../proxy/acl.js";
import { invalidateAccessConfigCache } from "../../proxy/identity.js";
import { getOpsDatabase } from "../ops-idempotency.js";
import { invokeOpsTool } from "../ops-tools.js";
import { createTableYamlVersionSnapshot } from "../../table-yaml-history.js";
import type { Identity } from "../../proxy/identity.js";

const CONN = "conn_a";
const OTHER_CONN = "conn_b";
const EMPTY_CONN = "conn_empty";
const SCHEMA = "s1";

const ACCESS_YAML = `roles:
  semantic_reader:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - conn_a
  empty_conn_reader:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - conn_empty
  writer_only:
    allow:
      ops:
        - tools:
            - gov_schema_manifest_apply
          asset_kinds:
            - semantic
          connections:
            - conn_a
  wildcard_reader:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
            - gov_schema_manifest_apply
          asset_kinds:
            - semantic
          connections:
            - "*"
  unconfigured_conn_reader:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - conn_never_configured
  probe_only:
    allow:
      ops:
        - tools:
            - lucy_ops_semantic_inventory
          asset_kinds:
            - semantic
  plain_role:
    allow:
      tools:
        - lucy_catalog
users:
  - id: reader_agent
    enabled: true
    roles:
      - semantic_reader
  - id: empty_reader_agent
    enabled: true
    roles:
      - empty_conn_reader
  - id: writer_agent
    enabled: true
    roles:
      - writer_only
  - id: wildcard_agent
    enabled: true
    roles:
      - wildcard_reader
  - id: unconfigured_agent
    enabled: true
    roles:
      - unconfigured_conn_reader
  - id: probe_agent
    enabled: true
    roles:
      - probe_only
  - id: plain_agent
    enabled: true
    roles:
      - plain_role
defaults:
  deny_tools: []
  known_tools:
    - lucy_catalog
    - gov_source_semantic_get
    - gov_schema_manifest_apply
    - lucy_ops_semantic_inventory
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

const KTX_YAML = `connections:
  conn_a:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - s1.orders
  conn_b:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - s1.secret_table
  conn_empty:
    driver: duckdb
    schemas:
      - s1
    enabled_tables: []
`;

const MANIFEST_A = `tables:
  orders:
    table: orders
    columns:
      - name: id
        type: number
  items:
    table: items
    columns:
      - name: id
        type: number
`;

const MANIFEST_B = `tables:
  secret_table:
    table: secret_table
    columns:
      - name: secret_col
        type: number
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0264-read-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_b", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_empty", "_schema"), { recursive: true });
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  try {
    const { resetAuditDbForTests } = await import("../../admin/audit.js");
    resetAuditDbForTests();
  } catch {
    // optional
  }
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"),
    MANIFEST_A,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml"),
    MANIFEST_B,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"),
    "grain:\n  - id\n",
    "utf8"
  );
  await rm(path.join(projectRoot, "semantic-layer", "conn_a", "items.yaml"), { force: true });
  await rm(path.join(projectRoot, ".ktx-ui", "table-yaml-history"), { recursive: true, force: true });
  resetEffectivePolicyForTests();
  invalidateAccessConfigCache();
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
});

async function call(toolName: string, args: Record<string, unknown>, userId = "reader_agent") {
  return invokeOpsTool({ toolName, args, userId, projectRoot });
}

function expectOk<T = Record<string, unknown>>(envelope: Awaited<ReturnType<typeof call>>): T {
  if (!envelope.ok) throw new Error(JSON.stringify(envelope));
  expect(envelope.ok).toBe(true);
  return envelope.data as T;
}

function expectErr(
  envelope: Awaited<ReturnType<typeof call>>,
  code: string
): { code: string; message?: string; detail?: unknown } {
  expect(envelope.ok).toBe(false);
  if (envelope.ok) throw new Error("expected error envelope");
  expect(envelope.error.code).toBe(code);
  return envelope.error;
}

describe("REQ-0264 gov_source_semantic_get — ACL visibility & denial codes (SC-01/SC-02)", () => {
  it("lists the tool only when one grant covers tool + semantic + a configured ktx.yaml connection", async () => {
    const readerTools = await allowedToolNames(identity("reader_agent"));
    expect(readerTools).toContain("gov_source_semantic_get");
    expect(readerTools).not.toContain("gov_schema_manifest_apply");

    // 新建/空启用表连接也属于已配置连接集合。
    const emptyTools = await allowedToolNames(identity("empty_reader_agent"));
    expect(emptyTools).toContain("gov_source_semantic_get");

    const writerTools = await allowedToolNames(identity("writer_agent"));
    expect(writerTools).toContain("gov_schema_manifest_apply");
    expect(writerTools).not.toContain("gov_source_semantic_get");

    // connections:["*"] 不视为覆盖任何具体连接。
    const wildcardTools = await allowedToolNames(identity("wildcard_agent"));
    expect(wildcardTools).not.toContain("gov_source_semantic_get");
    expect(wildcardTools).not.toContain("gov_schema_manifest_apply");

    // grant 指向未配置连接 → 不可见。
    const unconfiguredTools = await allowedToolNames(identity("unconfigured_agent"));
    expect(unconfiguredTools).not.toContain("gov_source_semantic_get");

    // 仅探针包 / 无 grant 不可见。
    const probeTools = await allowedToolNames(identity("probe_agent"));
    expect(probeTools).not.toContain("gov_source_semantic_get");
    expect(probeTools).not.toContain("gov_schema_manifest_apply");
    const plainTools = await allowedToolNames(identity("plain_agent"));
    expect(plainTools).not.toContain("gov_source_semantic_get");
  });

  it("distinguishes ops_not_granted:<tool> from ops_grant_unmatched and never leaks target existence", async () => {
    // 只读身份调用写工具 → ops_not_granted:gov_schema_manifest_apply。
    const deniedWrite = expectErr(
      await call(
        "gov_schema_manifest_apply",
        {
          connection_id: CONN,
          schema_name: SCHEMA,
          table: "new_orders",
          yaml: "table: s1.new_orders\ncolumns:\n  - name: id\n    type: number\n"
        },
        "reader_agent"
      ),
      "ops_not_granted:gov_schema_manifest_apply"
    );
    expect(deniedWrite.detail).toBeUndefined();

    // 写身份直调只读工具 → ops_not_granted:gov_source_semantic_get。
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN }, "writer_agent"),
      "ops_not_granted:gov_source_semantic_get"
    );

    // 无 grant / 仅探针包 → ops_not_granted。
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN }, "probe_agent"),
      "ops_not_granted:gov_source_semantic_get"
    );
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN }, "plain_agent"),
      "ops_not_granted:gov_source_semantic_get"
    );

    // 跨连接读取：授权仅 conn_a → ops_grant_unmatched，且不泄露 conn_b 的表名/字段名。
    const crossConn = expectErr(
      await call(
        "gov_source_semantic_get",
        { connection_id: OTHER_CONN, view: "detail", schema_name: SCHEMA, table_name: "secret_table" },
        "reader_agent"
      ),
      "ops_grant_unmatched"
    );
    const serialized = JSON.stringify(crossConn);
    expect(serialized).not.toContain("secret_table");
    expect(serialized).not.toContain("secret_col");
    expect(serialized).not.toContain("orders");

    // connections:["*"] 直调亦拒绝（opsTools 可见性同源 → 不在允许集合）。
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN }, "wildcard_agent"),
      "ops_grant_unmatched"
    );

    // 授权连接存在性先于目标存在性：未授权的不存在连接仍为 ops_grant_unmatched。
    expectErr(
      await call(
        "gov_source_semantic_get",
        { connection_id: "no_such_conn", view: "detail", schema_name: "x", table_name: "y" },
        "reader_agent"
      ),
      "ops_grant_unmatched"
    );

    // 跨 grant 拼接不成立：A grant 的工具 + B grant 的连接（同 Agent 多角色）→ ops_grant_unmatched。
    // （同一 grant 内工具+域+连接必须完整匹配；此处 reader 仅有 conn_a，conn_b 无法拼接。）
    expectErr(
      await call("gov_source_semantic_get", { connection_id: OTHER_CONN, view: "list" }, "reader_agent"),
      "ops_grant_unmatched"
    );
  });
});

describe("REQ-0264 gov_source_semantic_get — four read-only views (SC-03)", () => {
  it("list returns table summaries with skipAuthorizedCounts fields and pagination cursor/limit", async () => {
    // 6 版 overlay 历史（保留期 5）。
    for (let i = 1; i <= 6; i += 1) {
      await createTableYamlVersionSnapshot(
        projectRoot,
        CONN,
        SCHEMA,
        "orders",
        `grain:\n  - g${i}\n`,
        { operation: "import", affectedFiles: [`semantic-layer/${CONN}/orders.yaml`] }
      );
    }
    const listBefore = await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8");

    const page1 = expectOk<{
      view: string;
      connection_id: string;
      read_state: string;
      truncated: boolean;
      data: {
        items: Array<Record<string, unknown>>;
        total: number;
        limit: number;
        has_more: boolean;
        next_cursor: string | null;
      };
    }>(await call("gov_source_semantic_get", { connection_id: CONN, view: "list", limit: 1 }));

    expect(page1.view).toBe("list");
    expect(page1.connection_id).toBe(CONN);
    expect(page1.read_state).toBe("ok");
    expect(page1.data.total).toBe(2);
    expect(page1.data.limit).toBe(1);
    expect(page1.data.has_more).toBe(true);
    expect(page1.truncated).toBe(true);
    expect(page1.data.items[0]).toMatchObject({
      table: "items",
      schema: SCHEMA,
      manifest_path: "semantic-layer/conn_a/_schema/s1.yaml",
      has_overlay: false,
      overlay_version_count: 0
    });
    expect(typeof page1.data.items[0]!.updated_at).toBe("string");
    expect(page1.data.items[0]).not.toHaveProperty("completion");
    expect(typeof page1.data.next_cursor).toBe("string");

    const page2 = expectOk<typeof page1>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "list",
        limit: 1,
        cursor: page1.data.next_cursor
      })
    );
    const page2Data = page2.data;
    expect(page2Data.items).toHaveLength(1);
    expect(page2Data.items[0]).toMatchObject({
      table: "orders",
      has_overlay: true,
      overlay_version_count: 5
    });
    expect(page2Data.has_more).toBe(false);
    expect(page2Data.next_cursor).toBeNull();

    // 默认 view=list 且默认 limit=50。
    const defaultView = expectOk<typeof page1>(
      await call("gov_source_semantic_get", { connection_id: CONN })
    );
    expect(defaultView.view).toBe("list");
    expect(defaultView.data.limit).toBe(50);
    expect(defaultView.data.total).toBe(2);

    // 空启用表但已配置连接 → 空清单（合法）。
    const empty = expectOk<typeof page1>(
      await call("gov_source_semantic_get", { connection_id: EMPTY_CONN }, "empty_reader_agent")
    );
    expect(empty.data.items).toEqual([]);
    expect(empty.data.total).toBe(0);

    // 非法分页参数与游标。
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN, limit: 201 }),
      "ops_invalid_pagination"
    );
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN, limit: 0 }),
      "ops_invalid_pagination"
    );
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN, cursor: "not-a-cursor" }),
      "ops_invalid_pagination"
    );
    // 游标不能跨连接复用。
    const otherCursor = page1.data.next_cursor!;
    expectErr(
      await call("gov_source_semantic_get", { connection_id: EMPTY_CONN, cursor: otherCursor }, "empty_reader_agent"),
      "ops_invalid_pagination"
    );

    // 已授权但未在 ktx.yaml 配置的连接 → 目标不存在（不伪装为空列表）。
    expectErr(
      await call("gov_source_semantic_get", { connection_id: "conn_never_configured" }, "unconfigured_agent"),
      "ops_semantic_target_not_found"
    );
    expectErr(
      await call("gov_source_semantic_get", { connection_id: CONN, view: "bogus" }),
      "ops_invalid_view"
    );
    // 零副作用。
    await expect(readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8")).resolves.toBe(listBefore);
  });

  it("detail returns raw manifest snippet and raw overlay independently (never merged rawYaml)", async () => {
    const withOverlay = expectOk<{
      view: string;
      truncated: boolean;
      data: Record<string, unknown>;
    }>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "detail",
        schema_name: SCHEMA,
        table_name: "orders"
      })
    );
    expect(withOverlay.view).toBe("detail");
    expect(withOverlay.truncated).toBe(false);
    expect(withOverlay.data.has_overlay).toBe(true);
    expect(String(withOverlay.data.manifest_yaml)).toContain("orders");
    expect(String(withOverlay.data.manifest_yaml)).not.toContain("grain");
    expect(String(withOverlay.data.overlay_yaml)).toContain("grain:");
    expect(withOverlay.data.overlay_yaml).toBe(await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8"));
    expect(withOverlay.data.latest_version_id).toBeNull();

    const withoutOverlay = expectOk<typeof withOverlay>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "detail",
        schema_name: SCHEMA,
        table_name: "items"
      })
    );
    expect(withoutOverlay.data.has_overlay).toBe(false);
    expect(withoutOverlay.data.overlay_yaml).toBeNull();
    expect(String(withoutOverlay.data.manifest_yaml)).toContain("items");

    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "detail",
        schema_name: SCHEMA,
        table_name: "no_such_table"
      }),
      "ops_semantic_target_not_found"
    );
    // fs-safe 路径穿越拒绝。
    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "detail",
        schema_name: "../conn_b/_schema",
        table_name: "secret_table"
      }),
      "ops_semantic_target_not_found"
    );
  });

  it("detail truncates oversized overlay honestly at ≤ 256 KiB while preserving structure", async () => {
    const hugeOverlay = `grain:\n  - id\n# ${"x".repeat(300 * 1024)}\n`;
    await writeFile(
      path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"),
      hugeOverlay,
      "utf8"
    );
    const envelope = await call("gov_source_semantic_get", {
      connection_id: CONN,
      view: "detail",
      schema_name: SCHEMA,
      table_name: "orders"
    });
    const payload = expectOk<{ truncated: boolean; data: Record<string, unknown> }>(envelope);
    expect(payload.truncated).toBe(true);
    expect(typeof payload.data.manifest_yaml).toBe("string");
    expect(typeof payload.data.overlay_yaml).toBe("string");
    expect(Buffer.byteLength(JSON.stringify(envelope), "utf8")).toBeLessThanOrEqual(256 * 1024);
  });

  it("history covers only per-table overlay versions (retention 5, TableYamlVersionSummary fields without actor)", async () => {
    for (let i = 1; i <= 6; i += 1) {
      await createTableYamlVersionSnapshot(
        projectRoot,
        CONN,
        SCHEMA,
        "orders",
        `grain:\n  - g${i}\n`,
        { operation: "import", affectedFiles: [`semantic-layer/${CONN}/orders.yaml`] }
      );
    }
    const history = expectOk<{
      view: string;
      truncated: boolean;
      data: {
        retention_limit: number;
        latest_version_id: string | null;
        versions: Array<Record<string, unknown>>;
        key: string;
      };
    }>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "history",
        schema_name: SCHEMA,
        table_name: "orders"
      })
    );
    expect(history.view).toBe("history");
    expect(history.truncated).toBe(false);
    expect(history.data.retention_limit).toBe(5);
    expect(history.data.versions).toHaveLength(5);
    expect(history.data.latest_version_id).toBe(history.data.versions[0]!.version_id);
    for (const version of history.data.versions) {
      expect(Object.keys(version).sort()).toEqual([
        "affected_files",
        "content_hash",
        "created_at",
        "operation",
        "restored_from_version_id",
        "source_file_name",
        "version_id"
      ]);
      expect(version).not.toHaveProperty("actor");
      expect(version.operation).toBe("import");
      expect(typeof version.content_hash).toBe("string");
      expect(Array.isArray(version.affected_files)).toBe(true);
    }
    // 没有 overlay 历史的表 → 空版本列表。
    const emptyHistory = expectOk<typeof history>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "history",
        schema_name: SCHEMA,
        table_name: "items"
      })
    );
    expect(emptyHistory.data.versions).toEqual([]);
    expect(emptyHistory.data.latest_version_id).toBeNull();

    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "history",
        schema_name: SCHEMA,
        table_name: "missing"
      }),
      "ops_semantic_target_not_found"
    );
  });

  it("diff compares two overlay versions or current overlay vs candidate_yaml; enforces bounds and read-only", async () => {
    const v1 = await createTableYamlVersionSnapshot(
      projectRoot,
      CONN,
      SCHEMA,
      "orders",
      "grain:\n  - id\n",
      { operation: "import" }
    );
    const v2 = await createTableYamlVersionSnapshot(
      projectRoot,
      CONN,
      SCHEMA,
      "orders",
      "grain:\n  - id\n  - region\n",
      { operation: "import" }
    );
    const version1 = v1!.versionId;
    const version2 = v2!.versionId;
    const history = expectOk<{ data: { versions: Array<{ version_id: string }> } }>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "history",
        schema_name: SCHEMA,
        table_name: "orders"
      })
    );
    expect(history.data.versions.map((item) => item.version_id)).toEqual([version2, version1]);

    const versionDiff = expectOk<{
      view: string;
      truncated: boolean;
      data: { unified_diff: string; changed: boolean; truncated: boolean };
    }>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        version_id: version1,
        compare_version_id: version2
      })
    );
    expect(versionDiff.view).toBe("diff");
    expect(versionDiff.data.changed).toBe(true);
    expect(versionDiff.data.truncated).toBe(false);
    expect(versionDiff.data.unified_diff).toContain("---");
    expect(versionDiff.data.unified_diff).toContain("+++");
    expect(versionDiff.data.unified_diff).toContain("@@");
    expect(versionDiff.data.unified_diff).toContain("+  - region");

    // 当前 overlay vs candidate_yaml。
    const overlayBefore = await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8");
    const candidate = "grain:\n  - id\n  - candidate_region\n";
    const candidateDiff = expectOk<typeof versionDiff>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        candidate_yaml: candidate
      })
    );
    expect(candidateDiff.data.changed).toBe(true);
    expect(candidateDiff.data.unified_diff).toContain("candidate_region");
    // candidate 只比较不落盘。
    await expect(readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8")).resolves.toBe(overlayBefore);

    // 相同内容 → changed:false 且无 diff。
    const sameOverlay = await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8");
    const unchanged = expectOk<typeof versionDiff>(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        candidate_yaml: sameOverlay
      })
    );
    expect(unchanged.data.changed).toBe(false);
    expect(unchanged.data.unified_diff).toBe("");

    // candidate > 64 KiB → ops_candidate_too_large；非法 YAML → ops_yaml_parse_error。
    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        candidate_yaml: `grain: [${"a".repeat(64 * 1024 + 10)}]`
      }),
      "ops_candidate_too_large"
    );
    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        candidate_yaml: "grain: [unclosed"
      }),
      "ops_yaml_parse_error"
    );
    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        version_id: "20260101T000000Z-aaaaaaaa"
      }),
      "ops_invalid_view"
    );
    expectErr(
      await call("gov_source_semantic_get", {
        connection_id: CONN,
        view: "diff",
        schema_name: SCHEMA,
        table_name: "orders",
        version_id: "20260101T000000Z-aaaaaaaa",
        compare_version_id: "20260101T000000Z-bbbbbbbb"
      }),
      "ops_semantic_target_not_found"
    );

    // 超大 diff 诚实截断并保留结构 <= 256 KiB。
    const bigOverlay = `# ${"z".repeat(300 * 1024)}\n`;
    await writeFile(
      path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"),
      bigOverlay,
      "utf8"
    );
    const hugeDiffEnvelope = await call("gov_source_semantic_get", {
      connection_id: CONN,
      view: "diff",
      schema_name: SCHEMA,
      table_name: "orders",
      candidate_yaml: "grain:\n  - id\n"
    });
    const hugeDiff = expectOk<typeof versionDiff>(hugeDiffEnvelope);
    expect(hugeDiff.data.changed).toBe(true);
    expect(hugeDiff.data.truncated).toBe(true);
    expect(typeof hugeDiff.data.unified_diff).toBe("string");
    expect(Buffer.byteLength(JSON.stringify(hugeDiffEnvelope), "utf8")).toBeLessThanOrEqual(256 * 1024);
  });
});
