// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseEditor } from "../pages/eval/CaseEditor";
import { CaseList } from "../pages/eval/CaseList";
import { Monitor } from "../pages/eval/Monitor";
import { RunDetail } from "../pages/eval/RunDetail";

function okResponse(data: unknown): Response {
  return new Response(JSON.stringify({ ok: true, data }));
}

function errorResponse(code: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), { status });
}

function makeCase(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    case_type: "single_turn",
    question: `${id} 的问题`,
    domain: "superstore",
    expected_source: "semantic_layer",
    expected_measures: [],
    sql_assertions: [],
    tool_assertions: [],
    result_assertions: [],
    notes: "",
    ...overrides
  };
}

function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderCaseEditor(entry: string, includeNavProbe = false) {
  function NavProbe() {
    const navigate = useNavigate();
    return (
      <div>
        <button type="button" onClick={() => navigate("/eval/cases/superstore/case-a")}>打开 A</button>
        <button type="button" onClick={() => navigate("/eval/cases/superstore/case-b")}>打开 B</button>
      </div>
    );
  }
  const client = makeQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        {includeNavProbe ? <NavProbe /> : null}
        <Routes>
          <Route path="/eval/cases/:domain" element={<div>评测用例列表目标</div>} />
          <Route path="/eval/cases/:domain/:caseId" element={<CaseEditor />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

function renderRunDetail(entry: string) {
  const client = makeQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/eval/runs" element={<div>运行历史列表目标</div>} />
          <Route path="/eval/runs/:runId" element={<RunDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

function writeCalls(fetchMock: { mock: { calls: ReadonlyArray<readonly unknown[]> } }) {
  return fetchMock.mock.calls.filter((call) => {
    const method = (call[1] as RequestInit | undefined)?.method;
    return method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-0214 B4 J3 — CaseEditor 读取状态", () => {
  it("编辑读取 404 时显示中文原因、重试与返回，不显示保存与 Diff", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/eval/cases/superstore/missing-case") {
        return errorResponse("CASE_NOT_FOUND", "Case missing-case not found in domain superstore", 404);
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/missing-case");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("未找到评测用例 missing-case");
    expect(alert).toHaveTextContent("可能已被删除或 ID 无效");
    expect(alert).not.toHaveTextContent("Case missing-case not found");
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "返回评测用例" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "预览 Diff" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "确认写入" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "问题 & 期望" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "返回评测用例" }));
    expect(await screen.findByText("评测用例列表目标")).toBeInTheDocument();
    expect(writeCalls(fetchMock)).toHaveLength(0);
  });

  it("复制源读取 404 时显示中文原因、重试与返回，不显示保存与 Diff", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/eval/cases/superstore/missing-source") {
        return errorResponse("CASE_NOT_FOUND", "Case missing-source not found in domain superstore", 404);
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/new?copyFrom=missing-source");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("未找到复制源用例 missing-source");
    expect(alert).toHaveTextContent("可能已被删除或 ID 无效");
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "返回评测用例" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "预览 Diff" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "确认写入" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "返回评测用例" }));
    expect(await screen.findByText("评测用例列表目标")).toBeInTheDocument();
    expect(writeCalls(fetchMock)).toHaveLength(0);
  });

  it("编辑暂时失败后重试恢复到原目标对象", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/eval/cases/superstore/case-b") {
        attempts += 1;
        if (attempts === 1) {
          return errorResponse("INTERNAL_ERROR", "temporary upstream failure", 500);
        }
        return okResponse(makeCase("case-b", { question: "B 的问题" }));
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/case-b");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("读取评测用例 case-b 失败");
    expect(alert).toHaveTextContent("请稍后重试");

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByDisplayValue("case-b")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    expect(await screen.findByDisplayValue("B 的问题")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预览 Diff" })).toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(fetchMock.mock.calls.every(([url]) => String(url) === "/api/eval/cases/superstore/case-b")).toBe(true);
  });

  it("复制源暂时失败后重试恢复正确源内容，且不插入 UAT 文案", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/eval/cases/superstore/src-1") {
        attempts += 1;
        if (attempts === 1) {
          return errorResponse("INTERNAL_ERROR", "temporary upstream failure", 500);
        }
        return okResponse(makeCase("src-1", { question: "源问题", notes: "源备注" }));
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/new?copyFrom=src-1");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("读取复制源用例 src-1 失败");

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByDisplayValue("src-1-copy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    expect(await screen.findByDisplayValue("源问题")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "元数据" }));
    expect(await screen.findByDisplayValue("源备注")).toBeInTheDocument();
    expect(screen.queryByText(/UAT copy test/)).not.toBeInTheDocument();
    expect((screen.getByDisplayValue("源备注") as HTMLTextAreaElement).value).toBe("源备注");
    expect(screen.getByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("有效复制源正常生成副本，不写入 UAT 文案", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/eval/cases/superstore/src-2") {
        return okResponse(makeCase("src-2", { question: "有效源问题", notes: "保留备注" }));
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/new?copyFrom=src-2");

    expect(await screen.findByDisplayValue("src-2-copy")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("保留备注")).toBeInTheDocument();
    expect((screen.getByDisplayValue("保留备注") as HTMLTextAreaElement).value).toBe("保留备注");
    expect(screen.queryByText(/UAT copy test/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    expect(await screen.findByDisplayValue("有效源问题")).toBeInTheDocument();
  });

  it.each(["", "%20%20"])("空 copyFrom 参数（%s）被拒绝且不请求源用例", async (rawCopy) => {
    const fetchMock = vi.fn(async () => okResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor(`/eval/cases/superstore/new?copyFrom=${rawCopy}`);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("复制源参数为空");
    expect(screen.getByRole("button", { name: "返回评测用例" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "预览 Diff" })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "返回评测用例" }));
    expect(await screen.findByText("评测用例列表目标")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("无 copyFrom 参数的正常新建仍可用且不读取用例", async () => {
    const fetchMock = vi.fn(async () => okResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/new");

    expect(await screen.findByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预览 Diff" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "元数据" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "问题 & 期望" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("同一对象再次进入，旧缓存不开放编辑，重试后只显示本次内容", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("case-b")) return okResponse(makeCase("case-b"));
      calls += 1;
      if (calls === 2) return errorResponse("UNAVAILABLE", "unavailable", 503);
      return okResponse(makeCase("case-a", { notes: calls === 1 ? "过期缓存" : "本次内容" }));
    }));
    renderCaseEditor("/eval/cases/superstore/case-a", true);
    await screen.findByDisplayValue("过期缓存");
    fireEvent.click(screen.getByRole("button", { name: "打开 B" }));
    await screen.findByDisplayValue("case-b");
    fireEvent.click(screen.getByRole("button", { name: "打开 A" }));
    expect(screen.queryByDisplayValue("过期缓存")).not.toBeInTheDocument();
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByDisplayValue("本次内容")).toBeInTheDocument();
  });

  it("A 切 B 时不串缓存与表单，重试恢复到正确目标，返回 A 仍显示 A", async () => {
    let bAttempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/eval/cases/superstore/case-a") {
        return okResponse(makeCase("case-a", { question: "A 的问题" }));
      }
      if (url === "/api/eval/cases/superstore/case-b") {
        bAttempts += 1;
        if (bAttempts === 1) {
          return errorResponse("CASE_NOT_FOUND", "Case case-b not found", 404);
        }
        return okResponse(makeCase("case-b", { question: "B 的问题" }));
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCaseEditor("/eval/cases/superstore/case-a", true);

    expect(await screen.findByDisplayValue("case-a")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    expect(await screen.findByDisplayValue("A 的问题")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "打开 B" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("未找到评测用例 case-b");
    expect(screen.queryByDisplayValue("A 的问题")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "预览 Diff" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByDisplayValue("case-b")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    expect(await screen.findByDisplayValue("B 的问题")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("A 的问题")).not.toBeInTheDocument();
    expect(bAttempts).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "打开 A" }));
    expect(await screen.findByDisplayValue("case-a")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "问题 & 期望" }));
    expect(await screen.findByDisplayValue("A 的问题")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("B 的问题")).not.toBeInTheDocument();
  });
});

