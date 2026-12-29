import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assembleStarterQuestions,
  hasStarterPromptAccess,
  isReservedStarterPromptName,
  MAX_STARTER_PROMPT_CHARS,
  MAX_STARTER_QUESTIONS,
  MAX_STARTER_SECTION_CHARS,
  MAX_STARTER_SOURCE_METADATA_READS,
  parseCatalogExampleRefs,
  renderStarterInstructionsSection,
  renderStarterPromptText,
  starterQuestionsRequestAllowed,
  STARTER_PROMPT_NAME
} from "../proxy/starter-questions.js";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

const DATA_TOKEN = "req0290-data-token";
const SKILLS_ONLY_TOKEN = "req0290-skills-only-token";
const NOSCOPE_TOKEN = "req0290-noscope-token";
const INTERNAL_TOKEN = "req0290-internal-token";
const HIDDEN_SOURCE = "secret_hr_salaries";

const ACCESS_YAML = `roles:
  data_role:
    permission_model_version: 2
    description: data role with catalog and skills
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders, kx_sensitive_orders]
          row_access: all
      tools:
        - lucy_catalog
        - kx_catalog
        - lucy_query
        - lucy_read_source
        - lucy_skill_search
        - lucy_skill_read
  skills_only_role:
    description: skills only, no data tools
    allow:
      tools:
        - lucy_skill_search
        - lucy_skill_read
  noscope_role:
    description: context tools only, no accessible skills
    allow:
      tools:
        - lucy_skill_search
        - lucy_skill_read
users:
  - id: req0290_data_agent
    name: REQ0290 Data Agent
    enabled: true
    role: data_role
    tokens:
      - hash: "${tokenHash(DATA_TOKEN)}"
        label: data-token
        created: 2026-12-18
  - id: req0290_skills_agent
    name: REQ0290 Skills Agent
    enabled: true
    role: skills_only_role
    tokens:
      - hash: "${tokenHash(SKILLS_ONLY_TOKEN)}"
        label: skills-only-token
        created: 2026-12-18
  - id: req0290_noscope_agent
    name: REQ0290 NoScope Agent
    enabled: true
    role: noscope_role
    tokens:
      - hash: "${tokenHash(NOSCOPE_TOKEN)}"
        label: noscope-token
        created: 2026-12-18
defaults:
  sensitive_table_prefixes:
    - dataforai.kx_
`;

const KTX_YAML = `connections:
  mysql-aliyun:
    type: mysql
    database: dataforai
    enabled_tables:
      - dataforai.superstore_orders
      - dataforai.kx_sensitive_orders
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: order_id
        type: string
      - name: order_date
        type: time
      - name: order_year
        type: time
        descriptions:
          db: 订单年份
  kx_sensitive_orders:
    table: dataforai.kx_sensitive_orders
    columns:
      - name: order_id
        type: string
`;

const OVERLAY_YAML = `name: superstore_orders
table: dataforai.superstore_orders
grain:
  - order_id
columns:
  - name: order_year
    type: time
    role: time
    expr: YEAR(order_date)
    descriptions:
      db: 订单年份
measures:
  - name: total_sales
    expr: sum(sales)
    description: 销售总额。
  - name: total_profit
    expr: sum(profit)
    description: 利润总额。
`;

const SENSITIVE_OVERLAY_YAML = `name: kx_sensitive_orders
table: dataforai.kx_sensitive_orders
grain:
  - order_id
measures:
  - name: secret_salary
    expr: sum(salary)
    description: 敏感薪资总额。
`;

const ENV_KEYS = ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_PROXY_UPSTREAM_PORT", "KTX_INTERNAL_TOKEN", "LUCY_DEPLOYMENT_MODE"];

