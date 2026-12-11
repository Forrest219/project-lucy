/**
 * L25-16 S3 — `lucy_ops_connection_tables` 批量写（Spec §3.3 / §6.3，R07 / R15，G17 / G26）。
 *
 * 覆盖本阶段仍缺的直接测试：
 * - **控制面拒绝 `deleteManifest` / `deleteOverlays`**：控制面只改 ktx.yaml，不删语义文件。
 * - **连接表任一失败 ⇒ 整批不写**：组内任一成员不可执行（校验失败）时，同组全部成员都不写，
 *   ktx.yaml 保持字节不变。
 * - **预览后被外部修改 ⇒ 整批不写**：锁内复算基线时发现外部修改即整批拒绝，且**不得**用回滚
 *   覆盖别人的外部修改（回滚不是"补偿写入"）。
 *
 * 原子性口径是 `batch_all_or_nothing`：全部 KTX 连接配置在同一份 ktx.yaml，一次合并写就是一个
 * 原子组，组内不能报告部分成功。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAccessConfig, invalidateAccessConfigCache, parseAccessConfigText } from "../../proxy/identity";
import {
  buildAdminPermissionContext,
  loadSourceMapSnapshot,
  previewSubjectPermissionsForCandidate,
  resolveEffectivePermissionsBatchForAdmin
} from "../../proxy/acl";
import {
  ktxYamlPatchParseCountsForTests,
  resetKtxYamlPatchParseCountsForTests
} from "../../enabled-tables";
import { getOpsToolSpec } from "../control-plane";
import {
  OPS_DATA_PLANE_ACTIVATION_UNWIRED,
  OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED,
  OPS_DATA_PLANE_GUARD_REJECTED,
  requireAuthorityContractAdapter,
  runOpsCommit,
  runOpsPreview,
  type OpsCapturedDataPlaneDependency,
  type OpsDataPlaneRuntimeHook,
  type OpsGroupContext,
  type OpsGuardedDependencyChangeInput,
  type OpsPlanTarget
} from "../ops-batch";
import { getOpsDatabase } from "../ops-idempotency";
import type { OpsGrant } from "../ops-grants";
import { OpsConnectionTablesAdapter, parseConnectionTableTargets } from "../ops-ktx-batch";
import {
  createPhaseCatalogLoader,
  evaluateRetainedQueryGuard,
  normalizedEnabledTablesByConnection,
  OPS_RETAINED_QUERY_DENIED,
  OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE,
  opsKtxSharedInputCountsForTests,
  parseKtxConnectionStates,
  resetOpsKtxSharedInputCountsForTests
} from "../ops-ktx-shared-inputs";

const TOOL = "lucy_ops_connection_tables";

const GRANTS: OpsGrant[] = [
  { tools: [TOOL], asset_kinds: ["governance"], connections: ["conn_a", "conn_b"] }
];

const KTX_YAML = `connections:
  conn_a:
    driver: postgres
    schemas:
      - s1
    enabled_tables:
      - s1.orders
  conn_b:
    driver: postgres
    schemas:
      - s1
    enabled_tables:
      - s1.orders
`;

const MANIFEST = `tables:
  orders:
    table: orders
    columns:
      - name: id
        type: integer
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let ktxPath: string;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-ops-ktx-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_b", "_schema"), { recursive: true });
  ktxPath = path.join(projectRoot, "ktx.yaml");
  await writeFile(ktxPath, KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "roles: {}\nusers: []\n", "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"), MANIFEST, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml"), MANIFEST, "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await writeFile(ktxPath, KTX_YAML, "utf8");
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
});

async function preview(
  adapter: OpsConnectionTablesAdapter,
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

describe("L25-16 S3 控制面不提供语义内容删除", () => {
  it("target 带 deleteManifest → 拒绝（ops_schema_content_delete_unsupported）", () => {
    expect(() =>
      parseConnectionTableTargets({
        targets: [{ connectionId: "conn_a", removeSchema: "s1", deleteManifest: true }]
      })
    ).toThrowError(
      expect.objectContaining({ code: "ops_schema_content_delete_unsupported" })
    );
  });

  it("target 带 deleteOverlays → 拒绝（ops_schema_content_delete_unsupported）", () => {
    expect(() =>
      parseConnectionTableTargets({
        targets: [{ connectionId: "conn_a", enabledTables: ["s1.orders"], deleteOverlays: true }]
      })
    ).toThrowError(
      expect.objectContaining({ code: "ops_schema_content_delete_unsupported" })
    );
  });

  it("拒绝发生在解析阶段 ⇒ 计划不会产生，ktx.yaml 不动", async () => {
    const before = await readFile(ktxPath, "utf8");
    const adapter = new OpsConnectionTablesAdapter();
    await expect(
      runOpsPreview({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        request: { targets: [{ connectionId: "conn_a", removeSchema: "s1", deleteManifest: true }] }
      })
    ).rejects.toThrowError(expect.objectContaining({ code: "ops_schema_content_delete_unsupported" }));
    expect(await readFile(ktxPath, "utf8")).toBe(before);
  });
});

describe("L25-16 S3 连接表整批全成或全拒", () => {
  it("任一连接的启用表校验失败 ⇒ 整批不写（两个目标都判失败，ktx.yaml 字节不变）", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const before = await readFile(ktxPath, "utf8");

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] },
      // conn_b 请求一张既没被扫描到、也不在原启用列表里的表 → 校验失败。
      { connectionId: "conn_b", enabledTables: ["s9.not_scanned"] }
    ]);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-invalid",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "tables:conn_b"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });

    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      per_target: Array<{ id: string; kind: string; code: string | null }>;
      succeeded: number;
      failed: number;
    };
    // 整批不写：没有任何成员成功，**连本来合法的 conn_a 也不能成功**。
    expect(data.succeeded).toBe(0);
    expect(data.failed).toBe(2);
    for (const item of data.per_target) {
      expect(item.kind).toBe("failed");
      expect(item.code).toBe("ops_group_blocked");
    }

    expect(await readFile(ktxPath, "utf8")).toBe(before);
  });

  it("预览后被外部修改 ⇒ 整批不写，且不得用回滚覆盖外部修改", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] }
    ]);

    // 外部修改：在预览之后改了 conn_a 的 enabled_tables。
    const externallyModified = KTX_YAML.replace(
      "  conn_a:\n    driver: postgres\n    schemas:\n      - s1\n    enabled_tables:\n      - s1.orders\n",
      "  conn_a:\n    driver: postgres\n    schemas:\n      - s1\n    enabled_tables:\n      - s1.orders\n      - s1.externally_added\n"
    );
    await writeFile(ktxPath, externallyModified, "utf8");

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-external",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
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
    expect(data.succeeded).toBe(0);
    expect(data.failed).toBe(1);

    // 整批不写：ktx.yaml 必须仍是**外部修改之后**的内容（回滚不得覆盖别人的改动）。
    expect(await readFile(ktxPath, "utf8")).toBe(externallyModified);
  });

  it("写入成功后效果阶段按目标 id 落成 activated，而不是停在 none", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] }
    ]);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-effect-phase",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });

    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { per_target: Array<{ id: string; kind: string }> };
    expect(data.per_target.map((item) => item.kind)).toEqual(["succeeded"]);

    const database = await getOpsDatabase();
    const row = database
      .prepare("SELECT target_id, effect_phase, status FROM ops_targets WHERE target_id = ?")
      .get("tables:conn_a") as { target_id: string; effect_phase: string; status: string };
    expect(row.effect_phase).toBe("activated");
    expect(row.status).toBe("succeeded");
  });

  it("catalog 重载失败后 effect_phase 停在 written，收尾不得写回 none", async () => {
    const catalog = await import("../../catalog-reload.js");
    const reload = vi.spyOn(catalog, "reloadCatalog").mockRejectedValueOnce(new Error("reload failed"));
    try {
      const adapter = new OpsConnectionTablesAdapter();
      const { planId, digest } = await preview(adapter, [
        { connectionId: "conn_a", enabledTables: ["s1.orders"] }
      ]);
      const envelope = await runOpsCommit({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        idempotencyKey: "idem-ktx-reload-fail",
        planId,
        confirmDigest: digest,
        requestTargetIds: ["tables:conn_a"],
        grants: GRANTS,
        tool: getOpsToolSpec(TOOL)
      });
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const data = envelope.data as { per_target: Array<{ kind: string }> };
      expect(data.per_target.map((item) => item.kind)).toEqual(["recovery_required"]);
      const database = await getOpsDatabase();
      const row = database
        .prepare("SELECT effect_phase, status FROM ops_targets WHERE target_id = ?")
        .get("tables:conn_a") as { effect_phase: string; status: string };
      expect(row.status).toBe("recovery_required");
      expect(row.effect_phase).toBe("written");
    } finally {
      reload.mockRestore();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// REQ-0161 §4.1「问数可用性」保留查询守卫 + REQ-0173 T07 阶段共享输入。
//
// 确定性证明（全部经真实 ACL 编译入口，不打桩）：
// - 同一角色保留成功：选择器在候选态仍匹配保留表 ⇒ 守卫放行；
// - 显式停用拒绝：停用表按现有策略失去能力，保留表继续可用；
// - 整 Role 失效：一个选择器零匹配拖累整个 Role（跨 Role 保留能力连带丢失）⇒
//   预览阻断 + 提交拒绝 + ktx.yaml 零写入；
// - 漂移后拒绝：预览之后身份配置变化使保留授权落空 ⇒ 锁内提交边界拒绝写入；
//   恢复合法配置后同一计划/幂等键重试成交（eligible recovery）。
// - T07 计数：每阶段 ktx.yaml 只解析一次、磁盘目录按规范连接每阶段只现取一次。
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_ACCESS_YAML = "roles: {}\nusers: []\n";

const GUARD_KTX_YAML = `connections:
  conn_a:
    driver: postgres
    schemas:
      - s1
    enabled_tables:
      - s1.orders
      - s1.returns
  conn_b:
    driver: postgres
    schemas:
      - s1
    enabled_tables:
      - s1.orders
`;

const GUARD_MANIFEST_PAIR = `tables:
  orders:
    table: s1.orders
    columns:
      - name: id
        type: integer
  returns:
    table: s1.returns
    columns:
      - name: id
        type: integer
`;

/** 一个选择器同时覆盖两张表——停用其一仍保留另一张的匹配。 */
const ACCESS_ROLE_PAIR = `roles:
  reader_pair:
    allow:
      tools: [lucy_query, lucy_read_source]
      connections: [conn_a]
      tableSelectors:
        - connection: conn_a
          schema: s1
          names: [orders, returns]
users:
  - id: agent_pair
    enabled: true
    roles: [reader_pair]
    tokens: []
`;

