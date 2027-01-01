import { describe, expect, it } from "vitest";
import {
  assertAuthorManifest,
  loadAuthorManifest,
  satisfiesCompatibleRange,
  verifiedAuthorManifest
} from "../authoring-artifact.js";

describe("REQ-0375 packaged author rules", () => {
  it("loads a pinned manifest without a customer configuration", async () => {
    await assertAuthorManifest();
    expect(await loadAuthorManifest()).toMatchObject({ source_revision: "20261229.8" });
  });
  it("rejects missing, changed and incompatible artifacts even with the original digest field", async () => {
    const manifest = await loadAuthorManifest() as Record<string, unknown>;
    expect(await verifiedAuthorManifest(undefined)).toBeUndefined();
    for (const change of [{ rules: [] }, { templates: [] }, { source_revision: "unknown" },
      { compatible_range: "*" }, { format_version: 2 }, { artifact_digest: "invalid" }]) {
      expect(await verifiedAuthorManifest({ ...manifest, ...change })).toBeUndefined();
    }
  });

  it("evaluates compatible_range as a real semver range instead of a literal string", () => {
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "0.46.0")).toBe(true);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "0.46.1")).toBe(true);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "0.46.9")).toBe(true);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "0.45.1")).toBe(false);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "0.47.0")).toBe(false);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "0.46.10")).toBe(true);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "v0.46.1")).toBe(false);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "01.0.0")).toBe(false);
    expect(satisfiesCompatibleRange("*", "0.46.1")).toBe(false);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0 || >=0.48.0", "0.48.1")).toBe(false);
    expect(satisfiesCompatibleRange(">=0.46.0 <0.47.0", "not-a-version")).toBe(false);
  });

  it("never lets environment variables override the frozen development target", async () => {
    const previous = {
      LUCY_VERSION: process.env.LUCY_VERSION,
      VITE_LUCY_VERSION: process.env.VITE_LUCY_VERSION,
      LUCY_RELEASE_CHANNEL: process.env.LUCY_RELEASE_CHANNEL
    };
    try {
      process.env.LUCY_VERSION = "0.45.1";
      process.env.VITE_LUCY_VERSION = "0.45.1";
      process.env.LUCY_RELEASE_CHANNEL = "preview";
      // 开发源码按冻结目标 0.46.0 求值，不读环境变量或仓内 VERSION。
      expect(await loadAuthorManifest()).toMatchObject({ source_revision: "20261229.8" });
      process.env.LUCY_VERSION = "9.9.9";
      expect(await loadAuthorManifest()).toMatchObject({ source_revision: "20261229.8" });
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
