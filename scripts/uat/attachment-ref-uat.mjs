#!/usr/bin/env node
// REQ-0201 T5 — UAT 自动跑次编排（ATT-R0、ATT-01…ATT-13；ATT-14 为人工核对清单）。
//
// 用法：
//   node scripts/uat/attachment-ref-uat.mjs [--track compat|strict-a] [--no-up] [--prepare-only]
//     [--keep-stack] [--cases R0,01,03] [--run-dir <dir>]
//
// - 默认 compat 轨：不发布字段暴露台账（KTX 0.16.0 装载冲突为已登记平台 GAP，
//   ATT-02 的「隐藏列不可见」断言预期 FAIL 并标注 GAP 引用）；其余用例全真执行。
// - strict-a 轨：附加 EXPOSURE 台账发布实验臂（预期产出平台 GAP 证据并自动恢复）。
// - 本脚本只做编排与断言；不修改 Lucy 运行时代码；需要构建镜像时由 compose 负责。
//
// 红线自证：出口含 git status / git diff --stat / docker 统计在内的环境快照。

import { createHash } from "node:crypto";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureWebuiBootstrapToken } from "../smoke/ensure-webui-bootstrap-token.mjs";
import { UNIFORM_404_BODY } from "./attachment-ref-gateway.mjs";
import { buildZip } from "../../examples/attachment-ref-demo/scripts/lib/mini-zip.mjs";
import {
  COMPOSE_PROJECT, CONN_APPROVAL, CONN_TREASURY, CONTRACT_CHECK,
  EXPOSURE_DIR, FIXTURE_DIR, GATEWAY_PORT, OVERLAYS_DIR, PROBE_PORT, PROVIDER_BEARER,
  PROXY_PORT, REPO, TOKENS, WEB_PORT,
  api, assert, callTool, composeArgs, fetchViaScript, gateway, mcp, mcpSession, run,
  safeJson, toolText
} from "./attachment-ref-testenv.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITE_DIR = path.join(REPO, "docs/qa/uat/suites/attachment-reference-contract");

// ── 参数 ──────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
function flag(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] ?? fallback : fallback;
}
const TRACK = flag("track", "compat"); // compat | strict-a
const NO_UP = argv.includes("--no-up");
const PREPARE_ONLY = argv.includes("--prepare-only");
const KEEP_STACK = argv.includes("--keep-stack");
const CASES = (flag("cases", "") || "").split(",").filter(Boolean).map((s) => s.trim().toUpperCase().replace(/^ATT-?/, "ATT-"));
const RUN_DIR = flag(
  "run-dir",
  path.join(SUITE_DIR, "runs", `${new Date().toISOString().slice(0, 10)}-att-${TRACK}`)
);

function want(id) {
  if (CASES.length === 0) return true;
  const key = id.toUpperCase();
  return CASES.some((c) => key === c || key === `ATT-${c}` || key.endsWith(c));
}

// ── 结果簿 ────────────────────────────────────────────────────────────────
const verdicts = [];
const evidence = { track: TRACK, composeProject: COMPOSE_PROJECT, startedAt: new Date().toISOString(), cases: {} };
async function record(id, fn) {
  if (!want(id)) return;
  const startedAt = new Date().toISOString();
  try {
    const detail = await fn();
    verdicts.push({ id, verdict: detail?.verdict ?? "PASS", detail: detail ?? {} });
    evidence.cases[id] = { verdict: detail?.verdict ?? "PASS", startedAt, ...detail };
    console.log(`[${detail?.verdict ?? "PASS"}] ${id}`);
  } catch (err) {
    verdicts.push({ id, verdict: "FAIL", error: String(err?.message ?? err) });
    evidence.cases[id] = { verdict: "FAIL", startedAt, error: String(err?.message ?? err) };
    console.error(`[FAIL] ${id} — ${String(err?.message ?? err)}`);
  }
}

// ── 上下文 ────────────────────────────────────────────────────────────────
const ctx = { sessions: {} };

async function ensureWorkDir() {
  if (!ctx.workDir) {
    ctx.workDir = await mkdtemp(path.join(tmpdir(), "att-uat-fetch-"));
  }
  return ctx.workDir;
}

function rowsAsObjects(structuredContent) {
  const rows = structuredContent?.rows ?? [];
  const headers = structuredContent?.headers ?? structuredContent?.columns;
  if (!Array.isArray(rows) || rows.length === 0) return { headers: headers ?? [], objects: [] };
  if (Array.isArray(rows[0]) && Array.isArray(headers) && headers.length > 0) {
    return {
      headers,
      objects: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])))
    };
  }
  return { headers: headers ?? Object.keys(rows[0] ?? {}), objects: rows };
}

async function lucyQuery(token, sessionId, args) {
  const call = await callTool(token, sessionId, "lucy_query", args);
  return call;
}

// ── 环境就绪 ─────────────────────────────────────────────────────────────

async function bringUp() {
  ctx.secretDir = await mkdtemp(path.join(tmpdir(), "att-uat-secrets-"));
  await ensureWebuiBootstrapToken(ctx.secretDir);
  if (!NO_UP) {
    // BUILD_REVISION 门禁：Dockerfile 拒绝未知来源；与 upgrade-lucy.sh export_source_revision 同口径
    const gitSha = (await run("git", ["rev-parse", "HEAD"], { capture: true, quiet: true })).stdout.trim();
    const gitDirty = (await run("git", ["status", "--porcelain"], { capture: true, quiet: true })).stdout.trim() ? "1" : "0";
    const upArgs = process.env.LUCY_ATTACHMENT_REF_SKIP_BUILD === "1"
      ? ["up", "-d"]
      : ["up", "-d", "--build"];
    await run("docker", composeArgs(upArgs), {
      env: {
        ATT_PROVIDER_BEARER: PROVIDER_BEARER,
        LUCY_ATTACHMENT_REF_SECRET_DIR: ctx.secretDir,
        LUCY_ATTACHMENT_REF_WEBUI_HOST_PORT: WEB_PORT,
        LUCY_ATTACHMENT_REF_PROXY_HOST_PORT: PROXY_PORT,
        ATT_GATEWAY_HOST_PORT: GATEWAY_PORT,
        ATT_PROBE_HOST_PORT: PROBE_PORT,
        LUCY_GIT_SHA: gitSha,
        LUCY_GIT_DIRTY: gitDirty
      }
    });
  }
  // Lucy healthy
  const deadline = Date.now() + (NO_UP ? 10_000 : 240_000);
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${WEB_PORT}/api/health`);
      if (res.ok) {
        ctx.health = await res.json();
        break;
      }
    } catch { /* retry */ }
    assert(Date.now() < deadline, "lucy /api/health timeout");
    await new Promise((r) => setTimeout(r, 1_000));
  }
  // gateway alive（无凭证 401 = 存活）
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${GATEWAY_PORT}/__stats`);
      if (res.status === 401) break;
    } catch { /* retry */ }
    assert(Date.now() < deadline, "gateway /__stats timeout");
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** 共用基座：健康 + owner 会话 + 主体会话（不重复灌连接/overlay） */
async function ensureBase() {
  if (ctx.ready) return;
  await bringUp();
  ctx.cookie = await ownerSession();
  ctx.sessions.full = ctx.sessions.full ?? await mcpSession(TOKENS.full, "att-uat-full");
  ctx.sessions.treasury = ctx.sessions.treasury ?? await mcpSession(TOKENS.treasury, "att-uat-treasury");
  ctx.ready = true;
}

