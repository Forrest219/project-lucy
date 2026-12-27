/**
 * W1 — forked `wal-role-commit` worker RPC contract (REAL child process +
 * REAL private SQLite authority).
 *
 * 批次 A 门禁的 worker 单测项：worker 在独立进程里独占 writer，主进程只通过
 * IPC 调 `submit`／`replay`／`lookup`；`analyzeNarrowing` 与 data-plane
 * guard 生命周期（installGuard／activatePolicy／confirmCutoff／reconcileGuard）
 * 以回调 RPC 回到主进程；worker 关闭后 pending 与后续请求都必须被拒绝而不是悬挂。
 *
 * 不覆盖：真实 UDS 数据面、生产 `prepareCommittedPolicy`、跨进程崩溃重放
 * （由 HWS-01 集成跑次与 `split-wal-write-runtime.test.ts` 覆盖）。
 */
import Database from "better-sqlite3";
import { acquireRecoveryFreeze, FREEZE_DATABASE, participateInFreeze } from "../recovery/write-freeze.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { readWalAccessDocument } from "../access-store/wal-document.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import type { PolicyDependencies } from "../access-store/policy-revisions.js";
import {
  canonicalAccessDocumentDigest,
  type WalWriteAuthorization,
  type WalWriteOperation
} from "../access-store/wal-write-service.js";
import { GUARD_SCHEMA_VERSION } from "./authorization-write-liveness.js";
import { createWalRoleCommitWorkerClient } from "./wal-role-commit-worker-client.js";

const DEPS: PolicyDependencies = {
  catalogRev: 0,
  sourceMapVersion: "sources-v1",
  enabledTablesDigest: "tables-v1",
  rowPolicyTemplateRev: 0
};
const SOURCE_DIGEST = "9".repeat(64);
const T0 = "2026-01-01T00:00:00.000Z";
const hash = (n: number): string => `sha256:${n.toString(16).padStart(64, "0")}`;

const REPORTING_SPEC = { allow: { tools: ["lucy_catalog"], tableSelectors: [{ names: ["t_00001"] }] } };
const WIDER_SPEC = {
  allow: { tools: ["lucy_catalog", "lucy_query"], tableSelectors: [{ names: ["t_00001", "t_00002"] }] }
};

const OWNER: WalWriteAuthorization = { actor: "owner-a", actorIsOwner: true };

async function seedAuthority() {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-worker-client-"));
  const writer = await openPrivateAccessWriter(root);
  const outcome = importLegacyMigration(writer, {
    sourceDigest: SOURCE_DIGEST,
    recoveryRequired: false,
    guards: [],
    documentMetadata: {},
    roles: [{ id: "reporter", enabled: true, spec: REPORTING_SPEC }],
    agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "reporter", ordinal: 0 } }],
    tokens: [{
      hash: hash(1), agentId: "agent-1", issuedAt: T0, expiresAt: null,
      metadata: { label: "token-0", ordinal: 0 }
    }],
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: DEPS
  }, { capabilityDigest: "8".repeat(64), accessConfigDigest: "7".repeat(64) });
  expect(outcome.status).toBe("imported");
  expect(recordWalRuntimeAck(writer.db, {
    operationId: `migration-import-${SOURCE_DIGEST}`, activePolicyRev: 1
  })).toMatchObject({ policyRev: 1, runtimeAck: true });
  const baselineDigest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
  writer.db.prepare("UPDATE policy_revisions SET access_config_digest = ? WHERE policy_rev = 1").run(baselineDigest);
  writer.close();
  return {
    root,
    baselineDigest,
    cleanup: async () => { await rm(root, { recursive: true, force: true }); }
  };
}

