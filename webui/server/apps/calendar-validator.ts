/**
 * REQ-0393 (A1, ADJ-036 D3a): General business-day release manifest & three-receipt capture validator,
 * plus the declared internal authorized demo release manifest for demo-mysql.superstore_orders (East).
 */

import { createHash } from "node:crypto";
import type { ApprovedReportSummary, CategoryRow, PeriodMetrics } from "./config.js";

export type CalendarDayStatus =
  | "completed_with_rows"
  | "completed_zero_rows"
  | "approved_non_business"
  | "unverified_missing";

export type CalendarDayEntry = {
  date: string; // YYYY-MM-DD
  status: CalendarDayStatus;
  rowCount: number;
};

export type SourceReleaseManifest = {
  manifestVersion: "release-manifest-v1";
  sourceKey: string;
  sourceLabel: string;
  region: string;
  filterSpec: { region: string; isDeleted: number };
  readVersion: string;
  issuer: string;
  correctionEpoch: number;
  timezone: string;
  businessAsOf: string;
  isDemoRelease: boolean;
  currentPeriod: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  requiredColumns: string[];
  days: CalendarDayEntry[];
};

export type ValidatedReleaseManifest = SourceReleaseManifest & {
  manifestDigest: string;
  zeroRowDaysCurrent: number;
  zeroRowDaysPrevious: number;
};

export type CaptureTripletInput = {
  sourceKey: string;
  readVersion: string;
  manifestDigest: string;
  region: string;
  currentPeriod: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  current: PeriodMetrics;
  previous: PeriodMetrics;
  categories: CategoryRow[];
  dailyCounts?: Record<string, number>;
};

export type ManifestValidationResult =
  | { ok: true; manifest: ValidatedReleaseManifest }
  | { ok: false; code: string; message: string };

export type TripletValidationResult =
  | { ok: true; summary: ApprovedReportSummary; lineage: Record<string, unknown> }
  | { ok: false; code: string; message: string };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function canonicalizeForHash(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalizeForHash).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeForHash(obj[k])}`).join(",")}}`;
}

export function computeManifestDigest(manifest: SourceReleaseManifest): string {
  return createHash("sha256").update(canonicalizeForHash(manifest)).digest("hex");
}

export function enumerateDateRange(start: string, end: string): string[] {
  if (!ISO_DATE_RE.test(start) || !ISO_DATE_RE.test(end)) return [];
  const startDate = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || startDate > endDate) {
    return [];
  }
  const result: string[] = [];
  const cursor = new Date(startDate.getTime());
  while (cursor <= endDate && result.length <= 400) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

/**
 * General server-side release manifest validator.
 * Rejects missing days, duplicate days, unverified days, invalid counts, missing issuer/version/asOf.
 */
