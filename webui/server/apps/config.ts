/**
 * REQ-0393 (A1, ADJ-036): Pure-static personal HTML report hosting configuration & shared contracts.
 * Feature is strictly default-OFF (`LUCY_APP_HOSTING_ENABLED=1` required).
 */

export const APP_HOSTING_SCHEMA_VERSION = 1;
export const APP_TEMPLATE_CONFIG_VERSION = "static-sales-v1";
export const VIEWER_SESSION_COOKIE = "lucy_viewer_session";

export const APP_HOSTING_LIMITS = {
  maxTemplateBytes: 16 * 1024,
  maxTemplateElements: 100,
  maxSnapshotBytes: 5 * 1024 * 1024,
  maxModuleRows: 5000,
  maxUnpurgedObjects: 200,
  maxMemoryCandidates: 128,
  activationTtlMs: 15 * 60 * 1000,
  intentTtlMs: 15 * 60 * 1000,
  previewPlanTtlMs: 15 * 60 * 1000,
  captureTtlMs: 24 * 60 * 60 * 1000,
  viewerSessionTtlMs: 12 * 60 * 60 * 1000,
  leaseDurationMs: 60 * 1000,
  leaseRefreshMs: 20 * 1000,
  cleanupDeadlineMs: 10 * 60 * 1000,
  buildConcurrency: 2,
  readConcurrency: 4
} as const;

export function isAppHostingEnabled(): boolean {
  const raw = (process.env.LUCY_APP_HOSTING_ENABLED ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function isSplitTopologyBlocked(): boolean {
  const plane = (process.env.LUCY_RUNTIME_PLANE ?? "").trim().toLowerCase();
  if (!plane || plane === "single" || plane === "combined") return false;
  const splitConfirmed = (process.env.LUCY_APP_HOSTING_SPLIT_CONFIRMED ?? "").trim().toLowerCase();
  return !(splitConfirmed === "1" || splitConfirmed === "true");
}

export type ReportStatus =
  | "draft"
  | "pending"
  | "active"
  | "stopped"
  | "deleted"
  | "retired_recovery";

export type AuthorStatus = "pending_activation" | "active" | "disabled";

export type BindingStatus = "active" | "unbound" | "revoked";

export type CaptureIntentStatus = "approved" | "reading" | "consumed" | "cancelled" | "expired";

export type PeriodMetrics = {
  /** Fixed-point integer in 10^-4 units (e.g. 10478.1980 => 104781980). */
  salesScaled: number;
  /** Fixed-point integer in 10^-4 units (may be negative). */
  profitScaled: number;
  /** Distinct order_id count computed independently for this group. */
  orders: number;
};

export type CategoryRow = {
  category: string;
  salesScaled: number;
  profitScaled: number;
  orders: number;
};

export type ApprovedReportSummary = {
  sourceKey: string;
  sourceLabel: string;
  region: string;
  readVersion: string;
  manifestDigest: string;
  issuer: string;
  correctionEpoch: number;
  timezone: string;
  businessAsOf: string;
  isDemoRelease: boolean;
  currentPeriod: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  current: PeriodMetrics;
  previous: PeriodMetrics;
  categories: CategoryRow[];
  zeroRowDaysCurrent: number;
  zeroRowDaysPrevious: number;
};

/**
 * M2 (REQ-0394) reserved logical contract fields frozen by A1 (ADJ-036 Q6.1).
 */
export type AuthoritativeReportRecord = {
  instanceId: string;
  instanceGeneration: number;
  reportId: string;
  slug: string;
  version: number;
  status: ReportStatus;
  title: string;
  authorUid: string;
  bindingId: string;
  bindingGeneration: number;
  agentId: string;
  roleId: string;
  snapshotId: string;
  contentDigest: string;
  dependencyDigest: string;
  templateConfigVersion: string;
  periodJson: string;
  businessAsOf: string;
  lineageJson: string;
  sourceKey: string;
  readVersion: string;
  manifestDigest: string;
  approvedSummaryJson: string;
  revocationEpoch: number;
  operationId: string;
  confirmedAt: string | null;
  stoppedAt: string | null;
  deletedAt: string | null;
  cleanupDeadline: string | null;
  cleanupVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ViewerLease = {
  checkedAt: string;
  earliestExpiry: string;
  leaseDurationMs: number;
  refreshAfterMs: number;
  instanceId: string;
  instanceGeneration: number;
  reportId: string;
  reportVersion: number;
  sessionGeneration: number;
  bindingGeneration: number;
  revocationEpoch: number;
  contentDigest: string;
};
