/**
 * REQ-0374 — Agent 上下文容量基线与导入门禁（第一期）核心纯逻辑。
 *
 * 事实源：docs/specs/lucy-20270101-agent-context-capacity-guard-spec.md（v1.0，S2）。
 * 浏览器、服务端、CLI 与 CI 共用本文件，严禁引入 node:fs 等运行时依赖。
 */

export type CapacityAssetKind = "skill" | "wiki" | "semantic_yaml";
export type CapacityState = "ok" | "advise" | "unmeasured";
export type CapacityUnmeasuredReason = "not_configured" | "config_invalid";
export type CapacityBinding = "recall" | "budget";
export type NeedleBucket = "front" | "mid" | "tail";

export const DEFAULT_ESTIMATOR_DIVISOR = 3;
export const DEFAULT_STALE_AFTER_DAYS = 90;
export const CAPACITY_LADDER_RUNGS = [
  1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000
] as const;

export const BUCKET_VALID_TARGET = 5;
export const BUCKET_MAX_ATTEMPTS = 6;
export const BUCKET_MIN_VALID_RATE = 0.8;
export const BUCKET_MAX_FAILURES = 1;
export const CELL_MAX_FAILURES = 1;
export const BUDGET_WINDOW_SHARE = 0.05;
export const CALIBRATION_MIN_SAMPLES = 299;
export const CALIBRATION_MAX_MEDIAN_RATIO = 1.5;

export interface TokenEstimate {
  bytes: number;
  chars: number;
  estTokens: number;
}

export interface ContextCapacityConfig {
  configVersion: string;
  reportId: string;
  matrixId: string;
  measuredAt: string;
  estimatorDivisor: number;
  recommendTokens: number;
  decidedBy: string[];
  binding: CapacityBinding;
  staleAfterDays: number;
}

export type ContextCapacityConfigLoadResult =
  | { kind: "valid"; config: ContextCapacityConfig }
  | { kind: "not_configured"; reason: string }
  | { kind: "config_invalid"; reason: string };

export interface CapacityAssessment {
  state: CapacityState;
  reason?: string;
  bytes: number;
  chars: number;
  estTokens: number;
  recommendTokens: number | null;
  reportId: string | null;
  configVersion: string | null;
  contentSha256: string;
  hint?: string;
}

export interface CapacityFileItem extends CapacityAssessment {
  path: string;
}

export interface MultiYamlCapacityAssessment {
  state: CapacityState;
  reason?: string;
  recommendTokens: number | null;
  reportId: string | null;
  configVersion: string | null;
  totalExceeded: number;
  exceeded: CapacityFileItem[];
  hint?: string;
}

const UTF8_ENCODER = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).length;
}

export function compareBytewise(a: string, b: string): number {
  const ab = UTF8_ENCODER.encode(a);
  const bb = UTF8_ENCODER.encode(b);
  const len = Math.min(ab.length, bb.length);
  for (let i = 0; i < len; i += 1) {
    if (ab[i] !== bb[i]) return ab[i]! - bb[i]!;
  }
  return ab.length - bb.length;
}

/** G1：确定性估算函数，空串返回全 0。 */
export function estimateTokens(
  text: string,
  divisor: number = DEFAULT_ESTIMATOR_DIVISOR
): TokenEstimate {
  if (!Number.isFinite(divisor) || divisor <= 0) {
    throw new Error(`Invalid estimatorDivisor: ${String(divisor)}`);
  }
  if (text.length === 0) {
    return { bytes: 0, chars: 0, estTokens: 0 };
  }
  const bytes = utf8ByteLength(text);
  let chars = 0;
  for (const _cp of text) {
    chars += 1;
  }
  const estTokens = Math.ceil(bytes / divisor);
  return { bytes, chars, estTokens };
}

export function buildCapacityHint(estTokens: number, recommendTokens: number): string {
  return `容量建议：当前估算约 ${estTokens} tokens，超过建议值 ${recommendTokens} tokens（估算值）；建议入口放摘要，细节拆到引用文件或多个页面。`;
}

