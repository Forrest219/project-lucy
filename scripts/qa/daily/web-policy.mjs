// REQ-0327 E. Pure policy and verdicts. No browser or network at import time.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export const ORIGIN = "https://lucy.cauchyworks.com:8443";
export const TURN = "/api/admin/audit/turns";
export const LIMIT = 20_000;
const raw = readFileSync(new URL("./web-manifest.json", import.meta.url));
export const manifestHash = createHash("sha256").update(raw).digest("hex");
const freeze = x => {
  if (x && typeof x === "object") {
    Object.values(x).forEach(freeze);
    Object.freeze(x);
  }
  return x;
};
export const manifest = freeze(JSON.parse(raw));
export const navigation = Object.keys(manifest.pages).filter(r => !["/help", "/admin/audit?view=calls"].includes(r));
export const expectedPages = Object.freeze([
  ...Object.keys(manifest.pages).map(r => "direct:" + r),
  ...navigation.flatMap(r => ["menu:" + r, "return:" + r]),
  ...Object.keys(manifest.details).map(r => "detail:" + r),
  ...manifest.tabs.filter(t => t.mode === "measure").flatMap(t =>
    t.tabs.map(x => ["tab", t.owner || t.detailOf, t.tablist, x.key].join(":")))
]);
Object.freeze(navigation);

export class CheckError extends Error {
  constructor(code, verdict = "FAIL") { super(code); this.verdict = verdict; }
}
export function must(condition, code, verdict) {
  if (!condition) throw new CheckError(code, verdict);
}

export function checkCoverage(ids, expected = expectedPages) {
  const seen = new Set(ids);
  must(ids.length === expected.length && seen.size === expected.length && expected.every(id => seen.has(id)),
    "coverage", "BLOCKED");
}

export function identity(d, sha) {
  must(d?.gitSha === sha && d.gitDirty === false && d.status === "ok" && d.ktxRuntime?.ready === true, "identity-or-degraded");
}

function parseTime(s) {
  must(typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s, "invalid-utc", "BLOCKED");
  return Date.parse(s);
}

export function auditPlan(oracle) {
  const stop = parseTime(oracle?.until);
  const rows = [];
  let nonempty = false;
  for (const hours of [13, 24, 168]) {
    for (const accessClass of ["interactive", "all"]) {
      const id = hours + ":" + accessClass;
      const expected = oracle?.windows?.[id];
      must(Number.isSafeInteger(expected?.total) && expected.total >= 0 && Array.isArray(expected.ids) &&
        expected.ids.length === Math.min(50, expected.total) && expected.ids.every(id => typeof id === "string" && id.length) &&
        new Set(expected.ids).size === expected.ids.length, "oracle-missing", "BLOCKED");
      nonempty ||= expected.total > 0;
      const params = {
        source: "all", traceSchema: "1", hours: String(hours === 13 ? 24 : hours),
        since: new Date(stop - hours * 3600_000).toISOString(), until: oracle.until,
        accessClass, limit: "50", offset: "0"
      };
      rows.push({ id, expected, params });
    }
  }
  must(nonempty, "empty-fixture", "BLOCKED");
  return rows;
}

export function auditResult({ expected, params }, body) {
  const data = body?.data;
  must(typeof data?.traceRead?.readToken === "string" && data.traceRead.readToken.length > 0, "audit-not-trace");
  must(body?.ok === true && data?.total === expected.total && Array.isArray(data.entries) &&
    data.entries.length === expected.ids.length, "audit-count");
  let prev = Date.parse(params.until);
  for (const [i, row] of data.entries.entries()) {
    const at = Date.parse(row?.startedAt);
    must(row?.id === expected.ids[i] && at >= Date.parse(params.since) && at <= prev, "audit-scope-or-order");
    prev = at;
  }
}

