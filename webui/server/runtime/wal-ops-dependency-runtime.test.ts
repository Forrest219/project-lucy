/**
 * REQ-0171 T08 / REQ-0161 方案 A — WAL Ops dependency runtime 定向测试（真实 SQLite）。
 *
 * 定向覆盖：capture 写后字节复核、事务外 compileProof、catalog baseline 双源
 * 交叉校验、replay 不增代次、激活未确认 → false、currentAccessConfig 现证。
 * 不经 Ops 编排（ops-batch 已另有测试）；启动接线属 lead 侧，不在此测。
 */

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "../access-store/wal-location.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import type { OpsCapturedDataPlaneDependency } from "../ops/ops-batch.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import { createWalOpsDependencyRuntime } from "./wal-ops-dependency-runtime.js";

const TOKEN_HASH = `sha256:${"1".repeat(64)}`;
const SOURCE_DIGEST = "7".repeat(64);
const MIGRATION_OPERATION_ID = `migration-import-${SOURCE_DIGEST}`;
const EXECUTION_ID = "op-key-1:1:group-1";

const KTX_V1 = `connections:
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
      - s1.orders
`;

const KTX_V2 = `connections:
  conn_a:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - s1.orders
      - s1.returns
  conn_b:
    driver: duckdb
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

function activation() {
  return {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn<WalDataPlaneActivation["activatePolicy"]>(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

interface Fixture {
  projectRoot: string;
  ktxPath: string;
  writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>;
  reader: Awaited<ReturnType<typeof openWalDataPlaneReader>>;
}

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-wal-ops-dep-"));
  const previousRoot = process.env.KTX_PROJECT_ROOT;
  const previousContent = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  const ktxPath = path.join(projectRoot, "ktx.yaml");
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_b", "_schema"), { recursive: true });
  await writeFile(ktxPath, KTX_V1, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"), MANIFEST, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_b", "_schema", "s1.yaml"), MANIFEST, "utf8");
  const writer = await openPrivateAccessWriter(projectRoot);
  const role = { allow: { tools: ["wiki_search"] } };
  const defaults = { deny_tools: ["lucy_query"] };
  const canonical = {
    defaults,
    roles: { restricted: role },
    users: [{
      name: "Agent", role: "restricted", id: "alice", enabled: true,
      tokens: [{ label: "Fixture", hash: TOKEN_HASH, created: "2026-01-01T00:00:00.000Z", expires_at: null }]
    }]
  };
  try {
    expect(importLegacyMigration(writer, {
      sourceDigest: SOURCE_DIGEST, documentMetadata: { defaults }, recoveryRequired: false, guards: [],
      roles: [{ id: "restricted", enabled: true, spec: role }],
      agents: [{ id: "alice", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
      tokens: [{ hash: TOKEN_HASH, agentId: "alice", issuedAt: "2026-01-01T00:00:00.000Z", expiresAt: null, metadata: { label: "Fixture", ordinal: 0 } }],
      rowPolicyTemplates: [], revokedTokens: [],
      deps: { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" }
    }, {
      capabilityDigest: "c".repeat(64),
      accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonical)))
    })).toMatchObject({ status: "imported", policyRev: 1 });
    // 就绪夹具：迁移代次 rev 1 的运行时回执必须已确认，任何新提交才放行。
    expect(recordWalRuntimeAck(writer.db, { operationId: MIGRATION_OPERATION_ID, activePolicyRev: 1 }))
      .toMatchObject({ policyRev: 1, persisted: true, runtimeAck: true });
    const reader = await openWalDataPlaneReader(projectRoot);
    try {
      const proof = await reader.loadColdProof();
      if (proof.status !== "ok") throw new Error("missing_fixture_proof");
      await run({ projectRoot, ktxPath, writer, reader });
    } finally {
      await reader.close();
    }
  } finally {
    writer.close();
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContent;
    await rm(projectRoot, { recursive: true, force: true });
  }
}

function authorityRevisions(writer: Fixture["writer"]) {
  return writer.db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev
    FROM authority_metadata WHERE singleton = 1`).get() as
    { policyRev: number; accessCommitRev: number; catalogRev: number; templateRev: number };
}

function revisionCount(writer: Fixture["writer"]): number {
  return writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get() as number;
}

async function captureKtx(ktxPath: string): Promise<{ path: string; sha256: string }> {
  const bytes = await readFile(ktxPath, "utf8");
  return { path: "ktx.yaml", sha256: sha256Hex(bytes) };
}

