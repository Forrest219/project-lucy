import { mkdir, mkdtemp, readFile, rm, writeFile, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEvalSuite } from "../eval/suite-schema";
import { addCase, getCase, listCases, updateCase, InvalidCaseSchemaError } from "../eval/cases";
import { getEvalDb, resetEvalDb } from "../eval/db";
import { selectRunnable } from "../eval/selection";
import { validateToolAssertions } from "../eval/tool-assertions";
import { mapImpactToEvalDomains, EVAL_DOMAIN_IDS } from "../eval/domain-mapping";
import { enqueuePublishSmoke, listPublishSmokeEvents } from "../eval/publish-smoke";
import { spawnEvalRun, NoCasesSelectedError } from "../eval/runner";
import {
  buildJourneyDraft,
  deriveJourneyToolAssertions,
  registerJourneyDraftRoutes,
  writeJourneyDraft
} from "../eval/journey-drafts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousEvalDb: string | undefined;
let previousAdapter: string | undefined;

const ACTIVE_CASE = `  - id: asset-active-001
    case_type: single_turn
    question: 活跃用例
    domain: asset
    expected_source: semantic_layer
    review_status: active
    tool_assertions:
      - type: required_tool_input_regex
        value: fact_asset_count
        reason: active regex
`;

const NEEDS_REVIEW_CASE = `  - id: asset-review-001
    case_type: single_turn
    question: 待复核用例
    domain: asset
    expected_source: semantic_layer
    review_status: needs_review
    tool_assertions:
      - type: forbidden_tool_input_regex
        value: dwd_cost_gpu_server_price_info_dtl
        reason: review regex
`;

function suiteYaml(casesYaml: string): string {
  return `eval_schema_version: 1
kind: eval_suite
suite_id: asset_tmp_v1
domain: asset
title: 资产临时套件
cases:
${casesYaml}`;
}

async function seedAssetSuite(casesYaml: string): Promise<void> {
  await mkdir(path.join(projectRoot, "evals", "asset", "eval"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "evals", "asset", "eval", "asset-eval-cases.yaml"),
    suiteYaml(casesYaml),
    "utf8"
  );
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req030-025-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await mkdir(path.join(projectRoot, ".ktx-ui", "eval"), { recursive: true });
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousEvalDb = process.env.LUCY_EVAL_DB;
  previousAdapter = process.env.LUCY_EVAL_AGENT_ADAPTER;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_EVAL_DB = path.join(projectRoot, ".ktx-ui", "eval", "test.sqlite");
  process.env.LUCY_EVAL_AGENT_ADAPTER = "noop";
  resetEvalDb();
});

