/**
 * Access-map ↔ audit-log echo filters (Spec lucy-20261102-access-map-audit-echo).
 *
 * Strict URL allowlists live here so access-map does **not** reuse audit's
 * parseInquiryKindFilter / parseAccessGradeFilter — those fall back to defaults
 * on illegal values. Classification itself reuses inquiryKindOfTurn /
 * inquiryKindMatches / accessGrade — no second enum of kinds or grades.
 */
import {
  inquiryKindMatches,
  inquiryKindOfTurn,
  type InquiryKindFilter
} from "./audit-inquiry-kind.js";
import {
  INFERRED_TURN_REBUILD_LOOKBACK_HOURS
} from "../proxy/audit.js";
import { refreshInferredStaleUsers } from "./inferred-turn-maintainer.js";
import { accessGrade } from "../proxy/usage-classification.js";
import { isAccessMapAllowedOutcome } from "./access-map-outcome.js";

export type AccessMapInquiryKind = InquiryKindFilter;

/** Spec §5.3 accessGrade URL values (same vocabulary as audit; illegal → 400). */
export type AccessMapAccessGradeFilter =
  | "exclude_connect"
  | "all"
  | "connect"
  | "browse"
  | "prepare"
  | "ask"
  | "query"
  | "control"
  | "unclassified";

export const ACCESS_MAP_DEFAULT_INQUIRY_KIND: InquiryKindFilter = "management";
export const ACCESS_MAP_DEFAULT_ACCESS_GRADE: AccessMapAccessGradeFilter = "exclude_connect";

const INQUIRY_KIND_URL_VALUES = new Set<string>([
  "management",
  "real",
  "unreported_query",
  "session_visit",
  "all"
]);

const ACCESS_GRADE_URL_VALUES = new Set<string>([
  "exclude_connect",
  "all",
  "connect",
  "browse",
  "prepare",
  "ask",
  "query",
  "control",
  "unclassified"
]);

export function isInquiryKindFilterParam(raw: string): raw is InquiryKindFilter {
  return INQUIRY_KIND_URL_VALUES.has(raw);
}

export function isAccessGradeFilterParam(raw: string): raw is AccessMapAccessGradeFilter {
  return ACCESS_GRADE_URL_VALUES.has(raw);
}

/** Same grade-filter semantics as audit.ts (exclude_connect / exact / all). */
export function passesAccessGrade(tool: string | null | undefined, filter: string): boolean {
  if (filter === "all") return true;
  const grade = accessGrade(tool);
  if (filter === "exclude_connect") return grade !== "connect";
  return grade === filter;
}

export type EchoTurn = {
  source: "reported" | "inferred";
  questionSource?: string | null;
  questionSummary?: string | null;
};

export type EchoCandidateRow = {
  id: string;
  tool: string | null;
  outcome: string;
  lucyTurnId: string | null;
  userId: string;
};

export type EchoFilter = {
  window: { startIso: string; endIso: string };
  /** Spec 20261105：硬锁已确认关联。 */
  trust: "confirmed";
  inquiryKind: InquiryKindFilter;
  accessGrade: string;
  tokenLabel: string | null;
};

export type BandED = {
  B: Set<string>;
  E: Set<string>;
  D: Set<string>;
};

// A structural duck type on purpose: the production code must not depend on
// better-sqlite3's generic types. The methods are declared in METHOD syntax on
// purpose — method parameters are compared bivariantly, so a better-sqlite3
// `Statement` (whose `all`/`get` carry their own bind-parameter generics) is
// still assignable here. A property-style signature would reject the real
// `Database` and push the cast onto every caller.
type EchoDb = {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
};

export type EchoRebuildFn = (input: { db: EchoDb; userIds: string[] }) => Promise<void>;

/** Injected-DB no-op rebuild (owns its own inferred_* rows); ignores `userIds`. */
export const NOOP_INQUIRY_REBUILD: EchoRebuildFn = async () => undefined;

