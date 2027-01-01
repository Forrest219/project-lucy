/**
 * L25-16 S4 — `lucy_ops_source_import` 批量写（Spec §3.3 / §4.3 / §6.3，D7 / R11 / N04 / F07，
 * F5-05 / G27）。
 *
 * 覆盖本阶段仍缺的直接测试：
 * - **同连接不同 schema 的同名表合组**：Overlay 路径不含 Schema ⇒ 同连接不同 Schema 的同名表
 *   写同一个文件，必须落在同一个原子组（组身份由**实际写集交集**决定，不得用 Schema 近似）。
 * - **组内全成或全败**：组内任一成员校验失败 ⇒ 整组回滚，同组其他成员的写入也必须撤销。
 * - **组间可部分成功**：写集不相交的组互不阻断。
 * - **版本裁剪延后到组成功之后**：组失败时不得裁剪历史版本（被裁掉的旧快照必须仍可读）；
 *   组成功（终结）后才执行裁剪。
 *
 * REQ-0173 T07 / SC-07 另覆盖：三个独立边界（计划、锁内执行、恢复核验）内，共享内容文件
 * 按**规范路径**只读一次、基线摘要只算一次；冲突检测复用计划循环的增量，按目标 id 与
 * 写集索引定位实际成员；跨 Schema 同名表的 Overlay 整组冲突与 verified-equal；计划漂移
 * 零写入及「成功写入一次、同操作重放返回既有结果」。
 *
 * `validateSource` 会 shell out 到 `ktx` CLI——本文件把它替换成可控的桩，
 * 以便精确注入「某个目标校验失败」。
 *
 * REQ-0171 T08 / C6.2 另覆盖：适配器在锁内首个不可逆效果之前兑现一次
 * `recheckAuthorityAfterLock`——预检通过后撤权 ⇒ 后锁终判拒绝，零文件、零版本、
 * 零副作用；权威保持 ⇒ 既有合法提交照常落盘。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { validateSource } from "../../ktx";
import { getOpsToolSpec } from "../control-plane";
import {
  OPS_AUTHORITY_EXECUTION_CONTRACT,
  OPS_DATA_PLANE_ACTIVATION_UNWIRED,
  OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED,
  OPS_DATA_PLANE_GUARD_REJECTED,
  runOpsCommit,
  runOpsPreview
} from "../ops-batch";
import type {
  OpsCapturedDataPlaneDependency,
  OpsDataPlaneRuntimeHook,
  OpsGroupAuthorityRecheck,
  OpsGuardedDependencyChangeInput,
  OpsPlanTarget
} from "../ops-batch";
import { getOpsDatabase } from "../ops-idempotency";
import type { OpsGrant } from "../ops-grants";
import { OPS_SOURCE_NOT_FOUND, OPS_SOURCE_WRITE_SET_CONFLICT, OpsSourceImportAdapter } from "../ops-source-batch";
import { getDirectPreviewInternalFacts } from "../authoring-preview";
import type { OpsSourceBatchStatsSink } from "../ops-source-batch";
import { isInsidePublishCoordinator } from "../../publish-coordinator";
import { parseAccessConfigText } from "../../proxy/identity";
import {
  createTableYamlVersionSnapshotDeferred,
  TABLE_YAML_VERSION_RETENTION_LIMIT
} from "../../table-yaml-history";

/**
 * REQ-0173 T07 / SC-07 底层取证：按真实 fs 读取（含失败尝试）与 YAML 解析次数
 * 计量各阶段对同一规范路径的重复工作——窗口只在被测 API 调用期间开启。
 */
const ioProbe = vi.hoisted(() => ({
  on: false,
  fileReads: new Map<string, number>(),
  dirReads: new Map<string, number>(),
  parses: new Map<string, number>()
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: (file: unknown, ...rest: unknown[]) => {
      if (ioProbe.on && typeof file === "string") {
        ioProbe.fileReads.set(file, (ioProbe.fileReads.get(file) ?? 0) + 1);
      }
      return (actual.readFile as (...args: unknown[]) => unknown)(file, ...rest);
    },
    readdir: (dir: unknown, ...rest: unknown[]) => {
      if (ioProbe.on && typeof dir === "string") {
        ioProbe.dirReads.set(dir, (ioProbe.dirReads.get(dir) ?? 0) + 1);
      }
      return (actual.readdir as (...args: unknown[]) => unknown)(dir, ...rest);
    }
  };
});

vi.mock("yaml", async (importOriginal) => {
  const actual = await importOriginal<typeof import("yaml")>();
  return {
    ...actual,
    parseDocument: (source: unknown, ...rest: unknown[]) => {
      if (ioProbe.on && typeof source === "string") {
        ioProbe.parses.set(source, (ioProbe.parses.get(source) ?? 0) + 1);
      }
      return (actual.parseDocument as (...args: unknown[]) => unknown)(source, ...rest);
    }
  };
});

/** 只在 `fn` 执行期间计量底层 fs 读取与 YAML 解析。 */
async function withIoProbe<T>(fn: () => Promise<T>): Promise<T> {
  ioProbe.fileReads.clear();
  ioProbe.dirReads.clear();
  ioProbe.parses.clear();
  ioProbe.on = true;
  try {
    return await fn();
  } finally {
    ioProbe.on = false;
  }
}

/** `assertReadable` 会把路径 realpath 化（macOS 上 `/var` → `/private/var`）——按规范后缀匹配实读次数。 */
const readsBySuffix = (counts: Map<string, number>, relPath: string): number => {
  let total = 0;
  for (const [abs, count] of counts) {
    if (abs.endsWith(relPath)) total += count;
  }
  return total;
};
const fileReadsOf = (relPath: string): number => readsBySuffix(ioProbe.fileReads, relPath);
const dirReadsOf = (relPath: string): number => readsBySuffix(ioProbe.dirReads, relPath);
const parsesOf = (text: string): number => ioProbe.parses.get(text) ?? 0;

vi.mock("../../ktx", () => ({
  validateSource: vi.fn(async () => ({
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    issues: []
  }))
}));

const TOOL = "lucy_ops_source_import";

const GRANTS: OpsGrant[] = [
  { tools: [TOOL], asset_kinds: ["semantic"], connections: ["conn_a", "conn_b"] }
];

const KTX_YAML = `connections:
  conn_a:
    driver: duckdb
    schemas:
      - s1
      - s2
    enabled_tables:
      - s1.orders
  conn_b:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - s1.orders
`;

function manifest(tables: string[]): string {
  const body = tables
    .map(
      (name) =>
        `  ${name}:\n    table: ${name}\n    columns:\n      - name: id\n        type: integer\n        nullable: false`
    )
    .join("\n");
  return `tables:\n${body}\n`;
}

/** 覆盖式导入（只改 Manifest 的一列描述）。 */
function schemaImport(table: string, extraColumn: string): string {
  return `tables:
  ${table}:
    columns:
      - name: id
        type: integer
      - name: ${extraColumn}
        type: string
`;
}

/** 覆盖式导入（只改 Overlay）。 */
function overlayImport(grain: string[]): string {
  return `grain:\n${grain.map((item) => `  - ${item}`).join("\n")}\n`;
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-ops-source-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_b", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "roles: {}\nusers: []\n", "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"), manifest(["orders", "items"]), "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s2.yaml"), manifest(["orders"]), "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml"), manifest(["orders"]), "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"), manifest(["orders", "items"]), "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s2.yaml"), manifest(["orders"]), "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml"), manifest(["orders"]), "utf8");
  await rm(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), { force: true });
  await rm(path.join(projectRoot, "semantic-layer", "conn_b", "orders.yaml"), { force: true });
  // 历史索引与快照是跨用例共享的持久状态——每个用例从空历史开始。
  await rm(path.join(projectRoot, ".ktx-ui", "table-yaml-history"), { recursive: true, force: true });
  vi.mocked(validateSource).mockImplementation(async () => ({
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    issues: []
  }));
});

