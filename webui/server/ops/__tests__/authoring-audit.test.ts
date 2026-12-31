import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasAuthorAudit, writeAuthorAudit, type AuthorAuditRow } from "../authoring-audit.js";

let root: string;
let db: Database.Database;

function row(overrides: Partial<AuthorAuditRow> = {}): AuthorAuditRow {
  return {
    run_id: "req-1:0",
    actor: "u-1",
    tool: "gov_config_prepare",
    target_digest: "target-digest",
    candidate_digest: "candidate-digest",
    revision: "20261229.8",
    rules_digest: "rules-digest",
    status: "ready",
    elapsed_ms: 123,
    steps: [
      {
        step_id: "orchestrate",
        rules_digest: "rules-digest",
        result: "passed",
        checks_applied: 2,
        findings_count: 0,
        duration_ms: 12
      }
    ],
    ...overrides
  };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-authoring-audit-"));
  db = new Database(path.join(root, "audit.sqlite"));
});

afterEach(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("authoring-audit", () => {
  it("creates the frozen authoring_runs table and writes mapped columns", () => {
    writeAuthorAudit(db, {
      ...row(),
      plan_id: "plan-1",
      policy_generation: "gen-7",
      instance: "inst-a",
      steps: [
        {
          step_id: "semantic_review",
          rules_digest: "rules-digest",
          result: "passed",
          checks_applied: 4,
          findings_count: 0,
          duration_ms: 9,
          failure_category: undefined
        }
      ]
    });

    const columns = (db.prepare("PRAGMA table_info(authoring_runs)").all() as Array<{ name: string }>).map(
      (column) => column.name
    );
    expect(columns).toEqual([
      "request_id",
      "target_index",
      "ts",
      "instance_id",
      "actor",
      "policy_generation",
      "tool",
      "intent",
      "revision",
      "rules_digest",
      "target_kind",
      "target_digest",
      "candidate_digest",
      "status",
      "steps_json",
      "duration_ms",
      "failure_category",
      "plan_id",
      "plan_schema_version"
    ]);

    const saved = db.prepare("SELECT * FROM authoring_runs WHERE request_id = ? AND target_index = ?").get(
      "req-1",
      0
    ) as Record<string, unknown>;
    expect(saved).toMatchObject({
      request_id: "req-1",
      target_index: 0,
      instance_id: "inst-a",
      actor: "u-1",
      policy_generation: "gen-7",
      tool: "gov_config_prepare",
      revision: "20261229.8",
      rules_digest: "rules-digest",
      target_digest: "target-digest",
      candidate_digest: "candidate-digest",
      status: "ready",
      duration_ms: 123,
      plan_id: "plan-1",
      plan_schema_version: 2
    });
    expect(typeof saved.ts).toBe("string");
    expect(JSON.parse(String(saved.steps_json))).toEqual([
      {
        step_id: "semantic_review",
        rules_digest: "rules-digest",
        result: "passed",
        checks_applied: 4,
        findings_count: 0,
        duration_ms: 9
      }
    ]);
  });

  it("splits run_id on the last colon (request ids may contain colons) and rejects malformed ids", () => {
    writeAuthorAudit(db, row({ run_id: "req:with:colon:2" }));
    const saved = db.prepare("SELECT request_id, target_index FROM authoring_runs").get() as {
      request_id: string;
      target_index: number;
    };
    expect(saved).toEqual({ request_id: "req:with:colon", target_index: 2 });

    for (const bad of ["req-1", ":0", "req-1:", "req-1:-1", "req-1:01", "req-1:x"]) {
      expect(() => writeAuthorAudit(db, row({ run_id: bad }))).toThrow("ops_authoring_audit_invalid_run_id");
    }
  });

  it("is append-only: duplicate (request_id, target_index) throws instead of overwriting", () => {
    writeAuthorAudit(db, row());
    expect(() => writeAuthorAudit(db, row({ status: "unavailable" }))).toThrow();
    const count = db.prepare("SELECT COUNT(*) AS cnt FROM authoring_runs").get() as { cnt: number };
    expect(count.cnt).toBe(1);
    expect(hasAuthorAudit(db, "req-1:0", "plan-1", "candidate-digest")).toBe(false);
  });

  it("never stores sensitive bodies: unknown step fields and raw secrets are dropped", () => {
    writeAuthorAudit(
      db,
      row({
        steps: [
          {
            step_id: "semantic_author",
            rules_digest: "rules-digest",
            result: "passed",
            checks_applied: 1,
            findings_count: 0,
            duration_ms: 5,
            failure_category: "none",
            body: "SECRET_BODY_TOKEN",
            candidate: { prompt: "SECRET_CANDIDATE" },
            token: "SECRET_TOKEN",
            password: "SECRET_PASSWORD"
          }
        ]
      })
    );
    const saved = db.prepare("SELECT * FROM authoring_runs").get() as Record<string, unknown>;
    const serialized = JSON.stringify(saved);
    expect(serialized).not.toContain("SECRET_");
    expect(JSON.parse(String(saved.steps_json))).toEqual([
      {
        step_id: "semantic_author",
        rules_digest: "rules-digest",
        result: "passed",
        checks_applied: 1,
        findings_count: 0,
        duration_ms: 5,
        failure_category: "none"
      }
    ]);
    expect(saved.failure_category).toBe("none");
  });

  it("participates in an outer transaction (commit and rollback follow the caller)", () => {
    const firstRollback = db.transaction(() => {
      writeAuthorAudit(db, row({ run_id: "rolled-back:0", plan_id: "p-rb" }));
      throw new Error("abort-outer");
    });
    expect(() => firstRollback()).toThrow("abort-outer");
    expect(hasAuthorAudit(db, "rolled-back:0", "p-rb", "candidate-digest")).toBe(false);

    const commit = db.transaction(() => {
      writeAuthorAudit(db, row({ run_id: "committed:0", plan_id: "p-1" }));
    });
    commit();
    expect((db.prepare("SELECT COUNT(*) AS cnt FROM authoring_runs").get() as { cnt: number }).cnt).toBe(1);

    const rollback = db.transaction(() => {
      writeAuthorAudit(db, row({ run_id: "rolled-back:1", plan_id: "p-rb" }));
      writeAuthorAudit(db, row({ run_id: "rolled-back:2", plan_id: "p-rb" }));
      throw new Error("rollback-please");
    });
    expect(() => rollback()).toThrow("rollback-please");
    const rows = db.prepare("SELECT request_id FROM authoring_runs ORDER BY request_id").all() as Array<{
      request_id: string;
    }>;
    expect(rows.map((item) => item.request_id)).toEqual(["committed"]);
  });

  it("hasAuthorAudit matches exact request/index, plan and candidate digest; missing table is false", () => {
    const fresh = new Database(path.join(root, "fresh.sqlite"));
    expect(hasAuthorAudit(fresh, "req-1:0", "plan-1", "candidate-digest")).toBe(false);
    fresh.close();

    writeAuthorAudit(
      db,
      row({
        run_id: "req-2:1",
        plan_id: "plan-9",
        candidate_digest: "digest-9",
        plan_schema_version: 2
      })
    );
    expect(hasAuthorAudit(db, "req-2:1", "plan-9", "digest-9")).toBe(true);
    expect(hasAuthorAudit(db, "req-2:1", "plan-other", "digest-9")).toBe(false);
    expect(hasAuthorAudit(db, "req-2:1", "plan-9", "digest-other")).toBe(false);
    expect(hasAuthorAudit(db, "req-2:0", "plan-9", "digest-9")).toBe(false);
    expect(hasAuthorAudit(db, "missing", "plan-9", "digest-9")).toBe(false);
    expect(hasAuthorAudit(db, "req-2:1", "", "digest-9")).toBe(false);
  });

  it("ensures schema independently per database handle", () => {
    const second = new Database(path.join(root, "audit-2.sqlite"));
    try {
      writeAuthorAudit(db, row({ run_id: "db1:0", plan_id: "plan-1" }));
      writeAuthorAudit(second, row({ run_id: "db2:0", plan_id: "plan-1" }));
      expect(hasAuthorAudit(second, "db2:0", "plan-1", "candidate-digest")).toBe(true);
      expect(hasAuthorAudit(second, "db1:0", "plan-1", "candidate-digest")).toBe(false);
      expect(hasAuthorAudit(db, "db2:0", "plan-1", "candidate-digest")).toBe(false);
    } finally {
      second.close();
    }
  });

  it("derives failure_category from sanitized steps and stores optional fields as null", () => {
    writeAuthorAudit(
      db,
      row({
        run_id: "req-3:0",
        steps: [
          { step_id: "semantic_author", result: "failed", failure_category: "RULE_SET_EMPTY" },
          { step_id: "semantic_review", result: "skipped" }
        ],
        plan_id: undefined
      })
    );
    const saved = db.prepare("SELECT * FROM authoring_runs").get() as Record<string, unknown>;
    expect(saved.failure_category).toBe("RULE_SET_EMPTY");
    expect(saved.plan_id).toBeNull();
    expect(saved.plan_schema_version).toBeNull();
    expect(saved.intent).toBeNull();
    expect(saved.target_kind).toBeNull();
  });
});
