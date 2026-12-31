import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";
import type { RowGrant } from "../proxy/row-policy";
import type { ConnectionInfo } from "../model";

// ─── Tool registry / schema / reasons ────────────────────────────────────────

const ACCESS_YAML = `roles:
  compile_orders:
    description: compile orders only
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - orders
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - data_query_compile
  compile_orders_all:
    description: compile orders full row
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - orders
          row_access: all
      tools:
        - data_query_compile
  query_orders_all:
    description: query orders full row
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - orders
          row_access: all
      tools:
        - lucy_query
  query_returns:
    description: query returns only
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - returns
          row_access: all
      tools:
        - lucy_query
  compile_catalog_bound:
    description: invalid compile via catalog_bound
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      source_scope: catalog_bound
      tools:
        - data_query_compile
  compile_prefix:
    description: invalid compile via prefix
    permission_model_version: 1
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          prefix: ord
      tools:
        - data_query_compile
  compile_wildcard_names:
    description: invalid compile wildcard names
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - "*"
          row_access: all
      tools:
        - data_query_compile
  compile_whole_schema:
    description: invalid compile whole schema selector
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          row_access: all
      tools:
        - data_query_compile
  compile_mixed:
    description: invalid compile mixed concrete and prefix selectors
    permission_model_version: 1
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - orders
        - connection: warehouse
          schema: fin
          prefix: ret
      tools:
        - data_query_compile
  compile_wildcard_connections:
    description: invalid compile wildcard connections
    permission_model_version: 2
    allow:
      connections:
        - "*"
      tableSelectors:
        - connection: "*"
          schema: fin
          names:
            - orders
          row_access: all
      tools:
        - data_query_compile
  ordinary_catalog_bound:
    description: ordinary catalog bound role remains valid
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      source_scope: catalog_bound
      tools:
        - lucy_query
  ordinary_prefix:
    description: ordinary v1 prefix role remains valid
    permission_model_version: 1
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          prefix: ord
      tools:
        - lucy_query
users:
  - id: compile_agent
    name: Compile Agent
    enabled: true
    role: compile_orders
    tokens: []
  - id: compile_all_agent
    name: Compile All Agent
    enabled: true
    role: compile_orders_all
    tokens: []
  - id: query_returns_agent
    name: Query Returns Agent
    enabled: true
    role: query_returns
    tokens: []
  - id: m_agent
    name: Cross Role Agent
    enabled: true
    roles:
      - compile_orders
      - query_returns
    tokens: []
  - id: p_widened_agent
    name: Widened Agent
    enabled: true
    roles:
      - compile_orders
      - query_orders_all
    tokens: []
  - id: compile_catalog_bound_agent
    name: Bad Catalog Agent
    enabled: true
    role: compile_catalog_bound
    tokens: []
  - id: compile_prefix_agent
    name: Bad Prefix Agent
    enabled: true
    role: compile_prefix
    tokens: []
  - id: compile_wildcard_names_agent
    name: Bad Names Agent
    enabled: true
    role: compile_wildcard_names
    tokens: []
  - id: compile_whole_schema_agent
    name: Bad Whole Schema Agent
    enabled: true
    role: compile_whole_schema
    tokens: []
  - id: compile_mixed_agent
    name: Bad Mixed Agent
    enabled: true
    role: compile_mixed
    tokens: []
  - id: compile_wildcard_connections_agent
    name: Bad Connections Agent
    enabled: true
    role: compile_wildcard_connections
    tokens: []
  - id: ordinary_catalog_bound_agent
    name: Ordinary Catalog Agent
    enabled: true
    role: ordinary_catalog_bound
    tokens: []
  - id: ordinary_prefix_agent
    name: Ordinary Prefix Agent
    enabled: true
    role: ordinary_prefix
    tokens: []
  - id: legacy_wildcard_agent
    name: Legacy Wildcard Agent
    enabled: true
    tokens: []
    allow:
      connections:
        - warehouse
      tables:
        - fin.orders
      tools:
        - "*"
  - id: legacy_explicit_compile_agent
    name: Legacy Explicit Compile Agent
    enabled: true
    tokens: []
    allow:
      connections:
        - warehouse
      tables:
        - fin.orders
      tools:
        - data_query_compile
        - lucy_query
defaults:
  deny_tools: []
`;

const FIN_SCHEMA_YAML = `tables:
  orders:
    table: fin.orders
    columns:
      - name: region
        type: string
        nullable: false
      - name: amount
        type: number
        nullable: true
  returns:
    table: fin.returns
    columns:
      - name: amount
        type: number
        nullable: true
`;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

let projectRoot = "";
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeAclProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-req0377-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  warehouse:
    driver: mysql
    engine: mysql
    wire_protocol: mysql
    database: fin
    enabled_tables:
      - fin.orders
      - fin.returns
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    FIN_SCHEMA_YAML,
    "utf8"
  );
  return root;
}

async function loadAcl() {
  vi.resetModules();
  return import("../proxy/acl");
}

