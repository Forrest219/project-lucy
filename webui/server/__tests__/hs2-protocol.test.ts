/**
 * REQ-0197 Task A3 — managed HS2 worker, wire decoding unit tests.
 *
 * Authority: docs/specs/lucy-20261206-hive-connection-verified-full-loop-spec.md
 * D1 (independent subprocess) / D4 (metadata surface) / D5 (DECIMAL string
 * fidelity, BIGINT through the 64-bit channel — never a JS number).
 *
 * These tests exercise the pure wire-decode layer only (hs2-protocol.ts);
 * live Thrift decoding against a real HiveServer2 container stays with the
 * Batch-5 integration run.
 */
import { describe, expect, it } from "vitest";
import {
  HS2_TTYPE_ID,
  hs2ColumnKind,
  hs2DecodeInt64,
  hs2DecodeRowSets,
  hs2IsNullBit,
  hs2SchemaColumns,
  type HS2WireRowSet,
  type HS2WireSchema
} from "../hive/hs2-protocol.js";

/** node-int64-shaped value: the 8-byte backing buffer thrift 0.23 produces. */
function int64(bytes: ArrayLike<number>, offset = 0): { buffer: Buffer; offset: number } {
  const buffer = Buffer.from(bytes as number[]);
  return { buffer, offset };
}

function schemaOf(...columns: Array<{ name: string; typeId: number; position?: number }>): HS2WireSchema {
  return {
    columns: columns.map((column, index) => ({
      columnName: column.name,
      position: column.position ?? index,
      typeDesc: { types: [{ primitiveEntry: { type: column.typeId } }] }
    }))
  };
}

function stringColumn(values: Array<string | null>): Record<string, unknown> {
  return {
    stringVal: {
      values: values.map((value) => value ?? ""),
      nulls: values.map((value) => (value === null ? 1 : 0)).length
        ? packNullBits(values.map((value) => value === null))
        : undefined
    }
  };
}

/** Pack is-null flags LSB-first into bytes, mirroring thrift's bitmap. */
function packNullBits(flags: boolean[]): Buffer {
  const bytes = Buffer.alloc(Math.ceil(flags.length / 8));
  flags.forEach((flag, index) => {
    if (flag) bytes[Math.floor(index / 8)] |= 2 ** (index % 8);
  });
  return bytes;
}

function i64Column(values: Array<{ buffer: Buffer; offset?: number } | null>): Record<string, unknown> {
  return {
    i64Val: {
      values: values.map((value) => value ?? int64([0, 0, 0, 0, 0, 0, 0, 0])),
      nulls: packNullBits(values.map((value) => value === null))
    }
  };
}

describe("A3-PROT-01 column kind mapping (TTypeId)", () => {
  it("maps the D5-critical precision kinds", () => {
    expect(hs2ColumnKind(HS2_TTYPE_ID.BIGINT)).toBe("bigint");
    expect(hs2ColumnKind(HS2_TTYPE_ID.DECIMAL)).toBe("decimal");
    expect(hs2ColumnKind(HS2_TTYPE_ID.NULL)).toBe("null");
    expect(hs2ColumnKind(HS2_TTYPE_ID.BINARY)).toBe("binary");
  });

  it("maps numerics, boolean, and defaults complex types to string", () => {
    expect(hs2ColumnKind(HS2_TTYPE_ID.TINYINT)).toBe("number");
    expect(hs2ColumnKind(HS2_TTYPE_ID.SMALLINT)).toBe("number");
    expect(hs2ColumnKind(HS2_TTYPE_ID.INT)).toBe("number");
    expect(hs2ColumnKind(HS2_TTYPE_ID.FLOAT)).toBe("number");
    expect(hs2ColumnKind(HS2_TTYPE_ID.DOUBLE)).toBe("number");
    expect(hs2ColumnKind(HS2_TTYPE_ID.BOOLEAN)).toBe("boolean");
    expect(hs2ColumnKind(HS2_TTYPE_ID.STRING)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.VARCHAR)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.TIMESTAMP)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.DATE)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.ARRAY)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.MAP)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.STRUCT)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.UNION)).toBe("string");
    expect(hs2ColumnKind(HS2_TTYPE_ID.USER_DEFINED)).toBe("string");
    expect(hs2ColumnKind(999)).toBe("string");
  });
});