function catalogDependency(executionId: string, file: { path: string; sha256: string }): OpsCapturedDataPlaneDependency {
  return { kind: "catalog", executionId, connections: ["conn_a"], files: [file] };
}

describe("WAL Ops dependency runtime", () => {
  it.each(["agent", "admin"])("protects the %s change before writing and replays a drained receipt", async (actor) => {
    await withFixture(async (fixture) => {
      const peer = activation();
      const ordersA = { connectionId: "conn_a", schema: "s1", sourceName: "orders", physicalTable: "s1.orders" };
      const ordersB = { ...ordersA, connectionId: "conn_b" };
      const runtime = createWalOpsDependencyRuntime({ ...fixture, activate: peer,
        readCommittedSourceMap: () => ({
          forward: new Map([["a", ordersA], ["b", ordersB]]), reverse: new Map(), version: "sources", loadedAt: 0
        }),
        compileProof: async () => ({
          sourceMapVersion: "sources", enabledTablesDigest: "tables-v2", compiledOutsideStoreTransaction: true
        })
      });
      const dependency = { ...catalogDependency(EXECUTION_ID, { path: "ktx.yaml", sha256: sha256Hex(KTX_V2) }),
        narrowingTables: [{ connectionId: "conn_a", schema: "s1", table: "orders" }] };
      const apply = vi.fn(async () => {
        expect(peer.installGuard).toHaveBeenCalledWith(expect.objectContaining({
          catalogSourceKeys: ["conn_a|s1|orders|s1.orders"]
        }));
        await writeFile(fixture.ktxPath, KTX_V2, "utf8");
      });
      if (actor === "admin") {
        const hiveOnly = runtime.hookForInvocation({ userId: "alice", actorKind: "admin" });
        await expect(hiveOnly.runGuardedDependencyChange(dependency, apply)).resolves.toBe(false);
        expect(apply).not.toHaveBeenCalled();
      }
      const hook = runtime.hookForInvocation(actor === "admin"
        ? { userId: "alice", actorKind: "admin", catalogTarget: "enabled-tables" }
        : { userId: "alice" });
      await expect(hook.runGuardedDependencyChange(dependency, apply)).resolves.toBe(true);
      await expect(hook.runGuardedDependencyChange(dependency, apply)).resolves.toBe("replayed");
      expect(apply).toHaveBeenCalledTimes(1);
      expect(peer.confirmCutoff).toHaveBeenCalledTimes(1);
      expect(revisionCount(fixture.writer)).toBe(2);
    });
  });

  it("currentAccessConfig 经同一 reader 现证解析；reader 关闭后为 null", async () => {
    await withFixture(async ({ projectRoot, writer, reader }) => {
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: activation() });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      const config = await hook.currentAccessConfig();
      expect(config?.users.some((user) => user.id === "alice" && user.role === "restricted")).toBe(true);
      await reader.close();
      await expect(hook.currentAccessConfig()).resolves.toBeNull();
    });
  });

  it("catalog 依赖经唯一 writer 提交并激活：catalogRev 换代、access digest 不变", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      await writeFile(ktxPath, KTX_V2, "utf8");
      const committed = await hook.commitDependency?.(catalogDependency(EXECUTION_ID, await captureKtx(ktxPath)));
      expect(committed).toBe(true);
      expect(authorityRevisions(writer)).toEqual({ policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 });
      expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
      const notice = peer.activatePolicy.mock.calls[0]?.[0];
      expect(notice).toMatchObject({ baseRev: 1, newRev: 2, changedRoleIds: [], changedAgentIds: [] });
      expect(notice?.deps.catalogRev).toBe(1);
      const digest = writer.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = 2")
        .pluck().get();
      const before = writer.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = 1")
        .pluck().get();
      expect(digest).toBe(before);
    });
  });

  it("同（主体，执行身份，字节）replay 回答原已确认收据：不增代次、不重复激活", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      await writeFile(ktxPath, KTX_V2, "utf8");
      const dependency = catalogDependency(EXECUTION_ID, await captureKtx(ktxPath));
      await expect(hook.commitDependency?.(dependency)).resolves.toBe(true);
      await expect(hook.commitDependency?.(dependency)).resolves.toBe(true);
      expect(authorityRevisions(writer).policyRev).toBe(2);
      expect(revisionCount(writer)).toBe(2); // migration-import + 本操作
      expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
    });
  });

  it("capture 字节漂移（写后又被外部改写）→ false，不提交", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      await writeFile(ktxPath, KTX_V2, "utf8");
      const stale = await captureKtx(ktxPath);
      await writeFile(ktxPath, KTX_V1, "utf8"); // 漂移：capture 不再等于磁盘字节
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID, stale))).resolves.toBe(false);
      expect(authorityRevisions(writer).policyRev).toBe(1);
      expect(peer.activatePolicy).not.toHaveBeenCalled();
    });
  });

  it("capture 文件读不到／逃逸路径／非 yaml → false", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      const ktx = await captureKtx(ktxPath);
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID,
        { path: "semantic-layer/missing.yaml", sha256: ktx.sha256 }))).resolves.toBe(false);
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID,
        { path: "../ktx.yaml", sha256: ktx.sha256 }))).resolves.toBe(false);
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID,
        { path: "notes.txt", sha256: ktx.sha256 }))).resolves.toBe(false);
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID,
        { path: "ktx.yaml", sha256: "not-a-digest" }))).resolves.toBe(false);
      expect(authorityRevisions(writer).policyRev).toBe(1);
      expect(peer.activatePolicy).not.toHaveBeenCalled();
    });
  });

  it("来源图编译错误 → 事务外 compileProof 拒绝：false、零提交", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      // 同连接两个 schema manifest 声明同名 source → duplicate_source_name 编译错误。
      await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s2.yaml"), MANIFEST, "utf8");
      await writeFile(ktxPath, KTX_V2, "utf8");
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID, await captureKtx(ktxPath))))
        .resolves.toBe(false);
      expect(authorityRevisions(writer).policyRev).toBe(1);
      expect(peer.activatePolicy).not.toHaveBeenCalled();
    });
  });

  it("激活未确认 → false：收据持久但 runtimeAck=false，replay 同样回答 false", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      peer.activatePolicy.mockResolvedValue(false);
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      await writeFile(ktxPath, KTX_V2, "utf8");
      const dependency = catalogDependency(EXECUTION_ID, await captureKtx(ktxPath));
      await expect(hook.commitDependency?.(dependency)).resolves.toBe(false);
      expect(authorityRevisions(writer).policyRev).toBe(2); // 已持久化，未确认激活
      const row = writer.db.prepare(`SELECT status, runtime_ack FROM idempotency_keys WHERE operation_id != ?`)
        .get(MIGRATION_OPERATION_ID) as { status: string; runtime_ack: number } | undefined;
      expect(row).toMatchObject({ status: "committed", runtime_ack: 0 });
      // 重放：原收据 runtimeAck=false → 仍然 false（不虚构确认、不补发激活）。
      await expect(hook.commitDependency?.(dependency)).resolves.toBe(false);
      expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
    });
  });

  it("同主体同执行但字节不同 → requestDigest 变化命中 claim conflict → false", async () => {
    await withFixture(async ({ projectRoot, ktxPath, writer, reader }) => {
      const peer = activation();
      const runtime = createWalOpsDependencyRuntime({ projectRoot, writer, reader, activate: peer });
      const hook = runtime.hookForInvocation({ userId: "alice" });
      await writeFile(ktxPath, KTX_V2, "utf8");
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID, await captureKtx(ktxPath))))
        .resolves.toBe(true);
      // 同一 executionId 再度提交但依赖字节不同——不同请求摘要，绝不顶替原收据。
      await writeFile(ktxPath, KTX_V1, "utf8");
      await expect(hook.commitDependency?.(catalogDependency(EXECUTION_ID, await captureKtx(ktxPath))))
        .resolves.toBe(false);
      expect(authorityRevisions(writer).policyRev).toBe(2);
      expect(revisionCount(writer)).toBe(2);
    });
  });

  it("工厂边界：reader 连接不能充当 writer，空主体拒绝构造 hook", async () => {
    await withFixture(async ({ projectRoot, writer }) => {
      const plainReader = await openPrivateAccessReader(projectRoot);
      try {
        expect(() => createWalOpsDependencyRuntime({
          projectRoot, writer: plainReader,
          reader: { loadColdProof: async () => { throw new Error("unreached"); } },
          activate: activation()
        })).toThrow("access_writer_connection_required");
      } finally {
        plainReader.close();
      }
      const runtime = createWalOpsDependencyRuntime({
        projectRoot, writer, reader: { loadColdProof: async () => ({ status: "unavailable" as const, stage: "access_authority" as const, reason: "x" }) },
        activate: activation()
      });
      expect(() => runtime.hookForInvocation({ userId: "" })).toThrow("wal_ops_dependency_runtime_trusted_subject_required");
    });
  });
});
