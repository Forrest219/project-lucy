/**
 * REQ-0246 D1 — 多引擎对象名校验（SQL Server 物理表名段数门禁）。
 *
 * 单一职责：
 * - `resolveConnectionEngine`：显式 `engine`／`dialect`／`database_engine` 优先，
 *   否则按 `driver` 子串归一；`mssql`→`sqlserver`、`starrocks-mysql`→`starrocks`。
 * - `knownSchemas` 权威源：只来自 live `sys.schemas`＋显式 `known_schemas`
 *   （或 `config/known-schemas.yaml`）＋统一内置常量；**绝不**从 `conn.schemas`
 *   或 `enabled_tables` 派生（白名单不得自证）。
 * - SQL Server 点分对象名矩阵：两段/三段放行规则；单段/四段/临时表/方括号/
 *   空段/斜杠/控制字符统一 `SQLSERVER_OBJECT_NAME_INVALID`。
 * - 缺省 `table:` 回退：SQL Server 连接缺显式物理名时 `SQLSERVER_PHYSICAL_TABLE_REQUIRED`。
 * - 发布入口共用同一门禁 `runSourceWriteGates`，并顺带执行 D4 StarRocks 静态反引号校验。
 *
 * 本模块不修改 KTX 源码，不自动改写存量语义 YAML；只做发布前拒绝与诊断。
 */

import { createHash } from "node:crypto";
import path from "node:path";
import { readCatalogYaml } from "./catalog-yaml-cache";
import { runSql, type SqlResult } from "./ktx";
import { readConnections } from "./project";
import type { ConnectionInfo } from "./model";
import {
  scanStarRocksSourceIdentifiers,
  StarRocksIdentifierQuoteError,
  type StarRocksIdentifierIssue
} from "./starrocks-identifier-scan";

/** SQL Server 缺 schema 段（两段名首段 ∉ knownSchemas）。 */
export const SQLSERVER_SCHEMA_SEGMENT_MISSING = "SQLSERVER_SCHEMA_SEGMENT_MISSING";
/** 两段名无法确认首段是否为 schema（枚举失败且无显式白名单，fail-closed）。 */
export const SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE = "SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE";
/** SQL Server 连接缺显式 `table:` 物理名。 */
export const SQLSERVER_PHYSICAL_TABLE_REQUIRED = "SQLSERVER_PHYSICAL_TABLE_REQUIRED";
/** 单段/四段及以上/链接服务器/临时表/方括号/空段/斜杠/控制字符等不支持对象名。 */
export const SQLSERVER_OBJECT_NAME_INVALID = "SQLSERVER_OBJECT_NAME_INVALID";
/** 两段名首段命中 knownSchemas 的非阻断 warning。 */
export const SQLSERVER_AMBIGUOUS_TWO_PART = "SQLSERVER_AMBIGUOUS_TWO_PART";

export type SqlServerBlockingCode =
  | typeof SQLSERVER_SCHEMA_SEGMENT_MISSING
  | typeof SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE
  | typeof SQLSERVER_PHYSICAL_TABLE_REQUIRED
  | typeof SQLSERVER_OBJECT_NAME_INVALID;

/**
 * 统一内置兜底 schema：`dbo`／`sys`／`information_schema`／`guest`。
 * 不得直接引用 `live-tables.ts` 的 `SQLSERVER_SYSTEM_SCHEMAS`（该常量不含 `dbo`，
 * 仅作为系统 schema 子集）。
 */
export const SQLSERVER_BUILTIN_KNOWN_SCHEMAS = ["dbo", "sys", "information_schema", "guest"] as const;

const SQLSERVER_SCHEMAS_SQL = "SELECT name FROM sys.schemas";
const SQLSERVER_SEGMENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type ConnectionEngineSource = {
  engine?: unknown;
  dialect?: unknown;
  database_engine?: unknown;
  driver?: unknown;
};

function normalized(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : undefined;
}

function normalizeEngineToken(value: string): string {
  const token = value.trim().toLowerCase();
  if (token === "mssql") return "sqlserver";
  if (token === "starrocks-mysql") return "starrocks";
  if (token === "apache-doris") return "doris";
  // 子串归一：与 `project.ts` 的 `connectionEngine` 语义对齐。
  if (token.includes("sqlserver") || token.includes("mssql")) return "sqlserver";
  if (token.includes("starrocks")) return "starrocks";
  if (token.includes("doris")) return "doris";
  if (token.includes("postgres")) return "postgres";
  if (token.includes("mysql")) return "mysql";
  if (token.includes("clickhouse")) return "clickhouse";
  if (token.includes("duckdb")) return "duckdb";
  if (token.includes("oracle")) return "oracle";
  if (token.includes("sqlite")) return "sqlite";
  if (token.includes("athena")) return "athena";
  return token;
}

