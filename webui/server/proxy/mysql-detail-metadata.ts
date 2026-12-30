import type { PlainMysqlColumnType } from "./plain-mysql-detail-compile.js";

export type PublishedMysqlColumn = {
  name: string;
  type: PlainMysqlColumnType;
  rawType?: string;
  nullable?: boolean;
};

export type MysqlSessionProbe = {
  version: string;
  versionComment: string;
  serverUuid: string;
  database: string;
  sqlMode: string;
  timeZone: string;
  charsetConnection: string;
  collationConnection: string;
  major: number;
  minor: number;
  patch: number;
};

const FORBIDDEN_SERVER_PATTERN = /mariadb|doris|starrocks|tidb|oceanbase|polardb|galera|tdsql|goldendb/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";

/** A fixed client offset requires a provably identical session offset. */
function timezoneOffset(token: string): number | undefined {
  if (/^(?:UTC|Z)$/i.test(token)) return 0;
  const match = /^([+-])(\d{1,2}):([0-5]\d)$/.exec(token);
  if (!match) return undefined;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  if (minutes > 14 * 60) return undefined;
  return match[1] === "-" ? -minutes : minutes;
}

function timezonesEquivalent(configured: string | undefined, session: string): boolean {
  // With dateStrings and no timezone override the server's clock is authoritative.
  // Do not impose the proxy host's timezone on an otherwise valid connection.
  if (configured === undefined) return true;
  if (configured === "local") return session.toUpperCase() === "SYSTEM";
  const expected = timezoneOffset(configured);
  return expected !== undefined && timezoneOffset(session) === expected;
}

/** Parse the fixed read-only session probe row; reject non-MySQL compatibility engines. */
export function verifyMysqlSessionProbe(
  row: unknown[],
  expectedDatabase: string,
  expected?: { charset?: string; timezone?: string }
):
  | { ok: true; probe: MysqlSessionProbe }
  | { ok: false; reason: "unsupported_server" | "database_mismatch" | "session_invalid"; optionKey?: "charset" | "timezone" } {
  if (!Array.isArray(row) || row.length !== 8) return { ok: false, reason: "session_invalid" };
  const [versionValue, commentValue, uuidValue, databaseValue, sqlModeValue, timeZoneValue, charsetValue, collationValue] = row;
  if (typeof versionValue !== "string" || typeof commentValue !== "string" || typeof uuidValue !== "string"
    || typeof databaseValue !== "string" || typeof sqlModeValue !== "string" || typeof timeZoneValue !== "string"
    || typeof charsetValue !== "string" || typeof collationValue !== "string") {
    return { ok: false, reason: "session_invalid" };
  }
  const version = versionValue.trim();
  const versionComment = commentValue.trim();
  const serverUuid = uuidValue.trim();
  if (FORBIDDEN_SERVER_PATTERN.test(version) || FORBIDDEN_SERVER_PATTERN.test(versionComment)) {
    return { ok: false, reason: "unsupported_server" };
  }
  const parsed = version.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!parsed) return { ok: false, reason: "unsupported_server" };
  const major = Number(parsed[1]);
  const minor = Number(parsed[2]);
  const supportedVersion = (major === 5 && minor >= 7) || (major >= 8 && major < 100);
  if (!supportedVersion) return { ok: false, reason: "unsupported_server" };
  if (!/mysql/i.test(versionComment)) return { ok: false, reason: "unsupported_server" };
  if (!UUID_PATTERN.test(serverUuid) || serverUuid.toLowerCase() === ZERO_UUID) {
    return { ok: false, reason: "unsupported_server" };
  }
  if (databaseValue.trim() !== expectedDatabase) return { ok: false, reason: "database_mismatch" };
  if (!timeZoneValue.trim() || !charsetValue.trim() || !collationValue.trim()
    || !/^[A-Za-z0-9_+:/-]+$/.test(timeZoneValue.trim())) {
    return { ok: false, reason: "session_invalid" };
  }
  if (!timezonesEquivalent(expected?.timezone, timeZoneValue.trim())) {
    return { ok: false, reason: "session_invalid", optionKey: "timezone" };
  }
  if (expected?.charset) {
    const wanted = expected.charset.trim().toLowerCase();
    const actualCharset = charsetValue.trim().toLowerCase();
    const actualCollation = collationValue.trim().toLowerCase();
    if (wanted !== actualCharset && wanted !== actualCollation) {
      return { ok: false, reason: "session_invalid", optionKey: "charset" };
    }
  }
  return {
    ok: true,
    probe: {
      version,
      versionComment,
      serverUuid,
      database: databaseValue.trim(),
      sqlMode: sqlModeValue,
      timeZone: timeZoneValue.trim(),
      charsetConnection: charsetValue.trim(),
      collationConnection: collationValue.trim(),
      major,
      minor,
      patch: Number(parsed[3])
    }
  };
}

