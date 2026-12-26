/**
 * REQ-0289 v0.6 R1 — 跨页冻结与防篡改游标（审计只读对账）。
 *
 * 规则正文：docs/specs/lucy-20261220-req0289-...-spec.md §8 R1 / R1.1 与 §2.2。
 *
 * 约束摘要：
 *   - 首屏冻结实例、UTC 起止、S（账本上界）、行上界 B、规则版本、单位、规范化筛选、快照；
 *   - 游标由本进程密钥加密并认证（AES-256-GCM），不携带明文筛选/身份；
 *     进程重启、密钥/代次变化后旧游标一律 400 RECONCILIATION_CURSOR_INVALID；
 *   - 续页只恢复原上下文，绝不新捕获时间或水位；重建原集合后核对稳定摘要，
 *     摘要变化 → 不拼接（正式 409 / 诊断披露缺口）；
 *   - 位置必须属于原集合且后面仍有行。
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import type Database from "better-sqlite3";
import { sha256Hex, stableJson } from "../config-digest.js";
import type { AsOfSProof } from "../proxy/audit-as-of-proof.js";
import type {
  ReconciliationFilter,
  ReconciliationTimeRange
} from "./reconciliation-context.js";
import type { AccessLogRow, SourceRow } from "./reconciliation.js";

export const RECONCILIATION_CURSOR_INVALID = "RECONCILIATION_CURSOR_INVALID";

export class InvalidReconciliationCursor extends Error {
  readonly code = RECONCILIATION_CURSOR_INVALID;
  constructor() {
    super("对账游标无效、已失效或与请求不匹配，请从第一页重新读取");
    this.name = "InvalidReconciliationCursor";
  }
}

export type CursorEndpoint = "usage" | "inquiries" | "export" | "closure_v1";

export type ReconciliationActorBinding = {
  actorId: string;
  accountUid?: string | null;
  actorType?: string | null;
  role?: string | null;
  authMode?: string | null;
  sessionId?: string | null;
};

export type CursorRuleVersions = {
  classificationVersion: string;
  derivationVersion: string;
  attributionRuleVersion: string;
  budgetRuleVersion: string;
  proofVersion: string;
};

export type CursorPayload = {
  v: 1;
  processGeneration: string;
  instanceId: string;
  /** 签发入口（usage 首屏签发 closure_start 时为 usage）。 */
  issuedBy: CursorEndpoint;
  /** 唯一可消费该游标的入口。 */
  target: CursorEndpoint;
  purpose: "page" | "closure_start";
  mode: "complete" | "diagnostic";
  actor: string;
  filter: ReconciliationFilter;
  timeRange: ReconciliationTimeRange;
  metricUnit: string;
  windowHours: number;
  watermarkSeq: number;
  rowBoundAccessLogId: number;
  dbGeneration: string;
  snapshotId: string;
  rules: CursorRuleVersions;
  scopeDigest: string;
  position: string | null;
  issuedAt: number;
};

/** 只在本进程有效：进程重启后旧游标自动失效（R1.4）。 */
const CURSOR_KEY = randomBytes(32);
const PROCESS_GENERATION = randomUUID();
const CURSOR_AAD = Buffer.from("req0289-cursor/v1", "utf8");

export function currentCursorProcessGeneration(): string {
  return PROCESS_GENERATION;
}

export function actorBindingDigest(actor: ReconciliationActorBinding): string {
  const uid = actor.accountUid ?? null;
  return sha256Hex(
    stableJson({
      schema: "req0289-actor/v1",
      accountUid: uid,
      // 仅在缺少已验证 UID 的部署（open/local-admin）才保留 actorId；
      // 该字段进入游标绑定，跨身份或切换模式不能复用旧标。
      fallbackActorId: uid ? null : actor.actorId,
      actorType: actor.actorType ?? null,
      authMode: actor.authMode ?? null,
      role: actor.role ?? null,
      sessionId: actor.sessionId ?? null
    })
  ).slice(0, 32);
}

