/**
 * REQ-0154 访问关系图进入性能 — 进程内同键 TTL 缓存 + single-flight。
 *
 * Authority: docs/specs/lucy-20261201-access-map-enter-perf-spec.md v1.0 完成形态 §1/§2
 *
 * 边界约定：
 *  - 本模块只做 **in-process**（单 Node 进程内）缓存与单飞；多副本部署下
 *    跨进程同键并发不在本条承诺范围（Spec T1 限定）。
 *  - 缓存值由调用方决定形态（路由层在入缓存前已 strip pathRefs 以省堆内存；
 *    buildAccessMap 领域返回本身不变，D2 硬冻结不受影响）。
 *  - 缓存键由调用方组装：规范化 query 全字段 + 授权身份摘要 + 窗界。
 *  - 容量有界（maxEntries，超限淘汰最旧写入键）＋写入前清扫过期条目，
 *    防止键空间随筛选／代际增长造成无界堆内存（审阅 P1-1）。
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
  /** 本次取值的构建耗时（缓存命中为 0）；诊断／AME-03 探针用。 */
  buildDurationMs: number;
  /** true = 等待同键他人构建（single-flight 合流）；false = 自己构建或缓存命中。AME-03 数 built＝非 coalesced 条数。 */
  coalesced: boolean;
};

export type AccessMapCache<T> = {
  get(key: string): T | null;
  run(key: string, build: () => Promise<T>): Promise<AccessMapCacheRunResult<T>>;
  /** 仅测试／诊断用：当前进程内 fresh 条目数。 */
  size(): number;
};

export type AccessMapCacheOptions<T> = {
  /** TTL 上限 60_000ms（Spec 冻结）；不得调大冒充更长缓存为合规。 */
  ttlMs?: number;
  /** 可注入时钟（假时钟测 TTL 用）。 */
  now?: () => number;
  /** 容量上限；超限淘汰最旧写入键。默认 32。 */
  maxEntries?: number;
  /** 返回 false 的构建结果不进缓存（如降级态，审阅 P1-2A）。 */
  cacheable?: (value: T) => boolean;
};

const DEFAULT_MAX_ENTRIES = 32;

function assertCacheOptions(ttlMs: number, maxEntries: number): void {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("access_map_cache_ttl_invalid");
  }
  if (ttlMs > 60_000) {
    throw new Error("access_map_cache_ttl_exceeds_spec_cap:60s");
  }
  if (!Number.isFinite(maxEntries) || maxEntries <= 0) {
    throw new Error("access_map_cache_max_entries_invalid");
  }
}

/**
 * 创建进程内同键缓存与 single-flight。
 *
 * 失败语义：构建抛错时条目与 inflight 都被丢弃——失败结果永不缓存，
 * 下一次请求重新构建；并发等待者一起收到同一个失败。
 * `cacheable` 为 false 的结果同样不缓存（瞬时降级不被硬锁满 TTL）。
 */
export function createAccessMapCache<T>(options: AccessMapCacheOptions<T> = {}): AccessMapCache<T> {
  const ttlMs = options.ttlMs ?? 60_000;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  assertCacheOptions(ttlMs, maxEntries);
  const now = options.now ?? Date.now;
  const cacheable = options.cacheable;
  const store = new Map<string, CacheEntry<T>>();
  const inflight = new Map<string, Promise<T>>();

  const sweepExpired = (): void => {
    const ts = now();
    for (const [key, entry] of store) {
      if (ts >= entry.expiresAt) store.delete(key);
    }
  };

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
      if (cached !== null) {
        return { response: cached, fromCache: true, buildDurationMs: 0, coalesced: false };
      }

      const pending = inflight.get(key);
      if (pending) {
        return { response: await pending, fromCache: false, buildDurationMs: 0, coalesced: true };
      }

      const startedAt = now();
      const promise = build()
        .then((value) => {
          if (!cacheable || cacheable(value)) {
            sweepExpired();
            store.set(key, { expiresAt: now() + ttlMs, value });
            while (store.size > maxEntries) {
              // Map 迭代序即写入序：首键是最旧写入，淘汰它。
              const oldest = store.keys().next().value;
              if (oldest === undefined) break;
              store.delete(oldest);
            }
          }
          return value;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, promise);
      const response = await promise;
      return { response, fromCache: false, buildDurationMs: now() - startedAt, coalesced: false };
    },
    size() {
      return store.size;
    }
  };
}
