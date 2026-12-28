import { createHash, randomBytes, randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { dailySqlite } from "../runtime/daily-writer.js";

export type DetailFetchReason = "unsupported" | "view_changed" | "authorization_changed"
  | "expired" | "cancelled" | "row_too_wide" | "budget";

export type DetailFetchQuery = {
  connectionId: string;
  dimensions: Array<{ field: string }>;
  filters: unknown[];
};

export type DetailFetchRequest = {
  action: "start" | "continue" | "cancel";
  clientRequestId: string;
  resumeToken?: string;
} & Partial<DetailFetchQuery>;

export type DetailFetchKey = Array<string | number>;
export type DetailFetchRow = Record<string, unknown>;
export type DetailFetchReceipt = {
  batchId: string;
  batchRowCount: number;
  cumulativeRowCount: number;
  complete: boolean;
  status: "in_progress" | "complete" | "incomplete";
  resumeToken: string | null;
  incompleteReason?: DetailFetchReason;
  rows: DetailFetchRow[];
  headers?: string[];
};

export type DetailFetchBinding = { authorization: string; view: string };
type Prepared = DetailFetchBinding & {
  batchSize: number;
  read(after: DetailFetchKey | null, limit: number): Promise<{
    rows: DetailFetchRow[];
    lastKey: DetailFetchKey | null;
    end: boolean;
    uncertain?: boolean;
    unsupported?: boolean;
    tooWide?: boolean;
    singleRowTooWide?: boolean;
    fitRows?: number;
  }>;
};

export type DetailFetchPrepare = (query: DetailFetchQuery, previous: DetailFetchBinding | null) => Promise<
  { ok: true; prepared: Prepared } |
  { ok: false; reason: "unsupported" | "view_changed" | "authorization_changed" }
>;

type Session = {
  query: DetailFetchQuery;
  binding: DetailFetchBinding;
  receipt: DetailFetchReceipt | null;
  key: DetailFetchKey | null;
  acceptedToken: string | null;
  expires: number;
  revision: number;
};

const TTL = 15 * 60 * 1000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SESSIONS = 2;

export function detailFetchIncomplete(reason: DetailFetchReason, cumulativeRowCount = 0): DetailFetchReceipt {
  return {
    batchId: randomUUID(), complete: false, status: "incomplete", resumeToken: null,
    batchRowCount: 0, cumulativeRowCount, incompleteReason: reason, rows: []
  };
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => sameValue(value, right[index]));
  }
  if (!left || !right || typeof left !== "object" || typeof right !== "object"
    || Array.isArray(left) || Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

function queryMatches(request: DetailFetchRequest, query: DetailFetchQuery): boolean {
  return (["connectionId", "dimensions", "filters"] as const)
    .every((field) => request[field] === undefined || sameValue(request[field], query[field]));
}

export class DetailFetchSessions {
  private readonly database: Database.Database;
  private readonly now: () => number;
  private readonly busy = new Map<string, Promise<unknown>>();

  constructor(filename: string, now = Date.now) {
    this.now = now;
    this.database = new Database(filename);
    this.database.pragma("journal_mode = WAL");
    this.database.pragma("busy_timeout = 5000");
    this.database.pragma("foreign_keys = ON");
    this.database.pragma("secure_delete = ON");
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS detail_fetch_session (
        principal TEXT NOT NULL,
        request_id TEXT NOT NULL,
        state TEXT NOT NULL,
        revision INTEGER NOT NULL,
        expires INTEGER NOT NULL,
        active INTEGER NOT NULL,
        PRIMARY KEY (principal, request_id)
      );
      CREATE INDEX IF NOT EXISTS detail_fetch_session_expiration ON detail_fetch_session(expires);
      CREATE TABLE IF NOT EXISTS detail_fetch_consumed_token (
        principal TEXT NOT NULL,
        request_id TEXT NOT NULL,
        digest TEXT NOT NULL,
        PRIMARY KEY (principal, request_id, digest),
        FOREIGN KEY (principal, request_id)
          REFERENCES detail_fetch_session (principal, request_id) ON DELETE CASCADE
      );
    `);
    this.sweep();
  }

  close(): void {
    this.database.close();
  }

  private sweep(): void {
    const now = this.now();
    this.database.prepare("DELETE FROM detail_fetch_session WHERE expires <= ?").run(now - TTL);
    // Preserve only token/position metadata during the short expiry grace period.
    this.database.prepare(`
      UPDATE detail_fetch_session SET state = json_set(
        state, '$.receipt.rows', json('[]'), '$.revision', revision + 1
      ), revision = revision + 1, active = 0
      WHERE expires <= ? AND active = 1
    `).run(now);
    this.database.prepare(`
      UPDATE detail_fetch_session SET state = json_set(state, '$.receipt.rows', json('[]'))
      WHERE expires <= ? AND active = 0 AND json_array_length(state, '$.receipt.rows') > 0
    `).run(now);
  }

  private lookup(principal: string, requestId: string): Session | undefined {
    const row = this.database.prepare(`
      SELECT state FROM detail_fetch_session WHERE principal = ? AND request_id = ?
    `).get(principal, requestId) as { state: string } | undefined;
    return row && JSON.parse(row.state) as Session;
  }

  private reserve(principal: string, requestId: string, session: Session): boolean {
    return this.database.transaction(() => {
      const { count } = this.database.prepare(`
        SELECT count(*) AS count FROM detail_fetch_session
        WHERE principal = ? AND expires > ? AND active = 1
      `).get(principal, this.now()) as { count: number };
      if (count >= MAX_SESSIONS) return false;
      return this.database.prepare(`
        INSERT OR IGNORE INTO detail_fetch_session VALUES (?, ?, ?, 0, ?, 1)
      `).run(principal, requestId, JSON.stringify(session), session.expires).changes === 1;
    }).immediate();
  }

  private tokenUsed(principal: string, requestId: string, token: string): boolean {
    return Boolean(this.database.prepare(`
      SELECT 1 FROM detail_fetch_consumed_token WHERE principal = ? AND request_id = ? AND digest = ?
    `).get(principal, requestId, createHash("sha256").update(token).digest("hex")));
  }

  private save(principal: string, requestId: string, session: Session, previousRevision: number): boolean {
    return this.database.transaction(() => {
      const changed = this.database.prepare(`
        UPDATE detail_fetch_session SET state = ?, revision = ?, expires = ?, active = ?
        WHERE principal = ? AND request_id = ? AND revision = ? AND expires > ?
      `).run(JSON.stringify(session), session.revision, session.expires,
        session.receipt?.status === "in_progress" ? 1 : 0,
        principal, requestId, previousRevision, this.now()).changes === 1;
      if (changed && session.acceptedToken) {
        this.database.prepare("INSERT OR IGNORE INTO detail_fetch_consumed_token VALUES (?, ?, ?)")
          .run(principal, requestId, createHash("sha256").update(session.acceptedToken).digest("hex"));
      }
      return changed;
    }).immediate();
  }

  async run(principal: string, request: DetailFetchRequest, prepare: DetailFetchPrepare): Promise<DetailFetchReceipt> {
    const lock = JSON.stringify([principal, request.clientRequestId]);
    const previous = this.busy.get(lock) ?? Promise.resolve();
    const pending = previous.catch(() => undefined).then(() => this.execute(principal, request, prepare));
    this.busy.set(lock, pending);
    try {
      return await pending;
    } finally {
      if (this.busy.get(lock) === pending) this.busy.delete(lock);
    }
  }

  private async execute(principal: string, request: DetailFetchRequest, prepare: DetailFetchPrepare): Promise<DetailFetchReceipt> {
    const id = request.clientRequestId;
    if (request.action !== "cancel") await dailySqlite(this.database, "detail-fetch", () => this.sweep());
    let session = this.lookup(principal, id);
    const authorizingStart = request.action === "start";
    if (!session && !authorizingStart) return detailFetchIncomplete("authorization_changed");

    let prepared: Awaited<ReturnType<DetailFetchPrepare>>;
    let staleToken = false;
    if (!session) {
      const { connectionId, dimensions, filters } = request;
      if (!connectionId || !dimensions || !filters) return detailFetchIncomplete("unsupported");
      const query = { connectionId, dimensions, filters };
      prepared = await prepare(query, null);
      if (!prepared.ok) return detailFetchIncomplete(prepared.reason);
      const binding = { authorization: prepared.prepared.authorization, view: prepared.prepared.view };
      const created: Session = { query, binding, receipt: null, key: null, acceptedToken: null, expires: this.now() + TTL, revision: 0 };
      session = created;
      if (!(await dailySqlite(this.database, "detail-fetch", () => this.reserve(principal, id, created)))) {
        if (this.lookup(principal, id)) return this.execute(principal, request, prepare);
        return detailFetchIncomplete("budget");
      }
    } else {
      if (!queryMatches(request, session.query)) return detailFetchIncomplete("authorization_changed");
      const token = request.resumeToken;
      if (!authorizingStart && token !== session.receipt?.resumeToken && token !== session.acceptedToken) {
        staleToken = request.action === "continue" && typeof token === "string" && this.tokenUsed(principal, id, token);
        if (!staleToken) return detailFetchIncomplete("authorization_changed");
      }
      if (session.expires <= this.now()) {
        return detailFetchIncomplete("expired", session.receipt?.cumulativeRowCount);
      }
      prepared = await prepare(session.query, session.binding);
    }

    const cumulative = session.receipt?.cumulativeRowCount ?? 0;
    const commit = async (receipt: DetailFetchReceipt, key = session.key, preserveToken = false) => {
      const acceptedToken = preserveToken ? session.acceptedToken : request.resumeToken ?? null;
      const next = { ...session, receipt, key, acceptedToken, expires: this.now() + TTL, revision: session.revision + 1 };
      if (!(await dailySqlite(this.database, "detail-fetch", () => this.save(principal, id, next, session.revision)))) {
        return this.execute(principal, request, prepare);
      }
      return receipt;
    };
    if (!prepared.ok) return commit(detailFetchIncomplete(prepared.reason, cumulative), null, true);
    if (prepared.prepared.authorization !== session.binding.authorization) {
      return commit(detailFetchIncomplete("authorization_changed", cumulative), null, true);
    }
    if (prepared.prepared.view !== session.binding.view) {
      return commit(detailFetchIncomplete("view_changed", cumulative), null, true);
    }
    if (staleToken && session.receipt) {
      return {
        ...session.receipt,
        headers: session.receipt.headers ?? session.query.dimensions.map(({ field }) => field),
        batchRowCount: 0, resumeToken: null, rows: []
      };
    }
    if (request.action === "cancel") {
      if (session.receipt?.status !== "in_progress") return detailFetchIncomplete("cancelled", cumulative);
      return commit(detailFetchIncomplete("cancelled", cumulative), null);
    }

    if (session.receipt && (authorizingStart || request.resumeToken === session.acceptedToken)) {
      return {
        ...session.receipt,
        headers: session.receipt.headers ?? session.query.dimensions.map(({ field }) => field)
      };
    }
    if (session.receipt && session.receipt.status !== "in_progress") {
      return detailFetchIncomplete(session.receipt.incompleteReason ?? "unsupported", cumulative);
    }
    const reader = prepared.prepared;
    let limit = reader.batchSize;
    while (limit >= 1) {
      let page = await reader.read(session.key, limit);
      if (page.uncertain) page = await reader.read(session.key, limit);
      if (page.uncertain && limit > 1) {
        limit = Math.floor(limit / 2);
        continue;
      }
      if (page.singleRowTooWide) return commit(detailFetchIncomplete("row_too_wide", cumulative));
      if (page.unsupported) return commit(detailFetchIncomplete("unsupported", cumulative));
      if (page.uncertain || (!page.tooWide && (page.rows.length > limit
        || (!page.end && (page.rows.length !== limit || !page.lastKey))))) {
        return commit(detailFetchIncomplete("budget", cumulative));
      }
      const complete = page.rows.length < limit && page.end;
      const receipt: DetailFetchReceipt = {
        batchId: randomUUID(), complete, status: complete ? "complete" : "in_progress",
        resumeToken: complete ? null : randomBytes(16).toString("hex"),
        batchRowCount: page.rows.length, cumulativeRowCount: cumulative + page.rows.length, rows: page.rows,
        headers: session.query.dimensions.map(({ field }) => field)
      };
      if (!page.tooWide && Buffer.byteLength(JSON.stringify(receipt)) <= MAX_BYTES) {
        const current = await prepare(session.query, session.binding);
        if (!current.ok) return commit(detailFetchIncomplete(current.reason, cumulative), null, true);
        if (current.prepared.authorization !== session.binding.authorization) {
          return commit(detailFetchIncomplete("authorization_changed", cumulative), null, true);
        }
        if (current.prepared.view !== session.binding.view) {
          return commit(detailFetchIncomplete("view_changed", cumulative), null, true);
        }
        return commit(receipt, page.lastKey);
      }
      const fitRows = page.fitRows ?? Math.floor(limit / 2);
      limit = Math.min(limit - 1, fitRows);
    }
    return commit(detailFetchIncomplete("row_too_wide", cumulative));
  }
}