describe("REQ-0377 T1 — tool registry, schema, error registry", () => {
  it("registers data_query_compile as a canonical-only DataPlane capability with empty legacy aliases", async () => {
    const registry = await import("../mcp/tool-registry");
    const entry = registry.resolveToolOrAlias("data_query_compile");
    expect(entry?.matchedAs).toBe("canonical");
    expect(entry?.entry.capabilityId).toBe("cap.data.query.compile");
    expect(entry?.entry.toolClass).toBe("DataPlane");
    expect(entry?.entry.tableTouching).toBe(true);
    expect(entry?.entry.write).toBeUndefined();
    expect(entry?.entry.legacyAliases).toEqual([]);
    expect(entry?.entry.canonicalOnly).toBe(true);
    expect(registry.expandCanonicalGrantToLegacy("data_query_compile")).toEqual([]);
    // No legacy alias maps to the compile tool.
    expect(registry.resolveToolOrAlias("lucy_compile")).toBeUndefined();
    expect(registry.resolveToolOrAlias("lucy_query")?.entry.canonicalName).toBe("data_query_run");
    expect(registry.resolveToolOrAlias("data_query_compile")?.entry.canonicalName).not.toBe("data_query_explain");
  });

  it("projects canonical-only compile only in canonical mode, never in legacy lists", async () => {
    const profile = await import("../mcp/tool-profile");
    const raw = [
      { name: "data_query_compile", inputSchema: { type: "object" } },
      { name: "data_query_run", inputSchema: { type: "object" } },
      { name: "lucy_query", inputSchema: { type: "object" } }
    ];
    const canonical = profile.projectToolsListForProfile(raw, "canonical").map((t) => t.name);
    expect(canonical).toContain("data_query_compile");
    const legacy = profile.projectToolsListForProfile(raw, "legacy").map((t) => t.name);
    expect(legacy).not.toContain("data_query_compile");
    expect(legacy).toContain("lucy_query");
    const translated = profile.translateIncomingToolCall("data_query_compile", {
      connection_id: "sales",
      measures: ["orders.amount_sum"]
    });
    expect(translated.ok).toBe(true);
    if (translated.ok) {
      expect(translated.executionToolName).toBe("data_query_compile");
      expect(translated.executionArgs).toEqual({
        connection_id: "sales",
        measures: ["orders.amount_sum"]
      });
    }
  });

  it("builds the strict 2020-12 input schema with dynamic limit.maximum", async () => {
    const { buildDataQueryCompileInputSchema } = await import("../compile/tool-schema");
    const schema = buildDataQueryCompileInputSchema({ maxLimit: 1000 }) as Record<string, any>;
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(["connection_id", "measures"]);
    expect(schema.properties.connection_id.pattern).toBe("^[A-Za-z0-9_-]{1,128}$");
    expect(schema.properties.limit).toEqual({ type: "integer", minimum: 1, maximum: 1000 });
    expect(schema.properties.measures.minItems).toBe(1);
    expect(schema.properties.measures.maxItems).toBe(8);
    expect(schema.properties.measures.uniqueItems).toBe(true);
    expect(schema.$defs.ref.pattern).toBe(
      "^[A-Za-z_][A-Za-z0-9_]{0,63}[.][A-Za-z_][A-Za-z0-9_]{0,63}$"
    );
    expect(schema.properties.filters.items.properties.op.enum).toEqual(["eq", "gte", "lt"]);
    expect(schema.properties.order_by.items.properties.direction.enum).toEqual(["asc", "desc"]);
    expect(buildDataQueryCompileInputSchema({ maxLimit: 10000 })).toMatchObject({
      properties: { limit: { maximum: 10000 } }
    });
    expect(() => buildDataQueryCompileInputSchema({ maxLimit: 0 })).toThrow();
    expect(() => buildDataQueryCompileInputSchema({ maxLimit: 1.5 })).toThrow();
  });

  it("default presets, admin template and select-all do not auto-grant data_query_compile", async () => {
    const draft = await import("../../src/lib/rolePermissionDraft");
    expect(draft.READONLY_QA_PRESET).not.toContain("data_query_compile");
    expect(draft.BUSINESS_QA_PRESET).not.toContain("data_query_compile");
    const { LUCY_ADMIN_TOOLS } = await import("../admin/role-templates");
    expect(LUCY_ADMIN_TOOLS).not.toContain("data_query_compile");
    const names = draft.selectAllCandidateToolNames([
      { name: "lucy_query" },
      { name: "data_query_compile" }
    ]);
    expect(names).toEqual(["lucy_query"]);
    expect(draft.matchingPresetName(["data_query_compile"])).toBeNull();
  });

  it("registers the five stable public compile failure reasons in the error/reason registries", async () => {
    const constants = await import("../compile/constants");
    expect(constants.COMPILE_DECISION_REASONS).toEqual([
      "tool_forbidden",
      "invalid_arguments",
      "compile_unsupported",
      "compile_stale",
      "compile_unavailable"
    ]);
    const feedback = await import("../proxy/inquiry-feedback");
    expect(feedback.classifyLocalReasonCategory("tool_forbidden")).toBe("authorization");
    expect(feedback.classifyLocalReasonCategory("invalid_arguments")).toBe("input");
    expect(feedback.classifyLocalReasonCategory("compile_unsupported")).toBe("unsupported");
    expect(feedback.classifyLocalReasonCategory("compile_stale")).toBe("governance");
    expect(feedback.classifyLocalReasonCategory("compile_unavailable")).toBe("availability");
    const traceSpan = await import("../proxy/audit-trace-span");
    expect(traceSpan.mapReasonCode({ decisionReason: "compile_unsupported", outcome: "denied" }).code).not.toBe("unclassified");
    expect(traceSpan.mapReasonCode({ decisionReason: "compile_stale", outcome: "denied" }).code).not.toBe("unclassified");
    expect(traceSpan.mapReasonCode({ decisionReason: "compile_unavailable", outcome: "error" }).code).not.toBe("unclassified");
    const auditClass = await import("../proxy/audit-classification");
    expect(auditClass.classifyErrorCategory({ decisionReason: "compile_unsupported" }).category).toBe("validation_failed");
    expect(auditClass.classifyErrorCategory({ decisionReason: "compile_stale" }).category).toBe("validation_failed");
    expect(auditClass.classifyErrorCategory({ decisionReason: "compile_unavailable", outcome: "error" }).category).toBe("upstream_failed");
  });
});

