// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { RunList } from "../pages/eval/RunList";
import { CaseEditor, validateToolAssertionsForEditor } from "../pages/eval/CaseEditor";
import {
  PublishWorkbench,
  resolvePostPublishEvalDomains
} from "../pages/publish/PublishWorkbench";

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), { status });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-030-025 SC-10 — RunList consumes ?domain=", () => {
  it("initialises the filter and trigger form from the URL domain", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/eval/domains") {
        return jsonResponse({
          domains: [
            { domain: "asset", filePath: "evals/asset/eval/asset-eval-cases.yaml", caseCount: 1 },
            { domain: "pl", filePath: "evals/pl/eval/pl-eval-cases.yaml", caseCount: 1 }
          ]
        });
      }
      if (url.startsWith("/api/eval/runs")) {
        return jsonResponse({ total: 0, runs: [] });
      }
      if (url.startsWith("/api/eval/cases/")) {
        return jsonResponse({ cases: [] });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/eval/runs?domain=asset"]}>
          <Routes>
            <Route path="/eval/runs" element={<RunList />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(fetchMock.mock.calls.some((call) => String(call[0]) === "/api/eval/runs?domain=asset")).toBe(true);
    });
    const filter = await screen.findByTestId("eval-runs-domain-filter");
    await waitFor(() => expect(filter).toHaveValue("asset"));

    fireEvent.click(screen.getByRole("button", { name: "服务器运行" }));
    const triggerDomain = await screen.findByTestId("eval-runs-trigger-domain");
    expect(triggerDomain).toHaveValue("asset");
  });
});

describe("REQ-030-025 SC-11 / 019 minimal — CaseEditor regex tool assertions", () => {
  it("validates regex assertions fail-closed on the client", () => {
    expect(validateToolAssertionsForEditor([
      { type: "required_tool_input_regex", value: "fact_asset_count", reason: "ok" }
    ])).toEqual([]);
    expect(
      validateToolAssertionsForEditor([
        { type: "required_tool_input_regex", tool: "mcp__ktx__sl_query", value: "x", reason: "no tool" }
      ] as never).join("；")
    ).toContain("不得声明 tool");
    expect(
      validateToolAssertionsForEditor([
        { type: "required_tool_input_regex", pattern: "x", reason: "pattern" }
      ] as never).join("；")
    ).toContain("pattern");
    expect(
      validateToolAssertionsForEditor([
        { type: "required_tool_input_regex", value: "", reason: "empty" }
      ]).join("；")
    ).toContain("不能为空");
    expect(
      validateToolAssertionsForEditor([
        { type: "forbidden_tool_input_regex", value: "([bad", reason: "invalid" }
      ]).join("；")
    ).toContain("不是合法正则");
    expect(
      validateToolAssertionsForEditor([
        { type: "bogus_assertion", value: "x", reason: "unknown" }
      ] as never).join("；")
    ).toContain("不支持的工具断言类型");
  });

  it("adds, edits and saves required/forbidden tool input regex assertions", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/eval/cases/asset" && init?.method === "POST") {
        return jsonResponse({ written: true });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/eval/cases/asset/new"]}>
          <Routes>
            <Route path="/eval/cases/:domain/:caseId" element={<CaseEditor />} />
            <Route path="/eval/cases/:domain" element={<div>case-list</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Required question field.
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    const question = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(question, { target: { value: "资产数量是多少？" } });

    fireEvent.click(screen.getByRole("button", { name: "工具断言" }));
    fireEvent.click(screen.getByTestId("add-tool-assertion"));
    fireEvent.change(screen.getByTestId("tool-assertion-value-0"), {
      target: { value: "fact_asset_count" }
    });
    fireEvent.change(screen.getByTestId("tool-assertion-reason-0"), {
      target: { value: "必须命中金标资产表" }
    });

    fireEvent.click(screen.getByTestId("add-tool-assertion"));
    fireEvent.change(screen.getByTestId("tool-assertion-type-1"), {
      target: { value: "forbidden_tool_input_regex" }
    });
    fireEvent.change(screen.getByTestId("tool-assertion-value-1"), {
      target: { value: "dwd_cost_gpu_server_price_info_dtl" }
    });
    fireEvent.change(screen.getByTestId("tool-assertion-reason-1"), {
      target: { value: "禁止命中 GPU 成本表" }
    });

    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find((call) => String(call[0]) === "/api/eval/cases/asset" && call[1]?.method === "POST");
      expect(post).toBeTruthy();
      const body = JSON.parse(String((post![1] as RequestInit).body));
      expect(body.case.tool_assertions).toEqual([
        {
          type: "required_tool_input_regex",
          value: "fact_asset_count",
          reason: "必须命中金标资产表"
        },
        {
          type: "forbidden_tool_input_regex",
          value: "dwd_cost_gpu_server_price_info_dtl",
          reason: "禁止命中 GPU 成本表"
        }
      ]);
      expect(body.case.tool_assertions.every((a: Record<string, unknown>) => !("tool" in a))).toBe(true);
    });
  });

  it("blocks saving when an invalid regex is entered", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);
    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "" as never);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/eval/cases/asset/new"]}>
          <Routes>
            <Route path="/eval/cases/:domain/:caseId" element={<CaseEditor />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    fireEvent.change(container.querySelector("textarea") as HTMLTextAreaElement, {
      target: { value: "问法" }
    });
    fireEvent.click(screen.getByRole("button", { name: "工具断言" }));
    fireEvent.click(screen.getByTestId("add-tool-assertion"));
    fireEvent.change(screen.getByTestId("tool-assertion-value-0"), {
      target: { value: "([unclosed" }
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalled();
      expect(String(errorSpy.mock.calls[0]?.[0])).toContain("不是合法正则");
    });
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "POST")).toBe(false);
  });

  it("keeps non-regex tool assertions read-only and does not drop them", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/eval/cases/asset/")) {
        return jsonResponse({
          id: "asset-legacy-001",
          case_type: "single_turn",
          question: "旧用例",
          domain: "asset",
          expected_source: "semantic_layer",
          tool_assertions: [
            { type: "required_tool", value: "mcp__ktx__sl_query", reason: "legacy path assertion" }
          ]
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/eval/cases/asset/asset-legacy-001"]}>
          <Routes>
            <Route path="/eval/cases/:domain/:caseId" element={<CaseEditor />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByRole("button", { name: "工具断言" }));
    const readonlyRow = await screen.findByTestId("tool-assertion-readonly-0");
    expect(readonlyRow).toHaveTextContent("required_tool");
  });
});

