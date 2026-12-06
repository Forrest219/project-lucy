/**
 * Managed HS2 worker — wire decoding (REQ-0197 D1/D4).
 *
 * Pure functions over the raw Thrift TRowSet / TTableSchema channel. The
 * hive-driver JSON layer (JsonResult) loses precision: DECIMAL goes through
 * Number(value) and BIGINT through node-int64.toNumber(), so values such as
 * 9007199254740993 become Infinity. This module is the only sanctioned decode
 * path: DECIMAL stays a string (TStringColumn wire fidelity) and BIGINT is
 * read via BigInt64BE from the node-int64 backing buffer. No hive-driver
 * import — the wire shapes are mirrored structurally so unit tests stay
 * driver-free.
 */

/** Numeric TTypeId values (verified against hive-driver thrift types). */
export const HS2_TTYPE_ID = {
  BOOLEAN: 0,
  TINYINT: 1,
  SMALLINT: 2,
  INT: 3,
  BIGINT: 4,
  FLOAT: 5,
  DOUBLE: 6,
  STRING: 7,
  TIMESTAMP: 8,
  BINARY: 9,
  ARRAY: 10,
  MAP: 11,
  STRUCT: 12,
  UNION: 13,
  USER_DEFINED: 14,
  DECIMAL: 15,
  NULL: 16,
  DATE: 17,
  VARCHAR: 18,
  CHAR: 19,
  INTERVAL_YEAR_MONTH: 20,
  INTERVAL_DAY_TIME: 21,
  TIMESTAMPLOCALTZ: 22,
} as const;

/** Structural mirror of hive-driver TTableSchema (only what decoding needs). */
export type HS2WireSchema = {
  columns?: Array<{
    columnName?: string;
    position?: number;
    typeDesc?: { types?: Array<{ primitiveEntry?: { type?: number } }> };
  }>;
};

/** Structural mirror of hive-driver TRowSet. */
export type HS2WireRowSet = {
  columns?: Array<Record<string, unknown>>;
};

export type HiveWireValue = string | number | boolean | null;
export type HiveWireColumnKind =
  | "string"
  | "number"
  | "boolean"
  | "decimal"
  | "bigint"
  | "null"
  | "binary";
export type HiveWireColumn = { name: string; kind: HiveWireColumnKind; typeId: number };

/**
 * Map a wire TTypeId to the column kind used by the HiveJdbcRow surface.
 * Complex types (ARRAY/MAP/STRUCT/UNION/USER_DEFINED) are surfaced as
 * string — Hive renders them as JSON-ish text over the wire, matching the
 * existing string-only contract.
 */
export function hs2ColumnKind(typeId: number): HiveWireColumnKind {
  switch (typeId) {
    case HS2_TTYPE_ID.BOOLEAN:
      return "boolean";
    case HS2_TTYPE_ID.TINYINT:
    case HS2_TTYPE_ID.SMALLINT:
    case HS2_TTYPE_ID.INT:
    case HS2_TTYPE_ID.FLOAT:
    case HS2_TTYPE_ID.DOUBLE:
      return "number";
    case HS2_TTYPE_ID.BIGINT:
      return "bigint";
    case HS2_TTYPE_ID.DECIMAL:
      return "decimal";
    case HS2_TTYPE_ID.NULL:
      return "null";
    case HS2_TTYPE_ID.BINARY:
      return "binary";
    default:
      return "string";
  }
}

/** Column descriptors for a wire schema, sorted by position (Hive order). */
export function hs2SchemaColumns(schema: HS2WireSchema | undefined | null): HiveWireColumn[] {
  const columns = schema?.columns ?? [];
  const described = columns.map((column, index) => {
    const entry = column.typeDesc?.types?.[0]?.primitiveEntry;
    return {
      name: (column.columnName ?? "").split(".").pop() ?? "",
      typeId: typeof entry?.type === "number" ? entry.type : HS2_TTYPE_ID.STRING,
      position: typeof column.position === "number" ? column.position : index,
    };
  });
  described.sort((a, b) => a.position - b.position);
  return described.map((column) => ({
    name: column.name,
    kind: hs2ColumnKind(column.typeId),
    typeId: column.typeId,
  }));
}

/**
 * Bit i of the null bitmap is set when the value at index i is NULL.
 * Thrift packs the bitmap LSB-first into bytes.
 */
export function hs2IsNullBit(nulls: ArrayLike<number> | undefined, index: number): boolean {
  if (!nulls || nulls.length === 0) return false;
  const byte = nulls[Math.floor(index / 8)];
  if (byte === undefined) return false;
  return (byte & 2 ** (index % 8)) !== 0;
}

