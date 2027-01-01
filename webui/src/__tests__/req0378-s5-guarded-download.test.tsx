// @vitest-environment jsdom
//
// REQ-0378 S5 — SC-08: downloads guarded by `validateDownloadHeaders` must
// always validate the real response headers before anything is saved, and must
// never fall back to a second, unvalidated native request for oversized files.
// Unguarded links keep their original native behaviour.

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ApiDownloadLink } from "../components/ApiDownloadLink";
import {
  downloadApiFile,
  LARGE_DOWNLOAD_BYTES,
  type DownloadApiFileHeaders
} from "../lib/downloadApiFile";

type ValidateDownloadHeaders = (headers: DownloadApiFileHeaders | undefined) => string | null;

type AnchorClick = { href: string; download: string };

let anchorClicks: AnchorClick[];

beforeEach(() => {
  anchorClicks = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    anchorClicks.push({ href: this.href, download: this.download });
  });
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: vi.fn(() => "blob:guarded"),
    revokeObjectURL: vi.fn()
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const GOOD_HEADERS = {
  "content-type": "text/csv; charset=utf-8",
  "content-disposition": 'attachment; filename="audit-export.csv"',
  "x-audit-export-row-count": "3",
  "x-mcp-tool-mode": "capability",
  "x-mcp-tool-channel": "mcp"
};

function guardedLink(
  validateDownloadHeaders: Mock<ValidateDownloadHeaders> = vi.fn<ValidateDownloadHeaders>(() => null)
) {
  const onDownloadRejected = vi.fn();
  const onDownloaded = vi.fn();
  render(
    <ApiDownloadLink
      href="/api/admin/audit/export?tool=lucy_query&toolMode=capability"
      fallbackFilename="audit-export.csv"
      failurePrefix="导出失败"
      data-testid="guarded-dl"
      validateDownloadHeaders={validateDownloadHeaders}
      onDownloadRejected={onDownloadRejected}
      onDownloaded={onDownloaded}
    >
      导出
    </ApiDownloadLink>
  );
  return { validateDownloadHeaders, onDownloadRejected, onDownloaded };
}