type ActualColumn = {
  name: string;
  dataType: string;
  columnType: string;
  nullable: boolean;
  numericPrecision: number | null;
  numericScale: number | null;
  datetimePrecision: number | null;
  characterMaximumLength: number | null;
};

const NUMBER_TYPES = new Set([
  "tinyint", "smallint", "mediumint", "int", "integer", "bigint",
  "decimal", "numeric", "dec", "fixed", "float", "double", "real",
  "bit", "year", "serial"
]);
const TIME_TYPES = new Set(["date", "datetime", "timestamp", "time"]);
const STRING_TYPES = new Set([
  "char", "varchar", "tinytext", "text", "mediumtext", "longtext",
  "enum", "set", "json", "binary", "varbinary", "tinyblob", "blob", "mediumblob", "longblob"
]);
// mysql2 returns these as Buffer/Geometry objects rather than JSON scalars;
// reject them before any business-row dispatch instead of failing mid-read.
const UNSUPPORTED_ACTUAL_TYPES = new Set([
  "binary", "varbinary", "tinyblob", "blob", "mediumblob", "longblob", "bit", "geometry"
]);

function actualColumnTypeGroup(dataType: string, columnType: string): PlainMysqlColumnType | null {
  const type = dataType.toLowerCase();
  void columnType;
  if (NUMBER_TYPES.has(type)) return "number";
  if (TIME_TYPES.has(type)) return "time";
  if (STRING_TYPES.has(type)) return "string";
  return null;
}

function parseInteger(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseActualColumns(rows: unknown[][]): ActualColumn[] | null {
  const columns: ActualColumn[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 9) return null;
    const [name, dataType, columnType, isNullable, numericPrecision, numericScale, datetimePrecision, characterMaximumLength] = row;
    if (typeof name !== "string" || typeof dataType !== "string" || typeof columnType !== "string") return null;
    columns.push({
      name,
      dataType: dataType.toLowerCase(),
      columnType: columnType.toLowerCase(),
      nullable: String(isNullable ?? "").toUpperCase() === "YES",
      numericPrecision: parseInteger(numericPrecision),
      numericScale: parseInteger(numericScale),
      datetimePrecision: parseInteger(datetimePrecision),
      characterMaximumLength: parseInteger(characterMaximumLength)
    });
  }
  return columns;
}

const SEMANTIC_GROUP_TYPES = new Set(["string", "number", "time", "boolean"]);
const BASE_SYNONYMS: Record<string, string> = {
  integer: "int",
  numeric: "decimal",
  dec: "decimal",
  fixed: "decimal",
  bool: "tinyint",
  boolean: "tinyint",
  "double precision": "double"
};

type DeclaredType = {
  base: string;
  /** Null for ENUM/SET value lists (not numeric precision). */
  params: number[] | null;
  qualifiers: string;
  raw: string;
};

function parseDeclaredType(rawType: string): DeclaredType | null {
  const compact = rawType.trim().toLowerCase().replace(/\s+/g, " ");
  const baseMatch = compact.match(/^([a-z]+(?:\s+precision)?)/);
  if (!baseMatch) return null;
  const base = BASE_SYNONYMS[baseMatch[1]!.trim()] ?? baseMatch[1]!.trim();
  let rest = compact.slice(baseMatch[0].length).trim();
  let rawParams: string | undefined;
  if (rest.startsWith("(")) {
    const close = rest.indexOf(")");
    if (close < 0) return null;
    rawParams = rest.slice(1, close).trim();
    rest = rest.slice(close + 1).trim();
  }
  const qualifiers = (rest.match(/\b(?:unsigned|signed|zerofill)\b/g) ?? []).sort().join(" ");
  if (base === "enum" || base === "set") {
    // ENUM/SET parentheses are value lists, not precision/scale.
    return { base, params: null, qualifiers, raw: compact };
  }
  let params: number[] = [];
  if (rawParams !== undefined && rawParams !== "") {
    params = rawParams.split(",").map((part) => Number(part.trim()));
    if (params.some((value) => !Number.isInteger(value) || value < 0)) return null;
  }
  return { base, params, qualifiers, raw: compact };
}

