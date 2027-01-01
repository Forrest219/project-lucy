/**
 * REQ-0377 T4 — raw JSON-RPC envelope pre-parse guard.
 *
 * Runs INSIDE the existing body-size and identity gates, BEFORE `JSON.parse`,
 * `splitInquiryCaptureArgs`, `translateIncomingToolCall` and generic audit
 * argument capture. It tokenizes the raw body itself (never relying on
 * `JSON.parse`, which silently collapses duplicate keys and raw numeric
 * lexemes) and:
 *
 *   1. preserves the exact key sequence and decodes JSON string escapes so
 *      `"name"` vs `"name"` and `"field"` vs `"field"` are detected
 *      as duplicate decoded keys at ANY nesting level;
 *   2. detects `data_query_compile` as a `name` value anywhere in the request
 *      (first OR second duplicate key, inside a batch array, or in malformed
 *      JSON) so a compile request can never fall through to generic
 *      translation / parameter capture / upstream forwarding;
 *   3. rejects batches containing compile, duplicate keys in a compile
 *      envelope, and malformed compile-related JSON-RPC with a protocol error;
 *   4. extracts the exact raw numeric lexemes (`1.0`, `1e2`, `-0`, overflow)
 *      and the exact raw `params.arguments` JSON substring for the planner's
 *      lexical checks.
 *
 * Legitimate non-compile RPCs pass through untouched (including duplicate
 * keys: legacy behaviour must not change).
 */
import { DATA_QUERY_COMPILE_TOOL } from "./constants.js";

export interface RawDuplicateKey {
  path: string;
  key: string;
}

export interface RawCompileEnvelopeRejection {
  httpStatus: number;
  jsonRpcCode: number;
  reason: "invalid_arguments" | "invalid_request";
  detail: string;
}

export type RawCompileEnvelopeDecision = "passthrough" | "compile" | "reject";

export interface RawCompileEnvelopeInspection {
  readonly decision: RawCompileEnvelopeDecision;
  readonly isCompile: boolean;
  readonly isBatch: boolean;
  readonly malformed: boolean;
  readonly malformedDetail?: string;
  readonly duplicateKeys: readonly RawDuplicateKey[];
  readonly hasDuplicateKeys: boolean;
  readonly containsCompileName: boolean;
  readonly batchContainsCompile: boolean;
  /** Argument-relative numeric lexemes, e.g. `limit`, `filters[0].value`. */
  readonly rawNumericLexemes: Readonly<Record<string, string>>;
  readonly limitLexeme?: string;
  readonly filterValueLexemes: readonly string[];
  /** Exact raw JSON substring of `params.arguments` (compile requests only). */
  readonly argumentsRaw?: string;
  readonly method?: string;
  readonly id?: string | number | null;
  readonly rejection?: RawCompileEnvelopeRejection;
}

interface ParsedScalar {
  kind: "string" | "number" | "boolean" | "null";
  value: string | number | boolean | null;
  raw: string;
}

interface ParsedArray {
  kind: "array";
}

interface ParsedObject {
  kind: "object";
}

type ParsedNode = ParsedScalar | ParsedArray | ParsedObject;

class RawJsonSyntaxError extends Error {
  constructor(readonly detail: string) {
    super(detail);
    this.name = "RawJsonSyntaxError";
  }
}

class EnvelopeParser {
  private index = 0;
  readonly duplicateKeys: RawDuplicateKey[] = [];
  readonly numericLexemes: Array<{ path: string; lexeme: string }> = [];
  containsCompileName = false;
  method: string | undefined;
  id: string | number | null | undefined;
  argumentsRaw: string | undefined;
  topLevelIsArray = false;
  topLevelKind: "object" | "array" | "scalar" | undefined;
  topLevelJsonRpc: unknown;

  constructor(private readonly text: string) {}

