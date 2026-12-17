// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RowPolicyDnfPreview } from "../components/admin/RowPolicyDnfPreview";
import { RoleRowPolicyPanel } from "../components/RoleRowPolicyPanel";

/**
 * Lucy v0.25 — L25-14 R2 / R5 admin UX (§3.2, §3.5, §6.1).
 *
 * - the final-row preview keeps the OR-of-AND structure (never flattened);
 * - 「行权限：全部行」 is only claimed when the preview really succeeded;
 * - an unavailable catalog shows the operations-side reason instead.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RowPolicyDnfPreview — the DNF shape", () => {
  it("shows the union as two OR branches, never flattened into one AND", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{
          kind: "scoped",
          digest: "d1",
          orArms: [
            [{ field: "region", op: "eq", value: "East" }],
            [{ field: "region", op: "eq", value: "West" }]
          ]
        }}
        roleIds={["east_role", "west_role"]}
      />
    );

    expect(screen.getByTestId("row-policy-dnf-channel-exception")).toHaveTextContent("新渠道默认可见");
    expect(screen.getByTestId("row-policy-dnf-channel-exception")).toHaveTextContent("未知渠道");
    expect(screen.getByTestId("row-policy-dnf-union-arm-0")).toHaveTextContent("region 等于 East");
    expect(screen.getByTestId("row-policy-dnf-union-arm-1")).toHaveTextContent("region 等于 West");
    // The union is NOT flattened into a single AND condition.
    expect(screen.queryByText(/region 等于 East 且 region 等于 West/)).not.toBeInTheDocument();
    expect(screen.getByText(/满足以下任一分支即可/)).toBeInTheDocument();
  });

  it("shows 行权限：全部行 explicitly for an all-rows union", () => {
    render(<RowPolicyDnfPreview effectiveRowGrant={{ kind: "all" }} />);
    expect(screen.getByTestId("row-policy-dnf-union-all")).toHaveTextContent("行权限：全部行");
  });

  it("never claims 行权限：全部行 when the preview failed", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={undefined}
        unavailableReason="清单不可用（需运维处理）：resolve"
      />
    );
    expect(screen.queryByText("行权限：全部行")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-unavailable")).toHaveTextContent("清单不可用");
  });

  it("carries the fixed boundary sentence", () => {
    render(<RowPolicyDnfPreview effectiveRowGrant={{ kind: "all" }} />);
    expect(screen.getByTestId("row-policy-dnf-boundary")).toHaveTextContent(
      "多个角色的行授权取并集，并集可能比任意单个角色更宽；个人行限制在其上再收窄"
    );
  });

  it("shows the per-Agent intersection next to the union", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{
          kind: "scoped",
          orArms: [[{ field: "region", op: "eq", value: "East" }]]
        }}
        finalRowsByAgent={[
          {
            agentId: "zhangsan",
            finalRows: {
              kind: "scoped",
              orArms: [
                [
                  { field: "region", op: "eq", value: "East" },
                  { field: "category", op: "in", values: ["Book", "Office"] }
                ]
              ]
            }
          }
        ]}
      />
    );
    expect(screen.getByTestId("row-policy-dnf-agent-zhangsan")).toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-zhangsan-rows-arm-0")).toHaveTextContent(
      "region 等于 East 且 category 属于 Book、Office"
    );
  });
});

/**
 * 呈现修订：可选 prop 的合同（Spec §5.4 / D9 / D10）。
 *
 * 每一个可选 prop 都有默认值，默认行为与今天完全一样——角色编辑页不传这些
 * prop，它的预览不能少任何东西。
 */
