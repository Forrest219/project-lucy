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
import { ACCESS_YAML_REL, unavailableWALAccessSnapshot, type AccessSnapshot } from "../permission-display.js";
import { resolveAccessConfigPath } from "../../proxy/identity.js";
import { contentVersionOf, currentPolicyGeneration } from "../snapshot-identity.js";
import {
  accessMapCacheKey,
  createAccessMapCache,
  type AccessMapCache,
  type AccessMapCacheIdentity
} from "../access-map-cache.js";
import { WorkloadCapacityBusyError } from "../../runtime/heavy-work-capacity.js";
import {
  AccessMapReadOverloadedError,
  AccessMapReadTimeoutError
} from "../access-map-read-worker-client.js";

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
  /**
   * REQ-0171/0172 WAL 剖面：按请求的已验证快照查阅，由应用接线方从**同一个**
   * `AccessDataPlaneReader` 供货。设置后每次请求只读**一份**快照——同一对象同时
   * 决定缓存键身份与构图授权面（不存在第二份快照）；positional `provider` 与
   * `identitySource` 不再生效。查阅失败（返回 `null`）安全降级：授权面不可用、
   * 响应不进缓存，绝不回落 legacy `access.yaml` 探测。
   */
  snapshotSource?: () => Promise<AccessSnapshot | null>;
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
      if (options.snapshotSource) {
        // 一份请求一份快照：捕获 policy 代际＋同一快照算身份；内容变 → 键变 → 重建，
        // legacy／新旧任一身份都不会跨视图复用缓存键。
        const generation = currentPolicyGeneration();
        // 查阅抛错视同权威不可用（与 YAML 不可读的既有降级语义对齐），不再 500。
        const snapshot = (await options.snapshotSource().catch(() => null)) ?? unavailableWALAccessSnapshot();
        const key = accessMapCacheKey(parsed.query, {
          configVersion: contentVersionOf(snapshot.raw),
          policyVersion: generation.policyVersion,
          sourceMapVersion: generation.sourceMapVersion
        });
        const requestProvider = createAdminAccessMapProvider({ snapshot });
        const { response, fromCache, coalesced, buildDurationMs } = await cache.run(key, async () =>
          stripPathRefs(await buildAccessMap(requestProvider, parsed.query, { signal: request.signal }))
        );
        request.log.info({ fromCache, coalesced, buildDurationMs }, "access_map_served");
        return reply.send({ ok: true, data: response });
      }

      // 每次请求重算身份摘要：授权代际变化 → 新键 → 重建（SC-04/SC-07 逃生）。
      const key = accessMapCacheKey(parsed.query, await identitySource());
      // single-flight：同键并发共用同一次 buildAccessMap（in-process）。
      const { response, fromCache, coalesced, buildDurationMs } = await cache.run(key, async () =>
        stripPathRefs(await buildAccessMap(provider, parsed.query, { signal: request.signal }))
      );
      // AME-03 运行期证据（审阅 P2-1）：命中与构建耗时可打假。
      request.log.info({ fromCache, coalesced, buildDurationMs }, "access_map_served");
      return reply.send({ ok: true, data: response });
    } catch (error) {
      // REQ-0314 SC-08 / P1-62：并发许可耗尽与只读 Worker 超时/过载走明确的 503 信封。
      if (error instanceof WorkloadCapacityBusyError) {
        reply.header("Retry-After", "3");
        return reply.status(503).send({
          ok: false,
          error: {
            code: "AUDIT_QUERY_BUSY",
            message: "访问关系图计算任务较多，请稍后重试。",
            detail: { retryAfterSeconds: 3 }
          }
        });
      }
      if (error instanceof AccessMapReadTimeoutError) {
        reply.header("Retry-After", "3");
        return reply.status(503).send({
          ok: false,
          error: {
            code: "ACCESS_MAP_READ_TIMEOUT",
            message: "访问关系图计算超时，请缩小时间窗后重试。",
            detail: { retryAfterSeconds: 3 }
          }
        });
      }
      if (error instanceof AccessMapReadOverloadedError) {
        reply.header("Retry-After", "3");
        return reply.status(503).send({
          ok: false,
          error: {
            code: "ACCESS_MAP_READ_OVERLOADED",
            message: "访问关系图计算资源不足，请稍后重试。",
            detail: { retryAfterSeconds: 3 }
          }
        });
      }
      if ((error as { code?: string })?.code === "HEAVY_WORK_ABORTED" || request.signal?.aborted) {
        return reply.status(499).send({
          ok: false,
          error: { code: "HEAVY_WORK_ABORTED", message: "请求已取消，请重试。" }
        });
      }
      // 守恒自检失败等实现缺陷：明确报错，不返回空图冒充正常结果。
      const message = error instanceof Error ? error.message : String(error);
      return reply.status(500).send({
        ok: false,
        error: { code: "ACCESS_MAP_BUILD_FAILED", message: `访问关系图构建失败：${message}` }
      });
    }
  });
}
