/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildTokenConfigDownloadFilename,
  downloadTextFile,
  formatLocalStamp,
  slugifyForDownloadFilename,
  stampFromCreatedIso
} from "../lib/tokenConfigDownload";

describe("tokenConfigDownload helpers (REQ-0283)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("slugifies product titles and keeps unicode letters", () => {
    expect(slugifyForDownloadFilename("合众问数", "Lucy")).toBe("合众问数");
    expect(slugifyForDownloadFilename("  Acme Data  ", "Lucy")).toBe("Acme-Data");
    expect(slugifyForDownloadFilename("a/b:c*", "Lucy")).toBe("a-b-c");
    expect(slugifyForDownloadFilename("   ", "Lucy")).toBe("Lucy");
    expect(slugifyForDownloadFilename("--Acme__Data--", "Lucy")).toBe("Acme__Data");
  });

  it("truncates a segment to 48 code points and strips a trailing hyphen", () => {
    const longTitle = "问".repeat(60);
    expect([...slugifyForDownloadFilename(longTitle, "Lucy")]).toHaveLength(48);
    const longAscii = "a".repeat(47) + "-bbb";
    expect(slugifyForDownloadFilename(longAscii, "Lucy")).toBe("a".repeat(47));
    // A supplementary-plane letter (`\p{L}`) is one code point, not two UTF-16 units.
    const supplementaryLetter = "𠀀".repeat(50);
    expect([...slugifyForDownloadFilename(supplementaryLetter, "Lucy")]).toHaveLength(48);
  });

  it("formats local stamp and falls back when created is invalid", () => {
    const fixed = new Date(2026, 11, 14, 10, 51, 3);
    expect(formatLocalStamp(fixed)).toBe("20261214-105103");
    expect(stampFromCreatedIso("not-a-date", fixed)).toBe("20261214-105103");
    expect(stampFromCreatedIso(undefined, fixed)).toBe("20261214-105103");
    expect(stampFromCreatedIso("2026-06-20T00:00:00.000Z")).toMatch(/^\d{8}-\d{6}$/);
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

  it("uses the created timestamp in local wall clock and always ends with .txt", () => {
    const created = "2026-12-14T02:51:03.000Z";
    const built = buildTokenConfigDownloadFilename({
      productTitle: "Lucy WebUI",
      agentId: "agent_1",
      createdIso: created
    });
    expect(built).toEqual({
      ok: true,
      filename: `Lucy-WebUI-token-agent_1-${formatLocalStamp(new Date(created))}.txt`
    });
  });

  it("falls back to defaultProductTitle and then Lucy when branding product is empty", () => {
    const fixed = new Date(2026, 11, 14, 10, 51, 3);
    expect(
      buildTokenConfigDownloadFilename({
        productTitle: "   ",
        agentId: "lichun3",
        createdIso: "invalid",
        now: fixed,
        defaultProductTitle: "默认产品"
      })
    ).toEqual({ ok: true, filename: "默认产品-token-lichun3-20261214-105103.txt" });
    expect(
      buildTokenConfigDownloadFilename({
        productTitle: "",
        agentId: "lichun3",
        createdIso: "invalid",
        now: fixed
      })
    ).toEqual({ ok: true, filename: "Lucy-token-lichun3-20261214-105103.txt" });
  });

  it("rejects missing or unusable agent id", () => {
    expect(
      buildTokenConfigDownloadFilename({
        productTitle: "Lucy WebUI",
        agentId: "  ",
        createdIso: "2026-06-20T00:00:00.000Z"
      })
    ).toEqual({ ok: false, reason: "missing_agent_id" });
    expect(
      buildTokenConfigDownloadFilename({
        productTitle: "Lucy WebUI",
        agentId: "///",
        createdIso: "2026-06-20T00:00:00.000Z"
      })
    ).toEqual({ ok: false, reason: "missing_agent_id" });
  });

  it("downloadTextFile writes a text/plain;charset=utf-8 blob and triggers anchor download", async () => {
    const createObjectURL = vi.fn((_obj: Blob | MediaSource) => "blob:token-cfg");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

    let downloadedName = "";
    let anchorHref = "";
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloadedName = this.download;
      anchorHref = this.href;
    });

    const body = '{"mcpServers":{"lucy":{"url":"https://lucy.example.com/mcp"}}}';
    const result = downloadTextFile("Lucy-token-zhangsan-20260620-000000.txt", body);
    expect(result).toEqual({ ok: true });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const arg = createObjectURL.mock.calls.at(-1)?.[0];
    expect(arg).toBeInstanceOf(Blob);
    if (!(arg instanceof Blob)) {
      throw new Error("expected Blob argument to createObjectURL");
    }
    expect(arg.type).toBe("text/plain;charset=utf-8");
    expect(click).toHaveBeenCalledTimes(1);
    expect(downloadedName).toBe("Lucy-token-zhangsan-20260620-000000.txt");
    expect(anchorHref).toBe("blob:token-cfg");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:token-cfg");
    expect(await arg.text()).toBe(body);
  });

  it("downloadTextFile reports a failure instead of silently succeeding", () => {
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => {
        throw new Error("blob blocked");
      }),
      revokeObjectURL: vi.fn()
    });
    const result = downloadTextFile("Lucy-token-zhangsan-20260620-000000.txt", "body");
    expect(result).toEqual({ ok: false, message: "blob blocked" });
  });
});
