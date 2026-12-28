// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import ObservationContext from "../components/ObservationContext";
import RunsPage from "../pages/modeling/RunsPage";
import ProductsPage from "../pages/modeling/ProductsPage";

const boot = vi.hoisted(() => ({ dataModelingEnabled: true }));
vi.mock("../lib/auth", () => ({ useAuthOptional: () => ({ status: boot }) }));
vi.mock("../lib/clipboard", () => ({ copyTextToClipboard: async () => ({ ok: false }) }));
const actions = ["product.read", "run.read", "log.read", "events.read"];
const lease = { leaseId: "current", leaseMs: 5000 };
const now = () => new Date().toISOString();
const page = { has_more: false, next_cursor: null };
function envelope(data: unknown, paged = false) {
  return { ...lease, schema_version: "monitor.v1", request_id: "req1", observed_at: now(), result: "PASS",
    sources: [{ source_kind: "worker", availability: "available", collected_at: now() }],
    error: null, data, page: paged ? page : null };
}
const target = { product_id: "p012", run_id: "r01", task_id: "quality" };
const run = {
  product_id: target.product_id, run_id: target.run_id, revision_id: "v6", git_sha: null, actions,
  environment: "production", state: "failed", started_at: now(), queued_at: null, duration_ms: 72000,
  finished_at: now(), failed_task_id: target.task_id, trace_id: "tr1", source_kind: "worker", trigger: "manual",
  tasks: [{ task_id: target.task_id, label: "质量检查", state: "failed", attempts: [2, 1].map(attempt => ({
    attempt, state: "failed", started_at: now(), finished_at: now(), log_availability: "available", reason_code: "CHECK_FAILED"
  })) }], events: [], link_state: "missing_link"
};
function logs(attempt: number, message: string) {
  return envelope({ ...target, attempt, truncated: true, entries: [{ level: "ERROR", code: "FAIL", timestamp: now(), position: "a", message }] }, true);
}
function mount(path: string, reply: (path: string) => unknown, allowed = actions) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    const path = url.replace("/api/admin/data-modeling/observe", "");
    const body = path === "/capabilities" ? { ...lease, enabled: true, actions: allowed }
      : path === "/scope" ? envelope({ actions: allowed }) : await reply(path);
    return Response.json(body);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/overview" element={<ObservationContext />} />
    <Route path="/modeling/runs" element={<RunsPage />} />
    <Route path="/modeling/products/:productId" element={<ProductsPage />} />
    <Route path="/modeling/runs/:runId" element={<RunsPage />} />
    <Route path="/modeling/products" element={<ProductsPage />} />
  </Routes></MemoryRouter>);
  return fetchMock;
}
afterEach(() => { cleanup(); boot.dataModelingEnabled = true; vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("数据加工观察", () => {
  it("defaults to the greatest failed attempt, wipes old text before switching, and aborts on auth loss", async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise(r => { resolve = r; });
    const calls = mount("/modeling/runs/r01", path => path === "/runs/r01" ? envelope(run)
      : path.includes("/2/logs") ? logs(2, "唯一性检查失败") : pending);
    expect(await screen.findByText("唯一性检查失败")).toBeVisible();
    expect(screen.getByText(/已截断/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("任务尝试"), { target: { value: "1" } });
    expect(screen.queryByText("唯一性检查失败")).toBeNull();
    await waitFor(() => expect(calls.mock.calls.at(-1)?.[0]).toContain("/attempts/1/logs"));
    const signal = calls.mock.calls.at(-1)?.[1]?.signal;
    act(() => { window.dispatchEvent(new Event("observation-auth-reset")); });
    expect(signal?.aborted).toBe(true);
    await act(async () => resolve(logs(1, "过期正文")));
    expect(screen.queryByText("过期正文")).toBeNull();
  });

  it("rejects a mismatched product even with a correct run, task and attempt", async () => {
    const wrong = logs(2, "错误产品的正文");
    const calls = mount("/modeling/runs/r01", path => path === "/runs/r01" ? envelope(run)
      : { ...wrong, data: { ...wrong.data as object, product_id: "other" } });
    expect(await screen.findByText(/响应无法核验/)).toBeVisible();
    expect(screen.queryByText("错误产品的正文")).toBeNull();
    expect(calls.mock.calls.at(-1)?.[1]?.cache).toBe("no-store");
  });

  it("keeps the summary without reading restricted logs", async () => {
    const calls = mount("/modeling/runs/r01", () => envelope(run), ["product.read", "run.read"]);
    expect(await screen.findByText(/申请日志/)).toBeVisible();
    expect(calls.mock.calls.some(([p]) => p.includes("/logs"))).toBe(false);
  });

  it("sends product search only in the encoded header and never counts incomplete pages", async () => {
    const calls = mount("/modeling/products", () => envelope({ items: [], snapshot_id: "snap", summary: { complete: false, counts: null, total: null } }, true));
    expect(await screen.findByText(/统计暂不可用/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("产品搜索"), { target: { value: "月报%+" } });
    fireEvent.click(screen.getByRole("button", { name: "查询" }));
    await waitFor(() => expect(new Headers(calls.mock.calls.at(-1)?.[1]?.headers).get("X-Observe-Search")).toBe(encodeURIComponent("月报%+")));
    expect(calls.mock.calls.at(-1)?.[0]).not.toContain("%");
  });
});

describe("既有页面与授权租期", () => {
  it("does not probe when disabled, and offers a way out of a bookmarked route", () => {
    boot.dataModelingEnabled = false;
    const calls = mount("/modeling/runs/r01", () => null);
    expect(calls).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "返回系统概览" })).toHaveAttribute("href", "/overview");
  });

  it("links directly to the observed failure and never infers a total from the page", async () => {
    const calls = mount("/overview", () => envelope({ items: [run], snapshot_id: "snap", summary: { complete: false, total: null, counts: null } }, true));
    expect(await screen.findByRole("link", { name: /定位失败步骤/ })).toHaveAttribute("href", "/modeling/runs/r01");
    expect(screen.getByText(/统计暂不可用/)).toBeVisible();
    expect(calls.mock.calls.at(-1)?.[0]).toContain("state=failed");
  });

  it("retains a selectable trace on failed clipboard writes", async () => {
    mount("/modeling/runs/r01", p => p.includes("logs") ? logs(2, "记录") : envelope(run));
    fireEvent.click(await screen.findByRole("button", { name: "复制追踪号" }));
    expect(await screen.findByText(/请手动选择追踪号/)).toBeVisible();
    expect(screen.getByText("tr1")).toBeVisible();
  });

  it("resets the cursor when filtering logs and never exposes stale-level results", async () => {
    const calls = mount("/modeling/runs/r01", p => {
      if (p === "/runs/r01") return envelope(run);
      if (p.includes("warn_error")) return logs(2, "仅警告");
      if (p.includes("cursor=")) return logs(2, "下一页记录");
      return { ...logs(2, "第一页"), page: { has_more: true, next_cursor: "opaque" } };
    });
    fireEvent.click(await screen.findByRole("button", { name: "继续读取" }));
    expect(await screen.findByText("下一页记录")).toBeVisible();
    fireEvent.change(screen.getByLabelText("日志级别"), { target: { value: "warn_error" } });
    expect(await screen.findByText("仅警告")).toBeVisible();
    expect(calls.mock.calls.at(-1)?.[0]).not.toContain("cursor=");
  });
});

