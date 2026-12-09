/**
 * REQ-0228 评审 M1 — N-02 `last_test_result` 的**真实接线**集成测试（M 评审裁定要求，不注入假 peekTestResult）。
 *
 * 覆盖四段真实链路：
 * ① `markProbeCacheOwner`（buildServer 所在进程标记属主）；
 * ② `rememberProbeResult("test", projectRoot, connId, testConnection 真实返回形状)` 落入 display-http 缓存；
 * ③ `defaultConnectionStatusDeps.peekTestResult → display.peekProbeResult` 的 key 对齐
 *    （projectRoot 与 index.ts 同一取值方式：`KTX_PROJECT_ROOT` 经 `resolveProjectRoot()`）；
 * ④ `whitelistedResult` 对真实形状 `{status, latencyMs, exitCode, stdout, stderr, command, reason}` 的白名单映射。
 * 全部经真实 `invokeOpsTool` 走 `defaultConnectionStatusDeps`。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bumpDisplayGeneration } from "../../display-generation";
import {
  isProbeCacheOwner,
  markProbeCacheOwner,
  rememberProbeResult,
  resetProbeFallbackForTests
} from "../../display-http";
import { invokeOpsTool } from "../ops-tools";

const CONNECTION = "lucy_ops_connection_status";

const ACCESS_YAML = `roles:
  inv_all:
    allow:
      ops:
        - tools: [lucy_ops_connection_status]
          asset_kinds: [governance]
          instance_scope: read_only
users:
  - { id: inv_agent, name: Inv, enabled: true, roles: [inv_all], tokens: [] }
defaults:
  deny_tools: []
`;
const KTX_YAML = `paths:
  content_root: config
connections:
  c1:
    driver: mysql
    schemas: [s1]
    enabled_tables: [s1.a]
`;

// testConnection 的真实失败返回形状（ktx.ts execFile 回调 resolve 分支），含全部敏感自由文本。
const REAL_ERROR_RESULT = {
  status: "error",
  latencyMs: 42,
  reason: "ktx: connection refused for SECRET_HOST_SECRET_PATH",
  command: "ktx connection test c1",
  args: ["connection", "test", "c1"],
  exitCode: 1,
  stdout: "SECRET_STDOUT_OUTPUT",
  stderr: "SECRET_STDERR_OUTPUT"
};

let projectRoot: string;
let previousRoot: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ops-n02-wiring-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  resetProbeFallbackForTests();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

async function call(args: Record<string, unknown> = {}) {
  return invokeOpsTool({ toolName: CONNECTION, args, userId: "inv_agent", projectRoot });
}

type Ok = { ok: true; data: Record<string, any> };

describe("N-02 last_test_result real wiring (no fake peekTestResult)", () => {
  it("no cache owner in this process → honest cache_not_reachable", async () => {
    // 本文件首个用例（先于任何 markProbeCacheOwner 调用）。
    expect(isProbeCacheOwner()).toBe(false);
    const out = (await call({ items: ["last_test_result"] })) as Ok;
    expect(out.ok).toBe(true);
    const item = out.data.items.last_test_result;
    expect(item).toMatchObject({ read_state: "unready", as_of: null, reason: ["cache_not_reachable"] });
    expect("data" in item).toBe(false);
  });

  it("owner + remembered real testConnection result → ok + stale_cache + whitelisted fields only", async () => {
    markProbeCacheOwner();
    expect(isProbeCacheOwner()).toBe(true);
    rememberProbeResult("test", projectRoot, "c1", REAL_ERROR_RESULT);
    const out = (await call({ items: ["last_test_result"] })) as Ok;
    expect(out.ok).toBe(true);
    const item = out.data.items.last_test_result;
    expect(item).toMatchObject({
      read_state: "ok",
      finding: "attention",
      stale: true,
      reason: ["stale_cache"],
      source_kind: "process_cache"
    });
    expect(typeof item.cache_age_seconds).toBe("number");
    expect(item.data.connections_without_result).toBe(0);
    expect(item.data.connections).toHaveLength(1);
    expect(item.data.connections[0]).toMatchObject({
      connection_id: "c1",
      status: "error",
      latency_ms: 42,
      exit_code: 1,
      generation_current: true
    });
    // 脱敏：真实结果中的 stdout／stderr／command／reason 自由文本一律不出现在序列化响应里。
    const text = JSON.stringify(out);
    expect(text).not.toContain("SECRET_STDOUT_OUTPUT");
    expect(text).not.toContain("SECRET_STDERR_OUTPUT");
    expect(text).not.toContain("ktx connection test");
    expect(text).not.toContain("SECRET_HOST_SECRET_PATH");
    expect(text).not.toContain(projectRoot);
    expect(text).not.toContain(os.tmpdir());
  });

  it("owner but no remembered result → no_cached_result", async () => {
    markProbeCacheOwner();
    const out = (await call({ items: ["last_test_result"] })) as Ok;
    expect(out.data.items.last_test_result).toMatchObject({
      read_state: "unready",
      as_of: null,
      reason: ["no_cached_result"]
    });
  });

  it("configuration generation changed after the result was stored → generation_changed, still deliverable", async () => {
    markProbeCacheOwner();
    rememberProbeResult("test", projectRoot, "c1", { ...REAL_ERROR_RESULT, status: "ok" });
    bumpDisplayGeneration(["L"]);
    const out = (await call({ items: ["last_test_result"] })) as Ok;
    const item = out.data.items.last_test_result;
    expect(item).toMatchObject({ read_state: "ok", finding: "attention", stale: true });
    expect(item.reason).toEqual(expect.arrayContaining(["stale_cache", "generation_changed"]));
    expect(item.data.connections[0]).toMatchObject({ connection_id: "c1", generation_current: false });
  });

  it("m1 — buildDefs failure → every requested item unready with stable read_failed, no exception text or path leaks", async () => {
    const secretPath = path.join(projectRoot, "deeply", "secret", "location.yaml");
    vi.doMock("../../display-generation", () => {
      throw new Error(`boom at ${secretPath}`);
    });
    try {
      const { invokeProbeTool, OPS_TOOL_CONNECTION_STATUS } = await import("../probes/registry");
      const { getOpsToolSpec } = await import("../control-plane");
      const out = await invokeProbeTool({
        spec: getOpsToolSpec(OPS_TOOL_CONNECTION_STATUS)!,
        grants: [{ tools: [OPS_TOOL_CONNECTION_STATUS], asset_kinds: ["governance"], instance_scope: "read_only" }],
        args: { items: ["inventory", "last_test_result"] },
        projectRoot
      });
      expect(out.ok).toBe(true);
      const data = (out as { ok: true; data: Record<string, any> }).data;
      expect(data.requested).toEqual(["inventory", "last_test_result"]);
      expect(data.returned).toEqual([]);
      for (const id of ["inventory", "last_test_result"]) {
        expect(data.items[id]).toMatchObject({ read_state: "unready", as_of: null, reason: ["read_failed"] });
        expect("data" in data.items[id]).toBe(false);
      }
      const text = JSON.stringify(out);
      expect(text).not.toContain(secretPath);
      expect(text).not.toContain("boom at");
    } finally {
      vi.doUnmock("../../display-generation");
    }
  });

  it("buildServer marks this process as the probe cache owner (index.ts → markProbeCacheOwner)", async () => {
    vi.resetModules();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { buildServer } = await import("../../index");
    const display = await import("../../display-http");
    expect(display.isProbeCacheOwner()).toBe(false);
    const app = buildServer();
    expect(display.isProbeCacheOwner()).toBe(true);
    try {
      await app.ready();
    } finally {
      await app.close();
    }
  });
});
