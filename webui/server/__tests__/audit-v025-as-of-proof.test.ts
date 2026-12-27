/**
 * Lucy v0.25 / L25-09 §18.10 F-02 —— 精确 as-of S 证明与正式导出失败关闭。
 *
 * 覆盖：
 * - `proveExactAsOfS` 的四个维度判定与缺失集合披露；
 * - 正式完整导出在 as-of 不可证明时**失败关闭**（不再以「列存在」充当判据）；
 * - 诊断模式显式披露实际证据界与缺失集合；
 * - 冻结契约 `combinedComplete = scopeComplete AND fileHashOk AND relationCheckOk`
 *   仍严格是三项 AND（不加第四项）。
 */
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  AS_OF_PROOF_DIMENSIONS,
  AS_OF_PROOF_VERSION,
  createAsOfSStreamProver,
  projectAttributionAsOfS,
  proveExactAsOfS
} from "../proxy/audit-as-of-proof";
import { performExportV2, type ExportMode } from "../admin/audit-export-v2";

function makeDb(options: {
  withJournal?: boolean;
  withBaseline?: boolean;
  withSourceLedgerSeq?: boolean;
  rowLedgerSeq?: number | null;
  sourceLedgerSeq?: number | null;
  mutationLedgerSeq?: number | null;
  baseline?: number;
  withSourceDeliveryState?: boolean;
  sourceDeliveryMissingColumns?: boolean;
  sourceState?: string | null;
  sourceExpectedCount?: number;
  sourceWrittenCount?: number;
  withSourceRow?: boolean;
} = {}): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_seq INTEGER,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      outcome TEXT,
      decision_reason TEXT,
      duration_ms INTEGER,
      response_row_count INTEGER,
      event_type TEXT,
      transport_sub_type TEXT,
      transport_status TEXT,
      authorization_status TEXT,
      execution_status TEXT,
      usability_status TEXT,
      association_status TEXT,
      original_turn_id TEXT,
      effective_turn_id TEXT,
      attempt_id TEXT,
      parent_attempt_id TEXT,
      instance_id TEXT,
      classification_version TEXT,
      permission_snapshot_hash TEXT
    );
    CREATE TABLE access_log_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER,
      ledger_seq INTEGER
    );
    CREATE TABLE permission_snapshots (id INTEGER PRIMARY KEY, hash TEXT NOT NULL);
    CREATE TABLE association_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_turn_id TEXT,
      ledger_seq INTEGER
    );
    CREATE TABLE audit_maintenance_log (id INTEGER PRIMARY KEY);
  `);
  if (options.withSourceLedgerSeq !== false) {
    // 列已存在（生产由 ensureColumn 添加）
  }
  if (options.withSourceDeliveryState) {
    if (options.sourceDeliveryMissingColumns) {
      db.exec(`
        CREATE TABLE access_log_source_delivery (
          access_log_id INTEGER PRIMARY KEY REFERENCES access_log(id)
        );
      `);
    } else {
      db.exec(`
        CREATE TABLE access_log_source_delivery (
          access_log_id INTEGER PRIMARY KEY REFERENCES access_log(id),
          source_state TEXT DEFAULT NULL,
          source_expected_count INTEGER DEFAULT 0,
          source_written_count INTEGER DEFAULT 0,
          source_expected_json TEXT,
          source_error_code TEXT,
          source_attempt_count INTEGER DEFAULT 0,
          source_next_attempt_at INTEGER DEFAULT 0,
          source_updated_at TEXT
        );
      `);
    }
  }
  if (options.withJournal !== false) {
    db.exec(`
      CREATE TABLE access_log_attribution_mutations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        access_log_id INTEGER NOT NULL,
        ledger_seq INTEGER,
        kind TEXT NOT NULL
      );
    `);
  }
  if (options.withBaseline !== false) {
    db.exec(`
      CREATE TABLE access_log_asof_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO access_log_asof_meta (key, value)
        VALUES ('attribution_journal_baseline_seq', '${options.baseline ?? 1}');
    `);
  }
  db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, decision_reason, duration_ms, response_row_count,
        event_type, transport_sub_type, transport_status, authorization_status, execution_status,
        usability_status, association_status, original_turn_id, effective_turn_id, classification_version,
        ledger_seq, permission_snapshot_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    "2026-10-19T12:00:00Z", "u1", "lucy_query", "ok", "allowed", 100, 5,
    "tool_call", "other", "succeeded", "allowed", "succeeded", "usable",
    "confirmed", "turn-1", "turn-1", "audit-trust-2026-10-19-r1.v1",
    options.rowLedgerSeq === undefined ? 1 : options.rowLedgerSeq, "hash-1"
  );
  if (options.withSourceRow !== false) {
    db.prepare(
      `INSERT INTO access_log_sources (access_log_id, ledger_seq) VALUES (1, ?)`
    ).run(options.sourceLedgerSeq === undefined ? 1 : options.sourceLedgerSeq);
  }
  if (options.withSourceDeliveryState && !options.sourceDeliveryMissingColumns) {
    db.prepare(
      `INSERT INTO access_log_source_delivery
         (access_log_id, source_state, source_expected_count, source_written_count)
       VALUES (1, ?, ?, ?)`
    ).run(
      options.sourceState === undefined ? null : options.sourceState,
      options.sourceExpectedCount ?? 0,
      options.sourceWrittenCount ?? 0
    );
  }
  db.prepare(`INSERT INTO permission_snapshots (hash) VALUES ('hash-1')`).run();
  if (options.mutationLedgerSeq !== undefined) {
    db.prepare(
      `INSERT INTO access_log_attribution_mutations (access_log_id, ledger_seq, kind) VALUES (1, ?, 'handshake_attachment')`
    ).run(options.mutationLedgerSeq);
  }
  return db;
}

const baseOptions = {
  mode: "complete" as ExportMode,
  fixedFilter: {},
  fixedZone: "UTC",
  auditStoreAvailable: true,
  securityStoreAvailable: true,
  classificationVersion: "audit-trust-2026-10-19-r1.v1",
  digestVersion: "audit-trust-2026-10-19-r1.v1",
  ledgerUpperSeq: 3
};

describe("F-02 proveExactAsOfS —— 四维度独立判定", () => {
  it("证据齐全时 ok=true，四维度全部成立", () => {
    const db = makeDb();
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.proofVersion).toBe(AS_OF_PROOF_VERSION);
    expect(proof.ok).toBe(true);
    expect(proof.dimensions.map((d) => d.id)).toEqual([...AS_OF_PROOF_DIMENSIONS]);
    expect(proof.dimensions.every((d) => d.ok)).toBe(true);
    expect(proof.missingTotal).toBe(0);
    expect(proof.actualBound.to).toBe(3);
  });

  it("行位置不可判定 → baseFacts 不成立并披露行 ID", () => {
    const db = makeDb({ rowLedgerSeq: null });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: null, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.baseFacts).toContain("unpositioned_row:1");
    expect(proof.dimensions.find((d) => d.id === "baseFacts")?.ok).toBe(false);
  });

  it("归属改写日志缺失 → revisions 不成立", () => {
    const db = makeDb({ withJournal: false });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.revisions).toContain("attribution_mutation_journal_absent");
  });

  it("基线缺失 → revisions 不成立（不得猜一个基线）", () => {
    const db = makeDb({ withBaseline: false });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.revisions).toContain("attribution_journal_baseline_absent");
  });

  it("S 早于基线 → revisions 不成立（无法排除基线前的未登记改写）", () => {
    const db = makeDb({ baseline: 10 });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.revisions).toContain("pre_baseline_bound:10");
  });

  it("归属改写序号等于 S → revisions 不成立（同水位不能当成捕获前已可见）", () => {
    const db = makeDb({ mutationLedgerSeq: 3 });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.revisions.some((id) => id.startsWith("attribution_mutation_after_bound:"))).toBe(true);
  });

  it("已按前像回放的同水位改写，以及已排除的晚到源，不再否决可证明的 S", () => {
    const db = makeDb({ mutationLedgerSeq: 3, sourceLedgerSeq: 9 });
    const mutation = db.prepare(`SELECT id FROM access_log_attribution_mutations`).get() as { id: number };
    const source = db.prepare(`SELECT id FROM access_log_sources`).get() as { id: number };
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }],
      replayedMutationIds: [mutation.id],
      excludedSourceIds: [source.id]
    });
    expect(proof.ok).toBe(true);
    expect(proof.missingTotal).toBe(0);
  });

  it("归属改写发生在 S 之后 → revisions 不成立（当前视图含 >S 的归属事实）", () => {
    const db = makeDb({ mutationLedgerSeq: 9 });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.revisions.some((id) => id.startsWith("attribution_mutation_after_bound:"))).toBe(true);
  });

  it("来源行晚于 S → relations 不成立（>S 的关联事实不得混入）", () => {
    const db = makeDb({ sourceLedgerSeq: 9 });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: "turn-1" }]
    });
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.relations.some((id) => id.startsWith("source_after_bound:"))).toBe(true);
  });

  it("聚合维度随上游维度失败", () => {
    const db = makeDb({ rowLedgerSeq: null });
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: null }]
    });
    expect(proof.dimensions.find((d) => d.id === "aggregates")?.ok).toBe(false);
    expect(proof.missingSets.aggregates).toContain("derived_from_base_facts");
  });
});

describe("F-02 正式导出失败关闭", () => {
  it("as-of 不可证明时 complete 模式抛错（不再以「列存在」充当判据）", async () => {
    const db = makeDb({ withJournal: false });
    await expect(performExportV2({ ...baseOptions, snapshotDb: db })).rejects.toThrow(
      "integrity_or_relation_failed"
    );
  });

  it("as-of 不可证明时 scopeComplete=false 且 combinedComplete=false", async () => {
    const db = makeDb({ withJournal: false });
    const result = await performExportV2({
      ...baseOptions,
      mode: "diagnostic",
      confirmDiagnostic: true,
      snapshotDb: db
    });
    expect(result.scopeComplete).toBe(false);
    expect(result.combinedComplete).toBe(false);
    expect(result.asOfProof.ok).toBe(false);
    expect(result.diagnosticIncomplete).toContain("as_of_s_unprovable");
    expect(
      result.diagnosticIncomplete.some((entry) => entry.startsWith("revisions:attribution_mutation_journal_absent"))
    ).toBe(true);
  });

  it("冻结契约：combinedComplete 严格是三项 AND，不加第四项", async () => {
    const db = makeDb();
    const result = await performExportV2({ ...baseOptions, snapshotDb: db });
    expect(result.manifest.combinedComplete).toBe(
      result.scopeComplete && result.fileHashOk && result.relationCheckOk
    );
  });

  it("命中筛选但位置不可判定的行不得被静默丢弃（范围完整不可证明）", async () => {
    const db = makeDb();
    // 同一筛选下另一行：账本位置不可判定（写入早于账本序号列的历史行）。
    db.prepare(
      `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, ledger_seq, permission_snapshot_hash)
       VALUES ('2026-10-19T12:00:00Z', 'u1', 'lucy_query', 'ok', 10, NULL, 'hash-1')`
    ).run();
    const result = await performExportV2({
      ...baseOptions,
      mode: "diagnostic",
      confirmDiagnostic: true,
      snapshotDb: db
    });
    expect(result.asOfProof.ok).toBe(false);
    expect(result.scopeComplete).toBe(false);
    expect(
      result.diagnosticIncomplete.some((entry) => entry.startsWith("baseFacts:unpositioned_row:"))
    ).toBe(true);
    await expect(performExportV2({ ...baseOptions, snapshotDb: db })).rejects.toThrow(
      "integrity_or_relation_failed"
    );
  });
});

describe("F-02 漂移守卫 —— 事实列不可变（代码层不变量）", () => {
  /** 允许就地改写的列：都不是「事实列」（执行 / 送达 / 授权 / 归属之外的行内容）。 */
  const MUTABLE_COLUMNS = new Set([
    "args_summary",
    "lucy_turn_id",
    "turn_attribution_mode",
    "turn_attribution_confidence",
    "association_status"
  ]);

  function serverSourceFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        serverSourceFiles(full, acc);
      } else if (entry.endsWith(".ts")) {
        acc.push(full);
      }
    }
    return acc;
  }

  it("生产代码不得就地改写 access_log 的事实列", () => {
    const files = serverSourceFiles(join(process.cwd(), "server"));
    const offenders: string[] = [];
    const pattern = /UPDATE\s+access_log\s+SET\s+([^;"'`]+)/gi;
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(source)) !== null) {
        const assignment = match[1];
        const column = assignment.split("=")[0].trim().toLowerCase();
        if (!MUTABLE_COLUMNS.has(column)) {
          offenders.push(`${file}: ${column}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("F-02 同水位归属改写按前像回放", () => {
  it("ledger_seq 等于 S 时导出列回到前像，证明在回放之后通过", () => {
    const db = makeDb({ mutationLedgerSeq: 3 });
    db.exec(`ALTER TABLE access_log_attribution_mutations ADD COLUMN before_turn_id TEXT`);
    db.exec(`ALTER TABLE access_log_attribution_mutations ADD COLUMN before_association_status TEXT`);
    db.prepare(
      `UPDATE access_log_attribution_mutations
          SET before_turn_id = 'turn-before', before_association_status = 'candidate'`
    ).run();
    const projected = projectAttributionAsOfS(
      db,
      [{ id: 1, lucy_turn_id: "turn-after", association_status: "confirmed", effective_turn_id: "turn-after" }],
      3
    );
    expect(projected.rows[0].lucy_turn_id).toBe("turn-before");
    expect(projected.rows[0].association_status).toBe("candidate");
    expect(projected.unreplayableMutationIds).toEqual([]);
    const proof = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [{ id: 1, ledgerSeq: 1, turnId: projected.rows[0].lucy_turn_id }],
      replayedMutationIds: projected.replayedMutationIds
    });
    expect(proof.ok).toBe(true);
  });
});

describe("REQ-0331 SC-07 来源投递状态 —— 完整与流式 as-of 证明", () => {
  const scopeRow = { id: 1, ledgerSeq: 1, turnId: "turn-1" };

  function proveBothPaths(
    db: Database.Database,
    rows: readonly { id: number; ledgerSeq: number | null; turnId?: string | null }[],
    seqUpperBound = 3
  ) {
    const complete = proveExactAsOfS({ db, seqUpperBound, rows });
    const prover = createAsOfSStreamProver({ db, seqUpperBound });
    prover.addBatch({ rows });
    const streamed = prover.finalize();
    expect(streamed.missingSets.relations).toEqual(complete.missingSets.relations);
    expect(streamed.missingSets.aggregates).toEqual(complete.missingSets.aggregates);
    expect(streamed.missingTotal).toBe(complete.missingTotal);
    expect(streamed.ok).toBe(complete.ok);
    return { complete, streamed };
  }

  it("待补全且无来源行：两条路径均报 source_incomplete 并使 relations/aggregates 不完整", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      withSourceRow: false,
      sourceState: "pending",
      sourceExpectedCount: 1,
      sourceWrittenCount: 0
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    for (const proof of [complete, streamed]) {
      expect(proof.ok).toBe(false);
      expect(proof.missingSets.relations).toContain("source_incomplete:1");
      expect(proof.missingSets.aggregates).toContain("derived_from_relations");
      expect(proof.dimensions.find((d) => d.id === "relations")?.ok).toBe(false);
      expect(proof.dimensions.find((d) => d.id === "aggregates")?.ok).toBe(false);
    }
  });

  it("失败且无来源行：两条路径均报 source_incomplete", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      withSourceRow: false,
      sourceState: "failed",
      sourceExpectedCount: 1,
      sourceWrittenCount: 0
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.missingSets.relations).toContain("source_incomplete:1");
    expect(streamed.missingSets.relations).toContain("source_incomplete:1");
    expect(complete.ok).toBe(false);
    expect(streamed.ok).toBe(false);
  });

  it("completed 期望与实写不一致：两条路径均报 source_incomplete", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      sourceState: "completed",
      sourceExpectedCount: 2,
      sourceWrittenCount: 1
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.missingSets.relations).toContain("source_incomplete:1");
    expect(streamed.missingSets.relations).toContain("source_incomplete:1");
    expect(complete.ok).toBe(false);
  });

  it("completed 实写与实际物理条数不一致：计数按物理全量，被排除的晚到行也计入", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      sourceState: "completed",
      sourceExpectedCount: 1,
      sourceWrittenCount: 1
    });
    // 额外一条晚于 S 的物理来源行；即使被视图排除，也要计入物理全量比较。
    db.prepare(`INSERT INTO access_log_sources (access_log_id, ledger_seq) VALUES (1, 9)`).run();
    const late = db.prepare(`SELECT id FROM access_log_sources WHERE ledger_seq = 9`).get() as { id: number };
    const complete = proveExactAsOfS({
      db,
      seqUpperBound: 3,
      rows: [scopeRow],
      excludedSourceIds: [late.id]
    });
    const prover = createAsOfSStreamProver({ db, seqUpperBound: 3 });
    prover.addBatch({ rows: [scopeRow], excludedSourceIds: [late.id] });
    const streamed = prover.finalize();
    for (const proof of [complete, streamed]) {
      expect(proof.ok).toBe(false);
      expect(proof.missingSets.relations).toContain("source_incomplete:1");
      expect(proof.missingSets.relations).not.toContain(`source_after_bound:${late.id}`);
      expect(proof.missingSets.aggregates).toContain("derived_from_relations");
    }
  });

  it("completed 且正常完成零条：两条路径均通过", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      withSourceRow: false,
      sourceState: "completed",
      sourceExpectedCount: 0,
      sourceWrittenCount: 0
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.ok).toBe(true);
    expect(streamed.ok).toBe(true);
    expect(complete.missingTotal).toBe(0);
  });

  it("completed 且期望、实写、实际条数一致：两条路径均通过", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      sourceState: "completed",
      sourceExpectedCount: 1,
      sourceWrittenCount: 1
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.ok).toBe(true);
    expect(streamed.ok).toBe(true);
  });

  it("历史 NULL 状态行不影响原口径：无来源行时两条路径仍通过", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      withSourceRow: false,
      sourceState: null
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.ok).toBe(true);
    expect(streamed.ok).toBe(true);
  });

  it("没有投递表的旧库不影响原口径：无来源行时两条路径仍通过", () => {
    const db = makeDb({ withSourceRow: false });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.ok).toBe(true);
    expect(streamed.ok).toBe(true);
  });

  it("投递表存在但历史行没有投递记录：保持兼容，两条路径仍通过", () => {
    const db = makeDb({ withSourceDeliveryState: true, withSourceRow: false });
    db.prepare(`DELETE FROM access_log_source_delivery`).run();
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.ok).toBe(true);
    expect(streamed.ok).toBe(true);
    expect(complete.missingTotal).toBe(0);
  });

  it("投递表存在但缺必要列：不可冒充完整，两条路径均报 source_incomplete", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      sourceDeliveryMissingColumns: true,
      withSourceRow: false
    });
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    for (const proof of [complete, streamed]) {
      expect(proof.ok).toBe(false);
      expect(proof.missingSets.relations).toContain("source_incomplete:1");
      expect(proof.missingSets.aggregates).toContain("derived_from_relations");
      expect(proof.dimensions.find((d) => d.id === "relations")?.ok).toBe(false);
    }
  });

  it("只检查本次范围主键：范围外未完成行不影响证明", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      sourceState: "completed",
      sourceExpectedCount: 1,
      sourceWrittenCount: 1
    });
    db.prepare(
      `INSERT INTO access_log (ledger_seq, ts, user_id, tool)
       VALUES (1, '2026-10-19T12:00:00Z', 'u1', 'lucy_query')`
    ).run();
    const secondId = Number((db.prepare(`SELECT last_insert_rowid() AS id`).get() as { id: number }).id);
    db.prepare(
      `INSERT INTO access_log_source_delivery
         (access_log_id, source_state, source_expected_count, source_written_count)
       VALUES (?, 'pending', 1, 0)`
    ).run(secondId);
    const { complete, streamed } = proveBothPaths(db, [scopeRow]);
    expect(complete.ok).toBe(true);
    expect(streamed.ok).toBe(true);
    expect(complete.missingSets.relations).not.toContain("source_incomplete:2");
    expect(streamed.missingSets.relations).not.toContain("source_incomplete:2");
  });

  it("流式多批次：后一批次的未完成行同样报 source_incomplete", () => {
    const db = makeDb({
      withSourceDeliveryState: true,
      sourceState: "completed",
      sourceExpectedCount: 1,
      sourceWrittenCount: 1
    });
    db.prepare(
      `INSERT INTO access_log (ledger_seq, ts, user_id, tool)
       VALUES (1, '2026-10-19T12:00:00Z', 'u1', 'lucy_query')`
    ).run();
    const secondId = Number((db.prepare(`SELECT last_insert_rowid() AS id`).get() as { id: number }).id);
    db.prepare(
      `INSERT INTO access_log_source_delivery
         (access_log_id, source_state, source_expected_count, source_written_count)
       VALUES (?, 'pending', 1, 0)`
    ).run(secondId);
    const rows = [
      { id: 1, ledgerSeq: 1, turnId: "turn-1" },
      { id: 2, ledgerSeq: 1, turnId: "turn-2" }
    ];
    const complete = proveExactAsOfS({ db, seqUpperBound: 3, rows });
    const prover = createAsOfSStreamProver({ db, seqUpperBound: 3 });
    prover.addBatch({ rows: [rows[0]!] });
    prover.addBatch({ rows: [rows[1]!] });
    const streamed = prover.finalize();
    expect(complete.missingSets.relations).toContain("source_incomplete:2");
    expect(streamed.missingSets.relations).toContain("source_incomplete:2");
    expect(complete.missingSets.relations).not.toContain("source_incomplete:1");
    expect(streamed.missingSets.relations).not.toContain("source_incomplete:1");
    expect(complete.ok).toBe(false);
    expect(streamed.ok).toBe(false);
  });
});
