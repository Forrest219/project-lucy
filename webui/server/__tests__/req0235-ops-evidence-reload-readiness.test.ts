/**
 * REQ-0235 D1 (SC-01 / SC-02) — ops-evidence 就绪状态与执行层重载摘要戳同步。
 *
 * 覆盖：
 * - SC-01 5 臂：A1 磁盘摘要戳、A2 进程内 inserted/expanded 清除、重载期间并发改写竞态、
 *   not_ready 保留、conflict 保留；
 * - ktx-mcp-reload 直连重载路径：默认校验通过写戳、自定义 verifyLoaded 边界不写戳、
 *   校验失败不写戳；
 * - SC-02：写戳失败仅记告警，不阻断重载成功。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPS_EVIDENCE_ENABLED_TABLES } from "../ops-evidence/contract.js";
import { readKtxYamlDigest } from "../mcp-runtime-state.js";

let projectRoot: string | undefined;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousKtxReload: string | undefined;

const BASE_YAML = `connections:
  demo-mysql:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
setup:
  database_connection_ids:
    - demo-mysql
`;

async function makeProject(yaml: string = BASE_YAML): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0235-d1-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), yaml, "utf8");
  await writeFile(
    path.join(root, "webui", "config", "access.yaml"),
    "roles: {}\nusers: []\ndefaults:\n  deny_tools: []\n",
    "utf8"
  );
  return root;
}

beforeEach(() => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousKtxReload = process.env.LUCY_KTX_MCP_RELOAD;
  delete process.env.LUCY_KTX_MCP_RELOAD;
});

afterEach(async () => {
  vi.restoreAllMocks();
  const readiness = await import("../ops-evidence/readiness.js");
  readiness.resetOpsEvidenceEnsureState();
  const { resetKtxMcpReloadChainForTests } = await import("../ktx-mcp-reload.js");
  resetKtxMcpReloadChainForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousKtxReload === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
  else process.env.LUCY_KTX_MCP_RELOAD = previousKtxReload;
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true });
    projectRoot = undefined;
  }
});

describe("REQ-0235 D1 — acknowledgeOpsEvidenceReload (SC-01 5 臂)", () => {
  it("Arm 1 (A1 磁盘戳): ktx.yaml 改写后经 acknowledgeOpsEvidenceReload 更新摘要戳 → current", async () => {
    projectRoot = await makeProject();
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    const { ensureOpsEvidenceConnectionBlock } = await import("../ops-evidence/connection-block.js");
    const readiness = await import("../ops-evidence/readiness.js");

    await ensureOpsEvidenceConnectionBlock(projectRoot, auditDbPath, {
      manifestPhysicalTables: OPS_EVIDENCE_ENABLED_TABLES
    });
    const oldDigest = await readiness.writeOpsEvidenceDigestStamp(projectRoot);
    expect((await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath })).readiness).toBe("current");

    // 模拟新增业务连接改写 ktx.yaml
    const currentYaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    await writeFile(path.join(projectRoot, "ktx.yaml"), `${currentYaml}# new conn\n`, "utf8");
    const newDigest = await readKtxYamlDigest(projectRoot);
    expect(newDigest).not.toBe(oldDigest);
    expect((await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath })).readiness).toBe("reload_required");

    await readiness.acknowledgeOpsEvidenceReload(projectRoot, newDigest);
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBe(newDigest);
    expect((await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath })).readiness).toBe("current");
  });

  it("Arm 2 (A2 进程内内存标记): inserted 与 expanded 在摘要一致时均清为 unchanged → current", async () => {
    projectRoot = await makeProject();
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    const { ensureOpsEvidenceConnectionBlock } = await import("../ops-evidence/connection-block.js");
    const readiness = await import("../ops-evidence/readiness.js");

    await ensureOpsEvidenceConnectionBlock(projectRoot, auditDbPath, {
      manifestPhysicalTables: OPS_EVIDENCE_ENABLED_TABLES
    });
    const digest = await readKtxYamlDigest(projectRoot);

    for (const writeKind of ["inserted", "expanded"] as const) {
      readiness.recordOpsEvidenceEnsureState({ connectionWrite: writeKind, readiness: "reload_required" });
      expect((await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath })).readiness).toBe("reload_required");

      await readiness.acknowledgeOpsEvidenceReload(projectRoot, digest);
      const state = await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath });
      expect(state.readiness).toBe("current");
      expect(state.connectionWrite).toBe("unchanged");
    }
  });

  it("Arm 3 (重载期间并发修改竞态): 传入旧 digestA 不等于当前磁盘 digestB 时只写旧戳、不清除内存标记", async () => {
    projectRoot = await makeProject();
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    const { ensureOpsEvidenceConnectionBlock } = await import("../ops-evidence/connection-block.js");
    const readiness = await import("../ops-evidence/readiness.js");

    await ensureOpsEvidenceConnectionBlock(projectRoot, auditDbPath, {
      manifestPhysicalTables: OPS_EVIDENCE_ENABLED_TABLES
    });
    const digestA = await readKtxYamlDigest(projectRoot);
    readiness.recordOpsEvidenceEnsureState({ connectionWrite: "inserted", readiness: "reload_required" });

    // 模拟重载期间 ktx.yaml 又被修改为 digestB
    const currentYaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    await writeFile(path.join(projectRoot, "ktx.yaml"), `${currentYaml}# concurrent write\n`, "utf8");
    const digestB = await readKtxYamlDigest(projectRoot);
    expect(digestB).not.toBe(digestA);

    await readiness.acknowledgeOpsEvidenceReload(projectRoot, digestA);
    // 必须写入传入的 digestA，绝不重读磁盘覆盖成 digestB
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBe(digestA);
    const state = await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath });
    expect(state.readiness).toBe("reload_required");
    expect(state.connectionWrite).toBe("inserted");
  });

  it("Arm 4 (not_ready 保留): 目录镜像失败导致的 not_ready 不被重载确认清除", async () => {
    projectRoot = await makeProject();
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    const { ensureOpsEvidenceConnectionBlock } = await import("../ops-evidence/connection-block.js");
    const readiness = await import("../ops-evidence/readiness.js");

    await ensureOpsEvidenceConnectionBlock(projectRoot, auditDbPath, {
      manifestPhysicalTables: OPS_EVIDENCE_ENABLED_TABLES
    });
    const digest = await readKtxYamlDigest(projectRoot);
    readiness.recordOpsEvidenceEnsureState({
      connectionWrite: "inserted",
      readiness: "not_ready",
      detail: "mirror sync failed"
    });

    await readiness.acknowledgeOpsEvidenceReload(projectRoot, digest);
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBe(digest);
    const state = await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath });
    expect(state.readiness).toBe("not_ready");
    expect(state.detail).toBe("mirror sync failed");
  });

  it("Arm 5 (conflict 保留): 连接块冲突时即使摘要戳一致仍保持 conflict", async () => {
    projectRoot = await makeProject(`connections:
  lucy-ops:
    driver: mysql
    readonly: true
    path: /tmp/other.sqlite
`);
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    const readiness = await import("../ops-evidence/readiness.js");
    const digest = await readKtxYamlDigest(projectRoot);

    await readiness.acknowledgeOpsEvidenceReload(projectRoot, digest);
    const state = await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath });
    expect(state.readiness).toBe("conflict");
  });
});

describe("REQ-0235 D1 — ktx-mcp-reload 直连重载路径与 SC-02 非阻断", () => {
  function fakeExecFile(
    _file: string,
    args: readonly string[],
    _options: unknown,
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ) {
    if (args.includes("start")) {
      callback(null, "daemon started\n", "");
    } else {
      callback(null, "stopped\n", "");
    }
    return {} as never;
  }

  it("默认校验路径通过时同步写戳并解除 reload_required；写戳失败仅告警不阻断", async () => {
    projectRoot = await makeProject();
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const { ensureOpsEvidenceConnectionBlock } = await import("../ops-evidence/connection-block.js");
    const readiness = await import("../ops-evidence/readiness.js");
    await ensureOpsEvidenceConnectionBlock(projectRoot, auditDbPath, {
      manifestPhysicalTables: OPS_EVIDENCE_ENABLED_TABLES
    });
    const digest = await readKtxYamlDigest(projectRoot);
    readiness.recordOpsEvidenceEnsureState({ connectionWrite: "inserted", readiness: "reload_required" });

    vi.doMock("../admin/mcp-runtime-reload.js", () => ({
      verifyConfigLoaded: vi.fn().mockResolvedValue({ state: "verified", detail: "ok" })
    }));

    const { reloadKtxMcpExecutionRuntime } = await import("../ktx-mcp-reload.js");
    const result = await reloadKtxMcpExecutionRuntime(projectRoot, {
      execFileImpl: fakeExecFile as never,
      waitForReady: async () => true
    });
    expect(result.status).toBe("reloaded");
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBe(digest);
    expect((await readiness.readOpsEvidenceReadiness({ projectRoot, auditDbPath })).readiness).toBe("current");

    // SC-02：把摘要戳路径变成目录制造 EISDIR，验证写戳失败仅记告警，重载仍成功
    await rm(readiness.opsEvidenceDigestStampPath(projectRoot), { force: true });
    await mkdir(readiness.opsEvidenceDigestStampPath(projectRoot), { recursive: true });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const second = await reloadKtxMcpExecutionRuntime(projectRoot, {
      execFileImpl: fakeExecFile as never,
      waitForReady: async () => true
    });
    expect(second.status).toBe("reloaded");
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("[ktx-mcp-reload] failed to acknowledge ops-evidence reload:"),
      expect.any(String)
    );
    vi.doUnmock("../admin/mcp-runtime-reload.js");
  });

  it("自定义 verifyLoaded 钩子（configuration=null）与校验失败均不写摘要戳", async () => {
    projectRoot = await makeProject();
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    const readiness = await import("../ops-evidence/readiness.js");

    const { reloadKtxMcpExecutionRuntime } = await import("../ktx-mcp-reload.js");
    const customResult = await reloadKtxMcpExecutionRuntime(projectRoot, {
      execFileImpl: fakeExecFile as never,
      waitForReady: async () => true,
      verifyLoaded: async () => true
    });
    expect(customResult.status).toBe("reloaded");
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBeNull();

    vi.resetModules();
    vi.doMock("../admin/mcp-runtime-reload.js", () => ({
      verifyConfigLoaded: vi.fn().mockResolvedValue({ state: "failed", detail: "missing" })
    }));
    const { reloadKtxMcpExecutionRuntime: reloadUnverified } = await import("../ktx-mcp-reload.js");
    const failedResult = await reloadUnverified(projectRoot, {
      execFileImpl: fakeExecFile as never,
      waitForReady: async () => true
    });
    expect(failedResult.status).toBe("failed");
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBeNull();
    vi.doUnmock("../admin/mcp-runtime-reload.js");
  });
});
