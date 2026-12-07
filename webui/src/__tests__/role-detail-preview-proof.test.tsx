// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { RoleDetail } from "../pages/admin/RoleDetail";
import type { RoleDetail as RoleDetailType } from "../lib/types";
import type { RowPolicyPreviewConfirmation } from "../lib/rowPolicyPreview";

/**
 * REQ-0172 (B-1 / W2c) — the RoleDetail save flows ask the final-row preview
 * to sign a proof for the ACTUAL write operation, keep the confirmation (with
 * `previewProof`) unchanged through dryRun / review / save, and still accept
 * a legacy proof-less confirmation.
 *
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 * 「凭据线格式和生命周期（B-1）」.
 */
vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn()
  }
}));

const PROOF = "7vBkQ0mZ7GvQYQzK0m3t3Q0RZQwQYRZmQ0mZkQvQ0aE";

const CONFIRMATION_WITH_PROOF: RowPolicyPreviewConfirmation = {
  vocabularyVersion: "v0.25-row-policy-confirmation-1",
  candidateDigest: "candidate-1",
  baseAccessVersion: "access-1",
  basePolicyVersion: "policy-1",
  compileInputsDigest: "inputs-1",
  impactDigest: "impact-1",
  affectedTables: [{ connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders" }],
  affectedAgentIds: ["zhangsan"],
  previewProof: PROOF
};

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/roles/:roleId" element={<RoleDetail />} />
          <Route path="/admin/roles" element={<div>roles</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function makeScopedRole(): RoleDetailType {
  return {
    id: "analyst",
    version: "v-detail",
    description: "Analyst role",
    source: "yaml",
    tools: ["lucy_query"],
    connections: ["mysql-aliyun"],
    sourceNames: ["superstore_orders"],
    sourceCount: 1,
    invalid: false,
    warnings: [],
    usageCount: 0,
    users: [],
    role: {
      description: "Analyst role",
      allow: {
        connections: ["mysql-aliyun"],
        tools: ["lucy_query"],
        tableSelectors: [
          {
            connection: "mysql-aliyun",
            schema: "dataforai",
            names: ["superstore_orders"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
          }
        ]
      }
    },
    effectivePermissions: {
      roleIds: ["analyst"],
      snapshotHash: "abc",
      sourceMapVersion: "v1",
      tools: ["lucy_query"],
      connections: ["mysql-aliyun"],
      sources: [
        {
          connectionId: "mysql-aliyun",
          schema: "dataforai",
          sourceName: "superstore_orders",
          table: "dataforai.superstore_orders"
        }
      ],
      legacyDirectAllow: false,
      capabilities: []
    }
  } as unknown as RoleDetailType;
}

type Captured = {
  previewBodies: any[];
  writeBodies: Array<{ url: string; body: any }>;
};

function previewBody(confirmation: RowPolicyPreviewConfirmation = CONFIRMATION_WITH_PROOF) {
  return {
    ok: true,
    data: {
      ok: true,
      candidateDigest: "candidate-1",
      basePolicyVersion: "policy-1",
      confirmation,
      tables: [
        {
          requested: { connection: "mysql-aliyun", schema: "dataforai", name: "superstore_orders" },
          tableKey: { connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders" },
          catalog: { status: "loaded", catalogLoaded: true },
          preview: {
            effectiveRowGrant: { kind: "scoped", orArms: [[{ field: "region", op: "eq", value: "East" }]] },
            roleIds: ["analyst"],
            finalRowsByAgent: [],
            displayShape: "OR-of-AND"
          }
        }
      ]
    }
  };
}

function installFetch(
  role: RoleDetailType | null,
  writeUrl: string,
  writeMethod: string,
  /** Optional override for the n-th (1-based) preview POST. */
  previewOverride?: (call: number) => Response | Promise<Response> | undefined,
  /** Optional override for the n-th (1-based) real (non-dryRun) write. */
  writeOverride?: (call: number) => Response | undefined
): Captured {
  let realWrites = 0;
  const captured: Captured = { previewBodies: [], writeBodies: [] };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (role && url === `/api/admin/roles/${role.id}` && (!init?.method || init.method === "GET")) {
      return new Response(JSON.stringify({ ok: true, data: role }));
    }
    if (url === "/api/connections") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            connections: [
              { id: "mysql-aliyun", schemas: ["dataforai"], enabledTables: ["dataforai.superstore_orders"] }
            ]
          }
        })
      );
    }
    if (url === "/api/connections/mysql-aliyun/tables") {
      return new Response(JSON.stringify({ ok: true, data: { tables: ["dataforai.superstore_orders"] } }));
    }
    if (url === "/api/admin/mcp-tools") {
      return new Response(
        JSON.stringify({ ok: true, data: { tools: [{ name: "lucy_query", globalDenied: false }] } })
      );
    }
    if (url === "/api/admin/roles/preview-row-policy") {
      captured.previewBodies.push(JSON.parse(String(init?.body)));
      return previewOverride?.(captured.previewBodies.length) ?? new Response(JSON.stringify(previewBody()));
    }
    if (url === writeUrl && init?.method === writeMethod) {
      const body = JSON.parse(String(init.body));
      captured.writeBodies.push({ url, body });
      if (body.dryRun === true) {
        return new Response(
          JSON.stringify({ ok: true, data: { diff: "+ change", proposedYaml: "yaml", version: "v-preview" } })
        );
      }
      realWrites += 1;
      const overridden = writeOverride?.(realWrites);
      if (overridden) return overridden;
      return new Response(
        JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true, policyVersion: "pv-1" } })
      );
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), {
      status: 404
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return captured;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(toast.message).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});

