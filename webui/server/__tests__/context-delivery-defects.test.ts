// REQ-030-114 regression: QCD negative gaps found in 2026-12-25 UAT (fixed in 9c6285095).
import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown[]>();
vi.mock("../project.js", async (orig) => ({ ...(await orig<object>()), resolveProjectRoot: async () => "/tmp/x" }));
vi.mock("../paths.js", async (orig) => ({ ...(await orig<object>()), resolveContentPaths: async () => ({ configDir: "/tmp/x" }) }));
vi.mock("../proxy/wiki-acl.js", () => ({ resolveWikiPage: async (ref: string) => (ref === "exists" ? { ref } : null) }));
vi.mock("../skills/loader.js", () => ({ getSkillByUri: async () => null }));
vi.mock("../proxy/context-delivery.js", async (orig) => {
  const actual = await orig<typeof import("../proxy/context-delivery.js")>();
  return {
    ...actual,
    loadTasks: async (_r: string, c: string, s: string) => (store.get(`${c}/${s}`) ?? []) as never,
    saveTasks: async (_r: string, c: string, s: string, t: unknown[]) => void store.set(`${c}/${s}`, t),
    readSemanticMeasureDescription: async () => null
  };
});

import { registerSemanticTaskRoutes } from "../admin/semantic-tasks.js";
import { __contextTaskArgsTest } from "../proxy/mcp-proxy.js";

const task = (id: string, ref: string, extra: object = {}) => ({
  id, label: "L", scope: "S", purpose: "P", objects: [{ kind: "wiki", ref }], ...extra
});

describe("REQ-030-114 negative-gap regressions", () => {
  beforeEach(() => store.clear());

  it("D1: lucy_read_source rejects invalid contextTask before early return", () => {
    for (const bad of [123, "   ", null]) {
      expect(
        __contextTaskArgsTest.validate("lucy_read_source", { connectionId: "c", sourceName: "s", contextTask: bad })
      ).toBe("invalid_arguments:lucy_read_source:context_task_invalid");
    }
    expect(
      __contextTaskArgsTest.validate("lucy_read_source", { connectionId: "c", sourceName: "s", contextTask: "t1" })
    ).toBeUndefined();
  });

  it("D5: dangling object reference is rejected (400) and nothing is stored", async () => {
    const app = Fastify();
    registerSemanticTaskRoutes(app);
    const res = await app.inject({ method: "POST", url: "/api/admin/semantic-tasks/c/s", payload: task("t1", "missing") });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("INVALID_TASK");
    expect(store.get("c/s") ?? []).toHaveLength(0);
  });

  it("D4: duplicate id without higher version is rejected (409) and keeps the original", async () => {
    const app = Fastify();
    registerSemanticTaskRoutes(app);
    const first = await app.inject({ method: "POST", url: "/api/admin/semantic-tasks/c/s", payload: task("t1", "exists", { label: "orig" }) });
    expect(first.statusCode).toBe(200);
    const dup = await app.inject({ method: "POST", url: "/api/admin/semantic-tasks/c/s", payload: task("t1", "exists", { label: "changed" }) });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("TASK_ID_CONFLICT");
    expect((store.get("c/s") as Array<{ label: string }>)[0].label).toBe("orig");
  });
});