describe("RowPolicyDnfPreview — 可选 prop（呈现修订 Spec §5.4）", () => {
  /** The order of the test ids inside the preview — the reading order. */
  function previewOrder(): string[] {
    return Array.from(
      screen.getByTestId("row-policy-dnf-preview").querySelectorAll("[data-testid]")
    ).map((node) => node.getAttribute("data-testid") ?? "");
  }

  const TWO_ARMS = {
    kind: "scoped" as const,
    orArms: [
      [{ field: "region", op: "eq" as const, value: "East" }],
      [{ field: "region", op: "eq" as const, value: "West" }]
    ]
  };

  it("默认：边界句在上、没有中间插槽、Agent 不折叠", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={TWO_ARMS}
        finalRowsByAgent={[{ agentId: "agent_a", finalRows: { kind: "all" } }]}
      />
    );
    const order = previewOrder();
    expect(order.indexOf("row-policy-dnf-boundary")).toBeLessThan(
      order.indexOf("row-policy-dnf-union-section")
    );
    // 没有中间插槽，也没有统一 Agent 句。
    expect(screen.queryByTestId("row-policy-view-agent-uniform")).not.toBeInTheDocument();
    expect(screen.queryByTestId("row-policy-view-agent-expand")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-agent_a")).toBeInTheDocument();
  });

  it("footnote + children：结论 → 边界句 → 中间插槽 → Agent", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{ kind: "all" }}
        boundaryPlacement="footnote"
        finalRowsByAgent={[{ agentId: "agent_a", finalRows: { kind: "all" } }]}
      >
        <section data-testid="role-groups">角色分组</section>
      </RowPolicyDnfPreview>
    );
    const order = previewOrder();
    expect(order.indexOf("row-policy-dnf-union-section")).toBeLessThan(
      order.indexOf("row-policy-dnf-boundary")
    );
    expect(order.indexOf("row-policy-dnf-boundary")).toBeLessThan(order.indexOf("role-groups"));
    expect(order.indexOf("role-groups")).toBeLessThan(
      order.indexOf("row-policy-dnf-agents-section")
    );
  });

  it("collapseUniformAllRows：全体都是全部行时先给一句统一结论，展开后逐个渲染", () => {
    render(
      <RowPolicyDnfPreview
        collapseUniformAllRows
        finalRowsByAgent={[
          { agentId: "agent_a", finalRows: { kind: "all" } },
          { agentId: "agent_b", finalRows: { kind: "all" } }
        ]}
      />
    );
    expect(screen.getByTestId("row-policy-view-agent-uniform")).toHaveTextContent(
      "这 2 个 Agent 的最终行约束都是行权限：全部行。"
    );
    expect(screen.queryByTestId("row-policy-dnf-agent-agent_a")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("row-policy-view-agent-expand"));
    expect(screen.getByTestId("row-policy-dnf-agent-agent_a")).toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-agent_b")).toBeInTheDocument();
  });

  it("collapseUniformAllRows：有一个受限 Agent 时不折叠", () => {
    render(
      <RowPolicyDnfPreview
        collapseUniformAllRows
        finalRowsByAgent={[
          { agentId: "agent_a", finalRows: { kind: "all" } },
          { agentId: "agent_b", finalRows: { kind: "scoped", orArms: [[{ field: "region", op: "eq", value: "East" }]] } }
        ]}
      />
    );
    expect(screen.queryByTestId("row-policy-view-agent-uniform")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-agent_a")).toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-agent_b")).toBeInTheDocument();
  });

  it("可选标题 prop：默认旧文案；传入后改写并集与 Agent 小节标题", () => {
    const { unmount } = render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{ kind: "all" }}
        finalRowsByAgent={[{ agentId: "agent_a", finalRows: { kind: "all" } }]}
      />
    );
    expect(screen.getByRole("heading", { name: /最终行约束（角色并集）/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "最终行约束（与个人行限制相交）" })).toBeInTheDocument();
    unmount();

    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{ kind: "all" }}
        finalRowsByAgent={[{ agentId: "agent_a", finalRows: { kind: "all" } }]}
        unionHeading="有效行授予"
        agentsHeading="各 Agent 最终行约束"
      />
    );
    expect(screen.getByRole("heading", { name: /有效行授予/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "各 Agent 最终行约束" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /最终行约束（角色并集）/ })).not.toBeInTheDocument();
  });

  it("predicateLayout=stacked：一支一块，支间看得见「或」；默认仍是今天的单行", () => {
    const { unmount } = render(
      <RowPolicyDnfPreview predicateLayout="stacked" effectiveRowGrant={TWO_ARMS} />
    );
    expect(screen.getByTestId("row-policy-dnf-union-arm-0")).toHaveTextContent("region 等于 East");
    expect(screen.getByTestId("row-policy-dnf-union-arm-1")).toHaveTextContent("region 等于 West");
    expect(screen.getByText("或")).toBeInTheDocument();
    unmount();

    render(<RowPolicyDnfPreview effectiveRowGrant={TWO_ARMS} />);
    expect(screen.getByTestId("row-policy-dnf-union-arm-0")).toHaveTextContent("region 等于 East");
    expect(screen.queryByText("或")).not.toBeInTheDocument();
  });

  it("SC-25／SC-27：来源角色在标题下的次要行；默认标题与 stack 不变", () => {
    render(
      <RowPolicyDnfPreview effectiveRowGrant={{ kind: "all" }} roleIds={["east_role"]} />
    );
    const heading = screen.getByRole("heading", { name: "最终行约束（角色并集）" });
    expect(heading).not.toHaveTextContent("来源角色");
    expect(screen.getByTestId("row-policy-dnf-source-roles")).toHaveTextContent("来源角色：east_role");
  });

  it("SC-26／SC-27：subjectRowLayout=columns 时 Agent 两列；默认无 subject-row 网格", () => {
    const { unmount } = render(
      <MemoryRouter>
        <RowPolicyDnfPreview
          subjectRowLayout="columns"
          finalRowsByAgent={[
            {
              agentId: "agent_a",
              finalRows: { kind: "all" },
              summaryHref: "/admin/authorization-summary?kind=agent&id=agent_a"
            }
          ]}
        />
      </MemoryRouter>
    );
    const row = screen.getByTestId("row-policy-dnf-agent-agent_a");
    const columns = within(row).getByTestId("row-policy-view-subject-row");
    expect(columns.className).toMatch(/grid/);
    expect(within(columns).getByText("agent_a")).toBeInTheDocument();
    expect(within(columns).getByRole("link", { name: "授权摘要" })).toBeInTheDocument();
    unmount();

    render(
      <RowPolicyDnfPreview
        finalRowsByAgent={[{ agentId: "agent_a", finalRows: { kind: "all" } }]}
      />
    );
    expect(
      within(screen.getByTestId("row-policy-dnf-agent-agent_a")).queryByTestId(
        "row-policy-view-subject-row"
      )
    ).not.toBeInTheDocument();
  });
});

