// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tokens } from "../pages/admin/Tokens";
import type { TokensResponse } from "../lib/types";

const MOCK_TOKENS_RESPONSE: TokensResponse = {
  tokens: [
    {
      hashPrefix: "sha256:aaaa0000",
      tokenHint: "a1b2c3…9f0e",
      label: "cursor-desk-xingchen",
      created: "2026-08-20",
      expires_at: "2026-12-31",
      device_name: "xingchen-mbp",
      agent: {
        id: "analyst_zhang",
        name: "张分析师",
        enabled: true,
        roles: ["bi_analyst"]
      },
      last_used: "2026-08-28T10:00:00.000Z",
      // Spec 189 — 最近业务使用 is a separate source from 最近 MCP 访问.
      last_business_use: "2026-08-28T10:00:00.000Z",
      last_tool: "sl_query",
      last_outcome: "allow",
      last_ip: "192.168.1.100",
      last_client: "cursor",
      last_client_version: "0.45.0",
      last_device_name_seen: "xingchen-mbp",
      distinct_ips_7d: 1,
      status: "available"
    },
    {
      hashPrefix: "sha256:bbbb1111",
      tokenHint: null,
      label: "hermes-agent-prod",
      created: "2026-06-01",
      expires_at: "2026-07-01",
      device_name: null,
      agent: {
        id: "prod_worker",
        name: "生产机器人",
        enabled: true,
        roles: ["data_viewer"]
      },
      last_used: "2026-07-01T08:00:00.000Z",
      last_business_use: "2026-07-01T08:00:00.000Z",
      status: "expired"
    }
  ],
  stats: {
    totalTokens: 2,
    availableTokens: 1,
    activeLast7dTokens: 1,
    expiringSoonTokens: 0,
    expiredTokens: 1
  }
};

function renderTokens(initialUrl = "/admin/tokens") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });

  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/admin/tokens" element={<Tokens />} />
          <Route path="/admin/tokens/new" element={<div>New Token Page</div>} />
          <Route path="/admin/agents/:userId" element={<div>Agent Page</div>} />
          <Route path="/admin/audit" element={<div>Audit Page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Tokens (/admin/tokens)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders page header, KPI cards, and token inventory table", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, data: MOCK_TOKENS_RESPONSE }))
      )
    );

    renderTokens();

    // Verify header and primary action
    expect(await screen.findByRole("heading", { name: /Token 凭据/ })).toBeInTheDocument();
    const createBtn = screen.getByTestId("create-token-btn");
    expect(createBtn).toBeInTheDocument();
    expect(createBtn).toHaveAttribute("href", "/admin/tokens/new");

    // Pure jump-link cards removed: page focuses on Token inventory.
    expect(screen.queryByText("客户端接入配置")).not.toBeInTheDocument();
    expect(screen.queryByText("调用流水与排障")).not.toBeInTheDocument();
    expect(screen.queryByText(/前往生成客户端配置片段/)).not.toBeInTheDocument();
    expect(screen.queryByText(/查看访问日志流水/)).not.toBeInTheDocument();

    // Verify KPI metrics
    const kpiSection = screen.getByTestId("token-kpis");
    expect(kpiSection).toHaveTextContent("可用 Token");
    expect(kpiSection).toHaveTextContent("近 7 天业务活跃 Token");
    expect(kpiSection).toHaveTextContent("已过期 / 停用");

    // Verify tokens table rows
    await screen.findByTestId("token-row-cursor-desk-xingchen");
    const table = screen.getByTestId("tokens-table");
    expect(table).toHaveTextContent("cursor-desk-xingchen");
    expect(table).toHaveTextContent("张分析师");
    expect(table).toHaveTextContent("bi_analyst");
    expect(table).toHaveTextContent("xingchen-mbp");
    expect(table).toHaveTextContent("hermes-agent-prod");
    expect(table).toHaveTextContent("已过期");
    expect(table).toHaveTextContent("Token 核对提示");
    expect(table).toHaveTextContent("a1b2c3…9f0e");
    expect(table).toHaveTextContent("无核对提示");
    expect(table).not.toHaveTextContent("sha256:aaaa0000");
    const hint = within(screen.getByTestId("token-row-cursor-desk-xingchen")).getByTestId(
      "token-display-hint"
    );
    expect(hint.className).toMatch(/break-all/);

    // REQ-0214 SC-04: the Agent name link must use the shared inline-link
    // class (min-h-6 / 24px hit target) instead of a bare 16px text link.
    const row = screen.getByTestId("token-row-cursor-desk-xingchen");
    const agentLink = within(row).getByRole("link", { name: "张分析师" });
    expect(agentLink).toHaveClass("pl-inline-link");
    expect(agentLink.className).not.toMatch(/^font-medium text-accent hover:underline notranslate$/);
  });

  it("handles revoke modal confirmation flow", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/admin/tokens")) {
        return new Response(JSON.stringify({ ok: true, data: MOCK_TOKENS_RESPONSE }));
      }
      if (url.includes("/tokens/cursor-desk-xingchen") && init?.method === "DELETE") {
        return new Response(JSON.stringify({ ok: true, data: { written: true, revokedAt: "2026-08-29" } }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTokens();

    const row = await screen.findByTestId("token-row-cursor-desk-xingchen");
    const revokeBtn = row.querySelector("button[title='定向吊销']");
    expect(revokeBtn).not.toBeNull();
    fireEvent.click(revokeBtn!);

    // Check modal appears
    expect(await screen.findByRole("heading", { name: /确认吊销 cursor-desk-xingchen/ })).toBeInTheDocument();

    const dialog = screen.getByTestId("revoke-token-dialog");
    expect(dialog).toHaveTextContent("张分析师（analyst_zhang）");
    expect(dialog).toHaveTextContent("xingchen-mbp");
    expect(dialog).not.toHaveTextContent("a1b2c3");
    const confirmBtn = screen.getByRole("button", { name: "确认吊销" });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/admin/agents/analyst_zhang/tokens/cursor-desk-xingchen"),
        expect.objectContaining({ method: "DELETE" })
      );
    });
  });

  it("links audit logs by agent and exact token hash prefix", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, data: MOCK_TOKENS_RESPONSE }))
      )
    );

    renderTokens();
    const row = await screen.findByTestId("token-row-cursor-desk-xingchen");
    const auditLink = within(row).getByRole("link", { name: /审计日志/ });
    expect(auditLink).toHaveAttribute(
      "href",
      "/admin/audit?view=calls&range=7d&user=analyst_zhang&tokenHashPrefix=sha256%3Aaaaa0000"
    );
  });

  it("wraps the token inventory table in the shared data grid frame", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, data: MOCK_TOKENS_RESPONSE }))
      )
    );

    renderTokens();

    await screen.findByTestId("token-row-cursor-desk-xingchen");
    const frame = screen.getByTestId("tokens-grid-frame");
    expect(frame).toHaveClass("pl-data-grid-frame");
    expect(frame.className).not.toMatch(/overflow-x-auto/);
    const scroll = screen.getByTestId("tokens-grid-scroll");
    expect(scroll).toHaveClass("pl-data-grid-scroll");
    expect(scroll).toHaveAttribute("role", "region");
    const table = screen.getByTestId("tokens-table");
    expect(table).toHaveClass("pl-data-grid", "pl-data-table");
    expect(table).toHaveTextContent("cursor-desk-xingchen");
  });
});
