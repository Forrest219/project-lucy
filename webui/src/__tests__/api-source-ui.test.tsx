// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertNoForbiddenTerms } from "./forbidden-terms";
import { AuthProvider } from "../lib/auth";
import type { RoleDetail as Role, RoleApiGrant } from "../lib/types";
import { derivePermissionImpact, rolePermissionDraftHash } from "../lib/rolePermissionDraft";
import { RoleDetail, initializeDraft, serializeDraft } from "../pages/admin/RoleDetail";
import { ConnectionOverview } from "../pages/connections/ConnectionOverview";

const contract = {
  connection_id: "sales", source: "daily_net", target_id: "approved", method: "GET", path: "/daily",
  owner: "Sales", version: "v1", reviewer: "QA", read_only_evidence: "read only v1", timezone: "Asia/Shanghai",
  grain: "day", keys: ["day"], scope_field: "region",
  parameters: [
    { name: "region", in: "query", type: "string", source: "policy", required: true },
    { name: "from_date", in: "query", type: "date", source: "user", required: true },
    { name: "to_date", in: "query", type: "date", source: "user", required: true },
  ],
  fields: [
    { name: "region", label: "业务域", type: "string", internal: true },
    { name: "day", label: "业务日", type: "date" },
    { name: "net_amount", label: "净额", type: "decimal", unit: "元" },
    { name: "estimated", label: "暂估", type: "boolean" },
  ],
  semantic: { dimensions: ["day"], measures: ["net_amount"], estimated: "estimated", from: "from_date", to: "to_date", max_days: 31 },
  trial: { scope: "TEST", parameters: { from_date: "2026-12-01", to_date: "2026-12-02" }, proof_pointer: "/meta/proof", proof_value: "synthetic" },
  response: { rows: "/data", success: "/ok", success_value: true, scope: "/meta/scope", complete: "/meta/complete", data_as_of: "/meta/as_of", missing_dates: "/meta/missing" }
};
const binding = { asset_id: "asset1", grant_epoch: 2, contract_digest: "sha1" };
const asset = { asset_id: binding.asset_id, version: 7, previous: null, draft: contract,
  active: { ...binding, revision: "r2", contract, scopes: ["华东", "华西"] } };
const grant: RoleApiGrant = {
  ...binding, mode: "B", scopes: ["华东"], fields: ["day", "net_amount"], filter_fields: ["day"], sort_fields: [],
  parameter_domains: { from_date: {}, to_date: {} }
};
const role: Role = {
  id: "east", source: "yaml", version: "v1", usageCount: 0, users: [], description: "East", tools: [],
  connections: [], sourceNames: [], sourceCount: 0, invalid: false, warnings: [],
  role: { description: "East", allow: { api_sources: [grant] } }
};
const root = "/api/admin/api-sources";
const ok = (data: unknown) => new Response(JSON.stringify({ ok: true, data }));
const failed = (status: number) => new Response(JSON.stringify({ ok: false, error: { code: "CONFLICT", message: "raw private upstream response" } }), { status });

function openPage(path: string, override?: (url: string, body: any) => Response | Promise<Response> | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const requests: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, body });
    const custom = override?.(url, body);
    if (custom) return custom;
    if (url === "/api/auth/status") return ok({ mode: "required", me: { id: "owner1", role: "owner", enabled: true } });
    if (url === root) return ok({ enabled: true, assets: [asset], targets: ["approved"] });
    if (url === root + "/asset1") return ok(asset);
    if (url === root + "/asset1/validate") return ok({ ok: true, elapsed_ms: 32, expires_at: Date.now() + 60_000 });
    if (url === root + "/asset1/preview") return ok({ preview_id: "p1", expires_at: Date.now() + 60_000, affected_roles: ["east"], affected_subjects: ["robot1"] });
    if (url === root + "/asset1/commit") return ok({ asset_id: "asset1", operation_id: "op1", status: "pending" });
    if (url === root + "/operations/op1") return ok({ asset_id: "asset1", operation_id: "op1", status: "active", revision: "r3" });
    if (url === "/api/admin/roles/east") return ok(body?.dryRun ? { diff: "changed", version: "v1" } : role);
    if (url === "/api/admin/mcp-tools") return ok({ tools: [] });
    if (url === "/api/connections" || url === "/api/project") return ok({ connections: [] });
    if (url === "/api/sources") return ok({ sources: [] });
    return ok({});
  }));
  render(<QueryClientProvider client={client}><AuthProvider><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/admin/roles/:roleId" element={<RoleDetail />} />
      <Route path="/connections" element={<ConnectionOverview />} />
    </Routes>
  </MemoryRouter></AuthProvider></QueryClientProvider>);
  return requests;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("REQ-0207 role grants", () => {
  it("round trips the complete grant only on edit, never copy, and invalidates stale previews", () => {
    const { draft } = initializeDraft(role, "edit");
    expect(serializeDraft(draft).allow).toEqual({ api_sources: [grant], tableSelectors: [] });
    expect(serializeDraft(initializeDraft(role, "copy").draft).allow).not.toHaveProperty("api_sources");
    const revoked = { ...draft, apiSources: [] };
    expect(serializeDraft(revoked).allow.api_sources).toEqual([]);
    expect(derivePermissionImpact(draft, revoked).risk).toBe("contracted");
    for (const change of [{ scopes: ["华西"] }, { mode: "A" as const }, { parameter_domains: { from_date: { max_days: 1 } } }, { grant_epoch: 3 }]) {
      const next = { ...draft, apiSources: [{ ...grant, ...change }] };
      expect(rolePermissionDraftHash(draft)).not.toEqual(rolePermissionDraftHash(next));
      expect(derivePermissionImpact(draft, next).risk).not.toBe("unchanged");
    }
  });
});

