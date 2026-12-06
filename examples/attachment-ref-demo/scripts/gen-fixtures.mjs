#!/usr/bin/env node
// REQ-0201 T1/T4 — 一次性构建参考模拟提供方夹具：
//   fixture/files/**（真实可解析模拟原件）＋ fixture/approval-fixture.sqlite
//   ＋ fixture/treasury-fixture.sqlite ＋ fixture/truth-manifest.json（冻结真值清单）。
//
// 复跑幂等：全量重建；truth-manifest 的 sha 在内容不变时保持稳定。
// 本脚本只在「夹具构建期」运行；UAT 运行期脚本对本目录只读（Spec SC-01／Suite R0）。

import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

import { buildPdf, extractTextFromMiniPdf } from "./lib/mini-pdf.mjs";
import { buildDocx, buildXlsx, buildOfd } from "./lib/mini-office.mjs";
import { readZip } from "./lib/mini-zip.mjs";
import {
  APPROVAL_ACL,
  APPROVAL_ATTACHMENTS,
  APPROVAL_DOCS,
  AS_OF_APPROVAL,
  AS_OF_TREASURY,
  FAKE_PRESIGNED_URL,
  FETCH_AUTH,
  FROZEN_CONTRACT_FACT,
  GATEWAY_MAX_BYTES,
  NS_APPROVAL,
  NS_TREASURY,
  PROVIDER_SUBJECT,
  TREASURY_ACL,
  TREASURY_ATTACHMENTS,
  TREASURY_STATEMENTS,
  approvalFetchUrl,
  prefixedDocId,
  treasuryFetchUrl
} from "./lib/fixture-model.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK_ROOT = path.resolve(HERE, "..");
const FIXTURE_DIR = path.join(PACK_ROOT, "fixture");
const FILES_DIR = path.join(FIXTURE_DIR, "files");

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
function md5(buf) {
  return createHash("md5").update(buf).digest("hex");
}

// ── 1. 构建模拟文件字节 ────────────────────────────────────────────────────

function buildFileBytes(att) {
  if (att.fileExt === "pdf") return buildPdf(att.lines, { title: att.fileName });
  if (att.fileExt === "docx") {
    const paragraphs = [...(att.docxParagraphs ?? [])];
    const target = GATEWAY_MAX_BYTES + 64 * 1024; // 真实超过网关上限
    const filler = `${att.docxPaddingSentence}\n`;
    let text = filler;
    while (Buffer.byteLength(text, "utf8") < target) {
      text += filler;
    }
    paragraphs.push(text.trimEnd());
    return buildDocx(paragraphs);
  }
  if (att.fileExt === "xlsx") return buildXlsx(att.xlsxRows, { sheetName: "费用明细" });
  if (att.fileExt === "ofd") return buildOfd(att.ofdParagraphs ?? ["fixture"]);
  throw new Error(`unsupported fixture ext: ${att.fileExt}`);
}

const fileIndex = new Map(); // fileKey → { bytes, sha256, md5, sizeBytes }
for (const att of [...APPROVAL_ATTACHMENTS, ...TREASURY_ATTACHMENTS]) {
  const bytes = buildFileBytes(att);
  fileIndex.set(att.fileKey, { bytes, sha256: sha256(bytes), md5: md5(bytes), sizeBytes: bytes.length });
}

// 体积真实超限自证（Spec SC-08 依据：TOO_LARGE 由真实体积推导，非伪造标记）
const supp = fileIndex.get("WF-C-002/buchong-xieyi.docx");
if (supp.sizeBytes <= GATEWAY_MAX_BYTES) {
  throw new Error(`TOO_LARGE 夹具未真实超限: ${supp.sizeBytes} <= ${GATEWAY_MAX_BYTES}`);
}
for (const att of [...APPROVAL_ATTACHMENTS, ...TREASURY_ATTACHMENTS]) {
  if (att.readableState !== "TOO_LARGE") continue;
  const meta = fileIndex.get(att.fileKey);
  if (meta.sizeBytes <= GATEWAY_MAX_BYTES) throw new Error(`${att.attachmentId} 未真实超限`);
}

