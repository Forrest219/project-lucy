import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { resetEvalDb } from "../eval/db";
import { runOfflineBatch, type QueryExecutor, type SemanticQuerySuccess } from "../eval/offline-batch";
import { suiteToYaml } from "../eval/suite-import";
import {
  classifyEvalYaml,
  computeSuiteHash,
  parseEvalResultImport,
  parseEvalSuite,
  resolveAliasPair,
  resolveAliasPairDetailed
} from "../eval/suite-schema";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn(),
  recordConfigChange: vi.fn()
}));

const NEUTRAL_SUITE = `eval_schema_version: 1
kind: eval_suite
suite_id: kx_financial_v1
domain: kx_financial
title: KX Financial Eval Suite
cases:
  - id: kx-income-001
    case_type: single_turn
    question: 查询 2024 年营业收入
    expected_source: semantic_layer
`;

const LEGACY_SUITE = NEUTRAL_SUITE.replace("eval_schema_version: 1", "lucy_eval_schema_version: 1").replace(
  "kind: eval_suite",
  "kind: lucy_eval_suite"
);

const CONFLICTING_SUITE = `eval_schema_version: 1
lucy_eval_schema_version: 2
kind: lucy_eval_suite
suite_id: kx_financial_v1
domain: kx_financial
title: KX Financial Eval Suite
cases:
  - id: kx-income-001
    case_type: single_turn
    question: 查询 2024 年营业收入
    expected_source: semantic_layer
`;

describe("resolveAliasPair (REQ-0262 SC-01)", () => {
  it("reads canonical, legacy, both-equal and both-absent", () => {
    expect(resolveAliasPair({ eval_schema_version: 1 }, "eval_schema_version", "lucy_eval_schema_version")).toBe(1);
    expect(resolveAliasPair({ lucy_eval_schema_version: 2 }, "eval_schema_version", "lucy_eval_schema_version")).toBe(2);
    expect(resolveAliasPair({ eval_schema_version: 2, lucy_eval_schema_version: 2 }, "eval_schema_version", "lucy_eval_schema_version")).toBe(2);
    expect(resolveAliasPair({}, "eval_schema_version", "lucy_eval_schema_version")).toBeUndefined();
    expect(resolveAliasPairDetailed({ lucy_eval_schema_version: 2 }, "eval_schema_version", "lucy_eval_schema_version")).toMatchObject({
      ok: true,
      present: true,
      value: 2,
      source: "legacy"
    });
  });

  it("rejects non-equivalent pairs including explicit null and type mismatch", () => {
    for (const doc of [
      { eval_schema_version: 1, lucy_eval_schema_version: 2 },
      { eval_schema_version: 1, lucy_eval_schema_version: "1" },
      { eval_schema_version: null, lucy_eval_schema_version: 1 },
      { eval_schema_version: 1, lucy_eval_schema_version: null }
    ]) {
      expect(() => resolveAliasPair(doc, "eval_schema_version", "lucy_eval_schema_version")).toThrowError(
        expect.objectContaining({ code: "CONFLICTING_SCHEMA_ALIAS" })
      );
    }
  });

  it("resolves value aliases for kind and runner.kind", () => {
    expect(resolveAliasPair({ kind: "eval_suite" }, "kind", { canonical: "eval_suite", legacy: "lucy_eval_suite" })).toBe("eval_suite");
    expect(resolveAliasPair({ kind: "lucy_eval_suite" }, "kind", { canonical: "eval_suite", legacy: "lucy_eval_suite" })).toBe("eval_suite");
  });
});