/**
 * 单一引擎解析纯函数。显式 `engine`／`dialect`／`database_engine` 优先；
 * 否则按 `driver` 子串归一。除 `driver: mssql` 归一为 `sqlserver` 外，
 * 其余语义与 `project.ts` 的 `connectionEngine` 一致。
 */
export function resolveConnectionEngine(
  conn: ConnectionEngineSource | null | undefined
): string | undefined {
  if (!conn) return undefined;
  const explicit = normalized(conn.engine ?? conn.dialect ?? conn.database_engine);
  if (explicit) return normalizeEngineToken(explicit);
  const driver = normalized(conn.driver);
  if (!driver) return undefined;
  return normalizeEngineToken(driver);
}

/** REQ-0246 R2-15 — 紧急回滚开关，默认开启；仅 `"0"` 关闭。 */
export function sqlServerTableIdentityGateEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LUCY_SQLSERVER_TABLE_IDENTITY_GATE !== "0";
}

/** REQ-0246 R3-9 — StarRocks 静态门禁回滚开关，默认开启；仅 `"0"` 关闭。 */
export function starRocksDialectGateEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LUCY_STARROCKS_DIALECT_GATE !== "0";
}

export type TableIdentityWarning = {
  code: typeof SQLSERVER_AMBIGUOUS_TWO_PART;
  message: string;
  hint: string;
  /** 与既有 append/import warning 混合形状兼容：本项不携带被丢弃键。 */
  keys: string[];
};

export type KnownSchemasResolution = {
  /** 全部已知 schema（小写）：live ∪ 显式白名单 ∪ 内置兜底。 */
  schemas: Set<string>;
  /** 显式白名单（小写）。 */
  explicit: Set<string>;
  /** live `sys.schemas` 枚举（小写）。 */
  live: Set<string>;
  /** live 枚举失败/超时（此时两段名在无显式白名单下 fail-closed）。 */
  unavailable: boolean;
};

export type KnownSchemasProbeDeps = {
  runSqlImpl?: typeof runSql;
  readConnectionsImpl?: typeof readConnections;
  readCatalogYamlImpl?: typeof readCatalogYaml;
  now?: () => number;
  /** 进程内缓存 TTL，默认 60s。 */
  cacheTtlMs?: number;
  /** 单次查询超时，默认 2s。 */
  perQueryTimeoutMs?: number;
  /** 总预算，默认 10s。 */
  totalBudgetMs?: number;
};

export type SqlServerTableIdentityValidation =
  | { ok: true; warning?: TableIdentityWarning }
  | { ok: false; code: SqlServerBlockingCode; message: string; nextSteps: string[] };

/**
 * 发布前静态拒绝错误。路由层按 `code`／`statusCode`／`data.nextSteps` 透传。
 */
export class SqlServerTableIdentityError extends Error {
  code: SqlServerBlockingCode;
  statusCode = 422;
  data: { nextSteps: string[]; warnings?: TableIdentityWarning[] };

