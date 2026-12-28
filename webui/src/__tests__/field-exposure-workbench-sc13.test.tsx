/**
 * P0-A SC-13 — Table Semantic Workbench field-exposure component coverage.
 *
 * Spec 出口: WebUI 组件测试 + Proxy 对照（后端见 field-exposure-sc12-sc13.test.ts）。
 * Full browser E2E is out of Spec 出口 scope for this SC.
 *
 * Covers: full inventory fields remain visible; exposure can be toggled into a
 * draft payload; product table editor and draft-only save under REQ-0199.
 */
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { physicalTableScope } from "../pages/semantic/useFieldPruning";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TableEditor } from "../pages/TableEditor";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn()
}));

vi.mock("sonner", () => ({
  toast: toastMock
}));

type Column = {
  name: string;
  type: string;
  pk?: boolean;
  nullable?: boolean;
  descriptions: { db?: string; ai?: string; human?: string };
};

function buildSourceDetailWithSecret() {
  const columns: Column[] = [
    {
      name: "order_key",
      type: "string",
      pk: true,
      nullable: false,
      descriptions: { db: "订单行 ID", ai: "Business key" }
    },
    {
      name: "secret",
      type: "string",
      nullable: true,
      descriptions: { db: "内部机密列", ai: "Must stay in inventory when unexposed" }
    },
    {
      name: "order_date",
      type: "time",
      nullable: true,
      descriptions: { ai: "Order date" }
    }
  ];
  return {
    model: {
      conn: "mysql-aliyun",
      schema: "dataforai",
      table: "superstore_orders",
      filePath: "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
      qualifiedName: "dataforai.superstore_orders",
      descriptions: { human: "Orders", ai: "AI table" },
      grain: ["order_key"],
      columns,
      measures: [],
      segments: [],
      joins: [],
      unknownKeys: []
    },
    rawYaml: "table: dataforai.superstore_orders\n",
    completion: "partial"
  };
}

const scope = "/api/sources/mysql-aliyun/dbo/physical_orders/";
const reference = { column: "order_key", kind: "join", name: "customer", filePath: "orders.yaml", location: "joins[0]" };
const snapshot = {
  connectionId: "mysql-aliyun", schema: "dbo", sourceName: "physical_orders", revision: "one",
  inventoryColumns: ["order_key", "secret", "order_date"].map(name => ({ name, type: "string", referenced: name === "order_key" })),
  references: [reference], draftExcluded: [] as string[], activeExcluded: [] as string[], hasDraft: false
};
const success = (data: unknown) => new Response(JSON.stringify({ ok: true, data }));
const failure = (code: string, status: number, detail?: unknown) =>
  new Response(JSON.stringify({ ok: false, error: { code, message: "private diagnostic", detail } }), { status });

function stubEditorFetch(handler?: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  const detail = buildSourceDetailWithSecret();
  detail.model.qualifiedName = "analytics.dbo.physical_orders";
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(scope)) return handler ? handler(url.slice(scope.length), init) : success(snapshot);
    if (url === "/api/sources") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            tables: [
              {
                conn: "mysql-aliyun",
                schema: "dataforai",
                table: "superstore_orders",
                filePath: "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
                columnCount: 3,
                columnNames: ["order_key", "secret", "order_date"],
                hasTableDesc: true,
                hasGrain: true,
                measureCount: 0,
                joinCount: 0,
                wikiRefCount: 0,
                completion: "partial",
                mtime: "2026-06-15T00:00:00.000Z"
              }
            ]
          }
        })
      );
    }
    if (
      url === "/api/sources/mysql-aliyun/dataforai/superstore_orders" &&
      (!init?.method || init.method === "GET")
    ) {
      return new Response(JSON.stringify({ ok: true, data: detail }));
    }
    if (url === "/api/joins/candidates") {
      return new Response(JSON.stringify({ ok: true, data: { version: 1, candidates: [] } }));
    }
    if (
      url === "/api/sources/mysql-aliyun/dataforai/superstore_orders" &&
      init?.method === "PUT"
    ) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            diff: "",
            proposedYaml: "",
            files: [],
            written: true,
            validation: { ok: true, exitCode: 0, stdout: "", stderr: "" },
            changedFiles: []
          }
        })
      );
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404 });
  });
}