describe("RowPolicyDnfPreview — Phase 0 A／B（REQ-0129）", () => {
  it("SC-01：本角色有模板或内联条件时可见「本角色对该表的行条件」", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{ kind: "scoped", orArms: [[{ field: "region", op: "eq", value: "East" }]] }}
        thisRoleHasRowConditions
        thisRoleTemplateName="by_region"
        thisRoleInlinePredicates={[{ field: "region", op: "eq", value: "East" }]}
      />
    );
    expect(screen.getByTestId("row-policy-dnf-this-role-section")).toHaveTextContent(
      "本角色对该表的行条件"
    );
    expect(screen.getByTestId("row-policy-dnf-this-role-template")).toHaveTextContent("by_region");
    expect(screen.getByTestId("row-policy-dnf-this-role-predicates")).toHaveTextContent(
      "region 等于 East"
    );
  });

  it("SC-02：本角色有行条件且并集为全部行时可见放宽警示", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{ kind: "all" }}
        thisRoleHasRowConditions
        thisRoleTemplateName="by_region"
      />
    );
    const warning = screen.getByTestId("row-policy-dnf-union-widened");
    expect(warning).toHaveTextContent("放宽为全部行");
    expect(warning).toHaveTextContent("仅绑定本角色");
  });

  it("SC-03：本角色无行条件时不显示放宽警示", () => {
    render(
      <RowPolicyDnfPreview
        effectiveRowGrant={{ kind: "all" }}
        thisRoleHasRowConditions={false}
      />
    );
    expect(screen.queryByTestId("row-policy-dnf-union-widened")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-this-role-all")).toHaveTextContent(
      "全部行（本角色未加行条件）"
    );
  });

  it("SC-04：hideAllRowAgents 混排时默认不渲染全部行 Agent 逐条行", () => {
    render(
      <RowPolicyDnfPreview
        hideAllRowAgents
        finalRowsByAgent={[
          { agentId: "agent_all", finalRows: { kind: "all" } },
          {
            agentId: "agent_scoped",
            finalRows: {
              kind: "scoped",
              orArms: [[{ field: "region", op: "eq", value: "East" }]]
            }
          }
        ]}
      />
    );
    expect(screen.queryByTestId("row-policy-dnf-agent-agent_all")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-agent_scoped")).toBeInTheDocument();
  });

  it("SC-05／SC-06：隐藏计数与显示全部行 Agent", () => {
    render(
      <RowPolicyDnfPreview
        hideAllRowAgents
        finalRowsByAgent={[
          { agentId: "agent_all", finalRows: { kind: "all" } },
          {
            agentId: "agent_scoped",
            finalRows: {
              kind: "scoped",
              orArms: [[{ field: "region", op: "eq", value: "East" }]]
            }
          }
        ]}
      />
    );
    expect(screen.getByTestId("row-policy-dnf-agents-hidden")).toHaveTextContent("已隐藏 1 个");
    fireEvent.click(screen.getByTestId("row-policy-dnf-agents-show-all-rows"));
    expect(screen.getByTestId("row-policy-dnf-agent-agent_all")).toBeInTheDocument();
    expect(screen.getByTestId("row-policy-dnf-agent-agent_scoped")).toBeInTheDocument();
  });
});

