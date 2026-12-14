/**
 * REQ-0246 D2/D3/D4 — 上游方言错误归因与 StarRocks 方言提示。
 *
 * 本模块是代理层的**纯适配层**：
 * - D2：从 KTX MCP 错误信封提取 SQL Server 208，并按 D1 同源 `knownSchemas`
 *   交叉核对对象名形态，避免把三段名或合法两段名误归因为缺 schema 段。
 * - D3：为 `lucy_read_source` 的**已裁剪**列集生成 StarRocks 方言提示；列名
 *   只来自裁剪后的 columns，纯 MySQL 连接不出现任何方言键。
 * - D4：识别 StarRocks `Unexpected input '('` 与标识符词法错误，并按
 *   `identity + turnScope + connection + source + subtype` 做每问询收敛。
 *
 * 不修改 KTX 源码，不改写用户 SQL；只做固定模板提示与结构化 recovery。
 */

import { resolveConnectionEngine } from "../semantic-table-name.js";
import { withRecoveryOptions, type DetailRecovery } from "./detail-recovery.js";
import { parse as parseYaml } from "yaml";

export const UPSTREAM_DIALECT_ERROR_PREFIX = "upstream_dialect_error";

export type UpstreamDialectSubtype =
  | "sqlserver_missing_schema"
  | "starrocks_unexpected_paren"
  | "starrocks_identifier_quote";

export type UpstreamDialectTag = `${typeof UPSTREAM_DIALECT_ERROR_PREFIX}:${UpstreamDialectSubtype}`;

export type DialectRecoveryOwner = "governance" | "asker";
export type DialectRecoveryAction = "handoff" | "fix_input";
export type DialectEngine = "sqlserver" | "starrocks";

export type DialectClassification = {
  tag: UpstreamDialectTag;
  engine: DialectEngine;
  subtype: UpstreamDialectSubtype;
  owner: DialectRecoveryOwner;
  action: DialectRecoveryAction;
  /** D2 固定 `false`；D4 由每问询收敛决定。 */
  retryable: boolean;
  hint: string;
};

export const SQLSERVER_MISSING_SCHEMA_HINT =
  "SQL Server 对象名缺少 schema 段：请将语义源物理表名改为三段名 database.schema.table（默认 schema 通常为 dbo），并核对默认库/schema。";

export const STARROCKS_UNEXPECTED_PAREN_HINT =
  "StarRocks 不支持该括号/函数写法：请检查子查询与函数括号是否成对，改用简单单层聚合或 StarRocks 标准函数。";

export const STARROCKS_IDENTIFIER_QUOTE_HINT =
  "StarRocks 标识符解析失败：中文/特殊字符列名请用一对反引号包裹，并避免 MySQL 专有语法。";

export const STARROCKS_DIALECT_GOVERNANCE_HINT =
  "已多次命中同类 StarRocks 方言错误，请联系治理方检查语义资产与表达式。";

export const STARROCKS_FAIL_CLOSED_GUIDANCE =
  "StarRocks 方言提示不可用：字段暴露裁剪失败，请先修复字段暴露配置后重试。";

export const STARROCKS_DIALECT_GUIDANCE_WITH_COLUMNS =
  "StarRocks 源含中文/特殊列名，引用时须使用反引号包裹；避免 MySQL 专有嵌套括号语法。";

export const STARROCKS_DIALECT_GUIDANCE_BASE =
  "当前源为 StarRocks 方言，请使用 StarRocks 标准聚合与函数语法。";

export const STARROCKS_NON_ASCII_COLUMNS_MAX = 50;
export const STARROCKS_NON_ASCII_COLUMNS_MAX_BYTES = 4 * 1024;
export const STARROCKS_GUIDANCE_MAX_BYTES = 512;

const SQLSERVER_BUILTIN_SCHEMAS = new Set(["dbo", "sys", "information_schema", "guest"]);
const ERROR_NUMBER_KEYS = [
  "errorNumber",
  "error_number",
  "number",
  "sqlState",
  "sqlstate",
  "sql_state"
] as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalizeEngine(engine: unknown): string | undefined {
  if (typeof engine !== "string" || !engine.trim()) return undefined;
  return resolveConnectionEngine({ engine: engine.trim() });
}

function numericErrorNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function errorNumberFromRecord(record: Record<string, unknown> | undefined): number | undefined {
  if (!record) return undefined;
  for (const key of ERROR_NUMBER_KEYS) {
    const parsed = numericErrorNumber(record[key]);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function contentTexts(result: Record<string, unknown> | undefined): string[] {
  if (!result) return [];
  const out: string[] = [];
  for (const item of asArray(result.content)) {
    const record = asRecord(item);
    if (record && typeof record.text === "string") out.push(record.text);
  }
  if (typeof result.content === "string") out.push(result.content);
  return out;
}

type DialectErrorDiagnostics = { texts: string[]; numbers: number[] };
const ERROR_TEXT_KEYS = ["message", "error", "errorMessage", "error_message", "reason", "detail", "details"] as const;

/**
 * Only inspect confirmed failures and their diagnostic carriers. Query rows,
 * column metadata, SQL and arbitrary object properties can contain error-like
 * text (or an `errorNumber` column) without reporting an upstream failure.
 */
function dialectErrorDiagnostics(payload: unknown): DialectErrorDiagnostics {
  const diagnostics: DialectErrorDiagnostics = { texts: [], numbers: [] };
  const visit = (value: unknown, confirmedFailure: boolean, depth: number, plainError = false): void => {
    const record = asRecord(value);
    if (!record || depth > 8 || diagnostics.texts.length >= 100) return;
    // An explicitly successful carrier must not inherit failure from a partial
    // response. Its rows/content remain data even when another carrier failed.
    if (record.isError === false || record.ok === true || record.success === true) return;
    const error = asRecord(record.error);
    const failed = confirmedFailure || record.isError === true || record.ok === false
      || record.success === false || Boolean(error) || value instanceof Error || plainError;
    if (failed) {
      // Keep error.data ahead of error.* for the existing driver-code priority.
      const data = asRecord(record.data);
      const dataNumber = data && data.isError !== false && data.ok !== true && data.success !== true
        ? errorNumberFromRecord(data) : undefined;
      const number = dataNumber ?? errorNumberFromRecord(record);
      if (number !== undefined) diagnostics.numbers.push(number);
      for (const key of ERROR_TEXT_KEYS) {
        const text = record[key];
        if (typeof text !== "string") continue;
        const parsed = tryParseJson(text);
        if (parsed === undefined) diagnostics.texts.push(text);
        else visit(parsed, true, depth + 1);
      }
    }
    if (error) visit(error, true, depth + 1);
    if (failed) visit(record.data, true, depth + 1);
    visit(record.result, failed, depth + 1);
    visit(record.structuredContent, failed, depth + 1);
    for (const text of contentTexts(record)) {
      const parsed = tryParseJson(text);
      if (parsed !== undefined) visit(parsed, failed, depth + 1);
      else if (failed) diagnostics.texts.push(text);
    }
  };
  const root = asRecord(payload);
  // The exported helper also accepts a bare driver error, rather than only
  // JSON-RPC envelopes. A tabular result is never a bare error object.
  const plainError = Boolean(root && typeof root.message === "string"
    && !root.result && !root.content && !root.structuredContent
    && !Array.isArray(root.rows) && !Array.isArray(root.columns));
  visit(payload, false, 0, plainError);
  return diagnostics;
}

/**
 * D2 — 从 KTX MCP 错误信封提取 SQL Server 驱动级错误号。
 *
 * 仅检查明确失败的错误载体，成功数据不参与归因。检查顺序：
 * 1. `envelope.error.data.errorNumber` / `number` / `sqlState`；
 * 2. `envelope.error.*`；
 * 3. `result.structuredContent.*`（含嵌套 `error.data`）；
 * 4. `result.content[].text` 中的错误 JSON（含内层 JSON-RPC 信封）。
 */
export function extractUpstreamSqlServerErrorNumber(payload: unknown): number | undefined {
  return dialectErrorDiagnostics(payload).numbers[0];
}

const INVALID_OBJECT_NAME_PATTERNS = [
  /Invalid\s+object\s+name\s*['"`]([^'"`\r\n]+)['"`]/i,
  /(?:无效的对象名|对象名[^'"`\r\n]*?(?:无效|不存在))\s*['"`]([^'"`\r\n]+)['"`]/i,
  /对象名\s*['"`]([^'"`\r\n]+)['"`]/i
];

function extractInvalidObjectName(texts: readonly string[]): string | undefined {
  for (const text of texts) {
    for (const pattern of INVALID_OBJECT_NAME_PATTERNS) {
      const match = pattern.exec(text);
      if (match?.[1]?.trim()) return match[1].trim();
    }
  }
  return undefined;
}

type ObjectNameShape =
  | { kind: "two"; first: string; raw: string }
  | { kind: "three"; raw: string }
  | { kind: "invalid"; raw: string };

function parseObjectNameShape(raw: string): ObjectNameShape {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "invalid", raw: trimmed };
  if (/[\[\]\x00-\x1f/\\#]/.test(trimmed)) return { kind: "invalid", raw: trimmed };
  const segments = trimmed.split(".");
  if (segments.some((segment) => !segment.trim())) return { kind: "invalid", raw: trimmed };
  if (segments.length === 3) return { kind: "three", raw: trimmed };
  if (segments.length === 2) return { kind: "two", first: segments[0].trim().toLowerCase(), raw: trimmed };
  return { kind: "invalid", raw: trimmed };
}

function hasKnownSchema(knownSchemas: ReadonlySet<string> | undefined, first: string): boolean {
  if (knownSchemas?.has(first)) return true;
  if (knownSchemas) {
    for (const schema of knownSchemas) {
      if (schema.trim().toLowerCase() === first) return true;
    }
  }
  return SQLSERVER_BUILTIN_SCHEMAS.has(first);
}

/**
 * D2 — 是否存在 SQL Server 方言诊断信号（208 或受控 `Invalid object name` 文本）。
 * 代理层只在信号存在时才解析 `knownSchemas`，避免普通查询触发额外 IO。
 */
export function hasSqlServerDialectSignal(payload: unknown): boolean {
  const diagnostics = dialectErrorDiagnostics(payload);
  return diagnostics.numbers[0] === 208 || extractInvalidObjectName(diagnostics.texts) !== undefined;
}

function sqlServerClassification(): DialectClassification {
  return {
    tag: "upstream_dialect_error:sqlserver_missing_schema",
    engine: "sqlserver",
    subtype: "sqlserver_missing_schema",
    owner: "governance",
    action: "handoff",
    retryable: false,
    hint: SQLSERVER_MISSING_SCHEMA_HINT
  };
}

function starRocksClassification(subtype: "starrocks_unexpected_paren" | "starrocks_identifier_quote"): DialectClassification {
  return {
    tag: `upstream_dialect_error:${subtype}`,
    engine: "starrocks",
    subtype,
    owner: "asker",
    action: "fix_input",
    retryable: true,
    hint: subtype === "starrocks_unexpected_paren"
      ? STARROCKS_UNEXPECTED_PAREN_HINT
      : STARROCKS_IDENTIFIER_QUOTE_HINT
  };
}

/**
 * D2/D4 — 结构化码优先、文本兜底的方言归因。
 *
 * - SQL Server：208 或受控 `Invalid object name` 文本；若文本对象名是三段名，
 *   或首段 ∈ `knownSchemas` 的合法两段名，则**不得**归因，退回泛化
 *   `upstream_error`。
 * - StarRocks：`Unexpected input '('` 优先于标识符词法错。
 */
export function classifyUpstreamDialectError(input: {
  engine?: string | null;
  payload: unknown;
  knownSchemas?: ReadonlySet<string>;
}): DialectClassification | null {
  const engine = normalizeEngine(input.engine);
  const diagnostics = dialectErrorDiagnostics(input.payload);
  if (engine === "sqlserver") {
    const code = diagnostics.numbers[0];
    const objectName = extractInvalidObjectName(diagnostics.texts);
    const shape = objectName ? parseObjectNameShape(objectName) : undefined;

    // R3-1：三段名、首段已知的两段名、以及任何非两段形态都是“文本形态反证”。
    if (shape) {
      if (shape.kind === "three" || shape.kind === "invalid") return null;
      if (shape.kind === "two" && hasKnownSchema(input.knownSchemas, shape.first)) return null;
    }

    if (code === 208) return sqlServerClassification();
    // 文本兜底仅在无结构化码时启用。
    if (code === undefined && shape?.kind === "two") return sqlServerClassification();
    return null;
  }

  if (engine === "starrocks") {
    const text = diagnostics.texts.join("\n");
    if (/Unexpected\s+input\s*['"]?\(/i.test(text)) return starRocksClassification("starrocks_unexpected_paren");
    if (/(?:mismatched\s+input|extraneous\s+input|unexpected\s+input)/i.test(text)) {
      return starRocksClassification("starrocks_identifier_quote");
    }
  }
  return null;
}

export type DialectRecoveryOptions = {
  traceId: string;
  retryable: boolean;
  /** 收敛后的提示（第 3 次为治理方提示）；缺省使用分类 hint。 */
  hint?: string;
};

/**
 * D2/D4 — 把方言归因写入既有 JSON-RPC 信封。
 *
 * 保持 `ok:false`，`data.recovery` 只补缺省字段（若已有 recovery 则保留既有
 * `owner/action/phase/executionStatus/traceId/hint`），并镜像
 * `_meta.lucy.recovery.hint` 与 `_meta.lucy.retryable`。
 */
export function applyDialectRecovery(
  body: string,
  classification: DialectClassification,
  options: DialectRecoveryOptions
): { body: string; changed: boolean } {
  const hint = options.hint ?? classification.hint;
  const recovery: DetailRecovery = {
    owner: classification.owner,
    action: classification.action,
    phase: "executing",
    executionStatus: "failed",
    traceId: options.traceId,
    hint
  };
  const rewritten = withRecoveryOptions(body, recovery, {
    retryable: options.retryable,
    ok: false,
    mirrorDialect: true
  });
  let parsed: Record<string, unknown>;
  try {
    const candidate = asRecord(JSON.parse(rewritten));
    if (!candidate) return { body: rewritten, changed: rewritten !== body };
    parsed = candidate;
  } catch {
    return { body: rewritten, changed: rewritten !== body };
  }

  const result = asRecord(parsed.result);
  if (result) {
    result.isError = true;
    result.content = [{ type: "text", text: hint }];
  }
  const error = asRecord(parsed.error);
  if (error) {
    error.message = hint;
    const data = asRecord(error.data);
    if (data) error.data = data;
  }
  return { body: JSON.stringify(parsed), changed: true };
}

export type StarRocksDialectHint = {
  engine: "starrocks";
  quoteChar: "`";
  nonAsciiColumns?: string[];
  guidance: string;
  truncated?: boolean;
};

export type StarRocksFailClosedDialectHint = {
  engine: "starrocks";
  quoteChar: "`";
  guidance: string;
};

function columnName(column: unknown): string | undefined {
  if (typeof column === "string") return column;
  const record = asRecord(column);
  if (!record) return undefined;
  for (const key of ["name", "columnName", "field"]) {
    if (typeof record[key] === "string" && record[key].trim()) return record[key].trim();
  }
  return undefined;
}

function isNonAsciiOrWhitespace(name: string): boolean {
  return /[^\x00-\x7F]|\s/.test(name);
}

/**
 * D3 — 从**裁剪后**的 columns 派生 `nonAsciiColumns`。
 * 稳定顺序、去重、≤50 项、序列化 ≤4 KiB；超限截断并标记 `truncated`。
 */
export function buildStarRocksDialectHint(columns: unknown): StarRocksDialectHint {
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const column of asArray(columns)) {
    const name = columnName(column);
    if (!name || seen.has(name) || !isNonAsciiOrWhitespace(name)) continue;
    seen.add(name);
    candidates.push(name);
  }

  const nonAsciiColumns = candidates.slice(0, STARROCKS_NON_ASCII_COLUMNS_MAX);
  while (
    nonAsciiColumns.length > 0
    && Buffer.byteLength(JSON.stringify(nonAsciiColumns), "utf8") > STARROCKS_NON_ASCII_COLUMNS_MAX_BYTES
  ) {
    nonAsciiColumns.pop();
  }
  const truncated = nonAsciiColumns.length < candidates.length;
  const guidance = nonAsciiColumns.length > 0
    ? STARROCKS_DIALECT_GUIDANCE_WITH_COLUMNS
    : STARROCKS_DIALECT_GUIDANCE_BASE;

  const hint: StarRocksDialectHint = {
    engine: "starrocks",
    quoteChar: "`",
    nonAsciiColumns,
    guidance: truncateUtf8(guidance, STARROCKS_GUIDANCE_MAX_BYTES)
  };
  if (truncated) hint.truncated = true;
  return hint;
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let out = text;
  while (out.length > 0 && Buffer.byteLength(out, "utf8") > maxBytes) out = out.slice(0, -1);
  return out;
}

export function starRocksFailClosedDialectHint(): StarRocksFailClosedDialectHint {
  return {
    engine: "starrocks",
    quoteChar: "`",
    guidance: truncateUtf8(STARROCKS_FAIL_CLOSED_GUIDANCE, STARROCKS_GUIDANCE_MAX_BYTES)
  };
}

type ColumnsCarrier = {
  node: Record<string, unknown>;
  columns: unknown[];
  sync: () => void;
};

function tryColumnsCarrier(node: Record<string, unknown>): ColumnsCarrier | undefined {
  if (Array.isArray(node.columns)) {
    return { node, columns: node.columns, sync: () => {} };
  }
  // `lucy_read_source` returns the source as a YAML string instead of a
  // `columns` array. Derive the exposed columns from that YAML so the
  // StarRocks hint is attached to the same structuredContent node.
  if (typeof node.yaml === "string") {
    try {
      const parsed = parseYaml(node.yaml);
      if (parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).columns)) {
        return {
          node,
          columns: (parsed as Record<string, unknown>).columns as unknown[],
          sync: () => {}
        };
      }
    } catch {
      // Malformed YAML is handled by the caller; no hint is derived here.
    }
  }
  return undefined;
}

function findColumnsCarrier(payload: unknown): ColumnsCarrier | undefined {
  const root = asRecord(payload);
  if (!root) return undefined;
  const direct = tryColumnsCarrier(root);
  if (direct) return direct;
  const result = asRecord(root.result);
  if (!result) return undefined;
  const resultCarrier = tryColumnsCarrier(result);
  if (resultCarrier) return resultCarrier;
  const structured = asRecord(result.structuredContent);
  const structuredCarrier = structured ? tryColumnsCarrier(structured) : undefined;
  if (structuredCarrier) return structuredCarrier;
  for (const item of asArray(result.content)) {
    const entry = asRecord(item);
    if (!entry || entry.type !== "text" || typeof entry.text !== "string") continue;
    const inner = asRecord(tryParseJson(entry.text));
    const innerDirect = inner ? tryColumnsCarrier(inner) : undefined;
    if (innerDirect) {
      return { ...innerDirect, sync: () => { entry.text = JSON.stringify(inner); } };
    }
    const innerResult = inner ? asRecord(inner.result) : undefined;
    const innerResultCarrier = innerResult ? tryColumnsCarrier(innerResult) : undefined;
    if (innerResultCarrier) {
      return { ...innerResultCarrier, sync: () => { entry.text = JSON.stringify(inner); } };
    }
    const innerStructured = innerResult ? asRecord(innerResult.structuredContent) : undefined;
    const innerStructuredCarrier = innerStructured ? tryColumnsCarrier(innerStructured) : undefined;
    if (innerStructuredCarrier) {
      return { ...innerStructuredCarrier, sync: () => { entry.text = JSON.stringify(inner); } };
    }
  }
  return undefined;
}

/**
 * D3 — 在 trim 之后把 `dialect` / `dialectHint` 写到 columns 所在节点。
 * 纯 MySQL 或找不到 columns 节点时原样返回。
 */
export function enrichPayloadWithStarRocksDialect(
  payload: unknown,
  engine: string | null | undefined
): { payload: unknown; dialectHint: StarRocksDialectHint | null } {
  if (normalizeEngine(engine) !== "starrocks") return { payload, dialectHint: null };
  const carrier = findColumnsCarrier(payload);
  if (!carrier) return { payload, dialectHint: null };
  const hint = buildStarRocksDialectHint(carrier.columns);
  carrier.node.dialect = "starrocks";
  carrier.node.dialectHint = hint;
  carrier.sync();
  return { payload, dialectHint: hint };
}

export type DialectHintDecision = {
  count: number;
  retryable: boolean;
  hint: string;
};

type ConvergenceEntry = {
  count: number;
  lastAt: number;
};

export type DialectHintConvergenceOptions = {
  maxFullHints?: number;
  maxKeys?: number;
  ttlMs?: number;
  now?: () => number;
};

/**
 * D4 — 每问询收敛（进程内单实例）。
 *
 * 键由调用方按 `identityId + turnScope + connectionId + sourceName + subtype`
 * 组装；同键计数串行化，LRU ≤1024、TTL 30 分钟。
 */
export class DialectHintConvergence {
  private readonly maxFullHints: number;
  private readonly maxKeys: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, ConvergenceEntry>();
  private readonly tails = new Map<string, Promise<void>>();

  constructor(options: DialectHintConvergenceOptions = {}) {
    this.maxFullHints = Math.max(0, Math.floor(options.maxFullHints ?? 2));
    this.maxKeys = Math.max(1, Math.floor(options.maxKeys ?? 1024));
    this.ttlMs = Math.max(1, Math.floor(options.ttlMs ?? 30 * 60 * 1000));
    this.now = options.now ?? Date.now;
  }

  consume(key: string, fullHint: string): Promise<DialectHintDecision> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tails.set(key, tail);
    const run = previous.then(() => {
      const decision = this.consumeNow(key, fullHint);
      release();
      return decision;
    });
    void tail.finally(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return run;
  }

  private consumeNow(key: string, fullHint: string): DialectHintDecision {
    const now = this.now();
    const existing = this.entries.get(key);
    const count = existing && now - existing.lastAt <= this.ttlMs ? existing.count + 1 : 1;
    this.entries.delete(key);
    this.entries.set(key, { count, lastAt: now });
    while (this.entries.size > this.maxKeys) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    if (count <= this.maxFullHints) {
      return { count, retryable: true, hint: fullHint };
    }
    return { count, retryable: false, hint: STARROCKS_DIALECT_GOVERNANCE_HINT };
  }

  resetForTests(): void {
    this.entries.clear();
    this.tails.clear();
  }
}

export const dialectHintConvergence = new DialectHintConvergence();

export function consumeDialectHint(key: string, fullHint: string): Promise<DialectHintDecision> {
  return dialectHintConvergence.consume(key, fullHint);
}

export function resetDialectHintConvergenceForTests(): void {
  dialectHintConvergence.resetForTests();
}

export function dialectTurnScope(input: {
  turnId?: string | null;
  credential?: string | null;
  sessionId?: string | null;
}): string {
  if (input.turnId) return `turn:${input.turnId}`;
  const credential = input.credential?.trim();
  const sessionId = input.sessionId?.trim();
  if (credential && sessionId) return `scope:${credential}:${sessionId}`;
  return `scope:${credential || sessionId || "anonymous"}`;
}

export function dialectConvergenceKey(input: {
  identityId: string;
  turnScope: string;
  connectionId: string;
  sourceName: string;
  subtype: UpstreamDialectSubtype;
}): string {
  return [
    input.identityId,
    input.turnScope,
    input.connectionId || "-",
    input.sourceName || "-",
    input.subtype
  ].join("|");
}