describe("REQ-0377 T1 — ACL explicit compile grants", () => {
  beforeEach(async () => {
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    projectRoot = await makeAclProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
    projectRoot = "";
  });

  const compileArgs = (source: string, connection = "warehouse") => ({
    connection_id: connection,
    measures: [`${source}.amount_sum`]
  });

  it("allows compile for an explicit concrete role source and lists it only in canonical discovery", async () => {
    const acl = await loadAcl();
    const resolved = await acl.effectivePermissions(identity("compile_agent"));
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.permissions.compileBindings).toEqual([
      expect.objectContaining({
        roleId: "compile_orders",
        connectionId: "warehouse",
        schema: "fin",
        sourceName: "orders"
      })
    ]);
    expect(resolved.permissions.tools).toContain("data_query_compile");
    await expect(
      acl.authorizeAndRewrite(identity("compile_agent"), "data_query_compile", compileArgs("orders"))
    ).resolves.toEqual({ allowed: true });
    const listed = await acl.allowedToolNames(identity("compile_agent"));
    expect(listed).toContain("data_query_compile");
  });

  it("rejects compile for an invisible/unknown target uniformly and for malformed/alias/execution arguments", async () => {
    const acl = await loadAcl();
    await expect(
      acl.authorizeAndRewrite(identity("compile_agent"), "data_query_compile", compileArgs("returns"))
    ).resolves.toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
    await expect(
      acl.authorizeAndRewrite(identity("compile_agent"), "data_query_compile", compileArgs("orders", "other"))
    ).resolves.toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
    await expect(
      acl.authorizeAndRewrite(identity("compile_agent"), "data_query_compile", {
        connection_id: "warehouse",
        measures: ["orders.amount_sum"],
        execute: true
      })
    ).resolves.toEqual({ allowed: false, reason: "invalid_arguments" });
    await expect(
      acl.authorizeAndRewrite(identity("compile_agent"), "data_query_compile", {
        connectionId: "warehouse",
        measures: ["orders.amount_sum"]
      })
    ).resolves.toEqual({ allowed: false, reason: "invalid_arguments" });
    await expect(
      acl.authorizeAndRewrite(identity("compile_agent"), "data_query_compile", {
        connection_id: "warehouse",
        measures: ["orders.amount_sum"],
        dimensions: [{ field: "returns.region" }]
      })
    ).resolves.toEqual({ allowed: false, reason: "compile_unsupported" });
  });

  it("enforces explicit concrete sources: catalog_bound/prefix/wildcard/missing names/mixed all rejected", async () => {
    const acl = await loadAcl();
    for (const userId of [
      "compile_catalog_bound_agent",
      "compile_prefix_agent",
      "compile_wildcard_names_agent",
      "compile_whole_schema_agent",
      "compile_mixed_agent",
      "compile_wildcard_connections_agent"
    ]) {
      const resolved = await acl.effectivePermissions(identity(userId));
      expect(resolved.ok, userId).toBe(false);
      if (!resolved.ok) expect(resolved.reason).toMatch(/^role_resolution_failed:/);
    }
    // Ordinary roles without compile remain valid under the old rules.
    await expect(acl.effectivePermissions(identity("ordinary_catalog_bound_agent"))).resolves.toMatchObject({ ok: true });
    await expect(acl.effectivePermissions(identity("ordinary_prefix_agent"))).resolves.toMatchObject({ ok: true });
  });

  it("legacy role-less allow blocks never yield compile, while other legacy tools are unchanged", async () => {
    const acl = await loadAcl();
    for (const userId of ["legacy_wildcard_agent", "legacy_explicit_compile_agent"]) {
      const resolved = await acl.effectivePermissions(identity(userId));
      expect(resolved.ok, userId).toBe(true);
      if (!resolved.ok) continue;
      expect(resolved.permissions.legacyAllow).toBe(true);
      expect(resolved.permissions.tools).not.toContain("data_query_compile");
      expect(resolved.permissions.capabilities.some((c: { tool: string }) => c.tool === "data_query_compile")).toBe(false);
      expect(resolved.permissions.compileBindings ?? []).toEqual([]);
      const listed = await acl.allowedToolNames(identity(userId));
      expect(listed).not.toContain("data_query_compile");
      expect(listed).toContain("lucy_query");
      await expect(
        acl.authorizeAndRewrite(identity(userId), "data_query_compile", compileArgs("orders"))
      ).resolves.toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
      await expect(
        acl.authorizeAndRewrite(identity(userId), "lucy_query", {
          connectionId: "warehouse",
          measures: ["orders.amount"]
        })
      ).resolves.toEqual({ allowed: true });
    }
  });

  it("isolates cross-role compile/query capabilities (M scenario)", async () => {
    const acl = await loadAcl();
    await expect(
      acl.authorizeAndRewrite(identity("m_agent"), "data_query_compile", compileArgs("orders"))
    ).resolves.toEqual({ allowed: true });
    await expect(
      acl.authorizeAndRewrite(identity("m_agent"), "data_query_compile", compileArgs("returns"))
    ).resolves.toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
    await expect(
      acl.authorizeAndRewrite(identity("m_agent"), "lucy_query", {
        connectionId: "warehouse",
        measures: ["returns.amount"]
      })
    ).resolves.toEqual({ allowed: true });
    const queryOrders = await acl.authorizeAndRewrite(identity("m_agent"), "lucy_query", {
      connectionId: "warehouse",
      measures: ["orders.amount"]
    });
    expect(queryOrders.allowed).toBe(false);
    await expect(
      acl.authorizeAndRewrite(identity("query_returns_agent"), "data_query_compile", compileArgs("returns"))
    ).resolves.toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
    expect(await acl.allowedToolNames(identity("query_returns_agent"))).not.toContain("data_query_compile");
  });

  it("uses effective finalRowsBySource across all capabilities (never compile roles only) and widens to full row", async () => {
    const acl = await loadAcl();
    const east = await acl.effectivePermissions(identity("compile_agent"));
    const widened = await acl.effectivePermissions(identity("p_widened_agent"));
    expect(east.ok && widened.ok).toBe(true);
    if (!east.ok || !widened.ok) return;
    const key = `warehouse\0orders`;
    const eastRows = east.permissions.finalRowsBySource?.[key];
    const widenedRows = widened.permissions.finalRowsBySource?.[key];
    expect(eastRows?.kind).toBe("scoped");
    expect(widenedRows?.kind).toBe("all");
    expect(widened.permissions.compileBindings?.length).toBe(1);
  });

  it("validates compileDisclosure persistence shape and rejects client-injected unknown fields", async () => {
    const { validateRoleShape } = await import("../admin/roles");
    const baseRole = {
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          { connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }
        ],
        tools: ["data_query_compile"]
      }
    };
    expect(validateRoleShape(baseRole).ok).toBe(true);
    const digest = "a".repeat(64);
    const validDisclosure = {
      roleId: "compile_orders",
      sources: {
        "warehouse::orders": {
          connectionId: "warehouse",
          sourceName: "orders",
          grantRevision: 1,
          definitionDigest: digest,
          confirmedAt: "2026-12-31T00:00:00.000Z"
        }
      }
    };
    expect(validateRoleShape({ ...baseRole, compileDisclosure: validDisclosure }).ok).toBe(true);
    expect(
      validateRoleShape({
        ...baseRole,
        compileDisclosure: {
          ...validDisclosure,
          sources: {
            "warehouse::orders": {
              ...validDisclosure.sources["warehouse::orders"],
              rawConstants: ["East"]
            }
          }
        }
      }).ok
    ).toBe(false);
    expect(validateRoleShape({ ...baseRole, compileDisclosure: { roleId: "r", sources: { bad: {} } } }).ok).toBe(false);
    // Compile selectors remain rejected on the admin write shape.
    expect(
      validateRoleShape({
        ...baseRole,
        allow: { ...baseRole.allow, tableSelectors: [{ connection: "warehouse", schema: "fin", prefix: "ord" }] }
      }).ok
    ).toBe(false);
    expect(
      validateRoleShape({
        ...baseRole,
        allow: { ...baseRole.allow, tableSelectors: [{ schema: "fin", names: ["orders"] }] }
      }).ok
    ).toBe(false);
    expect(
      validateRoleShape({
        ...baseRole,
        allow: { ...baseRole.allow, tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["*"] }] }
      }).ok
    ).toBe(false);
  });
});

// ─── Disclosure digest & row eligibility ─────────────────────────────────────

const baseDefinition = () => ({
  engine: "doris" as const,
  instanceId: "inst_1",
  catalog: "internal",
  database: "demo_db",
  table: "orders",
  tableType: "BASE TABLE",
  evidenceKind: "doris_fe_internal" as const,
  columns: [
    { name: "region", type: "varchar(32)", visible: true },
    { name: "amount", type: "decimal(12,2)", visible: true },
    { name: "internal_note", type: "varchar(64)", visible: false }
  ],
  measures: [{ name: "amount_sum", column: "amount", aggregation: "SUM" as const }],
  partitionKeys: [],
  rowPredicate: {
    kind: "column_eq" as const,
    column: "region",
    valueType: "string" as const,
    value: "East"
  }
});