/** Batch size for chunked IN (...) turn resolution (keeps SQLite bindings bounded). */
export const RESOLVE_TURNS_CHUNK_SIZE = 2000;

function chunkList<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/** Production rebuild: same prep as audit inquiry list (per-user inferred turns). */
export async function defaultEnsureInquiryRebuild(input: {
  db: EchoDb;
  userIds: string[];
}): Promise<void> {
  void input.db;
  void input.userIds; // freshness is by watermark, not by "every user in the window" (P1-33 / F-2)
  await refreshInferredStaleUsers();
}

/**
 * D6 resolveTurn: non-empty lucy_turn_id → conversation_turns;
 * else inferred_turn_access_logs → inferred_turns. No other correlation.
 */
export function resolveTurn(
  row: { id: string; lucyTurnId: string | null },
  db: EchoDb
): EchoTurn | null {
  const explicit = typeof row.lucyTurnId === "string" ? row.lucyTurnId.trim() : "";
  if (explicit) {
    const turn = db
      .prepare(
        `SELECT question_source, question_summary
         FROM conversation_turns WHERE turn_id = ?`
      )
      .get(explicit) as
      | { question_source: string | null; question_summary: string | null }
      | undefined;
    if (!turn) return null;
    return {
      source: "reported",
      questionSource: turn.question_source,
      questionSummary: turn.question_summary
    };
  }

  const numericId = Number(row.id);
  if (!Number.isFinite(numericId)) return null;
  const link = db
    .prepare(
      `SELECT inferred_turn_id FROM inferred_turn_access_logs
       WHERE access_log_id = ? LIMIT 1`
    )
    .get(numericId) as { inferred_turn_id: string } | undefined;
  if (!link?.inferred_turn_id) return null;

  const inferred = db
    .prepare(
      `SELECT question_summary FROM inferred_turns WHERE inferred_turn_id = ?`
    )
    .get(link.inferred_turn_id) as { question_summary: string | null } | undefined;
  if (!inferred) return null;
  return {
    source: "inferred",
    questionSummary: inferred.question_summary
  };
}

/**
 * Batch equivalent of `resolveTurn` — resolves many call rows with O(chunks)
 * SQL queries instead of O(N) per-row lookups.
 *
 * Semantics match `resolveTurn` exactly:
 * - non-empty explicit `lucyTurnId` → `conversation_turns` (source: "reported")
 * - otherwise numeric `id` → `inferred_turn_access_logs` → `inferred_turns`
 *   (source: "inferred")
 * - missing turn/link → null
 *
 * Result is keyed by `row.id`; duplicate ids resolve once using the first row
 * (matching the provider's existing `inquiryCache` first-wins behavior).
 */
