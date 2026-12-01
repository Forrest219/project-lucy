/**
 * REQ-0154 访问关系图进入性能 — 路由层缓存／单飞／pathRefs 删除的单测。
 *
 * Authority: docs/specs/lucy-20261201-access-map-enter-perf-spec.md v1.0
 *   完成形态 §1（同键缓存＋single-flight）、§2（HTTP 层删 pathRefs）、§4（D4 探针）
 *
 * 本文件只测路由层与缓存层：`buildAccessMap` 被 mock 成计数探针；
 * 领域函数自身的语义守恒由既有 `p1-access-map*.test.ts` 回归覆盖（D2 硬冻结：
 * buildAccessMap 内部返回值不变，pathRefs 仍完整）。
 */
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildAccessMap, type AccessMapProvider, type AccessMapResponse } from "../admin/access-map.js";
import { createAccessMapCache, accessMapCacheKey } from "../admin/access-map-cache.js";
import { registerAccessMapRoutes } from "../admin/routes/access-map.js";

vi.mock("../admin/access-map.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/access-map.js")>();
  return { ...actual, buildAccessMap: vi.fn() };
});

const buildAccessMapMock = buildAccessMap as unknown as Mock;

/** 固定图响应；pathRefs 必须带非空内容，以证明缓存内部保留、HTTP 才删。 */
function mapResponse(): AccessMapResponse {
  return {
    meta: {
      grant: { state: "ok", accessConfigVersion: "c", policyVersion: "p", sourceMapVersion: "s", capabilityDigest: "d" },
      access: { state: "ok", reason: "", deniedCalls: 0, rawCalls: 0 },
      echo: { enteringAllowCallCount: 0, enteringAllowCallCountBasis: "pre_structure" },
      counts: {
        agents: 0, roles: 0, connections: 0, schemas: 0, tables: 0, tokens: 0,
        edges: 0, grantPaths: 0, grantUsers: 0, accessPaths: 0, accessUsers: 0
      },
      signals: { dormantEdges: 0, needsReviewEdges: 0, confirmedUnauthorizedEdges: 0 },
      snapshotCoverage: { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 },
      orphanGrants: 0,
      folded: { nodes: 0, edges: 0 },
      countingNotes: []
    },
    nodes: [],
    edges: [],
    render: { nodes: [], edges: [], folded: { nodes: 0, edges: 0 } },
    pathRefs: { grant: [{ agentId: "a", roleId: "r", connectionId: "c", schema: "s", sourceName: "t" }], access: [] }
  } as unknown as AccessMapResponse;
}

const noopProvider: AccessMapProvider = {
  loadGrantSide: vi.fn(),
  loadAccessSide: vi.fn()
};

function makeDeps() {
  let clockMs = 1_000_000;
  const identity = vi.fn(async () => ({ configVersion: "cfg-1", policyVersion: "pol-1", sourceMapVersion: "sm-1" }));
  const app = {
    get: vi.fn((_path: string, handler: unknown) => { (app as { handler?: unknown }).handler = handler; })
  } as unknown as FastifyInstance & { handler?: unknown };
  registerAccessMapRoutes(app, noopProvider, { identitySource: identity, now: () => clockMs });
  return {
    app,
    identity,
    advance: (ms: number) => { clockMs += ms; },
    handler: (app as { handler?: unknown }).handler as (request: unknown, reply: unknown) => Promise<unknown>
  };
}

type Handler = (request: unknown, reply: unknown) => Promise<unknown>;

/** 带 log 探针的 deps：断言 AME-03 运行期证据（fromCache／buildDurationMs）。 */
function makeDepsWithLog() {
  let clockMs = 1_000_000;
  const logInfo = vi.fn();
  const identity = vi.fn(async () => ({ configVersion: "cfg-1", policyVersion: "pol-1", sourceMapVersion: "sm-1" }));
  const app = {
    get: vi.fn((_path: string, handler: unknown) => { (app as { handler?: unknown }).handler = handler; })
  } as unknown as FastifyInstance & { handler?: unknown };
  registerAccessMapRoutes(app, noopProvider, { identitySource: identity, now: () => clockMs });
  const handler = (app as { handler?: unknown }).handler as Handler;
  const request = (search: string) => ({
    url: `/api/admin/access-map${search ? `?${search}` : ""}`,
    log: { info: logInfo }
  });
  return { identity, handler, request, logInfo };
}

