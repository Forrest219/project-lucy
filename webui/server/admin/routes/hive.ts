/**
 * Lucy v0.25 P1-4 — Hive 连接管理接口（编译侧配置面）。
 *
 * Authority: docs/specs/lucy-20261025-v0p25-hive-direct-connection-spec.md §3.2
 * Plan:      docs/plans/2026-10-25-lucy-v0.25-p1-implementation-plan.md §7.2（H1、H2）
 *
 * Endpoints (mounted by the host session in `webui/server/index.ts`):
 *
 *   GET    /api/admin/hive/connections       统一连接视图（KTX + Hive）
 *   POST   /api/admin/hive/connections       新建或整体替换一个 Hive 连接
 *   DELETE /api/admin/hive/connections/:id   删除一个 Hive 连接
 *
 * 连接探测经受管 HS2 Worker 执行。临时认证信息只用于本次请求。
 *
 * 三条硬约束：
 *
 * 1. **凭据只写引用。** 请求体里的明文秘密在进入配置模型之前就被拒绝，
 *    不会落盘、不会进审计 diff、不会进备份包。
 * 2. **连接 ID 全局唯一。** 读视图在 KTX 与 Hive 的 ID 冲突时返回 409，
 *    不返回一份"谁覆盖了谁"的视图。
 * 3. **写入走既有单实例串行化。** 创建、编辑、删除都经过
 *    `mutateHiveConnections`（`withKtxYamlWriteLock` + generation 失效），
 *    不新开写入口。读基线、合并、写都在同一把锁内完成，
 *    并发 upsert 不会互相丢更新。
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { stringify } from "yaml";
import { getManagedHs2Worker, type ManagedHs2Worker } from "../../hive/hs2-worker.js";
import {
  HIVE_CONNECTIONS_REL_PATH,
  mergeUnifiedConnections,
  mutateHiveConnections,
  parseHiveConnectionsYaml,
  readHiveConnections,
  serializeHiveConnections,
  type HiveConnection,
  type HiveMutationFailureCode
} from "../../hive/config.js";
import { readConnections, resolveProjectRoot } from "../../project.js";
import { hivePublication } from "../../hive/publication.js";
import type { WalOpsDependencyRuntime } from "../../runtime/wal-ops-dependency-runtime.js";
import { syncHiveMetadata } from "../../hive/metadata-sync.js";
import { previewDiff } from "../../diff.js";
import { safeOverwriteSecretPassword, safeReadSecretPasswordBytesIfExists, safeRemoveSecretPasswordIfExists } from "../../fs-safe.js";
import { hivePasswordPath, hivePasswordReference, hiveWorkerConnection } from "../../hive/connection-runtime.js";
import { trustedActorFromRequest } from "../../security/request-actor.js";
import {
  beginConfigAuditIntent,
  completeConfigAuditTerminal,
  type AuditIntent
} from "../config-audit-write.js";

function errorBody(code: string, message: string, detail?: unknown) {
  return { ok: false as const, error: { code, message, ...(detail === undefined ? {} : { detail }) } };
}

/**
 * Map a mutation failure onto the HTTP contract.
 *
 * The codes are the ones the config layer reports; the response body keeps the
 * upper-case spelling the admin API already used.
 */
const MUTATION_FAILURE_STATUS: Record<HiveMutationFailureCode, number> = {
  hive_config_unreadable: 500,
  hive_connection_id_conflict: 409,
  hive_connection_not_found: 404
};

/**
 * Parse one connection from an untrusted request body.
 *
 * The body uses the same field names as the configuration file. It is
 * round-tripped through the FILE parser, which is the single validation
 * authority for the connection shape — so an inline secret, an unknown field
 * or an out-of-range port is rejected exactly as it would be on disk, and the
 * request can never introduce a shape the file parser would not accept.
 */