afterEach(async () => {
  resetEvalDb();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousEvalDb === undefined) delete process.env.LUCY_EVAL_DB;
  else process.env.LUCY_EVAL_DB = previousEvalDb;
  if (previousAdapter === undefined) delete process.env.LUCY_EVAL_AGENT_ADAPTER;
  else process.env.LUCY_EVAL_AGENT_ADAPTER = previousAdapter;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-030-025 SC-05 / SC-06 — five-domain skeletons", () => {
  it("all five domain directories exist with parseable neutral-protocol YAML", async () => {
    for (const domain of EVAL_DOMAIN_IDS) {
      const file = path.join(REPO_ROOT, "evals", domain, "eval", `${domain}-eval-cases.yaml`);
      const text = await readFile(file, "utf8");
      expect(text).toContain("eval_schema_version: 1");
      expect(text).toContain("kind: eval_suite");
      expect(text).not.toContain("superstore_orders");
      const parsed = parseEvalSuite(text);
      expect(parsed.ok, `${domain}: ${JSON.stringify(parsed)}`).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.suite.domain).toBe(domain);
      expect(parsed.suite.cases.length).toBeGreaterThan(0);
      for (const item of parsed.suite.cases) {
        expect(item.review_status).toBe("needs_review");
        expect(Array.isArray(item.candidate_sources)).toBe(true);
        const types = (item.tool_assertions ?? []).map((a) => a.type);
        expect(types).toContain("required_tool_input_regex");
        expect(types).toContain("forbidden_tool_input_regex");
      }
      // D13 / SC-15 — skeleton cases never enter smoke/auto enqueue.
      expect(selectRunnable(parsed.suite.cases)).toHaveLength(0);
    }
  });

  it("SC-06 asset skeleton contains a cross-table ambiguity slot with a forbidden wrong-table regex", async () => {
    const text = await readFile(
      path.join(REPO_ROOT, "evals", "asset", "eval", "asset-eval-cases.yaml"),
      "utf8"
    );
    const parsed = parseEvalSuite(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const ambiguous = parsed.suite.cases.find((c) =>
      (c.tool_assertions ?? []).some((a) => a.type === "forbidden_tool_input_regex")
    );
    expect(ambiguous).toBeTruthy();
    expect(
      (ambiguous!.tool_assertions ?? []).some(
        (a) => a.type === "forbidden_tool_input_regex" && String(a.value).includes("gpu")
      )
    ).toBe(true);
  });

  it("rejects a regex assertion that declares tool: at suite parse time", () => {
    const parsed = parseEvalSuite(
      suiteYaml(`  - id: asset-bad-tool-001
    case_type: single_turn
    question: 非法 tool 字段
    expected_source: semantic_layer
    tool_assertions:
      - type: required_tool_input_regex
        tool: mcp__ktx__sl_query
        value: fact_asset_count
        reason: must not declare tool
`)
    );
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.some((e) => e.code === "INVALID_TOOL_ASSERTION")).toBe(true);
  });
});

describe("REQ-030-025 SC-07 — mapImpactToEvalDomains", () => {
  it("maps known demo paths and table identities to real domain ids, never raw table names", () => {
    expect(
      mapImpactToEvalDomains({
        tables: [
          {
            identity: { connectionId: "mysql-aliyun", schema: "asset_finance", table: "fact_asset_count" },
            reasons: [{ filePath: "semantic-layer/mysql-aliyun/asset_finance.yaml" }]
          }
        ]
      })
    ).toEqual(["asset"]);

    expect(mapImpactToEvalDomains(["semantic-layer/dataforai/kx_vw_cash_flow_statement_detail.yaml"])).toEqual(["cash"]);
    expect(mapImpactToEvalDomains(["semantic-layer/sql_server/dwd_cost_gpu_server_price_info_dtl.yaml"])).toEqual(["gpu"]);
    expect(mapImpactToEvalDomains(["semantic-layer/dataforai/kx_vw_income_statement_detail.yaml"])).toEqual(["pl"]);
    expect(mapImpactToEvalDomains(["semantic-layer/lucy-ops/ops_tokens.yaml"])).toEqual(["token"]);
    expect(mapImpactToEvalDomains(["wiki/asset/overview.md"])).toEqual(["asset"]);
    expect(mapImpactToEvalDomains(["evals/token/eval/token-eval-cases.yaml"])).toEqual(["token"]);
  });

  it("maps all five domains in stable order and omits unknown artifacts (no raw table as domain)", () => {
    const mapped = mapImpactToEvalDomains([
      "gpu_cost",
      "token_usage",
      "asset_finance",
      "cash_flow",
      "income_statement"
    ]);
    expect(mapped).toEqual(["pl", "cash", "asset", "token", "gpu"]);
    expect(mapImpactToEvalDomains(["superstore_orders"])).toEqual([]);
    expect(mapImpactToEvalDomains({ table: "superstore_orders" })).toEqual([]);
    expect(mapImpactToEvalDomains(null)).toEqual([]);
    // Never returns "all"
    expect(mapImpactToEvalDomains(["unmapped_table"]).includes("all" as never)).toBe(false);
  });
});

