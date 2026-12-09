// RWD-12 Docker arm (cases.md RWD-12 step 2): on the online-backup copy of the
// audit DB, run the candidate's production statements for the three ranges at a
// common asOf, capture statements + binds, and EXPLAIN QUERY PLAN each one.
// Run in a sidecar of the candidate image:
//   node --import tsx /uat/rwd12-explain.ts <subjects.json> <asOfIso> <out.json>
// with LUCY_AUDIT_DB pointing at the snapshot copy.
import { readFileSync, writeFileSync } from "node:fs";
import { getAuditDb } from "/app/webui/server/admin/audit.ts";
import { getAgentConfigTimelineMap, getLastBusinessUseMap, getLastUsedMap } from "/app/webui/server/admin/agents.ts";
import { captureAgentAuditReadSnapshot, queryAgentStatsFromDb, queryGlobalActiveTokenCount, queryLastUsedMapFromDb } from "/app/webui/server/admin/agent-statistics-queries.ts";
import { buildAgentStatsWindow } from "/app/webui/server/admin/metric-window.ts";

const [subjectsPath, asOfIso, outPath] = process.argv.slice(2);
let users;
if (subjectsPath.endsWith(".sqlite")) {
  const { default: Database } = await import("/app/webui/node_modules/better-sqlite3/lib/index.js");
  const { readWalAccessDocument } = await import("/app/webui/server/access-store/wal-document.ts");
  const authority = new Database(subjectsPath, { readonly: true });
  users = (readWalAccessDocument(authority).users ?? []) as Array<{ id: string; tokens?: Array<{ hash: string }> }>;
  authority.close();
} else {
  users = JSON.parse(readFileSync(subjectsPath, "utf8"));
}
const asOf = new Date(asOfIso);
const db = await getAuditDb();
const statements: Array<{ phase: string; text: string; binds: unknown[] }> = [];
let phase = "";
const original = db.prepare.bind(db);
(db as { prepare: typeof db.prepare }).prepare = ((text: string) => {
  const st = original(text);
  for (const m of ["all", "get", "run"] as const) {
    const call = (st as any)[m].bind(st);
    (st as any)[m] = (...args: unknown[]) => { statements.push({ phase, text, binds: args }); return call(...args); };
  }
  return st;
}) as typeof db.prepare;

const workerSource = readFileSync("/app/webui/server/admin/agent-statistics-worker.mjs", "utf8");
const edgeSql = /database\.prepare\(`(SELECT 1 FROM access_log WHERE[\s\S]*?LIMIT 1)`\)/.exec(workerSource)?.[1];
const ids = users.map((u: { id: string }) => u.id);
const timings: Record<string, number> = {};
const timed = async <T>(name: string, fn: () => T | Promise<T>) => { const t = performance.now(); const r = await fn(); timings[name] = Math.round(performance.now() - t); return r; };

phase = "tokens";
await timed("tokens.lastBusinessUse", () => getLastBusinessUseMap(users));
await timed("tokens.lastUsed", () => getLastUsedMap(ids, undefined, users));
phase = "timeline";
await timed("timeline", () => getAgentConfigTimelineMap(ids));
const ranges: Record<string, unknown> = {};
for (const range of ["7d", "14d", "30d"] as const) {
  phase = `stats.${range}`;
  const previous = buildAgentStatsWindow(range, new Date(asOf.getTime() - 5 * 60_000));
  const win = buildAgentStatsWindow(range, asOf);
  const weekBefore = (iso: string) => new Date(Date.parse(iso) - 7 * 86400000).toISOString();
  const edgeBinds = [previous.startIso, win.startIso, previous.endIso, win.endIso, weekBefore(previous.endIso), weekBefore(win.endIso)];
  await timed(`${range}.total`, () => {
    if (edgeSql) db.prepare(edgeSql).get(...edgeBinds);
    const snap = captureAgentAuditReadSnapshot(db);
    const stats = queryAgentStatsFromDb(db, users, win, snap);
    const active = queryGlobalActiveTokenCount(db, win, snap);
    queryLastUsedMapFromDb(db, ids, snap, users, Date.parse(win.endIso));
    ranges[range] = { window: [win.startIso, win.endIso], agentsWithStats: stats.size, activeTokens: active };
  });
}
(db as { prepare: typeof db.prepare }).prepare = original;

const audited = statements.filter(({ text }) => /\b(access_log|config_change_log)\b/.test(text) && !/^SELECT COALESCE\(MAX\(id\), 0\)/.test(text.trim()));
const seen = new Set<string>();
const plans = [];
for (const s of audited) {
  const key = `${s.phase}\u0000${s.text}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const detail = (original(`EXPLAIN QUERY PLAN ${s.text}`).all(...s.binds) as Array<{ detail: string }>).map((r) => r.detail);
  const relevant = detail.filter((d) => /\b(access_log|config_change_log)\b/.test(d));
  const ok = relevant.length > 0 && relevant.every((d) => /^SEARCH \S+ USING (COVERING )?INDEX|USING INTEGER PRIMARY KEY/.test(d)) && !/ROW_NUMBER/.test(s.text);
  const windowed = /WITH window_rows|active_tokens/.test(s.text) ? /ts >= \? AND ts < \?/.test(s.text) : null;
  const win = (ranges[s.phase.replace(/^stats\./, "")] as { window?: [string, string] } | undefined)?.window;
  const flat = s.binds.flat();
  const windowBindsOk = windowed && win ? flat.includes(win[0]) && flat.includes(win[1]) : null;
  plans.push({ phase: s.phase, ok, windowed, windowBindsOk, bindCount: s.binds.length, sqlHead: s.text.replace(/\s+/g, " ").slice(0, 160), relevant });
}
const counts = (db.prepare("SELECT (SELECT COUNT(*) FROM access_log) AS access_log, (SELECT COUNT(*) FROM config_change_log) AS config_change_log").get());
const out = { asOf: asOfIso, users: users.length, tokenPairs: users.reduce((n: number, u: any) => n + (u.tokens?.length ?? 0), 0), counts, edgeProbeFound: Boolean(edgeSql), ranges, timingsMs: timings, plans, allOk: plans.length > 0 && plans.every((p) => p.ok && p.windowed !== false && p.windowBindsOk !== false) };
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ allOk: out.allOk, plans: plans.length, counts, timingsMs: timings, ranges }, null, 2));