describe("A3-PROT-02 schema columns", () => {
  it("sorts by position and strips qualifier prefixes", () => {
    const schema = schemaOf(
      { name: "t.amount", typeId: HS2_TTYPE_ID.DECIMAL, position: 1 },
      { name: "t.order_id", typeId: HS2_TTYPE_ID.BIGINT, position: 0 }
    );
    const columns = hs2SchemaColumns(schema);
    expect(columns.map((column) => column.name)).toEqual(["order_id", "amount"]);
    expect(columns.map((column) => column.kind)).toEqual(["bigint", "decimal"]);
  });

  it("falls back to STRING for a missing typeDesc and tolerates null schema", () => {
    const columns = hs2SchemaColumns({ columns: [{ columnName: "x" }] });
    expect(columns).toHaveLength(1);
    expect(columns[0].kind).toBe("string");
    expect(hs2SchemaColumns(undefined)).toEqual([]);
    expect(hs2SchemaColumns(null)).toEqual([]);
  });
});

describe("A3-PROT-03 BIGINT exactness (D5: never a JS number)", () => {
  it("decodes node-int64 backing buffers through BigInt64BE", () => {
    // 9007199254740993 = 2^53 + 1 — Infinity via node-int64.toNumber().
    expect(hs2DecodeInt64(int64([0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01])))
      .toBe("9007199254740993");
    expect(hs2DecodeInt64(int64([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]))).toBe("0");
    expect(hs2DecodeInt64(int64([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x2a]))).toBe("42");
  });

  it("decodes negative values with two's complement", () => {
    expect(hs2DecodeInt64(int64([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]))).toBe("-1");
    expect(hs2DecodeInt64(int64([0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])))
      .toBe("-9223372036854775808");
    expect(hs2DecodeInt64(int64([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x56]))).toBe("-170");
  });

  it("honors a non-zero node-int64 offset", () => {
    // Two packed int64s inside one buffer; read the second one.
    const buffer = Buffer.alloc(16);
    buffer.writeBigInt64BE(7n, 0);
    buffer.writeBigInt64BE(-5n, 8);
    expect(hs2DecodeInt64({ buffer, offset: 8 })).toBe("-5");
  });

  it("rejects unsafe plain numbers instead of silently losing precision", () => {
    expect(() => hs2DecodeInt64(9007199254740993)).toThrow(/safe integer/);
    expect(hs2DecodeInt64(42)).toBe("42");
    expect(hs2DecodeInt64(9007199254740993n)).toBe("9007199254740993");
    expect(hs2DecodeInt64("9007199254740993")).toBe("9007199254740993");
    expect(() => hs2DecodeInt64(undefined)).toThrow(/backing buffer/);
  });
});

describe("A3-PROT-04 DECIMAL string fidelity (D5)", () => {
  it("passes TStringColumn text through without Number()", () => {
    const schema = schemaOf({ name: "amount", typeId: HS2_TTYPE_ID.DECIMAL });
    const rowSet: HS2WireRowSet = {
      columns: [stringColumn(["0.01", "12345678901234.56", null])]
    };
    const rows = hs2DecodeRowSets(schema, [rowSet]);
    expect(rows).toEqual([
      ["0.01"],
      ["12345678901234.56"],
      [null]
    ]);
  });

  it("preserves trailing zeros and scale text", () => {
    const schema = schemaOf({ name: "rate", typeId: HS2_TTYPE_ID.DECIMAL });
    const rows = hs2DecodeRowSets(schema, [{ columns: [stringColumn(["1.500", "0.0000000001"])] }]);
    expect(rows).toEqual([["1.500"], ["0.0000000001"]]);
  });
});

describe("A3-PROT-05 NULL bitmap", () => {
  it("reads LSB-first bits across byte boundaries", () => {
    // bit 0 and bit 9 set → values 0 and 9 are null.
    const nulls = Buffer.from([0b0000_0001, 0b0000_0010]);
    expect(hs2IsNullBit(nulls, 0)).toBe(true);
    expect(hs2IsNullBit(nulls, 1)).toBe(false);
    expect(hs2IsNullBit(nulls, 8)).toBe(false);
    expect(hs2IsNullBit(nulls, 9)).toBe(true);
    expect(hs2IsNullBit(Buffer.from([0]), 0)).toBe(false);
    expect(hs2IsNullBit(undefined, 0)).toBe(false);
    expect(hs2IsNullBit(Buffer.alloc(0), 0)).toBe(false);
  });

  it("honors the bitmap per column inside a row set", () => {
    const schema = schemaOf(
      { name: "id", typeId: HS2_TTYPE_ID.BIGINT },
      { name: "note", typeId: HS2_TTYPE_ID.STRING }
    );
    const rowSet: HS2WireRowSet = {
      columns: [
        i64Column([int64([0, 0, 0, 0, 0, 0, 0, 7]), null]),
        stringColumn(["keep", null])
      ]
    };
    const rows = hs2DecodeRowSets(schema, [rowSet]);
    expect(rows).toEqual([
      ["7", "keep"],
      [null, null]
    ]);
  });
});