/** 两个独立角色：窄角色只覆盖 orders，停用后零匹配 ⇒ 整个 Role 失效拖累主体。 */
const ACCESS_TWO_ROLES = `roles:
  narrow_orders:
    allow:
      tools: [lucy_query]
      connections: [conn_a]
      tableSelectors:
        - connection: conn_a
          schema: s1
          names: [orders]
  broad_returns:
    allow:
      tools: [lucy_query]
      connections: [conn_a]
      tableSelectors:
        - connection: conn_a
          schema: s1
          names: [returns]
users:
  - id: agent_two_roles
    enabled: true
    roles: [narrow_orders, broad_returns]
    tokens: []
`;

/** 主体的全部访问就是将被显式停用的表——失去它们是被允许的。 */
const ACCESS_ONLY_ORDERS = `roles:
  only_orders:
    allow:
      tools: [lucy_query]
      connections: [conn_a]
      tableSelectors:
        - connection: conn_a
          schema: s1
          names: [orders]
users:
  - id: agent_only_orders
    enabled: true
    roles: [only_orders]
    tokens: []
`;

function accessConfigPath(): string {
  return path.join(projectRoot, "webui", "config", "access.yaml");
}

/** 权威内容根是 `<projectRoot>/config/`（paths.ts）；ACL 来源图只从这里读。 */
function guardSchemaDir(conn: string): string {
  return path.join(projectRoot, "config", "semantic-layer", conn, "_schema");
}

function schemaFilePath(conn: string, name: string): string {
  return path.join(guardSchemaDir(conn), name);
}

async function installGuardFixture(accessYaml: string): Promise<void> {
  await writeFile(ktxPath, GUARD_KTX_YAML, "utf8");
  await mkdir(guardSchemaDir("conn_a"), { recursive: true });
  await writeFile(schemaFilePath("conn_a", "s1.yaml"), GUARD_MANIFEST_PAIR, "utf8");
  await writeFile(accessConfigPath(), accessYaml, "utf8");
  invalidateAccessConfigCache();
  resetOpsKtxSharedInputCountsForTests();
}

async function restoreGuardFixture(): Promise<void> {
  await writeFile(ktxPath, KTX_YAML, "utf8");
  await writeFile(accessConfigPath(), DEFAULT_ACCESS_YAML, "utf8");
  await rm(path.join(projectRoot, "config", "semantic-layer"), { recursive: true, force: true });
  invalidateAccessConfigCache();
  resetOpsKtxSharedInputCountsForTests();
  resetKtxYamlPatchParseCountsForTests();
}

function enabledMapFromKtxText(text: string): Map<string, Set<string>> {
  return normalizedEnabledTablesByConnection(parseKtxConnectionStates(text));
}

