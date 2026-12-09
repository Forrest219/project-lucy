/**
 * REQ-0222 Task 1 — Doris/SelectDB external catalog Hive partition profile.
 *
 * Authority: docs/specs/lucy-20261209-doris-external-hive-partition-guard-spec.md D1/D2/D3
 *
 * One read-only `SHOW CREATE TABLE <catalog>.<db>.<table>` per table. The DDL
 * itself is the type evidence: only Hive-shaped DDL (`ROW FORMAT SERDE` /
 * `STORED AS`) with a top-level `PARTITIONED BY` section yields
 * partitioned/unpartitioned; everything else — non-Hive shape, empty output,
 * unbalanced parens, duplicate keys, driver failure, timeout, permission
 * denial, cancellation — maps to `unknown` and never throws. `unknown` is
 * never treated as unpartitioned.
 */

import {
  buildHivePartitionProfile,
  unpartitionedProfile,
  unknownPartitionProfile,
  type HivePartitionProfile
} from "./partition-profile";
import type { SqlResult } from "../ktx";

/** REQ-0222 Task 1 frozen statement budget (referenced by Task 2 batching). */
export const DORIS_PARTITION_PROFILE_STATEMENT_TIMEOUT_MS = 8000;

/** Closed, lowercase internal reason codes — never user-facing prose. */
export type DorisPartitionProfileFailureReason =
  | "signal_aborted"
  | "statement_failed"
  | "statement_timeout"
  | "ddl_unparseable";

export type DorisPartitionProfileResult =
  | { ok: true; profile: HivePartitionProfile }
  | { ok: false; reason: DorisPartitionProfileFailureReason; detail: string };

/**
 * The injected ability to run one whitelisted catalog statement. Matches the
 * `ExternalCatalogSession.run` / `runCatalogShow` shape so either path plugs
 * in unchanged (tests stub it directly).
 */
export type CatalogStatementRunner = {
  run(sql: string, options?: { timeoutMs?: number }): Promise<SqlResult>;
};

type ShowCreateTarget = { catalog: string; db: string; table: string };

type RawPartitionKey = { name: string; type?: string };

/**
 * Blank out every single-quoted string literal (backslash escapes and `''`
 * doubling included) so keywords inside COMMENT / TBLPROPERTIES / LOCATION /
 * SERDEPROPERTIES can never be mistaken for real DDL structure. A quote inside
 * a backticked identifier never opens a string. `keys` keeps identifiers
 * verbatim (they carry the key names); `structure` also blanks identifier
 * contents (`` escapes included) so names can never look like keywords or
 * parens. Both keep every offset of the original DDL.
 */
function maskDdl(ddl: string): { keys: string; structure: string } {
  const keys = ddl.split("");
  const structure = ddl.split("");
  const blank = (index: number, both: boolean) => {
    if (both) keys[index] = " ";
    structure[index] = " ";
  };
  let inSingle = false;
  let inBacktick = false;
  for (let index = 0; index < ddl.length; index += 1) {
    const char = ddl[index];
    if (inSingle) {
      blank(index, true);
      if (char === "\\") {
        if (index + 1 < ddl.length) blank(index + 1, true);
        index += 1;
        continue;
      }
      if (char === "'" && ddl[index + 1] === "'") {
        blank(index + 1, true);
        index += 1;
        continue;
      }
      if (char === "'") inSingle = false;
      continue;
    }
    if (inBacktick) {
      if (char === "`" && ddl[index + 1] === "`") {
        blank(index, false);
        blank(index + 1, false);
        index += 1;
        continue;
      }
      if (char === "`") inBacktick = false;
      else blank(index, false);
      continue;
    }
    if (char === "`") {
      inBacktick = true;
      continue;
    }
    if (char === "'") {
      inSingle = true;
      blank(index, true);
    }
  }
  return { keys: keys.join(""), structure: structure.join("") };
}

/** Top-level (paren depth 0, outside strings) occurrence of a needle. */
function topLevelIndexOf(masked: string, needle: RegExp): { index: number; end: number } | null {
  const regex = new RegExp(needle.source, needle.flags.includes("g") ? needle.flags : `${needle.flags}g`);
  while (true) {
    const match = regex.exec(masked);
    if (!match) return null;
    let depth = 0;
    let balanced = true;
    for (const char of masked.slice(0, match.index)) {
      if (char === "(") depth += 1;
      if (char === ")") {
        depth -= 1;
        if (depth < 0) balanced = false;
      }
    }
    if (balanced && depth === 0) return { index: match.index, end: match.index + match[0].length };
  }
}

/** Parse one `name [type]` segment; null when the segment is malformed. */
function parseKeySegment(segment: string): RawPartitionKey | null {
  const text = segment.trim();
  if (!text) return null;
  if (text[0] === "`") {
    // Walk to the real closing backtick, treating `` as an escaped quote.
    let cursor = 1;
    while (cursor < text.length) {
      if (text[cursor] !== "`") {
        cursor += 1;
        continue;
      }
      if (text[cursor + 1] === "`") {
        cursor += 2;
        continue;
      }
      break;
    }
    if (cursor >= text.length) return null;
    const name = text.slice(1, cursor).replace(/``/g, "`").trim();
    if (!name) return null;
    return { name, type: text.slice(cursor + 1).trim() || undefined };
  }
  const [name, ...rest] = text.split(/\s+/);
  if (!name) return null;
  return { name, type: rest.join(" ") || undefined };
}