export function buildMultiCapacityHint(totalExceeded: number, recommendTokens: number): string {
  return `容量建议：有 ${totalExceeded} 个文件超过建议值 ${recommendTokens} tokens（估算值）；建议入口放摘要，细节拆到引用文件或多个页面。`;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

export function validateContextCapacityConfig(raw: unknown): ContextCapacityConfigLoadResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { kind: "config_invalid", reason: "config must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;
  if (!isNonEmptyString(obj.configVersion)) {
    return { kind: "config_invalid", reason: "missing or invalid configVersion" };
  }
  if (!isNonEmptyString(obj.reportId)) {
    return { kind: "config_invalid", reason: "missing or invalid reportId" };
  }
  if (!isNonEmptyString(obj.matrixId)) {
    return { kind: "config_invalid", reason: "missing or invalid matrixId" };
  }
  if (!isNonEmptyString(obj.measuredAt) || Number.isNaN(Date.parse(obj.measuredAt))) {
    return { kind: "config_invalid", reason: "missing or invalid measuredAt" };
  }
  if (
    typeof obj.estimatorDivisor !== "number" ||
    !Number.isFinite(obj.estimatorDivisor) ||
    obj.estimatorDivisor <= 0
  ) {
    return { kind: "config_invalid", reason: "estimatorDivisor must be a positive number" };
  }
  if (
    typeof obj.recommendTokens !== "number" ||
    !Number.isInteger(obj.recommendTokens) ||
    obj.recommendTokens <= 0
  ) {
    return { kind: "config_invalid", reason: "recommendTokens must be a positive integer" };
  }
  if (
    !Array.isArray(obj.decidedBy) ||
    obj.decidedBy.length === 0 ||
    !obj.decidedBy.every((item) => isNonEmptyString(item))
  ) {
    return { kind: "config_invalid", reason: "decidedBy must be a non-empty string array" };
  }
  if (obj.binding !== "recall" && obj.binding !== "budget") {
    return { kind: "config_invalid", reason: "binding must be recall or budget" };
  }
  const staleRaw = obj.staleAfterDays === undefined ? DEFAULT_STALE_AFTER_DAYS : obj.staleAfterDays;
  if (typeof staleRaw !== "number" || !Number.isInteger(staleRaw) || staleRaw <= 0) {
    return { kind: "config_invalid", reason: "staleAfterDays must be a positive integer" };
  }
  return {
    kind: "valid",
    config: {
      configVersion: obj.configVersion,
      reportId: obj.reportId,
      matrixId: obj.matrixId,
      measuredAt: obj.measuredAt,
      estimatorDivisor: obj.estimatorDivisor,
      recommendTokens: obj.recommendTokens,
      decidedBy: [...obj.decidedBy],
      binding: obj.binding,
      staleAfterDays: staleRaw
    }
  };
}

export function isConfigStale(config: ContextCapacityConfig, nowMs: number = Date.now()): boolean {
  const measuredMs = Date.parse(config.measuredAt);
  if (Number.isNaN(measuredMs)) return true;
  const ageDays = (nowMs - measuredMs) / (24 * 60 * 60 * 1000);
  return ageDays > config.staleAfterDays;
}

/** G5：单文件容量判定（预览与保存共用）。 */
export function assessCapacityWithConfig(
  _kind: CapacityAssetKind,
  finalText: string,
  configState: ContextCapacityConfigLoadResult,
  contentSha256: string
): CapacityAssessment {
  const divisor =
    configState.kind === "valid" ? configState.config.estimatorDivisor : DEFAULT_ESTIMATOR_DIVISOR;
  const m = estimateTokens(finalText, divisor);
  if (configState.kind !== "valid") {
    return {
      state: "unmeasured",
      reason: configState.kind,
      bytes: m.bytes,
      chars: m.chars,
      estTokens: m.estTokens,
      recommendTokens: null,
      reportId: null,
      configVersion: null,
      contentSha256
    };
  }
  const cfg = configState.config;
  const base = {
    bytes: m.bytes,
    chars: m.chars,
    estTokens: m.estTokens,
    recommendTokens: cfg.recommendTokens,
    reportId: cfg.reportId,
    configVersion: cfg.configVersion,
    contentSha256
  };
  if (m.estTokens > cfg.recommendTokens) {
    return {
      state: "advise",
      ...base,
      hint: buildCapacityHint(m.estTokens, cfg.recommendTokens)
    };
  }
  return {
    state: "ok",
    ...base
  };
}

/** G5：单表多文件与维护包聚合判定（仅计可编辑覆盖文件，只读依赖不得传入）。 */
export function assessMultiYamlWithConfig(
  files: ReadonlyArray<{ path: string; text: string }>,
  configState: ContextCapacityConfigLoadResult,
  hashFn: (text: string) => string
): MultiYamlCapacityAssessment {
  if (files.length === 0) {
    return {
      state: "ok",
      reason: "no_changes",
      recommendTokens: configState.kind === "valid" ? configState.config.recommendTokens : null,
      reportId: configState.kind === "valid" ? configState.config.reportId : null,
      configVersion: configState.kind === "valid" ? configState.config.configVersion : null,
      totalExceeded: 0,
      exceeded: []
    };
  }
  if (configState.kind !== "valid") {
    return {
      state: "unmeasured",
      reason: configState.kind,
      recommendTokens: null,
      reportId: null,
      configVersion: null,
      totalExceeded: 0,
      exceeded: []
    };
  }
  const cfg = configState.config;
  const bad: CapacityFileItem[] = [];
  for (const file of files) {
    const assessed = assessCapacityWithConfig(
      "semantic_yaml",
      file.text,
      configState,
      hashFn(file.text)
    );
    if (assessed.state === "advise") {
      bad.push({ path: file.path, ...assessed });
    }
  }
  bad.sort((a, b) => {
    if (b.estTokens !== a.estTokens) return b.estTokens - a.estTokens;
    return compareBytewise(a.path, b.path);
  });
  return {
    state: bad.length > 0 ? "advise" : "ok",
    recommendTokens: cfg.recommendTokens,
    reportId: cfg.reportId,
    configVersion: cfg.configVersion,
    totalExceeded: bad.length,
    exceeded: bad.slice(0, 5),
    ...(bad.length > 0 ? { hint: buildMultiCapacityHint(bad.length, cfg.recommendTokens) } : {})
  };
}

// ─── G1 留出集校准验证 ────────────────────────────────────────────────────────

export interface CalibrationSample {
  id: string;
  text: string;
  trueTokensByTokenizer: Record<string, number>;
}

export interface CalibrationGroupInput {
  groupId: string;
  samples: CalibrationSample[];
}

export interface CalibrationGroupResult {
  groupId: string;
  tokenizer: string;
  sampleCount: number;
  coveredCount: number;
  medianRatio: number;
  passed: boolean;
  reason?: string;
}

export interface CalibrationResult {
  ok: boolean;
  divisor: number;
  results: CalibrationGroupResult[];
  failures: string[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function evaluateCalibration(
  groups: ReadonlyArray<CalibrationGroupInput>,
  tokenizers: ReadonlyArray<string>,
  divisor: number
): CalibrationResult {
  const failures: string[] = [];
  const results: CalibrationGroupResult[] = [];
  if (!Number.isFinite(divisor) || divisor <= 0) {
    return { ok: false, divisor, results, failures: ["divisor must be > 0"] };
  }
  if (tokenizers.length < 2) {
    return { ok: false, divisor, results, failures: ["at least 2 frozen tokenizers required"] };
  }
  if (groups.length === 0) {
    return { ok: false, divisor, results, failures: ["at least 1 corpus group required"] };
  }
  for (const group of groups) {
    for (const tok of tokenizers) {
      let covered = 0;
      const ratios: number[] = [];
      let missingTok = false;
      for (const sample of group.samples) {
        const truth = sample.trueTokensByTokenizer[tok];
        if (typeof truth !== "number" || !Number.isFinite(truth) || truth < 0) {
          missingTok = true;
          continue;
        }
        const est = estimateTokens(sample.text, divisor).estTokens;
        if (est >= truth) covered += 1;
        if (truth > 0) ratios.push(est / truth);
      }
      const med = median(ratios);
      let reason: string | undefined;
      if (missingTok) {
        reason = "missing_tokenizer_truth";
      } else if (group.samples.length < CALIBRATION_MIN_SAMPLES) {
        reason = `sample_count_below_${CALIBRATION_MIN_SAMPLES}`;
      } else if (covered < group.samples.length) {
        reason = `underestimate_${group.samples.length - covered}_of_${group.samples.length}`;
      } else if (med > CALIBRATION_MAX_MEDIAN_RATIO) {
        reason = `median_ratio_exceeds_${CALIBRATION_MAX_MEDIAN_RATIO}`;
      }
      const passed = !reason;
      if (!passed) failures.push(`${group.groupId}/${tok}: ${reason}`);
      results.push({
        groupId: group.groupId,
        tokenizer: tok,
        sampleCount: group.samples.length,
        coveredCount: covered,
        medianRatio: med,
        passed,
        ...(reason ? { reason } : {})
      });
    }
  }
  return { ok: failures.length === 0, divisor, results, failures };
}

export function findUnifiedDivisor(
  groups: ReadonlyArray<CalibrationGroupInput>,
  tokenizers: ReadonlyArray<string>,
  candidates: ReadonlyArray<number>
): { ok: boolean; divisor: number | null; calibration: CalibrationResult | null } {
  for (const d of candidates) {
    const res = evaluateCalibration(groups, tokenizers, d);
    if (res.ok) return { ok: true, divisor: d, calibration: res };
  }
  return { ok: false, divisor: null, calibration: null };
}

// ─── G3 阈值推导（Spec §3 & 核心流程路径 B）──────────────────────────────────

export interface ProbeBucketStats {
  valid: number;
  attempts: number;
  failures: number;
}

export interface ProbeCellResult {
  comboId: string;
  assetType: CapacityAssetKind;
  sizeTokens: number;
  buckets: Record<NeedleBucket, ProbeBucketStats>;
}

export interface ProbeMatrixInput {
  reportId: string;
  matrixId: string;
  measuredAt: string;
  estimatorDivisor: number;
  frozenCombos: ReadonlyArray<string>;
  assetTypes: ReadonlyArray<CapacityAssetKind>;
  windowsByCombo: Record<string, number>;
  cells: ReadonlyArray<ProbeCellResult>;
}

export type DeriveThresholdErrorCode =
  | "missing_frozen_pair"
  | "insufficient_samples"
  | "below_floor"
  | "incomplete_ladder"
  | "incomplete_bisect"
  | "cap_below_floor";

export interface DerivedThreshold {
  recommendTokens: number;
  decidedBy: string[];
  binding: CapacityBinding;
  estimatorDivisor: number;
  reportId: string;
  measuredAt: string;
  matrixId: string;
  firstRoundFloorG: number;
  bisectPoint: number | null;
  bisectAllPassed: boolean;
  recallLimit: number;
  budgetCap: number;
  nonMonotonicCells: string[];
}

export type DeriveThresholdResult =
  | { ok: true; value: DerivedThreshold }
  | { ok: false; code: DeriveThresholdErrorCode; message: string };

const BUCKET_NAMES: readonly NeedleBucket[] = ["front", "mid", "tail"];

export function roundToHalfK(tokens: number): number {
  return Math.round(tokens / 500) * 500;
}

export function isCellSampleValid(cell: ProbeCellResult): boolean {
  for (const b of BUCKET_NAMES) {
    const stats = cell.buckets?.[b];
    if (!stats) return false;
    if (stats.valid !== BUCKET_VALID_TARGET) return false;
    if (stats.attempts < stats.valid || stats.attempts > BUCKET_MAX_ATTEMPTS) return false;
    if (stats.valid / stats.attempts < BUCKET_MIN_VALID_RATE) return false;
    if (!Number.isInteger(stats.failures) || stats.failures < 0 || stats.failures > stats.valid) {
      return false;
    }
  }
  return true;
}

export function passesCell(cell: ProbeCellResult): boolean {
  if (!isCellSampleValid(cell)) return false;
  let totalFailures = 0;
  for (const b of BUCKET_NAMES) {
    const f = cell.buckets[b].failures;
    if (f > BUCKET_MAX_FAILURES) return false;
    totalFailures += f;
  }
  return totalFailures <= CELL_MAX_FAILURES;
}

export function deriveThreshold(input: ProbeMatrixInput): DeriveThresholdResult {
  const {
    frozenCombos,
    assetTypes,
    windowsByCombo,
    cells,
    reportId,
    matrixId,
    measuredAt,
    estimatorDivisor
  } = input;

  if (frozenCombos.length === 0 || assetTypes.length === 0) {
    return { ok: false, code: "missing_frozen_pair", message: "frozenCombos/assetTypes empty" };
  }

  // Index cells by (comboId, assetType, sizeTokens)
  const cellMap = new Map<string, ProbeCellResult>();
  const combosSeen = new Set<string>();
  const pairSeen = new Set<string>();

  for (const cell of cells) {
    if (!isCellSampleValid(cell)) {
      return {
        ok: false,
        code: "insufficient_samples",
        message: `cell ${cell.comboId}:${cell.assetType}@${cell.sizeTokens} failed sample validity`
      };
    }
    const key = `${cell.comboId}|${cell.assetType}|${cell.sizeTokens}`;
    cellMap.set(key, cell);
    combosSeen.add(cell.comboId);
    pairSeen.add(`${cell.comboId}|${cell.assetType}`);
  }

  // 1. Frozen pairs & windows completeness
  for (const combo of frozenCombos) {
    if (!combosSeen.has(combo)) {
      return {
        ok: false,
        code: "missing_frozen_pair",
        message: `frozen combo missing from matrix: ${combo}`
      };
    }
    const win = windowsByCombo[combo];
    if (typeof win !== "number" || !Number.isFinite(win) || win <= 0) {
      return {
        ok: false,
        code: "missing_frozen_pair",
        message: `missing official window for combo: ${combo}`
      };
    }
    for (const assetType of assetTypes) {
      if (!pairSeen.has(`${combo}|${assetType}`)) {
        return {
          ok: false,
          code: "missing_frozen_pair",
          message: `frozen pair missing: ${combo}:${assetType}`
        };
      }
    }
  }

  // 2. Priority check: 1k rung must exist and pass for every (combo, assetType)
  for (const combo of frozenCombos) {
    for (const assetType of assetTypes) {
      const c1k = cellMap.get(`${combo}|${assetType}|1000`);
      if (!c1k) {
        return {
          ok: false,
          code: "incomplete_ladder",
          message: `missing 1k rung for ${combo}:${assetType}`
        };
      }
      if (!passesCell(c1k)) {
        return {
          ok: false,
          code: "below_floor",
          message: `1k rung failed for ${combo}:${assetType}`
        };
      }
    }
  }

  // 3. Ladder completeness & first-round limit1
  const limit1 = new Map<string, number>();
  const nonMonotonicCells: string[] = [];

  for (const combo of frozenCombos) {
    for (const assetType of assetTypes) {
      let firstFailIdx = -1;
      for (let i = 0; i < CAPACITY_LADDER_RUNGS.length; i += 1) {
        const rung = CAPACITY_LADDER_RUNGS[i]!;
        const c = cellMap.get(`${combo}|${assetType}|${rung}`);
        if (firstFailIdx === -1) {
          if (!c) {
            return {
              ok: false,
              code: "incomplete_ladder",
              message: `missing required rung ${rung} for ${combo}:${assetType}`
            };
          }
          if (!passesCell(c)) {
            firstFailIdx = i;
          }
        } else {
          // Must test up to 2 rungs after first failure (capped at 128k)
          const mustStopAt = Math.min(CAPACITY_LADDER_RUNGS.length - 1, firstFailIdx + 2);
          if (i <= mustStopAt) {
            if (!c) {
              return {
                ok: false,
                code: "incomplete_ladder",
                message: `missing post-fail rung ${rung} for ${combo}:${assetType}`
              };
            }
            if (passesCell(c)) {
              nonMonotonicCells.push(`${combo}:${assetType}@${rung}`);
            }
          }
        }
      }
      const maxPassIdx = firstFailIdx === -1 ? CAPACITY_LADDER_RUNGS.length - 1 : firstFailIdx - 1;
      limit1.set(`${combo}:${assetType}`, CAPACITY_LADDER_RUNGS[maxPassIdx]!);
    }
  }

  const G = Math.min(...limit1.values());
  const gIdx = CAPACITY_LADDER_RUNGS.indexOf(G as (typeof CAPACITY_LADDER_RUNGS)[number]);

  // 4. Phase 2 global bisect
  let bisectPoint: number | null = null;
  let bisectAllPassed = false;
  let recommend0 = G;

  if (G < 128000) {
    const nextRung = CAPACITY_LADDER_RUNGS[gIdx + 1]!;
    bisectPoint = roundToHalfK(Math.sqrt(G * nextRung));
    let allPass = true;
    for (const combo of frozenCombos) {
      for (const assetType of assetTypes) {
        const bc = cellMap.get(`${combo}|${assetType}|${bisectPoint}`);
        if (!bc) {
          return {
            ok: false,
            code: "incomplete_bisect",
            message: `missing global bisect ${bisectPoint} for ${combo}:${assetType}`
          };
        }
        if (!passesCell(bc)) {
          allPass = false;
        }
      }
    }
    bisectAllPassed = allPass;
    recommend0 = bisectAllPassed ? bisectPoint : G;
  }

  // 5. Common verified passing set V
  const V: number[] = CAPACITY_LADDER_RUNGS.filter((r) => r <= G);
  if (bisectPoint !== null && bisectAllPassed) {
    V.push(bisectPoint);
  }

  // 6. Budget cap (5% of min official window)
  const minWindow = Math.min(...frozenCombos.map((c) => windowsByCombo[c]!));
  const cap = Math.floor(BUDGET_WINDOW_SHARE * minWindow);
  if (cap < 1000) {
    return {
      ok: false,
      code: "cap_below_floor",
      message: `budget cap ${cap} < 1000 (minWindow=${minWindow})`
    };
  }

  const upperBound = Math.min(recommend0, cap);
  const eligible = V.filter((v) => v <= upperBound);
  const recommendTokens = Math.max(...eligible);
  const binding: CapacityBinding = recommend0 <= cap ? "recall" : "budget";

  // 7. Deterministic bytewise sorted decidedBy
  const decidedSet = new Set<string>();
  if (binding === "budget") {
    for (const combo of frozenCombos) {
      if (windowsByCombo[combo] === minWindow) decidedSet.add(combo);
    }
  } else if (G === 128000) {
    for (const combo of frozenCombos) {
      for (const assetType of assetTypes) decidedSet.add(`${combo}:${assetType}`);
    }
  } else if (recommend0 === bisectPoint) {
    for (const [pairKey, lim] of limit1.entries()) {
      if (lim === G) decidedSet.add(pairKey);
    }
  } else {
    // recommend0 === G (bisect failed in at least one pair)
    for (const [pairKey, lim] of limit1.entries()) {
      if (lim === G) decidedSet.add(pairKey);
    }
    if (bisectPoint !== null) {
      for (const combo of frozenCombos) {
        for (const assetType of assetTypes) {
          const bc = cellMap.get(`${combo}|${assetType}|${bisectPoint}`);
          if (bc && !passesCell(bc)) decidedSet.add(`${combo}:${assetType}`);
        }
      }
    }
  }

  const decidedBy = [...decidedSet].sort(compareBytewise);

  return {
    ok: true,
    value: {
      recommendTokens,
      decidedBy,
      binding,
      estimatorDivisor,
      reportId,
      measuredAt,
      matrixId,
      firstRoundFloorG: G,
      bisectPoint,
      bisectAllPassed,
      recallLimit: recommend0,
      budgetCap: cap,
      nonMonotonicCells: nonMonotonicCells.sort(compareBytewise)
    }
  };
}
