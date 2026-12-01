/**
 * REQ-0154 访问关系图进入性能 — 进程内同键 TTL 缓存 + single-flight。
 *
 * Authority: docs/specs/lucy-20261201-access-map-enter-perf-spec.md v1.0 完成形态 §1/§2
 *
 * 边界约定：
 *  - 本模块只做 **in-process**（单 Node 进程内）缓存与单飞；多副本部署下
 *    跨进程同键并发不在本条承诺范围（Spec T1 限定）。
 *  - 缓存值是 buildAccessMap 的完整领域返回（含 pathRefs）；pathRefs 的删除
 *    只发生在 routes 层序列化（D2 硬冻结），本模块不裁剪。
 *  - 缓存键由调用方组装：规范化 query 全字段 + 授权身份摘要 + 窗界。
 */
import { createHash } from "node:crypto";
import type { AccessMapQuery } from "./access-map.js";

/** 授权身份摘要：至少覆盖 access 配置内容与 policy 代际（Spec 完成形态 §1）。 */
export type AccessMapCacheIdentity = {
  configVersion: string;
  policyVersion: string;
  sourceMapVersion: string;
};

/**
 * 规范化 query 全字段为稳定键串。
 *
 * 字段与 `parseAccessMapQuery` 返回的 `AccessMapQuery` 一一对应——漏字段会把
 * 不同筛选串到同一缓存（Spec 风险表第一条）。字段顺序固定，等同输入必得同键。
 */
export function normalizeAccessMapQueryKey(query: AccessMapQuery): string {
  return JSON.stringify([
    query.agent,
    query.role,
    query.token,
    query.table,
    query.connection,
    query.window,
    query.layer,
    query.trust,
    query.inquiryKind,
    query.accessGrade,
    query.view,
    query.focus,
    query.detailLimit ?? null,
    query.detailOffset ?? null
  ]);
}

/** 缓存键 = 规范化 query + 授权身份摘要。窗界（window）已含在 query 字段内。 */
export function accessMapCacheKey(query: AccessMapQuery, identity: AccessMapCacheIdentity): string {
  const normalized = normalizeAccessMapQueryKey(query);
  const identityDigest = createHash("sha256")
    .update(`${identity.configVersion}|${identity.policyVersion}|${identity.sourceMapVersion}`)
    .digest("hex")
    .slice(0, 16);
  return `${identityDigest}:${createHash("sha256").update(normalized).digest("hex").slice(0, 16)}`;
}

type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

export type AccessMapCacheRunResult<T> = {
  response: T;
  /** true = 本进程缓存命中（未发起新构建）。 */
  fromCache: boolean;
};

export type AccessMapCache<T> = {
  get(key: string): T | null;
  run(
    key: string,
    build: () => Promise<T>
  ): Promise<AccessMapCacheRunResult<T>>;
  /** 仅测试／诊断用：当前进程内 fresh 条目数。 */
  size(): number;
};

export type AccessMapCacheOptions = {
  /** TTL 上限 60_000ms（Spec 冻结）；不得调大冒充更长缓存为合规。 */
  ttlMs?: number;
  /** 可注入时钟（假时钟测 TTL 用）。 */
  now?: () => number;
};

/**
 * 创建进程内同键缓存与 single-flight。
 *
 * 失败语义：构建抛错时条目与 inflight 都被丢弃——失败结果永不缓存，
 * 下一次请求重新构建；并发等待者一起收到同一个失败。
 */
export function createAccessMapCache<T>(options: AccessMapCacheOptions = {}): AccessMapCache<T> {
  const ttlMs = options.ttlMs ?? 60_000;
  if (ttlMs > 60_000) {
    throw new Error("access_map_cache_ttl_exceeds_spec_cap:60s");
  }
  const now = options.now ?? Date.now;
  const store = new Map<string, CacheEntry<T>>();
  const inflight = new Map<string, Promise<T>>();

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      if (now() >= entry.expiresAt) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    async run(key, build) {
      const cached = this.get(key);
      if (cached !== null) return { response: cached, fromCache: true };

      const pending = inflight.get(key);
      if (pending) {
        return { response: await pending, fromCache: false };
      }

      const promise = build()
        .then((value) => {
          store.set(key, { expiresAt: now() + ttlMs, value });
          return value;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, promise);
      return { response: await promise, fromCache: false };
    },
    size() {
      return store.size;
    }
  };
}
