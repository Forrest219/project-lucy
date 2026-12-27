/**
 * REQ-030-114 — 查询结果附带治理口径与业务规程（Lane B 地基切片）。
 *
 * 本文件持有**纯逻辑**：任务注册存储（content root 下的
 * `semantic-tasks/<conn>/<source>.tasks.json`）、`contextTask` 解析、目录块与
 * 正文块的形状与预算边界（Spec「附带预算与测量边界」v1.0 定稿表：
 * B=8192 字节、N=2 份、D=500ms）。
 *
 * 范围边界（本切片）：
 * - 不做代理响应注入（下一片在 `mcp-proxy.ts` 的响应组装点接线）；
 * - 不做对象正文读取与 ACL 复核（调用方负责逐对象验权后传入 `items`）；
 * - 不含 D 计时（调用方以单调时钟自行圈定 t0→就绪窗口）。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";

/** Spec「附带预算与测量边界」v1.0 单一参数表（定稿值）。 */
export const CONTEXT_DELIVERY_BUDGETS = {
  /** B：原响应序列化后，因追加内容增加的 UTF-8 字节数；等于 B 可交付。 */
  B_BYTES: 8192,
  /** N：单次工具响应内去重后的完整正文数（按对象和版本计）。 */
  N_ITEMS: 2,
  /** D：主结果就绪到新增内容可交给发送层的单调时限（毫秒）。 */
  D_MS: 500
} as const;

export type ContextTaskObjectKind = "wiki" | "skill" | "semantic";

export interface ContextTaskObject {
  kind: ContextTaskObjectKind;
  /** 对象键：wiki 页键／skill 域内名／语义度量规范键。 */
  ref: string;
}

export interface ContextTask {
  id: string;
  label: string;
  scope: string;
  purpose: string;
  /** 发布代次：同 source 内自增；撤回再发布产生新版本。 */
  version: number;
  objects: ContextTaskObject[];
  createdAt: string;
  updatedAt: string;
}

export interface TaskStoreFile {
  version: 1;
  tasks: ContextTask[];
}

export interface ContextTaskObjectBody {
  ref: string;
  kind: ContextTaskObjectKind;
  /** 对象版本指纹（由调用方在 ACL 复核后给出；缺失记 BLOCKED，不伪造）。 */
  version: string | null;
  /** 正文原文（UTF-8 字节按原始内容计）。 */
  body: string;
}

const TASK_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export function taskFilePath(contentRoot: string, connectionId: string, sourceName: string): string {
  return path.join(contentRoot, "semantic-tasks", connectionId, `${sourceName}.tasks.json`);
}

/** 语义度量描述：读 `<contentRoot>/semantic-layer/<conn>/<source>.yaml` 中该度量的 description。 */
export async function readSemanticMeasureDescription(
  contentRoot: string,
  connectionId: string,
  sourceName: string,
  ref: string
): Promise<string | null> {
  try {
    const measureName = ref.startsWith(`${sourceName}.`) ? ref.slice(sourceName.length + 1) : ref;
    const raw = await readFile(path.join(contentRoot, "semantic-layer", connectionId, `${sourceName}.yaml`), "utf8");
    const doc = parseDocument(raw);
    const measures = doc.toJS()?.measures as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(measures)) return null;
    const measure = measures.find((m) => m && m.name === measureName);
    const description = measure && typeof measure.description === "string" ? measure.description : null;
    return description && description.trim() ? description : null;
  } catch {
    return null;
  }
}

export async function loadTasks(contentRoot: string, connectionId: string, sourceName: string): Promise<ContextTask[]> {
  const file = taskFilePath(contentRoot, connectionId, sourceName);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  const parsed = JSON.parse(raw) as TaskStoreFile;
  return Array.isArray(parsed?.tasks) ? parsed.tasks : [];
}

export async function saveTasks(
  contentRoot: string,
  connectionId: string,
  sourceName: string,
  tasks: ContextTask[]
): Promise<void> {
  const file = taskFilePath(contentRoot, connectionId, sourceName);
  await mkdir(path.dirname(file), { recursive: true });
  const payload: TaskStoreFile = { version: 1, tasks };
  await writeFile(file, JSON.stringify(payload, null, 2) + String.fromCharCode(10));
}

export interface TaskInputResult {
  ok: boolean;
  errors: string[];
  task: Omit<ContextTask, "version" | "createdAt" | "updatedAt"> & { version?: number };
}