describe("RoleRowPolicyPanel — the third state", () => {
  function renderPanel(previewBody: unknown) {
    const tableKey = "warehouse/fin/fin_ledger";
    const templatesSummary = {
      snapshot: { identity: { configVersion: "c", policyVersion: "p", sourceMapVersion: "s", capabilityDigest: "d" }, state: "ok", problem: null, failures: [] },
      state: "ok",
      templates: [],
      issues: [],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/admin/roles/preview-row-policy") {
        return new Response(JSON.stringify(previewBody));
      }
      if (url === "/api/admin/row-policy/templates/batch") {
        return new Response(JSON.stringify({
          ok: true,
          data: { items: { [tableKey]: { status: "ok", summary: templatesSummary } }, missingCount: 0 },
        }));
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), {
        status: 404
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <RoleRowPolicyPanel
          tables={[{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]}
          onChange={() => undefined}
          roleId="analyst"
          previewRole={{ permission_model_version: 2, allow: { tools: ["lucy_query"] } }}
        />
      </QueryClientProvider>
    );
  }

  it("shows the operations-side reason instead of 全部行 when the catalog is unavailable", async () => {
    renderPanel({
      ok: true,
      data: {
        ok: false,
        candidateDigest: "c1",
        basePolicyVersion: "b1",
        tables: [
          {
            requested: { connection: "warehouse", schema: "fin", name: "fin_ledger" },
            tableKey: { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
            catalog: {
              status: "manifest_unavailable",
              catalogLoaded: false,
              stage: "resolve",
              reason: "manifest_unreadable"
            },
            error: {
              code: "ROW_POLICY_PREVIEW_FAILED",
              message: "row_policy_catalog_unavailable:resolve:manifest_unreadable",
              reason: "row_policy_catalog_unavailable:resolve:manifest_unreadable"
            }
          }
        ]
      }
    });

    fireEvent.change(screen.getByTestId("row-policy-panel-search"), { target: { value: "fin_ledger" } });
    await waitFor(() =>
      expect(screen.getByTestId("row-policy-preview-unavailable-warehouse/fin/fin_ledger")).toBeInTheDocument()
    );
    expect(screen.getByTestId("row-policy-preview-unavailable-warehouse/fin/fin_ledger")).toHaveTextContent(
      "清单不可用"
    );
    // Union must not claim 「行权限：全部行」 when the catalog failed.
    expect(screen.queryByTestId("row-policy-dnf-union-all")).not.toBeInTheDocument();
  });

  it("shows 全部行 only when the preview succeeded with an all-rows union", async () => {
    renderPanel({
      ok: true,
      data: {
        ok: true,
        candidateDigest: "c1",
        basePolicyVersion: "b1",
        tables: [
          {
            requested: { connection: "warehouse", schema: "fin", name: "fin_ledger" },
            tableKey: { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
            catalog: { status: "loaded", catalogLoaded: true, manifestPathDigest: "d1" },
            preview: {
              effectiveRowGrant: { kind: "all" },
              roleIds: ["analyst"],
              finalRowsByAgent: [],
              displayShape: "OR-of-AND"
            }
          }
        ]
      }
    });

    fireEvent.change(screen.getByTestId("row-policy-panel-search"), { target: { value: "fin_ledger" } });
    await waitFor(() => expect(screen.getByText("全部行")).toBeInTheDocument());
    expect(screen.queryByTestId("row-policy-preview-unavailable-warehouse/fin/fin_ledger")).not.toBeInTheDocument();
  });

  it("a wide grant does not batch or preview every table until one name is searched", async () => {
    const tables = Array.from({ length: 51 }, (_, index) => ({
      connection: "warehouse",
      schema: "fin",
      name: `t_${String(index).padStart(5, "0")}`
    }));
    const calls: Array<{ url: string; body: { tables?: unknown[]; requestedOnly?: boolean } }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as { tables?: unknown[]; requestedOnly?: boolean } : {};
      calls.push({ url, body });
      if (url === "/api/admin/roles/preview-row-policy") {
        const asked = (body.tables ?? []) as Array<{ connection: string; schema: string; name: string }>;
        return new Response(JSON.stringify({
          ok: true,
          data: {
            ok: true,
            candidateDigest: "c1",
            basePolicyVersion: "b1",
            tables: asked.map((table) => ({
              requested: table,
              catalog: { status: "loaded", catalogLoaded: true },
              preview: { effectiveRowGrant: { kind: "all" }, roleIds: ["analyst"], finalRowsByAgent: [], displayShape: "OR-of-AND" }
            }))
          }
        }));
      }
      if (url === "/api/admin/row-policy/templates/batch") {
        return new Response(JSON.stringify({ ok: true, data: { items: {}, missingCount: 0 } }));
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RoleRowPolicyPanel
          tables={tables}
          onChange={() => undefined}
          roleId="analyst"
          previewRole={{ permission_model_version: 2, allow: { tools: ["lucy_query"] } }}
          previewOperation="role.patch"
        />
      </QueryClientProvider>
    );

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls.filter((call) => call.url.includes("row-policy"))).toEqual([]);

    fireEvent.change(screen.getByTestId("row-policy-panel-search"), { target: { value: "t_00007" } });
    await waitFor(() => expect(calls.some((call) => call.url === "/api/admin/roles/preview-row-policy")).toBe(true));
    const preview = calls.find((call) => call.url === "/api/admin/roles/preview-row-policy");
    const batch = calls.find((call) => call.url === "/api/admin/row-policy/templates/batch");
    expect(preview?.body.requestedOnly).toBe(true);
    expect(preview?.body.tables).toEqual([{ connection: "warehouse", schema: "fin", name: "t_00007" }]);
    expect(batch?.body.tables).toEqual([{ connectionId: "warehouse", schema: "fin", sourceName: "t_00007" }]);
  });
});