describe("REQ-0377 T1 — compile disclosure core", () => {
  it("computes a stable canonical SHA-256 digest independent of set ordering and non-semantic fields", async () => {
    const { computeCompileDefinitionDigest } = await import("../compile/disclosure");
    const base = computeCompileDefinitionDigest(baseDefinition());
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    const reordered = baseDefinition();
    reordered.columns = [...reordered.columns].reverse();
    reordered.measures = [...reordered.measures].reverse();
    // Extra fields not in the snapshot (description / sync time / publish seq) cannot affect the digest.
    const withNoise = { ...baseDefinition(), description: "changed", syncSeq: 99, publishedVersion: "pub-999" } as any;
    expect(computeCompileDefinitionDigest(reordered)).toBe(base);
    expect(computeCompileDefinitionDigest(withNoise)).toBe(base);
    expect(
      computeCompileDefinitionDigest({
        ...baseDefinition(),
        measures: [{ name: "amount_sum", column: "amount_v2", aggregation: "SUM" }]
      })
    ).not.toBe(base);
    expect(
      computeCompileDefinitionDigest({
        ...baseDefinition(),
        rowPredicate: { kind: "column_eq", column: "region", valueType: "string", value: "West" }
      })
    ).not.toBe(base);
    expect(
      computeCompileDefinitionDigest({ ...baseDefinition(), rowPredicate: { kind: "full_row" } })
    ).not.toBe(base);
    expect(computeCompileDefinitionDigest({ ...baseDefinition(), table: "orders_v2" })).not.toBe(base);
    expect(
      computeCompileDefinitionDigest({
        ...baseDefinition(),
        columns: baseDefinition().columns.map((c) =>
          c.name === "internal_note" ? { ...c, visible: true } : c
        )
      })
    ).not.toBe(base);
  });

  it("accepts only full-row or one visible-column = approved static scalar disclosure", async () => {
    const { evaluateCompileRowDisclosure } = await import("../compile/disclosure");
    const policy = {
      visibleColumns: ["region", "amount"],
      isConstantDisclosable: (column: string, value: string | number | boolean) =>
        column === "region" && value === "East"
    };
    expect(evaluateCompileRowDisclosure({ kind: "all" }, policy)).toEqual({
      ok: true,
      predicate: { kind: "full_row" }
    });
    const east: RowGrant = {
      kind: "scoped",
      digest: "d",
      predicates: [{ field: "region", sourceName: "orders", op: "eq", value: "East" }],
      orArms: [[{ field: "region", sourceName: "orders", op: "eq", value: "East" }]]
    };
    expect(evaluateCompileRowDisclosure(east, policy)).toEqual({
      ok: true,
      predicate: { kind: "column_eq", column: "region", valueType: "string", value: "East" }
    });

    // Missing row-scope record is never assumed to be full row.
    expect(evaluateCompileRowDisclosure(undefined, policy)).toMatchObject({
      ok: false,
      reason: "compile_unsupported"
    });

    // Disjunction East OR West.
    const westPred = { field: "region", sourceName: "orders", op: "eq" as const, value: "West" };
    const orGrant: RowGrant = {
      kind: "scoped",
      digest: "d2",
      predicates: [...east.predicates, westPred],
      orArms: [[east.predicates[0]!], [westPred]]
    };
    expect(evaluateCompileRowDisclosure(orGrant, policy)).toMatchObject({
      ok: false,
      detail: "complex_disjunction"
    });

    // Non-visible column.
    const hidden: RowGrant = {
      kind: "scoped",
      digest: "d3",
      predicates: [{ field: "internal_note", sourceName: "orders", op: "eq", value: "x" }],
      orArms: [[{ field: "internal_note", sourceName: "orders", op: "eq", value: "x" }]]
    };
    expect(evaluateCompileRowDisclosure(hidden, policy)).toMatchObject({
      ok: false,
      detail: "row_predicate_column_not_visible"
    });

    // Personal constraint private value by default.
    const personal = [{ field: "region", sourceName: "orders", op: "eq" as const, value: "East" }];
    expect(
      evaluateCompileRowDisclosure(east, {
        ...policy,
        visibleColumns: ["region", "amount"],
        personalConstraints: personal
      })
    ).toMatchObject({ ok: false, detail: "personal_constraint_private_values" });

    // Unapproved constant.
    expect(
      evaluateCompileRowDisclosure(east, {
        visibleColumns: ["region", "amount"],
        isConstantDisclosable: () => false
      })
    ).toMatchObject({ ok: false, detail: "row_predicate_constant_not_approved" });

    // Unprovable normalization: in/not_in or multiple predicates in one arm.
    const inGrant: RowGrant = {
      kind: "scoped",
      digest: "d4",
      predicates: [{ field: "region", sourceName: "orders", op: "in", values: ["East"] }],
      orArms: [[{ field: "region", sourceName: "orders", op: "in", values: ["East"] }]]
    };
    expect(evaluateCompileRowDisclosure(inGrant, policy)).toMatchObject({
      ok: false,
      detail: "row_predicate_operator_unsupported"
    });
    const multi: RowGrant = {
      kind: "scoped",
      digest: "d5",
      predicates: [
        { field: "region", sourceName: "orders", op: "eq", value: "East" },
        { field: "amount", sourceName: "orders", op: "eq", value: 1 }
      ],
      orArms: [[
        { field: "region", sourceName: "orders", op: "eq", value: "East" },
        { field: "amount", sourceName: "orders", op: "eq", value: 1 }
      ]]
    };
    expect(evaluateCompileRowDisclosure(multi, policy)).toMatchObject({
      ok: false,
      detail: "multiple_predicates_unsupported"
    });
  });

  it("matches the confirmation against CURRENT effective finalRows, rejecting widening to full row as compile_stale", async () => {
    const disclosure = await import("../compile/disclosure");
    const policy = {
      visibleColumns: ["region", "amount"],
      isConstantDisclosable: (column: string, value: string | number | boolean) =>
        column === "region" && value === "East"
    };
    const eastGrant: RowGrant = {
      kind: "scoped",
      digest: "d",
      predicates: [{ field: "region", sourceName: "orders", op: "eq", value: "East" }],
      orArms: [[{ field: "region", sourceName: "orders", op: "eq", value: "East" }]]
    };
    const row = disclosure.evaluateCompileRowDisclosure(eastGrant, policy);
    expect(row.ok).toBe(true);
    if (!row.ok) return;
    const withoutPredicate = baseDefinition();
    delete (withoutPredicate as any).rowPredicate;
    const eastDigest = disclosure.computeCompileDefinitionDigest({
      ...withoutPredicate,
      rowPredicate: row.predicate
    } as any);
    const record = disclosure.confirmCompileDisclosureSource(undefined, {
      roleId: "compile_orders",
      connectionId: "warehouse",
      sourceName: "orders",
      definitionDigest: eastDigest,
      confirmedAt: "2026-12-31T00:00:00.000Z"
    });
    const saved = disclosure.getCompileDisclosureRecord(record, "warehouse", "orders");
    expect(
      disclosure.evaluateCompileSourceDisclosure({
        finalRows: eastGrant,
        rowPolicy: policy,
        definition: withoutPredicate,
        record: saved
      })
    ).toMatchObject({ ok: true, definitionDigest: eastDigest });
    // Another effective capability widens the same source to full row → never narrow back to East.
    expect(
      disclosure.evaluateCompileSourceDisclosure({
        finalRows: { kind: "all" },
        rowPolicy: policy,
        definition: withoutPredicate,
        record: saved
      })
    ).toEqual({ ok: false, reason: "compile_stale", detail: "definition_mismatch" });
  });

  it("persists digests only, tracks monotonic revisions, and keeps restored old definitions stale after invalidation", async () => {
    const disclosure = await import("../compile/disclosure");
    const digestEast = "a".repeat(64);
    const digestFull = "b".repeat(64);
    let record = disclosure.confirmCompileDisclosureSource(undefined, {
      roleId: "compile_orders",
      connectionId: "warehouse",
      sourceName: "orders",
      definitionDigest: digestEast,
      confirmedAt: "2026-12-31T00:00:00.000Z"
    });
    const key = disclosure.compileSourceKey("warehouse", "orders");
    expect(record.roleId).toBe("compile_orders");
    expect(record.sources[key]).toEqual({
      connectionId: "warehouse",
      sourceName: "orders",
      grantRevision: 1,
      definitionDigest: digestEast,
      confirmedAt: "2026-12-31T00:00:00.000Z"
    });
    // No plaintext constants or credentials in the confirmation record.
    expect(JSON.stringify(record)).not.toContain("East");
    expect(JSON.stringify(record)).not.toContain("password");

    expect(
      disclosure.evaluateCompileDisclosureBinding({
        record: disclosure.getCompileDisclosureRecord(record, "warehouse", "orders"),
        currentDigest: digestEast
      })
    ).toMatchObject({ ok: true, status: "valid" });
    expect(
      disclosure.evaluateCompileDisclosureBinding({
        record: disclosure.getCompileDisclosureRecord(record, "warehouse", "orders"),
        currentDigest: digestFull
      })
    ).toEqual({ ok: false, reason: "compile_stale", detail: "definition_mismatch" });
    expect(
      disclosure.evaluateCompileDisclosureBinding({ record: undefined, currentDigest: digestEast })
    ).toEqual({ ok: false, reason: "compile_stale", detail: "missing_confirmation" });

    // Substantial change recorded; restoring the old digest STILL requires re-confirmation.
    record = disclosure.invalidateCompileDisclosureSource(record, {
      connectionId: "warehouse",
      sourceName: "orders",
      reason: "definition_changed",
      invalidatedDigest: digestFull,
      at: "2026-12-31T01:00:00.000Z"
    });
    expect(record.sources[key]?.grantRevision).toBe(2);
    expect(record.sources[key]?.invalidatedAt).toBe("2026-12-31T01:00:00.000Z");
    expect(
      disclosure.evaluateCompileDisclosureBinding({
        record: disclosure.getCompileDisclosureRecord(record, "warehouse", "orders"),
        currentDigest: digestEast
      })
    ).toEqual({ ok: false, reason: "compile_stale", detail: "confirmation_invalidated" });

    // Re-confirmation clears invalidation and advances the revision.
    record = disclosure.confirmCompileDisclosureSource(record, {
      roleId: "compile_orders",
      connectionId: "warehouse",
      sourceName: "orders",
      definitionDigest: digestFull,
      confirmedAt: "2026-12-31T02:00:00.000Z"
    });
    expect(record.sources[key]?.grantRevision).toBe(3);
    expect(record.sources[key]?.invalidatedAt).toBeUndefined();
    expect(
      disclosure.evaluateCompileDisclosureBinding({
        record: disclosure.getCompileDisclosureRecord(record, "warehouse", "orders"),
        currentDigest: digestFull
      })
    ).toMatchObject({ ok: true });

    // Revocation deletes the binding.
    record = disclosure.revokeCompileDisclosureSource(record, "warehouse", "orders");
    expect(record.sources[key]).toBeUndefined();
  });
});

