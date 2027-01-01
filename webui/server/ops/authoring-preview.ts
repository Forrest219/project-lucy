/**
 * REQ-0375 B4 — 直接预览作者复核（四个原写工具的预览分支）。
 *
 * 合同（Spec v0.3 <a href="#preview-failure-recovery">预览、失败与恢复</a>）：
 *
 * - 直接预览在原 `buildPlan` 得到**最终 perTarget** 之后运行作者复核；作者以
 *   `perTarget[i].payload`（实际提交候选）为目标与摘要来源；
 * - 作者结果成功且审计行落盘时，计划获得可选的 v2 `authoring` 绑定
 *   `{plan_schema_version:2, request_id, revision, rules_digest, request_fingerprint,
 *     per_target:[{id, candidate_digest, status, findings_digest}], authoring_digest}`；
 * - v1 计划（无 `authoring` 字段）摘要逐字节不变，提交时不做作者绑定核验；
 * - 作者步骤不可用 / 超时 / 忙或规则制品不可用 → 保留原预览（v1 计划）并标
 *   `status:"unavailable"` 与 `degraded:{reason}`，旧客户端无感；
 * - 作者执行一律经执行池 `runAuthor`（禁止直接调用同步 `executeAuthoring`），
 *   受 `AbortSignal` 与 3,000 ms 预算约束；
 * - 审计只落摘要与步骤（候选正文/材料/令牌不进入审计行）。
 */

import { verificationFields } from "./authoring-receipt.js";
import type { AuthorVerification } from "./authoring-engine.js";
import { createHash, randomUUID } from "node:crypto";
import { stableStringify } from "./ops-idempotency.js";
import { runAuthor } from "./authoring-pool.js";
import { authorRevision, rulesDigest } from "./authoring-engine.js";

/** 直接预览作者步骤预算（Spec 冻结：≤3,000 ms，且不延长原 120 s 硬截止）。 */
import { directPreviewKindOf, AUTHORING_PREVIEW_TIMEOUT_MS } from "./authoring-routing.js";
export { directPreviewKindOf, isDirectPreviewAuthoringTool, shouldRunDirectPreviewAuthoring,
  AUTHORING_PREVIEW_TIMEOUT_MS, type DirectPreviewKind } from "./authoring-routing.js";
/** 直接预览 `data.authoring.findings` 最多展示的发现数（阻断优先）。 */
export const AUTHORING_PREVIEW_FINDINGS_LIMIT = 20;
/** v2 计划绑定格式版本。 */
export const AUTHORING_PLAN_SCHEMA_VERSION = 2 as const;

const STABLE_FAILURE_CODES = new Set([
  "ops_authoring_unavailable",
  "ops_authoring_timeout",
  "ops_authoring_busy",
  "ops_authoring_audit_unavailable"
]);

export interface AuthoringPlanBindingTarget {
  id: string;
  candidate_digest: string;
  status: string;
  findings_digest: string;
}

export interface AuthoringPlanBinding {
  plan_schema_version: 2;
  request_id: string;
  revision: string;
  rules_digest: string;
  request_fingerprint: string;
  per_target: AuthoringPlanBindingTarget[];
  authoring_digest: string;
}

/** 审计行（与 `authoring-audit.ts` 的 `writeAuthorAudit` 行结构一致）。 */
export interface AuthoringAuditRowInput {
  run_id: string;
  plan_id?: string;
  actor: string;
  tool: string;
  target_digest: string;
  candidate_digest: string;
  revision: string;
  rules_digest: string;
  status: string;
  elapsed_ms: number;
  steps: unknown;
  policy_generation?: string;
  instance?: string;
  intent: string;
  target_kind: string;
  /** 适用时的失败分类；成功时为空（缺省不落库）。 */
  failure_category?: string;
}

export interface DirectPreviewPlanTarget {
  id: string;
  connectionId: string;
  payload: Record<string, unknown>;
  before?: unknown;
  after?: unknown;
  meta?: Record<string, unknown>;
}

export interface DirectAuthoringPreviewInput {
  projectRoot: string;
  actor: string;
  delegatedFrom: string | null;
  toolName: string;
  planId: string;
  request: Record<string, unknown>;
  perTarget: ReadonlyArray<DirectPreviewPlanTarget>;
  now?: () => number;
  timeoutMs?: number;
  signal?: AbortSignal;
  policyGeneration?: string;
  instance?: string;
}

export interface DirectAuthoringPreviewOk {
  ok: true;
  binding: AuthoringPlanBinding;
  responseAuthoring: Record<string, unknown>;
  auditRows: AuthoringAuditRowInput[];
}

export interface DirectAuthoringPreviewDegraded {
  ok: false;
  reason: string;
  responseAuthoring: Record<string, unknown>;
  auditRows: AuthoringAuditRowInput[];
}

export type DirectAuthoringPreviewOutcome =
  | DirectAuthoringPreviewOk
  | DirectAuthoringPreviewDegraded;

// ─── 摘要与规范化 ────────────────────────────────────────────────────────────

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** 实际提交候选（`perTarget.payload`）的规范化字节 SHA-256。 */
export function candidateDigestOf(payload: unknown): string {
  return sha256Hex(`lucy.ops.authoring.candidate\u0000${stableStringify(payload)}`);
}

/** 目标定位符摘要（仅定位，不含原值）。 */
export function targetDigestOf(target: unknown): string {
  return sha256Hex(`lucy.ops.authoring.target\u0000${stableStringify(target)}`);
}

export function targetFingerprintInput(input: {
  toolName: string;
  actor: string;
  delegatedFrom: string | null;
  perTarget: ReadonlyArray<{ id: string; connectionId: string; payload: unknown }>;
}): Record<string, unknown> {
  return {
    toolName: input.toolName,
    actor: input.actor,
    delegatedFrom: input.delegatedFrom,
    perTarget: input.perTarget.map((target) => ({
      id: target.id,
      connectionId: target.connectionId,
      payload: target.payload
    }))
  };
}