describe("REQ-0290 Wave A starter questions (unit)", () => {
  it("assembles in basis priority order, dedupes, and caps at 5", () => {
    const result = assembleStarterQuestions({
      sources: [
        {
          connectionId: "c",
          sourceName: "src_b",
          metadata: {
            measures: [
              { name: "m1", label: "销售额" },
              { name: "m2", label: "利润" }
            ],
            dimensions: [{ name: "d1", label: "地区", role: "time" }],
            grain: ["id"]
          }
        },
        {
          connectionId: "c",
          sourceName: "src_a",
          metadata: {
            measures: [{ name: "m1", label: "订单数" }],
            dimensions: [{ name: "d1", label: "日期", role: "time" }],
            grain: []
          }
        },
        {
          connectionId: "c",
          sourceName: "src_c",
          catalogExample: { measure: "m1", dimension: "d1" },
          metadata: {
            measures: [{ name: "m1", label: "销售额" }],
            dimensions: [{ name: "d1", label: "地区", role: "time" }],
            grain: []
          }
        }
      ],
      metrics: [{ id: "x.gmv", displayName: "GMV", exampleQuestion: "本期 GMV 是多少？" }],
      skills: [{ name: "sop", title: "利润分析规程" }]
    });
    expect(result.reason).toBe("ok");
    expect(result.starterQuestions.length).toBe(MAX_STARTER_QUESTIONS);
    expect(result.starterQuestions[0]!.basis).toBe("source_example");
    expect(result.starterQuestions[0]!.scopeRef).toEqual({ connection: "c", source: "src_c" });
    expect(result.starterQuestions.some((q) => q.basis === "source_example")).toBe(true);
    // No prompt is tool JSON / legacy tool instruction.
    for (const item of result.starterQuestions) {
      expect(item.prompt).not.toMatch(/lucy_[a-z_]+/);
      expect(item.prompt).not.toMatch(/[{}]/);
      expect(Array.from(item.prompt).length).toBeLessThanOrEqual(MAX_STARTER_PROMPT_CHARS);
    }
    // Deterministic
    const again = assembleStarterQuestions({
      sources: [
        {
          connectionId: "c",
          sourceName: "src_c",
          catalogExample: { measure: "m1", dimension: "d1" },
          metadata: { measures: [{ name: "m1", label: "销售额" }], dimensions: [{ name: "d1", label: "地区", role: "time" }], grain: [] }
        },
        {
          connectionId: "c",
          sourceName: "src_b",
          metadata: { measures: [{ name: "m1", label: "销售额" }, { name: "m2", label: "利润" }], dimensions: [{ name: "d1", label: "地区", role: "time" }], grain: ["id"] }
        },
        {
          connectionId: "c",
          sourceName: "src_a",
          metadata: { measures: [{ name: "m1", label: "订单数" }], dimensions: [{ name: "d1", label: "日期", role: "time" }], grain: [] }
        }
      ],
      metrics: [{ id: "x.gmv", displayName: "GMV", exampleQuestion: "本期 GMV 是多少？" }],
      skills: [{ name: "sop", title: "利润分析规程" }]
    });
    expect(again).toEqual(result);
  });

  it("reports no_visible_scope and no_composable_material without inventing examples", () => {
    expect(assembleStarterQuestions({ sources: [], metrics: [], skills: [] })).toEqual({
      starterQuestions: [],
      reason: "no_visible_scope"
    });
    expect(assembleStarterQuestions({
      sources: [{ connectionId: "c", sourceName: "empty_src", metadata: { measures: [], dimensions: [], grain: [] } }]
    })).toEqual({
      starterQuestions: [],
      reason: "no_composable_material"
    });
  });

  it("supports skill-only visible scope and metric/catalog prompts", () => {
    const result = assembleStarterQuestions({
      sources: [],
      skills: [{ name: "profit-sop", title: "利润分析规程" }]
    });
    expect(result.reason).toBe("ok");
    expect(result.starterQuestions[0]!.basis).toBe("skill");
    expect(result.starterQuestions[0]!.prompt).toContain("利润分析规程");

    const metricResult = assembleStarterQuestions({
      sources: [],
      metrics: [{ id: "e.gmv", displayName: "GMV", exampleQuestion: "本期 GMV 是多少？" }]
    });
    expect(metricResult.starterQuestions[0]!.basis).toBe("metric");
  });

  it("emits structured source_example without parsing catalog example prose", () => {
    const result = assembleStarterQuestions({
      sources: [{
        connectionId: "c",
        sourceName: "superstore_orders",
        catalogExample: {},
        metadata: {
          measures: [{ name: "total_sales", label: "销售总额" }],
          dimensions: [{ name: "order_year", label: "订单年份", role: "time" }],
          grain: []
        }
      }]
    });
    expect(result.starterQuestions[0]!.basis).toBe("source_example");
    expect(result.starterQuestions[0]!.prompt).toContain("销售总额");
    expect(result.starterQuestions[0]!.prompt).toContain("订单年份");
  });

  it("consumes catalog example prose (query shape and guide shape) for source refs", () => {
    const refs = parseCatalogExampleRefs([
      'For questions about superstore_orders, call lucy_query with exactly this shape: {"connectionId":"mysql-aliyun","measures":["superstore_orders.total_sales"],"dimensions":[{"field":"superstore_orders.order_year"}],"limit":20}.',
      'Call lucy_read_source with {"connectionId":"mysql-aliyun","sourceName":"orders"} before choosing fields.'
    ]);
    expect(refs).toEqual([
      { sourceName: "superstore_orders", connectionId: "mysql-aliyun", measure: "total_sales", dimension: "order_year" },
      { sourceName: "orders", connectionId: "mysql-aliyun" }
    ]);
  });

  it("rejects tool-JSON / legacy tool instructions as prompts", () => {
    const result = assembleStarterQuestions({
      sources: [{
        connectionId: "c",
        sourceName: "lucy_secret_src",
        metadata: {
          measures: [{ name: "m", label: "销售额" }],
          dimensions: [],
          grain: []
        }
      }]
    });
    expect(result.starterQuestions.every((q) => !/lucy_/.test(q.prompt))).toBe(true);
  });

  it("renders bounded instructions section and prompt text without legacy tool names", () => {
    const longPrompt = "看".repeat(MAX_STARTER_PROMPT_CHARS);
    const section = renderStarterInstructionsSection({
      reason: "ok",
      starterQuestions: Array.from({ length: 5 }, (_, i) => ({ prompt: `${i}-${longPrompt}`, basis: "measure_template" as const }))
    });
    const joined = section.join("\n");
    expect(joined).toContain("首问示例");
    expect(Array.from(joined).length).toBeLessThanOrEqual(MAX_STARTER_SECTION_CHARS);
    expect(joined).not.toMatch(/lucy_[a-z_]+/);

    const noScope = renderStarterInstructionsSection({ starterQuestions: [], reason: "no_visible_scope" });
    expect(noScope.join("\n")).toContain("申请授权");
    expect(renderStarterPromptText({ starterQuestions: [], reason: "no_visible_scope" })).toContain("申请授权");
  });

  it("uses a single reserved prompt name and catalog scope rules", () => {
    expect(STARTER_PROMPT_NAME).toBe("data_starter_questions");
    expect(isReservedStarterPromptName(STARTER_PROMPT_NAME)).toBe(true);
    expect(isReservedStarterPromptName("lucy_starter_questions")).toBe(false);
    expect(isReservedStarterPromptName("profit-sop")).toBe(false);
    expect(hasStarterPromptAccess(new Set(["lucy_catalog"]))).toBe(true);
    expect(hasStarterPromptAccess(new Set(["data_catalog_list"]))).toBe(true);
    expect(hasStarterPromptAccess(new Set(["data_query_run"]))).toBe(true);
    expect(hasStarterPromptAccess(new Set(["data_schema_get"]))).toBe(true);
    expect(hasStarterPromptAccess(new Set(["gov_semantic_validate"]))).toBe(true);
    expect(hasStarterPromptAccess(new Set(["lucy_metric_search"]))).toBe(false);
    expect(hasStarterPromptAccess(new Set(["lucy_metric_read"]))).toBe(false);
    expect(hasStarterPromptAccess(new Set(["lucy_skill_search"]))).toBe(false);
    expect(starterQuestionsRequestAllowed({})).toBe(true);
    expect(starterQuestionsRequestAllowed({ scope: "sources" })).toBe(true);
    expect(starterQuestionsRequestAllowed({ scope: "connections" })).toBe(false);
    expect(starterQuestionsRequestAllowed({ cursor: "abc" })).toBe(false);
  });
});

