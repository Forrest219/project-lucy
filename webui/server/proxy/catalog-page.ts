import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import type { CatalogRequest } from "../mcp/catalog-contract.js";
import { resolveProjectRoot } from "../project-read.js";
import {
  assembleCatalogSources,
  assembleSourceEntry,
  type CatalogSourceEntry,
  type ManifestDescEntry,
  type OverlayDescEntry,
  bindingsMatch,
  descriptionIndexKey,
  loadDescriptionIndexes,
  MAX_TOTAL_DESCRIPTION_CHARS,
  normalizeCatalogRef,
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
    this.db = new Database(file, { timeout: 0 });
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
    .update(JSON.stringify([ctx.principal, criteria, sortVersion, snapshot]))
    .digest("hex");
  ctx.signal?.throwIfAborted();
  return current.store.page(binding, ctx.request, count);
}

const sortVersion = [Intl.Collator().resolvedOptions().locale, process.versions.icu];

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

// Only compare literal wording already present in a bound, visible description.
// A shared keyword alone is not a purpose. Never expose a derived label.
function publishedUse(text: string, query: string) {
  const label = /(?:^|[。；;\n])\s*用途\s*[:：]\s*([^。；;\n]+)/u.exec(text);
  const clause = label?.[1] ?? text.split(/[。；;\n]/u, 2)
    .find(part => part.trim() && part.trim().toLowerCase() !== query);
  const key = clause?.trim().toLowerCase();
  return key && key !== query ? key : undefined;
}

function directedSources(
  page: CatalogSourceIdentity[],
  manifest: Map<string, ManifestDescEntry>,
  overlays: Map<string, OverlayDescEntry>,
  query: string,
) {
  // Only the spending order changes. Each entry is assembled once and restored
  // to its original slot. Neither the raw indexes nor the cursor input change.
  const rows = page.map((source, position) => {
    const key = descriptionIndexKey(source.connectionId, source.schema, source.sourceName);
    const definition = manifest.get(key);
    const text = bindingsMatch(source, definition) && typeof definition?.descriptionDb === "string"
      ? definition.descriptionDb : "";
    const exact = [source.sourceName, source.table].some(name => name.toLowerCase() === query);
    return { source, position, key, definition, text, exact };
  });
  if (rows.reduce((sum, row) => sum + row.text.length, 0) <= MAX_TOTAL_DESCRIPTION_CHARS) {
    return assembleCatalogSources(page, manifest, overlays, {
      maxTotalDescriptionChars: MAX_TOTAL_DESCRIPTION_CHARS,
    });
  }
  const ranked = [...rows].sort((a, b) =>
    Number(b.exact) - Number(a.exact) ||
    compare(a.source.connectionId, b.source.connectionId) ||
    compare(a.source.schema, b.source.schema) ||
    compare(a.source.sourceName, b.source.sourceName));
  type Row = (typeof rows)[number];
  const groups = new Map<string, Row[]>();
  for (const row of ranked) {
    const use = publishedUse(row.text, query);
    if (!use || row.text.length > MAX_TOTAL_DESCRIPTION_CHARS) continue;
    const group = groups.get(use);
    if (group) group.push(row);
    else groups.set(use, [row]);
  }
  // Reserve space for the shortest complete wording of each use. Spend
  // spare space on the best-ranked member that still fits that reservation.
  const uses = Array.from(groups.values(), members => ({
    members,
    minimum: Math.min(...members.map(row => row.text.length)),
  })).sort((a, b) => a.minimum - b.minimum);
  let reserved = 0;
  const selected = [];
  for (const use of uses) {
    if (reserved + use.minimum > MAX_TOTAL_DESCRIPTION_CHARS) break;
    selected.push(use);
    reserved += use.minimum;
  }
  const budget = { remaining: MAX_TOTAL_DESCRIPTION_CHARS };
  const result: CatalogSourceEntry[] = [];
  function spend(row: Row) {
    result[row.position] = assembleSourceEntry(
      row.source, row.definition, overlays.get(row.key), budget,
    );
  }
  for (const { members, minimum } of selected) {
    reserved -= minimum;
    const representative = members.find(row => row.text.length <= budget.remaining - reserved);
    if (representative) spend(representative);
  }
  for (const row of rows) {
    if (!result[row.position]) spend(row);
  }
  return result;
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
  if (query && connectionScope.some(id => failedConnections.has(normalizeCatalogRef(id)))) {
    throw new Error("catalog_description_index_unavailable");
  }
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
  const sources = query
    ? directedSources(page, manifestIndex, overlayIndex, query)
    : assembleCatalogSources(page, manifestIndex, overlayIndex, {
        maxTotalDescriptionChars: MAX_TOTAL_DESCRIPTION_CHARS,
      });
  return {
    sources,
    connections:
      scope === "all" ? [...new Set(page.map((s) => s.connectionId))] : [],
    ...info,
  };
}
