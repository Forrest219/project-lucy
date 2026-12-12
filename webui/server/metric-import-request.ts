import { METRIC_IMPORT_FIELDS, type MetricImportField, type MetricImportIssue, type MetricImportSource } from "../shared/metric-import.js";
import { suggestMetricName } from "../shared/metric-schema.js";
import { MetricStoreError, type MetricBulkUpsertInputRow } from "./metric-store.js";

export const METRIC_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
const requiredFields: MetricImportField[] = ["display_name", "domain", "description", "owner"];
const fieldNames = new Set<string>(METRIC_IMPORT_FIELDS);

const headerMap: Record<string, MetricImportField | "unit"> = {
  "指标名称": "display_name", display_name: "display_name",
  "英文标识": "name", name: "name", "业务域": "domain", domain: "domain",
  "同义词": "synonyms", synonyms: "synonyms", "口径说明": "description", description: "description",
  "业务公式": "business_formula", business_formula: "business_formula", "负责人": "owner", owner: "owner",
  // Retained only for legacy CSV clients; new workbooks have the seven-field contract.
  "单位": "unit", unit: "unit"
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function columnName(column: number): string {
  let value = column;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + value % 26) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function sourceLocation(raw: unknown): MetricImportSource | undefined {
  if (raw === undefined) return undefined;
  const value = record(raw);
  if (!value || Object.keys(value).some((key) => !["sheet", "row", "columns"].includes(key)) ||
    typeof value.sheet !== "string" || value.sheet.length > 128 || !value.sheet.trim() ||
    !Number.isInteger(value.row) || (value.row as number) < 2 || (value.row as number) > 10000) {
    throw new Error("源位置格式无效，请重新选择文件并预检。");
  }
  const source: MetricImportSource = { sheet: value.sheet, row: value.row as number };
  if (value.columns !== undefined) {
    const columns = record(value.columns);
    if (!columns) throw new Error("源列位置格式无效，请重新预检。");
    source.columns = {};
    for (const [field, rawCell] of Object.entries(columns)) {
      const cell = record(rawCell);
      if (!fieldNames.has(field) || !cell || Object.keys(cell).some((key) => !["column", "address"].includes(key)) ||
        !Number.isInteger(cell.column) || (cell.column as number) < 1 || (cell.column as number) > 64 ||
        cell.address !== `${columnName(cell.column as number)}${source.row}`) {
        throw new Error("源单元格位置格式无效，请重新预检。");
      }
      source.columns[field as MetricImportField] = { column: cell.column as number, address: cell.address as string };
    }
  }
  return source;
}

/** RFC-4180 records, retaining empty interior records so source row numbers remain stable. */
export function parseCsvMatrix(text: string): string[][] {
  const csv = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  let column = 0;
  let scannedCells = 0;
  const limit = () => new MetricStoreError("METRIC_IMPORT_LIMIT_EXCEEDED", "导入范围超过 64 列、10000 行或扫描预算，请复制所需内容到模板后拆分导入。", 413, { limitKind: "coordinates" });
  const finishCell = () => {
    column += 1;
    scannedCells += 1;
    if (scannedCells > 640000 || (column > 64 && cell.trim())) throw limit();
    // Empty trailing CSV columns are ignored without allocating an unbounded row.
    if (column <= 64) row.push(cell);
    cell = ""; closed = false;
  };
  const finishRow = () => {
    if (rows.length >= 10000) throw limit();
    rows.push(row); row = []; column = 0;
  };
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index]!;
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') { quoted = false; closed = true; }
      else cell += char;
    } else if (char === ",") finishCell();
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && csv[index + 1] === "\n") index += 1;
      finishCell(); finishRow();
    } else if (char === '"' && cell === "" && !closed) quoted = true;
    else {
      if (closed || char === '"') throw new MetricStoreError("METRIC_SCHEMA_INVALID", "CSV 引号结构不正确，请按模板重存后导入。", 400);
      cell += char;
    }
  }
  if (quoted) throw new MetricStoreError("METRIC_SCHEMA_INVALID", "CSV 引号未闭合，请按模板重存后导入。", 400);
  if (cell.length || row.length || closed || column) { finishCell(); finishRow(); }
  while (rows.length && rows[rows.length - 1]!.every((value) => !value.trim())) rows.pop();
  return rows;
}