  constructor(code: SqlServerBlockingCode, message: string, nextSteps: string[]) {
    super(message);
    this.name = "SqlServerTableIdentityError";
    this.code = code;
    this.data = { nextSteps };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function lowerSet(values: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const value of values) out.add(value.trim().toLowerCase());
  return out;
}

async function readExplicitKnownSchemas(
  projectRoot: string,
  connId: string,
  deps: KnownSchemasProbeDeps
): Promise<string[]> {
  const readCatalog = deps.readCatalogYamlImpl ?? readCatalogYaml;
  // 主来源：ktx.yaml 连接级 `known_schemas`。
  try {
    const config = asRecord(await readCatalog(path.join(projectRoot, "ktx.yaml")));
    const conn = asRecord(asRecord(config.connections)[connId]);
    const declared = stringList(conn.known_schemas ?? conn.knownSchemas);
    if (declared.length > 0) return declared;
  } catch {
    // ktx.yaml 缺失/不可读：继续尝试回退文件。
  }
  // 回退：`config/known-schemas.yaml`（或 .yml），按 connection id 取值。
  for (const candidate of ["known-schemas.yaml", "known-schemas.yml"]) {
    try {
      const raw = asRecord(await readCatalog(path.join(projectRoot, "config", candidate)));
      const direct = stringList(raw[connId]);
      if (direct.length > 0) return direct;
      const nested = stringList(asRecord(raw.connections)[connId]);
      if (nested.length > 0) return nested;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      // 其他 IO/解析错误按「无显式白名单」处理，不掩盖 fail-closed 语义。
    }
  }
  return [];
}

function parseSchemaRows(json: unknown): string[] {
  const rows = asRecord(json).rows;
  if (!Array.isArray(rows)) return [];
  const out: string[] = [];
  for (const row of rows) {
    const candidate = Array.isArray(row) ? row[0] : asRecord(row).name;
    if (typeof candidate === "string" && candidate.trim()) out.push(candidate.trim());
  }
  return out;
}

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), Math.max(ms, 0));
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function probeLiveSchemas(
  projectRoot: string,
  connId: string,
  deps: KnownSchemasProbeDeps
): Promise<{ schemas: Set<string>; unavailable: boolean }> {
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  const now = deps.now ?? Date.now;
  const perQuery = deps.perQueryTimeoutMs ?? 2_000;
  const total = deps.totalBudgetMs ?? 10_000;
  const started = now();
  const remaining = Math.max(total - (now() - started), 1);
  const timeoutMs = Math.min(perQuery, remaining);
  let answer: SqlResult | "timeout";
  try {
    answer = await withDeadline(
      runSqlImpl(projectRoot, connId, SQLSERVER_SCHEMAS_SQL, { maxRows: 1_000, timeoutMs }),
      timeoutMs + 100
    );
  } catch {
    return { schemas: new Set(), unavailable: true };
  }
  if (answer === "timeout" || !answer.ok) {
    return { schemas: new Set(), unavailable: true };
  }
  const names = parseSchemaRows(answer.json);
  if (names.length === 0) {
    // 枚举「成功但为空」不可信（真实库至少含 dbo/sys）→ 视为不可用，fail-closed。
    return { schemas: new Set(), unavailable: true };
  }
  return { schemas: lowerSet(names), unavailable: false };
}

const knownSchemasCache = new Map<string, { expiresAt: number; resolution: KnownSchemasResolution }>();

/** 测试/配置热更用：清空进程内 knownSchemas 缓存。 */
export function clearKnownSchemasCache(): void {
  knownSchemasCache.clear();
}

function knownSchemasCacheKey(projectRoot: string, connId: string, explicit: Set<string>): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([connId, [...explicit].sort()]), "utf8")
    .digest("hex");
  return `${projectRoot}\u0000${connId}\u0000${digest}`;
}

/**
 * 解析 knownSchemas 权威源：
 * - live `sys.schemas`（只读探针，2s 单次 / 10s 总预算，60s 进程内缓存）；
 * - 显式 `known_schemas`（ktx.yaml）或回退 `config/known-schemas.yaml`；
 * - 统一内置兜底 `dbo`／`sys`／`information_schema`／`guest`。
 *
 * **禁止**从 `conn.schemas`／`enabled_tables` 派生（白名单不得自证）。
 */
export async function resolveKnownSchemas(
  projectRoot: string,
  connId: string,
  deps: KnownSchemasProbeDeps = {}
): Promise<KnownSchemasResolution> {
  const now = deps.now ?? Date.now;
  const ttl = deps.cacheTtlMs ?? 60_000;
  const explicit = lowerSet(await readExplicitKnownSchemas(projectRoot, connId, deps));
  const key = knownSchemasCacheKey(projectRoot, connId, explicit);
  const cached = knownSchemasCache.get(key);
  if (cached && cached.expiresAt > now()) {
    return cached.resolution;
  }
  const live = await probeLiveSchemas(projectRoot, connId, deps);
  const schemas = new Set<string>(SQLSERVER_BUILTIN_KNOWN_SCHEMAS);
  for (const schema of live.schemas) schemas.add(schema);
  for (const schema of explicit) schemas.add(schema);
  const resolution: KnownSchemasResolution = {
    schemas,
    explicit,
    live: live.schemas,
    unavailable: live.unavailable
  };
  knownSchemasCache.set(key, { expiresAt: now() + ttl, resolution });
  return resolution;
}

/**
 * SQL Server 点分对象名矩阵（纯函数）：
 * - 三段点分名放行；
 * - 两段名首段 ∈ knownSchemas 放行并返回 `SQLSERVER_AMBIGUOUS_TWO_PART`；
 * - 两段名首段 ∉ knownSchemas 且枚举不可用、无显式白名单 → `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`；
 * - 两段名首段 ∉ knownSchemas → `SQLSERVER_SCHEMA_SEGMENT_MISSING`；
 * - 单段/四段及以上/临时表/方括号/空段/斜杠/控制字符 → `SQLSERVER_OBJECT_NAME_INVALID`。
 */