  parse(): ParsedNode {
    this.skipWhitespace();
    const node = this.parseValue([], 0);
    this.skipWhitespace();
    if (this.index !== this.text.length) {
      throw new RawJsonSyntaxError("trailing_content");
    }
    return node;
  }

  private skipWhitespace(): void {
    while (this.index < this.text.length) {
      const ch = this.text[this.index]!;
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        this.index += 1;
        continue;
      }
      break;
    }
  }

  private peek(): string | undefined {
    return this.text[this.index];
  }

  private parseValue(path: readonly (string | number)[], depth: number): ParsedNode {
    if (depth > 256) throw new RawJsonSyntaxError("depth_exceeded");
    this.skipWhitespace();
    const ch = this.peek();
    if (ch === undefined) throw new RawJsonSyntaxError("unexpected_eof");
    if (ch === "{") return this.parseObject(path, depth);
    if (ch === "[") return this.parseArray(path, depth);
    if (ch === '"') {
      const scalar = this.parseString();
      return scalar;
    }
    if (ch === "t") {
      this.expectLiteral("true");
      return { kind: "boolean", value: true, raw: "true" };
    }
    if (ch === "f") {
      this.expectLiteral("false");
      return { kind: "boolean", value: false, raw: "false" };
    }
    if (ch === "n") {
      this.expectLiteral("null");
      return { kind: "null", value: null, raw: "null" };
    }
    return this.parseNumber(path);
  }

  private expectLiteral(literal: string): void {
    if (this.text.slice(this.index, this.index + literal.length) !== literal) {
      throw new RawJsonSyntaxError("literal_invalid");
    }
    this.index += literal.length;
  }

  private parseObject(path: readonly (string | number)[], depth: number): ParsedObject {
    if (depth === 0) this.topLevelKind = "object";
    this.index += 1; // {
    this.skipWhitespace();
    if (this.peek() === "}") {
      this.index += 1;
      return { kind: "object" };
    }
    const seen = new Set<string>();
    for (;;) {
      this.skipWhitespace();
      if (this.peek() !== '"') throw new RawJsonSyntaxError("object_key_invalid");
      const keyString = this.parseString();
      const key = keyString.value as string;
      if (seen.has(key)) {
        this.duplicateKeys.push({ path: formatPath(path), key });
      } else {
        seen.add(key);
      }
      this.skipWhitespace();
      if (this.peek() !== ":") throw new RawJsonSyntaxError("object_colon_missing");
      this.index += 1;
      const valueStart = this.currentValueStart();
      const childPath = [...path, key];
      const value = this.parseValue(childPath, depth + 1);
      const valueEnd = this.index;
      // Track compile `name` values anywhere in the request.
      if (key === "name" && value.kind === "string" && value.value === DATA_QUERY_COMPILE_TOOL) {
        this.containsCompileName = true;
      }
      if (depth === 0) {
        if (key === "method" && value.kind === "string") this.method = value.value as string;
        if (key === "jsonrpc" && value.kind === "string") this.topLevelJsonRpc = value.value;
        if (key === "id") {
          if (value.kind === "string" || value.kind === "number" || value.kind === "null") {
            this.id = value.value as string | number | null;
          }
        }
      }
      if (
        path.length === 1 &&
        path[0] === "params" &&
        key === "arguments"
      ) {
        this.argumentsRaw = this.text.slice(valueStart, valueEnd);
      }
      this.skipWhitespace();
      const next = this.peek();
      if (next === ",") {
        this.index += 1;
        continue;
      }
      if (next === "}") {
        this.index += 1;
        return { kind: "object" };
      }
      throw new RawJsonSyntaxError("object_delimiter_invalid");
    }
  }

  private currentValueStart(): number {
    this.skipWhitespace();
    return this.index;
  }

  private parseArray(path: readonly (string | number)[], depth: number): ParsedArray {
    if (depth === 0) {
      this.topLevelKind = "array";
      this.topLevelIsArray = true;
    }
    this.index += 1; // [
    this.skipWhitespace();
    if (this.peek() === "]") {
      this.index += 1;
      return { kind: "array" };
    }
    let index = 0;
    for (;;) {
      this.parseValue([...path, index], depth + 1);
      index += 1;
      this.skipWhitespace();
      const next = this.peek();
      if (next === ",") {
        this.index += 1;
        continue;
      }
      if (next === "]") {
        this.index += 1;
        return { kind: "array" };
      }
      throw new RawJsonSyntaxError("array_delimiter_invalid");
    }
  }

  private parseString(): ParsedScalar {
    if (this.peek() !== '"') throw new RawJsonSyntaxError("string_quote_missing");
    const start = this.index;
    this.index += 1;
    let decoded = "";
    while (this.index < this.text.length) {
      const ch = this.text[this.index]!;
      if (ch === '"') {
        this.index += 1;
        return {
          kind: "string",
          value: decoded,
          raw: this.text.slice(start, this.index)
        };
      }
      if (ch === "\\") {
        const escape = this.text[this.index + 1];
        if (escape === undefined) throw new RawJsonSyntaxError("string_escape_unterminated");
        switch (escape) {
          case '"': decoded += '"'; this.index += 2; break;
          case "\\": decoded += "\\"; this.index += 2; break;
          case "/": decoded += "/"; this.index += 2; break;
          case "b": decoded += "\b"; this.index += 2; break;
          case "f": decoded += "\f"; this.index += 2; break;
          case "n": decoded += "\n"; this.index += 2; break;
          case "r": decoded += "\r"; this.index += 2; break;
          case "t": decoded += "\t"; this.index += 2; break;
          case "u": {
            const hex = this.text.slice(this.index + 2, this.index + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              throw new RawJsonSyntaxError("string_unicode_escape_invalid");
            }
            let code = Number.parseInt(hex, 16);
            this.index += 6;
            // Combine a valid surrogate pair so decoded keys compare correctly.
            if (code >= 0xd800 && code <= 0xdbff && this.text[this.index] === "\\" && this.text[this.index + 1] === "u") {
              const lowHex = this.text.slice(this.index + 2, this.index + 6);
              if (/^[0-9a-fA-F]{4}$/.test(lowHex)) {
                const low = Number.parseInt(lowHex, 16);
                if (low >= 0xdc00 && low <= 0xdfff) {
                  code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
                  this.index += 6;
                }
              }
            }
            decoded += String.fromCodePoint(code);
            break;
          }
          default:
            throw new RawJsonSyntaxError("string_escape_invalid");
        }
        continue;
      }
      const codePoint = ch.charCodeAt(0);
      if (codePoint < 0x20) throw new RawJsonSyntaxError("string_control_char");
      decoded += ch;
      this.index += 1;
    }
    throw new RawJsonSyntaxError("string_unterminated");
  }

  private parseNumber(path: readonly (string | number)[]): ParsedScalar {
    const start = this.index;
    if (this.peek() === "-") this.index += 1;
    const first = this.peek();
    if (first === "0") {
      this.index += 1;
      // Leading zero followed by another digit is invalid JSON.
      const after = this.peek();
      if (after !== undefined && after >= "0" && after <= "9") {
        throw new RawJsonSyntaxError("number_leading_zero");
      }
    } else if (first !== undefined && first >= "1" && first <= "9") {
      while (this.index < this.text.length) {
        const c = this.text[this.index]!;
        if (c >= "0" && c <= "9") this.index += 1;
        else break;
      }
    } else {
      throw new RawJsonSyntaxError("number_invalid");
    }
    if (this.peek() === ".") {
      this.index += 1;
      let digits = 0;
      while (this.index < this.text.length) {
        const c = this.text[this.index]!;
        if (c >= "0" && c <= "9") {
          this.index += 1;
          digits += 1;
        } else break;
      }
      if (digits === 0) throw new RawJsonSyntaxError("number_fraction_invalid");
    }
    if (this.peek() === "e" || this.peek() === "E") {
      this.index += 1;
      if (this.peek() === "+" || this.peek() === "-") this.index += 1;
      let digits = 0;
      while (this.index < this.text.length) {
        const c = this.text[this.index]!;
        if (c >= "0" && c <= "9") {
          this.index += 1;
          digits += 1;
        } else break;
      }
      if (digits === 0) throw new RawJsonSyntaxError("number_exponent_invalid");
    }
    const raw = this.text.slice(start, this.index);
    const value = Number(raw);
    this.numericLexemes.push({ path: formatPath(path), lexeme: raw });
    return { kind: "number", value, raw };
  }
}