export function resolveTurnsBatch(
  rows: ReadonlyArray<{ id: string; lucyTurnId: string | null }>,
  db: EchoDb
): Map<string, EchoTurn | null> {
  const result = new Map<string, EchoTurn | null>();
  const unique: Array<{ id: string; lucyTurnId: string | null }> = [];
  for (const row of rows) {
    const key = String(row.id);
    if (result.has(key)) continue;
    result.set(key, null);
    unique.push(row);
  }
  if (unique.length === 0) return result;

  const explicitByCallId = new Map<string, string>();
  const numericByCallId = new Map<string, number>();
  const explicitTurnIds = new Set<string>();
  const numericCallIds: number[] = [];

  for (const row of unique) {
    const key = String(row.id);
    const explicit = typeof row.lucyTurnId === "string" ? row.lucyTurnId.trim() : "";
    if (explicit) {
      explicitByCallId.set(key, explicit);
      explicitTurnIds.add(explicit);
      continue;
    }
    const numericId = Number(row.id);
    if (!Number.isFinite(numericId)) continue;
    numericByCallId.set(key, numericId);
    numericCallIds.push(numericId);
  }

  const reportedTurns = new Map<string, EchoTurn>();
  for (const chunk of chunkList([...explicitTurnIds], RESOLVE_TURNS_CHUNK_SIZE)) {
    const rowsOut = db
      .prepare(
        `SELECT turn_id, question_source, question_summary
         FROM conversation_turns
         WHERE turn_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(chunk)) as Array<{
      turn_id: string;
      question_source: string | null;
      question_summary: string | null;
    }>;
    for (const turn of rowsOut) {
      reportedTurns.set(String(turn.turn_id), {
        source: "reported",
        questionSource: turn.question_source ?? null,
        questionSummary: turn.question_summary ?? null
      });
    }
  }

  // Original `WHERE access_log_id = ? LIMIT 1` uses idx_ital_access_log and
  // returns the lowest rowid per access_log_id; keep the same selection order.
  const inferredTurnIdByCallId = new Map<number, string>();
  for (const chunk of chunkList(numericCallIds, RESOLVE_TURNS_CHUNK_SIZE)) {
    const links = db
      .prepare(
        `SELECT access_log_id, inferred_turn_id
         FROM inferred_turn_access_logs
         WHERE access_log_id IN (SELECT value FROM json_each(?))
         ORDER BY access_log_id ASC, rowid ASC`
      )
      .all(JSON.stringify(chunk)) as Array<{
      access_log_id: number;
      inferred_turn_id: string;
    }>;
    for (const link of links) {
      const accessLogId = Number(link.access_log_id);
      if (!Number.isFinite(accessLogId)) continue;
      if (!inferredTurnIdByCallId.has(accessLogId)) {
        inferredTurnIdByCallId.set(accessLogId, String(link.inferred_turn_id));
      }
    }
  }

  const inferredSummaries = new Map<string, string | null>();
  const inferredIds = [...new Set([...inferredTurnIdByCallId.values()])];
  for (const chunk of chunkList(inferredIds, RESOLVE_TURNS_CHUNK_SIZE)) {
    const inferredRows = db
      .prepare(
        `SELECT inferred_turn_id, question_summary
         FROM inferred_turns
         WHERE inferred_turn_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(chunk)) as Array<{
      inferred_turn_id: string;
      question_summary: string | null;
    }>;
    for (const turn of inferredRows) {
      inferredSummaries.set(String(turn.inferred_turn_id), turn.question_summary ?? null);
    }
  }

  for (const row of unique) {
    const key = String(row.id);
    const explicit = explicitByCallId.get(key);
    if (explicit) {
      result.set(key, reportedTurns.get(explicit) ?? null);
      continue;
    }
    const numericId = numericByCallId.get(key);
    if (numericId === undefined) continue;
    const inferredTurnId = inferredTurnIdByCallId.get(numericId);
    if (!inferredTurnId) continue;
    if (!inferredSummaries.has(inferredTurnId)) continue;
    result.set(key, {
      source: "inferred",
      questionSummary: inferredSummaries.get(inferredTurnId) ?? null
    });
  }

  return result;
}

/** Probe for an index so `INDEXED BY` is only emitted when it actually exists. */
export function sqliteHasIndex(db: EchoDb, name: string): boolean {
  try {
    return (
      db
        .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'index' AND name = ? LIMIT 1")
        .get(name) !== undefined
    );
  } catch {
    return false;
  }
}

function collectWindowUserIds(db: EchoDb, startIso: string): string[] {
  const cutoff = new Date(
    Date.now() - INFERRED_TURN_REBUILD_LOOKBACK_HOURS * 60 * 60 * 1000
  ).toISOString();
  const since = startIso < cutoff ? startIso : cutoff;
  const rows = db
    .prepare(`SELECT DISTINCT user_id FROM access_log WHERE ts >= ?`)
    .all(since) as Array<{ user_id: string }>;
  return rows
    .map((row) => row.user_id)
    .filter((id): id is string => typeof id === "string" && id.trim().length > 0);
}

