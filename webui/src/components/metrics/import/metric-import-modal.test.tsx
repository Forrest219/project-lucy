// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MetricImportModal } from "../MetricImportModal";
import {
  importMetricsCsvApi,
  type MetricCsvImportResponse
} from "../../../lib/metrics-api";
import { ApiError } from "../../../lib/apiClient";
import { parseMetricFile } from "./metric-import-worker";
import { parseMetricCsv, type ImportWorkbook } from "./metric-import";
vi.mock("../../../lib/metrics-api", () => ({ importMetricsCsvApi: vi.fn() }));
vi.mock("./metric-import-worker", () => ({ parseMetricFile: vi.fn() }));
const source =
  "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人\n成交额,revenue,sales,,已支付订单金额,=SUM(amount),张敏\n";
const row = {
  row: 2,
  id: "sales.revenue",
  display_name: "成交额",
  domain: "sales",
  action: "create" as const,
  source: { sheet: "CSV", row: 2 }
};
function report(
  overrides: Partial<MetricCsvImportResponse> = {}
): MetricCsvImportResponse {
  return {
    dryRun: true,
    summary: {
      total: 1,
      created: 1,
      overwritten: 0,
      skipped: 0,
      protected: 0,
      invalid: 0
    },
    results: [row],
    rowErrors: [],
    previewToken: "current-preview-token",
    blocked: false,
    ...overrides
  };
}
async function upload(workbook: ImportWorkbook = parseMetricCsv(source)) {
  vi.mocked(parseMetricFile).mockReturnValueOnce({
    promise: Promise.resolve({ ...workbook, fingerprint: "file-fingerprint" }),
    cancel: vi.fn()
  });
  fireEvent.change(screen.getByTestId("metric-csv-file-input"), {
    target: { files: [new File([source], "metrics.csv", { type: "text/csv" })] }
  });
  await waitFor(() =>
    expect(
      screen.getByRole("combobox", { name: "指标名称来源列" })
    ).toHaveValue("1")
  );
}
function setup(onImported = vi.fn().mockResolvedValue(undefined)) {
  render(
    <MetricImportModal
      open
      onClose={vi.fn()}
      onImported={onImported}
      domains={[{ domain: "sales", display_name: "销售", count: 1 }]}
    />
  );
  return onImported;
}
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
});
describe("指标导入预检与最终确认", () => {
  it("使用规范化行保留源位置；策略变化使旧预检立即失效", async () => {
    vi.mocked(importMetricsCsvApi).mockResolvedValue(report());
    setup();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    expect(
      await screen.findByRole("button", { name: "确认导入（1 条）" })
    ).not.toHaveAttribute("aria-disabled", "true");
    expect(importMetricsCsvApi).toHaveBeenCalledWith(
      expect.objectContaining({
        dryRun: true,
        conflictPolicy: "skip",
        allowPartial: false,
        rows: [
          expect.objectContaining({
            source: expect.objectContaining({
              row: 2,
              columns: expect.objectContaining({
                domain: { column: 3, address: "C2" }
              })
            })
          })
        ]
      })
    );
    fireEvent.change(
      screen.getByRole("combobox", { name: "已有指标冲突策略" }),
      { target: { value: "overwrite_draft_only" } }
    );
    expect(
      screen.queryByRole("button", { name: /确认导入/ })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预检变更" })).toBeEnabled();
  });
  it("仅有已有/受保护冲突时仍可确认，并返回 0 写入回执", async () => {
    const skipped = {
      ...row,
      action: "skip" as const,
      reason: "指标已存在，按策略跳过"
    };
    vi.mocked(importMetricsCsvApi)
      .mockResolvedValueOnce(
        report({
          summary: {
            total: 1,
            created: 0,
            overwritten: 0,
            skipped: 1,
            protected: 0,
            invalid: 0
          },
          results: [skipped]
        })
      )
      .mockResolvedValueOnce(
        report({
          dryRun: false,
          summary: {
            total: 1,
            created: 0,
            overwritten: 0,
            skipped: 1,
            protected: 0,
            invalid: 0
          },
          results: [{ ...skipped, writeStatus: "not_written" as const }]
        })
      );
    setup();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    const confirm = await screen.findByRole("button", {
      name: "确认导入（0 条）"
    });
    expect(confirm).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirm);
    await waitFor(() => expect(importMetricsCsvApi).toHaveBeenCalledTimes(2));
    expect(importMetricsCsvApi).toHaveBeenLastCalledWith(
      expect.objectContaining({ dryRun: false })
    );
  });
  it("本地行错默认阻断；看完报告显式有效行策略后必须重新预检", async () => {
    const book = parseMetricCsv(
      source + "新成交额,revenue_new,sales,,新口径,,李敏\n"
    );
    book.selectedSheet!.cells.find((cell) => cell.address === "F2")!.kind =
      "number";
    const goodRow = {
      ...row,
      row: 3,
      id: "sales.revenue_new",
      display_name: "新成交额",
      source: { sheet: "CSV", row: 3 }
    };
    vi.mocked(importMetricsCsvApi).mockResolvedValue(
      report({ results: [goodRow] })
    );
    setup();
    await upload(book);
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    expect(
      await screen.findByRole("button", { name: "确认导入（1 条）" })
    ).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/字段只接受文本/)).toBeInTheDocument();
    expect(screen.getByText("CSV / F2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认导入（1 条）" }));
    expect(importMetricsCsvApi).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("checkbox", { name: /已查看全部行错误/ }));
    expect(
      screen.queryByRole("button", { name: /确认导入/ })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    expect(
      await screen.findByRole("button", { name: "确认导入（1 条）" })
    ).not.toHaveAttribute("aria-disabled", "true");
    expect(importMetricsCsvApi).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dryRun: true,
        allowPartial: true,
        rows: [expect.objectContaining({ name: "revenue_new" })]
      })
    );
  });
  it("正式提交无回执时旧确认作废，候选锁定，刷新核对成功后才能重新预检", async () => {
    vi.mocked(importMetricsCsvApi)
      .mockResolvedValueOnce(report())
      .mockRejectedValueOnce(new Error("network response lost"));
    const refreshed = setup();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "确认导入（1 条）" })
    );
    expect(await screen.findByText(/导入结果待核对/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /确认导入/ })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "业务域来源列" })
    ).toBeDisabled();
    expect(screen.getByTestId("metric-csv-file-input")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "刷新清单核对" }));
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByRole("button", { name: "预检变更" })
    ).toBeEnabled();
    expect(importMetricsCsvApi).toHaveBeenCalledTimes(2);
  });
  it("stale错误即使附新报告也不复用其token，部分写入回执刷新列表且保留故障说明", async () => {
    const partial = report({
      dryRun: false,
      receipt: {
        writtenIds: ["sales.revenue"],
        failedIds: ["service.failed"],
        pendingIds: [],
        failedDomain: "service"
      }
    });
    const failure = new ApiError({
      code: "METRIC_IMPORT_WRITE_FAILED",
      message: "部分指标写入失败，请按实际回执核对。",
      detail: { report: partial }
    });
    failure.httpStatus = 500;
    vi.mocked(importMetricsCsvApi)
      .mockResolvedValueOnce(report())
      .mockRejectedValueOnce(failure);
    const refreshed = setup();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "确认导入（1 条）" })
    );
    expect(await screen.findByText(/导入未全部完成/)).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledTimes(1);
    const closeButtons = screen.getAllByRole("button", { name: "关闭" });
    expect(closeButtons).toHaveLength(2);
    expect(closeButtons.some((button) => button.textContent?.trim() === "关闭")).toBe(true);
    expect(
      screen.queryByRole("button", { name: /确认导入/ })
    ).not.toBeInTheDocument();
  });
  it("服务端stale报告仅供核对，仍需显式重新预检", async () => {
    const failure = new ApiError({
      code: "METRIC_IMPORT_PREVIEW_STALE",
      message: "候选发生变化，请重新预检。",
      detail: { report: report({ previewToken: "do-not-reuse" }) }
    });
    failure.httpStatus = 409;
    vi.mocked(importMetricsCsvApi)
      .mockResolvedValueOnce(report())
      .mockRejectedValueOnce(failure);
    setup();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "预检变更" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "确认导入（1 条）" })
    );
    expect(
      await screen.findByText("候选发生变化，请重新预检。")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /确认导入/ })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预检变更" })).toBeEnabled();
  });
});

