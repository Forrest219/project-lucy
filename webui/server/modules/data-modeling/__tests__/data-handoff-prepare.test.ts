import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TOOL_REGISTRY,
  getActiveToolRegistry,
  isToolVisibleInRegistry,
  resolveToolOrAlias
} from "../../../mcp/tool-registry.js";
import { projectToolsListForProfile } from "../../../mcp/tool-profile.js";
import { expandTemplate, LUCY_ADMIN_TOOLS } from "../../../admin/role-templates.js";
import type { AccessLogEntry } from "../../../proxy/audit.js";
import type { EffectivePermissions, SourceMapEntry, SourceMapState } from "../../../proxy/acl.js";
import {
  KNOWN_EMPTY_EXPECTED_DIGEST,
  serializeLedger,
  sourceKey,
  type ActivatedSnapshot
} from "../../../proxy/field-exposure.js";
import type { Identity } from "../../../proxy/identity.js";
import type { RowGrant } from "../../../proxy/row-policy.js";
import {
  DATA_HANDOFF_PREPARE_TOOL,
  DATA_MODELING_PREVIEW_TOOL,
  DATA_MODELING_STATUS_TOOL,
  HANDOFF_SCHEMA_VERSION,
  isDataModelingEnabled,
  probeDataModelingCapabilities
} from "../config.js";
import {
  executeDataHandoffPrepare,
  scanHandoffForForbiddenSecrets,
  validateHandoffV1Payload,
  type HandoffPrepareDependencies
} from "../handoff.js";
import { MAX_HANDOFF_INTAKE_TIMEOUT_MS } from "../handoff.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS_DIR = path.resolve(__dirname, "../schemas");

function makeIdentity(userId = "u_analyst_01"): Identity {
  return {
    userId,
    tokenLabel: "test-token",
    client: "test-mcp-client",
    tokenHashPrefix: "tok_test"
  };
}

const EMPTY_DIAGNOSTIC = {
  declaredRoleIds: ["finance_region_huadong"],
  steps: [],
  contentRoot: "/tmp/content",
  contentRootSource: "test",
  sourceMapVersion: "sm_test_v1"
};

function makeSourceMap(entries: SourceMapEntry[]): SourceMapState {
  const forward = new Map<string, SourceMapEntry>();
  const reverse = new Map<string, SourceMapEntry>();
  for (const entry of entries) {
    forward.set(`${entry.connectionId.toLowerCase()}\0${entry.sourceName.toLowerCase()}`, entry);
    reverse.set(`${entry.connectionId.toLowerCase()}\0${entry.physicalTable.toLowerCase()}`, entry);
  }
  return {
    forward,
    reverse,
    version: "sm_test_v1",
    loadedAt: Date.now()
  };
}

function makeEmptyExposureSnapshot(
  ledgers: Array<{ conn: string; schema: string; sourceName: string; excluded: string[] }> = [],
  expectedSetUnavailable = false
): ActivatedSnapshot {
  const exposureLedgersBySource = new Map<string, string>();
  const exposureDigestPerSource = new Map<string, string>();
  const expectedSet = new Set<string>();

  for (const item of ledgers) {
    const key = sourceKey(item.conn, item.schema, item.sourceName);
    const yamlText = serializeLedger({
      version: 1,
      source: {
        connectionId: item.conn,
        schema: item.schema,
        sourceName: item.sourceName
      },
      excluded_columns: item.excluded,
      updated_at: "2026-12-22T00:00:00Z"
    });
    exposureLedgersBySource.set(key, yamlText);
    exposureDigestPerSource.set(key, "sha256:test");
    expectedSet.add(key);
  }

  return {
    generationId: "gen_test_1",
    exposureLedgersBySource,
    exposureDigestPerSource,
    expectedSetLoad: expectedSetUnavailable
      ? {
          state: "unavailable",
          set: new Set(),
          digest: null,
          generationId: null,
          reason: "expected_set_corrupt",
          expectedSetRequired: true
        }
      : {
          state: "ready",
          set: expectedSet,
          digest: expectedSet.size === 0 ? KNOWN_EMPTY_EXPECTED_DIGEST : "sha256:expected",
          generationId: "gen_test_1",
          expectedSetRequired: expectedSet.size > 0
        },
    semanticDefinitionView: { generationId: "gen_test_1", digest: "sha256:def" },
    indexConsumptionVersion: { boundGenerationId: "gen_test_1", digest: "sha256:idx" },
    upstreamExecutionGenerationId: "gen_test_1",
    activatedAt: "2026-12-22T00:00:00Z",
    admissionMode: "OPEN"
  };
}

function makePermissions(overrides: Partial<EffectivePermissions> = {}): EffectivePermissions {
  return {
    roleIds: ["finance_region_huadong"],
    tools: [DATA_HANDOFF_PREPARE_TOOL, "data_catalog_list", "data_query_run"],
    tables: ["dataforai.superstore_orders"],
    connections: ["pg-prod"],
    sources: [],
    capabilities: [
      {
        tool: "lucy_query",
        connectionId: "pg-prod",
        schema: "dataforai",
        sourceName: "superstore_orders",
        physicalTable: "dataforai.superstore_orders",
        rowGrant: { kind: "all" }
      }
    ],
    metaTools: [DATA_HANDOFF_PREPARE_TOOL],
    opsTools: [],
    opsGrants: [],
    capabilityDigest: "cap_test",
    sourceMapVersion: "sm_test_v1",
    snapshotHash: "snap_test",
    rolesJson: [],
    resolvedJson: {},
    legacyAllow: false,
    ...overrides
  };
}