/**
 * Load candidate access_log rows that already have ≥1 access_log_sources row,
 * half-open window, trust, and optional token — before inquiryKind / accessGrade.
 */
export function loadCandidateRowsWithSources(
  f: EchoFilter,
  db: EchoDb,
  association: "confirmed" | "unconfirmed" = "confirmed"
): EchoCandidateRow[] {
  // 两个片段都是常量，不拼接外部输入。token 过滤按需拼接：
  // `(? IS NULL OR al.token_label = ?)` 会阻止 SQLite 使用 idx_al_ts 时间范围索引。
  // `IS NOT 'confirmed'` is true for NULL and any non-confirmed value (same
  // semantics as `IS NULL OR <> 'confirmed'`) and lets SQLite use
  // `idx_al_assoc_ts (association_status, ts, id)` instead of a heap scan.
  const associationClause =
    association === "confirmed"
      ? "al.association_status = 'confirmed'"
      : "al.association_status IS NOT 'confirmed'";
  const tokenClause = f.tokenLabel !== null ? " AND al.token_label = ?" : "";
  const params: unknown[] = [f.window.startIso, f.window.endIso];
  if (f.tokenLabel !== null) params.push(f.tokenLabel);
  // ASPG-08: `idx_al_assoc_ts (association_status, ts, id)` gives an equality
  // seek on the leading column ONLY for `= 'confirmed'`. `IS NOT 'confirmed'`
  // cannot seek that column, so forcing it scans the whole 1M-entry index;
  // unconfirmed must instead drive from `idx_al_ts (ts)` for the [start, end)
  // range. Only emit the matching hint when the index actually exists.
  const indexHint =
    association === "confirmed"
      ? sqliteHasIndex(db, "idx_al_assoc_ts")
        ? " INDEXED BY idx_al_assoc_ts"
        : ""
      : sqliteHasIndex(db, "idx_al_ts")
        ? " INDEXED BY idx_al_ts"
        : "";
  // `EXISTS` keeps the dedupe semantics of the old JOIN + DISTINCT while
  // letting SQLite drive from idx_al_ts (DISTINCT/GROUP BY over the join made
  // the planner fall back to a full SCAN of access_log).
  const rows = db
    .prepare(
      `SELECT al.id AS call_id, al.user_id, al.tool, al.outcome, al.lucy_turn_id
       FROM access_log al${indexHint}
       WHERE al.ts >= ? AND al.ts < ?
         AND ${associationClause}${tokenClause}
         AND EXISTS (
           SELECT 1 FROM access_log_sources als WHERE als.access_log_id = al.id
         )`
    )
    .all(...params) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.call_id ?? ""),
    userId: String(row.user_id ?? ""),
    tool: typeof row.tool === "string" ? row.tool : null,
    outcome: String(row.outcome ?? ""),
    lucyTurnId:
      typeof row.lucy_turn_id === "string" && row.lucy_turn_id.trim()
        ? row.lucy_turn_id.trim()
        : null
  }));
}

export type BuildBandEDResult =
  | { ok: true; band: BandED }
  | { ok: false; reason: string };

/**
 * Run the D6 inquiry rebuild preparation step (writes to audit.db, so it must
 * stay outside the read-only worker). Returns the same failure reason as
 * `buildBandED`.
 */
export async function runAccessMapInquiryRebuild(
  f: EchoFilter,
  db: EchoDb,
  ensureInquiryRebuild?: EchoRebuildFn
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const ensure = ensureInquiryRebuild ?? defaultEnsureInquiryRebuild;
  try {
    // REQ-0314 PR2 ASPG-08: the production default rebuild (and the injected-DB
    // no-op) is watermark-driven and ignores `userIds`. Collecting
    // `SELECT DISTINCT user_id ... WHERE ts >= ?` on the 2C/2Gi scale DB ran a
    // 250k-row synchronous scan on the main event loop before the read-only
    // worker was even dispatched (stalling `/api/livez`). Only an injected
    // rebuild hook that actually consumes userIds pays for collection.
    const consumesUserIds =
      ensureInquiryRebuild !== undefined && ensureInquiryRebuild !== NOOP_INQUIRY_REBUILD;
    const userIds = consumesUserIds ? collectWindowUserIds(db, f.window.startIso) : [];
    await ensure({ db, userIds });
    return { ok: true };
  } catch {
    return { ok: false, reason: "问询关联重建失败，访问层不可用" };
  }
}