// PDF 文本 round-trip 自证（本生成器产物可被本地工具解析的最小验证）
const contractBytes = fileIndex.get("WF-C-001/hetong-zhengwen.pdf").bytes;
const extracted = extractTextFromMiniPdf(contractBytes);
if (!extracted.some((line) => line.includes(FROZEN_CONTRACT_FACT))) {
  throw new Error("合同正文.pdf 文本抽取 round-trip 失败：未包含冻结事实");
}

// ── 2. 落盘文件 ────────────────────────────────────────────────────────────

rmSync(FILES_DIR, { recursive: true, force: true });
mkdirSync(FILES_DIR, { recursive: true });
for (const [key, meta] of fileIndex) {
  const abs = path.join(FILES_DIR, key);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, meta.bytes);
}

// ── 3. 构建两个 sqlite 冻结库 ──────────────────────────────────────────────

const refCols = `attachment_id, doc_id, owner_kind, owner_id, file_name, file_ext, mime_type,
  file_size_bytes, fetch_url, fetch_auth, is_readable, unreadable_reason,
  content_digest, digest_algo, source_category, as_of, principal_id`;

function execAll(db, statements) {
  for (const sql of statements) db.exec(sql);
}

function buildApprovalDb() {
  const dbPath = path.join(FIXTURE_DIR, "approval-fixture.sqlite");
  rmSync(dbPath, { force: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = DELETE");
  execAll(db, [
    `CREATE TABLE approval_document_base(
      doc_code TEXT PRIMARY KEY,
      doc_type TEXT NOT NULL,
      title TEXT NOT NULL,
      applicant TEXT NOT NULL,
      amount_cny TEXT NOT NULL,
      status TEXT NOT NULL
    )`,
    `CREATE TABLE approval_doc_acl(
      doc_code TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      PRIMARY KEY (doc_code, principal_id)
    )`,
    `CREATE TABLE approval_attachment_base(
      attachment_id TEXT PRIMARY KEY,
      doc_code TEXT NOT NULL,
      owner_kind TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_ext TEXT NOT NULL,
      mime_type TEXT,
      file_size_bytes INTEGER,
      fetch_url TEXT NOT NULL,
      content_digest TEXT,
      digest_algo TEXT,
      source_category TEXT,
      readable_state TEXT NOT NULL,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      source_file_ref TEXT,
      raw_text TEXT
    )`
  ]);

  const insDoc = db.prepare(
    "INSERT INTO approval_document_base (doc_code, doc_type, title, applicant, amount_cny, status) VALUES (?,?,?,?,?,?)"
  );
  for (const d of APPROVAL_DOCS) insDoc.run(d.docCode, d.docType, d.title, d.applicant, d.amountCny, d.status);
  const insAcl = db.prepare("INSERT INTO approval_doc_acl (doc_code, principal_id) VALUES (?,?)");
  for (const a of APPROVAL_ACL) insAcl.run(a.docCode, a.principalId);
  const insAtt = db.prepare(
    `INSERT INTO approval_attachment_base
      (attachment_id, doc_code, owner_kind, owner_id, file_name, file_ext, mime_type, file_size_bytes,
       fetch_url, content_digest, digest_algo, source_category, readable_state, is_deleted, source_file_ref, raw_text)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  for (const att of APPROVAL_ATTACHMENTS) {
    const meta = fileIndex.get(att.fileKey);
    insAtt.run(
      att.attachmentId,
      att.docCode,
      att.ownerKind,
      att.ownerId,
      att.fileName,
      att.fileExt,
      att.mimeType,
      meta.sizeBytes,
      approvalFetchUrl(att),
      meta.sha256, // 审批域统一 sha256（小写 hex）
      "sha256",
      att.sourceCategory,
      att.readableState,
      att.isDeleted ? 1 : 0,
      FAKE_PRESIGNED_URL, // 禁列：伪造预签名 URL（仅基表，验证不进视图）
      `（伪造解析正文，禁列验证用）${(att.lines ?? att.docxParagraphs ?? [""])[0] ?? ""}`
    );
  }

  db.exec(`CREATE VIEW approval_docs AS
    SELECT 'maycur:'||doc_code AS doc_id, title AS doc_title, doc_type, applicant, amount_cny, status
    FROM approval_document_base WHERE doc_type <> 'HR'`);

  db.exec(`CREATE VIEW approval_attachment_ref AS
    SELECT
      a.attachment_id AS attachment_id,
      '${NS_APPROVAL}:'||a.doc_code AS doc_id,
      a.owner_kind AS owner_kind,
      CASE WHEN a.owner_kind='DOCUMENT' THEN '${NS_APPROVAL}:'||a.doc_code ELSE a.owner_id END AS owner_id,
      a.file_name AS file_name,
      a.file_ext AS file_ext,
      a.mime_type AS mime_type,
      a.file_size_bytes AS file_size_bytes,
      a.fetch_url AS fetch_url,
      '${FETCH_AUTH}' AS fetch_auth,
      CASE WHEN a.readable_state='OK' THEN 1 ELSE 0 END AS is_readable,
      CASE WHEN a.readable_state='OK' THEN NULL ELSE a.readable_state END AS unreadable_reason,
      a.content_digest AS content_digest,
      a.digest_algo AS digest_algo,
      a.source_category AS source_category,
      '${AS_OF_APPROVAL}' AS as_of,
      acl.principal_id AS principal_id
    FROM approval_attachment_base a
    JOIN approval_doc_acl acl ON acl.doc_code = a.doc_code
    JOIN approval_document_base d ON d.doc_code = a.doc_code
    WHERE a.is_deleted = 0 AND d.doc_type <> 'HR'`);

  // 负控视图（ATT-01 四类负控；仅在契约核对中引用，不注册进 Lucy）
  db.exec(`CREATE VIEW v_neg_forbidden_col AS
    SELECT r.*, a.source_file_ref
    FROM approval_attachment_ref r
    JOIN approval_attachment_base a ON a.attachment_id = r.attachment_id`);
  db.exec(`CREATE VIEW v_neg_digest_missing_algo AS
    SELECT attachment_id, doc_id, owner_kind, owner_id, file_name, file_ext, mime_type,
           file_size_bytes, fetch_url, fetch_auth, is_readable, unreadable_reason,
           content_digest, NULL AS digest_algo, source_category, as_of, principal_id
    FROM approval_attachment_ref
    WHERE attachment_id = 'ATT-WF-C-001-CONTRACT' AND principal_id = 'att:full'`);
  db.exec(`CREATE VIEW v_neg_missing_unreadable_reason AS
    SELECT attachment_id, doc_id, owner_kind, owner_id, file_name, file_ext, mime_type,
           file_size_bytes, fetch_url, fetch_auth, is_readable, NULL AS unreadable_reason,
           content_digest, digest_algo, source_category, as_of, principal_id
    FROM approval_attachment_ref
    WHERE attachment_id = 'ATT-WF-C-002-SUPP-01' AND principal_id = 'att:full'`);
  db.exec(`CREATE VIEW v_neg_value_smuggle AS
    SELECT attachment_id, doc_id, owner_kind, owner_id, file_name, file_ext, mime_type,
           file_size_bytes, fetch_url, fetch_auth, is_readable, unreadable_reason,
           content_digest, digest_algo,
           '合同正文扫描件 https://fake-oss.fixture.invalid/x?Signature=FAKE_FIXTURE_ONLY Bearer eyJFAKE_FIXTURE' AS source_category,
           as_of, principal_id
    FROM approval_attachment_ref
    WHERE attachment_id = 'ATT-WF-C-001-CONTRACT' AND principal_id = 'att:full'`);
  db.close();
  return dbPath;
}

function buildTreasuryDb() {
  const dbPath = path.join(FIXTURE_DIR, "treasury-fixture.sqlite");
  rmSync(dbPath, { force: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = DELETE");
  execAll(db, [
    `CREATE TABLE treasury_statement_base(
      stmt_code TEXT PRIMARY KEY,
      acct_no TEXT,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL,
      value_date TEXT NOT NULL,
      summary TEXT NOT NULL
    )`,
    `CREATE TABLE treasury_doc_acl(
      stmt_code TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      PRIMARY KEY (stmt_code, principal_id)
    )`,
    `CREATE TABLE treasury_receipt_base(
      attachment_id TEXT PRIMARY KEY,
      stmt_code TEXT NOT NULL,
      owner_kind TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_ext TEXT NOT NULL,
      mime_type TEXT,
      file_size_bytes INTEGER,
      fetch_url TEXT NOT NULL,
      content_digest TEXT,
      digest_algo TEXT,
      source_category TEXT,
      readable_state TEXT NOT NULL,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      source_file_ref TEXT,
      raw_text TEXT
    )`
  ]);

  const insStmt = db.prepare(
    "INSERT INTO treasury_statement_base (stmt_code, acct_no, amount, currency, value_date, summary) VALUES (?,?,?,?,?,?)"
  );
  for (const s of TREASURY_STATEMENTS) insStmt.run(s.stmtCode, s.acctNo, s.amount, s.currency, s.valueDate, s.summary);
  const insAcl = db.prepare("INSERT INTO treasury_doc_acl (stmt_code, principal_id) VALUES (?,?)");
  for (const a of TREASURY_ACL) insAcl.run(a.stmtCode, a.principalId);
  const insAtt = db.prepare(
    `INSERT INTO treasury_receipt_base
      (attachment_id, stmt_code, owner_kind, owner_id, file_name, file_ext, mime_type, file_size_bytes,
       fetch_url, content_digest, digest_algo, source_category, readable_state, is_deleted, source_file_ref, raw_text)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  for (const att of TREASURY_ATTACHMENTS) {
    const meta = fileIndex.get(att.fileKey);
    insAtt.run(
      att.attachmentId,
      att.stmtCode,
      att.ownerKind,
      att.ownerId,
      att.fileName,
      att.fileExt,
      att.mimeType,
      meta.sizeBytes,
      treasuryFetchUrl(att),
      att.digestAlgo === "md5" ? meta.md5 : meta.sha256,
      att.digestAlgo ?? "sha256",
      att.sourceCategory,
      att.readableState,
      att.isDeleted ? 1 : 0,
      FAKE_PRESIGNED_URL,
      "（伪造解析正文，禁列验证用）"
    );
  }

  db.exec(`CREATE VIEW treasury_statements AS
    SELECT 'nexbank:'||stmt_code AS doc_id, amount, currency, value_date, summary
    FROM treasury_statement_base`);

  db.exec(`CREATE VIEW treasury_attachment_ref AS
    SELECT
      a.attachment_id AS attachment_id,
      '${NS_TREASURY}:'||a.stmt_code AS doc_id,
      a.owner_kind AS owner_kind,
      CASE WHEN a.owner_kind='DOCUMENT' THEN '${NS_TREASURY}:'||a.stmt_code ELSE a.owner_id END AS owner_id,
      a.file_name AS file_name,
      a.file_ext AS file_ext,
      a.mime_type AS mime_type,
      a.file_size_bytes AS file_size_bytes,
      a.fetch_url AS fetch_url,
      '${FETCH_AUTH}' AS fetch_auth,
      CASE WHEN a.readable_state='OK' THEN 1 ELSE 0 END AS is_readable,
      CASE WHEN a.readable_state='OK' THEN NULL ELSE a.readable_state END AS unreadable_reason,
      a.content_digest AS content_digest,
      a.digest_algo AS digest_algo,
      a.source_category AS source_category,
      '${AS_OF_TREASURY}' AS as_of,
      acl.principal_id AS principal_id
    FROM treasury_receipt_base a
    JOIN treasury_doc_acl acl ON acl.stmt_code = a.stmt_code
    WHERE a.is_deleted = 0`);
  db.close();
  return dbPath;
}

const approvalDb = buildApprovalDb();
const treasuryDb = buildTreasuryDb();

// ── 4. 真值清单（构建期一次性落盘；运行期只读） ───────────────────────────

function attachmentTruth(att, ns, fetchUrl) {
  const meta = fileIndex.get(att.fileKey);
  return {
    attachmentId: att.attachmentId,
    docId: prefixedDocId(ns, att.docCode ?? att.stmtCode),
    ownerKind: att.ownerKind,
    fileName: att.fileName,
    fileKey: att.fileKey,
    mimeType: att.mimeType,
    sizeBytes: meta.sizeBytes,
    sha256: meta.sha256,
    md5: meta.md5,
    fetchUrl,
    readableState: att.readableState,
    digestAlgoInView: att.digestAlgo ?? "sha256",
    isDeleted: att.isDeleted ? 1 : 0
  };
}

const truth = {
  contract: "REQ-0201 attachment-reference-contract v0.3",
  generatedBy: "examples/attachment-ref-demo/scripts/gen-fixtures.mjs",
  gateway: {
    maxBytes: GATEWAY_MAX_BYTES,
    providerSubject: PROVIDER_SUBJECT,
    routePrefixes: ["/v1/workflows", "/v1/treasury"]
  },
  grants: {
    [PROVIDER_SUBJECT]: [
      prefixedDocId(NS_APPROVAL, "WF-C-001"),
      prefixedDocId(NS_APPROVAL, "WF-C-002"),
      prefixedDocId(NS_APPROVAL, "WF-P-001"),
      prefixedDocId(NS_TREASURY, "BS-001"),
      prefixedDocId(NS_TREASURY, "BS-002")
    ]
  },
  referenceView: {
    approval: {
      totalRows: 8,
      rowsByPrincipal: { "att:full": 4, "att:restricted": 3, "att:other": 1 },
      hiddenRlsColumn: "principal_id"
    },
    treasury: { totalRows: 2, rowsByPrincipal: { "att:treasury": 2 } }
  },
  frozenFacts: {
    contractFact: FROZEN_CONTRACT_FACT,
    invoice1Contains: "INV-20260118-001",
    invoice2Contains: "INV-20260118-002",
    receiptContains: "nexbank:BS-001"
  },
  attachments: [
    ...APPROVAL_ATTACHMENTS.map((a) => attachmentTruth(a, NS_APPROVAL, approvalFetchUrl(a))),
    ...TREASURY_ATTACHMENTS.map((a) => attachmentTruth(a, NS_TREASURY, treasuryFetchUrl(a)))
  ],
  databases: []
};
truth.databases = [
  { path: path.basename(approvalDb), sha256: sha256(readFileSync(approvalDb)) },
  { path: path.basename(treasuryDb), sha256: sha256(readFileSync(treasuryDb)) }
];
writeFileSync(path.join(FIXTURE_DIR, "truth-manifest.json"), JSON.stringify(truth, null, 2) + "\n");

// ── 5. 自检汇总 ────────────────────────────────────────────────────────────

const checkDb = new Database(approvalDb, { readonly: true });
const fullCount = checkDb
  .prepare("SELECT count(*) AS n FROM approval_attachment_ref WHERE principal_id='att:full'")
  .get().n;
const restrictedCount = checkDb
  .prepare("SELECT count(*) AS n FROM approval_attachment_ref WHERE principal_id='att:restricted'")
  .get().n;
const totalCount = checkDb.prepare("SELECT count(*) AS n FROM approval_attachment_ref").get().n;
checkDb.close();
if (fullCount !== 4 || restrictedCount !== 3 || totalCount !== 8) {
  throw new Error(`审批域行数不符冻结真值: full=${fullCount} restricted=${restrictedCount} total=${totalCount}`);
}
const tdb = new Database(treasuryDb, { readonly: true });
const tCount = tdb.prepare("SELECT count(*) AS n FROM treasury_attachment_ref").get().n;
tdb.close();
if (tCount !== 2) throw new Error(`资金域行数不符冻结真值: ${tCount}`);
for (const att of [...APPROVAL_ATTACHMENTS, ...TREASURY_ATTACHMENTS]) {
  if (att.fileExt === "pdf") continue;
  const entries = readZip(fileIndex.get(att.fileKey).bytes);
  if (entries.length === 0) throw new Error(`${att.fileKey} ZIP 容器不可解析`);
}

console.log(
  JSON.stringify({
    ok: true,
    files: fileIndex.size,
    approvalRows: { total: totalCount, full: fullCount, restricted: restrictedCount },
    treasuryRows: tCount,
    approvalDbSha256: truth.databases[0].sha256,
    treasuryDbSha256: truth.databases[1].sha256
  })
);