/**
 * Extract ordered partition keys from the top-level `PARTITIONED BY (…)`
 * section of the masked DDL. Null when the section never closes, a segment is
 * empty, or a backticked name is unterminated.
 */
function parsePartitionedKeys(masked: string, sectionEnd: number): RawPartitionKey[] | null {
  const open = masked.indexOf("(", sectionEnd);
  if (open === -1) return null;
  const keys: RawPartitionKey[] = [];
  let depth = 1;
  let segment = "";
  let inBacktick = false;
  for (let index = open + 1; index < masked.length; index += 1) {
    const char = masked[index];
    if (inBacktick) {
      segment += char;
      if (char === "`") {
        if (masked[index + 1] === "`") {
          segment += masked[index + 1];
          index += 1;
        } else {
          inBacktick = false;
        }
      }
      continue;
    }
    if (char === "`") {
      inBacktick = true;
      segment += char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        const key = parseKeySegment(segment);
        if (segment.trim() && !key) return null;
        if (key) keys.push(key);
        return keys;
      }
    }
    if (char === "," && depth === 1) {
      const key = parseKeySegment(segment);
      if (!key) return null;
      keys.push(key);
      segment = "";
      continue;
    }
    segment += char;
  }
  return null; // never closed / unbalanced
}

/**
 * Pure DDL classifier. Hive shape is the type evidence; the top-level
 * partition section decides the status. Any inconsistency → `unknown`.
 */
export function parseDorisDdlPartitionProfile(ddl: string | null | undefined): HivePartitionProfile {
  if (!ddl || !ddl.trim()) return unknownPartitionProfile();
  const masked = maskDdl(ddl);
  const hiveShaped =
    /\bROW\s+FORMAT\s+SERDE\b/i.test(masked.structure) || /\bSTORED\s+AS\b/i.test(masked.structure);
  if (!hiveShaped) return unknownPartitionProfile();
  const section = topLevelIndexOf(masked.structure, /\bPARTITIONED\s+BY\b/i);
  if (!section) return unpartitionedProfile();
  const keys = parsePartitionedKeys(masked.keys, section.end);
  if (!keys || keys.length === 0) return unknownPartitionProfile();
  const result = buildHivePartitionProfile(
    keys.map((key, position) => ({ name: key.name, position, type: key.type ?? "string" }))
  );
  return result.ok ? result.profile : unknownPartitionProfile();
}

/**
 * Doris answers `SHOW CREATE TABLE` as one row `[Table, Create Table]`; pick the
 * DDL by header name, falling back to the last column (never the table name).
 */
function extractCreateTableDdl(json: unknown): string {
  const payload = json as { headers?: unknown; rows?: unknown } | null;
  const row = Array.isArray(payload?.rows) ? (payload.rows[0] as unknown) : null;
  if (!Array.isArray(row) || row.length === 0) return "";
  const headers = Array.isArray(payload?.headers) ? payload.headers : [];
  const named = headers.findIndex((header) => typeof header === "string" && /^create\s+table$/i.test(header));
  const cell = row[named >= 0 ? named : row.length - 1];
  return typeof cell === "string" ? cell : "";
}

/**
 * Run one whitelisted `SHOW CREATE TABLE`, then classify the DDL. Never
 * throws: every failure path returns a closed reason code so later tasks can
 * surface it without leaking driver messages.
 */
export async function readPartitionProfile(
  runner: CatalogStatementRunner,
  target: ShowCreateTarget,
  timeoutMs: number = DORIS_PARTITION_PROFILE_STATEMENT_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<DorisPartitionProfileResult> {
  if (signal?.aborted) {
    return { ok: false, reason: "signal_aborted", detail: "aborted before the statement was issued" };
  }
  const quote = (part: string) => `\`${part.replace(/`/g, "``")}\``;
  const sql = `SHOW CREATE TABLE ${quote(target.catalog)}.${quote(target.db)}.${quote(target.table)}`;
  let answer: SqlResult;
  try {
    answer = await runner.run(sql, { timeoutMs });
  } catch (error) {
    return {
      ok: false,
      reason: "statement_failed",
      detail: error instanceof Error ? error.message : "runner threw"
    };
  }
  if (signal?.aborted) {
    return { ok: false, reason: "signal_aborted", detail: "aborted while the statement was in flight" };
  }
  if (!answer.ok) {
    return {
      ok: false,
      reason: /timed out/i.test(answer.stderr) ? "statement_timeout" : "statement_failed",
      detail: answer.stderr || "statement failed"
    };
  }
  const ddlText = extractCreateTableDdl(answer.json);
  const profile = parseDorisDdlPartitionProfile(ddlText);
  if (profile.status === "unknown") {
    return { ok: false, reason: "ddl_unparseable", detail: "DDL did not yield a trusted partition profile" };
  }
  return { ok: true, profile };
}