/** 请求指纹：plan 持久化字段即可复算（提交期核验用同一公式）。 */
export function requestFingerprintOf(input: {
  toolName: string;
  actor: string;
  delegatedFrom: string | null;
  perTarget: ReadonlyArray<{ id: string; connectionId: string; payload: unknown }>;
}): string {
  return sha256Hex(
    `lucy.ops.authoring.request\u0000${stableStringify(targetFingerprintInput(input))}`
  );
}

/** `authoring_digest = sha256(stableStringify(除该字段外的绑定))`。 */
export function computeAuthoringDigest(bindingWithoutDigest: object): string {
  const clone: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(bindingWithoutDigest as Record<string, unknown>)) {
    if (key === "authoring_digest" || value === undefined) continue;
    clone[key] = value;
  }
  return sha256Hex(`lucy.ops.authoring.binding\u0000${stableStringify(clone)}`);
}

export function withAuthoringDigest(
  base: Omit<AuthoringPlanBinding, "authoring_digest">
): AuthoringPlanBinding {
  return { ...base, authoring_digest: computeAuthoringDigest(base) };
}

const SEVERITY_RANK: Record<string, number> = { blocking: 0, warning: 1, info: 2 };
const SEVERITIES = new Set(["blocking", "warning", "info"]);

export interface NormalizedFinding {
  code: string;
  severity: "blocking" | "warning" | "info";
  rule_id: string;
  item?: string;
  field?: string;
  message: string;
  evidence_ref?: string;
}