export function sealCursor(
  payload: Omit<CursorPayload, "v" | "processGeneration">
): string {
  const full: CursorPayload = {
    v: 1,
    processGeneration: PROCESS_GENERATION,
    ...payload
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", CURSOR_KEY, iv);
  cipher.setAAD(CURSOR_AAD);
  const text = Buffer.from(JSON.stringify(full), "utf8");
  const ciphertext = Buffer.concat([cipher.update(text), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url")
  ].join(".");
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Number.isFinite(value);
}

function validatePayload(value: unknown): CursorPayload {
  if (!value || typeof value !== "object") throw new InvalidReconciliationCursor();
  const payload = value as CursorPayload;
  if (payload.v !== 1) throw new InvalidReconciliationCursor();
  if (payload.processGeneration !== PROCESS_GENERATION) throw new InvalidReconciliationCursor();
  if (typeof payload.instanceId !== "string" || payload.instanceId.length === 0) {
    throw new InvalidReconciliationCursor();
  }
  if (
    payload.target !== "usage" &&
    payload.target !== "inquiries" &&
    payload.target !== "export" &&
    payload.target !== "closure_v1"
  ) {
    throw new InvalidReconciliationCursor();
  }
  if (payload.issuedBy !== "usage" && payload.issuedBy !== "export" && payload.issuedBy !== "closure_v1") {
    throw new InvalidReconciliationCursor();
  }
  if (payload.purpose !== "page" && payload.purpose !== "closure_start") {
    throw new InvalidReconciliationCursor();
  }
  if (payload.mode !== "complete" && payload.mode !== "diagnostic") {
    throw new InvalidReconciliationCursor();
  }
  if (typeof payload.actor !== "string" || payload.actor.length === 0) {
    throw new InvalidReconciliationCursor();
  }
  if (!payload.filter || typeof payload.filter !== "object") throw new InvalidReconciliationCursor();
  if (
    !payload.timeRange ||
    typeof payload.timeRange.from !== "string" ||
    typeof payload.timeRange.to !== "string"
  ) {
    throw new InvalidReconciliationCursor();
  }
  if (!isInteger(payload.windowHours) || payload.windowHours <= 0) {
    throw new InvalidReconciliationCursor();
  }
  if (
    !isInteger(payload.watermarkSeq) ||
    payload.watermarkSeq < 0 ||
    !isInteger(payload.rowBoundAccessLogId) ||
    payload.rowBoundAccessLogId < 0
  ) {
    throw new InvalidReconciliationCursor();
  }
  if (typeof payload.dbGeneration !== "string" || typeof payload.snapshotId !== "string") {
    throw new InvalidReconciliationCursor();
  }
  if (typeof payload.scopeDigest !== "string" || payload.scopeDigest.length === 0) {
    throw new InvalidReconciliationCursor();
  }
  if (payload.position !== null && typeof payload.position !== "string") {
    throw new InvalidReconciliationCursor();
  }
  if (payload.purpose === "closure_start" && payload.position !== null) {
    throw new InvalidReconciliationCursor();
  }
  if (!payload.rules || typeof payload.rules !== "object") throw new InvalidReconciliationCursor();
  return payload;
}

export function unsealCursor(raw: unknown): CursorPayload {
  if (typeof raw !== "string") throw new InvalidReconciliationCursor();
  if (raw.length === 0 || raw.length > 8192) throw new InvalidReconciliationCursor();
  const parts = raw.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new InvalidReconciliationCursor();
  const iv = Buffer.from(parts[1]!, "base64url");
  const tag = Buffer.from(parts[2]!, "base64url");
  const ciphertext = Buffer.from(parts[3]!, "base64url");
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new InvalidReconciliationCursor();
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", CURSOR_KEY, iv);
    decipher.setAAD(CURSOR_AAD);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    return validatePayload(JSON.parse(plain));
  } catch (error) {
    if (error instanceof InvalidReconciliationCursor) throw error;
    throw new InvalidReconciliationCursor();
  }
}

export type CursorBindingExpectation = {
  target: CursorEndpoint;
  mode: "complete" | "diagnostic";
  actor: string;
  instanceId: string;
  filter: ReconciliationFilter;
  metricUnit: string;
  windowHours: number;
};

/**
 * 校验游标与本次请求绑定是否一致。任何错配一律 400 游标无效。
 *
 * 调用顺序（R1.4）：空、损坏、进程代次不符由 unsealCursor 处理；返回后再核对
 * 入口/用途/身份/范围/规则版本绑定。
 */
export function assertCursorBinding(
  payload: CursorPayload,
  expected: CursorBindingExpectation,
  options: {
    allowedPurpose: "page" | "closure_start";
    expectedIssuedBy?: CursorEndpoint;
    windowHours: number;
  }
): void {
  if (payload.target !== expected.target) throw new InvalidReconciliationCursor();
  if (payload.mode !== expected.mode) throw new InvalidReconciliationCursor();
  if (payload.actor !== expected.actor) throw new InvalidReconciliationCursor();
  if (payload.instanceId !== expected.instanceId) throw new InvalidReconciliationCursor();
  if (payload.metricUnit !== expected.metricUnit) throw new InvalidReconciliationCursor();
  if (payload.purpose !== options.allowedPurpose) throw new InvalidReconciliationCursor();
  if (options.expectedIssuedBy !== undefined && payload.issuedBy !== options.expectedIssuedBy) {
    throw new InvalidReconciliationCursor();
  }
  if (stableJson(payload.filter) !== stableJson(expected.filter)) {
    throw new InvalidReconciliationCursor();
  }
  // 窗口口径必须一致：未给 since/until 时 days/hours 不同即范围错配。
  if (payload.windowHours !== options.windowHours) throw new InvalidReconciliationCursor();
  if (options.allowedPurpose === "closure_start") {
    if (payload.issuedBy !== "usage" || payload.position !== null) {
      throw new InvalidReconciliationCursor();
    }
  } else if (payload.position === null) {
    // 正常续页游标必须带位置；第一页不携带游标。
    throw new InvalidReconciliationCursor();
  }
}

/** 校验冻结游标携带的规则版本是否与当前进程一致（规则变更 → 400）。 */
export function assertCursorRules(payload: CursorPayload, current: CursorRuleVersions): void {
  const keys: Array<keyof CursorRuleVersions> = [
    "classificationVersion",
    "derivationVersion",
    "attributionRuleVersion",
    "budgetRuleVersion",
    "proofVersion"
  ];
  for (const key of keys) {
    if (payload.rules[key] !== current[key]) throw new InvalidReconciliationCursor();
  }
}

export type SliceResult<T> = {
  items: T[];
  nextPosition: string | null;
  complete: boolean;
  totalMatched: number;
  returned: number;
};

/**
 * 按冻结位置的排他 keyset 切片。
 *
 * - `position` 必须属于原集合，且后面仍有行（否则 400 游标无效）；
 * - 排序沿用既有「时间戳 + 字符串 ID」全序，不改变既有分页顺序。
 */
export function sliceByPosition<T>(input: {
  items: readonly T[];
  keyOf: (item: T) => string;
  position: string | null;
  limit: number;
}): SliceResult<T> {
  const sorted = [...input.items].sort((a, b) => {
    const left = input.keyOf(a);
    const right = input.keyOf(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const totalMatched = sorted.length;
  let startIndex = 0;
  if (input.position !== null) {
    const anchor = sorted.findIndex((item) => input.keyOf(item) === input.position);
    if (anchor < 0 || anchor + 1 >= totalMatched) {
      throw new InvalidReconciliationCursor();
    }
    startIndex = anchor + 1;
  }
  const page = sorted.slice(startIndex, startIndex + input.limit);
  const hasMore = startIndex + page.length < totalMatched;
  const last = page[page.length - 1];
  return {
    items: page,
    nextPosition: hasMore && last ? input.keyOf(last) : null,
    complete: !hasMore,
    totalMatched,
    returned: page.length
  };
}

// ─── 稳定行上界 B、库代次与 A1.1 单调性 ─────────────────────────────────────

export type AccessLogRowBound =
  | { ok: true; rowBound: number }
  | { ok: false; reason: string };

/**
 * 捕获 access_log 已分配 ID 高水位 B（含已删除号段）。
 *
 * 必须能证明 AUTOINCREMENT 与单调性；无法证明则由调用方返回
 * 500 RECONCILIATION_READ_FAILED，不发新链（R1.1 ①）。
 */
export function captureAccessLogRowBound(db: Database.Database): AccessLogRowBound {
  try {
    const table = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'access_log'")
      .get() as { sql?: string } | undefined;
    if (!table) return { ok: true, rowBound: 0 };
    if (!/AUTOINCREMENT/i.test(String(table.sql ?? ""))) {
      return { ok: false, reason: "access_log_not_autoincrement" };
    }
    const maxRow = db.prepare("SELECT IFNULL(MAX(id), 0) AS m FROM access_log").get() as {
      m?: number;
    };
    const maxId = Number(maxRow.m ?? 0);
    if (!Number.isFinite(maxId) || maxId < 0) {
      return { ok: false, reason: "row_bound_unreadable" };
    }
    let sequence = 0;
    const seqTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'")
      .get();
    if (seqTable) {
      const row = db
        .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'access_log'")
        .get() as { seq?: number } | undefined;
      if (row) sequence = Number(row.seq ?? 0);
    }
    if (!Number.isFinite(sequence) || sequence < 0) {
      return { ok: false, reason: "row_bound_unreadable" };
    }
    if (sequence < maxId) {
      // 序号被重置/回灌：无法证明单调性。
      return { ok: false, reason: "sequence_behind_max_id" };
    }
    return { ok: true, rowBound: Math.max(maxId, sequence) };
  } catch {
    return { ok: false, reason: "row_bound_unreadable" };
  }
}

type DbIdentityState = { identity: string; generation: number };
const DB_IDENTITY = new WeakMap<Database.Database, DbIdentityState>();

async function dbIdentityOf(db: Database.Database): Promise<string> {
  try {
    const rows = db.prepare("PRAGMA database_list").all() as Array<{
      seq: number;
      name: string;
      file: string;
    }>;
    const main = rows.find((row) => row.name === "main");
    const file = main?.file ?? "";
    if (!file) return "memory";
    try {
      const info = await stat(file);
      return `file:${file}:${info.dev}:${info.ino}:${info.birthtimeMs}`;
    } catch {
      return `file:${file}`;
    }
  } catch {
    return "unknown";
  }
}

/**
 * 进程内库代次：库文件身份变化（替换/恢复/重建）时递增。
 * 旧游标绑定原代次，换代后按 400 游标无效处理（R1.1 ①）。
 */
export async function dbGenerationOf(db: Database.Database): Promise<string> {
  const identity = await dbIdentityOf(db);
  const previous = DB_IDENTITY.get(db);
  if (!previous) {
    DB_IDENTITY.set(db, { identity, generation: 1 });
    return `${identity}#1`;
  }
  if (previous.identity !== identity) {
    const next = { identity, generation: previous.generation + 1 };
    DB_IDENTITY.set(db, next);
    return `${identity}#${next.generation}`;
  }
  return `${identity}#${previous.generation}`;
}

// ─── 稳定摘要（版本化、带类型与长度的规范编码） ───────────────────────────────

export const SCOPE_DIGEST_SCHEMA = "req0289-scope-digest/v1";

function sourceTuple(source: SourceRow): unknown[] {
  return [
    ["i", Number(source.id)],
    ["t", source.ts ?? null],
    ["c", source.connection_id ?? null],
    ["s", source.schema_name ?? null],
    ["n", source.source_name ?? null],
    ["p", source.physical_table ?? null],
    ["m", source.extraction_method ?? null],
    ["f", source.confidence ?? null]
  ];
}

function callTuple(row: AccessLogRow, sources: readonly SourceRow[]): unknown[] {
  return [
    ["id", Number(row.id)],
    ["ls", row.ledger_seq === null || row.ledger_seq === undefined ? null : Number(row.ledger_seq)],
    ["ts", row.ts ?? null],
    ["tool", row.tool ?? null],
    ["req", row.request_id ?? null],
    ["user", row.user_id ?? null],
    ["turn", row.lucy_turn_id ?? null],
    ["eff", row.effective_turn_id ?? null],
    ["orig", row.original_turn_id ?? null],
    ["assoc", row.association_status ?? null],
    ["outcome", row.outcome ?? null],
    ["etype", row.event_type ?? null],
    ["tok", [row.token_hash_prefix ?? null, row.credential_principal_id ?? null]],
    ["st", [
      row.primary_status ?? null,
      row.authorization_status ?? null,
      row.execution_status ?? null,
      row.delivery_status ?? null
    ]],
    ["src", sources.map(sourceTuple)]
  ];
}

export function computeScopeDigest(input: {
  context: {
    watermarkSeq: number;
    rowBoundAccessLogId: number;
    metricUnit: string;
    timeRange: ReconciliationTimeRange;
    filter: ReconciliationFilter;
  };
  rows: readonly AccessLogRow[];
  sourcesByCall: ReadonlyMap<number, readonly SourceRow[]>;
  proof: AsOfSProof | null | undefined;
  unplaceableRowIds: readonly number[];
  extra?: unknown;
}): string {
  const sortedRows = [...input.rows].sort((a, b) => {
    const left = `${a.ts}::${Number(a.id)}`;
    const right = `${b.ts}::${Number(b.id)}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const proofInput = input.proof ?? null;
  const proofMissing = proofInput
    ? {
        ok: proofInput.ok,
        missingSets: Object.fromEntries(
          Object.keys(proofInput.missingSets)
            .sort()
            .map((key) => [key, [...(proofInput.missingSets[key] ?? [])].sort()])
        )
      }
    : null;
  // 流式分项哈希：避免 10 万行级先构造超大嵌套数组与整串 stableJson 造成 CPU 与峰值堆翻倍。
  const hash = createHash("sha256");
  hash.update(SCOPE_DIGEST_SCHEMA);
  hash.update("\n");
  hash.update(
    stableJson({
      schema: SCOPE_DIGEST_SCHEMA,
      wm: input.context.watermarkSeq,
      bound: input.context.rowBoundAccessLogId,
      unit: input.context.metricUnit,
      from: input.context.timeRange.from,
      to: input.context.timeRange.to,
      filter: input.context.filter,
      unplaceable: [...input.unplaceableRowIds].map(Number).sort((a, b) => a - b),
      proof: proofMissing,
      extra: input.extra ?? null,
      callCount: sortedRows.length
    })
  );
  for (const row of sortedRows) {
    hash.update("\n");
    hash.update(JSON.stringify(callTuple(row, input.sourcesByCall.get(Number(row.id)) ?? [])));
  }
  return hash.digest("hex");
}