describe("REQ-0161 §4.1 / REQ-0173 T07 保留查询守卫与阶段共享输入", () => {
  afterEach(async () => {
    await restoreGuardFixture();
  });

  it("同一选择器保留匹配 ⇒ 守卫放行；显式停用的表按现有 ACL 口径失去能力", async () => {
    await installGuardFixture(ACCESS_ROLE_PAIR);
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.returns"] }
    ]);
    // T07：计划阶段 ktx.yaml 只解析一次；conn_a 磁盘目录只现取一次；守卫 1 主体 × 2 态。
    let counts = opsKtxSharedInputCountsForTests();
    expect(counts.ktxTextParses).toBe(1);
    expect(counts.diskCatalogScans).toBe(1);
    expect(counts.guardSubjectResolutions).toBe(2);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-guard-retained",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { per_target: Array<{ id: string; kind: string }>; operation_state: string };
    expect(data.operation_state).toBe("succeeded");
    expect(data.per_target.map((item) => item.kind)).toEqual(["succeeded"]);
    // T07：锁内执行重读并解析当前配置一次 + 唯最终候选解析一次；不再扫目录。
    counts = opsKtxSharedInputCountsForTests();
    expect(counts.ktxTextParses).toBe(3);
    expect(counts.diskCatalogScans).toBe(1);
    expect(counts.guardSubjectResolutions).toBe(4);

    const written = await readFile(ktxPath, "utf8");
    expect(written).not.toBe(beforeText);
    // conn_a 的实际启用列表只剩保留范围（按连接精确核对，不靠整文件子串）。
    expect(parseKtxConnectionStates(written).get("conn_a")?.enabledTables).toEqual(["s1.returns"]);
    expect(parseKtxConnectionStates(written).get("conn_b")?.enabledTables).toEqual(["s1.orders"]);

    // 同一 Agent 的保留能力用真实 ACL 口径核对（不计入上方计数断言）。
    const config = await getAccessConfig({ fresh: true });
    const sourceMap = await loadSourceMapSnapshot({ fresh: true });
    const subject = { userId: "agent_pair", roles: ["reader_pair"] };

    const beforeResolution = await previewSubjectPermissionsForCandidate(config, subject, {
      sourceMap,
      enabledTables: enabledMapFromKtxText(beforeText)
    });
    if (!beforeResolution.ok) throw new Error(`写前应可编译：${beforeResolution.reason}`);
    expect(
      [...new Set(beforeResolution.permissions.capabilities.map((cap) => cap.physicalTable))].sort()
    ).toEqual(["s1.orders", "s1.returns"]);

    const afterResolution = await previewSubjectPermissionsForCandidate(config, subject, {
      sourceMap,
      enabledTables: enabledMapFromKtxText(written)
    });
    if (!afterResolution.ok) throw new Error(`保留范围写后必须仍可编译：${afterResolution.reason}`);
    // 显式停用：s1.orders 的全部能力消失；s1.returns 的逐工具能力完整保留。
    expect(
      [...new Set(afterResolution.permissions.capabilities.map((cap) => cap.physicalTable))].sort()
    ).toEqual(["s1.returns"]);
    expect(
      [...new Set(afterResolution.permissions.capabilities.map((cap) => cap.tool))].sort()
    ).toEqual(["lucy_query", "lucy_read_source"]);
  });

  it("选择器零匹配拖累整个 Role ⇒ 预览阻断、提交拒绝且 ktx.yaml 字节不变", async () => {
    await installGuardFixture(ACCESS_TWO_ROLES);
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");

    const envelope = await runOpsPreview({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: { targets: [{ connectionId: "conn_a", enabledTables: ["s1.returns"] }] }
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      plan_id: string;
      confirm_digest: string;
      blockers: string[];
      per_target: Array<{ id: string; blockers: string[] }>;
    };
    expect(data.blockers).toEqual([OPS_RETAINED_QUERY_DENIED]);
    expect(data.per_target).toHaveLength(1);
    expect(data.per_target[0]?.id).toBe("tables:conn_a");
    expect(data.per_target[0]?.blockers).toEqual([OPS_RETAINED_QUERY_DENIED]);
    // 不暴露身份：对外只有目标范围内的信息。
    expect(JSON.stringify(data)).not.toContain("agent_two_roles");
    expect(JSON.stringify(data)).not.toContain("narrow_orders");
    expect(JSON.stringify(data)).not.toContain("broad_returns");

    // 守卫的稳定失败分类：候选使主体整体编不过，且不能证明失去的全在显式停用范围内。
    const verdict = await evaluateRetainedQueryGuard({
      current: enabledMapFromKtxText(beforeText),
      candidate: enabledMapFromKtxText(beforeText.replace("      - s1.orders\n", "")),
      removed: new Map([["conn_a", new Set(["s1.orders"])]])
    });
    expect(verdict).toEqual({
      ok: false,
      code: OPS_RETAINED_QUERY_DENIED,
      reason: "retained_resolution_loss"
    });

    // 提交边界：被阻断的计划在任何写入之前被拒绝。
    const commit = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-guard-whole-role",
      planId: data.plan_id,
      confirmDigest: data.confirm_digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(commit.ok).toBe(false);
    if (commit.ok) return;
    expect(commit.error.code).toBe("ops_plan_blocked");
    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);
  });

  it("主体失去的访问全部位于显式停用范围 ⇒ 允许预览并提交", async () => {
    await installGuardFixture(ACCESS_ONLY_ORDERS);
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");

    // 守卫判定：候选让 only_orders 整体编不过，但它失去的能力全部 ∈ 显式停用集合。
    const verdict = await evaluateRetainedQueryGuard({
      current: enabledMapFromKtxText(beforeText),
      candidate: enabledMapFromKtxText(beforeText.replace("      - s1.orders\n", "")),
      removed: new Map([["conn_a", new Set(["s1.orders"])]])
    });
    expect(verdict).toEqual({ ok: true });

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.returns"] }
    ]);
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-guard-explicit-loss",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");
    const written = await readFile(ktxPath, "utf8");
    expect(parseKtxConnectionStates(written).get("conn_a")?.enabledTables).toEqual(["s1.returns"]);
  });

  it("预览后身份配置变化使保留授权落空 ⇒ 提交边界拒绝写入；恢复后同计划重试成交", async () => {
    await installGuardFixture(ACCESS_ROLE_PAIR);
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");

    // 预览时：agent_pair 的保留查询不受影响，计划有效。
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.returns"] }
    ]);
    const countsAfterPreview = opsKtxSharedInputCountsForTests();
    expect(countsAfterPreview.guardSubjectResolutions).toBe(2);

    // 预览之后：配置变化（另一 Agent 的角色组变成零匹配会拖累整个 Role 的形态）。
    await writeFile(accessConfigPath(), ACCESS_TWO_ROLES, "utf8");
    invalidateAccessConfigCache();

    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-guard-race",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as {
      per_target: Array<{ id: string; kind: string; code: string | null }>;
      succeeded: number;
      failed: number;
    };
    expect(firstData.succeeded).toBe(0);
    expect(firstData.failed).toBe(1);
    // 锁内复核在写入之前 ⇒ ktx.yaml 字节不变（无任何写，更无回滚覆盖）。
    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);

    // 提交边界守卫的 T07 行为：当前配置 + 唯最终候选各解析一次。
    const countsAfterRefusedCommit = opsKtxSharedInputCountsForTests();
    expect(countsAfterRefusedCommit.ktxTextParses).toBe(
      countsAfterPreview.ktxTextParses + 2
    );

    // 持久化结果保留稳定守卫码与可重试下一步，且不暴露身份。
    const database = await getOpsDatabase();
    const row = database
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("tables:conn_a") as { status: string; result: string };
    expect(row.status).toBe("failed");
    expect(row.result).toContain(OPS_RETAINED_QUERY_DENIED);
    expect(row.result).toContain("next_action");
    expect(row.result).not.toContain("agent_two_roles");
    expect(row.result).not.toContain("narrow_orders");

    // 合法恢复路径：所有者把授权形态调整回去 ⇒ 同计划同幂等键重试成交。
    await writeFile(accessConfigPath(), ACCESS_ROLE_PAIR, "utf8");
    invalidateAccessConfigCache();
    const second = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-guard-race",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const secondData = second.data as {
      per_target: Array<{ id: string; kind: string; attempt: number }>;
      operation_state: string;
    };
    expect(secondData.operation_state).toBe("succeeded");
    expect(secondData.per_target.map((item) => item.kind)).toEqual(["succeeded"]);
    expect(secondData.per_target.map((item) => item.attempt)).toEqual([2]);
    const written = await readFile(ktxPath, "utf8");
    expect(parseKtxConnectionStates(written).get("conn_a")?.enabledTables).toEqual(["s1.returns"]);
  });

  it("来源图证据不可用 ⇒ 受影响的缩减变更安全失败；修复证据后重新预览放行", async () => {
    await installGuardFixture(ACCESS_ROLE_PAIR);
    // 同连接重名来源 ⇒ source map compileError（守卫无法证明 `s2.yaml` 的影响）。
    await writeFile(
      schemaFilePath("conn_a", "s2.yaml"),
      "tables:\n  orders:\n    table: s2.orders_dup\n",
      "utf8"
    );
    const adapter = new OpsConnectionTablesAdapter();
    const denied = await runOpsPreview({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: { targets: [{ connectionId: "conn_a", enabledTables: ["s1.returns"] }] }
    });
    expect(denied.ok).toBe(true);
    if (!denied.ok) return;
    const deniedData = denied.data as {
      blockers: string[];
      per_target: Array<{ id: string; blockers: string[] }>;
    };
    expect(deniedData.blockers).toEqual([OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE]);
    expect(deniedData.per_target[0]?.blockers).toEqual([OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE]);
    expect(JSON.stringify(deniedData)).not.toContain("agent_pair");

    // 修复证据（移除重名来源）后：同一变更可重新预览且不再被阻断。
    await rm(schemaFilePath("conn_a", "s2.yaml"), { force: true });
    const allowed = await runOpsPreview({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: { targets: [{ connectionId: "conn_a", enabledTables: ["s1.returns"] }] }
    });
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) return;
    const allowedData = allowed.data as { blockers: string[] };
    expect(allowedData.blockers).toEqual([]);
  });

  it("候选不缩减任何启用范围 ⇒ 不读身份配置、不评估主体（既有路径零守卫成本）", async () => {
    await installGuardFixture(ACCESS_ROLE_PAIR);
    const adapter = new OpsConnectionTablesAdapter();

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders", "s1.returns"] },
      { connectionId: "conn_b", enabledTables: ["s1.orders"] }
    ]);
    let counts = opsKtxSharedInputCountsForTests();
    expect(counts.ktxTextParses).toBe(1);
    expect(counts.diskCatalogScans).toBe(2); // 每规范连接一次
    expect(counts.guardSubjectResolutions).toBe(0);

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-guard-no-shrink",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "tables:conn_b"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");
    counts = opsKtxSharedInputCountsForTests();
    // 无缩减 ⇒ 锁内只重读/解析当前配置一次（不解析候选、不评估主体）。
    expect(counts.ktxTextParses).toBe(2);
    expect(counts.diskCatalogScans).toBe(2);
    expect(counts.guardSubjectResolutions).toBe(0);
  });

  it("恢复核验阶段对共享 ktx.yaml 同样只解析一次", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    resetOpsKtxSharedInputCountsForTests();
    const member = (connectionId: string): OpsPlanTarget => ({
      id: `tables:${connectionId}`,
      groupId: "ktx",
      connectionId,
      payload: {
        connectionId,
        enabledTables: ["s1.orders"],
        baseline: { connectionId, enabledTables: ["s1.orders"], schemas: ["s1"] }
      },
      before: null,
      after: { enabledTables: ["s1.orders"] },
      blockers: [],
      writeSet: ["ktx.yaml"],
      audit: {
        changeType: "enabled_tables_update",
        assetKind: "governance",
        targetId: connectionId,
        filePath: "ktx.yaml"
      }
    });
    const ctx: OpsGroupContext = {
      projectRoot,
      group: { id: "ktx", memberIds: ["tables:conn_a", "tables:conn_b"], sharedFiles: ["ktx.yaml"] },
      members: [member("conn_a"), member("conn_b")],
      actor: "ops_agent",
      delegatedFrom: null,
      executionId: "verify-once",
      setEffectPhase: () => undefined
    };
    const result = await adapter.verifyGroup(ctx);
    expect(result.members.map((item) => item.state)).toEqual(["succeeded", "succeeded"]);
    expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(1);
  });

  it("阶段目录加载器：同一规范连接每阶段只现取一次磁盘目录", async () => {
    resetOpsKtxSharedInputCountsForTests();
    const loader = createPhaseCatalogLoader(projectRoot);
    const [first, second, other] = await Promise.all([
      loader("conn_a"),
      loader("conn_a"),
      loader("conn_b")
    ]);
    expect(first).toEqual(second);
    expect(opsKtxSharedInputCountsForTests().diskCatalogScans).toBe(2);
    // 下一阶段（新加载器）重新现取——阶段之间不复用旧结果。
    await createPhaseCatalogLoader(projectRoot)("conn_a");
    expect(opsKtxSharedInputCountsForTests().diskCatalogScans).toBe(3);
  });

  it("多目标合并补丁：整批只做一次 CST 解析 + 一次最终校验，注释与无关字段保留", async () => {
    // 含顶级注释与无关字段的交付形态；conn_b 的 removeSchema 会触发 CST 序列化。
    const commentedKtx = `# 交付配置（顶级注释必须保留）
connections:
  conn_a:
    driver: postgres
    password: keep-me
    schemas:
      - s1
    enabled_tables:
      - s1.orders
  conn_b:
    driver: postgres
    schemas:
      - s1
    enabled_tables:
      - s1.orders
`;
    await writeFile(ktxPath, commentedKtx, "utf8");
    resetOpsKtxSharedInputCountsForTests();
    resetKtxYamlPatchParseCountsForTests();

    const adapter = new OpsConnectionTablesAdapter();
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] },
      { connectionId: "conn_b", removeSchema: "s1" }
    ]);
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-batch-cst-once",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "schema:conn_b:s1"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string; per_target: Array<{ id: string; kind: string }> };
    expect(data.operation_state).toBe("succeeded");
    expect(data.per_target.map((item) => item.kind)).toEqual(["succeeded", "succeeded"]);

    // T07：锁内当前配置解析一次 + 唯最终候选解析一次（守卫因 conn_b 缩减而触发）；
    // 合并补丁本身一次 CST 解析（removeSchema）+ 一次终验，不随目标数放大。
    const counts = opsKtxSharedInputCountsForTests();
    expect(counts.ktxTextParses).toBe(3);
    const patchCounts = ktxYamlPatchParseCountsForTests();
    expect(patchCounts.batchDocParses).toBe(1);
    expect(patchCounts.batchValidationParses).toBe(1);

    const written = await readFile(ktxPath, "utf8");
    // 注释与无关字段在 CST 序列化后仍在；连接级状态按索引核对。
    expect(written).toContain("# 交付配置（顶级注释必须保留）");
    expect(written).toContain("password: keep-me");
    const states = parseKtxConnectionStates(written);
    expect(states.get("conn_a")?.enabledTables).toEqual(["s1.orders"]);
    expect(states.get("conn_b")?.schemas).toEqual([]);
    expect(states.get("conn_b")?.enabledTables).toEqual([]);
  });

  it("纯启用表批量：补丁零 CST 解析、一次终验；不缩减则锁内不解析候选", async () => {
    resetOpsKtxSharedInputCountsForTests();
    resetKtxYamlPatchParseCountsForTests();
    const adapter = new OpsConnectionTablesAdapter();

    // 两个启用表目标（取值与当前一致 → 无缩减）。
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] },
      { connectionId: "conn_b", enabledTables: ["s1.orders"] }
    ]);
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-batch-enable-only",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "tables:conn_b"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");

    const counts = opsKtxSharedInputCountsForTests();
    expect(counts.ktxTextParses).toBe(2); // 计划一次 + 锁内当前一次；无缩减不解析候选
    expect(counts.guardSubjectResolutions).toBe(0);
    const patchCounts = ktxYamlPatchParseCountsForTests();
    expect(patchCounts.batchDocParses).toBe(0); // 无 removeSchema ⇒ 不建 CST
    expect(patchCounts.batchValidationParses).toBe(1);

    const states = parseKtxConnectionStates(await readFile(ktxPath, "utf8"));
    expect(states.get("conn_a")?.enabledTables).toEqual(["s1.orders"]);
    expect(states.get("conn_b")?.enabledTables).toEqual(["s1.orders"]);
  });

  it("守卫按整条 Agent 记录批量解析：含旧式 allow 的主体也计入，整批解析后才判定", async () => {
    // 首个主体（双角色，零匹配拖累整 Role ⇒ 拒绝）在前、携带旧式 `allow` 的主体在后。
    // 批量实现的计数 = 2 主体 × 2 态 = 4；逐主体提前退出的旧实现只会计 2。
    await installGuardFixture(`roles:
  narrow_orders:
    allow:
      tools: [lucy_query]
      connections: [conn_a]
      tableSelectors:
        - connection: conn_a
          schema: s1
          names: [orders]
  broad_returns:
    allow:
      tools: [lucy_query]
      connections: [conn_a]
      tableSelectors:
        - connection: conn_a
          schema: s1
          names: [returns]
users:
  - id: agent_two_roles
    enabled: true
    roles: [narrow_orders, broad_returns]
    tokens: []
  - id: agent_legacy
    enabled: true
    tokens: []
    allow:
      tools: [lucy_query]
      connections: [conn_a]
      tables:
        - s1.orders
`);
    const beforeText = await readFile(ktxPath, "utf8");

    const verdict = await evaluateRetainedQueryGuard({
      current: enabledMapFromKtxText(beforeText),
      candidate: enabledMapFromKtxText(beforeText.replace("      - s1.orders\n", "")),
      removed: new Map([["conn_a", new Set(["s1.orders"])]])
    });
    expect(verdict).toEqual({
      ok: false,
      code: OPS_RETAINED_QUERY_DENIED,
      reason: "retained_resolution_loss"
    });
    expect(opsKtxSharedInputCountsForTests().guardSubjectResolutions).toBe(4);
    expect(JSON.stringify(verdict)).not.toContain("agent_legacy");

    // 对照（不计入上方计数断言）：守卫同款正式批量入口确实把旧式 allow 主体的
    // 整条记录解析出真实能力——两侧启用表态下相同，故不参与拒绝。
    const config = await getAccessConfig({ fresh: true });
    const sourceMap = await loadSourceMapSnapshot({ fresh: true });
    const context = await buildAdminPermissionContext(config, {
      sourceMap,
      enabledTables: enabledMapFromKtxText(beforeText)
    });
    const legacyBatch = await resolveEffectivePermissionsBatchForAdmin(["agent_legacy"], context);
    const legacy = legacyBatch.get("agent_legacy");
    if (!legacy?.ok) throw new Error(`旧式 allow 主体应可编译：${legacy?.ok === false ? legacy.reason : "missing"}`);
    expect(
      [...new Set(legacy.permissions.capabilities.map((cap) => cap.physicalTable))].sort()
    ).toEqual(["s1.orders"]);
  });
});