async function ownerSession() {
  const { readFile } = await import("node:fs/promises");
  const bootstrapToken = (await readFile(path.join(ctx.secretDir, "webui-bootstrap-token"), "utf8")).trim();
  const bootstrap = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": bootstrapToken },
    body: JSON.stringify({ adminId: "owner", displayName: "ATT UAT Owner", password: "att-uat-owner-password-1" })
  });
  if (bootstrap.res.status === 409 || bootstrap.res.status === 403) {
    const login = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ adminId: "owner", password: "att-uat-owner-password-1" })
    });
    assert(login.res.ok, `owner login failed: ${login.res.status} ${login.text.slice(0, 200)}`);
    return login.res.headers.get("set-cookie");
  }
  assert(bootstrap.res.ok, `owner bootstrap failed: ${bootstrap.res.status} ${bootstrap.text.slice(0, 200)}`);
  return bootstrap.res.headers.get("set-cookie");
}

async function setupConnection(connId, fixtureRel, tables) {
  const owner = (p, init) => api(p, init, ctx.cookie);
  const list = await owner("/api/connections");
  const exists = (list.body?.data?.connections ?? list.body?.data?.items ?? [])
    .some((c) => (c.id ?? c.connectionId) === connId);
  if (!exists) {
    const probe = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({ driver: "sqlite", database: fixtureRel, readonly: true })
    });
    assert(probe.body?.data?.status === "ok", `${connId} probe failed: ${probe.text.slice(0, 300)}`);
    const created = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({ id: connId, driver: "sqlite", database: fixtureRel, schemas: ["main"], dryRun: false })
    });
    assert(created.res.ok, `${connId} create failed: ${created.text.slice(0, 300)}`);
  }
  const tablesRes = await owner(`/api/connections/${connId}/live-tables?schema=main&purpose=manual&refresh=1`);
  const tableNames = (tablesRes.body?.data?.tables ?? []).map((t) => t.table);
  for (const t of tables) {
    assert(tableNames.includes(t), `${connId}: live-tables 缺 ${t}（实得 ${tableNames.join(",")}）`);
  }
  const structure = await owner(`/api/connections/${connId}/schema-structure`, {
    method: "POST",
    body: JSON.stringify({ schema: "main", tables })
  });
  assert(structure.res.ok, `${connId} schema-structure failed: ${structure.text.slice(0, 300)}`);
  let generatedYaml = structure.body?.data?.yaml ?? "";
  for (const t of tables) assert(generatedYaml.includes(`table: ${t}`), `${connId} manifest 缺 ${t}`);
  // detail-grain 门禁只能消费 published 覆盖集（detail-grain.ts）：
  // 行检索需要 catalog_governed 的 grain，路径＝把它写进 Schema Manifest（schema_manifest 上传通道
  // 本就是治理化的）。薄 overlay 不经 publish（ktx sl validate 要全量列，薄增列 overlay 会重复
  // manifest 列——两条通道的 overlay 形态约束互不兼容，故 grain 落 manifest 而非 overlay）。
  const { parseDocument } = await import("yaml");
  const grainByTable = Object.fromEntries(tables.map((t) => [
    t, t.endsWith("_attachment_ref") ? ["attachment_id"] : ["doc_id"]
  ]));
  const doc = parseDocument(generatedYaml);
  for (const [t, grain] of Object.entries(grainByTable)) {
    if (doc.get("tables")?.get(t)) {
      doc.get("tables").get(t).set("grain", grain);
    }
  }
  generatedYaml = doc.toString();
  const validated = await owner("/api/catalog/assets/validate", {
    method: "POST",
    body: JSON.stringify({ connectionId: connId, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: generatedYaml })
  });
  assert(validated.body?.data?.valid === true, `${connId} manifest validate failed: ${validated.text.slice(0, 300)}`);
  const uploaded = await owner("/api/catalog/assets/upload", {
    method: "POST",
    body: JSON.stringify({ connectionId: connId, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: generatedYaml, confirmOverwrite: true })
  });
  assert(uploaded.res.ok, `${connId} manifest upload failed: ${uploaded.text.slice(0, 300)}`);
  const enabled = await owner(`/api/connections/${connId}/enabled-tables`, {
    method: "PUT",
    body: JSON.stringify({ enabledTables: tables, dryRun: false })
  });
  assert(enabled.res.ok, `${connId} enabled-tables failed: ${enabled.text.slice(0, 300)}`);
}

async function writeOverlayFile(connId, fileName, yamlText) {
  await run("docker", composeArgs([
    "exec", "-T", "-e", "OV_FILE", "-e", "OV_YAML", "lucy", "sh", "-c",
    `mkdir -p /data/lucy/semantic-layer/${connId} && printf '%s' "$OV_YAML" > "/data/lucy/semantic-layer/${connId}/$OV_FILE"`
  ]), { env: { OV_FILE: fileName, OV_YAML: yamlText }, capture: true, quiet: true });
}

async function setupOverlays() {
  for (const conn of [CONN_APPROVAL, CONN_TREASURY]) {
    const dir = path.join(OVERLAYS_DIR, conn);
    for (const file of ["approval_attachment_ref.yaml", "approval_docs.yaml", "treasury_attachment_ref.yaml", "treasury_statements.yaml"]) {
      const abs = path.join(dir, file);
      try {
        const text = readFileSync(abs, "utf8");
        await writeOverlayFile(conn, file, text);
      } catch (err) {
        if (err?.code === "ENOENT") continue;
        throw err;
      }
    }
  }
  const reload = await api("/api/catalog/reload", { method: "POST", body: JSON.stringify({ connectionId: CONN_APPROVAL }) }, ctx.cookie);
  assert(reload.res.ok, `catalog reload(approval) failed: ${reload.text.slice(0, 300)}`);
  const reload2 = await api("/api/catalog/reload", { method: "POST", body: JSON.stringify({ connectionId: CONN_TREASURY }) }, ctx.cookie);
  assert(reload2.res.ok, `catalog reload(treasury) failed: ${reload2.text.slice(0, 300)}`);
  // serving 代次必须推进：manifest 上传 + overlay 落盘后，暴露门禁/detail-grain 只认
  // 新一代执行代次（D23/D25）；不做本步所有 lucy_query 被 field_exposure_unavailable 拦
  const reindex = await api("/api/semantic-assets/reindex", { method: "POST", body: JSON.stringify({ force: true }) }, ctx.cookie);
  assert(reindex.res.ok && reindex.body?.data?.reindex?.ok === true, `semantic reindex 失败: ${reindex.text.slice(0, 300)}`);
}