export interface NormalizedStep {
  step_id: string;
  rules_digest: string;
  result: "passed" | "failed" | "skipped" | "unavailable";
  checks_applied: number;
  findings_count: number;
  duration_ms: number;
  failure_category?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeFinding(raw: unknown): NormalizedFinding | undefined {
  if (!isRecord(raw)) return undefined;
  const code = asString(raw.code) ?? asString(raw.rule_id) ?? "UNKNOWN";
  const severityRaw = typeof raw.severity === "string" ? raw.severity : "";
  const severity = (SEVERITIES.has(severityRaw) ? severityRaw : "warning") as
    | "blocking"
    | "warning"
    | "info";
  const finding: NormalizedFinding = {
    code,
    severity,
    rule_id: asString(raw.rule_id) ?? code,
    message: typeof raw.message === "string" ? raw.message : ""
  };
  const item = asString(raw.item);
  const field = asString(raw.field);
  const evidenceRef = asString(raw.evidence_ref);
  if (item !== undefined) finding.item = item;
  if (field !== undefined) finding.field = field;
  if (evidenceRef !== undefined) finding.evidence_ref = evidenceRef;
  return finding;
}

function compareStrings(left: string | undefined, right: string | undefined): number {
  const a = left ?? "";
  const b = right ?? "";
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareFindings(a: NormalizedFinding, b: NormalizedFinding): number {
  return (
    (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
    compareStrings(a.field, b.field) ||
    compareStrings(a.rule_id, b.rule_id) ||
    compareStrings(a.code, b.code) ||
    compareStrings(a.item, b.item) ||
    compareStrings(a.message, b.message)
  );
}

export function sortFindings(findings: ReadonlyArray<NormalizedFinding>): NormalizedFinding[] {
  return [...findings].sort(compareFindings);
}

/** findings 稳定摘要（排序后规范化字节 SHA-256）。 */
export function findingsDigestOf(findings: unknown): string {
  const normalized: NormalizedFinding[] = [];
  if (Array.isArray(findings)) {
    for (const raw of findings) {
      const item = normalizeFinding(raw);
      if (item) normalized.push(item);
    }
  }
  return sha256Hex(`lucy.ops.authoring.findings\u0000${stableStringify(sortFindings(normalized))}`);
}

interface NormalizedAuthorResult {
  verification?: AuthorVerification;
  status: "ready" | "needs_input" | "needs_review" | "denied" | "unavailable";
  findings: NormalizedFinding[];
  findingsTotal: number;
  steps: NormalizedStep[];
  checksApplied: number;
  revision?: string;
  rulesDigest?: string;
  hardFailure?: string;
}

const AUTHOR_STATUSES = new Set([
  "ready",
  "needs_input",
  "needs_review",
  "denied",
  "unavailable"
]);

const STEP_RESULTS = new Set(["passed", "failed", "skipped", "unavailable"]);

function normalizeAuthorResult(raw: unknown, topRulesDigest: string): NormalizedAuthorResult {
  const record = isRecord(raw) ? raw : {};
  const authoring = isRecord(record.authoring) ? record.authoring : {};

  const rawSteps = Array.isArray(authoring.steps)
    ? authoring.steps
    : Array.isArray(record.steps)
      ? record.steps
      : [];
  const steps: NormalizedStep[] = [];
  let hardFailure: string | undefined;
  for (const item of rawSteps) {
    if (!isRecord(item)) continue;
    const stepId = asString(item.step_id) ?? asString(item.stepId) ?? asString(item.id);
    if (!stepId) continue;
    const resultRaw = typeof item.result === "string" ? item.result : "";
    let result = (STEP_RESULTS.has(resultRaw) ? resultRaw : "failed") as NormalizedStep["result"];
    const checks = Math.max(0, Math.round(asNumber(item.checks_applied) ?? 0));
    let failureCategory = asString(item.failure_category);
    if (result === "passed" && checks <= 0) {
      // Spec：`passed` 步骤必须 `checks_applied > 0`，空规则/仅提示不得记成功。
      result = "failed";
      failureCategory = failureCategory ?? "no_checks_applied";
      hardFailure = hardFailure ?? "no_checks_applied";
    }
    const step: NormalizedStep = {
      step_id: stepId,
      rules_digest:
        asString(item.rules_digest) ??
        asString(authoring.rules_digest) ??
        topRulesDigest,
      result,
      checks_applied: checks,
      findings_count: Math.max(0, Math.round(asNumber(item.findings_count) ?? 0)),
      duration_ms: Math.max(0, Math.round(asNumber(item.duration_ms) ?? 0))
    };
    if (failureCategory) step.failure_category = failureCategory;
    steps.push(step);
  }

  const findings: NormalizedFinding[] = [];
  if (Array.isArray(record.findings)) {
    for (const item of record.findings) {
      const normalized = normalizeFinding(item);
      if (normalized) findings.push(normalized);
    }
  }
  const sortedFindings = sortFindings(findings);

  const rawTotal = asNumber(authoring.findings_total);
  const findingsTotal = Math.max(
    sortedFindings.length,
    rawTotal === undefined ? 0 : Math.max(0, Math.round(rawTotal))
  );

  const recordedChecks = asNumber(authoring.checks_applied);
  const checksApplied =
    recordedChecks !== undefined
      ? Math.max(0, Math.round(recordedChecks))
      : steps.reduce((sum, step) => sum + step.checks_applied, 0);

  const statusRaw = typeof record.status === "string" ? record.status : "unavailable";
  let status = (AUTHOR_STATUSES.has(statusRaw) ? statusRaw : "unavailable") as
    NormalizedAuthorResult["status"];

  const anyPassed = steps.some((step) => step.result === "passed");
  if (status === "ready" && (!anyPassed || hardFailure !== undefined)) {
    if (hardFailure === undefined) hardFailure = "no_passed_steps";
    status = "unavailable";
  }
  if (status === "ready" && steps.some((step) => step.result === "unavailable")) {
    status = "unavailable";
  }
  if (status === "ready" && steps.some((step) => step.result === "failed")) {
    status = "needs_review";
  }
  if (status === "ready" && sortedFindings.some((finding) => finding.severity === "blocking")) {
    status = "needs_review";
  }

  return {
    status,
    ...verificationFields(authoring.verification, steps, status),
    findings: sortedFindings,
    findingsTotal,
    steps,
    checksApplied,
    ...(asString(authoring.revision) ? { revision: asString(authoring.revision) } : {}),
    ...(asString(authoring.rules_digest) ? { rulesDigest: asString(authoring.rules_digest) } : {}),
    ...(hardFailure === undefined ? {} : { hardFailure })
  };
}

/**
 * 直接预览内部载体（P0-1 / P0-5）：适配器在授权下读回的当前原文与 restore
 * 目标历史字节，仅通过 WeakMap 依附于 perTarget 对象，绝不进入公共响应、
 * 计划持久化或候选摘要。键为 perTarget 对象本身。
 */
export interface DirectPreviewInternalFacts {
  /** 服务端原授权下取得的当前原文（顶层 `original`，`origin:"read"`）。 */
  original?: Record<string, unknown>;
  /** restore：适配器解析出的目标历史字节（作为 `candidate` 传给执行器）。 */
  restoreCandidate?: string;
}

const DIRECT_PREVIEW_FACTS = new WeakMap<object, DirectPreviewInternalFacts>();

export function setDirectPreviewInternalFacts(
  target: object,
  facts: DirectPreviewInternalFacts
): void {
  if (!target || typeof target !== "object") return;
  DIRECT_PREVIEW_FACTS.set(target, facts);
}

export function getDirectPreviewInternalFacts(
  target: object
): DirectPreviewInternalFacts | undefined {
  if (!target || typeof target !== "object") return undefined;
  return DIRECT_PREVIEW_FACTS.get(target);
}

interface BuiltAuthorRequest {
  authorInput: {
    intent: string;
    target: Record<string, unknown>;
    materials?: unknown;
    candidate?: unknown;
    base_version?: unknown;
    original?: Record<string, unknown>;
    restore?: boolean;
    preview?: boolean;
  };
  targetLocator: Record<string, unknown>;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** 空字符串的 SHA-256：原预览 `before.files` 用它表示目标文件当前不存在。 */
const EMPTY_CONTENT_SHA256 = sha256Hex("");

function normalizeContentPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * 仅从原预览的 `target.before.files` 读取语义 Overlay 自身条目（不得重读磁盘）：
 * 跳过 `_schema/` 下的 Manifest 文件与其他文件，只接受
 * `semantic-layer/<connectionId>/<table>.yaml`。
 */
function semanticOverlayFromBefore(
  before: unknown,
  connectionId: string,
  table: string
): { filePath: string; contentHash: string } | undefined {
  if (!isRecord(before) || !Array.isArray(before.files)) return undefined;
  const expected = normalizeContentPath(`semantic-layer/${connectionId}/${table}.yaml`);
  for (const file of before.files) {
    if (!isRecord(file)) continue;
    if (typeof file.filePath !== "string" || typeof file.contentHash !== "string") continue;
    const filePath = normalizeContentPath(file.filePath);
    if (filePath.split("/").includes("_schema")) continue;
    if (filePath !== expected) continue;
    return { filePath, contentHash: file.contentHash };
  }
  return undefined;
}

function buildTableScopeRequest(
  input: DirectAuthoringPreviewInput,
  target: DirectPreviewPlanTarget
): BuiltAuthorRequest {
  const payload = target.payload;
  const connectionId =
    asString(payload.connectionId) ?? asString(payload.connection_id) ?? asString(target.connectionId);
  if (!connectionId) throw Object.assign(new Error("ops_authoring_unavailable"), { code: "ops_authoring_unavailable" });
  const removeSchema = asString(payload.removeSchema) ?? asString(payload.remove_schema);
  const baseline = isRecord(payload.baseline) ? payload.baseline : {};
  const before = isRecord(target.before) ? target.before : {};
  const after = isRecord(target.after) ? target.after : {};
  const enabledTables = stringArray(
    payload.enabledTables ??
      payload.enabled_tables ??
      after.enabledTables ??
      baseline.enabledTables ??
      before.enabledTables
  );
  const currentTables = stringArray(baseline.enabledTables ?? before.enabledTables);

  const schemas = new Set<string>();
  for (const table of enabledTables) {
    const dot = table.indexOf(".");
    if (dot > 0) schemas.add(table.slice(0, dot));
  }
  const locator: Record<string, unknown> = {
    kind: "table_scope",
    connection_id: connectionId
  };
  if (removeSchema) {
    locator.schema = removeSchema;
    locator.tables = [];
  } else {
    if (schemas.size === 1) {
      locator.schema = [...schemas][0];
    }
    locator.tables = enabledTables;
  }

  return {
    targetLocator: locator,
    authorInput: {
      intent: "update",
      target: locator,
      materials: {
        source: "direct_preview",
        connection_id: connectionId,
        current_tables: currentTables,
        ...(removeSchema ? { remove_schema: removeSchema } : {})
      },
      candidate: removeSchema
        ? { remove_schema: removeSchema }
        : { enabled_tables: enabledTables },
      preview: true
    }
  };
}

function buildSemanticRequest(
  _input: DirectAuthoringPreviewInput,
  target: DirectPreviewPlanTarget
): BuiltAuthorRequest {
  const payload = target.payload;
  const connectionId =
    asString(payload.connectionId) ?? asString(payload.connection_id) ?? asString(target.connectionId);
  const schema = asString(payload.schema) ?? asString(payload.schemaName) ?? asString(payload.schema_name);
  const table = asString(payload.table);
  if (!connectionId || !schema || !table) {
    throw Object.assign(new Error("ops_authoring_unavailable"), { code: "ops_authoring_unavailable" });
  }
  const action = payload.action === "restore" ? "restore" : "import";
  const locator: Record<string, unknown> = {
    kind: "semantic",
    connection_id: connectionId,
    schema,
    table
  };
  const facts = getDirectPreviewInternalFacts(target);
  const candidate =
    action === "restore"
      ? facts?.restoreCandidate
      : typeof payload.yaml === "string"
        ? payload.yaml
        : undefined;
  const overlay = semanticOverlayFromBefore(target.before, connectionId, table);
  const overlayHash =
    overlay !== undefined && overlay.contentHash !== EMPTY_CONTENT_SHA256
      ? overlay.contentHash
      : undefined;
  const intent = action === "restore" ? "review" : overlayHash !== undefined ? "update" : "create";
  // base_version 仅是不透明版本标识/摘要，不得承载原文正文。
  const baseVersion =
    action === "restore"
      ? asString(payload.versionId) ?? asString(payload.version_id)
      : overlayHash;
  const original = facts?.original;

  return {
    targetLocator: locator,
    authorInput: {
      intent,
      target: locator,
      materials: {
        source: "direct_preview",
        connection_id: connectionId,
        schema,
        table
      },
      ...(candidate === undefined ? {} : { candidate }),
      ...(baseVersion === undefined ? {} : { base_version: baseVersion }),
      ...(original === undefined ? {} : { original }),
      ...(action === "restore" ? { restore: true } : {}),
      preview: true
    }
  };
}

function buildManifestRequest(
  _input: DirectAuthoringPreviewInput,
  target: DirectPreviewPlanTarget
): BuiltAuthorRequest {
  const payload = target.payload;
  const connectionId =
    asString(payload.connectionId) ?? asString(payload.connection_id) ?? asString(target.connectionId);
  const schema =
    asString(payload.schemaName) ??
    asString(payload.schema_name) ??
    asString(payload.schema);
  const table = asString(payload.table);
  if (!connectionId || !schema || !table || typeof payload.yaml !== "string") {
    throw Object.assign(new Error("ops_authoring_unavailable"), { code: "ops_authoring_unavailable" });
  }
  const locator: Record<string, unknown> = {
    kind: "manifest",
    connection_id: connectionId,
    schema,
    table
  };
  const before = isRecord(target.before) ? target.before : {};
  const baseVersion =
    asString(before.before_image_digest) ??
    asString(before.beforeImageDigest) ??
    asString(target.before);
  const original = getDirectPreviewInternalFacts(target)?.original;
  return {
    targetLocator: locator,
    authorInput: {
      intent: "create",
      target: locator,
      materials: {
        source: "direct_preview",
        connection_id: connectionId,
        schema,
        table
      },
      candidate: payload.yaml,
      ...(baseVersion === undefined ? {} : { base_version: baseVersion }),
      ...(original === undefined ? {} : { original }),
      preview: true
    }
  };
}

function buildWikiRequest(
  _input: DirectAuthoringPreviewInput,
  target: DirectPreviewPlanTarget
): BuiltAuthorRequest {
  const payload = target.payload;
  const meta = isRecord(target.meta) ? target.meta : {};
  const key = asString(payload.key) ?? asString(meta.wikiKey);
  if (!key) throw Object.assign(new Error("ops_authoring_unavailable"), { code: "ops_authoring_unavailable" });
  const operationRaw = asString(payload.operation) ?? "update";
  const mode = asString(payload.mode);
  const locator: Record<string, unknown> = { kind: "wiki", wiki_key: key };

  let intent = "update";
  if (operationRaw === "restore") intent = "review";
  else if (operationRaw === "create" || (operationRaw === "upload" && mode === "create")) intent = "create";

  const facts = getDirectPreviewInternalFacts(target);
  let candidate: string | undefined;
  if (operationRaw === "restore") {
    // restore 的候选是适配器解析出的目标历史字节；缺快照时留空交引擎待核。
    candidate = facts?.restoreCandidate;
  } else if (operationRaw === "upload") {
    candidate = typeof payload.markdown === "string" ? payload.markdown : undefined;
  } else if (operationRaw === "create" || operationRaw === "update") {
    candidate =
      typeof payload.content === "string"
        ? payload.content
        : typeof payload.markdown === "string"
          ? payload.markdown
          : undefined;
  }
  const expected = payload.expected;
  const beforeVersion =
    isRecord(target.before) && typeof target.before.current_file_version === "string"
      ? (target.before.current_file_version as string)
      : undefined;
  // restore 正确绑定版本引用（version_id），其余沿用 expected/current_file_version；
  // base_version 仅是不透明版本标识/摘要。
  const baseVersion =
    operationRaw === "restore"
      ? asString(payload.version_id) ??
        asString(payload.versionId) ??
        (typeof expected === "string" ? expected : beforeVersion)
      : typeof expected === "string"
        ? expected
        : beforeVersion;
  const original = facts?.original;

  return {
    targetLocator: locator,
    authorInput: {
      intent,
      target: locator,
      materials: {
        source: "direct_preview",
        wiki_key: key,
        operation: operationRaw
      },
      ...(candidate === undefined ? {} : { candidate }),
      ...(baseVersion === undefined ? {} : { base_version: baseVersion }),
      ...(original === undefined ? {} : { original }),
      ...(operationRaw === "restore" ? { restore: true } : {}),
      preview: true
    }
  };
}

function buildAuthorRequest(
  input: DirectAuthoringPreviewInput,
  target: DirectPreviewPlanTarget
): BuiltAuthorRequest {
  const kind = directPreviewKindOf(input.toolName);
  switch (kind) {
    case "table_scope":
      return buildTableScopeRequest(input, target);
    case "semantic":
      return buildSemanticRequest(input, target);
    case "manifest":
      return buildManifestRequest(input, target);
    case "wiki":
      return buildWikiRequest(input, target);
    default:
      throw Object.assign(new Error("ops_authoring_unavailable"), { code: "ops_authoring_unavailable" });
  }
}

// ─── 稳定原因码 ──────────────────────────────────────────────────────────────

function stableReasonOf(err: unknown, timedOut: boolean): string {
  if (timedOut) return "ops_authoring_timeout";
  const code = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  if (typeof code === "string" && STABLE_FAILURE_CODES.has(code)) return code;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  for (const candidate of STABLE_FAILURE_CODES) {
    if (message.includes(candidate)) return candidate;
  }
  return "ops_authoring_unavailable";
}

function failureReasonFromResult(result: NormalizedAuthorResult): string {
  for (const step of result.steps) {
    if (step.result !== "passed" && step.failure_category && STABLE_FAILURE_CODES.has(step.failure_category)) {
      return step.failure_category;
    }
  }
  if (result.hardFailure) return "ops_authoring_unavailable";
  return "ops_authoring_unavailable";
}

/** 审计行“适用的失败分类”：成功（ready）为空；否则取硬失败/首个未通过步骤分类。 */
function failureCategoryOfResult(result: NormalizedAuthorResult): string | undefined {
  if (result.status === "ready") return undefined;
  if (result.hardFailure) return result.hardFailure;
  for (const step of result.steps) {
    if (step.result !== "passed" && step.failure_category) return step.failure_category;
  }
  return undefined;
}

function fallbackIntentForKind(kind: string): string {
  if (kind === "table_scope") return "update";
  if (kind === "wiki") return "update";
  return "create";
}

// ─── 响应构造 ────────────────────────────────────────────────────────────────

function summarizeSteps(steps: ReadonlyArray<NormalizedStep>): string[] {
  const seen: string[] = [];
  for (const step of steps) {
    if (!seen.includes(step.step_id)) seen.push(step.step_id);
  }
  return seen;
}

interface TargetSummary {
  verification?: AuthorVerification;
  target_id: string;
  status: string;
  candidate_digest: string;
  checks_applied: number;
  findings_count: number;
  step_ids: string[];
}

function buildDegradedResult(input: {
  requestId: string;
  revision: string;
  rulesDigest: string;
  planId: string;
  planSchemaVersion: number;
  reason: string;
  steps: NormalizedStep[];
  targets: TargetSummary[];
  findings: NormalizedFinding[];
  findingsTotal: number;
  elapsedMs: number;
}): Record<string, unknown> {
  const response: Record<string, unknown> = {
    request_id: input.requestId,
    revision: input.revision,
    rules_digest: input.rulesDigest,
    plan_id: input.planId,
    plan_schema_version: input.planSchemaVersion,
    status: "unavailable",
    steps: input.steps,
    targets: input.targets,
    findings_total: input.findingsTotal,
    findings: input.findings,
    degraded: { reason: input.reason }
  };
  return response;
}

/**
 * 将已有 `authoring` 响应改写为降级摘要（审计写失败 / 回落 v1 时由编排层调用）。
 */
export function buildDegradedAuthoringResponse(
  base: Record<string, unknown>,
  reason: string,
  planSchemaVersion = 1
): Record<string, unknown> {
  const steps = Array.isArray(base.steps) ? base.steps : [];
  const targetsRaw = Array.isArray(base.targets) ? base.targets : [];
  const targets = targetsRaw.map((item) => {
    if (!isRecord(item)) return item;
    const copy = { ...item };
    delete copy.verification;
    return { ...copy, status: "unavailable" };
  });
  const findings = Array.isArray(base.findings) ? base.findings : [];
  return buildDegradedResult({
    requestId: typeof base.request_id === "string" ? base.request_id : `auth_${randomUUID()}`,
    revision: typeof base.revision === "string" ? base.revision : "unavailable",
    rulesDigest: typeof base.rules_digest === "string" ? base.rules_digest : "unavailable",
    planId: typeof base.plan_id === "string" ? base.plan_id : "",
    planSchemaVersion,
    reason,
    steps: steps as NormalizedStep[],
    targets: targets as TargetSummary[],
    findings: findings as NormalizedFinding[],
    findingsTotal:
      typeof base.findings_total === "number" ? base.findings_total : findings.length,
    elapsedMs: 0
  });
}

// ─── 直接预览作者执行 ────────────────────────────────────────────────────────

export async function runDirectAuthoringPreview(
  input: DirectAuthoringPreviewInput
): Promise<DirectAuthoringPreviewOutcome> {
  const now = input.now ?? Date.now;
  const startedAt = now();
  const requestId = `auth_${randomUUID()}`;
  const timeoutMs =
    typeof input.timeoutMs === "number" && input.timeoutMs > 0
      ? input.timeoutMs
      : AUTHORING_PREVIEW_TIMEOUT_MS;

  let revision: string;
  let rules: string;
  try {
    revision = authorRevision();
  } catch {
    revision = "unavailable";
  }
  try {
    rules = rulesDigest();
  } catch {
    rules = "";
  }
  if (revision === "unavailable" || !rules) {
    return degradedWithoutRun(input, {
      requestId,
      revision: revision === "unavailable" ? "unavailable" : revision,
      rulesDigest: rules || "unavailable",
      reason: "ops_authoring_unavailable",
      elapsedMs: Math.max(0, now() - startedAt),
      policyGeneration: input.policyGeneration,
      instance: input.instance
    });
  }

  // 先校验所有目标结构（失败即降级，不调用执行池）。
  const prepared: Array<{
    index: number;
    target: DirectPreviewPlanTarget;
    built: BuiltAuthorRequest;
  }> = [];
  try {
    for (let index = 0; index < input.perTarget.length; index += 1) {
      const target = input.perTarget[index]!;
      prepared.push({ index, target, built: buildAuthorRequest(input, target) });
    }
  } catch {
    return degradedWithoutRun(input, {
      requestId,
      revision,
      rulesDigest: rules,
      reason: "ops_authoring_unavailable",
      elapsedMs: Math.max(0, now() - startedAt),
      policyGeneration: input.policyGeneration,
      instance: input.instance
    });
  }

  const controller = new AbortController();
  const parentSignal = input.signal;
  let parentAbort: (() => void) | undefined;
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else {
      parentAbort = () => controller.abort();
      parentSignal.addEventListener("abort", parentAbort, { once: true });
    }
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(Object.assign(new Error("ops_authoring_timeout"), { code: "ops_authoring_timeout" }));
    }, timeoutMs);
  });