const toolPath = "/admin/roles/east?tab=tools";
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const grantEditor = () => screen.findByRole("region", { name: "API 数据源授权" });

describe("REQ-0207 existing connection surfaces", () => {
  it("keeps the existing new-connection action, with explicit choice and discard protection", async () => {
    openPage("/connections", (url) => url === root ? ok({ enabled: true, assets: [], targets: ["approved"] }) : undefined);
    const panel = await screen.findByTestId("api-sources-panel");
    expect(panel).toHaveTextContent("尚未接入 API 数据源");
    fireEvent.click(screen.getByTestId("create-connection-btn"));
    const type = await screen.findByTestId("create-connection-type");
    expect(type).toHaveValue("database");
    fireEvent.change(type, { target: { value: "api" } });
    await click("返回数据库配置");
    fireEvent.change(await screen.findByTestId("create-connection-type"), { target: { value: "api" } });
    await click("手工配置");
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();
    const editor = screen.getByTestId("api-source-drawer");
    fireEvent.change(within(editor).getAllByRole("textbox")[0], { target: { value: "sales" } });
    fireEvent.keyDown(editor, { key: "Escape" });
    await click("放弃更改");
    await waitFor(() => expect(screen.queryByTestId("api-source-drawer")).toBeNull());
  });

  it("suppresses API-specific controls when disabled without blocking the database form", async () => {
    const requests = openPage("/connections", (url) => url === root ? ok({ enabled: false, assets: [], targets: [] }) : undefined);
    await waitFor(() => expect(requests.some((r) => r.url === root)).toBe(true));
    fireEvent.click(screen.getByTestId("create-connection-btn"));
    expect(await screen.findByTestId("create-connection-id")).toBeVisible();
    expect(screen.queryByTestId("create-connection-type")).toBeNull();
    expect(screen.queryByTestId("api-sources-panel")).toBeNull();
  });

  it("allows filtering, shows protected decision information, checks proof and distinguishes pending from active", async () => {
    const requests = openPage("/connections");
    const filter = await screen.findByRole("searchbox", { name: "搜索只读操作" });
    fireEvent.change(filter, { target: { value: "other" } });
    expect(screen.queryByText("daily_net")).toBeNull();
    await click("清空筛选");
    await click("查看操作");
    const drawer = await screen.findByTestId("api-source-drawer");
    expect(drawer).toHaveTextContent("API 数据源");
    expect(drawer).toHaveTextContent("只读操作");
    expect(drawer).toHaveTextContent("数据截止时间");
    expect(drawer).not.toHaveTextContent(/接口表|接口镜像|任意代理|只读 GET|已核验新鲜度/);
    expect(within(drawer).getByText("sales.daily_net").closest('[translate="no"]')).toHaveClass("notranslate");
    assertNoForbiddenTerms(drawer);
    expect(screen.queryByRole("button", { name: "预览发布影响" })).toBeNull();
    await click("隔离试查");
    await click("预览发布影响");
    await screen.findByText("robot1");
    expect(drawer).toHaveTextContent("east");
    expect(requests.filter((r) => r.url.endsWith("/commit"))).toHaveLength(0);
    await click("确认发布");
    await screen.findByText(/运行待确认，请/);
    expect(screen.queryByText("前往授权角色")).toBeNull();
    await click("查询进度");
    await screen.findByText(/运行已生效，待授权/);
    expect(screen.getByText("操作版本 r3")).toBeVisible();
    expect(screen.getByRole("link", { name: "前往授权角色" })).toHaveAttribute("href", "/admin/roles");
    expect(requests.filter((r) => r.url.startsWith(root) && r.body).map((r) => r.body)).toEqual([
      { mode: "trial", action: "publish", version: 7 }, { version: 7, action: "publish" },
      { preview_id: "p1", idempotency_key: "api-source-p1" }
    ]);
  });

  it("reopens a pending operation after reload and resumes the same commit only on explicit confirmation", async () => {
    const pending = { operation_id: "op1", asset_id: asset.asset_id, status: "pending", preview_id: "p1", action: "publish" };
    const requests = openPage("/connections", (url) => {
      if (url === root) return ok({ enabled: true, assets: [{ ...asset, pending_operation_id: "op1" }], targets: ["approved"] });
      if (url.endsWith("/operations/op1")) return ok(pending);
      if (url.endsWith("/commit")) return ok({ ...pending, status: "active", revision: "3" });
    });
    await click("查看进度");
    await click("查询进度");
    const resume = await screen.findByRole("button", { name: "继续原提交" });
    expect(screen.getByText("原变更 · 发布 sales.daily_net")).toBeVisible();
    expect(requests.filter((r) => r.body)).toHaveLength(0);
    fireEvent.click(resume);
    await screen.findByText(/运行已生效，待授权/);
    expect(requests.filter((r) => r.body)).toEqual([
      { url: root + "/asset1/commit", body: { preview_id: "p1", idempotency_key: "api-source-p1" } }
    ]);
  });

  it("keeps the original receipt on conflicts and never replays an operation already awaiting activation", async () => {
    const pending = { operation_id: "op1", asset_id: asset.asset_id, status: "pending", preview_id: "p1" };
    let reads = 0;
    const requests = openPage("/connections", (url) => {
      if (url === root) return ok({ enabled: true, assets: [{ ...asset, pending_operation_id: "op1" }], targets: ["approved"] });
      if (url.endsWith("/operations/op1")) return ok(++reads === 1 ? pending : { ...pending, revision: "3" });
      if (url.endsWith("/commit")) return failed(409);
    });
    await click("查看进度");
    await click("查询进度");
    await click("继续原提交");
    await screen.findByText(/原操作号/);
    expect(screen.getByText("op1")).toBeVisible();
    await click("查询进度");
    await screen.findByText("操作版本 3");
    expect(screen.queryByRole("button", { name: "继续原提交" })).toBeNull();
    expect(requests.filter((r) => r.body)).toHaveLength(1);
  });

  it("never resumes a different operation returned by a stale status read", async () => {
    const requests = openPage("/connections", (url) => {
      if (url === root) return ok({ enabled: true, assets: [{ ...asset, pending_operation_id: "op1" }], targets: ["approved"] });
      if (url.endsWith("/operations/op1")) return ok({
        operation_id: "op2", asset_id: asset.asset_id, status: "pending", preview_id: "p2", action: "delete"
      });
    });
    await click("查看进度");
    await click("查询进度");
    await screen.findByText(/操作回执不匹配/);
    expect(screen.queryByRole("button", { name: "继续原提交" })).toBeNull();
    expect(requests.filter((r) => r.body)).toHaveLength(0);
  });

  it("retains a draft on conflict and never renders an upstream error", async () => {
    openPage("/connections", (url) => url.endsWith("/draft") ? failed(409) : undefined);
    await click("查看操作");
    await click("编辑草稿");
    fireEvent.submit(document.getElementById("api-operation-form")!);
    await screen.findByText(/配置或试查证明已变化/);
    expect(document.body).not.toHaveTextContent("raw private upstream response");
    await click("刷新当前版本");
    expect(await screen.findByTestId("api-operation-summary")).toHaveTextContent("sales.daily_net");
  });
});

