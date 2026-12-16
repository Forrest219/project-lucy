import { buildAdminPassword, buildOwnerPassword } from "./run-credentials.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const BASE = "http://127.0.0.1:55251";
const CONTAINER = "lucy-s5-build2-20261213-lucy-1";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
await mkdir(OUT, { recursive: true });
const assertions = [];
function check(id, pass, detail) { assertions.push({ id, pass: Boolean(pass), detail }); }
function shaTree() {
  return execFileSync("docker", ["exec", CONTAINER, "node", "-e", `
    const fs=require('fs'),path=require('path'),c=require('crypto');
    const root='/data/lucy/config/metrics',rows=[];
    function walk(at,rel=''){for(const e of fs.readdirSync(at,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const p=path.join(at,e.name),r=path.posix.join(rel,e.name);if(e.isDirectory())walk(p,r);else if(e.isFile())rows.push(r+':'+c.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));}}
    if(fs.existsSync(root))walk(root);console.log(c.createHash('sha256').update(rows.join('\\n')).digest('hex'));
  `], { encoding: "utf8" }).trim();
}
async function login() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ adminId: "s5b2_admin", password: buildAdminPassword })
  });
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}
const cookie = await login();
async function request(method, pathname, body, authenticated = true) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { origin: BASE, ...(authenticated ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, body: data };
}
function row(name, domain, extra = {}) {
  return { display_name: name, name, domain, description: "14H 重验", owner: "指标 UAT", ...extra };
}
function fingerprint(rows) { return createHash("sha256").update(JSON.stringify(rows)).digest("hex"); }

const before = shaTree();
const direct = await request("POST", "/api/metrics/import-csv", { rows: [row("direct", "mcat14h")], dryRun: false, conflictPolicy: "skip", contextFingerprint: "x", previewToken: "mi1:forged" }, false);
check("14h unauthenticated direct POST", direct.status === 401, direct.status);

const rows = [row("stale_draft", "mcat14h")];
await request("POST", "/api/metrics", { name: "stale_draft", domain: "mcat14h", display_name: "stale_draft", description: "draft", governance: { status: "draft", owner: "UAT" }, binding: { status: "unbound" } });
const preview = await request("POST", "/api/metrics/import-csv", { rows, dryRun: true, conflictPolicy: "overwrite_draft_only", contextFingerprint: fingerprint(rows) });
await request("PUT", "/api/metrics/mcat14h.stale_draft", { name: "stale_draft", domain: "mcat14h", display_name: "stale_draft", description: "certified", governance: { status: "certified", owner: "UAT" }, binding: { status: "unbound" } });
const stale = await request("POST", "/api/metrics/import-csv", { rows, dryRun: false, conflictPolicy: "overwrite_draft_only", contextFingerprint: fingerprint(rows), previewToken: preview.body?.data?.previewToken });
check("14h stale preview after protected conflict", stale.status === 409, stale.status);
const beforeRejected = shaTree();

const duplicateRows = [row("dup", "mcat14h"), row("dup", "mcat14h")];
const duplicate = await request("POST", "/api/metrics/import-csv", { rows: duplicateRows, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(duplicateRows) });
check("14h duplicate ID rejected", duplicate.status === 200 && (duplicate.body?.data?.summary?.invalid ?? 0) > 0, duplicate.body?.data?.summary);

const illegalRows = [row("illegal", "mcat14h", { governance: { status: "hacked", owner: "UAT" } })];
const illegal = await request("POST", "/api/metrics/import-csv", { rows: illegalRows, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(illegalRows) });
check("14h illegal status rejected", (illegal.body?.data?.summary?.invalid ?? 0) > 0, illegal.body?.data?.summary);

const tooMany = Array.from({ length: 501 }, (_, index) => row(`r${index}`, "mcat14h"));
const limit = await request("POST", "/api/metrics/import-csv", { rows: tooMany, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(tooMany) });
check("14h 501 rows rejected", limit.status === 413, limit.status);

// Authenticated tampered preview token must not be treated as authorization.
const tamperRows = [row("tampered", "mcat14h")];
const tampered = await request("POST", "/api/metrics/import-csv", {
  rows: tamperRows,
  dryRun: false,
  conflictPolicy: "skip",
  contextFingerprint: fingerprint(tamperRows),
  previewToken: "mi1:forged-token"
});
check("14h forged preview token rejected", tampered.status >= 400 && tampered.status < 500, tampered.status);

// >2MiB normalized request payload is rejected before any write.
const oversizedRows = [row("oversized", "mcat14h", { description: "x".repeat(2 * 1024 * 1024 + 16) })];
const oversized = await request("POST", "/api/metrics/import-csv", {
  rows: oversizedRows,
  dryRun: false,
  conflictPolicy: "skip",
  contextFingerprint: fingerprint(oversizedRows)
});
check("14h >2MiB JSON rejected", oversized.status === 413, oversized.status);

// Preview under a writable admin, then revoke write permission before commit:
// the write lock must re-verify the actor and refuse the stale preview.
const authorAdmin = "s5b2_author";
await request("POST", "/api/admin/admins", {
  adminId: authorAdmin,
  displayName: "S5B2 Author",
  password: buildOwnerPassword,
  role: "owner"
});
const authorLogin = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: BASE },
  body: JSON.stringify({ adminId: authorAdmin, password: buildOwnerPassword })
});
const authorCookie = authorLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
async function authorRequest(method, pathname, body) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { origin: BASE, cookie: authorCookie, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { status: response.status, body: data };
}
const revokeRows = [row("revoked_author", "mcat14h")];
const revokePreview = await authorRequest("POST", "/api/metrics/import-csv", {
  rows: revokeRows,
  dryRun: true,
  conflictPolicy: "skip",
  contextFingerprint: fingerprint(revokeRows)
});
const downgrade = await request("PATCH", `/api/admin/admins/${authorAdmin}`, { role: "operator" });
const revokedCommit = await authorRequest("POST", "/api/metrics/import-csv", {
  rows: revokeRows,
  dryRun: false,
  conflictPolicy: "skip",
  contextFingerprint: fingerprint(revokeRows),
  previewToken: revokePreview.body?.data?.previewToken
});
check(
  "14h revoked write permission rejected after preview",
  // A role downgrade either drops the write grant (403) or revokes the session
  // outright (401); both are honest rejections and neither may commit.
  revokePreview.status === 200 && downgrade.status < 300 && [401, 403].includes(revokedCommit.status),
  { preview: revokePreview.status, downgrade: downgrade.status, commit: revokedCommit.status }
);

const after = shaTree();
check("14h rejected writes preserve files", beforeRejected === after, { beforeRejected, after });

const result = { at: new Date().toISOString(), candidate: "project-lucy:metric-s5-build2-b62fc065", assertions, summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length } };
await writeFile(path.join(OUT, "build2-14h.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