function makeBaseDeps(overrides: Partial<HandoffPrepareDependencies> = {}): {
  deps: HandoffPrepareDependencies;
  auditEntries: AccessLogEntry[];
} {
  const auditEntries: AccessLogEntry[] = [];
  const ordersEntry: SourceMapEntry = {
    connectionId: "pg-prod",
    schema: "dataforai",
    sourceName: "superstore_orders",
    physicalTable: "dataforai.superstore_orders"
  };
  const secretEntry: SourceMapEntry = {
    connectionId: "pg-prod",
    schema: "hr",
    sourceName: "employee_salaries",
    physicalTable: "hr.employee_salaries"
  };

  const deps: HandoffPrepareDependencies = {
    checkToolChannel: async () => ({ allowed: true }),
    resolveEffectivePermissions: async () => ({
      ok: true,
      permissions: makePermissions(),
      diagnostic: EMPTY_DIAGNOSTIC
    }),
    getSourceMap: async () => makeSourceMap([ordersEntry, secretEntry]),
    getExposureSnapshot: async () => makeEmptyExposureSnapshot(),
    loadTableMetadata: async () => ({
      engine: "postgresql",
      description: "Retail orders fact table",
      grain: ["order_id", "product_id"],
      columns: [
        { name: "order_id", type: "varchar", description: "Order ID" },
        { name: "region", type: "varchar", description: "Sales region" },
        { name: "sales", type: "decimal", description: "Gross sales" },
        { name: "cost_price", type: "decimal", description: "Internal unit cost" }
      ]
    }),
    checkWikiAccess: async (_id, key) => ({
      page: {
        key: key.endsWith(".md") ? key : `${key}.md`,
        filePath: `/tmp/${key}`,
        title: "Superstore Analysis Playbook",
        body: "# Superstore Analysis Playbook\n\nNet revenue equals sales minus returns, bucketed by delivery month.",
        fileVersion: "sha256:wiki1",
        metadata: {
          slRefs: [],
          allowedRoles: ["finance_region_huadong"],
          acl: { state: "roles", roles: ["finance_region_huadong"] }
        }
      },
      decision: { allowed: true }
    }),
    writeAuditLog: async (entry) => {
      auditEntries.push(entry);
      return auditEntries.length;
    },
    now: () => new Date("2026-12-22T06:00:00.000Z"),
    persistIntake: async () => {},
    generateHandoffId: () => "ho_20261222_a1b2c3d4",
    ...overrides
  };

  return { deps, auditEntries };
}

afterEach(() => {
  delete process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
  delete process.env.LUCY_MODULE_DATA_MODELING_ENDPOINT;
  delete process.env.LUCY_MODULE_DATA_MODELING_TOKEN;
  delete process.env.LUCY_MODULE_DATA_MODELING_TIMEOUT_MS;
});

