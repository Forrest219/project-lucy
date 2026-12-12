// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MetricItem } from "../../shared/metric-schema";
import { MetricDrawer, type MetricDrawerProps } from "../components/metrics/MetricDrawer";

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("../components/ui", async (original) => ({
  ...await original<typeof import("../components/ui")>(), requestConfirm: confirm
}));

const base: MetricDrawerProps = {
  open: true, mode: "create", metric: null,
  domains: [{ domain: "sales", display_name: "销售", count: 1 }],
  bindingOptions: { connections: [], degraded: true },
  readOnly: false, onClose: vi.fn(), onSave: vi.fn().mockResolvedValue(undefined)
};

function fillBasics() {
  fireEvent.change(screen.getByTestId("metric-input-display-name"), { target: { value: "成交总额" } });
  fireEvent.change(screen.getByTestId("metric-input-owner"), { target: { value: "业务团队" } });
  fireEvent.change(screen.getByTestId("metric-input-description"), { target: { value: "按支付时间统计成交金额" } });
}

beforeEach(() => { vi.clearAllMocks(); confirm.mockResolvedValue(false); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("指标渐进编辑", () => {
  it("仅填四项人工必填也可保存中文纯文字口径，默认折叠可选区", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<MetricDrawer {...base} onSave={onSave} />);
    expect(screen.getByTestId("metric-section-binding-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("metric-section-ai-toggle")).toHaveAttribute("aria-expanded", "false");
    fillBasics();
    expect((screen.getByTestId("metric-input-name") as HTMLInputElement).value).toMatch(/^metric_[a-z0-9]+$/);
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      display_name: "成交总额", domain: "sales", governance: { owner: "业务团队", status: "draft" }, binding: { status: "unbound" }
    });
  });

  it("非 HTTPS 环境缺少 randomUUID 时仍可录入纯文字口径", () => {
    vi.stubGlobal("crypto", {});
    render(<MetricDrawer {...base} />);
    fillBasics();
    expect((screen.getByTestId("metric-input-name") as HTMLInputElement).value).toMatch(/^metric_[a-z0-9]+$/);
  });

  it("选项刷新不清空正在编辑的输入，失败后可继续修复", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("保存暂时失败"));
    const props = { ...base, onSave };
    const view = render(<MetricDrawer {...props} />);
    fillBasics();
    view.rerender(<MetricDrawer {...props} domains={[...base.domains]} />);
    expect(screen.getByTestId("metric-input-display-name")).toHaveValue("成交总额");
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => expect(screen.getByTestId("metric-drawer-error")).toBeInTheDocument());
    expect(screen.getByTestId("metric-input-description")).toHaveValue("按支付时间统计成交金额");
    expect(screen.getByTestId("metric-save-btn")).toBeEnabled();
  });

  it("关闭未保存内容须确认，取消确认保留表单", async () => {
    const onClose = vi.fn();
    render(<MetricDrawer {...base} onClose={onClose} />);
    fillBasics();
    fireEvent.click(screen.getByRole("button", { name: /^取消$/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("metric-input-display-name")).toHaveValue("成交总额");
    confirm.mockResolvedValue(true);
    fireEvent.click(screen.getByRole("button", { name: /^取消$/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("绑定进度由源表和实现引用计算，未完成可关闭绑定保存纯口径", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<MetricDrawer {...base} onSave={onSave} />);
    fillBasics();
    fireEvent.click(screen.getByTestId("metric-section-binding-toggle"));
    fireEvent.click(screen.getByTestId("metric-input-binding-status"));
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId("metric-drawer-error")).toHaveTextContent("或关闭语义层绑定");
    fireEvent.change(screen.getByTestId("metric-input-connection"), { target: { value: "warehouse" } });
    fireEvent.change(screen.getByTestId("metric-input-source"), { target: { value: "public.orders" } });
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].binding.status).toBe("partial");
  });

  it("编辑不丢失当前表单未暴露的治理和问法元数据", async () => {
    const metric: MetricItem = {
      id: "sales.revenue", domain: "sales", name: "revenue", display_name: "收入", description: "已确认收入", synonyms: [],
      governance: { status: "certified", owner: "业务团队", department: "财务", effective_from: "2026-01-01" },
      binding: { status: "unbound" },
      ai_context: { instructions: "按确认口径", example_questions: ["今年收入"] },
      verified_queries: [{ question: "今年收入", expected_sql: "SELECT SUM(amount) FROM orders", notes: "核验口径" }]
    };
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<MetricDrawer {...base} mode="edit" metric={metric} onSave={onSave} />);
    expect(screen.getByTestId("metric-section-ai-toggle")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      governance: { department: "财务", effective_from: "2026-01-01" },
      ai_context: { example_questions: ["今年收入"] },
      verified_queries: [{ expected_sql: "SELECT SUM(amount) FROM orders", notes: "核验口径" }]
    });
  });

  it("仅改基础口径保留原绑定，实际切换源表后清理旧引用", async () => {
    const binding = { status: "bound" as const, connection: "warehouse", source: "public.old_orders", measure_ref: "total_amount",
      expression: { sql: "SUM(amount)", dialect: "postgresql" }, default_segments: ["paid"], default_time_dimension: "paid_at", allowed_dimensions: ["region"] };
    const metric: MetricItem = { id: "sales.revenue", domain: "sales", name: "revenue", display_name: "收入", description: "确认收入", synonyms: [], governance: { status: "draft", owner: "团队" }, binding };
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<MetricDrawer {...base} mode="edit" metric={metric} onSave={onSave} />);
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].binding).toEqual(binding);
    fireEvent.click(screen.getByTestId("metric-section-binding-toggle"));
    fireEvent.change(screen.getByTestId("metric-input-source"), { target: { value: "public.new_orders" } });
    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0].binding).toEqual({ status: "partial", connection: "warehouse", source: "public.new_orders" });
  });
});