function formatPath(path: readonly (string | number)[]): string {
  let out = "$";
  for (const segment of path) {
    if (typeof segment === "number") out += `[${segment}]`;
    else out += `.${segment}`;
  }
  return out;
}

function argumentRelativePath(fullPath: string): string | undefined {
  const prefix = "$.params.arguments";
  if (fullPath === prefix) return "";
  if (!fullPath.startsWith(`${prefix}.`) && !fullPath.startsWith(`${prefix}[`)) return undefined;
  const rest = fullPath.slice(prefix.length);
  // `$.params.arguments.filters[0].value` -> `filters[0].value`
  return rest.startsWith(".") ? rest.slice(1) : rest;
}

/**
 * Fallback string-token scan for malformed bodies. Finds `name` key followed
 * by a colon and a string value `data_query_compile` even if the surrounding
 * JSON is truncated/invalid. It intentionally scans only balanced JSON string
 * literals so text inside a valid legacy question is never misclassified when
 * the body IS valid JSON (this path is only used after a syntax error).
 */
function scanMalformedForCompileName(text: string): boolean {
  const tokens: Array<{ type: "string" | "punct"; value: string }> = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '"') {
      let out = "";
      i += 1;
      let closed = false;
      while (i < text.length) {
        const c = text[i]!;
        if (c === '"') {
          i += 1;
          closed = true;
          break;
        }
        if (c === "\\") {
          const esc = text[i + 1];
          if (esc === "u") {
            const hex = text.slice(i + 2, i + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              out += String.fromCharCode(Number.parseInt(hex, 16));
              i += 6;
              continue;
            }
          }
          if (esc === '"' || esc === "\\" || esc === "/") out += esc;
          else if (esc === "n") out += "\n";
          else if (esc === "r") out += "\r";
          else if (esc === "t") out += "\t";
          else if (esc === "b") out += "\b";
          else if (esc === "f") out += "\f";
          else out += esc ?? "";
          i += 2;
          continue;
        }
        out += c;
        i += 1;
      }
      if (closed) tokens.push({ type: "string", value: out });
      else break;
      continue;
    }
    if (ch === ":" || ch === "{" || ch === "}" || ch === "," || ch === "[") {
      tokens.push({ type: "punct", value: ch });
    }
    i += 1;
  }
  for (let t = 0; t + 2 < tokens.length; t += 1) {
    const key = tokens[t]!;
    const colon = tokens[t + 1]!;
    const value = tokens[t + 2]!;
    if (
      key.type === "string" &&
      key.value === "name" &&
      colon.type === "punct" &&
      colon.value === ":" &&
      value.type === "string" &&
      value.value === DATA_QUERY_COMPILE_TOOL
    ) {
      return true;
    }
  }
  return false;
}