/**
 * Pure B / E / D aggregation **without** the rebuild side effect.
 * Safe to run inside the read-only worker (or in-process fallback after the
 * rebuild step already completed).
 */
export function computeBandED(f: EchoFilter, db: EchoDb): BandED {
  const B = new Set<string>();
  const E = new Set<string>();
  const D = new Set<string>();
  const candidates = loadCandidateRowsWithSources(f, db);
  // ASPG-08: accessGrade is a pure per-row check — drop ineligible rows before
  // the batched turn lookup so large windows don't resolve turns they discard.
  const eligible = candidates.filter(
    (row) => row.id && passesAccessGrade(row.tool, f.accessGrade)
  );
  const turnsById =
    f.inquiryKind === "all"
      ? null
      : resolveTurnsBatch(
          eligible.map((row) => ({ id: row.id, lucyTurnId: row.lucyTurnId })),
          db
        );

  for (const row of eligible) {
    if (f.inquiryKind !== "all") {
      const turn = turnsById?.get(row.id) ?? null;
      if (turn == null) continue;
      if (!inquiryKindMatches(inquiryKindOfTurn(turn), f.inquiryKind)) continue;
    }
    B.add(row.id);
    if (isAccessMapAllowedOutcome(row.outcome)) E.add(row.id);
    else D.add(row.id);
  }

  return { B, E, D };
}

/**
 * Spec §6 buildBandED: B / E / D after D6 association + inquiryKind + accessGrade.
 * Path build consumes E only; deniedCalls = |D|; meta.echo.enteringAllowCallCount = |E|.
 */
export async function buildBandED(
  f: EchoFilter,
  db: EchoDb,
  options?: { ensureInquiryRebuild?: EchoRebuildFn }
): Promise<BuildBandEDResult> {
  const rebuild = await runAccessMapInquiryRebuild(f, db, options?.ensureInquiryRebuild);
  if (!rebuild.ok) return { ok: false, reason: rebuild.reason };
  return { ok: true, band: computeBandED(f, db) };
}

/**
 * Spec lucy-20261117-access-map-sankey-restoration A3：
 * 窗口内带表来源、但关联未确认的去重调用数（同窗、同问询种类、同访问等级；不分允许／拒绝）。
 * 只读披露：这些调用**不**进入 B／E／D，也不改访问路径。
 */
export function countUnconfirmedCalls(f: EchoFilter, db: EchoDb): number {
  const ids = new Set<string>();
  const candidates = loadCandidateRowsWithSources(f, db, "unconfirmed");
  // ASPG-08: filter accessGrade before resolving turns (83k-row windows used to
  // resolve every unconfirmed row before discarding grade-ineligible ones).
  const eligible = candidates.filter(
    (row) => row.id && passesAccessGrade(row.tool, f.accessGrade)
  );
  const turnsById =
    f.inquiryKind === "all"
      ? null
      : resolveTurnsBatch(
          eligible.map((row) => ({ id: row.id, lucyTurnId: row.lucyTurnId })),
          db
        );
  for (const row of eligible) {
    if (f.inquiryKind !== "all") {
      const turn = turnsById?.get(row.id) ?? null;
      if (turn == null) continue;
      if (!inquiryKindMatches(inquiryKindOfTurn(turn), f.inquiryKind)) continue;
    }
    ids.add(row.id);
  }
  return ids.size;
}
