import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { request as sendHttp, createServer as httpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import Database from "better-sqlite3";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAILY_MIGRATION_STEPS,
  DAILY_READ_ALLOWLIST,
  dailyAdmissionOpen,
  dailyJob,
  dailyMigrationManifestDigest,
  dailySqlite,
  dailyWrite,
  isDailyReadAllowlisted,
  isDailyReadOnly,
  isDailyWriteUnavailable,
  registerDailyWriter,
  withDailyMigration
} from "../runtime/daily-writer.js";
import { admitWalWrite, isWalAdmissionOpen } from "../access-store/wal-admission.js";
import { safeRemove, safeWriteAtomic } from "../fs-safe.js";
import { securityWrite } from "../security/daily-write.js";
import type { AccessMapProvider } from "../admin/access-map.js";

const useLoopback = process.platform === "linux";
const gateway = useLoopback ? "127.0.0.2" : "192.0.2.14";
const ticket = randomBytes(32).toString("hex");
let root: string;
let db: Database.Database;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath("/tmp"), "writer-"));
  vi.stubEnv("LUCY_DAILY_WRITER_DIR", root);
  vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", gateway);
  db = new Database(join(root, "fixture.db"));
  db.exec("CREATE TABLE effects(i INTEGER)");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  db.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

async function relay(
  body: (op: string, state: string, msg?: Record<string, unknown>) => string,
  route = "background"
) {
  const listener = createServer(s => s.once("data", data => {
    const msg = JSON.parse(data.toString()) as Record<string, unknown>;
    s.end(body(String(msg.op), String(msg.state ?? ""), msg));
  }));
  const file = join(root, route + ".sock");
  listener.listen(file);
  await once(listener, "listening");
  await chmod(file, 0o600);
  return listener;
}

