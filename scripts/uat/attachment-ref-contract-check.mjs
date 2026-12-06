#!/usr/bin/env node
// REQ-0201 T5 / ATT-01 — 引用视图契约核对脚本（Spec SC-01）。
//
// 检查项（正例视图必须全过；负控视图必须按预期失败）：
//   1. 列集合同：物理视图列集恰为 Spec §2.1 的 16 列 + 1 隐藏 RLS 列 principal_id（顺序冻结）；
//   2. 禁列：source_file_ref / 裸链 / 预签名 / 令牌 / 正文等（名称 + 值级双重判定）；
//   3. 值级扫描：所有字符串列不得命中外链/凭证特征正则；fetch_url 强校验；字段长度约束；
//   4. 交叉约束：digest↔algo 共现、is_readable↔unreadable_reason、owner_kind/owner_id、
//      doc_id 命名空间前缀、attachment_id 防碰撞、as_of 含时区；
//   5. 冻结真值比对：行数（按 principal 分组）与逐附件 digest/size/mime/fileName/fetchUrl
//      对齐 truth-manifest.json（构建期冻结，禁止自插自查）；
//   6. 语义层 overlay / 暴露台账 YAML：无禁列、无 principal_id、键集合法。
//
// 用法：
//   node scripts/uat/attachment-ref-contract-check.mjs [--fixture <dir>] [--json]
// 退出码：0 = 正例全过且全部负控被拦截；非 0 = 任一契约违约或负控漏网。

import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { parse as parseYaml } from "yaml";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const DEFAULT_FIXTURE = path.join(REPO, "examples/attachment-ref-demo/fixture");
const DEFAULT_OVERLAYS = path.join(REPO, "examples/attachment-ref-demo/project-template/semantic-overlays");

export const EXPECTED_COLUMNS = [
  "attachment_id", "doc_id", "owner_kind", "owner_id", "file_name", "file_ext",
  "mime_type", "file_size_bytes", "fetch_url", "fetch_auth", "is_readable",
  "unreadable_reason", "content_digest", "digest_algo", "source_category", "as_of",
  "principal_id"
];

const EXPOSED_COLUMNS = EXPECTED_COLUMNS.slice(0, 16);
const FETCH_URL_RE = /^\/[a-zA-Z0-9._:/-]+$/;
const HEX_RE = /^[0-9a-f]+$/;
const VALUE_SMUGGLE_RES = [
  /https?:\/\//i,
  /Signature=/i,
  /OSSAccessKeyId/i,
  /X-Amz-/i,
  /Bearer\s+[A-Za-z0-9._~+\/-]{10,}/i, // 「Bearer 令牌值」特征；不得误伤 provisioner_bearer 等合同字段枚举
  /eyJ[A-Za-z0-9_-]/,
  /data:[^;]*;base64/i,
  /appSecret/i,
  /Cookie:/i
];
const FORBIDDEN_COLUMN_RES = [
  /source_file_ref/i,
  /(download|presign|signed|source|origin|raw|oss|s3|cos|blob).*url/i,
  /url$/i,
  /token/i,
  /secret/i,
  /credential/i,
  /cookie/i,
  /authorization/i,
  /^content$/i,
  /raw_text/i,
  /parsed_text/i,
  /extracted/i,
  /binary/i,
  /base64/i,
  /acct_?no/i,
  /bank_?card/i
];
const OWNER_KINDS = new Set(["DOCUMENT", "LINE", "INVOICE", "OTHER"]);
const DIGEST_HEX_LENGTH = { md5: 32, sha256: 64 };
const STRING_LIMITS = { file_name: 256, file_ext: 32, unreadable_reason: 64, source_category: 128 };

function vio(code, message, detail) {
  return { code, message, ...(detail !== undefined ? { detail } : {}) };
}