function integerBase(base: string): boolean {
  return ["tinyint", "smallint", "mediumint", "int", "bigint"].includes(base);
}

function expectedNullable(column: PublishedMysqlColumn): boolean | undefined {
  return typeof column.nullable === "boolean" ? column.nullable : undefined;
}

type MysqlServerVersion = { major: number; minor: number; patch?: number };

/**
 * MySQL 8.0.19+ may omit integer display widths from table metadata.
 * TINYINT(1) keeps its boolean semantic width, and ZEROFILL widths are
 * functional (zero padding), so neither is relaxed.
 */
function allowsImplicitIntegerDisplayWidth(
  base: string,
  declaredWidth: number | undefined,
  qualifiers: string,
  serverVersion?: MysqlServerVersion
): boolean {
  if (base === "tinyint" && declaredWidth === 1) return false;
  if (qualifiers.split(/\s+/).includes("zerofill")) return false;
  if (!serverVersion) return false;
  if (!Number.isFinite(serverVersion.major) || !Number.isFinite(serverVersion.minor)) return false;
  if (serverVersion.major > 8) return true;
  if (serverVersion.major < 8) return false;
  if (serverVersion.minor > 0) return true;
  return (serverVersion.patch ?? 0) >= 19;
}

/**
 * Compare the published physical structure with the actual MySQL table metadata.
 * Published semantic type groups are always checked; raw physical declarations
 * additionally check base type, precision/scale, length and nullability.
 */
export function verifyMysqlTableColumns(input: {
  publishedColumns: readonly PublishedMysqlColumn[];
  metadataRows: unknown[][];
  serverVersion?: MysqlServerVersion;
}):
  | { ok: true }
  | { ok: false; reason: "column_missing" | "type_mismatch" | "precision_mismatch" | "nullable_mismatch" } {
  const actual = parseActualColumns(input.metadataRows);
  if (!actual || actual.length === 0) return { ok: false, reason: "column_missing" };
  const byName = new Map<string, ActualColumn>();
  for (const column of actual) {
    byName.set(column.name.toLowerCase(), column);
  }
  for (const published of input.publishedColumns) {
    const column = byName.get(published.name.toLowerCase());
    if (!column) return { ok: false, reason: "column_missing" };
    if (UNSUPPORTED_ACTUAL_TYPES.has(column.dataType)) {
      return { ok: false, reason: "type_mismatch" };
    }
    const actualGroup = actualColumnTypeGroup(column.dataType, column.columnType);
    if (!actualGroup) return { ok: false, reason: "type_mismatch" };
    const booleanTinyint = published.type === "boolean" && column.dataType === "tinyint";
    if (actualGroup !== published.type && !booleanTinyint) {
      return { ok: false, reason: "type_mismatch" };
    }
    const nullable = expectedNullable(published);
    if (nullable !== undefined && nullable !== column.nullable) {
      return { ok: false, reason: "nullable_mismatch" };
    }
    const rawType = published.rawType?.trim();
    if (!rawType || SEMANTIC_GROUP_TYPES.has(rawType.toLowerCase())) continue;
    const declared = parseDeclaredType(rawType);
    if (!declared) continue; // Semantic group already matched; exotic suffix ignored.

    if (declared.base !== column.dataType && !(declared.base === "tinyint" && column.dataType === "tinyint")) {
      if (!(declared.base === "int" && column.dataType === "integer")) {
        return { ok: false, reason: "type_mismatch" };
      }
    }
    const actualQualifiers = (column.columnType.match(/(?:unsigned|signed|zerofill)/g) ?? []).sort().join(" ");
    if (declared.qualifiers !== actualQualifiers.replace(/\bsigned\b/, "").trim()) {
      // A bare declaration is signed by default; only reject explicit mismatches.
      if (declared.qualifiers.includes("unsigned") !== actualQualifiers.includes("unsigned")
        || declared.qualifiers.includes("zerofill") !== actualQualifiers.includes("zerofill")) {
        return { ok: false, reason: "precision_mismatch" };
      }
    }
    const actualParams = column.columnType.match(/\(([^)]*)\)/)?.[1]?.split(",").map((part) => Number(part.trim())) ?? [];
    const declaredParams = declared.params;
    if (declaredParams && declaredParams.length > 0) {
      if (["decimal"].includes(declared.base)) {
        const precision = declaredParams[0]!;
        const scale = declaredParams[1] ?? 0;
        if (column.numericPrecision !== precision || column.numericScale !== scale) {
          return { ok: false, reason: "precision_mismatch" };
        }
      } else if (["char", "varchar", "binary", "varbinary"].includes(declared.base)) {
        if (column.characterMaximumLength !== declaredParams[0]) {
          return { ok: false, reason: "precision_mismatch" };
        }
      } else if (["datetime", "timestamp", "time"].includes(declared.base)) {
        const precision = declaredParams[0] ?? 0;
        if (column.datetimePrecision !== precision) {
          return { ok: false, reason: "precision_mismatch" };
        }
      } else if (integerBase(declared.base)) {
        if (actualParams.length > 0 && actualParams[0] !== declaredParams[0]) {
          return { ok: false, reason: "precision_mismatch" };
        }
        if (actualParams.length === 0
          && !allowsImplicitIntegerDisplayWidth(
            declared.base, declaredParams[0], declared.qualifiers, input.serverVersion
          )) {
          return { ok: false, reason: "precision_mismatch" };
        }
      } else if (["float", "double"].includes(declared.base)) {
        if (actualParams.length > 0 && actualParams[0] !== declaredParams[0]) {
          return { ok: false, reason: "precision_mismatch" };
        }
      }
    }
  }
  return { ok: true };
}

