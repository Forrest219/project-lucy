// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DetailPublicationGuidancePanel,
  hasRelatedActivePublicationBatch,
  presentDetailPublicationGuidance,
  resolvePublicationWriteGate,
  shouldApplyGuidanceResponse
} from "../components/semantic-assets/DetailPublicationGuidancePanel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("presentDetailPublicationGuidance", () => {
  it("separates proven, waiting, advise_sync, verify, and handoff", () => {
    expect(
      presentDetailPublicationGuidance({ state: "proven", generation: 4, guidanceVersion: 2 })
    ).toMatchObject({ kind: "proven", showsSyncAdvice: false, forbidsResync: true });

    expect(
      presentDetailPublicationGuidance({
        state: "unavailable",
        reason: "serving_view_not_open",
        hint: "正在发布，请查看进度，无需再次同步。",
        action: "check_release_status",
        guidanceVersion: 2,
        related: { status: "active", releaseId: "rel_1", phase: "reindexing" }
      })
    ).toMatchObject({
      kind: "waiting",
      showsSyncAdvice: false,
      forbidsResync: true,
      releaseId: "rel_1"
    });

    expect(
      presentDetailPublicationGuidance({
        state: "unavailable",
        reason: "baseline_missing",
        hint: "请执行同步索引",
        action: "run_sync_index",
        guidanceVersion: 2
      })
    ).toMatchObject({ kind: "advise_sync", showsSyncAdvice: true, forbidsResync: false });

    expect(
      presentDetailPublicationGuidance({
        state: "unavailable",
        reason: "observation_conflict",
        hint: "当前无法确认发布状态，请刷新后核验；暂不建议写入或再次同步。",
        guidanceVersion: 2,
        related: { status: "uncertain", reason: "observation_conflict" }
      })
    ).toMatchObject({ kind: "verify", showsSyncAdvice: false, forbidsResync: true });

    expect(
      presentDetailPublicationGuidance({
        state: "unavailable",
        reason: "baseline_missing",
        hint: "发布结束后仍缺生效证明或存在未决写入，请交运维核验后处理；系统不会自动恢复。",
        guidanceVersion: 2,
        related: { status: "terminal_unproven", recoveryOpen: true }
      })
    ).toMatchObject({ kind: "handoff", showsSyncAdvice: false });
  });

  it("tolerates legacy payloads without guidanceVersion and without inventing check_release_status", () => {
    const legacy = presentDetailPublicationGuidance({
      state: "unavailable",
      reason: "baseline_missing",
      hint: "请在低并发时段到「发布工作台」执行「同步索引」",
      action: "run_sync_index"
    });
    expect(legacy?.guidanceVersion).toBeUndefined();
    expect(legacy?.kind).toBe("advise_sync");

    const legacyActive = presentDetailPublicationGuidance({
      state: "unavailable",
      reason: "serving_view_not_open",
      hint: "正在发布，请查看进度，无需再次同步。"
    });
    expect(legacyActive?.kind).toBe("waiting");
    expect(legacyActive?.showsSyncAdvice).toBe(false);
    expect(legacyActive?.forbidsResync).toBe(true);
  });

  it("drops stale response sequences", () => {
    expect(shouldApplyGuidanceResponse(1, 2)).toBe(false);
    expect(shouldApplyGuidanceResponse(2, 2)).toBe(true);
  });
});

describe("resolvePublicationWriteGate", () => {
  it("fail-closes on missing data, loading, and read errors (no mock 404 free pass)", () => {
    expect(
      resolvePublicationWriteGate({ data: undefined, isPending: false, isError: false })
    ).toEqual({ allowed: false, reason: "unavailable" });
    expect(
      resolvePublicationWriteGate({ data: undefined, isPending: true, isError: false })
    ).toEqual({ allowed: false, reason: "loading" });
    expect(
      resolvePublicationWriteGate({ data: null, isPending: false, isError: true })
    ).toEqual({ allowed: false, reason: "read_error" });
  });

  it("blocks writes on read error or refetch even when stale proven/advise_sync cache remains", () => {
    const proven = { state: "proven" as const, generation: 7, guidanceVersion: 2 };
    const advise = {
      state: "unavailable" as const,
      reason: "baseline_missing",
      hint: "请执行同步索引",
      action: "run_sync_index" as const,
      guidanceVersion: 2
    };
    expect(
      resolvePublicationWriteGate({
        data: proven,
        isPending: false,
        isFetching: false,
        isError: true
      })
    ).toEqual({ allowed: false, reason: "read_error" });
    expect(
      resolvePublicationWriteGate({
        data: advise,
        isPending: false,
        isFetching: true,
        isError: false
      })
    ).toEqual({ allowed: false, reason: "loading" });
    expect(
      resolvePublicationWriteGate({
        data: proven,
        isPending: false,
        isFetching: true,
        isError: false
      })
    ).toEqual({ allowed: false, reason: "loading" });
  });

  it("allows proven and advise_sync; blocks waiting / verify / related active", () => {
    expect(
      resolvePublicationWriteGate({
        data: { state: "proven", generation: 3, guidanceVersion: 2 },
        isPending: false,
        isError: false
      })
    ).toEqual({ allowed: true, reason: "proven" });

    expect(
      resolvePublicationWriteGate({
        data: {
          state: "unavailable",
          reason: "baseline_missing",
          hint: "请执行同步索引",
          action: "run_sync_index",
          guidanceVersion: 2
        },
        isPending: false,
        isError: false
      })
    ).toEqual({ allowed: true, reason: "advise_sync" });

    expect(
      resolvePublicationWriteGate({
        data: {
          state: "unavailable",
          reason: "serving_view_not_open",
          hint: "正在发布，请查看进度，无需再次同步。",
          action: "check_release_status",
          guidanceVersion: 2,
          related: { status: "active", releaseId: "rel_1", phase: "reindexing" }
        },
        isPending: false,
        isError: false
      })
    ).toEqual({ allowed: false, reason: "waiting" });

    expect(
      hasRelatedActivePublicationBatch({
        state: "unavailable",
        reason: "serving_view_not_open",
        hint: "x",
        related: { status: "active", releaseId: "rel_1" }
      })
    ).toBe(true);

    expect(
      hasRelatedActivePublicationBatch({ state: "proven", generation: 1 })
    ).toBe(false);
  });
});