async function preview(
  adapter: OpsSourceImportAdapter,
  targets: unknown[]
): Promise<{ planId: string; digest: string }> {
  const envelope = await runOpsPreview({
    adapter,
    projectRoot,
    actor: "ops_agent",
    delegatedFrom: null,
    request: { targets }
  });
  expect(envelope.ok).toBe(true);
  if (!envelope.ok) throw new Error("preview failed");
  const data = envelope.data as { plan_id: string; confirm_digest: string };
  return { planId: data.plan_id, digest: data.confirm_digest };
}

describe("REQ-0363 governance source identity", () => {
  const base = { connectionId: "conn_b", schema: "s1", table: "orders" };
  const target = "conn_b:s1:orders";
  const mapping = (name: string) => ({ ...base, yaml: `table: ${name}\ncolumns: [{ name: id, type: integer }]\n` });
  const plan = (yaml: string) => new OpsSourceImportAdapter().buildPlan({
    projectRoot, actor: "ops_agent", delegatedFrom: null, request: { targets: [{ ...base, yaml }] }
  });

  it("blocks a physical remap before recording a write set and accepts a stable key", async () => {
    const refused = await plan(mapping("other").yaml);
    expect(refused.blockers).toContain("ops_source_validation_failed");
    expect(refused.perTarget[0]).toMatchObject({ writeSet: [], after: { issue: expect.stringContaining("物理映射") } });
    expect((await plan(mapping("orders").yaml)).blockers).toEqual([]);
  });

  it("checks a join against unwritten siblings again under the commit lock", async () => {
    const adapter = new OpsSourceImportAdapter();
    const dir = path.join(projectRoot, "semantic-layer", "conn_b");
    const dependency = path.join(dir, "related.yaml");
    const manifestFile = path.join(dir, "_schema", "s1.yaml");
    const original = await readFile(manifestFile, "utf8");
    const yaml = "table: orders\njoins: [{to: related, type: many_to_one}]\n";
    expect((await plan(yaml)).blockers).toContain("ops_source_validation_failed");
    await writeFile(dependency, "name: related\ntable: s1.related\n");
    const { planId, digest } = await preview(adapter, [{ ...base, yaml }]);
    await rm(dependency);
    vi.mocked(validateSource).mockClear();
    const result = await runOpsCommit({
      adapter, projectRoot, actor: "ops_agent", delegatedFrom: null,
      idempotencyKey: "req0363-join", planId, confirmDigest: digest,
      requestTargetIds: [target], grants: GRANTS, tool: getOpsToolSpec(TOOL)
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toMatchObject({ failed: 1, succeeded: 0 });
    expect(await readFile(manifestFile, "utf8")).toBe(original);
    expect(validateSource).not.toHaveBeenCalled();
  });

  it("rejects an overlay replaced by a different source after preview", async () => {
    const adapter = new OpsSourceImportAdapter();
    const overlay = path.join(projectRoot, "semantic-layer", "conn_b", "orders.yaml");
    const { planId, digest } = await preview(adapter, [{ ...base, yaml: overlayImport(["id"]) }]);
    const other = "name: other\ngrain: [id]\n";
    await writeFile(overlay, other);
    vi.mocked(validateSource).mockClear();
    const receipt = await runOpsCommit({
      adapter, projectRoot, actor: "ops_agent", delegatedFrom: null,
      idempotencyKey: "req0363-drift", planId, confirmDigest: digest,
      requestTargetIds: [target], grants: GRANTS, tool: getOpsToolSpec(TOOL)
    });
    expect(receipt.ok).toBe(true);
    if (receipt.ok) expect(receipt.data).toMatchObject({ failed: 1, succeeded: 0 });
    expect(await readFile(overlay, "utf8")).toBe(other);
    expect(validateSource).not.toHaveBeenCalled();
    expect((await plan(overlayImport(["id"]))).blockers).toContain("ops_source_validation_failed");
  });
});

// ─── 组划分 ──────────────────────────────────────────────────────────────────

describe("L25-16 S4 原子组划分（写集交集）", () => {
  it("同连接不同 schema 的同名表写同一个 Overlay 文件 ⇒ 必须合组", async () => {
    const adapter = new OpsSourceImportAdapter();
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["id"]) },
          { connectionId: "conn_a", schema: "s2", table: "orders", yaml: overlayImport(["id"]) },
          { connectionId: "conn_b", schema: "s1", table: "orders", yaml: overlayImport(["id"]) }
        ]
      }
    });

    const groupOf = new Map(draft.perTarget.map((target) => [target.id, target.groupId]));
    const a = groupOf.get("conn_a:s1:orders");
    const b = groupOf.get("conn_a:s2:orders");
    const c = groupOf.get("conn_b:s1:orders");
    expect(a).toBeDefined();
    // 同连接不同 Schema 的同名表 ⇒ 同一组（Overlay 路径不含 Schema）。
    expect(b).toBe(a);
    // 不同连接 ⇒ 不同组。
    expect(c).not.toBe(a);

    const group = draft.groups.find((item) => item.id === a);
    expect(group?.memberIds).toEqual(expect.arrayContaining(["conn_a:s1:orders", "conn_a:s2:orders"]));
    expect(group?.sharedFiles).toContain("semantic-layer/conn_a/orders.yaml");
  });

  it("同连接同 schema 的多张表共享 Manifest ⇒ 合组；不同 Manifest ⇒ 不同组", async () => {
    const adapter = new OpsSourceImportAdapter();
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_a") },
          { connectionId: "conn_a", schema: "s1", table: "items", yaml: schemaImport("items", "extra_b") },
          { connectionId: "conn_b", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_c") }
        ]
      }
    });

    const groupOf = new Map(draft.perTarget.map((target) => [target.id, target.groupId]));
    expect(groupOf.get("conn_a:s1:items")).toBe(groupOf.get("conn_a:s1:orders"));
    expect(groupOf.get("conn_b:s1:orders")).not.toBe(groupOf.get("conn_a:s1:orders"));
  });
});

// ─── 组内原子性 / 组间部分成功 ───────────────────────────────────────────────

describe("L25-16 S4 组内全成或全败、组间可部分成功", () => {
  it("组内任一成员校验失败 ⇒ 整组回滚（同组其他成员的写入也被撤销）", async () => {
    const adapter = new OpsSourceImportAdapter();
    const manifestPath = path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml");
    const before = await readFile(manifestPath, "utf8");

    vi.mocked(validateSource).mockImplementation(async (_root, conn, schema, table) => {
      const key = `${conn}/${schema}/${table}`;
      if (key === "conn_a/s1/items") {
        return { ok: false, exitCode: 1, stdout: "", stderr: "invalid", issues: [] };
      }
      return { ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] };
    });

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_a") },
      { connectionId: "conn_a", schema: "s1", table: "items", yaml: schemaImport("items", "extra_b") }
    ]);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-group-fail",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_a:s1:items"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });

    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      per_target: Array<{ id: string; kind: string }>;
      succeeded: number;
      failed: number;
    };
    // 组内全败：同组的另一个成员也不能算成功。
    expect(data.succeeded).toBe(0);
    expect(data.failed).toBe(2);
    for (const item of data.per_target) {
      expect(item.kind).toBe("failed");
    }
    // 整组回滚 ⇒ Manifest 回到写入前的内容。
    expect(await readFile(manifestPath, "utf8")).toBe(before);
  });

  it("写集不相交的两组：一组失败、另一组成功（组间可部分成功）", async () => {
    const adapter = new OpsSourceImportAdapter();
    const aPath = path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml");
    const bPath = path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml");
    const aBefore = await readFile(aPath, "utf8");
    const bBefore = await readFile(bPath, "utf8");

    vi.mocked(validateSource).mockImplementation(async (_root, conn, schema, table) => {
      const key = `${conn}/${schema}/${table}`;
      if (key === "conn_a/s1/orders") {
        return { ok: false, exitCode: 1, stdout: "", stderr: "invalid", issues: [] };
      }
      return { ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] };
    });

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_a") },
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_c") }
    ]);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-partial",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });

    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      per_target: Array<{ id: string; kind: string }>;
      succeeded: number;
      failed: number;
      operation_state: string;
    };
    expect(data.succeeded).toBe(1);
    expect(data.failed).toBe(1);
    const byId = new Map(data.per_target.map((item) => [item.id, item.kind]));
    expect(byId.get("conn_a:s1:orders")).toBe("failed");
    expect(byId.get("conn_b:s1:orders")).toBe("succeeded");
    // 全集聚合：有一个成员失败 ⇒ operation 不是 succeeded，但失败的组之外的成功效果保留。
    expect(data.operation_state).toBe("failed");

    // 失败组回滚、成功组保留。
    expect(await readFile(aPath, "utf8")).toBe(aBefore);
    expect(await readFile(bPath, "utf8")).not.toBe(bBefore);
    expect(await readFile(bPath, "utf8")).toContain("extra_c");
  });
});

