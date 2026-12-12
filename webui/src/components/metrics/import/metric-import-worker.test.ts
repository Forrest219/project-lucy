import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMetricFile } from "./metric-import-worker";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("指标解析任务生命周期", () => {
  it("读取超时后迟到arrayBuffer不能创建worker", async () => {
    vi.useFakeTimers();
    const worker = vi.fn();
    vi.stubGlobal("Worker", worker);
    let resolveRead!: (bytes: ArrayBuffer) => void;
    const pending = new Promise<ArrayBuffer>((resolve) => {
      resolveRead = resolve;
    });
    const task = parseMetricFile({
      name: "metrics.xlsx",
      size: 10,
      arrayBuffer: () => pending
    } as File);
    const rejection = expect(task.promise).rejects.toThrow("解析超时");
    await vi.advanceTimersByTimeAsync(30000);
    await rejection;
    resolveRead(new ArrayBuffer(10));
    await Promise.resolve();
    await Promise.resolve();
    expect(worker).not.toHaveBeenCalled();
  });
  it("取消读取后不启动worker，明确未提交导入", async () => {
    const worker = vi.fn();
    vi.stubGlobal("Worker", worker);
    let resolveRead!: (bytes: ArrayBuffer) => void;
    const file = {
      name: "metrics.csv",
      size: 10,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveRead = resolve;
        })
    } as File;
    const task = parseMetricFile(file);
    const rejection = expect(task.promise).rejects.toThrow("未提交导入");
    task.cancel();
    await rejection;
    resolveRead(new ArrayBuffer(10));
    await Promise.resolve();
    await Promise.resolve();
    expect(worker).not.toHaveBeenCalled();
  });
  it("读取前拒绝超过10MiB文件", async () => {
    const read = vi.fn();
    const task = parseMetricFile({
      name: "large.xlsx",
      size: IMPORT_LIMIT,
      arrayBuffer: read
    } as unknown as File);
    await expect(task.promise).rejects.toThrow("10 MiB");
    expect(read).not.toHaveBeenCalled();
  });
});
const IMPORT_LIMIT = 10 * 1024 * 1024 + 1;