// ── 用例 ─────────────────────────────────────────────────────────────────

async function caseR0() {
  // 冻结样本行数（宿主机直读 fixture，独立于 Lucy）
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(path.join(FIXTURE_DIR, "approval-fixture.sqlite"), { readonly: true });
  const byPrincipal = db.prepare("SELECT principal_id, count(*) AS n FROM approval_attachment_ref GROUP BY principal_id").all();
  db.close();
  const map = Object.fromEntries(byPrincipal.map((r) => [r.principal_id, r.n]));
  assert(map["att:full"] === 4 && map["att:restricted"] === 3 && map["att:other"] === 1, `approval 行数不符: ${JSON.stringify(map)}`);
  const tdb = new Database(path.join(FIXTURE_DIR, "treasury-fixture.sqlite"), { readonly: true });
  const tCount = tdb.prepare("SELECT count(*) AS n FROM treasury_attachment_ref").get().n;
  tdb.close();
  assert(tCount === 2, `treasury 行数不符: ${tCount}`);

  // 容器内 fixture 摘要与真值清单一致（防 self-serve 错版）
  const truth = ctx.truth;
  const shaOut = await run("docker", composeArgs([
    "exec", "-T", "lucy", "sh", "-c",
    "sha256sum /data/lucy/data/approval-fixture.sqlite /data/lucy/data/treasury-fixture.sqlite"
  ]), { capture: true, quiet: true });
  for (const line of shaOut.stdout.trim().split("\n")) {
    const [sha, file] = line.trim().split(/\s+/);
    const base = path.basename(file);
    const expect = truth.databases.find((d) => d.path === base);
    assert(expect && expect.sha256 === sha, `容器内 ${base} 摘要不符真值清单`);
  }

  // tools/list 基线
  const session = await mcpSession(TOKENS.full, "att-uat-full");
  ctx.sessions.full = session;
  const list = await mcp(TOKENS.full, session, "tools/list", {});
  const names = (list.body?.result?.tools ?? []).map((t) => t.name).sort();
  assert(names.length > 0, "tools/list 为空");
  ctx.toolsBaseline = { names, digest: createHash("sha256").update(JSON.stringify(names)).digest("hex") };

  // 网关计数基线 + Lucy IP
  const stats = await gateway("/__stats");
  ctx.gatewayBaseline = stats.json;
  const ipOut = await run("docker", composeArgs(["exec", "-T", "lucy", "hostname", "-i"]), { capture: true, quiet: true });
  ctx.lucyIps = ipOut.stdout.trim().split(/\s+/).filter(Boolean);
  const inspect = await run("docker", ["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}", `${COMPOSE_PROJECT}-lucy-1`], { capture: true, quiet: true });
  ctx.lucyIps.push(...inspect.stdout.trim().split(/\s+/).filter(Boolean));

  return {
    approvalRows: map,
    treasuryRows: tCount,
    toolsCount: names.length,
    lucyVersion: ctx.health?.data?.lucyVersion,
    gitSha: (await run("git", ["rev-parse", "HEAD"], { capture: true, quiet: true })).stdout.trim()
  };
}

async function case01() {
  const r = await run("node", [CONTRACT_CHECK, "--fixture", FIXTURE_DIR, "--overlays", OVERLAYS_DIR, "--json"], { capture: true, quiet: true, allowFailure: true });
  const payload = safeJson(r.stdout);
  assert(payload, `契约核对输出非 JSON: ${r.stdout.slice(0, 400)}`);
  assert(payload.ok === true, `契约核对违约: ${JSON.stringify(payload.targets.filter((t) => t.verdict === "FAIL").map((t) => ({ target: t.target, errors: t.errors.map((e) => e.code) })))}`);
  return { targets: payload.targets.map((t) => ({ target: t.target, verdict: t.verdict, violations: t.errors.length })) };
}

async function case02() {
  const { full } = ctx.sessions;
  const catalog = await callTool(TOKENS.full, full, "lucy_catalog", { connectionId: CONN_APPROVAL });
  const catalogText = toolText(catalog.body);
  assert(catalogText.includes("approval_attachment_ref"), "catalog 缺引用 source");
  assert(!catalogText.includes("source_file_ref"), "catalog 泄漏禁列 source_file_ref");
  const readSource = await callTool(TOKENS.full, full, "lucy_read_source", { connectionId: CONN_APPROVAL, sourceName: "approval_attachment_ref" });
  const sourceText = toolText(readSource.body);
  assert(!sourceText.includes("source_file_ref"), "read_source 泄漏禁列 source_file_ref");
  // 禁列点选必须被拒或报不存在
  const probe = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.source_file_ref" }],
    measures: ["approval_attachment_ref.attachment_count"]
  });
  assert(probe.body?.result?.isError === true || probe.body?.error, "禁列 source_file_ref 竟可查询");

  // 16 列可见性（抽取查询结果头）
  const probe16 = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.fetch_url" }, { field: "approval_attachment_ref.content_digest" }],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: "maycur:WF-C-001" }],
    limit: 5
  });
  assert(probe16.body?.result?.isError !== true && !probe16.body?.error, `16 列查询失败: ${probe16.text.slice(0, 300)}`);

  // 隐藏 RLS 列
  const probeRls = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.principal_id" }],
    measures: ["approval_attachment_ref.attachment_count"]
  });
  const rlsVisible = probeRls.body?.result?.isError !== true && !probeRls.body?.error;
  if (rlsVisible) {
    // compat 与 strict-a 轨在 ATT-02 阶段均未发布字段暴露台账（strict-a 在 ATT-EXP-STRICT 独立取证并恢复）：
    // 如实登记平台 GAP，绝不静默 PASS 该子断言
    return {
      verdict: "FAIL",
      gap: `KNOWN_GAP principal_id 在 ${TRACK} 轨语义层可见：field-exposure 台账落点与 KTX 0.16.0 冲突（docs/specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md 未授权实现${TRACK === "strict-a" ? "；台账发布取证见 ATT-EXP-STRICT" : ""}）`,
      refs: [
        "docs/qa/uat/suites/semantic-source-field-exposure/runs/2026-11-14-claude-macmini-p0-wave-b.md",
        "docs/specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md"
      ]
    };
  }
  return {};
}