// ─── 版本裁剪延后 ────────────────────────────────────────────────────────────

describe("L25-16 S4 版本裁剪延后到组成功之后", () => {
  it("组失败 ⇒ 被裁剪的旧版本仍可读（不裁剪）", async () => {
    // 先造出超过保留上限的版本（用延后裁剪的入口建索引，不裁剪）。
    const limit = TABLE_YAML_VERSION_RETENTION_LIMIT;
    for (let index = 0; index <= limit; index += 1) {
      await createTableYamlVersionSnapshotDeferred(
        projectRoot,
        "conn_b",
        "s1",
        "orders",
        `grain:\n  - col_${index}\n`,
        { operation: "import" }
      );
    }
    const before = await listSnapshotFiles("conn_b", "s1", "orders");

    const adapter = new OpsSourceImportAdapter();
    vi.mocked(validateSource).mockImplementation(async () => ({
      ok: false,
      exitCode: 1,
      stdout: "",
      stderr: "invalid",
      issues: []
    }));

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: overlayImport(["failing"]) }
    ]);
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-prune-fail",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);

    // 组失败 ⇒ 旧版本一个都不能少（裁剪被延后，且本组条目被回滚）。
    const after = await listSnapshotFiles("conn_b", "s1", "orders");
    for (const file of before) {
      expect(after).toContain(file);
    }
    expect(after.length).toBe(before.length);
  });

  it("组成功（终结）⇒ 延后的裁剪才执行", async () => {
    const limit = TABLE_YAML_VERSION_RETENTION_LIMIT;
    for (let index = 0; index <= limit; index += 1) {
      await createTableYamlVersionSnapshotDeferred(
        projectRoot,
        "conn_b",
        "s1",
        "orders",
        `grain:\n  - seed_${index}\n`,
        { operation: "import" }
      );
    }
    const before = await listSnapshotFiles("conn_b", "s1", "orders");
    expect(before.length).toBe(limit + 1);

    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: overlayImport(["id"]) }
    ]);
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-prune-ok",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { succeeded: number; failed: number };
    expect(data.succeeded).toBe(1);
    expect(data.failed).toBe(0);

    // 组终结后才裁剪 ⇒ 索引回到保留上限，超限的旧快照被删掉。
    const after = await listSnapshotFiles("conn_b", "s1", "orders");
    expect(after.length).toBe(TABLE_YAML_VERSION_RETENTION_LIMIT);
  });
});

describe("L25-16 S4 重启后没有写后摘要", () => {
  it("内容偏离基线且没有 postimage 时判 unknown，不得当成成功", async () => {
    const { createHash } = await import("node:crypto");
    const relPath = "semantic-layer/conn_a/_schema/s1.yaml";
    const before = "tables:\n  orders:\n    table: orders\n";
    const current = `${before}    extra: true\n`;
    await writeFile(path.join(projectRoot, relPath), current, "utf8");
    const adapter = new OpsSourceImportAdapter();
    const verified = await adapter.verifyGroup({
      projectRoot,
      group: { id: "g-restart", memberIds: ["conn_a:s1:orders"], sharedFiles: [relPath] },
      members: [{
        id: "conn_a:s1:orders",
        groupId: "g-restart",
        connectionId: "conn_a",
        payload: {},
        before: { files: [{ filePath: relPath, contentHash: createHash("sha256").update(before).digest("hex") }] },
        after: null,
        blockers: [],
        writeSet: [relPath],
        audit: { changeType: "semantic_table_import", assetKind: "semantic", targetId: "conn_a:s1:orders", filePath: relPath }
      }],
      actor: "ops_agent",
      delegatedFrom: null,
      executionId: "restart-no-postimage",
      setEffectPhase: () => undefined
    });
    expect(verified.members).toEqual([
      expect.objectContaining({ id: "conn_a:s1:orders", state: "unknown" })
    ]);
  });
});

// ─── REQ-0173 T07 — 阶段输入按规范路径只取一次、冲突按实际成员定位 ────────────

interface StatsProbe {
  sink: OpsSourceBatchStatsSink;
  /** 某 `<阶段>.<类别>` 对某个键（规范路径 / 目标 id）的发生次数。 */
  count: (kind: string, key: string) => number;
  /** 某 `<阶段>.<类别>` 的发生总次数（跨键）。 */
  total: (kind: string) => number;
}

/** 阶段计数夹具：与 `SourceBatchStageInputs` 的事件协议一对一。 */
function makeStatsProbe(): StatsProbe {
  const counts = new Map<string, number>();
  const slot = (kind: string, key: string) => `${kind}${key}`;
  return {
    sink: {
      bump: (kind, key) => counts.set(slot(kind, key), (counts.get(slot(kind, key)) ?? 0) + 1)
    },
    count: (kind, key) => counts.get(slot(kind, key)) ?? 0,
    total: (kind) => {
      let sum = 0;
      for (const [slotName, value] of counts) {
        if (slotName.startsWith(`${kind}`)) sum += value;
      }
      return sum;
    }
  };
}