/** 发布前校验（治理方入口）：对象类型、引用可见性由调用方另行复核。 */
export function validateTaskInput(body: unknown): TaskInputResult {
  const errors: string[] = [];
  const record = (body ?? {}) as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!TASK_ID_RE.test(id)) errors.push("id 必须为 1–64 位字母数字/连字符/下划线");
  const label = typeof record.label === "string" ? record.label.trim() : "";
  if (!label) errors.push("label（业务名称）必填");
  const scope = typeof record.scope === "string" ? record.scope.trim() : "";
  if (!scope) errors.push("scope（适用范围）必填");
  const purpose = typeof record.purpose === "string" ? record.purpose.trim() : "";
  if (!purpose) errors.push("purpose（用途）必填");
  const objects = Array.isArray(record.objects) ? record.objects : [];
  const normalizedObjects: ContextTaskObject[] = [];
  for (const item of objects) {
    const obj = (item ?? {}) as Record<string, unknown>;
    const kind = typeof obj.kind === "string" ? (obj.kind as ContextTaskObjectKind) : "";
    if (kind !== "wiki" && kind !== "skill" && kind !== "semantic") {
      errors.push(`objects[].kind 非法：${String(obj.kind)}`);
      continue;
    }
    const ref = typeof obj.ref === "string" ? obj.ref.trim() : "";
    if (!ref) {
      errors.push("objects[].ref 必填");
      continue;
    }
    normalizedObjects.push({ kind, ref });
  }
  if (normalizedObjects.length === 0) errors.push("objects 至少一个（无必需口径的任务不发布）");
  return {
    ok: errors.length === 0,
    errors,
    task: { id, label, scope, purpose, objects: normalizedObjects }
  };
}

/** 同 source 内 id 唯一；版本自增（撤回再发布＝新版本）。 */
export function upsertTask(tasks: ContextTask[], input: TaskInputResult["task"], now = new Date()): ContextTask[] {
  const existing = tasks.find((task) => task.id === input.id);
  const nextVersion = (existing?.version ?? 0) + 1;
  const nowIso = now.toISOString();
  const next: ContextTask = {
    ...input,
    version: nextVersion,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso
  };
  return tasks.filter((task) => task.id !== input.id).concat(next);
}

export function withdrawTask(tasks: ContextTask[], taskId: string): { tasks: ContextTask[]; removed: ContextTask | null } {
  const removed = tasks.find((task) => task.id === taskId) ?? null;
  return { tasks: tasks.filter((task) => task.id !== taskId), removed };
}

export type ResolvedContextTask =
  | { kind: "absent" }
  | { kind: "unknown" }
  | { kind: "ok"; task: ContextTask };

/**
 * `contextTask` 解析：缺省＝absent（无目录、无正文）；未知/跨来源/已撤回＝
 * unknown（与 absent 相同的正文结果与错误语义，不泄露存在性）。
 */
export function resolveContextTask(tasks: ContextTask[], contextTask: unknown, sourceName: string): ResolvedContextTask {
  if (typeof contextTask !== "string" || contextTask.trim() === "") return { kind: "absent" };
  const task = tasks.find((candidate) => candidate.id === contextTask.trim());
  if (!task) return { kind: "unknown" };
  void sourceName;
  return { kind: "ok", task };
}

/** 目录块：仅 id/label/scope/purpose/version；整块省略（禁截断首项冒充唯一选项）。 */
export function buildDirectoryBlock(tasks: ContextTask[]): { block: string | null; bytes: number } {
  if (tasks.length === 0) return { block: null, bytes: 0 };
  const entries = tasks.map((task) => ({
    id: task.id,
    label: task.label,
    scope: task.scope,
    purpose: task.purpose,
    version: task.version
  }));
  const block = JSON.stringify({ contextTasks: entries });
  return { block, bytes: Buffer.byteLength(block, "utf8") };
}

export interface BusinessContextResult {
  /** 追加到原响应之后的独立 JSON 文本块；整体省略时为 null。 */
  block: string | null;
  bytes: number;
  status: "complete" | "partial";
  /** 因预算整份省略的对象（不含阈值与隐藏数量）。 */
  omittedRefs: string[];
  deliveredRefs: string[];
}

/**
 * 正文块：基集（无任务）或任务对象集；逐对象验权由调用方完成后传入 `items`。
 * 规则（Spec §绑定合并与降级 §4 / 预算表）：
 * - 去重按 ref+version；N=2 超限整份省略并标 partial；
 * - B 按追加内容总字节计（含块外壳与转义），越界项整份省略、不截断；
 * - 无可见绑定时省略整个正文块（不输出 status）。
 */