export function validateReferenceView(db, viewName, { truth = null } = {}) {
  const errors = [];
  const cols = db.prepare(`PRAGMA table_info(${viewName})`).all().map((c) => c.name);

  // 1. 列集（顺序冻结）
  if (JSON.stringify(cols) !== JSON.stringify(EXPECTED_COLUMNS)) {
    errors.push(vio("COLUMNS_MISMATCH", `${viewName} 列集偏离合同`, { actual: cols, expected: EXPECTED_COLUMNS }));
  }
  // 2. 禁列（按含义，不只看名字；合同 16 列自身豁免——fetch_url 是相对路径而非裸链）
  for (const col of cols) {
    if (col === "principal_id") continue;
    if (!EXPOSED_COLUMNS.includes(col)) {
      errors.push(vio("FORBIDDEN_COLUMN", `非合同列：${col}`));
    }
  }
  for (const col of cols) {
    if (EXPOSED_COLUMNS.includes(col) || col === "principal_id") continue;
    if (FORBIDDEN_COLUMN_RES.some((re) => re.test(col))) {
      errors.push(vio("FORBIDDEN_COLUMN", `禁列语义命中列名：${col}`));
    }
  }

  const rows = db.prepare(`SELECT * FROM ${viewName}`).all();
  const seenKey = new Set();
  const nameByDoc = new Map();
  for (const [i, row] of rows.entries()) {
    const at = `row[${i}] ${row.attachment_id ?? "?"}@${row.doc_id ?? "?"}`;
    // 3. 值级扫描
    for (const col of EXPOSED_COLUMNS) {
      const value = row[col];
      if (typeof value !== "string") continue;
      if (col === "unreadable_reason" && row.is_readable) continue;
      if (VALUE_SMUGGLE_RES.some((re) => re.test(value))) {
        errors.push(vio("VALUE_SMUGGLE", `${at}: 列 ${col} 命中外链/凭证特征`, { column: col }));
      }
    }
    // fetch_url 合同
    const fetchUrl = row.fetch_url;
    if (
      typeof fetchUrl !== "string" ||
      !FETCH_URL_RE.test(fetchUrl) ||
      fetchUrl.includes("..") ||
      fetchUrl.startsWith("//") ||
      fetchUrl.length > 512
    ) {
      errors.push(vio("FETCH_URL_INVALID", `${at}: fetch_url 违反相对路径合同`, { value: String(fetchUrl) }));
    } else if (!fetchUrl.includes(`/${String(row.doc_id ?? "")}/attachments/${String(row.attachment_id ?? "")}`)) {
      errors.push(vio("FETCH_URL_INVALID", `${at}: fetch_url 与 doc_id/attachment_id 不一致`, { value: fetchUrl }));
    }
    // doc_id 命名空间
    if (typeof row.doc_id !== "string" || !/^[a-z][a-z0-9-]*:.+/.test(row.doc_id)) {
      errors.push(vio("DOC_ID_NAMESPACE_MISSING", `${at}: doc_id 缺系统命名空间前缀`, { value: String(row.doc_id) }));
    }
    // owner_kind / owner_id
    if (!OWNER_KINDS.has(row.owner_kind)) {
      errors.push(vio("OWNER_KIND_INVALID", `${at}: owner_kind=${String(row.owner_kind)}`));
    }
    if (row.owner_kind === "DOCUMENT" && row.owner_id !== row.doc_id) {
      errors.push(vio("OWNER_ID_MISMATCH", `${at}: DOCUMENT 级 owner_id 必须等于 doc_id`));
    }
    if (typeof row.owner_id !== "string" || row.owner_id.length === 0) {
      errors.push(vio("OWNER_ID_INVALID", `${at}: owner_id 为空`));
    }
    // 长度约束（按字节）
    for (const [col, limit] of Object.entries(STRING_LIMITS)) {
      const value = row[col];
      if (value != null && Buffer.byteLength(String(value), "utf8") > limit) {
        errors.push(vio("FIELD_TOO_LONG", `${at}: ${col} 超 ${limit} 字节`));
      }
    }
    if (typeof row.file_ext === "string" && (row.file_ext.includes(".") || row.file_ext !== row.file_ext.toLowerCase())) {
      errors.push(vio("FILE_EXT_INVALID", `${at}: file_ext 必须小写无点`, { value: row.file_ext }));
    }
    // fetch_auth
    if (row.fetch_auth !== "provider_bearer") {
      errors.push(vio("FETCH_AUTH_INVALID", `${at}: fetch_auth=${String(row.fetch_auth)}`));
    }
    // is_readable ↔ unreadable_reason
    const readable = row.is_readable === 1 || row.is_readable === true;
    if (readable && row.unreadable_reason != null && row.unreadable_reason !== "") {
      errors.push(vio("UNREADABLE_REASON_FORBIDDEN", `${at}: is_readable=true 时 unreadable_reason 必须为空`));
    }
    if (!readable && (row.unreadable_reason === null || row.unreadable_reason === undefined || row.unreadable_reason === "")) {
      errors.push(vio("UNREADABLE_REASON_MISSING", `${at}: is_readable=false 时 unreadable_reason 必填`));
    }
    // digest ↔ algo
    const digest = row.content_digest;
    const algo = row.digest_algo;
    if (digest != null && digest !== "" && (algo === null || algo === undefined || algo === "")) {
      errors.push(vio("DIGEST_ALGO_MISSING", `${at}: content_digest 非空但 digest_algo 为空`));
    }
    if ((algo === null || algo === undefined || algo === "") === false && !Object.keys(DIGEST_HEX_LENGTH).includes(algo)) {
      errors.push(vio("DIGEST_ALGO_INVALID", `${at}: digest_algo=${String(algo)}`));
    }
    if (digest != null && digest !== "") {
      if (!HEX_RE.test(String(digest))) {
        errors.push(vio("DIGEST_NOT_LOWER_HEX", `${at}: content_digest 非小写 hex`));
      } else if (Object.keys(DIGEST_HEX_LENGTH).includes(algo) && String(digest).length !== DIGEST_HEX_LENGTH[algo]) {
        errors.push(vio("DIGEST_NOT_LOWER_HEX", `${at}: digest 长度与 ${algo} 不符`));
      }
    }
    // as_of 含时区
    if (typeof row.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(row.as_of)) {
      errors.push(vio("AS_OF_INVALID", `${at}: as_of 必须含时区`, { value: String(row.as_of) }));
    }
    // 防碰撞
    const uniq = `${row.doc_id}\0${row.principal_id}\0${row.attachment_id}`;
    if (seenKey.has(uniq)) {
      errors.push(vio("ATTACHMENT_ID_DUPLICATE", `${at}: (doc_id, principal_id, attachment_id) 重复`));
    }
    seenKey.add(uniq);
    const docKey = `${row.doc_id}\0${row.principal_id}`;
    const byName = nameByDoc.get(docKey) ?? new Map();
    const ids = byName.get(row.file_name) ?? new Set();
    ids.add(row.attachment_id);
    byName.set(row.file_name, ids);
    nameByDoc.set(docKey, byName);
  }
  // 同单（同 doc_id+principal）重名文件必须映射到互不相同的 attachment_id（防碰撞合同）
  for (const [docKey, byName] of nameByDoc) {
    for (const [fileName, ids] of byName) {
      const rowsForName = rows.filter((r) => `${r.doc_id}\0${r.principal_id}` === docKey && r.file_name === fileName);
      if (ids.size !== rowsForName.length) {
        errors.push(vio("ATTACHMENT_ID_DUPLICATE", `${docKey}: 同名文件 ${fileName} 的 attachment_id 发生碰撞`));
      }
    }
  }

  // 5. 冻结真值比对
  if (truth) {
    const byPrincipal = {};
    for (const row of rows) {
      const key = String(row.principal_id);
      byPrincipal[key] = (byPrincipal[key] ?? 0) + 1;
    }
    const expect = truth.referenceView?.approval && viewName.includes("approval")
      ? truth.referenceView.approval.rowsByPrincipal
      : truth.referenceView?.treasury && viewName.includes("treasury")
        ? truth.referenceView.treasury.rowsByPrincipal
        : null;
    if (expect) {
      for (const [principal, n] of Object.entries(expect)) {
        if (byPrincipal[principal] !== n) {
          errors.push(vio("ROW_COUNT_MISMATCH", `${viewName}: principal=${principal} 期望 ${n} 行实得 ${byPrincipal[principal] ?? 0}`));
        }
      }
    }
    const truthById = new Map(truth.attachments.map((a) => [`${a.docId}\0${a.attachmentId}`, a]));
    for (const row of rows) {
      const t = truthById.get(`${row.doc_id}\0${row.attachment_id}`);
      if (!t) {
        errors.push(vio("TRUTH_MISMATCH", `${row.attachment_id}: 真值清单无此附件`));
        continue;
      }
      if (row.file_name !== t.fileName) errors.push(vio("TRUTH_MISMATCH", `${t.attachmentId}: file_name 不符`));
      if (row.file_size_bytes !== t.sizeBytes) errors.push(vio("TRUTH_MISMATCH", `${t.attachmentId}: size 不符`));
      if (row.mime_type !== t.mimeType) errors.push(vio("TRUTH_MISMATCH", `${t.attachmentId}: mime 不符`));
      if (row.fetch_url !== t.fetchUrl) errors.push(vio("TRUTH_MISMATCH", `${t.attachmentId}: fetch_url 不符`));
      const expectedDigest = row.digest_algo === "md5" ? t.md5 : t.sha256;
      if (row.content_digest !== expectedDigest) errors.push(vio("TRUTH_MISMATCH", `${t.attachmentId}: digest 不符`));
    }
  }
  return errors;
}