describe("REQ-0173 T07 阶段级输入复用与组冲突定位（SC-07）", () => {
  it("计划阶段：同 Manifest 多目标的共享文件只读一次、摘要一次；冲突检测不二次规划", async () => {
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const manifestPath = "semantic-layer/conn_a/_schema/s1.yaml";
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_a") },
          { connectionId: "conn_a", schema: "s1", table: "items", yaml: schemaImport("items", "extra_b") }
        ]
      }
    });
    expect(draft.blockers).toEqual([]);
    // 两个目标写集共享同一份 Manifest：本阶段按规范路径只读一次、只算一次基线摘要。
    expect(probe.count("plan.readText", manifestPath)).toBe(1);
    expect(probe.count("plan.hash", manifestPath)).toBe(1);
    // 逐目标规划各一次；冲突检测复用已建增量，不再回扫全体目标二次规划。
    expect(probe.count("plan.planner", "conn_a:s1:orders")).toBe(1);
    expect(probe.count("plan.planner", "conn_a:s1:items")).toBe(1);
    expect(probe.total("plan.planner")).toBe(2);
    expect(probe.total("plan.restoreDraft")).toBe(0);
    // 纯结构导入没有 Overlay 提议。
    expect(probe.total("plan.overlayProposal")).toBe(0);
  });

  it("计划阶段：跨 Schema 同名表共享 Overlay——旧文本读一次、等价提议（verified-equal）不构成冲突", async () => {
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const overlayPath = "semantic-layer/conn_a/orders.yaml";
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["id"]) },
          { connectionId: "conn_a", schema: "s2", table: "orders", yaml: overlayImport(["id"]) }
        ]
      }
    });
    // verified-equal：两目标对同一路径提出**相同内容** ⇒ 无冲突、无阻断。
    expect(draft.blockers).toEqual([]);
    for (const target of draft.perTarget) {
      expect(target.blockers).toEqual([]);
    }
    // Overlay 路径不含 Schema ⇒ 同连接不同 Schema 的同名表合为一组。
    expect(new Set(draft.perTarget.map((target) => target.groupId)).size).toBe(1);
    // 基线摘要与两份冲突提议共用同一次读取。
    expect(probe.count("plan.readText", overlayPath)).toBe(1);
    expect(probe.count("plan.hash", overlayPath)).toBe(1);
    expect(probe.total("plan.overlayProposal")).toBe(2);
  });

  it("计划阶段：跨 Schema 同名表对共享 Overlay 提出不同内容——冲突按实际成员定位并整组阻断", async () => {
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const overlayPath = "semantic-layer/conn_a/orders.yaml";
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["grain_a"]) },
          { connectionId: "conn_a", schema: "s2", table: "orders", yaml: overlayImport(["grain_b"]) }
        ]
      }
    });
    // 冲突定位于实际提出写入的成员；组级原子性：整组成员全部阻断。
    expect(draft.blockers).toContain(OPS_SOURCE_WRITE_SET_CONFLICT);
    expect(draft.perTarget).toHaveLength(2);
    for (const target of draft.perTarget) {
      expect(target.blockers).toContain(OPS_SOURCE_WRITE_SET_CONFLICT);
    }
    // 不同内容的提议共用同一次 Overlay 读取（不合并不同路径的内容）。
    expect(probe.count("plan.readText", overlayPath)).toBe(1);
    expect(probe.total("plan.overlayProposal")).toBe(2);
  });

  it("被写集冲突阻断的计划提交时被拒且零写入", async () => {
    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["conflict_a"]) },
      { connectionId: "conn_a", schema: "s2", table: "orders", yaml: overlayImport(["conflict_b"]) }
    ]);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t07-conflict",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_a:s2:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(false);
    if (envelope.ok) return;
    expect(envelope.error.code).toBe("ops_plan_blocked");
    // 零写入：共享 Overlay 未创建，Manifest 保持原样。
    await expect(
      readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8")
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"), "utf8")).toBe(
      manifest(["orders", "items"])
    );
  });

  it("锁内执行阶段：共享 Overlay 只读一次；成功写入一次，同操作重放返回既有结果", async () => {
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const overlayPath = "semantic-layer/conn_a/orders.yaml";
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["id"]) },
      { connectionId: "conn_a", schema: "s2", table: "orders", yaml: overlayImport(["id"]) }
    ]);

    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t07-equal",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_a:s2:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as {
      per_target: Array<{ id: string; kind: string }>;
      succeeded: number;
      failed: number;
    };
    expect(firstData.succeeded).toBe(2);
    expect(firstData.failed).toBe(0);
    const written = await readFile(path.join(projectRoot, overlayPath), "utf8");
    expect(written).toContain("grain");
    expect(written).toContain("- id");

    // 锁内执行是独立边界：从当前磁盘重新取证（不复用 preview 数据），但共享
    // Overlay 在本阶段只读一次、摘要一次（基线复算、冲突复算、前像留存共用）。
    expect(probe.count("execute.readText", overlayPath)).toBe(1);
    expect(probe.count("execute.hash", overlayPath)).toBe(1);
    expect(probe.total("execute.planner")).toBe(2);
    expect(probe.total("execute.restoreDraft")).toBe(0);

    // 同操作重放：返回既有结果，不再次执行。
    const replay = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t07-equal",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_a:s2:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    const replayData = replay.data as { replayed?: boolean; per_target?: Array<{ id: string; kind: string }> };
    expect(replayData.replayed).toBe(true);
    expect(replayData.per_target).toHaveLength(2);
    for (const item of replayData.per_target ?? []) {
      expect(item.kind).toBe("succeeded");
    }
    // 重放不再触发任何新的锁内执行计数，落盘内容不变。
    expect(probe.total("execute.planner")).toBe(2);
    expect(probe.count("execute.readText", overlayPath)).toBe(1);
    expect(await readFile(path.join(projectRoot, overlayPath), "utf8")).toBe(written);
  });

  it("恢复核验阶段：多成员共享文件跨成员只读一次、摘要一次", async () => {
    const { createHash } = await import("node:crypto");
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const s1Path = "semantic-layer/conn_a/_schema/s1.yaml";
    const overlayPath = "semantic-layer/conn_a/orders.yaml";
    const s1Text = await readFile(path.join(projectRoot, s1Path), "utf8");
    const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
    // 两个成员共享 s1Path 基线；overlayPath 不存在，基线为「空内容」的摘要。
    const members: OpsPlanTarget[] = [
      {
        id: "conn_a:s1:orders",
        groupId: "g-t07-recovery",
        connectionId: "conn_a",
        payload: {},
        before: {
          files: [
            { filePath: s1Path, contentHash: hashOf(s1Text) },
            { filePath: overlayPath, contentHash: hashOf("") }
          ]
        },
        after: null,
        blockers: [],
        writeSet: [s1Path, overlayPath],
        audit: {
          changeType: "semantic_table_import",
          assetKind: "semantic",
          targetId: "conn_a:s1:orders",
          filePath: s1Path
        }
      },
      {
        id: "conn_a:s1:items",
        groupId: "g-t07-recovery",
        connectionId: "conn_a",
        payload: {},
        before: { files: [{ filePath: s1Path, contentHash: hashOf(s1Text) }] },
        after: null,
        blockers: [],
        writeSet: [s1Path],
        audit: {
          changeType: "semantic_table_import",
          assetKind: "semantic",
          targetId: "conn_a:s1:items",
          filePath: s1Path
        }
      }
    ];
    const verified = await adapter.verifyGroup({
      projectRoot,
      group: {
        id: "g-t07-recovery",
        memberIds: members.map((member) => member.id),
        sharedFiles: [s1Path, overlayPath]
      },
      members,
      actor: "ops_agent",
      delegatedFrom: null,
      executionId: "t07-recovery-no-postimage",
      setEffectPhase: () => undefined
    });
    // 无写后摘要且内容回到基线 ⇒ 两个成员都判 failed（not_written）。
    expect(verified.members.map((member) => member.state)).toEqual(["failed", "failed"]);
    // 恢复核验阶段：每个规范路径跨成员只读一次、摘要一次。
    expect(probe.count("recovery.readText", s1Path)).toBe(1);
    expect(probe.count("recovery.hash", s1Path)).toBe(1);
    expect(probe.count("recovery.readText", overlayPath)).toBe(1);
  });

  it("预览后外部修改共享文件：锁内按新基线复核漂移、整组拒绝且零写入", async () => {
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const manifestPath = "semantic-layer/conn_b/_schema/s1.yaml";
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_d") }
    ]);

    // 预览与提交之间外部改盘。
    const drifted = `${await readFile(path.join(projectRoot, manifestPath), "utf8")}# drift\n`;
    await writeFile(path.join(projectRoot, manifestPath), drifted, "utf8");

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t07-drift",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { succeeded: number; failed: number; operation_state: string };
    expect(data.succeeded).toBe(0);
    expect(data.failed).toBe(1);
    expect(data.operation_state).toBe("failed");
    // 漂移零写入：外部改动的内容被原样保留（组撤销为「无写入」）。
    expect(await readFile(path.join(projectRoot, manifestPath), "utf8")).toBe(drifted);
    // 锁内从新基线复核：该规范路径只读一次、摘要一次。
    expect(probe.count("execute.readText", manifestPath)).toBe(1);
    expect(probe.count("execute.hash", manifestPath)).toBe(1);
  });
});

