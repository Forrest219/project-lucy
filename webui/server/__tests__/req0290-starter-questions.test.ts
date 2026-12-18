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
  parseCatalogExampleQueries,
  renderStarterInstructionsSection,
  renderStarterPromptText,
  starterPromptNameForTools,
  starterQuestionsRequestAllowed,
  STARTER_PROMPT_CANONICAL_NAME,
  STARTER_PROMPT_LEGACY_NAME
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
          names: [superstore_orders]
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
`;

const KTX_YAML = `connections:
  mysql-aliyun:
    type: mysql
    database: dataforai
    enabled_tables:
      - dataforai.superstore_orders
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

  it("parses catalog query-shape examples and ignores guide-only text", () => {
    const examples = [
      'For questions about superstore_orders, call lucy_query with exactly this shape: {"connectionId":"mysql-aliyun","measures":["superstore_orders.total_sales"],"dimensions":[{"field":"superstore_orders.order_year"}],"limit":20}.',
      'Call lucy_read_source with {"connectionId":"mysql-aliyun","sourceName":"superstore_orders"} before choosing fields.'
    ];
    const parsed = parseCatalogExampleQueries(examples);
    expect(parsed.get("superstore_orders")).toEqual({
      sourceName: "superstore_orders",
      measure: "total_sales",
      dimension: "order_year"
    });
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

  it("resolves reserved prompt names and catalog scope rules", () => {
    expect(starterPromptNameForTools(new Set(["lucy_catalog"]))).toBe(STARTER_PROMPT_LEGACY_NAME);
    expect(starterPromptNameForTools(new Set(["data_catalog_list"]))).toBe(STARTER_PROMPT_CANONICAL_NAME);
    expect(isReservedStarterPromptName(STARTER_PROMPT_CANONICAL_NAME)).toBe(true);
    expect(isReservedStarterPromptName(STARTER_PROMPT_LEGACY_NAME)).toBe(true);
    expect(isReservedStarterPromptName("profit-sop")).toBe(false);
    expect(hasStarterPromptAccess(new Set(["lucy_catalog"]))).toBe(true);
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
      `---\nname: ${STARTER_PROMPT_LEGACY_NAME}\ntitle: Reserved Conflict Skill\ndomain: superstore\nstatus: published\nroles_allowed: ["data_role", "skills_only_role"]\ndescription: conflict skill\n---\nRESERVED_SKILL_CANARY\n`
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
    const { buildProxy } = await import("../proxy/mcp-proxy.js");
    proxy = buildProxy().server;
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", () => resolve()));
    proxyPort = (proxy.address() as AddressInfo).port;
  });

  afterEach(async () => {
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
    expect(body.sources.map((s) => s.sourceName)).toEqual(["superstore_orders"]);
    expect(Array.isArray(body.examples)).toBe(true);
    expect(Array.isArray(body.starterQuestions)).toBe(true);
    expect(body.starterQuestions!.length).toBeGreaterThanOrEqual(1);
    expect(body.starterQuestions!.length).toBeLessThanOrEqual(MAX_STARTER_QUESTIONS);
    expect(body.starterQuestions![0]!.prompt).not.toMatch(/lucy_[a-z_]+/);
    expect(JSON.stringify(body)).not.toContain(HIDDEN_SOURCE);

    const kx = await call(DATA_TOKEN, "kx_catalog", {});
    const kxBody = JSON.parse(kx.json.result.content[0].text) as Record<string, unknown>;
    expect(Array.isArray(kxBody.starterQuestions)).toBe(true);
    expect(JSON.stringify(kxBody)).not.toContain(HIDDEN_SOURCE);
    expect(JSON.stringify(kxBody)).not.toContain("HIDDEN_ROLE_SOP_CANARY");

    const scopeConnections = await call(DATA_TOKEN, "lucy_catalog", { scope: "connections" });
    const scopeBody = JSON.parse(scopeConnections.json.result.content[0].text) as Record<string, unknown>;
    expect(scopeBody.starterQuestions).toBeUndefined();

    const cursorPage = await call(DATA_TOKEN, "lucy_catalog", { cursor: "next-page" });
    const cursorBody = JSON.parse(cursorPage.json.result.content[0].text) as Record<string, unknown>;
    expect(cursorBody.starterQuestions).toBeUndefined();
  });

  it("registers the fixed reserved prompt first, resolves it by canonical/legacy name, and keeps skill coexistence", async () => {
    const list = await rpc(DATA_TOKEN, "prompts/list");
    const prompts = list.json.result.prompts as Array<{ name: string; description: string }>;
    expect(prompts[0]!.name).toBe(STARTER_PROMPT_LEGACY_NAME);
    expect(prompts[0]!.description).toContain("可问示例");
    expect(prompts.filter((p) => p.name === STARTER_PROMPT_LEGACY_NAME)).toHaveLength(1);
    expect(prompts.some((p) => p.name === "profit-sop")).toBe(true);
    expect(JSON.stringify(prompts)).not.toContain("hidden-role-sop");

    const getLegacy = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_LEGACY_NAME });
    const legacyText = String(getLegacy.json.result?.messages?.[0]?.content?.text ?? "");
    expect(legacyText).toContain("可问示例");
    expect(legacyText).toContain("superstore_orders");
    expect(legacyText).not.toContain("RESERVED_SKILL_CANARY");
    expect(legacyText).not.toContain(HIDDEN_SOURCE);
    expect(legacyText).not.toMatch(/lucy_[a-z_]+/);

    const getCanonicalAlias = await rpc(DATA_TOKEN, "prompts/get", { name: STARTER_PROMPT_CANONICAL_NAME });
    const canonicalText = String(getCanonicalAlias.json.result?.messages?.[0]?.content?.text ?? "");
    expect(canonicalText).toContain("superstore_orders");

    const getSkill = await rpc(DATA_TOKEN, "prompts/get", { name: "profit-sop" });
    expect(String(getSkill.json.result?.messages?.[0]?.content?.text ?? "")).toContain("Profit SOP");
  });

  it("keeps fixed prompt invisible to identities without data/discovery tool access", async () => {
    const list = await rpc(SKILLS_ONLY_TOKEN, "prompts/list");
    const prompts = list.json.result.prompts as Array<{ name: string }>;
    expect(prompts.some((p) => isReservedStarterPromptName(p.name))).toBe(false);
    expect(prompts.some((p) => p.name === "profit-sop")).toBe(true);
    expect(JSON.stringify(prompts)).not.toContain("hidden-role-sop");

    const get = await rpc(SKILLS_ONLY_TOKEN, "prompts/get", { name: STARTER_PROMPT_LEGACY_NAME });
    expect(get.json.error || get.json.result?.isError).toBeTruthy();
  });
});
