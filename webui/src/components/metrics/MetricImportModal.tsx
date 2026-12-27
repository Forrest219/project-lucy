import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Download, Upload, X } from "lucide-react";
import {
  importMetricsCsvApi,
  type MetricCsvImportPolicy,
  type MetricCsvImportResponse,
  type MetricDomainSummary
} from "../../lib/metrics-api";
import { ApiError, userFacingApiErrorMessage } from "../../lib/apiClient";
import { Button, ModalDialog, StatusPill } from "../ui";
import {
  IMPORT_FIELDS,
  assertImportRequestBudget,
  columnLabel,
  csvTemplate,
  headerCells,
  mapImportSheet,
  rawDomainValues,
  suggestMapping,
  type ColumnMapping,
  type ImportIssue,
  type ImportWorkbook
} from "./import/metric-import";
import { importContentFingerprint } from "./import/metric-import-fingerprint";
import { parseMetricFile } from "./import/metric-import-worker";
import { METRIC_DOMAIN_RE } from "../../../shared/metric-schema";

export type MetricImportModalProps = {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
  onInterrupted?: (operationId:string) => void;
  domains?: MetricDomainSummary[];
};
const ACTION_META: Record<
  MetricCsvImportResponse["results"][number]["action"],
  { label: string; tone: "success" | "info" | "neutral" | "warning" | "danger" }
