// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DetailReadinessSelfCheckCard,
  type DetailReadinessReportView
} from "../components/semantic-assets/DetailReadinessSelfCheckCard";
import { Onboarding } from "../pages/Onboarding";

const mockAuthState: { role: string | undefined } = { role: "owner" };

vi.mock("../lib/auth", () => ({
  useAuthOptional: () => ({
    status: mockAuthState.role ? { me: { role: mockAuthState.role } } : null
  })
}));

function makeTriggerReport(
  overrides: Partial<DetailReadinessReportView> = {}
): DetailReadinessReportView {
  return {
    detailReadiness: "degraded_unverified",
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
      reloadReasonCode: "unknown_connections_pending_reload",
      verificationCheckedAt: "2026-12-14T08:28:12Z",
      reloadFinishedAt: "2026-12-14T08:28:12Z",
      timestampStale: true,
      staleReason:
        "存在未加载/未验证连接（已加载 5 / 配置 13，未知 8），不影响已确认代次的明细发布权威或已加载来源查询，需执行层重载校验。"
    },
    selfCheckCheckedAt: "2026-12-22T10:05:00Z",
    recommendedAction: "trigger_execution_reload_verify",
    ...overrides
  };
}

function makeReadyReport(): DetailReadinessReportView {
  return {
    detailReadiness: "ready",
    detailImpact: {
      aggregateAvailable: true,
      detailBlockedSourcesCount: 0,
      blockedReasonCodes: []
    },
    publishAuthoritySummary: {
      baselineState: "ready",
      baselineGeneration: 122,
      servingGeneration: 122,
      proofState: "proven",
      recoveryOpen: false
    },
    executionReloadSummary: {
      status: "ready",
      configuredConnections: 13,
      loadedConnections: 5,
      unknownConnections: 8,
      reloadReasonCode: "connections_verified",
      verificationCheckedAt: "2026-12-22T10:10:00Z",
      reloadFinishedAt: "2026-12-22T10:10:00Z",
      timestampStale: false
    },
    selfCheckCheckedAt: "2026-12-22T10:11:00Z",
    recommendedAction: "none"
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body));
}

function createOnboardingFetch(detailReport: DetailReadinessReportView | null) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/project") {
      return jsonResponse({
        ok: true,
        data: {
          root: "/tmp/project-lucy",
          ktxAvailable: true,
          connections: [],
          mcpEndpoint: {
            url: "https://lucy.example.com/mcp",
            status: "configured",
            source: "env",
            configured: true,
            diagnostics: []
          }
        }
      });
    }
    if (url === "/api/sources") return jsonResponse({ ok: true, data: { tables: [] } });
    if (url === "/api/diff-summary") {
      return jsonResponse({
        ok: true,
        data: {
          pendingFileCount: 0,
          pendingDigest: "0".repeat(64),
          complete: true,
          baselineState: "uninitialized"
        }
      });
    }
    if (url === "/api/admin/agents") return jsonResponse({ ok: true, data: { agents: [] } });
    if (url === "/api/eval/runs/summary?days=30") {
      return jsonResponse({
        ok: true,
        data: {
          runCount: { metricId: "eval-runs-30d", state: "ok", value: 1 },
          latestSucceededRunAt: "2026-12-20T00:00:00Z"
        }
      });
    }
    if (url === "/api/branding") {
      return jsonResponse({
        ok: true,
        data: {
          productName: "Lucy",
          productTitle: "Lucy WebUI",
          tagline: "可信 Agent 数据层",
          brandSlug: "lucy",
          productNameOverride: "",
          productTitleOverride: "",
          taglineOverride: "",
          brandSlugOverride: "",
          hasCustomLogo: false,
          logoUrl: null,
          logoContentType: null,
          logoWidth: null,
          logoHeight: null,
          updatedAt: null,
          defaults: {
            productName: "Lucy",
            productTitle: "Lucy WebUI",
            tagline: "可信 Agent 数据层",
            brandSlug: "lucy"
          }
        }
      });
    }
    if (url === "/api/semantic-assets/publish-authority") {
      return jsonResponse({
        ok: true,
        data: {
          totalPendingCount: 0,
          globalPendingDigest: "sha256:empty",
          affectedSources: [],
          ...(detailReport ? { detailReadinessReport: detailReport } : {})
        }
      });
    }
    return jsonResponse({ ok: true, data: {} });
  });
}