describe("Eval suite dual-read + single-write (SC-01)", () => {
  it("accepts neutral and legacy YAML with equivalent parse output and hash", () => {
    const neutral = parseEvalSuite(NEUTRAL_SUITE);
    const legacy = parseEvalSuite(LEGACY_SUITE);
    expect(neutral.ok).toBe(true);
    expect(legacy.ok).toBe(true);
    if (!neutral.ok || !legacy.ok) throw new Error("expected both suites to parse");
    expect(neutral.suite).toEqual(legacy.suite);
    expect(neutral.suite.eval_schema_version).toBe(1);
    expect(neutral.suite.kind).toBe("eval_suite");
    expect(computeSuiteHash(neutral.suite)).toBe(computeSuiteHash(legacy.suite));
  });

  it("accepts both keys when values are equal and folds to neutral on export", () => {
    const yaml = LEGACY_SUITE.replace(
      "lucy_eval_schema_version: 1",
      "eval_schema_version: 1\nlucy_eval_schema_version: 1"
    );
    const parsed = parseEvalSuite(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected suite to parse");
    const exported = suiteToYaml(parsed.suite);
    expect(exported).toContain("eval_schema_version: 1");
    expect(exported).toContain("kind: eval_suite");
    expect(exported).not.toContain("lucy_eval_schema_version");
    expect(exported).not.toContain("lucy_eval_suite");
  });

  it("rejects conflicting schema aliases with CONFLICTING_SCHEMA_ALIAS", () => {
    const out = parseEvalSuite(CONFLICTING_SUITE);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors.some((item) => item.code === "CONFLICTING_SCHEMA_ALIAS")).toBe(true);
    }
  });

  it("classifies neutral canonical YAML", () => {
    expect(classifyEvalYaml(NEUTRAL_SUITE)).toBe("canonical");
    expect(classifyEvalYaml(LEGACY_SUITE)).toBe("canonical");
  });

  it("computes the same hash for legacy-shaped raw objects", () => {
    const legacyRaw = {
      lucy_eval_schema_version: 1,
      kind: "lucy_eval_suite",
      suite_id: "kx_financial_v1",
      domain: "kx_financial",
      title: "KX Financial Eval Suite",
      cases: [{ id: "kx-income-001", case_type: "single_turn", question: "q", expected_source: "semantic_layer" }]
    };
    const neutralRaw: Record<string, unknown> = {
      ...legacyRaw,
      eval_schema_version: 1,
      kind: "eval_suite"
    };
    delete neutralRaw.lucy_eval_schema_version;
    expect(computeSuiteHash(legacyRaw as never)).toBe(computeSuiteHash(neutralRaw as never));
  });

  it("offline-batch writes only neutral result fields", async () => {
    const parsed = parseEvalSuite(NEUTRAL_SUITE.replace("eval_schema_version: 1", "eval_schema_version: 2").replace(
      "    expected_source: semantic_layer\n",
      "    expected_source: semantic_layer\n    review_status: active\n    as_of_binding:\n      kind: yesterday\n    executable:\n      required_measures: [revenue]\n      grain: []\n      required_columns: [revenue]\n      required_filters: []\n"
    ));
    if (!parsed.ok) throw new Error(parsed.errors.map((item) => item.message).join("; "));
    const table: SemanticQuerySuccess = {
      ok: true,
      columns: ["revenue"],
      grain: [],
      measures: ["revenue"],
      filters: [],
      rows: [{ revenue: 1 }]
    };
    const executor: QueryExecutor = async () => table;
    const result = await runOfflineBatch({
      suite: parsed.suite,
      asOf: "2026-10-11",
      roleId: "analyst",
      boundRoleIds: ["analyst"],
      executor
    });
    expect(result.eval_result_version).toBe(2);
    expect(result.runner.kind).toBe("offline_batch");
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("lucy_eval_result_version");
    expect(serialized).not.toContain("lucy_offline_batch");
    expect(parseEvalResultImport(serialized).ok).toBe(true);
  });

  it("parseEvalResultImport dual-reads legacy result JSON and normalizes it", () => {
    const legacyResult = {
      lucy_eval_result_version: 2,
      complete: true,
      role_id: "analyst",
      as_of: "2026-10-11",
      suite_id: "kx_financial_v1",
      suite_hash: "sha256:" + "a".repeat(64),
      domain: "kx_financial",
      runner: { kind: "lucy_offline_batch", version: "2", model: "" },
      started_at: "2026-10-11T00:00:00.000Z",
      finished_at: "2026-10-11T00:01:00.000Z",
      results: [{ case_id: "kx-income-001", status: "PASS", outcome: "answered_ok" }]
    };
    const parsed = parseEvalResultImport(JSON.stringify(legacyResult));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected legacy result to parse");
    expect(parsed.result.eval_result_version).toBe(2);
    expect(parsed.result.runner.kind).toBe("offline_batch");
    expect(JSON.stringify(parsed.result)).not.toContain("lucy_eval_result_version");
    expect(JSON.stringify(parsed.result)).not.toContain("lucy_offline_batch");
  });

  it("parseEvalResultImport rejects conflicting result version aliases", () => {
    const conflicting = JSON.stringify({
      eval_result_version: 1,
      lucy_eval_result_version: 2,
      suite_id: "kx_financial_v1",
      suite_hash: "sha256:" + "a".repeat(64),
      domain: "kx_financial",
      runner: { kind: "noop" },
      started_at: "2026-10-11T00:00:00.000Z",
      finished_at: "2026-10-11T00:01:00.000Z",
      results: [{ case_id: "kx-income-001", status: "PASS" }]
    });
    const parsed = parseEvalResultImport(conflicting);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.some((item) => item.code === "CONFLICTING_SCHEMA_ALIAS")).toBe(true);
  });
});

