#!/usr/bin/env node
/**
 * REQ-0146 写操作单测（SC-07 / D14）：模块装载、遗留清理只碰 uat_wpt_、
 * execution.reload 等待与超时、致命清理失败即停、FAIL_CLEANUP 开关、teardown。
 * 全部替身驱动，不启动浏览器、不连 demo；列表 mock 与真实服务端契约对齐
 * （F-15：connections=data.connections、roles=data.roles+page、roster=data.agents）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadWriteModules } from "../registry.mjs";
import { removeLeftovers, runWriteModule, runWriteRound, waitExecutionSettled, WRITE_PREFIX } from "../writes.mjs";
import { sampleSeries } from "../runner.mjs";

const EXPECTED_MODULES = [
  "write-connection-create",
  "write-agent-create",
  "write-role-create",
  "write-role-add-table",
  "write-role-add-tool"
];

test("SC-07 五个 v1 写模块都能装载且 id 齐全，全部具备 fixture/act/cleanup", async () => {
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

test("D14 removeLeftovers：只删 uat_wpt_ 前缀对象；非该前缀角色不动（真实契约形状）", async () => {
  const deleted = [];
  const ctx = fakeCtx(({ pathname, method }) => {
    if (pathname === "/api/connections") {
      return { ok: true, status: 200, body: { ok: true, data: { connections: [{ id: "uat_wpt_conn" }, { id: "mysql-main" }] } } };
    }
    if (pathname.startsWith("/api/admin/agents?")) {
      return { ok: true, status: 200, body: { ok: true, data: { agents: [{ id: "uat_wpt_agent" }, { id: "wangwu" }] } } };
    }
    if (pathname.startsWith("/api/admin/roles?")) {
      return { ok: true, status: 200, body: { ok: true, data: { roles: [{ id: "uat_wpt_role" }, { id: "lucy_admin" }, { id: "poc_role" }], page: { page: 1, pageSize: 50, total: 3 } } } };
    }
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

test("D14 removeLeftovers：roles 超过 50 条时翻页扫描（pageSize 固定 50，F-05）", async () => {
  const deleted = [];
  const allRoles = [...Array.from({ length: 50 }, (_, i) => ({ id: `role_fill_${i}` })), { id: "uat_wpt_role_page2" }];
  const ctx = fakeCtx(({ pathname, method }) => {
    if (pathname === "/api/connections") return { ok: true, status: 200, body: { ok: true, data: { connections: [] } } };
    if (pathname.startsWith("/api/admin/agents?")) return { ok: true, status: 200, body: { ok: true, data: { agents: [] } } };
    if (pathname.startsWith("/api/admin/roles?")) {
      const page = Number(pathname.match(/page=(\d+)/)?.[1] ?? 1);
      const items = allRoles.slice((page - 1) * 50, page * 50);
      return { ok: true, status: 200, body: { ok: true, data: { roles: items, page: { page, pageSize: 50, total: allRoles.length } } } };
    }
    if (method === "DELETE") deleted.push(pathname);
    return { ok: true, status: 200, body: { ok: true } };
  });
  const removed = await removeLeftovers(ctx);
  assert.deepEqual(removed, ["role:uat_wpt_role_page2"]);
  assert.equal(deleted.length, 1);
});

test("D14 removeLeftovers：删除失败立即抛错（停止，不静默）", async () => {
  const ctx = fakeCtx(({ pathname }) => {
    if (pathname === "/api/connections") return { ok: true, status: 200, body: { ok: true, data: { connections: [{ id: "uat_wpt_conn" }] } } };
    return { ok: false, status: 500, body: null };
  });
  await assert.rejects(() => removeLeftovers(ctx), /清理遗留连接/);
});

test("F-11 waitExecutionSettled：status 读取失败（非 200）不算收敛，继续轮询直至超时", async () => {
  const ctx = {
    page: {
      evaluate: async () => ({ ok: false, status: 500, body: null })
    }
  };
  await assert.rejects(() => waitExecutionSettled(ctx, { timeoutMs: 60 }), /EXECUTION_RELOAD_TIMEOUT/);
});

test("F-11 waitExecutionSettled：缺 execution 对象不算收敛，继续轮询直至超时", async () => {
  const ctx = {
    page: {
      evaluate: async () => ({ ok: true, status: 200, body: { ok: true, data: {} } })
    }
  };
  await assert.rejects(() => waitExecutionSettled(ctx, { timeoutMs: 60 }), /EXECUTION_RELOAD_TIMEOUT/);
});

test("D14 waitExecutionSettled：reload 长期 running 超时抛错（清理失败）", async () => {
  const ctx = {
    page: {
      evaluate: async () => ({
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

function fakeRoundCtx() {
  return {
    page: { evaluate: async () => "visible", waitForFunction: async () => true },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
}

test("F-08 runWriteRound：清理失败是致命失败（fatal:true），预热轮不得豁免", async () => {
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {
      throw new Error("读回失败");
    }
  };
  const round = await runWriteRound(module, fakeRoundCtx(), { failCleanup: false });
  assert.equal(round.ok, false);
  assert.equal(round.fatal, true);
  assert.match(round.reason, /清理失败：读回失败/);
  assert.equal(round.sample, undefined);
});

test("SC-07 LUCY_PAGE_TREND_FAIL_CLEANUP=1：清理步骤返回致命失败，不产出样本", async () => {
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {}
  };
  const round = await runWriteRound(module, fakeRoundCtx(), { failCleanup: true });
  assert.equal(round.ok, false);
  assert.equal(round.fatal, true);
  assert.match(round.reason, /FAIL_CLEANUP/);
});

test("SC-07 runWriteRound 正常轮：计时从提交点击（t0）到就绪；apiMs 窗口从 t0 起", async () => {
  const cleanupCalls = [];
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => cleanupCalls.push(1)
  };
  const ctx = fakeRoundCtx();
  ctx.waitReady = async () => ({
    readyNow: 500,
    entries: [
      { name: "http://x/api/admin/roles", requestStart: 150, responseEnd: 400 },
      { name: "http://x/api/admin/roles", requestStart: 10, responseEnd: 50 } // 早于 t0 → 排除
    ]
  });
  const round = await runWriteRound(module, ctx, {});
  assert.equal(round.ok, true);
  assert.equal(round.sample.primaryReadyMs, 400); // 500 - 100
  assert.equal(round.sample.apiMs, 250); // 400 - 150
  assert.equal(round.sample.apiCount, 1);
  assert.equal(cleanupCalls.length, 1);
});

test("SC-07 runWriteRound：夹具缺口（缺候选表/工具）是致命失败，不记 skip", async () => {
  const module = {
    id: "fake",
    fixture: async () => {
      throw new Error("缺候选表");
    },
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {}
  };
  const round = await runWriteRound(module, { page: { evaluate: async () => "visible" } }, {});
  assert.equal(round.ok, false);
  assert.equal(round.fatal, true);
  assert.match(round.reason, /夹具失败：缺候选表/);
});

test("F-08 sampleSeries：预热轮的致命失败立即计入正式 failures 并停止（不被预热重试豁免）", async () => {
  let calls = 0;
  const result = await sampleSeries({
    rounds: 20,
    runRound: async () => {
      calls += 1;
      return { ok: false, fatal: true, reason: "清理失败" };
    }
  });
  assert.equal(result.failures, 1);
  assert.equal(result.warmupFailures, 0);
  assert.equal(result.samples.length, 0);
  assert.equal(calls, 1, "致命失败不得重试");
});

test("F-13 teardown 存在于需要夹具角色的两个模块；writes 主流程在结束时调用", async () => {
  const modules = await loadWriteModules();
  const withTeardown = modules.filter((module) => typeof module.teardown === "function").map((module) => module.id);
  assert.deepEqual(withTeardown.sort(), ["write-role-add-table", "write-role-add-tool"]);
});

test("F-14 runWriteRound：轮末隐藏 → 先清理再作废重采（R-02），不产出样本", async () => {
  const cleanupCalls = [];
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => cleanupCalls.push(1)
  };
  let evalCalls = 0;
  const ctx = {
    page: {
      // 第一次可见性检查（轮开始）visible；第二次（轮末，清理之后）hidden
      evaluate: async () => {
        evalCalls += 1;
        return evalCalls === 1 ? "visible" : "hidden";
      },
      waitForFunction: async () => true
    },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const round = await runWriteRound(module, ctx, {});
  assert.equal(round.retry, true);
  assert.equal(round.sample, undefined);
  assert.equal(cleanupCalls.length, 1, "作废重采前必须先清理已提交的写操作（R-02）");
});

test("R-02 runWriteRound：轮末隐藏且清理失败 → fatal（不得伪装成 retry 跳过清理）", async () => {
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {
      throw new Error("读回失败");
    }
  };
  let evalCalls = 0;
  const ctx = {
    page: {
      evaluate: async () => {
        evalCalls += 1;
        return evalCalls === 1 ? "visible" : "hidden";
      },
      waitForFunction: async () => true
    },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const round = await runWriteRound(module, ctx, {});
  assert.equal(round.ok, false);
  assert.equal(round.fatal, true);
  assert.match(round.reason, /清理失败/);
});

test("R-01 runWriteModule：teardown 在每个模块结束后立即执行；共享 ctx 键不被下一个模块覆盖", async () => {
  const teardownSaw = [];
  const makeModule = (id) => ({
    id,
    fixture: async (ctx) => {
      ctx.fixtureRoleId = `uat_wpt_role_${id}`;
    },
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {},
    teardown: async (ctx) => {
      teardownSaw.push(ctx.fixtureRoleId ?? null);
      ctx.fixtureRoleId = null;
    }
  });
  const ctx = {
    page: { evaluate: async () => "visible", waitForFunction: async () => true },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const first = await runWriteModule(makeModule("a"), ctx, { rounds: 2 });
  assert.equal(first.result.failures, 0);
  assert.deepEqual(teardownSaw, ["uat_wpt_role_a"], "模块 a 跑完立即销毁自身夹具");
  assert.equal(ctx.fixtureRoleId, null, "销毁后清空键");
  const second = await runWriteModule(makeModule("b"), ctx, { rounds: 2 });
  assert.deepEqual(teardownSaw, ["uat_wpt_role_a", "uat_wpt_role_b"], "模块 b 只销毁自己的夹具，a 的夹具不会被 b 覆盖泄漏");
});

test("R-01 runWriteModule：无夹具（fixture 未跑到）时 teardown 不发 DELETE", async () => {
  const module = {
    id: "fake",
    fixture: async (ctx) => {
      ctx.fixtureRoleId = undefined; // 模拟 fixture 未设置夹具
    },
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {},
    teardown: async (ctx) => {
      if (!ctx.fixtureRoleId) return;
      throw new Error("不应执行到这里");
    }
  };
  const ctx = {
    page: { evaluate: async () => "visible", waitForFunction: async () => true },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const { result } = await runWriteModule(module, ctx, { rounds: 1 });
  assert.equal(result.failures, 0);
});

test("R-01 runWriteModule：teardown 失败计入该模块 failures（退出码非零）", async () => {
  const module = {
    id: "fake",
    fixture: async (ctx) => {
      ctx.fixtureRoleId = "uat_wpt_role_x";
    },
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {},
    teardown: async () => {
      throw new Error("删除失败");
    }
  };
  const ctx = {
    page: { evaluate: async () => "visible", waitForFunction: async () => true },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const { result, failureLog } = await runWriteModule(module, ctx, { rounds: 1 });
  assert.equal(result.failures, 1);
  assert.match(failureLog.join("\n"), /teardown 失败：删除失败/);
});

test("F-14 runWriteRound：轮末隐藏 → 作废重采（retry），不产出样本", async () => {
  const module = {
    id: "fake",
    fixture: async () => {},
    act: { fill: async () => {}, commit: { select: "#commit" }, ready: { any: ["#ready"] } },
    cleanup: async () => {}
  };
  let evalCalls = 0;
  const ctx = {
    page: {
      // 第一次可见性检查（轮开始）visible；第二次（轮末）hidden
      evaluate: async () => {
        evalCalls += 1;
        return evalCalls === 1 ? "visible" : "hidden";
      },
      waitForFunction: async () => true
    },
    clickTimed: async () => 100,
    waitReady: async () => ({ readyNow: 180, entries: [] })
  };
  const round = await runWriteRound(module, ctx, {});
  assert.equal(round.retry, true);
  assert.equal(round.sample, undefined);
});
