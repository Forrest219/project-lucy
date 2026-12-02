#!/usr/bin/env node
/**
 * REQ-0126 / SC-13 — query-bind contract lint (Wave 1 doc＋anti-fuse vocabulary).
 * npm: lint:query-bind-contract
 * Mount: pre-push / CI job `query-bind-contract` (Plan Task 4).
 *
 * Before runtime implementation lands, this gate locks Spec vocabulary and
 * forbids documenting connection/schema-wide query fuse as allowed behavior.
 * After implementation, extend to scan semantic-checks / mcp-proxy for fuse APIs.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const specRel = "docs/specs/lucy-20261128-semantic-query-bind-guard-spec.md";
const codes = [
  "QUERY_BIND_REF_UNKNOWN",
  "QUERY_BIND_MANIFEST_EXPR",
  "QUERY_BIND_DIALECT_HINT",
  "QUERY_BIND_IMPORT_DROPPED",
  "QUERY_BIND_TABLE_MISSING",
  "QUERY_BIND_COLUMN_MISSING",
  "QUERY_BIND_ACK_REQUIRED",
  "acknowledgeQueryBindRisk"
];
const bannedPhrases = [
  "整 Schema 拒查作为默认门禁",
  "连接级 query 熔断为默认",
  "SCHEMA_QUERY_FUSE"
];

const failures = [];
const specPath = path.join(root, specRel);
let text;
try {
  text = readFileSync(specPath, "utf8");
} catch (error) {
  failures.push(`missing ${specRel}: ${error instanceof Error ? error.message : error}`);
  text = "";
}
for (const code of codes) {
  if (text && !text.includes(code)) failures.push(`${specRel} missing required token: ${code}`);
}
for (const phrase of bannedPhrases) {
  if (text.includes(phrase)) failures.push(`${specRel} contains banned fuse phrase: ${phrase}`);
}
if (!/不得\*{0,2}连坐|禁止连坐/.test(text)) {
  failures.push(`${specRel} must retain blast-radius non-cascade language`);
}

if (failures.length > 0) {
  console.error(`[lint:query-bind-contract] FAIL (${failures.length})`);
  for (const line of failures) console.error(`  - ${line}`);
  process.exit(1);
}
console.log("[lint:query-bind-contract] PASS");