// ─── REQ-0171 T08 + REQ-0173 T07 —— 权威执行契约与数据面依赖接线 ────────────────

function sha256Hex(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** 已验证空配置（无 Agent）——hook 模式守卫的最小证据。 */
function verifiedEmptyHook(currentAccessConfigOverride?: () => Promise<import("../../proxy/identity").AccessConfig | null>): OpsDataPlaneRuntimeHook {
  return {
    currentAccessConfig: currentAccessConfigOverride ?? (async () => parseAccessConfigText("roles: {}\nusers: []\n"))
  };
}

describe("REQ-0171 T08 权威执行契约（KTX 适配器）", () => {
  it("适配器声明权威执行契约；携带权威成交 → 写前早拒与后锁终判各调用一次", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    expect(() => requireAuthorityContractAdapter(adapter)).not.toThrow();

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] }
    ]);
    let recheckCalls = 0;
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-contract",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      recheckGroupAuthority: async () => {
        recheckCalls += 1;
        return { ok: true };
      }
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");
    // C6.1b 写前早拒 + C6.2 适配器持锁后的后锁终判——恰好两次。
    expect(recheckCalls).toBe(2);
  });

  it("后锁复核拒绝（等锁期间撤权）→ 零写入零效果；权威恢复后同键重试成交", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    // 实际改变：清空 conn_a 的启用列表。
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] }
    ]);

    let recheckCalls = 0;
    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-after-lock",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      recheckGroupAuthority: async () => {
        recheckCalls += 1;
        // 写前早拒放行；后锁终判（等锁期间撤权）拒。
        return recheckCalls === 1
          ? { ok: true }
          : { ok: false, code: "ops_grant_unmatched", retryable: false };
      }
    });
    expect(recheckCalls).toBe(2);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as {
      per_target: Array<{ id: string; kind: string; code: string | null; stage: string | null }>;
      failed: number;
    };
    expect(firstData.failed).toBe(1);
    expect(firstData.per_target).toHaveLength(1);
    expect(firstData.per_target[0]).toMatchObject({
      id: "tables:conn_a",
      kind: "failed",
      code: "ops_grant_unmatched",
      stage: "authority_after_lock"
    });
    // 零效果：ktx.yaml 保持字节不变（后锁拒绝绝不走回滚——本来就没有任何写）。
    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);

    // 同键重试：权威恢复 → 成交（失败组进入新 attempt，编排层幂等语义不变）。
    const second = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-after-lock",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      recheckGroupAuthority: async () => ({ ok: true })
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const secondData = second.data as { operation_state: string };
    expect(secondData.operation_state).toBe("succeeded");
    expect(parseKtxConnectionStates(await readFile(ktxPath, "utf8")).get("conn_a")?.enabledTables).toEqual([]);
  });
});