export function validateSqlServerTableIdentity(
  tableRef: string,
  known: KnownSchemasResolution
): SqlServerTableIdentityValidation {
  const ref = tableRef.trim();
  if (
    !ref ||
    ref.startsWith("#") ||
    /[[\]/\\]/.test(ref) ||
    /[\u0000-\u001f]/.test(ref) ||
    /\s/.test(ref)
  ) {
    return {
      ok: false,
      code: SQLSERVER_OBJECT_NAME_INVALID,
      message: `SQL Server 语义物理表名「${ref}」不在本条支持范围：单段、四段及以上、链接服务器、临时表、方括号转义、空段、斜杠或控制字符均被拒绝。`,
      nextSteps: ["请使用三段点分名 <database>.<schema>.<table>，例如 BIDM.dbo.dm_app_test_voucher_sum"]
    };
  }
  const segments = ref.split(".");
  if (segments.some((segment) => !SQLSERVER_SEGMENT_PATTERN.test(segment))) {
    return {
      ok: false,
      code: SQLSERVER_OBJECT_NAME_INVALID,
      message: `SQL Server 语义物理表名「${ref}」包含不支持的标识符字符；仅支持字母、数字、下划线组成的点分名。`,
      nextSteps: ["请仅使用字母、数字、下划线组成 <database>.<schema>.<table> 三段名"]
    };
  }
  if (segments.length === 1 || segments.length >= 4) {
    return {
      ok: false,
      code: SQLSERVER_OBJECT_NAME_INVALID,
      message: `SQL Server 语义物理表名仅支持三段点分名（database.schema.table），当前「${ref}」为 ${segments.length} 段。`,
      nextSteps: ["请补齐为三段点分名，例如 BIDM.dbo.orders"]
    };
  }
  if (segments.length === 3) {
    return { ok: true };
  }
  const first = segments[0]!.toLowerCase();
  const second = segments[1]!;
  if (known.schemas.has(first)) {
    return {
      ok: true,
      warning: {
        code: SQLSERVER_AMBIGUOUS_TWO_PART,
        message: `SQL Server 两段物理表名「${ref}」的首段「${segments[0]}」命中已知 schema；若本意为 database.schema.table，请改为三段名。`,
        hint: `两段名 ${ref} 的首段是已知 schema；如需跨库访问请写三段名。`,
        keys: []
      }
    };
  }
  if (known.unavailable && known.explicit.size === 0) {
    return {
      ok: false,
      code: SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE,
      message: `无法通过 sys.schemas 确认两段物理表名「${ref}」的首段「${segments[0]}」是否为 schema，且无显式 known_schemas 白名单；已拒绝发布（fail-closed）。`,
      nextSteps: [
        "确认只读账号可只读枚举 sys.schemas",
        `或在 ktx.yaml 连接配置中显式声明 known_schemas（例如 ${segments[0]}）后重试`
      ]
    };
  }
  return {
    ok: false,
    code: SQLSERVER_SCHEMA_SEGMENT_MISSING,
    message: `SQL Server 语义物理表名「${ref}」缺少 schema 段（两段名应为 database.schema.table）；建议 ${segments[0]}.dbo.${second}`,
    nextSteps: [`请显式填写三段名，例如 ${segments[0]}.dbo.${second}`]
  };
}

export type SourceWriteGateInput = {
  projectRoot: string;
  connectionId: string;
  /** 语义源名（路径 table），用于错误诊断。 */
  sourceName: string;
  /** 结果 Manifest 表节点（含物理 `table` 字段与表达式载体）。 */
  manifestTable?: Record<string, unknown> | null;
  /** 结果 overlay（含表达式载体）。 */
  overlay?: Record<string, unknown> | null;
  deps?: KnownSchemasProbeDeps;
};

export type SourceWriteGateResult = {
  warnings: TableIdentityWarning[];
  starrocksIssues: StarRocksIdentifierIssue[];
};

async function recordGateDisabled(projectRoot: string, gate: string): Promise<void> {
  try {
    const { recordConfigChange } = await import("./admin/audit");
    await recordConfigChange({
      filePath: path.join(projectRoot, "ktx.yaml"),
      changeType: "semantic_gate_disabled",
      source: "semantic_table_identity_gate",
      operation: "gate_disabled",
      newSummary: { gate, warningCodes: ["gate_disabled"] }
    });
  } catch {
    // 审计为 best-effort：回滚开关本身不得因审计落库失败而阻塞主路径。
  }
}