describe("REQ-0207 existing authorization surface", () => {
  it("hides cached API grant details from an operator and never echoes them into a write", async () => {
    const requests = openPage("/admin/roles/east", (url) => url === "/api/auth/status"
      ? ok({ mode: "required", me: { id: "operator1", role: "operator", enabled: true } })
      : undefined);
    const description = await screen.findByDisplayValue("East");
    expect(document.body).not.toHaveTextContent(/已配置的 API 数据源授权|管理只读操作授权|华东|sha1/);
    fireEvent.change(description, { target: { value: "edited" } });
    await click("保存权限配置");
    expect(requests.some((r) => r.url === root || r.body?.dryRun)).toBe(false);
    expect(screen.queryByTestId("role-permission-review-drawer")).toBeNull();
  });

  it("shows the saved grant on the owner overview", async () => {
    openPage("/admin/roles/east");
    await screen.findByText("已配置的 API 数据源授权");
    expect(screen.getByRole("button", { name: "管理只读操作授权" })).toBeEnabled();
    expect(document.body).toHaveTextContent("华东");
  });

  it.each([true, false])("checks semantic eligibility for non-date user inputs (required=%s)", async (required) => {
    const extended = { ...contract, parameters: [...contract.parameters,
      { name: "store", source: "user", type: "string", in: "query", required }] };
    openPage(toolPath, (url) => url === root
      ? ok({ enabled: true, assets: [{ ...asset, active: { ...asset.active, contract: extended } }], targets: ["approved"] })
      : undefined);
    const panel = await grantEditor();
    const semantic = await within(panel).findByRole("button", { name: "添加语义问数授权" });
    if (required) {
      expect(semantic).toBeDisabled();
      expect(panel).toHaveTextContent("必填参数 store");
    } else {
      expect(semantic).toBeEnabled();
      fireEvent.click(semantic);
      const editor = within(panel).getAllByRole("group", { name: "语义问数授权" }).at(-1)!;
      expect(within(editor).queryByRole("button", { name: "添加允许值" })).toBeNull();
    }
    await click("添加固定操作授权");
    const editor = within(panel).getByRole("group", { name: "固定操作授权" });
    expect(within(editor).getByRole("button", { name: "添加允许值" })).toBeEnabled();
  });

  it("preserves selections across search and sends exactly the previewed request with API-only permission", async () => {
    const requests = openPage(toolPath);
    const panel = await grantEditor();
    const west = await within(panel).findByRole("checkbox", { name: "华西" });
    expect(west).not.toBeChecked();
    fireEvent.click(west);
    fireEvent.change(within(panel).getByRole("spinbutton"), { target: { value: "7" } });
    fireEvent.change(within(panel).getByRole("searchbox"), { target: { value: "other" } });
    await click("清空筛选");
    expect(within(panel).getByRole("checkbox", { name: "华西" })).toBeChecked();
    await click("保存权限配置");
    const review = await screen.findByTestId("role-permission-review-drawer");
    expect(review).toHaveTextContent("新增 1 项，移除 1 项");
    expect(review).toHaveTextContent("华东、华西");
    expect(review).toHaveTextContent("data_query_run");
    expect(review).toHaveTextContent("max_days");
    expect(requests.find((r) => r.body?.dryRun)?.body.patch.allow).toEqual({
      tableSelectors: [],
      api_sources: [{ ...grant, scopes: ["华东", "华西"], parameter_domains: { from_date: { max_days: 7 }, to_date: { max_days: 7 } } }]
    });
  });

  it("requires an explicit scope and excludes internal fields and trial access", async () => {
    const requests = openPage(toolPath);
    const panel = await grantEditor();
    await click("添加固定操作授权");
    const added = within(panel).getByRole("group", { name: "固定操作授权" });
    expect(added).toHaveTextContent("至少选择一个业务范围");
    expect(added).not.toHaveTextContent("TEST");
    expect(added).not.toHaveTextContent("业务域");
    expect(within(added).getByRole("checkbox", { name: "华西" })).not.toBeChecked();
    await click("保存权限配置");
    expect(requests.some((r) => r.body?.dryRun)).toBe(false);
  });

  it("explicitly revokes the last API grant and allows database permissions to be edited independently", async () => {
    const requests = openPage(toolPath);
    await click("移除这项授权");
    await click("保存权限配置");
    await screen.findByTestId("role-permission-review-drawer");
    expect(requests.find((r) => r.body?.dryRun)?.body.patch.allow).toEqual({ tableSelectors: [], api_sources: [] });
  });
});

