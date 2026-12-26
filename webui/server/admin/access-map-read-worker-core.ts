/**
 * REQ-0314 T6 — pure read core for `/admin/access-map`.
 *
 * Runs the heavy audit-DB read phase:
 *  - B / E / D band aggregation (no rebuild side effect)
 *  - unconfirmed-call count
 *  - access_log JOIN access_log_sources row load
 *  - batch inquiryKind resolution (no per-row N+1 `resolveTurn`)
 *  - credential call-count aggregation
 *  - permission snapshot preload
 *
 * It is deliberately free of writes, HMAC keys, and SecurityStore handles so
 * the read-only Worker can open the audit SQLite file with
 * `{ readonly: true, fileMustExist: true }` and run this exact function.
 * In-memory test databases call the same function in-process.
 */
import type { InquiryKind, InquiryKindFilter } from "./audit-inquiry-kind.js";
import { inquiryKindOfTurn } from "./audit-inquiry-kind.js";
import {
  computeBandED,
  countUnconfirmedCalls,
  resolveTurnsBatch,
  RESOLVE_TURNS_CHUNK_SIZE,
  sqliteHasIndex,
  type EchoFilter
} from "./access-map-echo.js";
import type { AccessMapAuditRow, AccessMapPermissionSnapshot } from "./access-map.js";
import { defaultUsageConditionSql } from "../proxy/usage-classification.js";

const DEFAULT_USAGE_CONDITION = defaultUsageConditionSql().sql;

type ReadDb = {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
};

export type AccessMapReadCoreInput = {
  window: { startIso: string; endIso: string };
  trust: "confirmed";
  tokenLabel: string | null;
  inquiryKind: InquiryKindFilter;
  accessGrade: string;
};

export type AccessMapReadCoreSnapshot = {
  hash: string;
  rolesJson: unknown;
  resolvedJson: unknown;
  capabilityDigest: string | null;
};

export type AccessMapReadCoreResult =
  | {
      ok: true;
      rows: AccessMapAuditRow[];
      deniedCalls: number;
      enteringAllowCallCount: number;
      unconfirmedCalls: number;
      tokenRows: Array<{ label: string; calls: number; lastUsed: string | null }>;
      snapshots: AccessMapReadCoreSnapshot[];
    }
  | { ok: false; reason: string };

function parseRoleIdsJsonLocal(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  } catch {
    return [];
  }
}

export function parseAccessMapAuditRows(raw: unknown): AccessMapAuditRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: AccessMapAuditRow[] = [];
  for (const item of raw) {
    const row = (item ?? {}) as Record<string, unknown>;
    rows.push({
      callId: String(row.call_id ?? row.id ?? ""),
      userId: String(row.user_id ?? ""),
      matchedRoleId:
        typeof row.matched_role_id === "string" && row.matched_role_id.trim()
          ? row.matched_role_id.trim()
          : null,
      roleIds: parseRoleIdsJsonLocal(typeof row.role_ids === "string" ? row.role_ids : null),
      tokenLabel: typeof row.token_label === "string" ? row.token_label : null,
      outcome: String(row.outcome ?? ""),
      ts: String(row.ts ?? ""),
      permissionSnapshotHash:
        typeof row.permission_snapshot_hash === "string" && row.permission_snapshot_hash.trim()
          ? row.permission_snapshot_hash.trim()
          : null,
      capabilityDigest:
        typeof row.capability_digest === "string" && row.capability_digest.trim()
          ? row.capability_digest.trim()
          : null,
      connectionId: String(row.connection_id ?? ""),
      schemaName: String(row.schema_name ?? ""),
      sourceName: String(row.source_name ?? ""),
      evalMark:
        row.eval_mark === 1 || row.eval_mark === true
          ? true
          : row.eval_mark === 0 || row.eval_mark === false
            ? false
            : null,
      tool: typeof row.tool === "string" ? row.tool : null,
      lucyTurnId:
        typeof row.lucy_turn_id === "string" && row.lucy_turn_id.trim()
          ? row.lucy_turn_id.trim()
          : null
    });
  }
  return rows;
}