export function validateReleaseManifest(manifest: SourceReleaseManifest): ManifestValidationResult {
  if (manifest.manifestVersion !== "release-manifest-v1") {
    return { ok: false, code: "MANIFEST_VERSION_UNSUPPORTED", message: "发布清单格式版本不受支持" };
  }
  if (!manifest.sourceKey.trim() || !manifest.readVersion.trim() || !manifest.issuer.trim()) {
    return { ok: false, code: "MANIFEST_IDENTITY_INCOMPLETE", message: "来源标识、读取版本或签发方缺失" };
  }
  if (!manifest.timezone.trim() || !ISO_DATE_RE.test(manifest.businessAsOf)) {
    return { ok: false, code: "MANIFEST_CALENDAR_META_INVALID", message: "时区或业务截至日不合法" };
  }
  if (!Number.isInteger(manifest.correctionEpoch) || manifest.correctionEpoch < 1) {
    return { ok: false, code: "MANIFEST_CORRECTION_EPOCH_INVALID", message: "更正代次不合法" };
  }

  const prevDates = enumerateDateRange(manifest.previousPeriod.start, manifest.previousPeriod.end);
  const currDates = enumerateDateRange(manifest.currentPeriod.start, manifest.currentPeriod.end);
  if (prevDates.length === 0 || currDates.length === 0) {
    return { ok: false, code: "MANIFEST_PERIOD_INVALID", message: "双期日期范围不合法" };
  }
  const expectedDates = new Set([...prevDates, ...currDates]);
  if (expectedDates.size !== prevDates.length + currDates.length) {
    return { ok: false, code: "MANIFEST_PERIOD_OVERLAP", message: "本期与上期日期区间存在重叠" };
  }

  const seen = new Set<string>();
  let zeroRowDaysCurrent = 0;
  let zeroRowDaysPrevious = 0;
  const currSet = new Set(currDates);

  for (const entry of manifest.days) {
    if (!ISO_DATE_RE.test(entry.date)) {
      return { ok: false, code: "MANIFEST_DATE_FORMAT", message: `日历日期格式非法: ${entry.date}` };
    }
    if (seen.has(entry.date)) {
      return { ok: false, code: "MANIFEST_DUPLICATE_DATE", message: `日历存在重复日期: ${entry.date}` };
    }
    seen.add(entry.date);

    if (entry.status === "unverified_missing") {
      return { ok: false, code: "MANIFEST_DAY_UNVERIFIED", message: `业务日 ${entry.date} 尚未完成核验，禁止签发托管快照` };
    }
    if (
      entry.status !== "completed_with_rows" &&
      entry.status !== "completed_zero_rows" &&
      entry.status !== "approved_non_business"
    ) {
      return { ok: false, code: "MANIFEST_DAY_STATUS_UNKNOWN", message: `未知业务日状态: ${String(entry.status)}` };
    }
    if (!Number.isInteger(entry.rowCount) || entry.rowCount < 0) {
      return { ok: false, code: "MANIFEST_DAY_COUNT_INVALID", message: `业务日 ${entry.date} 行数非法` };
    }
    if (entry.status === "completed_with_rows" && entry.rowCount === 0) {
      return { ok: false, code: "MANIFEST_DAY_COUNT_MISMATCH", message: `业务日 ${entry.date} 标为有行但计数为 0` };
    }
    if ((entry.status === "completed_zero_rows" || entry.status === "approved_non_business") && entry.rowCount !== 0) {
      return { ok: false, code: "MANIFEST_DAY_COUNT_MISMATCH", message: `业务日 ${entry.date} 标为零行/非营业日但计数非零` };
    }
    if (entry.status === "completed_zero_rows") {
      if (currSet.has(entry.date)) zeroRowDaysCurrent += 1;
      else zeroRowDaysPrevious += 1;
    }
  }

  for (const d of expectedDates) {
    if (!seen.has(d)) {
      return { ok: false, code: "MANIFEST_MISSING_DATE", message: `发布清单缺少业务日 ${d}` };
    }
  }
  if (seen.size !== expectedDates.size) {
    return { ok: false, code: "MANIFEST_EXTRA_DATE", message: "发布清单包含双期范围之外的多余日期" };
  }

  const manifestDigest = computeManifestDigest(manifest);
  return {
    ok: true,
    manifest: {
      ...manifest,
      manifestDigest,
      zeroRowDaysCurrent,
      zeroRowDaysPrevious
    }
  };
}

/**
 * Validates that a three-block capture triplet matches the authorized release manifest
 * in source, read version, manifest digest, period bounds, and fixed-point arithmetic invariants.
 */