describe("RoleDetail — preview proof roundtrip (REQ-0172 B-1)", () => {
  it("edit: requests the preview for role.patch and echoes the proofed confirmation into the save", async () => {
    const captured = installFetch(makeScopedRole(), "/api/admin/roles/analyst", "PATCH");
    renderAt("/admin/roles/analyst");

    // Dirty the draft, run the dry-run review, then confirm.
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    await waitFor(() => expect(captured.previewBodies.length).toBeGreaterThan(0));
    fireEvent.click(await screen.findByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));

    await waitFor(() => expect(captured.writeBodies.some((entry) => entry.body.dryRun === false)).toBe(true));
    // The preview was asked to sign for the actual write operation.
    expect(captured.previewBodies.every((body) => body.operation === "role.patch")).toBe(true);
    expect(captured.previewBodies.every((body) => body.copySourceRoleId === undefined)).toBe(true);
    // The confirmation — including the proof string — rides unchanged.
    const save = captured.writeBodies.find((entry) => entry.body.dryRun === false);
    expect(save?.body.rowPolicyConfirmation).toEqual(CONFIRMATION_WITH_PROOF);
    // The dry-run review request itself carries no confirmation.
    expect(
      captured.writeBodies
        .filter((entry) => entry.body.dryRun === true)
        .every((entry) => entry.body.rowPolicyConfirmation === undefined)
    ).toBe(true);
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
  });

  it("edit: a transient 504 on the confirmation preview does not trap an unchanged draft — save retries it once and commits", async () => {
    const gateway504 = () => new Response("<html>504</html>", { status: 504, headers: { "content-type": "text/html" } });
    // Calls 1 (dirty draft) and 2 (opening the review) fail; call 3 — the one
    // confirmReview() makes itself — succeeds.
    const captured = installFetch(makeScopedRole(), "/api/admin/roles/analyst", "PATCH", (call) =>
      call <= 2 ? gateway504() : undefined
    );
    renderAt("/admin/roles/analyst");

    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    await waitFor(() => expect(captured.previewBodies.length).toBe(1));
    // No automatic re-send after the 504.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(captured.previewBodies.length).toBe(1);

    fireEvent.click(await screen.findByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    await waitFor(() => expect(captured.previewBodies.length).toBe(2));
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));

    await waitFor(() => expect(captured.writeBodies.some((entry) => entry.body.dryRun === false)).toBe(true));
    expect(captured.previewBodies.length).toBe(3);
    const save = captured.writeBodies.find((entry) => entry.body.dryRun === false);
    expect(save?.body.rowPolicyConfirmation).toEqual(CONFIRMATION_WITH_PROOF);
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
  });

  describe("confirmReview waiting on the retried confirmation preview", () => {
    const gateway504 = () => new Response("<html>504</html>", { status: 504, headers: { "content-type": "text/html" } });

    /** Calls 1–2 fail (draft change, opening the review); call 3 (confirmReview's own) is held until released. */
    async function openReviewWithHeldPreview() {
      let release!: () => void;
      const held = new Promise<Response>((resolve) => {
        release = () => resolve(new Response(JSON.stringify(previewBody())));
      });
      const captured = installFetch(makeScopedRole(), "/api/admin/roles/analyst", "PATCH", (call) =>
        call <= 2 ? gateway504() : call === 3 ? held : undefined
      );
      renderAt("/admin/roles/analyst");
      fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
      await waitFor(() => expect(captured.previewBodies.length).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 300)); // let the 504 settle into the error state
      fireEvent.click(await screen.findByRole("button", { name: "保存权限配置" }));
      const drawer = await screen.findByTestId("role-permission-review-drawer");
      await waitFor(() => expect(captured.previewBodies.length).toBe(2));
      await new Promise((resolve) => setTimeout(resolve, 300));
      fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
      await waitFor(() => expect(captured.previewBodies.length).toBe(3));
      return { captured, drawer, release };
    }
    const realWrites = (captured: Captured) => captured.writeBodies.filter((entry) => entry.body.dryRun === false);

    it("repeated 「确认保存」 clicks while waiting commit exactly once", async () => {
      const { captured, drawer, release } = await openReviewWithHeldPreview();
      const confirm = within(drawer).getByTestId("role-review-confirm");
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      release();
      await waitFor(() => expect(realWrites(captured).length).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(realWrites(captured).length).toBe(1);
      expect(captured.previewBodies.length).toBe(3);
    });

    it("a draft change while waiting closes the review and writes nothing", async () => {
      const { captured, release } = await openReviewWithHeldPreview();
      // 「放弃修改」 sits behind the modal; clicking it stands in for any draft change while waiting.
      fireEvent.click(screen.getByRole("button", { name: "放弃修改", hidden: true }));
      release();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(realWrites(captured).length).toBe(0);
      expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
    });
  });

  it("edit: a 409 ROW_POLICY_PREVIEW_REQUIRED does not loop on the stale proof — the unchanged draft re-saves with a fresh one", async () => {
    const freshProof = (call: number) => ({ ...CONFIRMATION_WITH_PROOF, previewProof: `proof-${call}` });
    const captured = installFetch(
      makeScopedRole(),
      "/api/admin/roles/analyst",
      "PATCH",
      (call) => new Response(JSON.stringify(previewBody(freshProof(call)))),
      (call) =>
        call === 1
          ? new Response(
              JSON.stringify({ ok: false, error: { code: "ROW_POLICY_PREVIEW_REQUIRED", message: "预览凭据已过期，请重新预览。" } }),
              { status: 409 }
            )
          : undefined
    );
    renderAt("/admin/roles/analyst");

    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    await waitFor(() => expect(captured.previewBodies.length).toBe(1));
    fireEvent.click(await screen.findByRole("button", { name: "保存权限配置" }));
    let drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(captured.writeBodies.filter((entry) => entry.body.dryRun === false).length).toBe(1));
    expect(captured.writeBodies.find((entry) => entry.body.dryRun === false)?.body.rowPolicyConfirmation.previewProof).toBe("proof-1");

    // The stale confirmation was dropped and re-fetched; the draft is untouched.
    await waitFor(() => expect(captured.previewBodies.length).toBe(2));
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "保存权限配置", hidden: true }));
    drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(captured.writeBodies.filter((entry) => entry.body.dryRun === false).length).toBe(2));
    const second = captured.writeBodies.filter((entry) => entry.body.dryRun === false)[1];
    expect(second?.body.rowPolicyConfirmation.previewProof).toBe("proof-2");
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
  });

  it("edit: a pristine draft on overview/tools issues no proactive proof; the first modification starts it", async () => {
    const captured = installFetch(makeScopedRole(), "/api/admin/roles/analyst", "PATCH");
    renderAt("/admin/roles/analyst");

    // Default overview tab: wait until the server detail has hydrated the draft
    // (the empty placeholder draft would trivially skip the query), give the
    // query layer a beat, then prove no preview POST left the page.
    await waitFor(() => expect(screen.getByLabelText("说明")).toHaveValue("Analyst role"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(captured.previewBodies).toEqual([]);

    // The tools tab shows no preview details either — still no proof while pristine.
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await screen.findByTestId("role-tools-field");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(captured.previewBodies).toEqual([]);

    // Back on overview, the first modification dirties the draft and starts
    // the legitimate proof.
    fireEvent.click(screen.getByRole("tab", { name: "概览" }));
    fireEvent.change(screen.getByLabelText("说明"), { target: { value: "Changed" } });
    await waitFor(() => expect(captured.previewBodies.length).toBeGreaterThan(0));
    expect(captured.previewBodies.every((body) => body.operation === "role.patch")).toBe(true);
    expect(captured.previewBodies.every((body) => body.confirmationOnly === true)).toBe(true);
  });

  it("copy: binds the preview to role.copy with the source role id and echoes the proofed confirmation", async () => {
    const captured = installFetch(makeScopedRole(), "/api/admin/roles/analyst/copy", "POST");
    renderAt("/admin/roles/analyst?mode=copy");

    fireEvent.change(await screen.findByPlaceholderText("例：poc_data_engineer"), { target: { value: "east_copy" } });
    await waitFor(() => expect(captured.previewBodies.length).toBeGreaterThan(0));
    fireEvent.click(await screen.findByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));

    await waitFor(() => expect(captured.writeBodies.some((entry) => entry.body.dryRun === false)).toBe(true));
    expect(captured.previewBodies.every((body) => body.operation === "role.copy")).toBe(true);
    expect(captured.previewBodies.every((body) => body.copySourceRoleId === "analyst")).toBe(true);
    expect(captured.previewBodies.every((body) => body.roleId === "east_copy")).toBe(true);
    const save = captured.writeBodies.find((entry) => entry.body.dryRun === false);
    expect(save?.body.rowPolicyConfirmation).toEqual(CONFIRMATION_WITH_PROOF);
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
  });

  it("delete: previews with removeRole + role.delete and echoes the proofed confirmation", async () => {
    const captured = installFetch(makeScopedRole(), "/api/admin/roles/analyst", "DELETE");
    renderAt("/admin/roles/analyst?action=delete");

    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认删除" }));

    await waitFor(() => expect(captured.writeBodies.some((entry) => entry.body.dryRun === false)).toBe(true));
    const removePreviews = captured.previewBodies.filter((body) => body.removeRole === true);
    expect(removePreviews.length).toBeGreaterThan(0);
    expect(removePreviews.every((body) => body.operation === "role.delete")).toBe(true);
    const save = captured.writeBodies.find((entry) => entry.body.dryRun === false);
    expect(save?.body.rowPolicyConfirmation).toEqual(CONFIRMATION_WITH_PROOF);
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
  });

  it("legacy: a proof-less confirmation keeps saving unchanged", async () => {
    const legacyConfirmation = (({ previewProof: _ignored, ...rest }) => rest)(CONFIRMATION_WITH_PROOF);
    const captured: Captured = { previewBodies: [], writeBodies: [] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/admin/roles/analyst" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ ok: true, data: makeScopedRole() }));
      }
      if (url === "/api/connections") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              connections: [
                { id: "mysql-aliyun", schemas: ["dataforai"], enabledTables: ["dataforai.superstore_orders"] }
              ]
            }
          })
        );
      }
      if (url === "/api/connections/mysql-aliyun/tables") {
        return new Response(JSON.stringify({ ok: true, data: { tables: ["dataforai.superstore_orders"] } }));
      }
      if (url === "/api/admin/mcp-tools") {
        return new Response(
          JSON.stringify({ ok: true, data: { tools: [{ name: "lucy_query", globalDenied: false }] } })
        );
      }
      if (url === "/api/admin/roles/preview-row-policy") {
        captured.previewBodies.push(JSON.parse(String(init?.body)));
        const response = previewBody();
        response.data.confirmation = legacyConfirmation;
        return new Response(JSON.stringify(response));
      }
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        captured.writeBodies.push({ url, body });
        if (body.dryRun === true) {
          return new Response(
            JSON.stringify({ ok: true, data: { diff: "+ change", proposedYaml: "yaml", version: "v-preview" } })
          );
        }
        return new Response(
          JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true, policyVersion: "pv-1" } })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), {
        status: 404
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    fireEvent.click(await screen.findByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));

    await waitFor(() => expect(captured.writeBodies.some((entry) => entry.body.dryRun === false)).toBe(true));
    const save = captured.writeBodies.find((entry) => entry.body.dryRun === false);
    expect(save?.body.rowPolicyConfirmation).toEqual(legacyConfirmation);
    expect(save?.body.rowPolicyConfirmation).not.toHaveProperty("previewProof");
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled());
  });
});