describe("REQ-0171 T08 / REQ-0173 T07 数据面依赖接线（KTX catalog 路径）", () => {
  it("显式 hook 未携依赖激活回调 → 首个写之前 fail closed；接线修好后同键重试成交", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] }
    ]);

    const unwiredHook = verifiedEmptyHook(); // 缺 commitDependency
    const first = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-unwired",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: unwiredHook
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as {
      per_target: Array<{ id: string; kind: string; code: string | null }>;
      failed: number;
      operation_state: string;
    };
    expect(firstData.failed).toBe(1);
    expect(firstData.operation_state).toBe("failed");
    // 组内失败持久化：接线失败码保留在结果明细原始失败中（对外不暴露内部路径）。
    const database = await getOpsDatabase();
    const row = database
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("tables:conn_a") as { status: string; result: string };
    expect(row.status).toBe("failed");
    expect(row.result).toContain(OPS_DATA_PLANE_ACTIVATION_UNWIRED);
    // fail closed：零写入——ktx.yaml 字节不变（撤销按「从未写过」空载收尾）。
    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);

    // 接线修好（lead 注入依赖激活回调）→ 同键重试成交。
    const captured: OpsCapturedDataPlaneDependency[] = [];
    const wiredHook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async (dependency) => {
        captured.push(dependency);
        return { committed: true };
      }
    };
    const second = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-unwired",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: wiredHook
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const secondData = second.data as { operation_state: string };
    expect(secondData.operation_state).toBe("succeeded");
    expect(captured).toHaveLength(1);
  });

  it("选定路径：文件实际改变 → catalog 依赖经唯一 hook 提交一次，payload 精确同窗口字节", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] }
    ]);

    const captured: OpsCapturedDataPlaneDependency[] = [];
    const hook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async (dependency) => {
        captured.push(dependency);
        return { committed: true, rev: 1 };
      }
    };
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-wal-committed",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: hook
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");

    const writtenText = await readFile(ktxPath, "utf8");
    expect(writtenText).not.toBe(beforeText);
    expect(captured).toHaveLength(1);
    const dependency = captured[0];
    expect(typeof dependency.executionId).toBe("string");
    expect(dependency.executionId.length).toBeGreaterThan(0);
    expect(dependency.kind).toBe("catalog");
    expect(dependency.connections).toEqual(["conn_a"]);
    // exact by same host：依赖载体的精确字节摘要 == 实际落盘内容。
    expect(dependency.files).toEqual([{ path: "ktx.yaml", sha256: sha256Hex(writtenText) }]);
  });

  it("内容未实际改变 → 不做依赖换代（hook 不调用），行为与旧路径一致", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: ["s1.orders"] }
    ]);

    let calls = 0;
    const hook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async () => {
        calls += 1;
        return { committed: true };
      }
    };
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-wal-unchanged",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: hook
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { operation_state: string };
    expect(data.operation_state).toBe("succeeded");
    expect(calls).toBe(0);
    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);
  });

  it("hook 激活未确认 → 转 recovery_required：文件保留写后内容、不重写不回滚", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] }
    ]);

    const failingHook: OpsDataPlaneRuntimeHook = {
      ...verifiedEmptyHook(),
      commitDependency: async () => {
        throw new Error("wal writer down");
      }
    };
    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-ktx-wal-unconfirmed",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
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
    expect(data.per_target[0]).toMatchObject({ id: "tables:conn_a", kind: "recovery_required" });
    expect(data.blocked_groups).toContain("ktx");
    // 写已生效（效果的持久性未被静默收回）；恢复路径据此续完。
    expect(await readFile(ktxPath, "utf8")).not.toBe(beforeText);
    const row = (await getOpsDatabase())
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("tables:conn_a") as { status: string; result: string };
    expect(row.status).toBe("recovery_required");
    expect(row.result).toContain(OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED);
  });
});