function parseConnectionInput(raw: unknown): { ok: true; connection: HiveConnection } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "connection must be an object" };
  }
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!id) {
    return { ok: false, reason: "id is required" };
  }
  const { id: _ignored, ...rest } = record;
  const yamlText = stringify({ version: 1, connections: { [id]: { port: 10000, ...rest } } });
  const parsed = parseHiveConnectionsYaml(yamlText);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.detail };
  }
  const connection = parsed.value.connections[0];
  if (!connection) {
    return { ok: false, reason: "connection is invalid" };
  }
  return { ok: true, connection };
}

class HiveManagedProbeError extends Error {
  constructor(readonly category: string) { super("Hive 连接测试失败"); }
}

const PROBE_FAILURES: Record<string, { status: number; code: string; message: string }> = {
  invalid: { status: 400, code: "HIVE_CONNECTION_INVALID", message: "Hive 连接参数或凭据不符合要求" },
  auth: { status: 422, code: "HIVE_PROBE_AUTH_FAILED", message: "Hive 连接认证失败" },
  network: { status: 422, code: "HIVE_PROBE_NETWORK_FAILED", message: "无法连接到 Hive 服务端，请检查主机与端口" },
  timeout: {
    status: 422,
    code: "HIVE_PROBE_TIMEOUT",
    message: "Hive 连接测试超时：可能是认证方式或传输与 HS2 配置不匹配（NONE／NOSASL／LDAP），也可能是网络不可达"
  }
};

function sendProbeFailure(reply: FastifyReply, category: string) {
  const failure = PROBE_FAILURES[category] ?? { status: 422, code: "HIVE_PROBE_FAILED", message: "Hive 连接测试失败" };
  return reply.status(failure.status).send(errorBody(failure.code, failure.message, { category }));
}