describe("REQ-0214 B4 J3 — RunDetail 失败返回与重试", () => {
  it("运行详情 404 时显示中文原因、返回历史与重试", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/eval/runs/999")) {
        return errorResponse("RUN_NOT_FOUND", "Run 999 not found", 404);
      }
      return okResponse({ total: 0, runs: [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRunDetail("/eval/runs/999");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("未找到评测运行 #999");
    expect(alert).toHaveTextContent("可能已被删除或 ID 无效");
    expect(alert).not.toHaveTextContent("Run 999 not found");
    expect(screen.getByRole("button", { name: "返回运行历史" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.queryByTestId("run-cases-table")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "返回运行历史" }));
    expect(await screen.findByText("运行历史列表目标")).toBeInTheDocument();
  });

  it("运行详情暂时失败后重试恢复到原运行", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/eval/runs/7") {
        attempts += 1;
        if (attempts === 1) {
          return errorResponse("INTERNAL_ERROR", "temporary upstream failure", 500);
        }
        return okResponse({
          id: 7,
          domain: "sales",
          status: "succeeded",
          startedAt: "2026-10-11T00:00:00.000Z",
          triggeredBy: "offline",
          passCount: 1,
          failCount: 0,
          totalCases: 1,
          results: [{ caseId: "a", status: "PASS" }]
        });
      }
      if (url.startsWith("/api/eval/runs?")) {
        return okResponse({ total: 0, runs: [] });
      }
      return okResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRunDetail("/eval/runs/7");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("读取评测运行 #7 失败");
    expect(alert).toHaveTextContent("请稍后重试");

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByRole("heading", { name: "Run #7" })).toBeInTheDocument();
    expect(await screen.findByTestId("run-cases-table")).toHaveTextContent("a");
    expect(attempts).toBe(2);
  });
});