describe("REQ-030-025 SC-07 / O3 — PublishWorkbench consumes server domain ids", () => {
  it("never treats table names or 'all' as domains", () => {
    expect(resolvePostPublishEvalDomains(["asset", "asset", "gpu"], ["pl"])).toEqual(["asset", "gpu"]);
    expect(resolvePostPublishEvalDomains(undefined, ["asset_finance"])).toEqual(["asset_finance"]);
    expect(resolvePostPublishEvalDomains(["all", "superstore_orders"], [])).toEqual(["superstore_orders"]);
  });

  it("renders post-publish links from the server-returned evalDomains", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/diff") {
        return jsonResponse({
          files: [
            {
              filePath: "semantic-layer/mysql-aliyun/asset_finance.yaml",
              status: "modified",
              diff: "+ asset diff"
            }
          ],
          pendingDigest: "digest-1",
          baselineState: "ready",
          baselineGeneration: 1,
          evalDomains: ["asset"],
          impact: {
            pendingDigest: "digest-1",
            complete: true,
            counts: { files: 1, tables: 1, manifests: 0, wikiPages: 0 },
            tables: [
              {
                identity: { connectionId: "mysql-aliyun", schema: "asset_finance", table: "fact_asset_count" },
                reasons: [
                  {
                    kind: "overlay_change",
                    summary: "内容变更",
                    source: "pending_disk_change",
                    filePath: "semantic-layer/mysql-aliyun/asset_finance.yaml",
                    evidenceRef: "diff:semantic-layer/mysql-aliyun/asset_finance.yaml"
                  }
                ]
              }
            ],
            wikiChanges: [],
            schemaChanges: [],
            relatedScope: [],
            otherChanges: [],
            unresolved: []
          }
        });
      }
      if (url === "/api/validate-changed" && init?.method === "POST") {
        return jsonResponse({
          pendingDigest: "digest-1",
          results: [
            {
              conn: "mysql-aliyun",
              schema: "asset_finance",
              table: "fact_asset_count",
              validation: { ok: true, exitCode: 0, stdout: "", stderr: "" }
            }
          ]
        });
      }
      if (url === "/api/semantic-assets/reindex" && init?.method === "POST") {
        return jsonResponse({
          force: false,
          startedAt: "2026-12-25T00:00:00.000Z",
          finishedAt: "2026-12-25T00:00:01.000Z",
          reindex: { ok: true, exitCode: 0, stdout: "indexed", stderr: "" },
          evalDomains: ["asset"],
          publishSmoke: {
            domains: ["asset"],
            enqueued: [],
            skipped: [{ domain: "asset", reason: "skipped_empty_active_set", totalCases: 1 }],
            failed: []
          }
        });
      }
      if (url === "/api/sources") {
        return jsonResponse({ tables: [] });
      }
      if (url.startsWith("/api/semantic-assets/releases")) {
        return jsonResponse({ records: [], total: 0 });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/publish/workbench"]}>
          <Routes>
            <Route path="/publish/workbench" element={<PublishWorkbench />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("workbench-pending-count")).toHaveTextContent("1 个待同步文件")
    );
    // Validate then sync.
    fireEvent.click(screen.getByTestId("workbench-validate"));
    await waitFor(() =>
      expect(screen.getByTestId("workbench-validation-banner")).toHaveTextContent("通过")
    );

    const publishButton = screen.getByTestId("workbench-publish-and-reindex");
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    fireEvent.click(publishButton);
    const confirmButton = await screen.findByTestId("publish-sync-confirm-submit");
    await waitFor(() => expect(confirmButton).not.toBeDisabled());
    fireEvent.click(confirmButton);

    const link = await screen.findByTestId("publish-post-eval-asset");
    expect(link).toHaveAttribute("href", "/eval/runs?domain=asset");
    expect(screen.queryByTestId("publish-post-eval-fact_asset_count")).not.toBeInTheDocument();
    expect(screen.queryByTestId("publish-post-eval-all")).not.toBeInTheDocument();
  });
});