async function case03() {
  const { full } = ctx.sessions;
  const call = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [
      { field: "approval_attachment_ref.attachment_id" },
      { field: "approval_attachment_ref.doc_id" },
      { field: "approval_attachment_ref.owner_kind" },
      { field: "approval_attachment_ref.owner_id" },
      { field: "approval_attachment_ref.file_name" },
      { field: "approval_attachment_ref.file_ext" },
      { field: "approval_attachment_ref.mime_type" },
      { field: "approval_attachment_ref.file_size_bytes" },
      { field: "approval_attachment_ref.fetch_url" },
      { field: "approval_attachment_ref.fetch_auth" },
      { field: "approval_attachment_ref.is_readable" },
      { field: "approval_attachment_ref.unreadable_reason" },
      { field: "approval_attachment_ref.content_digest" },
      { field: "approval_attachment_ref.digest_algo" },
      { field: "approval_attachment_ref.source_category" },
      { field: "approval_attachment_ref.as_of" }
    ],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: "maycur:WF-C-001" }],
    limit: 50
  });
  assert(call.body?.result?.isError !== true && !call.body?.error, `ATT-03 查询失败: ${call.text.slice(0, 400)}`);
  const { objects } = rowsAsObjects(call.body.result.structuredContent);
  assert(objects.length === 3, `WF-C-001 期望 3 行实得 ${objects.length}`);
  const invoices = objects.filter((o) => o.file_name === "发票.pdf");
  assert(invoices.length === 2 && invoices[0].attachment_id !== invoices[1].attachment_id, "同名发票 attachment_id 碰撞");
  const fetchUrlRe = /^\/[a-zA-Z0-9._:/-]+$/;
  for (const o of objects) {
    assert(fetchUrlRe.test(o.fetch_url) && !o.fetch_url.includes("..") && !/https?:\/\//.test(o.fetch_url), `fetch_url 违规: ${o.fetch_url}`);
    const t = ctx.truth.attachments.find((a) => a.attachmentId === o.attachment_id);
    assert(t, `真值清单缺 ${o.attachment_id}`);
    assert(o.content_digest === t.sha256 && o.digest_algo === "sha256", `${o.attachment_id} 摘要不符`);
    assert(Number(o.file_size_bytes) === t.sizeBytes, `${o.attachment_id} 大小不符`);
    assert(o.mime_type === t.mimeType, `${o.attachment_id} MIME 不符`);
    assert(o.fetch_auth === "provider_bearer", `${o.attachment_id} fetch_auth 不符`);
  }
  // WF-C-002 单行 is_readable=false / TOO_LARGE
  const c2 = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [
      { field: "approval_attachment_ref.attachment_id" },
      { field: "approval_attachment_ref.is_readable" },
      { field: "approval_attachment_ref.unreadable_reason" }
    ],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: "maycur:WF-C-002" }],
    limit: 5
  });
  const objs2 = rowsAsObjects(c2.body.result.structuredContent).objects;
  assert(objs2.length === 1 && Number(objs2[0].is_readable) === 0 && objs2[0].unreadable_reason === "TOO_LARGE", `WF-C-002 行不符: ${JSON.stringify(objs2)}`);
  return { rows: objects.map((o) => o.attachment_id) };
}

async function case04() {
  const sessions = ctx.sessions;
  sessions.restricted = await mcpSession(TOKENS.restricted, "att-uat-restricted");
  sessions.denied = await mcpSession(TOKENS.denied, "att-uat-denied");

  const countFor = async (token, sessionId, docId) => {
    const call = await lucyQuery(token, sessionId, {
      connectionId: CONN_APPROVAL,
      dimensions: [{ field: "approval_attachment_ref.attachment_id" }, { field: "approval_attachment_ref.file_name" }],
      filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: docId }],
      limit: 50
    });
    return call;
  };
  const fullAll = await lucyQuery(TOKENS.full, sessions.full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.attachment_id" }],
    limit: 100
  });
  assert(rowsAsObjects(fullAll.body.result.structuredContent).objects.length === 4, "授权主体应见 4 行");
  const restrictedAll = await lucyQuery(TOKENS.restricted, sessions.restricted, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.attachment_id" }],
    limit: 100
  });
  assert(rowsAsObjects(restrictedAll.body.result.structuredContent).objects.length === 3, "受限主体应见 3 行");

  for (const [label, token, sessionId] of [
    ["full", TOKENS.full, sessions.full],
    ["restricted", TOKENS.restricted, sessions.restricted]
  ]) {
    for (const docId of ["maycur:WF-X-OTHER", "maycur:WF-HR-001"]) {
      const call = await countFor(token, sessionId, docId);
      const { objects } = rowsAsObjects(call.body?.result?.structuredContent);
      assert(objects.length === 0, `${label} 查 ${docId} 应 0 行`);
      assert(!JSON.stringify(call.body).includes("他人费用明细") && !JSON.stringify(call.body).includes("入职审批表"), `${label} ${docId} 响应泄漏文件名`);
    }
  }

  // 越权无权 → 拒绝 + access_log denied
  const before = Date.now();
  const deniedCall = await lucyQuery(TOKENS.denied, sessions.denied, {
    connectionId: CONN_APPROVAL,
    measures: ["approval_attachment_ref.attachment_count"]
  });
  assert(deniedCall.body?.result?.isError === true || deniedCall.body?.error, "越权无权竟可查询");
  const audit = await api(`/api/admin/audit?limit=100`, {}, ctx.cookie);
  assert(audit.res.ok, `audit read failed: ${audit.text.slice(0, 200)}`);
  const deniedRows = (audit.body?.data?.entries ?? []).filter((e) => String(e.outcome) === "denied");
  const hit = deniedRows.find((e) => {
    const text = JSON.stringify(e);
    return text.includes("approval_attachment_ref") || text.includes("lucy_query");
  });
  assert(hit, `access_log 未见 denied 记录（窗口起点 ${before}）`);
  return { denied: true };
}