describe("REQ-0171 T08 / REQ-0173 T07 pre-effect 守卫接线（KTX catalog 路径）", () => {
  it("守卫拒绝（effect 未运行）→ 零字节拒绝零回落；同键重试授权 → effect 恰好一次＋input 精确捕获", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    // 实际变化：清空 conn_a 的启用列表（s1.orders 净缩减 → narrowingTables 精确交接）。
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] }
    ]);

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
      idempotencyKey: "idem-ktx-guard",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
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
    expect(firstData.per_target[0]).toMatchObject({ id: "tables:conn_a", kind: "failed" });
    // 未调用 effect ⇒ 零字节：ktx.yaml 保持字节不变；旧 commitDependency 零回落。
    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);
    expect(fallbackCalls).toBe(0);
    const deniedRow = (await getOpsDatabase())
      .prepare("SELECT status, result FROM ops_targets WHERE target_id = ?")
      .get("tables:conn_a") as { status: string; result: string };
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
      idempotencyKey: "idem-ktx-guard",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL),
      dataPlane: allowingHook
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect((second.data as { operation_state: string }).operation_state).toBe("succeeded");
    const writtenText = await readFile(ktxPath, "utf8");
    expect(writtenText).not.toBe(beforeText);
    expect(effectRuns).toBe(1);
    expect(fallbackCalls).toBe(0);
    expect(captured).toHaveLength(1);
    const input = captured[0];
    expect(typeof input.executionId).toBe("string");
    expect(input.executionId.length).toBeGreaterThan(0);
    expect(input.kind).toBe("catalog");
    expect(input.connections).toEqual(["conn_a"]);
    // exact by same host：写前候选字节摘要 == 实际落盘内容。
    expect(input.files).toEqual([{ path: "ktx.yaml", sha256: sha256Hex(writtenText) }]);
    // narrowing 精确交接：本组净缩减的表（connectionId + schema/table）。
    expect(input.narrowingTables).toEqual([{ connectionId: "conn_a", schema: "s1", table: "orders" }]);
  });
});

