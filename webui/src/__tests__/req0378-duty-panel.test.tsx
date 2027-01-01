// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DutyPanel } from "../components/admin/DutyPanel";

function renderDutyPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DutyPanel actor="admin_zhang" />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const POLICY_WITHOUT_AGENTS = {
  migration_tasks: [],
  agents: [],
  unavailable_routes: [],
  unavailable_digest: "digest-empty",
  mode: "legacy",
  generation: 0,
  accounts: [{ id: "admin_zhang", account_uid: "uid_owner", enabled: true, role: "owner" }],
  duty_grants: [],
  mcp_delegations: []
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-0378 DutyPanel E119", () => {
  it("explains why the assistant checklist is empty without inferring permissions", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/admin/admins/duty-policy") {
        return new Response(JSON.stringify({ ok: true, data: POLICY_WITHOUT_AGENTS }));
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    }));

    renderDutyPanel();

    const summary = await screen.findByText(/核对现有助手及问数职责（0）/);
    const details = summary.closest("details");
    expect(details).not.toBeNull();
    const panel = within(details as HTMLElement);
    expect(panel.getByText("当前接入配置尚未登记助手，暂无可核对的助手。")).toBeInTheDocument();
    expect(panel.getByText(/本次保留原有助手授权/)).toBeInTheDocument();
    expect(panel.queryAllByText(/直接工具/)).toHaveLength(0);
    expect(details).not.toHaveTextContent(/无权限|没有权限|未授权/);
  });
});