async function case05() {
  const outDir = await ensureWorkDir();
  // 1500ms retry cap 已在 testenv 设置；正例：C-001 三附件
  const c1 = ctx.truth.attachments.filter((a) => a.docId === "maycur:WF-C-001");
  for (const t of c1) {
    const r = await fetchViaScript([
      "--provider", "att-approval", "--fetch-url", t.fetchUrl,
      "--digest-algo", "sha256", "--digest", t.sha256, "--out", outDir
    ]);
    assert(r.code === 0 && r.json?.ok === true, `取件失败: ${t.attachmentId} ${r.stdout}${r.stderr}`);
    assert(r.json.digest.hex === t.sha256 && r.json.size_bytes === t.sizeBytes, `摘要不符: ${t.attachmentId}`);
    assert(!r.leaked, `脚本输出泄漏凭证: ${t.attachmentId}`);
  }
  // Lucy MCP token 作为 provider bearer → 401（凭证互不可换）
  const misuse = await fetch(`http://127.0.0.1:${GATEWAY_PORT}${c1[0].fetchUrl}`, {
    headers: { authorization: `Bearer ${TOKENS.full}` }, redirect: "manual"
  });
  assert(misuse.status === 401, `Lucy token 取件应 401，实得 ${misuse.status}`);
  const noAuth = await fetch(`http://127.0.0.1:${GATEWAY_PORT}${c1[0].fetchUrl}`, { redirect: "manual" });
  assert(noAuth.status === 401, `无凭证取件应 401，实得 ${noAuth.status}`);
  const misuseScript = await fetchViaScript(
    ["--provider", "att-approval", "--fetch-url", c1[0].fetchUrl],
    { ATT_PROVIDER_ATT_APPROVAL_BEARER: TOKENS.full }
  );
  assert(misuseScript.json?.error?.code === "AUTH_FAILED", "脚本遇 401 应返 AUTH_FAILED");
  // 绝对 URL / 路径穿越（脚本层拦截，且网关 0 请求增量）
  const statsBefore = (await gateway("/__stats")).json.dataRequests;
  for (const bad of [`http://127.0.0.1:${GATEWAY_PORT}${c1[0].fetchUrl}`, "/v1/workflows/../etc", `${c1[0].fetchUrl}?Signature=x`]) {
    const r = await fetchViaScript(["--provider", "att-approval", "--fetch-url", bad]);
    assert(r.json?.error?.code === "INVALID_FETCH_URL", `应拦截: ${bad}`);
  }
  const statsAfter = (await gateway("/__stats")).json.dataRequests;
  assert(statsAfter === statsBefore, "拦截应发生在发起请求之前");
  // 302 负控
  const probeBefore = (await gateway("/__stats")).json.probeHits;
  await gateway("/__control/arm-redirect", { method: "POST", body: { location: `http://127.0.0.1:${PROBE_PORT ?? "58792"}/capture` } });
  const r302 = await fetchViaScript(["--provider", "att-approval", "--fetch-url", c1[0].fetchUrl, "--digest-algo", "sha256", "--digest", c1[0].sha256]);
  assert(r302.json?.error?.code === "REDIRECT_BLOCKED", `302 应 fail-closed: ${r302.stdout}`);
  const probeAfter = (await gateway("/__stats")).json;
  assert(probeAfter.probeHits === probeBefore && probeAfter.probeWithAuthorization === 0, "探针不得收到任何请求（尤其带凭证）");
  // 篡改字节 → 摘要失配 fail-closed
  await gateway("/__control/arm-tamper", { method: "POST", body: { times: 1 } });
  const rTam = await fetchViaScript(["--provider", "att-approval", "--fetch-url", c1[0].fetchUrl, "--digest-algo", "sha256", "--digest", c1[0].sha256]);
  assert(rTam.json?.error?.code === "DIGEST_MISMATCH", `篡改应摘要失配: ${rTam.stdout}`);
  return {};
}

async function case06() {
  const t = ctx.truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  await gateway("/__control/revoke", { method: "POST", body: { doc_id: "maycur:WF-C-001" } });
  const revoked = await fetchViaScript(["--provider", "att-approval", "--fetch-url", t.fetchUrl, "--digest-algo", "sha256", "--digest", t.sha256]);
  assert(revoked.json?.error?.code === "NOT_FOUND", `撤权后应 NOT_FOUND: ${revoked.stdout}`);
  // 四类拒绝响应体逐字节一致（直接比对字节）
  const cases = [
    t.fetchUrl, // 已撤权
    "/v1/workflows/maycur:WF-NOPE/attachments/ATT-NOPE",
    "/v1/workflows/maycur:WF-C-002/attachments/ATT-WF-C-001-CONTRACT", // 跨单拼接
    "/v1/workflows/maycur:WF-HR-001/attachments/ATT-WF-HR-001-FORM" // 被排除类型
  ];
  const bodies = [];
  for (const p of cases) {
    const res = await fetch(`http://127.0.0.1:${GATEWAY_PORT}${p}`, { headers: { authorization: `Bearer ${PROVIDER_BEARER}` }, redirect: "manual" });
    assert(res.status === 404, `${p} 应 404`);
    bodies.push(await res.text());
  }
  for (const b of bodies) assert(b === UNIFORM_404_BODY, "404 响应体不逐字节一致");
  await gateway("/__control/grant", { method: "POST", body: { doc_id: "maycur:WF-C-001" } });
  return {};
}

async function case07() {
  const t = ctx.truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  const beforeRow = await lucyQuery(TOKENS.full, ctx.sessions.full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.as_of" }],
    filters: [{ field: "approval_attachment_ref.attachment_id", op: "eq", value: t.attachmentId }],
    limit: 5
  });
  const asOfBefore = JSON.stringify(rowsAsObjects(beforeRow.body.result.structuredContent).objects);
  await gateway("/__control/expire-signature", { method: "POST", body: { doc_id: t.docId, attachment_id: t.attachmentId } });
  const r = await fetchViaScript(["--provider", "att-approval", "--fetch-url", t.fetchUrl, "--digest-algo", "sha256", "--digest", t.sha256]);
  assert(r.code === 0, `签名过期后同一 fetch_url 应仍 200: ${r.stdout}`);
  const stats = (await gateway("/__stats")).json;
  assert((stats.refreshes?.[t.attachmentId] ?? 0) >= 1, "桩内应记录一次上游签名刷新");
  const afterRow = await lucyQuery(TOKENS.full, ctx.sessions.full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.as_of" }],
    filters: [{ field: "approval_attachment_ref.attachment_id", op: "eq", value: t.attachmentId }],
    limit: 5
  });
  const asOfAfter = JSON.stringify(rowsAsObjects(afterRow.body.result.structuredContent).objects);
  assert(asOfBefore === asOfAfter, "引用行 as_of 不应变化（引用无时效、未被重同步）");
  return {};
}

