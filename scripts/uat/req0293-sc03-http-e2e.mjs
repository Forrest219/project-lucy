// REQ-0293 SC-03 HTTP end-to-end: unknown probe result must NOT emit a missing change event.
import { execFileSync } from "node:child_process";
const webPort = "55193";
const bootstrapToken = process.env.REQ0293_BOOTSTRAP_TOKEN ?? "";
const pgPassword = process.env.REQ0293_PG_PASSWORD ?? "";
const ownerPassword = process.env.REQ0293_OWNER_PASSWORD ?? "";
if (!bootstrapToken || !pgPassword || !ownerPassword) throw new Error("set REQ0293_BOOTSTRAP_TOKEN, REQ0293_PG_PASSWORD and REQ0293_OWNER_PASSWORD");
const connId = "req0293-sc03";
const schema = "req0293_sc03";
const lucyC = "lucy-req0293-pg-verify-lucy-1";
const pgC = "lucy-req0293-pg-verify-postgres-db-1";
const log = [];
function note(kind, payload) { const row = { at: new Date().toISOString(), kind, payload }; log.push(row); console.log("[sc03-http]", kind, JSON.stringify(payload)); }
function assert(cond, msg) { if (!cond) throw new Error("ASSERT: " + msg); }
function dockerExec(container, args) {
  return execFileSync("docker", ["exec", container, ...args], { encoding: "utf8", timeout: 60000 });
}
function psql(sql) {
  return dockerExec(pgC, ["sh", "-lc", `PGPASSWORD=${JSON.stringify(pgPassword)} psql -v ON_ERROR_STOP=1 -U lucy -d dataforai -c ${JSON.stringify(sql)}`]);
}
async function api(path, init = {}, cookie) {
  const headers = { "content-type": "application/json", ...(init.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`http://127.0.0.1:${webPort}${path}`, { ...init, headers });
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  return { res, body, text };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function discoveryState() {
  const out = dockerExec(lucyC, ["cat", "/data/lucy/.ktx-ui/live-table-discovery.json"]);
  const j = JSON.parse(out);
  return j.connections?.[connId]?.schemas?.[schema] ?? null;
}
function forceDue() {
  const out = dockerExec(lucyC, ["node", "/tmp/req0293-force-due.cjs", connId, schema]);
  note("force_due", out.trim());
}
async function waitRound(prevCompletedAt, label, ms = 90000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const st = discoveryState();
    if (st && st.lastCompletedAt && st.lastCompletedAt !== prevCompletedAt) {
      note("round_done", { label, status: st.status, lastReason: st.lastReason ?? null, lastAttemptAt: st.lastAttemptAt, lastCompletedAt: st.lastCompletedAt });
      assert(st.status === "ok", label + " round status not ok: " + JSON.stringify(st));
      return st;
    }
    await sleep(2000);
  }
  throw new Error(label + " round did not complete in " + ms + "ms");
}
async function diffWithEvents(cookie) {
  const d = await api(`/api/connections/${connId}/table-diff?schema=${schema}&includeEvents=1`, {}, cookie);
  assert(d.res.ok && d.body?.ok === true, "table-diff failed: " + d.text.slice(0, 400));
  const row = (d.body.data.schemas ?? []).find((r) => r.schema === schema);
  return { row, events: (d.body.data.events ?? []).filter((e) => e.schema === schema) };
}
// auth
let boot = await api("/api/auth/bootstrap", { method: "POST", headers: { "x-lucy-bootstrap-token": bootstrapToken }, body: JSON.stringify({ adminId: "owner", displayName: "REQ0293 Owner", password: ownerPassword }) });
let cookie = boot.res.headers.get("set-cookie");
if (!boot.res.ok && boot.res.status === 409) {
  boot = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ adminId: "owner", password: ownerPassword }) });
  cookie = boot.res.headers.get("set-cookie");
}
assert(boot.res.ok && cookie, "auth failed: " + boot.text.slice(0, 300));
note("auth_ok", { status: boot.res.status });
// 1. enable continuous discovery for fresh connection
const put = await api(`/api/connections/${connId}/discovery`, { method: "PUT", body: JSON.stringify({ enabled: true, intervalMs: 300000 }) }, cookie);
assert(put.res.ok && put.body?.ok === true, "discovery enable failed: " + put.res.status + " " + put.text.slice(0, 400));
note("discovery_enabled", put.body?.data ?? null);
// 2. wait round 1 snapshot (2 tables)
let round1Seen = false;
const start1 = Date.now();
while (Date.now() - start1 < 120000) {
  const d = await diffWithEvents(cookie).catch(() => null);
  const disc = d?.row?.reconciliation?.discoveredInLibrary ?? [];
  if (disc.includes(schema + ".t_keep") && disc.includes(schema + ".t_target_unknown")) {
    round1Seen = true;
    note("round1_snapshot", { discoveredInLibrary: disc, events: d.events });
    break;
  }
  await sleep(3000);
}
assert(round1Seen, "round 1 snapshot with 2 tables not observed in 120s");
let st = discoveryState();
let prev = st.lastCompletedAt;
// 3. inject: drop target + revoke USAGE → probe must return unknown(permission_denied)
psql("DROP TABLE " + schema + ".t_target_unknown;");
psql("REVOKE USAGE ON SCHEMA " + schema + " FROM req0293_sc03;");
forceDue();
st = await waitRound(prev, "round2_revoked");
prev = st.lastCompletedAt;
let d2 = await diffWithEvents(cookie);
const disc2 = d2.row?.reconciliation?.discoveredInLibrary ?? [];
const missingEvents2 = d2.events.filter((e) => e.kind === "missing");
assert(!disc2.includes(schema + ".t_target_unknown"), "dropped table still in snapshot: " + JSON.stringify(disc2));
assert(missingEvents2.length === 0, "missing event emitted while probe is unknown: " + JSON.stringify(missingEvents2));
note("round2_unknown_suppressed", { discoveredInLibrary: disc2, events: d2.events, listDiffMissing: d2.row?.listDiff?.missing ?? [] });
// 4. restore grant + add a new target table present for round 3 snapshot
psql("GRANT USAGE ON SCHEMA " + schema + " TO req0293_sc03;");
psql("CREATE TABLE " + schema + ".t_target_missing (id int);");
psql("GRANT SELECT ON " + schema + ".t_target_missing TO req0293_sc03;");
forceDue();
st = await waitRound(prev, "round3_restored");
prev = st.lastCompletedAt;
let d3 = await diffWithEvents(cookie);
const disc3 = d3.row?.reconciliation?.discoveredInLibrary ?? [];
assert(disc3.includes(schema + ".t_target_missing"), "round3 snapshot missing t_target_missing: " + JSON.stringify(disc3));
note("round3_snapshot", { discoveredInLibrary: disc3, events: d3.events });
// 5. drop second target with full privileges → probe returns missing → missing event
psql("DROP TABLE " + schema + ".t_target_missing;");
forceDue();
st = await waitRound(prev, "round4_missing");
let d4 = await diffWithEvents(cookie);
const missing4 = d4.events.filter((e) => e.kind === "missing");
const hit = missing4.some((e) => (e.tables ?? []).includes(schema + ".t_target_missing"));
assert(hit, "missing event for dropped table not observed: " + JSON.stringify(d4.events));
note("round4_missing_emitted", { events: d4.events, listDiffMissing: d4.row?.listDiff?.missing ?? [] });
console.log(JSON.stringify({ ok: true, results: log }, null, 2));