describe("REQ-0173 T07 底层 IO 与解析计数（SC-07 真实证据）", () => {
  const s1Manifest = "semantic-layer/conn_a/_schema/s1.yaml";

  it("同 Manifest 多目标：计划／锁内执行／恢复核验三段各自只读一次、解析一次", async () => {
    const adapter = new OpsSourceImportAdapter();
    const manifestText = manifest(["orders", "items"]);
    const targets = [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_a") },
      { connectionId: "conn_a", schema: "s1", table: "items", yaml: schemaImport("items", "extra_b") }
    ];

    // ── 计划阶段：两个目标共享一份 Manifest——读盘、解析、目录扫描各一次。
    await withIoProbe(async () => {
      const draft = await adapter.buildPlan({
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        request: { targets }
      });
      expect(draft.blockers).toEqual([]);
    });
    expect(fileReadsOf(s1Manifest)).toBe(1);
    expect(parsesOf(manifestText)).toBe(1);
    expect(dirReadsOf("semantic-layer/conn_a/_schema")).toBe(1);

    // ── 锁内执行阶段（独立边界，重新取证）：共享 Manifest 仍只读、只解析一次，
    //    含增量计算、合并写入与两份版本快照的全部消费方。
    const { planId, digest } = await preview(adapter, targets);
    await withIoProbe(async () => {
      const envelope = await runOpsCommit({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        idempotencyKey: "idem-source-t07-io",
        planId,
        confirmDigest: digest,
        requestTargetIds: ["conn_a:s1:orders", "conn_a:s1:items"],
        grants: GRANTS,
        tool: getOpsToolSpec(TOOL)
      });
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const data = envelope.data as { succeeded: number; failed: number };
      expect(data.succeeded).toBe(2);
      expect(data.failed).toBe(0);
    });
    expect(fileReadsOf(s1Manifest)).toBe(1);
    expect(parsesOf(manifestText)).toBe(1);
    // 两个目标各自的缺失 Overlay 也只作一次加载尝试。
    expect(fileReadsOf("semantic-layer/conn_a/orders.yaml")).toBe(1);
    expect(fileReadsOf("semantic-layer/conn_a/items.yaml")).toBe(1);

    // ── 恢复核验阶段：两成员共享同一路径，跨成员只读一次。
    const writtenText = await readFile(path.join(projectRoot, s1Manifest), "utf8");
    const { createHash } = await import("node:crypto");
    const writtenHash = createHash("sha256").update(writtenText).digest("hex");
    const members: OpsPlanTarget[] = ["conn_a:s1:orders", "conn_a:s1:items"].map((id) => ({
      id,
      groupId: "g-t07-io-recovery",
      connectionId: "conn_a",
      payload: {},
      before: { files: [{ filePath: s1Manifest, contentHash: writtenHash }] },
      after: null,
      blockers: [],
      writeSet: [s1Manifest],
      audit: {
        changeType: "semantic_table_import",
        assetKind: "semantic" as const,
        targetId: id,
        filePath: s1Manifest
      }
    }));
    await withIoProbe(async () => {
      const verified = await adapter.verifyGroup({
        projectRoot,
        group: { id: "g-t07-io-recovery", memberIds: members.map((member) => member.id), sharedFiles: [s1Manifest] },
        members,
        actor: "ops_agent",
        delegatedFrom: null,
        executionId: "t07-io-recovery-no-postimage",
        setEffectPhase: () => undefined
      });
      expect(verified.members.map((member) => member.state)).toEqual(["failed", "failed"]);
    });
    expect(fileReadsOf(s1Manifest)).toBe(1);
  });

  it("预览与提交之间改盘：锁内从新基线复核并拒写；解析发生在漂移判定之后（零次）", async () => {
    const adapter = new OpsSourceImportAdapter();
    const manifestPath = "semantic-layer/conn_b/_schema/s1.yaml";

    // 计划阶段读盘一次。
    await withIoProbe(async () => {
      const draft = await adapter.buildPlan({
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        request: {
          targets: [{ connectionId: "conn_b", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_d") }]
        }
      });
      expect(draft.blockers).toEqual([]);
    });
    expect(fileReadsOf(manifestPath)).toBe(1);

    const planIdDigest = await preview(adapter, [
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_d") }
    ]);

    // 预览与提交之间外部改盘。
    const drifted = `${await readFile(path.join(projectRoot, manifestPath), "utf8")}# drift\n`;
    await writeFile(path.join(projectRoot, manifestPath), drifted, "utf8");

    await withIoProbe(async () => {
      const envelope = await runOpsCommit({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        idempotencyKey: "idem-source-t07-io-drift",
        planId: planIdDigest.planId,
        confirmDigest: planIdDigest.digest,
        requestTargetIds: ["conn_b:s1:orders"],
        grants: GRANTS,
        tool: getOpsToolSpec(TOOL)
      });
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const data = envelope.data as { succeeded: number; failed: number; operation_state: string };
      expect(data.succeeded).toBe(0);
      expect(data.failed).toBe(1);
      expect(data.operation_state).toBe("failed");
    });
    // 锁内从新基线复核：读盘一次命中漂移 ⇒ 在解析与写入之前拒绝。
    expect(fileReadsOf(manifestPath)).toBe(1);
    expect(parsesOf(drifted)).toBe(0);
    expect(await readFile(path.join(projectRoot, manifestPath), "utf8")).toBe(drifted);
  });

  it("损坏 Manifest：同一路径一次读取与一次解析尝试，各目标仍可保有既有 blocker", async () => {
    const adapter = new OpsSourceImportAdapter();
    const broken = "tables:\n  orders: [\n";
    await writeFile(path.join(projectRoot, s1Manifest), broken, "utf8");

    await withIoProbe(async () => {
      const draft = await adapter.buildPlan({
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        request: {
          targets: [
            { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "extra_a") },
            { connectionId: "conn_a", schema: "s1", table: "items", yaml: schemaImport("items", "extra_b") }
          ]
        }
      });
      // 既有语义：逐目标 blocker，两个目标都不能执行。
      expect(draft.blockers).toEqual(["ops_target_unresolvable", "ops_target_unresolvable"]);
      for (const target of draft.perTarget) {
        expect(target.blockers).toEqual(["ops_target_unresolvable"]);
      }
    });
    // 损坏也只作一次读取与一次解析尝试（后续目标命中缓存的失败事实）。
    expect(fileReadsOf(s1Manifest)).toBe(1);
    expect(parsesOf(broken)).toBe(1);
  });

  it("缺失 Schema：一次目录扫描尝试（失败事实缓存），逐目标 blocker", async () => {
    const adapter = new OpsSourceImportAdapter();
    await withIoProbe(async () => {
      const draft = await adapter.buildPlan({
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        request: {
          targets: [
            { connectionId: "conn_z", schema: "s1", table: "orders", yaml: schemaImport("orders", "x1") },
            { connectionId: "conn_z", schema: "s1", table: "items", yaml: schemaImport("items", "x2") }
          ]
        }
      });
      expect(draft.blockers).toEqual(["ops_target_unresolvable", "ops_target_unresolvable"]);
    });
    // 同 (conn, schema) 的路径解析只作一次目录扫描尝试。
    expect(dirReadsOf("semantic-layer/conn_z/_schema")).toBe(1);
  });

  it("restore：草稿按 来源×版本 分别建立一次；共享 Manifest 在每个阶段只读一次", async () => {
    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const manifestText = manifest(["orders", "items"]);

    // 两个表分别准备可用版本；当前 Overlay 改成不同内容，使 restore 产生真实改动。
    const seedOrders = await createTableYamlVersionSnapshotDeferred(
      projectRoot,
      "conn_a",
      "s1",
      "orders",
      "grain:\n  - g_orders_seed\n",
      { operation: "import" }
    );
    const seedItems = await createTableYamlVersionSnapshotDeferred(
      projectRoot,
      "conn_a",
      "s1",
      "items",
      "grain:\n  - g_items_seed\n",
      { operation: "import" }
    );
    const versionOrders = seedOrders.version?.versionId;
    const versionItems = seedItems.version?.versionId;
    expect(versionOrders).toBeTruthy();
    expect(versionItems).toBeTruthy();
    await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "grain:\n  - disturbed_orders\n", "utf8");
    await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "items.yaml"), "grain:\n  - disturbed_items\n", "utf8");

    const targets = [
      { connectionId: "conn_a", schema: "s1", table: "orders", action: "restore" as const, versionId: versionOrders },
      { connectionId: "conn_a", schema: "s1", table: "items", action: "restore" as const, versionId: versionItems }
    ];

    // 计划阶段：两个 restore 目标共享一份 Manifest——读盘、解析各一次；
    // 版本草稿按 表×版本 各建一次（distinct by source/version）。
    await withIoProbe(async () => {
      const draft = await adapter.buildPlan({
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        request: { targets }
      });
      expect(draft.blockers).toEqual([]);
    });
    expect(fileReadsOf(s1Manifest)).toBe(1);
    expect(parsesOf(manifestText)).toBe(1);
    expect(probe.count("plan.restoreDraft", `conn_a:s1:orders@${versionOrders}`)).toBe(1);
    expect(probe.count("plan.restoreDraft", `conn_a:s1:items@${versionItems}`)).toBe(1);

    // 锁内执行：「计划、锁内执行」阶段独立取证；两个目标写集不相交⇒各成一组、
    // 各自锁会话——每个锁内边界对共享 Manifest 恰读一次、解析一次（两组共两次），
    // 草稿仍按 来源×版本 各建一次。
    const { planId, digest } = await preview(adapter, targets);
    const overlayOrders = await withIoProbe(async () => {
      const envelope = await runOpsCommit({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        idempotencyKey: "idem-source-t07-restore",
        planId,
        confirmDigest: digest,
        requestTargetIds: ["conn_a:s1:orders", "conn_a:s1:items"],
        grants: GRANTS,
        tool: getOpsToolSpec(TOOL)
      });
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return null;
      const data = envelope.data as { succeeded: number; failed: number };
      expect(data.succeeded).toBe(2);
      expect(data.failed).toBe(0);
      return envelope.data;
    });
    expect(overlayOrders).toBeTruthy();
    expect(fileReadsOf(s1Manifest)).toBe(2);
    expect(parsesOf(manifestText)).toBe(2);
    expect(probe.count("execute.restoreDraft", `conn_a:s1:orders@${versionOrders}`)).toBe(1);
    expect(probe.count("execute.restoreDraft", `conn_a:s1:items@${versionItems}`)).toBe(1);
    // restore 真实落盘：两份 Overlay 回到各自版本内容。
    expect(await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8")).toContain("g_orders_seed");
    expect(await readFile(path.join(projectRoot, "semantic-layer", "conn_a", "items.yaml"), "utf8")).toContain("g_items_seed");
  });
});