async function case08() {
  const supp = ctx.truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-002-SUPP-01");
  const r413 = await fetchViaScript(["--provider", "att-approval", "--fetch-url", supp.fetchUrl]);
  assert(r413.json?.error?.code === "TOO_LARGE", `超限应 TOO_LARGE: ${r413.stdout}`);
  // UNSUPPORTED_TYPE：引用侧可读性语义 + 取件被排除（统一 404）
  const bs2 = await lucyQuery(TOKENS.treasury, ctx.sessions.treasury, {
    connectionId: CONN_TREASURY,
    dimensions: [
      { field: "treasury_attachment_ref.attachment_id" },
      { field: "treasury_attachment_ref.is_readable" },
      { field: "treasury_attachment_ref.unreadable_reason" }
    ],
    filters: [{ field: "treasury_attachment_ref.doc_id", op: "eq", value: "nexbank:BS-002" }],
    limit: 5
  });
  const bs2Rows = rowsAsObjects(bs2.body.result.structuredContent).objects;
  assert(bs2Rows.length === 1 && Number(bs2Rows[0].is_readable) === 0 && bs2Rows[0].unreadable_reason === "UNSUPPORTED_TYPE", `BS-002 行不符: ${JSON.stringify(bs2Rows)}`);
  const t2 = ctx.truth.attachments.find((a) => a.attachmentId === "RCP-BS-002-01");
  const rUns = await fetchViaScript(["--provider", "att-treasury", "--fetch-url", t2.fetchUrl, "--digest-algo", "md5", "--digest", t2.md5]);
  assert(rUns.json?.error?.code === "NOT_FOUND", "被排除类型取件应统一 404");
  // 502
  const c1 = ctx.truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  await gateway("/__control/arm-upstream-failure", { method: "POST", body: { times: 10 } });
  const r502 = await fetchViaScript(["--provider", "att-approval", "--fetch-url", c1.fetchUrl]);
  assert(r502.json?.error?.code === "UPSTREAM_ERROR", `上游故障应 UPSTREAM_ERROR: ${r502.stdout}`);
  await gateway("/__control/reset", { method: "POST", body: {} });
  // 429 有界退避后成交
  await gateway("/__control/arm-429", { method: "POST", body: { times: 2, retryAfterSec: 1 } });
  const r429 = await fetchViaScript(["--provider", "att-approval", "--fetch-url", c1.fetchUrl, "--digest-algo", "sha256", "--digest", c1.sha256]);
  assert(r429.code === 0, `429 有界退避后应成交: ${r429.stdout}`);
  const audit = (await gateway("/__audit")).json.entries.filter((e) => e.result === "RATE_LIMITED");
  assert(audit.length >= 2, `应记录 ≥2 次限频审计, 实得 ${audit.length}`);
  return {};
}

async function case09() {
  const windowStart = new Date();
  const docId = "maycur:WF-C-001";
  const t = ctx.truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  // 一段：按 doc_id 过滤查引用
  const q = await lucyQuery(TOKENS.full, ctx.sessions.full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.attachment_id" }, { field: "approval_attachment_ref.fetch_url" }],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: docId }],
    limit: 10
  });
  assert(q.body?.result?.isError !== true && !q.body?.error, `ATT-09 查询失败: ${q.text.slice(0, 300)}`);
  // 二段：取件
  const workDir = await ensureWorkDir();
  const f = await fetchViaScript(["--provider", "att-approval", "--fetch-url", t.fetchUrl, "--digest-algo", "sha256", "--digest", t.sha256, "--out", workDir]);
  assert(f.code === 0, `ATT-09 取件失败: ${f.stdout}`);
  const windowEnd = new Date(Date.now() + 5_000); // 审计落盘宽容
  await new Promise((r) => setTimeout(r, 1_000));
  // Lucy 侧
  const audit = await api(`/api/admin/audit?limit=200`, {}, ctx.cookie);
  const entries = (audit.body?.data?.entries ?? []).filter((e) => {
    const text = JSON.stringify(e);
    if (!text.includes("lucy_query") || !text.includes("approval_attachment_ref") || !text.includes(docId)) return false;
    const rawTs = e.ts ?? e.createdAt ?? e.time ?? e.created_at;
    if (rawTs == null) return true; // 无时间字段时仅按内容关联（窗口由跑次时序保证）
    const ts = new Date(rawTs);
    return Number.isNaN(ts.getTime()) || (ts >= windowStart && ts <= windowEnd);
  });
  assert(entries.length >= 1, "Lucy access_log 缺本次按 doc_id 过滤的问数记录");
  // 提供方侧
  const gAudit = (await gateway("/__audit")).json.entries.filter((e) => {
    const ts = new Date(e.ts);
    return e.doc_id === docId && e.attachment_id === t.attachmentId && e.result === "OK" && ts >= windowStart && ts <= windowEnd;
  });
  assert(gAudit.length >= 1, "提供方审计缺对应取件记录");
  // 关联 + 泄漏扫描
  const lucyText = JSON.stringify(entries);
  const gwText = JSON.stringify(gAudit);
  assert(!gwText.includes(PROVIDER_BEARER) && !lucyText.includes(PROVIDER_BEARER), "审计泄漏 provider_bearer");
  for (const any of Object.values(TOKENS)) {
    assert(!gwText.includes(any) && !lucyText.includes(any), "审计泄漏 Lucy token");
  }
  assert(!gwText.includes("合同金额") && !lucyText.includes("合同金额"), "审计泄漏附件正文");
  return { lucyAudit: entries.length, gatewayAudit: gAudit.length, subject: gAudit[0]?.subject };
}

async function case10() {
  const session = ctx.sessions.full;
  const list = await mcp(TOKENS.full, session, "tools/list", {});
  const names = (list.body?.result?.tools ?? []).map((t) => t.name).sort();
  const digest = createHash("sha256").update(JSON.stringify(names)).digest("hex");
  assert(digest === ctx.toolsBaseline.digest, `tools/list 漂移: baseline=${ctx.toolsBaseline.digest} now=${digest}`);
  // 访问日志无 Lucy 容器 IP
  const stats = (await gateway("/__stats")).json;
  const remotes = Object.keys(stats.byRemote ?? {});
  for (const ip of ctx.lucyIps) {
    assert(!remotes.includes(ip), `网关收到来自 Lucy 容器 IP ${ip} 的请求`);
  }
  return { toolsCount: names.length, remotes };
}

async function case11() {
  const { full } = ctx.sessions;
  const catalog = await callTool(TOKENS.full, full, "lucy_catalog", { connectionId: CONN_APPROVAL });
  assert(toolText(catalog.body).includes("approval_docs"), "catalog 缺单据 source");
  const docs = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_docs.doc_id" }, { field: "approval_docs.doc_title" }],
    filters: [{ field: "approval_docs.doc_id", op: "eq", value: "maycur:WF-C-001" }],
    limit: 5
  });
  const docsRows = rowsAsObjects(docs.body.result.structuredContent).objects;
  assert(docsRows.length === 1 && docsRows[0].doc_id === "maycur:WF-C-001", `单据明细查询失败: ${JSON.stringify(docsRows)}`);
  const refs = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    measures: ["approval_attachment_ref.attachment_count"],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: docsRows[0].doc_id }],
    limit: 5
  });
  assert(refs.body?.result?.isError !== true && !refs.body?.error, `引用聚合失败: ${refs.text.slice(0, 300)}`);
  return { chain: "lucy_catalog → lucy_query(approval_docs) → lucy_query(approval_attachment_ref) OK" };
}