/** mysql2 `columnType` protocol codes → published type family. */
export function mysqlFieldTypeGroup(columnType: number): PlainMysqlColumnType | null {
  switch (columnType) {
    case 0x00: // DECIMAL
    case 0x01: // TINY
    case 0x02: // SHORT
    case 0x03: // LONG
    case 0x04: // FLOAT
    case 0x05: // DOUBLE
    case 0x08: // LONGLONG
    case 0x09: // INT24
    case 0x0d: // YEAR
    case 0x10: // BIT
    case 0xf6: // NEWDECIMAL
      return "number";
    case 0x07: // TIMESTAMP
    case 0x0a: // DATE
    case 0x0b: // TIME
    case 0x0c: // DATETIME
    case 0x0e: // NEWDATE
      return "time";
    case 0x0f: // VARCHAR
    case 0xf5: // JSON
    case 0xf7: // ENUM
    case 0xf8: // SET
    case 0xf9: // TINY_BLOB
    case 0xfa: // MEDIUM_BLOB
    case 0xfb: // LONG_BLOB
    case 0xfc: // BLOB
    case 0xfd: // VAR_STRING
    case 0xfe: // STRING
      return "string";
    default:
      return null;
  }
}

export function verifyMysqlResultFields(input: {
  fields: ReadonlyArray<{ name: string; columnType: number }>;
  projection: ReadonlyArray<{ column: string; alias: string }>;
  publishedColumns: readonly PublishedMysqlColumn[];
}):
  | { ok: true }
  | { ok: false; reason: "column_mismatch" | "type_mismatch" } {
  if (input.fields.length !== input.projection.length) {
    return { ok: false, reason: "column_mismatch" };
  }
  const publishedByName = new Map(input.publishedColumns.map((column) => [column.name, column]));
  for (let index = 0; index < input.projection.length; index += 1) {
    const expected = input.projection[index]!;
    const field = input.fields[index]!;
    if (field.name !== expected.alias) return { ok: false, reason: "column_mismatch" };
    const published = publishedByName.get(expected.column);
    if (!published) return { ok: false, reason: "column_mismatch" };
    const group = mysqlFieldTypeGroup(field.columnType);
    if (!group) return { ok: false, reason: "type_mismatch" };
    if (group !== published.type && !(published.type === "boolean" && group === "number")) {
      return { ok: false, reason: "type_mismatch" };
    }
  }
  return { ok: true };
}