describe("REQ-0375 P0-1 直接预览内部原文与 restore 历史字节", () => {
  it("restore/import 计划经内部 WeakMap 携带当前原文与历史字节，公共 perTarget 不含额外原文", async () => {
    const seed = await createTableYamlVersionSnapshotDeferred(
      projectRoot,
      "conn_a",
      "s1",
      "orders",
      "grain:\n  - g_orders_seed\n",
      { operation: "import" }
    );
    const versionId = seed.version!.versionId;
    await writeFile(
      path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"),
      "grain:\n  - current_orders_grain\n",
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "semantic-layer", "conn_a", "items.yaml"),
      "grain:\n  - current_items_grain\n",
      "utf8"
    );

    const adapter = new OpsSourceImportAdapter();
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "conn_a", schema: "s1", table: "orders", action: "restore", versionId },
          {
            connectionId: "conn_a",
            schema: "s1",
            table: "items",
            action: "import",
            yaml: overlayImport(["items_next"])
          }
        ]
      }
    });
    expect(draft.blockers).toEqual([]);

    const restoreTarget = draft.perTarget.find((target) => target.id === "conn_a:s1:orders")!;
    const restoreFacts = getDirectPreviewInternalFacts(restoreTarget);
    expect(restoreFacts?.restoreCandidate).toContain("g_orders_seed");
    expect(restoreFacts?.original).toMatchObject({ origin: "read" });
    expect(String((restoreFacts?.original as Record<string, unknown>).manifest_yaml)).toContain(
      "table: orders"
    );
    expect(String((restoreFacts?.original as Record<string, unknown>).manifest_yaml)).not.toContain(
      "g_orders_seed"
    );
    expect(String((restoreFacts?.original as Record<string, unknown>).overlay_yaml)).toContain(
      "current_orders_grain"
    );
    const restorePublic = JSON.stringify({
      payload: restoreTarget.payload,
      before: restoreTarget.before,
      after: restoreTarget.after
    });
    expect(restorePublic).not.toContain("g_orders_seed");
    expect(restorePublic).not.toContain("current_orders_grain");

    const importTarget = draft.perTarget.find((target) => target.id === "conn_a:s1:items")!;
    const importFacts = getDirectPreviewInternalFacts(importTarget);
    expect(importFacts?.restoreCandidate).toBeUndefined();
    expect(importFacts?.original).toMatchObject({ origin: "read" });
    expect(String((importFacts?.original as Record<string, unknown>).overlay_yaml)).toContain(
      "current_items_grain"
    );
    const importPublic = JSON.stringify({
      payload: importTarget.payload,
      before: importTarget.before,
      after: importTarget.after
    });
    expect(importPublic).not.toContain("current_items_grain");
  });
});

// ─── SC-07 终稿修订：歧义元组缓存键与危险段拒绝回归 ─────────────────────────

describe("SC-07 终稿修订：歧义元组缓存与危险段拒绝", () => {
  it("两个拼接歧义但合法的 (connection, schema) 元组各自解析到正确 Manifest（目标 id 不变）", async () => {
    // 旧缓存键是 `${conn}${schema}` 裸拼接：("ab", "c") 与 ("a", "bc") 同键，
    // 后到的元组会命中前者缓存、拿到错误连接的 Manifest。JSON 元组键下两者各自解析。
    const manifestAB = "semantic-layer/ab/_schema/c.yaml";
    const manifestA = "semantic-layer/a/_schema/bc.yaml";
    await mkdir(path.join(projectRoot, "semantic-layer", "ab", "_schema"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "a", "_schema"), { recursive: true });
    await writeFile(path.join(projectRoot, manifestAB), manifest(["orders"]), "utf8");
    await writeFile(path.join(projectRoot, manifestA), manifest(["items"]), "utf8");

    const probe = makeStatsProbe();
    const adapter = new OpsSourceImportAdapter({ statsSink: probe.sink });
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: {
        targets: [
          { connectionId: "ab", schema: "c", table: "orders", yaml: schemaImport("orders", "extra_a") },
          { connectionId: "a", schema: "bc", table: "items", yaml: schemaImport("items", "extra_b") }
        ]
      }
    });
    // 各自解析成功：旧键下第二个元组会错配到第一份 Manifest、被当成「表不存在」阻断。
    expect(draft.blockers).toEqual([]);
    const [first, second] = draft.perTarget;
    // 公开目标 id 保持 `<conn>:<schema>:<table>`——既有回执与查询 UI 依赖，格式不改。
    expect(first.id).toBe("ab:c:orders");
    expect(second.id).toBe("a:bc:items");
    expect(first.writeSet).toEqual([manifestAB]);
    expect(second.writeSet).toEqual([manifestA]);
    // 两份 Manifest 各自真实读取一次——互不命中对方缓存。
    expect(probe.count("plan.readText", manifestAB)).toBe(1);
    expect(probe.count("plan.readText", manifestA)).toBe(1);
  });

  it("旧式危险路径段目标（import 与 restore）：计划阻断、提交被拒、零写入", async () => {
    const manifestRel = "semantic-layer/conn_a/_schema/s1.yaml";
    const manifestBefore = await readFile(path.join(projectRoot, manifestRel), "utf8");
    const targets = [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["legit"]) },
      { connectionId: "conn_a", schema: "s1", table: "../escape", yaml: schemaImport("orders", "evil") },
      { connectionId: "conn_a", schema: "s1", table: "..\\escape", action: "restore" as const, versionId: "20261203T000000Z-abcdefab" }
    ];

    // 与 planSourceYamlImport / readSource 同款 assertSafeSegment：解析任何文件前先拒危险段。
    const adapter = new OpsSourceImportAdapter();
    const draft = await adapter.buildPlan({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: { targets }
    });
    const byId: Map<string, string[]> = new Map(draft.perTarget.map((target) => [target.id, target.blockers]));
    expect(byId.get("conn_a:s1:orders")).toEqual([]);
    expect(byId.get("conn_a:s1:../escape")).toEqual(["ops_target_unresolvable"]);
    expect(byId.get("conn_a:s1:..\\escape")).toEqual([OPS_SOURCE_NOT_FOUND]);

    const { planId, digest } = await preview(adapter, targets);
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-sc07-segments",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_a:s1:../escape", "conn_a:s1:..\\escape"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(false);
    if (envelope.ok) return;
    expect(envelope.error.code).toBe("ops_plan_blocked");

    // 零写入：Manifest 原样保留；合法目标的 Overlay 未落盘；越界文件名未出现。
    expect(await readFile(path.join(projectRoot, manifestRel), "utf8")).toBe(manifestBefore);
    await expect(
      readFile(path.join(projectRoot, "semantic-layer", "conn_a", "orders.yaml"), "utf8")
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(path.join(projectRoot, "semantic-layer", "escape.yaml"), "utf8")
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});

// ─── REQ-0171 T08 — 后锁权威终判（C6.2） ───────────────────────────────────