function withConnection(current: HiveConnection[], connection: HiveConnection): HiveConnection[] {
  return [...current.filter((entry) => entry.id !== connection.id), connection]
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Register the Hive connection Admin routes.
 *
 * Wiring (owned by the host session, `webui/server/index.ts`):
 *
 *   import { registerHiveConnectionRoutes } from "./admin/routes/hive.js";
 *   registerHiveConnectionRoutes(app);
 */
export function registerHiveConnectionRoutes(
  app: FastifyInstance,
  worker: Pick<ManagedHs2Worker, "probe"> & Partial<Pick<ManagedHs2Worker, "listTablesAndColumnsViaThrift" | "describeFormatted">> = getManagedHs2Worker(),
  authority?: WalOpsDependencyRuntime
): void {
  app.post<{ Body: { connection?: unknown; credential?: unknown } }>(
    "/api/admin/hive/connections/probe",
    async (request, reply) => {
      const parsed = parseConnectionInput(request.body?.connection);
      if (!parsed.ok || parsed.connection.id.length < 2) {
        return reply.status(400).send(errorBody("HIVE_CONNECTION_INVALID", "Hive 连接参数不符合要求"));
      }
      const credential = request.body?.credential;
      if (credential !== undefined && (typeof credential !== "string" || credential.length === 0)) {
        return sendProbeFailure(reply, "invalid");
      }
      if (parsed.connection.auth.kind === "ldap" && credential === undefined) {
        return sendProbeFailure(reply, "invalid");
      }
      const runtime = await hiveWorkerConnection(await resolveProjectRoot(), parsed.connection, credential);
      if (!runtime) return sendProbeFailure(reply, "invalid");
      const result = await worker.probe(runtime);
      if (!result.ok) return sendProbeFailure(reply, result.category);
      return { ok: true, data: { serverVersion: result.serverVersion } };
    }
  );

  app.post<{ Params: { id: string } }>("/api/admin/hive/connections/:id/test", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const current = await readHiveConnections(projectRoot);
    if (!current.ok) return reply.status(500).send(errorBody("HIVE_CONFIG_UNREADABLE", "无法读取 Hive 连接配置"));
    const connection = current.value.connections.find(({ id }) => id === request.params.id);
    if (!connection) return reply.status(404).send(errorBody("HIVE_CONNECTION_NOT_FOUND", "Hive 连接不存在"));
    const runtime = await hiveWorkerConnection(projectRoot, connection);
    if (!runtime) return sendProbeFailure(reply, "invalid");
    const result = await worker.probe(runtime);
    if (!result.ok) return sendProbeFailure(reply, result.category);
    return { ok: true, data: { serverVersion: result.serverVersion } };
  });

  app.post<{ Params: { id: string }; Body: { database?: string } }>(
    "/api/admin/hive/connections/:id/sync-metadata",
    async (request, reply) => {
      const projectRoot = await resolveProjectRoot();
      const current = await readHiveConnections(projectRoot);
      if (!current.ok) return reply.status(500).send(errorBody("HIVE_CONFIG_UNREADABLE", "无法读取 Hive 连接配置"));
      const connection = current.value.connections.find(({ id }) => id === request.params.id);
      if (!connection) return reply.status(404).send(errorBody("HIVE_CONNECTION_NOT_FOUND", "Hive 连接不存在"));
      const result = await syncHiveMetadata({
        projectRoot,
        connection,
        database: request.body?.database ?? connection.defaultDatabase ?? "",
        publish: hivePublication(authority, trustedActorFromRequest(request).actorId),
        worker: {
          listTablesAndColumnsViaThrift: worker.listTablesAndColumnsViaThrift ?? getManagedHs2Worker().listTablesAndColumnsViaThrift,
          describeFormatted: worker.describeFormatted ?? getManagedHs2Worker().describeFormatted
        }
      });
      if (!result.ok) return reply.status(422).send(errorBody(result.reason, "Hive 元数据同步失败"));
      return { ok: true, data: { tables: result.tables } };
    }
  );

  // GET /api/admin/hive/connections — the unified connection view.
  app.get("/api/admin/hive/connections", async (_request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const hive = await readHiveConnections(projectRoot);
    if (!hive.ok) {
      return reply
        .status(500)
        .send(errorBody("HIVE_CONFIG_UNREADABLE", "The Hive connection configuration could not be read", hive.detail));
    }
    const ktx = await readConnections(projectRoot);
    const merged = mergeUnifiedConnections(ktx, hive.value.connections);
    if (!merged.ok) {
      // Fail closed: a conflicting connection id must not be resolved by
      // hiding one side.
      return reply.status(409).send(
        errorBody("HIVE_CONNECTION_ID_CONFLICT", merged.detail, {
          connectionId: merged.conflictingId,
          origins: merged.origins
        })
      );
    }
    return {
      ok: true,
      data: {
        hive: hive.value.connections,
        unified: merged.connections
      }
    };
  });

  // POST /api/admin/hive/connections — create or replace one connection.
  app.post<{ Body: { connection?: unknown; dryRun?: boolean; credential?: unknown } }>(
    "/api/admin/hive/connections",
    async (request, reply) => {
      const parsed = parseConnectionInput(request.body?.connection);
      if (!parsed.ok) {
        return reply.status(400).send(errorBody("BAD_REQUEST", parsed.reason));
      }
      const connection = parsed.connection;

      const managed = request.body?.dryRun === false;
      const credential = request.body?.credential;
      if ((managed && connection.id.length < 2)
        || (credential !== undefined && (!managed || typeof credential !== "string" || credential.length === 0))) {
        return sendProbeFailure(reply, "invalid");
      }
      const projectRoot = await resolveProjectRoot();
      if (request.body?.dryRun === true) {
        const current = await readHiveConnections(projectRoot);
        if (!current.ok) {
          return reply.status(500).send(errorBody("HIVE_CONFIG_UNREADABLE", "无法读取 Hive 连接配置"));
        }
        const ktx = await readConnections(projectRoot);
        if (ktx.some((entry) => entry.id === connection.id)) {
          return reply.status(409).send(errorBody("HIVE_CONNECTION_ID_CONFLICT", "连接 ID 已存在"));
        }
        const baseline = serializeHiveConnections(current.value.connections);
        const proposed = serializeHiveConnections(withConnection(current.value.connections, connection));
        return {
          ok: true,
          data: { dryRun: true, diff: previewDiff(baseline, proposed, HIVE_CONNECTIONS_REL_PATH) }
        };
      }
      const actor = trustedActorFromRequest(request);

      let rollbackSecret: (() => Promise<unknown>) | undefined;
      try {
        // The baseline read, the merge and the write happen inside ONE
        // critical section: a concurrent upsert can no longer merge against a
        // stale baseline and drop the other writer's connection.
        const outcome = await mutateHiveConnections<{ connection: HiveConnection }>(
          projectRoot,
          async (current) => {
            // A connection id may not collide with a KTX connection id.
            const ktx = await readConnections(projectRoot);
            if (ktx.some((entry) => entry.id === connection.id)) {
              return {
                ok: false,
                code: "hive_connection_id_conflict",
                message: `Connection id '${connection.id}' already exists in the KTX configuration`
              };
            }

            const previous = current.find(({ id }) => id === connection.id);
            if (managed && previous) connection.enabledTables = previous.enabledTables;
            if (managed) {
              const runtime = await hiveWorkerConnection(projectRoot, connection, credential);
              if (!runtime) throw new HiveManagedProbeError("invalid");
              const probe = await worker.probe(runtime);
              if (!probe.ok) throw new HiveManagedProbeError(probe.category);
            }
            const next = withConnection(current, connection);

            return { ok: true, value: { connection }, connections: next };
          },
          ({ current, next }) => {
            const auditIntent: AuditIntent = {
              enabled: true,
              changeType: "hive_connection_upsert",
              assetKind: "governance",
              operation: "upsert",
              targetId: connection.id,
              actor: actor.actorId,
              actorType: actor.actorType,
              actorIp: actor.actorIp ?? undefined,
              source: "admin_api",
              oldSummary: current.find((entry) => entry.id === connection.id),
              newSummary: connection
            };
            return {
              beginIntent: async () =>
                (
                  await beginConfigAuditIntent(projectRoot, HIVE_CONNECTIONS_REL_PATH, auditIntent, {
                    newText: serializeHiveConnections(next)
                  })
                ).intentId,
              publish: hivePublication(authority, actor.actorId),
              connectionId: connection.id,
              beforeWrite: async () => {
                if (!managed) return;
                const old = current.find(({ id }) => id === connection.id);
                const removing = old?.auth.kind === "ldap" && old.auth.passwordRef === hivePasswordReference(connection.id)
                  && connection.auth.kind !== "ldap";
                if (typeof credential !== "string" && !removing) return;
                const path = hivePasswordPath(connection.id);
                const previous = await safeReadSecretPasswordBytesIfExists(projectRoot, path);
                rollbackSecret = () => previous === null
                  ? safeRemoveSecretPasswordIfExists(projectRoot, path)
                  : safeOverwriteSecretPassword(projectRoot, path, previous.toString("utf8"));
                if (typeof credential === "string") await safeOverwriteSecretPassword(projectRoot, path, credential);
                else await safeRemoveSecretPasswordIfExists(projectRoot, path);
              },
              completeIntent: async (intentId) => {
                await completeConfigAuditTerminal(intentId, { writeStatus: "committed" });
              },
              failIntent: async (intentId, reason) => {
                await rollbackSecret?.();
                await completeConfigAuditTerminal(intentId, {
                  writeStatus: "failed",
                  errorReason: reason
                });
              }
            };
          }
        );

        if (!outcome.ok) {
          return reply
            .status(MUTATION_FAILURE_STATUS[outcome.code])
            .send(
              errorBody(
                outcome.code.toUpperCase(),
                outcome.message,
                outcome.detail
              )
            );
        }
        return { ok: true, data: { connection: outcome.value.connection, auditId: outcome.auditId } };
      } catch (error) {
        if (error instanceof HiveManagedProbeError) return sendProbeFailure(reply, error.category);
        if ((error as {statusCode?: number}).statusCode === 503) throw error;
        return reply.status(500).send(
          errorBody(
            "HIVE_CONFIG_WRITE_FAILED",
            "The Hive connection configuration could not be written",
            error instanceof Error ? error.message : String(error)
          )
        );
      }
    }
  );

  // DELETE /api/admin/hive/connections/:id — delete one connection.
  app.delete<{ Params: { id: string } }>(
    "/api/admin/hive/connections/:id",
    async (request, reply) => {
      const id = request.params?.id ?? "";
      if (!id) {
        return reply.status(400).send(errorBody("BAD_REQUEST", "id is required"));
      }
      const projectRoot = await resolveProjectRoot();
      const actor = trustedActorFromRequest(request);

      let rollbackSecret: (() => Promise<unknown>) | undefined;
      try {
        const outcome = await mutateHiveConnections<{ connectionId: string }>(
          projectRoot,
          async (current) => {
            const target = current.find((entry) => entry.id === id);
            if (!target) {
              return {
                ok: false,
                code: "hive_connection_not_found",
                message: `Connection '${id}' does not exist`
              };
            }
            const next = current.filter((entry) => entry.id !== id);
            return { ok: true, value: { connectionId: id }, connections: next };
          },
          ({ current }) => {
            const auditIntent: AuditIntent = {
              enabled: true,
              changeType: "hive_connection_delete",
              assetKind: "governance",
              operation: "delete",
              targetId: id,
              actor: actor.actorId,
              actorType: actor.actorType,
              actorIp: actor.actorIp ?? undefined,
              source: "admin_api",
              oldSummary: current.find((entry) => entry.id === id),
              newSummary: null
            };
            return {
              beginIntent: async () =>
                (
                  await beginConfigAuditIntent(projectRoot, HIVE_CONNECTIONS_REL_PATH, auditIntent, {
                    newText: serializeHiveConnections(current.filter((entry) => entry.id !== id))
                  })
                ).intentId,
              publish: hivePublication(authority, actor.actorId),
              connectionId: id,
              beforeWrite: async () => {
                const target = current.find((entry) => entry.id === id);
                if (target?.auth.kind !== "ldap" || target.auth.passwordRef !== hivePasswordReference(id)) return;
                const path = hivePasswordPath(id);
                const previous = await safeReadSecretPasswordBytesIfExists(projectRoot, path);
                if (previous === null) return;
                rollbackSecret = () => safeOverwriteSecretPassword(projectRoot, path, previous.toString("utf8"));
                await safeRemoveSecretPasswordIfExists(projectRoot, path);
              },
              completeIntent: async (intentId) => {
                await completeConfigAuditTerminal(intentId, { writeStatus: "committed" });
              },
              failIntent: async (intentId, reason) => {
                await rollbackSecret?.();
                await completeConfigAuditTerminal(intentId, {
                  writeStatus: "failed",
                  errorReason: reason
                });
              }
            };
          }
        );

        if (!outcome.ok) {
          return reply
            .status(MUTATION_FAILURE_STATUS[outcome.code])
            .send(
              errorBody(
                outcome.code.toUpperCase(),
                outcome.message,
                outcome.detail
              )
            );
        }
        return { ok: true, data: { connectionId: outcome.value.connectionId, auditId: outcome.auditId } };
      } catch (error) {
        if ((error as {statusCode?: number}).statusCode === 503) throw error;
        return reply.status(500).send(
          errorBody(
            "HIVE_CONFIG_WRITE_FAILED",
            "The Hive connection configuration could not be written",
            error instanceof Error ? error.message : String(error)
          )
        );
      }
    }
  );
}