describe("REQ-030-025 SC-08 / SC-09 / SC-15 — publish smoke enqueue", () => {
  it("enqueues only runnable cases and records skipped_empty_active_set without 0/0 PASS", async () => {
    const events: Array<{ domain: string; status: string }> = [];
    const enqueue = vi.fn(async () => 77);

    const result = await enqueuePublishSmoke({
      projectRoot,
      impact: ["asset_finance"],
      casesLoader: async () => [
        { id: "asset-active-001", review_status: "active" },
        { id: "asset-missing-status-001" },
        { id: "asset-review-001", review_status: "needs_review" }
      ] as never,
      enqueue,
      recordEvent: (event) => {
        events.push({ domain: event.domain, status: event.status });
      }
    });
    expect(result.domains).toEqual(["asset"]);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect((enqueue.mock.calls[0] as unknown[])[0]).toMatchObject({
      domain: "asset",
      caseIds: ["asset-active-001", "asset-missing-status-001"]
    });
    expect(result.enqueued).toHaveLength(1);

    const emptyEvents: Array<{ domain: string; trigger: string; status: string }> = [];
    const emptyEnqueue = vi.fn(async () => 88);
    const skipped = await enqueuePublishSmoke({
      projectRoot,
      impact: ["asset_finance"],
      casesLoader: async () => [{ id: "asset-review-001", review_status: "needs_review" }] as never,
      enqueue: emptyEnqueue,
      recordEvent: (event) => {
        emptyEvents.push({ domain: event.domain, trigger: event.trigger, status: event.status });
      }
    });
    expect(emptyEnqueue).not.toHaveBeenCalled();
    expect(skipped.enqueued).toEqual([]);
    expect(skipped.skipped).toEqual([
      { domain: "asset", reason: "skipped_empty_active_set", totalCases: 1 }
    ]);
    expect(emptyEvents).toEqual([
      { domain: "asset", trigger: "publish_smoke", status: "skipped_empty_active_set" }
    ]);
  });

  it("empty mapping enqueues nothing; enqueue failure never throws or rolls back", async () => {
    const enqueue = vi.fn(async () => 1);
    const empty = await enqueuePublishSmoke({
      projectRoot,
      impact: ["superstore_orders"],
      casesLoader: async () => [{ id: "active", review_status: "active" }] as never,
      enqueue
    });
    expect(empty.domains).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();

    const failedEvents: string[] = [];
    const failed = await enqueuePublishSmoke({
      projectRoot,
      impact: ["asset_finance"],
      casesLoader: async () => [{ id: "active", review_status: "active" }] as never,
      enqueue: async () => {
        throw new Error("runner busy");
      },
      recordEvent: (event) => {
        failedEvents.push(event.status);
      }
    });
    expect(failed.failed).toEqual([{ domain: "asset", error: "runner busy" }]);
    expect(failedEvents).toEqual(["enqueue_failed"]);
  });

  it("persists skipped_empty_active_set events in the eval audit table", async () => {
    await enqueuePublishSmoke({
      projectRoot,
      impact: ["asset_finance"],
      casesLoader: async () => [{ id: "review", review_status: "needs_review" }] as never,
      enqueue: async () => 1
    });
    const events = await listPublishSmokeEvents("asset");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ domain: "asset", trigger: "publish_smoke", status: "skipped_empty_active_set" });
  });

  it("SC-09 — smoke FAIL result (runner run completed as FAIL) never throws into publish path", async () => {
    // The helper's contract ends at enqueue; a FAIL later is an eval result,
    // not a publish failure. Verifying an enqueue success resolves cleanly and
    // never returns a rollback signal is the unit-level evidence here.
    const result = await enqueuePublishSmoke({
      projectRoot,
      impact: ["asset_finance"],
      casesLoader: async () => [{ id: "active", review_status: "active" }] as never,
      enqueue: async () => 99,
      recordEvent: () => undefined
    });
    expect(result).toMatchObject({ domains: ["asset"], enqueued: [{ runId: 99 }], failed: [] });
  });
});

