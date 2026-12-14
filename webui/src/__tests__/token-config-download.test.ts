/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildTokenConfigDownloadFilename,
  downloadTextFile,
  formatLocalStamp,
  slugifyForDownloadFilename,
  stampFromCreatedIso
} from "../lib/tokenConfigDownload";

describe("tokenConfigDownload helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("slugifies product titles and keeps unicode letters", () => {
    expect(slugifyForDownloadFilename("合众问数", "Lucy")).toBe("合众问数");
    expect(slugifyForDownloadFilename("  Acme Data  ", "Lucy")).toBe("Acme-Data");
    expect(slugifyForDownloadFilename("a/b:c*", "Lucy")).toBe("a-b-c");
    expect(slugifyForDownloadFilename("   ", "Lucy")).toBe("Lucy");
  });

  it("formats local stamp and falls back when created is invalid", () => {
    const fixed = new Date(2026, 11, 14, 10, 51, 3);
    expect(formatLocalStamp(fixed)).toBe("20261214-105103");
    expect(stampFromCreatedIso("not-a-date", fixed)).toBe("20261214-105103");
    const fromIso = stampFromCreatedIso("2026-06-20T00:00:00.000Z");
    expect(fromIso).toMatch(/^\d{8}-\d{6}$/);
  });

  it("builds filename from branding product, agent id, and created stamp", () => {
    const fixed = new Date(2026, 11, 14, 10, 51, 3);
    const built = buildTokenConfigDownloadFilename({
      productTitle: "合众问数",
      agentId: "lichun3",
      createdIso: "invalid",
      now: fixed
    });
    expect(built).toEqual({ ok: true, filename: "合众问数-token-lichun3-20261214-105103.txt" });
  });

  it("rejects missing agent id", () => {
    expect(
      buildTokenConfigDownloadFilename({
        productTitle: "Lucy WebUI",
        agentId: "  ",
        createdIso: "2026-06-20T00:00:00.000Z"
      })
    ).toEqual({ ok: false, reason: "missing_agent_id" });
  });

  it("downloadTextFile writes a text/plain blob and triggers anchor download", () => {
    const createObjectURL = vi.fn((_obj: Blob | MediaSource) => "blob:token-cfg");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const result = downloadTextFile("Lucy-WebUI-token-zhangsan-20260620-000000.txt", '{"mcpServers":{}}');
    expect(result).toEqual({ ok: true });
    expect(createObjectURL).toHaveBeenCalled();
    const arg = createObjectURL.mock.calls.at(-1)?.[0];
    expect(arg).toBeInstanceOf(Blob);
    if (!(arg instanceof Blob)) {
      throw new Error("expected Blob argument to createObjectURL");
    }
    expect(arg.type).toContain("text/plain");
    expect(click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:token-cfg");
  });
});
