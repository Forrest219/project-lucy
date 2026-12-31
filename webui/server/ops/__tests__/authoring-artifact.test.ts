import { describe, expect, it } from "vitest";
import { assertAuthorManifest, loadAuthorManifest, verifiedAuthorManifest } from "../authoring-artifact.js";

describe("REQ-0375 packaged author rules", () => {
  it("loads a pinned manifest without a customer configuration", async () => {
    await assertAuthorManifest();
    expect(loadAuthorManifest()).toMatchObject({ source_revision: "20261229.8" });
  });
  it("rejects missing, changed and incompatible artifacts even with the original digest field", () => {
    const manifest = loadAuthorManifest() as Record<string, unknown>;
    expect(verifiedAuthorManifest(undefined)).toBeUndefined();
    for (const change of [{ rules: [] }, { templates: [] }, { source_revision: "unknown" },
      { compatible_range: "*" }, { format_version: 2 }, { artifact_digest: "invalid" }]) {
      expect(verifiedAuthorManifest({ ...manifest, ...change })).toBeUndefined();
    }
  });
});