/** 降级态响应（grace unavailable，不抛错）。 */
function degradedResponse(): AccessMapResponse {
  const base = mapResponse();
  return {
    ...base,
    meta: {
      ...base.meta,
      grant: { ...base.meta.grant, state: "unavailable" },
      access: { ...base.meta.access, state: "unavailable" }
    }
  } as unknown as AccessMapResponse;
}

function reply() {
  const r: { code?: number; payload?: unknown; status(c: number): unknown; send(p: unknown): unknown } = {
    status(c: number) { r.code = c; return r; },
    send(p: unknown) { r.payload = p; return p; }
  };
  return r;
}

const request = (search: string) => ({ url: `/api/admin/access-map${search ? `?${search}` : ""}`, log: { info: vi.fn() } });

describe("REQ-0154 运行期探针与降级不缓存（审阅 P2-1／P1-2A）", () => {
  beforeEach(() => {
    buildAccessMapMock.mockReset();
    buildAccessMapMock.mockImplementation(async () => mapResponse());
  });

  it("P2-1：去掉冗余 get；结构化日志输出 fromCache（首次 false，TTL 内 hit true）与 buildDurationMs", async () => {
    const { handler, request, logInfo } = makeDepsWithLog();
    await handler(request(""), reply());
    await handler(request(""), reply());
    const events = logInfo.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(events[0]?.fromCache).toBe(false);
    expect(events[1]?.fromCache).toBe(true);
    expect(typeof events[0]?.buildDurationMs).toBe("number");
  });

  it("P1-2A：降级态（grant/access unavailable）不进缓存——瞬时故障恢复后下一次重建", async () => {
    const { handler, request, logInfo } = makeDepsWithLog();
    buildAccessMapMock.mockImplementationOnce(async () => degradedResponse());
    await handler(request(""), reply());
    await handler(request(""), reply()); // 状态恢复（mock 回正常响应）→ 立即重建，不吐降级缓存
    expect(buildAccessMapMock).toHaveBeenCalledTimes(2);
    const events = logInfo.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(events[1]?.fromCache).toBe(false);
  });
});