/**
 * 发布/写入入口共用门禁：SQL Server 物理表名段数校验 + StarRocks 静态反引号校验。
 * 仅在连接存在且引擎匹配时生效；引擎无关的发布零行为变更。
 */
export async function runSourceWriteGates(input: SourceWriteGateInput): Promise<SourceWriteGateResult> {
  const deps = input.deps ?? {};
  const connections = await (deps.readConnectionsImpl ?? readConnections)(input.projectRoot);
  const conn = connections.find((item: ConnectionInfo) => item.id === input.connectionId);
  if (!conn) {
    return { warnings: [], starrocksIssues: [] };
  }
  const engine = resolveConnectionEngine(conn);
  const warnings: TableIdentityWarning[] = [];
  const starrocksIssues: StarRocksIdentifierIssue[] = [];

  if (engine === "sqlserver") {
    if (!sqlServerTableIdentityGateEnabled()) {
      await recordGateDisabled(input.projectRoot, "LUCY_SQLSERVER_TABLE_IDENTITY_GATE");
    } else {
      // 物理 `table` 可落在 Manifest 表节点或独立 per-table overlay 上（R3 复核）。
      const physicalCandidates = new Set<string>();
      for (const node of [input.manifestTable, input.overlay]) {
        const value = node?.table;
        if (typeof value === "string" && value.trim()) physicalCandidates.add(value.trim());
      }
      if (physicalCandidates.size === 0) {
        throw new SqlServerTableIdentityError(
          SQLSERVER_PHYSICAL_TABLE_REQUIRED,
          `SQL Server 连接的语义源「${input.sourceName}」缺少显式 table: 物理名；请显式填写三段物理名（database.schema.table）或确认默认库/schema，系统不会静默生成 ${input.sourceName} 物理名。`,
          [
            "请在 Manifest 表节点显式填写 table: <database>.<schema>.<table>",
            "确认连接默认库与默认 schema（如 dbo）后重新发布"
          ]
        );
      }
      const known = await resolveKnownSchemas(input.projectRoot, input.connectionId, deps);
      for (const physical of physicalCandidates) {
        const verdict = validateSqlServerTableIdentity(physical, known);
        if (!verdict.ok) {
          throw new SqlServerTableIdentityError(verdict.code, verdict.message, verdict.nextSteps);
        }
        if (verdict.warning && !warnings.some((warning) => warning.message === verdict.warning!.message)) {
          warnings.push(verdict.warning);
        }
      }
    }
  }

  if (engine === "starrocks") {
    if (!starRocksDialectGateEnabled()) {
      await recordGateDisabled(input.projectRoot, "LUCY_STARROCKS_DIALECT_GATE");
    } else {
      starrocksIssues.push(
        ...scanStarRocksSourceIdentifiers({
          sourceName: input.sourceName,
          manifestTable: input.manifestTable ?? null,
          overlay: input.overlay ?? null
        })
      );
      if (starrocksIssues.length > 0) {
        throw new StarRocksIdentifierQuoteError(starrocksIssues[0]!);
      }
    }
  }

  return { warnings, starrocksIssues };
}

export type ProposedSourceGateInput = {
  projectRoot: string;
  connectionId: string;
  /** 路径 table（同时作为语义源名）。 */
  sourceName: string;
  files: ReadonlyArray<{ filePath: string; proposedYaml: string }>;
  deps?: KnownSchemasProbeDeps;
};

/**
 * 对「拟写入文件集」执行同一门禁（供写路径在发布互斥临界区内二次校验，
 * 也可被上游 semantic-assets 发布路径复用）。
 *
 * 只解析内存中的 `proposedYaml`，不读盘、不改写；Manifest 从
 * `tables.<sourceName>` 取表节点，其余文件视为 per-table overlay。
 */
export async function assertProposedSourceGates(
  input: ProposedSourceGateInput
): Promise<TableIdentityWarning[]> {
  let manifestTable: Record<string, unknown> | null = null;
  let overlay: Record<string, unknown> | null = null;
  const { parseDocument } = await import("yaml");
  for (const file of input.files) {
    let record: Record<string, unknown>;
    try {
      record = asRecord(parseDocument(file.proposedYaml).toJSON());
    } catch {
      continue;
    }
    if (file.filePath.includes("/_schema/")) {
      manifestTable = asRecord(asRecord(record.tables)[input.sourceName]);
    } else {
      overlay = record;
    }
  }
  const result = await runSourceWriteGates({
    projectRoot: input.projectRoot,
    connectionId: input.connectionId,
    sourceName: input.sourceName,
    manifestTable,
    overlay,
    deps: input.deps
  });
  return result.warnings;
}