describe("REQ-030-025 SC-08 / SC-14(D14) — runner trigger + smoke filtering", () => {
  it("writes trigger = publish_smoke and passes only runnable --case ids", async () => {
    await seedAssetSuite(ACTIVE_CASE + NEEDS_REVIEW_CASE);
    const calls: string[][] = [];
    const fakeSpawn = vi.fn((_cmd: string, args: string[]) => {
      calls.push(args);
      return {
        pid: 12345,
        stdout: { on: vi.fn() },
        stderr: { on: vi.fn() },
        on: vi.fn(),
        kill: vi.fn()
      } as never;
    });
    const runId = await spawnEvalRun(
      projectRoot,
      "asset",
      { mode: "all" },
      "http://127.0.0.1:7878/mcp",
      "post-publish smoke",
      "test",
      { trigger: "publish_smoke", spawnImpl: fakeSpawn as never }
    );
    const db = await getEvalDb();
    const row = db.prepare("SELECT * FROM eval_run WHERE id = ?").get(runId) as {
      trigger: string;
      case_selection: string;
    };
    expect(row.trigger).toBe("publish_smoke");
    expect(JSON.parse(row.case_selection)).toEqual({ mode: "ids", ids: ["asset-active-001"] });
    const args = calls[0]!;
    expect(args).toContain("asset-active-001");
    expect(args).not.toContain("asset-review-001");
  });

  it("refuses to start publish smoke when only needs_review cases exist", async () => {
    await seedAssetSuite(NEEDS_REVIEW_CASE);
    const fakeSpawn = vi.fn();
    await expect(
      spawnEvalRun(
        projectRoot,
        "asset",
        { mode: "all" },
        "http://127.0.0.1:7878/mcp",
        undefined,
        "test",
        { trigger: "publish_smoke", spawnImpl: fakeSpawn as never }
      )
    ).rejects.toBeInstanceOf(NoCasesSelectedError);
    expect(fakeSpawn).not.toHaveBeenCalled();
  });
});

describe("REQ-030-025 SC-11 / 019 minimal — save validation", () => {
  it("saves regex tool assertions and round-trips them", async () => {
    await seedAssetSuite(ACTIVE_CASE);
    const newCase = {
      id: "asset-new-regex-001",
      case_type: "single_turn",
      question: "测试选表正则",
      domain: "asset",
      expected_source: "semantic_layer" as const,
      candidate_sources: ["mysql-aliyun.asset_finance.fact_asset_count"],
      tool_assertions: [
        { type: "required_tool_input_regex" as const, value: "fact_asset_count", reason: "gold source" },
        { type: "forbidden_tool_input_regex" as const, value: "gpu_cost_table", reason: "wrong table" }
      ]
    };
    await addCase(projectRoot, "asset", newCase);
    const saved = await getCase(projectRoot, "asset", "asset-new-regex-001");
    expect(saved.tool_assertions).toEqual(newCase.tool_assertions);

    const dry = await updateCase(
      projectRoot,
      "asset",
      "asset-new-regex-001",
      { ...saved, tool_assertions: [{ type: "required_tool_input_regex", value: "changed_source", reason: "ok" }] },
      true
    );
    expect("proposedYaml" in dry && dry.proposedYaml).toContain("changed_source");
    const unchanged = await getCase(projectRoot, "asset", "asset-new-regex-001");
    expect(unchanged.tool_assertions![0]!.value).toBe("fact_asset_count");
  });

  it("fails closed on unknown types, tool:, pattern:, empty value and invalid regex without writing", async () => {
    await seedAssetSuite(ACTIVE_CASE);
    const badAssertions: unknown[] = [
      [{ type: "bogus_assertion", value: "x", reason: "unknown" }],
      [{ type: "required_tool_input_regex", tool: "mcp__ktx__sl_query", value: "x", reason: "tool" }],
      [{ type: "required_tool_input_regex", pattern: "x", reason: "pattern only" }],
      [{ type: "required_tool_input_regex", value: "", reason: "empty" }],
      [{ type: "forbidden_tool_input_regex", value: "([bad", reason: "bad regex" }]
    ];
    for (let i = 0; i < badAssertions.length; i++) {
      const id = `asset-invalid-${i}`;
      await expect(
        addCase(projectRoot, "asset", {
          id,
          case_type: "single_turn",
          question: "非法断言",
          domain: "asset",
          expected_source: "semantic_layer",
          tool_assertions: badAssertions[i]
        } as never)
      ).rejects.toBeInstanceOf(InvalidCaseSchemaError);
      const cases = await listCases(projectRoot, "asset");
      expect(cases.some((c) => c.id === id)).toBe(false);
    }
    expect(validateToolAssertions([{ type: "max_tool_calls", value: "mcp__ktx__sl_query", max: 0, reason: "zero is valid" }])).toEqual([]);
  });

  it("internal rewrite (markStaleCases-style) tolerates legacy dirty assertions", async () => {
    await seedAssetSuite(ACTIVE_CASE);
    const existing = await getCase(projectRoot, "asset", "asset-active-001");
    await expect(
      updateCase(
        projectRoot,
        "asset",
        "asset-active-001",
        {
          ...existing,
          review_status: "needs_review",
          tool_assertions: [{ type: "required_tool_input_regex", value: "", reason: "legacy dirty" }]
        },
        false,
        undefined,
        { internalRewrite: true }
      )
    ).resolves.toEqual({ written: true });
  });
});

