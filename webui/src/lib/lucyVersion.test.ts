import { describe, expect, it } from "vitest";
import {
  formatLucyVersionLabel,
  normalizeLucyProductVersion,
  resolveVersionDisplay
} from "./lucyVersion";

const PREVIEW_FIELDS = {
  productVersion: "0.45.0",
  lucyVersion: "0.45.0",
  releaseChannel: "preview",
  candidateVersion: null,
  displayVersion: "0.45.0 Preview"
};

describe("Lucy product version label", () => {
  it("normalizes valid numeric versions", () => {
    expect(normalizeLucyProductVersion(" v0.18.0 ")).toBe("0.18.0");
    expect(formatLucyVersionLabel("0.18.0")).toBe("0.18.0");
  });

  it("does not display malformed build metadata as a product version", () => {
    expect(normalizeLucyProductVersion("garbage")).toBeUndefined();
    expect(formatLucyVersionLabel("garbage")).toBe("unknown");
  });
});

describe("resolveVersionDisplay (REQ-030-072 §3.3)", () => {
  it("shows Preview only when all three new fields match the canonical number", () => {
    expect(resolveVersionDisplay(PREVIEW_FIELDS)).toMatchObject({
      productVersion: "0.45.0",
      productText: "0.45.0",
      preview: true,
      stageUnrecorded: false,
      versionConflict: false,
      noVersion: false,
      untrustedVersion: false
    });
  });

  it("shows stage unrecorded with no Preview for a controlled unknown channel", () => {
    const display = resolveVersionDisplay({
      productVersion: "0.45.0",
      lucyVersion: "0.45.0",
      releaseChannel: "unknown",
      candidateVersion: null,
      displayVersion: "0.45.0"
    });
    expect(display.preview).toBe(false);
    expect(display.stageUnrecorded).toBe(true);
    expect(display.productText).toBe("0.45.0");
  });

  it("keeps the legacy lucyVersion fallback and marks the stage unrecorded", () => {
    const display = resolveVersionDisplay({ lucyVersion: "v0.20.0" });
    expect(display.productVersion).toBe("0.20.0");
    expect(display.productText).toBe("0.20.0");
    expect(display.preview).toBe(false);
    expect(display.stageUnrecorded).toBe(true);
    expect(display.versionConflict).toBe(false);
  });

  it("prefers a valid productVersion and flags a conflicting legacy key", () => {
    const display = resolveVersionDisplay({ productVersion: "0.45.0", lucyVersion: "0.44.9" });
    expect(display.productVersion).toBe("0.45.0");
    expect(display.productText).toBe("0.45.0");
    expect(display.versionConflict).toBe(true);
    expect(display.stageUnrecorded).toBe(true);
  });

  it("never falls back to legacy when the canonical primary key is illegal", () => {
    const display = resolveVersionDisplay({
      productVersion: "garbage",
      lucyVersion: "0.44.0",
      releaseChannel: "preview",
      candidateVersion: null,
      displayVersion: "0.44.0 Preview"
    });
    expect(display.productVersion).toBeNull();
    expect(display.productText).toBe("unknown");
    expect(display.untrustedVersion).toBe(true);
    expect(display.preview).toBe(false);
    expect(display.stageUnrecorded).toBe(true);
  });

  it("reports an empty payload without inventing a number", () => {
    const display = resolveVersionDisplay({});
    expect(display.productVersion).toBeNull();
    expect(display.productText).toBe("unknown");
    expect(display.noVersion).toBe(true);
    expect(display.untrustedVersion).toBe(false);
    expect(display.preview).toBe(false);
  });

  it.each([
    ["conflicting keys", { ...PREVIEW_FIELDS, lucyVersion: "0.44.2" }],
    ["missing releaseChannel", { ...PREVIEW_FIELDS, releaseChannel: undefined }],
    ["unknown releaseChannel enum", { ...PREVIEW_FIELDS, releaseChannel: "stable" }],
    ["missing candidateVersion", { ...PREVIEW_FIELDS, candidateVersion: undefined }],
    ["non-null candidateVersion", { ...PREVIEW_FIELDS, candidateVersion: "0.45.0-rc.1" }],
    ["missing displayVersion", { ...PREVIEW_FIELDS, displayVersion: undefined }],
    ["mismatched displayVersion", { ...PREVIEW_FIELDS, displayVersion: "0.46.0 Preview" }],
    ["wrong-case displayVersion", { ...PREVIEW_FIELDS, displayVersion: "0.45.0 preview" }],
    ["v-prefixed primary key", { ...PREVIEW_FIELDS, productVersion: "v0.45.0" }],
    ["malformed primary key", { ...PREVIEW_FIELDS, productVersion: "0.45" }]
  ])("does not show Preview for %s", (_label, payload) => {
    const display = resolveVersionDisplay(payload);
    expect(display.preview).toBe(false);
    expect(display.stageUnrecorded).toBe(true);
  });
});