function passthroughInspection(extra: Partial<RawCompileEnvelopeInspection> = {}): RawCompileEnvelopeInspection {
  return Object.freeze({
    decision: "passthrough",
    isCompile: false,
    isBatch: false,
    malformed: false,
    duplicateKeys: Object.freeze([]),
    hasDuplicateKeys: false,
    containsCompileName: false,
    batchContainsCompile: false,
    rawNumericLexemes: Object.freeze({}),
    filterValueLexemes: Object.freeze([]),
    ...extra
  });
}

function buildRawNumericLexemes(
  lexemes: ReadonlyArray<{ path: string; lexeme: string }>
): { map: Record<string, string>; limitLexeme?: string; filterValueLexemes: string[] } {
  const map: Record<string, string> = {};
  const filterValues: string[] = [];
  let limitLexeme: string | undefined;
  for (const item of lexemes) {
    const relative = argumentRelativePath(item.path);
    if (relative === undefined || relative === "") continue;
    map[relative] = item.lexeme;
    if (relative === "limit") limitLexeme = item.lexeme;
    if (/^filters\[\d+\]\.value$/.test(relative)) filterValues.push(item.lexeme);
  }
  return {
    map,
    ...(limitLexeme !== undefined ? { limitLexeme } : {}),
    filterValueLexemes: filterValues
  };
}