  let results: Array<{ index: number; elapsedMs: number; raw: unknown }>;
  try {
    const runPromise = Promise.all(
      prepared.map(async (entry) => {
        const targetStarted = now();
        try {
          const raw = await runAuthor(entry.built.authorInput, controller.signal);
          return { index: entry.index, elapsedMs: Math.max(0, now() - targetStarted), raw };
        } catch (err) {
          controller.abort();
          throw err;
        }
      })
    );
    results = await Promise.race([runPromise, timeoutPromise]);
  } catch (err) {
    controller.abort();
    const reason = stableReasonOf(err, timedOut);
    return degradedWithoutRun(input, {
      requestId,
      revision,
      rulesDigest: rules,
      reason,
      elapsedMs: Math.max(0, now() - startedAt),
      policyGeneration: input.policyGeneration,
      instance: input.instance
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (parentAbort && parentSignal) parentSignal.removeEventListener("abort", parentAbort);
  }

  const byIndex = new Map(results.map((item) => [item.index, item]));
  const normalized: NormalizedAuthorResult[] = [];
  for (let index = 0; index < prepared.length; index += 1) {
    const result = byIndex.get(index);
    normalized.push(normalizeAuthorResult(result?.raw, rules));
  }

  // 引擎返回 unavailable / 硬失败（空规则通过、无 passed 步骤）→ 整次预览降级 v1。
  const unavailableIndex = normalized.findIndex(
    (item) => item.status === "unavailable" || item.hardFailure !== undefined
  );
  if (unavailableIndex >= 0) {
    const failed = normalized[unavailableIndex]!;
    const reason = failureReasonFromResult(failed);
    return buildOutcomeFromNormalized(input, {
      requestId,
      revision,
      rulesDigest: rules,
      prepared,
      normalized,
      results,
      startedAt,
      now,
      degradedReason: reason
    });
  }

  return buildOutcomeFromNormalized(input, {
    requestId,
    revision,
    rulesDigest: rules,
    prepared,
    normalized,
    results,
    startedAt,
    now
  });
}

function degradedWithoutRun(
  input: DirectAuthoringPreviewInput,
  options: {
    requestId: string;
    revision: string;
    rulesDigest: string;
    reason: string;
    elapsedMs: number;
    policyGeneration?: string;
    instance?: string;
  }
): DirectAuthoringPreviewDegraded {
  const duration = Math.max(0, Math.round(options.elapsedMs));
  const steps: NormalizedStep[] = [
    {
      step_id: "orchestrate",
      rules_digest: options.rulesDigest,
      result: "unavailable",
      checks_applied: 0,
      findings_count: 0,
      duration_ms: duration,
      failure_category: options.reason
    }
  ];
  const targets: TargetSummary[] = input.perTarget.map((target) => ({
    target_id: target.id,
    status: "unavailable",
    candidate_digest: candidateDigestOf(target.payload),
    checks_applied: 0,
    findings_count: 0,
    step_ids: ["orchestrate"]
  }));
  const responseAuthoring = buildDegradedResult({
    requestId: options.requestId,
    revision: options.revision,
    rulesDigest: options.rulesDigest,
    planId: input.planId,
    planSchemaVersion: 1,
    reason: options.reason,
    steps,
    targets,
    findings: [],
    findingsTotal: 0,
    elapsedMs: duration
  });
  const auditRows: AuthoringAuditRowInput[] = input.perTarget.map((target, index) => {
    const fallbackKind = directPreviewKindOf(input.toolName) ?? "unknown";
    let locator: Record<string, unknown> = { kind: fallbackKind, id: target.id };
    let intent = fallbackIntentForKind(fallbackKind);
    let targetKind = fallbackKind;
    try {
      const built = buildAuthorRequest(input, target);
      locator = built.targetLocator;
      intent = built.authorInput.intent;
      targetKind = String(built.targetLocator.kind ?? fallbackKind);
    } catch {
      // 结构不可解析时仍以最小定位符留痕（不含原值）。
    }
    return {
      run_id: `${options.requestId}:${index}`,
      plan_id: input.planId,
      actor: input.actor,
      tool: input.toolName,
      intent,
      target_kind: targetKind,
      target_digest: targetDigestOf(locator),
      candidate_digest: candidateDigestOf(target.payload),
      revision: options.revision,
      rules_digest: options.rulesDigest,
      status: "unavailable",
      elapsed_ms: duration,
      steps,
      failure_category: options.reason,
      ...(options.policyGeneration ? { policy_generation: options.policyGeneration } : {}),
      ...(options.instance ? { instance: options.instance } : {})
    };
  });
  return {
    ok: false,
    reason: options.reason,
    responseAuthoring,
    auditRows
  };
}

function buildOutcomeFromNormalized(
  input: DirectAuthoringPreviewInput,
  ctx: {
    requestId: string;
    revision: string;
    rulesDigest: string;
    prepared: Array<{ index: number; target: DirectPreviewPlanTarget; built: BuiltAuthorRequest }>;
    normalized: NormalizedAuthorResult[];
    results: Array<{ index: number; elapsedMs: number; raw: unknown }>;
    startedAt: number;
    now: () => number;
    degradedReason?: string;
  }
): DirectAuthoringPreviewOutcome {
  const elapsedByIndex = new Map(ctx.results.map((item) => [item.index, item.elapsedMs]));
  const allSteps: NormalizedStep[] = [];
  const allFindings: NormalizedFinding[] = [];
  const targetSummaries: TargetSummary[] = [];
  const bindingTargets: AuthoringPlanBindingTarget[] = [];
  let findingsTotal = 0;

  for (let index = 0; index < ctx.prepared.length; index += 1) {
    const entry = ctx.prepared[index]!;
    const result = ctx.normalized[index]!;
    const candidateDigest = candidateDigestOf(entry.target.payload);
    const stepIds = summarizeSteps(result.steps);
    allSteps.push(...result.steps);
    allFindings.push(...result.findings);
    findingsTotal += result.findingsTotal;
    targetSummaries.push({
      ...(result.verification ? { verification: result.verification } : {}),
      target_id: entry.target.id,
      status: result.status,
      candidate_digest: candidateDigest,
      checks_applied: result.checksApplied,
      findings_count: result.findingsTotal,
      step_ids: stepIds
    });
    bindingTargets.push({
      id: entry.target.id,
      candidate_digest: candidateDigest,
      status: result.status,
      findings_digest: findingsDigestOf(result.findings)
    });
  }

  const sortedFindings = sortFindings(allFindings);
  const displayedFindings = sortedFindings.slice(0, AUTHORING_PREVIEW_FINDINGS_LIMIT);
  const elapsedMs = Math.max(0, ctx.now() - ctx.startedAt);

  let status: string;
  if (ctx.degradedReason !== undefined) {
    status = "unavailable";
  } else if (ctx.normalized.some((item) => item.status === "needs_input")) {
    status = "needs_input";
  } else if (
    ctx.normalized.some((item) => item.status === "needs_review" || item.status === "denied")
  ) {
    status = "needs_review";
  } else {
    status = "ready";
    // 有未展示发现或有阻断发现时不得为 ready。
    if (
      findingsTotal > displayedFindings.length ||
      displayedFindings.some((finding) => finding.severity === "blocking")
    ) {
      status = "needs_review";
    }
  }

  const auditRows: AuthoringAuditRowInput[] = ctx.prepared.map((entry, index) => {
    const result = ctx.normalized[index]!;
    const candidateDigest = candidateDigestOf(entry.target.payload);
    const failureCategory = ctx.degradedReason ?? failureCategoryOfResult(result);
    return {
      run_id: `${ctx.requestId}:${index}`,
      plan_id: input.planId,
      actor: input.actor,
      tool: input.toolName,
      intent: entry.built.authorInput.intent,
      target_kind: String(entry.built.targetLocator.kind ?? "unknown"),
      target_digest: targetDigestOf(entry.built.targetLocator),
      candidate_digest: candidateDigest,
      revision: ctx.revision,
      rules_digest: ctx.rulesDigest,
      status: result.status,
      elapsed_ms: Math.max(0, Math.round(elapsedByIndex.get(index) ?? 0)),
      steps: result.steps,
      ...(failureCategory === undefined ? {} : { failure_category: failureCategory }),
      ...(input.policyGeneration ? { policy_generation: input.policyGeneration } : {}),
      ...(input.instance ? { instance: input.instance } : {})
    };
  });

  if (ctx.degradedReason !== undefined) {
    const responseAuthoring = buildDegradedResult({
      requestId: ctx.requestId,
      revision: ctx.revision,
      rulesDigest: ctx.rulesDigest,
      planId: input.planId,
      planSchemaVersion: 1,
      reason: ctx.degradedReason,
      steps: allSteps,
      targets: targetSummaries,
      findings: displayedFindings,
      findingsTotal,
      elapsedMs
    });
    return {
      ok: false,
      reason: ctx.degradedReason,
      responseAuthoring,
      auditRows
    };
  }

  const bindingBase: Omit<AuthoringPlanBinding, "authoring_digest"> = {
    plan_schema_version: AUTHORING_PLAN_SCHEMA_VERSION,
    request_id: ctx.requestId,
    revision: ctx.revision,
    rules_digest: ctx.rulesDigest,
    request_fingerprint: requestFingerprintOf({
      toolName: input.toolName,
      actor: input.actor,
      delegatedFrom: input.delegatedFrom,
      perTarget: ctx.prepared.map((entry) => ({
        id: entry.target.id,
        connectionId: entry.target.connectionId,
        payload: entry.target.payload
      }))
    }),
    per_target: bindingTargets
  };
  const binding = withAuthoringDigest(bindingBase);

  const responseAuthoring: Record<string, unknown> = {
    request_id: ctx.requestId,
    revision: ctx.revision,
    rules_digest: ctx.rulesDigest,
    plan_id: input.planId,
    plan_schema_version: AUTHORING_PLAN_SCHEMA_VERSION,
    status,
    steps: allSteps,
    targets: targetSummaries,
    findings_total: findingsTotal,
    findings: displayedFindings
  };

  return {
    ok: true,
    binding,
    responseAuthoring,
    auditRows
  };
}

// ─── 提交期 v2 绑定核验 ──────────────────────────────────────────────────────

export interface AuthoringPlanBindingCheckPlan {
  planId: string;
  toolName: string;
  actor: string;
  delegatedFrom: string | null;
  perTarget: ReadonlyArray<{ id: string; connectionId: string; payload: unknown }>;
  authoring?: unknown;
}

export type AuthoringBindingCheckResult =
  | { ok: true }
  | { ok: false; code: string; reason: string };

function checkFailure(code: string, reason: string): AuthoringBindingCheckResult {
  return { ok: false, code, reason };
}

/**
 * 提交 v2 计划前核验作者绑定（幂等重放判定之后、再授权与认领之前）：
 * `plan_schema_version`、重算 `authoring_digest`、当前 `authorRevision()` /
 * `rulesDigest()` 与绑定一致（换版、规则更新或制品不可用时拒绝旧 v2）、请求指纹、
 * `candidate_digest` 与存储计划载荷一致，且 `authoring_runs` 存在对应
 * `(request_id, target_index)`、`plan_id`、`candidate_digest` 行。
 *
 * v1 计划（`authoring` 缺省）直接通过，不补造作者痕迹。
 */
export function verifyAuthoringPlanBinding(
  plan: AuthoringPlanBindingCheckPlan,
  hasAudit: (runId: string, planId: string, candidateDigest: string) => boolean
): AuthoringBindingCheckResult {
  if (plan.authoring === undefined) return { ok: true };

  if (!isRecord(plan.authoring)) {
    return checkFailure("ops_plan_authoring_missing", "authoring_binding_missing");
  }
  const binding = plan.authoring;

  if (binding.plan_schema_version === undefined) {
    return checkFailure("ops_plan_authoring_missing", "plan_schema_version_missing");
  }
  if (binding.plan_schema_version !== AUTHORING_PLAN_SCHEMA_VERSION) {
    return checkFailure("ops_plan_authoring_mismatch", "plan_schema_version_unsupported");
  }

  const requestId = asString(binding.request_id);
  const revision = asString(binding.revision);
  const rulesDigestValue = asString(binding.rules_digest);
  const fingerprint = asString(binding.request_fingerprint);
  const authoringDigest = asString(binding.authoring_digest);
  if (!requestId || !revision || !rulesDigestValue || !fingerprint || !authoringDigest) {
    return checkFailure("ops_plan_authoring_missing", "authoring_binding_incomplete");
  }
  if (!Array.isArray(binding.per_target)) {
    return checkFailure("ops_plan_authoring_missing", "authoring_per_target_missing");
  }
  const perTarget = binding.per_target;
  if (perTarget.length !== plan.perTarget.length) {
    return checkFailure("ops_plan_authoring_mismatch", "per_target_length_mismatch");
  }

  const expectedDigest = computeAuthoringDigest(binding);
  if (expectedDigest !== authoringDigest) {
    return checkFailure("ops_plan_authoring_mismatch", "authoring_digest_mismatch");
  }

  // 过期的新提交：不兼容换版 / 规则更新 / 运行时制品不可用一律拒绝旧 v2。
  let currentRevision: string | undefined;
  try {
    const value = authorRevision();
    currentRevision =
      typeof value === "string" && value.length > 0 && value !== "unavailable" ? value : undefined;
  } catch {
    currentRevision = undefined;
  }
  if (currentRevision !== revision) {
    return checkFailure("ops_plan_authoring_mismatch", "authoring_revision_mismatch");
  }

  let currentRulesDigest: string | undefined;
  try {
    const value = rulesDigest();
    currentRulesDigest = typeof value === "string" && value.length > 0 ? value : undefined;
  } catch {
    currentRulesDigest = undefined;
  }
  if (currentRulesDigest !== rulesDigestValue) {
    return checkFailure("ops_plan_authoring_mismatch", "authoring_rules_digest_mismatch");
  }

  const expectedFingerprint = requestFingerprintOf({
    toolName: plan.toolName,
    actor: plan.actor,
    delegatedFrom: plan.delegatedFrom,
    perTarget: plan.perTarget.map((target) => ({
      id: target.id,
      connectionId: target.connectionId,
      payload: target.payload
    }))
  });
  if (expectedFingerprint !== fingerprint) {
    return checkFailure("ops_plan_authoring_mismatch", "request_fingerprint_mismatch");
  }

  for (let index = 0; index < perTarget.length; index += 1) {
    const entry = perTarget[index];
    if (!isRecord(entry)) {
      return checkFailure("ops_plan_authoring_missing", "authoring_target_missing");
    }
    const candidateDigest = asString(entry.candidate_digest);
    if (!asString(entry.id) || !candidateDigest || !asString(entry.status) || !asString(entry.findings_digest)) {
      return checkFailure("ops_plan_authoring_missing", "authoring_target_incomplete");
    }
    const target = plan.perTarget[index]!;
    if (entry.id !== target.id) {
      return checkFailure("ops_plan_authoring_mismatch", "target_id_mismatch");
    }
    const expectedCandidateDigest = candidateDigestOf(target.payload);
    if (entry.candidate_digest !== expectedCandidateDigest) {
      return checkFailure("ops_plan_authoring_mismatch", "candidate_digest_mismatch");
    }
    let auditPresent = false;
    try {
      auditPresent = hasAudit(`${requestId}:${index}`, plan.planId, candidateDigest);
    } catch {
      auditPresent = false;
    }
    if (!auditPresent) {
      return checkFailure("ops_plan_authoring_missing", "authoring_audit_missing");
    }
  }

  return { ok: true };
}
