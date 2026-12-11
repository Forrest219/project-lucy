import { describe, expect, it } from "vitest";
import { findManifestOverlayField, manifestOverlayMessage } from "../semantic-manifest-guard.js";

describe("REQ-0149 D1 manifest overlay field guard", () => {
  it("rejects overlay-only keys at the YAML root", () => {
    for (const key of ["measures", "segments", "grain"]) {
      expect(findManifestOverlayField({ [key]: [], tables: {} })).toEqual({ table: null, key });
    }
  });

  it("rejects overlay-only keys inside tables[*] entries", () => {
    const violation = findManifestOverlayField({
      tables: {
        orders: { table: "bd.orders", columns: [] },
        costs: { table: "bd.costs", measures: [{ name: "amount", expr: "sum(amount)" }] }
      }
    });
    expect(violation).toEqual({ table: "costs", key: "measures" });
    expect(manifestOverlayMessage(violation!)).toContain("costs");
    expect(manifestOverlayMessage(violation!)).toContain("semantic-layer/<connection>/<source>.yaml");
  });

  it("allows a legal manifest and non-object inputs", () => {
    expect(findManifestOverlayField({ tables: { orders: { table: "bd.orders", columns: [] } } })).toBeNull();
    expect(findManifestOverlayField(null)).toBeNull();
    expect(findManifestOverlayField([])).toBeNull();
    expect(findManifestOverlayField("x")).toBeNull();
  });
});