function renderEditor() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/catalog/mysql-aliyun/dataforai/superstore_orders"]}>
        <Routes>
          <Route path="/catalog/:conn/:schema/:table" element={<TableEditor />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("SC-13 workbench field exposure (component)", () => {
  it("SC-13: workbench field list shows full inventory including columns that may be unexposed", async () => {
    vi.stubGlobal("fetch", stubEditorFetch());
    renderEditor();

    await screen.findByTestId("semantic-content");
    fireEvent.click(screen.getByRole("tab", { name: /^字段/ }));
    const table = await screen.findByTestId("field-editor-table");

    expect(within(table).getByText("order_key")).toBeInTheDocument();
    expect(within(table).getByText("secret")).toBeInTheDocument();
    expect(within(table).getByText("order_date")).toBeInTheDocument();
    expect(screen.getByText(/字段列表保留全量库存/)).toBeInTheDocument();
    // Agent is wrapped in translate=no / notranslate (terminology gate); match via textContent.
    expect(
      screen.getByText((_, el) => {
        const text = el?.textContent ?? "";
        return (
          el?.tagName === "P" &&
          text.includes("字段暴露开关随待发布进入发布激活后才对") &&
          text.includes("Agent") &&
          text.includes("数据面生效")
        );
      })
    ).toBeInTheDocument();
    expect(screen.getByText(/业务暴露裁剪 ≠ 列级安全/)).toBeInTheDocument();
  });

  async function open() {
    renderEditor();
    fireEvent.click(await screen.findByRole("tab", { name: /^字段/ }));
  }
  const button = (name: string) => screen.getByRole("button", { name });

  it("SC-13 / E1 E5 E6 E8 saves the actual field switches against the physical revision only", async () => {
    const put = vi.fn((body: string) => success({ dryRun: false, activated: false,
      results: [{ ...snapshot, revision: "two", hasDraft: true, draftExcluded: JSON.parse(body).excludedColumns }] }));
    vi.stubGlobal("fetch", stubEditorFetch((_, init) =>
      init?.method === "PUT" ? put(String(init.body)) : success(snapshot)));
    await open();
    const toggle = await screen.findByTestId("adpp-toggle-secret");
    expect(toggle).toBeChecked();
    expect(document.querySelectorAll("button.pl-btn--primary")).toHaveLength(1);
    expect(button("保存草稿")).toHaveClass("pl-btn--primary");
    fireEvent.change(screen.getByLabelText("暴露状态"), { target: { value: "hidden" } });
    fireEvent.click(within(screen.getByTestId("adpp-zero")).getByText("清除筛选"));
    fireEvent.click(screen.getByTestId("adpp-toggle-secret"));
    expect(screen.getByText("secret")).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: /^基础语义/ }));
    fireEvent.click(screen.getByRole("tab", { name: /^字段/ }));
    expect(screen.getByTestId("adpp-toggle-secret")).not.toBeChecked();
    fireEvent.click(button("保存草稿"));
    expect(await screen.findByTestId("adpp-saved")).toHaveTextContent("当前激活范围未变");
    expect(screen.getByRole("link", { name: "发布工作台" })).toHaveAttribute("href", "/publish/workbench");
    expect(JSON.parse(put.mock.calls[0][0])).toEqual({
      mode: "replace", excludedColumns: ["secret"], expectedRevision: "one", dryRun: false
    });
    expect(button("保存草稿")).toBeDisabled();
    expect(screen.getByText("激活已暴露 → 草稿未暴露")).toBeInTheDocument();
  });

  it("E3 E7 E9 keeps preview local and applies only unlocked server suggestions on demand", async () => {
    let finish!: (res: Response) => void;
    const preview = new Promise<Response>(resolve => { finish = resolve; });
    const fetch = stubEditorFetch(path => {
      if (path === "preview") return preview;
      if (path === "profile") return success({
        sampledRows: 10, cacheHit: true,
        columns: snapshot.inventoryColumns.map(c => ({...c, nullRate: 0.25, approxDistinct: 2, topValues: ["demo"]})),
        pruningCandidates: ["secret", "order_key"].map(column => ({column, reasonLabel: "内部技术列"}))
      });
      return success(snapshot);
    });
    vi.stubGlobal("fetch", fetch);
    await open();
    await screen.findByTestId("adpp-inventory");
    expect(fetch.mock.calls.filter(([url]) => String(url).startsWith(scope))).toHaveLength(1);
    fireEvent.click(button("查看样本预览"));
    expect(screen.getByTestId("adpp-preview-loading")).toBeInTheDocument();
    expect(screen.getByTestId("adpp-toggle-secret")).toBeEnabled();
    fireEvent.click(button("采纳 AI 描述：order_key"));
    expect(screen.getByDisplayValue("Business key")).toBeInTheDocument();
    finish(success({columns:["secret"], rows:[["abc"]], rowCount:2000, rowCountEstimated:true, truncated:true}));
    const data = await screen.findByTestId("adpp-preview-ready");
    expect(data).toHaveTextContent("估算");
    expect(data).toHaveTextContent("已截断");
    expect(within(data).getByText("abc").closest("[data-adpp-sensitive]")).toBeTruthy();
    fireEvent.click(button("生成画像"));
    await screen.findByTestId("adpp-profile-ready");
    expect(screen.getAllByTestId("adpp-profile-stats")[0]).toHaveTextContent("75.0%");
    expect(screen.getByTestId("adpp-toggle-order_key")).toBeDisabled();
    expect(screen.getByText(/引用锁定/)).toHaveTextContent("关联");
    expect(screen.getByTestId("adpp-toggle-secret")).toBeChecked();
    fireEvent.click(button("应用建议裁剪"));
    expect(screen.getByTestId("adpp-toggle-secret")).not.toBeChecked();
    expect(screen.getByTestId("adpp-toggle-order_key")).toBeChecked();
    fireEvent.click(button("重置未保存修改"));
    expect(screen.getByTestId("adpp-toggle-secret")).toBeChecked();
    expect(fetch.mock.calls.filter(([url, init]) => String(url).startsWith(scope) && init?.method === "PUT")).toHaveLength(0);
  });

  it("E2 E4 handles busy, timeout, empty and concurrent B1 references without losing edits", async () => {
    let attempt = 0;
    vi.stubGlobal("fetch", stubEditorFetch((path, init) => {
      if (path === "preview") {
        attempt++;
        if (attempt === 1) return failure("PROFILING_BUSY", 429);
        if (attempt === 2) return failure("PROFILING_TIMEOUT", 504);
        return success({ columns: [], rows: [], rowCount: 0, rowCountEstimated: false, truncated: false });
      }
      if (init?.method === "PUT") return failure("FIELD_EXPOSURE_REFERENCED", 409,
        { conflicts: [{ ...reference, column:"secret" }] });
      return success(snapshot);
    }));
    await open();
    await screen.findByTestId("adpp-inventory");
    fireEvent.click(button("查看样本预览"));
    expect(await screen.findByTestId("adpp-preview-error")).toHaveTextContent("任务较多");
    fireEvent.click(button("重试"));
    expect(await screen.findByTestId("adpp-preview-error")).toHaveTextContent("超时");
    fireEvent.click(button("重试"));
    expect(await screen.findByTestId("adpp-preview-empty")).toHaveTextContent("当前表为 0 行");
    fireEvent.click(screen.getByTestId("adpp-toggle-secret"));
    fireEvent.click(button("保存草稿"));
    expect(await screen.findByTestId("adpp-conflicts")).toHaveTextContent("orders.yaml joins[0]");
    expect(screen.getByTestId("adpp-toggle-secret")).not.toBeChecked();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
    fireEvent.click(button("保留冲突字段"));
    expect(screen.getByTestId("adpp-toggle-secret")).toBeChecked();
  });

  it("does not expose gated controls or block existing description editing when unauthorized", async () => {
    vi.stubGlobal("fetch", stubEditorFetch(() => failure("FORBIDDEN", 403)));
    await open();
    await screen.findByTestId("adpp-denied");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(button("保存")).toHaveClass("pl-btn--primary");
    fireEvent.click(button("采纳 AI 描述：secret"));
    expect(screen.getByDisplayValue("Must stay in inventory when unexposed")).toBeInTheDocument();
  });

  it("preserves the inventory and unsaved set when independently denied preview, profile or save", async () => {
    let allowed = false;
    vi.stubGlobal("fetch", stubEditorFetch((path, init) => {
      if (path === "field-exposure" && init?.method !== "PUT") return success(snapshot);
      if (path === "field-exposure" && allowed) {
        expect(JSON.parse(String(init?.body)).excludedColumns).toEqual(["secret"]);
        return success({ dryRun: false, activated: false,
          results: [{ ...snapshot, revision: "two", draftExcluded: ["secret"], hasDraft: true }] });
      }
      return failure("FORBIDDEN", 403);
    }));
    await open();
    fireEvent.click(await screen.findByTestId("adpp-toggle-secret"));
    fireEvent.click(button("查看样本预览"));
    expect(await screen.findByTestId("adpp-preview-error")).toHaveTextContent("没有查看样本预览的权限");
    fireEvent.click(button("生成画像"));
    expect(await screen.findByTestId("adpp-profile-error")).toHaveTextContent("没有生成字段画像的权限");
    fireEvent.click(button("保存草稿"));
    await screen.findByText(/没有保存字段暴露草稿的权限/);
    expect(screen.getByTestId("adpp-toggle-secret")).not.toBeChecked();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
    allowed = true;
    fireEvent.click(button("保存草稿"));
    expect(await screen.findByTestId("adpp-saved")).toBeInTheDocument();
  });

  it("clears cached samples and controls when a fresh inventory read is denied", async () => {
    let revoked = false;
    vi.stubGlobal("fetch", stubEditorFetch(path => {
      if (path === "preview") return success({columns:["secret"], rows:[["sample"]], rowCount:1,
        rowCountEstimated:false, truncated:false});
      return revoked ? failure("FORBIDDEN", 403) : success(snapshot);
    }));
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "查看样本预览" }));
    await screen.findByText("sample");
    revoked = true;
    fireEvent.click(screen.getByRole("tab", { name: /^基础语义/ }));
    fireEvent.click(screen.getByRole("tab", { name: /^字段/ }));
    await screen.findByTestId("adpp-denied");
    expect(screen.queryByText("sample")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("keeps a dirty exposure draft after a separate header save and guards navigation", async () => {
    const fetch = stubEditorFetch();
    vi.stubGlobal("fetch", fetch);
    await open();
    fireEvent.click(await screen.findByTestId("adpp-toggle-secret"));
    fireEvent.click(button("采纳 AI 描述：secret"));
    fireEvent.click(button("保存"));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(expect.stringMatching(/表语义已保存/), expect.anything()));
    expect(screen.getByTestId("adpp-toggle-secret")).not.toBeChecked();
    expect(button("保存草稿")).toBeEnabled();
    expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith("/field-exposure") && init?.method === "PUT")).toBe(false);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    fireEvent.click(screen.getByRole("link", {name:/返回语义资产/}));
    expect(screen.getByTestId("adpp-dirty")).toBeInTheDocument();
    fireEvent.click(button("重置未保存修改"));
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });

  it("protects pending pruning from Join acceptance and rechecks references on clean re-entry", async () => {
    let accepted = false;
    const get = vi.fn(() => success(accepted ? { ...snapshot, revision:"next",
      references:[...snapshot.references,{...reference,column:"secret"}] } : snapshot));
    const fetch = stubEditorFetch(get);
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (url.endsWith("/join-suggestions")) return Promise.resolve(success({revision: "a".repeat(64),
        suggestions: accepted ? [] : [{id:"d".repeat(64), targetSchema:"dbo",target:"rows",sourceColumn:"secret",
          targetColumn:"id",relationship:"many_to_one",evidence:["naming"]}]}));
      if (url.endsWith("/join-suggestions/accept")) {
        accepted = true;
        return Promise.resolve(success({saved:true,activated:false}));
      }
      return fetch(url, init);
    });
    await open();
    fireEvent.click(await screen.findByTestId("adpp-toggle-secret"));
    const tab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", {name}));
    tab(/^关联/);
    expect(await screen.findByRole("button", {name:"采纳"})).toBeDisabled();
    tab(/^字段/);
    expect(screen.getByTestId("adpp-toggle-secret")).not.toBeChecked();
    expect(get).toHaveBeenCalledTimes(1);
    fireEvent.click(button("重置未保存修改"));
    tab(/^关联/);
    await waitFor(() => expect(button("采纳")).toBeEnabled());
    fireEvent.click(button("采纳"));
    await screen.findByRole("link", {name:"前往发布工作台"});
    tab(/^字段/);
    expect(await screen.findByTestId("adpp-toggle-secret")).toBeDisabled();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("E2 distinguishes an empty physical inventory from an unavailable source", async () => {
    let missing = true;
    vi.stubGlobal("fetch", stubEditorFetch(() => missing ? failure("FIELD_INVENTORY_EMPTY", 404)
      : failure("FIELD_INVENTORY_UNAVAILABLE", 409)));
    await open();
    expect(await screen.findByTestId("adpp-inventory-empty")).toHaveTextContent("没有可用物理列");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    missing = false;
    fireEvent.click(button("重新读取"));
    expect(await screen.findByTestId("async-region-error")).toHaveTextContent("未能读取字段暴露配置");
    expect(button("采纳 AI 描述：secret")).toBeEnabled();
  });

  it("keeps physical names and percent-encodes URL components", () => {
    expect(physicalTableScope("a+b", "alias", "orders", "db.dbo.t 1").url).toBe("/api/sources/a%2Bb/dbo/t%201");
    expect(physicalTableScope("demo", "main", "alias", "real_table").url).toBe("/api/sources/demo/main/real_table");
  });
});