describe("REQ-0171 T08 后锁权威终判（C6.2）", () => {
  it("适配器声明权威执行契约（opt-in 标记）", () => {
    const adapter = new OpsSourceImportAdapter();
    expect((adapter as unknown as Record<symbol, unknown>)[OPS_AUTHORITY_EXECUTION_CONTRACT]).toBe(true);
  });

  it("预检通过后撤权：后锁终判拒绝 ⇒ 零文件、零版本、零副作用，原因码与阶段精确", async () => {
    const adapter = new OpsSourceImportAdapter();
    const manifestAbs = path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml");
    const manifestBefore = await readFile(manifestAbs, "utf8");
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: overlayImport(["t08_revoked"]) }
    ]);

    // 活动策略（测试替身）：回调每次都从「当前」策略取证，不做启动期快照；
    // 预检（C6.1b）放行后撤权，后锁终判（C6.2）必须拒绝同连接的本组认领目标。
    const activePolicy = new Set(["conn_b"]);
    const invocations: Array<{
      tool: string;
      groupId: string;
      connectionIds: string[];
      insidePublishWindow: boolean;
    }> = [];
    const recheckGroupAuthority: OpsGroupAuthorityRecheck = async (input) => {
      invocations.push({
        tool: input.tool.name,
        groupId: input.group.id,
        connectionIds: input.targets.map((target) => target.connectionId),
        insidePublishWindow: isInsidePublishCoordinator()
      });
      const stillAuthorized = input.targets.every((target) => activePolicy.has(target.connectionId));
      if (!stillAuthorized) {
        return { ok: false, code: "ops_test_authority_revoked", retryable: false };
      }
      // 预检与后锁终判之间撤权：TOCTOU 窗口只能由持锁终判闭合。
      if (invocations.length === 1) activePolicy.delete("conn_b");
      return { ok: true };
    };

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t08-revoked",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      recheckGroupAuthority
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      per_target: Array<{ id: string; kind: string; code: string | null; stage: string | null }>;
      succeeded: number;
      failed: number;
      operation_state: string;
    };
    expect(data.succeeded).toBe(0);
    expect(data.failed).toBe(1);
    expect(data.operation_state).toBe("failed");
    const [receipt] = data.per_target;
    // 类型化拒绝精确透传：稳定原因码 + authority_after_lock 阶段（组未写）。
    expect(receipt.kind).toBe("failed");
    expect(receipt.code).toBe("ops_test_authority_revoked");
    expect(receipt.stage).toBe("authority_after_lock");

    // 同一组恰好两级判定：预检在锁外、终判在真实发布窗口内（锁在判定期间仍持有），
    // 逐对象携带本组认领目标的连接标识予以复核。
    expect(invocations).toHaveLength(2);
    expect(invocations[0]).toMatchObject({
      tool: TOOL,
      connectionIds: ["conn_b"],
      insidePublishWindow: false
    });
    expect(invocations[1]).toMatchObject({
      tool: TOOL,
      connectionIds: ["conn_b"],
      insidePublishWindow: true
    });
    expect(invocations[0]?.groupId).toBe(invocations[1]?.groupId);

    // 零文件写入：Manifest 原样保留（未被漂移保护之外的逻辑触碰），Overlay 从未创建。
    expect(await readFile(manifestAbs, "utf8")).toBe(manifestBefore);
    await expect(
      readFile(path.join(projectRoot, "semantic-layer", "conn_b", "orders.yaml"), "utf8")
    ).rejects.toMatchObject({ code: "ENOENT" });
    // 零版本快照：历史索引没有本组任何条目。
    expect(await listSnapshotFiles("conn_b", "s1", "orders")).toEqual([]);
    // 零副作用残留：同键重试不被当成已成交重放，而是按新 attempt 重新判定。
    const retry = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t08-revoked",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      recheckGroupAuthority
    });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    const retryData = retry.data as { replayed?: boolean; failed: number };
    expect(retryData.replayed ?? false).toBe(false);
    expect(retryData.failed).toBe(1);
    expect(await readFile(manifestAbs, "utf8")).toBe(manifestBefore);
  });

  it("权威保持：既有合法提交照常落盘（含版本快照），终判发生在发布窗口内", async () => {
    const adapter = new OpsSourceImportAdapter();
    const manifestAbs = path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml");

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_b", schema: "s1", table: "orders", yaml: schemaImport("orders", "t08_legal") }
    ]);

    const windowFlags: boolean[] = [];
    // 始终放行的合法权威：提交语义与旧路径完全一致。
    const recheckGroupAuthority: OpsGroupAuthorityRecheck = async () => {
      windowFlags.push(isInsidePublishCoordinator());
      return { ok: true };
    };

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-t08-legal",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_b:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      recheckGroupAuthority
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      per_target: Array<{ id: string; kind: string }>;
      succeeded: number;
      failed: number;
    };
    expect(data.succeeded).toBe(1);
    expect(data.failed).toBe(0);
    expect(data.per_target[0]?.kind).toBe("succeeded");

    // 恰好两级判定：预检在锁外、后锁终判在发布窗口内——契约未被绕过。
    expect(windowFlags).toEqual([false, true]);

    // 合法提交照常落盘：Manifest 写入新列，版本快照按旧语义创建。
    expect(await readFile(manifestAbs, "utf8")).toContain("t08_legal");
    expect(await listSnapshotFiles("conn_b", "s1", "orders")).toHaveLength(1);
  });
});

describe("REQ-0173 锁内校验：同组只做一次内容镜像", () => {
  it("同 Manifest 两张表同组提交：内容镜像准备一次，逐表各校验一次", async () => {
    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", schema: "s1", table: "orders", yaml: schemaImport("orders", "mirror_once_a") },
      { connectionId: "conn_a", schema: "s1", table: "items", yaml: schemaImport("items", "mirror_once_b") }
    ]);
    vi.mocked(validateSource).mockClear();

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-source-mirror-once",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders", "conn_a:s1:items"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
    if (!envelope.ok) return;
    expect((envelope.data as { succeeded: number }).succeeded).toBe(2);
    const mirrorFlags = vi.mocked(validateSource).mock.calls.map((call) => (call[5] as { mirrorPrepared?: boolean } | undefined)?.mirrorPrepared === true);
    expect(mirrorFlags).toEqual([false, true]);
  });
});

/**
 * 列出某表的历史快照文件（相对路径）。
 *
 * 快照目录名是 `sha256(conn/schema/table)` 的前 16 位——与实现同源。
 */
/**
 * 列出某表的历史快照文件（相对路径）。
 *
 * 快照目录名是 `sha256(conn/schema/table)` 的前 16 位——与实现同源。
 */
async function listSnapshotFiles(conn: string, schema = "s1", table = "orders"): Promise<string[]> {
  const { createHash } = await import("node:crypto");
  const dir = createHash("sha256").update(`${conn}/${schema}/${table}`).digest("hex").slice(0, 16);
  const root = path.join(projectRoot, ".ktx-ui", "table-yaml-history", "snapshots", dir);
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(root).catch(() => [] as string[]);
  return entries.map((file) => `${dir}/${file}`).sort();
}

// ─── REQ-0171 T08 / REQ-0173 T07 —— 数据面依赖接线（semantic 路径）────────────