export function buildBusinessContextBlock(
  items: ContextTaskObjectBody[],
  options: { originalResponseBytes?: number; budgetBBytes?: number; budgetNItems?: number } = {}
): BusinessContextResult {
  const budgetB = options.budgetBBytes ?? CONTEXT_DELIVERY_BUDGETS.B_BYTES;
  const budgetN = options.budgetNItems ?? CONTEXT_DELIVERY_BUDGETS.N_ITEMS;
  const seen = new Set<string>();
  const deduped: ContextTaskObjectBody[] = [];
  const duplicateRefs = new Set<string>();
  for (const item of items) {
    const key = `${item.kind}:${item.ref}:${item.version ?? ""}`;
    if (seen.has(key)) {
      duplicateRefs.add(item.ref);
      continue;
    }
    seen.add(key);
    deduped.push(item);
  }
  const delivered: ContextTaskObjectBody[] = [];
  const omittedRefs: string[] = [];
  for (const item of deduped) {
    if (delivered.length >= budgetN) {
      omittedRefs.push(item.ref);
      continue;
    }
    delivered.push(item);
  }
  const render = (list: ContextTaskObjectBody[]): { block: string; bytes: number } => {
    const block = JSON.stringify({
      businessContext: {
        items: list.map((item) => ({ ref: item.ref, kind: item.kind, version: item.version, body: item.body })),
        status: "complete"
      }
    });
    return { block, bytes: Buffer.byteLength(block, "utf8") };
  };
  let attempt = [...delivered];
  let rendered = render(attempt);
  // Spec：B 计「因追加内容增加的 UTF-8 字节数」（增量），不含原响应本体。
  const fits = (bytes: number) => bytes <= budgetB;
  while (attempt.length > 0 && !fits(rendered.bytes)) {
    const dropped = attempt.pop();
    if (dropped) omittedRefs.push(dropped.ref);
    rendered = render(attempt);
  }
  if (attempt.length === 0) {
    // 所有有权读取的附带对象均超 B：省略全部正文项，但以空 items + partial 明示未完整交付。
    const emptyPartial = JSON.stringify({ businessContext: { items: [], status: "partial" } });
    return { block: emptyPartial, bytes: Buffer.byteLength(emptyPartial, "utf8"), status: "partial", omittedRefs: [...new Set([...omittedRefs, ...delivered.map((d) => d.ref)])], deliveredRefs: [] };
  }
  const status: "complete" | "partial" = omittedRefs.length === 0 ? "complete" : "partial";
  const finalBlock = JSON.stringify({
    businessContext: {
      items: attempt.map((item) => ({ ref: item.ref, kind: item.kind, version: item.version, body: item.body })),
      status
    }
  });
  const duplicateDropped = [...duplicateRefs];
  return {
    block: finalBlock,
    bytes: Buffer.byteLength(finalBlock, "utf8"),
    status,
    omittedRefs: [...new Set(omittedRefs)],
    deliveredRefs: attempt.map((item) => item.ref)
  };
}

// ─── 会话能力捕获（lucy/contextBlocks）────────────────────────────────
// 客户端 initialize 显式声明 `capabilities.experimental["lucy/contextBlocks"] =
// { version: 1 }` 后，该会话的响应才允许携带分块附带内容（Spec §客户端兼容边界）。
// 键＝代理回给客户端的会话标识；重连重新判定。

const SESSION_CONTEXT_TTL_MS = 30 * 60 * 1000;
const sessionContextBlocks = new Map<string, { version: number; lastSeen: number }>();

function purgeExpiredSessionContexts(now = Date.now()): void {
  for (const [key, value] of sessionContextBlocks.entries()) {
    if (now - value.lastSeen > SESSION_CONTEXT_TTL_MS) sessionContextBlocks.delete(key);
  }
}

export function setSessionContextBlocks(sessionId: string, version: number): void {
  if (!sessionId) return;
  purgeExpiredSessionContexts();
  sessionContextBlocks.set(sessionId, { version, lastSeen: Date.now() });
}

export function getSessionContextBlocks(sessionId: string | undefined): number | undefined {
  if (!sessionId) return undefined;
  purgeExpiredSessionContexts();
  return sessionContextBlocks.get(sessionId)?.version;
}

/** initialize capabilities → 分块能力版本（仅认 v1；显式拒绝/未知版本/缺失一律 undefined）。 */
export function contextBlocksVersionFromCapabilities(capabilities: unknown): number | undefined {
  const record = (capabilities ?? {}) as Record<string, unknown>;
  const experimental = record.experimental as Record<string, unknown> | undefined;
  const declared = experimental?.["lucy/contextBlocks"] as Record<string, unknown> | undefined;
  if (!declared || typeof declared !== "object") return undefined;
  const version = typeof declared.version === "number" ? declared.version : Number(declared.version);
  return version === 1 ? 1 : undefined;
}