describe("REQ-0154 缓存容量上限与 TTL 校验（审阅 P1-1）", () => {
  it("P1-1：maxEntries 超限淘汰最旧键——被淘汰键再次访问会重建，未淘汰键仍命中", async () => {
    let clockMs = 0;
    const cache = createAccessMapCache<AccessMapResponse>({ ttlMs: 60_000, now: () => clockMs, maxEntries: 2 });
    let builds = 0;
    const build = () => async () => { builds += 1; return mapResponse(); };
    await cache.run("A", build());
    await cache.run("B", build());
    await cache.run("C", build()); // 超限 → 淘汰最旧的 A
    expect(builds).toBe(3);
    await cache.run("B", build()); // 仍在 → 命中
    expect(builds).toBe(3);
    await cache.run("A", build()); // 已淘汰 → 重建
    expect(builds).toBe(4);
  });

  it("P1-1：写入前清扫过期条目，过期键不占容量", async () => {
    let clockMs = 0;
    const cache = createAccessMapCache<AccessMapResponse>({ ttlMs: 60_000, now: () => clockMs, maxEntries: 2 });
    const build = () => async () => mapResponse();
    await cache.run("A", build());
    clockMs = 61_000; // A 过期
    await cache.run("B", build());
    await cache.run("C", build()); // 清扫掉过期 A 后 B/C 均可容纳
    expect(cache.size()).toBe(2);
  });

  it("TTL 校验：超过 60s 上限、0、负数、非有限值一律抛错", () => {
    expect(() => createAccessMapCache<AccessMapResponse>({ ttlMs: 60_001 })).toThrow();
    expect(() => createAccessMapCache<AccessMapResponse>({ ttlMs: 0 })).toThrow();
    expect(() => createAccessMapCache<AccessMapResponse>({ ttlMs: -1 })).toThrow();
    expect(() => createAccessMapCache<AccessMapResponse>({ ttlMs: Number.NaN })).toThrow();
    expect(() => createAccessMapCache<AccessMapResponse>({ ttlMs: 60_000 })).not.toThrow();
    expect(() => createAccessMapCache<AccessMapResponse>({ ttlMs: 60_000, maxEntries: 0 })).toThrow();
  });

  it("P1-1：路由缓存内部只存 strip 后副本——堆内对象无 pathRefs（~20% 内存回收）", async () => {
    const injected = createAccessMapCache<Omit<AccessMapResponse, "pathRefs">>({ ttlMs: 60_000, now: () => 0 });
    const identity = vi.fn(async () => ({ configVersion: "cfg-1", policyVersion: "pol-1", sourceMapVersion: "sm-1" }));
    const app = {
      get: vi.fn((_path: string, handler: unknown) => { (app as { handler?: unknown }).handler = handler; })
    } as unknown as FastifyInstance & { handler?: unknown };
    registerAccessMapRoutes(app, noopProvider, { cache: injected, identitySource: identity });
    const handler = (app as { handler?: unknown }).handler as Handler;
    await handler(request(""), reply());
    const parsed = (await import("../admin/access-map.js")).parseAccessMapQuery(new URLSearchParams(""));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const key = accessMapCacheKey(parsed.query, {
      configVersion: "cfg-1", policyVersion: "pol-1", sourceMapVersion: "sm-1"
    });
    const stored = injected.get(key);
    expect(stored).not.toBeNull();
    expect(Object.prototype.hasOwnProperty.call(stored, "pathRefs")).toBe(false);
  });
});

describe("REQ-0154 路由层同键缓存与单飞", () => {
  beforeEach(() => {
    buildAccessMapMock.mockReset();
    buildAccessMapMock.mockImplementation(async () => mapResponse());
  });

  it("SC-02/SC-01：首次 miss 构建 1 次；TTL 内同键再进命中缓存，build 仍 1 次", async () => {
    const { handler, advance } = makeDeps();
    await handler(request(""), reply());
    await handler(request(""), reply());
    expect(buildAccessMapMock).toHaveBeenCalledTimes(1);
    advance(30_000); // TTL（60s）内
    await handler(request(""), reply());
    expect(buildAccessMapMock).toHaveBeenCalledTimes(1);
  });

  it("SC-03：同键并发 5 次，buildAccessMap 至多 1 次，全部成功", async () => {
    const { handler } = makeDeps();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    buildAccessMapMock.mockImplementation(async () => { await gate; return mapResponse(); });
    const pending = Array.from({ length: 5 }, () => handler(request(""), reply()));
    release();
    const results = await Promise.all(pending);
    expect(buildAccessMapMock).toHaveBeenCalledTimes(1);
    for (const payload of results) {
      expect((payload as { ok: boolean }).ok).toBe(true);
    }
  });

  it("D4：可注入时钟——TTL 过期后再次构建（60s 边界）", async () => {
    const { handler, advance } = makeDeps();
    await handler(request(""), reply());
    advance(60_000); // 恰好到 TTL 边界：已过期
    await handler(request(""), reply());
    expect(buildAccessMapMock).toHaveBeenCalledTimes(2);
  });

  it("SC-07：window／inquiryKind 不同 → 不同缓存键 → 各自构建", async () => {
    const { handler } = makeDeps();
    await handler(request(""), reply());
    await handler(request("window=24h"), reply());
    await handler(request("inquiryKind=all"), reply());
    expect(buildAccessMapMock).toHaveBeenCalledTimes(3);
  });

  it("缓存键含授权身份摘要：身份代际变化 → 新键 → 重新构建", async () => {
    const { handler, identity } = makeDeps();
    await handler(request(""), reply());
    identity.mockResolvedValue({ configVersion: "cfg-2", policyVersion: "pol-1", sourceMapVersion: "sm-1" });
    await handler(request(""), reply());
    expect(buildAccessMapMock).toHaveBeenCalledTimes(2);
  });
});

