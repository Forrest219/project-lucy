import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import type { CatalogRequest } from "../mcp/catalog-contract.js";
import { resolveProjectRoot } from "../project-read.js";
import {
  assembleSourceEntry,
  type DescriptionIndexes,
  bindingsMatch,
  descriptionIndexKey,
  loadDescriptionIndexes,
  MAX_TOTAL_DESCRIPTION_CHARS,
  type CatalogSourceIdentity,
} from "./source-descriptions.js";

export class InvalidCatalogCursor extends Error {}
export type PageInfo = { has_more: boolean; next_cursor?: string };
export type PageContext = {
  request: CatalogRequest;
  principal: string;
  signal?: AbortSignal;
};

// Shared by gateways using the same project directory. Store only opaque pointers,
// never the query, the principal, or a copy of the visible catalog.
export class CatalogCursors {
  private db: Database.Database;
  constructor(
    file: string,
    private capacity = 4096,
    private ttl = 300_000,
  ) {
    this.db = new Database(file, { timeout: 250 });
    this.db.exec(`CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY, binding TEXT NOT NULL, position INTEGER NOT NULL, expires INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS expiry ON pages(expires)`);
  }
  close() {
    this.db.close();
  }
  page(
    binding: string,
    request: CatalogRequest,
    count: number,
    now = Date.now(),
  ) {
    let start = 0;
    if (request.cursor) {
      const row = this.db
        .prepare(
          "SELECT position FROM pages WHERE id=? AND binding=? AND expires>?",
        )
        .get(request.cursor, binding, now) as { position: number } | undefined;
      if (!row || row.position >= count) throw new InvalidCatalogCursor();
      start = row.position;
    }
    const end = start + request.limit;
    const info: PageInfo = { has_more: end < count };
    if (info.has_more) {
      const id = randomUUID();
      this.db
        .transaction(() => {
          this.db.prepare("DELETE FROM pages WHERE expires <= ?").run(now);
          this.db
            .prepare("INSERT INTO pages VALUES (?,?,?,?)")
            .run(id, binding, end, now + this.ttl);
          this.db
            .prepare(
              "DELETE FROM pages WHERE rowid IN (SELECT rowid FROM pages ORDER BY rowid DESC LIMIT -1 OFFSET ?)",
            )
            .run(this.capacity);
        })
        .immediate();
      info.next_cursor = id;
    }
    return { start, end, info };
  }
}

let current: { file: string; store: CatalogCursors } | undefined;
async function bounds(ctx: PageContext, snapshot: string, count: number) {
  const { cursor, ...criteria } = ctx.request;
  ctx.signal?.throwIfAborted();
  if (!cursor && count <= criteria.limit)
    return { start: 0, end: count, info: { has_more: false } };
  const file = path.join(
    await resolveProjectRoot(),
    ".ktx-ui",
    "catalog-pages.sqlite",
  );
  if (current?.file !== file) {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    if (current?.file !== file) {
      current?.store.close();
      current = { file, store: new CatalogCursors(file) };
    }
  }
  const binding = createHash("sha256")
    .update(JSON.stringify([ctx.principal, criteria, snapshot]))
    .digest("hex");
  ctx.signal?.throwIfAborted();
  return current.store.page(binding, ctx.request, count);
}

function compare(a: string, b: string) {
  return a.localeCompare(b) || (a < b ? -1 : a > b ? 1 : 0);
}
export async function connectionPage(connections: string[], ctx: PageContext) {
  const { connection, query } = ctx.request;
  const items = connections
    .filter(
      (id) =>
        (!connection || id.toLowerCase() === connection) &&
        (!query || id.toLowerCase().includes(query)),
    )
    .sort(compare);
  const { start, end, info } = await bounds(
    ctx,
    JSON.stringify(connections),
    items.length,
  );
  return { connections: items.slice(start, end), ...info };
}

/** Only a published “keyword｜purpose。” heading establishes a group.
 * Reserve complete representatives, then spend the remainder in wire order.
 * Neither pagination nor the identity order depends on this choice. */
