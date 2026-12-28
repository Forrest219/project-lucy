import { describe, expect, it } from "vitest";
import { isPublicUiPath } from "../lib/publicAccess";

describe("isPublicUiPath", () => {
  it("allows login, start, and help without a WebUI session", () => {
    expect(isPublicUiPath("/login")).toBe(true);
    expect(isPublicUiPath("/start")).toBe(true);
    expect(isPublicUiPath("/start/")).toBe(true);
    expect(isPublicUiPath("/start/extra")).toBe(false);
    expect(isPublicUiPath("/Start")).toBe(false);
    expect(isPublicUiPath("/help")).toBe(true);
    for (const path of ["/help/", "/help/quick-start", "/help/unknown_1/"]) {
      expect(isPublicUiPath(path)).toBe(true);
    }
    for (const path of ["/Help", "/helped", "/help//", "/help/a/b", "/help/a%2Fb", "/help/..", "/help/a.md", "/help/%61"]) {
      expect(isPublicUiPath(path)).toBe(false);
    }
    expect(isPublicUiPath("/overview")).toBe(false);
    expect(isPublicUiPath("/admin/agents")).toBe(false);
  });
});