/**
 * Inspect a raw JSON-RPC body before `JSON.parse`.
 *
 * Fast path: a body that cannot possibly encode `data_query_compile` (neither
 * the literal name nor a `\uXXXX` escape is present) is reported as
 * `passthrough` without tokenizing, so ordinary MCP traffic pays almost
 * nothing and legacy behaviour is untouched.
 */
export function inspectRawCompileJsonRpcEnvelope(rawText: string): RawCompileEnvelopeInspection {
  const text = typeof rawText === "string" ? rawText : "";
  const mayContainCompile = text.includes(DATA_QUERY_COMPILE_TOOL) || text.includes("\\u");
  if (!mayContainCompile) {
    return passthroughInspection();
  }

  const parser = new EnvelopeParser(text);
  let parsed: ParsedNode | undefined;
  let malformedDetail: string | undefined;
  try {
    parsed = parser.parse();
  } catch (error) {
    malformedDetail = error instanceof RawJsonSyntaxError ? error.detail : "raw_json_invalid";
  }

  if (!parsed) {
    const containsCompile = parser.containsCompileName || scanMalformedForCompileName(text);
    if (!containsCompile) {
      return passthroughInspection({
        malformed: true,
        ...(malformedDetail ? { malformedDetail } : {})
      });
    }
    const duplicateKeys = Object.freeze([...parser.duplicateKeys]);
    return Object.freeze({
      decision: "reject",
      isCompile: true,
      isBatch: parser.topLevelIsArray,
      malformed: true,
      ...(malformedDetail ? { malformedDetail } : {}),
      duplicateKeys,
      hasDuplicateKeys: duplicateKeys.length > 0,
      containsCompileName: true,
      batchContainsCompile: parser.topLevelIsArray,
      rawNumericLexemes: Object.freeze({}),
      filterValueLexemes: Object.freeze([]),
      ...(parser.id !== undefined ? { id: parser.id } : {}),
      ...(parser.method ? { method: parser.method } : {}),
      rejection: Object.freeze({
        httpStatus: 400,
        jsonRpcCode: -32700,
        reason: "invalid_request" as const,
        detail: "malformed_json_rpc"
      })
    });
  }

  const isBatch = parser.topLevelIsArray;
  const containsCompile = parser.containsCompileName;
  const duplicateKeys = Object.freeze([...parser.duplicateKeys]);

  if (!containsCompile) {
    // Legitimate non-compile RPC (canonical or legacy): never rewrite, even
    // when the envelope is a batch or carries duplicate keys.
    return passthroughInspection({
      isBatch,
      malformed: false,
      duplicateKeys,
      hasDuplicateKeys: duplicateKeys.length > 0,
      batchContainsCompile: false,
      rawNumericLexemes: Object.freeze({}),
      filterValueLexemes: Object.freeze([]),
    });
  }

  if (isBatch) {
    return Object.freeze({
      decision: "reject",
      isCompile: true,
      isBatch: true,
      malformed: false,
      duplicateKeys,
      hasDuplicateKeys: duplicateKeys.length > 0,
      containsCompileName: true,
      batchContainsCompile: true,
      rawNumericLexemes: Object.freeze({}),
      filterValueLexemes: Object.freeze([]),
      rejection: Object.freeze({
        httpStatus: 400,
        jsonRpcCode: -32600,
        reason: "invalid_request" as const,
        detail: "batch_compile_not_allowed"
      })
    });
  }

  if (parsed.kind !== "object") {
    return Object.freeze({
      decision: "reject",
      isCompile: true,
      isBatch: false,
      malformed: true,
      malformedDetail: "top_level_not_object",
      duplicateKeys,
      hasDuplicateKeys: duplicateKeys.length > 0,
      containsCompileName: true,
      batchContainsCompile: false,
      rawNumericLexemes: Object.freeze({}),
      filterValueLexemes: Object.freeze([]),
      ...(parser.id !== undefined ? { id: parser.id } : {}),
      rejection: Object.freeze({
        httpStatus: 400,
        jsonRpcCode: -32600,
        reason: "invalid_request" as const,
        detail: "invalid_json_rpc_envelope"
      })
    });
  }

  if (duplicateKeys.length > 0) {
    return Object.freeze({
      decision: "reject",
      isCompile: true,
      isBatch: false,
      malformed: false,
      duplicateKeys,
      hasDuplicateKeys: true,
      containsCompileName: true,
      batchContainsCompile: false,
      rawNumericLexemes: Object.freeze({}),
      filterValueLexemes: Object.freeze([]),
      ...(parser.method ? { method: parser.method } : {}),
      ...(parser.id !== undefined ? { id: parser.id } : {}),
      rejection: Object.freeze({
        httpStatus: 400,
        jsonRpcCode: -32602,
        reason: "invalid_arguments" as const,
        detail: "duplicate_key"
      })
    });
  }

  // A well-formed compile request must be a JSON-RPC 2.0 tools/call object.
  if (parser.topLevelJsonRpc !== "2.0" || parser.method !== "tools/call") {
    return Object.freeze({
      decision: "reject",
      isCompile: true,
      isBatch: false,
      malformed: true,
      malformedDetail: "invalid_json_rpc_envelope",
      duplicateKeys,
      hasDuplicateKeys: false,
      containsCompileName: true,
      batchContainsCompile: false,
      rawNumericLexemes: Object.freeze({}),
      filterValueLexemes: Object.freeze([]),
      ...(parser.method ? { method: parser.method } : {}),
      ...(parser.id !== undefined ? { id: parser.id } : {}),
      rejection: Object.freeze({
        httpStatus: 400,
        jsonRpcCode: -32600,
        reason: "invalid_request" as const,
        detail: "invalid_json_rpc_envelope"
      })
    });
  }

  const numeric = buildRawNumericLexemes(parser.numericLexemes);
  return Object.freeze({
    decision: "compile",
    isCompile: true,
    isBatch: false,
    malformed: false,
    duplicateKeys,
    hasDuplicateKeys: false,
    containsCompileName: true,
    batchContainsCompile: false,
    rawNumericLexemes: Object.freeze(numeric.map),
    ...(numeric.limitLexeme !== undefined ? { limitLexeme: numeric.limitLexeme } : {}),
    filterValueLexemes: Object.freeze(numeric.filterValueLexemes),
    ...(parser.argumentsRaw !== undefined ? { argumentsRaw: parser.argumentsRaw } : {}),
    ...(parser.method ? { method: parser.method } : {}),
    ...(parser.id !== undefined ? { id: parser.id } : {})
  });
}

/**
 * Convenience helper for the proxy: only compile or reject decisions require
 * special handling; everything else continues through the legacy path.
 */
export function rawCompileEnvelopeNeedsIntercept(
  inspection: RawCompileEnvelopeInspection
): inspection is RawCompileEnvelopeInspection & { decision: "compile" | "reject" } {
  return inspection.decision === "compile" || inspection.decision === "reject";
}
