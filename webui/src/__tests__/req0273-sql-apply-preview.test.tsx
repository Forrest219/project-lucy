// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoleRowPolicyPanel } from "../components/RoleRowPolicyPanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDraftPanel(onChange = vi.fn()) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/sources/warehouse/fin/fin_ledger") {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          model: { columns: [{ name: "region" }, { name: "channel_name" }] },
          rawYaml: "",
          completion: { status: "complete" }
        }
      }));
    }
    if (url === "/api/admin/row-policy/templates/batch") {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          items: {
            "warehouse/fin/fin_ledger": {
              status: "ok",
              summary: {
                snapshot: { identity: { configVersion: "c", policyVersion: "p", sourceMapVersion: "s", capabilityDigest: "d" }, state: "ok", problem: null, failures: [] },
                state: "ok",
                templates: [],
                issues: []
              }
            }
          },
          missingCount: 0
        }
      }));
    }
    if (url === "/api/admin/roles/preview-row-policy") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { roleId?: string; role?: { allow?: { tableSelectors?: Array<{ row_policy?: { sql_condition?: string } }> } } };
      const sql = body.role?.allow?.tableSelectors?.[0]?.row_policy?.sql_condition ?? "";
      if (sql === "nonsense_field = 'x'") {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            ok: false,
            candidateDigest: "c",
            basePolicyVersion: "p",
            tables: [{
              requested: { connection: "warehouse", schema: "fin", name: "fin_ledger" },
              catalog: { status: "loaded", catalogLoaded: true },
              error: {
                code: "INVALID_ROLE",
                message: "row_policy_field_unresolved",
                reason: "row_policy_field_unresolved"
              }
            }]
          }
        }));
      }
      if (sql === "channel_name =") {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            ok: false,
            candidateDigest: "c",
            basePolicyVersion: "p",
            tables: [{
              requested: { connection: "warehouse", schema: "fin", name: "fin_ledger" },
              catalog: { status: "loaded", catalogLoaded: true },
              error: {
                code: "INVALID_ROLE",
                message: "table selector scoped requires valid row_policy (row_policy_sql_syntax_error; position 15)",
                reason: "row_policy_sql_syntax_error"
              }
            }]
          }
        }));
      }
      return new Response(JSON.stringify({
        ok: true,
        data: {
          ok: true,
          candidateDigest: "c",
          basePolicyVersion: "p",
          tables: [{
            requested: { connection: "warehouse", schema: "fin", name: "fin_ledger" },
            catalog: { status: "loaded", catalogLoaded: true },
            preview: { effectiveRowGrant: { kind: "scoped", orArms: [[{ field: "region", op: "eq", value: "CN" }]] } }
          }]
        }
      }));
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RoleRowPolicyPanel
        tables={[{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]}
        onChange={onChange}
        previewRole={{ permission_model_version: 2, allow: { tools: ["lucy_query"] } }}
      />
    </QueryClientProvider>
  );
  return { fetchMock, onChange };
}

describe("REQ-0273 E4 — SQL apply keeps the drawer and shows the stable reject", () => {
  it("rejects invalid SQL on a new role without an id and keeps the draft", async () => {
    const { onChange, fetchMock } = renderDraftPanel();
    fireEvent.click(screen.getByRole("button", { name: "编辑 fin_ledger 行级策略" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "SQL 条件" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "SQL 条件" }));
    const area = await screen.findByLabelText("fin_ledger SQL 条件");
    fireEvent.change(area, { target: { value: "channel_name =" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "应用" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("row_policy_sql_syntax_error"));
    expect(screen.getByRole("alert")).toHaveTextContent("position 15");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(area).toHaveValue("channel_name =");
    expect(onChange).not.toHaveBeenCalled();
    const previewCalls = fetchMock.mock.calls.filter((call) => String(call[0]) === "/api/admin/roles/preview-row-policy");
    expect(previewCalls.length).toBeGreaterThan(0);
    expect(JSON.parse(String(previewCalls.at(-1)?.[1]?.body ?? "{}")).roleId).toBe("__draft__");
  });

  it("keeps an unknown handwritten field and asks the operator to check the field", async () => {
    const { onChange } = renderDraftPanel();
    fireEvent.click(screen.getByRole("button", { name: "编辑 fin_ledger 行级策略" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "SQL 条件" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "SQL 条件" }));
    const area = await screen.findByLabelText("fin_ledger SQL 条件");
    fireEvent.change(area, { target: { value: "nonsense_field = 'x'" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "应用" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("请核对字段"));
    expect(screen.getByRole("alert")).toHaveTextContent("row_policy_field_unresolved");
    expect(area).toHaveValue("nonsense_field = 'x'");
    expect(onChange).not.toHaveBeenCalled();
  });
});