describe("REQ-0171 T08 / REQ-0173 T07 数据面 hook —— 保留查询守卫证据锚点", () => {
  afterEach(async () => {
    await restoreGuardFixture();
  });

  it("hook 在场时守卫只认 hook 的已验证当前配置（磁盘 YAML 反之）⇒ 禁 YAML 回落", async () => {
    // 磁盘配置本来会「选择器零匹配拖累整个 Role」→ 预审否决；hook 证据则放行。
    await installGuardFixture(ACCESS_TWO_ROLES);
    const adapter = new OpsConnectionTablesAdapter();
    const hook = verifiedEmptyHook(async () => parseAccessConfigText(ACCESS_ROLE_PAIR));

    const envelope = await runOpsPreview({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: { targets: [{ connectionId: "conn_a", enabledTables: ["s1.returns"] }] },
      dataPlane: hook
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      blockers: string[];
      per_target: Array<{ id: string; blockers: string[] }>;
    };
    expect(data.blockers).toEqual([]);
    expect(data.per_target).toHaveLength(1);
    expect(data.per_target[0]?.blockers).toEqual([]);
    // 守卫确实用 hook 的主体证据走过两侧批量编译（1 主体 × 2 态）。
    expect(opsKtxSharedInputCountsForTests().guardSubjectResolutions).toBe(2);

    // 反方向：同一磁盘配置已经可判定过（恢复后）……本轮先装回原状，让磁盘**允许**，
    // 而 hook 的当前证据收紧——预览必须按 hook 阻断，而非回落 YAML 放行。
    await installGuardFixture(ACCESS_ROLE_PAIR);
    const denyingHook = verifiedEmptyHook(async () => parseAccessConfigText(ACCESS_TWO_ROLES));
    const denied = await runOpsPreview({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      request: { targets: [{ connectionId: "conn_a", enabledTables: ["s1.returns"] }] },
      dataPlane: denyingHook
    });
    expect(denied.ok).toBe(true);
    if (!denied.ok) return;
    const deniedData = denied.data as { blockers: string[] };
    expect(deniedData.blockers).toEqual([OPS_RETAINED_QUERY_DENIED]);
  });

  it("hook 读不到当前权威（null / 抛错）→ 守卫证据不可用安全失败", async () => {
    await installGuardFixture(ACCESS_ROLE_PAIR);
    const beforeText = await readFile(ktxPath, "utf8");
    const maps = {
      current: enabledMapFromKtxText(beforeText),
      candidate: enabledMapFromKtxText(beforeText.replace("      - s1.orders\n", "")),
      removed: new Map([["conn_a", new Set(["s1.orders"])]])
    };
    const nullConfigVerdict = await evaluateRetainedQueryGuard({
      ...maps,
      dataPlane: verifiedEmptyHook(async () => null)
    });
    expect(nullConfigVerdict).toEqual({
      ok: false,
      code: OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE,
      reason: "evidence_unavailable"
    });
    const throwingVerdict = await evaluateRetainedQueryGuard({
      ...maps,
      dataPlane: verifiedEmptyHook(async () => {
        throw new Error("reader down");
      })
    });
    expect(throwingVerdict).toEqual({
      ok: false,
      code: OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE,
      reason: "evidence_unavailable"
    });
  });
});

describe("REQ-0173 T07 / SC-07 授权门禁、多目标漂移、幂等重放与恢复审计", () => {
  afterEach(async () => {
    await restoreGuardFixture();
  });

  it("未授权身份与部分连接授权：整批拒绝零写入、零解析、零审计记录", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const beforeText = await readFile(ktxPath, "utf8");
    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] },
      { connectionId: "conn_b", enabledTables: [] }
    ]);

    resetOpsKtxSharedInputCountsForTests();
    resetKtxYamlPatchParseCountsForTests();

    // 1. 空授权 → 拒绝且零写入。
    const emptyGrantRes = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-sc07-no-grant",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "tables:conn_b"],
      grants: [],
      tool: getOpsToolSpec(TOOL)
    });
    expect(emptyGrantRes.ok).toBe(false);
    if (!emptyGrantRes.ok) {
      expect(emptyGrantRes.error.code).toBe("ops_grant_unmatched");
    }

    // 2. 仅授权 conn_a → 因 conn_b 未获授权，整批拒绝（连 conn_a 也不写）。
    const partialGrantRes = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-sc07-partial-grant",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "tables:conn_b"],
      grants: [{ tools: [TOOL], asset_kinds: ["governance"], connections: ["conn_a"] }],
      tool: getOpsToolSpec(TOOL)
    });
    expect(partialGrantRes.ok).toBe(false);
    if (!partialGrantRes.ok) {
      expect(partialGrantRes.error.code).toBe("ops_grant_unmatched");
    }

    expect(await readFile(ktxPath, "utf8")).toBe(beforeText);
    expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(0);
    expect(ktxYamlPatchParseCountsForTests().batchValidationParses).toBe(0);

    const database = await getOpsDatabase();
    const auditCount = (
      database.prepare("SELECT COUNT(*) AS cnt FROM config_change_log").get() as { cnt: number }
    ).cnt;
    expect(auditCount).toBe(0);
  });

  it("多目标同组一次落盘＋连接去重重载＋同操作幂等重放零二次写入/解析/审计", async () => {
    const fsSafe = await import("../../fs-safe.js");
    const catalog = await import("../../catalog-reload.js");
    const writeSpy = vi.spyOn(fsSafe, "safeWriteAtomic");
    const reloadSpy = vi.spyOn(catalog, "reloadCatalog");

    try {
      resetOpsKtxSharedInputCountsForTests();
      resetKtxYamlPatchParseCountsForTests();

      const adapter = new OpsConnectionTablesAdapter();
      // 3 个目标跨越 2 个连接（conn_b 同时含 enabledTables 与 removeSchema）。
      const { planId, digest } = await preview(adapter, [
        { connectionId: "conn_a", enabledTables: [] },
        { connectionId: "conn_b", enabledTables: ["s1.orders"] },
        { connectionId: "conn_b", removeSchema: "s1" }
      ]);

      // 计划阶段：共享 ktx.yaml 只解析一次；磁盘目录按需校验的连接各扫描一次。
      const afterPreview = opsKtxSharedInputCountsForTests();
      expect(afterPreview.ktxTextParses).toBe(1);
      expect(afterPreview.diskCatalogScans).toBe(2);

      const first = await runOpsCommit({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        idempotencyKey: "idem-sc07-replay-multi",
        planId,
        confirmDigest: digest,
        requestTargetIds: ["tables:conn_a", "tables:conn_b", "schema:conn_b:s1"],
        grants: GRANTS,
        tool: getOpsToolSpec(TOOL)
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const firstData = first.data as {
        operation_state: string;
        succeeded: number;
        failed: number;
        replayed?: boolean;
      };
      expect(firstData.operation_state).toBe("succeeded");
      expect(firstData.succeeded).toBe(3);
      expect(firstData.failed).toBe(0);
      expect(firstData.replayed ?? false).toBe(false);

      // 锁内执行：整批 ktx.yaml 只写一次；reloadCatalog 按去重连接集合仅调 2 次（非 3 次）；
      // 合并补丁仅一次 CST 解析＋一次终验；ktxTextParses = 计划 1 + 锁内当前 1 + 最终候选 1 = 3。
      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(reloadSpy).toHaveBeenCalledTimes(2);
      expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(3);
      expect(ktxYamlPatchParseCountsForTests()).toEqual({
        batchDocParses: 1,
        batchValidationParses: 1
      });

      const database = await getOpsDatabase();
      const auditRowsAfterFirst = (
        database.prepare("SELECT COUNT(*) AS cnt FROM config_change_log").get() as { cnt: number }
      ).cnt;
      expect(auditRowsAfterFirst).toBeGreaterThan(0);

      const writtenAfterFirst = await readFile(ktxPath, "utf8");

      // 同操作幂等重放：返回既有成功结果且 replayed=true；零二次读/解析/写盘/重载/审计。
      const replay = await runOpsCommit({
        adapter,
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        idempotencyKey: "idem-sc07-replay-multi",
        planId,
        confirmDigest: digest,
        requestTargetIds: ["tables:conn_a", "tables:conn_b", "schema:conn_b:s1"],
        grants: GRANTS,
        tool: getOpsToolSpec(TOOL)
      });
      expect(replay.ok).toBe(true);
      if (!replay.ok) return;
      const replayData = replay.data as {
        operation_state: string;
        succeeded: number;
        replayed?: boolean;
      };
      expect(replayData.operation_state).toBe("succeeded");
      expect(replayData.succeeded).toBe(3);
      expect(replayData.replayed).toBe(true);

      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(reloadSpy).toHaveBeenCalledTimes(2);
      expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(3);
      expect(ktxYamlPatchParseCountsForTests()).toEqual({
        batchDocParses: 1,
        batchValidationParses: 1
      });
      const auditRowsAfterReplay = (
        database.prepare("SELECT COUNT(*) AS cnt FROM config_change_log").get() as { cnt: number }
      ).cnt;
      expect(auditRowsAfterReplay).toBe(auditRowsAfterFirst);
      expect(await readFile(ktxPath, "utf8")).toBe(writtenAfterFirst);

      // 核对实际落盘状态（放在计数断言之后，不计入生产路径解析次数）。
      const statesAfterFirst = parseKtxConnectionStates(writtenAfterFirst);
      expect(statesAfterFirst.get("conn_a")?.enabledTables).toEqual([]);
      expect(statesAfterFirst.get("conn_b")?.schemas).toEqual([]);
      expect(statesAfterFirst.get("conn_b")?.enabledTables).toEqual([]);
    } finally {
      writeSpy.mockRestore();
      reloadSpy.mockRestore();
    }
  });

  it("多目标同组漂移（schemas 外部修改）：整批拒绝零写入、不覆盖外部修改且零补丁解析", async () => {
    resetOpsKtxSharedInputCountsForTests();
    resetKtxYamlPatchParseCountsForTests();
    const adapter = new OpsConnectionTablesAdapter();

    const { planId, digest } = await preview(adapter, [
      { connectionId: "conn_a", enabledTables: [] },
      { connectionId: "conn_b", enabledTables: [] }
    ]);
    expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(1);

    // 预览后仅外部修改 conn_b 的 schemas（conn_a 未漂移）。
    const drifted = KTX_YAML.replace(
      "  conn_b:\n    driver: postgres\n    schemas:\n      - s1\n",
      "  conn_b:\n    driver: postgres\n    schemas:\n      - s1\n      - s2\n"
    );
    await writeFile(ktxPath, drifted, "utf8");

    const envelope = await runOpsCommit({
      adapter,
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      idempotencyKey: "idem-sc07-multi-drift",
      planId,
      confirmDigest: digest,
      requestTargetIds: ["tables:conn_a", "tables:conn_b"],
      grants: GRANTS,
      tool: getOpsToolSpec(TOOL)
    });
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { succeeded: number; failed: number; operation_state: string };
    // 整批原子性：连未漂移的 conn_a 也不得写入。
    expect(data.succeeded).toBe(0);
    expect(data.failed).toBe(2);
    expect(data.operation_state).toBe("failed");

    // 外部修改原样保留（回滚不得覆盖外部修改）。
    expect(await readFile(ktxPath, "utf8")).toBe(drifted);
    // 漂移在补丁与守卫之前拦截：锁内只解析当前配置 1 次，补丁解析为 0。
    expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(2);
    expect(ktxYamlPatchParseCountsForTests()).toEqual({
      batchDocParses: 0,
      batchValidationParses: 0
    });
  });

  it("失败组原子恢复（rollbackGroup 逐字节复原＋无前像保守返回）与混合目标恢复核验一次解析", async () => {
    const adapter = new OpsConnectionTablesAdapter();
    const originalText = await readFile(ktxPath, "utf8");

    // 1. 模拟已落盘后需要组级回滚（wrote === true）：先执行一次真实写入但令 reloadCatalog 抛错，
    //    随后调用 rollbackGroup 验证逐字节恢复到 preImage；再次调用（前像已清理）返回 preimage unavailable。
    const catalog = await import("../../catalog-reload.js");
    const reloadSpy = vi.spyOn(catalog, "reloadCatalog").mockRejectedValueOnce(new Error("boom"));
    const execCtx: OpsGroupContext = {
      projectRoot,
      group: { id: "ktx", memberIds: ["tables:conn_a"], sharedFiles: ["ktx.yaml"] },
      members: [
        {
          id: "tables:conn_a",
          groupId: "ktx",
          connectionId: "conn_a",
          payload: {
            connectionId: "conn_a",
            enabledTables: [],
            baseline: { connectionId: "conn_a", enabledTables: ["s1.orders"], schemas: ["s1"] }
          },
          before: { enabledTables: ["s1.orders"] },
          after: { enabledTables: [] },
          blockers: [],
          writeSet: ["ktx.yaml"],
          audit: {
            changeType: "enabled_tables_update",
            assetKind: "governance",
            targetId: "conn_a",
            filePath: "ktx.yaml"
          }
        }
      ],
      actor: "ops_agent",
      delegatedFrom: null,
      executionId: "exec-sc07-rollback",
      setEffectPhase: () => undefined
    };
    try {
      await expect(adapter.executeGroup(execCtx)).rejects.toThrow("catalog 重载失败");
    } finally {
      reloadSpy.mockRestore();
    }
    // 写入已发生，内容已变化。
    expect(await readFile(ktxPath, "utf8")).not.toBe(originalText);

    // 组级撤销：逐字节恢复写入前的 preImage。
    const rolled = await adapter.rollbackGroup(execCtx);
    expect(rolled).toEqual({ complete: true });
    expect(await readFile(ktxPath, "utf8")).toBe(originalText);

    // 前像已释放（模拟进程重启后无前像）：保守交恢复处理。
    const noPreImage = await adapter.rollbackGroup(execCtx);
    expect(noPreImage).toEqual({ complete: false, detail: "ops_ktx_preimage_unavailable" });

    // 2. 混合目标恢复核验：conn_a 启用表已匹配（succeeded）、conn_b 的 s1 仍在 schemas 中（failed），
    //    整个 verifyGroup 仅解析 ktx.yaml 一次。
    resetOpsKtxSharedInputCountsForTests();
    const verifyCtx: OpsGroupContext = {
      projectRoot,
      group: { id: "ktx", memberIds: ["tables:conn_a", "schema:conn_b:s1"], sharedFiles: ["ktx.yaml"] },
      members: [
        {
          id: "tables:conn_a",
          groupId: "ktx",
          connectionId: "conn_a",
          payload: { connectionId: "conn_a", enabledTables: ["s1.orders"] },
          before: null,
          after: { enabledTables: ["s1.orders"] },
          blockers: [],
          writeSet: ["ktx.yaml"],
          audit: {
            changeType: "enabled_tables_update",
            assetKind: "governance",
            targetId: "conn_a",
            filePath: "ktx.yaml"
          }
        },
        {
          id: "schema:conn_b:s1",
          groupId: "ktx",
          connectionId: "conn_b",
          payload: { connectionId: "conn_b", removeSchema: "s1" },
          before: null,
          after: { schemas: [] },
          blockers: [],
          writeSet: ["ktx.yaml"],
          audit: {
            changeType: "schema_remove",
            assetKind: "governance",
            targetId: "conn_b:s1",
            filePath: "ktx.yaml"
          }
        }
      ],
      actor: "ops_agent",
      delegatedFrom: null,
      executionId: "verify-sc07-mixed",
      setEffectPhase: () => undefined
    };
    const verified = await adapter.verifyGroup(verifyCtx);
    expect(verified.members.map((item) => ({ id: item.id, state: item.state }))).toEqual([
      { id: "tables:conn_a", state: "succeeded" },
      { id: "schema:conn_b:s1", state: "failed" }
    ]);
    expect(opsKtxSharedInputCountsForTests().ktxTextParses).toBe(1);
  });
});