export function validateCaptureTriplet(
  manifest: ValidatedReleaseManifest,
  triplet: CaptureTripletInput
): TripletValidationResult {
  if (triplet.sourceKey !== manifest.sourceKey) {
    return { ok: false, code: "CAPTURE_SOURCE_MISMATCH", message: "取数来源与授权发布清单不一致" };
  }
  if (triplet.readVersion !== manifest.readVersion) {
    return { ok: false, code: "CAPTURE_VERSION_MISMATCH", message: "取数读取版本与授权发布清单不一致" };
  }
  if (triplet.manifestDigest !== manifest.manifestDigest) {
    return { ok: false, code: "CAPTURE_MANIFEST_DIGEST_MISMATCH", message: "取数清单摘要与授权发布清单不一致" };
  }
  if (triplet.region !== manifest.region) {
    return { ok: false, code: "CAPTURE_REGION_MISMATCH", message: "取数区域范围与授权发布清单不一致" };
  }
  if (
    triplet.currentPeriod.start !== manifest.currentPeriod.start ||
    triplet.currentPeriod.end !== manifest.currentPeriod.end ||
    triplet.previousPeriod.start !== manifest.previousPeriod.start ||
    triplet.previousPeriod.end !== manifest.previousPeriod.end
  ) {
    return { ok: false, code: "CAPTURE_PERIOD_MISMATCH", message: "取数双期起止与授权发布清单不一致" };
  }

  const checkMetrics = (m: PeriodMetrics, label: string): string | null => {
    if (!Number.isSafeInteger(m.salesScaled) || !Number.isSafeInteger(m.profitScaled)) {
      return `${label} 金额必须为万分位定点数整数`;
    }
    if (!Number.isInteger(m.orders) || m.orders < 0) {
      return `${label} 订单量必须为非负整数`;
    }
    return null;
  };
  const currErr = checkMetrics(triplet.current, "本期");
  if (currErr) return { ok: false, code: "CAPTURE_METRICS_INVALID", message: currErr };
  const prevErr = checkMetrics(triplet.previous, "上期");
  if (prevErr) return { ok: false, code: "CAPTURE_METRICS_INVALID", message: prevErr };

  const seenCats = new Set<string>();
  let catSalesSum = 0;
  let catProfitSum = 0;
  for (const row of triplet.categories) {
    if (!row.category.trim()) {
      return { ok: false, code: "CAPTURE_CATEGORY_EMPTY", message: "分类名不能为空" };
    }
    if (seenCats.has(row.category)) {
      return { ok: false, code: "CAPTURE_CATEGORY_DUPLICATE", message: `重复分类: ${row.category}` };
    }
    seenCats.add(row.category);
    const err = checkMetrics(row, `分类 ${row.category}`);
    if (err) return { ok: false, code: "CAPTURE_METRICS_INVALID", message: err };
    catSalesSum += row.salesScaled;
    catProfitSum += row.profitScaled;
  }

  // Exact fixed-point conservation across current-period categories vs current total
  if (catSalesSum !== triplet.current.salesScaled || catProfitSum !== triplet.current.profitScaled) {
    return {
      ok: false,
      code: "CAPTURE_CATEGORY_TOTAL_MISMATCH",
      message: "本期分类销售额/利润加总与本期总计不一致，疑似跨批次混组"
    };
  }

  // Independent distinct-order bound: total distinct orders cannot exceed sum of per-category distinct orders,
  // and cannot be less than max single-category distinct orders.
  const catOrderSum = triplet.categories.reduce((sum, r) => sum + r.orders, 0);
  const catOrderMax = triplet.categories.reduce((mx, r) => Math.max(mx, r.orders), 0);
  if (triplet.current.orders > catOrderSum || triplet.current.orders < catOrderMax) {
    return {
      ok: false,
      code: "CAPTURE_DISTINCT_ORDERS_BOUNDS",
      message: "本期去重订单量与分类去重订单量上下界矛盾"
    };
  }

  // Verify daily counts if provided
  if (triplet.dailyCounts) {
    for (const day of manifest.days) {
      const actual = triplet.dailyCounts[day.date] ?? 0;
      if (actual !== day.rowCount) {
        return {
          ok: false,
          code: "CAPTURE_DAILY_COUNT_MISMATCH",
          message: `业务日 ${day.date} 实测行数(${actual})与发布清单(${day.rowCount})不符`
        };
      }
    }
  }

  const summary: ApprovedReportSummary = {
    sourceKey: manifest.sourceKey,
    sourceLabel: manifest.sourceLabel,
    region: manifest.region,
    readVersion: manifest.readVersion,
    manifestDigest: manifest.manifestDigest,
    issuer: manifest.issuer,
    correctionEpoch: manifest.correctionEpoch,
    timezone: manifest.timezone,
    businessAsOf: manifest.businessAsOf,
    isDemoRelease: manifest.isDemoRelease,
    currentPeriod: { ...manifest.currentPeriod },
    previousPeriod: { ...manifest.previousPeriod },
    current: { ...triplet.current },
    previous: { ...triplet.previous },
    categories: triplet.categories.map((c) => ({ ...c })),
    zeroRowDaysCurrent: manifest.zeroRowDaysCurrent,
    zeroRowDaysPrevious: manifest.zeroRowDaysPrevious
  };

  const lineage = {
    sourceKey: manifest.sourceKey,
    readVersion: manifest.readVersion,
    manifestDigest: manifest.manifestDigest,
    issuer: manifest.issuer,
    correctionEpoch: manifest.correctionEpoch,
    region: manifest.region,
    filterSpec: manifest.filterSpec,
    requiredColumns: manifest.requiredColumns,
    currentPeriod: manifest.currentPeriod,
    previousPeriod: manifest.previousPeriod
  };

  return { ok: true, summary, lineage };
}

/**
 * Formats integer 10^-4 fixed-point value to 2 decimal places using half-away-from-zero rounding
 * at display time only (matches REQ-0393 fixed-point contract).
 */
export function formatFixed2(scaled10k: number): string {
  const neg = scaled10k < 0;
  const abs = Math.abs(scaled10k);
  const roundedCents = Math.floor((abs + 50) / 100);
  const whole = Math.floor(roundedCents / 100);
  const frac = String(roundedCents % 100).padStart(2, "0");
  const wholeStr = whole.toLocaleString("en-US");
  return `${neg ? "-" : ""}${wholeStr}.${frac}`;
}

