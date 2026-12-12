import { useState, type ChangeEvent } from "react";
import { Download, Upload } from "lucide-react";
import {
  buildMetricCsvTemplate,
  importMetricsCsvApi,
  type MetricCsvImportPolicy,
  type MetricCsvImportResponse
} from "../../lib/metrics-api";
import { userFacingApiErrorMessage } from "../../lib/apiClient";
import { Button, ModalDialog, StatusPill } from "../ui";

export type MetricImportModalProps = {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
};

const ACTION_META: Record<
  MetricCsvImportResponse["results"][number]["action"],
  { label: string; tone: "success" | "info" | "neutral" | "warning" | "danger" }
> = {
  create: { label: "新建草稿", tone: "success" },
  overwrite: { label: "覆盖草稿", tone: "info" },
  skip: { label: "跳过已有", tone: "neutral" },
  protected: { label: "受保护（已认证）", tone: "warning" },
  invalid: { label: "校验失败", tone: "danger" }
};

export function MetricImportModal({ open, onClose, onImported }: MetricImportModalProps) {
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [conflictPolicy, setConflictPolicy] = useState<MetricCsvImportPolicy>("skip");
  const [preview, setPreview] = useState<MetricCsvImportResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const resetAndClose = () => {
    setCsvText("");
    setFileName(null);
    setPreview(null);
    setErrorMessage(null);
    onClose();
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([buildMetricCsvTemplate()], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "lucy-metrics-template.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setPreview(null);
    setFileName(file.name);
    const text = await file.text();
    setCsvText(text);
  };

  const handlePreview = async () => {
    if (!csvText.trim()) {
      setErrorMessage("请先上传 CSV 文件或粘贴 CSV 内容。");
      return;
    }
    setErrorMessage(null);
    setLoadingPreview(true);
    try {
      const result = await importMetricsCsvApi({
        csv: csvText,
        dryRun: true,
        conflictPolicy
      });
      setPreview(result);
    } catch (error) {
      setErrorMessage(userFacingApiErrorMessage(error));
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCommit = async () => {
    if (!csvText.trim()) return;
    setErrorMessage(null);
    setCommitting(true);
    try {
      await importMetricsCsvApi({
        csv: csvText,
        dryRun: false,
        conflictPolicy
      });
      await onImported();
      resetAndClose();
    } catch (error) {
      setErrorMessage(userFacingApiErrorMessage(error));
    } finally {
      setCommitting(false);
    }
  };

  const actionableCount = preview ? preview.summary.created + preview.summary.overwritten : 0;

  return (
    <ModalDialog
      open={open}
      onClose={resetAndClose}
      size="lg"
      data-testid="metric-import-modal"
      title="批量导入指标（CSV）"
      description="导入的指标默认存为「草稿 · 未绑表」，已有「已认证」或「已废弃」指标受保护不会被覆盖（单次上限 500 行 / 2 MiB）。"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="secondary" size="sm" onClick={handleDownloadTemplate}>
            <Download className="h-3.5 w-3.5" />
            下载 CSV 模板（UTF-8）
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={loadingPreview || committing} onClick={resetAndClose}>
              取消
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={loadingPreview}
              disabled={!csvText.trim() || committing}
              onClick={handlePreview}
              data-testid="metric-csv-preview-btn"
            >
              预检变更
            </Button>
            {preview ? (
              <Button
                variant="primary"
                size="sm"
                loading={committing}
                disabled={actionableCount === 0 || loadingPreview}
                onClick={handleCommit}
                data-testid="metric-csv-commit-btn"
              >
                确认导入（{actionableCount} 条）
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {errorMessage ? (
          <div
            role="alert"
            className="rounded-md border border-danger-strong/40 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
          >
            {errorMessage}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-default bg-bg-muted/40 p-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-fg-default">
            <Upload className="h-4 w-4 text-fg-muted" />
            <span>{fileName ? `已选文件：${fileName}` : "选择本地 CSV 文件"}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={handleFileChange}
              data-testid="metric-csv-file-input"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <span>同名草稿冲突策略：</span>
            <select
              className="pl-input h-8 text-xs"
              value={conflictPolicy}
              onChange={(e) => {
                setConflictPolicy(e.target.value as MetricCsvImportPolicy);
                setPreview(null);
              }}
            >
              <option value="skip">跳过已有指标</option>
              <option value="overwrite_draft_only">仅覆盖草稿（保护已认证）</option>
            </select>
          </label>
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
          <span>CSV 内容（可直接粘贴或由上方文件填充）</span>
          <textarea
            className="pl-input min-h-28 py-2 font-mono text-xs"
            value={csvText}
            placeholder="指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人"
            onChange={(e) => {
              setCsvText(e.target.value);
              setPreview(null);
            }}
            data-testid="metric-csv-textarea"
          />
        </label>

        {preview ? (
          <div className="flex flex-col gap-2" data-testid="metric-csv-preview-result">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusPill tone="neutral">共 {preview.summary.total} 行</StatusPill>
              <StatusPill tone="success">新建 {preview.summary.created}</StatusPill>
              {preview.summary.overwritten > 0 ? (
                <StatusPill tone="info">覆盖草稿 {preview.summary.overwritten}</StatusPill>
              ) : null}
              {preview.summary.skipped > 0 ? (
                <StatusPill tone="neutral">跳过 {preview.summary.skipped}</StatusPill>
              ) : null}
              {preview.summary.protected > 0 ? (
                <StatusPill tone="warning">受保护 {preview.summary.protected}</StatusPill>
              ) : null}
              {preview.summary.invalid > 0 ? (
                <StatusPill tone="danger">校验失败 {preview.summary.invalid}</StatusPill>
              ) : null}
            </div>

            <div className="max-h-56 overflow-auto rounded-md border border-border-default">
              <table className="pl-data-grid w-full text-left text-xs">
                <thead className="border-b border-border-default bg-bg-muted/50 text-fg-muted">
                  <tr>
                    <th className="px-2.5 py-1.5">行号</th>
                    <th className="px-2.5 py-1.5">指标名称</th>
                    <th className="px-2.5 py-1.5">标识</th>
                    <th className="px-2.5 py-1.5">处理动作</th>
                    <th className="px-2.5 py-1.5">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {preview.results.map((row) => {
                    const meta = ACTION_META[row.action];
                    return (
                      <tr key={`${row.row}-${row.id}`}>
                        <td className="px-2.5 py-1.5 font-mono text-fg-muted">{row.row}</td>
                        <td className="px-2.5 py-1.5 text-fg-default">{row.display_name || "—"}</td>
                        <td className="px-2.5 py-1.5 font-mono text-fg-muted" translate="no">
                          {row.id || "—"}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <StatusPill tone={meta.tone} size="xs">
                            {meta.label}
                          </StatusPill>
                        </td>
                        <td className="px-2.5 py-1.5 text-fg-muted">{row.reason ?? "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </ModalDialog>
  );
}