export function normalizedMetricRows(rawRows: unknown[]): MetricBulkUpsertInputRow[] {
  if (rawRows.length > 500) throw new MetricStoreError("METRIC_IMPORT_LIMIT_EXCEEDED", "单次导入最多支持 500 行，请拆分后导入。", 413, { limitKind: "businessRows" });
  if (!rawRows.length) throw new MetricStoreError("METRIC_SCHEMA_INVALID", "没有可导入的数据行，请填写模板后重新预检。", 400);
  return rawRows.map((raw, index) => {
    const value = record(raw);
    let source: MetricImportSource | undefined;
    let sourceError: string | undefined;
    try { source = sourceLocation(value?.source); } catch (error) { sourceError = (error as Error).message; }
    const row = source?.row ?? index + 2;
    const parseIssues: MetricImportIssue[] = [];
    const issue = (reason: string, field?: MetricImportField, code = "METRIC_IMPORT_CELL_TYPE") => {
      const cell = field ? source?.columns?.[field] : undefined;
      parseIssues.push({ ...(source ? { sheet: source.sheet } : {}), row,
        ...(cell ? { column: cell.column, address: cell.address } : {}), ...(field ? { field } : {}),
        code, reason, suggestion: "请按模板以文本填写该字段，并重新选择文件预检。" });
    };
    if (!value) issue("导入行必须是字段对象。", undefined, "METRIC_SCHEMA_INVALID");
    if (sourceError) issue(sourceError, undefined, "METRIC_SCHEMA_INVALID");
    const text: Partial<Record<MetricImportField, string>> = {};
    for (const field of METRIC_IMPORT_FIELDS) {
      const fieldValue = value?.[field];
      if (fieldValue === undefined && !requiredFields.includes(field)) text[field] = "";
      else if (typeof fieldValue !== "string") issue("字段必须是文本，不能使用数字、布尔或对象。", field);
      else text[field] = fieldValue.trim();
    }
    if (value && Object.keys(value).some((key) => key !== "source" && !fieldNames.has(key))) {
      issue("导入行包含模板之外的字段；认证、绑定和校验状态不能从文件授予。", undefined, "METRIC_SCHEMA_INVALID");
    }
    const generated = !text.name;
    return {
      row, ...(source ? { source } : {}), nameGenerated: generated,
      rawDisplayName: text.display_name ?? "", rawDomain: text.domain ?? "",
      ...(parseIssues.length ? { parseIssues } : {}),
      input: {
        display_name: text.display_name ?? "", name: text.name || suggestMetricName(text.display_name ?? "", `metric_${row}`),
        domain: text.domain ?? "", description: text.description ?? "",
        synonyms: (text.synonyms ?? "").split(/[、,，;；]/).map((part) => part.trim()).filter(Boolean),
        ...(text.business_formula ? { business_formula: text.business_formula } : {}),
        governance: { status: "draft", owner: text.owner ?? "" }, binding: { status: "unbound" }
      }
    };
  });
}

export function legacyMetricCsvRows(csv: string): MetricBulkUpsertInputRow[] {
  if (Buffer.byteLength(csv, "utf8") > METRIC_IMPORT_MAX_BYTES) throw new MetricStoreError("METRIC_CSV_TOO_LARGE", "CSV 请求超过 2 MiB，请拆分后导入。", 413, { limitKind: "jsonBytes" });
  const matrix = parseCsvMatrix(csv);
  if (!matrix.length) throw new MetricStoreError("METRIC_CSV_EMPTY", "CSV 内容为空，请上传包含表头和数据的文件。", 400);
  const actualColumns = Math.max(...matrix.map((row) => row.reduce((last, value, index) => value.trim() ? index + 1 : last, 0)));
  if (actualColumns > 64 || matrix.length > 10000) throw new MetricStoreError("METRIC_IMPORT_LIMIT_EXCEEDED", "导入范围超过 64 列或 10000 行，请复制所需内容到模板后拆分导入。", 413, { limitKind: "coordinates" });
  const header = Array.from({ length: actualColumns }, (_, index) => (matrix[0]![index] ?? "").trim());
  const keys = header.map((value) => Object.hasOwn(headerMap, value) ? headerMap[value]
    : Object.hasOwn(headerMap, value.toLowerCase()) ? headerMap[value.toLowerCase()] : undefined);
  const active = keys.map((key, column) => ({ key, column })).filter(({ key, column }) =>
    key !== undefined || matrix.some((row) => Boolean(row[column]?.trim())));
  const known = active.map(({ key }) => key);
  if (active.some(({ key }) => !key) || new Set(known).size !== known.length || requiredFields.some((field) => !known.includes(field))) {
    throw new MetricStoreError("METRIC_CSV_HEADER_INVALID", "CSV 表头缺失、重复或含未映射列。请使用七列模板，或在导入页面逐列映射并确认忽略额外列。", 400);
  }
  const records = matrix.slice(1).map((cells, index) => ({ cells, row: index + 2 })).filter(({ cells }) => cells.some((value) => value.trim()));
  if (!records.length) throw new MetricStoreError("METRIC_CSV_EMPTY", "CSV 中没有可导入的数据行。", 400);
  if (records.length > 500) {
    // Retain the old stable code for clients which submit the legacy CSV body.
    throw new MetricStoreError("METRIC_CSV_TOO_MANY_ROWS", "单次 CSV 导入最多支持 500 行，请分批导入。", 413, { limitKind: "businessRows" });
  }
  return records.map(({ cells, row }) => {
    const value: Record<string, unknown> = {};
    const columns: MetricImportSource["columns"] = {};
    for (const { key, column } of active) {
      if (!key || key === "unit") continue;
      value[key] = cells[column] ?? "";
      columns[key] = { column: column + 1, address: `${columnName(column + 1)}${row}` };
    }
    const parsed = normalizedMetricRows([{ ...value, source: { sheet: "CSV", row, columns } }])[0]!;
    const unitColumn = keys.indexOf("unit");
    if (unitColumn >= 0 && parsed.input && cells[unitColumn]?.trim()) parsed.input.unit = cells[unitColumn]!.trim();
    return parsed;
  });
}