function makeDataPlane() {
  const plane: WalDataPlaneActivation = {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn(async () => true),
    confirmCurrent: vi.fn(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
  return plane;
}

function wideningOp(operationId: string, baselineDigest: string): WalWriteOperation {
  return {
    operationId,
    requestDigest: "1".repeat(64),
    writerGeneration: 7,
    baselineDigest,
    deps: DEPS,
    changes: {
      roles: [{ op: "upsert", roleId: "reporter", expectVersion: 1, enabled: true, spec: WIDER_SPEC }]
    }
  };
}

describe("W1 forked wal-role-commit worker RPC", () => {
  it("drains a forked commit, rejects work during recovery and accepts the same operation after release", async () => {
    const authority = await seedAuthority();
    const { root, baselineDigest } = authority;
    vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
    const close: Array<() => void> = [];
    let resume!: () => void;
    const blocked = new Promise<void>(resolve => { resume = resolve; });
    const analyzeNarrowing = vi.fn(async () => { await blocked; return null; });
    try {
      for (const ingress of ["control", "proxy", "ktx"] as const) {
        const member = await participateInFreeze(root, ingress, { canAcknowledge: () => true });
        close.push(member.close);
      }
      const db = new Database(join(root, FREEZE_DATABASE), { readonly: true });
      close.push(() => db.close());
      const client = createWalRoleCommitWorkerClient({ projectRoot: root, dataPlane: makeDataPlane(), analyzeNarrowing });
      close.push(() => client.close());
      const operation = wideningOp("ir01-fork", baselineDigest);
      await expect(client.lookup(operation.operationId)).resolves.toEqual({ status: "unknown" });
      const claim = () => acquireRecoveryFreeze(root, Date.now() + 5000, true);
      const hold = await claim();
      close.push(hold.release);
      await expect(client.submit(OWNER, operation)).rejects.toThrow("recovery_write_deferred");
      expect(analyzeNarrowing).not.toHaveBeenCalled();
      hold.check();
      hold.release();
      await expect(client.lookup(operation.operationId)).resolves.toEqual({ status: "unknown" });
      const result = client.submit(OWNER, operation);
      void result.catch(() => {});
      await vi.waitFor(() => expect(analyzeNarrowing).toHaveBeenCalledTimes(1));
      const pending = claim();
      void pending.catch(() => {});
      await vi.waitFor(() => expect(db.prepare("SELECT 1 FROM freeze").get()).toBeDefined());
      expect(db.prepare("SELECT role FROM recovery_writes").pluck().all()).toEqual(["wal-role-commit"]);
      expect(db.prepare("SELECT ack FROM participants WHERE ingress='ktx'").pluck().get()).toBeNull();
      resume();
      await expect(result).resolves.toMatchObject({ status: "committed", receipt: { policyRev: 2, persisted: true } });
      const drained = await pending;
      close.push(drained.release);
      expect(db.prepare("SELECT 1 FROM recovery_writes").get()).toBeUndefined();
      drained.check();
      drained.release();
      await expect(client.submit(OWNER, operation)).resolves.toMatchObject({ status: "replayed" });
    } finally {
      resume();
      for (const release of close.reverse()) release();
      vi.unstubAllEnvs();
      await authority.cleanup();
    }
  }, 20000);

  it("commits through the worker, replays idempotently, and reports the exact receipt", async () => {
    const authority = await seedAuthority();
    const dataPlane = makeDataPlane();
    const analyzeNarrowing = vi.fn(async () => null);
    const client = createWalRoleCommitWorkerClient({
      projectRoot: authority.root,
      dataPlane,
      analyzeNarrowing
    });
    try {
      const operation = wideningOp("op-w1-worker", authority.baselineDigest);
      const outcome = await client.submit(OWNER, operation);
      expect(outcome.status).toBe("committed");
      if (outcome.status !== "committed") throw new Error("unreachable");
      expect(outcome.operationId).toBe("op-w1-worker");
      expect(outcome.receipt).toMatchObject({
        operationId: "op-w1-worker", policyRev: 2, persisted: true, runtimeAck: true
      });
      // 回调必须跨进程回到主进程，而不是在 worker 内被执行。
      expect(analyzeNarrowing).toHaveBeenCalledTimes(1);

      await expect(client.submit(OWNER, operation)).resolves.toMatchObject({
        status: "replayed", operationId: "op-w1-worker"
      });

      await expect(client.lookup("op-w1-worker")).resolves.toMatchObject({
        status: "committed",
        receipt: { operationId: "op-w1-worker", policyRev: 2, persisted: true }
      });
      await expect(client.lookup("op-missing")).resolves.toEqual({ status: "unknown" });

      await expect(client.replay({
        operationId: "op-w1-worker", actor: "owner-a", requestDigest: "1".repeat(64)
      })).resolves.toMatchObject({ status: "committed" });

      // REQ-0174: diagnostics land under the project root, never a hard-coded container path.
      const logPath = join(authority.root, ".ktx-ui", "wal-worker.log");
      await vi.waitFor(async () => {
        const logText = await readFile(logPath, "utf8");
        expect(logText).toContain("boot");
        expect(logText).toContain("submit done op=op-w1-worker");
      });
    } finally {
      client.close();
      await authority.cleanup();
    }
  }, 30_000);

  it("routes the full guard lifecycle back to the main process", async () => {
    const authority = await seedAuthority();
    const dataPlane = makeDataPlane();
    const client = createWalRoleCommitWorkerClient({
      projectRoot: authority.root,
      dataPlane,
      // 收窄：worker 必须把 guard 交回主进程安装、激活并确认 cutoff。
      analyzeNarrowing: async () => ({
        schemaVersion: GUARD_SCHEMA_VERSION,
        effect: "revoke",
        affected: [],
        revokedSubjects: ["agent-1"]
      })
    });
    try {
      const outcome = await client.submit(OWNER, wideningOp("op-w1-guard", authority.baselineDigest));
      expect(outcome.status).toBe("committed");
      expect(dataPlane.installGuard).toHaveBeenCalledTimes(1);
      expect(dataPlane.activatePolicy).toHaveBeenCalledTimes(1);
      expect(dataPlane.confirmCutoff).toHaveBeenCalledTimes(1);
      expect(dataPlane.reconcileGuard).toHaveBeenCalledTimes(1);
    } finally {
      client.close();
      await authority.cleanup();
    }
  }, 30_000);

  it("rejects in-flight and post-close requests instead of hanging", async () => {
    const authority = await seedAuthority();
    const dataPlane = makeDataPlane();
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const client = createWalRoleCommitWorkerClient({
      projectRoot: authority.root,
      dataPlane,
      analyzeNarrowing: async () => { await blocked; return null; }
    });
    try {
      const pending = client.submit(OWNER, wideningOp("op-w1-close", authority.baselineDigest));
      // 等 worker 就绪并进入 analyzeNarrowing 回调，确保请求真的在途。
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      client.close();
      release?.();
      await expect(pending).rejects.toThrow(/wal_role_commit_worker_closed/);
      await expect(client.lookup("op-w1-close")).rejects.toThrow(/wal_role_commit_worker_closed/);
    } finally {
      await authority.cleanup();
    }
  }, 30_000);

  it("fails the ready handshake fast when the worker cannot open the authority", async () => {
    const root = await mkdtemp(join(tmpdir(), "lucy-wal-worker-init-"));
    // 用「文件当目录」制造 init 失败，避免依赖路径权限。
    const filePath = join(root, "not-a-directory");
    await writeFile(filePath, "x", "utf8");
    const client = createWalRoleCommitWorkerClient({
      projectRoot: filePath,
      dataPlane: makeDataPlane(),
      analyzeNarrowing: async () => null
    });
    try {
      await expect(client.submit(OWNER, wideningOp("op-init-fail", "1".repeat(64))))
        .rejects.toThrow(/ENOTDIR|access_authority|wal_role_commit_worker/);
    } finally {
      client.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