it("按域和源行显示实际进度，并把原操作号交给回执查询", async () => {
  const onInterrupted = vi.fn();
  const operationId = "confirmed-operation-1";
  vi.mocked(importMetricsCsvApi)
    .mockResolvedValueOnce(report())
    .mockResolvedValueOnce(report({
      dryRun:false,
      operation_id:operationId,
      partial_io_receipt:{
        written_domains:["finance"],failed_domains:["sales"],pending_domains:["support"],
        rows:[{id:row.id,row:row.row,action:row.action,domain:row.domain,writeStatus:"failed"}]
      },
      results:[{...row,writeStatus:"failed"}]
    }));
  render(<MetricImportModal open onClose={vi.fn()} onImported={vi.fn().mockResolvedValue(undefined)}
    onInterrupted={onInterrupted} domains={[{domain:"sales",display_name:"销售",count:1}]}/>);
  await upload();
  fireEvent.click(screen.getByRole("button",{name:"预检变更"}));
  fireEvent.click(await screen.findByRole("button",{name:"确认导入（1 条）"}));
  expect(await screen.findByText(operationId)).toBeVisible();
  expect(screen.getByText("写入失败")).toBeVisible();
  expect(screen.getByText("4. 导入未全部完成，请核对实际回执")).toBeVisible();
  expect(screen.getByText(/请勿整批重试/)).toBeVisible();
  expect(onInterrupted).toHaveBeenCalledWith(operationId);
  expect(screen.queryByRole("button",{name:/确认导入/})).not.toBeInTheDocument();
});