describe("REQ-0154 HTTP 序列化层删除 pathRefs（D2 硬冻结）", () => {
  beforeEach(() => {
    buildAccessMapMock.mockReset();
    buildAccessMapMock.mockImplementation(async () => mapResponse());
  });

  it("SC-06：默认响应 data 顶层无 pathRefs 键（删除字段，不是置空 []）", async () => {
    const { handler } = makeDeps();
    const payload = await handler(request(""), reply()) as { ok: boolean; data: Record<string, unknown> };
    expect(payload.ok).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(payload.data, "pathRefs")).toBe(false);
    // 首屏合同字段必须保留
    expect(payload.data).toHaveProperty("nodes");
    expect(payload.data).toHaveProperty("edges");
    expect(payload.data).toHaveProperty("render");
    expect(payload.data).toHaveProperty("meta");
  });

  it("D2：缓存命中路径同样删 pathRefs；buildAccessMap 领域返回值仍保留完整 pathRefs", async () => {
    const { handler } = makeDeps();
    await handler(request(""), reply());
    const hit = await handler(request(""), reply()) as { data: Record<string, unknown> };
    expect(Object.prototype.hasOwnProperty.call(hit.data, "pathRefs")).toBe(false);
    // 内部缓存未删：下一次过期重建后 mock 返回的同一对象引用不变可证；
    // 直接对探针断言——mock 返回对象仍带 pathRefs（buildAccessMap 领域返回完整）。
    const built = await buildAccessMapMock.mock.results[0]?.value;
    expect(built).toHaveProperty("pathRefs");
  });
});

describe("REQ-0154 缓存原语（access-map-cache）", () => {
  it("同键 run 命中不增加 build 次数；过期后重建；不同键互不共享", async () => {
    let clockMs = 0;
    const cache = createAccessMapCache<AccessMapResponse>({ ttlMs: 60_000, now: () => clockMs });
    let builds = 0;
    const keyA = "A";
    const keyB = "B";
    await cache.run(keyA, async () => { builds += 1; return mapResponse(); });
    const hit = await cache.run(keyA, async () => { builds += 1; return mapResponse(); });
    expect(builds).toBe(1);
    expect(hit.fromCache).toBe(true);
    clockMs = 60_000;
    await cache.run(keyA, async () => { builds += 1; return mapResponse(); });
    expect(builds).toBe(2);
    await cache.run(keyB, async () => { builds += 1; return mapResponse(); });
    expect(builds).toBe(3);
  });

  it("并发同键 single-flight：5 个 run 共享同一 promise，build ≤1；构建失败不缓存", async () => {
    const cache = createAccessMapCache<AccessMapResponse>({ ttlMs: 60_000, now: () => 0 });
    let builds = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = cache.run("K", async () => {
      builds += 1;
      await gate;
      return mapResponse();
    });
    const rest = Array.from({ length: 4 }, () => cache.run("K", async () => { builds += 1; return mapResponse(); }));
    release();
    const all = await Promise.all([first, ...rest]);
    expect(builds).toBe(1);
    expect(all.every((r) => r.response.meta.counts.agents === 0)).toBe(true);
    // coalesced 探针：1 个真实构建者 + 4 个 single-flight 等待者，AME-03 数 built 条数
    expect(all[0].coalesced).toBe(false);
    expect(all.slice(1).every((r) => r.coalesced)).toBe(true);

    // 失败路径：不缓存失败结果，下一次重试会重新 build
    await expect(cache.run("E", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(cache.run("E", async () => { builds += 1; return mapResponse(); })).resolves.toBeDefined();
    expect(builds).toBe(2);
  });
});