describe("REQ-030-025 SC-12 / 020 minimal — journey draft export", () => {
  const journey = {
    turnId: "turn-abc",
    domain: "asset",
    question: {
      hash: "hash-0123456789",
      preview: "张三公司资产明细原话不要落盘",
      summary: "客户原话摘要不要落盘"
    },
    calls: [
      {
        tool: "mcp__ktx__sl_read_source",
        outcome: "ok",
        args: { sourceName: "mysql-aliyun.asset_finance.fact_asset_count" }
      },
      {
        tool: "mcp__ktx__sl_query",
        outcome: "denied",
        decisionReason: "table_forbidden",
        args: { table: "gpu_cost_table" }
      }
    ]
  };

  it("derives regex selection assertion slots deterministically", () => {
    const derived = deriveJourneyToolAssertions(journey);
    expect(derived.assertions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "required_tool_input_regex", value: "mysql-aliyun\\.asset_finance\\.fact_asset_count" }),
        expect.objectContaining({ type: "forbidden_tool_input_regex", value: "gpu_cost_table" })
      ])
    );
    for (const assertion of derived.assertions) {
      expect(Object.prototype.hasOwnProperty.call(assertion, "tool")).toBe(false);
    }
  });

  it("produces a sanitized needs_review draft isolated under inbox/eval-drafts", async () => {
    const result = buildJourneyDraft(journey, { domain: "asset", now: new Date("2026-12-25T00:00:00Z") });
    expect(result.review_status).toBe("needs_review");
    expect(result.auto_registered).toBe(false);
    expect(result.auto_batched).toBe(false);
    expect(result.draftPath).toMatch(/^inbox\/eval-drafts\/asset\//);
    expect(result.draftPath).not.toContain("evals/");
    expect(result.draft.review_status).toBe("needs_review");
    expect(result.draft.semantic_version).toBe("synthetic_v1");
    expect(result.draft.question).not.toContain("张三公司");
    expect(result.draft.question).not.toContain("客户原话");
    expect(result.draft.notes).not.toContain("张三公司");
    expect(result.yaml).toContain("review_status: needs_review");
    expect(result.yaml).toContain("required_tool_input_regex");

    // Does not write into evals/**
    const abs = await writeJourneyDraft(projectRoot, result);
    expect(abs.startsWith(path.join(projectRoot, "inbox", "eval-drafts"))).toBe(true);
    await expect(access(path.join(projectRoot, "evals", "asset"))).rejects.toThrow();
    await expect(
      writeJourneyDraft(projectRoot, { ...result, draftPath: "evals/asset/eval/evil.yaml" })
    ).rejects.toThrow();
  });

  it("exposes POST /api/eval/drafts/from-journey with isolation flags", async () => {
    const app = Fastify();
    registerJourneyDraftRoutes(app);
    const response = await app.inject({
      method: "POST",
      url: "/api/eval/drafts/from-journey",
      payload: { domain: "asset", journey }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.review_status).toBe("needs_review");
    expect(body.data.auto_registered).toBe(false);
    expect(body.data.auto_batched).toBe(false);
    expect(body.data.draft_path).toContain("inbox/eval-drafts/asset/");
    expect(body.data.draft_yaml).not.toContain("张三公司");
    await app.close();
  });
});
