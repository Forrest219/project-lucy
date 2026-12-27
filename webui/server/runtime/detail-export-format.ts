/**
 * REQ-0318 E-01 — pure CSV/JSONL formatting for async detail exports.
 * CSV guarding matches admin/reconciliation-csv.ts (formula injection + RFC 4180).
 */

export type DetailExportFormat = "csv" | "jsonl";

export type ExportRow = readonly unknown[] | Record<string, unknown>;
export type ExportChunk = readonly ExportRow[];

const CSV_FORMULA_RE = /^[=+\-@\t\r]/;

export function exportCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = String(value);
  const guarded = CSV_FORMULA_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

function recordFromRow(row: ExportRow, columns: readonly string[]): Record<string, unknown> {
  if (!Array.isArray(row)) return row as Record<string, unknown>;
  const record: Record<string, unknown> = {};
  columns.forEach((column, index) => {
    record[column] = row[index];
  });
  return record;
}

export function formatExportCsvHeader(columns: readonly string[]): string {
  return `${columns.map(exportCsvCell).join(",")}\n`;
}

export function formatExportChunk(
  format: DetailExportFormat,
  columns: readonly string[],
  chunk: ExportChunk
): string {
  if (format === "jsonl") {
    return chunk
      .map((row) => `${JSON.stringify(recordFromRow(row, columns))}\n`)
      .join("");
  }
  return chunk
    .map((row) => {
      const cells = Array.isArray(row)
        ? row
        : columns.map((column) => (row as Record<string, unknown>)[column]);
      return `${cells.map(exportCsvCell).join(",")}\n`;
    })
    .join("");
}