describe("DetailPublicationGuidancePanel", () => {
  function renderPanel() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DetailPublicationGuidancePanel />
      </QueryClientProvider>
    );
  }

  it("requests guidanceVersion=2 and renders waiting without a write control", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain("guidanceVersion=2");
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            state: "unavailable",
            reason: "serving_view_not_open",
            hint: "正在发布，请查看进度，无需再次同步。",
            action: "check_release_status",
            guidanceVersion: 2,
            related: { status: "active", releaseId: "rel_wait", phase: "reindexing" }
          }
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPanel();

    expect(await screen.findByTestId("detail-publication-guidance-body")).toHaveAttribute(
      "data-kind",
      "waiting"
    );
    expect(screen.getByTestId("detail-publication-guidance-no-resync")).toBeInTheDocument();
    expect(screen.queryByTestId("detail-publication-guidance-sync-pointer")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "同步索引" })).not.toBeInTheDocument();
    expect(screen.getByTestId("detail-publication-guidance-facts")).toHaveTextContent("rel_wait");
    const releaseNode = screen.getByText("rel_wait");
    expect(releaseNode).toHaveAttribute("translate", "no");
    expect(releaseNode).toHaveClass("notranslate");
  });

  it("keeps refresh on read failure and never advises write", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: "X", message: "boom" } }), { status: 500 }))
    );

    renderPanel();

    expect(await screen.findByTestId("detail-publication-guidance-error")).toHaveTextContent(
      "读取异常时不能同步或重建"
    );
    expect(screen.getByTestId("detail-publication-guidance-refresh")).toBeInTheDocument();
    expect(screen.queryByTestId("detail-publication-guidance-sync-pointer")).not.toBeInTheDocument();
  });

  it("marks legacy responses when guidanceVersion is absent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              state: "unavailable",
              reason: "baseline_missing",
              hint: "请执行同步索引",
              action: "run_sync_index"
            }
          })
        )
      )
    );

    renderPanel();

    await waitFor(() => {
      expect(screen.getByTestId("detail-publication-guidance-legacy")).toBeInTheDocument();
    });
    expect(screen.getByTestId("detail-publication-guidance-sync-pointer")).toBeInTheDocument();
  });

  it("after proven success, refetch failure hides stale body, keeps refresh, never advises write", async () => {
    let mode: "ok" | "fail" = "ok";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (mode === "ok") {
          return new Response(
            JSON.stringify({
              ok: true,
              data: { state: "proven", generation: 9, guidanceVersion: 2 }
            })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "X", message: "disconnect" } }),
          { status: 500 }
        );
      })
    );

    renderPanel();
    expect(await screen.findByTestId("detail-publication-guidance-body")).toHaveAttribute(
      "data-kind",
      "proven"
    );

    mode = "fail";
    fireEvent.click(screen.getByTestId("detail-publication-guidance-refresh"));

    expect(await screen.findByTestId("detail-publication-guidance-error")).toHaveTextContent(
      "读取异常时不能同步或重建"
    );
    expect(screen.queryByTestId("detail-publication-guidance-body")).not.toBeInTheDocument();
    expect(screen.queryByTestId("detail-publication-guidance-sync-pointer")).not.toBeInTheDocument();
    expect(screen.getByTestId("detail-publication-guidance-refresh")).toBeEnabled();
  });

  it("hides stale sync advice while refetching cached advise_sync", async () => {
    const pending: { resolve: ((value: Response) => void) | null } = { resolve: null };
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                data: {
                  state: "unavailable",
                  reason: "baseline_missing",
                  hint: "请执行同步索引",
                  action: "run_sync_index",
                  guidanceVersion: 2
                }
              })
            )
          );
        }
        return new Promise<Response>((resolve) => {
          pending.resolve = resolve;
        });
      })
    );

    renderPanel();
    expect(await screen.findByTestId("detail-publication-guidance-sync-pointer")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("detail-publication-guidance-refresh"));
    expect(await screen.findByTestId("detail-publication-guidance-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("detail-publication-guidance-sync-pointer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("detail-publication-guidance-body")).not.toBeInTheDocument();

    pending.resolve?.(
      new Response(
        JSON.stringify({
          ok: true,
          data: { state: "proven", generation: 2, guidanceVersion: 2 }
        })
      )
    );
    expect(await screen.findByTestId("detail-publication-guidance-body")).toHaveAttribute(
      "data-kind",
      "proven"
    );
  });
});