describe("REQ-0207 proof and change control", () => {
  it("round trips the daily template in approved order and never sends a second request during a save", async () => {
    let resolveSave!: (result: Response) => void;
    const waiting = new Promise<Response>((resolve) => { resolveSave = resolve; });
    const requests = openPage("/connections", (url) => url.endsWith("/drafts") ? waiting : undefined);
    await click("新建 API 数据源");
    await click("按日语义问数");
    const drawer = screen.getByTestId("api-source-drawer");
    for (const [name, value] of Object.entries({
      "连接 ID": "sales", "只读操作": "daily_net", "固定路径": "/sales/daily", "接口版本": "v1",
      "负责人": "Sales", "复核人": "QA", "只读依据": "read only v1", "测试分区": "TEST", "证明期望值": "proof",
      "合成样本 · from_date": "2026-12-01", "合成样本 · to_date": "2026-12-03"
    })) fireEvent.change(within(drawer).getByLabelText(name), { target: { value } });
    fireEvent.change(within(drawer).getByRole("combobox", { name: "批准目标" }), { target: { value: "approved" } });
    await click("保存草稿");
    expect(within(drawer).getByRole("button", { name: /保存草稿/ })).toBeDisabled();
    fireEvent.submit(document.getElementById("api-operation-form")!);
    const saved = requests.filter((r) => r.url.endsWith("/drafts"));
    expect(saved).toHaveLength(1);
    expect(saved[0].body.contract.parameters.map((item: { name: string }) => item.name)).toEqual(["from_date", "to_date", "region"]);
    expect(saved[0].body.contract.fields.at(-1)).toEqual({ name: "region", internal: true, type: "string", label: "业务区域" });
    resolveSave(ok(asset));
    await screen.findByTestId("api-operation-summary");
  });

  it("requires a separate destructive confirmation and cannot commit after cancel", async () => {
    const requests = openPage("/connections");
    await click("查看操作");
    fireEvent.change(await screen.findByRole("combobox", { name: "变更方式" }), { target: { value: "disable" } });
    await click("预览停用影响");
    await click("停用");
    const dialog = await screen.findByTestId("confirm-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(requests.some((r) => r.url.endsWith("/commit"))).toBe(false);
    expect(requests.some((r) => r.url.endsWith("/validate"))).toBe(false);
  });

  it("refuses to submit a preview when the user changed the allowed scope during calculation", async () => {
    let resolveDry!: (result: Response) => void;
    const waiting = new Promise<Response>((resolve) => { resolveDry = resolve; });
    const requests = openPage(toolPath, (_url, body) => body?.dryRun ? waiting : undefined);
    const panel = await grantEditor();
    const west = await within(panel).findByRole("checkbox", { name: "华西" });
    fireEvent.click(west);
    await click("保存权限配置");
    await waitFor(() => expect(requests.some((r) => r.body?.dryRun)).toBe(true));
    fireEvent.click(west);
    resolveDry(ok({ diff: "changed", version: "v1" }));
    expect(await screen.findByTestId("role-review-confirm")).toBeDisabled();
    expect(screen.getByTestId("role-permission-review-drawer")).toHaveTextContent("配置已更新");
  });
});

describe("REQ-0207 runtime confirmation", () => {
  it("waits for the same operation and policy revision before showing the callable scope", async () => {
    const operationId = "3d6fd885-0b9e-4e1b-888f-28c27e7aa1c0";
    const next = { ...grant, scopes: ["华东", "华西"] };
    let saved = false;
    let reads = 0;
    const requests = openPage(toolPath, (url, body) => {
      if (url === "/api/admin/roles/east" && body?.dryRun === false) {
        saved = true;
        return ok({ status: "committed", persisted: true, runtimeAck: false, policyRev: 7, operationId });
      }
      if (url === "/api/admin/roles/east" && saved && !body) {
        return ok({ ...role, version: "v2", role: { ...role.role, allow: { api_sources: [next] } } });
      }
      if (url === "/api/admin/access-write-status/" + operationId) {
        reads++;
        return ok({ outcome: "committed", persisted: true, runtimeAck: true, policyRev: reads === 1 ? 6 : 7, operationId });
      }
    });
    const panel = await grantEditor();
    fireEvent.click(await within(panel).findByRole("checkbox", { name: "华西" }));
    await click("保存权限配置");
    fireEvent.click(await screen.findByTestId("role-review-confirm"));
    const pending = await screen.findByTestId("access-write-recovery-panel");
    expect(pending).toHaveTextContent(operationId);
    expect(pending).toHaveTextContent("配置已保存");
    expect(screen.queryByTestId("api-grant-receipt")).toBeNull();
    await waitFor(() => expect(reads).toBe(1), { timeout: 1800 });
    expect(screen.queryByTestId("api-grant-receipt")).toBeNull();
    expect(await screen.findByTestId("api-grant-receipt", {}, { timeout: 2000 })).toHaveTextContent("华东、华西");
    expect(requests.filter((r) => r.body?.dryRun === false)).toHaveLength(1);
  }, 8000);
});