describe("A3-PROT-06 TINYINT and holder resolution", () => {
  it("reads the 1-byte TByteColumn buffer", () => {
    const schema = schemaOf({ name: "flag", typeId: HS2_TTYPE_ID.TINYINT });
    const raw = { byteVal: { values: [Buffer.from([0x80]), Buffer.from([0x7f])], nulls: Buffer.from([0]) } };
    const rows = hs2DecodeRowSets(schema, [{ columns: [raw] }]);
    expect(rows).toEqual([[-128], [127]]);
  });

  it("resolves exactly one populated holder per wire column", () => {
    // Live HS2 populates all holder keys; only one carries values. The
    // pick-holder order must find the populated one, not an empty neighbor.
    const schema = schemaOf(
      { name: "count", typeId: HS2_TTYPE_ID.INT },
      { name: "amount", typeId: HS2_TTYPE_ID.DECIMAL }
    );
    const rowSet: HS2WireRowSet = {
      columns: [
        {
          boolVal: { values: [], nulls: Buffer.alloc(0) },
          byteVal: { values: [], nulls: Buffer.alloc(0) },
          doubleVal: { values: [], nulls: Buffer.alloc(0) },
          i16Val: { values: [], nulls: Buffer.alloc(0) },
          i32Val: { values: [1, 2], nulls: Buffer.from([0]) },
          i64Val: { values: [], nulls: Buffer.alloc(0) },
          stringVal: { values: [], nulls: Buffer.alloc(0) }
        },
        {
          boolVal: { values: [], nulls: Buffer.alloc(0) },
          byteVal: { values: [], nulls: Buffer.alloc(0) },
          doubleVal: { values: [], nulls: Buffer.alloc(0) },
          i16Val: { values: [], nulls: Buffer.alloc(0) },
          i32Val: { values: [], nulls: Buffer.alloc(0) },
          i64Val: { values: [], nulls: Buffer.alloc(0) },
          stringVal: { values: ["0.10", "0.20"], nulls: Buffer.from([0]) }
        }
      ]
    };
    const rows = hs2DecodeRowSets(schema, [rowSet]);
    expect(rows).toEqual([
      [1, "0.10"],
      [2, "0.20"]
    ]);
  });

  it("skips row sets without columns and yields no phantom rows", () => {
    // Live driver leaves a trailing empty rowSet after fetchAll.
    const schema = schemaOf({ name: "v", typeId: HS2_TTYPE_ID.STRING });
    const rows = hs2DecodeRowSets(schema, [
      { columns: [stringColumn(["a"])] },
      { columns: [{ stringVal: { values: [], nulls: undefined } }] }
    ]);
    expect(rows).toEqual([["a"]]);
  });
});

describe("A3-PROT-07 binary and mixed types", () => {
  it("surfaces BINARY as base64", () => {
    const schema = schemaOf({ name: "payload", typeId: HS2_TTYPE_ID.BINARY });
    const rows = hs2DecodeRowSets(schema, [{
      columns: [{ binaryVal: { values: [Buffer.from("hi")], nulls: Buffer.from([0]) } }]
    }]);
    expect(rows).toEqual([[Buffer.from("hi").toString("base64")]]);
  });

  it("decodes a mixed-type select end to end", () => {
    const schema = schemaOf(
      { name: "id", typeId: HS2_TTYPE_ID.BIGINT },
      { name: "amount", typeId: HS2_TTYPE_ID.DECIMAL },
      { name: "name", typeId: HS2_TTYPE_ID.STRING },
      { name: "active", typeId: HS2_TTYPE_ID.BOOLEAN },
      { name: "score", typeId: HS2_TTYPE_ID.DOUBLE }
    );
    const rowSet: HS2WireRowSet = {
      columns: [
        i64Column([int64([0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01])]),
        stringColumn(["9007199254740993.50"]),
        stringColumn(["订单"]),
        { boolVal: { values: [true], nulls: Buffer.from([0]) } },
        { doubleVal: { values: [1.5], nulls: Buffer.from([0]) } }
      ]
    };
    const rows = hs2DecodeRowSets(schema, [rowSet]);
    expect(rows).toEqual([["9007199254740993", "9007199254740993.50", "订单", true, 1.5]]);
  });
});
