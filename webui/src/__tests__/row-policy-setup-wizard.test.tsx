// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RowPolicyView } from "../pages/admin/RowPolicyView";
import { RowPolicySetupWizard } from "../components/admin/RowPolicySetupWizard";
import { navGroups } from "../app/navigation";

const SNAPSHOT = {
  identity: {
    configVersion: "cfg-1",
    policyVersion: "pol-1",
    sourceMapVersion: "sm-1",
    capabilityDigest: "cap-1"
  },
  state: "ok",
  problem: null,
  failures: []
};

const LIST = {
  snapshot: SNAPSHOT,
  state: "ok",
  status: "ok",
  tables: [],
  failures: []
};

function mockFetch() {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/admin/row-policy/views/tables")) {
      return new Response(JSON.stringify({ ok: true, data: LIST }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.includes("/api/admin/agents")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            agents: [
              { id: "zhangsan", roles: ["analyst"] },
              {
                id: "constrained",
                roles: ["analyst"],
                constraints: [{ field: "region", op: "eq", value: "East" }]
              }
            ]
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/admin/row-policy/value-candidates")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: { unavailable: true, message: "候选暂不可用，请手填", values: [] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/admin/row-policy/setup-wizard")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            dryRun: true,
            roleId: "rp_zhangsan_superstore_orders",
            agentRolesBefore: ["analyst"],
            agentRolesAfter: ["rp_zhangsan_superstore_orders"],
            confirmation: { token: "preview-ok" },
            constraintsDisclosure: false,
            previewOk: true
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ ok: true, data: {} }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }) as unknown as typeof fetch;
}

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/admin/row-policies"]}>
        <RowPolicyView />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderWizard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RowPolicySetupWizard open onClose={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mockFetch();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("REQ-0130 setup wizard UI", () => {
  it("SC-01 shows 配置行权限 CTA on row policy view", async () => {
    renderView();
    await waitFor(() => {
      expect(screen.getByTestId("row-policy-setup-wizard-cta")).toHaveTextContent("配置行权限");
    });
    const actions = screen.getByTestId("row-policy-view-header-actions");
    expect(within(actions).getAllByRole("button").filter((btn) => btn.className.includes("pl-btn--primary"))).toHaveLength(1);
  });

  it("SC-02 does not add a new sidebar nav item for the wizard", () => {
    const labels = navGroups.flatMap((group) => group.items.map((item) => item.label));
    expect(labels).toContain("行权限视图");
    expect(labels).not.toContain("配置行权限");
    expect(labels.filter((label) => label.includes("行权限")).length).toBe(1);
  });

  async function advanceToValues(agentId = "zhangsan") {
    await waitFor(() => {
      expect(screen.getByRole("option", { name: agentId })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByTestId("row-policy-setup-wizard-agent"), {
      target: { value: agentId }
    });
    fireEvent.click(screen.getByText("下一步"));
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-step-table"));
    fireEvent.change(screen.getByLabelText("连接"), { target: { value: "mysql-aliyun" } });
    fireEvent.change(screen.getByLabelText("Schema"), { target: { value: "dataforai" } });
    fireEvent.change(screen.getByLabelText("表"), { target: { value: "superstore_orders" } });
    fireEvent.click(screen.getByText("下一步"));
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-step-values"));
  }

  it("SC-03 confirm step shows replace lock", async () => {
    renderWizard();
    await advanceToValues("zhangsan");
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-candidates-unavailable"));
    expect(screen.getByTestId("row-policy-setup-wizard-candidates-unavailable")).toHaveTextContent(
      "候选暂不可用，请手填"
    );
    fireEvent.change(screen.getByTestId("row-policy-setup-wizard-value"), {
      target: { value: "East" }
    });
    fireEvent.click(screen.getByTestId("row-policy-setup-wizard-preview"));
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-replace-lock"));
    expect(screen.getByTestId("row-policy-setup-wizard-replace-lock")).toHaveTextContent(
      "将把该 Agent 的角色集合替换为仅新建的专用 Role"
    );
  });

  it("SC-03 constraints disclosure when dryRun reports constraintsDisclosure", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/agents")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              agents: [
                {
                  id: "constrained",
                  roles: ["analyst"],
                  constraints: [{ field: "region", op: "eq", value: "East" }]
                }
              ]
            }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/admin/row-policy/value-candidates")) {
        return new Response(
          JSON.stringify({ ok: true, data: { unavailable: true, values: [], message: "候选暂不可用，请手填" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/admin/row-policy/setup-wizard") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              dryRun: true,
              roleId: "rp_constrained_superstore_orders",
              agentRolesBefore: ["analyst"],
              agentRolesAfter: ["rp_constrained_superstore_orders"],
              confirmation: { token: "preview-ok" },
              constraintsDisclosure: true,
              constraints: [{ field: "region", op: "eq", value: "East" }],
              previewOk: true
            }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as unknown as typeof fetch;

    renderWizard();
    await advanceToValues("constrained");
    fireEvent.change(screen.getByTestId("row-policy-setup-wizard-value"), {
      target: { value: "East" }
    });
    fireEvent.click(screen.getByTestId("row-policy-setup-wizard-preview"));
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-constraints"));
    expect(screen.getByTestId("row-policy-setup-wizard-constraints")).toHaveTextContent("AND");
  });

  it("SC-08 candidates unavailable still allows hand-typed value path to preview", async () => {
    renderWizard();
    await advanceToValues("zhangsan");
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-candidates-unavailable"));
    fireEvent.change(screen.getByTestId("row-policy-setup-wizard-value"), {
      target: { value: "HandTyped" }
    });
    fireEvent.click(screen.getByTestId("row-policy-setup-wizard-preview"));
    await waitFor(() => screen.getByTestId("row-policy-setup-wizard-step-confirm"));
  });
});