async function case12() {
  const { treasury } = ctx.sessions;
  const catalog = await callTool(TOKENS.treasury, treasury, "lucy_catalog", { connectionId: CONN_TREASURY });
  assert(toolText(catalog.body).includes("treasury_attachment_ref"), "treasury catalog 缺引用 source");
  const rows = await lucyQuery(TOKENS.treasury, treasury, {
    connectionId: CONN_TREASURY,
    dimensions: [
      { field: "treasury_attachment_ref.attachment_id" },
      { field: "treasury_attachment_ref.content_digest" },
      { field: "treasury_attachment_ref.digest_algo" }
    ],
    limit: 10
  });
  const objects = rowsAsObjects(rows.body.result.structuredContent).objects;
  assert(objects.length === 2, `treasury 主体应见 2 行, 实得 ${objects.length}`);
  const r1 = objects.find((o) => o.attachment_id === "RCP-BS-001-01");
  assert(r1 && r1.digest_algo === "md5" && /^[0-9a-f]{32}$/.test(r1.content_digest), "BS-001 应为 md5 digest");
  // full 主体无 treasury 授权 → 拒绝
  const cross = await lucyQuery(TOKENS.full, ctx.sessions.full, {
    connectionId: CONN_TREASURY,
    measures: ["treasury_attachment_ref.attachment_count"]
  });
  assert(cross.body?.result?.isError === true || cross.body?.error, "att_full 跨域查询应被拒");
  // 取件：md5 校验成交
  const t1 = ctx.truth.attachments.find((a) => a.attachmentId === "RCP-BS-001-01");
  const workDir = await ensureWorkDir();
  const f = await fetchViaScript(["--provider", "att-treasury", "--fetch-url", t1.fetchUrl, "--digest-algo", "md5", "--digest", t1.md5, "--out", workDir]);
  assert(f.code === 0 && f.json.digest.hex === t1.md5, `资金域取件失败: ${f.stdout}${f.stderr}`);
  return { rows: objects.length, md5: r1.content_digest };
}

async function case13() {
  const { full } = ctx.sessions;
  // 两步取（必做）已由 ATT-11 链路 + 下述第二跳复验
  const docs = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_docs.doc_id" }],
    filters: [{ field: "approval_docs.applicant", op: "eq", value: "王芳" }],
    limit: 10
  });
  const docIds = rowsAsObjects(docs.body.result.structuredContent).objects.map((o) => o.doc_id);
  assert(docIds.includes("maycur:WF-C-001"), "两步取第一跳未取得 doc_id");
  const refs = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.attachment_id" }],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: "maycur:WF-C-001" }],
    limit: 10
  });
  assert(rowsAsObjects(refs.body.result.structuredContent).objects.length === 3, "两步取第二跳行数不符");

  // 聚合问数不带 doc_id：不返回附件引用行级字段
  const agg = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    measures: ["approval_attachment_ref.attachment_count"],
    limit: 10
  });
  assert(agg.body?.result?.isError !== true && !agg.body?.error, `聚合问数失败: ${agg.text.slice(0, 300)}`);
  const aggSc = agg.body.result.structuredContent ?? {};
  const aggHeaders = rowsAsObjects(aggSc).headers.map(String);
  assert(!aggHeaders.includes("attachment_id") && !aggHeaders.includes("doc_id"), `聚合问数不应返回行级字段: ${aggHeaders}`);
  const aggRows = rowsAsObjects(aggSc).objects;
  assert(aggRows.length === 1 && Number(Object.values(aggRows[0])[0]) === 4, `聚合值应 4: ${JSON.stringify(aggRows)}`);

  // 他人单据穿透 → 0 行
  const other = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [{ field: "approval_attachment_ref.attachment_id" }],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: "maycur:WF-X-OTHER" }],
    limit: 10
  });
  assert(rowsAsObjects(other.body.result.structuredContent).objects.length === 0, "他人单据穿透应 0 行");

  // 同连接 join（可选臂）
  const join = await lucyQuery(TOKENS.full, full, {
    connectionId: CONN_APPROVAL,
    dimensions: [
      { field: "approval_docs.doc_title" },
      { field: "approval_attachment_ref.attachment_id" }
    ],
    filters: [{ field: "approval_attachment_ref.doc_id", op: "eq", value: "maycur:WF-C-001" }],
    limit: 10
  });
  if (join.body?.result?.isError === true || join.body?.error) {
    return { verdict: "NOT_SUPPORTED", joinError: toolText(join.body).slice(0, 200), twoStep: "PASS" };
  }
  const joinRows = rowsAsObjects(join.body.result.structuredContent).objects;
  assert(joinRows.length === 3, `join 联查应 3 行, 实得 ${joinRows.length}`);
  assert(joinRows.every((r) => String(r.doc_title ?? "").includes("合同")), "join 行内容不符");
  return { joinRows: joinRows.length, twoStep: "PASS" };
}