function chunkList<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function loadSnapshotsForHashes(
  db: ReadDb,
  hashes: readonly string[]
): AccessMapReadCoreSnapshot[] {
  if (hashes.length === 0) return [];
  const snapshots: AccessMapReadCoreSnapshot[] = [];
  for (const chunk of chunkList(hashes, RESOLVE_TURNS_CHUNK_SIZE)) {
    try {
      const rows = db
        .prepare(
          `SELECT hash, roles_json, resolved_json, capability_digest
           FROM permission_snapshots
           WHERE hash IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(chunk)) as Array<Record<string, unknown>>;
      for (const row of rows) {
        snapshots.push({
          hash: String(row.hash ?? ""),
          rolesJson: row.roles_json ?? null,
          resolvedJson: row.resolved_json ?? null,
          capabilityDigest:
            typeof row.capability_digest === "string" ? row.capability_digest : null
        });
      }
    } catch {
      // Older/minimal fixtures may omit permission_snapshots; snapshots are
      // optional evidence and a missing table degrades coverage, not the read.
      return snapshots;
    }
  }
  return snapshots;
}

/**
 * Execute the full access-map read phase against `db` (read-only usage).
 * The caller has already run any inquiry rebuild preparation step.
 */
export function runAccessMapReadCore(
  input: AccessMapReadCoreInput,
  db: ReadDb
): AccessMapReadCoreResult {
  const filter: EchoFilter = {
    window: { startIso: input.window.startIso, endIso: input.window.endIso },
    trust: input.trust,
    inquiryKind: input.inquiryKind,
    accessGrade: input.accessGrade,
    tokenLabel: input.tokenLabel
  };

  const band = computeBandED(filter, db);
  const { B, E, D } = band;
  const unconfirmedCalls = countUnconfirmedCalls(filter, db);

  // 时间条件必须用 metric-window 的半开区间，禁止内联 datetime('now','-7 days')
  // （Spec 128 HR-5）。路径只吃 E；deny 行保留以便 deniedCalls=\|D\| 可复核。
  // token 过滤按需拼接，避免 `(? IS NULL OR ...)` 阻止 idx_al_ts 时间范围索引。
  const tokenClause = input.tokenLabel !== null ? " AND al.token_label = ?" : "";
  const rowQueryParams: unknown[] = [input.window.startIso, input.window.endIso];
  if (input.tokenLabel !== null) rowQueryParams.push(input.tokenLabel);
  // ASPG-08: CROSS JOIN pins `al` as the driving table; `INDEXED BY` (when the
  // maintenance index exists) guarantees the association_status + ts range scan
  // instead of a 250k-row heap scan under wide-window ANALYZE stats.
  const indexHint = sqliteHasIndex(db as unknown as Parameters<typeof sqliteHasIndex>[0], "idx_al_assoc_ts")
    ? " INDEXED BY idx_al_assoc_ts"
    : "";
  const rawRows = db
    .prepare(
      `SELECT al.id AS call_id, al.user_id, al.matched_role_id, al.role_ids,
              al.token_label, al.outcome, al.ts, al.permission_snapshot_hash,
              al.capability_digest, al.eval_mark, al.tool, al.lucy_turn_id,
              als.connection_id, als.schema_name, als.source_name
       FROM access_log al${indexHint}
       CROSS JOIN access_log_sources als ON als.access_log_id = al.id
       WHERE al.ts >= ? AND al.ts < ?
         AND al.association_status = 'confirmed'${tokenClause}`
    )
    .all(...rowQueryParams);

  const parsed = parseAccessMapAuditRows(rawRows).filter((row) => B.has(row.callId));

  // Spec 20261104：为小时明细预解析 inquiryKind（与 echo 同 D6 resolveTurn），
  // 但走批量解析，消除逐 callId 的 N+1 查库。
  const turnByCallId = resolveTurnsBatch(
    parsed.map((row) => ({ id: row.callId, lucyTurnId: row.lucyTurnId ?? null })),
    db
  );
  for (const row of parsed) {
    const turn = turnByCallId.get(row.callId) ?? null;
    const kind: InquiryKind | null = turn ? inquiryKindOfTurn(turn) : null;
    row.inquiryKind = kind;
  }

  // 凭证清单的调用数与 token 过滤无关（凭证清单是固定参照物）。
  // Spec 189 §6 — the credential inventory's window call count uses the
  // Default Usage layer.
  const tokenRawRows = db
    .prepare(
      `SELECT token_label, COUNT(DISTINCT id) AS calls, MAX(ts) AS last_used
       FROM access_log${indexHint}
       WHERE ts >= ? AND ts < ?
         AND association_status = 'confirmed'
         AND token_label IS NOT NULL
         AND ${DEFAULT_USAGE_CONDITION}
       GROUP BY token_label`
    )
    .all(input.window.startIso, input.window.endIso) as Array<Record<string, unknown>>;

  const tokenRows: Array<{ label: string; calls: number; lastUsed: string | null }> = [];
  for (const item of tokenRawRows) {
    const label = typeof item.token_label === "string" ? item.token_label : "";
    if (!label) continue;
    tokenRows.push({
      label,
      calls: Number(item.calls ?? 0),
      lastUsed: typeof item.last_used === "string" ? item.last_used : null
    });
  }

  const snapshotHashes = [
    ...new Set(
      parsed
        .map((row) => row.permissionSnapshotHash)
        .filter((hash): hash is string => typeof hash === "string" && hash.length > 0)
    )
  ];
  const snapshots = loadSnapshotsForHashes(db, snapshotHashes);

  return {
    ok: true,
    rows: parsed,
    deniedCalls: D.size,
    enteringAllowCallCount: E.size,
    unconfirmedCalls,
    tokenRows,
    snapshots
  };
}

export type { AccessMapPermissionSnapshot };