export function describePage(
  page: CatalogSourceIdentity[],
  { manifestIndex, overlayIndex }: Pick<DescriptionIndexes, "manifestIndex" | "overlayIndex">,
  query?: string,
  limit = MAX_TOTAL_DESCRIPTION_CHARS,
) {
  const budget = { remaining: limit };
  const entries = page.map((source, index) => {
    const key = descriptionIndexKey(
      source.connectionId,
      source.schema,
      source.sourceName,
    );
    const manifest = manifestIndex.get(key);
    const raw = bindingsMatch(source, manifest)
      ? manifest?.descriptionDb
      : null;
    const text = typeof raw === "string" ? raw : "";
    const heading = query && text.match(/^([^｜。\r\n]+)｜([^｜。\r\n]+)/u);
    const purpose = heading ? heading[2].trim() : "";
    const exact = heading && heading[1].trim().toLowerCase() === query;
    return {
      index,
      purpose,
      exact,
      length: text.length,
      id: [source.connectionId, source.schema, source.sourceName],
      render: () =>
        assembleSourceEntry(source, manifest, overlayIndex.get(key), budget),
    };
  });
  const reserved = new Map<number, ReturnType<typeof assembleSourceEntry>>();
  if (query && entries.reduce((sum, e) => sum + e.length, 0) > limit) {
    const groups = new Map<string, (typeof entries)[number]>();
    const ordered = entries
      .filter((e) => e.purpose && e.length <= limit)
      .sort(
        (a, b) =>
          Number(!!b.exact) - Number(!!a.exact) ||
          compare(a.id[0], b.id[0]) ||
          compare(a.id[1], b.id[1]) ||
          compare(a.id[2], b.id[2]),
      );
    for (const e of ordered)
      if (!groups.has(e.purpose)) groups.set(e.purpose, e);
    // Stable shortest-first maximizes the number of fully legible purposes.
    for (const e of [...groups.values()].sort((a, b) => a.length - b.length)) {
      if (e.length > budget.remaining) break;
      reserved.set(e.index, e.render());
    }
  }
  return entries.map((e) => reserved.get(e.index) ?? e.render());
}

export async function sourcePage(
  visible: CatalogSourceIdentity[],
  root: string,
  ctx: PageContext,
) {
  const { connection, query, scope } = ctx.request;
  const candidates = visible.filter(
    (s) => !connection || s.connectionId.toLowerCase() === connection,
  );
  const connectionScope = [...new Set(candidates.map((s) => s.connectionId))];
  if (!connectionScope.length) {
    if (ctx.request.cursor) throw new InvalidCatalogCursor();
    return { sources: [], connections: [], has_more: false };
  }
  // Read trusted descriptors before spending any of the response budget.
  const { manifestIndex, overlayIndex, failedConnections } = await loadDescriptionIndexes(
    root,
    connectionScope,
  );
  ctx.signal?.throwIfAborted();
  if (query && failedConnections.size) throw new Error("catalog_index_unavailable");
  const hash = createHash("sha256");
  const matches = candidates
    .filter((s) => {
      const key = descriptionIndexKey(s.connectionId, s.schema, s.sourceName);
      const manifest = manifestIndex.get(key);
      const text =
        bindingsMatch(s, manifest) &&
        typeof manifest?.descriptionDb === "string"
          ? manifest.descriptionDb
          : "";
      hash.update(JSON.stringify([s, text, overlayIndex.get(key)?.grain]));
      return (
        !query ||
        [s.sourceName, s.table, text].some((field) =>
          field.toLowerCase().includes(query),
        )
      );
    })
    .sort(
      (a, b) =>
        a.sourceName.localeCompare(b.sourceName) ||
        compare(a.connectionId, b.connectionId) ||
        compare(a.schema, b.schema) ||
        compare(a.sourceName, b.sourceName),
    );
  const { start, end, info } = await bounds(
    ctx,
    hash.digest("hex"),
    matches.length,
  );
  const page = matches.slice(start, end);
  const sources = describePage(page, { manifestIndex, overlayIndex }, query);
  return {
    sources,
    connections:
      scope === "all" ? [...new Set(page.map((s) => s.connectionId))] : [],
    ...info,
  };
}