// ─── T2a: base-table evidence & routing ──────────────────────────────────────

const INSTANCE = "inst_req0377";
const T0 = Date.parse("2026-12-31T00:00:00.000Z");

function makeEvidence(overrides: Partial<any> = {}): any {
  const tuple = {
    instanceId: INSTANCE,
    connectionId: "sales",
    catalog: "",
    schema: "demo_db",
    table: "daily"
  };
  const evidenceKind = overrides.evidenceKind ?? "mysql_information_schema";
  return {
    ...tuple,
    mappingFingerprint: "",
    tableType: "BASE TABLE",
    evidenceKind,
    partitionKeys: [],
    observedAt: new Date(T0).toISOString(),
    syncSeq: 10,
    syncStatus: "complete",
    ...overrides
  };
}

async function fingerprintEvidence(evidence: any): Promise<any> {
  const { computeCompileMappingFingerprint } = await import("../compile/evidence");
  return {
    ...evidence,
    mappingFingerprint: computeCompileMappingFingerprint({
      instanceId: evidence.instanceId,
      connectionId: evidence.connectionId,
      catalog: evidence.catalog,
      schema: evidence.schema,
      table: evidence.table,
      evidenceKind: evidence.evidenceKind
    })
  };
}

describe("REQ-0377 T2a — v2 evidence snapshot & sidecar write rules", () => {
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "req0377-evidence-"));
  });
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  it("reads exact case-sensitive tuples only and never falls back case-insensitively", async () => {
    const sidecar = await import("../object-types-sidecar");
    const e = await fingerprintEvidence(makeEvidence({ table: "Orders" }));
    const written = await sidecar.recordCompileEvidenceSnapshot(root, {
      scope: { instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db" },
      entries: [e],
      syncSeq: 10,
      syncStatus: "complete",
      now: () => T0
    });
    expect(written.written).toBe(true);
    const exact = await sidecar.readCompileEvidenceSnapshot(root, {
      instanceId: INSTANCE,
      connectionId: "sales",
      catalog: "",
      schema: "demo_db",
      table: "Orders"
    });
    expect(exact.state).toBe("found");
    for (const bad of [
      { ...{ instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db" }, table: "orders" },
      { ...{ instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "DEMO_DB" }, table: "Orders" },
      { ...{ instanceId: INSTANCE, connectionId: "SALES", catalog: "", schema: "demo_db" }, table: "Orders" },
      { ...{ instanceId: "other_inst", connectionId: "sales", catalog: "", schema: "demo_db" }, table: "Orders" }
    ]) {
      const result = await sidecar.readCompileEvidenceSnapshot(root, bad);
      expect(result.state).toBe("missing");
    }
  });

  it("only complete, non-empty, non-paginated syncs establish evidence; partial/paginated/empty/failed/older never overwrite newer valid state", async () => {
    const sidecar = await import("../object-types-sidecar");
    const scope = { instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db" };
    const base = await fingerprintEvidence(makeEvidence({ tableType: "BASE TABLE" }));
    await expect(
      sidecar.recordCompileEvidenceSnapshot(root, {
        scope,
        entries: [base],
        syncSeq: 10,
        syncStatus: "complete"
      })
    ).resolves.toMatchObject({ written: true });

    // Partial and paginated responses never overwrite or invalidate valid state.
    for (const input of [
      { entries: [await fingerprintEvidence(makeEvidence({ tableType: "VIEW" }))], syncSeq: 20, syncStatus: "partial" as const },
      { entries: [await fingerprintEvidence(makeEvidence({ tableType: "VIEW" }))], syncSeq: 20, syncStatus: "complete" as const, paginated: true }
    ]) {
      await expect(
        sidecar.recordCompileEvidenceSnapshot(root, { scope, ...input })
      ).resolves.toMatchObject({ written: false });
    }
    const still = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "daily" });
    expect(still.state).toBe("found");
    if (still.state === "found") {
      expect(still.evidence.tableType).toBe("BASE TABLE");
      expect(still.evidence.invalidatedAt).toBeUndefined();
    }

    // A failed sync explicitly blocks old evidence (without writing a new snapshot).
    await expect(
      sidecar.recordCompileEvidenceSnapshot(root, {
        scope,
        entries: [await fingerprintEvidence(makeEvidence({ tableType: "VIEW" }))],
        syncSeq: 20,
        syncStatus: "failed"
      })
    ).resolves.toMatchObject({ written: false });
    const failed = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "daily" });
    expect(failed.state === "found" && failed.evidence.invalidationReason).toBe("sync_failed");

    // Restore valid state with a newer complete sync, then check empty complete sync blocks it.
    const restored = await fingerprintEvidence(makeEvidence({ tableType: "BASE TABLE", observedAt: new Date(T0 + 1000).toISOString() }));
    await sidecar.recordCompileEvidenceSnapshot(root, {
      scope,
      entries: [restored],
      syncSeq: 30,
      syncStatus: "complete"
    });
    await expect(
      sidecar.recordCompileEvidenceSnapshot(root, {
        scope,
        entries: [],
        syncSeq: 40,
        syncStatus: "complete"
      })
    ).resolves.toMatchObject({ written: false });
    const emptied = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "daily" });
    expect(emptied.state === "found" && emptied.evidence.invalidationReason).toBe("empty_complete_sync");

    // Restore again, then an older syncSeq late response is discarded.
    const fresh = await fingerprintEvidence(makeEvidence({ tableType: "BASE TABLE", observedAt: new Date(T0 + 2000).toISOString() }));
    await sidecar.recordCompileEvidenceSnapshot(root, {
      scope,
      entries: [fresh],
      syncSeq: 50,
      syncStatus: "complete"
    });
    const older = await fingerprintEvidence(makeEvidence({ tableType: "VIEW", syncSeq: 5 }));
    await expect(
      sidecar.recordCompileEvidenceSnapshot(root, {
        scope,
        entries: [older],
        syncSeq: 45,
        syncStatus: "complete"
      })
    ).resolves.toMatchObject({ written: false, discardedAsStale: true });
    const afterOld = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "daily" });
    expect(afterOld.state).toBe("found");
    if (afterOld.state === "found") {
      expect(afterOld.evidence.tableType).toBe("BASE TABLE");
      expect(afterOld.evidence.observedAt).toBe(new Date(T0 + 2000).toISOString());
    }
  });

  it("supports explicit invalidation and invalidates entries absent from a newer complete sync", async () => {
    const sidecar = await import("../object-types-sidecar");
    const scope = { instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db" };
    const orders = await fingerprintEvidence(makeEvidence({ table: "orders" }));
    const returns = await fingerprintEvidence(makeEvidence({ table: "returns" }));
    await sidecar.recordCompileEvidenceSnapshot(root, {
      scope,
      entries: [orders, returns],
      syncSeq: 10,
      syncStatus: "complete"
    });

    // Absent from a newer complete sync → invalidated.
    await sidecar.recordCompileEvidenceSnapshot(root, {
      scope,
      entries: [returns],
      syncSeq: 20,
      syncStatus: "complete",
      now: () => T0 + 1000
    });
    const removed = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "orders" });
    expect(removed.state).toBe("found");
    if (removed.state === "found") {
      expect(removed.evidence.invalidatedAt).toBeDefined();
      expect(removed.evidence.syncStatus).toBe("failed");
    }

    // Explicit DDL invalidation blocks immediately.
    const inv = await sidecar.invalidateCompileEvidence(
      root,
      { instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db", table: "returns" },
      { reason: "known_ddl", now: () => T0 + 2000 }
    );
    expect(inv.invalidated).toBe(1);
    const blocked = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "returns" });
    expect(blocked.state === "found" && blocked.evidence.invalidationReason).toBe("known_ddl");

    // A newer complete sync restores valid state.
    const fresh = await fingerprintEvidence(makeEvidence({ table: "returns", observedAt: new Date(T0 + 3000).toISOString(), syncSeq: 30 }));
    await sidecar.recordCompileEvidenceSnapshot(root, {
      scope,
      entries: [fresh],
      syncSeq: 30,
      syncStatus: "complete",
      now: () => T0 + 3000
    });
    const restored = await sidecar.readCompileEvidenceSnapshot(root, { ...scope, table: "returns" });
    expect(restored.state).toBe("found");
    if (restored.state === "found") {
      expect(restored.evidence.invalidatedAt).toBeUndefined();
      expect(restored.evidence.syncStatus).toBe("complete");
    }
  });

  it("treats old v1 sidecar entries and corrupt files as unverified (compile_unavailable)", async () => {
    const sidecar = await import("../object-types-sidecar");
    const evidenceModule = await import("../compile/evidence");
    await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
    await writeFile(
      path.join(root, ".ktx-ui", "object-types.json"),
      JSON.stringify({
        version: 1,
        entries: {
          sales: {
            demo_db: {
              generation: 1,
              observedAt: new Date(T0).toISOString(),
              tables: {
                daily: {
                  objectType: "BASE TABLE",
                  evidence: { source: "catalog", confidence: "high", observedAt: new Date(T0).toISOString() }
                }
              }
            }
          }
        }
      }),
      "utf8"
    );
    const legacy = await sidecar.readCompileEvidenceSnapshot(root, {
      instanceId: INSTANCE,
      connectionId: "sales",
      catalog: "",
      schema: "demo_db",
      table: "daily"
    });
    expect(legacy.state).toBe("legacy_unverified");
    const evaluated = evidenceModule.evaluateBaseTableEvidence({
      lookup: legacy,
      expected: { instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db", table: "daily" },
      nowMs: T0 + 1000
    });
    expect(evaluated).toMatchObject({ ok: false, reason: "compile_unavailable" });

    await writeFile(path.join(root, ".ktx-ui", "object-types.json"), "{corrupt", "utf8");
    const corrupt = await sidecar.readCompileEvidenceSnapshot(root, {
      instanceId: INSTANCE,
      connectionId: "sales",
      catalog: "",
      schema: "demo_db",
      table: "daily"
    });
    expect(corrupt.state).toBe("corrupt");
    expect(
      evidenceModule.evaluateBaseTableEvidence({
        lookup: corrupt,
        expected: { instanceId: INSTANCE, connectionId: "sales", catalog: "", schema: "demo_db", table: "daily" }
      })
    ).toMatchObject({ ok: false, reason: "compile_unavailable" });
  });
});

