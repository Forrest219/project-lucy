import {
  IMPORT_LIMITS,
  MetricImportError,
  type ImportWorkbook
} from "./metric-import";
export function parseMetricFile(
  file: File,
  selectedSheet?: string
): { promise: Promise<ImportWorkbook>; cancel: () => void } {
  let worker: Worker | undefined;
  let rejectTask: ((reason: Error) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled = false;
  const cleanup = () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
  };
  const promise = new Promise<ImportWorkbook>((resolve, reject) => {
    rejectTask = reject;
    if (file.size > IMPORT_LIMITS.fileBytes) {
      reject(
        new MetricImportError(
          "METRIC_IMPORT_LIMIT_EXCEEDED",
          "文件超过 10 MiB 上限，请拆小工作簿后重试。",
          "fileBytes"
        )
      );
      return;
    }
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      reject(
        new MetricImportError(
          "METRIC_IMPORT_FILE_UNSUPPORTED",
          "仅支持原生 .xlsx 与 UTF-8 CSV，请另存为 .xlsx 或下载模板重填。"
        )
      );
      return;
    }
    timer = setTimeout(() => {
      cleanup();
      reject(
        new MetricImportError(
          "METRIC_IMPORT_WORKBOOK_INVALID",
          "解析超时，已停止处理。请拆小文件或复制数据到模板后重试。"
        )
      );
    }, 30000);
    void file
      .arrayBuffer()
      .then((bytes) => {
        if (cancelled) return;
        worker = new Worker(
          new URL("./metric-import.worker.ts", import.meta.url),
          { type: "module" }
        );
        worker.onmessage = (
          event: MessageEvent<{
            ok: boolean;
            workbook?: ImportWorkbook;
            error?: { code: string; message: string; limitKind?: string };
          }>
        ) => {
          cleanup();
          if (event.data.ok && event.data.workbook)
            resolve(event.data.workbook);
          else
            reject(
              new MetricImportError(
                event.data.error?.code ?? "METRIC_IMPORT_WORKBOOK_INVALID",
                event.data.error?.message ?? "解析失败，请下载模板后重试。",
                event.data.error?.limitKind
              )
            );
        };
        worker.onerror = () => {
          cleanup();
          reject(
            new MetricImportError(
              "METRIC_IMPORT_WORKBOOK_INVALID",
              "解析任务意外停止，请重新选择文件或下载模板重试。"
            )
          );
        };
        worker.postMessage({ fileName: file.name, bytes, selectedSheet }, [
          bytes
        ]);
      })
      .catch(() => {
        cleanup();
        reject(
          new MetricImportError(
            "METRIC_IMPORT_WORKBOOK_INVALID",
            "无法读取文件，请重新选择本地文件或下载模板重试。"
          )
        );
      });
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      cleanup();
      rejectTask?.(
        new MetricImportError(
          "METRIC_IMPORT_CANCELLED",
          "已取消解析，未提交导入。"
        )
      );
    }
  };
}