describe("REQ-0378 S5 SC-08 — guarded downloads never bypass header validation", () => {
  it.each([
    ["ctrl", { ctrlKey: true }],
    ["meta", { metaKey: true }],
    ["shift", { shiftKey: true }],
    ["alt", { altKey: true }],
    ["middle", { button: 1 }]
  ] as const)("still validates and refuses a %s-click instead of native navigation", async (_name, init) => {
    const fetchSpy = vi.fn(async () =>
      new Response("a,b\n1,2\n", { status: 200, headers: GOOD_HEADERS })
    );
    vi.stubGlobal("fetch", fetchSpy);
    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "");
    const { validateDownloadHeaders, onDownloadRejected, onDownloaded } = guardedLink(
      vi.fn<ValidateDownloadHeaders>(() => "拒绝下载：工具筛选回显不匹配")
    );

    const notPrevented = fireEvent.click(screen.getByTestId("guarded-dl"), init);

    expect(notPrevented).toBe(false);
    await waitFor(() => expect(errorSpy).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(validateDownloadHeaders).toHaveBeenCalledTimes(1);
    expect(validateDownloadHeaders.mock.calls[0]?.[0]).toMatchObject({
      rowCount: 3,
      toolMode: "capability",
      toolChannel: "mcp"
    });
    expect(onDownloadRejected).toHaveBeenCalledWith("拒绝下载：工具筛选回显不匹配");
    expect(onDownloaded).not.toHaveBeenCalled();
    expect(anchorClicks).toEqual([]);
  });

  it("validates a modified click with matching headers and saves the validated file", async () => {
    const fetchSpy = vi.fn(async () => new Response("a,b\n1,2\n", { status: 200, headers: GOOD_HEADERS }));
    vi.stubGlobal("fetch", fetchSpy);
    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "");
    const { validateDownloadHeaders, onDownloaded } = guardedLink();

    const notPrevented = fireEvent.click(screen.getByTestId("guarded-dl"), { ctrlKey: true });

    expect(notPrevented).toBe(false);
    await waitFor(() => expect(anchorClicks).toEqual([{ href: "blob:guarded", download: "audit-export.csv" }]));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(validateDownloadHeaders).toHaveBeenCalledTimes(1);
    expect(onDownloaded).toHaveBeenCalledWith(expect.objectContaining({ ok: true }), expect.any(String));
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("blocks auxiliary-click and context-menu native bypass on a guarded link", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <ApiDownloadLink
        href="/api/admin/audit/export"
        fallbackFilename="audit-export.csv"
        data-testid="guarded-dl"
        validateDownloadHeaders={() => null}
      >
        导出
      </ApiDownloadLink>
    );
    const link = screen.getByTestId("guarded-dl");

    const auxPrevented = fireEvent(
      link,
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 })
    );
    const menuPrevented = fireEvent(
      link,
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })
    );

    expect(auxPrevented).toBe(false);
    expect(menuPrevented).toBe(false);
    expect(link).toHaveAttribute("draggable", "false");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps unguarded links on the native path for modified and auxiliary clicks", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <ApiDownloadLink href="/api/help/handbook" fallbackFilename="handbook.json" data-testid="plain-dl">
        下载
      </ApiDownloadLink>
    );
    const link = screen.getByTestId("plain-dl");

    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent(link, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects an oversized guarded download without a second request or native fallback", async () => {
    const body = vi.fn();
    const fetchSpy = vi.fn(async () => {
      const response = new Response("x", {
        status: 200,
        headers: {
          ...GOOD_HEADERS,
          "content-length": String(LARGE_DOWNLOAD_BYTES + 1)
        }
      });
      Object.defineProperty(response, "blob", { value: body });
      return response;
    });
    vi.stubGlobal("fetch", fetchSpy);
    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "");
    const { validateDownloadHeaders, onDownloadRejected, onDownloaded } = guardedLink();

    fireEvent.click(screen.getByTestId("guarded-dl"));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledTimes(1));
    const toastMessage = String(errorSpy.mock.calls[0]?.[0]);
    expect(toastMessage).toContain("过大");
    expect(toastMessage).toContain("缩小");
    expect(toastMessage).toContain("时间窗");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(validateDownloadHeaders).toHaveBeenCalledTimes(1);
    expect(body).not.toHaveBeenCalled();
    expect(onDownloaded).not.toHaveBeenCalled();
    expect(onDownloadRejected).not.toHaveBeenCalled();
    expect(anchorClicks).toEqual([]);
  });

  it("validates headers before rejecting an oversized guarded download", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...GOOD_HEADERS, "content-length": String(LARGE_DOWNLOAD_BYTES + 1) }
      })
    );
    vi.stubGlobal("fetch", fetchSpy);
    const validateHeaders = vi.fn(() => "拒绝下载：模式回显错配");

    const result = await downloadApiFile("/api/admin/audit/export", "audit-export.csv", false, {
      validateHeaders
    });

    expect(result).toEqual({
      ok: false,
      message: "拒绝下载：模式回显错配",
      status: 200,
      headerRejected: true
    });
    expect(anchorClicks).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("rejects an oversized guarded download at the helper level with a window-narrowing hint", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response("x", {
        status: 200,
        headers: { ...GOOD_HEADERS, "content-length": String(LARGE_DOWNLOAD_BYTES + 1) }
      })
    );
    vi.stubGlobal("fetch", fetchSpy);
    const validateHeaders = vi.fn(() => null);

    const result = await downloadApiFile("/api/admin/audit/export", "audit-export.csv", false, {
      validateHeaders
    });

    expect(result).toMatchObject({ ok: false });
    expect(result).not.toHaveProperty("native");
    expect((result as { message: string }).message).toContain("过大");
    expect((result as { message: string }).message).toContain("缩小");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(validateHeaders).toHaveBeenCalledTimes(1);
    expect(anchorClicks).toEqual([]);
  });

  it("keeps the native hand-off for an oversized unguarded download", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response("x", {
        status: 200,
        headers: {
          "content-disposition": 'attachment; filename="big.zip"',
          "content-length": String(LARGE_DOWNLOAD_BYTES + 1)
        }
      })
    );
    vi.stubGlobal("fetch", fetchSpy);

    const result = await downloadApiFile("/api/big", "big.zip");

    expect(result).toMatchObject({ ok: true, native: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(anchorClicks).toHaveLength(1);
    expect(anchorClicks[0]?.href).toContain("/api/big");
  });
});