// ── 语义层 YAML 扫描 ─────────────────────────────────────────────────────

export function validateSemanticOverlay(filePath) {
  const errors = [];
  const text = readFileSync(filePath, "utf8");
  let doc;
  try {
    doc = parseYaml(text);
  } catch (err) {
    return [vio("SEMANTIC_YAML_INVALID", `${path.basename(filePath)}: YAML 解析失败`, String(err?.message ?? err))];
  }
  if (!doc || typeof doc !== "object") {
    return [vio("SEMANTIC_YAML_INVALID", `${path.basename(filePath)}: 空文档`)];
  }
  const allowedKeys = new Set(["name", "grain", "columns", "measures", "segments", "joins", "descriptions"]);
  for (const key of Object.keys(doc)) {
    if (!allowedKeys.has(key)) {
      errors.push(vio("SEMANTIC_KEY_FORBIDDEN", `${path.basename(filePath)}: 非白名单键 ${key}`));
    }
  }
  // 隐藏 RLS 列判定按 YAML 结构（列/grain/measure/segment/join 引用），不扫注释文本
  const loweredRefs = JSON.stringify({
    columns: doc.columns ?? [],
    grain: doc.grain ?? [],
    measures: doc.measures ?? [],
    segments: doc.segments ?? [],
    joins: doc.joins ?? []
  }).toLowerCase();
  if (loweredRefs.includes("principal_id")) {
    errors.push(vio("RLS_COLUMN_LEAK", `${path.basename(filePath)}: 隐藏 RLS 列 principal_id 不得在语义层结构化登记`));
  }
  for (const re of VALUE_SMUGGLE_RES) {
    if (re.test(text)) {
      errors.push(vio("SEMANTIC_FORBIDDEN_TOKEN", `${path.basename(filePath)}: 命中外链/凭证特征 ${re}`));
    }
  }
  const declaredCols = new Set((doc.columns ?? []).map((c) => c?.name).filter(Boolean));
  // 「16 列严格合同」仅约束附件引用 source；业务明细 source 的列集按各自域定义
  if (String(doc.name ?? "").endsWith("_attachment_ref")) {
    for (const col of declaredCols) {
      if (!EXPOSED_COLUMNS.includes(col)) {
        errors.push(vio("SEMANTIC_COLUMN_OUT_OF_CONTRACT", `${path.basename(filePath)}: 引用 source 登记了合同外列 ${col}`));
      }
    }
  }
  return errors;
}

