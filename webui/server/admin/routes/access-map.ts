/**
 * Lucy v0.25 P1-3 — 访问关系图 Admin 路由（只读）。
 *
 * Authority: `webui/docs/187-access-relation-sankey-spec.md`
 *   §6.1  端点     §6.2  响应结构     §6.3  URL 参数
 * REQ-0154: docs/specs/lucy-20261201-access-map-enter-perf-spec.md v1.0
 *   完成形态 §1 同键缓存＋in-process single-flight、§2 HTTP 层删 pathRefs
 *
 * 一个端点：`GET /api/admin/access-map`。
 *
 * 鉴权沿用现有 admin 路由：`server/index.ts` 的全局 `requireWebuiAuthHook`
 * 已经覆盖 `/api/*`，本路由不另起一套鉴权逻辑。
 *
 * 装配位置（由 W6 主持者接线，`webui/server/index.ts`）：
 *
 *   import { registerAccessMapRoutes } from "./admin/routes/access-map.js";
 *   registerAccessMapRoutes(app);
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  buildAccessMap,
  createAdminAccessMapProvider,
  parseAccessMapQuery,
  type AccessMapProvider,
  type AccessMapResponse
} from "../access-map.js";
import { resolveProjectRoot } from "../../project.js";
import { ACCESS_YAML_REL } from "../permission-display.js";
import { resolveAccessConfigPath } from "../../proxy/identity.js";
import { contentVersionOf, currentPolicyGeneration } from "../snapshot-identity.js";
import {
  accessMapCacheKey,
  createAccessMapCache,
  type AccessMapCache,
  type AccessMapCacheIdentity
} from "../access-map-cache.js";

/** REQ-0154：TTL 上限 60s 冻结进 Spec，不得调大。 */
const ACCESS_MAP_CACHE_TTL_MS = 60_000;

/**
 * 默认授权身份摘要源（轻量）：只读 access.yaml（及 runtime 路径）原文算 sha，
 * 不做 YAML 解析——解析校验是 readAccessSnapshot 的职责，暖路径每次请求都
 * 全量 parse 是白花 CPU（审阅 P1-2B）。内容变 → 摘要变 → 键变。
 */
async function defaultAccessMapIdentitySource(): Promise<AccessMapCacheIdentity> {
  const projectRoot = await resolveProjectRoot();
  const adminPath = path.join(projectRoot, ACCESS_YAML_REL);
  const runtimePath = await resolveAccessConfigPath();
  let configRaw = "";
  try {
    configRaw = await readFile(adminPath, "utf8");
  } catch {
    configRaw = "<unreadable>";
  }
  let runtimeRaw = configRaw;
  if (path.resolve(runtimePath) !== path.resolve(adminPath)) {
    try {
      runtimeRaw = await readFile(runtimePath, "utf8");
    } catch {
      runtimeRaw = "<runtime-unreadable>";
    }
  }
  const generation = currentPolicyGeneration();
  return {
    configVersion: contentVersionOf(`${configRaw}\n\u0000runtime:${runtimeRaw}`),
    policyVersion: generation.policyVersion,
    sourceMapVersion: generation.sourceMapVersion
  };
}

/**
 * 降级态不进缓存（审阅 P1-2A）：审计库瞬断／授权面不可读时 buildAccessMap
 * 返回 unavailable 正常对象而非抛错；若入缓存，恢复后旧故障图会被硬锁满 TTL。
 * 降级响应仍原样返回给调用方（主路径可用性优先），只是下次请求重新构建。
 */
function isAccessMapCacheable(response: Pick<AccessMapResponse, "meta">): boolean {
  return response.meta.grant.state !== "unavailable" && response.meta.access.state !== "unavailable";
}

/**
 * D2 硬冻结：仅在 HTTP 序列化层删除 pathRefs。
 * buildAccessMap 内部返回值（含 governance-snapshot 等消费方）不受影响；
 * 是删字段，不是置空 []。strip 后副本入缓存，同时省 ~20% 堆内存（审阅 P1-1）。
 */
function stripPathRefs(response: AccessMapResponse): Omit<AccessMapResponse, "pathRefs"> {
  const { pathRefs: _pathRefs, ...rest } = response;
  return rest;
}

export type AccessMapRouteOptions = {
  /** 默认进程内共享缓存；测试可注入独立实例。 */
  cache?: AccessMapCache<Omit<AccessMapResponse, "pathRefs">>;
  /** 默认轻量读 access.yaml 原文摘要 + policy 代际；测试注入固定值。 */
  identitySource?: () => Promise<AccessMapCacheIdentity>;
  /** 可注入时钟（测试假时钟）。 */
  now?: () => number;
};

/**
 * 注册访问关系图路由。
 *
 * `provider` 可注入，便于路由层测试用固定依赖断言 400 / 降级行为，
 * 而不依赖真实项目目录。
 */
export function registerAccessMapRoutes(
  app: FastifyInstance,
  provider: AccessMapProvider = createAdminAccessMapProvider(),
  options: AccessMapRouteOptions = {}
): void {
  const cache =
    options.cache ??
    createAccessMapCache<Omit<AccessMapResponse, "pathRefs">>({
      ttlMs: ACCESS_MAP_CACHE_TTL_MS,
      now: options.now,
      cacheable: isAccessMapCacheable
    });
  const identitySource = options.identitySource ?? defaultAccessMapIdentitySource;

  app.get("/api/admin/access-map", async (request, reply) => {
    // Spec 20261105 D12：用原始查询串保留 trust 键存在性与全部重复值；
    // 禁止用 Fastify 折叠后的 request.query 判断「键是否出现」。
    const qIndex = request.url.indexOf("?");
    const search = qIndex >= 0 ? request.url.slice(qIndex + 1) : "";
    const parsed = parseAccessMapQuery(new URLSearchParams(search));
    if (!parsed.ok) {
      // 非法参数值 → 400，且**不**静默纠正成默认值：被悄悄改写的分享链接
      // 会让用户以为「这个 Agent 没有授权路径」，而真相只是拼错了一个参数。
      return reply.status(400).send({
        ok: false,
        error: { code: parsed.error.code, message: parsed.error.message },
        data: { param: parsed.error.param }
      });
    }

    try {
      // 每次请求重算身份摘要：授权代际变化 → 新键 → 重建（SC-04/SC-07 逃生）。
      const key = accessMapCacheKey(parsed.query, await identitySource());
      // single-flight：同键并发共用同一次 buildAccessMap（in-process）。
      const { response, fromCache, coalesced, buildDurationMs } = await cache.run(key, async () =>
        stripPathRefs(await buildAccessMap(provider, parsed.query))
      );
      // AME-03 运行期证据（审阅 P2-1）：命中与构建耗时可打假。
      request.log.info({ fromCache, coalesced, buildDurationMs }, "access_map_served");
      return reply.send({ ok: true, data: response });
    } catch (error) {
      // 守恒自检失败等实现缺陷：明确报错，不返回空图冒充正常结果。
      const message = error instanceof Error ? error.message : String(error);
      return reply.status(500).send({
        ok: false,
        error: { code: "ACCESS_MAP_BUILD_FAILED", message: `访问关系图构建失败：${message}` }
      });
    }
  });
}