> = {
  create: { label: "新建草稿", tone: "success" },
  overwrite: { label: "覆盖草稿", tone: "info" },
  skip: { label: "跳过已有", tone: "neutral" },
  protected: { label: "受保护", tone: "warning" },
  invalid: { label: "校验失败", tone: "danger" }
};
function saveDownload(bytes: BlobPart, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
function contextDigest(value: unknown): string {
  return importContentFingerprint(
    new TextEncoder().encode(JSON.stringify(value))
  );
}

export function MetricImportModal({
  open,
  onClose,
  onImported,
  onInterrupted,
  domains = []
}: MetricImportModalProps) {
  const [csvText, setCsvText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [workbook, setWorkbook] = useState<ImportWorkbook | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [ignoredConfirmed, setIgnoredConfirmed] = useState(false);
  const [domainOverrides, setDomainOverrides] = useState<
    Record<string, string>
  >({});
  const [conflictPolicy, setConflictPolicy] =
    useState<MetricCsvImportPolicy>("skip");
  const [allowPartial, setAllowPartial] = useState(false);
  const [preview, setPreview] = useState<MetricCsvImportResponse | null>(null);
  const [receipt, setReceipt] = useState<MetricCsvImportResponse | null>(null);
  const [parsing, setParsing] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const [errorReport, setErrorReport] =
    useState<MetricCsvImportResponse | null>(null);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [issuesViewed, setIssuesViewed] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const operation = useRef(0);
  const parserTask = useRef<ReturnType<typeof parseMetricFile> | null>(null);
  const contextRef = useRef<string | null>(null);
  const sheet = workbook?.selectedSheet;
  const headers = useMemo(() => (sheet ? headerCells(sheet) : []), [sheet]);
  const mapped = useMemo(
    () =>
      sheet
        ? mapImportSheet(sheet, mapping, ignoredConfirmed, domainOverrides)
        : null,
    [sheet, mapping, ignoredConfirmed, domainOverrides]
  );
  const domainValues = useMemo(
    () => (sheet ? rawDomainValues(sheet, mapping) : []),
    [sheet, mapping]
  );
  const busy = parsing || loadingPreview || committing;
  const invalidate = (clearIssues = true) => {
    operation.current += 1;
    setPreview(null);
    setReceipt(null);
    setErrorReport(null);
    contextRef.current = null;
    setErrorMessage(null);
    if (clearIssues) setIssuesViewed(false);
  };
  const cancelParsing = () => {
    operation.current += 1;
    parserTask.current?.cancel();
    parserTask.current = null;
    setParsing(false);
  };
  const resetAndClose = () => {
    if (committing) return;
    cancelParsing();
    setCsvText("");
    setFile(null);
    setWorkbook(null);
    setMapping({});
    setDomainOverrides({});
    setIgnoredConfirmed(false);
    setConflictPolicy("skip");
    setAllowPartial(false);
    setPreview(null);
    setReceipt(null);
    setErrorReport(null);
    setOutcomeUnknown(false);
    setIssuesViewed(false);
    setLoadingPreview(false);
    setErrorMessage(null);
    onClose();
  };
  useEffect(
    () => () => {
      operation.current += 1;
      parserTask.current?.cancel();
    },
    []
  );
  useEffect(() => {
    if (!open) {
      operation.current += 1;
      parserTask.current?.cancel();
      parserTask.current = null;
      setParsing(false);
      setLoadingPreview(false);
    }
  }, [open]);

  const readFile = async (nextFile: File, selectedSheet?: string) => {
    cancelParsing();
    invalidate();
    const epoch = operation.current;
    setFile(nextFile);
    setWorkbook(null);
    setMapping({});
    setIgnoredConfirmed(false);
    setDomainOverrides({});
    setAllowPartial(false);
    setParsing(true);
    const task = parseMetricFile(nextFile, selectedSheet);
    parserTask.current = task;
    try {
      const parsed = await task.promise;
      if (epoch !== operation.current) return;
      setWorkbook(parsed);
      if (parsed.selectedSheet)
        setMapping(suggestMapping(parsed.selectedSheet));
    } catch (error) {
      if (epoch === operation.current)
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "文件解析失败，请下载模板后重试。"
        );
    } finally {
      if (epoch === operation.current) {
        setParsing(false);
        parserTask.current = null;
      }
    }
  };
  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextFile = event.target.files?.[0];
    event.target.value = "";
    if (!nextFile) return;
    setCsvText("");
    void readFile(nextFile);
  };
  const downloadXlsx = async () => {
    setTemplateLoading(true);
    setErrorMessage(null);
    try {
      const { buildMetricXlsxTemplate } = await import("./import/metric-xlsx");
      const bytes = buildMetricXlsxTemplate(domains);
      saveDownload(
        bytes.slice().buffer,
        "lucy-metrics-template.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
    } catch {
      setErrorMessage("Excel 模板生成失败，请重试或下载 CSV 模板。");
    } finally {
      setTemplateLoading(false);
    }
  };
  const payload = async () => {
    if (!file || !sheet || !mapped || mapped.structuralError)
      throw new Error("请先选择文件、工作表并完成列映射。");
    const contextFingerprint = contextDigest({
      revision: operation.current,
      file:
        workbook?.fingerprint ??
        `${file.name}:${file.size}:${file.lastModified}`,
      sheet: sheet.name,
      mapping,
      domainOverrides,
      ignoredConfirmed,
      rows: mapped.rows,
      conflictPolicy,
      allowPartial
    });
    return {
      rows: mapped.rows,
      conflictPolicy,
      allowPartial,
      contextFingerprint
    };
  };
  const handlePreview = async () => {
    if (!mapped || mapped.structuralError || busy || outcomeUnknown) return;
    setIssuesViewed(true);
    setPreview(null);
    setReceipt(null);
    setErrorReport(null);
    contextRef.current = null;
    setErrorMessage(null);
    if (!mapped.rows.length) {
      setErrorMessage(
        "当前没有可导入的有效指标，请修复下方逐行问题后重新预检。"
      );
      return;
    }
    const epoch = operation.current;
    setLoadingPreview(true);
    try {
      const request = await payload();
      if (epoch !== operation.current) return;
      const body = { ...request, dryRun: true };
      assertImportRequestBudget(body);
      const result = await importMetricsCsvApi(body);
      if (epoch !== operation.current) return;
      setPreview(result);
      contextRef.current = request.contextFingerprint;
    } catch (error) {
      if (epoch === operation.current)
        setErrorMessage(userFacingApiErrorMessage(error));
    } finally {
      if (epoch === operation.current) setLoadingPreview(false);
    }
  };
  const handleCommit = async () => {
    if (
      !preview?.previewToken ||
      !mapped ||
      (!allowPartial && mapped.issues.length) ||
      preview.blocked ||
      busy ||
      receipt
    )
      return;
    setCommitting(true);
    setErrorMessage(null);
    let submitted = false;
    try {
      const request = await payload();
      if (request.contextFingerprint !== contextRef.current) {
        setPreview(null);
        throw new Error("导入内容已变化，请重新预检后确认。");
      }
      const body = {
        ...request,
        dryRun: false,
        previewToken: preview.previewToken
      };
      assertImportRequestBudget(body);
      submitted = true;
      const result = preview.preview ? await importMetricsCsvApi(body, preview.preview) : await importMetricsCsvApi(body);
      if (result.partial_io_receipt && result.operation_id) onInterrupted?.(result.operation_id);
      setReceipt(result);
      setPreview(null);
      contextRef.current = null;
      try {
        await onImported();
      } catch {
        setErrorMessage(
          result.partial_io_receipt ? "请关闭弹窗核实操作状态，勿重复导入。" :
          "导入已完成，但列表刷新失败。请关闭弹窗后刷新列表核对，不要重复提交。"
        );
      }
    } catch (error) {
      setPreview(null);
      contextRef.current = null;
      let hasReceipt = false;
      if (error instanceof ApiError) {
        const detail = error.detail as
          | { report?: MetricCsvImportResponse }
          | undefined;
        if (detail?.report?.receipt) {
          hasReceipt = true;
          setReceipt(detail.report);
          try {
            await onImported();
          } catch {
            setErrorMessage(
              "已收到部分写入回执，但清单刷新失败。请关闭后刷新列表，按实际回执核对，勿整批重试。"
            );
          }
        } else if (detail?.report)
          setErrorReport({ ...detail.report, previewToken: "" });
        if (error.code === "METRIC_IMPORT_PREVIEW_STALE") {
          setPreview(null);
          contextRef.current = null;
        }
      }
      const uncertain =
        submitted &&
        !hasReceipt &&
        (!(error instanceof ApiError) ||
          !error.httpStatus ||
          error.httpStatus >= 500);
      setOutcomeUnknown(uncertain);
      setErrorMessage(
        uncertain
          ? "导入结果待核对。请刷新清单核对，勿重复提交。" + (preview.preview ? " 操作号 " + preview.preview.operation_id : "")
          : userFacingApiErrorMessage(error)
      );
    } finally {
      setCommitting(false);
    }
  };
  const currentReport = receipt ?? preview ?? errorReport;
  const issues: ImportIssue[] = issuesViewed
    ? [...(mapped?.issues ?? []), ...(currentReport?.rowErrors ?? [])]
    : [];
  const actionable = preview
    ? preview.summary.created + preview.summary.overwritten
    : 0;
  const canPreview = Boolean(
    mapped && !mapped.structuralError && !busy && !receipt && !outcomeUnknown
  );
  const blockedReason = !preview?.previewToken
    ? "请先完成最新预检。"
    : !allowPartial && (mapped?.issues.length ?? 0) > 0
      ? "存在行错误，请修复或显式选择仅导入有效行后重新预检。"
      : preview.blocked
        ? "服务端预检未通过，请修复逐行问题后重新预检。"
          : undefined;
  const step = receipt ? 4 : currentReport || issuesViewed ? 3 : sheet ? 2 : 1;

  return (
    <ModalDialog
      open={open}
      onClose={resetAndClose}
      size="lg"
      data-testid="metric-import-modal"
      title="导入 Excel / CSV 指标"
      description="导入后为「草稿 · 未绑表」。7 列、4 项必填，最多 500 行；原始文件上限 10 MiB，规范化请求上限 2 MiB。已认证和已废弃指标始终受保护。"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={committing}
            onClick={resetAndClose}
          >
            {receipt || outcomeUnknown ? "关闭" : "取消"}
          </Button>
          {outcomeUnknown ? (
            <Button
              variant="primary"
              size="sm"
              loading={loadingPreview}
              onClick={async () => {
                setLoadingPreview(true);
                try {
                  await onImported();
                  setOutcomeUnknown(false);
                  setErrorMessage(
                    "清单已刷新，请核对实际指标。需要继续时重新预检，不会复用旧确认。"
                  );
                } catch {
                  setErrorMessage(
                    "清单刷新失败，请关闭弹窗后刷新页面核对，勿重复提交导入。"
                  );
                } finally {
                  setLoadingPreview(false);
                }
              }}
            >
              刷新清单核对
            </Button>
          ) : receipt ? (
            <Button variant="primary" size="sm" onClick={resetAndClose}>
              完成
            </Button>
          ) : (
            <>
              <Button
                variant={preview ? "secondary" : "primary"}
                size="sm"
                loading={loadingPreview}
                disabled={!canPreview}
                onClick={handlePreview}
                data-testid="metric-csv-preview-btn"
              >
                {preview ? "重新预检" : "预检变更"}
              </Button>
              {preview ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={committing}
                  disabled={loadingPreview || parsing}
                  disabledReason={blockedReason}
                  onClick={handleCommit}
                  data-testid="metric-csv-commit-btn"
                >
                  确认导入（{actionable} 条）
                </Button>
              ) : null}
            </>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <ol
          className="flex flex-wrap items-center gap-3 text-xs text-fg-muted"
          aria-label="指标导入步骤"
        >
          {["选择文件", "工作表与列映射", "逐行预检", "确认导入"].map(
            (label, index) => (
              <li
                key={label}
                aria-current={index + 1 === step ? "step" : undefined}
                className={
                  index + 1 === step ? "font-medium text-fg-default" : ""
                }
              >
                {index + 1}. {label}
              </li>
            )
          )}
        </ol>
        {errorMessage ? (
          <div
            role="alert"
            className="rounded-md border border-danger-strong/40 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
          >
            {errorMessage}
          </div>
        ) : null}
        <section
          className="flex flex-col gap-3 rounded-md border border-border-default p-3"
          aria-label="选择指标文件"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">1. 选择文件</span>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={templateLoading}
                disabled={busy}
                onClick={downloadXlsx}
              >
                <Download className="h-3.5 w-3.5" />
                下载 Excel 模板
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  saveDownload(
                    csvTemplate(),
                    "lucy-metrics-template.csv",
                    "text/csv;charset=utf-8"
                  )
                }
              >
                <Download className="h-3.5 w-3.5" />
                下载 CSV 模板
              </Button>
            </div>
          </div>
          <p className="text-xs text-fg-muted">
            必填：指标名称、业务域、口径说明、负责人。填写区域使用文本格式；英文标识可生成，预检时需核对。仅支持{" "}
            <code translate="no">.xlsx</code> 与 UTF-8{" "}
            <code translate="no">.csv</code>。
          </p>
          <label className="flex flex-wrap cursor-pointer items-center gap-2 rounded-md border border-border-default bg-bg-subtle p-3 text-sm">
            <Upload className="h-4 w-4 text-fg-muted" />
            <span>选择本地文件</span>
            {file ? (
              <code className="break-all text-xs text-fg-muted" translate="no">
                {file.name}
              </code>
            ) : null}
            <input
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="min-w-0 max-w-full text-xs"
              disabled={
                committing ||
                loadingPreview ||
                outcomeUnknown ||
                Boolean(receipt)
              }
              onChange={handleFileChange}
              data-testid="metric-csv-file-input"
            />
          </label>
          {parsing ? (
            <div
              className="flex items-center justify-between gap-2 text-xs"
              role="status"
            >
              <span>正在检查文件并解析工作表…</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  cancelParsing();
                  setErrorMessage("已取消解析，未提交导入。可重新选择文件。");
                }}
              >
                <X className="h-3.5 w-3.5" />
                取消解析
              </Button>
            </div>
          ) : null}
          <details>
            <summary className="cursor-pointer text-xs text-fg-muted">
              兼容 CSV 文本粘贴
            </summary>
            <div className="mt-2 flex flex-col gap-2">
              <label className="flex flex-col gap-1 text-xs">
                <span>CSV 内容</span>
                <textarea
                  className="pl-input min-h-24 font-mono text-xs"
                  translate="no"
                  value={csvText}
                  disabled={
                    committing ||
                    loadingPreview ||
                    outcomeUnknown ||
                    Boolean(receipt)
                  }
                  placeholder="指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人"
                  onChange={(event) => {
                    cancelParsing();
                    invalidate();
                    setWorkbook(null);
                    setFile(null);
                    setCsvText(event.target.value);
                  }}
                  data-testid="metric-csv-textarea"
                />
              </label>
              <Button
                variant="secondary"
                size="sm"
                className="self-start"
                disabled={!csvText.trim() || busy}
                onClick={() =>
                  void readFile(
                    new File([csvText], "pasted-metrics.csv", {
                      type: "text/csv"
                    })
                  )
                }
              >
                解析 CSV 内容
              </Button>
            </div>
          </details>
        </section>
        {workbook ? (
          <section
            className="flex flex-col gap-3 rounded-md border border-border-default p-3"
            aria-label="工作表与列映射"
          >
            <h3 className="text-sm font-medium">2. 工作表与列映射</h3>
            <label className="flex flex-col gap-1 text-xs">
              <span>仅导入一个可见工作表</span>
              <select
                className="pl-input"
                value={sheet?.name ?? ""}
                disabled={busy || outcomeUnknown || Boolean(receipt)}
                onChange={(event) => {
                  if (file && event.target.value)
                    void readFile(file, event.target.value);
                }}
                aria-label="导入工作表"
              >
                <option value="" disabled>
                  请选择可见工作表
                </option>
                {workbook.sheets
                  .filter((item) => !item.hidden)
                  .map((item) => (
                    <option key={item.path} value={item.name}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
            <p className="text-xs text-fg-muted">
              表头固定为第 1
              行，不自动合并其他工作表。标题行、空表头或合并表头请先复制到模板后重填。
            </p>
            {sheet ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  {IMPORT_FIELDS.map((field) => (
                    <label
                      key={field.key}
                      className="flex min-w-0 flex-col gap-1 text-xs"
                    >
                      <span>
                        {field.label}
                        {field.required ? " *" : "（可选）"}
                      </span>
                      <select
                        className="pl-input min-w-0"
                        value={mapping[field.key] ?? ""}
                        disabled={busy || outcomeUnknown || Boolean(receipt)}
                        aria-label={`${field.label}来源列`}
                        onChange={(event) => {
                          invalidate();
                          setIgnoredConfirmed(false);
                          setAllowPartial(false);
                          setMapping((current) => ({
                            ...current,
                            [field.key]: event.target.value
                              ? Number(event.target.value)
                              : undefined
                          }));
                        }}
                      >
                        <option value="">
                          {field.required ? "请选择来源列" : "不映射"}
                        </option>
                        {headers.map((header) => (
                          <option key={header.column} value={header.column}>
                            {columnLabel(header.column)}：
                            {header.value || "（空表头）"}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                {mapped?.ignoredColumns.length ? (
                  <label className="flex items-start gap-2 text-xs text-fg-muted">
                    <input
                      type="checkbox"
                      checked={ignoredConfirmed}
                      disabled={busy || outcomeUnknown || Boolean(receipt)}
                      onChange={(event) => {
                        invalidate();
                        setIgnoredConfirmed(event.target.checked);
                      }}
                    />
                    <span>
                      确认忽略未映射列：
                      <span translate="no">
                        {mapped.ignoredColumns
                          .map(
                            (column) =>
                              `${columnLabel(column)}（${headers[column - 1]?.value || "空表头"}）`
                          )
                          .join("、")}
                      </span>
                      。这些列不参与指标校验和导入。
                    </span>
                  </label>
                ) : null}
                {domainValues.some(
                  (value) =>
                    !METRIC_DOMAIN_RE.test(value) ||
                    domainOverrides[value] !== undefined
                ) ? (
                  <div className="flex flex-col gap-2 rounded-md bg-bg-muted p-3 text-xs">
                    <p>
                      旧业务域需明确选择规范标识，不会自动猜测或写为默认域。
                    </p>
                    {domainValues
                      .filter(
                        (value) =>
                          !METRIC_DOMAIN_RE.test(value) ||
                          domainOverrides[value] !== undefined
                      )
                      .map((value) => (
                        <label
                          key={value}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <span>原值「{value}」→ 规范值</span>
                          <input
                            className="pl-input flex-1"
                            list="metric-import-domains"
                            value={domainOverrides[value] ?? ""}
                            disabled={
                              busy || outcomeUnknown || Boolean(receipt)
                            }
                            placeholder="例如：sales"
                            aria-label={`业务域${value}规范值`}
                            translate="no"
                            onChange={(event) => {
                              invalidate();
                              setAllowPartial(false);
                              setDomainOverrides((current) => ({
                                ...current,
                                [value]: event.target.value
                              }));
                            }}
                          />
                        </label>
                      ))}
                    <datalist id="metric-import-domains">
                      {domains.map((domain) => (
                        <option key={domain.domain} value={domain.domain}>
                          {domain.display_name}
                        </option>
                      ))}
                    </datalist>
                  </div>
                ) : null}
                {mapped?.structuralError ? (
                  <p role="alert" className="text-xs text-danger-strong">
                    {mapped.structuralError}
                  </p>
                ) : null}
                {mapped && !mapped.structuralError ? (
                  <p className="text-xs text-fg-muted">
                    映射数据共 {mapped.totalRows} 行；其中隐藏行{" "}
                    {mapped.hiddenCount} 行、筛选范围内隐藏行{" "}
                    {mapped.filteredCount} 行，均计入导入。
                    {sheet.hasFilter
                      ? "无法区分手动隐藏和筛选隐藏，不需要的行请先删除。"
                      : "不需要的行请先删除。"}
                  </p>
                ) : null}
              </>
            ) : null}
          </section>
        ) : null}
        {sheet && mapped && !mapped.structuralError ? (
          <section
            className="flex flex-col gap-3 rounded-md border border-border-default p-3"
            aria-label="导入预检策略"
          >
            <h3 className="text-sm font-medium">3. 逐行预检</h3>
            <label className="flex flex-col gap-1 text-xs">
              <span>已有指标冲突策略</span>
              <select
                className="pl-input"
                value={conflictPolicy}
                disabled={busy || outcomeUnknown || Boolean(receipt)}
                onChange={(event) => {
                  invalidate(false);
                  setConflictPolicy(
                    event.target.value as MetricCsvImportPolicy
                  );
                }}
              >
                <option value="skip">跳过已有指标（默认）</option>
                <option value="overwrite_draft_only">
                  仅覆盖草稿；已认证和已废弃始终受保护
                </option>
              </select>
            </label>
            {mapped.issues.length || (preview?.summary.invalid ?? 0) > 0 ? (
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={allowPartial}
                  disabled={
                    !issuesViewed || busy || outcomeUnknown || Boolean(receipt)
                  }
                  onChange={(event) => {
                    invalidate(false);
                    setAllowPartial(event.target.checked);
                  }}
                />
                <span>
                  已查看全部行错误，仅导入有效行。
                  {!issuesViewed
                    ? "请先预检并查看逐行问题。"
                    : "变更此策略后须重新预检。"}
                </span>
              </label>
            ) : null}
            <p className="text-xs text-fg-muted">
              行错误默认阻止确认；已有和受保护冲突按策略跳过，不要求部分导入。文件、工作表、映射、规范值或策略变化都会使预检失效；正式提交后请等待实际回执。
            </p>
            {preview && actionable === 0 ? (
              <p className="text-xs text-fg-muted">
                本次没有需要新建或覆盖的指标；已有和受保护条目将按策略跳过。确认后会返回 0 写入回执，不会修改指标文件。
              </p>
            ) : null}
          </section>
        ) : null}
        {currentReport || issues.length ? (
          <section
            className="flex flex-col gap-3"
            data-testid="metric-csv-preview-result"
            aria-label={receipt ? "指标导入实际结果" : "指标导入逐行报告"}
          >
            <h3 className="text-sm font-medium">
              {receipt
                ? receipt.partial_io_receipt || receipt.receipt?.failedIds.length
                  ? "4. 导入未全部完成，请核对实际回执"
                  : "4. 导入实际结果"
                : "预检报告（尚未写入）"}
            </h3>
            {receipt?.partial_io_receipt && <div role="status" className="grid gap-1 text-sm">
              <p>操作号 <code translate="no">{receipt.operation_id}</code></p>
              <p>已写入的业务域 <span translate="no">{receipt.partial_io_receipt.written_domains.join("、") || "无"}</span></p>
              <p>写入失败的业务域 <span translate="no">{receipt.partial_io_receipt.failed_domains.join("、") || "无"}</span></p>
              <p>待核实的业务域 <span translate="no">{receipt.partial_io_receipt.pending_domains.join("、") || "无"}</span></p>
              <p>目录仍显示上次确认的内容。关闭后查回此操作，可继续完成或还原。请勿整批重试。</p>
            </div>}
            <p className="text-xs text-fg-muted">
              服务端动作统计针对通过文件校验的候选行；本地文件行错误单独列出，不会静默丢行。
            </p>
            <div className="flex flex-wrap gap-2 text-xs">
              <StatusPill tone="neutral">
                文件数据 {mapped?.totalRows ?? 0} 行
              </StatusPill>
              {currentReport ? (
                <>
                  <StatusPill tone="success">
                    {receipt ? "已新建" : "拟新建"}{" "}
                    {currentReport.summary.created}
                  </StatusPill>
                  <StatusPill tone="info">
                    {receipt ? "已覆盖草稿" : "拟覆盖草稿"}{" "}
                    {currentReport.summary.overwritten}
                  </StatusPill>
                  <StatusPill tone="neutral">
                    跳过 {currentReport.summary.skipped}
                  </StatusPill>
                  <StatusPill tone="warning">
                    受保护 {currentReport.summary.protected}
                  </StatusPill>
                </>
              ) : null}
              <StatusPill tone="danger">
                行错误{" "}
                {
                  new Set(
                    issues.map((issue) => `${issue.sheet ?? ""}:${issue.row}`)
                  ).size
                }
              </StatusPill>
            </div>
            {issues.length ? (
              <div className="max-h-64 overflow-auto rounded-md border border-border-default">
                <table className="pl-data-grid">
                  <thead>
                    <tr>
                      <th>源位置</th>
                      <th>原因</th>
                      <th>修复建议</th>
                    </tr>
                  </thead>
                  <tbody>
                    {issues.map((issue, index) => (
                      <tr key={`${issue.row}:${issue.address}:${index}`}>
                        <td>
                          <code className="break-all" translate="no">
                            {issue.sheet ?? sheet?.name} /{" "}
                            {issue.address ?? `第${issue.row}行`}
                          </code>
                        </td>
                        <td className="whitespace-normal">{issue.reason}</td>
                        <td className="whitespace-normal">
                          {issue.suggestion}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {currentReport ? (
              <div className="max-h-64 overflow-auto rounded-md border border-border-default">
                <table className="pl-data-grid">
                  <thead>
                    <tr>
                      <th>源行</th>
                      <th>指标名称 / 标识</th>
                      <th>处理动作</th>
                      <th>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentReport.results.map((row, index) => {
                      const meta = ACTION_META[row.action];
                      const sourceRow = row.source?.row ?? row.row;
                      return (
                        <tr key={`${sourceRow}-${row.id}-${index}`}>
                          <td>
                            <code translate="no">
                              {row.source?.sheet ?? sheet?.name} / {sourceRow}
                            </code>
                          </td>
                          <td>
                            <div>{row.display_name || "—"}</div>
                            <code
                              className="break-all text-fg-muted"
                              translate="no"
                            >
                              {row.id || "—"}
                            </code>
                            {mapped?.generatedNames[sourceRow] ? (
                              <div className="text-fg-muted">
                                英文标识已自动生成，请核对
                              </div>
                            ) : null}
                          </td>
                          <td>
                            <StatusPill tone={meta.tone} size="xs">
                              {meta.label}
                            </StatusPill>
                            {row.writeStatus && (
                              <div className="text-fg-muted">
                                {(
                                  {
                                    written: "已写入",
                                    failed: "写入失败",
                                    pending: receipt?.partial_io_receipt ? "待核实" : "尚未写入",
                                    not_written: "未写入"
                                  } as Record<string, string>
                                )[row.writeStatus] ?? row.writeStatus}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-normal">
                            {row.reason ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </ModalDialog>
  );
}