/**
 * Internal authorized demo release manifest for demo-mysql.superstore_orders (East, seed-42-1000).
 * Explicitly declares all 60 calendar days (11 days with rows + 49 completed zero-row days)
 * reconciled against `examples/docker-demo/mysql/01-init.sql` (SHA-256 1eb9c61d...).
 */
const DEMO_EAST_NONZERO_COUNTS: Record<string, number> = {
  "2026-11-04": 1,
  "2026-11-08": 1,
  "2026-11-12": 1,
  "2026-11-16": 2,
  "2026-11-21": 1,
  "2026-11-27": 2,
  "2026-12-03": 1,
  "2026-12-09": 1,
  "2026-12-15": 1,
  "2026-12-22": 1,
  "2026-12-28": 1
};

export const DEMO_EAST_CANONICAL_TRIPLET: Omit<CaptureTripletInput, "manifestDigest"> = {
  sourceKey: "demo-mysql.superstore_orders",
  readVersion: "superstore-seed-42-1000-1eb9c61d",
  region: "East",
  currentPeriod: { start: "2026-12-01", end: "2026-12-30" },
  previousPeriod: { start: "2026-11-01", end: "2026-11-30" },
  current: { salesScaled: 104781980, profitScaled: 15035118, orders: 5 },
  previous: { salesScaled: 97793418, profitScaled: 23381925, orders: 8 },
  categories: [
    { category: "Furniture", salesScaled: 65303189, profitScaled: 10382719, orders: 3 },
    { category: "Office Supplies", salesScaled: 38133056, profitScaled: 4659353, orders: 1 },
    { category: "Technology", salesScaled: 1345735, profitScaled: -6954, orders: 1 }
  ],
  dailyCounts: { ...DEMO_EAST_NONZERO_COUNTS }
};

let cachedDemoManifest: ValidatedReleaseManifest | null = null;

export function getAuthorizedDemoReleaseManifest(): ValidatedReleaseManifest {
  if (cachedDemoManifest) return cachedDemoManifest;
  const prevDates = enumerateDateRange("2026-11-01", "2026-11-30");
  const currDates = enumerateDateRange("2026-12-01", "2026-12-30");
  const days: CalendarDayEntry[] = [...prevDates, ...currDates].map((date) => {
    const count = DEMO_EAST_NONZERO_COUNTS[date] ?? 0;
    return {
      date,
      status: count > 0 ? "completed_with_rows" : "completed_zero_rows",
      rowCount: count
    };
  });
  const raw: SourceReleaseManifest = {
    manifestVersion: "release-manifest-v1",
    sourceKey: "demo-mysql.superstore_orders",
    sourceLabel: "Superstore 授权演示发布集 · East",
    region: "East",
    filterSpec: { region: "East", isDeleted: 0 },
    readVersion: "superstore-seed-42-1000-1eb9c61d",
    issuer: "lucy-internal-demo-data-owner",
    correctionEpoch: 1,
    timezone: "Asia/Shanghai",
    businessAsOf: "2026-12-30",
    isDemoRelease: true,
    currentPeriod: { start: "2026-12-01", end: "2026-12-30" },
    previousPeriod: { start: "2026-11-01", end: "2026-11-30" },
    requiredColumns: [
      "order_id",
      "order_date",
      "category",
      "region",
      "is_deleted",
      "sales",
      "profit"
    ],
    days
  };
  const checked = validateReleaseManifest(raw);
  if (!checked.ok) {
    throw new Error(`Invalid built-in demo release manifest: ${checked.code} ${checked.message}`);
  }
  cachedDemoManifest = checked.manifest;
  return cachedDemoManifest;
}

/**
 * Registry lookup for authorized source release manifests.
 * Unknown or undeclared sources return null (fail-closed — never issue receipts for unverified sources).
 */
export function resolveAuthorizedReleaseManifest(
  sourceKey: string,
  region: string,
  extraManifests?: Map<string, ValidatedReleaseManifest>
): ValidatedReleaseManifest | null {
  const key = `${sourceKey}::${region}`;
  if (extraManifests?.has(key)) {
    return extraManifests.get(key) ?? null;
  }
  const demo = getAuthorizedDemoReleaseManifest();
  if (demo.sourceKey === sourceKey && demo.region === region) {
    return demo;
  }
  return null;
}
