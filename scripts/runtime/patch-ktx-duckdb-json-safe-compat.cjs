#!/usr/bin/env node
/**
 * Patch @kaelio/ktx shared DuckDB JSON-safe row converter:
 * KTX 0.16.0's `toJsonSafeRows` only converts top-level `bigint` cells, while
 * `@duckdb/node-api` `reader.getRows()` returns `DuckDBDecimalValue` (`value: bigint`),
 * `DuckDBTimestampValue` (`micros: bigint`), `DuckDBTimeValue`, `DuckDBIntervalValue`,
 * `DuckDBUUIDValue`, `DuckDBListValue`, `DuckDBStructValue`, etc., causing
 * `JSON.stringify` inside KTX `sl_query` / MCP responses to throw
 * "Do not know how to serialize a BigInt".
 *
 * Idempotent — safe to run on every image build.
 */
const fs = require("fs");
const path = require("path");

const MARKER = "lucy-duckdb-json-safe-compat";
const TARGET_BLOCK = `export function toJsonSafeRows(rows) {
    return rows.map((row) => row.map((cell) => (typeof cell === 'bigint' ? jsonSafeBigint(cell) : cell)));
}`;

const REPLACEMENT_BLOCK = `function jsonSafeDuckDbValue(cell) {
    if (cell === null || cell === undefined) {
        return cell;
    }
    if (typeof cell === 'bigint') {
        return jsonSafeBigint(cell);
    }
    if (typeof cell !== 'object') {
        return cell;
    }
    if (cell instanceof Date) {
        return cell.toISOString();
    }
    if (Array.isArray(cell)) {
        return cell.map((item) => jsonSafeDuckDbValue(item));
    }
    if (typeof Buffer !== 'undefined' && (Buffer.isBuffer(cell) || cell instanceof Uint8Array)) {
        return Buffer.from(cell).toString('base64');
    }
    const ctorName = cell.constructor && cell.constructor.name;
    if (
        ctorName === 'DuckDBDecimalValue'
        || (typeof cell.value === 'bigint' && typeof cell.scale === 'number' && typeof cell.toDouble === 'function')
    ) {
        return cell.value >= MIN_SAFE_BIGINT && cell.value <= MAX_SAFE_BIGINT
            ? cell.toDouble()
            : cell.toString();
    }
    if (ctorName === 'DuckDBListValue' || ctorName === 'DuckDBArrayValue' || Array.isArray(cell.items)) {
        return cell.items.map((item) => jsonSafeDuckDbValue(item));
    }
    if (ctorName === 'DuckDBMapValue' && Array.isArray(cell.entries)) {
        return cell.entries.map((entry) => ({
            key: jsonSafeDuckDbValue(entry.key),
            value: jsonSafeDuckDbValue(entry.value),
        }));
    }
    if (ctorName === 'DuckDBStructValue' && cell.entries && typeof cell.entries === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(cell.entries)) {
            out[k] = jsonSafeDuckDbValue(v);
        }
        return out;
    }
    if (ctorName === 'DuckDBUnionValue' && 'tag' in cell && 'value' in cell) {
        return { tag: cell.tag, value: jsonSafeDuckDbValue(cell.value) };
    }
    const proto = Object.getPrototypeOf(cell);
    if (
        proto
        && proto !== Object.prototype
        && Object.prototype.hasOwnProperty.call(proto, 'toString')
        && typeof cell.toString === 'function'
    ) {
        return cell.toString();
    }
    const out = {};
    for (const [k, v] of Object.entries(cell)) {
        out[k] = jsonSafeDuckDbValue(v);
    }
    return out;
}
export function toJsonSafeRows(rows) {
    return rows.map((row) => row.map((cell) => jsonSafeDuckDbValue(cell)));
} /* ${MARKER} */`;

function resolveTargetPath() {
  const envPath = process.env.KTX_DUCKDB_JSON_SAFE_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = [
    "/usr/local/lib/node_modules/@kaelio/ktx/dist/connectors/shared/duckdb-json-safe.js",
    path.join(
      process.env.HOME || "",
      ".npm-global/lib/node_modules/@kaelio/ktx/dist/connectors/shared/duckdb-json-safe.js"
    )
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  try {
    const pkgJson = require.resolve("@kaelio/ktx/package.json");
    return path.join(path.dirname(pkgJson), "dist/connectors/shared/duckdb-json-safe.js");
  } catch {
    return null;
  }
}

function main() {
  const targetPath = resolveTargetPath();
  if (!targetPath) {
    console.error("patch-ktx-duckdb-json-safe-compat: duckdb-json-safe.js not found");
    process.exit(1);
  }

  const text = fs.readFileSync(targetPath, "utf8");
  if (text.includes(MARKER)) {
    console.log(`patch-ktx-duckdb-json-safe-compat: already patched (${targetPath})`);
    return;
  }
  if (!text.includes(TARGET_BLOCK)) {
    console.error(
      `patch-ktx-duckdb-json-safe-compat: target block not found in ${targetPath}`
    );
    process.exit(1);
  }

  fs.writeFileSync(targetPath, text.replace(TARGET_BLOCK, REPLACEMENT_BLOCK), "utf8");
  console.log(`patch-ktx-duckdb-json-safe-compat: patched ${targetPath}`);
}

main();
