import {
  MetricItemSchema,
  suggestMetricName
} from "../../../../shared/metric-schema";

export const IMPORT_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  entries: 1000,
  expandedBytes: 50 * 1024 * 1024,
  columns: 64,
  physicalRows: 10000,
  nodes: 640000,
  businessRows: 500,
  jsonBytes: 2 * 1024 * 1024
} as const;
export const IMPORT_FIELDS = [
  { key: "display_name", label: "指标名称", required: true },
  { key: "name", label: "英文标识", required: false },
  { key: "domain", label: "业务域", required: true },
  { key: "synonyms", label: "同义词", required: false },
  { key: "description", label: "口径说明", required: true },
  { key: "business_formula", label: "业务公式", required: false },
  { key: "owner", label: "负责人", required: true }
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
export type ColumnMapping = Partial<Record<ImportField, number>>;
export type ImportCell = {
  row: number;
  column: number;
  address: string;
  value: string;
  kind: "text" | "blank" | "number" | "boolean" | "error" | "formula";
};
export type ImportSheet = { name: string; path: string; hidden: boolean };
export type ImportSheetData = {
  name: string;
  cells: ImportCell[];
  merges: Array<{
    fromRow: number;
    toRow: number;
    fromColumn: number;
    toColumn: number;
  }>;
  hiddenRows: number[];
  filteredRows: number[];
  hasFilter: boolean;
};
export type ImportWorkbook = {
  fingerprint?: string;
  kind: "xlsx" | "csv";
  sheets: ImportSheet[];
  selectedSheet?: ImportSheetData;
};
export type ImportIssue = {
  sheet?: string;
  row: number;
  column?: number;
  address?: string;
  code: string;
  reason: string;
  suggestion: string;
};
export type ImportSource = {
  sheet: string;
  row: number;
  columns: Partial<Record<ImportField, { column: number; address: string }>>;
};
export type ImportRow = Record<ImportField, string> & { source: ImportSource };
export type MappedImport = {
  rows: ImportRow[];
  issues: ImportIssue[];
  generatedNames: Record<number, string>;
  hiddenCount: number;
  filteredCount: number;
  totalRows: number;
  ignoredColumns: number[];
  structuralError?: string;
};
export class MetricImportError extends Error {
  constructor(
    public code: string,
    message: string,
    public limitKind?: string
  ) {
    super(message);
    this.name = "MetricImportError";
  }
}
export function importError(
  code: string,
  message: string,
  limitKind?: string
): never {
  throw new MetricImportError(code, message, limitKind);
}
export function columnLabel(column: number): string {
  let value = column;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}
export function cellCoordinate(address: string): {
  row: number;
  column: number;
} {
  const match = /^([A-Z]{1,3})([1-9][0-9]*)$/i.exec(address);
  if (!match)
    importError(
      "METRIC_IMPORT_WORKBOOK_INVALID",
      "工作表包含无效的单元格地址，请另存为 Excel 指标模板后重试。"
    );
  const column = [...match[1].toUpperCase()].reduce(
    (total, letter) => total * 26 + letter.charCodeAt(0) - 64,
    0
  );
  const row = Number(match[2]);
  if (column > IMPORT_LIMITS.columns || row > IMPORT_LIMITS.physicalRows)
    importError(
      "METRIC_IMPORT_LIMIT_EXCEEDED",
      "工作表实际范围超过 64 列或 10000 行，请复制需要的数据到模板或拆批。",
      "coordinates"
    );
  return { row, column };
}
export function headerCells(sheet: ImportSheetData): ImportCell[] {
  const maximum = sheet.cells.reduce(
    (max, cell) =>
      cell.value.trim() || cell.kind !== "blank"
        ? Math.max(max, cell.column)
        : max,
    0
  );
  return Array.from(
    { length: maximum },
    (_, index) =>
      sheet.cells.find(
        (cell) => cell.row === 1 && cell.column === index + 1
      ) ?? {
        row: 1,
        column: index + 1,
        address: `${columnLabel(index + 1)}1`,
        value: "",
        kind: "blank"
      }
  );
}
export function suggestMapping(sheet: ImportSheetData): ColumnMapping {
  const headers = headerCells(sheet);
  return Object.fromEntries(
    IMPORT_FIELDS.flatMap((field) => {
      const matches = headers.filter(
        (cell) => cell.value.replace(/^\uFEFF/, "").trim() === field.label
      );
      return matches.length === 1 ? [[field.key, matches[0].column]] : [];
    })
  );
}
export function rawDomainValues(
  sheet: ImportSheetData,
  mapping: ColumnMapping
): string[] {
  return [
    ...new Set(
      sheet.cells
        .filter(
          (cell) =>
            cell.row > 1 &&
            cell.column === mapping.domain &&
            cell.kind === "text" &&
            cell.value.trim()
        )
        .map((cell) => cell.value.trim())
    )
  ];
}
export function mapImportSheet(
  sheet: ImportSheetData,
  mapping: ColumnMapping,
  ignoredConfirmed: boolean,
  domainOverrides: Record<string, string> = {}
): MappedImport {
  const result: MappedImport = {
    rows: [],
    issues: [],
    generatedNames: {},
    hiddenCount: 0,
    filteredCount: 0,
    totalRows: 0,
    ignoredColumns: []
  };
  const headers = headerCells(sheet);
  const mappedColumns = Object.values(mapping).filter(
    (column): column is number => Number.isInteger(column) && Number(column) > 0
  );
  result.ignoredColumns = headers
    .filter((cell) => !mappedColumns.includes(cell.column))
    .map((cell) => cell.column);
  const mappingError = (message: string) => {
    result.structuralError = message;
    return result;
  };
  const allHeaderNames = headers.map((cell) =>
    cell.value.replace(/^\uFEFF/, "").trim()
  );
  // Header structure is a property of the selected sheet, not of whichever
  // columns the user has mapped so far. Surface it before mapping/preflight so
  // a duplicate/empty/merged header never looks like a generic "choose a
  // source column" problem.
  if (headers.every((cell) => !cell.value.trim())) {
    return mappingError("所选工作表的首行表头为空，请在第 1 行填写模板表头后重试。");
  }
  const formatMergeRange = (merge: ImportSheetData["merges"][number]) =>
    `${columnLabel(merge.fromColumn)}${merge.fromRow}:${columnLabel(merge.toColumn)}${merge.toRow}`;
  const emptyHeader = headers.find((cell) => !cell.value.trim());
  if (emptyHeader) {
    const headerMerge = sheet.merges.find(
      (merge) =>
        merge.fromRow <= 1 &&
        merge.toRow >= 1 &&
        emptyHeader.column >= merge.fromColumn &&
        emptyHeader.column <= merge.toColumn
    );
    if (headerMerge) {
      return mappingError(
        `表头包含合并单元格（${formatMergeRange(headerMerge)}），请取消合并并按模板重填后再导入。`
      );
    }
    return mappingError(
      `${emptyHeader.address} 表头为空，请补充表头后重新导入。`
    );
  }
  const nonTextHeader = headers.find((cell) => cell.kind !== "text");
  if (nonTextHeader) {
    return mappingError(`${nonTextHeader.address} 表头必须是文本，请按模板重填。`);
  }
  const duplicateHeader = headers.find(
    (cell, index) =>
      allHeaderNames.filter((name) => name === allHeaderNames[index]).length > 1
  );
  if (duplicateHeader) {
    return mappingError(
      `${duplicateHeader.address} 的表头重复，请在原文件中改为唯一表头。`
    );
  }
  for (const field of IMPORT_FIELDS) {
    if (!field.required || mapping[field.key]) continue;
    return mappingError(
      allHeaderNames.includes(field.label)
        ? `请选择${field.label}来源列。`
        : `缺少${field.label}表头，请在首行补充后重新导入。`
    );
  }
  if (new Set(mappedColumns).size !== mappedColumns.length)
    return mappingError("同一来源列不能映射到多个指标字段，请调整列映射。");
  for (const column of mappedColumns) {
    const header = headers[column - 1];
    if (!header || !header.value.trim())
      return mappingError(
        `${columnLabel(column)}1 表头为空，请补充表头后重新导入。`
      );
    if (header.kind !== "text")
      return mappingError(`${header.address} 表头必须是文本，请按模板重填。`);
    if (
      allHeaderNames.filter((name) => name === allHeaderNames[column - 1])
        .length > 1
    )
      return mappingError(
        `${header.address} 的表头重复，请在原文件中改为唯一表头。`
      );
  }
  if (result.ignoredColumns.length && !ignoredConfirmed)
    return mappingError("请明确确认忽略所有未映射的额外列。");
  const mappedSet = new Set(mappedColumns);
  const conflictingMerges = sheet.merges.filter((merge) =>
    mappedColumns.some(
      (column) => column >= merge.fromColumn && column <= merge.toColumn
    )
  );
  if (conflictingMerges.length > 0)
    return mappingError(
      `表头或已映射数据区包含合并单元格（${conflictingMerges.map(formatMergeRange).join("、")}），请取消合并并按模板重填后再导入。`
    );
  const rows = new Map<number, Map<number, ImportCell>>();
  for (const cell of sheet.cells) {
    if (cell.row <= 1 || !mappedSet.has(cell.column)) continue;
    if (!rows.has(cell.row)) rows.set(cell.row, new Map());
    rows.get(cell.row)!.set(cell.column, cell);
  }
  const seenIds = new Map<string, number>();
  const duplicateIds = new Set<string>();
  for (const [rowNumber, cells] of [...rows].sort(
    ([left], [right]) => left - right
  )) {
    if (
      [...cells.values()].every(
        (cell) =>
          !cell.value.trim() && (cell.kind === "blank" || cell.kind === "text")
      )
    )
      continue;
    result.totalRows += 1;
    if (result.totalRows > IMPORT_LIMITS.businessRows)
      return mappingError("数据超过 500 行上限，请拆分为多个文件后重试。");
    if (sheet.hiddenRows.includes(rowNumber)) result.hiddenCount += 1;
    if (sheet.filteredRows.includes(rowNumber)) result.filteredCount += 1;
    const row = Object.fromEntries(
      IMPORT_FIELDS.map((field) => [field.key, ""])
    ) as Record<ImportField, string>;
    const source: ImportSource = {
      sheet: sheet.name,
      row: rowNumber,
      columns: {}
    };
    const before = result.issues.length;
    for (const field of IMPORT_FIELDS) {
      const column = mapping[field.key];
      if (!column) continue;
      const cell = cells.get(column);
      const address = `${columnLabel(column)}${rowNumber}`;
      source.columns[field.key] = { column, address };
      row[field.key] = cell?.value.trim() ?? "";
      if (cell && cell.kind !== "text" && cell.kind !== "blank") {
        const code =
          cell.kind === "formula"
            ? "METRIC_IMPORT_FORMULA_CELL"
            : cell.kind === "error"
              ? "METRIC_IMPORT_CELL_ERROR"
              : "METRIC_IMPORT_CELL_TYPE";
        result.issues.push({
          sheet: sheet.name,
          row: rowNumber,
          column,
          address,
          code,
          reason:
            cell.kind === "formula"
              ? "实际 Excel 公式不参与导入，缓存值也不能使用。"
              : cell.kind === "error"
                ? "单元格包含 Excel 错误值。"
                : "指标字段只接受文本或空值，不自动转换数字、日期或布尔值。",
          suggestion:
            "复制后选择性粘贴为值，并按文本模板校验；保留需要的前导零。"
        });
      }
    }
    if (
      domainOverrides[row.domain] !== undefined &&
      domainOverrides[row.domain].trim()
    )
      row.domain = domainOverrides[row.domain].trim();
    if (!row.name) {
      row.name = suggestMetricName(row.display_name, `metric_${rowNumber}`);
      result.generatedNames[rowNumber] = row.name;
    }
    const parsed = MetricItemSchema.safeParse({
      ...row,
      synonyms: row.synonyms
        .split(/[,，;；、]/)
        .map((value) => value.trim())
        .filter(Boolean),
      governance: { status: "draft", owner: row.owner },
      binding: { status: "unbound" }
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const key =
          issue.path[0] === "governance"
            ? "owner"
            : (String(issue.path[0]) as ImportField);
        const location = source.columns[key];
        result.issues.push({
          sheet: sheet.name,
          row: rowNumber,
          ...location,
          code: "METRIC_SCHEMA_INVALID",
          reason: issue.message,
          suggestion:
            key === "domain"
              ? "选择已有合法业务域标识，或明确填写以小写字母开头的技术域标识（例如 sales）。"
              : "按字段说明修正原单元格后重新预检。"
        });
      }
    if (parsed.success) {
      const id = `${row.domain}.${row.name}`;
      if (seenIds.has(id)) {
        const firstRow = seenIds.get(id)!;
        if (!duplicateIds.has(id)) {
          duplicateIds.add(id);
          const prior = result.rows.find(
            (candidate) =>
              candidate.domain === row.domain && candidate.name === row.name
          );
          result.issues.push({
            sheet: sheet.name,
            row: firstRow,
            ...(prior?.source.columns.name ??
              prior?.source.columns.display_name ?? {
                column: mapping.name ?? mapping.display_name!,
                address: `${columnLabel(mapping.name ?? mapping.display_name!)}${firstRow}`
              }),
            code: "METRIC_ID_DUPLICATE",
            reason: `本批次与第 ${rowNumber} 行的指标标识重复。`,
            suggestion: "调整英文标识或删除重复行后重新预检。"
          });
          result.rows = result.rows.filter(
            (candidate) =>
              candidate.domain !== row.domain || candidate.name !== row.name
          );
        }
        result.issues.push({
          sheet: sheet.name,
          row: rowNumber,
          ...(source.columns.name ?? source.columns.display_name),
          code: "METRIC_ID_DUPLICATE",
          reason: `本批次与第 ${firstRow} 行的指标标识重复。`,
          suggestion: "调整英文标识或删除重复行后重新预检。"
        });
      } else seenIds.set(id, rowNumber);
    }
    if (before === result.issues.length) result.rows.push({ ...row, source });
  }
  if (!result.totalRows)
    return mappingError(
      "所选表的映射数据区没有指标数据，请在第 1 行表头下填写数据后重试。"
    );
  if (
    new TextEncoder().encode(JSON.stringify(result.rows)).byteLength >
    IMPORT_LIMITS.jsonBytes
  )
    return mappingError("规范化请求超过 2 MiB 上限，请拆分后重新预检。");
  return result;
}

export function parseMetricCsv(text: string): ImportWorkbook {
  if (
    text.includes("\0") ||
    text.startsWith("PK\u0003\u0004") ||
    /^\s*<\?xml/.test(text)
  )
    importError(
      "METRIC_IMPORT_FILE_UNSUPPORTED",
      "CSV 实际内容不是 UTF-8 文本，请另存为 CSV 或使用 Excel 指标模板。"
    );
  const cells: ImportCell[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  let row = 1;
  let column = 1;
  let fieldStarted = false;
  let nodeCount = 0;
  const finishField = () => {
    nodeCount += 1;
    if (
      nodeCount > IMPORT_LIMITS.nodes ||
      column > IMPORT_LIMITS.columns ||
      row > IMPORT_LIMITS.physicalRows
    )
      importError(
        "METRIC_IMPORT_LIMIT_EXCEEDED",
        "CSV 范围超过 64 列、10000 行或扫描上限，请复制需要的数据到模板或拆批。",
        "coordinates"
      );
    cells.push({
      row,
      column,
      address: `${columnLabel(column)}${row}`,
      value: field,
      kind: field ? "text" : "blank"
    });
    field = "";
    column += 1;
    fieldStarted = false;
    closedQuote = false;
  };
  text = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else field += char;
      continue;
    }
    if (char === '"') {
      if (fieldStarted || closedQuote)
        importError(
          "METRIC_IMPORT_MAPPING_INVALID",
          "CSV 引号格式不完整，请另存为 UTF-8 CSV 或下载模板重填。"
        );
      quoted = true;
      fieldStarted = true;
    } else if (char === ",") finishField();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      finishField();
      row += 1;
      column = 1;
    } else {
      if (closedQuote && char.trim())
        importError(
          "METRIC_IMPORT_MAPPING_INVALID",
          "CSV 引号之后存在多余内容，请修复后重试。"
        );
      if (!closedQuote) field += char;
      fieldStarted = true;
    }
  }
  if (quoted)
    importError(
      "METRIC_IMPORT_MAPPING_INVALID",
      "CSV 引号未闭合，请另存为 UTF-8 CSV 或下载模板重填。"
    );
  if (field || column > 1 || fieldStarted) finishField();
  return {
    kind: "csv",
    sheets: [{ name: "CSV", path: "csv", hidden: false }],
    selectedSheet: {
      name: "CSV",
      cells,
      merges: [],
      hiddenRows: [],
      filteredRows: [],
      hasFilter: false
    }
  };
}
export function csvTemplate(): string {
  return `\uFEFF${IMPORT_FIELDS.map((field) => field.label).join(",")}\r\n`;
}

export function assertImportRequestBudget(request: unknown): void {
  if (
    new TextEncoder().encode(JSON.stringify(request)).byteLength >
    IMPORT_LIMITS.jsonBytes
  ) {
    importError(
      "METRIC_IMPORT_LIMIT_EXCEEDED",
      "完整规范化请求超过 2 MiB 上限，请拆分后重新预检。",
      "jsonBytes"
    );
  }
}