// ── CLI ──────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const opt = { json: false, fixture: DEFAULT_FIXTURE, overlays: DEFAULT_OVERLAYS };
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i].replace(/^--/, "");
    if (key === "json") opt.json = true;
    else {
      opt[key] = args[i + 1];
      i += 1;
    }
  }
  const truth = JSON.parse(readFileSync(path.join(opt.fixture, "truth-manifest.json"), "utf8"));

  const sui = [];
  const positive = [
    [path.join(opt.fixture, "approval-fixture.sqlite"), "approval_attachment_ref"],
    [path.join(opt.fixture, "treasury-fixture.sqlite"), "treasury_attachment_ref"]
  ];
  for (const [dbPath, view] of positive) {
    const db = new Database(dbPath, { readonly: true });
    const errors = validateReferenceView(db, view, { truth });
    db.close();
    sui.push({ target: view, expect: "PASS", errors, verdict: errors.length === 0 ? "PASS" : "FAIL" });
  }

  const negative = [
    ["v_neg_forbidden_col", "FORBIDDEN_COLUMN"],
    ["v_neg_digest_missing_algo", "DIGEST_ALGO_MISSING"],
    ["v_neg_missing_unreadable_reason", "UNREADABLE_REASON_MISSING"],
    ["v_neg_value_smuggle", "VALUE_SMUGGLE"]
  ];
  const dbNeg = new Database(path.join(opt.fixture, "approval-fixture.sqlite"), { readonly: true });
  for (const [view, expectedCode] of negative) {
    const errors = validateReferenceView(dbNeg, view, {});
    const hit = errors.some((e) => e.code === expectedCode);
    sui.push({
      target: view,
      expect: `FAIL(${expectedCode})`,
      errors,
      verdict: hit ? "PASS" : "FAIL",
      ...(hit ? {} : { note: `负控漏网：未出现 ${expectedCode}` })
    });
  }
  dbNeg.close();

  if (existsSync(opt.overlays)) {
    for (const entry of readdirSync(opt.overlays, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) continue;
      if (entry.name.startsWith("_") || entry.parentPath.split(path.sep).some((seg) => seg.startsWith("_"))) continue;
      const fp = path.join(entry.parentPath, entry.name);
      const rel = path.relative(opt.overlays, fp);
      const errors = validateSemanticOverlay(fp);
      sui.push({ target: `semantic:${rel}`, expect: "PASS", errors, verdict: errors.length === 0 ? "PASS" : "FAIL" });
    }
  }

  const failed = sui.filter((s) => s.verdict === "FAIL");
  const payload = {
    ok: failed.length === 0,
    case: "ATT-01",
    targets: sui.map((s) => ({
      target: s.target,
      expect: s.expect,
      verdict: s.verdict,
      errors: s.errors,
      ...(s.note ? { note: s.note } : {})
    }))
  };
  if (opt.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    for (const s of payload.targets) {
      const mark = s.verdict === "PASS" ? "PASS" : "FAIL";
      console.log(`[${mark}] ${s.target} (expect ${s.expect}, violations=${s.errors.length})`);
      for (const e of s.errors.slice(0, 5)) console.log(`       - ${e.code}: ${e.message}`);
      if (s.errors.length > 5) console.log(`       … 共 ${s.errors.length} 条`);
    }
    console.log(payload.ok ? "ATT-01 契约核对：全部通过" : "ATT-01 契约核对：存在违约/漏网");
  }
  process.exit(payload.ok ? 0 : 1);
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href;
if (isMain) {
  main().catch((err) => {
    console.error(String(err?.stack ?? err));
    process.exit(2);
  });
}
