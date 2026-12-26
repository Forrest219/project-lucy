// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiGet } from "../lib/apiClient";
import { parseDisplayHeaders } from "../lib/displayState";
import { downloadApiFile } from "../lib/downloadApiFile";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function jsonReply(body: unknown, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  });
}

describe("REQ-0262 SC-02 — frontend reads canonical headers first, legacy fallback", () => {
  it("displayState prefers X-Console-Display-* over X-Lucy-Display-* and falls back when absent", () => {
    const preferred = parseDisplayHeaders(
      new Headers({
        "X-Console-Display-State": "stale",
        "X-Console-Display-Age-Ms": "125000",
        "X-Console-Display-Generation": "L9",
        "X-Console-Display-Prolonged": "1",
        "X-Lucy-Display-State": "grace",
        "X-Lucy-Display-Age-Ms": "1",
        "X-Lucy-Display-Generation": "OLD"
      })
    );
    expect(preferred).toEqual({
      state: "stale",
      ageMs: 125000,
      generation: "L9",
      pendingMs: undefined,
      prolonged: true
    });

    const legacy = parseDisplayHeaders(
      new Headers({
        "X-Lucy-Display-State": "pending",
        "X-Lucy-Display-Generation": "L3",
        "X-Lucy-Display-Pending-Ms": "1500"
      })
    );
    expect(legacy).toEqual({
      state: "pending",
      ageMs: undefined,
      generation: "L3",
      pendingMs: 1500,
      prolonged: false
    });
  });

  it("apiClient prefers X-Console-Busy-Reason and falls back to legacy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonReply(
          { ok: false, error: { code: "DISPLAY_SNAPSHOT_BUSY", message: "忙" } },
          { "X-Console-Busy-Reason": "write_pending", "X-Lucy-Busy-Reason": "legacy_reason" },
          503
        )
      )
    );
    const preferred = (await apiGet("/api/admin/roles").catch((error: unknown) => error)) as ApiError;
    expect(preferred.busyReason).toBe("write_pending");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonReply(
          { ok: false, error: { code: "DISPLAY_SNAPSHOT_BUSY", message: "忙" } },
          { "X-Lucy-Busy-Reason": "legacy_reason" },
          503
        )
      )
    );
    const legacy = (await apiGet("/api/admin/roles").catch((error: unknown) => error)) as ApiError;
    expect(legacy.busyReason).toBe("legacy_reason");
  });

  it("apiClient keeps standard X-Request-Id first and x-lucy-request-id as fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonReply(
          { ok: false, error: { code: "INTERNAL", message: "失败" } },
          { "X-Request-Id": "standard-req-id", "x-lucy-request-id": "legacy-req-id" },
          500
        )
      )
    );
    const preferred = (await apiGet("/api/admin/roles").catch((error: unknown) => error)) as ApiError;
    expect(preferred.requestId).toBe("standard-req-id");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonReply(
          { ok: false, error: { code: "INTERNAL", message: "失败" } },
          { "x-lucy-request-id": "legacy-req-id" },
          500
        )
      )
    );
    const legacy = (await apiGet("/api/admin/roles").catch((error: unknown) => error)) as ApiError;
    expect(legacy.requestId).toBe("legacy-req-id");
  });

  it("downloadApiFile prefers X-Audit-Export-* and falls back to legacy", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => "blob:req0262"),
        revokeObjectURL: vi.fn()
      })
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("a,b\n1,2\n", {
          status: 200,
          headers: {
            "content-disposition": "attachment; filename=\"a.csv\"",
            "X-Audit-Export-Row-Count": "2",
            "X-Lucy-Export-Row-Count": "9",
            "X-Audit-Export-Next-Cursor": "cur-new",
            "X-Lucy-Export-Next-Cursor": "cur-old"
          }
        })
      )
    );
    const preferred = await downloadApiFile("/api/export", "fallback.csv");
    expect(preferred.ok).toBe(true);
    if (!preferred.ok) return;
    expect(preferred.headers).toMatchObject({ rowCount: 2, nextCursor: "cur-new" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("a,b\n1,2\n", {
          status: 200,
          headers: {
            "content-disposition": "attachment; filename=\"a.csv\"",
            "X-Lucy-Export-Row-Count": "3",
            "X-Lucy-Export-Next-Cursor": "cur-old"
          }
        })
      )
    );
    const legacy = await downloadApiFile("/api/export", "fallback.csv");
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.headers).toMatchObject({ rowCount: 3, nextCursor: "cur-old" });
  });
});
