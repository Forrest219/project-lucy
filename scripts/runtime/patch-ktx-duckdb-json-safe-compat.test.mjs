import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const SCRIPT = fileURLToPath(new URL("./patch-ktx-duckdb-json-safe-compat.cjs", import.meta.url));
const MARKER = "lucy-duckdb-json-safe-compat";

const ORIGINAL_KTX_SOURCE = `const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
export function jsonSafeBigint(value) {
    return value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT ? Number(value) : value.toString();
}
export function toJsonSafeRows(rows) {
    return rows.map((row) => row.map((cell) => (typeof cell === 'bigint' ? jsonSafeBigint(cell) : cell)));
}
`;

function runPatch(filePath) {
  return spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, KTX_DUCKDB_JSON_SAFE_PATH: filePath },
    encoding: "utf8"
  });
}

test("patches duckdb-json-safe.js and safely converts DuckDB Decimal/Timestamp/nested BigInt values", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-duckdb-json-patch-"));
  const filePath = path.join(dir, "duckdb-json-safe.mjs");
  await writeFile(filePath, ORIGINAL_KTX_SOURCE, "utf8");
  try {
    const result = runPatch(filePath);
    assert.equal(result.status, 0, result.stderr);
    const patched = await readFile(filePath, "utf8");
    assert.ok(patched.includes(MARKER));

    const mod = await import(`${pathToFileURL(filePath).href}?t=${Date.now()}`);

    class DuckDBDecimalValue {
      constructor(value, width, scale) {
        this.value = value;
        this.width = width;
        this.scale = scale;
      }
      toDouble() {
        return Number(this.value) / 10 ** this.scale;
      }
      toString() {
        const sign = this.value < 0n ? "-" : "";
        const abs = (this.value < 0n ? -this.value : this.value).toString().padStart(this.scale + 1, "0");
        const split = abs.length - this.scale;
        return `${sign}${abs.slice(0, split)}.${abs.slice(split)}`;
      }
    }
    class DuckDBTimestampValue {
      constructor(micros) {
        this.micros = micros;
      }
      toString() {
        return "2026-01-01 00:00:00";
      }
    }
    class DuckDBStructValue {
      constructor(entries) {
        this.entries = entries;
      }
      toString() {
        return "[struct]";
      }
    }
    class DuckDBListValue {
      constructor(items) {
        this.items = items;
      }
      toString() {
        return "[list]";
      }
    }

    const rows = [[
      6n,
      9007199254740993n,
      new DuckDBDecimalValue(60000n, 38, 2),
      new DuckDBDecimalValue(12345678901234567890n, 38, 2),
      new DuckDBTimestampValue(1767225600000000n),
      new DuckDBListValue([1n, new DuckDBDecimalValue(10050n, 18, 2)]),
      new DuckDBStructValue({ ts: new DuckDBTimestampValue(1767225600000000n), amt: 42n }),
      null
    ]];

    const safe = mod.toJsonSafeRows(rows);
    const json = JSON.stringify(safe);
    const parsed = JSON.parse(json);
    assert.deepEqual(parsed, [[
      6,
      "9007199254740993",
      600,
      "123456789012345678.90",
      "2026-01-01 00:00:00",
      [1, 100.5],
      { ts: "2026-01-01 00:00:00", amt: 42 },
      null
    ]]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("is idempotent when marker is already present", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-duckdb-json-patch-"));
  const filePath = path.join(dir, "duckdb-json-safe.js");
  await writeFile(filePath, ORIGINAL_KTX_SOURCE, "utf8");
  try {
    const first = runPatch(filePath);
    assert.equal(first.status, 0, first.stderr);
    const afterFirst = await readFile(filePath, "utf8");
    const second = runPatch(filePath);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /already patched/);
    assert.equal(await readFile(filePath, "utf8"), afterFirst);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fails loudly when target block is missing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-duckdb-json-patch-"));
  const filePath = path.join(dir, "duckdb-json-safe.js");
  await writeFile(filePath, "export function toJsonSafeRows(rows) { return rows; }\n", "utf8");
  try {
    const result = runPatch(filePath);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /target block not found/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
