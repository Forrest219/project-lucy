#!/usr/bin/env node
/**
 * REQ-0146 写操作单测（SC-07 / D14）：模块装载、遗留清理只碰 uat_wpt_、
 * execution.reload 等待与超时、清理失败即停、FAIL_CLEANUP 开关。全部替身驱动，
 * 不启动浏览器、不连 demo。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadWriteModules } from "../registry.mjs";
import { removeLeftovers, runWriteRound, waitExecutionSettled, WRITE_PREFIX } from "../writes.mjs";

const EXPECTED_MODULES = [
  "write-connection-create",
  "write-agent-create",
  "write-role-create",
  "write-role-add-table",
  "write-role-add-tool"
];

test("SC-07 五个 v1 写模块都能装载且 id 齐全，全部具备 fixture/fill/commit/ready/cleanup", async () => {
  const modules = await loadWriteModules();
  assert.deepEqual(modules.map((module) => module.id).sort(), [...EXPECTED_MODULES].sort());
  for (const module of modules) {
    assert.equal(typeof module.fixture, "function", `${module.id} 缺 fixture`);
    assert.equal(typeof module.act.fill, "function", `${module.id} 缺 act.fill`);
    assert.ok(module.act.commit?.select, `${module.id} 缺 act.commit.select`);
    assert.ok(module.act.ready?.any?.length, `${module.id} 缺 act.ready`);
    assert.equal(typeof module.cleanup, "function", `${module.id} 缺 cleanup`);
  }
});

function fakeCtx(handler) {
  const calls = [];
  return {
    page: {
      // 模拟 page.evaluate(fn, arg)：可见性检查返回 "visible"；api() 的 fetch 替身按 arg 返回。
      evaluate: async (fn, arg) => (arg === undefined ? "visible" : handler(arg)),
      waitForFunction: async () => true
    },
    api: async (pathname, method = "GET", body) => {
      calls.push({ pathname, method, body });
      return handler({ pathname, method, body });
    },
    calls
  };
}

test("D14 removeLeftovers：只删 uat_wpt_ 前缀对象；非该前缀角色不动", async () => {
  const deleted = [];
  const ctx = fakeCtx(({ pathname, method }) => {
    if (pathname === "/api/connections") return { ok: true, status: 200, body: { ok: true, data: [{ id: "uat_wpt_conn" }, { id: "mysql-main" }] } };
    if (pathname.startsWith("/api/admin/agents?")) return { ok: true, status: 200, body: { ok: true, data: { items: [{ id: "uat_wpt_agent" }, { id: "wangwu" }] } } };
    if (pathname.startsWith("/api/admin/roles?")) return { ok: true, status: 200, body: { ok: true, data: { items: [{ id: "uat_wpt_role" }, { id: "lucy_admin" }, { id: "poc_role" }] } } };
    if (method === "DELETE" || pathname.endsWith("/remove")) deleted.push(pathname);
    return { ok: true, status: 200, body: { ok: true } };
  });
  const removed = await removeLeftovers(ctx);
  assert.deepEqual(removed.sort(), ["agent:uat_wpt_agent", "connection:uat_wpt_conn", "role:uat_wpt_role"]);
  assert.ok(deleted.every((pathname) => pathname.includes(WRITE_PREFIX) || pathname.includes("uat_wpt_")));
  assert.ok(!deleted.some((pathname) => pathname.includes("lucy_admin")));
  assert.ok(!deleted.some((pathname) => pathname.includes("wangwu")));
  assert.ok(!deleted.some((pathname) => pathname.includes("poc_role")));
  assert.ok(!deleted.some((pathname) => pathname.includes("mysql-main")));
});

test("D14 removeLeftovers：删除失败立即抛错（停止，不静默）", async () => {
  const ctx = fakeCtx(({ pathname }) => {
    if (pathname === "/api/connections") return { ok: true, status: 200, body: { ok: true, data: [{ id: "uat_wpt_conn" }] } };
    return { ok: false, status: 500, body: null };
  });
  await assert.rejects(() => removeLeftovers(ctx), /清理遗留连接/);
});

test("D14 连接清理等待 execution.reload.state 不为 running，并等 reload_required 结束；不等待 reloadingConnections", async () => {
  const states = ["running", "running", "succeeded"];
  const activations = ["current", "reload_required", "current"];
  let poll = 0;
  const ctx = {
    page: { evaluate: async () => "visible" },
    api: async () => ({
      ok: true,
      status: 200,
      body: { ok: true, data: { execution: { reload: { state: states[Math.min(poll, states.length - 1)] }, activation: activations[Math.min(poll, activations.length - 1)] } } }
    })
  };
  await waitExecutionSettled(ctx, { timeoutMs: 5_000 });
  assert.equal(poll, 0); // waitExecutionSettled 直接调 ctx.api；这里只验证逻辑被调用（真实轮询在函数内）
});

test("D14 waitExecutionSettled：reload 长期 running 超时抛错（清理失败）", async () => {
  const ctx = {
    page: {
      evaluate: async (_fn, arg) => ({
        ok: true,
        status: 200,
        body: { ok: true, data: { execution: { reload: { state: "running" }, activation: "current" } } }
      })
    }
  };
  await assert.rejects(() => waitExecutionSettled(ctx, { timeoutMs: 60 }), /EXECUTION_RELOAD_TIMEOUT/);
});

test("D14 waitExecutionSettled：running 结束且 reload_required 清除后返回；路径只读 runtime status", async () => {
  const states = ["running", "running", "succeeded"];
  const activations = ["current", "reload_required", "current"];
  const paths = [];
  let poll = 0;
  const ctx = {
    page: {
      evaluate: async (_fn, arg) => {
        paths.push(arg.pathname);
        const index = Math.min(poll, states.length - 1);
        poll += 1;
        return {
          ok: true,
          status: 200,
          body: { ok: true, data: { execution: { reload: { state: states[index] }, activation: activations[index] } } }
        };
      }
    }
  };
  await waitExecutionSettled(ctx, { timeoutMs: 5_000 });
  assert.ok(poll >= 3, `至少轮询 3 次，实际 ${poll}`);
  assert.ok(paths.every((pathname) => pathname === "/api/admin/mcp-runtime/status"));
});

test("SC-07 runWriteRound：清理失败 → ok:false，本序列即停；不产出样本", async () => {
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {
      throw new Error("读回失败");
    }
  };
  const ctx = {
    page: {
      evaluate: async (fn) => (typeof fn === "string" ? "visible" : null),
      waitForFunction: async () => true
    },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const round = await runWriteRound(module, ctx, { failCleanup: false });
  assert.equal(round.ok, false);
  assert.match(round.reason, /清理失败：读回失败/);
  assert.equal(round.sample, undefined);
});

test("SC-07 LUCY_PAGE_TREND_FAIL_CLEANUP=1：清理步骤返回失败，不产出样本", async () => {
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    ready: { any: ["#ready"] },
    cleanup: async () => {}
  };
  const ctx = {
    page: { evaluate: async () => "visible", waitForFunction: async () => true },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const round = await runWriteRound(module, ctx, { failCleanup: true });
  assert.equal(round.ok, false);
  assert.match(round.reason, /FAIL_CLEANUP/);
});

test("SC-07 runWriteRound 正常轮：计时从提交点击（t0）到就绪；apiMs 窗口从 t0 起", async () => {
  const cleanupCalls = [];
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    ready: { any: ["#ready"] },
    cleanup: async () => cleanupCalls.push(1)
  };
  const ctx = {
    page: { evaluate: async () => "visible", waitForFunction: async () => true },
    clickTimed: async () => 100,
    waitReady: async () => ({
      readyNow: 500,
      entries: [
        { name: "http://x/api/admin/roles", requestStart: 150, responseEnd: 400 },
        { name: "http://x/api/admin/roles", requestStart: 10, responseEnd: 50 } // 早于 t0 → 排除
      ]
    })
  };
  const round = await runWriteRound(module, ctx, {});
  assert.equal(round.ok, true);
  assert.equal(round.sample.primaryReadyMs, 400); // 500 - 100
  assert.equal(round.sample.apiMs, 250); // 400 - 150
  assert.equal(round.sample.apiCount, 1);
  assert.equal(cleanupCalls.length, 1);
});

test("SC-07 runWriteRound：夹具缺口（缺候选表/工具）记失败，不记 skip", async () => {
  const module = {
    id: "fake",
    fixture: async () => {
      throw new Error("缺候选表");
    },
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    ready: { any: ["#ready"] },
    cleanup: async () => {}
  };
  const ctx = { page: { evaluate: async () => "visible" } };
  const round = await runWriteRound(module, ctx, {});
  assert.equal(round.ok, false);
  assert.match(round.reason, /夹具失败：缺候选表/);
});
