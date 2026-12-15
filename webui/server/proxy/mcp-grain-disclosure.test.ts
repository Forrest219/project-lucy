/**
 * REQ-0271 · GR grain disclosure on MCP source / explain / deny paths.
 * Spec: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md · GR-01/02 · G1/G2 · F1
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  areIdentityColumnsVisible,
  attachDetailEligibility,
  attachDetailEligibilityToDetailDenial,
  attachDetailEligibilityToExplainResult,
  attachDetailEligibilityToReadSourcePayload,
  buildSameGenerationEligibility,
  countVisibleColumnsFromPayload,
  GRAIN_UNPROVEN_HANDOFF_MESSAGE
} from "./mcp-grain-disclosure.js";

const here = dirname(fileURLToPath(import.meta.url));

const captureDetailGrainView = vi.fn();
const resolvePublishedDetailGrain = vi.fn();
const detailGrainViewIsCurrent = vi.fn();

vi.mock("./detail-grain.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./detail-grain.js")>();
  return {
    ...actual,
    captureDetailGrainView: (...args: unknown[]) => captureDetailGrainView(...args),
    resolvePublishedDetailGrain: (...args: unknown[]) => resolvePublishedDetailGrain(...args),
    detailGrainViewIsCurrent: (...args: unknown[]) => detailGrainViewIsCurrent(...args)
  };
});

function provenView() {
  return {
    projectRoot: "/tmp",
    proof: { state: "proven" },
    sourceMap: new Map(),
    exposureSnapshot: { generationId: "g1" },
    executionSource: { connectionId: "hive-jd", sourceName: "app_demo" }
  };
}

beforeEach(() => {
  captureDetailGrainView.mockReset();
  resolvePublishedDetailGrain.mockReset();
  detailGrainViewIsCurrent.mockReset();
  captureDetailGrainView.mockImplementation(async () => ({
    ok: true as const,
    view: provenView()
  }));
  detailGrainViewIsCurrent.mockResolvedValue("current" as const);
  resolvePublishedDetailGrain.mockImplementation(
    async (_view: unknown, _c: string, sourceName: string) => {
      if (sourceName === "g1_source") {
        return {
          status: "ok" as const,
          columns: ["dt", "platform"],
          grainOrigin: "catalog_governed" as const
        };
      }
      if (sourceName === "g2_source") {
        return {
          status: "ok" as const,
          columns: ["dt", "platform", "app_version", "uid2_type"],
          grainOrigin: "governed_overlay" as const
        };
      }
      if (sourceName === "invalid_source") {
        return { status: "deny" as const, detailReason: "definition_invalid" as const };
      }
      if (sourceName === "unproven_source" || sourceName === "f1_source") {
        return { status: "deny" as const, detailReason: "row_identity_unproven" as const };
      }
      return { status: "deny" as const, detailReason: "row_identity_unproven" as const };
    }
  );
});

const G1_YAML = [
  "name: g1_source",
  "columns:",
  "  - name: dt",
  "  - name: platform",
  "  - name: app_version",
  "  - name: uid2_type",
  "grain:",
  "  - dt",
  "  - platform"
].join("\n");

const G2_YAML = [
  "name: g2_source",
  "columns:",
  "  - name: dt",
  "  - name: platform",
  "  - name: app_version",
  "  - name: uid2_type",
  "grain:",
  "  - dt",
  "  - platform",
  "  - app_version",
  "  - uid2_type"
].join("\n");

const F1_YAML = [
  "name: f1_source",
  "columns:",
  "  - name: dt",
  "  - name: platform",
  "  - name: app_version",
  "  - name: uid2_type",
  "  - name: start_pv"
].join("\n");

describe("REQ-0271 mcp grain disclosure helpers", () => {
  it("G1/G2 same-generation summaries: catalog vs overlay, both declared", () => {
    expect(
      buildSameGenerationEligibility({
        displayOrigin: "catalog_governed",
        plannerGrainOrigin: "catalog_governed",
        visibleColumnCount: 4
      })
    ).toEqual({ displayOrigin: "catalog_governed", identity: "declared" });

    expect(
      buildSameGenerationEligibility({
        displayOrigin: "governed_overlay",
        plannerGrainOrigin: "governed_overlay",
        visibleColumnCount: 4
      })
    ).toEqual({ displayOrigin: "governed_overlay", identity: "declared" });
  });

  it("Hive read_source success attaches detailEligibility using recorded origin (G1)", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: {
        ok: true,
        columns: [
          { name: "dt" },
          { name: "platform" },
          { name: "app_version" },
          { name: "uid2_type" }
        ],
        grain: ["dt", "platform"],
        grainDisplayOrigin: "catalog_governed",
        dialect: "hive"
      }
    });
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });
    expect(payload.ok).toBe(true);
    expect(payload.dialect).toBe("hive");
    expect(countVisibleColumnsFromPayload(payload)).toBe(4);
  });

  it("Hive read_source G2 overlay origin stays governed_overlay", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g2_source",
      payload: {
        ok: true,
        columns: [
          { name: "dt" },
          { name: "platform" },
          { name: "app_version" },
          { name: "uid2_type" }
        ],
        grain: ["dt", "platform", "app_version", "uid2_type"],
        grainDisplayOrigin: "governed_overlay"
      }
    });
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "governed_overlay",
      identity: "declared"
    });
  });

  it("G1 real YAML shape {sourceName,yaml}: summary sibling, yaml body untouched", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: { sourceName: "g1_source", yaml: G1_YAML }
    });
    expect(payload.sourceName).toBe("g1_source");
    expect(payload.yaml).toBe(G1_YAML);
    expect(String(payload.yaml)).not.toMatch(/detailEligibility/);
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });
  });

  it("G2 real YAML shape attaches governed_overlay without rewriting yaml", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g2_source",
      payload: { sourceName: "g2_source", yaml: G2_YAML }
    });
    expect(payload.yaml).toBe(G2_YAML);
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "governed_overlay",
      identity: "declared"
    });
  });

  it("F1 YAML shape: proven but undeclared → unproven; no displayOrigin guess from column count", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "f1_source",
      payload: { sourceName: "f1_source", yaml: F1_YAML }
    });
    expect(payload.yaml).toBe(F1_YAML);
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "unknown",
      identity: "unproven",
      blockedAt: "identity"
    });
  });

  it("columns map form counts visible columns and attaches summary", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: {
        ok: true,
        columns: {
          dt: { type: "date" },
          platform: { type: "string" },
          app_version: { type: "string" },
          uid2_type: { type: "string" }
        },
        grain: ["dt", "platform"],
        grainDisplayOrigin: "catalog_governed"
      }
    });
    expect(countVisibleColumnsFromPayload(payload)).toBe(4);
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });
  });

  it("nested YAML in JSON text + structuredContent stay copy-consistent", async () => {
    const envelope = { sourceName: "g1_source", yaml: G1_YAML };
    const payload = {
      jsonrpc: "2.0",
      id: "1",
      result: {
        content: [{ type: "text", text: JSON.stringify(envelope) }],
        structuredContent: { ...envelope }
      }
    };
    const next = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload
    });
    expect(next.jsonrpc).toBe("2.0");
    const text = (next.result as { content: Array<{ text: string }> }).content[0]!.text;
    const fromText = JSON.parse(text) as {
      sourceName: string;
      yaml: string;
      detailEligibility: unknown;
    };
    const fromStructured = (next.result as { structuredContent: typeof fromText }).structuredContent;
    expect(fromText.yaml).toBe(G1_YAML);
    expect(fromStructured.yaml).toBe(G1_YAML);
    expect(fromText.detailEligibility).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });
    expect(fromStructured.detailEligibility).toEqual(fromText.detailEligibility);
    expect(fromText.yaml).not.toMatch(/detailEligibility/);
  });

  it("proxy envelope: attaches inside result.content[0].text without breaking JSON-RPC", async () => {
    const bare = {
      ok: true,
      columns: [{ name: "dt" }, { name: "platform" }],
      grain: ["dt", "platform"],
      grainDisplayOrigin: "catalog_governed"
    };
    const envelope = {
      jsonrpc: "2.0",
      id: "1",
      result: {
        content: [{ type: "text", text: JSON.stringify(bare) }]
      }
    };
    const next = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: envelope
    });
    expect(next.jsonrpc).toBe("2.0");
    const text = (next.result as { content: Array<{ text: string }> }).content[0]!.text;
    const parsed = JSON.parse(text) as { detailEligibility: unknown; ok: boolean };
    expect(parsed.ok).toBe(true);
    expect(parsed.detailEligibility).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });
  });

  it("reports an invalid key only with a full inventory proof, without copying the key", async () => {
    const read = (fullInventory?: boolean, identityVisible?: boolean) =>
      attachDetailEligibilityToReadSourcePayload({
        connectionId: "hive-jd",
        sourceName: "invalid_source",
        fullInventory,
        identityVisible,
        payload: { columns: [{ name: "dt" }], grain: ["dt", "nonexistent_column"] }
      });
    const full = await read(true);
    expect(full.detailEligibility).toMatchObject({ identity: "invalid", blockedAt: "identity" });
    expect(JSON.stringify(full.detailEligibility)).not.toContain("nonexistent_column");
    expect(await read()).not.toHaveProperty("detailEligibility");
    expect(await read(false)).not.toHaveProperty("detailEligibility");
    expect(await read(true, false)).not.toHaveProperty("detailEligibility");
  });

  it("omits summary when identity grain columns are hidden (hidden-dependency review)", async () => {
    const visible = new Set(["dt", "platform"]);
    expect(areIdentityColumnsVisible(["dt", "platform", "secret_key"], visible)).toBe(false);

    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g2_source",
      identityVisible: false,
      payload: {
        ok: true,
        columns: [{ name: "dt" }, { name: "platform" }],
        grain: ["dt", "platform", "app_version", "uid2_type"],
        grainDisplayOrigin: "governed_overlay"
      }
    });
    expect(payload).not.toHaveProperty("detailEligibility");
    expect(payload.ok).toBe(true);
  });

  it("omits summary on zero visible columns, YAML empty columns, and error payloads", async () => {
    const empty = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: { ok: true, columns: [] }
    });
    expect(empty).not.toHaveProperty("detailEligibility");

    const emptyYaml = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: { sourceName: "g1_source", yaml: "name: g1_source\ncolumns: []\n" }
    });
    expect(emptyYaml).not.toHaveProperty("detailEligibility");
    expect(emptyYaml.yaml).toBe("name: g1_source\ncolumns: []\n");

    const err = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: { ok: false, reason: "denied" }
    });
    expect(err).not.toHaveProperty("detailEligibility");
  });

  it("unknown / unresolved source omits summary (no disclosure)", async () => {
    captureDetailGrainView.mockResolvedValueOnce({
      ok: false as const,
      reason: "unavailable" as const,
      stage: "source_unresolved"
    });
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "missing_table",
      payload: { sourceName: "missing_table", yaml: F1_YAML }
    });
    expect(payload).not.toHaveProperty("detailEligibility");
    expect(payload.yaml).toBe(F1_YAML);
  });

  it("after await, stale generation omits summary (mid-generation / revoke)", async () => {
    detailGrainViewIsCurrent.mockResolvedValue("stale" as const);
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: { sourceName: "g1_source", yaml: G1_YAML }
    });
    expect(payload).not.toHaveProperty("detailEligibility");
    expect(payload.yaml).toBe(G1_YAML);
  });

  it("does not guess displayOrigin from column count when planner denies unproven", async () => {
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "unproven_source",
      payload: {
        ok: true,
        columns: [{ name: "a" }, { name: "b" }, { name: "c" }],
        grain: ["a", "b", "c"]
      }
    });
    expect(payload.detailEligibility).toEqual({
      displayOrigin: "unknown",
      identity: "unproven",
      blockedAt: "identity"
    });
  });

  it("explain path attaches the same summary from detailPlanning (no execution)", async () => {
    const result = await attachDetailEligibilityToExplainResult({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      result: {
        allowed: true,
        executed: false,
        detailPlanning: {
          available: true,
          grainOrigin: "catalog_governed",
          grainFields: ["dt", "platform"]
        }
      },
      recordedDisplayOrigin: "catalog_governed",
      visibleColumnCount: 4
    });
    expect(result.detailEligibility).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });
    expect(result.executed).toBe(false);
  });

  it("deny path attaches unproven summary + handoff without changing detail_reason", async () => {
    const data = await attachDetailEligibilityToDetailDenial({
      connectionId: "hive-jd",
      sourceName: "unproven_source",
      detailReason: "row_identity_unproven",
      recordedDisplayOrigin: "inferred_all_columns",
      data: {
        detail_reason: "row_identity_unproven",
        next_step: {
          action: "diagnose_source",
          calls: [],
          message: "legacy english hint",
          retryable: false
        }
      }
    });
    expect(data.detail_reason).toBe("row_identity_unproven");
    expect(data.detailEligibility).toEqual({
      displayOrigin: "inferred_all_columns",
      identity: "unproven",
      blockedAt: "identity"
    });
    expect((data.next_step as { message: string }).message).toBe(GRAIN_UNPROVEN_HANDOFF_MESSAGE);
  });

  it("deny path: invalid stays invalid; grain_not_exposed omits summary", async () => {
    const invalid = await attachDetailEligibilityToDetailDenial({
      connectionId: "hive-jd",
      sourceName: "invalid_source",
      detailReason: "definition_invalid",
      recordedDisplayOrigin: "unknown",
      data: { detail_reason: "definition_invalid" }
    });
    expect(invalid.detailEligibility).toEqual({
      displayOrigin: "unknown",
      identity: "invalid",
      blockedAt: "identity"
    });

    const hidden = await attachDetailEligibilityToDetailDenial({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      detailReason: "grain_not_exposed",
      data: { detail_reason: "grain_not_exposed" }
    });
    expect(hidden).not.toHaveProperty("detailEligibility");
  });

  it("attachDetailEligibility omits key when summary is null", () => {
    expect(attachDetailEligibility({ ok: true, detailEligibility: { x: 1 } }, null)).toEqual({
      ok: true
    });
  });

  it("unsafe YAML parse omits summary and leaves envelope untouched", async () => {
    const yaml = "name: g1_source\ncolumns:\n  - !!js/undefined name: dt\n";
    const payload = await attachDetailEligibilityToReadSourcePayload({
      connectionId: "hive-jd",
      sourceName: "g1_source",
      payload: { sourceName: "g1_source", yaml }
    });
    expect(payload).not.toHaveProperty("detailEligibility");
    expect(payload.yaml).toBe(yaml);
  });
});

describe("REQ-0271 mcp-proxy.ts GR binding (not helper-only)", () => {
  it("mcp-proxy imports and calls GR attach helpers on source / explain / deny regions", () => {
    const src = readFileSync(join(here, "mcp-proxy.ts"), "utf8");
    expect(src).toMatch(/from ["']\.\/mcp-grain-disclosure\.js["']/);
    expect(src).not.toMatch(/req0271-mcp-proxy-wiring/);
    expect(src).toMatch(/attachDetailEligibilityToReadSourcePayload/);
    expect(src).toMatch(/attachDetailEligibilityToExplainResult/);
    expect(src).toMatch(/attachDetailEligibilityToDetailDenial/);
    expect(src).not.toMatch(/attachDetailEligibilityToDetailDenial[\s\S]{0,200}detailExecution/);
  });
});