describe("REQ-0377 T2a — evidence freshness, type proof & routing", () => {
  const expected = {
    instanceId: INSTANCE,
    connectionId: "sales",
    catalog: "",
    schema: "demo_db",
    table: "daily"
  };

  async function foundLookup(overrides: Partial<any> = {}) {
    const e = await fingerprintEvidence(makeEvidence(overrides));
    return { state: "found" as const, evidence: e };
  }

  it("enforces 0 <= age < 24h, future clock, and exposes a 20h refresh warning", async () => {
    const { evaluateBaseTableEvidence } = await import("../compile/evidence");
    const lookup = await foundLookup();
    const at = (ms: number) => evaluateBaseTableEvidence({ lookup, expected, nowMs: T0 + ms });

    expect(at(0)).toMatchObject({ ok: true, needsRefreshWarning: false });
    expect(at(20 * 60 * 60 * 1000 - 1)).toMatchObject({ ok: true, needsRefreshWarning: false });
    const warned = at(20 * 60 * 60 * 1000);
    expect(warned).toMatchObject({
      ok: true,
      needsRefreshWarning: true,
      lastSuccessAt: new Date(T0).toISOString()
    });
    if (warned.ok) expect(warned.refreshHint).toContain(new Date(T0).toISOString());
    expect(at(24 * 60 * 60 * 1000 - 1)).toMatchObject({ ok: true, needsRefreshWarning: true });
    expect(at(-1)).toMatchObject({ ok: false, reason: "compile_unavailable" });
    expect(at(24 * 60 * 60 * 1000)).toMatchObject({
      ok: false,
      reason: "compile_unavailable",
      detail: "evidence_expired"
    });
    expect(
      evaluateBaseTableEvidence({
        lookup: { state: "missing" },
        expected,
        nowMs: T0
      })
    ).toMatchObject({ ok: false, reason: "compile_unavailable" });
    expect(
      evaluateBaseTableEvidence({
        lookup: await foundLookup({ syncStatus: "partial" }),
        expected,
        nowMs: T0
      })
    ).toMatchObject({ ok: false, reason: "compile_unavailable" });
    expect(
      evaluateBaseTableEvidence({
        lookup: await foundLookup({ invalidatedAt: new Date(T0).toISOString(), invalidationReason: "ddl" }),
        expected,
        nowMs: T0
      })
    ).toMatchObject({ ok: false, reason: "compile_unavailable" });
  });

  it("accepts only ordinary base tables and prioritizes compile_stale on confirmed type/mapping change", async () => {
    const { evaluateBaseTableEvidence } = await import("../compile/evidence");
    for (const tableType of ["VIEW", "MATERIALIZED VIEW", "UNKNOWN"]) {
      expect(
        evaluateBaseTableEvidence({
          lookup: await foundLookup({ tableType }),
          expected,
          nowMs: T0
        })
      ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    }
    // Confirmed type changed (fresh evidence) → compile_stale takes priority.
    expect(
      evaluateBaseTableEvidence({
        lookup: await foundLookup({ tableType: "VIEW" }),
        expected,
        confirmed: { tableType: "BASE TABLE" },
        nowMs: T0
      })
    ).toMatchObject({ ok: false, reason: "compile_stale", detail: "confirmed_table_type_changed" });
    const lookup = await foundLookup();
    if (lookup.evidence) {
      expect(
        evaluateBaseTableEvidence({
          lookup,
          expected,
          confirmed: { mappingFingerprint: "c".repeat(64) },
          nowMs: T0
        })
      ).toMatchObject({ ok: false, reason: "compile_stale", detail: "confirmed_mapping_changed" });
    }
    // Mapping tuple / fingerprint conflict.
    expect(
      evaluateBaseTableEvidence({
        lookup,
        expected: { ...expected, catalog: "def" },
        nowMs: T0
      })
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "mapping_conflict" });
    const wrongFingerprint = { state: "found" as const, evidence: { ...lookup.evidence, mappingFingerprint: "f".repeat(64) } };
    expect(
      evaluateBaseTableEvidence({ lookup: wrongFingerprint, expected, nowMs: T0 })
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "mapping_fingerprint_conflict" });
  });

  it("proves Doris internal/external evidence and requires HMS kind + single proven date partition key for external tables", async () => {
    const { evaluateBaseTableEvidence } = await import("../compile/evidence");
    const internalExpected = { ...expected, catalog: "internal" };
    const internal = await foundLookup({ catalog: "internal", evidenceKind: "doris_fe_internal" });
    expect(evaluateBaseTableEvidence({ lookup: internal, expected: internalExpected, nowMs: T0 })).toMatchObject({ ok: true });
    const wrongInternalCatalog = await foundLookup({ catalog: "hive", evidenceKind: "doris_fe_internal" });
    expect(
      evaluateBaseTableEvidence({ lookup: wrongInternalCatalog, expected: internalExpected, nowMs: T0 })
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });

    const externalExpected = { ...expected, catalog: "hive" };
    const externalBase = {
      catalog: "hive",
      evidenceKind: "doris_fe_hms_external",
      hmsTableKind: "MANAGED_TABLE",
      partitionKeys: [{ name: "dt", type: "date", position: 0, dateFormatProof: "date_type" }]
    };
    expect(
      evaluateBaseTableEvidence({
        lookup: await foundLookup(externalBase),
        expected: externalExpected,
        nowMs: T0
      })
    ).toMatchObject({ ok: true });
    for (const overrides of [
      { hmsTableKind: "VIRTUAL_VIEW" },
      { hmsTableKind: undefined },
      { partitionKeys: [] },
      { partitionKeys: [{ name: "dt", type: "string", position: 0, dateFormatProof: "unproven" }] },
      { partitionKeys: [
        { name: "dt", type: "date", position: 0, dateFormatProof: "date_type" },
        { name: "hr", type: "int", position: 1, dateFormatProof: "unproven" }
      ] }
    ]) {
      expect(
        evaluateBaseTableEvidence({
          lookup: await foundLookup({ ...externalBase, ...overrides }),
          expected: externalExpected,
          nowMs: T0
        })
      ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    }
  });

  it("routes Doris internal/external via FE MySQL protocol and MySQL 8.4 as two-part targets", async () => {
    const { resolveCompileTargetRouting } = await import("../compile/evidence");
    const route = async (
      connection: Partial<ConnectionInfo>,
      evidenceOverrides: Partial<any>
    ) => {
      const evidence = await fingerprintEvidence(makeEvidence(evidenceOverrides));
      return resolveCompileTargetRouting({
        connection: {
          id: connection.id ?? "conn",
          engine: connection.engine,
          database: connection.database,
          ...(connection.catalog ? { catalog: connection.catalog } : {}),
          ...(connection.driver ? { driver: connection.driver } : {}),
          ...(connection.wireProtocol ? { wireProtocol: connection.wireProtocol } : {}),
          ...(connection.origin ? { origin: connection.origin } : {})
        },
        instanceId: INSTANCE,
        evidence
      });
    };

    const internal = await route(
      { id: "doris-main", engine: "doris", database: "internal.demo_db", wireProtocol: "mysql" },
      { catalog: "internal", evidenceKind: "doris_fe_internal" }
    );
    expect(internal).toMatchObject({
      ok: true,
      dialect: "doris",
      transport: "fe_mysql",
      routingMarker: "doris_internal",
      catalog: "internal",
      database: "demo_db",
      table: "daily",
      physicalTable: "internal.demo_db.daily",
      segments: ["internal", "demo_db", "daily"]
    });

    const external = await route(
      { id: "hive-1", engine: "doris", database: "hive.demo_db", wireProtocol: "mysql" },
      {
        catalog: "hive",
        evidenceKind: "doris_fe_hms_external",
        hmsTableKind: "MANAGED_TABLE",
        partitionKeys: [{ name: "dt", type: "date", position: 0, dateFormatProof: "date_type" }]
      }
    );
    expect(external).toMatchObject({
      ok: true,
      dialect: "doris",
      transport: "fe_mysql",
      routingMarker: "doris_external",
      physicalTable: "hive.demo_db.daily"
    });
    if (external.ok) expect(external.transport).not.toBe("hs2");

    const hiveJd = await route(
      { id: "hive-jd", engine: "doris", database: "demo_db", catalog: "hive_jd", wireProtocol: "mysql" },
      {
        catalog: "hive_jd",
        evidenceKind: "doris_fe_hms_external",
        hmsTableKind: "EXTERNAL_TABLE",
        partitionKeys: [{ name: "dt", type: "string", position: 0, dateFormatProof: "yyyy_mm_dd_string" }]
      }
    );
    expect(hiveJd).toMatchObject({ ok: true, physicalTable: "hive_jd.demo_db.daily" });

    const mysql = await route(
      { id: "sales-y", engine: "mysql", database: "demo_db", wireProtocol: "mysql" },
      { catalog: "", evidenceKind: "mysql_information_schema" }
    );
    expect(mysql).toEqual({
      ok: true,
      dialect: "mysql",
      transport: "mysql",
      routingMarker: "mysql",
      instanceId: INSTANCE,
      connectionId: "sales-y",
      catalog: null,
      database: "demo_db",
      table: "daily",
      physicalTable: "demo_db.daily",
      segments: ["demo_db", "daily"],
      evidenceKind: "mysql_information_schema",
      mappingFingerprint: expect.any(String)
    });

    // Connection name never decides the engine; wire protocol alone never decides it.
    const namedDorisButMysql = await route(
      { id: "doris-main", engine: "mysql", database: "demo_db", wireProtocol: "mysql" },
      { catalog: "", evidenceKind: "mysql_information_schema" }
    );
    expect(namedDorisButMysql).toMatchObject({ ok: true, dialect: "mysql" });
    expect(
      await route(
        { id: "sales-y", database: "demo_db", wireProtocol: "mysql" },
        { catalog: "", evidenceKind: "mysql_information_schema" }
      )
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "missing_engine_mapping" });

    // Unsupported engines, missing explicit external catalog mapping, and HS2 connections are rejected.
    expect(
      await route(
        { id: "pg", engine: "postgres", database: "demo_db" },
        { catalog: "internal", evidenceKind: "doris_fe_internal" }
      )
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      await route(
        { id: "hive-x", engine: "doris", database: "demo_db", wireProtocol: "mysql" },
        {
          catalog: "hive",
          evidenceKind: "doris_fe_hms_external",
          hmsTableKind: "MANAGED_TABLE",
          partitionKeys: [{ name: "dt", type: "date", position: 0, dateFormatProof: "date_type" }]
        }
      )
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "missing_external_catalog_mapping" });
    expect(
      await route(
        { id: "hive-1", engine: "doris", database: "hive.demo_db", wireProtocol: "mysql", origin: "hive" },
        { catalog: "hive", evidenceKind: "doris_fe_hms_external" }
      )
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "hive_service_not_compile_target" });
    expect(
      await route(
        { id: "sales-y", engine: "mysql", database: "other_db" },
        { catalog: "", evidenceKind: "mysql_information_schema" }
      )
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "schema_mapping_conflict" });
  });
});