function sha256Hex(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

const OVERLAY_REL = "semantic-layer/conn_a/orders.yaml";

function sourceOverlayAbs(): string {
  return path.join(projectRoot, OVERLAY_REL);
}

function verifiedEmptyHook(
  currentAccessConfigOverride?: () => Promise<import("../../proxy/identity").AccessConfig | null>
): OpsDataPlaneRuntimeHook {
  return {
    currentAccessConfig: currentAccessConfigOverride ?? (async () => parseAccessConfigText("roles: {}\nusers: []\n"))
  };
}

function previewOverlay(): Promise<{ planId: string; digest: string }> {
  return preview(new OpsSourceImportAdapter(), [
    { connectionId: "conn_a", schema: "s1", table: "orders", yaml: overlayImport(["id"]) }
  ]);
}

describe("REQ-0171 T08 / REQ-0173 T07 数据面依赖接线（Source semantic）", () => {
  it("选定路径：内容文件实际改变 → semantic 依赖经唯一 hook 提交一次，payload 精确同窗口字节", async () => {
    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await previewOverlay();

    const captured: OpsCapturedDataPlaneDependency[] = [];
    const hook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async (dependency) => {
        captured.push(dependency);
        return { committed: true, rev: 7 };
      }
    };
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-commit",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: hook
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");

    expect(captured).toHaveLength(1);
    const dependency = captured[0];
    expect(typeof dependency.executionId).toBe("string");
    expect(dependency.executionId.length).toBeGreaterThan(0);
    expect(dependency.kind).toBe("semantic");
    expect(dependency.connections).toEqual(["conn_a"]);
    // exact by same host：只有**实际改变**的文件进入依赖——本组即新建 overlay。
    const writtenText = await readFile(sourceOverlayAbs(), "utf8");
    expect(dependency.files).toEqual([{ path: OVERLAY_REL, sha256: sha256Hex(writtenText) }]);
  });

  it("同内容再导入（文件未实际改变）→ 不做依赖换代，hook 不被调用", async () => {
    const adapter = new OpsSourceImportAdapter();
    const captured: OpsCapturedDataPlaneDependency[] = [];
    const hook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async (dependency) => {
        captured.push(dependency);
        return { committed: true };
      }
    };

    // 第一轮：建立 overlay（实际改变 → 恰好提交一次）。
    const planOne = await previewOverlay();
    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-nop-1",
      planId: planOne.planId,
      confirmDigest: planOne.digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: hook
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect((first.data as { operation_state: string }).operation_state).toBe("succeeded");
    expect(captured).toHaveLength(1);

    // 第二轮：同一语义内容再导入——写后字节保持一致 ⇒ 无依赖换代，hook 不调用。
    captured.length = 0;
    const planTwo = await previewOverlay();
    const second = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-nop-2",
      planId: planTwo.planId,
      confirmDigest: planTwo.digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: hook
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect((second.data as { operation_state: string }).operation_state).toBe("succeeded");
    expect(captured).toHaveLength(0);
  });

  it("显式 hook 未携依赖激活回调 → 首个写之前 fail closed（零文件）；接线修好后同键重试成交", async () => {
    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await previewOverlay();

    const wiredHook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async () => ({ committed: true })
    };
    // 先以未携回调的 hook 提交——任何写入之前即本组失败。
    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-unwired",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: verifiedEmptyHook() // 缺 commitDependency
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as {
      per_target: Array<{ id: string; kind: string }>;
      operation_state: string;
    };
    expect(firstData.operation_state).toBe("failed");
    expect(firstData.per_target).toHaveLength(1);
    expect(firstData.per_target[0]).toMatchObject({ id: "conn_a:s1:orders", kind: "failed" });
    // fail closed：锁内任何读取开始之前拒绝——overlay 文件必须不存在（零写入、零效果）。
    await expect(readFile(sourceOverlayAbs(), "utf8")).rejects.toThrow();
    const row = (await getOpsDatabase())
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("conn_a:s1:orders") as { status: string; result: string };
    expect(row.status).toBe("failed");
    expect(row.result).toContain(OPS_DATA_PLANE_ACTIVATION_UNWIRED);

    // 接线修好（lead 注入依赖激活回调）→ 同键重试成交。
    const second = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-unwired",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: wiredHook
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect((second.data as { operation_state: string }).operation_state).toBe("succeeded");
    const writtenText = await readFile(sourceOverlayAbs(), "utf8");
    expect(writtenText).toContain("grain");
  });

  it("hook 激活未确认 → 转 recovery_required：写后文件保留、组标记阻断，交恢复核验", async () => {
    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await previewOverlay();

    const failingHook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async () => false // 假值 ⇒ 激活未确认
    };
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-unconfirmed",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: failingHook
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      per_target: Array<{ id: string; kind: string }>;
      blocked_groups: string[];
      operation_state: string;
    };
    expect(data.operation_state).toBe("recovery_required");
    expect(data.per_target).toHaveLength(1);
    expect(data.per_target[0]).toMatchObject({ id: "conn_a:s1:orders", kind: "recovery_required" });
    expect(data.blocked_groups.length).toBeGreaterThan(0);
    // 写已生效：overlay 保留写后内容（不静默收回），恢复路径据此续完。
    const writtenText = await readFile(sourceOverlayAbs(), "utf8");
    expect(writtenText).toContain("grain");
    const row = (await getOpsDatabase())
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("conn_a:s1:orders") as { status: string; result: string };
    expect(row.status).toBe("recovery_required");
    expect(row.result).toContain(OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED);
  });
});

describe("REQ-0171 T08 / REQ-0173 T07 pre-effect 守卫接线（Source semantic）", () => {
  const MANIFEST_REL = "semantic-layer/conn_a/_schema/s1.yaml";

  function manifestAbs(): string {
    return path.join(projectRoot, MANIFEST_REL);
  }

  it("守卫拒绝（effect 未运行）→ 零字节拒绝（零文件零版本）；同键重试授权 → effect 恰好一次＋input 精确捕获", async () => {
    const adapter = new OpsSourceImportAdapter();
    const { planId, digest } = await previewOverlay();
    const manifestBefore = await readFile(manifestAbs(), "utf8");

    let fallbackCalls = 0;
    const denyingHook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      // commitDependency 在守卫在场时**绝不**允许回落（计数必须为 0）。
      commitDependency: async () => {
        fallbackCalls += 1;
        return { committed: true };
      },
      runGuardedDependencyChange: async () => false // 拒绝：绝不运行 effect
    };
    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-guard",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: denyingHook
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as {
      per_target: Array<{ id: string; kind: string }>;
      operation_state: string;
    };
    expect(firstData.operation_state).toBe("failed");
    expect(firstData.per_target).toHaveLength(1);
    expect(firstData.per_target[0]).toMatchObject({ id: "conn_a:s1:orders", kind: "failed" });
    // 未调用 effect ⇒ 零字节零版本：overlay 不存在、Manifest 字节不变、无快照；旧零回落。
    await expect(readFile(sourceOverlayAbs(), "utf8")).rejects.toThrow();
    expect(await readFile(manifestAbs(), "utf8")).toBe(manifestBefore);
    expect(await listSnapshotFiles("conn_a")).toHaveLength(0);
    expect(fallbackCalls).toBe(0);
    const deniedRow = (await getOpsDatabase())
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("conn_a:s1:orders") as { status: string; result: string };
    expect(deniedRow.status).toBe("failed");
    expect(deniedRow.result).toContain(OPS_DATA_PLANE_GUARD_REJECTED);

    // 同键重试：守卫授权 → effect 恰好一次，input 为写前候选字节的精确捕获。
    const captured: OpsGuardedDependencyChangeInput[] = [];
    let effectRuns = 0;
    const allowingHook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async () => {
        fallbackCalls += 1;
        return { committed: true };
      },
      runGuardedDependencyChange: async (input, effect) => {
        captured.push(input);
        effectRuns += 1;
        await effect();
        return true;
      }
    };
    const second = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-wal-src-guard",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["conn_a:s1:orders"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: allowingHook
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect((second.data as { operation_state: string }).operation_state).toBe("succeeded");
    expect(effectRuns).toBe(1);
    expect(fallbackCalls).toBe(0);
    expect(captured).toHaveLength(1);
    const input = captured[0];
    expect(typeof input.executionId).toBe("string");
    expect(input.executionId.length).toBeGreaterThan(0);
    expect(input.kind).toBe("semantic");
    expect(input.connections).toEqual(["conn_a"]);
    // exact by same host：写前候选字节摘要 == 实际落盘内容（本组即新建 overlay）。
    const writtenText = await readFile(sourceOverlayAbs(), "utf8");
    expect(writtenText).toContain("grain");
    expect(input.files).toEqual([{ path: OVERLAY_REL, sha256: sha256Hex(writtenText) }]);
    // narrowing 精确交接：本组目标变更的表（connectionId + schema + table）。
    expect(input.narrowingTables).toEqual([{ connectionId: "conn_a", schema: "s1", table: "orders" }]);
    // effect 内含同一原有发布流水：版本快照照常创建。
    expect(await listSnapshotFiles("conn_a")).toHaveLength(1);
  });
});
