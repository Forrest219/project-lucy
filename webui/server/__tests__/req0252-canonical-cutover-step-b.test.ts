import { beforeEach, describe, expect, it } from "vitest";
import {
  LEGACY_SKILL_ALIAS_BRIDGE,
  appendLegacySkillAliasBridge,
  bindSessionToolProfile,
  clearSessionToolProfilesForTest,
  paginateAndFilterCatalog,
  parseToolProfileHeader,
  projectToolsListForProfile,
  resolveRequestToolProfile,
  translateIncomingToolCall
} from "../mcp/tool-profile.js";
import { databaseQueryGuide, filterInstructionToolReferences, staticCoreRuleLines } from "../proxy/mcp-proxy.js";
import { isLucySelfName } from "../proxy/request-client-meta.js";

describe("REQ-0252 Wave 3 (Step B) — Canonical Cutover, Header Validation & Wire Projection", () => {
  beforeEach(() => {
    clearSessionToolProfilesForTest();
  });

  it("describes qualified segments for database queries without mutating the frozen tool", () => {
    const visible = new Set(["data_query_run", "data_schema_get"]);
    expect(databaseQueryGuide(visible, "canonical")).toMatch(/source\.measure.*source\.segment/);
    expect(databaseQueryGuide(visible, "canonical")).not.toContain("data_schema_get");
    const core = staticCoreRuleLines({ catalogTool: "lucy_catalog", questionReportingLines: [], budgetExhaustedLine: "" });
    expect(core.join("\n")).toMatch(/gte.*lt.*between is not supported/);
    expect(core.join("\n")).toContain("never put a declared measure key or bare column name in `expr`");
    expect(core.join("\n")).toContain("at least two decimal places");
    expect(databaseQueryGuide(visible, "canonical")).toContain("不要放进 expr");
    expect(databaseQueryGuide(visible, "canonical")).toContain("不要先取明细键");
    expect(databaseQueryGuide(visible, "canonical")).toContain("1 至 32 项");
    expect(databaseQueryGuide(visible, "canonical")).toContain("同一行");
    const grouping = databaseQueryGuide(visible, "canonical");
    expect(grouping).toContain("关联表的筛选字段");
    expect(grouping).toMatch(/count\(source.key\).*count\(distinct source.business_key\).*其他度量.*禁止 count\(\*\).*count\(1\)/);
    expect(grouping).toMatch(/nameKind.*source.*table.*完整物理表名/);
    expect(grouping).toMatch(/source.column.*单表能回答.*一对多.*保留原条件.*不要原样重试/);
    expect(grouping).toMatch(/dimensions.*区域和负责人共同分组.*同名.*分别列出/);
    expect(grouping).toMatch(/指定的粒度.*不额外拆分.*核对结果列.*授权范围内补查/);
    expect(grouping).not.toContain("superstore_");
    expect(databaseQueryGuide(visible, "canonical")).toContain("至少保留两位小数");
    expect(databaseQueryGuide(visible, "canonical")).toContain("order_by 只能引用本次请求已声明的度量别名");
    expect(databaseQueryGuide(visible, "canonical")).toContain("不要用并行试探查询代替核对");
    expect(databaseQueryGuide(visible, "legacy")).toBe("");
    expect(databaseQueryGuide(new Set(["data_query_run"]), "canonical")).not.toContain("data_schema_get");
    expect(databaseQueryGuide(new Set(["data_catalog_list"]), "canonical")).toBe("");
    const segments = { type: "array", items: { type: "string" } };
    const tool = { name: "lucy_query", inputSchema: { properties: { segments } } };
    const [query] = projectToolsListForProfile([tool], "canonical");
    expect(query).toMatchObject({ name: "data_query_run", inputSchema: { properties: {
      segments: { ...segments, description: expect.stringContaining("source.segment") }
    } } });
    expect(projectToolsListForProfile([tool], "legacy")).toEqual([tool]);
    expect(segments).not.toHaveProperty("description");
  });

  it("defaults to canonical profile and validates X-MCP-Tool-Profile header strictly", () => {
    expect(parseToolProfileHeader(undefined)).toEqual({ ok: true, profile: "canonical", explicit: false });
    expect(parseToolProfileHeader("")).toEqual({ ok: true, profile: "canonical", explicit: false });
    expect(parseToolProfileHeader("canonical")).toEqual({ ok: true, profile: "canonical", explicit: true });
    expect(parseToolProfileHeader("LEGACY")).toEqual({ ok: true, profile: "legacy", explicit: true });

    const invalid = parseToolProfileHeader("v2-beta");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe("INVALID_TOOL_PROFILE_HEADER");

    const conflicting = parseToolProfileHeader(["canonical", "legacy"]);
    expect(conflicting.ok).toBe(false);
    if (!conflicting.ok) expect(conflicting.code).toBe("INVALID_TOOL_PROFILE_HEADER");
  });

  it("binds session tool profile at initialize and rejects mid-session switches with TOOL_PROFILE_MISMATCH", () => {
    bindSessionToolProfile("sess-1", "legacy");
    // Missing header inherits bound profile
    expect(resolveRequestToolProfile("sess-1", undefined)).toEqual({ ok: true, profile: "legacy" });
    // Matching explicit header succeeds
    expect(resolveRequestToolProfile("sess-1", "legacy")).toEqual({ ok: true, profile: "legacy" });
    // Conflicting explicit header fails with TOOL_PROFILE_MISMATCH
    const mismatch = resolveRequestToolProfile("sess-1", "canonical");
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe("TOOL_PROFILE_MISMATCH");
  });

  it("projects tools/list to zero lucy_*/kx_* names in canonical profile while preserving legacy profile", () => {
    const legacyList = [
      { name: "lucy_catalog", description: "old" },
      { name: "kx_catalog", description: "old kx" },
      { name: "connection_list", description: "old conn" },
      { name: "lucy_read_source", description: "old read" },
      { name: "lucy_freshness", description: "old fresh" },
      { name: "lucy_query", description: "old query" },
      { name: "lucy_ops_runtime_status", description: "old rt" },
      { name: "lucy_ops_publish_status", description: "old pub" }
    ];

    const canonicalList = projectToolsListForProfile(legacyList, "canonical");
    const canonicalNames = canonicalList.map((t) => t.name);
    expect(canonicalNames).toEqual([
      "data_catalog_list",
      "data_schema_get",
      "data_query_run",
      "obs_status_get"
    ]);
    for (const name of canonicalNames) {
      expect(name).not.toMatch(/^(lucy_|kx_)/);
    }

    const legacyPreserved = projectToolsListForProfile(legacyList, "legacy");
    expect(legacyPreserved.map((t) => t.name)).toEqual(legacyList.map((t) => t.name));
  });

  it("translates canonical calls to internal handlers, enforces data_schema_get sources[] 1..4, and rejects conflicts", () => {
    const q = translateIncomingToolCall("data_query_run", { source_name: "orders" });
    expect(q.ok).toBe(true);
    if (q.ok) {
      expect(q.executionToolName).toBe("lucy_query");
      expect(q.executionArgs.sourceName).toBe("orders");
    }

    const obsPub = translateIncomingToolCall("obs_status_get", { scope: "publish" });
    expect(obsPub.ok).toBe(true);
    if (obsPub.ok) expect(obsPub.executionToolName).toBe("lucy_ops_publish_status");

    const bindReject = translateIncomingToolCall("gov_concept_binding_apply", { action: "reject" });
    expect(bindReject.ok).toBe(true);
    if (bindReject.ok) expect(bindReject.executionToolName).toBe("lucy_ops_concept_reject");

    const tooManySources = translateIncomingToolCall("data_schema_get", {
      sources: ["a", "b", "c", "d", "e"]
    });
    expect(tooManySources.ok).toBe(false);
    if (!tooManySources.ok) {
      expect(tooManySources.reason).toBe("invalid_arguments");
      expect(tooManySources.auditReasonParam).toBe("invalid_arguments:data_schema_get:sources_range");
    }

    const okBatch = translateIncomingToolCall("data_schema_get", { sources: ["orders", "customers"] });
    expect(okBatch.ok).toBe(true);
  });

  it("injects concise <=80-token legacy skill alias bridge in canonical instructions and derives tool names per profile", () => {
    const tokenCount = LEGACY_SKILL_ALIAS_BRIDGE.split(/\s+/).filter(Boolean).length;
    expect(tokenCount).toBeLessThanOrEqual(80);

    const bridged = appendLegacySkillAliasBridge("Use data_catalog_list first.", "canonical");
    expect(bridged).toContain("Legacy alias bridge:");
    expect(bridged).toContain("only listed gov_*/obs_* names");
    expect(bridged).not.toMatch(/\blucy_ops_\*/);
    expect(appendLegacySkillAliasBridge("Use lucy_catalog first.", "legacy")).toBe("Use lucy_catalog first.");

    const visible = new Set(["data_catalog_list", "data_query_run"]);
    const derived = filterInstructionToolReferences("Call lucy_catalog then lucy_query.", visible, "canonical");
    expect(derived).toBe("Call data_catalog_list then data_query_run.");
  });

  it("only names the visible session schema tool when stopping field guesses", () => {
    const rule = staticCoreRuleLines({ catalogTool: "lucy_catalog", questionReportingLines: [], budgetExhaustedLine: "" })
      .find((line) => line.includes("stop guessing names"))!;
    expect(filterInstructionToolReferences(rule, new Set(["data_schema_get"]), "canonical")).toContain("data_schema_get");
    expect(filterInstructionToolReferences(rule, new Set(["lucy_read_source"]), "legacy")).toContain("lucy_read_source");
    expect(filterInstructionToolReferences(rule, new Set(), "canonical")).not.toMatch(/lucy_read_source|data_schema_get/);
  });

  it("supports data_catalog_list pagination/filtering and recognizes semantic-mcp-gateway as self client name", () => {
    const page = paginateAndFilterCatalog(
      [
        { sourceName: "orders", connectionId: "pg_main", description: "Sales orders" },
        { sourceName: "customers", connectionId: "pg_main", description: "Customer profiles" },
        { sourceName: "ledger", connectionId: "mysql_fin", description: "GL ledger" }
      ],
      { connection_id: "pg_main", query: "order", limit: 10, offset: 0 }
    );
    expect(page.total).toBe(1);
    expect(page.items.map((i) => i.sourceName)).toEqual(["orders"]);
    expect(page.has_more).toBe(false);

    expect(isLucySelfName("semantic-mcp-gateway")).toBe(true);
    expect(isLucySelfName("lucy-mcp-proxy")).toBe(true);
  });
});