describe("Eval alias conflict API contract (SC-01)", () => {
  let projectRoot: string;
  let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
  let previousDb: string | undefined;

  beforeEach(async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-eval-alias-"));
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    previousDb = process.env.LUCY_EVAL_DB;
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_EVAL_DB = path.join(projectRoot, ".ktx-ui", "eval", "runs.sqlite");
    resetEvalDb();
    await mkdir(path.join(projectRoot, ".ktx-ui", "eval"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  });

  afterEach(async () => {
    resetEvalDb();
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    if (previousDb === undefined) delete process.env.LUCY_EVAL_DB;
    else process.env.LUCY_EVAL_DB = previousDb;
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("returns HTTP 400 CONFLICTING_SCHEMA_ALIAS for conflicting suite aliases", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/eval/suites/import")
      .send({ dryRun: true, filename: "kx_financial.yaml", content: CONFLICTING_SUITE })
      .expect(400);
    expect(res.body.error.code).toBe("CONFLICTING_SCHEMA_ALIAS");
    expect(res.body.error.detail.errors).toContainEqual(
      expect.objectContaining({ code: "CONFLICTING_SCHEMA_ALIAS" })
    );
    await app.close();
  });

  it("returns HTTP 400 CONFLICTING_SCHEMA_ALIAS for conflicting result aliases", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/eval/results/import")
      .send({
        dryRun: true,
        content: JSON.stringify({
          eval_result_version: 1,
          lucy_eval_result_version: 2,
          suite_id: "kx_financial_v1",
          suite_hash: "sha256:" + "a".repeat(64),
          domain: "kx_financial",
          runner: { kind: "noop" },
          started_at: "2026-10-11T00:00:00.000Z",
          finished_at: "2026-10-11T00:01:00.000Z",
          results: [{ case_id: "kx-income-001", status: "PASS" }]
        })
      })
      .expect(400);
    expect(res.body.error.code).toBe("CONFLICTING_SCHEMA_ALIAS");
    await app.close();
  });

  it("dry-run import of legacy YAML proposes neutral single-write YAML", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/eval/suites/import")
      .send({ dryRun: true, filename: "kx_financial.yaml", content: LEGACY_SUITE })
      .expect(200);
    expect(res.body.data.proposedYaml).toContain("eval_schema_version: 1");
    expect(res.body.data.proposedYaml).toContain("kind: eval_suite");
    expect(res.body.data.proposedYaml).not.toContain("lucy_eval_schema_version");
    expect(res.body.data.proposedYaml).not.toContain("lucy_eval_suite");
    await app.close();
  });
});

describe("scripts/eval/lucy-eval-runner.mjs dual-read single-write (SC-01)", () => {
  function runNode(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile("node", args, { cwd }, (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, { stdout: stdout.toString(), stderr: stderr.toString() }));
          return;
        }
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
      });
    });
  }

  it("accepts neutral and legacy suites and writes neutral result version", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-eval-alias-runner-"));
    try {
      for (const [name, yaml] of [
        ["neutral", NEUTRAL_SUITE],
        ["legacy", LEGACY_SUITE]
      ] as const) {
        const suitePath = path.join(dir, `${name}.yaml`);
        const resultPath = path.join(dir, `${name}-result.json`);
        await writeFile(suitePath, yaml, "utf8");
        await runNode(["scripts/eval/lucy-eval-runner.mjs", "--suite", suitePath, "--output", resultPath], path.resolve(".."));
        const resultText = await readFile(resultPath, "utf8");
        expect(resultText).toContain('"eval_result_version": 1');
        expect(resultText).not.toContain("lucy_eval_result_version");
        expect(parseEvalResultImport(resultText).ok).toBe(true);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("exits non-zero with CONFLICTING_SCHEMA_ALIAS on conflicting aliases", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-eval-alias-runner-conflict-"));
    try {
      const suitePath = path.join(dir, "conflict.yaml");
      const resultPath = path.join(dir, "result.json");
      await writeFile(suitePath, CONFLICTING_SUITE, "utf8");
      await expect(
        runNode(["scripts/eval/lucy-eval-runner.mjs", "--suite", suitePath, "--output", resultPath], path.resolve(".."))
      ).rejects.toMatchObject({
        stderr: expect.stringContaining("CONFLICTING_SCHEMA_ALIAS")
      });
      await expect(readFile(resultPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
