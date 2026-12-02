import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_ACTIVE_WARM_RATIO,
  DEFAULT_LAZY_COMPILE_TIMEOUT_MS,
  ensureAgentCompiled,
  isAgentLazyPending,
  policyCompilationStatus,
  registerWarmupAgents,
  isWebUiListeningForPolicy,
  resetPolicyWarmupForTests,
  selectActiveAgentIdsForWarmup,
  setLazyCompileAgentForTests,
  setWebUiListeningForPolicy
} from "./policy-warmup.js";

let auditDir: string;

beforeAll(async () => {
  auditDir = await mkdtemp(path.join(os.tmpdir(), "ktx-policy-warmup-audit-"));
  process.env.LUCY_AUDIT_DB = path.join(auditDir, "audit.sqlite");
});

afterAll(async () => {
  delete process.env.LUCY_AUDIT_DB;
  await rm(auditDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetPolicyWarmupForTests();
  delete process.env.LUCY_POLICY_ACTIVE_WARM_RATIO;
});

afterEach(() => {
  resetPolicyWarmupForTests();
  delete process.env.LUCY_POLICY_ACTIVE_WARM_RATIO;
  vi.useRealTimers();
});

describe("REQ-0143 policy listen gate", () => {
  it("tracks whether the HTTP listener is up for runtime preparing", () => {
    expect(isWebUiListeningForPolicy()).toBe(false);
    setWebUiListeningForPolicy(true);
    expect(isWebUiListeningForPolicy()).toBe(true);
    resetPolicyWarmupForTests();
    expect(isWebUiListeningForPolicy()).toBe(false);
  });
});

describe("REQ-0133 lazy warmup registry", () => {
  it("tracks total / compiled / pending counts", () => {
    expect(policyCompilationStatus()).toEqual({ totalAgents: 0, compiledAgents: 0, lazyPending: 0 });

    registerWarmupAgents({
      totalAgents: 4,
      compiledAgentIds: ["a", "b"],
      pendingAgentIds: ["c", "d"]
    });
    expect(policyCompilationStatus()).toEqual({ totalAgents: 4, compiledAgents: 2, lazyPending: 2 });
    expect(isAgentLazyPending("c")).toBe(true);
    expect(isAgentLazyPending("a")).toBe(false);
  });

  it("treats a full-compile registration as zero pending", () => {
    registerWarmupAgents({
      totalAgents: 3,
      compiledAgentIds: ["a", "b", "c"],
      pendingAgentIds: []
    });
    expect(policyCompilationStatus()).toEqual({ totalAgents: 3, compiledAgents: 3, lazyPending: 0 });
  });
});

describe("REQ-0133 single-flight ensureAgentCompiled", () => {
  it("shares one compile across concurrent first accesses", async () => {
    registerWarmupAgents({
      totalAgents: 2,
      compiledAgentIds: [],
      pendingAgentIds: ["a", "b"]
    });
    const compileCalls: string[] = [];
    setLazyCompileAgentForTests(async (agentId) => {
      compileCalls.push(agentId);
      await new Promise((resolve) => setTimeout(resolve, 25));
      return "compiled";
    });

    const results = await Promise.all(
      Array.from({ length: 6 }, () => ensureAgentCompiled("a", 5_000))
    );
    expect(results).toEqual([true, true, true, true, true, true]);
    expect(compileCalls).toEqual(["a"]);
    expect(policyCompilationStatus()).toEqual({ totalAgents: 2, compiledAgents: 1, lazyPending: 1 });
    expect(isAgentLazyPending("a")).toBe(false);
  });

  it("will not let a retired compile clear or satisfy a newer generation", async () => {
    const generation = { totalAgents: 1, compiledAgentIds: [], pendingAgentIds: ["same-agent"] };
    registerWarmupAgents(generation);
    let finishOld!: () => void;
    setLazyCompileAgentForTests(async () => {
      await new Promise<void>((resolve) => { finishOld = resolve; });
      return "compiled";
    });
    const old = ensureAgentCompiled("same-agent", 5_000);
    await Promise.resolve();

    registerWarmupAgents(generation);
    let finishCurrent!: () => void;
    const compileCurrent = vi.fn(async () => {
      await new Promise<void>((resolve) => { finishCurrent = resolve; });
      return "compiled" as const;
    });
    setLazyCompileAgentForTests(compileCurrent);
    const current = ensureAgentCompiled("same-agent", 5_000);
    await Promise.resolve();

    finishOld();
    await expect(old).resolves.toBe(false);
    expect(isAgentLazyPending("same-agent")).toBe(true);
    expect(compileCurrent).toHaveBeenCalledTimes(1);
    finishCurrent();
    await expect(current).resolves.toBe(true);
    expect(isAgentLazyPending("same-agent")).toBe(false);
  });

  it("returns false on timeout while the flight keeps compiling in background", async () => {
    registerWarmupAgents({
      totalAgents: 1,
      compiledAgentIds: [],
      pendingAgentIds: ["slow"]
    });
    let settle: () => void = () => undefined;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    setLazyCompileAgentForTests(async () => {
      await settled;
      return "compiled";
    });

    const startedAt = Date.now();
    await expect(ensureAgentCompiled("slow", 30)).resolves.toBe(false);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(isAgentLazyPending("slow")).toBe(true);

    settle();
    await vi.waitFor(() => {
      expect(isAgentLazyPending("slow")).toBe(false);
    });
    expect(policyCompilationStatus()).toEqual({ totalAgents: 1, compiledAgents: 1, lazyPending: 0 });
  });

  it("reports unknown agents as not compilable and drops them from pending", async () => {
    registerWarmupAgents({
      totalAgents: 2,
      compiledAgentIds: [],
      pendingAgentIds: ["ghost", "real"]
    });
    setLazyCompileAgentForTests(async (agentId) => (agentId === "ghost" ? "unknown_agent" : "compiled"));

    await expect(ensureAgentCompiled("ghost", 1_000)).resolves.toBe(false);
    expect(isAgentLazyPending("ghost")).toBe(false);
    await expect(ensureAgentCompiled("real", 1_000)).resolves.toBe(true);
    expect(policyCompilationStatus()).toEqual({ totalAgents: 2, compiledAgents: 2, lazyPending: 0 });
  });

  it("keeps an agent pending when the compile throws so the next request retries bounded", async () => {
    registerWarmupAgents({
      totalAgents: 1,
      compiledAgentIds: [],
      pendingAgentIds: ["flaky"]
    });
    setLazyCompileAgentForTests(async () => {
      throw new Error("transient");
    });
    await expect(ensureAgentCompiled("flaky", 1_000)).resolves.toBe(false);
    expect(isAgentLazyPending("flaky")).toBe(true);

    setLazyCompileAgentForTests(async () => "compiled");
    await expect(ensureAgentCompiled("flaky", 1_000)).resolves.toBe(true);
  });
});

describe("REQ-0133 active warmup selection", () => {
  it("selects top ratio agents ordered by last usage", async () => {
    const { getAuditDb } = await import("../admin/audit.js");
    const db = await getAuditDb();
    const insert = db.prepare(
      "INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id) VALUES (?, ?, ?, ?, ?, ?)"
    );
    insert.run("2026-01-03T00:00:00.000Z", "agent_c", "lucy_query", "ok", 0, "req-c");
    insert.run("2026-01-05T00:00:00.000Z", "agent_a", "lucy_query", "ok", 0, "req-a");
    insert.run("2026-01-04T00:00:00.000Z", "agent_b", "lucy_query", "ok", 0, "req-b");

    const active = await selectActiveAgentIdsForWarmup(["agent_a", "agent_b", "agent_c", "agent_d"]);
    expect(active.size).toBe(1);
    expect(active.has("agent_a")).toBe(true);
  });

  it("falls back to config order when the audit store is unavailable", async () => {
    const previous = process.env.LUCY_AUDIT_DB;
    process.env.LUCY_AUDIT_DB = auditDir;
    vi.resetModules();
    try {
      const active = await selectActiveAgentIdsForWarmup(["agent_a", "agent_b", "agent_c", "agent_d"]);
      expect(active.size).toBe(1);
      expect(active.has("agent_a")).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.LUCY_AUDIT_DB;
      else process.env.LUCY_AUDIT_DB = previous;
    }
  });

  it("defaults to 20 percent with a lower bound of one agent", () => {
    expect(DEFAULT_ACTIVE_WARM_RATIO).toBe(0.2);
    expect(DEFAULT_LAZY_COMPILE_TIMEOUT_MS).toBe(3000);
    process.env.LUCY_POLICY_ACTIVE_WARM_RATIO = "0.5";
    return selectActiveAgentIdsForWarmup(["a", "b", "c", "d", "e", "f"]).then((active) => {
      expect(active.size).toBe(3);
    });
  });
});
