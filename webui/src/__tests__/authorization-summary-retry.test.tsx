// @vitest-environment jsdom
/**
 * REQ-0378 E76 — `/admin/agents/:userId` 权限预览读取失败时允许就地重试。
 *
 * Authority:
 *   - docs/specs/lucy-20270101-webui-mcp-tool-names-spec.md E76（失败允许重试）
 *   - docs/specs/lucy-20261025-v0p25-access-authorization-summary-spec.md §4.1、§4.3
 *
 * 实测权限预览错误只能刷新整页。本用例锁住：
 *   1. 错误态给出明确的「重试」按钮，点击后原地重新请求同一只读摘要接口；
 *   2. 重试沿用同一 ACL 读取（同一 URL、GET，不写配置、不换身份/资源）；
 *   3. 重试成功后错误态消失并展示摘要；再次失败时仍可继续重试；
 *   4. 重试进行中按钮禁用，避免重复触发。
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthorizationSummarySection } from "../components/admin/AuthorizationSummarySection";
import { AuthorizationSummaryPage } from "../pages/admin/AuthorizationSummary";
import type { AuthorizationSummary } from "../components/admin/AuthorizationTypes";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function buildSummary(): AuthorizationSummary {
  return {
    summaryContext: {
      subject: { kind: "agent", id: "a01" },
      basis: "committed",
      configVersion: "cfg0123456789abcd",
      policyVersion: "pol0123456789abcd",
      sourceMapVersion: "src0123456789abcd",
      capabilityDigest: "cap0123456789abcd",
      snapshotHash: "a".repeat(64),
      state: "ok",
      problem: null,
      failures: [],
      candidateDigest: null,
      candidateOnly: false
    },
    headline: {
      connectionCount: 1,
      tableCount: 1,
      enabledTableCount: 1,
      enabledTableDenominatorUnavailableReason: null,
      scopedTableCount: null,
      scopedTableCountBasis: "final_rows",
      grantPathCount: 1,
      state: "ok"
    },
    resources: [
      {
        connectionId: "warehouse",
        schemas: [
          {
            schema: "fin",
            tables: [
              {
                sourceKey: "warehouse|fin|fin_ledger|fin.fin_ledger",
                connectionId: "warehouse",
                schema: "fin",
                sourceName: "fin_ledger",
                physicalTable: "fin.fin_ledger",
                roleIds: ["r01"],
                capabilities: [{ tool: "lucy_query", rowGrant: { kind: "all" } }],
                rowSummary: {
                  kind: "all",
                  basis: "final_rows",
                  displayShape: "OR-of-AND",
                  agentFinalRowsAvailable: true,
                  agentPersonalLimitsApplied: false,
                  templateRefs: [],
                  constraintSummary: "最终行约束＝有效行授予 AND Agent 个人行限制（已生效）",
                  orArms: [],
                  digest: null
                },
                playgroundUrl:
                  "/admin/mcp-playground?agentId=a01&mode=dry-run&tool=lucy_query&args=%7B%7D"
              }
            ]
          }
        ]
      }
    ],
    tools: {
      query: ["lucy_query"],
      semanticRead: [],
      wikiRead: [],
      write: [],
      meta: ["lucy_catalog"]
    },
    unclassifiedTools: [],
    actions: {
      playgroundUrl: "/admin/mcp-playground?agentId=a01&mode=dry-run&tool=lucy_query&args=%7B%7D",
      accessMapUrl: null,
      rowPolicyViewUrl: null,
      referencingAgentIds: []
    },
    roleContributions: [{ roleId: "r01", ok: true, tableCount: 1 }],
    legacyAllow: false,
    diagnostics: []
  };
}

type Call = { url: string; method: string };

function okResponse(): Response {
  return new Response(JSON.stringify({ ok: true, data: { summary: buildSummary(), candidateDigest: null } }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function errorResponse(status = 500, message = "boom"): Response {
  return new Response(JSON.stringify({ ok: false, error: { message } }), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function renderSection() {
  const calls: Call[] = [];
  let attempt = 0;
  const responses: Array<() => Response> = [() => errorResponse(), () => okResponse()];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: (init?.method ?? "GET").toUpperCase() });
    const make = responses[Math.min(attempt, responses.length - 1)];
    attempt += 1;
    return make();
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AuthorizationSummarySection
          kind="agent"
          id="a01"
          title="授权摘要"
          testId="agent-authorization-summary"
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { calls, fetchMock, responses };
}

describe("REQ-0378 E76 — 权限预览读取失败允许就地重试", () => {
  it("错误态给出明确重试按钮，点击后原地重取同一只读 ACL 摘要并恢复", async () => {
    const { calls } = renderSection();

    const section = screen.getByTestId("agent-authorization-summary");
    const error = await screen.findByTestId("authorization-summary-error");
    expect(error).toHaveTextContent("授权摘要读取失败");
    expect(within(section).getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.queryByTestId("authorization-summary-panel")).not.toBeInTheDocument();

    fireEvent.click(within(section).getByRole("button", { name: "重试" }));

    await screen.findByTestId("authorization-summary-panel");
    await waitFor(() => {
      expect(screen.queryByTestId("authorization-summary-error")).not.toBeInTheDocument();
    });

    // 重试只重发同一只读摘要请求，不换身份、不改 ACL、不写配置。
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain("/api/admin/authorization-summary/agent/a01");
    expect(calls[1]).toEqual(calls[0]);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("重试再次失败时保留错误态并允许继续重试，成功后恢复", async () => {
    const { calls, responses } = renderSection();
    responses.splice(1, 1, () => errorResponse(503, "still down"), () => okResponse());

    fireEvent.click(await screen.findByRole("button", { name: "重试" }));

    await waitFor(() => {
      expect(calls).toHaveLength(2);
      expect(screen.getByTestId("authorization-summary-error")).toBeInTheDocument();
    });
    const retryAgain = screen.getByRole("button", { name: "重试" });
    expect(retryAgain).toBeEnabled();
    expect(screen.queryByTestId("authorization-summary-panel")).not.toBeInTheDocument();

    fireEvent.click(retryAgain);

    await screen.findByTestId("authorization-summary-panel");
    await waitFor(() => {
      expect(screen.queryByTestId("authorization-summary-error")).not.toBeInTheDocument();
    });
    expect(calls).toHaveLength(3);
    expect(calls[2]).toEqual(calls[0]);
  });

  it("重试进行中回到加载态，不重复发请求", async () => {
    const calls: Call[] = [];
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), method: (init?.method ?? "GET").toUpperCase() });
        if (calls.length === 1) return errorResponse();
        await secondGate;
        return okResponse();
      })
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AuthorizationSummarySection kind="agent" id="a01" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByRole("button", { name: "重试" }));
    await waitFor(() => expect(calls).toHaveLength(2));

    // 重试进行中展示现有加载态，重试按钮不再可点，避免重复触发。
    expect(screen.getByTestId("authorization-summary-loading")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重试" })).not.toBeInTheDocument();
    expect(calls).toHaveLength(2);

    releaseSecond();
    await screen.findByTestId("authorization-summary-panel");
  });

  it("权限预览所在授权摘要页同样可原地重试，不退化为缺参数或整页刷新", async () => {
    const calls: Call[] = [];
    let attempt = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), method: (init?.method ?? "GET").toUpperCase() });
        attempt += 1;
        return attempt === 1 ? errorResponse() : okResponse();
      })
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/admin/authorization-summary?kind=agent&id=a01"]}>
          <AuthorizationSummaryPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const error = await screen.findByTestId("authorization-summary-error");
    expect(error).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await screen.findByTestId("authorization-summary-panel");
    expect(screen.queryByTestId("authorization-summary-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("authorization-summary-missing-id")).not.toBeInTheDocument();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
  });
});
