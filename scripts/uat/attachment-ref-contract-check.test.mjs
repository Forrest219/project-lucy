// REQ-0201 T5 — 契约核对脚本本地单测：正例视图全过 + 四类负控逐个被拦截。
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { validateReferenceView } from "./attachment-ref-contract-check.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(HERE, "../../examples/attachment-ref-demo/fixture");

let db, truth;

before(async () => {
  db = new Database(path.join(FIXTURE, "approval-fixture.sqlite"), { readonly: true });
  truth = JSON.parse(
    (await import("node:fs")).readFileSync(path.join(FIXTURE, "truth-manifest.json"), "utf8")
  );
});

after(() => db.close());

test("正例审批域视图：0 违约", () => {
  assert.deepEqual(validateReferenceView(db, "approval_attachment_ref", { truth }), []);
});

test("负控 1：含物理禁列 source_file_ref → FORBIDDEN_COLUMN", () => {
  const errors = validateReferenceView(db, "v_neg_forbidden_col", {});
  assert.ok(errors.some((e) => e.code === "FORBIDDEN_COLUMN"));
});

test("负控 2：digest 非空 algo 空 → DIGEST_ALGO_MISSING", () => {
  const errors = validateReferenceView(db, "v_neg_digest_missing_algo", {});
  assert.ok(errors.some((e) => e.code === "DIGEST_ALGO_MISSING"));
});

test("负控 3：is_readable=false 但 reason 空 → UNREADABLE_REASON_MISSING", () => {
  const errors = validateReferenceView(db, "v_neg_missing_unreadable_reason", {});
  assert.ok(errors.some((e) => e.code === "UNREADABLE_REASON_MISSING"));
});

test("负控 4：合法列夹带预签名 URL/Bearer → VALUE_SMUGGLE", () => {
  const errors = validateReferenceView(db, "v_neg_value_smuggle", {});
  assert.ok(errors.some((e) => e.code === "VALUE_SMUGGLE"));
});

test("行数冻结：att:full=4 att:restricted=3 att:other=1", () => {
  const rows = db.prepare("SELECT principal_id, count(*) AS n FROM approval_attachment_ref GROUP BY principal_id").all();
  const map = Object.fromEntries(rows.map((r) => [r.principal_id, r.n]));
  assert.deepEqual(map, { "att:full": 4, "att:restricted": 3, "att:other": 1 });
});

test("同名发票不碰撞：同单两发票各自 attachment_id", () => {
  const rows = db
    .prepare("SELECT DISTINCT attachment_id FROM approval_attachment_ref WHERE doc_id='maycur:WF-C-001' AND file_name='发票.pdf'")
    .all();
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].attachment_id, rows[1].attachment_id);
});

test("基表禁列不进入视图：source_file_ref/raw_text 物理隔离", () => {
  const base = db.prepare("SELECT source_file_ref FROM approval_attachment_base LIMIT 1").get();
  assert.ok(String(base.source_file_ref).includes("Signature="), "基表必须含伪造预签名 URL 作负例");
  const cols = db.prepare("PRAGMA table_info(approval_attachment_ref)").all().map((c) => c.name);
  assert.ok(!cols.includes("source_file_ref"));
  assert.ok(!cols.includes("raw_text"));
});

test("资金域：md5 digest 合同 + UNSUPPORTED_TYPE 行", () => {
  const tdb = new Database(path.join(FIXTURE, "treasury-fixture.sqlite"), { readonly: true });
  try {
    assert.deepEqual(validateReferenceView(tdb, "treasury_attachment_ref", { truth }), []);
    const row = tdb.prepare("SELECT * FROM treasury_attachment_ref WHERE attachment_id='RCP-BS-001-01'").get();
    assert.equal(row.digest_algo, "md5");
    assert.match(row.content_digest, /^[0-9a-f]{32}$/);
    const unreadable = tdb.prepare("SELECT * FROM treasury_attachment_ref WHERE attachment_id='RCP-BS-002-01'").get();
    assert.equal(unreadable.is_readable, 0);
    assert.equal(unreadable.unreadable_reason, "UNSUPPORTED_TYPE");
    assert.equal(unreadable.digest_algo, "md5");
  } finally {
    tdb.close();
  }
});