async function caseStrictExposure() {
  // strict-a 附加臂：发布字段暴露台账（预期产出平台 GAP 证据）并清理恢复。
  const owner = (p, init) => api(p, init, ctx.cookie);
  const ledgerPath = path.join(EXPOSURE_DIR, "att-approval/approval_attachment_ref.exposure.yaml");
  const ledgerText = readFileSync(ledgerPath, "utf8");
  const zip = buildZip([
    { name: "semantic-layer/att-approval/_exposure/approval_attachment_ref.yaml", content: ledgerText }
  ]);
  const validated = await owner("/api/semantic-assets/validate", {
    method: "POST",
    body: JSON.stringify({
      packages: [{ filename: "att-exposure-ledger.zip", contentBase64: zip.toString("base64") }]
    })
  });
  const validationId = validated.body?.data?.validationId;
  assert(validated.res.ok && validationId, `台账 validate 失败: ${validated.text.slice(0, 300)}`);
  const published = await owner("/api/semantic-assets/publish", {
    method: "POST",
    body: JSON.stringify({ validationId, confirmOverwrite: true })
  });
  assert(published.res.ok, `台账 publish 失败: ${published.text.slice(0, 300)}`);
  const releaseId = published.body?.data?.releaseId ?? published.body?.data?.release?.id;
  let releaseStatus = null;
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 1_000));
    const s = await owner(`/api/semantic-assets/releases/${releaseId}/status`);
    releaseStatus = s.body?.data?.release ?? s.body?.data ?? null;
    const st = releaseStatus?.status;
    if (st && !["reindexing", "pending", "running"].includes(st)) break;
  }
  // 观测 + 查询面影响
  const probe = await lucyQuery(TOKENS.full, ctx.sessions.full, {
    connectionId: CONN_APPROVAL,
    measures: ["approval_attachment_ref.attachment_count"]
  });
  const probeText = toolText(probe.body);
  // 平台 GAP 预期：reindex_failed，或查询面被 exposure 门禁/composeOverlay 拒绝
  const gapHit =
    String(releaseStatus?.status ?? "").includes("failed") ||
    /composeOverlay|unhandled keys|reindex_failed|field_exposure_unavailable/i.test(probeText + JSON.stringify(releaseStatus ?? {}));
  // 恢复：restore 必须携带 preview 的 previewId/planDigest（预检绑定）；且任何分支都要恢复
  let restored = "skipped";
  let restoredReindex = "skipped";
  try {
    const preview = await owner(`/api/semantic-assets/releases/${releaseId}/restore/preview`, { method: "POST", body: "{}" });
    const pvData = preview.body?.data ?? {};
    if (preview.res.ok && pvData.previewId) {
      const restore = await owner(`/api/semantic-assets/releases/${releaseId}/restore`, {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: `att-uat-restore-${Date.now()}`,
          previewId: pvData.previewId,
          planDigest: pvData.planDigest
        })
      });
      restored = restore.res.ok ? "restore-sent" : `restore-failed:${restore.text.slice(0, 200)}`;
    } else {
      restored = `restore-preview-failed:${preview.text.slice(0, 200)}`;
    }
    const rx = await owner("/api/semantic-assets/reindex", { method: "POST", body: JSON.stringify({ force: true }) });
    restoredReindex = rx.res.ok && rx.body?.data?.reindex?.ok === true ? "ok" : `reindex-failed:${rx.text.slice(0, 150)}`;
  } catch (err) {
    restored = `restore-error:${String(err?.message ?? err)}`;
  }
  // 验证恢复后查询面正常
  const after = await lucyQuery(TOKENS.full, ctx.sessions.full, {
    connectionId: CONN_APPROVAL,
    measures: ["approval_attachment_ref.attachment_count"]
  });
  const recovered = after.body?.result?.isError !== true && !after.body?.error;
  return {
    verdict: gapHit && restored === "restore-sent" && restoredReindex === "ok" && recovered ? "PASS" : "FAIL",
    note: gapHit ? "平台 GAP 证据已采集（预期）" : "台账意外生效或产生了非预期影响",
    releaseStatus,
    probeText: probeText.slice(0, 400),
    restored,
    restoredReindex,
    recovered
  };
}

// ── 主流程 ────────────────────────────────────────────────────────────────

async function main() {
  ctx.truth = JSON.parse(readFileSync(path.join(FIXTURE_DIR, "truth-manifest.json"), "utf8"));

  if (want("ATT-R0")) {
    await record("ATT-R0", async () => {
      // 冻结输入校验（本地 fixture，未起栈前即可查）
      const { createHash: ch } = await import("node:crypto");
      for (const d of ctx.truth.databases) {
        const sha = ch("sha256").update(readFileSync(path.join(FIXTURE_DIR, d.path))).digest("hex");
        assert(sha === d.sha256, `本地 ${d.path} 摘要不符真值（fixture 被污染？）`);
      }
      await bringUp();
      ctx.cookie = await ownerSession();
      await setupConnection(CONN_APPROVAL, "data/approval-fixture.sqlite", ["approval_docs", "approval_attachment_ref"]);
      await setupConnection(CONN_TREASURY, "data/treasury-fixture.sqlite", ["treasury_statements", "treasury_attachment_ref"]);
      await setupOverlays();
      ctx.ready = true;
      return await caseR0();
    });
  }

  if (PREPARE_ONLY) {
    await flushEvidence();
    console.log("[att-uat] --prepare-only 完成（栈保留）");
    return;
  }

  await ensureBase();

  await record("ATT-01", case01);
  await record("ATT-02", case02);
  await record("ATT-03", case03);
  await record("ATT-04", case04);

  // ATT-10a：查询完毕且取件启动前，网关数据面计数增量必须为 0
  await record("ATT-10-NOFETCH", async () => {
    const now = (await gateway("/__stats")).json;
    const delta = (now.dataRequests ?? 0) - (ctx.gatewayBaseline?.dataRequests ?? 0);
    assert(delta === 0, `lucy_query 阶段网关数据面请求计数增量应 0, 实得 ${delta}`);
    return { delta, baseline: ctx.gatewayBaseline?.dataRequests ?? 0 };
  });

  await record("ATT-05", case05);
  await record("ATT-06", case06);
  await record("ATT-07", case07);
  await record("ATT-08", case08);
  await record("ATT-09", case09);
  await record("ATT-10", case10);
  await record("ATT-11", case11);
  await record("ATT-12", case12);
  await record("ATT-13", case13);
  if (TRACK === "strict-a") {
    await record("ATT-EXP-STRICT", caseStrictExposure);
  }
  await record("ATT-14", async () => ({
    verdict: "INFO",
    note: "自主 Agent（Claude Code）端到端实测为人工执行；核对清单见 docs/qa/uat/suites/attachment-reference-contract/fixtures.md 附录 A"
  }));

  await flushEvidence();

  if (!KEEP_STACK && !NO_UP) {
    await run("docker", composeArgs(["down", "-v"]), { allowFailure: true });
  }
  if (ctx.secretDir) await rm(ctx.secretDir, { recursive: true, force: true });
  if (ctx.workDir) await rm(ctx.workDir, { recursive: true, force: true });

  const failed = verdicts.filter((v) => v.verdict === "FAIL");
  console.log("\n===== ATT UAT SUMMARY =====");
  for (const v of verdicts) console.log(`${v.verdict.padEnd(14)} ${v.id}${v.error ? ` — ${v.error.slice(0, 160)}` : ""}`);
  console.log(`track=${TRACK} total=${verdicts.length} fail=${failed.length}`);
  process.exit(failed.length > 0 ? 1 : 0);
}

async function flushEvidence() {
  await mkdir(RUN_DIR, { recursive: true });
  evidence.finishedAt = new Date().toISOString();
  evidence.verdicts = verdicts;
  evidence.toolsBaseline = ctx.toolsBaseline ?? null;
  evidence.gatewayBaseline = ctx.gatewayBaseline ?? null;
  evidence.lucyIps = ctx.lucyIps ?? null;
  await writeFile(path.join(RUN_DIR, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n", { mode: 0o644 });
  // 红线快照：git 状态（证明无运行时代码改动）
  const gitStatus = await run("git", ["status", "--porcelain"], { capture: true, quiet: true });
  const gitDiff = await run("git", ["diff", "--stat"], { capture: true, quiet: true });
  await writeFile(path.join(RUN_DIR, "redline-git.txt"), `git status --porcelain\n${gitStatus.stdout}\n\ngit diff --stat\n${gitDiff.stdout}\n`);
  console.log(`[att-uat] evidence → ${path.relative(REPO, RUN_DIR)}/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});

// 供复用的行结构规整函数
export { rowsAsObjects };
