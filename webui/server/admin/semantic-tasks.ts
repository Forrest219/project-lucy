/**
 * REQ-030-114 — 任务绑定治理入口（Lane B 地基切片）。
 *
 * 存储于 content root 的 `semantic-tasks/<conn>/<source>.tasks.json`（与
 * wiki/skills 同级，非 tracked 仓库文件）。发布／撤回即版本代次变更：
 * 同 source 内 id 唯一，重复发布自增 version；撤回移除条目（旧版本标识
 * 随之失效，由 proxy 的 resolveContextTask 按当前代次判定）。
 *
 * 对象引用的可见性与正文权限在 proxy 消费侧逐对象复核（本入口只校验
 * 形状与治理会话），符合 Spec §任务发现与选择「发布时检查治理权限、
 * 引用可见性、对象类型、唯一性与有效范围，整批失败保留旧版本」。
 *
 * Routes (registered from `webui/server/index.ts`):
 *   GET    /api/admin/semantic-tasks/:conn/:source        列表（治理视图，含 objects）
 *   POST   /api/admin/semantic-tasks/:conn/:source        发布（校验失败整批拒绝，保留旧版本）
 *   DELETE /api/admin/semantic-tasks/:conn/:source/:taskId 撤回
 */
import type { FastifyInstance } from "fastify";
import { resolveProjectRoot } from "../project.js";
import { resolveContentPaths } from "../paths.js";
import {
  loadTasks,
  saveTasks,
  validateTaskInput,
  upsertTask,
  withdrawTask
} from "../proxy/context-delivery.js";

export function registerSemanticTaskRoutes(app: FastifyInstance): void {
  app.get<{ Params: { conn: string; source: string } }>(
    "/api/admin/semantic-tasks/:conn/:source",
    async (request, reply) => {
      const contentPaths = await resolveContentPaths(await resolveProjectRoot());
      const tasks = await loadTasks(contentPaths.configDir, request.params.conn, request.params.source);
      return { ok: true, data: { connectionId: request.params.conn, sourceName: request.params.source, tasks } };
    }
  );

  app.post<{ Params: { conn: string; source: string } }>(
    "/api/admin/semantic-tasks/:conn/:source",
    async (request, reply) => {
      const contentPaths = await resolveContentPaths(await resolveProjectRoot());
      const root = contentPaths.configDir;
      const existing = await loadTasks(root, request.params.conn, request.params.source);
      const validated = validateTaskInput(request.body);
      if (!validated.ok) {
        return reply.status(400).send({
          ok: false,
          error: { code: "INVALID_TASK", message: validated.errors.join("；"), errors: validated.errors }
        });
      }
      const duplicate = existing.find((task) => task.id === validated.task.id);
      if (duplicate && duplicate.version === validated.task.version) {
        // 同版本重复发布拒绝（冲突不任选）；换版本视为修订。
        if (request.body && typeof request.body === "object" && (request.body as Record<string, unknown>).force !== true) {
          return reply.status(409).send({
            ok: false,
            error: { code: "TASK_ID_CONFLICT", message: `任务标识 ${validated.task.id} 已存在（版本 ${duplicate.version}）；修订请携带更高 version 或 force:true` }
          });
        }
      }
      const tasks = upsertTask(await existing, validated.task);
      await saveTasks(root, request.params.conn, request.params.source, tasks);
      const saved = tasks.find((task) => task.id === validated.task.id) ?? null;
      return { ok: true, data: { task: saved, version: saved?.version ?? null } };
    }
  );

  app.delete<{ Params: { conn: string; source: string; taskId: string } }>(
    "/api/admin/semantic-tasks/:conn/:source/:taskId",
    async (request, reply) => {
      const contentPaths = await resolveContentPaths(await resolveProjectRoot());
      const root = contentPaths.configDir;
      const existing = await loadTasks(root, request.params.conn, request.params.source);
      const { tasks, removed } = withdrawTask(await existing, request.params.taskId);
      if (!removed) {
        return reply.status(404).send({
          ok: false,
          error: { code: "TASK_NOT_FOUND", message: `任务标识 ${request.params.taskId} 不存在（可能已撤回）` }
        });
      }
      await saveTasks(root, request.params.conn, request.params.source, tasks);
      return { ok: true, data: { withdrawn: removed.id, version: removed.version } };
    }
  );
}