describe("REQ-0290 Wave A starter questions (proxy integration)", () => {
  let projectRoot: string;
  const saved: Record<string, string | undefined> = {};
  let upstream: ReturnType<typeof createServer>;
  let proxy: ReturnType<typeof createServer>;
  let proxyPort: number;
  let starterRuntime: typeof import("../proxy/starter-questions.js");
  let mcpRuntime: typeof import("../proxy/mcp-proxy.js");

  beforeEach(async () => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0290-"));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;

    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
    await mkdir(path.join(projectRoot, "skills", "domains", "superstore"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML);
    await writeFile(
      path.join(projectRoot, "webui", "config", "data-qa-instructions.md"),
      "# Base Data QA Instructions\nFallback instructions"
    );
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML);
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"), OVERLAY_YAML);
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "kx_sensitive_orders.yaml"), SENSITIVE_OVERLAY_YAML);
    // Hidden/unauthorized source exists on disk; must never appear in starter output.
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", `${HIDDEN_SOURCE}.yaml`),
      `name: ${HIDDEN_SOURCE}\ntable: dataforai.${HIDDEN_SOURCE}\nmeasures:\n  - name: salary\n    description: 薪资\n`
    );
    await writeFile(
      path.join(projectRoot, "skills", "domains", "superstore", "profit-sop.skill.md"),
      `---\nname: profit-sop\ntitle: 利润分析规程\ndomain: superstore\nstatus: published\nroles_allowed: ["data_role", "skills_only_role"]\ndescription: 利润分解规则\n---\n# Profit SOP\nStep 1\n`
    );
    // Reserved-name skill must never shadow/duplicate the fixed starter prompt.
    await writeFile(
      path.join(projectRoot, "skills", "domains", "superstore", "reserved-conflict.skill.md"),
      `---\nname: ${STARTER_PROMPT_NAME}\ntitle: Reserved Conflict Skill\ndomain: superstore\nstatus: published\nroles_allowed: ["data_role", "skills_only_role"]\ndescription: conflict skill\n---\nRESERVED_SKILL_CANARY\n`
    );
    // Hidden/unauthorized skill must never reach any channel.
    await writeFile(
      path.join(projectRoot, "skills", "domains", "superstore", "hidden-role-sop.skill.md"),
      `---\nname: hidden-role-sop\ntitle: HIDDEN_ROLE_SOP_CANARY\ndomain: superstore\nstatus: published\nroles_allowed: ["other_role"]\ndescription: hidden skill\n---\n# Hidden\n`
    );

    upstream = createServer(async (req, res) => {
      const body = JSON.parse((await readRequestBody(req)) || "{}") as { id?: string | number; method?: string };
      res.writeHead(200, { "content-type": "application/json" });
      if (body.method === "initialize") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "mock", version: "1" }, instructions: "upstream" } }));
        return;
      }
      if (body.method === "tools/list") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [] } }));
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    vi.resetModules();
    starterRuntime = await import("../proxy/starter-questions.js");
    const { resetFieldExposureRuntimeForTests } = await import("../proxy/field-exposure.js");
    resetFieldExposureRuntimeForTests();
    mcpRuntime = await import("../proxy/mcp-proxy.js");
    proxy = mcpRuntime.buildProxy().server;
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", () => resolve()));
    proxyPort = (proxy.address() as AddressInfo).port;
  });

  afterEach(async () => {
    if (mcpRuntime) {
      delete mcpRuntime.instructionsDecisionTestHooks.deadlineMs;
    }
    if (starterRuntime) {
      delete starterRuntime.starterQuestionsTestHooks.instructionsBudgetMs;
      delete starterRuntime.starterQuestionsTestHooks.catalogBudgetMs;
      delete starterRuntime.starterQuestionsTestHooks.promptBudgetMs;
      delete starterRuntime.starterQuestionsTestHooks.beforeBuild;
      delete starterRuntime.starterQuestionsTestHooks.beforeReadMetadata;
      delete starterRuntime.starterQuestionsTestHooks.failMetricHealth;
    }
    const { resetFieldExposureRuntimeForTests } = await import("../proxy/field-exposure.js");
    resetFieldExposureRuntimeForTests();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: `id-${method}`, method, params })
    });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as Record<string, any> };
  }

  const call = (token: string, name: string, args: Record<string, unknown>) =>
    rpc(token, "tools/call", { name, arguments: args });

  it("delivers starter section in initialize instructions with bounded length", async () => {
    const res = await rpc(DATA_TOKEN, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "t", version: "1" }
    });
    const instructions = String(res.json.result?.instructions ?? "");
    expect(instructions).toContain("## 首问示例");
    expect(instructions).toContain("superstore_orders");
    const section = instructions.slice(instructions.indexOf("## 首问示例"));
    expect(section).toContain("销售总额");
    expect(Array.from(section).length).toBeLessThanOrEqual(MAX_STARTER_SECTION_CHARS);
    expect(section).not.toMatch(/lucy_[a-z_]+/);
    expect(instructions).not.toContain(HIDDEN_SOURCE);
    expect(instructions).not.toContain("HIDDEN_ROLE_SOP_CANARY");
    expect(section).not.toContain("kx_sensitive_orders");
    expect(section).not.toContain("敏感薪资");
  });

  it("adds starterQuestions to lucy_catalog on first page only and preserves existing fields", async () => {
    const res = await call(DATA_TOKEN, "lucy_catalog", {});
    const body = JSON.parse(res.json.result.content[0].text) as {
      connections: string[];
      sources: Array<{ sourceName: string }>;
      examples: string[];
      starterQuestions?: Array<{ prompt: string; basis: string }>;
    };
    expect(Array.isArray(body.sources)).toBe(true);
    expect(body.sources.map((s) => s.sourceName)).toEqual(["kx_sensitive_orders", "superstore_orders"]);
    expect(Array.isArray(body.examples)).toBe(true);
    expect(Array.isArray(body.starterQuestions)).toBe(true);
    expect(body.starterQuestions!.length).toBeGreaterThanOrEqual(1);
    expect(body.starterQuestions!.length).toBeLessThanOrEqual(MAX_STARTER_QUESTIONS);
    expect(body.starterQuestions![0]!.prompt).not.toMatch(/lucy_[a-z_]+/);
    // Structured source_example is reachable on the main (cached, enrich=false) catalog path.
    expect(body.starterQuestions![0]!.basis).toBe("source_example");
    expect(body.starterQuestions!.map((q) => q.prompt).join("\n")).toContain("销售总额");
    expect(JSON.stringify(body)).not.toContain(HIDDEN_SOURCE);
    // Sensitive table prefix: catalog source list unchanged, but starter never suggests it.
    expect(JSON.stringify(body.starterQuestions)).not.toContain("kx_sensitive_orders");
    expect(JSON.stringify(body.starterQuestions)).not.toContain("敏感薪资");

    const kx = await call(DATA_TOKEN, "kx_catalog", {});
    const kxBody = JSON.parse(kx.json.result.content[0].text) as Record<string, unknown>;
    expect(Array.isArray(kxBody.starterQuestions)).toBe(true);
    expect(JSON.stringify(kxBody.starterQuestions)).not.toContain("kx_sensitive_orders");
    expect(JSON.stringify(kxBody)).not.toContain(HIDDEN_SOURCE);
    expect(JSON.stringify(kxBody)).not.toContain("HIDDEN_ROLE_SOP_CANARY");

    const scopeConnections = await call(DATA_TOKEN, "lucy_catalog", { scope: "connections" });
    // A legacy source alias cannot acquire the independent connection channel.
    expect(scopeConnections.json.result.isError).toBe(true);
    expect(scopeConnections.json.result.starterQuestions).toBeUndefined();
    const invalid = await call(DATA_TOKEN, "lucy_catalog", { cursor: "next-page" });
    expect(invalid.json.result.isError).toBe(true);
    const firstPage = await call(DATA_TOKEN, "data_catalog_list", { scope: "sources", limit: 1 });
    const { next_cursor } = JSON.parse(firstPage.json.result.content[0].text);
    expect(next_cursor).toBeTruthy();
    const cursorPage = await call(DATA_TOKEN, "data_catalog_list", { scope: "sources", limit: 1, cursor: next_cursor });
    const cursorBody = JSON.parse(cursorPage.json.result.content[0].text);
    expect(cursorBody.sources).toHaveLength(1);
    expect(cursorBody.starterQuestions).toBeUndefined();
  });

  it("registers the single reserved prompt first and keeps skill coexistence", async () => {
    const list = await rpc(DATA_TOKEN, "prompts/list");
    const prompts = list.json.result.prompts as Array<{ name: string; description: string }>;
    expect(prompts[0]!.name).toBe(STARTER_PROMPT_NAME);
    expect(prompts[0]!.description).toContain("可问示例");
    expect(prompts.filter((p) => p.name === STARTER_PROMPT_NAME)).toHaveLength(1);
    expect(prompts.some((p) => p.name === "profit-sop")).toBe(true);
    expect(JSON.stringify(prompts)).not.toContain("hidden-role-sop");
    expect(JSON.stringify(prompts)).not.toContain("kx_sensitive_orders");

    const getStarter = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    const starterText = String(getStarter.json.result?.messages?.[0]?.content?.text ?? "");
    expect(starterText).toContain("可问示例");
    expect(starterText).toContain("superstore_orders");
    expect(starterText).toContain("销售总额");
    expect(starterText).not.toContain("kx_sensitive_orders");
    expect(starterText).not.toContain("敏感薪资");
    expect(starterText).not.toContain("RESERVED_SKILL_CANARY");
    expect(starterText).not.toContain(HIDDEN_SOURCE);
    expect(starterText).not.toMatch(/lucy_[a-z_]+/);

    // No second/heuristic legacy name source in this candidate.
    const getLegacy = await rpc(DATA_TOKEN, "prompts/get", { name: "lucy_starter_questions" });
    expect(getLegacy.json.error || getLegacy.json.result?.isError).toBeTruthy();

    const getSkill = await rpc(DATA_TOKEN, "prompts/get", { name: "profit-sop" });
    expect(String(getSkill.json.result?.messages?.[0]?.content?.text ?? "")).toContain("Profit SOP");
  });

  it("keeps starter content same-source across catalog, prompt, and initialize channels", async () => {
    const catalogRes = await call(DATA_TOKEN, "lucy_catalog", {});
    const body = JSON.parse(catalogRes.json.result.content[0].text) as { starterQuestions: Array<{ prompt: string; basis: string }> };
    const firstPrompt = body.starterQuestions[0]!;
    expect(firstPrompt.basis).toBe("source_example");

    const getRes = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    const promptText = String(getRes.json.result?.messages?.[0]?.content?.text ?? "");
    for (const item of body.starterQuestions) expect(promptText).toContain(item.prompt);

    const initRes = await rpc(DATA_TOKEN, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const instructions = String(initRes.json.result?.instructions ?? "");
    for (const item of body.starterQuestions) expect(instructions).toContain(item.prompt);

    const kxRes = await call(DATA_TOKEN, "kx_catalog", {});
    const kxBody = JSON.parse(kxRes.json.result.content[0].text) as { starterQuestions: unknown };
    expect(kxBody.starterQuestions).toEqual(body.starterQuestions);
  });

  it("keeps full role-aware instructions when starter exceeds its independent budget", async () => {
    starterRuntime.starterQuestionsTestHooks.instructionsBudgetMs = 5;
    starterRuntime.starterQuestionsTestHooks.beforeBuild = () => new Promise((resolve) => setTimeout(resolve, 80));
    const res = await rpc(DATA_TOKEN, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "t", version: "1" }
    });
    const instructions = String(res.json.result?.instructions ?? "");
    // Existing dynamic sections survive; only the additive starter section is dropped.
    expect(instructions).toContain("## Visible Scope");
    expect(instructions).toContain("superstore_orders");
    expect(instructions).toContain("## Governed Domain Skills (SOPs)");
    expect(instructions).not.toContain("## 首问示例");
  });

  it("shrinks starter budget to remaining initialize deadline instead of overflowing the 1s line", async () => {
    mcpRuntime.instructionsDecisionTestHooks.deadlineMs = 500;
    starterRuntime.starterQuestionsTestHooks.instructionsBudgetMs = 5000;
    starterRuntime.starterQuestionsTestHooks.beforeBuild = () => new Promise((resolve) => setTimeout(resolve, 700));
    const res = await rpc(DATA_TOKEN, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "t", version: "1" }
    });
    const instructions = String(res.json.result?.instructions ?? "");
    expect(instructions).toContain("## Visible Scope");
    expect(instructions).not.toContain("## 首问示例");
  });

  it("degrades catalog and prompt starter independently on timeout without breaking main behavior", async () => {
    starterRuntime.starterQuestionsTestHooks.catalogBudgetMs = 5;
    starterRuntime.starterQuestionsTestHooks.promptBudgetMs = 5;
    starterRuntime.starterQuestionsTestHooks.beforeBuild = () => new Promise((resolve) => setTimeout(resolve, 80));

    const catalogRes = await call(DATA_TOKEN, "lucy_catalog", {});
    const body = JSON.parse(catalogRes.json.result.content[0].text) as Record<string, unknown>;
    expect(body.sources).toBeDefined();
    expect(Array.isArray(body.examples)).toBe(true);
    expect(body.starterQuestions).toEqual([]);
    expect(body.starterQuestionsReason).toBe("timeout");

    const getRes = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    const text = String(getRes.json.result?.messages?.[0]?.content?.text ?? "");
    expect(text).toContain("当前暂无法生成可问示例");
  });

  it("applies field-exposure trim before composing starter prompts (trimmed negative control)", async () => {
    const fe = await import("../proxy/field-exposure.js");
    const { buildTestLedgerText } = await import("../proxy/field-exposure-publish.js");
    const src = { connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders" };
    const text = buildTestLedgerText(src, ["total_profit"]);
    const key = fe.sourceKey(src.connectionId, src.schema, src.sourceName);
    const base = fe.bootstrapEmptyServingGeneration("gen-req0290");
    const parsed = fe.parseLedgerYaml(text, src);
    const snap = {
      ...base,
      generationId: "gen-req0290",
      upstreamExecutionGenerationId: "gen-req0290",
      admissionMode: "OPEN" as const,
      expectedSetLoad: {
        state: "ready" as const,
        set: new Set([key]),
        digest: "d-req0290",
        generationId: "gen-req0290",
        expectedSetRequired: true
      },
      exposureLedgersBySource: new Map([[key, text]]),
      exposureDigestPerSource: new Map([[key, parsed.digest ?? "digest-req0290"]])
    };
    await fe.activateExecutionGenerationStratB(snap, { projectRoot });

    const catalogRes = await call(DATA_TOKEN, "lucy_catalog", {});
    const body = JSON.parse(catalogRes.json.result.content[0].text) as { starterQuestions: Array<{ prompt: string; basis: string }> };
    const joined = body.starterQuestions.map((q) => q.prompt).join("\n");
    expect(body.starterQuestions[0]!.basis).toBe("source_example");
    expect(joined).toContain("销售总额");
    expect(joined).not.toContain("利润总额");
    expect(joined).not.toContain("total_profit");
  });

  it("drops revoked identity access immediately without leaking the old source name", async () => {
    const before = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    expect(String(before.json.result?.messages?.[0]?.content?.text ?? "")).toContain("superstore_orders");

    const revokedAccess = ACCESS_YAML.replace("role: data_role", "role: skills_only_role");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), revokedAccess);
    const { commitEffectivePolicy } = await import("../proxy/acl.js");
    await commitEffectivePolicy();

    const after = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    expect(after.json.error || after.json.result?.isError).toBeFalsy();
    const afterText = String(after.json.result?.messages?.[0]?.content?.text ?? "");
    expect(afterText).toContain("利润分析规程");
    expect(afterText).not.toContain("superstore_orders");
    expect(afterText).not.toContain("销售总额");
  });

  it("includes visible certified metric examples and respects metric tool visibility", async () => {
    const metricsDir = path.join(projectRoot, "metrics");
    await mkdir(metricsDir, { recursive: true });
    await writeFile(
      path.join(metricsDir, "ecommerce.yaml"),
      `schema_version: 1
domain: ecommerce
display_name: 电商
metrics:
  - id: ecommerce.gmv
    name: gmv
    schema_version: 1
    domain: ecommerce
    display_name: GMV
    synonyms: [成交额]
    description: 成交总额
    ai_context:
      example_questions:
        - 本期 GMV 是多少？
    governance:
      status: certified
      owner: reviewer
    binding:
      status: unbound
  - id: ecommerce.secret_salary_metric
    name: secret_salary_metric
    schema_version: 1
    domain: ecommerce
    display_name: 敏感薪资指标
    synonyms: []
    description: 敏感源上的指标
    ai_context:
      example_questions:
        - 敏感薪资指标是多少？
    governance:
      status: certified
      owner: reviewer
    binding:
      status: bound
      connection: mysql-aliyun
      source: dataforai.kx_sensitive_orders
      measure_ref: secret_salary
  - id: ecommerce.secret_short_metric
    name: secret_short_metric
    schema_version: 1
    domain: ecommerce
    display_name: 敏感短名指标
    synonyms: []
    description: 未限定 sourceName 绑定的敏感指标
    ai_context:
      example_questions:
        - 敏感短名指标是多少？
    governance:
      status: certified
      owner: reviewer
    binding:
      status: bound
      connection: mysql-aliyun
      source: kx_sensitive_orders
      measure_ref: secret_salary
`
    );
    const res = await call(DATA_TOKEN, "lucy_catalog", {});
    const body = JSON.parse(res.json.result.content[0].text) as { starterQuestions?: Array<{ prompt: string; basis: string }> };
    expect(body.starterQuestions?.some((q) => q.basis === "metric" && q.prompt.includes("GMV"))).toBe(true);
    // Sensitive-table metric via physical-table and unqualified sourceName binding forms must be filtered (F-01).
    expect(JSON.stringify(body.starterQuestions)).not.toContain("敏感薪资");
    expect(JSON.stringify(body.starterQuestions)).not.toContain("敏感短名");
  });

  it("fails closed for metric examples when metric health read fails", async () => {
    const metricsDir = path.join(projectRoot, "metrics");
    await mkdir(metricsDir, { recursive: true });
    await writeFile(
      path.join(metricsDir, "ecommerce.yaml"),
      `schema_version: 1
domain: ecommerce
display_name: 电商
metrics:
  - id: ecommerce.gmv
    name: gmv
    schema_version: 1
    domain: ecommerce
    display_name: GMV
    synonyms: []
    description: 成交总额
    ai_context:
      example_questions:
        - 本期 GMV 是多少？
    governance:
      status: certified
      owner: reviewer
    binding:
      status: unbound
`
    );
    starterRuntime.starterQuestionsTestHooks.failMetricHealth = () => true;
    const res = await call(DATA_TOKEN, "lucy_catalog", {});
    const body = JSON.parse(res.json.result.content[0].text) as { starterQuestions?: Array<{ prompt: string; basis: string }> };
    expect(body.starterQuestions?.some((q) => q.basis === "metric")).toBe(false);
    // Source-derived examples remain available.
    expect(body.starterQuestions?.some((q) => q.prompt.includes("superstore_orders"))).toBe(true);

    // Short-lived failure cache: immediately after health recovers the cached empty metric
    // set is still used, then cache reset restores the metric example.
    delete starterRuntime.starterQuestionsTestHooks.failMetricHealth;
    const cachedRes = await call(DATA_TOKEN, "lucy_catalog", {});
    const cachedBody = JSON.parse(cachedRes.json.result.content[0].text) as { starterQuestions?: Array<{ basis: string }> };
    expect(cachedBody.starterQuestions?.some((q) => q.basis === "metric")).toBe(false);
    starterRuntime.resetStarterQuestionsCachesForTests();
    const freshRes = await call(DATA_TOKEN, "lucy_catalog", {});
    const freshBody = JSON.parse(freshRes.json.result.content[0].text) as { starterQuestions?: Array<{ basis: string }> };
    expect(freshBody.starterQuestions?.some((q) => q.basis === "metric")).toBe(true);
  });

  it("drops a revoked source while keeping the catalog tool and other grants (incremental revocation)", async () => {
    const before = await call(DATA_TOKEN, "lucy_catalog", {});
    expect(before.json.result?.isError).not.toBe(true);
    expect(before.json.result.content[0].text).toContain("superstore_orders");

    const narrowed = ACCESS_YAML.replace(
      "names: [superstore_orders, kx_sensitive_orders]",
      "names: [kx_sensitive_orders]"
    );
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), narrowed);
    const { commitEffectivePolicy } = await import("../proxy/acl.js");
    await commitEffectivePolicy();

    const after = await call(DATA_TOKEN, "lucy_catalog", {});
    expect(after.json.result?.isError).not.toBe(true);
    const body = JSON.parse(after.json.result.content[0].text) as { sources: Array<{ sourceName: string }>; starterQuestions: Array<{ prompt: string }> };
    expect(body.sources.map((s) => s.sourceName)).toEqual(["kx_sensitive_orders"]);
    expect(JSON.stringify(body.starterQuestions)).not.toContain("superstore_orders");
    expect(JSON.stringify(body.starterQuestions)).not.toContain("销售总额");
  });

  it("returns promptly on parent abort even if starter work is slow", async () => {
    starterRuntime.starterQuestionsTestHooks.beforeBuild = () => new Promise((resolve) => setTimeout(resolve, 250));
    const controller = new AbortController();
    const started = Date.now();
    const pending = starterRuntime.buildStarterQuestionsWithDeadline(
      { userId: "req0290_data_agent", tokenLabel: "data-token", tokenHashPrefix: "data-token" },
      { visibleTools: new Set(["lucy_catalog"]), accessibleSkills: [], signal: controller.signal },
      1000
    );
    setTimeout(() => controller.abort(), 20);
    const result = await pending;
    expect(result).toBeNull();
    expect(Date.now() - started).toBeLessThan(150);
  });

  it("caps overlay metadata reads at MAX_STARTER_SOURCE_METADATA_READS", async () => {
    const visited: string[] = [];
    starterRuntime.starterQuestionsTestHooks.beforeReadMetadata = (name) => visited.push(name);
    const fakeSources = Array.from({ length: 12 }, (_, i) => ({
      connectionId: "mysql-aliyun",
      schema: "dataforai",
      sourceName: `fake_${String(i).padStart(2, "0")}`,
      table: `dataforai.fake_${String(i).padStart(2, "0")}`
    }));
    const { effectivePermissions } = await import("../proxy/acl.js");
    void effectivePermissions;
    const result = await starterRuntime.buildStarterQuestionsForIdentity(
      { userId: "req0290_data_agent", tokenLabel: "data-token", tokenHashPrefix: "data-token" },
      { catalog: { sources: fakeSources, examples: [] }, visibleTools: new Set(["lucy_catalog"]), accessibleSkills: [] }
    );
    expect(result.reason).toBe("no_composable_material");
    expect(visited.length).toBeGreaterThan(0);
    expect(visited.length).toBeLessThanOrEqual(MAX_STARTER_SOURCE_METADATA_READS);
  });

  it("caps attempts even when field-exposure admission blocks metadata reads", async () => {
    const fe = await import("../proxy/field-exposure.js");
    const src = { connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "blocked_src" };
    const key = fe.sourceKey(src.connectionId, src.schema, src.sourceName);
    const base = fe.bootstrapEmptyServingGeneration("gen-req0290-blocked");
    const blockedSnap = {
      ...base,
      generationId: "gen-req0290-blocked",
      upstreamExecutionGenerationId: "gen-req0290-blocked",
      admissionMode: "OPEN" as const,
      expectedSetLoad: {
        state: "ready" as const,
        set: new Set([key]),
        digest: "d-blocked",
        generationId: "gen-req0290-blocked",
        expectedSetRequired: true
      },
      exposureLedgersBySource: new Map<string, string>()
    };
    await fe.activateExecutionGenerationStratB(blockedSnap, { projectRoot });

    const visited: string[] = [];
    starterRuntime.starterQuestionsTestHooks.beforeReadMetadata = (name) => visited.push(name);
    const fakeSources = Array.from({ length: 12 }, (_, i) => ({
      connectionId: "mysql-aliyun",
      schema: "dataforai",
      sourceName: i === 0 ? "blocked_src" : `blocked_${String(i).padStart(2, "0")}`,
      table: i === 0 ? "dataforai.blocked_src" : `dataforai.blocked_${String(i).padStart(2, "0")}`
    }));
    const result = await starterRuntime.buildStarterQuestionsForIdentity(
      { userId: "req0290_data_agent", tokenLabel: "data-token", tokenHashPrefix: "data-token" },
      { catalog: { sources: fakeSources, examples: [] }, visibleTools: new Set(["lucy_catalog"]), accessibleSkills: [] }
    );
    expect(result.reason).toBe("no_composable_material");
    expect(visited.length).toBeGreaterThan(0);
    expect(visited.length).toBeLessThanOrEqual(MAX_STARTER_SOURCE_METADATA_READS);
  });

  it("keeps fixed prompt invisible when identity has neither data/discovery tools nor visible skills", async () => {
    const list = await rpc(NOSCOPE_TOKEN, "prompts/list");
    const prompts = list.json.result.prompts as Array<{ name: string }>;
    expect(prompts.some((p) => isReservedStarterPromptName(p.name))).toBe(false);
    expect(prompts).toEqual([]);

    const get = await rpc(NOSCOPE_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    expect(get.json.error || get.json.result?.isError).toBeTruthy();
  });

  it("exposes fixed prompt with skill examples for skill-only visible identities", async () => {
    const list = await rpc(SKILLS_ONLY_TOKEN, "prompts/list");
    const prompts = list.json.result.prompts as Array<{ name: string }>;
    expect(prompts.some((p) => p.name === STARTER_PROMPT_NAME)).toBe(true);
    expect(prompts.some((p) => p.name === "profit-sop")).toBe(true);
    expect(JSON.stringify(prompts)).not.toContain("hidden-role-sop");

    const get = await rpc(SKILLS_ONLY_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    const text = String(get.json.result?.messages?.[0]?.content?.text ?? "");
    expect(text).toContain("利润分析规程");
    expect(text).not.toContain("superstore_orders");
  });

  it("REQ-0252: matches complete bound descriptions before spending the page budget", async () => {
    const schema = SCHEMA_YAML.replace("    table: dataforai.superstore_orders",
      "    table: dataforai.superstore_orders\n    descriptions:\n      db: " + "甲".repeat(8192) + "末尾业务词");
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), schema);
    const result = await call(DATA_TOKEN, "data_catalog_list", { query: "末尾业务词" });
    const page = JSON.parse(result.json.result.content[0].text);
    expect(page.sources).toMatchObject([{ sourceName: "superstore_orders", descriptionState: "truncated" }]);
    expect(page.sources[0].description).toHaveLength(8192);
    expect(result.text).not.toContain("末尾业务词");
  });

  it("REQ-0252: filters before paging and binds continuation to normalized criteria", async () => {
    const read = async (args: Record<string, unknown>) => {
      const response = await call(DATA_TOKEN, "data_catalog_list", args);
      expect(response.json.result.isError).not.toBe(true);
      return JSON.parse(response.json.result.content[0].text);
    };
    const criteria = { query: "  ORDERS ", connectionId: "MYSQL-ALIYUN", limit: 1 };
    const first = await read(criteria);
    expect(first).toMatchObject({
      connections: ["mysql-aliyun"], sources: [{ sourceName: "kx_sensitive_orders" }],
      has_more: true, next_cursor: expect.any(String)
    });
    expect(JSON.stringify(first)).not.toContain("superstore_orders");
    const resume = { connection_id: "mysql-aliyun", query: "orders", cursor: first.next_cursor, limit: 1 };
    const last = await read(resume);
    expect(last).toMatchObject({ sources: [{ sourceName: "superstore_orders" }], has_more: false });
    expect(last.next_cursor).toBeUndefined();
    vi.stubEnv("LUCY_CATALOG_CACHE_DISABLED", "true");
    try {
      expect((await read(resume)).sources).toEqual(last.sources);
    } finally {
      vi.unstubAllEnvs();
    }
    for (const changed of [{ query: "superstore" }, { limit: 2 }, { scope: "sources" }]) {
      const bad = await call(DATA_TOKEN, "data_catalog_list", { ...resume, ...changed });
      expect(bad.json.result.isError).toBe(true);
      expect(bad.text).not.toContain("superstore_orders");
    }
    const { bumpPermissionGeneration } = await import("../proxy/epoch-counters.js");
    bumpPermissionGeneration();
    const stale = await call(DATA_TOKEN, "data_catalog_list", resume);
    expect(stale.json.result.isError).toBe(true);
    expect(stale.text).toContain("cursor");
    expect((await read(criteria)).sources).toEqual(first.sources);
    const one = await read({ query: "superstore", scope: "sources" });
    expect(one).toMatchObject({ connections: [], sources: [{ sourceName: "superstore_orders" }], has_more: false });
    for (const args of [{ query: "%" }, { connection_id: "unknown" }, { query: HIDDEN_SOURCE }]) {
      const empty = await read(args);
      expect(empty).toMatchObject({ connections: [], sources: [], has_more: false });
      expect(empty.next_cursor).toBeUndefined();
    }
  });

  it("advertises supported directory controls and no offset", async () => {
    const res = await rpc(DATA_TOKEN, "tools/list");
    const tools = (res.json.result?.tools ?? []) as Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }>;
    const catalog = tools.find((tool) => tool.name === "data_catalog_list");
    expect(catalog).toBeDefined();
    expect(Object.keys(catalog?.inputSchema?.properties ?? {}).sort()).toEqual(["connectionId","connection_id","cursor","limit","query","scope"]);
  });

  it("reuses the same catalog L2 cache entry for lucy_catalog {} and prompts/get starter", async () => {
    await call(DATA_TOKEN, "lucy_catalog", {});
    const { catalogCacheStats } = await import("../proxy/catalog-cache.js");
    const before = catalogCacheStats();
    await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_NAME });
    const after = catalogCacheStats();
    expect(after.l2.misses).toBe(before.l2.misses);
  });

  it("does not mark source_example when exposure dropped the catalog example and keeps prompts consistent", async () => {
    const fe = await import("../proxy/field-exposure.js");
    const { buildTestLedgerText } = await import("../proxy/field-exposure-publish.js");
    const src = { connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders" };
    const text = buildTestLedgerText(src, ["total_sales"]);
    const key = fe.sourceKey(src.connectionId, src.schema, src.sourceName);
    const base = fe.bootstrapEmptyServingGeneration("gen-req0290-drop");
    const parsed = fe.parseLedgerYaml(text, src);
    const snap = {
      ...base,
      generationId: "gen-req0290-drop",
      upstreamExecutionGenerationId: "gen-req0290-drop",
      admissionMode: "OPEN" as const,
      expectedSetLoad: {
        state: "ready" as const,
        set: new Set([key]),
        digest: "d-drop",
        generationId: "gen-req0290-drop",
        expectedSetRequired: true
      },
      exposureLedgersBySource: new Map([[key, text]]),
      exposureDigestPerSource: new Map([[key, parsed.digest ?? "digest-drop"]])
    };
    await fe.activateExecutionGenerationStratB(snap, { projectRoot });

    const lucyRes = await call(DATA_TOKEN, "lucy_catalog", {});
    const lucyBody = JSON.parse(lucyRes.json.result.content[0].text) as {
      starterQuestions: Array<{ prompt: string; basis: string }>;
    };
    const kxRes = await call(DATA_TOKEN, "kx_catalog", {});
    const kxBody = JSON.parse(kxRes.json.result.content[0].text) as {
      starterQuestions: Array<{ prompt: string; basis: string }>;
    };
    expect(lucyBody.starterQuestions.map((q) => q.prompt)).toEqual(kxBody.starterQuestions.map((q) => q.prompt));
    expect(lucyBody.starterQuestions.map((q) => q.prompt).join("\n")).not.toContain("销售总额");
    expect(lucyBody.starterQuestions.map((q) => q.prompt).join("\n")).toContain("利润总额");
    // kx_catalog's query-shape example is dropped by exposure rewrite → no source_example claimed.
    expect(kxBody.starterQuestions.some((q) => q.basis === "source_example")).toBe(false);
  });
});
