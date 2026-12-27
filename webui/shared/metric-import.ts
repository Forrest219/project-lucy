/** JSON import protocol shared by the browser and the metric import route.
 * Source locations are presentation metadata, never proof of workbook validation.
 */
export const METRIC_IMPORT_FIELDS = [
  "display_name", "name", "domain", "synonyms", "description", "business_formula", "owner"
] as const;
export type MetricImportField = (typeof METRIC_IMPORT_FIELDS)[number];

export type MetricImportSource = {
  sheet: string;
  row: number;
  columns?: Partial<Record<MetricImportField, { column: number; address: string }>>;
};

export type MetricImportRow = {
  display_name: string;
  name?: string;
  domain: string;
  synonyms?: string;
  description: string;
  business_formula?: string;
  owner: string;
  source?: MetricImportSource;
};

export type MetricImportIssue = {
  sheet?: string;
  row: number;
  column?: number;
  address?: string;
  field?: MetricImportField;
  code: string;
  reason: string;
  suggestion: string;
};

export type MetricImportPolicy = "skip" | "overwrite_draft_only";

export type MetricImportRequest = {
  csv?: string;
  rows?: MetricImportRow[];
  dryRun: boolean;
  conflictPolicy: MetricImportPolicy;
  allowPartial?: boolean;
  previewToken?: string;
  contextFingerprint?: string;
};

export type MetricImportRowResult = {
  row: number;
  id: string;
  display_name: string;
  domain: string;
  action: "create" | "overwrite" | "skip" | "protected" | "invalid";
  reason?: string;
  source?: MetricImportSource;
  issues?: MetricImportIssue[];
  nameGenerated?: boolean;
  writeStatus?: "written" | "failed" | "pending" | "not_written";
};

/** Safe for receipt.read: no spreadsheet contents, source metadata, SQL or metric definition. */
export type MetricImportProgress = {
  written_domains: string[];
  failed_domains: string[];
  pending_domains: string[];
  rows: Array<Pick<MetricImportRowResult, "row" | "id" | "domain" | "action" | "writeStatus">>;
};

export type MetricImportResponse = {
  operation_id?: string;
  partial_io_receipt?: MetricImportProgress;
  dryRun: boolean;
  summary: {
    total: number;
    created: number;
    overwritten: number;
    skipped: number;
    protected: number;
    invalid: number;
  };
  results: MetricImportRowResult[];
  rowErrors: MetricImportIssue[];
  previewToken: string;
  blocked: boolean;
  receipt?: {
    writtenIds: string[];
    failedIds: string[];
    pendingIds: string[];
    failedDomain: string;
  };
};