function renderOverview(detailReport: DetailReadinessReportView | null) {
  const fetchMock = createOnboardingFetch(detailReport);
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Onboarding />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { fetchMock };
}

describe("REQ-0286 DetailReadinessSelfCheckCard (E1–E18, SC-08 / SC-10)", () => {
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
            readinessReport: makeTriggerReport({
              selfCheckCheckedAt: "2026-12-19T00:16:00Z",
              executionReloadSummary: {
                status: "reload_required",
                configuredConnections: 13,
                loadedConnections: 5,
                unknownConnections: 8,
                reloadReasonCode: "unknown_connections_pending_reload",
                verificationCheckedAt: "2026-12-19T00:16:00Z",
                reloadFinishedAt: "2026-12-14T08:28:12Z",
                timestampStale: false,
                staleReason:
                  "存在未加载/未验证连接（已加载 5 / 配置 13，未知 8），不影响已确认代次的明细发布权威或已加载来源查询，需执行层重载校验。"
              }
            })
          }
        })
      });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-readiness-self-check-card");
    expect(screen.getByTestId("detail-readiness-zero-pending-notice")).toBeTruthy();
    expect(screen.getByTestId("detail-readiness-partial-reload-notice").textContent).toContain(
      "已加载 5 / 配置 13"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("detail-readiness-reconfirm-cta"));
    await screen.findByTestId("detail-readiness-confirm-modal");
    fireEvent.click(screen.getByTestId("detail-readiness-confirm-submit"));

    const receipt = await screen.findByTestId("detail-readiness-reconfirm-receipt");
    expect(receipt.textContent).toContain("已重新确认代次；无内容变更");
    expect(receipt.textContent).toContain("120 → 121");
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

  it("E2: renders the ready summary on /publish/history", async () => {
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
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    const summary = await screen.findByTestId("detail-readiness-ready-summary");
    expect(summary.textContent).toContain("已加载 14 / 配置 14");
    expect(summary.textContent).not.toContain("全部来源");
    expect(screen.getByTestId("detail-execution-observation").textContent).toContain("尚未核验");
    expect(screen.queryByTestId("detail-readiness-reconfirm-cta")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("SC-08: cold unknown-connection state renders info tone with honest copy and no degrade wording", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: { totalPendingCount: 0, detailReadinessReport: makeTriggerReport() }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    const card = await screen.findByTestId("detail-readiness-self-check-card");
    expect(card.getAttribute("data-tone")).toBe("info");
    expect(card.className).toContain("bg-info-soft");
    expect(card.className).not.toContain("bg-danger-soft");
    expect(screen.getByTestId("detail-readiness-status-label").textContent).toBe(
      "执行层连接待核验"
    );
    const reason = screen.getByTestId("detail-readiness-info-cold-unknown-reason").textContent ?? "";
    expect(reason).toContain("发布权威已确认");
    expect(reason).not.toContain("已加载来源查询不受影响");
    expect(screen.getByTestId("detail-readiness-status-label").textContent).not.toContain("明细可用");
    expect(reason).toContain("已加载 5 / 配置 13，未知 8");
    expect(card.textContent).not.toContain("发布权威或连接状态读取异常，已按 fail-closed 降级保护");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("SC-08: config-cache reload-required state renders info tone with reload-pending copy", async () => {
    const report = makeTriggerReport({
      executionReloadSummary: {
        status: "reload_required",
        configuredConnections: 13,
        loadedConnections: 13,
        unknownConnections: 0,
        reloadReasonCode: "execution_reload_required",
        verificationCheckedAt: "2026-12-22T10:00:00Z",
        reloadFinishedAt: "2026-12-22T10:00:00Z",
        timestampStale: false,
        staleReason: "执行层重载状态尚未确认，请执行重载校验以同步最新验证时间戳。"
      }
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: { totalPendingCount: 0, detailReadinessReport: report }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    const card = await screen.findByTestId("detail-readiness-self-check-card");
    expect(card.getAttribute("data-tone")).toBe("info");
    expect(card.className).not.toContain("bg-danger-soft");
    expect(screen.getByTestId("detail-readiness-status-label").textContent).toBe(
      "执行层待重载校验"
    );
    expect(screen.getByTestId("detail-readiness-info-reload-pending-reason").textContent).toContain(
      "配置变更尚未完成执行层重载核验，不影响已确认代次的发布权威。"
    );
    expect(card.textContent).not.toContain("发布权威或连接状态读取异常，已按 fail-closed 降级保护");
  });

  it("SC-08: integrity error stays danger with sanitized trace_id and no blind sync button", async () => {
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
              detailBlockedSourcesCount: 0,
              blockedReasonCodes: ["definition_or_generation_unavailable"]
            },
            publishAuthoritySummary: {
              baselineState: "unreadable",
              baselineGeneration: null,
              servingGeneration: null,
              proofState: "unavailable",
              proofReason: "state_io_error",
              recoveryOpen: false
            },
            executionReloadSummary: {
              status: "unverified",
              configuredConnections: 0,
              loadedConnections: 0,
              unknownConnections: 0,
              reloadReasonCode: "publish_authority_read_error",
              verificationCheckedAt: null,
              reloadFinishedAt: null,
              timestampStale: true,
              staleReason: "发布权威或执行层就绪状态读取失败，已按 fail-closed 输出未验证态，请核查运维日志。"
            },
            selfCheckCheckedAt: "2026-12-22T10:05:00Z",
            recommendedAction: "inspect_integrity_error",
            traceId: "trace-urgent-0001"
          }
        }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    const card = await screen.findByTestId("detail-readiness-self-check-card");
    expect(card.getAttribute("data-tone")).toBe("danger");
    expect(card.className).toContain("bg-danger-soft");
    expect(screen.getByTestId("detail-readiness-degraded-diagnostic").textContent).toContain(
      "trace_id=trace-urgent-0001"
    );
    expect(screen.getByTestId("detail-readiness-degraded-diagnostic").textContent).toContain(
      "proofReason=state_io_error"
    );
    expect(screen.queryByTestId("detail-readiness-reconfirm-cta")).toBeNull();
    expect(screen.queryByTestId("detail-readiness-reload-verify-cta")).toBeNull();
  });

  it("SC-08: unreachable diagnostic endpoint falls back to danger with trace_id", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({
        ok: false,
        error: { code: "INTERNAL", message: "boom", traceId: "trace-fetch-500" }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    const card = await screen.findByTestId("detail-readiness-self-check-card");
    expect(card.getAttribute("data-tone")).toBe("danger");
    expect(screen.getByTestId("detail-readiness-degraded-diagnostic").textContent).toContain(
      "trace_id=trace-fetch-500"
    );
    expect(screen.queryByTestId("detail-readiness-reconfirm-cta")).toBeNull();
  });

  it("SC-08: owner reload flow cancels with zero POST, succeeds only on reloadStatus=succeeded and auto-rechecks", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: { totalPendingCount: 0, detailReadinessReport: makeTriggerReport() }
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: { reloadStatus: "succeeded", configVerification: "verified" }
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: { totalPendingCount: 0, detailReadinessReport: makeReadyReport() }
        })
      });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-readiness-self-check-card");
    const reloadCta = screen.getByTestId("detail-readiness-reload-verify-cta");
    fireEvent.click(reloadCta);
    await screen.findByTestId("detail-readiness-reload-confirm-modal");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("detail-readiness-reload-confirm-cancel"));
    await waitFor(() => expect(screen.queryByTestId("detail-readiness-reload-confirm-modal")).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("detail-readiness-reload-verify-cta"));
    await screen.findByTestId("detail-readiness-reload-confirm-modal");
    fireEvent.click(screen.getByTestId("detail-readiness-reload-confirm-submit"));

    await screen.findByTestId("detail-readiness-reload-receipt");
    const readySummary = await screen.findByTestId("detail-readiness-ready-summary");
    expect(readySummary.textContent).toContain("已加载 5 / 配置 13，未知 8");
    expect(screen.queryByTestId("detail-readiness-reload-verify-cta")).toBeNull();
    const metrics = screen.getByTestId("detail-readiness-metrics").textContent ?? "";
    expect(metrics).toContain("5/13/8");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const postCall = fetchMock.mock.calls[1]!;
    expect(String(postCall[0])).toBe("/api/admin/mcp-runtime/reload");
    expect((postCall[1] as RequestInit | undefined)?.method).toBe("POST");
    expect(String(fetchMock.mock.calls[2]![0])).toBe("/api/semantic-assets/publish-authority");
  });

  it.each([
    {
      name: "failed",
      response: {
        ok: true,
        json: async () => ({
          ok: true,
          data: { reloadStatus: "failed", detail: "ktx restart failed" }
        })
      },
      expected: "执行层重载校验失败：ktx restart failed"
    },
    {
      name: "unsupported",
      response: {
        ok: true,
        json: async () => ({
          ok: true,
          data: { reloadStatus: "unsupported" }
        })
      },
      expected: "unsupported"
    },
    {
      name: "400 AUTH_NOT_CONFIGURED",
      response: {
        ok: false,
        status: 400,
        json: async () => ({
          ok: false,
          error: { code: "AUTH_NOT_CONFIGURED", message: "请先完成管理员引导" }
        })
      },
      expected: "AUTH_NOT_CONFIGURED"
    },
    {
      name: "403",
      response: {
        ok: false,
        status: 403,
        json: async () => ({
          ok: false,
          error: { code: "FORBIDDEN", message: "仅所有者可重载执行层" }
        })
      },
      expected: "403"
    }
  ])("SC-08: owner reload reports $name without false success", async ({ response, expected }) => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          data: { totalPendingCount: 0, detailReadinessReport: makeTriggerReport() }
        })
      })
      .mockResolvedValueOnce(response);

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-readiness-self-check-card");
    fireEvent.click(screen.getByTestId("detail-readiness-reload-verify-cta"));
    await screen.findByTestId("detail-readiness-reload-confirm-modal");
    fireEvent.click(screen.getByTestId("detail-readiness-reload-confirm-submit"));

    const error = await screen.findByTestId("detail-readiness-reload-error");
    expect(error.textContent).toContain(expected);
    expect(screen.queryByTestId("detail-readiness-reload-receipt")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("SC-08: operator never sees the reload button and emits zero 403 POSTs", async () => {
    mockAuthState.role = "operator";
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        data: { totalPendingCount: 0, detailReadinessReport: makeTriggerReport() }
      })
    });

    render(
      <MemoryRouter>
        <DetailReadinessSelfCheckCard surface="publish-history" />
      </MemoryRouter>
    );

    await screen.findByTestId("detail-readiness-self-check-card");
    expect(screen.queryByTestId("detail-readiness-reload-verify-cta")).toBeNull();
    expect(screen.getByTestId("detail-readiness-owner-only-hint").textContent).toBe(
      "仅所有者（owner）可执行执行层重载校验，请联系所有者处理"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit | undefined)?.method !== "POST")).toBe(true);
  });

  it("SC-13: readiness does not hide configuration failures or offer another index sync", async () => {
    const report = { ...makeReadyReport(), detailExecutionSummary: { verifiedSources: 1, configRejectedSources: 2 } };
    vi.stubGlobal("fetch", createOnboardingFetch(report));
    render(<DetailReadinessSelfCheckCard surface="publish-history" />);
    const status = await screen.findByTestId("detail-execution-observation");
    expect(status.textContent).toContain("1 个来源");
    expect(status.textContent).toContain("2 个来源");
    expect(status.textContent).toContain("管理员");
    expect(screen.queryByText("同步索引并生效")).toBeNull();
  });

  it("SC-13: overview directs a confirmed config rejection to the administrator even if publication is ready", async () => {
    renderOverview({ ...makeReadyReport(), detailExecutionSummary: { verifiedSources: 0, configRejectedSources: 1 } });
    const hint = await screen.findByTestId("overview-detail-readiness-cold-hint");
    expect(hint.textContent).toContain("请管理员核查");
    expect(hint.textContent).not.toContain("明细可用");
    expect(screen.queryByTestId("detail-readiness-self-check-card")).toBeNull();
  });

  it("SC-10: /overview hides the card on ready and shows no cold hint", async () => {
    const { fetchMock: overviewFetch } = renderOverview(makeReadyReport());

    await screen.findByTestId("ops-service-health-summary");
    await waitFor(() =>
      expect(
        overviewFetch.mock.calls.some(
          ([input]) => String(input) === "/api/semantic-assets/publish-authority"
        )
      ).toBe(true)
    );
    expect(screen.queryByTestId("detail-readiness-self-check-card")).toBeNull();
    expect(screen.queryByTestId("overview-detail-readiness-cold-hint")).toBeNull();
    expect(
      overviewFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    ).toHaveLength(0);
  });

  it("SC-10: /overview cold state shows only the ServiceHealthSummary footer hint and keeps action count unchanged", async () => {
    const { fetchMock: overviewFetch } = renderOverview(makeTriggerReport());

    const hint = await screen.findByTestId("overview-detail-readiness-cold-hint");
    expect(hint.textContent).toContain("执行层连接待核验");
    expect(hint.textContent).not.toContain("明细可用");
    const link = hint.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/publish/history");
    expect(link?.textContent).toContain("前往发布历史核验");
    expect(screen.queryByTestId("detail-readiness-self-check-card")).toBeNull();
    expect(screen.getByTestId("ops-action-required-count").textContent).toBe("0 项");
    expect(screen.getByTestId("ops-service-health-summary").contains(hint)).toBe(true);
    expect(
      overviewFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    ).toHaveLength(0);
  });

  it("SC-10: /overview blocked state renders below system status with collapsed diagnostics that expand on click", async () => {
    const blocked = makeTriggerReport({
      detailReadiness: "protected_blocked",
      detailImpact: {
        aggregateAvailable: true,
        detailBlockedSourcesCount: 2,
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
        reloadReasonCode: "unknown_connections_pending_reload",
        verificationCheckedAt: "2026-12-14T08:28:12Z",
        reloadFinishedAt: "2026-12-14T08:28:12Z",
        timestampStale: true,
        staleReason: "存在未加载/未验证连接（已加载 5 / 配置 13，未知 8）"
      },
      recommendedAction: "reconfirm_generation_via_reindex"
    });
    renderOverview(blocked);

    const card = await screen.findByTestId("detail-readiness-self-check-card");
    const summary = screen.getByTestId("ops-service-health-summary");
    const actions = screen.getByTestId("ops-action-required");
    expect(summary.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("detail-readiness-metrics")).toBeNull();
    expect(card.textContent).not.toContain("2026-12-14T08:28:12Z");

    const toggle = screen.getByTestId("detail-readiness-diagnostics-toggle");
    expect(toggle.textContent).toBe("查看诊断详情");
    fireEvent.click(toggle);
    const metrics = await screen.findByTestId("detail-readiness-metrics");
    expect(metrics.textContent).toContain("2026-12-14T08:28:12Z");
    expect(metrics.textContent).toContain("120 / 120");
    expect(metrics.querySelectorAll('[translate="no"]').length).toBeGreaterThan(0);
  });

  it("SC-10: /overview inspect_integrity_error renders danger card below system status with trace_id", async () => {
    const broken = makeTriggerReport({
      detailReadiness: "degraded_unverified",
      detailImpact: {
        aggregateAvailable: true,
        detailBlockedSourcesCount: 0,
        blockedReasonCodes: ["definition_or_generation_unavailable"]
      },
      publishAuthoritySummary: {
        baselineState: "unreadable",
        baselineGeneration: null,
        servingGeneration: null,
        proofState: "unavailable",
        recoveryOpen: false
      },
      executionReloadSummary: {
        status: "unverified",
        configuredConnections: 0,
        loadedConnections: 0,
        unknownConnections: 0,
        reloadReasonCode: "publish_authority_read_error",
        verificationCheckedAt: null,
        reloadFinishedAt: null,
        timestampStale: true,
        staleReason: "发布权威或执行层就绪状态读取失败，已按 fail-closed 输出未验证态，请核查运维日志。"
      },
      recommendedAction: "inspect_integrity_error",
      traceId: "trace-overview-broken"
    });
    renderOverview(broken);

    const card = await screen.findByTestId("detail-readiness-self-check-card");
    expect(card.getAttribute("data-tone")).toBe("danger");
    expect(card.textContent).toContain("trace_id=trace-overview-broken");
    const summary = screen.getByTestId("ops-service-health-summary");
    const actions = screen.getByTestId("ops-action-required");
    expect(summary.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("detail-readiness-reconfirm-cta")).toBeNull();
  });
});
