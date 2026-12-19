// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DetailSyncGuidanceBanner } from "../components/semantic-assets/DetailSyncGuidanceBanner";

const mockAuthState: { role: string | undefined } = { role: "owner" };

vi.mock("../lib/auth", () => ({
  useAuthOptional: () => ({
    status: mockAuthState.role ? { me: { role: mockAuthState.role } } : null
  })
}));

describe("REQ-0212 DetailSyncGuidanceBanner", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mockAuthState.role = "owner";
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders nothing when detailStatus is no_pending_change and performs zero auto-POST", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          state: "proven",
          generation: 10,
          detailStatus: "no_pending_change",
          detailBlocked: false,
          servingPreviousRelease: false,
          action: "none",
          hint: "ok",
          globalPendingDigest: "sha256:abc",
          sourcePendingDigest: "sha256:def",
          pendingChanges: [],
          totalPendingCount: 0,
          affectedSources: []
        }
      })
    });

    render(
      <MemoryRouter>
        <DetailSyncGuidanceBanner connectionId="sqlite-demo" sourceName="orders" />
      </MemoryRouter>
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("detail-sync-guidance-banner")).toBeNull();
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("suppresses one-click sync CTA on recovery_pending and shows recovery link only", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          state: "unavailable",
          reason: "recovery_open",
          detailStatus: "recovery_pending",
          detailBlocked: true,
          servingPreviousRelease: false,
          action: "resolve_recovery",
          hint: "请先关闭恢复流程",
          globalPendingDigest: "sha256:abc",
          sourcePendingDigest: "sha256:def",
          pendingChanges: [],
          totalPendingCount: 1,
          affectedSources: ["sqlite-demo/orders"]
        }
      })
    });

    render(
      <MemoryRouter>
        <DetailSyncGuidanceBanner connectionId="sqlite-demo" sourceName="orders" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-sync-guidance-banner");
    expect(screen.queryByTestId("detail-sync-guidance-cta")).toBeNull();
    expect(screen.getByTestId("detail-sync-guidance-recovery-link")).toBeTruthy();
  });

  it("isolates non-admin sessions to read-only hint without CTA", async () => {
    mockAuthState.role = "viewer";
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          state: "unavailable",
          reason: "baseline_missing",
          detailStatus: "index_not_synced",
          detailBlocked: true,
          servingPreviousRelease: false,
          action: "run_sync_index",
          hint: "需要管理员同步索引",
          globalPendingDigest: "sha256:abc",
          sourcePendingDigest: "sha256:def",
          pendingChanges: [],
          totalPendingCount: 1,
          affectedSources: ["sqlite-demo/orders"]
        }
      })
    });

    render(
      <MemoryRouter>
        <DetailSyncGuidanceBanner connectionId="sqlite-demo" sourceName="orders" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-sync-guidance-banner");
    expect(screen.queryByTestId("detail-sync-guidance-cta")).toBeNull();
    expect(screen.getByTestId("detail-sync-guidance-readonly-hint")).toBeTruthy();
  });

  it("opens global confirmation with pendingDigest and only POSTs /api/semantic-assets/reindex after explicit confirm", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: {
            state: "proven",
            generation: 10,
            detailStatus: "index_not_synced",
            detailBlocked: false,
            servingPreviousRelease: true,
            action: "run_sync_index",
            hint: "存在待发布变更，旧发布仍在服务",
            globalPendingDigest: "sha256:global-999",
            sourcePendingDigest: "sha256:src-111",
            pendingChanges: [{ logicalPath: "semantic-layer/sqlite-demo/orders.yaml", changeType: "modified", kind: "semantic" }],
            totalPendingCount: 2,
            affectedSources: ["sqlite-demo/orders", "sqlite-demo/users"]
          }
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, data: {} })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: {
            state: "proven",
            generation: 11,
            detailStatus: "no_pending_change",
            detailBlocked: false,
            servingPreviousRelease: false,
            action: "none",
            hint: "ok",
            globalPendingDigest: "sha256:global-999",
            sourcePendingDigest: "sha256:src-111",
            pendingChanges: [],
            totalPendingCount: 0,
            affectedSources: []
          }
        })
      });

    render(
      <MemoryRouter>
        <DetailSyncGuidanceBanner connectionId="sqlite-demo" sourceName="orders" />
      </MemoryRouter>
    );

    const banner = await screen.findByTestId("detail-sync-guidance-banner");
    expect(banner.textContent).toContain("旧发布仍在服务");
    // Zero auto-POST before click
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("detail-sync-guidance-cta"));
    const panel = await screen.findByTestId("detail-sync-guidance-confirm-panel");
    expect(panel.textContent).toContain("sha256:global-999");
    expect(panel.textContent).toContain("sqlite-demo/orders");

    fireEvent.click(screen.getByTestId("detail-sync-guidance-confirm-submit"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/semantic-assets/reindex",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ pendingDigest: "sha256:global-999" })
        })
      );
    });
  });
});