describe("后台取消与租期", () => {
  const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  it("coalesces probes, never polls logs, and purges all data when the host epoch changes", async () => {
    vi.useFakeTimers();
    const calls = mount("/modeling/runs/r01", p => p.includes("logs") ? logs(2, "受保护的正文") : envelope(run));
    await tick(0);
    expect(screen.getByText("受保护的正文")).toBeVisible();
    await tick(3000);
    expect(calls.mock.calls.filter(([p]) => p.endsWith("/scope"))).toHaveLength(1);
    calls.mockResolvedValueOnce(Response.json({ ...envelope({ actions }), leaseId: "changed" }));
    await tick(3000);
    expect(calls.mock.calls.filter(([p]) => p.includes("/logs"))).toHaveLength(1);
    expect(screen.queryByText("受保护的正文")).toBeNull();
    expect(screen.queryByText("tr1")).toBeNull();
    expect(screen.getByText(/权限已变化/)).toBeVisible();
  });

  it("expires within five seconds of the probe start if scope stops replying", async () => {
    vi.useFakeTimers();
    const calls = mount("/modeling/runs/r01", p => p.includes("logs") ? logs(2, "临时正文") : envelope(run));
    await tick(0);
    expect(screen.getByText("临时正文")).toBeVisible();
    calls.mockImplementationOnce(() => new Promise(() => {}));
    await tick(5000);
    expect(screen.queryByText("临时正文")).toBeNull();
    expect(screen.getByText(/已清除页面数据/)).toBeVisible();
  });

  it("requires a new probe before displaying data after a page restore", async () => {
    const calls = mount("/modeling/runs/r01", p => p.includes("logs") ? logs(2, "生命周期") : envelope(run));
    expect(await screen.findByText("生命周期")).toBeVisible();
    act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
    expect(screen.queryByText("生命周期")).toBeNull();
    calls.mockResolvedValueOnce(Response.json({ enabled: false, actions: [] }));
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(calls.mock.calls.at(-1)?.[0]).toContain("/capabilities");
    expect(screen.queryByText("生命周期")).toBeNull();
  });

  it("keeps the run visible but never reads logs without a verified last failed attempt", async () => {
    const calls = mount("/modeling/runs/r01", () => envelope({ ...run, failed_task_id: null }));
    expect(await screen.findByText(/无法自动定位/)).toBeVisible();
    expect(calls.mock.calls.some(([p]) => p.includes("/logs"))).toBe(false);
  });
});