describe("REQ-0327 Lucy writer", () => {
  it("keeps default operation, fails closed on missing relay or partial configuration", async () => {
    const write = () => dailySqlite(db, "purge", () => db.exec("INSERT INTO effects VALUES (1)"));
    await expect(write()).rejects.toMatchObject({ statusCode: 503 });
    vi.stubEnv("LUCY_DAILY_WRITER_DIR", undefined);
    await expect(write()).rejects.toMatchObject({ statusCode: 503 });
    vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", undefined);
    await write();
    expect(db.prepare("SELECT * FROM effects").all()).toEqual([{ i: 1 }]);
  });

  it("rejects closed, malformed or unsafe sockets before dispatch", async () => {
    const run = vi.fn();
    let response = '{"ticket":null}\n';
    const server = await relay(() => response);
    try {
      await expect(dailySqlite(db, "purge", run)).rejects.toThrow();
      response = JSON.stringify({ ticket }) + "\n{}\n";
      await expect(dailySqlite(db, "purge", run)).rejects.toThrow();
      response = JSON.stringify({ ticket }) + "\n";
      await chmod(join(root, "background.sock"), 0o666);
      await expect(dailySqlite(db, "purge", run)).rejects.toThrow();
      expect(run).not.toHaveBeenCalled();
    } finally { server.close(); }
  });

  it("uses the real rollback, never a lost response or a replaced transaction, to declare abort", async () => {
    const outcomes: string[] = [];
    const server = await relay((op, state) => {
      if (op === "begin") return JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n";
      outcomes.push(state);
      return state === "committed" ? "" : '{"settled":true}\n';
    });
    try {
      await expect(dailySqlite(db, "purge", () => {
        db.exec("INSERT INTO effects VALUES(1)");
        throw new Error("before commit");
      })).rejects.toThrow("before commit");
      expect(outcomes).toEqual(["aborted"]);
      expect(db.prepare("SELECT * FROM effects").all()).toEqual([]);
      await expect(dailySqlite(db, "purge", () => db.exec("INSERT INTO effects VALUES(2)"))).rejects.toThrow();
      expect(db.prepare("SELECT * FROM effects").all()).toEqual([{ i: 2 }]);
      expect(outcomes).toEqual(["aborted", "committed"]);
      await expect(dailySqlite(db, "purge", () => db.exec("COMMIT; BEGIN"))).rejects.toThrow();
      expect(outcomes).toEqual(["aborted", "committed"]);
      expect(db.inTransaction).toBe(false);
      db.exec("INSERT INTO effects VALUES(3)");
      expect(db.prepare("SELECT * FROM effects").all()).toEqual([{ i: 2 }, { i: 3 }]);
    } finally { server.close(); }
  });

  it("rolls back a failed deferred COMMIT before sharing the connection again", async () => {
    const outcomes: string[] = [];
    const server = await relay((op, state) => {
      if (op === "begin") return JSON.stringify({ ticket }) + "\n";
      outcomes.push(state);
      return '{"settled":true}\n';
    });
    try {
      db.exec("PRAGMA foreign_keys = ON; CREATE TABLE p(id INTEGER PRIMARY KEY);" +
        "CREATE TABLE child(pid INTEGER REFERENCES p(id) DEFERRABLE INITIALLY DEFERRED)");
      await expect(dailySqlite(db, "purge", () => db.exec("INSERT INTO child VALUES (1)"))).rejects.toThrow(/FOREIGN KEY/);
      expect(outcomes).toEqual(["aborted"]);
      expect(db.inTransaction).toBe(false);
      expect(db.prepare("SELECT * FROM child").all()).toEqual([]);
      db.exec("INSERT INTO p VALUES (1)");
    } finally { server.close(); }
  });

  it("does not let an absent relay dispatch the HTTP handler", async () => {
    const app = Fastify();
    const downstream = vi.fn(async () => ({ ok: true }));
    registerDailyWriter(app);
    app.post("/write", downstream);
    try {
      expect((await app.inject({ method: "POST", url: "/write" })).statusCode).toBe(503);
      expect(downstream).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
});

describe("REQ-0327 daily file writes", () => {
  it("admits and settles a durable file operation and aborts on failure", async () => {
    const seen: string[] = [];
    const server = await relay((op, state) => {
      seen.push(op === "finish" ? "finish:" + state : op);
      return op === "begin" ? JSON.stringify({ ticket }) + "\n" : '{"settled":true}\n';
    });
    try {
      await expect(dailyWrite("file-write", async () => "done")).resolves.toBe("done");
      expect(seen).toEqual(["begin", "finish:committed"]);
      await expect(dailyWrite("file-write", async () => {
        throw new Error("write failed");
      })).rejects.toThrow("write failed");
      expect(seen).toEqual(["begin", "finish:committed", "begin", "finish:aborted"]);
    } finally { server.close(); }
  });

  it("fails closed before dispatch when the relay is missing or closed", async () => {
    const body = vi.fn(async () => "never");
    await expect(dailyWrite("file-write", body)).rejects.toMatchObject({ statusCode: 503 });
    expect(body).not.toHaveBeenCalled();
    const server = await relay(() => '{"ticket":null}\n');
    try {
      let failure: unknown;
      try { await dailyWrite("file-write", body); } catch (error) { failure = error; }
      expect(isDailyWriteUnavailable(failure)).toBe(true);
      expect(body).not.toHaveBeenCalled();
    } finally { server.close(); }
  });

  it("guards fs-safe writes and removals through the background route", async () => {
    const paths = {
      configDir: root,
      semanticLayer: join(root, "semantic-layer"),
      wiki: join(root, "wiki"),
      evals: join(root, "evals"),
      skills: join(root, "skills"),
      source: "default"
    } as const;
    const target = ".ktx-ui/daily-write-probe.txt";
    const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket }) + "\n" : '{"settled":true}\n');
    try {
      await safeWriteAtomic(paths, root, target, "open\n");
      await expect(readFile(join(root, target), "utf8")).resolves.toBe("open\n");
    } finally { server.close(); }

    await expect(safeWriteAtomic(paths, root, target, "blocked\n")).rejects.toMatchObject({ statusCode: 503 });
    await expect(readFile(join(root, target), "utf8")).resolves.toBe("open\n");
    await expect(safeRemove(paths, root, target)).rejects.toMatchObject({ statusCode: 503 });
    await expect(readFile(join(root, target), "utf8")).resolves.toBe("open\n");

    const reopened = await relay((op) => op === "begin" ? JSON.stringify({ ticket }) + "\n" : '{"settled":true}\n');
    try {
      await safeWriteAtomic(paths, root, target, "reopened\n");
      await expect(readFile(join(root, target), "utf8")).resolves.toBe("reopened\n");
      await safeRemove(paths, root, target);
      await expect(readFile(join(root, target), "utf8")).rejects.toThrow();
    } finally { reopened.close(); }
  });

  it("wraps SecurityStore results and converts a closed fence to an unavailable failure", async () => {
    const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket }) + "\n" : '{"settled":true}\n');
    try {
      await expect(securityWrite({ database: db }, "security-operation", () => ({ ok: true, value: 7 })))
        .resolves.toEqual({ ok: true, value: 7 });
    } finally { server.close(); }
    await expect(securityWrite({ database: db }, "security-operation", () => ({ ok: true, value: 7 })))
      .resolves.toMatchObject({ ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "busy" });
  });

  it("never acquires a ticket for closed, in-transaction, memory or readonly handles", async () => {
    const seen: string[] = [];
    const server = await relay((op) => {
      seen.push(op);
      return op === "begin" ? JSON.stringify({ ticket }) + "\n" : '{"settled":true}\n';
    });
    const closed = new Database(join(root, "closed.db"));
    closed.close();
    const tx = new Database(join(root, "tx.db"));
    tx.exec("CREATE TABLE effects(i INTEGER); BEGIN");
    const readonlyFile = join(root, "readonly.db");
    const seed = new Database(readonlyFile);
    seed.exec("CREATE TABLE effects(i INTEGER)");
    seed.close();
    const readonly = new Database(readonlyFile, { readonly: true, fileMustExist: true });
    const memory = new Database(":memory:");
    try {
      for (const handle of [closed, tx, readonly, memory]) {
        await expect(dailySqlite(handle, "purge", () => {})).rejects.toMatchObject({ statusCode: 503 });
      }
      expect(seen).toEqual([]);
      await expect(securityWrite({ database: closed }, "security-operation", () => ({ ok: true, value: 1 })))
        .resolves.toMatchObject({ ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "closed" });
    } finally {
      if (tx.inTransaction) tx.exec("ROLLBACK");
      for (const handle of [tx, readonly, memory]) handle.close();
      server.close();
    }
  });

  it("migrates an existing three-column receipt table before writing", async () => {
    db.exec(`CREATE TABLE daily_write_receipts (
      admission TEXT PRIMARY KEY NOT NULL, route TEXT NOT NULL, operation TEXT NOT NULL
    )`);
    const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket }) + "\n" : '{"settled":true}\n');
    try {
      await dailySqlite(db, "purge", () => {});
      const columns = db.prepare("PRAGMA table_info(daily_write_receipts)").all() as Array<{ name: string }>;
      expect(columns.map((column) => column.name)).toContain("created_at");
      expect(db.prepare("SELECT count(*) AS n FROM daily_write_receipts").get()).toEqual({ n: 1 });
    } finally { server.close(); }
  });

  it("rechecks the receipt schema when a migrating transaction rolls back", async () => {
    db.exec(`CREATE TABLE daily_write_receipts (
      admission TEXT PRIMARY KEY NOT NULL, route TEXT NOT NULL, operation TEXT NOT NULL
    )`);
    const server = await relay((op) => op === "begin"
      ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n"
      : '{"settled":true}\n');
    const columns = () => (db.prepare("PRAGMA table_info(daily_write_receipts)").all() as Array<{ name: string }>)
      .map((column) => column.name);
    try {
      await expect(dailySqlite(db, "purge", () => { throw new Error("rollback me"); }))
        .rejects.toThrow("rollback me");
      expect(columns()).not.toContain("created_at");
      await expect(dailySqlite(db, "purge", () => {})).resolves.toBeUndefined();
      expect(columns()).toContain("created_at");
    } finally { server.close(); }
  });

  it("bounds daily_write_receipts history to the newest 5000 rows", async () => {
    db.exec(`CREATE TABLE daily_write_receipts (
      admission TEXT PRIMARY KEY NOT NULL, route TEXT NOT NULL, operation TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT 0
    )`);
    const insert = db.prepare("INSERT INTO daily_write_receipts VALUES (?, 'background', 'seed', 0)");
    db.transaction(() => {
      for (let i = 0; i < 5255; i += 1) insert.run(`seed-${i}`);
    })();
    const server = await relay((op) => op === "begin"
      ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n"
      : '{"settled":true}\n');
    try {
      for (let i = 0; i < 256; i += 1) await dailySqlite(db, "purge", () => {});
      const count = db.prepare("SELECT count(*) AS n FROM daily_write_receipts").get() as { n: number };
      expect(count.n).toBeLessThanOrEqual(5000);
    } finally { server.close(); }
  });
});

