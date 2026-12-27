// REQ-0199 D2/D3. This module runs inside the isolated query process. Only
// a bounded preview or an aggregate may cross its IPC boundary.
import { createHash } from "node:crypto";

export const MAX_PREVIEW_ROWS = 100;
export const MAX_PROFILE_SAMPLE_ROWS = 5000;
export const MAX_CELL_BYTES = 512;
export const MAX_PREVIEW_PAYLOAD_BYTES = 256 * 1024;
const MAX_DISTINCT_BYTES = 48 * 1024 * 1024;

type Cell = string | number | boolean | null;
type Count = { value: Cell; count: number };
export type Preview = {
  columns: string[]; rows: Cell[][]; rowCount: number | null; rowCountEstimated: boolean; truncated: boolean;
};
export type ColumnSummary = {
  name: string; nullCount: number; nullRate: number; approxDistinct: number;
  topValues: Cell[]; isUniqueCandidate: boolean; min?: number | string; max?: number | string;
};
export type Profile = {
  sampledRows: number; columns: ColumnSummary[]; rowCount: number | null; rowCountEstimated: boolean;
};

export class SamplingLimit extends Error {}

function scalar(value: unknown): Cell {
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  return JSON.stringify(value, (_, v) => typeof v === "bigint" ? v.toString() : v);
}

function clipped(value: Cell): Cell {
  if (typeof value !== "string" || Buffer.byteLength(value) <= MAX_CELL_BYTES) return value;
  const bytes = Buffer.from(value);
  let end = MAX_CELL_BYTES;
  while ((bytes[end] & 0xc0) === 0x80) end--;
  return bytes.toString("utf8", 0, end);
}

function extrema(value: Cell, type: string): number | string | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return;
  if (/int|numeric|decimal|number|float|double|real/i.test(type) && value.trim() && Number.isFinite(Number(value))) {
    const n = Number(value);
    if (!Number.isInteger(n) || Number.isSafeInteger(n)) return n;
  }
  if (/^(?:\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d.*)?|\d\d:\d\d:\d\d(?:\.\d+)?)$/.test(value) &&
      Buffer.byteLength(value) <= MAX_CELL_BYTES) return value;
}

export function sampler(mode: "preview" | "profile", limit: number, estimate: number | null) {
  let names: string[] = [];
  let types: string[] = [];
  let seen = 0;
  let truncated = false;
  // MCP may encode the response as JSON text inside a JSON-RPC envelope.
  // Count escaped bytes as well as the outer wrapper, including row commas.
  const wireBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(JSON.stringify(value)));
  let budget = MAX_PREVIEW_PAYLOAD_BYTES - 512;
  let available = MAX_DISTINCT_BYTES;
  const rows: Cell[][] = [];
  const stats: { nulls: number; values: Map<string, Count>; min?: number | string; max?: number | string }[] = [];

  function headers(fields: string[], columnTypes: string[] = []) {
    if (names.length || fields.length > 4096 || fields.some(name => !name || Buffer.byteLength(name) > MAX_CELL_BYTES) ||
      new Set(fields.map(name => name.trim().toLowerCase())).size !== fields.length) throw new SamplingLimit();
    names = fields;
    types = columnTypes;
    if (mode === "preview") {
      budget -= wireBytes(names);
      if (budget < 0) throw new SamplingLimit();
    } else {
      for (const _ of fields) stats.push({ nulls: 0, values: new Map() });
    }
  }

  function row(raw: unknown[]) {
    if (seen >= limit || raw.length !== names.length) throw new SamplingLimit();
    seen++;
    if (mode === "preview") {
      if (budget < 0) return;
      const values = raw.map(value => {
        const original = scalar(value);
        const display = clipped(original);
        if (original !== display) truncated = true;
        return display;
      });
      budget -= wireBytes(values) + 1;
      if (budget < 0) truncated = true;
      else rows.push(values);
      return;
    }
    for (let i = 0; i < raw.length; i++) {
      const stat = stats[i];
      const v = scalar(raw[i]);
      if (v === null) { stat.nulls++; continue; }
      // Count before clipping: unequal long values may have identical first 512 bytes.
      const key = typeof v !== "string" ? typeof v + ":" + v
        : v.length <= 128 ? "s:" + v : "h:" + createHash("sha256").update(v).digest("base64");
      const existing = stat.values.get(key);
      if (existing) existing.count++;
      else {
        const value = clipped(v);
        available -= 128 + 2 * (key.length + String(value).length);
        if (available < 0) throw new SamplingLimit();
        stat.values.set(key, { value, count: 1 });
      }
      const comparable = extrema(v, types[i] ?? "");
      if (comparable !== undefined) {
        if (stat.min === undefined || comparable < stat.min) stat.min = comparable;
        if (stat.max === undefined || comparable > stat.max) stat.max = comparable;
      }
    }
  }

  function finish(): Profile | Preview {
    const count = seen < limit
      ? { rowCount: seen, rowCountEstimated: false }
      : { rowCount: Math.max(estimate ?? seen, seen), rowCountEstimated: true };
    if (mode === "preview") return { columns: names, rows, ...count, truncated: truncated || seen === limit };
    const columns = stats.map((stat, i) => ({
      name: names[i], nullCount: stat.nulls, nullRate: seen ? stat.nulls / seen : 0,
      approxDistinct: stat.values.size,
      isUniqueCandidate: seen > 0 && stat.nulls === 0 && stat.values.size === seen,
      topValues: [...stat.values.values()].sort((a, b) => b.count - a.count).slice(0, 5).map(item => item.value),
      ...(stat.min !== undefined ? { min: stat.min, max: stat.max } : {})
    }));
    return { sampledRows: seen, columns, ...count };
  }
  return { headers, row, finish };
}