// Facets inherit the exact read token and filter set of the successful list in this context.
export function auditWindow(url, reads) {
  const q = url.searchParams;
  const keys = Array.from(q.keys());
  must(keys.length === new Set(keys).size, "unsafe-window", "BLOCKED");
  if (url.pathname === "/api/admin/audit/facets") {
    const bound = reads?.get(q.get("readToken"));
    must(bound && q.get("view") === bound.view && q.get("traceSchema") === "1" && q.get("facet") &&
      keys.every(key => ["view","traceSchema","facet","readToken"].includes(key) ||
        String(bound.filters[key]) === q.get(key)) &&
      Object.entries(bound.filters).every(([key,val]) => val == null || val === "" ||
        q.get(key) === String(val)), "unbound-facet", "BLOCKED");
    return;
  }
  const calls = url.pathname === "/api/admin/audit";
  const hours = calls && !q.has("hours") ? "24" : q.get("hours");
  must(keys.every(k => ["source","traceSchema","hours","since","until","accessClass","limit","offset",
    "includeSummary","includeProtocol","inquiryKind","accessGrade"].includes(k)) && ["1", "24", "168"].includes(hours)
    && (!calls || q.has("since")), "unsafe-window", "BLOCKED");
  const since = q.has("since") ? parseTime(q.get("since")) : null;
  const until = q.has("until") ? parseTime(q.get("until")) : Date.now();
  // Hour-aligned UI presets can begin up to one hour before the nominal window.
  must((since !== null || !q.has("until")) && (since === null ||
    (since <= until && until - since <= (Number(hours) + (q.has("until") ? 0 : 1)) * 3600_000)), "unsafe-window", "BLOCKED");
  if (calls) {
    must(q.get("limit") === "50" && q.get("offset") === "0" && q.get("accessClass") === "all" &&
      (!q.has("includeSummary") || q.get("includeSummary") === "1"), "unsafe-calls", "BLOCKED");
    return;
  }
  must(q.get("limit") === "50" && q.get("offset") === "0" && q.get("source") === "all" &&
    ["interactive", "all"].includes(q.get("accessClass")), "unsafe-turns", "BLOCKED");
  must(!q.has("traceSchema") || q.get("traceSchema") === "1", "unsupported-trace", "BLOCKED");
}

export function checkRequest(url, method, body, reads, calibrated = false) {
  must(url.origin === ORIGIN && !url.username && !url.password &&
    !/%(?:2f|5c|25|2e)|\/\/|\\/i.test(url.pathname), "unapproved-origin-or-path", "BLOCKED");
  const path = decodeURIComponent(url.pathname);
  if (/^\/api\/admin\/audit(?:\/|$)/i.test(path)) {
    must(path === url.pathname && [TURN, "/api/admin/audit", "/api/admin/audit/facets"].includes(path), "unapproved-audit", "BLOCKED");
    auditWindow(url, reads);
  } else {
    for (const [k,v] of url.searchParams) {
      if (!/^(?:window|range|hours|days)$/i.test(k) || /^(1|24|168|1h|24h|168h|7d|7)$/.test(v)) continue;
      const approved = (path === "/api/admin/access-map" && k === "window" && v === "720h") ||
        (/^\/api\/admin\/agents(?:\/statistics)?$/.test(path) && k === "range" && ["14d","30d"].includes(v)) ||
        (path === "/api/ops/call-monitor" && k === "range" && v === "30d") ||
        (/^\/api\/eval\/monitor\/(trend|top-failures|drift-distribution|field)$/.test(path) && k === "days" && ["30","90"].includes(v));
      must(calibrated && approved, "unapproved-window", "BLOCKED");
    }
  }
  const readPost = method === "POST" && (
    (/^\/api\/connections\/[^/]+\/test$/.test(path) && body?.purpose === "automatic" && Object.keys(body).length === 1) ||
    ["/api/admin/ui-usage/page-view", "/api/admin/ui-usage/catalog-navigation-event",
     "/api/admin/roles/preview-row-policy", "/api/admin/row-policy/templates/batch"].includes(path) ||
    (path === "/api/validate-changed" && !url.search && body && Object.getPrototypeOf(body) === Object.prototype && !Object.keys(body).length)
  );
  must(["GET", "HEAD"].includes(method) || readPost, "unexpected-write", "BLOCKED");
}

export function apiLabel(url) {
  const key = url.pathname.slice(5);
  if (key === "admin/audit" && url.searchParams.get("includeSummary") === "1") return "admin/audit:summary";
  if (key.startsWith("help/pages/")) return "help/pages/*";
  const conn = /^connections\/[^/]+\/(test|live-schemas|table-diff)$/.exec(key);
  if (conn) return "connections/*/" + conn[1];
  return Object.values(manifest.pages).some(([, ...apis]) => apis.includes(key)) ? key : "other";
}

export function assertPage(row, required) {
  must(row.focus === true && row.routeOK === true && row.ready === true && row.visibleMs >= 0 &&
    row.readyMs >= row.visibleMs && row.readyMs <= LIMIT, "page-deadline-or-focus");
  must(!row.error && !row.pending.length && row.visible === true, "view-or-pending");
  must(row.apis.every(a => a.ok === true && a.status >= 200 && a.status < 300 &&
    Number.isFinite(a.ms) && a.ms >= 0 && a.ms <= LIMIT), "api");
  for (const key of required) must(row.apis.some(a => a.key === key), "required-api-absent", "BLOCKED");
}
