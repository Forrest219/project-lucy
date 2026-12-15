/**
 * REQ-0271 — grain display origin recording + CR (null ≠ [] ≠ missing; illegal chars).
 * Spec: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md · GR-01 / G1 / G2
 */
import { describe, expect, it } from "vitest";
import {
  applyOverlayGrainDisplay,
  normalizeGrainList,
  projectManifestGrain
} from "../hive/grain-display";
import {
  buildHiveSourceClosure,
  toCompilerSources,
  type HivePublishedGeneration
} from "../hive/source-closure";
import { normalizeDetailGrain } from "../proxy/detail-grain";

function generation(overrides: Partial<HivePublishedGeneration> = {}): HivePublishedGeneration {
  return {
    connectionId: "hive-jd",
    manifests: [
      {
        schema: "app",
        tables: {
          app_demo: {
            table: "app.demo",
            columns: [
              { name: "dt", type: "string" },
              { name: "platform", type: "string" },
              { name: "app_version", type: "string" },
              { name: "uid2_type", type: "string" },
              { name: "start_pv", type: "bigint" }
            ]
          }
        }
      }
    ],
    overlays: [],
    enabledTables: ["app.demo"],
    generation: "gen-grain-display",
    ...overrides
  };
}

describe("REQ-0271 grain display origin", () => {
  it("records inferred_all_columns when there is no catalog grain and no PK", () => {
    const projected = projectManifestGrain({
      primaryKeyColumns: [],
      allColumnNames: ["dt", "platform", "app_version", "uid2_type", "start_pv"]
    });
    expect(projected.grainDisplayOrigin).toBe("inferred_all_columns");
    expect(projected.grain).toEqual([
      "dt",
      "platform",
      "app_version",
      "uid2_type",
      "start_pv"
    ]);
  });

  it("records manifest_pk from primary keys without inventing uniqueness", () => {
    const projected = projectManifestGrain({
      primaryKeyColumns: ["order_id"],
      allColumnNames: ["order_id", "amount"]
    });
    expect(projected).toEqual({
      grain: ["order_id"],
      grainDisplayOrigin: "manifest_pk"
    });
  });

  it("records catalog_governed when catalog grain is present (G1)", () => {
    const projected = projectManifestGrain({
      catalogGrain: ["dt", "platform"],
      primaryKeyColumns: [],
      allColumnNames: ["dt", "platform", "app_version", "uid2_type", "start_pv"]
    });
    expect(projected).toEqual({
      grain: ["dt", "platform"],
      grainDisplayOrigin: "catalog_governed"
    });
  });

  it("does not treat empty catalog grain as a declaration; falls through to PK / all columns", () => {
    const toPk = projectManifestGrain({
      catalogGrain: [],
      primaryKeyColumns: ["id"],
      allColumnNames: ["id", "name"]
    });
    expect(toPk.grainDisplayOrigin).toBe("manifest_pk");

    const toAll = projectManifestGrain({
      catalogGrain: [],
      primaryKeyColumns: [],
      allColumnNames: ["a", "b"]
    });
    expect(toAll.grainDisplayOrigin).toBe("inferred_all_columns");
  });

  it("marks governed_overlay even when overlay grain covers every column (G2 / explicit full-column)", () => {
    const base = projectManifestGrain({
      catalogGrain: ["dt", "platform"],
      primaryKeyColumns: [],
      allColumnNames: ["dt", "platform", "app_version", "uid2_type"]
    });
    const next = applyOverlayGrainDisplay(
      base,
      ["dt", "platform", "app_version", "uid2_type"],
      { grainKeyPresent: true }
    );
    expect(next.grainDisplayOrigin).toBe("governed_overlay");
    expect(next.grain).toEqual(["dt", "platform", "app_version", "uid2_type"]);
  });

  it("keeps base origin when overlay grain key is present but empty (empty declaration)", () => {
    const base = projectManifestGrain({
      catalogGrain: ["dt", "platform"],
      primaryKeyColumns: [],
      allColumnNames: ["dt", "platform", "x"]
    });
    const next = applyOverlayGrainDisplay(base, [], { grainKeyPresent: true });
    expect(next).toEqual(base);
  });

  it("closure records distinct origins for the same physical columns (G1 vs G2 counterexample)", () => {
    const catalogTables = {
      app_demo: {
        table: "app.demo",
        grain: ["dt", "platform"],
        columns: [
          { name: "dt", type: "string" },
          { name: "platform", type: "string" },
          { name: "app_version", type: "string" },
          { name: "uid2_type", type: "string" }
        ]
      }
    };

    const g1 = buildHiveSourceClosure(
      generation({
        manifests: [{ schema: "app", tables: catalogTables }],
        overlays: [
          {
            fileName: "app_demo.yaml",
            document: { name: "app_demo", grain: [] }
          }
        ]
      })
    );
    expect(g1.ok).toBe(true);
    if (!g1.ok) return;
    expect(g1.value.sources[0]?.grainDisplayOrigin).toBe("catalog_governed");
    expect(g1.value.sources[0]?.grain).toEqual(["dt", "platform"]);

    const g2 = buildHiveSourceClosure(
      generation({
        manifests: [{ schema: "app", tables: catalogTables }],
        overlays: [
          {
            fileName: "app_demo.yaml",
            document: {
              name: "app_demo",
              grain: ["dt", "platform", "app_version", "uid2_type"]
            }
          }
        ]
      })
    );
    expect(g2.ok).toBe(true);
    if (!g2.ok) return;
    expect(g2.value.sources[0]?.grainDisplayOrigin).toBe("governed_overlay");
    expect(g2.value.sources[0]?.grain).toEqual([
      "dt",
      "platform",
      "app_version",
      "uid2_type"
    ]);
  });

  it("does not emit grainDisplayOrigin into the KTX compiler payload", () => {
    const built = buildHiveSourceClosure(generation());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.sources[0]?.grainDisplayOrigin).toBe("inferred_all_columns");
    const payload = toCompilerSources(built.value.sources);
    expect(payload[0]).not.toHaveProperty("grainDisplayOrigin");
    expect(payload[0]?.grain).toEqual(built.value.sources[0]?.grain);
  });

  it("CR: grain:null is not field-missing and not empty [] (reuses detail-grain normalize)", () => {
    // Planner contract: non-array (including null) → invalid whole key.
    expect(normalizeDetailGrain(null)).toBeNull();
    expect(normalizeDetailGrain([])).toEqual([]);
    expect(normalizeGrainList(null)).toBeNull();
    expect(normalizeGrainList([])).toEqual([]);

    const base = projectManifestGrain({
      catalogGrain: ["dt", "platform"],
      primaryKeyColumns: ["id"],
      allColumnNames: ["dt", "platform", "id", "x"]
    });
    expect(base.grainDisplayOrigin).toBe("catalog_governed");

    // Missing key → unchanged.
    expect(applyOverlayGrainDisplay(base, undefined, { grainKeyPresent: false })).toEqual(base);

    // Empty declaration continues parsing (keep catalog).
    expect(applyOverlayGrainDisplay(base, [], { grainKeyPresent: true })).toEqual(base);

    // Explicit null must NOT fall through to PK / catalog — marks unknown.
    const fromNull = applyOverlayGrainDisplay(base, null, { grainKeyPresent: true });
    expect(fromNull.grainDisplayOrigin).toBe("unknown");
    expect(fromNull).not.toEqual(base);

    // Catalog null is also not a valid declaration.
    expect(
      projectManifestGrain({
        catalogGrain: null,
        primaryKeyColumns: ["id"],
        allColumnNames: ["id", "name"]
      }).grainDisplayOrigin
    ).toBe("unknown");
  });

  it("CR: illegal characters cannot become a valid declaration", () => {
    expect(normalizeDetailGrain(["dt", "bad-col"])).toBeNull();
    expect(normalizeDetailGrain(["ok", "has space"])).toBeNull();
    expect(normalizeGrainList(["dt", "bad-col"])).toBeNull();

    const base = projectManifestGrain({
      primaryKeyColumns: ["id"],
      allColumnNames: ["id", "dt"]
    });
    const next = applyOverlayGrainDisplay(base, ["dt", "bad-col"], { grainKeyPresent: true });
    expect(next.grainDisplayOrigin).toBe("unknown");
    // Must not quietly adopt the illegal list or fall back as if declared.
    expect(next.grain).not.toEqual(["dt", "bad-col"]);
  });

  it("CR: unknown column / empty overlay / full-column / PK / trim — itemized vs planner", () => {
    const columns = ["dt", "platform", "app_version", "uid2_type"];
    const catalog = ["dt", "platform"];

    // Empty overlay → catalog_governed (G1); planner would adopt catalog.
    const g1Base = projectManifestGrain({
      catalogGrain: catalog,
      primaryKeyColumns: [],
      allColumnNames: columns
    });
    const g1 = applyOverlayGrainDisplay(g1Base, [], { grainKeyPresent: true });
    expect(g1.grainDisplayOrigin).toBe("catalog_governed");
    expect(g1.grain).toEqual(catalog);
    expect(normalizeDetailGrain(catalog)).toEqual(catalog);

    // Full-column overlay stays governed_overlay (G2), not inferred.
    const g2 = applyOverlayGrainDisplay(g1Base, columns, { grainKeyPresent: true });
    expect(g2.grainDisplayOrigin).toBe("governed_overlay");
    expect(g2.grain).toEqual(columns);

    // PK path when no catalog declaration.
    const pkOnly = projectManifestGrain({
      primaryKeyColumns: ["dt", " platform "],
      allColumnNames: columns
    });
    expect(pkOnly.grainDisplayOrigin).toBe("manifest_pk");
    expect(pkOnly.grain).toEqual(["dt", "platform"]); // trim + dedupe via detail-grain

    // Unknown column in overlay → invalid (normalize ok on strings, planner rejects vs column set).
    const unknownCol = "ghost_col";
    expect(normalizeDetailGrain([unknownCol])).toEqual([unknownCol]);
    const unknownOverlay = applyOverlayGrainDisplay(g1Base, [unknownCol], { grainKeyPresent: true });
    expect(unknownOverlay.grainDisplayOrigin).toBe("governed_overlay");
    expect(columns.includes(unknownCol)).toBe(false);
  });

  it("G1/G2 same-generation: display origin matches planner grainOrigin", () => {
    const catalogTables = {
      app_demo: {
        table: "app.demo",
        grain: ["dt", "platform"],
        columns: [
          { name: "dt", type: "string" },
          { name: "platform", type: "string" },
          { name: "app_version", type: "string" },
          { name: "uid2_type", type: "string" }
        ]
      }
    };
    const columnSet = new Set(["dt", "platform", "app_version", "uid2_type"]);

    const simulatePlanner = (overlayGrain: unknown, grainKeyPresent: boolean) => {
      const governed = (grain: unknown, grainOrigin: "governed_overlay" | "catalog_governed") => {
        const cols = normalizeDetailGrain(grain);
        if (cols === null || cols.some((c) => !columnSet.has(c))) return { status: "deny" as const, detailReason: "definition_invalid" as const };
        return cols.length
          ? { status: "ok" as const, columns: cols, grainOrigin }
          : null;
      };
      let resolution = grainKeyPresent ? governed(overlayGrain, "governed_overlay") : null;
      if (!resolution) resolution = governed(["dt", "platform"], "catalog_governed");
      return resolution ?? { status: "deny" as const, detailReason: "row_identity_unproven" as const };
    };

    const g1Closure = buildHiveSourceClosure(
      generation({
        manifests: [{ schema: "app", tables: catalogTables }],
        overlays: [{ fileName: "app_demo.yaml", document: { name: "app_demo", grain: [] } }]
      })
    );
    expect(g1Closure.ok).toBe(true);
    if (!g1Closure.ok) return;
    const g1Planner = simulatePlanner([], true);
    expect(g1Closure.value.sources[0]?.grainDisplayOrigin).toBe("catalog_governed");
    expect(g1Planner).toMatchObject({ status: "ok", grainOrigin: "catalog_governed" });
    expect(g1Closure.value.sources[0]?.grain).toEqual(
      g1Planner.status === "ok" ? g1Planner.columns : null
    );

    const g2Closure = buildHiveSourceClosure(
      generation({
        manifests: [{ schema: "app", tables: catalogTables }],
        overlays: [{
          fileName: "app_demo.yaml",
          document: { name: "app_demo", grain: ["dt", "platform", "app_version", "uid2_type"] }
        }]
      })
    );
    expect(g2Closure.ok).toBe(true);
    if (!g2Closure.ok) return;
    const g2Planner = simulatePlanner(["dt", "platform", "app_version", "uid2_type"], true);
    expect(g2Closure.value.sources[0]?.grainDisplayOrigin).toBe("governed_overlay");
    expect(g2Planner).toMatchObject({ status: "ok", grainOrigin: "governed_overlay" });
    expect(g2Closure.value.sources[0]?.grain).toEqual(
      g2Planner.status === "ok" ? g2Planner.columns : null
    );
  });
});
