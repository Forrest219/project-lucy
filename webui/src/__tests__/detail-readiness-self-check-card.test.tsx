// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DetailReadinessSelfCheckCard } from "../components/semantic-assets/DetailReadinessSelfCheckCard";

const mockAuthState: { role: string | undefined } = { role: "owner" };

vi.mock("../lib/auth", () => ({
  useAuthOptional: () => ({
    status: mockAuthState.role ? { me: { role: mockAuthState.role } } : null
  })
}));

describe("REQ-0286 DetailReadinessSelfCheckCard (E1–E18)", () => {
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

  it("E1/E5/E6/E9/E17: renders zero-pending reconfirmation notice, confirms via POST, and shows D1 receipt", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: {
            globalPendingDigest: "sha256:empty-120",
            totalPendingCount: 0,
            affectedSources: [],
            detailReadinessReport: {
              detailReadiness: "protected_blocked",
              detailImpact: {
                aggregateAvailable: true,
                detailBlockedSourcesCount: 1,
                blockedReasonCodes: ["execution_unconfirmed"]
              },
              publishAuthoritySummary: {
                baselineState: "ready",
                baselineGeneration: 120,
                servingGeneration: 120,
                proofState: "unavailable",
                proofReason: "execution_view_unconfirmed",
                recoveryOpen: false
              },
              executionReloadSummary: {
                status: "reload_required",
                configuredConnections: 13,
                loadedConnections: 5,
                unknownConnections: 8,
                reloadReasonCode: "partial_connections_unknown",
                verificationCheckedAt: "2026-12-14T08:28:12Z",
                reloadFinishedAt: "2026-12-14T08:28:12Z",
                timestampStale: true,
                staleReason: "存在未加载/未验证连接（已加载 5 / 配置 13，未知 8）"
              },
              selfCheckCheckedAt: "2026-12-19T00:15:00Z",
              recommendedAction: "reconfirm_generation_via_reindex"
            }
          }
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: {
            reconfirmationMode: "generation_reconfirmed_no_content_change",
            summaryMessage: "已重新确认代次；无内容变更",
            previousGeneration: 120,
            newGeneration: 121,
            readinessReport: {
              detailReadiness: "ready",
              detailImpact: {
                aggregateAvailable: true,
                detailBlockedSourcesCount: 0,
                blockedReasonCodes: []
              },
              publishAuthoritySummary: {
                baselineState: "ready",
                baselineGeneration: 121,
                servingGeneration: 121,
                proofState: "proven",
                recoveryOpen: false
              },
              executionReloadSummary: {
                status: "reload_required",
                configuredConnections: 13,
                loadedConnections: 5,
                unknownConnections: 8,
                reloadReasonCode: "partial_connections_unknown",
                verificationCheckedAt: "2026-12-19T00:16:00Z",
                reloadFinishedAt: "2026-12-14T08:28:12Z",
                timestampStale: false,
                staleReason: "存在未加载/未验证连接（已加载 5 / 配置 13，未知 8）"
              },
              selfCheckCheckedAt: "2026-12-19T00:16:00Z",
              recommendedAction: "trigger_execution_reload_verify"
            }
          }
        })
      });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="overview" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-readiness-self-check-card");
    expect(screen.getByTestId("detail-readiness-zero-pending-notice")).toBeTruthy();
    expect(screen.getByTestId("detail-readiness-partial-reload-notice").textContent).toContain("已加载 5 / 配置 13");
    // Zero auto-POST on mount
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("detail-readiness-reconfirm-cta"));
    await screen.findByTestId("detail-readiness-confirm-modal");
    fireEvent.click(screen.getByTestId("detail-readiness-confirm-submit"));

    const receipt = await screen.findByTestId("detail-readiness-reconfirm-receipt");
    expect(receipt.textContent).toContain("已重新确认代次；无内容变更");
    expect(receipt.textContent).toContain("120 → 121");
    // reloadFinishedAt preserved, verificationCheckedAt refreshed
    const metrics = screen.getByTestId("detail-readiness-metrics").textContent ?? "";
    expect(metrics).toContain("2026-12-19T00:16:00Z");
    expect(metrics).toContain("2026-12-14T08:28:12Z");
  });

  it("E8/E16: hides one-click sync CTA on recovery_open and isolates non-admin sessions to read-only", async () => {
    mockAuthState.role = "viewer";
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          totalPendingCount: 0,
          detailReadinessReport: {
            detailReadiness: "protected_blocked",
            detailImpact: {
              aggregateAvailable: true,
              detailBlockedSourcesCount: 1,
              blockedReasonCodes: ["recovery_pending"]
            },
            publishAuthoritySummary: {
              baselineState: "ready",
              baselineGeneration: 120,
              servingGeneration: 120,
              proofState: "unavailable",
              proofReason: "recovery_open",
              recoveryOpen: true
            },
            executionReloadSummary: {
              status: "ready",
              configuredConnections: 5,
              loadedConnections: 5,
              unknownConnections: 0,
              reloadReasonCode: "ready",
              verificationCheckedAt: "2026-12-19T00:15:00Z",
              reloadFinishedAt: "2026-12-19T00:15:00Z",
              timestampStale: false
            },
            selfCheckCheckedAt: "2026-12-19T00:15:00Z",
            recommendedAction: "close_recovery_first"
          }
        }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-readiness-self-check-card");
    expect(screen.queryByTestId("detail-readiness-reconfirm-cta")).toBeNull();
    expect(screen.getByTestId("detail-readiness-recovery-link")).toBeTruthy();
    expect(screen.getByTestId("detail-readiness-readonly-hint")).toBeTruthy();
  });

  it("E2: collapses blocked alert when all sources and connections are ready", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          totalPendingCount: 0,
          detailReadinessReport: {
            detailReadiness: "ready",
            detailImpact: {
              aggregateAvailable: true,
              detailBlockedSourcesCount: 0,
              blockedReasonCodes: []
            },
            publishAuthoritySummary: {
              baselineState: "ready",
              baselineGeneration: 121,
              servingGeneration: 121,
              proofState: "proven",
              recoveryOpen: false
            },
            executionReloadSummary: {
              status: "ready",
              configuredConnections: 14,
              loadedConnections: 14,
              unknownConnections: 0,
              reloadReasonCode: "ready",
              verificationCheckedAt: "2026-12-19T00:16:00Z",
              reloadFinishedAt: "2026-12-19T00:16:00Z",
              timestampStale: false
            },
            selfCheckCheckedAt: "2026-12-19T00:16:00Z",
            recommendedAction: "none"
          }
        }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="overview" />
      </MemoryRouter>
    );

    const summary = await screen.findByTestId("detail-readiness-ready-summary");
    expect(summary.textContent).toContain("已加载 14 / 配置 14");
    expect(screen.queryByTestId("detail-readiness-reconfirm-cta")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