// ─── live-tables writer integration ──────────────────────────────────────────

function okSql(rows: unknown[]) {
  return {
    ok: true,
    exitCode: 0,
    stdout: JSON.stringify({ rows }),
    stderr: "",
    latencyMs: 5,
    command: "ktx sql",
    args: [],
    json: { rows }
  };
}

describe("REQ-0377 T2a — live-tables complete sync writes evidence; paginated sync does not overwrite", () => {
  let root = "";
  const previousInstance = process.env.LUCY_SEMANTIC_INSTANCE_ID;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "req0377-live-"));
    process.env.LUCY_SEMANTIC_INSTANCE_ID = "inst_live_test";
  });
  afterEach(async () => {
    if (previousInstance === undefined) delete process.env.LUCY_SEMANTIC_INSTANCE_ID;
    else process.env.LUCY_SEMANTIC_INSTANCE_ID = previousInstance;
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  it("records complete non-paginated table lists and never lets a paginated read overwrite", async () => {
    const { createSqlLiveTableProvider } = await import("../live-tables");
    const { readCompileEvidenceSnapshot } = await import("../object-types-sidecar");
    const { evaluateBaseTableEvidence } = await import("../compile/evidence");
    const runSql = vi.fn();
    let nowMs = T0;
    const provider = createSqlLiveTableProvider({
      readConnectionsImpl: async () => ([
        {
          id: "sales",
          driver: "mysql",
          engine: "mysql",
          wireProtocol: "mysql",
          database: "demo_db",
          schemas: ["demo_db"],
          enabledTables: ["demo_db.orders"]
        }
      ]),
      runSqlImpl: runSql as any,
      now: () => nowMs
    });

    runSql.mockResolvedValueOnce(okSql([["orders", "BASE TABLE", ""]]));
    const full = await provider.listTables({
      projectRoot: root,
      connectionId: "sales",
      schema: "demo_db",
      generation: 1,
      purpose: "automatic"
    } as any);
    expect(full.status).toBe("ok");

    const lookup = await readCompileEvidenceSnapshot(root, {
      instanceId: "inst_live_test",
      connectionId: "sales",
      catalog: "",
      schema: "demo_db",
      table: "orders"
    });
    expect(lookup.state).toBe("found");
    const evaluated = evaluateBaseTableEvidence({
      lookup,
      expected: {
        instanceId: "inst_live_test",
        connectionId: "sales",
        catalog: "",
        schema: "demo_db",
        table: "orders"
      },
      nowMs: T0 + 1000
    });
    expect(evaluated).toMatchObject({ ok: true, status: "verified" });

    // A later paginated read returns VIEW shape; it must not overwrite valid evidence.
    nowMs = T0 + 60_000;
    runSql.mockResolvedValueOnce(okSql([["orders", "VIEW", ""], ["next_table", "BASE TABLE", ""]]));
    const paged = await provider.listTables({
      projectRoot: root,
      connectionId: "sales",
      schema: "demo_db",
      generation: 2,
      purpose: "automatic",
      pagination: { limit: 1 }
    } as any);
    expect(paged.status).toBe("ok");
    const afterPaged = await readCompileEvidenceSnapshot(root, {
      instanceId: "inst_live_test",
      connectionId: "sales",
      catalog: "",
      schema: "demo_db",
      table: "orders"
    });
    expect(afterPaged.state).toBe("found");
    if (afterPaged.state === "found") {
      expect(afterPaged.evidence.tableType).toBe("BASE TABLE");
      expect(afterPaged.evidence.observedAt).toBe(new Date(T0).toISOString());
    }
  });
});
