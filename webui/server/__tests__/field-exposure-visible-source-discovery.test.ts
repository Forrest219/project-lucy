/**
 * REQ-0272 — visible source discovery after hiding a single column.
 * Captures applyDiscoveryTrim early-return / YAML-only fail branches first,
 * then asserts full-carrier projection, zero-col, cross-db, revoke.
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  applyDiscoveryTrim,
  bootstrapEmptyServingGeneration,
  exposureDecision,
  FIELD_EXPOSURE_UNAVAILABLE,
  loadExposureSet,
  NO_AVAILABLE_FIELDS_HINT,
  parseLedgerYaml,
  pinServingGeneration,
  projectAllowlistedSourceModel,
  resetFieldExposureRuntimeForTests,
  sourceKey,
  type ActivatedSnapshot
} from "../proxy/field-exposure.js";
import { buildTestLedgerText } from "../proxy/field-exposure-publish.js";
import { trimDiscoveryPayload } from "../proxy/field-exposure-discovery.js";

const SRC = {
  connectionId: "demo",
  schema: "dataforai",
  sourceName: "orders"
};

const SENTINEL = "START_PV_SENTINEL_REQ0272_HIDDEN";

function trimmedSnapshot(excluded: string[] = ["start_pv"]): ActivatedSnapshot {
  const text = buildTestLedgerText(SRC, excluded);
  const key = sourceKey(SRC.connectionId, SRC.schema, SRC.sourceName);
  const base = bootstrapEmptyServingGeneration("gen-ds");
  const parsed = parseLedgerYaml(text, SRC);
  return {
    ...base,
    generationId: "gen-ds",
    upstreamExecutionGenerationId: "gen-ds",
    admissionMode: "OPEN",
    expectedSetLoad: {
      state: "ready",
      set: new Set([key]),
      digest: "d",
      generationId: "gen-ds",
      expectedSetRequired: true
    },
    exposureLedgersBySource: new Map([[key, text]]),
    exposureDigestPerSource: new Map([[key, parsed.digest ?? "digest-ds"]])
  };
}

function trimmedDecision(excluded: string[] = ["start_pv"]) {
  const decision = exposureDecision(
    loadExposureSet(SRC.connectionId, SRC.schema, SRC.sourceName, trimmedSnapshot(excluded))
  );
  expect(decision.allow).toBe(true);
  if (!decision.allow || decision.fullInventory) throw new Error("expected trimmed");
  return decision;
}

describe("REQ-0272 capture failing read_source branches", () => {
  beforeEach(() => {
    resetFieldExposureRuntimeForTests();
  });

  it("YAML-only text carrier with columns is trimable (HDP-11 shape)", () => {
    const decision = trimmedDecision();
    const yamlText = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "    type: date",
      `  - name: start_pv`,
      `    description: ${SENTINEL}`,
      "  - name: platform",
      "    type: string",
      "grain:",
      "  - dt",
      "  - platform"
    ].join("\n");
    const payload = {
      jsonrpc: "2.0",
      id: "req-yaml",
      result: {
        content: [{ type: "text", text: yamlText }]
      }
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const text = (
      (result.payload as { result: { content: Array<{ text: string }> } }).result.content[0]!.text
    );
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toMatch(/\bstart_pv\b/);
    expect(text).toMatch(/\bdt\b/);
    expect(text).toMatch(/\bplatform\b/);
  });

  it("dual carrier must trim ALL copies — early return leaves text leak today", () => {
    const decision = trimmedDecision();
    const yamlText = [
      "name: orders",
      "columns:",
      "  - name: dt",
      `  - name: start_pv  # ${SENTINEL}`,
      "  - name: platform"
    ].join("\n");
    const payload = {
      jsonrpc: "2.0",
      id: "req-dual",
      result: {
        structuredContent: {
          name: "orders",
          columns: [
            { name: "dt" },
            { name: "start_pv", description: SENTINEL },
            { name: "platform" }
          ]
        },
        content: [{ type: "text", text: yamlText }]
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const wire = JSON.stringify(result.payload);
    expect(wire).not.toContain(SENTINEL);
    expect(wire).not.toMatch(/\bstart_pv\b/);
    const structured = (
      result.payload as {
        result: { structuredContent: { columns: Array<{ name: string }> } };
      }
    ).result.structuredContent.columns.map((c) => c.name);
    expect(structured).toEqual(["dt", "platform"]);
    const text = (
      result.payload as { result: { content: Array<{ text: string }> } }
    ).result.content[0]!.text;
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toMatch(/\bstart_pv\b/);
  });
});

describe("REQ-0272 full carrier projection", () => {
  beforeEach(() => {
    resetFieldExposureRuntimeForTests();
  });

  it("JSON text carrier projects same visible model as columns array", () => {
    const decision = trimmedDecision();
    const inner = {
      name: "orders",
      columns: [
        { name: "dt" },
        { name: "start_pv", description: SENTINEL },
        { name: "platform" }
      ],
      measures: {
        ok_count: { expr: "count(orders.dt)" },
        leak_sum: { expr: `sum(orders.start_pv)  # ${SENTINEL}` }
      }
    };
    const payload = {
      jsonrpc: "2.0",
      id: "req-json",
      result: {
        content: [{ type: "text", text: JSON.stringify(inner) }],
        structuredContent: structuredClone(inner)
      }
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const wire = JSON.stringify(result.payload);
    expect(wire).not.toContain(SENTINEL);
    expect(wire).not.toMatch(/\bstart_pv\b/);
    expect(wire).toContain("ok_count");
    expect(wire).not.toContain("leak_sum");
  });

  it("Hive flat columns carrier strips excluded without restoring original", () => {
    const decision = trimmedDecision();
    const original = {
      ok: true,
      columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }],
      rows: []
    };
    const result = applyDiscoveryTrim(structuredClone(original), decision, "hive_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const cols = (result.payload as { columns: Array<{ name: string }> }).columns.map((c) => c.name);
    expect(cols).toEqual(["dt", "platform"]);
    expect(original.columns.map((c) => c.name)).toEqual(["dt", "start_pv", "platform"]);
  });

  it("zero visible columns returns identity + empty columns + hint (not deny)", () => {
    const decision = trimmedDecision(["dt", "start_pv", "platform"]);
    const payload = {
      name: "orders",
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      columns: [
        { name: "dt" },
        { name: "start_pv", description: SENTINEL },
        { name: "platform" }
      ]
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = result.payload as {
      name: string;
      columns: unknown[];
      noAvailableFieldsHint?: string;
    };
    expect(body.name).toBe("orders");
    expect(body.columns).toEqual([]);
    expect(body.noAvailableFieldsHint).toBe(NO_AVAILABLE_FIELDS_HINT);
    expect(JSON.stringify(body)).not.toContain(SENTINEL);
  });

  it("projectAllowlistedSourceModel is reusable for GR (visible columns + omit unsafe deps)", () => {
    const decision = trimmedDecision();
    const projected = projectAllowlistedSourceModel(
      {
        name: "orders",
        columns: [
          { name: "dt", type: "date" },
          { name: "start_pv", type: "int", description: SENTINEL },
          { name: "platform", type: "string" },
          { name: "derived_leak", expr: "orders.start_pv * 2" }
        ],
        measures: {
          safe: { expr: "count(orders.dt)" },
          bad: { expr: "sum(orders.start_pv)" }
        },
        segments: {
          s_ok: { expr: "orders.platform = 'ios'" },
          s_bad: { expr: "orders.start_pv > 0" }
        },
        grain: ["dt", "start_pv", "platform"],
        description: `mentions ${SENTINEL} in free text`
      },
      decision,
      { sourceName: "orders" }
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.model.columns.map((c) => (c as { name: string }).name)).toEqual([
      "dt",
      "platform"
    ]);
    expect(projected.model.measures).toEqual({ safe: { expr: "count(orders.dt)" } });
    expect(projected.model.segments).toEqual({ s_ok: { expr: "orders.platform = 'ios'" } });
    expect(projected.model.grain).toEqual(["dt", "platform"]);
    expect(Object.prototype.hasOwnProperty.call(projected.model, "description")).toBe(false);
  });

  it("dangerous YAML tags / alias bomb → field_exposure_unavailable, no original body", () => {
    const decision = trimmedDecision();
    const dangerous = "columns:\n  - name: dt\n  - name: !!js/function 'function(){}'\n";
    const payload = {
      result: { content: [{ type: "text", text: dangerous }] }
    };
    const original = JSON.stringify(payload);
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
    expect(JSON.stringify(payload)).toBe(original);
  });

  it("cross-db source identity conflict → deny", () => {
    const decision = trimmedDecision();
    const payload = {
      connectionId: "other-conn",
      schema: "other-schema",
      sourceName: "orders",
      columns: [{ name: "dt" }, { name: "start_pv" }]
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("literal '_' authorized schema conflicts with real payload schema (no soft pin)", () => {
    const decision = trimmedDecision();
    const payload = {
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
    };
    const result = applyDiscoveryTrim(payload, decision, "hive_columns", {
      authorizedSource: {
        connectionId: SRC.connectionId,
        schema: "_",
        sourceName: SRC.sourceName
      }
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("unknown required carrier under trim → deny without restoring original", () => {
    const decision = trimmedDecision();
    const payload = { weirdEnvelope: true, leak: SENTINEL };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(false);
    expect(payload.leak).toBe(SENTINEL);
  });

  it("trimDiscoveryPayload rechecks serving generation before success (revoke)", async () => {
    pinServingGeneration(trimmedSnapshot(["start_pv"]));
    const payload = {
      columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
    };
    // Mid-flight revoke: replace serving with expected-set fault so recheck denies.
    const fault = bootstrapEmptyServingGeneration("gen-revoked");
    fault.expectedSetLoad = {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: "expected_set_unreadable",
      expectedSetRequired: true
    };
    const resultPromise = trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(payload),
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      carrierKind: "read_source_columns",
      recheckBeforeSend: async () => {
        pinServingGeneration(fault);
      }
    });
    const result = await resultPromise;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("multi-segment text: every columns copy is rebuilt; sentinel absent everywhere", () => {
    const decision = trimmedDecision();
    const yamlA = `name: orders\ncolumns:\n  - name: dt\n  - name: start_pv\n  - name: platform\n`;
    // Same inventory as yamlA so all carriers rebuild from one visible model.
    const yamlB = `name: orders\ncolumns:\n  - name: start_pv\n    note: ${SENTINEL}\n  - name: dt\n  - name: platform\n`;
    const payload = {
      result: {
        content: [
          { type: "text", text: yamlA },
          { type: "text", text: yamlB }
        ]
      }
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const wire = JSON.stringify(result.payload);
    expect(wire).not.toContain(SENTINEL);
    expect(wire).not.toMatch(/\bstart_pv\b/);
  });
});

describe("REQ-0272 CR counterexamples (admission + carrier safety + real shapes)", () => {
  beforeEach(() => {
    resetFieldExposureRuntimeForTests();
  });

  it("recheck denies full→trim mid-flight (null digest must not skip compare)", async () => {
    pinServingGeneration(bootstrapEmptyServingGeneration("gen-full"));
    const payload = {
      columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
    };
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(payload),
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      carrierKind: "read_source_columns",
      recheckBeforeSend: async () => {
        pinServingGeneration(trimmedSnapshot(["start_pv"]));
      }
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("recheck denies generation change even when digest text matches", async () => {
    const first = trimmedSnapshot(["start_pv"]);
    pinServingGeneration(first);
    const sameLedger = trimmedSnapshot(["start_pv"]);
    sameLedger.generationId = "gen-ds-rotated";
    sameLedger.upstreamExecutionGenerationId = "gen-ds-rotated";
    sameLedger.expectedSetLoad = {
      ...sameLedger.expectedSetLoad,
      generationId: "gen-ds-rotated"
    };
    const payload = {
      columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
    };
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(payload),
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      carrierKind: "read_source_columns",
      recheckBeforeSend: async () => {
        pinServingGeneration(sameLedger);
      }
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("known columns + unknown structuredContent sibling → deny (no leak)", () => {
    const decision = trimmedDecision();
    const payload = {
      result: {
        columns: [
          { name: "dt" },
          { name: "start_pv", description: SENTINEL },
          { name: "platform" }
        ],
        structuredContent: { leakBag: SENTINEL, start_pv: 1 }
      }
    };
    const original = JSON.stringify(payload);
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
    expect(JSON.stringify(payload)).toBe(original);
  });

  it("non-text content entry under trim → deny (no passthrough)", () => {
    const decision = trimmedDecision();
    const yaml = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "  - name: start_pv",
      "  - name: platform"
    ].join("\n");
    const payload = {
      result: {
        content: [
          { type: "text", text: yaml },
          { type: "resource", resource: { text: SENTINEL, start_pv: true } }
        ]
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("dual carriers with different visible column inventories → deny", () => {
    const decision = trimmedDecision();
    const payload = {
      result: {
        structuredContent: {
          name: "orders",
          columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
        },
        content: [
          {
            type: "text",
            text: "name: orders\ncolumns:\n  - name: dt\n  - name: start_pv\n"
          }
        ]
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("rows with field values are not passed through under trim", () => {
    const decision = trimmedDecision();
    const payload = {
      ok: true,
      columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }],
      rows: [{ dt: "2026-11-03", start_pv: SENTINEL, platform: "ios" }]
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "hive_columns");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("column objects keep only allowlisted typed keys — no notes/sql/description scrub passthrough", () => {
    const decision = trimmedDecision();
    const payload = {
      name: "orders",
      columns: [
        {
          name: "dt",
          type: "date",
          description: "safe calendar day",
          note: "internal NOTE",
          sql: "SELECT dt FROM orders",
          sample: "2026-01-01",
          pk: true,
          nullable: false
        },
        { name: "start_pv", type: "int", description: SENTINEL }
      ]
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const cols = (result.payload as { columns: Array<Record<string, unknown>> }).columns;
    expect(cols).toEqual([{ name: "dt", type: "date", pk: true, nullable: false }]);
    const wire = JSON.stringify(result.payload);
    expect(wire).not.toContain("safe calendar day");
    expect(wire).not.toContain("SELECT");
    expect(wire).not.toContain("NOTE");
    expect(wire).not.toContain(SENTINEL);
  });

  it("composite grain keys stay qualified — never truncated into a new key", () => {
    const decision = trimmedDecision();
    const projected = projectAllowlistedSourceModel(
      {
        name: "orders",
        columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }],
        grain: ["orders.dt", "orders.start_pv", "orders.platform"]
      },
      decision,
      { sourceName: "orders" }
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.model.grain).toEqual(["orders.dt", "orders.platform"]);
  });

  it("measure array deps that touch excluded columns are omitted (project shape)", () => {
    const decision = trimmedDecision();
    const projected = projectAllowlistedSourceModel(
      {
        name: "orders",
        columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }],
        measures: [
          { name: "ok_count", expr: "count(orders.dt)" },
          { name: "leak_sum", expr: `sum(orders.start_pv) # ${SENTINEL}` }
        ]
      },
      decision,
      { sourceName: "orders" }
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.model.measures).toEqual({
      ok_count: { expr: "count(orders.dt)" }
    });
    expect(JSON.stringify(projected.model)).not.toContain(SENTINEL);
  });

  it("real {sourceName,yaml} envelope trims nested YAML and stays parseable", () => {
    const decision = trimmedDecision();
    const yamlDoc = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "    type: date",
      "  - name: start_pv",
      `    description: ${SENTINEL}`,
      "  - name: platform",
      "    type: string",
      "measures:",
      "  - name: ok_count",
      "    expr: count(orders.dt)",
      "  - name: leak_sum",
      "    expr: sum(orders.start_pv)",
      "grain:",
      "  - orders.dt",
      "  - orders.start_pv",
      "  - orders.platform"
    ].join("\n");
    const payload = { sourceName: "orders", yaml: yamlDoc };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = result.payload as { sourceName: string; yaml: string };
    expect(body.sourceName).toBe("orders");
    expect(body.yaml).not.toContain(SENTINEL);
    expect(body.yaml).not.toMatch(/\bstart_pv\b/);
    expect(body.yaml).toMatch(/\bdt\b/);
    expect(body.yaml).toMatch(/\bplatform\b/);
    expect(body.yaml).toContain("ok_count");
    expect(body.yaml).not.toContain("leak_sum");
    // Still YAML-shaped for old consumers.
    expect(body.yaml).toMatch(/^name:\s*orders/m);
    expect(body.yaml).toMatch(/^columns:/m);
  });

  it("text JSON carrier with nested {sourceName,yaml} rebuilds same shape", () => {
    const decision = trimmedDecision();
    const yamlDoc = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "  - name: start_pv",
      `    note: ${SENTINEL}`,
      "  - name: platform"
    ].join("\n");
    const payload = {
      jsonrpc: "2.0",
      id: "req-nested-yaml",
      result: {
        content: [{ type: "text", text: JSON.stringify({ sourceName: "orders", yaml: yamlDoc }) }]
      }
    };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const text = (
      result.payload as { result: { content: Array<{ text: string }> } }
    ).result.content[0]!.text;
    const parsed = JSON.parse(text) as { sourceName: string; yaml: string };
    expect(parsed.sourceName).toBe("orders");
    expect(typeof parsed.yaml).toBe("string");
    expect(parsed.yaml).not.toContain(SENTINEL);
    expect(parsed.yaml).not.toMatch(/\bstart_pv\b/);
    expect(parsed.yaml).toMatch(/\bdt\b/);
  });

  it("columns map form projects like array form", () => {
    const decision = trimmedDecision();
    const projected = projectAllowlistedSourceModel(
      {
        name: "orders",
        columns: {
          dt: { type: "date" },
          start_pv: { type: "int", description: SENTINEL },
          platform: { type: "string" }
        }
      },
      decision,
      { sourceName: "orders" }
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.model.columns.map((c) => (c as { name: string }).name)).toEqual([
      "dt",
      "platform"
    ]);
    expect(JSON.stringify(projected.model)).not.toContain(SENTINEL);
  });

  it("fullInventory keeps original {sourceName,yaml} contract untouched", () => {
    const snap = bootstrapEmptyServingGeneration("gen-full");
    const decision = exposureDecision(
      loadExposureSet(SRC.connectionId, SRC.schema, SRC.sourceName, snap)
    );
    expect(decision.allow).toBe(true);
    if (!decision.allow || !decision.fullInventory) throw new Error("expected full");
    const yamlDoc = `name: orders\ncolumns:\n  - name: start_pv\n    description: ${SENTINEL}\n`;
    const payload = { sourceName: "orders", yaml: yamlDoc };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual(payload);
  });
});

describe("REQ-0272 final CR (outer whitelist + schema pin + shapes)", () => {
  beforeEach(() => {
    resetFieldExposureRuntimeForTests();
  });

  it("JSON-RPC result.data unknown copy with sentinel → deny (no leak after text trim)", () => {
    const decision = trimmedDecision();
    const yaml = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "  - name: start_pv",
      "  - name: platform"
    ].join("\n");
    const payload = {
      jsonrpc: "2.0",
      id: "req-data-leak",
      result: {
        content: [{ type: "text", text: yaml }],
        data: { note: SENTINEL, start_pv: 99 }
      }
    };
    const original = JSON.stringify(payload);
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
    expect(JSON.stringify(payload)).toBe(original);
  });

  it("content[i] adjunct note/sentinel stripped or denied — never follows trimmed text", () => {
    const decision = trimmedDecision();
    const yaml = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "  - name: start_pv",
      "  - name: platform"
    ].join("\n");
    const payload = {
      jsonrpc: "2.0",
      id: "req-adjunct",
      result: {
        content: [
          {
            type: "text",
            text: yaml,
            note: SENTINEL,
            start_pv: true,
            annotations: { audience: ["user"] }
          }
        ]
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    // Either deny unclassified adjuncts, or rebuild entry to type+text only.
    if (!result.ok) {
      expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
      return;
    }
    const entry = (
      result.payload as { result: { content: Array<Record<string, unknown>> } }
    ).result.content[0]!;
    expect(Object.keys(entry).sort()).toEqual(["text", "type"].sort());
    expect(JSON.stringify(result.payload)).not.toContain(SENTINEL);
    expect(JSON.stringify(result.payload)).not.toMatch(/\bstart_pv\b/);
  });

  it("proxy _meta on result is preserved while columns carriers are rebuilt", () => {
    const decision = trimmedDecision();
    const inner = {
      name: "orders",
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      columns: [
        { name: "dt" },
        { name: "start_pv", description: SENTINEL },
        { name: "platform" }
      ]
    };
    const payload = {
      jsonrpc: "2.0",
      id: "req-meta",
      result: {
        structuredContent: structuredClone(inner),
        content: [{ type: "text", text: JSON.stringify(inner) }],
        _meta: {
          lucy: {
            exposureDigest: "digest-keep",
            progressToken: "tok-1"
          }
        }
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = result.payload as {
      result: {
        _meta: { lucy: { exposureDigest: string; progressToken: string } };
        structuredContent: { columns: Array<{ name: string }> };
      };
    };
    expect(body.result._meta).toEqual({
      lucy: { exposureDigest: "digest-keep", progressToken: "tok-1" }
    });
    expect(body.result.structuredContent.columns.map((c) => c.name)).toEqual(["dt", "platform"]);
    expect(JSON.stringify(body)).not.toContain(SENTINEL);
    expect(JSON.stringify(body)).not.toMatch(/\bstart_pv\b/);
  });

  it("mixed _meta.lucy.arbitrary + content.annotations sentinels are dropped; safe protocol meta kept", () => {
    const decision = trimmedDecision();
    const inner = {
      name: "orders",
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      columns: [
        { name: "dt" },
        { name: "start_pv", description: SENTINEL },
        { name: "platform" }
      ]
    };
    const META_SENTINEL = "META_ARBITRARY_START_PV_DESC_REQ0272";
    const ANN_SENTINEL = "ANNOTATIONS_NESTED_START_PV_REQ0272";
    const payload = {
      jsonrpc: "2.0",
      id: "req-meta-mix",
      result: {
        structuredContent: structuredClone(inner),
        content: [
          {
            type: "text",
            text: JSON.stringify(inner),
            annotations: {
              audience: ["user"],
              priority: 1,
              start_pv: { description: ANN_SENTINEL }
            }
          }
        ],
        _meta: {
          progressToken: "mcp-tok",
          evilTop: { columns: [{ name: "start_pv", description: SENTINEL }] },
          lucy: {
            exposureDigest: "digest-keep",
            progressToken: "tok-1",
            contract: "lucy-r1-controlled-data-service",
            tool: "lucy_read_source",
            arbitrary: {
              columns: [{ name: "start_pv", description: META_SENTINEL }],
              yaml: `columns:\n  - name: start_pv\n    description: ${META_SENTINEL}\n`
            }
          }
        }
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = result.payload as {
      result: {
        _meta: Record<string, unknown>;
        content: Array<Record<string, unknown>>;
        structuredContent: { columns: Array<{ name: string }> };
      };
    };
    expect(body.result._meta).toEqual({
      progressToken: "mcp-tok",
      lucy: {
        contract: "lucy-r1-controlled-data-service",
        tool: "lucy_read_source",
        exposureDigest: "digest-keep",
        progressToken: "tok-1"
      }
    });
    expect(Object.keys(body.result.content[0]!).sort()).toEqual(["text", "type"].sort());
    expect(body.result.structuredContent.columns.map((c) => c.name)).toEqual(["dt", "platform"]);
    const wire = JSON.stringify(body);
    expect(wire).not.toContain(SENTINEL);
    expect(wire).not.toContain(META_SENTINEL);
    expect(wire).not.toContain(ANN_SENTINEL);
    expect(wire).not.toContain("arbitrary");
    expect(wire).not.toContain("evilTop");
    expect(wire).not.toContain("annotations");
    expect(wire).not.toMatch(/\bstart_pv\b/);
  });

  it("legitimate withLucyResultMeta-shaped _meta survives trim (old consumer counterexample)", () => {
    const decision = trimmedDecision();
    const inner = {
      name: "orders",
      connectionId: SRC.connectionId,
      schema: SRC.schema,
      sourceName: SRC.sourceName,
      columns: [
        { name: "dt" },
        { name: "start_pv", description: SENTINEL },
        { name: "platform" }
      ]
    };
    const payload = {
      jsonrpc: "2.0",
      id: 42,
      result: {
        structuredContent: structuredClone(inner),
        content: [{ type: "text", text: JSON.stringify(inner) }],
        isError: false,
        _meta: {
          progressToken: 7,
          lucy: {
            contract: "lucy-r1-controlled-data-service",
            tool: "lucy_read_source",
            upstreamTool: "sl_read_source",
            exposureDigest: "digest-keep",
            progressToken: "tok-legacy",
            exposure: { digest: "digest-keep", extraLeak: SENTINEL },
            sources: [
              {
                connectionId: SRC.connectionId,
                schema: SRC.schema,
                sourceName: SRC.sourceName,
                physicalTable: "dataforai.orders",
                extractionMethod: "field_ref",
                confidence: "high",
                columns: [{ name: "start_pv", description: SENTINEL }]
              }
            ],
            guardrails: {
              rawSqlAllowed: false,
              writeOperationsAllowed: false,
              defaultLimit: 100,
              maxLimit: 1000,
              maxConcurrentQueries: 8,
              effectiveLimit: undefined,
              note: SENTINEL
            },
            result: { rowCount: null, columnCount: 2, truncated: false },
            provenance: {
              connectionId: SRC.connectionId,
              sourceName: SRC.sourceName,
              measures: null,
              dimensions: null,
              filters: null,
              segments: null,
              orderBy: null,
              sourceResolution: "acl_source_map",
              freshness: {
                status: "not_checked",
                tool: "lucy_freshness",
                note: "Call lucy_freshness for metadata freshness before presenting freshness-sensitive answers."
              },
              truncation: "unknown; upstream did not expose a truncated flag"
            },
            queryGuard: {
              source: "orders",
              mode: "off",
              requiredFilterColumns: ["dt"]
            },
            arbitrary: { description: SENTINEL }
          }
        }
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = (result.payload as { result: { _meta: Record<string, unknown> } }).result._meta;
    expect(meta.progressToken).toBe(7);
    const lucy = meta.lucy as Record<string, unknown>;
    expect(lucy.contract).toBe("lucy-r1-controlled-data-service");
    expect(lucy.tool).toBe("lucy_read_source");
    expect(lucy.upstreamTool).toBe("sl_read_source");
    expect(lucy.exposureDigest).toBe("digest-keep");
    expect(lucy.progressToken).toBe("tok-legacy");
    expect(lucy.exposure).toEqual({ digest: "digest-keep" });
    expect(lucy.sources).toEqual([
      {
        connectionId: SRC.connectionId,
        schema: SRC.schema,
        sourceName: SRC.sourceName,
        physicalTable: "dataforai.orders",
        extractionMethod: "field_ref",
        confidence: "high"
      }
    ]);
    expect(lucy.guardrails).toEqual({
      rawSqlAllowed: false,
      writeOperationsAllowed: false,
      defaultLimit: 100,
      maxLimit: 1000,
      maxConcurrentQueries: 8
    });
    expect(lucy.result).toEqual({ rowCount: null, columnCount: 2, truncated: false });
    expect(lucy.queryGuard).toEqual({
      source: "orders",
      mode: "off",
      requiredFilterColumns: ["dt"]
    });
    const provenance = lucy.provenance as Record<string, unknown>;
    expect(provenance.connectionId).toBe(SRC.connectionId);
    expect(provenance.sourceName).toBe(SRC.sourceName);
    expect(provenance.sourceResolution).toBe("acl_source_map");
    expect(provenance.freshness).toEqual({ status: "not_checked", tool: "lucy_freshness" });
    expect(provenance).not.toHaveProperty("note");
    expect(lucy).not.toHaveProperty("arbitrary");
    const wire = JSON.stringify(result.payload);
    expect(wire).not.toContain(SENTINEL);
    expect(wire).not.toMatch(/\bstart_pv\b/);
  });

  it("isError / id nested object shapes deny (no protocol-type bypass)", () => {
    const decision = trimmedDecision();
    const columns = [
      { name: "dt" },
      { name: "start_pv", description: SENTINEL },
      { name: "platform" }
    ];
    const badId = applyDiscoveryTrim(
      {
        jsonrpc: "2.0",
        id: { nested: { columns: [{ name: "start_pv", description: SENTINEL }] } },
        result: {
          structuredContent: {
            name: "orders",
            connectionId: SRC.connectionId,
            schema: SRC.schema,
            sourceName: SRC.sourceName,
            columns
          }
        }
      },
      decision,
      "read_source_columns",
      { authorizedSource: SRC }
    );
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);

    const badIsError = applyDiscoveryTrim(
      {
        jsonrpc: "2.0",
        id: "req-iserror",
        result: {
          isError: { leak: SENTINEL, columns: [{ name: "start_pv" }] },
          structuredContent: {
            name: "orders",
            connectionId: SRC.connectionId,
            schema: SRC.schema,
            sourceName: SRC.sourceName,
            columns
          }
        }
      },
      decision,
      "read_source_columns",
      { authorizedSource: SRC }
    );
    expect(badIsError.ok).toBe(false);
    if (!badIsError.ok) expect(badIsError.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("outer envelope sourceName/connectionId/schema conflicting with inner → deny", () => {
    const decision = trimmedDecision();
    const payload = {
      jsonrpc: "2.0",
      id: "req-outer-id",
      connectionId: "evil-conn",
      schema: "evil-schema",
      sourceName: "orders",
      result: {
        structuredContent: {
          name: "orders",
          connectionId: SRC.connectionId,
          schema: SRC.schema,
          sourceName: SRC.sourceName,
          columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
        }
      }
    };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("missing schema resolves unique trusted ledger key — not '_' bypass of trimmed source", async () => {
    pinServingGeneration(trimmedSnapshot(["start_pv"]));
    const payload = {
      columns: [
        { name: "dt" },
        { name: "start_pv", description: SENTINEL },
        { name: "platform" }
      ]
    };
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(payload),
      connectionId: SRC.connectionId,
      schema: undefined,
      sourceName: SRC.sourceName,
      carrierKind: "read_source_columns"
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const cols = (result.payload as { columns: Array<{ name: string }> }).columns.map((c) => c.name);
    expect(cols).toEqual(["dt", "platform"]);
    expect(JSON.stringify(result.payload)).not.toContain(SENTINEL);
  });

  it("missing schema with two same-name protected sources → deny (no '_' pin)", async () => {
    const other = { ...SRC, schema: "other_db" };
    const textA = buildTestLedgerText(SRC, ["start_pv"]);
    const textB = buildTestLedgerText(other, ["platform"]);
    const keyA = sourceKey(SRC.connectionId, SRC.schema, SRC.sourceName);
    const keyB = sourceKey(other.connectionId, other.schema, other.sourceName);
    const base = bootstrapEmptyServingGeneration("gen-ambig");
    const snap: ActivatedSnapshot = {
      ...base,
      generationId: "gen-ambig",
      upstreamExecutionGenerationId: "gen-ambig",
      admissionMode: "OPEN",
      expectedSetLoad: {
        state: "ready",
        set: new Set([keyA, keyB]),
        digest: "d",
        generationId: "gen-ambig",
        expectedSetRequired: true
      },
      exposureLedgersBySource: new Map([
        [keyA, textA],
        [keyB, textB]
      ]),
      exposureDigestPerSource: new Map([
        [keyA, parseLedgerYaml(textA, SRC).digest ?? "da"],
        [keyB, parseLedgerYaml(textB, other).digest ?? "db"]
      ])
    };
    pinServingGeneration(snap);
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: {
        columns: [{ name: "dt" }, { name: "start_pv" }, { name: "platform" }]
      },
      connectionId: SRC.connectionId,
      schema: "",
      sourceName: SRC.sourceName,
      carrierKind: "hive_columns"
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("legitimate empty schema with no ledger match keeps old fullInventory path", async () => {
    pinServingGeneration(bootstrapEmptyServingGeneration("gen-empty"));
    const payload = {
      columns: [{ name: "dt" }, { name: "start_pv", description: SENTINEL }]
    };
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(payload),
      connectionId: "unconfigured-conn",
      schema: undefined,
      sourceName: "orders",
      carrierKind: "read_source_columns"
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual(payload);
  });

  it("YAML rebuild keeps measures array shape (not forced to dict)", () => {
    const decision = trimmedDecision();
    const yamlDoc = [
      "name: orders",
      "columns:",
      "  - name: dt",
      "  - name: start_pv",
      `    description: ${SENTINEL}`,
      "  - name: platform",
      "measures:",
      "  - name: ok_count",
      "    expr: count(orders.dt)",
      "  - name: leak_sum",
      "    expr: sum(orders.start_pv)"
    ].join("\n");
    const payload = { sourceName: "orders", yaml: yamlDoc };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = result.payload as { yaml: string };
    expect(body.yaml).toMatch(/^measures:\n {2}- name: ok_count/m);
    expect(body.yaml).not.toMatch(/^measures:\n {2}ok_count:/m);
    expect(body.yaml).not.toContain("leak_sum");
    expect(body.yaml).not.toContain(SENTINEL);
  });

  it("YAML rebuild keeps columns map shape", () => {
    const decision = trimmedDecision();
    const yamlDoc = [
      "name: orders",
      "columns:",
      "  dt:",
      "    type: date",
      "  start_pv:",
      `    description: ${SENTINEL}`,
      "  platform:",
      "    type: string"
    ].join("\n");
    const payload = { sourceName: "orders", yaml: yamlDoc };
    const result = applyDiscoveryTrim(structuredClone(payload), decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = result.payload as { yaml: string };
    expect(body.yaml).toMatch(/^columns:\n {2}dt:/m);
    expect(body.yaml).not.toMatch(/^columns:\n {2}- name:/m);
    expect(body.yaml).not.toContain("start_pv");
    expect(body.yaml).not.toContain(SENTINEL);
  });

  it("prototype / dangerous keys on columns map → deny", () => {
    const decision = trimmedDecision();
    const columns: Record<string, unknown> = Object.create(null);
    columns.dt = { type: "date" };
    columns["__proto__"] = { type: "int", description: SENTINEL };
    columns["constructor"] = { type: "string" };
    columns.platform = { type: "string" };
    const payload = { name: "orders", columns };
    const result = applyDiscoveryTrim(payload, decision, "read_source_columns", {
      authorizedSource: SRC
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("derived column chain referencing hidden base is closed (omit dependents)", () => {
    const decision = trimmedDecision();
    const projected = projectAllowlistedSourceModel(
      {
        name: "orders",
        columns: [
          { name: "dt" },
          { name: "start_pv" },
          { name: "derived_a", expr: "orders.start_pv * 2" },
          { name: "derived_b", expr: "orders.derived_a + 1" },
          { name: "platform" }
        ]
      },
      decision,
      { sourceName: "orders", authorizedSource: SRC }
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    const names = projected.model.columns.map((c) =>
      typeof c === "string" ? c : (c as { name: string }).name
    );
    expect(names).toEqual(["dt", "platform"]);
    expect(JSON.stringify(projected.model)).not.toMatch(/\bderived_[ab]\b/);
  });

  it("hidden composite grain key stays qualified and is omitted without truncation", () => {
    const decision = trimmedDecision(["dt"]);
    const projected = projectAllowlistedSourceModel(
      {
        name: "orders",
        columns: [{ name: "dt" }, { name: "platform" }, { name: "region" }],
        grain: ["orders.dt", "orders.platform", "orders.region"]
      },
      decision,
      { sourceName: "orders", authorizedSource: SRC }
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.model.grain).toEqual(["orders.platform", "orders.region"]);
    expect(projected.model.grain!.every((g) => typeof g === "string" && g.includes("."))).toBe(true);
  });
});