describe("M0 — Neutral SPI Schemas & Module Switch", () => {
  it("ships all 7 valid versioned JSON Schema files under schemas/", async () => {
    const expectedFiles = [
      "capabilities.v1.schema.json",
      "handoff-intake.v1.schema.json",
      "handoff.v1.schema.json",
      "preview.v1.schema.json",
      "publish.v1.schema.json",
      "freshness.v1.schema.json",
      "status.v1.schema.json"
    ];
    for (const file of expectedFiles) {
      const raw = await readFile(path.join(SCHEMAS_DIR, file), "utf-8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      expect(parsed.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(parsed.type).toBe("object");
      expect(Array.isArray(parsed.required)).toBe(true);
    }
  });

  it("SC-11: defaults modules.data_modeling.enabled strictly to false with zero tool visibility and zero external probes", async () => {
    expect(isDataModelingEnabled({ env: {} })).toBe(false);
    expect(isDataModelingEnabled({ env: { LUCY_MODULE_DATA_MODELING_ENABLED: "false" } })).toBe(false);
    expect(isDataModelingEnabled({ env: { LUCY_MODULE_DATA_MODELING_ENABLED: "0" } })).toBe(false);
    expect(isDataModelingEnabled({ env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" } })).toBe(true);
    expect(isDataModelingEnabled({ config: { modules: { data_modeling: { enabled: false } } }, env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" } })).toBe(false);

    // ToolRegistry conditional visibility
    expect(isToolVisibleInRegistry(DATA_HANDOFF_PREPARE_TOOL)).toBe(false);
    const disabled = getActiveToolRegistry({ dataModelingEnabled: false }).map((tool) => tool.canonicalName);
    const enabled = getActiveToolRegistry({ dataModelingEnabled: true }).map((tool) => tool.canonicalName);
    expect(disabled).toHaveLength(37);
    expect(disabled).toContain("gov_semantic_publish");
    expect(disabled).not.toContain(DATA_HANDOFF_PREPARE_TOOL);
    expect(enabled).toHaveLength(41);
    expect(enabled.filter((name) => !disabled.includes(name))).toEqual([
      DATA_HANDOFF_PREPARE_TOOL, "data_modeling_status", "data_modeling_preview", "gov_staging_submit"
    ]);

    // projectToolsListForProfile hides data_handoff_prepare in both canonical and legacy profiles when disabled
    const projectedCanonical = projectToolsListForProfile(
      [
        { name: "lucy_catalog", description: "catalog" },
        { name: DATA_HANDOFF_PREPARE_TOOL, description: "handoff" }
      ],
      "canonical"
    );
    expect(projectedCanonical.map((t) => t.name)).toEqual(["data_catalog_list"]);

    const projectedLegacy = projectToolsListForProfile(
      [
        { name: "lucy_catalog", description: "catalog" },
        { name: DATA_HANDOFF_PREPARE_TOOL, description: "handoff" }
      ],
      "legacy"
    );
    expect(projectedLegacy.map((t) => t.name)).toEqual(["lucy_catalog"]);

    // Zero external engine probes when disabled
    const fetchSpy = vi.fn();
    const probe = await probeDataModelingCapabilities({
      env: {},
      fetchImpl: fetchSpy as unknown as typeof fetch
    });
    expect(probe.ok).toBe(false);
    if (!probe.ok) {
      expect(probe.status).toBe("disabled");
      expect(probe.probed).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Direct call to data_handoff_prepare rejected immediately when disabled
    const checkSpy = vi.fn();
    const res = await executeDataHandoffPrepare(
      makeIdentity(),
      { tables: [], business_question: "" },
      { env: {}, deps: { checkToolChannel: checkSpy } }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("tool_unavailable");
      expect(res.message.toLowerCase()).not.toContain("moz");
    }
    expect(checkSpy).not.toHaveBeenCalled();
  });

  it("SC-12: performs capabilities.v1 handshake when enabled and isolates unreachable, timed-out, or incompatible engines", async () => {
    // 1. Successful handshake
    const okFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers.authorization).toBe("Bearer secret-spi-token");
      return new Response(
        JSON.stringify({
          schema_version: "moz.capabilities.v1",
          engines: [{ id: "postgres", status: "supported", supported: true }],
          sources: [],
          operations: [{ id: "new", status: "supported" }],
          handoff_schema_versions: [HANDOFF_SCHEMA_VERSION],
          publish_schema_versions: ["moz-to-lucy.publish.v1"],
          errors: []
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const ready = await probeDataModelingCapabilities({
      config: {
        modules: {
          data_modeling: {
            enabled: true,
            endpoint: "http://modeling.internal:8090/",
            bearerToken: "secret-spi-token"
          }
        }
      },
      fetchImpl: okFetch as unknown as typeof fetch
    });
    expect(ready.ok).toBe(true);
    expect(okFetch).toHaveBeenCalledTimes(1);

    // 2. Unreachable engine — degrades cleanly without throwing or leaking vendor codename
    const unreachableFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const degraded = await probeDataModelingCapabilities({
      config: { modules: { data_modeling: { enabled: true, endpoint: "http://modeling.internal:8090" } } },
      fetchImpl: unreachableFetch as unknown as typeof fetch
    });
    expect(degraded.ok).toBe(false);
    if (!degraded.ok) {
      expect(degraded.status).toBe("degraded");
      expect(degraded.reason).toBe("data_modeling_engine_unreachable");
      expect(degraded.message.toLowerCase()).not.toContain("moz");
    }

    // 3. Incompatible schema version
    const mismatchFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          schema_version: "moz.capabilities.v1",
          engines: [],
          sources: [],
          operations: [],
          handoff_schema_versions: ["other.handoff.v99"],
          publish_schema_versions: [],
          errors: []
        }),
        { status: 200 }
      )
    );
    const incompatible = await probeDataModelingCapabilities({
      config: { modules: { data_modeling: { enabled: true, endpoint: "http://modeling.internal:8090" } } },
      fetchImpl: mismatchFetch as unknown as typeof fetch
    });
    expect(incompatible.ok).toBe(false);
    if (!incompatible.ok) {
      expect(incompatible.status).toBe("incompatible");
      expect(incompatible.reason).toBe("data_modeling_schema_incompatible");
      expect(incompatible.message.toLowerCase()).not.toContain("moz");
    }

    // 4. executeDataHandoffPrepare degrades cleanly when engine is unreachable
    const { deps } = makeBaseDeps({
      probeCapabilities: async () => degraded
    });
    const execDegraded = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "Monthly net income by product line"
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );
    expect(execDegraded.ok).toBe(false);
    if (!execDegraded.ok) {
      expect(execDegraded.reason).toBe("data_modeling_engine_unreachable");
      expect(execDegraded.message.toLowerCase()).not.toContain("moz");
    }
  });
});

describe("I1 — data_handoff_prepare (SC-01..SC-10)", () => {
  it("SC-01: enforces REQ-0200 auth-before-validation even when arguments are invalid", async () => {
    const probeSpy = vi.fn();
    const permSpy = vi.fn();
    const { deps, auditEntries } = makeBaseDeps({
      checkToolChannel: async () => ({
        allowed: false,
        reason: "tool_forbidden",
        denialStage: "tool_grant"
      }),
      probeCapabilities: probeSpy,
      resolveEffectivePermissions: permSpy
    });

    // Pass deliberately invalid arguments (empty tables + missing business_question)
    const result = await executeDataHandoffPrepare(
      makeIdentity("u_unauthorized"),
      { tables: [], business_question: "" },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("tool_forbidden");
      expect(result.category).toBe("authorization");
    }
    expect(probeSpy).not.toHaveBeenCalled();
    expect(permSpy).not.toHaveBeenCalled();
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]?.outcome).toBe("denied");
  });

  it("SC-01: never auto-grants data_handoff_prepare to the existing lucy_admin read-only template", () => {
    const adminTools = (expandTemplate("lucy_admin") as { allow?: { tools?: string[] } }).allow?.tools ?? [];
    expect(adminTools).not.toContain(DATA_HANDOFF_PREPARE_TOOL);
    expect(LUCY_ADMIN_TOOLS).not.toContain(DATA_HANDOFF_PREPARE_TOOL);
    expect(adminTools).not.toContain(DATA_MODELING_STATUS_TOOL);
    expect(adminTools).not.toContain(DATA_MODELING_PREVIEW_TOOL);
    expect(LUCY_ADMIN_TOOLS).not.toContain(DATA_MODELING_STATUS_TOOL);
    expect(LUCY_ADMIN_TOOLS).not.toContain(DATA_MODELING_PREVIEW_TOOL);
  });

  it("SC-02: fails closed with zero partial payload when any requested table is unauthorized", async () => {
    const { deps, auditEntries } = makeBaseDeps();
    const result = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [
          { connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" },
          { connection_id: "pg-prod", schema: "hr", table: "employee_salaries" }
        ],
        business_question: "Join orders with employee salaries"
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("table_forbidden");
      expect(result.category).toBe("authorization");
    }
    expect("payload" in result).toBe(false);
    expect(auditEntries[0]?.outcome).toBe("denied");
  });

  it("SC-03: prunes P0-A hidden columns from exported columns and fails closed when exposure is unavailable", async () => {
    const trimmedSnapshot = makeEmptyExposureSnapshot([
      { conn: "pg-prod", schema: "dataforai", sourceName: "superstore_orders", excluded: ["cost_price"] }
    ]);
    const { deps } = makeBaseDeps({
      getExposureSnapshot: async () => trimmedSnapshot
    });

    const result = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "Monthly sales summary"
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const colNames = result.payload.upstream_tables[0]?.columns.map((c) => c.name);
      expect(colNames).toEqual(["order_id", "region", "sales"]);
      expect(colNames).not.toContain("cost_price");
    }

    // Unavailable field exposure ledger → fail closed
    const { deps: unavailDeps } = makeBaseDeps({
      getExposureSnapshot: async () => makeEmptyExposureSnapshot([], true)
    });
    const unavailRes = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "Monthly sales summary"
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps: unavailDeps }
    );
    expect(unavailRes.ok).toBe(false);
    if (!unavailRes.ok) {
      expect(unavailRes.reason).toBe("field_exposure_unavailable");
    }
  });

  it("SC-04: validates wiki_keys against allowed_roles and rejects unauthorized Wiki references fail-closed", async () => {
    const { deps } = makeBaseDeps({
      checkWikiAccess: async (_id, key) => {
        if (key.includes("restricted")) {
          return { decision: { allowed: false, reason: "context_not_available" } };
        }
        return {
          page: {
            key: "global/superstore-analysis-playbook.md",
            filePath: "/tmp/playbook.md",
            title: "Superstore Analysis Playbook",
            body: "# Playbook\n\nNet income = sales - returns.",
            fileVersion: "sha256:ok",
            metadata: {
              slRefs: [],
              allowedRoles: ["finance_region_huadong"],
              acl: { state: "roles", roles: ["finance_region_huadong"] }
            }
          },
          decision: { allowed: true }
        };
      }
    });

    const denied = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "Monthly net income",
        wiki_keys: ["global/superstore-analysis-playbook", "secret/restricted-finance"]
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("wiki_forbidden");
    }
  });

  it("SC-05: emits key-only row_policy_constraints (protected + policy_keys + source_roles) with zero predicate literals", async () => {
    const scopedGrant: RowGrant = {
      kind: "scoped",
      digest: "rg_digest",
      predicates: [
        {
          field: "region",
          sourceName: "superstore_orders",
          op: "in",
          values: ["huadong_secret_literal_001", "huadong_secret_literal_002"]
        }
      ],
      orArms: [
        [
          {
            field: "region",
            sourceName: "superstore_orders",
            op: "in",
            values: ["huadong_secret_literal_001", "huadong_secret_literal_002"]
          }
        ]
      ]
    };

    const { deps } = makeBaseDeps({
      resolveEffectivePermissions: async () => ({
        ok: true,
        permissions: makePermissions({
          roleIds: ["finance_region_huadong"],
          finalRowsBySource: {
            "pg-prod\0superstore_orders": scopedGrant
          }
        }),
        diagnostic: EMPTY_DIAGNOSTIC
      })
    });

    const result = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "Regional net revenue"
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const serialized = JSON.stringify(result.payload);
      expect(result.payload.upstream_tables[0]?.row_policy_constraints).toEqual({
        protected: true,
        policy_keys: ["region"],
        source_roles: ["finance_region_huadong"]
      });
      expect(serialized).not.toContain("huadong_secret_literal_001");
      expect(serialized).not.toContain("huadong_secret_literal_002");
    }
  });

  it("SC-06: blocks payloads containing forbidden credential keys, DSNs, internal IPs, or sample rows", async () => {
    const pwKey = ["pass", "word"].join("");
    const apiKey = ["api", "_", "key"].join("");
    const dsnExample = ["post", "gres://", "u", ":", "p", "@10.0.1.25:5432/prod"].join("");
    const dsnMirror = ["Mirror from 192.168.10.20 ", "post", "gres://", "a", ":", "b", "@192.168.10.20/db"].join("");
    // Direct scanner coverage
    const hits = scanHandoffForForbiddenSecrets({
      schema_version: HANDOFF_SCHEMA_VERSION,
      nested: {
        [pwKey]: ["dummy", "val"].join("-"),
        [apiKey]: "abc",
        host: "db.internal",
        sample_rows: [{ a: 1 }],
        note: `connect via ${dsnExample}`
      }
    });
    expect(hits.some((h) => h.includes(pwKey))).toBe(true);
    expect(hits.some((h) => h.includes(apiKey))).toBe(true);
    expect(hits.some((h) => h.includes("host"))).toBe(true);
    expect(hits.some((h) => h.includes("sample_rows"))).toBe(true);
    expect(hits.some((h) => h.includes("dsn_or_password_literal"))).toBe(true);
    expect(hits.some((h) => h.includes("internal_ip_literal"))).toBe(true);

    // End-to-end guardrail blocks description containing an internal IP / DSN
    const { deps } = makeBaseDeps({
      loadTableMetadata: async () => ({
        engine: "postgres",
        description: dsnMirror,
        columns: [{ name: "order_id", type: "varchar" }]
      })
    });
    const blocked = await executeDataHandoffPrepare(
      makeIdentity(),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "Orders summary"
      },
      { config: { modules: { data_modeling: { enabled: true } } }, deps }
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe("handoff_secret_scan_failed");
    }
  });

  it("SC-07, SC-08, SC-09: exports valid lucy-to-moz.handoff.v1 payload, writes audit record, and completes within fast-path budget", async () => {
    const { deps, auditEntries } = makeBaseDeps();
    const started = performance.now();
    const result = await executeDataHandoffPrepare(
      makeIdentity("u_analyst_01"),
      {
        tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
        business_question: "按月汇总华东区各产品线的净收入与退货率",
        requested_schedule: "0 6 * * *",
        wiki_keys: ["global/superstore-analysis-playbook"]
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps,
        lucySessionId: "sess_01",
        lucyTurnId: "turn_01"
      }
    );
    const elapsedMs = performance.now() - started;

    expect(result.ok).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
    if (result.ok) {
      expect(validateHandoffV1Payload(result.payload)).toEqual({ ok: true });
      expect(result.payload.schema_version).toBe("lucy-to-moz.handoff.v1");
      expect(result.payload.handoff_id).toBe("ho_20261222_a1b2c3d4");
      expect(result.payload.requester).toEqual({
        lucy_user_id: "u_analyst_01",
        roles: ["finance_region_huadong"]
      });
      expect(result.payload.requested_schedule).toBe("0 6 * * *");
      expect(result.payload.upstream_tables[0]?.engine).toBe("postgres");
      expect(result.payload.wiki_references?.[0]?.key).toBe("global/superstore-analysis-playbook.md");
    }

    // SC-08: audit record written with handoff_id, actor, tables, outcome
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]).toMatchObject({
      userId: "u_analyst_01",
      tool: DATA_HANDOFF_PREPARE_TOOL,
      tables: ["pg-prod.dataforai.superstore_orders"],
      outcome: "ok",
      argsSummary: {
        handoff_id: "ho_20261222_a1b2c3d4",
        table_count: 1
      },
      lucySessionId: "sess_01",
      lucyTurnId: "turn_01"
    });
  });

  it("SC-10: leaves existing data_catalog_list, data_query_run, and data_schema_get registry contracts untouched", () => {
    const catalog = resolveToolOrAlias("data_catalog_list")?.entry;
    const query = resolveToolOrAlias("data_query_run")?.entry;
    const schema = resolveToolOrAlias("data_schema_get")?.entry;

    expect(catalog?.toolClass).toBe("Meta");
    expect(catalog?.budgetTier).toBe("none");
    expect(catalog?.legacyAliases.map((a) => a.alias)).toContain("lucy_catalog");

    expect(query?.toolClass).toBe("DataPlane");
    expect(query?.budgetTier).toBe("query");
    expect(query?.legacyAliases.map((a) => a.alias)).toContain("lucy_query");

    expect(schema?.toolClass).toBe("DataPlane");
    expect(schema?.budgetTier).toBe("metadata");
    expect(schema?.legacyAliases.map((a) => a.alias)).toContain("lucy_read_source");

    expect(TOOL_REGISTRY.find((e) => e.canonicalName === DATA_HANDOFF_PREPARE_TOOL)?.conditional).toBe(
      "data_modeling_flag"
    );
  });

  describe("REQ-0306 Task 3 — optional submit_async (SC-06, SC-07, SC-10, SC-11)", () => {
    function makeIntakeCapabilities(supported = true) {
      return {
        ok: true as const,
        status: "ready" as const,
        probed: true as const,
        durationMs: 1,
        capabilities: {
          schema_version: "moz.capabilities.v1",
          engines: [{ id: "postgres", status: "supported" }],
          sources: [],
          operations: supported
            ? [{ id: "handoff_intake", status: "supported" }]
            : [{ id: "status", status: "supported" }],
          handoff_schema_versions: [HANDOFF_SCHEMA_VERSION],
          publish_schema_versions: ["moz-to-lucy.publish.v1"],
          errors: []
        }
      };
    }

    const baseArgs = {
      tables: [{ connection_id: "pg-prod", schema: "dataforai", table: "superstore_orders" }],
      business_question: "按月汇总华东区各产品线的净收入与退货率"
    };

    const intakeConfig = {
      config: {
        modules: {
          data_modeling: {
            enabled: true,
            endpoint: "http://modeling.internal:8090",
            bearerToken: "spi-secret-token",
            timeoutMs: 40
          }
        }
      },
      env: {}
    };

    it("REQ-0343 checks original job after a lost reply and reauthorizes before resuming", async () => {
      const {mkdtemp, rm} = await import("node:fs/promises");
      const {tmpdir} = await import("node:os");
      const dir = await mkdtemp(tmpdir() + "/intake-");
      try {
        const probe = makeIntakeCapabilities();
        probe.capabilities.handoff_schema_versions.push("modeling.handoff.v1");
        const {deps} = makeBaseDeps({probeCapabilities: async () => probe, persistIntake: undefined});
        const seen: string[] = [];
        const opts = {...intakeConfig, config:{modules:{data_modeling:{...intakeConfig.config.modules.data_modeling,timeoutMs:2000}}}, outboxRoot: dir, deps, env:{DW_NEUTRAL_WRITES:"1"},
          fetchImpl: async (_:unknown, init?:RequestInit) => {
            seen.push(String(init?.method));
            if (init?.method === "POST") throw new Error("connection lost");
            return Response.json({handoff_id:"ho_20261222_a1b2c3d4",job_id:"job_123",job_status:"queued"});
          }};
        const send = (extra:Record<string,unknown>={}) => executeDataHandoffPrepare(makeIdentity(),{...baseArgs,submit_async:true,...extra},opts);
        const a = await send();
        if (!a.ok) throw Error(a.reason);
        const resume = {resume_handoff_id:a.handoffId};
        expect(await send(resume)).toMatchObject({ok:true, intake_status:"duplicate",job_id:"job_123",payload:a.payload});
        expect(await send({...resume,business_question:"new content"})).toMatchObject({ok:false});
        for (const scope of [{DW_CONFIG_GENERATION:"next"},{DW_AUTH_DOMAIN:"other"}]) {
          const changed = await executeDataHandoffPrepare(makeIdentity(),{...baseArgs,submit_async:true,...resume},
            {...opts,env:{...opts.env,...scope}});
          expect(changed).toMatchObject({ok:false,reason:"handoff_snapshot_conflict"});
        }
        deps.checkToolChannel = async()=>({allowed:false,reason:"tool_forbidden"});
        expect(await send(resume)).toMatchObject({ok:false});
        expect(seen).toEqual(["POST","GET"]);
      } finally { await rm(dir,{recursive:true,force:true}); }
    });

    it("REQ-0343 selects a neutral envelope only after explicit capability negotiation", async () => {
      const probe = makeIntakeCapabilities();
      probe.capabilities.handoff_schema_versions.push("modeling.handoff.v1");
      const {deps} = makeBaseDeps({probeCapabilities: async () => probe});
      const sent: Record<string, unknown>[] = [];
      const result = await executeDataHandoffPrepare(makeIdentity(), {...baseArgs, submit_async:true}, {
        ...intakeConfig, deps, env:{DW_NEUTRAL_WRITES: "1"},
        fetchImpl: async (_, init) => {
          sent.push(JSON.parse(String(init?.body)));
          return new Response("", {status:503});
        }
      });
      expect(sent[0]).toMatchObject({schema_version:"modeling.handoff.v1", requester:{user_id:makeIdentity().userId}});
      expect(result).toMatchObject({ok:true, intake_status:"degraded_local_only", payload:sent[0]});
    });

    it("SC-06: submit_async omitted or false stays 100% backward compatible without any network dispatch", async () => {
      const fetchSpy = vi.fn();
      const { deps, auditEntries } = makeBaseDeps({
        probeCapabilities: async () => makeIntakeCapabilities(true)
      });
      const omitted = await executeDataHandoffPrepare(
        makeIdentity(),
        baseArgs,
        {
          config: { modules: { data_modeling: { enabled: true, endpoint: "http://modeling.internal:8090" } } },
          env: {},
          deps,
          fetchImpl: fetchSpy as unknown as typeof fetch
        }
      );
      const explicitFalse = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: false },
        {
          config: { modules: { data_modeling: { enabled: true, endpoint: "http://modeling.internal:8090" } } },
          env: {},
          deps,
          fetchImpl: fetchSpy as unknown as typeof fetch
        }
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const res of [omitted, explicitFalse]) {
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect("intake_status" in res).toBe(false);
          expect(validateHandoffV1Payload(res.payload)).toEqual({ ok: true });
        }
      }
      expect(auditEntries.every((e) => e.argsSummary?.submit_async === undefined)).toBe(true);
    });

    it("SC-06: submit_async=true posts handoff.v1 with Idempotency-Key and attaches accepted outcome", async () => {
      const posted: Array<{ url: string; init?: RequestInit }> = [];
      const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        posted.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            handoff_id: "ho_20261222_a1b2c3d4",
            status: "accepted",
            job_id: "job_777",
            product_id: "p_orders_daily"
          }),
          { status: 202, headers: { "content-type": "application/json" } }
        );
      });
      const { deps, auditEntries } = makeBaseDeps({
        probeCapabilities: async () => makeIntakeCapabilities(true)
      });
      const res = await executeDataHandoffPrepare(
        makeIdentity("u_analyst_01"),
        { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: fetchImpl as unknown as typeof fetch }
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.intake_status).toBe("accepted");
      expect(res.job_id).toBe("job_777");
      expect(res.product_id).toBe("p_orders_daily");
      expect(validateHandoffV1Payload(res.payload)).toEqual({ ok: true });

      expect(posted).toHaveLength(1);
      expect(posted[0].url).toBe("http://modeling.internal:8090/spi/handoffs");
      expect(posted[0].init?.method).toBe("POST");
      const headers = (posted[0].init?.headers ?? {}) as Record<string, string>;
      expect(headers["Idempotency-Key"]).toBe("handoff:ho_20261222_a1b2c3d4");
      expect(headers.authorization).toBe("Bearer spi-secret-token");
      expect(JSON.parse(String(posted[0].init?.body))).toEqual(res.payload);

      expect(auditEntries).toHaveLength(1);
      expect(auditEntries[0]).toMatchObject({
        userId: "u_analyst_01",
        outcome: "ok",
        argsSummary: {
          handoff_id: "ho_20261222_a1b2c3d4",
          submit_async: true,
          intake_status: "accepted",
          product_id: "p_orders_daily",
          job_id: "job_777"
        }
      });
    });

    it("SC-06: submit_async=true maps duplicate intake response to intake_status duplicate", async () => {
      const fetchImpl = vi.fn(async () =>
        new Response(
          JSON.stringify({
            handoff_id: "ho_20261222_a1b2c3d4",
            status: "duplicate",
            job_id: "job_existing",
            product_id: null
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );
      const { deps } = makeBaseDeps({
        probeCapabilities: async () => makeIntakeCapabilities(true)
      });
      const res = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: fetchImpl as unknown as typeof fetch }
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.intake_status).toBe("duplicate");
        expect(res.job_id).toBe("job_existing");
        expect(res.product_id).toBeNull();
        expect(validateHandoffV1Payload(res.payload)).toEqual({ ok: true });
      }
    });

    it.each([
      { status: "accepted", handoff_id: "ho_other", job_id: "job_unrelated" },
      { status: "duplicate", job_id: "job_unrelated" },
      { status: "accepted", handoff_id: "ho_20261222_a1b2c3d4" },
      { status: "duplicate", handoff_id: "ho_20261222_a1b2c3d4", job_id: " " },
      { status: "accepted", handoff_id: "ho_20261222_a1b2c3d4", job_id: "job_ok", product_id: 42 }
    ])("SC-07: invalid or unrelated intake receipt stays local ($status, $job_id)", async receipt => {
      const { deps, auditEntries } = makeBaseDeps({
        probeCapabilities: async () => makeIntakeCapabilities()
      });
      const result = await executeDataHandoffPrepare(
        makeIdentity(), { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: async () => Response.json(receipt, { status: 202 }) }
      );
      expect(result).toMatchObject({
        ok: true, intake_status: "degraded_local_only", intake_reason: "handoff_intake_invalid_response",
        payload: { handoff_id: "ho_20261222_a1b2c3d4" }
      });
      expect(result).not.toHaveProperty("job_id");
      expect(result).not.toHaveProperty("product_id");
      expect(auditEntries[0].argsSummary).toMatchObject({ intake_status: "degraded_local_only" });
    });

    it.each([30, 40])("SC-07: a %ims probe leaves only the remaining 40ms budget for intake", async probeMs => {
      vi.useFakeTimers();
      try {
        const { deps } = makeBaseDeps({
          probeCapabilities: async () => {
            await new Promise(resolve => setTimeout(resolve, probeMs));
            return makeIntakeCapabilities();
          }
        });
        const post = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(Response.json({
            handoff_id: "ho_20261222_a1b2c3d4", status: "accepted", job_id: "job_late"
          })), 20);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
          });
        }));
        const pending = executeDataHandoffPrepare(
          makeIdentity(), { ...baseArgs, submit_async: true }, { ...intakeConfig, deps, fetchImpl: post }
        );
        await vi.runAllTimersAsync();
        expect(await pending).toMatchObject({
          ok: true, intake_status: "degraded_local_only", intake_reason: "handoff_intake_timeout",
          payload: { handoff_id: "ho_20261222_a1b2c3d4" }
        });
        expect(post).toHaveBeenCalledTimes(probeMs === 40 ? 0 : 1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("SC-05: submit_async=true degrades to degraded_local_only when handoff_intake is unsupported", async () => {
      const fetchSpy = vi.fn();
      const { deps, auditEntries } = makeBaseDeps({
        probeCapabilities: async () => makeIntakeCapabilities(false)
      });
      const res = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: fetchSpy as unknown as typeof fetch }
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.intake_status).toBe("degraded_local_only");
        expect(res.intake_reason).toBe("handoff_intake_unsupported");
        expect(validateHandoffV1Payload(res.payload)).toEqual({ ok: true });
      }
      expect(auditEntries[0].argsSummary).toMatchObject({
        submit_async: true,
        intake_status: "degraded_local_only",
        intake_reason: "handoff_intake_unsupported"
      });
    });

    it("SC-07: submit_async=true never loses the handoff package on unreachable, timeout, non-2xx, or unconfigured endpoint", async () => {
      const { deps, auditEntries } = makeBaseDeps({
        probeCapabilities: async () => makeIntakeCapabilities(true)
      });

      const unreachableFetch = vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      });
      const unreachable = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: unreachableFetch as unknown as typeof fetch }
      );
      expect(unreachable.ok).toBe(true);
      if (unreachable.ok) {
        expect(unreachable.intake_status).toBe("degraded_local_only");
        expect(unreachable.intake_reason).toBe("handoff_intake_unreachable");
        expect(validateHandoffV1Payload(unreachable.payload)).toEqual({ ok: true });
      }

      const timeoutFetch = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("aborted");
              err.name = "AbortError";
              reject(err);
            });
          })
      );
      const timeoutRes = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: timeoutFetch as unknown as typeof fetch }
      );
      expect(timeoutRes.ok).toBe(true);
      if (timeoutRes.ok) {
        expect(timeoutRes.intake_status).toBe("degraded_local_only");
        expect(timeoutRes.intake_reason).toBe("handoff_intake_timeout");
        expect(validateHandoffV1Payload(timeoutRes.payload)).toEqual({ ok: true });
      }

      const http500Fetch = vi.fn(async () =>
        new Response(JSON.stringify({ error: "boom" }), {
          status: 500,
          headers: { "content-type": "application/json" }
        })
      );
      const http500 = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: true },
        { ...intakeConfig, deps, fetchImpl: http500Fetch as unknown as typeof fetch }
      );
      expect(http500.ok).toBe(true);
      if (http500.ok) {
        expect(http500.intake_status).toBe("degraded_local_only");
        expect(http500.intake_reason).toBe("handoff_intake_http_500");
      }

      const unconfigured = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: true },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          env: {},
          deps,
          fetchImpl: vi.fn() as unknown as typeof fetch
        }
      );
      expect(unconfigured.ok).toBe(true);
      if (unconfigured.ok) {
        expect(unconfigured.intake_status).toBe("degraded_local_only");
        expect(unconfigured.intake_reason).toBe("data_modeling_endpoint_not_configured");
        expect(validateHandoffV1Payload(unconfigured.payload)).toEqual({ ok: true });
      }

      const reasons = auditEntries.map((e) => e.argsSummary?.intake_reason);
      for (const reason of reasons) {
        expect(String(reason)).not.toMatch(/\bmoz\b|project\s+lucy/i);
      }
      expect(MAX_HANDOFF_INTAKE_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
    });

    it("SC-02/SC-06: submit_async validates boolean type after auth and never probes when unauthorized", async () => {
      const probeSpy = vi.fn(async () => makeIntakeCapabilities(true));
      const fetchSpy = vi.fn();
      const unauthorized = await executeDataHandoffPrepare(
        makeIdentity("u_readonly"),
        { ...baseArgs, submit_async: "yes" },
        {
          ...intakeConfig,
          fetchImpl: fetchSpy as unknown as typeof fetch,
          deps: {
            ...makeBaseDeps({ probeCapabilities: probeSpy }).deps,
            checkToolChannel: async () => ({ allowed: false, reason: "tool_forbidden" })
          }
        }
      );
      expect(unauthorized.ok).toBe(false);
      if (!unauthorized.ok) {
        expect(unauthorized.reason).toBe("tool_forbidden");
        expect(unauthorized.category).toBe("authorization");
      }
      expect(probeSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();

      const invalidType = await executeDataHandoffPrepare(
        makeIdentity(),
        { ...baseArgs, submit_async: "yes" },
        {
          ...intakeConfig,
          deps: makeBaseDeps({ probeCapabilities: probeSpy }).deps,
          fetchImpl: fetchSpy as unknown as typeof fetch
        }
      );
      expect(invalidType.ok).toBe(false);
      if (!invalidType.ok) {
        expect(invalidType.reason).toBe("invalid_arguments");
        expect(invalidType.category).toBe("input");
      }
      // Capability handshake remains before parameter validation for non-boolean submit_async,
      // matching the existing REQ-0248 ordering; no intake POST is attempted.
      expect(probeSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