describe("REQ-0327 batch 4 eval, ops and admin admissions", () => {
  const evalSuiteYaml = `lucy_eval_schema_version: 1
kind: lucy_eval_suite
suite_id: sales_v1
domain: sales
title: 销售
cases:
  - id: spend-by-platform
    case_type: single_turn
    question: 各平台花费
    expected_source: semantic_layer
`;

  function evalResult(suiteHash: string) {
    return {
      lucy_eval_result_version: 2,
      complete: true,
      role_id: "analyst",
      as_of: "2026-10-11",
      suite_id: "sales_v1",
      suite_hash: suiteHash,
      domain: "sales",
      runner: { kind: "lucy_offline_batch", version: "2", model: "" },
      started_at: "2026-10-11T00:00:00.000Z",
      finished_at: "2026-10-11T00:01:00.000Z",
      results: [{ case_id: "spend-by-platform", status: "PASS", outcome: "answered_ok" }]
    };
  }

  function stubAccessMapProvider(): AccessMapProvider {
    return {
      loadGrantSide: async () => ({
        state: "unavailable",
        problem: "access_unreadable",
        failures: [],
        identity: {
          configVersion: "stub",
          policyVersion: "stub",
          sourceMapVersion: "stub",
          capabilityDigest: "stub"
        },
        agents: [],
        contributions: [],
        orphanGrants: 0,
        enabledConnections: []
      }),
      loadAccessSide: async () => ({ state: "unavailable", reason: "stub" })
    };
  }

  it("admits eval result import writes and fails closed without the relay", async () => {
    const projectRoot = join(root, "project");
    await mkdir(join(projectRoot, "evals/sales/eval"), { recursive: true });
    await writeFile(join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    await writeFile(join(projectRoot, "evals/sales/eval/sales-eval-cases.yaml"), evalSuiteYaml, "utf8");
    vi.stubEnv("KTX_PROJECT_ROOT", projectRoot);
    vi.stubEnv("LUCY_CONTENT_ROOT", ".");
    vi.stubEnv("LUCY_EVAL_DB", join(root, "eval.sqlite"));
    const { getEvalDb, resetEvalDb } = await import("../eval/db.js");
    const { importEvalResult, readCurrentEvalSuite } = await import("../eval/suite-import.js");
    resetEvalDb();
    try {
      const content = JSON.stringify(evalResult((await readCurrentEvalSuite(projectRoot, "sales")).suite_hash!));
      const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n" : '{"settled":true}\n');
      let imported: Awaited<ReturnType<typeof importEvalResult>>;
      try {
        imported = await importEvalResult(projectRoot, { content, dryRun: false });
        const evalDb = await getEvalDb();
        expect(evalDb.prepare("SELECT operation FROM daily_write_receipts ORDER BY rowid").all())
          .toEqual([{ operation: "eval-run" }, { operation: "eval-run" }, { operation: "eval-run-cases" }]);
      } finally { server.close(); }
      expect(imported.written).toBe(true);
      await expect(importEvalResult(projectRoot, { content, dryRun: false })).rejects.toMatchObject({ statusCode: 503 });
      const evalDb = await getEvalDb();
      expect(evalDb.prepare("SELECT COUNT(*) AS n FROM eval_run").get()).toEqual({ n: 1 });
    } finally {
      resetEvalDb();
    }
  });

  it("admits publish smoke events and drops them when the relay is closed", async () => {
    await writeFile(join(root, "ktx.yaml"), "connections: {}\n", "utf8");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_EVAL_DB", join(root, "smoke.sqlite"));
    const { recordPublishSmokeEvent } = await import("../eval/publish-smoke.js");
    const { getEvalDb, resetEvalDb } = await import("../eval/db.js");
    resetEvalDb();
    try {
      const event = { domain: "sales", trigger: "publish_smoke" as const, status: "enqueued" as const, detail: { runId: 7 } };
      const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n" : '{"settled":true}\n');
      try {
        await recordPublishSmokeEvent(event);
        const evalDb = await getEvalDb();
        expect(evalDb.prepare("SELECT operation FROM daily_write_receipts").all())
          .toEqual([{ operation: "eval-smoke-event" }]);
      } finally { server.close(); }
      await recordPublishSmokeEvent(event);
      const evalDb = await getEvalDb();
      expect(evalDb.prepare("SELECT COUNT(*) AS n FROM eval_publish_smoke_event").get()).toEqual({ n: 1 });
    } finally {
      resetEvalDb();
    }
  });

  it("admits governance snapshot materialization and fails closed without the relay", async () => {
    const projectRoot = join(root, "gov");
    await mkdir(join(projectRoot, "webui/config"), { recursive: true });
    await writeFile(join(projectRoot, "webui/config/access.yaml"), "roles: {}\nusers: []\n", "utf8");
    vi.stubEnv("KTX_PROJECT_ROOT", projectRoot);
    const { rebuildGovernanceSnapshotAtomic, resetGovernanceSnapshotStateForTests } =
      await import("../ops-evidence/governance-snapshot.js");
    const govDb = new Database(join(root, "gov.sqlite"));
    govDb.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY, ts TEXT, user_id TEXT, token_label TEXT, tool TEXT,
        outcome TEXT, duration_ms INTEGER, eval_mark INTEGER, args_summary TEXT, tables TEXT,
        request_id TEXT, decision_reason TEXT, error_detail TEXT, generated_sql TEXT, ingress_kind TEXT
      );
      CREATE TABLE access_log_sources (
        access_log_id INTEGER, ts TEXT, user_id TEXT, tool TEXT, connection_id TEXT,
        schema_name TEXT, source_name TEXT, physical_table TEXT, extraction_method TEXT,
        confidence TEXT, created_at TEXT
      );
      CREATE TABLE conversation_turns (
        turn_id TEXT PRIMARY KEY, session_id TEXT, user_id TEXT NOT NULL,
        question_source TEXT NOT NULL, created_at TEXT NOT NULL
      );
    `);
    const input = {
      window: {
        startIso: "2026-10-01T00:00:00.000Z",
        endIso: "2026-11-01T00:00:00.000Z",
        asOf: "2026-10-31T00:00:00.000Z"
      },
      trust: "confirmed" as const,
      focus: {},
      filtersDigest: "fixture",
      versions: { accessConfigVersion: "v1", policyVersion: "v1", sourceMapVersion: "v1", capabilityDigest: "v1" },
      projectRoot,
      accessMapProvider: stubAccessMapProvider()
    };
    try {
      const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n" : '{"settled":true}\n');
      let bound: Awaited<ReturnType<typeof rebuildGovernanceSnapshotAtomic>>;
      try {
        bound = await rebuildGovernanceSnapshotAtomic(govDb, input);
        expect(govDb.prepare("SELECT operation FROM daily_write_receipts").all())
          .toEqual([{ operation: "governance-snapshot" }]);
      } finally { server.close(); }
      expect(bound.reused).toBe(false);
      resetGovernanceSnapshotStateForTests();
      await expect(rebuildGovernanceSnapshotAtomic(govDb, { ...input, filtersDigest: "closed" }))
        .rejects.toMatchObject({ code: "OPS_EVIDENCE_GOVERNANCE_UNREADY" });
    } finally {
      govDb.close();
      resetGovernanceSnapshotStateForTests();
    }
  });

  it("admits discovery audit rows and refuses when the relay is closed", async () => {
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_CONTENT_ROOT", ".");
    vi.stubEnv("LUCY_AUDIT_DB", join(root, "audit.sqlite"));
    const { recordDiscoveryAudit } = await import("../admin/discovery-audit.js");
    const { getAuditDb, resetAuditDbForTests } = await import("../admin/audit.js");
    try {
      const server = await relay((op) => op === "begin" ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n" : '{"settled":true}\n');
      let admitted: number | undefined;
      try {
        admitted = await recordDiscoveryAudit({
          actor: "fixture", connectionId: "conn", schema: "main", action: "list",
          outcome: "ok", latencyMs: 3, tableCount: 2
        });
        const auditDb = await getAuditDb();
        expect(auditDb.prepare("SELECT operation FROM daily_write_receipts").all())
          .toEqual([{ operation: "discovery-audit" }]);
      } finally { server.close(); }
      expect(admitted).toBeGreaterThan(0);
      await expect(recordDiscoveryAudit({
        actor: "fixture", connectionId: "conn", schema: "main", action: "list",
        outcome: "ok", latencyMs: 3, tableCount: 2
      })).resolves.toBeUndefined();
      const auditDb = await getAuditDb();
      expect(auditDb.prepare("SELECT COUNT(*) AS n FROM discovery_audit_log").get()).toEqual({ n: 1 });
    } finally {
      resetAuditDbForTests();
    }
  });

  it("reads the gate state without taking a ticket and treats a missing relay as closed", async () => {
    vi.stubEnv("LUCY_DAILY_WRITER_DIR", undefined);
    vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", undefined);
    await expect(dailyAdmissionOpen()).resolves.toBe(true);
    vi.stubEnv("LUCY_DAILY_WRITER_DIR", root);
    vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", gateway);
    await expect(dailyAdmissionOpen()).resolves.toBe(false);
    const open = await relay((op) => op === "check" ? '{"open":true}\n' : '{"settled":true}\n');
    try {
      await expect(dailyAdmissionOpen()).resolves.toBe(true);
    } finally { open.close(); }
    const closed = await relay((op) => op === "check" ? '{"open":false}\n' : '{"ticket":null}\n');
    try {
      await expect(dailyAdmissionOpen()).resolves.toBe(false);
    } finally { closed.close(); }
  });

  it("admits asynchronous jobs and rejects them before dispatch when the gate is closed", async () => {
    const seen: string[] = [];
    let ticketSeq = 0;
    const nextTicket = () => createHash("sha256").update(`job-ticket-${++ticketSeq}`).digest("hex");
    const server = await relay((op, state) => {
      seen.push(op === "finish" ? `finish:${state}` : op);
      return op === "begin" ? JSON.stringify({ ticket: nextTicket() }) + "\n" : '{"settled":true}\n';
    });
    try {
      await expect(dailyJob("inferred-rebuild", async () => {
        db.exec("INSERT INTO effects VALUES (7)");
        return "ok";
      })).resolves.toBe("ok");
      expect(seen).toEqual(["begin", "finish:committed"]);
      await expect(dailyJob("inferred-rebuild", async () => {
        throw new Error("job failed");
      })).rejects.toThrow("job failed");
      expect(seen).toEqual(["begin", "finish:committed", "begin", "finish:aborted"]);
    } finally { server.close(); }
    await expect(dailyJob("inferred-rebuild", async () => {
      db.exec("INSERT INTO effects VALUES (9)");
    })).rejects.toMatchObject({ statusCode: 503 });
    expect(db.prepare("SELECT * FROM effects ORDER BY i").all()).toEqual([{ i: 7 }]);
  });

  it("negative control: a closed gate rejects writes with no effects while health probes stay readable", async () => {
    const ticketOps: string[] = [];
    const server = await relay((op) => {
      ticketOps.push(op);
      if (op === "check") return '{"open":false}\n';
      if (op === "begin") return '{"ticket":null}\n';
      return '{"settled":true}\n';
    });
    const httpOps: string[] = [];
    const httpRelay = await relay((op) => {
      httpOps.push(op);
      return op === "check" ? '{"open":false}\n' : '{"ticket":null}\n';
    }, "direct-http");
    const app = Fastify();
    registerDailyWriter(app);
    app.get("/api/health", async () => ({ ok: true }));
    app.get("/api/readyz", async () => ({ ok: true }));
    app.post("/write", async () => ({ ok: true }));
    try {
      expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/readyz" })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: "/write" })).statusCode).toBe(503);
      await expect(dailySqlite(db, "purge", () => db.exec("INSERT INTO effects VALUES (1)")))
        .rejects.toMatchObject({ statusCode: 503 });
      await expect(dailyWrite("file-write", async () => {
        throw new Error("never dispatched");
      })).rejects.toMatchObject({ statusCode: 503 });
      await expect(dailyJob("inferred-rebuild", async () => {
        db.exec("INSERT INTO effects VALUES (2)");
      })).rejects.toMatchObject({ statusCode: 503 });
      expect(db.prepare("SELECT * FROM effects").all()).toEqual([]);
      expect(ticketOps).toEqual(["begin", "begin", "begin"]);
      expect(httpOps).toEqual(["check"]);
    } finally {
      await app.close();
      httpRelay.close();
      server.close();
    }
  });

  it("admits WAL writer transactions through admitWalWrite and leaves no open transaction on refusal", async () => {
    db.exec("CREATE TABLE wal_rows (id INTEGER PRIMARY KEY)");
    const server = await relay((op) => op === "begin"
      ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n"
      : '{"settled":true}\n');
    try {
      let openInside = false;
      const outcome = await admitWalWrite(db, "wal-claim", () => {
        openInside = isWalAdmissionOpen(db);
        return db.transaction(() => db.prepare("INSERT INTO wal_rows VALUES (1)").run()).immediate();
      });
      expect(outcome.changes).toBe(1);
      expect(openInside).toBe(true);
      expect(isWalAdmissionOpen(db)).toBe(false);
      expect(db.prepare("SELECT COUNT(*) AS n FROM wal_rows").get()).toEqual({ n: 1 });
      expect(db.prepare("SELECT operation FROM daily_write_receipts").all())
        .toEqual([{ operation: "wal-claim" }]);
    } finally { server.close(); }
    await expect(admitWalWrite(db, "wal-claim", () =>
      db.transaction(() => db.prepare("INSERT INTO wal_rows VALUES (2)").run()).immediate()))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM wal_rows").get()).toEqual({ n: 1 });
    expect(db.inTransaction).toBe(false);
    expect(isWalAdmissionOpen(db)).toBe(false);
  });

  it("admits trace and evidence writes and fails closed when the relay is closed", async () => {
    const { ensureTraceEvidenceSchema, writeTraceEvent, writeEvidenceEvents } =
      await import("../trace/evidence.js");
    ensureTraceEvidenceSchema(db);
    const input = {
      traceId: "trace-writer",
      spanId: "span-writer",
      spanType: "mcp_tools_call" as const,
      actorKind: "agent" as const,
      actorId: "agent-1",
      status: "ok" as const,
      startedAt: "2026-08-03T00:00:00.000Z"
    };
    const server = await relay((op) => op === "begin"
      ? JSON.stringify({ ticket: randomBytes(32).toString("hex") }) + "\n"
      : '{"settled":true}\n');
    try {
      const eventId = await writeTraceEvent(db, input);
      expect(eventId).toBeGreaterThan(0);
      const evidenceIds = await writeEvidenceEvents(db, [
        {
          traceEventId: eventId,
          traceId: "trace-writer",
          evidenceKind: "access_policy",
          evidenceRef: "ref-1",
          relation: "used"
        }
      ]);
      expect(evidenceIds).toHaveLength(1);
      expect((db.prepare("SELECT operation FROM daily_write_receipts ORDER BY rowid").all() as Array<{ operation: string }>)
        .map((row) => row.operation)).toEqual(["trace-write", "trace-write"]);
    } finally { server.close(); }
    await expect(writeTraceEvent(db, { ...input, traceId: "trace-closed" }))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM trace_events WHERE trace_id = ?").get("trace-closed"))
      .toEqual({ n: 0 });
  });

  it("keeps host and app read allowlists identical and manifests deterministic", async () => {
    const hostList = JSON.parse(
      await readFile(new URL("../../../scripts/qa/daily/read-allowlist.json", import.meta.url), "utf8"));
    const hostManifest = JSON.parse(
      await readFile(new URL("../../../scripts/qa/daily/migration-manifest.json", import.meta.url), "utf8"));
    const appList = JSON.parse(
      await readFile(new URL("../runtime/daily-read-allowlist.json", import.meta.url), "utf8"));
    expect(appList).toEqual(hostList);
    expect(DAILY_READ_ALLOWLIST).toEqual(hostList);
    expect(isDailyReadAllowlisted("GET", "/api/connections")).toBe(true);
    expect(isDailyReadAllowlisted("HEAD", "/assets/index-abc.js")).toBe(true);
    expect(isDailyReadAllowlisted("GET", "/assets/../api/admin/roles")).toBe(false);
    expect(isDailyReadAllowlisted("GET", "/api/connections/../admin")).toBe(false);
    expect(isDailyReadAllowlisted("GET", "/api/connections?x=1")).toBe(false);
    expect(isDailyReadAllowlisted("POST", "/api/connections")).toBe(false);
    expect(isDailyReadAllowlisted("GET", "/api/admin/audit/query-artifacts")).toBe(false);
    expect([...DAILY_MIGRATION_STEPS]).toEqual(hostManifest.steps);
    expect(dailyMigrationManifestDigest(DAILY_MIGRATION_STEPS)).toBe(hostManifest.sha256);
  });

  it("admits allowlisted GETs read-only and hard-refuses any write inside that context", async () => {
    const ops: string[] = [];
    const server = await relay((op) => {
      ops.push(op);
      if (op === "check") return '{"open":false}\n';
      if (op === "read") return '{"read":true}\n';
      return '{"ticket":null}\n';
    }, "direct-http");
    const app = Fastify();
    registerDailyWriter(app);
    app.get("/api/connections", async () => {
      const readOnly = isDailyReadOnly();
      const open = await dailyAdmissionOpen();
      let writeFailure: unknown;
      try {
        await dailyWrite("file-write", async () => undefined);
      } catch (error) {
        writeFailure = error;
      }
      let sqliteFailure: unknown;
      try {
        await dailySqlite(db, "purge", () => db.exec("INSERT INTO effects VALUES (10)"));
      } catch (error) {
        sqliteFailure = error;
      }
      return {
        readOnly,
        open,
        writeStatus: (writeFailure as { statusCode?: number } | undefined)?.statusCode,
        writeCode: (writeFailure as { code?: string } | undefined)?.code,
        sqliteStatus: (sqliteFailure as { statusCode?: number } | undefined)?.statusCode
      };
    });
    app.get("/assets/app.js", async () => ({ readOnly: isDailyReadOnly() }));
    app.get("/api/doc-readiness", async () => ({ ok: true }));
    app.get("/api/health", async () => ({ ok: true }));
    app.post("/api/connections", async () => ({ ok: true }));
    try {
      const allowed = await app.inject({ method: "GET", url: "/api/connections" });
      expect(allowed.statusCode).toBe(200);
      expect(allowed.json()).toEqual({
        readOnly: true,
        open: false,
        writeStatus: 503,
        writeCode: "DAILY_READ_ONLY",
        sqliteStatus: 503
      });
      expect((await app.inject({ method: "GET", url: "/assets/app.js" })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/admin/audit/query-artifacts" })).statusCode).toBe(503);
      expect((await app.inject({ method: "POST", url: "/api/connections" })).statusCode).toBe(503);
      expect(db.prepare("SELECT * FROM effects").all()).toEqual([]);
      expect(ops).toEqual(["check", "read", "check", "read", "check", "check"]);
    } finally {
      await app.close();
      server.close();
    }
  });

  it("denies allowlisted GETs when the host read check returns false", async () => {
    const server = await relay((op) => {
      if (op === "check") return '{"open":false}\n';
      if (op === "read") return '{"read":false}\n';
      return '{"ticket":null}\n';
    }, "direct-http");
    const app = Fastify();
    registerDailyWriter(app);
    app.get("/api/connections", async () => ({ ok: true }));
    try {
      expect((await app.inject({ method: "GET", url: "/api/connections" })).statusCode).toBe(503);
    } finally {
      await app.close();
      server.close();
    }
  });

  it("acquires a closed-gate migration lease, covers scoped writes, and settles terminal state", async () => {
    const ops: string[] = [];
    let finish: { state?: string; digest?: string } = {};
    const server = await relay((op, state, msg) => {
      ops.push(op);
      if (op === "check") return '{"open":false}\n';
      if (op === "migrate") return JSON.stringify({ lease: randomBytes(32).toString("hex") }) + "\n";
      if (op === "migrate-finish") {
        finish = { state, digest: String(msg?.digest ?? "") };
        return '{"settled":true}\n';
      }
      return '{"ticket":null}\n';
    });
    try {
      await withDailyMigration(async () => {
        expect(await dailyAdmissionOpen()).toBe(true);
        expect(isDailyReadOnly()).toBe(false);
        await dailyWrite("file-write", async () => {
          db.exec("INSERT INTO effects VALUES (11)");
        });
        await dailySqlite(db, "purge", () => db.exec("INSERT INTO effects VALUES (12)"));
        await dailySqlite(db, "projection", () => db.exec("INSERT INTO effects VALUES (14)"));
      });
      expect(db.prepare("SELECT * FROM effects ORDER BY i").all())
        .toEqual([{ i: 11 }, { i: 12 }, { i: 14 }]);
      expect(finish.state).toBe("completed");
      expect(finish.digest).toMatch(/^[a-f0-9]{64}$/);
      expect(ops).toEqual(["check", "migrate", "migrate-finish"]);
      await expect(dailyWrite("file-write", async () => undefined)).rejects.toMatchObject({ statusCode: 503 });
      ops.length = 0;
      await expect(withDailyMigration(async () => { throw new Error("migration failed"); }))
        .rejects.toThrow("migration failed");
      expect(ops).toEqual(["check", "migrate", "migrate-finish"]);
      expect(finish.state).toBe("failed");
      ops.length = 0;
      let leaked: Promise<unknown> | undefined;
      await withDailyMigration(async () => {
        leaked = new Promise<void>((resolve) => setTimeout(resolve, 20)).then(() =>
          dailyWrite("file-write", async () => {
            db.exec("INSERT INTO effects VALUES (13)");
          }));
      });
      await expect(leaked).rejects.toMatchObject({ statusCode: 503 });
      expect(db.prepare("SELECT * FROM effects WHERE i = 13").all()).toEqual([]);
    } finally {
      server.close();
    }
  });

  it("fails closed when the host refuses a migration lease", async () => {
    const body = vi.fn(async () => "never");
    const server = await relay((op) => {
      if (op === "check") return '{"open":false}\n';
      if (op === "migrate") return '{"lease":null}\n';
      return '{"settled":true}\n';
    });
    try {
      await expect(withDailyMigration(body)).rejects.toMatchObject({ statusCode: 503 });
      expect(body).not.toHaveBeenCalled();
    } finally {
      server.close();
    }
  });
});

// Explicit integration mode requires python3 + cryptography and the host adapter.
// The test process alone operates the synthetic gate, never production code.
if (process.env.LUCY_TEST_DAILY_INTEGRATION === "1") {
  it("connects real HTTP/MCP handlers and retention to the four broker routes", async () => {
    const child = spawn("python3", ["-I", "-B", "server/__tests__/fixtures/req0327-relay.py"],
      { stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(child, "exit");
    const upstream = httpServer((_req, res) => {
      hits++;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
    });
    let hits = 0;
    let proxy: ReturnType<typeof httpServer> | undefined;
    let app: import("fastify").FastifyInstance | undefined;
    let ledger: Database.Database | undefined;
    try {
      const lines = createInterface({ input: child.stdout });
      const replies = lines[Symbol.asyncIterator]();
      const { value: tmp } = await replies.next();
      if (!tmp) throw new Error("fixture failed to start");
      vi.stubEnv("LUCY_DAILY_WRITER_DIR", join(tmp, "relay"));
      ledger = new Database(join(tmp, "host/admission.sqlite"), { fileMustExist: true, readonly: true });
      vi.stubEnv("KTX_PROJECT_ROOT", root);
      vi.stubEnv("LUCY_CONTENT_ROOT", ".");
      vi.stubEnv("LUCY_AUDIT_DB", join(root, "audit.sqlite"));
      vi.stubEnv("LUCY_ACCESS_CONFIG_PATH", join(root, "access.yaml"));
      await writeFile(join(root, "ktx.yaml"), "connections: {}\n");
      await mkdir(join(root, "webui/config"), { recursive: true });
      await writeFile(join(root, "webui/config/data-qa-instructions.md"), "Synthetic");
      const key = randomBytes(32).toString("hex");
      await writeFile(join(root, "access.yaml"),
        'users:\n  - id: fixture\n    name: fixture\n    tokens:\n      - hash: "sha256:' +
        createHash("sha256").update(key).digest("hex") +
        '"\n        label: fixture\n        created: 2026-01-01\n    allow:\n      connections: []\n      tables: []\n      tools: [wiki_read]\n');
      upstream.listen(0, "127.0.0.1");
      await once(upstream, "listening");
      const port = String((upstream.address() as AddressInfo).port);
      vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", port);
      vi.stubEnv("LUCY_PROXY_LUCY_SKILLS_PORT", port);
      vi.stubEnv("KTX_INTERNAL_TOKEN", randomBytes(32).toString("hex"));
      const { buildServer } = await import("../index.js");
      const { buildProxy } = await import("../proxy/mcp-proxy.js");
      const { getAuditDatabase, purgeExpiredConversationTurns, writeAccessLogSources } = await import("../proxy/audit.js");
      const http = buildServer();
      app = http;
      const mcp = buildProxy().server;
      proxy = mcp;
      mcp.listen(0, "127.0.0.1");
      await once(mcp, "listening");
      const call = () => fetch("http://127.0.0.1:" + (mcp.address() as AddressInfo).port + "/mcp", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
      });
      // Hold a genuine page-view request between ingress and SQLite admission.
      let pause = false;
      let paused = false;
      let resume!: () => void;
      const barrier = new Promise<void>(resolve => { resume = resolve; });
      http.addHook("preHandler", async request => {
        if (pause && request.url === "/api/admin/ui-usage/page-view") {
          paused = true;
          await barrier;
        }
      });
      // Linux routes all of 127/8. Exercise two distinct TCP peers even
      // when both present the same forged forwarding header. No external I/O.
      if (useLoopback) await http.listen({ host: "127.0.0.1", port: 0 });
      const page = (peer: string) => useLoopback
        ? new Promise<{ statusCode: number | undefined }>((resolve, reject) => {
          const request = sendHttp({
            host: "127.0.0.1", port: (http.server.address() as AddressInfo).port,
            localAddress: peer, agent: false, method: "POST", path: "/api/admin/ui-usage/page-view",
            headers: { "x-forwarded-for": gateway, "content-type": "application/json" }
          }, response => {
            response.on("error", reject);
            response.on("end", () => resolve({ statusCode: response.statusCode }));
            response.resume();
          });
          request.on("error", reject);
          request.end(JSON.stringify({ pathname: "/admin/audit" }));
        })
        : http.inject({
        method: "POST", url: "/api/admin/ui-usage/page-view", remoteAddress: peer,
        headers: { "x-forwarded-for": gateway }, payload: { pathname: "/admin/audit" }
      });
      const audit = await getAuditDatabase();
      const seed = audit.prepare("INSERT INTO conversation_turns(turn_id,user_id,question_source,question_summary,created_at) VALUES (?, 'fixture', 'reported', 'fixture', '2000-01-01')");
      seed.run("before");
      expect((await page(gateway)).statusCode).toBe(200);
      expect((await page("127.0.0.1")).statusCode).toBe(200);
      expect((await call()).status).toBe(200);
      expect(hits).toBeGreaterThan(0);
      expect((await purgeExpiredConversationTurns()).purged).toBe(1);
      const committed = ledger.prepare("SELECT route,id FROM writes WHERE state='committed' ORDER BY route");
      const { getSecurityStore } = await import("../security/instance.js");
      const { createProjectionScheduler, readTargetCursor } = await import("../security/projector.js");
      const store = await getSecurityStore();
      if (!store.ok) throw new Error("test store not ready");
      await vi.waitFor(() => expect(committed.all().map(x => (x as { route: string }).route))
        .toEqual(["background", "direct-http", "direct-mcp", "direct-mcp", "gateway"]), { timeout: 5000 });
      expect(store.value.database.prepare("SELECT route FROM daily_write_receipts WHERE operation='mcp-ingress'").get())
        .toEqual({ route: "direct-mcp" });
      const receiptsFor = (database: Database.Database) => database.prepare(
        "SELECT route,admission AS id FROM daily_write_receipts").all();
      expect([...receiptsFor(audit), ...receiptsFor(store.value.database)])
        .toEqual(expect.arrayContaining(committed.all()));
      const log = audit.prepare("SELECT id,ts FROM access_log LIMIT 1").get() as { id: number; ts: string };
      const sources = () => writeAccessLogSources(log.id, log.ts, "fixture", "tools/list", [
        { physicalTable: "sample", extractionMethod: "fixture", confidence: "high" }
      ]);
      await sources();
      const scheduler = createProjectionScheduler({ getStore: getSecurityStore, getTarget: getAuditDatabase });
      const event = () => {
        const id = randomBytes(12).toString("hex");
        const result = store.value.appendEvent({
          eventId: id, operationId: id, phase: "received", actor: "fixture", actorType: "mcp"
        });
        if (!result.ok) throw new Error("test event failed");
        return result.value.seq;
      };
      const first = event();
      await scheduler.runNow();
      expect(readTargetCursor(audit)).toBeGreaterThanOrEqual(first);
      const receipts = (database: Database.Database) => database.prepare(
        "SELECT operation FROM daily_write_receipts WHERE route='background' ORDER BY rowid DESC LIMIT 1").get();
      expect(receipts(audit)).toEqual({ operation: "projection" });
      expect(receipts(store.value.database)).toEqual({ operation: "projection-cursor" });
      const before = readTargetCursor(audit);
      const next = event();
      seed.run("during");
      const reached = hits;
      pause = true;
      const inFlight = Promise.resolve(page("127.0.0.1"));
      try {
        await vi.waitFor(() => expect(paused).toBe(true));
        child.stdin.write("close\n");
        expect((await replies.next()).value).toBe("closed");
      } finally {
        pause = false;
        resume();
      }
      expect((await inFlight).statusCode).toBe(503);
      expect((await http.inject({ method: "GET", url: "/api/livez" })).statusCode).toBe(200);
      await scheduler.runNow();
      expect(readTargetCursor(audit)).toBe(before);
      expect((await page(gateway)).statusCode).toBe(503);
      expect((await page("127.0.0.1")).statusCode).toBe(503);
      expect((await call()).status).toBe(503);
      expect(hits).toBe(reached);
      await expect(sources()).rejects.toMatchObject({ statusCode: 503 });
      expect(audit.prepare("SELECT count(*) AS n FROM access_log_sources").get()).toEqual({ n: 1 });
      await expect(purgeExpiredConversationTurns()).rejects.toMatchObject({ statusCode: 503 });
      expect(audit.prepare("SELECT count(*) AS n FROM ui_page_views").get()).toEqual({ n: 2 });
      expect(audit.prepare("SELECT question_summary FROM conversation_turns WHERE turn_id='during'").get())
        .toEqual({ question_summary: "fixture" });
      child.stdin.write("reopen\n");
      expect((await replies.next()).value).toBe("opened");
      await scheduler.runNow();
      expect(readTargetCursor(audit)).toBeGreaterThanOrEqual(next);
      scheduler.stop();
      expect((await page(gateway)).statusCode).toBe(200);
      expect((await call()).status).toBe(200);
      expect((await page("127.0.0.1")).statusCode).toBe(200);
      expect((await purgeExpiredConversationTurns()).purged).toBe(1);
      await vi.waitFor(() => {
        expect(hits).toBeGreaterThan(reached);
        expect(ledger!.prepare("SELECT count(*) AS n FROM writes WHERE state IS NULL").get()).toEqual({ n: 0 });
        expect(committed.all().length).toBeGreaterThanOrEqual(15);
      });
    } finally {
      if (proxy) await new Promise<void>(resolve => proxy!.close(() => resolve()));
      if (app) await app.close();
      upstream.close();
      ledger?.close();
      child.stdin.end();
      await exited;
      (await import("../admin/audit.js")).resetAuditDbForTests();
      (await import("../proxy/audit.js")).closeAuditDb();
      (await import("../security/instance.js")).closeSecurityStore();
    }
  }, 60000);
}
