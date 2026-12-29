import { describe, expect, it } from "vitest";
import {
  ALL_REGISTERED_CANONICAL_TOOLS,
  CANONICAL_CONTROL_PLANE_TOOLS,
  CANONICAL_DATA_PLANE_TOOLS,
  CANONICAL_META_TOOLS,
  CANONICAL_OPS_CONTROL_PLANE_TOOLS,
  TOOL_REGISTRY,
  canonicalizeToolName,
  expandCanonicalGrantToLegacy,
  formatToolNameForSession,
  getActiveToolRegistry,
  isToolVisibleInRegistry,
  normalizeWhitelistedToolArgs,
  operationNamespaceForTool,
  resolveToolOrAlias,
  validateToolRegistry,
  type ToolRegistryEntry
} from "../mcp/tool-registry.js";
import { CONTEXT_TOOLS, DATA_PLANE_TOOLS, DEFAULT_KNOWN_TOOLS, META_TOOLS, classifyTool } from "../proxy/acl.js";
import { accessGrade, accessGradeSql } from "../proxy/usage-classification.js";
import { KNOWN_TOOLS } from "../admin/mcp-tools.js";

describe("REQ-0252 Wave 2 (Step A) — Declarative ToolRegistry & 5-Consumer Migration", () => {
  it("registers 37 active canonical entries when data_modeling is disabled and 41 when enabled, passing fail-closed startup validation", () => {
    expect(TOOL_REGISTRY.length).toBe(41);
    expect(ALL_REGISTERED_CANONICAL_TOOLS.length).toBe(41);
    expect(getActiveToolRegistry({ dataModelingEnabled: false }).length).toBe(37);
    expect(getActiveToolRegistry({ dataModelingEnabled: true }).length).toBe(41);
    expect(isToolVisibleInRegistry("data_handoff_prepare", { dataModelingEnabled: false })).toBe(false);
    expect(isToolVisibleInRegistry("data_handoff_prepare", { dataModelingEnabled: true })).toBe(true);
    expect(isToolVisibleInRegistry("gov_staging_submit", { dataModelingEnabled: false })).toBe(false);
    expect(isToolVisibleInRegistry("gov_staging_submit", { dataModelingEnabled: true })).toBe(true);
    expect(isToolVisibleInRegistry("data_modeling_status", { dataModelingEnabled: false })).toBe(false);
    expect(isToolVisibleInRegistry("data_modeling_status", { dataModelingEnabled: true })).toBe(true);
    expect(isToolVisibleInRegistry("data_modeling_preview", { dataModelingEnabled: false })).toBe(false);
    expect(isToolVisibleInRegistry("data_modeling_preview", { dataModelingEnabled: true })).toBe(true);
    const activeWhenDisabled = getActiveToolRegistry({ dataModelingEnabled: false }).map((e) => e.canonicalName);
    expect(activeWhenDisabled).not.toContain("data_modeling_status");
    expect(activeWhenDisabled).not.toContain("data_modeling_preview");
    const activeWhenEnabled = getActiveToolRegistry({ dataModelingEnabled: true }).map((e) => e.canonicalName);
    expect(activeWhenEnabled).toContain("data_modeling_status");
    expect(activeWhenEnabled).toContain("data_modeling_preview");
    expect(validateToolRegistry(TOOL_REGISTRY)).toEqual({ ok: true, errors: [] });

    // Canonical names must have zero lucy_/kx_ prefix
    for (const entry of TOOL_REGISTRY) {
      expect(entry.canonicalName).not.toMatch(/^(lucy_|kx_)/);
      expect(entry.canonicalName).toMatch(/^(data|metric|wiki|skill|gov|obs)_/);
      expect(`${entry.title} ${entry.description}`).not.toMatch(/moz|project lucy/i);
    }
  });

  it("fail-closes validateToolRegistry on duplicate aliases, bad prefixes, or AbsoluteDeny overlap", () => {
    const base = TOOL_REGISTRY[0];
    const dupAlias: ToolRegistryEntry = {
      ...base,
      canonicalName: "data_dup_test",
      capabilityId: "cap.data.dup_test",
      legacyAliases: [{ alias: "lucy_catalog", description: "dup" }]
    };
    const dupResult = validateToolRegistry([...TOOL_REGISTRY, dupAlias]);
    expect(dupResult.ok).toBe(false);
    expect(dupResult.errors.some((e) => e.includes("duplicate_legacy_alias"))).toBe(true);

    const badPrefix: ToolRegistryEntry = {
      ...base,
      canonicalName: "lucy_bad_prefix",
      capabilityId: "cap.data.bad_prefix",
      legacyAliases: []
    };
    const badPrefixResult = validateToolRegistry([...TOOL_REGISTRY, badPrefix]);
    expect(badPrefixResult.ok).toBe(false);
    expect(badPrefixResult.errors.some((e) => e.includes("invalid_canonical_prefix"))).toBe(true);

    const denyOverlap: ToolRegistryEntry = {
      ...base,
      canonicalName: "data_deny_test",
      capabilityId: "cap.data.deny_test",
      legacyAliases: [{ alias: "sl_query", description: "deny" }]
    };
    const denyResult = validateToolRegistry([...TOOL_REGISTRY, denyOverlap]);
    expect(denyResult.ok).toBe(false);
    expect(denyResult.errors.some((e) => e.includes("alias_overlaps_absolute_deny"))).toBe(true);
  });

  it.each([
    ["ops_semantic_publish", "gov_semantic_publish"],
    ["ops_role_apply", "gov_role_apply"],
    ["ops_row_policy_apply", "gov_row_policy_apply"],
    ["ops_token_issue", "gov_token_apply"]
  ])("only accepts the approved neutral alias %s for %s", (alias, canonical) => {
    expect(resolveToolOrAlias(alias)?.entry.canonicalName).toBe(canonical);
    expect(operationNamespaceForTool(alias)).toBe(operationNamespaceForTool(canonical));
    expect(resolveToolOrAlias(`lucy_${alias}`)).toBeUndefined();
  });

  it("resolves canonical & legacy aliases, shares cross-alias idempotency namespace, and formats per session profile", () => {
    const viaCanonical = resolveToolOrAlias("data_query_run");
    const viaLegacy = resolveToolOrAlias("lucy_query");
    expect(viaCanonical?.entry.canonicalName).toBe("data_query_run");
    expect(viaLegacy?.entry.canonicalName).toBe("data_query_run");
    expect(canonicalizeToolName("lucy_query")).toBe("data_query_run");
    expect(canonicalizeToolName("kx_catalog")).toBe("data_catalog_list");
    expect(canonicalizeToolName("lucy_ops_connection_tables")).toBe("gov_connection_tables_apply");
    expect(canonicalizeToolName("ops_semantic_publish")).toBe("gov_semantic_publish");
    expect(operationNamespaceForTool("ops_semantic_publish")).toBe(operationNamespaceForTool("gov_semantic_publish"));
    expect(canonicalizeToolName("lucy_ops_source_import")).toBe("gov_source_semantic_apply");

    // Cross-alias idempotency namespace must be identical for canonical and legacy alias
    expect(operationNamespaceForTool("gov_connection_tables_apply")).toBe(
      operationNamespaceForTool("lucy_ops_connection_tables")
    );
    expect(operationNamespaceForTool("gov_source_semantic_apply")).toBe(
      operationNamespaceForTool("lucy_ops_source_import")
    );

    // Session profile formatting
    expect(formatToolNameForSession("data_query_run", "canonical")).toBe("data_query_run");
    expect(formatToolNameForSession("data_query_run", "legacy")).toBe("lucy_query");
    expect(formatToolNameForSession("lucy_query", "canonical")).toBe("data_query_run");
    expect(formatToolNameForSession("lucy_query", "legacy")).toBe("lucy_query");
  });

  it("normalizes top-level whitelisted args only, rejects conflicts with structured audit reason, and preserves nested payloads", () => {
    const ok = normalizeWhitelistedToolArgs("data_query_run", {
      source_name: "orders",
      filters: [{ field: "source_name", value: "keep_nested_untouched" }],
      dimensions: [{ field: "connection_id" }]
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.args.source).toBe("orders");
      expect(ok.args.source_name).toBeUndefined();
      // Nested filters/dimensions must remain untouched
      expect(ok.args.filters).toEqual([{ field: "source_name", value: "keep_nested_untouched" }]);
      expect(ok.args.dimensions).toEqual([{ field: "connection_id" }]);
    }

    const conflict = normalizeWhitelistedToolArgs("data_query_run", {
      source: "orders_a",
      source_name: "orders_b"
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.reason).toBe("invalid_arguments");
      expect(conflict.auditReasonParam).toBe("invalid_arguments:data_query_run:source_conflict");
    }

    // Legacy alias with locked view must reject conflicting override
    const lockedConflict = normalizeWhitelistedToolArgs("lucy_ops_concept_list", {
      view: "detail"
    });
    expect(lockedConflict.ok).toBe(false);
    if (!lockedConflict.ok) {
      expect(lockedConflict.reason).toBe("invalid_arguments");
      expect(lockedConflict.auditReasonParam).toBe("invalid_arguments:gov_concept_get:view_conflict");
    }
  });

  it("classifies all canonical tools in acl.ts and usage-classification.ts (TS + SQL) consistently", () => {
    for (const tool of CANONICAL_DATA_PLANE_TOOLS) {
      expect(classifyTool(tool)).toBe("DataPlane");
      expect(DATA_PLANE_TOOLS).toContain(tool);
      expect(DEFAULT_KNOWN_TOOLS).toContain(tool);
    }
    for (const tool of CANONICAL_META_TOOLS) {
      expect(classifyTool(tool)).toBe("Meta");
      expect(META_TOOLS).toContain(tool);
      expect(DEFAULT_KNOWN_TOOLS).toContain(tool);
    }
    for (const tool of CANONICAL_CONTROL_PLANE_TOOLS) {
      expect(classifyTool(tool)).toBe("ControlPlane");
      expect(DEFAULT_KNOWN_TOOLS).toContain(tool);
    }
    for (const tool of CANONICAL_OPS_CONTROL_PLANE_TOOLS) {
      expect(accessGrade(tool)).toBe("control");
      expect(accessGradeSql().sql).toContain(`'${tool}'`);
    }
    expect(accessGrade("gov_semantic_validate")).toBe("prepare");
    expect(CONTEXT_TOOLS).toContain("wiki_get");
    expect(CONTEXT_TOOLS).toContain("skill_search");
    expect(CONTEXT_TOOLS).toContain("skill_get");

    expect(accessGrade("data_catalog_list")).toBe("browse");
    expect(accessGrade("data_schema_get")).toBe("prepare");
    expect(accessGrade("data_query_run")).toBe("query");
    expect(accessGrade("data_detail_fetch")).toBe("query");
    expect(accessGrade("data_template_run")).toBe("query");
    expect(accessGrade("data_session_continue")).toBe("prepare");
    expect(accessGrade("data_session_begin")).toBe("ask");

    // Dual-track grant expansion
    expect(expandCanonicalGrantToLegacy("data_query_run")).toContain("lucy_query");
    expect(expandCanonicalGrantToLegacy("data_detail_fetch")).toContain("lucy_fetch_detail");
  });

  it("registers data_modeling_status and data_modeling_preview with module-conditional metadata and whitelist aliases", () => {
    const status = resolveToolOrAlias("data_modeling_status")?.entry;
    const preview = resolveToolOrAlias("data_modeling_preview")?.entry;
    const handoff = resolveToolOrAlias("data_handoff_prepare")?.entry;

    expect(status).toMatchObject({
      capabilityId: "cap.data.modeling.status.get",
      canonicalName: "data_modeling_status",
      domain: "data",
      toolClass: "Meta",
      minLegacyGrant: ["data_modeling_status"],
      legacyAliases: [],
      budgetTier: "none",
      conditional: "data_modeling_flag",
      operationNamespaceId: "op.data.modeling.status.get",
      accessGrade: "prepare",
      paramWhitelistMap: {
        product_id: ["productId"],
        handoff_id: ["handoffId"],
        refresh: ["refresh"]
      }
    });
    expect(preview).toMatchObject({
      capabilityId: "cap.data.modeling.preview.get",
      canonicalName: "data_modeling_preview",
      domain: "data",
      toolClass: "Meta",
      minLegacyGrant: ["data_modeling_preview"],
      legacyAliases: [],
      budgetTier: "none",
      conditional: "data_modeling_flag",
      operationNamespaceId: "op.data.modeling.preview.get",
      accessGrade: "prepare",
      paramWhitelistMap: {
        product_id: ["productId"],
        limit: ["limit"]
      }
    });
    expect(handoff?.paramWhitelistMap?.submit_async).toEqual(["submitAsync"]);

    const normalized = normalizeWhitelistedToolArgs("data_modeling_status", {
      productId: "p001",
      refresh: true
    });
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.args).toEqual({ product_id: "p001", refresh: true });
    }
  });

  it("exposes dual-track metadata and lucy_fetch_detail in admin KNOWN_TOOLS", () => {
    const fetchDetail = KNOWN_TOOLS.find((t) => t.name === "lucy_fetch_detail");
    expect(fetchDetail).toBeDefined();
    expect(fetchDetail?.canonicalName).toBe("data_detail_fetch");
    expect(fetchDetail?.domain).toBe("data");

    const queryTool = KNOWN_TOOLS.find((t) => t.name === "lucy_query");
    expect(queryTool?.canonicalName).toBe("data_query_run");
    expect(queryTool?.capabilityId).toBe("cap.data.query.run");
  });
});
