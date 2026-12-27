// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UI_PAGE_VIEW_DEBOUNCE_MS, useHelpPageView, useUiPageViewBeacon } from "../app/ui-usage-beacon";

function Probe() {
  const location = useLocation();
  const navigate = useNavigate();
  useUiPageViewBeacon(location.pathname, { mode: "open", me: null, authEnabled: false });
  return (
    <button type="button" onClick={() => navigate("/wiki?from=palette")}>
      去 Wiki
    </button>
  );
}

function HelpProbe() {
  const location = useLocation();
  useUiPageViewBeacon(location.pathname, { mode: "required", me: null, authEnabled: true });
  return <div>help</div>;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.useFakeTimers();
});

describe("ui page view beacon", () => {
  it("posts the pathname once and ignores query-only changes", async () => {
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/admin/ui-usage/page-view") {
        posts.push(String(init?.body));
      }
      return new Response(JSON.stringify({ ok: true, data: { recorded: true, mode: "open", me: null, authEnabled: false } }));
    }));

    render(
      <MemoryRouter initialEntries={["/catalog?hours=24"]}>
        <Routes>
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>
    );

    await vi.advanceTimersByTimeAsync(UI_PAGE_VIEW_DEBOUNCE_MS);
    expect(posts).toEqual([JSON.stringify({ pathname: "/catalog" })]);

    fireEvent.click(screen.getByRole("button", { name: "去 Wiki" }));
    await vi.advanceTimersByTimeAsync(UI_PAGE_VIEW_DEBOUNCE_MS);
    expect(posts).toEqual([
      JSON.stringify({ pathname: "/catalog" }),
      JSON.stringify({ pathname: "/wiki" })
    ]);
  });

  it("keeps only the settled path when navigation happens before the debounce", async () => {
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/admin/ui-usage/page-view") posts.push(String(init?.body));
      return new Response(JSON.stringify({ ok: true, data: { recorded: true } }));
    }));

    function Hopper() {
      const location = useLocation();
      const navigate = useNavigate();
      useUiPageViewBeacon(location.pathname, { mode: "open", me: null, authEnabled: false });
      return <button type="button" onClick={() => navigate("/admin/usage")}>settle</button>;
    }

    render(
      <MemoryRouter initialEntries={["/admin/governance"]}>
        <Routes>
          <Route path="*" element={<Hopper />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "settle" }));
    await vi.advanceTimersByTimeAsync(UI_PAGE_VIEW_DEBOUNCE_MS);
    expect(posts).toEqual([JSON.stringify({ pathname: "/admin/usage" })]);
  });

  it("does not record help while logged out", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      void input;
      return new Response(JSON.stringify({ ok: true, data: {} }));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <MemoryRouter initialEntries={["/help"]}>
        <HelpProbe />
      </MemoryRouter>
    );
    await vi.advanceTimersByTimeAsync(UI_PAGE_VIEW_DEBOUNCE_MS);
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls.some((url) => url.includes("/api/admin/ui-usage/page-view"))).toBe(false);
  });
});

describe("standalone reading statistics", () => {
  it.each(["open", "required", "anonymous", "bootstrap", "unavailable", "failed"])(
    "observes %s without publishing identity", async mode => {
      const fetch = vi.fn(async (_url: string, _opts?: RequestInit) => new Response(JSON.stringify({
        ok: mode !== "failed", data: {
          mode: mode === "anonymous" ? "required" : mode,
          me: mode === "required" ? { id: "reader" } : null
        }
      })));
      vi.stubGlobal("fetch", fetch);
      renderHook(() => useHelpPageView("/help/quick-start"));
      await vi.advanceTimersByTimeAsync(299);
      expect(fetch).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      const sends = ["required", "open"].includes(mode);
      expect(fetch).toHaveBeenCalledTimes(sends ? 2 : 1);
      if (sends) expect(fetch.mock.calls[1]?.[1]?.body).toBe('{"pathname":"/help/quick-start"}');
    }
  );

  it("discards expired or obsolete eligibility even after returning to the old path", async () => {
    const pending: Array<() => void> = [];
    const fetch = vi.fn(() => new Promise<Response>(resolve => pending.push(() =>
      resolve(new Response(JSON.stringify({ ok: true, data: { mode: "open" } })))
    )));
    vi.stubGlobal("fetch", fetch);
    const { rerender } = renderHook(path => useHelpPageView(path), { initialProps: "/help" });
    await vi.advanceTimersByTimeAsync(300);
    rerender("/help/quick-start");
    rerender("/help");
    await vi.advanceTimersByTimeAsync(5400);
    pending.forEach(done => done());
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