/** Column-value holder resolution, mirroring hive-driver's field order. */
function pickHolder(column: Record<string, unknown>): { holder: string; values: ArrayLike<unknown>; nulls?: ArrayLike<number> } | null {
  const holderOrder = [
    "binaryVal",
    "boolVal",
    "byteVal",
    "doubleVal",
    "i16Val",
    "i32Val",
    "i64Val",
    "stringVal",
  ];
  // First pass: prefer a holder that actually carries values — some writers
  // emit empty { values: [] } shells for unpopulated holders.
  for (const holder of holderOrder) {
    const payload = column[holder] as { values?: ArrayLike<unknown>; nulls?: ArrayLike<number> } | null | undefined;
    if (payload && Array.isArray(payload.values) && payload.values.length > 0) {
      return { holder, values: payload.values, nulls: payload.nulls };
    }
  }
  // Fallback mirrors hive-driver's truthiness chain (all-empty row sets).
  for (const holder of holderOrder) {
    const payload = column[holder] as { values?: ArrayLike<unknown>; nulls?: ArrayLike<number> } | null | undefined;
    if (payload && Array.isArray(payload.values)) {
      return { holder, values: payload.values, nulls: payload.nulls };
    }
  }
  return null;
}

/**
 * Decode one BIGINT wire value from a node-int64 instance. thrift 0.23
 * populates TI64Column.values with node-int64 objects whose 8-byte backing
 * buffer holds the two's-complement value. node-int64.toNumber() silently
 * loses precision past 2^53, so the buffer is the only exact source.
 */
export function hs2DecodeInt64(value: unknown): string {
  const buffer = (value as { buffer?: Buffer })?.buffer;
  if (buffer && typeof buffer.readBigInt64BE === "function") {
    const offset = (value as { offset?: number }).offset ?? 0;
    return buffer.readBigInt64BE(offset).toString();
  }
  // Structural fallback for plain number payloads (e.g. hand-built fixtures).
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`hs2 BIGINT value exceeds JS safe integer range: ${String(value)}`);
    }
    return String(value);
  }
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  throw new Error(`hs2 BIGINT value has no readable 64-bit backing buffer: ${String(value)}`);
}

/** BINARY wire values are Buffer — surface as base64 so they survive IPC/JSON. */
function decodeBinary(value: unknown): string {
  const buffer = value as Buffer;
  if (buffer && typeof buffer.toString === "function") return buffer.toString("base64");
  return String(value);
}

/**
 * Decode one TRowSet into column-aligned raw values with:
 * - DECIMAL kept as the wire string (TStringColumn fidelity, no Number()).
 * - BIGINT decoded through BigInt64BE into an exact decimal string.
 * - BINARY encoded as base64.
 * - NULL bitmap honored per column.
 * Returns rows as arrays aligned to hs2SchemaColumns(schema).
 */
export function hs2DecodeRowSets(
  schema: HS2WireSchema | undefined | null,
  rowSets: Array<HS2WireRowSet | undefined | null>,
): HiveWireValue[][] {
  const columns = hs2SchemaColumns(schema);
  const rows: HiveWireValue[][] = [];
  for (const rowSet of rowSets) {
    const wireColumns = rowSet?.columns ?? [];
    if (wireColumns.length === 0) continue;
    const holders = wireColumns.map((column) => pickHolder(column));
    const width = Math.max(...holders.map((h) => (h ? h.values.length : 0)));
    for (let rowIndex = 0; rowIndex < width; rowIndex += 1) {
      const row: HiveWireValue[] = [];
      for (let columnIndex = 0; columnIndex < holders.length; columnIndex += 1) {
        const holder = holders[columnIndex];
        const kind = columns[columnIndex]?.kind ?? "string";
        if (!holder || hs2IsNullBit(holder.nulls, rowIndex)) {
          row.push(null);
          continue;
        }
        const raw = holder.values[rowIndex];
        row.push(decodeValue(kind, raw));
      }
      rows.push(row);
    }
  }
  return rows;
}

function decodeValue(kind: HiveWireColumnKind, raw: unknown): HiveWireValue {
  switch (kind) {
    case "bigint":
      return hs2DecodeInt64(raw);
    case "decimal":
      // TStringColumn holds the exact decimal text; never route through Number().
      return typeof raw === "string" ? raw : String(raw);
    case "binary":
      return decodeBinary(raw);
    case "boolean":
      return raw === true;
    case "number":
      // TINYINT arrives as a 1-byte buffer (TByteColumn); everything numeric
      // else is already a JS number (i16/i32/double).
      if (typeof raw === "number") return raw;
      if (typeof Buffer !== "undefined" && Buffer.isBuffer(raw)) return raw.readInt8(0);
      return Number(raw);
    case "null":
      return null;
    default:
      return raw === null || raw === undefined ? null : String(raw);
  }
}