const product = {
  product_id: target.product_id, name: "月度订单", actions, team: "运营", definition: "按月统计",
  card_status: "confirmed", stage: "prod_ready", active_revision_id: "v6", candidate_revision_ids: [],
  last_prod_run: run, last_successful_prod_run: null, schedule_paused: false, schedule_label: null,
  next_scheduled_at: null, gate_summary: null, lineage: [],
  outputs: [{ output_id: "orders", label: "订单表", revision_id: "v6", git_sha: null }],
  freshness: { scope: "product", source_ref: null, data_as_of: now(), freshness_state: "fresh", threshold_minutes: 15 }
};
function listReply(products: boolean, empty = false) {
  const total = empty ? 0 : 1;
  const counts = products ? { fresh: total, stale_warn: 0, stale_error: 0, unknown: 0 }
    : { succeeded: 0, failed: total, running: 0, cancelled: 0, queued: 0, skipped: 0, unknown: 0 };
  return envelope({ items: empty ? [] : [products ? product : run], snapshot_id: "snap",
    summary: { complete: true, total, counts } }, true);
}

describe("加工页面页头与数据区", () => {
  it.each([
    ["/modeling/products", "数据产品", listReply(true)],
    ["/modeling/runs", "加工运行", listReply(false)],
    ["/modeling/products/p012", "产品详情", envelope(product)],
    ["/modeling/runs/r01", "运行详情", envelope(run)]
  ] as const)("%s keeps observation time with verified results only", async (path, title, response) => {
    let resolve!: (body: unknown) => void;
    const pending = new Promise(r => { resolve = r; });
    let reply: unknown = pending;
    mount(path, () => reply, ["product.read", "run.read"]);
    const header = await screen.findByTestId("page-header");
    function cleanHeader() {
      expect(header.querySelector("[data-testid=page-header-badges]")).toBeNull();
      expect(header).not.toHaveTextContent(/观测于|Asia\/Shanghai|UTC|GMT|查看加工运行|查看数据产品/);
      expect(within(header).getByRole("heading", { level: 1 })).toHaveTextContent(title);
    }
    cleanHeader();
    await act(async () => resolve(null));
    expect(await screen.findByRole("alert")).toHaveTextContent("无法核验");
    expect(screen.queryByText(/观测于/)).toBeNull();
    cleanHeader();
    reply = response;
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    const observed = await screen.findByText(/观测于/);
    expect(observed).toHaveAttribute("dateTime", response.observed_at);
    expect(observed).toHaveTextContent(/\d{2}:\d{2}:\d{2}/);
    expect(observed).toHaveTextContent(/GMT|UTC/);
    cleanHeader();
    expect(within(header).getByRole("button", { name: /刷新/ })).toBeEnabled();
    if (path.endsWith("p012")) {
      expect(screen.getByRole("link", { name: /查看加工运行/ })).toHaveAttribute("href", "/modeling/runs?product_id=p012");
    } else if (path.endsWith("r01")) {
      expect(screen.getByRole("link", { name: /查看数据产品/ })).toHaveAttribute("href", "/modeling/products/p012");
    } else {
      expect(document.querySelectorAll(".pl-metric-grid .pl-metric-card")).toHaveLength(4);
      expect(screen.queryByRole("button", { name: /^筛选/ })).toBeNull();
    }
  });

  it.each(["products", "runs"])("distinguishes empty and filtered %s and clears the filters", async resource => {
    const products = resource === "products";
    mount("/modeling/" + resource, () => listReply(products, true));
    expect(await screen.findByTestId("empty-state")).toHaveAttribute("data-kind", "no-data");
    if (!products) expect(screen.getByText("时间")).toBeVisible();
    const select = screen.getByLabelText(products ? "全部时效" : "全部结果");
    fireEvent.change(select, { target: { value: products ? "fresh" : "failed" } });
    fireEvent.click(screen.getByRole("button", { name: "查询" }));
    await waitFor(() => expect(screen.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-match"));
    fireEvent.click(within(screen.getByTestId("empty-state")).getByRole("button", { name: /清除筛选/ }));
    await waitFor(() => expect(screen.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-data"));
    expect(screen.getByLabelText(products ? "全部时效" : "全部结果")).toHaveValue("");
  });
});

it("never grants more than ten minutes to a snapshot from a fast clock", async () => {
  const later = new Date(Date.now() + 120000).toISOString();
  const timers = vi.spyOn(window, "setTimeout");
  try {
    mount("/modeling/products", () => ({
      ...envelope({ items: [], snapshot_id: "snap", summary: { complete: false, counts: null, total: null } }, true),
      observed_at: later, sources: [{ source_kind: "worker", availability: "available", collected_at: later }]
    }));
    expect(await screen.findByText(/统计暂不可用/)).toBeVisible();
    const expiry = timers.mock.calls.map(([, delay]) => Number(delay)).filter(delay => delay > 500000);
    expect(expiry.length).toBeGreaterThan(0);
    expect(Math.max(...expiry)).toBeLessThanOrEqual(600000);
  } finally {
    timers.mockRestore();
  }
});