describe("REQ-0214 B4 J3 — CaseList 筛选可访问标签", () => {
  it("搜索筛选框有可访问标签且筛选语义不变", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/eval/domains") {
          return okResponse({
            domains: [{ domain: "superstore", filePath: "evals/superstore/eval/superstore-eval-cases.yaml", caseCount: 2 }]
          });
        }
        if (url === "/api/eval/cases/superstore") {
          return okResponse({
            cases: [
              makeCase("income-001", { question: "查询收入" }),
              makeCase("profit-002", { question: "查询利润" })
            ]
          });
        }
        if (url.startsWith("/api/eval/runs")) {
          return okResponse({ total: 0, runs: [] });
        }
        return okResponse({});
      })
    );

    const client = makeQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/eval/cases/superstore"]}>
          <Routes>
            <Route path="/eval/cases/:domain" element={<CaseList />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText("income-001")).toBeInTheDocument();
    const filter = screen.getByRole("textbox", { name: /筛选评测用例/ });
    expect(filter).toHaveAttribute("placeholder", "搜索 case id 或问题…");

    fireEvent.change(filter, { target: { value: "income" } });
    expect(screen.getByText("income-001")).toBeInTheDocument();
    expect(screen.queryByText("profit-002")).not.toBeInTheDocument();
  });
});

describe("REQ-0214 B4 J3 — Monitor 空态原因与下一步", () => {
  it("有域零数据时各空态说明原因与下一步，并保留原有动作与时间窗口语义", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/eval/domains") {
        return okResponse({
          domains: [{ domain: "superstore", filePath: "evals/superstore", caseCount: 2 }]
        });
      }
      if (url.startsWith("/api/eval/monitor/trend")) {
        return okResponse({ thresholds: { yellow: 0.9, red: 0.8 }, points: [] });
      }
      if (url.startsWith("/api/eval/monitor/top-failures")) {
        return okResponse({ items: [] });
      }
      if (url.startsWith("/api/eval/monitor/drift-distribution")) {
        return okResponse({ items: [] });
      }
      if (url.startsWith("/api/eval/monitor/field")) {
        return okResponse({ bound: false, message: "尚未为该评测域绑定角色", rows: [] });
      }
      if (url === "/api/eval/monitor/config" && init?.method === "PUT") {
        return okResponse({});
      }
      if (url === "/api/eval/monitor/config") {
        return okResponse({
          config: { domains: { superstore: { passRateYellow: 0.9, passRateRed: 0.8, consecutiveFailThreshold: 3 } } }
        });
      }
      return errorResponse("NOT_FOUND", url, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter>
          <Monitor />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const trendEmpty = await screen.findByTestId("monitor-trend-empty");
    expect(trendEmpty).toHaveTextContent("暂无趋势数据");
    expect(trendEmpty).toHaveTextContent("原因：");
    expect(trendEmpty).toHaveTextContent("下一步：");
    expect(screen.getByTestId("monitor-empty-action-触发首次运行")).toBeInTheDocument();
    expect(screen.getByTestId("monitor-empty-action-导入评测用例")).toBeInTheDocument();
    expect(screen.getByTestId("monitor-empty-action-配置阈值")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "30d" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "7d" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "90d" })).toBeInTheDocument();

    const driftEmpty = screen.getByText("暂无 drift 数据").closest(".pl-empty-state");
    expect(driftEmpty).toHaveTextContent("原因：");
    expect(driftEmpty).toHaveTextContent("下一步：");

    const failuresEmpty = screen.getByText("暂无失败用例集中项").closest(".pl-empty-state");
    expect(failuresEmpty).toHaveTextContent("原因：");
    expect(failuresEmpty).toHaveTextContent("下一步：");
  });

  it("无评测域时说明依赖与下一步，且不请求趋势数据", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL) => okResponse({ domains: [] }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter>
          <Monitor />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const empty = await screen.findByTestId("monitor-no-domain");
    expect(empty).toHaveTextContent("暂无评测域");
    expect(empty).toHaveTextContent("原因：");
    expect(empty).toHaveTextContent("下一步：");
    fireEvent.click(screen.getByRole("button", { name: "重新检查评测域" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(call => String(call[0]) === "/api/eval/domains")).toHaveLength(2));
    expect(screen.queryByTestId("async-region-pending")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/monitor/trend"))).toBe(false);
  });
});
