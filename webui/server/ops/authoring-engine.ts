/**
 * REQ-0375 B1 — 确定性、同步、单目标、无 IO 的配置作者规则执行器。
 *
 * 冻结合同（Spec v0.3「S2 冻结：作者制品、规则样例、执行与审计」）：
 * - 唯一入口 `executeAuthoring(input)`：同步、单目标、无 IO、不执行命令、不读家目录/网络；
 * - `authorRevision()` 返回规则清单源修订（缺损返回 `unavailable`）；
 * - `rulesDigest()` 返回规则清单规范化摘要（缺损返回 `unavailable`）；
 * - 六项作者均真实执行：orchestrate / semantic_author / semantic_review / wiki_author /
 *   procedure_author / eval_author，另有 bundle_check / dependency_check；
 * - 每步 `passed` 必须 `checks_applied > 0`；空规则集记 `unavailable` 并产出 `RULE_SET_EMPTY`；
 * - 预览/复核对原候选只校验不改写（`candidate` 字节保持不变）；
 * - 同输入（同 revision、同 rules_digest、同候选字节）产生相同 findings 与 candidate_digest，
 *   findings 按 severity、field、rule_id 稳定排序。
 *
 * 规则、模板与检查码来自同目录 `authoring-rules.json`（源修订 20261229.8）。
 * 源摘要等价由 `scripts/gates/authoring-rules.mjs` 对 `.cursor/skills` 核对。
 */
import { metricFormula } from "./authoring-formula.js";
import { createHash } from "node:crypto";
import { isAlias, parseDocument, stringify as yamlStringify } from "yaml";
import { loadAuthorManifest } from "./authoring-artifact.js";
const rulesManifestRaw = await loadAuthorManifest();

// ─── 公共类型（B3/B4/authoring-pool 共用） ────────────────────────────────────

export type AuthorStatus = "ready" | "needs_input" | "needs_review" | "denied" | "unavailable";

export type AuthorStepId =
  | "orchestrate"
  | "semantic_author"
  | "semantic_review"
  | "wiki_author"
  | "procedure_author"
  | "eval_author"
  | "bundle_check"
  | "dependency_check";

export type AuthorStepResult = "passed" | "failed" | "skipped" | "unavailable";

export interface AuthorStep {
  step_id: AuthorStepId;
  rules_digest: string;
  result: AuthorStepResult;
  checks_applied: number;
  findings_count: number;
  duration_ms: number;
  failure_category?: string;
  reason?: string;
}

export type AuthorFindingSeverity = "blocking" | "warning" | "info";

export interface AuthorFinding {
  code: string;
  severity: AuthorFindingSeverity;
  rule_id: string;
  item?: string;
  field?: string;
  message: string;
  evidence_ref?: string;
}

export type AuthorChangeAction = "add" | "update" | "remove" | "keep" | "skip";

export interface AuthorChange {
  item: string;
  action: AuthorChangeAction;
  field?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

export type AuthorNextStepAction =
  | "clarify"
  | "fix_candidate"
  | "preview"
  | "draft_and_reverify"
  | "retry"
  | "none";

export interface AuthorNextStep {
  action: AuthorNextStepAction;
  missing?: string[];
  tool?: string;
}

type VerificationState = "passed" | "failed" | "unverified";
export interface AuthorVerification {
  structure: VerificationState;
  completeness: VerificationState | "not_applicable";
  business_logic: VerificationState | "not_applicable";
  evidence: "passed" | "missing" | "unconfirmed" | "not_applicable";
}

function checkBusinessMetrics(
  api: StepApi, ctx: ExecContext, target: NormalizedTarget,
  materials: MaterialView, view: SemanticView, original?: SemanticView
): AuthorVerification {
  api.note("metric_consistency");
  const expected = compileMetrics(materials, target.table?.split(".").pop());
  const selected = new Map(expected.metrics.map(metric => [metric.name, metric]));
  // A required name survives failed compilation. Do not invent a second obligation
  // for a duplicate natural-language explanation of the same structured measure.
  const requested = new Set(selected.keys());
  for (const spec of materials.metrics) {
    if (spec.name && !spec.fromDefinitionText) requested.add(spec.name);
  }
  for (const item of [...expected.unresolved, ...expected.missingDenominator]) requested.add(item.name);
  // An implicit structural count cannot satisfy business requirements. If
  // explicitly requested it must itself be present and match the agreed rule.
  const business = view.measures.filter(item => item.name !== "row_count" || requested.has("row_count"));
  const existing = new Map(original?.measures.map(item => [item.name, item]));
  const applicable = business.length || materials.metrics.length;
  const has = (code: string) => ctx.findings.some(f => f.code === code);
  const result: AuthorVerification = {
    structure: ctx.findings.some(f => f.severity === "blocking" &&
      /(?:yaml|structure|column|physical|grain|overlay|relationship|row_count|metric_expression)/.test(f.rule_id))
      ? "failed" : "passed",
    completeness: !applicable ? "not_applicable" : requested.size ? "passed" : "unverified",
    business_logic: !applicable ? "not_applicable" : selected.size ? "passed" : "unverified",
    evidence: !applicable ? "not_applicable" : selected.size ? "passed" : "missing"
  };
  const mismatch = (name: string, field: string, message: string, scope = false) => {
    if (scope) result.completeness = "failed";
    else result.business_logic = "failed";
    api.finding("METRIC_MISMATCH", "blocking", message, {
      item: name, field: "measures." + name + field, checkId: "metric_consistency"
    });
  };
  const unknown = (name: string, message: string) => {
    if (result.business_logic !== "failed") result.business_logic = "unverified";
    api.finding("UNCONFIRMED", "warning", message, {
      field: "measures." + name, item: name, checkId: "metric_consistency"
    });
  };
  if (expected.unresolved.length || expected.missingName ||
      expected.metrics.length !== selected.size || (materials.grade && (!/^(A|B)$/i.test(materials.grade) || !materials.source)) ||
      ctx.findings.some(f => f.rule_id === "semantic_review.independence" && f.code === "UNCONFIRMED")) {
    result.evidence = "unconfirmed";
    unknown(expected.unresolved[0]?.name ?? "metrics", "独立口径冲突、等级不足或无法编译。");
  }
  if (has("UNIT_MISMATCH") || has("MISSING_DENOMINATOR_DEFINITION")) result.business_logic = "failed";
  if (has("UNCONFIRMED") && result.business_logic === "passed") result.business_logic = "unverified";
  const scope = { ...target, columns: materials.columns };
  const seen = new Set<string>();
  for (const item of business) {
    const name = str(item.name) ?? "";
    if (seen.has(name)) mismatch(name, "", "同一度量重复出现。", true);
    seen.add(name);
    const rule = selected.get(name);
    if (!rule) {
      if (requested.has(name)) {
        result.evidence = "unconfirmed";
        unknown(name, "该度量缺少可核对的规则。");
        continue;
      }
      if (requested.size && !ctx.restore && canonicalJson(existing.get(name) ?? null) === canonicalJson(item)) continue;
      if (requested.size && !ctx.restore) mismatch(name, "", "超出本次变更范围。", true);
      if (result.evidence !== "unconfirmed") result.evidence = "missing";
      if (result.business_logic !== "failed") result.business_logic = "unverified";
      if (!expected.missingDenominator.length && !expected.unresolved.length) {
        api.finding("NO_RULES", "warning", "缺少该度量的独立业务定义。", {
          item: name, field: "measures." + name, checkId: "independence"
        });
      }
      continue;
    }
    const lhs = metricFormula(rule.expr, scope);
    const rhs = metricFormula(str(item.expr) ?? "", scope);
    if (!lhs || !rhs) unknown(name, "无法证明来源、精度或公式等价。");
    else if (lhs !== rhs && (lhs.includes("decimal(") || rhs.includes("decimal("))) {
      unknown(name, "无法证明数值转换前后精度一致。");
    } else if (lhs !== rhs && !api.has("UNIT_MISMATCH", "measures." + name + ".expr", name)) {
      mismatch(name, ".expr", "候选表达式与独立业务定义不一致。");
    }
    const ratio = lhs && /^\(sum\((\w+)\)\/nullif\(sum\((\w+)\),0\)\)$/.exec(lhs);
    if (!ratio) continue;
    const direction = /([\p{L}_]+?)(?:分|元)?(?:汇总|总额)\s*(?:除以|\/)\s*([\p{L}_]+?)(?:分|元)?(?:汇总|总额)/u;
    const assertion = direction.exec(str(item.description) ?? "");
    if (!assertion) continue;
    const refs = assertion.slice(1).map(label => {
      const term = label.split("为").pop()!.replace(/^(.{2,}?)(?:项|款|金额)$/u, "$1");
      const matches = materials.columns.filter(col => col.name === label ||
        (term.length >= 2 && col.description?.includes(term)));
      return matches.length === 1 ? matches[0].name.toLowerCase() : undefined;
    });
    if (refs[0] === ratio[2] && refs[1] === ratio[1] && ratio[1] !== ratio[2]) {
      mismatch(name, ".description", "说明中分子、分母与独立定义相反。");
    } else if (refs[0] !== ratio[1] || refs[1] !== ratio[2]) {
      unknown(name, "说明中的比率方向无法唯一匹配。");
    }
  }
  for (const name of requested) {
    if (seen.has(name)) continue;
    if (expected.missingDenominator.some(item => item.name === name)) {
      result.evidence = "missing";
      result.completeness = "failed";
      if (!api.has("MISSING_DENOMINATOR_DEFINITION")) {
        api.finding("MISSING_DENOMINATOR_DEFINITION", "blocking", "缺少比率分母定义。", {
          item: name, field: "measures." + name, checkId: "denominator_definition", gap: "denominator"
        });
      }
      continue;
    }
    result.completeness = "failed";
    if (result.business_logic !== "failed") result.business_logic = "unverified";
    api.finding("MISSING_FIELD", "blocking",
      expected.unresolved.find(item => item.name === name)?.message ?? "缺少明确要求的度量。", {
      item: name, field: "measures." + name, checkId: "metric_consistency"
    });
  }
  if (requested.size && !ctx.restore) {
    for (const name of existing.keys()) {
      if (typeof name === "string" && name !== "row_count" && !seen.has(name) && !requested.has(name)) {
        mismatch(name, "", "未选存量度量被删除。", true);
      }
    }
  }
  return result;
}

export interface AuthoringReceipt {
  verification?: AuthorVerification;
  request_id?: string;
  revision: string;
  rules_digest: string;
  steps: AuthorStep[];
  status: AuthorStatus;
  checks_applied: number;
  candidate_digest: string;
  findings_total: number;
}

export interface AuthorResult {
  status: AuthorStatus;
  candidate?: string;
  changes: AuthorChange[];
  findings: AuthorFinding[];
  next_step: AuthorNextStep;
  authoring: AuthoringReceipt;
}

export interface AuthorOriginal {
  origin: "read";
  manifest_yaml?: string;
  overlay_yaml?: string | null;
  markdown?: string;
  latest_version_id?: string | null;
  [key: string]: unknown;
}

export interface AuthorInput {
  intent: string;
  target: Record<string, unknown>;
  materials?: unknown;
  candidate?: unknown;
  /** 不透明版本标识或内容摘要，不得按原文正文解析。 */
  base_version?: unknown;
  /** 服务端在原授权下只读取回的当前原件（执行器内部入参，仅采信 origin:"read"）。 */
  original?: unknown;
  /** 历史恢复：candidate 为目标历史字节，original 为当前内容，仅校验不生成。 */
  restore?: unknown;
  preview?: boolean;
}

// ─── 规则清单校验与摘要 ───────────────────────────────────────────────────────

const STEP_IDS: AuthorStepId[] = [
  "orchestrate",
  "semantic_author",
  "semantic_review",
  "wiki_author",
  "procedure_author",
  "eval_author",
  "bundle_check",
  "dependency_check"
];
const EXPECTED_SOURCE_REVISION = "20261229.8";
const EXPECTED_FORMAT_VERSION = 1;

interface RuleCheck {
  id: string;
  codes: string[];
}
interface RuleEntry {
  id: string;
  step_id: AuthorStepId;
  author: string;
  source_file: string;
  source_excerpts: string[];
  checks: RuleCheck[];
}
interface TemplateEntry {
  id: string;
  step_id: AuthorStepId;
  source_file: string;
  normalization?: string;
  content: string;
}
interface RulesManifest {
  format_version: number;
  source_revision: string;
  compatible_range: string;
  rules: RuleEntry[];
  templates: TemplateEntry[];
}

export type RulesValidation =
  | { ok: true; manifest: RulesManifest }
  | { ok: false; reason: string };

/** 校验规则清单：格式、修订、每步规则与检查非空、模板与源文件非空。 */
export function validateAuthoringRules(raw: unknown): RulesValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "rules manifest must be an object" };
  }
  const rec = raw as Record<string, unknown>;
  if (rec.format_version !== EXPECTED_FORMAT_VERSION) {
    return { ok: false, reason: "unsupported format_version" };
  }
  if (typeof rec.source_revision !== "string" || !rec.source_revision.trim()) {
    return { ok: false, reason: "missing source_revision" };
  }
  if (rec.source_revision !== EXPECTED_SOURCE_REVISION) {
    return { ok: false, reason: "incompatible source_revision" };
  }
  if (typeof rec.compatible_range !== "string" || !rec.compatible_range.trim()) {
    return { ok: false, reason: "missing compatible_range" };
  }
  if (!Array.isArray(rec.rules) || rec.rules.length === 0) {
    return { ok: false, reason: "empty rules" };
  }
  const byStep = new Map<string, RuleEntry>();
  const seenRuleIds = new Set<string>();
  for (const item of rec.rules) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, reason: "invalid rule entry" };
    }
    const rule = item as Record<string, unknown>;
    if (typeof rule.id !== "string" || !rule.id) return { ok: false, reason: "rule missing id" };
    if (seenRuleIds.has(rule.id)) return { ok: false, reason: `duplicate rule ${rule.id}` };
    seenRuleIds.add(rule.id);
    if (typeof rule.step_id !== "string" || !STEP_IDS.includes(rule.step_id as AuthorStepId)) {
      return { ok: false, reason: `invalid step_id for ${rule.id}` };
    }
    if (typeof rule.author !== "string" || !rule.author) {
      return { ok: false, reason: `rule ${rule.id} missing author` };
    }
    if (typeof rule.source_file !== "string" || !rule.source_file) {
      return { ok: false, reason: `rule ${rule.id} missing source_file` };
    }
    if (
      !Array.isArray(rule.source_excerpts) ||
      rule.source_excerpts.length === 0 ||
      !rule.source_excerpts.every((s) => typeof s === "string" && s.trim().length > 0)
    ) {
      return { ok: false, reason: `rule ${rule.id} missing source_excerpts` };
    }
    if (!Array.isArray(rule.checks) || rule.checks.length === 0) {
      return { ok: false, reason: `rule ${rule.id} has empty checks` };
    }
    for (const check of rule.checks) {
      if (!check || typeof check !== "object" || Array.isArray(check)) {
        return { ok: false, reason: `invalid check in ${rule.id}` };
      }
      const c = check as Record<string, unknown>;
      if (typeof c.id !== "string" || !c.id) return { ok: false, reason: `check missing id in ${rule.id}` };
      if (
        !Array.isArray(c.codes) ||
        c.codes.length === 0 ||
        !c.codes.every((code) => typeof code === "string" && code.length > 0)
      ) {
        return { ok: false, reason: `check ${c.id} in ${rule.id} has empty codes` };
      }
    }
    byStep.set(rule.step_id as string, rule as unknown as RuleEntry);
  }
  for (const stepId of STEP_IDS) {
    if (!byStep.has(stepId)) {
      return { ok: false, reason: `missing rule for step ${stepId}` };
    }
  }
  if (!Array.isArray(rec.templates) || rec.templates.length === 0) {
    return { ok: false, reason: "empty templates" };
  }
  for (const item of rec.templates) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, reason: "invalid template" };
    }
    const tpl = item as Record<string, unknown>;
    if (typeof tpl.id !== "string" || !tpl.id) return { ok: false, reason: "template missing id" };
    if (typeof tpl.step_id !== "string" || !STEP_IDS.includes(tpl.step_id as AuthorStepId)) {
      return { ok: false, reason: `invalid template step_id for ${tpl.id}` };
    }
    if (typeof tpl.source_file !== "string" || !tpl.source_file) {
      return { ok: false, reason: `template ${tpl.id} missing source_file` };
    }
    if (typeof tpl.content !== "string" || !tpl.content.trim()) {
      return { ok: false, reason: `template ${tpl.id} missing content` };
    }
  }
  return { ok: true, manifest: raw as unknown as RulesManifest };
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((key) => rec[key] !== undefined)
    .sort();
  return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalJson(rec[key])).join(",") + "}";
}

function findTemplateSet(raw: unknown): TemplateEntry[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const templates = (raw as Record<string, unknown>).templates;
  if (!Array.isArray(templates)) return [];
  return templates.filter(
    (item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).id === "string"
  ) as unknown as TemplateEntry[];
}

const RULES_VALIDATION = validateAuthoringRules(rulesManifestRaw);
const RULES_MANIFEST = RULES_VALIDATION.ok ? RULES_VALIDATION.manifest : undefined;
const RULES_TEMPLATES = RULES_MANIFEST ? RULES_MANIFEST.templates : findTemplateSet(rulesManifestRaw);

const RULES_DIGEST_VALUE = RULES_MANIFEST
  ? sha256(
      canonicalJson({
        format_version: RULES_MANIFEST.format_version,
        source_revision: RULES_MANIFEST.source_revision,
        compatible_range: RULES_MANIFEST.compatible_range,
        rules: RULES_MANIFEST.rules,
        templates: RULES_MANIFEST.templates
      })
    )
  : "unavailable";

/** 规则清单源修订；规则缺损时返回 `unavailable`。 */
export function authorRevision(): string {
  return RULES_VALIDATION.ok ? RULES_VALIDATION.manifest.source_revision : "unavailable";
}

/** 规则清单规范化摘要；规则缺损时返回 `unavailable`。 */
export function rulesDigest(): string {
  return RULES_DIGEST_VALUE;
}

function stepRule(stepId: AuthorStepId): RuleEntry | undefined {
  return RULES_MANIFEST?.rules.find((rule) => rule.step_id === stepId);
}

function templateById(id: string): TemplateEntry | undefined {
  return RULES_TEMPLATES.find((tpl) => tpl.id === id);
}

// ─── 基础工具 ─────────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function nonEmptyStrList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
  }
  return out;
}

function recordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function compactChars(value: string): string {
  return value.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
}

function hasHan(value: string): boolean {
  return /\p{Script=Han}/u.test(value);
}

function stripTrailingPeriod(value: string): string {
  return value.replace(/[。.；;]+$/u, "");
}

function deepEqual(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function unique<T>(items: T[]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const key = canonicalJson(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** 候选规范化字节摘要（字符串取原始 UTF-8 字节；对象取规范化 JSON）。 */
function candidateDigestOf(candidate: string | undefined): string {
  if (candidate === undefined) return sha256("");
  return sha256(candidate);
}

function joinLines(lines: string[]): string {
  return lines.join("\n") + "\n";
}

// ─── YAML / Markdown 安全解析 ─────────────────────────────────────────────────

type SafeYaml =
  | { ok: true; value: unknown }
  | { ok: false; message: string };

function safeParseYaml(text: string): SafeYaml {
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, message: "YAML 内容为空" };
  }
  try {
    const doc = parseDocument(text, {
      prettyErrors: true,
      uniqueKeys: true
    });
    if (doc.errors.length > 0) {
      return { ok: false, message: doc.errors[0].message };
    }
    // 自定义标签与节点/深度限额（防别名、重复键与超大嵌套）。
    const stack: Array<{ node: unknown; depth: number }> = [{ node: doc.contents, depth: 0 }];
    const seen = new Set<object>();
    let nodes = 0;
    while (stack.length > 0) {
      const current = stack.pop()!;
      const node = current.node;
      if (!node || typeof node !== "object") continue;
      if (seen.has(node as object)) continue;
      seen.add(node as object);
      nodes += 1;
      if (nodes > 20000 || current.depth > 64) {
        return { ok: false, message: "YAML 超出深度或节点限额" };
      }
      const rec = node as Record<string, unknown>;
      if (isAlias(node)) return { ok: false, message: "不支持 YAML 别名" };
      if (typeof rec.tag === "string" && !rec.tag.startsWith("tag:yaml.org,2002:")) {
        return { ok: false, message: "禁止自定义 YAML 标签" };
      }
      for (const key of ["items", "key", "value"]) {
        const child = rec[key];
        if (Array.isArray(child)) {
          for (const item of child) stack.push({ node: item, depth: current.depth + 1 });
        } else if (child && typeof child === "object") {
          stack.push({ node: child, depth: current.depth + 1 });
        }
      }
    }
    const value = doc.toJS({ maxAliasCount: 0 }) as unknown;
    let jsonNodes = 0;
    const walk = (v: unknown, depth: number): boolean => {
      jsonNodes += 1;
      if (jsonNodes > 20000 || depth > 64) return false;
      if (Array.isArray(v)) return v.every((item) => walk(item, depth + 1));
      if (isRecord(v)) return Object.values(v).every((item) => walk(item, depth + 1));
      return true;
    };
    if (!walk(value, 0)) {
      return { ok: false, message: "YAML 超出深度或节点限额" };
    }
    return { ok: true, value };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

function toYaml(value: unknown): string {
  return yamlStringify(value, { lineWidth: 0, indent: 2 });
}

interface MarkdownParts {
  frontmatterText: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

type SplitMarkdown =
  | ({ ok: true } & MarkdownParts)
  | { ok: false; message: string };

function splitMarkdown(raw: string): SplitMarkdown {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, message: "Markdown 内容为空" };
  }
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(normalized);
  if (!match) {
    return { ok: false, message: "缺少 frontmatter 或正文" };
  }
  if (!match[2].trim()) {
    return { ok: false, message: "缺少正文内容" };
  }
  const parsed = safeParseYaml(match[1]);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  if (!isRecord(parsed.value)) return { ok: false, message: "frontmatter 必须是映射" };
  return {
    ok: true,
    frontmatterText: match[1],
    frontmatter: parsed.value,
    body: match[2]
  };
}

function buildMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  const fm = toYaml(frontmatter).trimEnd();
  const normalizedBody = body.startsWith("\n") ? body : `\n${body}`;
  return `---\n${fm}\n---\n${normalizedBody}`;
}

function stripFrontmatter(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = /^---\n[\s\S]*?\n---\n([\s\S]*)$/.exec(normalized);
  return match ? match[1] : normalized;
}

// ─── 材料归一化与字段/指标编译 ────────────────────────────────────────────────

const SEMANTIC_TYPES = new Set(["string", "number", "time", "boolean"]);
const ALLOWED_RELATIONSHIPS = new Set(["many_to_one", "one_to_many", "one_to_one"]);

function mapPhysicalType(raw: string | undefined): string | undefined {
  const text = (raw ?? "").trim().toLowerCase();
  if (!text) return undefined;
  if (SEMANTIC_TYPES.has(text)) return text;
  if (/^(bool|boolean)\b/.test(text)) return "boolean";
  if (/^(date|datetime|timestamp|time)\b/.test(text)) return "time";
  if (/^(tinyint|smallint|mediumint|int|integer|bigint|largeint|float|double|decimal|numeric|real|number)\b/.test(text)) {
    return "number";
  }
  if (/^(char|varchar|string|text|longtext|mediumtext|tinytext)\b/.test(text)) return "string";
  return undefined;
}

interface NormalizedColumn {
  name: string;
  type?: string;
  rawType?: string;
  unit?: string;
  description?: string;
  pk?: boolean;
  nullable?: boolean;
  expr?: string;
  role?: string;
  aliases: string[];
}

interface MetricSpec {
  name?: string;
  raw: Record<string, unknown>;
  text?: string;
  description?: string;
  expression?: string;
  unit?: string;
  explicitDenominator: boolean;
  denominatorValue: unknown;
  numeratorValue: unknown;
  /** 来源为 materials.definition 文本子句；仅作补充，不得覆盖结构化度量。 */
  fromDefinitionText?: boolean;
}

interface DenominatorNote {
  metricName: string;
  value: string;
  clause: string;
}

interface MaterialView {
  raw?: Record<string, unknown>;
  columns: NormalizedColumn[];
  rawGrain: unknown;
  metrics: MetricSpec[];
  definitionsTexts: string[];
  denominatorNotes: DenominatorNote[];
  source?: string;
  grade?: string;
  rules: unknown;
  bodyRules: unknown;
  content?: string;
  hasStructuredDefinition: boolean;
}

function normalizeColumn(raw: Record<string, unknown>): NormalizedColumn | undefined {
  const name = str(raw.name) ?? str(raw.column) ?? str(raw.field);
  if (!name) return undefined;
  const rawType = str(raw.type) ?? str(raw.physical_type) ?? str(raw.data_type);
  const description = str(raw.description) ?? str(raw.comment) ?? str(raw.desc);
  const explicitUnit = str(raw.unit);
  const unit =
    explicitUnit ??
    (description
      ? /分/u.test(description) && !/元/u.test(description)
        ? "分"
        : /元/u.test(description) && !/分/u.test(description)
          ? "元"
          : undefined
      : undefined);
  const aliasesRaw = raw.aliases ?? raw.alias;
  const aliases = Array.isArray(aliasesRaw) ? nonEmptyStrList(aliasesRaw) : str(aliasesRaw) ? [str(aliasesRaw)!] : [];
  const pkRaw = raw.pk ?? raw.primary_key ?? raw.is_pk;
  const pk = pkRaw === true;
  const nullable = typeof raw.nullable === "boolean" ? raw.nullable : undefined;
  return {
    name,
    ...(rawType ? { rawType, type: mapPhysicalType(rawType) } : {}),
    ...(unit ? { unit } : {}),
    ...(description ? { description } : {}),
    ...(pk ? { pk: true } : {}),
    ...(nullable !== undefined ? { nullable } : {}),
    ...(str(raw.expr) ? { expr: str(raw.expr)! } : {}),
    ...(str(raw.role) ? { role: str(raw.role)! } : {}),
    aliases
  };
}

function metricSpecFromRecord(name: string | undefined, item: Record<string, unknown>): MetricSpec {
  const formula = str(item.formula) ?? str(item.calculation);
  const formulaLooksLikeExpr = Boolean(formula && /(sum|avg|count|max|min)\s*\(/iu.test(formula));
  return {
    name,
    raw: item,
    text: str(item.definition) ?? str(item.description) ?? str(item.text) ?? (formula && !formulaLooksLikeExpr ? formula : undefined),
    description: str(item.description) ?? str(item.definition),
    expression: str(item.expression) ?? str(item.expr) ?? (formulaLooksLikeExpr ? formula : undefined),
    unit: str(item.unit),
    explicitDenominator:
      Object.prototype.hasOwnProperty.call(item, "denominator") ||
      Object.prototype.hasOwnProperty.call(item, "denominator_column") ||
      Object.prototype.hasOwnProperty.call(item, "denominator_col"),
    denominatorValue: item.denominator ?? item.denominator_column ?? item.denominator_col,
    numeratorValue: item.numerator ?? item.numerator_column ?? item.numerator_col
  };
}

function addMetricMapSpecs(specs: MetricSpec[], source: unknown): void {
  if (!isRecord(source)) return;
  for (const [name, value] of Object.entries(source)) {
    if (typeof value === "string") {
      if (!value.trim()) continue;
      specs.push({
        name: name || undefined,
        raw: {},
        text: value,
        description: value,
        explicitDenominator: false,
        denominatorValue: undefined,
        numeratorValue: undefined
      });
    } else if (isRecord(value)) {
      specs.push(metricSpecFromRecord(name || str(value.name), value));
    }
  }
}

// “<既有指标>分母为…”是既有指标的组成说明，不是新的独立指标名。
function denominatorNoteSubject(subject: string): string | undefined {
  const match = /^(.+?)(?:的)?\s*分母$/u.exec(subject.trim());
  const base = match?.[1]?.trim();
  return base || undefined;
}

function findMetricForDenominatorNote(base: string, specs: MetricSpec[]): MetricSpec | undefined {
  const lower = base.toLowerCase();
  const exact = specs.find((spec) => spec.name && spec.name.trim().toLowerCase() === lower);
  if (exact) return exact;
  return specs.find(
    (spec) =>
      Boolean(spec.name) &&
      (declarationLeadsWithName(spec.description, base) ||
        declarationLeadsWithName(spec.text, base))
  );
}

function extractMetricSpecs(m: MaterialView): MetricSpec[] {
  const specs: MetricSpec[] = [];
  const structure = asRecord(m.raw?.structure);
  // 1) materials.metrics / materials.measures 数组（推荐结构为 measures）
  for (const collection of [m.raw?.metrics, structure.metrics, m.raw?.measures, structure.measures]) {
    if (Array.isArray(collection)) {
      for (const item of collection) {
        if (isRecord(item)) {
          specs.push(metricSpecFromRecord(str(item.name) ?? str(item.metric), item));
        } else if (typeof item === "string" && item.trim()) {
          const text = item.trim();
          const named = /^([^：:=为]{1,30}?)\s*(?:：|:=|=|为)\s*(.+)$/u.exec(text);
          specs.push({
            name: named ? named[1].trim() : undefined,
            raw: {},
            text: named ? named[2].trim() : text,
            description: named ? named[2].trim() : text,
            explicitDenominator: false,
            denominatorValue: undefined,
            numeratorValue: undefined
          });
        }
      }
    }
  }
  // 2) materials.definitions / materials.definition / materials.measures 映射
  for (const source of [
    m.raw?.definitions,
    structure.definitions,
    m.raw?.definition,
    structure.definition,
    m.raw?.measures,
    structure.measures
  ]) {
    addMetricMapSpecs(specs, source);
  }
  // 3) materials.definition 文本子句（“名称为定义；名称为定义”）
  const definitionText = str(m.raw?.definition) ?? str(m.raw?.definition_text) ?? str(m.raw?.rule);
  if (definitionText) {
    m.definitionsTexts.push(definitionText);
    const clauses = definitionText.split(/[；;\n。]+/u).map((s) => s.trim()).filter(Boolean);
    const pendingNotes: Array<{ base: string; name: string; text: string; clause: string }> = [];
    for (const clause of clauses) {
      const match = /^([^为是=:：]+?)(?:为|是|=|：|:)(.+)$/u.exec(clause);
      if (match) {
        const name = definitionClauseSubject(match[1]);
        const text = match[2].trim();
        // Physical-column definitions describe the source, not additional measures.
        if (m.columns.some((column) => column.name.toLowerCase() === name.toLowerCase())) continue;
        // A column-wide storage unit is context, not another requested aggregation.
        if (/^金额(?:列|字段)(?:均|都)?$/u.test(name) && /^(?:整数)?[分元]$/u.test(text)) continue;
        const noteBase = denominatorNoteSubject(name);
        if (noteBase && name && text && !specs.some((s) => s.name === name)) {
          pendingNotes.push({ base: noteBase, name, text, clause });
          continue;
        }
        if (name && text && !specs.some((s) => s.name === name && s.fromDefinitionText)) {
          specs.push({
            name,
            raw: {},
            text,
            description: text,
            explicitDenominator: false,
            denominatorValue: undefined,
            numeratorValue: undefined,
            fromDefinitionText: true
          });
        }
      } else if (specs.length === 0 && clauses.length === 1) {
        specs.push({
          name: undefined,
          raw: {},
          text: clause,
          description: clause,
          explicitDenominator: false,
          denominatorValue: undefined,
          numeratorValue: undefined,
          fromDefinitionText: true
        });
      }
    }
    for (const note of pendingNotes) {
      const target = findMetricForDenominatorNote(note.base, specs);
      if (target?.name) {
        m.denominatorNotes.push({
          metricName: target.name,
          value: note.text,
          clause: note.clause
        });
      } else if (!specs.some((s) => s.name === note.name)) {
        // 未匹配既有指标时不当作说明吞掉，保持原样生成/报缺。
        specs.push({
          name: note.name,
          raw: {},
          text: note.text,
          description: note.text,
          explicitDenominator: false,
          denominatorValue: undefined,
          numeratorValue: undefined,
          fromDefinitionText: true
        });
      }
    }
  }
  // 去重：同名结构化指标保留第一个；definition 文本复述需保留到编译阶段做口径核对与冲突阻断。
  const seen = new Set<string>();
  const out: MetricSpec[] = [];
  for (const spec of specs) {
    const key = `${spec.name ?? `__anon_${out.length}`}::${spec.fromDefinitionText ? "definition" : "structured"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(spec);
  }
  return out;
}

function readMaterials(input: unknown): MaterialView {
  const raw = isRecord(input) ? input : undefined;
  const structure = asRecord(raw?.structure);
  const columnsRaw = raw?.columns ?? structure.columns ?? raw?.fields ?? structure.fields;
  const columns = recordList(columnsRaw)
    .map(normalizeColumn)
    .filter((c): c is NormalizedColumn => Boolean(c));
  const rawGrain = raw?.grain ?? raw?.grain_columns ?? structure.grain ?? structure.grain_columns;
  const source = str(raw?.source) ?? str(structure.source) ?? str(raw?.evidence);
  const grade = str(raw?.grade) ?? str(raw?.evidence_grade) ?? str(structure.grade);
  const content =
    str(raw?.content) ?? str(raw?.markdown) ?? str(raw?.body) ?? str(raw?.draft) ?? str(structure.content);
  const view: MaterialView = {
    raw,
    columns,
    rawGrain,
    metrics: [],
    definitionsTexts: [],
    denominatorNotes: [],
    source,
    grade,
    rules: raw?.field_rules ?? raw?.rules ?? structure.rules,
    bodyRules: raw?.body_rules ?? raw?.bodyRules ?? raw?.expectations,
    content,
    hasStructuredDefinition: false
  };
  view.metrics = extractMetricSpecs(view);
  view.hasStructuredDefinition =
    view.metrics.length > 0 ||
    Boolean(source) ||
    Boolean(view.definitionsTexts.length) ||
    Boolean(raw?.definitions) ||
    Boolean(raw?.metrics) ||
    Boolean(raw?.measures) ||
    Boolean(raw?.definition);
  return view;
}

function longestCommonSubstring(a: string, b: string): number {
  if (!a || !b) return 0;
  const m = a.length;
  const n = b.length;
  if (m * n > 40000) return 0;
  let best = 0;
  let prev = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i += 1) {
    const cur = new Array<number>(n + 1).fill(0);
    for (let j = 1; j <= n; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

function resolveColumn(
  phrase: string,
  columns: NormalizedColumn[],
  metricName?: string
): NormalizedColumn | undefined {
  if (!phrase || columns.length === 0) return undefined;
  const lowerPhrase = phrase.trim();
  const clean = lowerPhrase
    .replace(/[（(][^）)]*[）)]/gu, "")
    .replace(/[\s，,。；;：:、]+/gu, "")
    .replace(
      /(汇总|合计|总计|之和|求和|总值|总共|比例|占比|比率|百分比|差额|净额|总额|的|总|金额|数量|数值|字段|列|率)/gu,
      ""
    );
  const metricTokens = metricName
    ? metricName
        .toLowerCase()
        .split(/[^a-z0-9]+/u)
        .filter((t) => t.length >= 3 && !["sum", "avg", "rate", "ratio", "amount", "total", "count", "metric"].includes(t))
    : [];
  const scored = columns
    .map((column, index) => {
      let score = 0;
      const desc = `${column.description ?? ""} ${column.aliases.join(" ")}`;
      const nameLower = column.name.toLowerCase();
      if (phrase.includes(column.name)) score += 12;
      if (clean && nameLower === clean.toLowerCase()) score += 12;
      if (clean && desc.includes(clean)) score += 8;
      if (clean) {
        const lcsDesc = longestCommonSubstring(clean, desc.replace(/\s+/g, ""));
        if (lcsDesc >= 2) score += lcsDesc;
        const lcsName = longestCommonSubstring(clean.toLowerCase(), nameLower);
        if (lcsName >= 3) score += lcsName;
      }
      if (clean && column.aliases.some((alias) => clean.includes(alias) || alias.includes(clean))) score += 6;
      for (const token of metricTokens) {
        if (nameLower.includes(token)) score += 3;
        if (desc.toLowerCase().includes(token)) score += 3;
      }
      return { column, score, index };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (scored.length === 0) return undefined;
  if (scored.length > 1 && scored[0].score === scored[1].score) return undefined;
  return scored[0].column;
}

function detectAggregation(phrase: string): string {
  if (/去重|distinct/iu.test(phrase)) return "count_distinct";
  if (/行数|记录数/u.test(phrase)) return "count";
  if (/平均|均值|avg/iu.test(phrase)) return "avg";
  if (/最大|max/iu.test(phrase)) return "max";
  if (/最小|min/iu.test(phrase)) return "min";
  return "sum";
}

function aggregateExpr(column: string, aggregation: string, qualifier?: string): string {
  const ref = qualifier ? `${qualifier}.${column}` : column;
  switch (aggregation) {
    case "count_distinct":
      return `count(distinct ${ref})`;
    case "count":
      return "count(1)";
    case "avg":
      return `avg(${ref})`;
    case "max":
      return `max(${ref})`;
    case "min":
      return `min(${ref})`;
    default:
      return `sum(${ref})`;
  }
}

type CompileExprResult =
  | { ok: true; expr: string }
  | { ok: false; kind: "denominator" | "unresolved" | "missing_name"; message: string };

function stripUnitAnnotations(text: string): string {
  return text
    .replace(/[（(]\s*(?:单位\s*(?:为|是)?\s*[：:=]?\s*)?(?:元|分|人民币|RMB)\s*[）)]/giu, "")
    .replace(/单位\s*(?:为|是)?\s*[：:=]?\s*(?:元|分|人民币|RMB)/giu, "")
    .replace(/([0-9)）])\s*(?:元|人民币|RMB)\s*$/giu, "$1")
    .trim();
}

// 字段/指标说明的句首可能带表粒度等上下文（如“票据表一行一票，receipt_id 为票号”），
// 真正的说明主体在最后一个逗号之后；不能把整段上下文当作指标名。
function definitionClauseSubject(raw: string): string {
  const segments = raw
    .split(/[，,]/u)
    .map((part) => part.trim())
    .filter(Boolean);
  return segments.length > 0 ? segments[segments.length - 1] : raw.trim();
}

// 去掉包裹整个表达式的外层括号（支持全角括号），但不动 "(a)-(b)" 这类非整体包裹。
function unwrapOuterParens(text: string): string {
  let current = text.trim();
  for (;;) {
    const open = current[0];
    const close = current[current.length - 1];
    const pair = open === "（" && close === "）" ? ["（", "）"] : open === "(" && close === ")" ? ["(", ")"] : undefined;
    if (!pair) return current;
    let depth = 0;
    let wrapsWhole = true;
    for (let index = 0; index < current.length; index += 1) {
      const ch = current[index];
      if (ch === "(" || ch === "（") depth += 1;
      else if (ch === ")" || ch === "）") {
        depth -= 1;
        if (depth === 0 && index < current.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (!wrapsWhole || depth !== 0) return current;
    current = current.slice(1, -1).trim();
  }
}

function cleanOperandPhrase(phrase: string): string {
  return phrase
    .replace(/[。；;，,]+$/u, "")
    .replace(/(?:后的|之后|以后|后|的)+$/u, "")
    .replace(/(?:净额|净值|余额|实得|小计|合计)$/u, "")
    .trim();
}

function resolveOperandColumn(
  phrase: string,
  columns: NormalizedColumn[],
  metricName: string | undefined
): NormalizedColumn | undefined {
  const cleaned = cleanOperandPhrase(phrase);
  if (!cleaned) return undefined;
  const exact = columns.find((c) => c.name.toLowerCase() === cleaned.toLowerCase());
  return exact ?? resolveColumn(cleaned, columns, metricName);
}

function resolveCounterpartColumn(
  excluded: NormalizedColumn,
  columns: NormalizedColumn[]
): NormalizedColumn | undefined {
  const isMoneyLike = (c: NormalizedColumn): boolean =>
    c.unit === "分" ||
    c.unit === "元" ||
    /(金额|额|收入|实收|退款)/u.test(c.description ?? "");
  let candidates = columns.filter((c) => c !== excluded && isMoneyLike(c));
  if (candidates.length === 0) {
    candidates = columns.filter(
      (c) =>
        c !== excluded &&
        !/(^|_)id$/iu.test(c.name) &&
        /(amount|cents|fen|gross|revenue|sales|paid|price|fee)/iu.test(c.name)
    );
  }
  const nonRefund = candidates.filter(
    (c) => !/(退款|refund|returned|return)/iu.test(`${c.name} ${c.description ?? ""}`)
  );
  const pool = nonRefund.length > 0 ? nonRefund : candidates;
  return pool.length === 1 ? pool[0] : undefined;
}

function combineBinaryColumns(
  op: "+" | "-",
  left: NormalizedColumn,
  right: NormalizedColumn,
  leftText: string,
  rightText: string,
  qualifier: string | undefined
): { ok: true; expr: string } {
  const lexpr = aggregateExpr(left.name, detectAggregation(leftText), qualifier);
  const rexpr = aggregateExpr(right.name, detectAggregation(rightText), qualifier);
  return { ok: true, expr: `${lexpr} ${op} ${rexpr}` };
}

function compileSubtraction(
  main: string,
  columns: NormalizedColumn[],
  qualifier: string | undefined,
  metricName: string | undefined
): CompileExprResult | undefined {
  const ops = "扣除|减去|减掉|扣减|去掉|剔除|减去|减";
  // 1) “A 扣除 B 后的净额/余额”
  let match = new RegExp(`^(.+?)(?:${ops})(.+?)(?:后的|之后|以后|后)(?:的)?(?:净额|净值|余额|实得)?$`, "u").exec(main);
  if (match) {
    const left = resolveOperandColumn(match[1], columns, metricName);
    const right = resolveOperandColumn(match[2], columns, undefined);
    if (left && right) return combineBinaryColumns("-", left, right, match[1], match[2], qualifier);
    return {
      ok: false,
      kind: "unresolved",
      message: `无法从材料定位差额字段：${main}`
    };
  }
  // 2) “A 扣除 B”
  match = new RegExp(`^(.+?)(?:${ops})(.+)$`, "u").exec(main);
  if (match) {
    const leftText = cleanOperandPhrase(match[1]);
    const rightText = cleanOperandPhrase(match[2]);
    // “扣除 B 后的 A”
    if (/^(?:扣除|减去|减掉|扣减|去掉|剔除)$/u.test(match[1].trim())) {
      const right = resolveOperandColumn(rightText, columns, undefined);
      if (!right) {
        return { ok: false, kind: "unresolved", message: `无法从材料定位扣减字段：${rightText}` };
      }
      const left = resolveOperandColumn(leftText, columns, metricName);
      if (left) return combineBinaryColumns("-", left, right, leftText, rightText, qualifier);
      const counterpart = resolveCounterpartColumn(right, columns);
      if (counterpart) {
        return combineBinaryColumns("-", counterpart, right, counterpart.name, rightText, qualifier);
      }
      return { ok: false, kind: "unresolved", message: `无法从材料定位差额基准字段：${main}` };
    }
    const left = resolveOperandColumn(leftText, columns, metricName);
    if (!left) {
      return { ok: false, kind: "unresolved", message: `无法从材料定位差额字段：${leftText}` };
    }
    const right = resolveOperandColumn(rightText, columns, undefined);
    if (!right) {
      return { ok: false, kind: "unresolved", message: `无法从材料定位扣减字段：${rightText}` };
    }
    return combineBinaryColumns("-", left, right, leftText, rightText, qualifier);
  }
  // 3) “扣除 B 后的净额”（基准列由金额列唯一推断）
  match = new RegExp(`^(?:${ops})(.+?)(?:后的|之后|以后|后)(?:的)?(.+)$`, "u").exec(main);
  if (match) {
    const right = resolveOperandColumn(match[1], columns, undefined);
    if (!right) {
      return { ok: false, kind: "unresolved", message: `无法从材料定位扣减字段：${match[1]}` };
    }
    const left = resolveOperandColumn(match[2], columns, metricName) ?? resolveCounterpartColumn(right, columns);
    if (left) return combineBinaryColumns("-", left, right, match[2], match[1], qualifier);
    return { ok: false, kind: "unresolved", message: `无法从材料定位差额基准字段：${main}` };
  }
  // 4) 符号形式：“A - B”
  match = /^(.+?)\s*[-−]\s*(.+)$/u.exec(main);
  if (match) {
    const left = resolveOperandColumn(match[1], columns, metricName);
    const right = resolveOperandColumn(match[2], columns, undefined);
    if (left && right) return combineBinaryColumns("-", left, right, match[1], match[2], qualifier);
  }
  return undefined;
}

function compileAddition(
  main: string,
  columns: NormalizedColumn[],
  qualifier: string | undefined,
  metricName: string | undefined
): CompileExprResult | undefined {
  const match = /^(.+?)\s*(?:加上|\+)\s*(.+)$/u.exec(main);
  if (!match) return undefined;
  const left = resolveOperandColumn(match[1], columns, metricName);
  const right = resolveOperandColumn(match[2], columns, undefined);
  if (left && right) return combineBinaryColumns("+", left, right, match[1], match[2], qualifier);
  return undefined;
}

function compileTextToExpr(
  textRaw: string,
  columns: NormalizedColumn[],
  qualifier: string | undefined,
  metricName: string | undefined
): CompileExprResult {
  let text = stripUnitAnnotations(textRaw.trim());
  const eq = /^([^为是=:：]{1,60}?)(?:为|是|=|：|:)([\s\S]+)$/u.exec(text);
  if (eq) {
    const lhs = eq[1].trim();
    const rhs = eq[2].trim();
    const lhsLooksLikeExpr = /(除以|÷|\/|比上|占|扣除|减去|减掉|扣减|去掉|剔除|加上|[，,。；;])/u.test(lhs);
    if (
      rhs &&
      !lhsLooksLikeExpr &&
      (lhs === metricName || !resolveColumn(lhs, columns, metricName))
    ) {
      text = rhs;
    }
  }
  const main = text.split(/[，,。；;]/u)[0]?.trim() ?? text;
  const mul = /^(.*?)(?:乘以|×|\*)\s*([0-9]+(?:\.[0-9]+)?)$/u.exec(main);
  if (mul) {
    const base = compileTextToExpr(mul[1], columns, qualifier, metricName);
    if (!base.ok) return base;
    return { ok: true, expr: `${base.expr} * ${mul[2]}` };
  }
  const div = /^(.*?)(?:除以|÷|\/|比上|占)(.*)$/u.exec(main);
  if (div) {
    const left = div[1].trim();
    const right = div[2].trim();
    if (!right) {
      return { ok: false, kind: "denominator", message: `缺少分母定义：${metricName ?? text}` };
    }
    const unwrappedLeft = unwrapOuterParens(left);
    let numeratorExpr: string | undefined;
    const numeratorColumn = resolveColumn(unwrappedLeft, columns, metricName);
    if (numeratorColumn) {
      numeratorExpr = aggregateExpr(
        numeratorColumn.name,
        detectAggregation(unwrappedLeft),
        qualifier
      );
    } else {
      // 分子可为同义中文减法/加法组合（如“（实收合计-退款合计）/100”）。
      const compound =
        compileSubtraction(unwrappedLeft, columns, qualifier, metricName) ??
        compileAddition(unwrappedLeft, columns, qualifier, metricName);
      if (compound) {
        if (!compound.ok) return compound;
        numeratorExpr = compound.expr;
      }
    }
    if (!numeratorExpr) {
      return { ok: false, kind: "unresolved", message: `无法从材料定位分子字段：${left}` };
    }
    const groupedNumerator = /[+\-−]/u.test(numeratorExpr.replace(/\([^()]*\)/gu, ""))
      ? `(${numeratorExpr})`
      : numeratorExpr;
    if (/^[0-9]+(?:\.[0-9]+)?$/u.test(right)) {
      return { ok: true, expr: `${groupedNumerator} / ${right}` };
    }
    const denominatorColumn = resolveColumn(right, columns, undefined);
    if (!denominatorColumn) {
      return { ok: false, kind: "denominator", message: `缺少可解析的分母依据：${right}` };
    }
    const denominatorExpr = aggregateExpr(
      denominatorColumn.name,
      detectAggregation(right),
      qualifier
    );
    const expr = `${groupedNumerator} / nullif(${denominatorExpr}, 0)`;
    return { ok: true, expr };
  }
  const subtraction = compileSubtraction(main, columns, qualifier, metricName);
  if (subtraction) return subtraction;
  const addition = compileAddition(main, columns, qualifier, metricName);
  if (addition) return addition;
  if (/行数|记录数/u.test(main) && !resolveColumn(main, columns, metricName)) {
    return { ok: true, expr: "count(1)" };
  }
  const ratioLike =
    /(率|占比|比率|百分比|rate|ratio)/iu.test(metricName ?? "") ||
    /(率|占比|比率|百分比)/u.test(text);
  if (ratioLike) {
    const numeratorColumn = resolveColumn(main, columns, metricName);
    if (!numeratorColumn) {
      return { ok: false, kind: "unresolved", message: `无法从材料定位字段：${main}` };
    }
    return { ok: false, kind: "denominator", message: `比率指标缺少分母定义：${metricName ?? text}` };
  }
  const column = resolveColumn(main, columns, metricName);
  if (!column) {
    return { ok: false, kind: "unresolved", message: `无法从材料定位字段：${main}` };
  }
  return { ok: true, expr: aggregateExpr(column.name, detectAggregation(main), qualifier) };
}

function metricColumnUnitFromExprColumns(
  expr: string,
  columns: NormalizedColumn[]
): string | undefined {
  for (const column of columns) {
    if (expr.includes(column.name) && column.unit) return column.unit;
  }
  return undefined;
}

/** 表达式是否包含列分母（排除纯数字常量如 / 100）。 */
function hasColumnDenominator(expr: string): boolean {
  expr = normalizeUnitCast(expr);
  const parts = expr.split("/");
  if (parts.length < 2) return false;
  const den = parts[parts.length - 1].trim();
  if (/^[0-9]+(?:\.[0-9]+)?$/u.test(den)) return false;
  return /[A-Za-z_]/u.test(den);
}

/** 文本是否明确宣称零分母返回空值（中英文、含“为零时返回空值”式表述）。 */
function declaresZeroDenominatorNull(text: string | undefined): boolean {
  if (!text) return false;
  return /(?:零分母|分母(?:为|是|等于)?\s*(?:零|0)|为零时|zero[\s-]*denominator|denominator\s*(?:is|=|equals?)?\s*(?:zero|0)|division by zero)[^。；;\n]{0,40}(?:空值|为空|\bnull\b)/iu.test(text);
}

/** 只对简单 sum(a) / sum(b)（含英文/带前缀列）补零分母保护，不改写复杂公式。 */
function protectSimpleSumDivision(expr: string): string | undefined {
  const ident = "[A-Za-z_][A-Za-z0-9_]*(?:\\s*\\.\\s*[A-Za-z_][A-Za-z0-9_]*)*";
  const match = new RegExp(
    `^\\s*sum\\s*\\(\\s*(${ident})\\s*\\)\\s*\\/\\s*sum\\s*\\(\\s*(${ident})\\s*\\)\\s*$`,
    "iu"
  ).exec(expr);
  if (!match) return undefined;
  return `sum(${match[1]}) / nullif(sum(${match[2]}), 0)`;
}

function declarationLeadsWithName(value: string | undefined, name: string): boolean {
  if (!value || !name) return false;
  const trimmed = value.trim();
  if (trimmed === name) return true;
  return new RegExp(`^${escapeRegExp(name)}(?:\\s*[，,：:；;。]|\\s+)`, "u").test(trimmed);
}

function stripLeadingDeclarationName(value: string, name: string): string {
  const trimmed = value.trim();
  return trimmed
    .replace(new RegExp(`^${escapeRegExp(name)}\\s*[，,：:；;。]\\s*`, "u"), "")
    .replace(new RegExp(`^${escapeRegExp(name)}\\s+`, "u"), "");
}

function normalizeCaliberDeclaration(value: string): string {
  return value
    .replace(/\s+/gu, "")
    .replace(/[，,]/gu, ",")
    .replace(/[；;]/gu, ";")
    .replace(/[：:]/gu, ":")
    .replace(/[。.]+$/gu, "")
    .replace(/[,;]+$/gu, "");
}

const SQL_REF = "[A-Za-z_][A-Za-z0-9_]*(?:\\s*\\.\\s*[A-Za-z_][A-Za-z0-9_]*)*";
const CAST_SUM_RATIO_RE = new RegExp(
  `^\\s*cast\\s*\\(\\s*sum\\s*\\(\\s*(${SQL_REF})\\s*\\)\\s+as\\s+decimal\\s*\\)\\s*/\\s*nullif\\s*\\(\\s*sum\\s*\\(\\s*(${SQL_REF})\\s*\\)\\s*,\\s*0\\s*\\)\\s*$`,
  "iu"
);
const SIMPLE_SUM_RATIO_RE = new RegExp(
  `^\\s*sum\\s*\\(\\s*(${SQL_REF})\\s*\\)\\s*/\\s*nullif\\s*\\(\\s*sum\\s*\\(\\s*(${SQL_REF})\\s*\\)\\s*,\\s*0\\s*\\)\\s*$`,
  "iu"
);

// 提取严格 sum 比率结构（分子、分母），去掉当前限定前缀并小写；其它形态返回 undefined。
function sumRatioColumns(
  expr: string,
  pattern: RegExp,
  qualifier: string | undefined
): [string, string] | undefined {
  const match = pattern.exec(expr);
  if (!match) return undefined;
  const normalize = (ref: string): string => {
    const compact = ref.replace(/\s+/gu, "");
    const prefix = qualifier ? `${qualifier}.`.toLowerCase() : "";
    const local =
      prefix && compact.toLowerCase().startsWith(prefix) ? compact.slice(prefix.length) : compact;
    return local.toLowerCase();
  };
  return [normalize(match[1]), normalize(match[2])];
}

interface StructuredMetric {
  name: string;
  description?: string;
  text?: string;
  expr: string;
}

// 仅当显式结构化公式为 CAST(SUM(a) AS DECIMAL)/NULLIF(SUM(b),0)，且文本衍生公式
// 为同向同列同来源的 sum(a)/nullif(sum(b),0) 时，才视为“有明确业务名对应且口径声明
// 相同”的重复候选；不改写任何 SQL，不同业务名、口径或结构均不合并。
function isNamedCaliberDuplicate(
  derivedName: string,
  derivedExpr: string,
  derivedText: string | undefined,
  structured: StructuredMetric[],
  qualifier: string | undefined
): boolean {
  const derivedNorm = derivedText ? normalizeCaliberDeclaration(derivedText) : "";
  if (!derivedNorm) return false;
  const derivedCols = sumRatioColumns(derivedExpr, SIMPLE_SUM_RATIO_RE, qualifier);
  if (!derivedCols) return false;
  return structured.some((item) => {
    const structuredCols = sumRatioColumns(item.expr, CAST_SUM_RATIO_RE, qualifier);
    if (
      !structuredCols ||
      structuredCols[0] !== derivedCols[0] ||
      structuredCols[1] !== derivedCols[1]
    ) {
      return false;
    }
    const nameCorresponds =
      item.name.trim().toLowerCase() === derivedName.trim().toLowerCase() ||
      declarationLeadsWithName(item.description, derivedName) ||
      declarationLeadsWithName(item.text, derivedName);
    if (!nameCorresponds) return false;
    const declarations: string[] = [];
    for (const raw of [item.description, item.text]) {
      if (!raw) continue;
      declarations.push(raw);
      if (declarationLeadsWithName(raw, derivedName)) {
        declarations.push(stripLeadingDeclarationName(raw, derivedName));
      }
      if (item.name && declarationLeadsWithName(raw, item.name)) {
        declarations.push(stripLeadingDeclarationName(raw, item.name));
      }
    }
    return declarations.some(
      (declaration) => normalizeCaliberDeclaration(declaration) === derivedNorm
    );
  });
}

function findStructuredMetricsByIdentity(
  name: string,
  structured: StructuredMetric[]
): StructuredMetric[] {
  const lower = name.trim().toLowerCase();
  return structured.filter(
    (item) =>
      item.name.trim().toLowerCase() === lower ||
      declarationLeadsWithName(item.description, name) ||
      declarationLeadsWithName(item.text, name)
  );
}

/** 表达式已含零分母保护（nullif 或显式 case 判零）。 */
function hasZeroDenominatorGuard(expr: string): boolean {
  if (/\/\s*nullif\s*\([^,]+,\s*0(?:\.0+)?\s*\)/iu.test(expr)) return true;
  return /\bcase\b[\s\S]*(?:=|\bis)\s*0\b[\s\S]*\bthen\s+null\b/iu.test(expr);
}

function hasPlaceholderDenominator(expr: string): boolean {
  return /(?:\/|÷|除以)\s*(?:nullif\s*\(\s*)?(?:<\s*分母\s*>|待定|待确认|未知|未指定|分母)(?=\s*(?:$|[,，;；。)]))/iu.test(expr);
}

const PENDING_DENOMINATOR_TEXT_RE =
  /^(?:待定|待确认|未知|未指定|未提供|<?\s*分母\s*>?|分母(?:待定|待确认|未知|未指定|未提供))$/u;

function resolveDenominatorNoteColumn(
  value: string,
  columns: NormalizedColumn[]
): NormalizedColumn | undefined {
  const text = stripUnitAnnotations(value);
  if (!text) return undefined;
  const referenced = columns.filter((column) =>
    new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(column.name)}([^A-Za-z0-9_]|$)`, "iu").test(text)
  );
  if (referenced.length === 1) return referenced[0];
  if (referenced.length > 1) return undefined;
  return resolveColumn(text, columns, undefined);
}

function denominatorColumnsFromExpr(expr: string, columns: NormalizedColumn[]): string[] {
  const match = /\/(.*)$/u.exec(expr);
  if (!match) return [];
  const denPart = match[1];
  return columns
    .filter((column) =>
      new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(column.name)}([^A-Za-z0-9_]|$)`, "u").test(denPart)
    )
    .map((column) => column.name);
}

interface CompiledMetric {
  name: string;
  expr: string;
  description: string;
  unit?: string;
  text: string;
  sourceColumns: string[];
  denominatorColumn?: string;
  expectedDivide100: boolean;
}

interface CompileMetricsResult {
  metrics: CompiledMetric[];
  missingDenominator: Array<{ name: string; message: string; text?: string }>;
  unresolved: Array<{ name: string; message: string; text?: string }>;
  missingName: boolean;
}

function compileMetrics(
  m: MaterialView,
  qualifier: string | undefined
): CompileMetricsResult {
  const result: CompileMetricsResult = {
    metrics: [],
    missingDenominator: [],
    unresolved: [],
    missingName: false
  };
  // 仅比较简单聚合公式。保留结构化指标的原始表达式，不折叠字符串、其它来源或不同运算。
  const structuredFormulas = new Set<string>();
  const structuredMetrics: StructuredMetric[] = [];
  const formulaKey = (formula: string): string => {
    if (!/^[\w.,()+*/\s-]+$/u.test(formula)) return formula;
    const local = qualifier
      ? formula.replace(new RegExp(`\\b${escapeRegExp(qualifier)}\\.(?=\\w)`, "gu"), "")
      : formula;
    return local.replace(/\b(sum|count|avg|min|max|nullif)(?=\s*\()/giu, fn => fn.toLowerCase())
      .replace(/\b(\d+)\.0+\b/gu, "$1")
      .replace(/\s*([(),+*/-])\s*/gu, "$1").trim();
  };
  for (const spec of m.metrics) {
    const name = spec.name;
    if (!name) {
      result.missingName = true;
      continue;
    }
    const text = spec.text ?? spec.description ?? "";
    // A supplied expression cannot turn an explicitly unresolved denominator into a fact.
    const pendingDenominator = typeof spec.denominatorValue === "string" &&
      /^(?:待定|待确认|未知|未指定|未提供|<分母>)$/u.test(spec.denominatorValue.trim());
    if (pendingDenominator || (spec.expression && hasPlaceholderDenominator(spec.expression))) {
      result.missingDenominator.push({ name, message: '比率指标 ' + name + ' 缺少分母定义', text });
      continue;
    }
    let expr: string | undefined = spec.expression;
    if (expr) {
      expr = expr.trim();
    }
    if (!expr) {
      const numeratorValue = spec.numeratorValue;
      const denominatorValue = spec.denominatorValue;
      const ratioName = /(率|占比|比率|百分比|_rate$|_ratio$|rate|ratio)/iu.test(name);
      const ratioText = /(率|占比|比率|百分比|除以|占|\/|÷)/u.test(text);
      if (numeratorValue !== undefined || spec.explicitDenominator) {
        if (numeratorValue === undefined || numeratorValue === null || numeratorValue === "") {
          result.unresolved.push({ name, message: `指标 ${name} 缺少分子字段`, text });
          continue;
        }
        let numeratorColumn: NormalizedColumn | undefined;
        if (typeof numeratorValue === "string") {
          numeratorColumn =
            m.columns.find((c) => c.name.toLowerCase() === numeratorValue.trim().toLowerCase()) ??
            resolveColumn(numeratorValue, m.columns, name);
        }
        if (!numeratorColumn) {
          result.unresolved.push({ name, message: `无法从材料定位分子字段：${String(numeratorValue)}`, text });
          continue;
        }
        const numeratorExpr = aggregateExpr(numeratorColumn.name, "sum", qualifier);
        if (
          denominatorValue === undefined ||
          denominatorValue === null ||
          (typeof denominatorValue === "string" && !denominatorValue.trim())
        ) {
          if (ratioName || ratioText || spec.explicitDenominator) {
            result.missingDenominator.push({
              name,
              message: `比率指标 ${name} 缺少分母定义`,
              text
            });
            continue;
          }
          expr = numeratorExpr;
        } else if (typeof denominatorValue === "number") {
          expr = `${numeratorExpr} / ${denominatorValue}`;
        } else if (typeof denominatorValue === "string") {
          const trimmedDen = denominatorValue.trim();
          if (/^[0-9]+(?:\.[0-9]+)?$/u.test(trimmedDen)) {
            expr = `${numeratorExpr} / ${trimmedDen}`;
          } else {
            const denominatorColumn =
              m.columns.find((c) => c.name.toLowerCase() === trimmedDen.toLowerCase()) ??
              resolveColumn(trimmedDen, m.columns, undefined);
            if (!denominatorColumn) {
              result.missingDenominator.push({
                name,
                message: `指标 ${name} 的分母字段无法解析：${trimmedDen}`,
                text
              });
              continue;
            }
            expr = `${numeratorExpr} / nullif(${aggregateExpr(denominatorColumn.name, "sum", qualifier)}, 0)`;
          }
        } else {
          result.missingDenominator.push({ name, message: `比率指标 ${name} 缺少分母定义`, text });
          continue;
        }
      } else {
        if (!text) {
          // 仅结构、无口径：不从候选反推
          if (ratioName) {
            result.missingDenominator.push({ name, message: `比率指标 ${name} 缺少分母定义` });
          } else {
            result.unresolved.push({ name, message: `指标 ${name} 缺少定义` });
          }
          continue;
        }
        const compiled = compileTextToExpr(text, m.columns, qualifier, name);
        if (!compiled.ok) {
          if (compiled.kind === "denominator") {
            result.missingDenominator.push({ name, message: compiled.message, text });
          } else {
            result.unresolved.push({ name, message: compiled.message, text });
          }
          continue;
        }
        expr = compiled.expr;
      }
    }
    if (!expr) {
      result.unresolved.push({ name, message: `指标 ${name} 表达式为空`, text });
      continue;
    }
    // 材料明确宣称零分母返回空值：仅为简单 sum(a)/sum(b) 生成时补 nullif；
    // 保护后的公式参与后续去重，复杂公式保持原样。
    if (
      declaresZeroDenominatorNull(spec.description) ||
      declaresZeroDenominatorNull(spec.text)
    ) {
      const protectedExpr = protectSimpleSumDivision(expr);
      if (protectedExpr) expr = protectedExpr;
    }
    // 来源列为“分”、声明/文本单位为“元”，且表达式未显式换算时补 /100。
    const preRefColumns = m.columns.filter((c) =>
      new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(c.name)}([^A-Za-z0-9_]|$)`, "u").test(expr!)
    );
    const declaresYuan = spec.unit === "元" || /(元|RMB)/iu.test(text);
    if (
      declaresYuan &&
      preRefColumns.length > 0 &&
      preRefColumns.every((c) => c.unit === "分") &&
      !/(\/\s*100\b|\*\s*0\.01\b|\/\s*100\.0\b)/u.test(expr)
    ) {
      const topLevelAddSub = /[+\-−]/u.test(expr.replace(/\([^()]*\)/gu, ""));
      expr = topLevelAddSub ? `(${expr}) / 100` : `${expr} / 100`;
    }
    const exprColumns = m.columns
      .filter((c) => new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(c.name)}([^A-Za-z0-9_]|$)`, "u").test(expr!))
      .map((c) => c.name);
    const unitFromColumns = metricColumnUnitFromExprColumns(expr, m.columns);
    const expectedDivide100 = /\/\s*100\b/u.test(expr);
    let unit = spec.unit;
    if (!unit && unitFromColumns === "分" && expectedDivide100) unit = "元";
    let description = (spec.description ?? text ?? "").trim();
    if (!description) description = "由材料口径生成";
    if (unit && !description.includes(unit)) {
      description = `${stripTrailingPeriod(description)}；单位：${unit}。`;
    }
    const denominatorMatch = /\/(.*)$/u.exec(expr);
    let denominatorColumn: string | undefined;
    if (denominatorMatch) {
      const denPart = denominatorMatch[1];
      const found = m.columns.find((c) =>
        new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(c.name)}([^A-Za-z0-9_]|$)`, "u").test(denPart)
      );
      denominatorColumn = found?.name;
    }
    if (hasColumnDenominator(expr) && hasZeroDenominatorGuard(expr) && !declaresZeroDenominatorNull(description)) {
      description = `${stripTrailingPeriod(description)}；分母为零返回空值。`;
    }
    if (/分/u.test(description) && unit === "元" && !description.includes("元")) {
      description = `${stripTrailingPeriod(description)}；单位：元。`;
    }
    // 结构化 measures/metrics 优先：definition 文本子句若编译出与结构化指标相同的公式，
    // 视为同义重复（仅名称/语言不同），不再生成第二套度量。
    const key = formulaKey(expr);
    if (spec.fromDefinitionText && structuredFormulas.has(key)) continue;
    if (
      spec.fromDefinitionText &&
      isNamedCaliberDuplicate(name, expr, text, structuredMetrics, qualifier)
    ) {
      continue;
    }
    if (spec.fromDefinitionText) {
      // 同业务名的结构化指标已给出不同公式：真正的口径冲突必须阻断，不能并存同名矛盾度量。
      const conflicting = findStructuredMetricsByIdentity(name, structuredMetrics);
      if (conflicting.length > 0) {
        result.unresolved.push({
          name,
          message: `指标 ${name} 的 definition 口径与结构化指标 ${conflicting[0].name} 冲突：${expr} 与 ${conflicting[0].expr} 不一致`,
          text
        });
        continue;
      }
    }
    if (!spec.fromDefinitionText) {
      structuredFormulas.add(key);
      structuredMetrics.push({
        name,
        description: spec.description,
        text: spec.text,
        expr
      });
    }
    result.metrics.push({
      name,
      expr,
      description,
      ...(unit ? { unit } : {}),
      text,
      sourceColumns: exprColumns,
      ...(denominatorColumn ? { denominatorColumn } : {}),
      expectedDivide100
    });
  }
  // 解释性分母说明只用于核对既有指标，绝不生成独立度量；占位、无法解析或冲突均保持阻断。
  for (const note of m.denominatorNotes) {
    const targetName = note.metricName;
    const lowerName = targetName.toLowerCase();
    const alreadyMissing = result.missingDenominator.some(
      (item) => item.name.toLowerCase() === lowerName
    );
    const core = (note.value.split(/[，,。；;\n]/u)[0] ?? "").trim();
    const placeholder =
      !core ||
      PENDING_DENOMINATOR_TEXT_RE.test(core) ||
      hasPlaceholderDenominator(`/ ${core}`) ||
      /(?:待定|待确认|未知|未指定|未提供)/u.test(note.value);
    if (placeholder) {
      if (!alreadyMissing) {
        result.missingDenominator.push({
          name: targetName,
          message: `比率指标 ${targetName} 的分母定义为占位或未确认：${core || note.value}`,
          text: note.clause
        });
      }
      continue;
    }
    const annotationColumn = resolveDenominatorNoteColumn(core, m.columns);
    if (!annotationColumn) {
      if (!alreadyMissing) {
        result.missingDenominator.push({
          name: targetName,
          message: `比率指标 ${targetName} 的分母字段无法解析：${core}`,
          text: note.clause
        });
      }
      continue;
    }
    const metric = result.metrics.find((item) => item.name.toLowerCase() === lowerName);
    if (!metric || alreadyMissing) continue;
    const denominatorCols = denominatorColumnsFromExpr(metric.expr, m.columns);
    if (
      denominatorCols.length === 0 ||
      !denominatorCols.some((col) => col.toLowerCase() === annotationColumn.name.toLowerCase())
    ) {
      result.missingDenominator.push({
        name: targetName,
        message:
          denominatorCols.length > 0
            ? `比率指标 ${targetName} 的分母应为 ${denominatorCols.join("、")}，与说明中的 ${annotationColumn.name} 不一致`
            : `比率指标 ${targetName} 的分母应为 ${annotationColumn.name}，与公式不一致`,
        text: note.clause
      });
    }
  }
  return result;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

// 只认明确的货币单位。评分、分钟、分母和元素等词不能作为换算依据。
function inferTextUnit(text: string | undefined): "元" | "分" | undefined {
  if (!text) return undefined;
  const matches = [...text.matchAll(/(?:^|单位(?:为|是)?[：:]?|人民币|整数|金额[（(]?|以|[（(，,；;])\s*(元|分)(?=$|[）)，,。；;、\s]|计价|计量|为单位)/gu)];
  return matches.length && matches.every((m) => m[1] === matches[0][1])
    ? matches[0][1] as "元" | "分" : undefined;
}

function normalizeUnitCast(expr: string): string {
  return expr.replace(/\bcast\s*\(\s*100\s+as\s+(?:int|integer|bigint)\s*\)/giu, "100");
}

function expressionHasDivide100(expr: string): boolean {
  expr = normalizeUnitCast(expr);
  return /(?:\/\s*100(?:\.0+)?|\*\s*0\.010*)(?![\w.])/u.test(expr);
}

const UNIT_CONVERSION_TEXT = /分转元|(?:除以|\/)\s*100(?:\.0+)?(?![\w.])/u;

// ─── 目标归一化 ───────────────────────────────────────────────────────────────

type TargetKind = "table_scope" | "manifest" | "semantic" | "wiki" | "procedure" | "eval";
const TARGET_KINDS: TargetKind[] = ["table_scope", "manifest", "semantic", "wiki", "procedure", "eval"];

interface NormalizedTarget {
  kind: TargetKind;
  raw: Record<string, unknown>;
  connectionId?: string;
  schema?: string;
  table?: string;
  wikiKey?: string;
  tables?: string[];
  removeSchema?: string;
  subjectKind?: "semantic" | "wiki";
  subjectConnectionId?: string;
  subjectSchema?: string;
  subjectTable?: string;
  subjectWikiKey?: string;
  hasSubject: boolean;
  dependsOn: unknown[];
}

function hasWildcard(value: string): boolean {
  return /[*?]/u.test(value) || value.includes(".*") || /\/.+\/[gimsuy]*$/u.test(value);
}

function firstStr(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = str(record[key]);
    if (value) return value;
  }
  return undefined;
}

function normalizeWikiKey(raw: string): string | undefined {
  const key = raw.trim().replace(/^\/+/u, "");
  if (!key) return undefined;
  if (/[*?]/u.test(key) || key.includes("..") || key.includes("\\")) return undefined;
  if (/[\u0000-\u001f\u007f]/u.test(key)) return undefined;
  if (key.split("/").some((seg) => !seg || seg === "." || seg === "..")) return undefined;
  return key;
}

function normalizeTarget(target: Record<string, unknown>): {
  target?: NormalizedTarget;
  error?: string;
  gaps: string[];
} {
  const raw = target ?? {};
  const kindRaw = firstStr(raw, ["kind", "target_kind", "type"]);
  let kind: TargetKind | undefined;
  if (kindRaw && TARGET_KINDS.includes(kindRaw as TargetKind)) {
    kind = kindRaw as TargetKind;
  } else if (!kindRaw) {
    if (firstStr(raw, ["wiki_key", "wikiKey", "key"])) kind = "wiki";
    else if (isRecord(raw.subject)) kind = "procedure";
    else if (firstStr(raw, ["table", "table_name", "tableName"])) kind = "semantic";
    else if (raw.tables !== undefined || raw.enabledTables !== undefined) kind = "table_scope";
  }
  if (!kind) {
    return { error: "无法识别目标类型", gaps: ["target"] };
  }
  const gaps: string[] = [];
  const connectionId = firstStr(raw, ["connection_id", "connectionId", "connection"]);
  const schema = firstStr(raw, ["schema", "schema_name", "schemaName"]);
  const table = firstStr(raw, ["table", "table_name", "tableName"]);
  const wikiKeyRaw = firstStr(raw, ["wiki_key", "wikiKey", "key"]);
  const norm: NormalizedTarget = {
    kind,
    raw,
    hasSubject: false,
    dependsOn: Array.isArray(raw.depends_on)
      ? raw.depends_on
      : Array.isArray(raw.dependencies)
        ? raw.dependencies
        : []
  };
  if (kind === "semantic" || kind === "manifest") {
    if (!connectionId) gaps.push("connection_id");
    if (!schema) gaps.push("schema");
    if (!table) gaps.push("table");
    if ((connectionId && hasWildcard(connectionId)) || (schema && hasWildcard(schema)) || (table && hasWildcard(table))) {
      return { error: "目标定位符禁止通配符", gaps: ["target"] };
    }
    norm.connectionId = connectionId;
    norm.schema = schema;
    norm.table = table;
  } else if (kind === "wiki") {
    if (!wikiKeyRaw) {
      gaps.push("wiki_key");
    } else {
      const normalized = normalizeWikiKey(wikiKeyRaw);
      if (!normalized) return { error: "wiki_key 非法或越界", gaps: ["wiki_key"] };
      norm.wikiKey = normalized;
    }
  } else if (kind === "table_scope") {
    if (!connectionId) gaps.push("connection_id");
    if (connectionId && hasWildcard(connectionId)) return { error: "连接定位符禁止通配符", gaps: ["target"] };
    norm.connectionId = connectionId;
    const schemaFilter = firstStr(raw, ["schema", "schema_name", "schemaName"]);
    if (schemaFilter) {
      if (hasWildcard(schemaFilter)) return { error: "Schema 定位符禁止通配符", gaps: ["target"] };
      norm.schema = schemaFilter;
    }
    const tablesRaw = raw.tables ?? raw.enabled_tables ?? raw.enabledTables;
    if (tablesRaw !== undefined) {
      if (!Array.isArray(tablesRaw) || !tablesRaw.every((item) => typeof item === "string")) {
        return { error: "tables 必须是表名数组", gaps: ["tables"] };
      }
      const cleaned = tablesRaw.map((item) => (item as string).trim()).filter(Boolean);
      for (const entry of cleaned) {
        if (hasWildcard(entry) || entry.includes("..") || entry.includes("/") && entry.startsWith("/")) {
          return { error: "表范围禁止 * 或正则通配", gaps: ["tables"] };
        }
      }
      norm.tables = unique(cleaned);
    }
    norm.removeSchema = firstStr(raw, ["remove_schema", "removeSchema"]);
  } else if (kind === "procedure" || kind === "eval") {
    const subject = asRecord(raw.subject);
    if (!isRecord(raw.subject)) {
      gaps.push("subject");
    } else {
      norm.hasSubject = true;
      const subjectKindRaw = firstStr(subject, ["kind"]);
      if (subjectKindRaw === "semantic") {
        norm.subjectKind = "semantic";
        norm.subjectConnectionId = firstStr(subject, ["connection_id", "connectionId"]);
        norm.subjectSchema = firstStr(subject, ["schema", "schema_name", "schemaName"]);
        norm.subjectTable = firstStr(subject, ["table", "table_name", "tableName"]);
        if (!norm.subjectConnectionId || !norm.subjectSchema || !norm.subjectTable) {
          gaps.push("subject");
        }
      } else if (subjectKindRaw === "wiki") {
        norm.subjectKind = "wiki";
        const key = firstStr(subject, ["wiki_key", "wikiKey", "key"]);
        const normalized = key ? normalizeWikiKey(key) : undefined;
        if (!normalized) return { error: "subject wiki_key 非法或越界", gaps: ["subject"] };
        norm.subjectWikiKey = normalized;
      } else {
        return { error: "subject 必须绑定 semantic 或 wiki 目标", gaps: ["subject"] };
      }
    }
  }
  if (gaps.length > 0) {
    return { target: norm, gaps };
  }
  return { target: norm, gaps: [] };
}

function targetLabel(target: NormalizedTarget): string {
  switch (target.kind) {
    case "semantic":
    case "manifest":
      return `${target.kind}:${target.connectionId}/${target.schema}/${target.table}`;
    case "wiki":
      return `wiki:${target.wikiKey}`;
    case "table_scope":
      return `table_scope:${target.connectionId}`;
    case "procedure":
    case "eval": {
      const subj = target.subjectKind === "wiki" ? `wiki:${target.subjectWikiKey}` : `semantic:${target.subjectConnectionId}/${target.subjectSchema}/${target.subjectTable}`;
      return `${target.kind}:${subj}`;
    }
  }
}

function previewToolFor(kind: TargetKind): string | undefined {
  switch (kind) {
    case "table_scope":
      return "gov_connection_tables_apply";
    case "semantic":
      return "gov_source_semantic_apply";
    case "manifest":
      return "gov_schema_manifest_apply";
    case "wiki":
      return "gov_wiki_content_apply";
    default:
      return undefined;
  }
}

// ─── 执行上下文与步骤记录 ─────────────────────────────────────────────────────

interface FindingOptions {
  item?: string;
  field?: string;
  evidence_ref?: string;
  checkId?: string;
  gap?: string;
}

interface StepApi {
  readonly stepId: AuthorStepId;
  note(checkId: string): void;
  finding(
    code: string,
    severity: AuthorFindingSeverity,
    message: string,
    options?: FindingOptions
  ): AuthorFinding | undefined;
  has(code: string, field?: string, item?: string): boolean;
}

interface ExecContext {
  verification?: AuthorVerification;
  findings: AuthorFinding[];
  changes: AuthorChange[];
  inputGaps: string[];
  steps: AuthorStep[];
  denied: boolean;
  anyUnavailable: boolean;
  draftRequired: boolean;
  originalUnverified: boolean;
  preview: boolean;
  restore: boolean;
  original: OriginalView;
  version: { provided: boolean; token?: string; error?: string };
  canRead: boolean;
  evidenceRef?: string;
  metricColumns: NormalizedColumn[];
  extra: Record<string, unknown>;
}

function createContext(input: AuthorInput, target: NormalizedTarget, materials: MaterialView): ExecContext {
  const rawTarget = target.raw;
  const canRead =
    rawTarget.can_read !== false &&
    rawTarget.readable !== false &&
    materials.raw?.can_read !== false &&
    rawTarget.denied !== true &&
    rawTarget.authorized !== false &&
    materials.raw?.authorized !== false;
  return {
    findings: [],
    changes: [],
    inputGaps: [],
    steps: [],
    denied: rawTarget.denied === true || rawTarget.authorized === false || materials.raw?.authorized === false,
    anyUnavailable: false,
    draftRequired: false,
    originalUnverified: false,
    preview: input.preview === true,
    restore: input.restore === true,
    original: readOriginal(input),
    version: baseVersionInfo(input.base_version),
    canRead,
    evidenceRef: materials.source,
    metricColumns: materials.columns,
    extra: {}
  };
}

function normalizeField(field: string | undefined): string {
  return (field ?? "").trim();
}

function pushFinding(ctx: ExecContext, finding: AuthorFinding): void {
  const exists = ctx.findings.some(
    (item) =>
      item.code === finding.code &&
      item.rule_id === finding.rule_id &&
      normalizeField(item.field) === normalizeField(finding.field) &&
      (item.item ?? "") === (finding.item ?? "")
  );
  if (!exists) ctx.findings.push(finding);
}

function hasFinding(ctx: ExecContext, code: string, field?: string, item?: string): boolean {
  return ctx.findings.some(
    (f) =>
      f.code === code &&
      (field === undefined || normalizeField(f.field) === normalizeField(field)) &&
      (item === undefined || (f.item ?? "") === item)
  );
}

function makeApi(ctx: ExecContext, stepId: AuthorStepId): { api: StepApi; evaluated: Set<string>; rule?: RuleEntry } {
  const rule = stepRule(stepId);
  const evaluated = new Set<string>();
  const api: StepApi = {
    stepId,
    note(checkId: string) {
      evaluated.add(checkId);
    },
    has(code: string, field?: string, item?: string) {
      return hasFinding(ctx, code, field, item);
    },
    finding(code, severity, message, options) {
      let checkId = options?.checkId;
      if (!checkId && rule) {
        const found = rule.checks.find((check) => check.codes.includes(code));
        checkId = found?.id;
      }
      if (rule && checkId && !rule.checks.some((check) => check.id === checkId)) {
        // 规则清单未声明该检查：记为规则缺损，不伪造通过。
        ctx.anyUnavailable = true;
        pushFinding(ctx, {
          code: "RULE_SET_EMPTY",
          severity: "blocking",
          rule_id: `${stepId}.${checkId}`,
          ...(options?.item ? { item: options.item } : {}),
          ...(options?.field ? { field: options.field } : {}),
          message: `规则清单缺少检查 ${checkId}`,
          ...(options?.evidence_ref ? { evidence_ref: options.evidence_ref } : {})
        });
        return undefined;
      }
      if (checkId) evaluated.add(checkId);
      const ruleId = `${stepId}.${checkId ?? "unknown"}`;
      const finding: AuthorFinding = {
        code,
        severity,
        rule_id: ruleId,
        ...(options?.item !== undefined ? { item: options.item } : {}),
        ...(options?.field !== undefined ? { field: options.field } : {}),
        message,
        ...(options?.evidence_ref ?? ctx.evidenceRef
          ? { evidence_ref: options?.evidence_ref ?? ctx.evidenceRef }
          : {})
      };
      if (!hasFinding(ctx, finding.code, finding.field, finding.item)) {
        ctx.findings.push(finding);
      }
      if (options?.gap) {
        if (!ctx.inputGaps.includes(options.gap)) ctx.inputGaps.push(options.gap);
      }
      return finding;
    }
  };
  return { api, evaluated, rule };
}

function skipStep(ctx: ExecContext, stepId: AuthorStepId, reason: string): void {
  ctx.steps.push({
    step_id: stepId,
    rules_digest: rulesDigest(),
    result: "skipped",
    checks_applied: 0,
    findings_count: 0,
    duration_ms: 0,
    reason
  });
}

function runStep(ctx: ExecContext, stepId: AuthorStepId, fn: (api: StepApi) => void): void {
  const rule = stepRule(stepId);
  if (!rule || !rule.checks || rule.checks.length === 0) {
    ctx.anyUnavailable = true;
    pushFinding(ctx, {
      code: "RULE_SET_EMPTY",
      severity: "blocking",
      rule_id: `${stepId}.rule_set`,
      message: `步骤 ${stepId} 的规则集为空或缺失`
    });
    ctx.steps.push({
      step_id: stepId,
      rules_digest: rulesDigest(),
      result: "unavailable",
      checks_applied: 0,
      findings_count: 1,
      duration_ms: 0,
      failure_category: "rule_set_empty"
    });
    return;
  }
  const started = Date.now();
  const before = ctx.findings.length;
  const { api, evaluated } = makeApi(ctx, stepId);
  try {
    fn(api);
  } catch (error) {
    ctx.anyUnavailable = true;
    pushFinding(ctx, {
      code: "RULE_SET_EMPTY",
      severity: "blocking",
      rule_id: `${stepId}.execution`,
      message: `步骤 ${stepId} 执行异常：${error instanceof Error ? error.message : String(error)}`
    });
  }
  const produced = ctx.findings.slice(before);
  const hasBlocking = produced.some((finding) => finding.severity === "blocking");
  const checksApplied = evaluated.size;
  let result: AuthorStepResult;
  if (checksApplied === 0) {
    result = "unavailable";
    ctx.anyUnavailable = true;
  } else if (hasBlocking && produced.some((finding) => finding.code !== "UNCONFIRMED")) {
    result = "failed";
  } else if (hasBlocking) {
    // UNCONFIRMED 在语义审查中是 REVIEW 级别（warning），若以 blocking 表达则同样记为未通过。
    result = "failed";
  } else {
    result = "passed";
  }
  ctx.steps.push({
    step_id: stepId,
    rules_digest: rulesDigest(),
    result,
    checks_applied: checksApplied,
    findings_count: produced.length,
    duration_ms: Math.max(0, Date.now() - started),
    ...(result === "failed" || result === "unavailable"
      ? { failure_category: result === "unavailable" ? "rule_set_empty" : "rule_failed" }
      : {})
  });
}

// ─── 语义候选视图与结构检查 ───────────────────────────────────────────────────

interface SemanticView {
  manifestMode: boolean;
  root: Record<string, unknown>;
  node: Record<string, unknown>;
  tableKey?: string;
  columns: Record<string, unknown>[];
  columnNamesLower: Map<string, Record<string, unknown>>;
  grain: unknown;
  measures: Record<string, unknown>[];
  segments: Record<string, unknown>[];
  joins: unknown[];
  table?: string;
  name?: string;
}

function findTableNode(
  tables: Record<string, unknown>,
  table: string | undefined
): { key: string; node: Record<string, unknown> } | undefined {
  if (!table) {
    const keys = Object.keys(tables);
    if (keys.length === 1 && isRecord(tables[keys[0]])) {
      return { key: keys[0], node: tables[keys[0]] as Record<string, unknown> };
    }
    return undefined;
  }
  const tableLower = table.toLowerCase();
  for (const key of Object.keys(tables)) {
    if (key === table || key.toLowerCase() === tableLower) {
      if (isRecord(tables[key])) return { key, node: tables[key] as Record<string, unknown> };
    }
  }
  const shortName = tableLower.split(".").pop() ?? tableLower;
  for (const key of Object.keys(tables)) {
    if (key.toLowerCase() === shortName && isRecord(tables[key])) {
      return { key, node: tables[key] as Record<string, unknown> };
    }
  }
  return undefined;
}

type ExtractView =
  | { ok: true; view: SemanticView }
  | { ok: false; code: "INVALID_YAML" | "MISSING_FIELD"; message: string; field?: string };

function extractSemanticView(
  parsed: unknown,
  kind: TargetKind,
  table: string | undefined
): ExtractView {
  if (!isRecord(parsed)) {
    return { ok: false, code: "MISSING_FIELD", message: "语义 YAML 顶层必须是映射", field: "$" };
  }
  let manifestMode = kind === "manifest";
  let root: Record<string, unknown> = parsed;
  let node: Record<string, unknown> = parsed;
  let tableKey: string | undefined;
  if (isRecord(parsed.tables)) {
    manifestMode = true;
    const found = findTableNode(parsed.tables, table);
    if (!found) {
      return {
        ok: false,
        code: "MISSING_FIELD",
        message: `Manifest 未包含目标表节点：${table ?? "(未指定)"}`,
        field: `tables.${table ?? "*"}`
      };
    }
    tableKey = found.key;
    node = found.node;
  } else if (kind === "manifest") {
    const rootKeys = Object.keys(parsed);
    if (rootKeys.length === 0) {
      return { ok: false, code: "MISSING_FIELD", message: "Manifest 表节点为空", field: "tables" };
    }
    if (
      table &&
      typeof parsed.table === "string" &&
      parsed.table.trim() &&
      (parsed.table.trim().split(".").pop() ?? "").toLowerCase() !==
        (table.split(".").pop() ?? "").toLowerCase()
    ) {
      return {
        ok: false,
        code: "MISSING_FIELD",
        message: `表节点 table 末尾段与目标表不一致：${String(parsed.table)}`,
        field: "table"
      };
    }
    node = parsed;
  } else if (
    !("name" in parsed) &&
    !("table" in parsed) &&
    !("grain" in parsed) &&
    !("measures" in parsed) &&
    !("columns" in parsed) &&
    !("descriptions" in parsed) &&
    !("segments" in parsed) &&
    !("joins" in parsed) &&
    !("sql" in parsed)
  ) {
    return {
      ok: false,
      code: "MISSING_FIELD",
      message: "语义源必须声明 name、table、grain 或 measures 等字段",
      field: "$"
    };
  }
  const columns = recordList(node.columns);
  const columnNamesLower = new Map<string, Record<string, unknown>>();
  for (const column of columns) {
    const name = str(column.name);
    if (name) columnNamesLower.set(name.toLowerCase(), column);
  }
  return {
    ok: true,
    view: {
      manifestMode,
      root,
      node,
      tableKey,
      columns,
      columnNamesLower,
      grain: node.grain,
      measures: recordList(node.measures),
      segments: recordList(node.segments),
      joins: Array.isArray(node.joins) ? (node.joins as unknown[]) : [],
      table: str(node.table),
      name: str(node.name)
    }
  };
}

function isWeakDescription(label: string, value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return true;
  const compact = compactChars(value);
  if (compact === "" || compact === compactChars(label)) return true;
  if (["待确认", "暂无", "todo", "tbd"].includes(compact)) return true;
  if (value.includes("以统一契约为准")) return true;
  return false;
}

interface MaterialsRule {
  source?: string;
  field: string;
  grade?: string;
  evidence?: string;
  require: string[];
  forbid: string[];
}

function readRuleObject(value: unknown): MaterialsRule[] {
  const out: MaterialsRule[] = [];
  const looksLikeRule = (rec: Record<string, unknown>): boolean =>
    "grade" in rec || "evidence" in rec || "require" in rec || "forbid" in rec;
  const addRule = (source: string | undefined, field: string, ruleRaw: unknown): void => {
    const rec = asRecord(ruleRaw);
    out.push({
      source,
      field,
      grade: str(rec.grade),
      evidence: str(rec.evidence),
      require: nonEmptyStrList(rec.require),
      forbid: nonEmptyStrList(rec.forbid)
    });
  };
  let raw: unknown = value;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = safeParseYaml(raw);
    if (parsed.ok) raw = parsed.value;
  }
  if (Array.isArray(raw)) {
    for (const item of recordList(raw)) {
      const field = str(item.field) ?? str(item.name);
      if (field) addRule(str(item.source), field, item);
    }
    return out;
  }
  if (!isRecord(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    const valueRec = asRecord(value);
    const nestedRule = Object.values(valueRec).some((v) => isRecord(v) && looksLikeRule(v));
    if (isRecord(value) && looksLikeRule(valueRec) && !nestedRule) {
      addRule(undefined, key, value);
      continue;
    }
    if (isRecord(value)) {
      for (const [field, rule] of Object.entries(value)) {
        if (isRecord(rule) && looksLikeRule(asRecord(rule))) addRule(key, field, rule);
      }
    }
  }
  return out;
}

function readBodyRuleSet(
  materials: MaterialView,
  kind: "wiki" | "skill"
): { require: string[]; forbid: string[]; present: boolean } {
  const out = { require: [] as string[], forbid: [] as string[], present: false };
  const visit = (value: unknown): void => {
    let raw: unknown = value;
    if (typeof raw === "string" && raw.trim()) {
      const parsed = safeParseYaml(raw);
      if (parsed.ok) raw = parsed.value;
    }
    if (!isRecord(raw)) return;
    if ("wiki" in raw || "skill" in raw) {
      const scoped = raw[kind];
      if (isRecord(scoped)) visit(scoped);
      return;
    }
    const require = nonEmptyStrList(raw.require);
    const forbid = nonEmptyStrList(raw.forbid);
    if (require.length > 0 || forbid.length > 0) out.present = true;
    out.require.push(...require);
    out.forbid.push(...forbid);
  };
  visit(materials.bodyRules);
  visit(materials.raw?.rules);
  visit(materials.raw?.body_rules);
  const directRequire = nonEmptyStrList(
    materials.raw?.require ??
      (kind === "wiki" ? materials.raw?.must_include ?? materials.raw?.mustInclude : undefined)
  );
  const directForbid = nonEmptyStrList(
    materials.raw?.forbid ??
      (kind === "wiki" ? materials.raw?.must_exclude ?? materials.raw?.mustExclude : undefined)
  );
  if (directRequire.length > 0 || directForbid.length > 0) {
    out.present = true;
    out.require.push(...directRequire);
    out.forbid.push(...directForbid);
  }
  out.require = unique(out.require);
  out.forbid = unique(out.forbid);
  return out;
}

// ─── 语义结构检查（作者校验分支与审查共用，按 code+field+item 去重） ────────

interface StructuralOptions {
  kind: TargetKind;
  target: NormalizedTarget;
  materials: MaterialView;
  ctx: ExecContext;
}

function emitSemanticStructuralChecks(api: StepApi, view: SemanticView, opts: StructuralOptions): void {
  const { kind, target, materials, ctx } = opts;

  // duplicate_column / 列名缺失
  api.note("duplicate_column");
  const seenNames = new Set<string>();
  view.columns.forEach((column, index) => {
    const name = str(column.name);
    if (!name) {
      api.finding("MISSING_FIELD", "blocking", `第 ${index + 1} 列缺少 name`, {
        field: `columns[${index}].name`,
        checkId: "duplicate_column"
      });
      return;
    }
    const lower = name.toLowerCase();
    if (seenNames.has(lower)) {
      api.finding("DUPLICATE_COLUMN", "blocking", `重复列：${name}`, {
        field: `columns.${name}`,
        item: name,
        checkId: "duplicate_column"
      });
    }
    seenNames.add(lower);
  });

  // column_type
  api.note("column_type");
  const materialColumnMap = new Map<string, NormalizedColumn>();
  for (const column of materials.columns) materialColumnMap.set(column.name.toLowerCase(), column);
  for (const column of view.columns) {
    const name = str(column.name) ?? "(未命名)";
    const type = column.type;
    if (type !== undefined) {
      if (typeof type !== "string" || !SEMANTIC_TYPES.has(type)) {
        api.finding(
          "INVALID_COLUMN_TYPE",
          "blocking",
          `列 ${name} 的 type 必须是 string|number|time|boolean，实际为 ${String(type)}`,
          { field: `columns.${name}.type`, item: name, checkId: "column_type" }
        );
      } else {
        const expected = materialColumnMap.get(name.toLowerCase());
        if (expected?.type && expected.type !== type) {
          api.finding(
            "INVALID_COLUMN_TYPE",
            "blocking",
            `列 ${name} 的语义类型应为 ${expected.type}，与材料不一致`,
            {
              field: `columns.${name}.type`,
              item: name,
              checkId: "column_type",
              evidence_ref: materials.source
            }
          );
        }
      }
    }
    if ("nullable" in column && typeof column.nullable !== "boolean") {
      api.finding("INVALID_COLUMN_TYPE", "blocking", `列 ${name} 的 nullable 必须是布尔值`, {
        field: `columns.${name}.nullable`,
        item: name,
        checkId: "column_type"
      });
    }
  }

  // grain_columns
  api.note("grain_columns");
  const physicalNames = new Set(
    view.columns
      .filter((c) => str(c.name) && !str(c.expr))
      .map((c) => str(c.name)!.toLowerCase())
  );
  const allKnownNames = new Set(physicalNames);
  if (allKnownNames.size === 0) {
    for (const column of materials.columns) allKnownNames.add(column.name.toLowerCase());
  }
  if (view.grain !== undefined) {
    if (!Array.isArray(view.grain) || view.grain.some((g) => typeof g !== "string" || !g.trim())) {
      api.finding("GRAIN_COLUMN_ABSENT", "blocking", "grain 必须是非空列名数组", {
        field: "grain",
        checkId: "grain_columns"
      });
    } else {
      const grainList = view.grain as string[];
      if (grainList.length === 0) {
        api.finding("GRAIN_COLUMN_ABSENT", "blocking", "grain 不得为空数组", {
          field: "grain",
          checkId: "grain_columns"
        });
      }
      const seenGrain = new Set<string>();
      for (const grain of grainList) {
        const lower = grain.trim().toLowerCase();
        if (seenGrain.has(lower)) {
          api.finding("GRAIN_COLUMN_ABSENT", "blocking", `grain 重复列：${grain}`, {
            field: "grain",
            item: grain,
            checkId: "grain_columns"
          });
        }
        seenGrain.add(lower);
        if (allKnownNames.size > 0 && !allKnownNames.has(lower)) {
          api.finding("GRAIN_COLUMN_ABSENT", "blocking", `grain 列不存在：${grain}`, {
            field: "grain",
            item: grain,
            checkId: "grain_columns"
          });
        }
      }
    }
  } else if (kind === "semantic" && view.table) {
    // standalone 未声明 grain：仅提示待核，不阻断。
    api.note("grain_columns");
  }

  // join_relationship
  api.note("join_relationship");
  if (view.joins.length > 0) {
    view.joins.forEach((joinRaw, index) => {
      if (!isRecord(joinRaw)) {
        api.finding("INVALID_JOIN_RELATIONSHIP", "blocking", `joins[${index}] 必须是映射`, {
          field: `joins[${index}]`,
          checkId: "join_relationship"
        });
        return;
      }
      const rel = joinRaw.relationship;
      if (typeof rel !== "string" || !ALLOWED_RELATIONSHIPS.has(rel)) {
        api.finding(
          "INVALID_JOIN_RELATIONSHIP",
          "blocking",
          `joins[${index}].relationship 仅允许 many_to_one|one_to_many|one_to_one，实际为 ${String(rel)}`,
          {
            field: `joins[${index}].relationship`,
            item: str(joinRaw.to),
            checkId: "join_relationship"
          }
        );
      }
      for (const key of ["to", "on"]) {
        const value = joinRaw[key];
        if (typeof value !== "string" || !value.trim()) {
          api.finding("INVALID_JOIN_RELATIONSHIP", "blocking", `joins[${index}].${key} 必须是非空字符串`, {
            field: `joins[${index}].${key}`,
            checkId: "join_relationship"
          });
        }
      }
    });
  }

  // overlay_fields（Manifest 混入 overlay 字段 / standalone 仅计算列）
  api.note("overlay_fields");
  if (view.manifestMode) {
    for (const field of ["grain", "measures", "segments"]) {
      if (Object.prototype.hasOwnProperty.call(view.root, field)) {
        api.finding(
          "OVERLAY_FIELD_IN_MANIFEST",
          "blocking",
          `Manifest 根节点不得包含 ${field}（应写入 source overlay）`,
          { field, checkId: "overlay_fields" }
        );
      }
    }
    const nodePath = view.tableKey ? `tables.${view.tableKey}` : "node";
    for (const field of ["grain", "measures", "segments"]) {
      if (Object.prototype.hasOwnProperty.call(view.node, field)) {
        api.finding(
          "OVERLAY_FIELD_IN_MANIFEST",
          "blocking",
          `Manifest 表节点不得包含 ${field}（应写入 source overlay）`,
          { field: `${nodePath}.${field}`, checkId: "overlay_fields" }
        );
      }
    }
    for (const column of view.columns) {
      const name = str(column.name) ?? "(未命名)";
      if ("expr" in column || "role" in column) {
        api.finding(
          "OVERLAY_FIELD_IN_MANIFEST",
          "blocking",
          `Manifest 列 ${name} 不得包含派生键 expr/role`,
          { field: `${nodePath}.columns.${name}`, item: name, checkId: "overlay_fields" }
        );
      }
    }
  } else if (view.table || str(view.root.sql)) {
    const computed = view.columns.filter((c) => Boolean(str(c.expr)));
    const physical = view.columns.filter((c) => !str(c.expr) && Boolean(str(c.name)));
    if (computed.length > 0 && physical.length === 0) {
      api.finding(
        "OVERLAY_MISSING_TABLE",
        "blocking",
        "含 table:/sql 的 standalone source 只有计算列，必须自带全部物理列",
        { field: "columns", checkId: "overlay_fields" }
      );
    } else if (view.columns.length === 0) {
      api.finding("MISSING_PHYSICAL_COLUMN", "blocking", "standalone source 必须声明物理列", {
        field: "columns",
        checkId: "physical_columns"
      });
    }
  }

  // row_count（仅 standalone 上传源）
  api.note("row_count");
  if (!view.manifestMode && (view.table || str(view.root.sql))) {
    const hasRowCountColumn = view.columns.some(
      (c) => (str(c.name) ?? "").toLowerCase() === "row_count"
    );
    if (!hasRowCountColumn) {
      const rowCountMeasures = view.measures.filter(
        (m) => (str(m.name) ?? "").toLowerCase() === "row_count"
      );
      if (rowCountMeasures.length === 0) {
        api.finding(
          "ROW_COUNT_MEASURE_REQUIRED",
          "blocking",
          "standalone source 必须声明 measure row_count（expr: count(1)）",
          { field: "measures", item: "row_count", checkId: "row_count" }
        );
      } else if (rowCountMeasures.length > 1) {
        api.finding("ROW_COUNT_MEASURE_REQUIRED", "blocking", "measure row_count 重复", {
          field: "measures",
          item: "row_count",
          checkId: "row_count"
        });
      } else {
        const measure = rowCountMeasures[0];
        const expr = str(measure.expr) ?? "";
        if (!/^count\s*\(\s*1\s*\)$/iu.test(expr)) {
          api.finding(
            "ROW_COUNT_MEASURE_REQUIRED",
            "blocking",
            "measure row_count 必须使用 expr: count(1)",
            { field: "measures.row_count.expr", item: "row_count", checkId: "row_count" }
          );
        }
        if (!(str(measure.description) ?? "").startsWith("行数：")) {
          api.finding(
            "ROW_COUNT_MEASURE_REQUIRED",
            "blocking",
            "measure row_count 的 description 必须以「行数：」开头",
            { field: "measures.row_count.description", item: "row_count", checkId: "row_count" }
          );
        }
      }
    }
  }

  // physical_columns：standalone 相对材料物理列的完整性
  api.note("physical_columns");
  if (!view.manifestMode && view.table && materials.columns.length > 0) {
    const physicalNamesLower = new Set(
      view.columns.filter((c) => !str(c.expr)).map((c) => (str(c.name) ?? "").toLowerCase())
    );
    for (const materialColumn of materials.columns) {
      if (!physicalNamesLower.has(materialColumn.name.toLowerCase())) {
        api.finding(
          "MISSING_PHYSICAL_COLUMN",
          "blocking",
          `standalone source 缺少物理列：${materialColumn.name}`,
          {
            field: `columns.${materialColumn.name}`,
            item: materialColumn.name,
            checkId: "physical_columns",
            evidence_ref: materials.source
          }
        );
      }
    }
  }
  if (kind === "manifest" && materials.columns.length > 0) {
    const declared = new Set(view.columns.map((c) => (str(c.name) ?? "").toLowerCase()));
    for (const materialColumn of materials.columns) {
      if (!declared.has(materialColumn.name.toLowerCase())) {
        api.finding(
          "MISSING_PHYSICAL_COLUMN",
          "blocking",
          `Manifest 表节点缺少物理列：${materialColumn.name}`,
          {
            field: `columns.${materialColumn.name}`,
            item: materialColumn.name,
            checkId: "physical_columns",
            evidence_ref: materials.source
          }
        );
      }
    }
  }
  if (materials.columns.length === 0 && view.manifestMode && !view.columns.length) {
    api.finding("MISSING_PHYSICAL_COLUMN", "blocking", "Manifest 表节点缺少 columns", {
      field: "columns",
      checkId: "physical_columns"
    });
  }
  void ctx;
}

function buildColumnYaml(column: NormalizedColumn): Record<string, unknown> {
  const db =
    column.description && !isWeakDescription(column.name, column.description)
      ? column.description
      : `${column.name}：${column.type === "number" ? "数值" : column.type === "time" ? "时间" : column.type === "boolean" ? "布尔" : "文本"}字段（业务含义待补充）。`;
  const out: Record<string, unknown> = { name: column.name };
  if (column.type) out.type = column.type;
  if (column.pk) out.pk = true;
  if (column.nullable !== undefined) out.nullable = column.nullable;
  if (column.expr) out.expr = column.expr;
  if (column.role) out.role = column.role;
  out.descriptions = { db, ai: db };
  return out;
}

function normalizeGrain(
  raw: unknown,
  columns: NormalizedColumn[],
  explicitTargetGrain: boolean
): { grain?: string[]; warning?: string; missing?: string[] } {
  const names = columns.map((c) => c.name);
  const lowerMap = new Map(names.map((n) => [n.toLowerCase(), n]));
  const compact = (value: string) => value.replace(/[\s，,。；;：:、（）()]/gu, "").toLowerCase();
  const resolveDescriptor = (value: string): string | undefined => {
    const target = compact(value);
    if (!target) return undefined;
    const matches = columns.filter((c) => {
      const labels = [c.description ?? "", ...c.aliases].filter((label) => label.trim());
      return labels.some((label) => {
        const normalized = compact(label);
        return normalized.length > 1 && (normalized === target || target.includes(normalized));
      });
    });
    return matches.length === 1 ? matches[0].name : undefined;
  };
  const resolveName = (value: string): string | undefined =>
    lowerMap.get(value.toLowerCase()) ?? (names.includes(value) ? value : undefined) ?? resolveDescriptor(value);
  if (Array.isArray(raw)) {
    const list: string[] = [];
    const missing: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string" || !item.trim()) continue;
      const resolved = resolveName(item.trim());
      if (resolved) list.push(resolved);
      else if (columns.length > 0) missing.push(item.trim());
    }
    if (list.length === 0) {
      return { warning: "grain 为空", ...(missing.length ? { missing } : {}) };
    }
    return { grain: unique(list), ...(missing.length ? { missing } : {}) };
  }
  if (typeof raw !== "string" || !raw.trim()) {
    if (explicitTargetGrain) return { warning: "未提供 grain 字段" };
    return {};
  }
  const text = raw.trim();
  const mentioned = names.filter((name) => text.includes(name));
  if (mentioned.length > 0) return { grain: unique(mentioned) };
  const described = resolveDescriptor(text);
  if (described) return { grain: [described] };
  const pkColumns = columns.filter((c) => c.pk).map((c) => c.name);
  if (pkColumns.length > 0) return { grain: unique(pkColumns) };
  const idColumns = names.filter((name) => /(^id$|_id$)/iu.test(name));
  if (idColumns.length === 1) return { grain: idColumns };
  if (columns.length === 1) return { grain: [columns[0].name] };
  const parts = text.split(/[+、,，]/u).map((s) => s.trim()).filter(Boolean);
  if (parts.length > 0) {
    const resolvedParts = parts.map((p) => resolveName(p)).filter((v): v is string => Boolean(v));
    if (resolvedParts.length === parts.length && resolvedParts.length > 0) return { grain: unique(resolvedParts) };
  }
  return { warning: `grain「${text}」未映射到唯一物理列，已省略待确认` };
}

interface OriginalView {
  trusted: boolean;
  manifestYaml?: string;
  overlayYaml?: string;
  markdown?: string;
  latestVersionId?: string;
  raw?: Record<string, unknown>;
}

/** 仅采信执行器内部顶层 original 且 origin:"read"；materials 内的原件/可信标记一律不采信。 */
function readOriginal(input: AuthorInput): OriginalView {
  const value = input.original;
  if (!isRecord(value) || value.origin !== "read") return { trusted: false };
  const rawText = (item: unknown) => typeof item === "string" && item.trim() ? item : undefined;
  const manifestYaml = rawText(value.manifest_yaml);
  const overlayYaml = rawText(value.overlay_yaml);
  const markdown = rawText(value.markdown);
  const latestVersionId = str(value.latest_version_id);
  return {
    trusted: true,
    ...(manifestYaml ? { manifestYaml } : {}),
    ...(overlayYaml ? { overlayYaml } : {}),
    ...(markdown ? { markdown } : {}),
    ...(latestVersionId ? { latestVersionId } : {}),
    raw: value
  };
}

/** base_version 仅为不透明版本标识或内容摘要，不再解析为原文。 */
function baseVersionInfo(baseVersion: unknown): {
  provided: boolean;
  token?: string;
  error?: string;
} {
  if (baseVersion === undefined || baseVersion === null) return { provided: false };
  if (typeof baseVersion === "string") {
    const token = baseVersion.trim();
    if (!token) return { provided: true, error: "base_version 为空" };
    return { provided: true, token };
  }
  return {
    provided: true,
    error: "base_version 必须是不透明版本标识或内容摘要字符串，不得承载原文"
  };
}

function originalVersionConflict(version: { provided: boolean; token?: string }, original: OriginalView, kind?: string): boolean {
  if (!version.token || !original.trusted) return false;
  const raw = original.raw ?? {};
  const base = version.token;
  const hashIds = ["overlay_hash", "content_hash", "manifest_hash", "hash"]
    .map((key) => str(raw[key]))
    .filter((value): value is string => Boolean(value));
  const versionIds = [
    "latest_version_id",
    "version_id",
    "current_version_id",
    "expected_version_id"
  ]
    .map((key) => str(raw[key]))
    .filter((value): value is string => Boolean(value));
  const looksDigest = /^[0-9a-f]{32,128}$/iu.test(base);
  const currentText = kind === "wiki" ? original.markdown
    : kind === "manifest" ? original.manifestYaml : original.overlayYaml;
  if (currentText && sha256(currentText) === base) return false;
  const pool = looksDigest ? [...hashIds, ...versionIds] : versionIds;
  if (pool.length === 0) return false;
  return !pool.includes(base);
}

function originalDocumentText(original: OriginalView): string | undefined {
  if (!original.trusted) return undefined;
  return (
    original.markdown ??
    firstStr(original.raw ?? {}, ["yaml", "content", "text"]) ??
    undefined
  );
}

function hasTrustedOriginalForTarget(kind: TargetKind, original: OriginalView): boolean {
  if (!original.trusted) return false;
  switch (kind) {
    case "semantic":
      return Boolean(original.manifestYaml || original.overlayYaml);
    case "manifest":
      return Boolean(original.manifestYaml);
    case "wiki":
      return Boolean(original.markdown);
    case "procedure":
    case "eval":
      return Boolean(originalDocumentText(original));
    case "table_scope": {
      const raw = original.raw ?? {};
      return (
        Array.isArray(raw.enabled_tables) ||
        Array.isArray(raw.enabledTables) ||
        Array.isArray(raw.tables)
      );
    }
  }
}

function originalTableScopeTables(original: OriginalView): string[] | undefined {
  if (!original.trusted) return undefined;
  const raw = original.raw ?? {};
  const value = raw.enabled_tables ?? raw.enabledTables ?? raw.tables;
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string").map((s) => s.trim()).filter(Boolean);
}

function candidateAsText(
  candidate: unknown,
  kind: TargetKind
): { provided: boolean; text?: string; error?: string } {
  if (candidate === undefined || candidate === null) return { provided: false };
  if (typeof candidate === "string") {
    if (!candidate.trim()) return { provided: true, error: "candidate 为空" };
    return { provided: true, text: candidate };
  }
  if (isRecord(candidate) || Array.isArray(candidate)) {
    if (kind === "table_scope") return { provided: true, text: canonicalJson(candidate) };
    if (kind === "wiki") {
      const rec = asRecord(candidate);
      const body = firstStr(rec, ["markdown", "content", "body"]);
      const fm = rec.frontmatter;
      if (body && isRecord(fm)) return { provided: true, text: buildMarkdown(fm, body) };
      if (body) return { provided: true, text: body };
      return { provided: true, text: canonicalJson(candidate) };
    }
    return { provided: true, text: toYaml(candidate) };
  }
  return { provided: true, error: "candidate 类型不受支持" };
}

// ─── semantic_author / semantic_review ────────────────────────────────────────

interface SemanticAuthorOutcome {
  candidate?: string;
  view?: SemanticView;
  parseError?: string;
}

function compileSemanticPayload(
  kind: "semantic" | "manifest",
  target: NormalizedTarget,
  materials: MaterialView,
  ctx: ExecContext
): {
  payload?: string;
  changes: AuthorChange[];
  compiledMetrics: CompiledMetric[];
  missingDenominator: Array<{ name: string; message: string }>;
  unresolved: Array<{ name: string; message: string }>;
  missingName: boolean;
  grainWarning?: string;
  grainMissing: string[];
  notes: string[];
} {
  const tableName = target.table ?? "table";
  const qualifier = tableName.split(".").pop();
  const columns = materials.columns;
  const tableKey = tableName;
  const schema = target.schema;
  const compiled = compileMetrics(materials, qualifier);
  const grainResult = normalizeGrain(
    materials.rawGrain,
    columns,
    materials.rawGrain !== undefined
  );
  const notes: string[] = [];
  if (columns.length === 0) {
    notes.push("缺少物理列材料");
  }
  if (kind === "manifest") {
    const tableNode: Record<string, unknown> = {};
    if (schema && tableName) tableNode.table = `${schema}.${tableName}`;
    if (columns.length > 0) tableNode.columns = columns.map(buildColumnYaml);
    const tableDescSource = str(materials.raw?.description) ?? str(materials.raw?.definition);
    const tableGrainText = typeof materials.rawGrain === "string" ? materials.rawGrain : grainResult.grain?.join("、");
    const tableDesc =
      tableDescSource && !isWeakDescription(tableName, tableDescSource)
        ? tableDescSource
        : `${tableName} 表：${tableGrainText ? `粒度为${tableGrainText}，` : ""}按业务口径字段汇总分析。`;
    tableNode.descriptions = { db: tableDesc, ai: tableDesc };
    if (Array.isArray(materials.raw?.joins)) {
      const validJoins = materials.raw.joins.filter(
        (join) =>
          isRecord(join) &&
          typeof join.relationship === "string" &&
          ALLOWED_RELATIONSHIPS.has(join.relationship) &&
          typeof join.to === "string" &&
          join.to.trim() &&
          typeof join.on === "string" &&
          join.on.trim()
      );
      if (validJoins.length > 0) tableNode.joins = validJoins;
    }
    const payload = toYaml(tableNode);
    const changes: AuthorChange[] = [];
    if (tableNode.table) {
      changes.push({ item: "table", action: "add", after: tableNode.table, reason: "按目标物理表定位" });
    }
    for (const column of columns) {
      changes.push({
        item: `columns.${column.name}`,
        action: "add",
        after: column.type,
        reason: "按材料补齐物理列与中文释义"
      });
    }
    changes.push({ item: "descriptions", action: "add", reason: "补齐中文表释义与 AI 摘要" });
    return {
      payload,
      changes,
      compiledMetrics: compiled.metrics,
      missingDenominator: compiled.missingDenominator,
      unresolved: compiled.unresolved,
      missingName: compiled.missingName,
      ...(grainResult.warning ? { grainWarning: grainResult.warning } : {}),
      grainMissing: grainResult.missing ?? [],
      notes
    };
  }
  // semantic：standalone source（name/table/columns/grain/measures）
  const overlay: Record<string, unknown> = {};
  overlay.name = tableName;
  if (columns.length > 0) {
    overlay.table = schema ? `${schema}.${tableName}` : tableName;
    overlay.columns = columns.map(buildColumnYaml);
  }
  if (grainResult.grain && grainResult.grain.length > 0) overlay.grain = grainResult.grain;
  const measures: Record<string, unknown>[] = [];
  const hasRowCountColumn = columns.some((c) => c.name.toLowerCase() === "row_count");
  for (const metric of compiled.metrics) {
    measures.push({ name: metric.name, expr: metric.expr, description: metric.description });
  }
  if (!hasRowCountColumn) {
    measures.push({
      name: "row_count",
      expr: "count(1)",
      description: "行数：表记录数（count(1)），不是业务对象去重数；分区表必须带分区过滤。"
    });
  }
  if (measures.length > 0) overlay.measures = measures;
  if (Array.isArray(materials.raw?.joins)) {
    const validJoins = materials.raw.joins.filter(
      (join) =>
        isRecord(join) &&
        typeof join.relationship === "string" &&
        ALLOWED_RELATIONSHIPS.has(join.relationship) &&
        typeof join.to === "string" &&
        join.to.trim() &&
        typeof join.on === "string" &&
        join.on.trim()
    );
    if (validJoins.length > 0 && kind === "semantic") overlay.joins = validJoins;
  }
  const payload = toYaml(overlay);
  const changes: AuthorChange[] = [
    { item: "name", action: "add", after: overlay.name, reason: "source 名与目标表一致" }
  ];
  if (overlay.table) {
    changes.push({ item: "table", action: "add", after: overlay.table, reason: "standalone 声明物理表" });
  }
  for (const column of columns) {
    changes.push({
      item: `columns.${column.name}`,
      action: "add",
      after: column.type,
      reason: "按材料补齐物理列与中文释义"
    });
  }
  if (overlay.grain) {
    changes.push({ item: "grain", action: "add", after: overlay.grain, reason: "保留业务粒度" });
  }
  for (const metric of compiled.metrics) {
    changes.push({
      item: `measures.${metric.name}`,
      action: "add",
      field: "expr",
      after: metric.expr,
      reason: "按用户提供的指标口径生成 measure"
    });
  }
  if (!hasRowCountColumn) {
    changes.push({
      item: "measures.row_count",
      action: "add",
      field: "expr",
      after: "count(1)",
      reason: "默认行数度量（REQ-0232）"
    });
  }
  return {
    payload,
    changes,
    compiledMetrics: compiled.metrics,
    missingDenominator: compiled.missingDenominator,
    unresolved: compiled.unresolved,
    missingName: compiled.missingName,
    ...(grainResult.warning ? { grainWarning: grainResult.warning } : {}),
    grainMissing: grainResult.missing ?? [],
    notes
  };
}

function mergeSemanticWithBase(
  kind: "semantic" | "manifest",
  target: NormalizedTarget,
  materials: MaterialView,
  ctx: ExecContext,
  generatedText: string,
  baseText: string
): { text?: string; changes?: AuthorChange[]; error?: string } {
  const baseParsed = safeParseYaml(baseText);
  if (!baseParsed.ok) return { error: baseParsed.message };
  const baseViewResult = extractSemanticView(baseParsed.value, kind, target.table);
  if (!baseViewResult.ok) return { error: baseViewResult.message };
  const baseView = baseViewResult.view;
  const generatedParsed = safeParseYaml(generatedText);
  if (!generatedParsed.ok) return { error: generatedParsed.message };
  const genViewResult = extractSemanticView(generatedParsed.value, kind, target.table);
  if (!genViewResult.ok) return { error: genViewResult.message };
  const genView = genViewResult.view;
  const canRead = ctx.canRead;
  const changes: AuthorChange[] = [];
  const merged: Record<string, unknown> = { ...baseView.node };

  // 列：保留原有列顺序与未选列；仅按材料更新/追加列描述。
  const baseColumns = recordList(baseView.node.columns).map((c) => ({ ...c }));
  const genColumnsByName = new Map<string, Record<string, unknown>>();
  for (const column of genView.columns) {
    const name = str(column.name);
    if (name) genColumnsByName.set(name.toLowerCase(), column);
  }
  const mergedColumns: Record<string, unknown>[] = [];
  const seenCols = new Set<string>();
  {
  for (const column of baseColumns) {
    const name = str(column.name);
    if (!name) {
      mergedColumns.push(column);
      continue;
    }
    seenCols.add(name.toLowerCase());
    const incoming = genColumnsByName.get(name.toLowerCase());
    if (incoming) {
      const baseDescriptions = asRecord(column.descriptions);
      const beforeDesc = baseDescriptions.db;
      const incomingDesc = asRecord(incoming.descriptions);
      const afterDesc = incomingDesc.db;
      const incomingMeaningful =
        typeof afterDesc === "string" && !isWeakDescription(name, afterDesc);
      const baseMeaningful =
        typeof beforeDesc === "string" && !isWeakDescription(name, beforeDesc);
      const keepConfirmed = baseMeaningful && !incomingMeaningful;
      const nextDescriptions: Record<string, unknown> = { ...incomingDesc };
      if (
        str(nextDescriptions.ai) === str(nextDescriptions.db) &&
        str(baseDescriptions.ai) &&
        str(baseDescriptions.ai) !== str(nextDescriptions.ai)
      ) {
        nextDescriptions.ai = baseDescriptions.ai;
      }
      if (!deepEqual(column.descriptions, nextDescriptions) && !keepConfirmed) {
        const updated: Record<string, unknown> = { ...column, descriptions: nextDescriptions };
        if (incoming.type && incoming.type !== column.type) updated.type = incoming.type;
        mergedColumns.push(updated);
        changes.push({
          item: `columns.${name}`,
          action: "update",
          field: "descriptions",
          ...(canRead ? { before: beforeDesc } : {}),
          after: afterDesc,
          reason: "仅更新材料给出的列说明，保留原类型与键"
        });
      } else {
        mergedColumns.push(column);
        changes.push({
          item: `columns.${name}`,
          action: "keep",
          reason: keepConfirmed ? "保留原件已确认列释义" : "未选列保持不变"
        });
      }
    } else {
      mergedColumns.push(column);
      changes.push({ item: `columns.${name}`, action: "keep", reason: "原件未选列保持不变" });
    }
  }
  for (const column of genView.columns) {
    const name = str(column.name);
    if (name && !seenCols.has(name.toLowerCase())) {
      mergedColumns.push(column);
      changes.push({
        item: `columns.${name}`,
        action: "add",
        after: asRecord(column.descriptions).db,
        reason: "增量新增列"
      });
    }
  }
  if (mergedColumns.length > 0) merged.columns = mergedColumns;
  }

  if (kind === "semantic") {
    const baseGrain = Array.isArray(baseView.node.grain) ? (baseView.node.grain as string[]) : undefined;
    if (!baseGrain && Array.isArray(genView.node.grain)) {
      merged.grain = genView.node.grain;
      changes.push({ item: "grain", action: "add", after: genView.node.grain, reason: "补齐粒度" });
    } else if (baseGrain && Array.isArray(genView.node.grain) && !deepEqual(baseGrain, genView.node.grain)) {
      // 只有材料显式给出 grain 列时才更新，否则保留原件。
      if (Array.isArray(materials.rawGrain)) {
        merged.grain = genView.node.grain;
        changes.push({
          item: "grain",
          action: "update",
          ...(canRead ? { before: baseGrain } : {}),
          after: genView.node.grain,
          reason: "按材料更新粒度"
        });
      } else {
        changes.push({ item: "grain", action: "keep", reason: "保留原件粒度" });
      }
    } else if (baseGrain) {
      changes.push({ item: "grain", action: "keep", reason: "保留原件粒度" });
    }
    const baseMeasures = recordList(baseView.node.measures).map((m) => ({ ...m }));
    const genMeasures = recordList(genView.node.measures);
    const genMeasureByName = new Map<string, Record<string, unknown>>();
    for (const measure of genMeasures) {
      const name = str(measure.name);
      if (name) genMeasureByName.set(name, measure);
    }
    const mergedMeasures: Record<string, unknown>[] = [];
    const seenMeasures = new Set<string>();
    for (const measure of baseMeasures) {
      const name = str(measure.name);
      if (!name) {
        mergedMeasures.push(measure);
        continue;
      }
      if (name === "row_count") {
        mergedMeasures.push(measure);
        seenMeasures.add(name);
        changes.push({ item: "measures.row_count", action: "keep", reason: "保留原件行数度量" });
        continue;
      }
      seenMeasures.add(name);
      const incoming = genMeasureByName.get(name);
      if (incoming) {
        let candidateMeasure = incoming;
        const incomingDescription = str(incoming.description);
        const baseDescription = str(measure.description);
        if (
          baseDescription &&
          !isWeakDescription(name, baseDescription) &&
          (!incomingDescription ||
            incomingDescription === "由材料口径生成" ||
            isWeakDescription(name, incomingDescription))
        ) {
          candidateMeasure = { ...incoming, description: baseDescription };
        }
        const changed = !deepEqual(measure, candidateMeasure);
        if (changed) {
          mergedMeasures.push(candidateMeasure);
          changes.push({
            item: `measures.${name}`,
            action: "update",
            field: "expr",
            ...(canRead ? { before: measure.expr } : {}),
            after: candidateMeasure.expr,
            reason: "按材料更新指标定义"
          });
        } else {
          mergedMeasures.push(measure);
          changes.push({ item: `measures.${name}`, action: "keep", reason: "定义一致，保持不变" });
        }
      } else {
        mergedMeasures.push(measure);
        changes.push({ item: `measures.${name}`, action: "keep", reason: "原件已有度量保持不变" });
      }
    }
    for (const measure of genMeasures) {
      const name = str(measure.name);
      if (!name) continue;
      if (!seenMeasures.has(name)) {
        mergedMeasures.push(measure);
        seenMeasures.add(name);
        changes.push({
          item: `measures.${name}`,
          action: "add",
          field: "expr",
          after: measure.expr,
          reason: name === "row_count" ? "补齐默认行数度量" : "增量新增指标"
        });
      }
    }
    if (mergedMeasures.length > 0) merged.measures = mergedMeasures;
    if (baseView.node.segments !== undefined && merged.segments === undefined) {
      merged.segments = baseView.node.segments;
    }
    if (baseView.node.name && merged.name === undefined) merged.name = baseView.node.name;
    if (baseView.node.table && merged.table === undefined) merged.table = baseView.node.table;
  } else {
    if (genView.node.descriptions) {
      if (!deepEqual(baseView.node.descriptions, genView.node.descriptions)) {
        merged.descriptions = genView.node.descriptions;
        changes.push({
          item: "descriptions",
          action: "update",
          field: "descriptions.db",
          ...(canRead ? { before: asRecord(baseView.node.descriptions).db } : {}),
          after: asRecord(genView.node.descriptions).db,
          reason: "按材料更新表释义"
        });
      } else {
        changes.push({ item: "descriptions", action: "keep", reason: "表释义一致" });
      }
    }
    if (genView.node.table && merged.table === undefined) merged.table = genView.node.table;
    if (genView.node.joins) merged.joins = genView.node.joins;
  }
  return { text: toYaml(merged), changes };
}

interface SemanticOriginalBase {
  hasManifest: boolean;
  hasOverlay: boolean;
  text?: string;
  reviewText?: string;
  error?: string;
}

/**
 * 把可信原件（manifest 表节点 + per-table overlay）组合为语义基准：
 * manifest 提供物理列/joins/表释义，overlay 提供 grain/measures/segments/派生列。
 */
function buildSemanticOriginalBase(
  kind: "semantic" | "manifest",
  target: NormalizedTarget,
  original: OriginalView
): SemanticOriginalBase {
  if (!original.trusted) return { hasManifest: false, hasOverlay: false };
  const hasManifest = Boolean(original.manifestYaml);
  const hasOverlay = Boolean(original.overlayYaml);
  if (kind === "manifest") {
    if (!original.manifestYaml) return { hasManifest, hasOverlay };
    const parsed = safeParseYaml(original.manifestYaml);
    if (!parsed.ok) return { hasManifest, hasOverlay, error: parsed.message };
    const extracted = extractSemanticView(parsed.value, "manifest", target.table);
    if (!extracted.ok) return { hasManifest, hasOverlay, error: extracted.message };
    return {
      hasManifest,
      hasOverlay,
      text: original.manifestYaml,
      reviewText: original.manifestYaml
    };
  }
  let manifestNode: Record<string, unknown> | undefined;
  let manifestColumns: Record<string, unknown>[] = [];
  if (original.manifestYaml) {
    const parsed = safeParseYaml(original.manifestYaml);
    if (!parsed.ok) return { hasManifest, hasOverlay, error: parsed.message };
    const extracted = extractSemanticView(parsed.value, "manifest", target.table);
    if (!extracted.ok) return { hasManifest, hasOverlay, error: extracted.message };
    manifestNode = extracted.view.node;
    manifestColumns = extracted.view.columns.map((column) => ({ ...column }));
  }
  let overlayNode: Record<string, unknown> | undefined;
  if (original.overlayYaml) {
    const parsed = safeParseYaml(original.overlayYaml);
    if (!parsed.ok) return { hasManifest, hasOverlay, error: parsed.message };
    const extracted = extractSemanticView(parsed.value, "semantic", target.table);
    if (!extracted.ok) return { hasManifest, hasOverlay, error: extracted.message };
    overlayNode = extracted.view.node;
  }
  if (!manifestNode && !overlayNode) return { hasManifest: false, hasOverlay: false };
  const combined: Record<string, unknown> = {};
  if (manifestNode) Object.assign(combined, manifestNode);
  if (overlayNode) Object.assign(combined, overlayNode);
  const combinedColumns: Record<string, unknown>[] = [];
  const byName = new Map<string, { column: Record<string, unknown>; index: number }>();
  for (const column of manifestColumns) {
    const name = str(column.name);
    if (!name) {
      combinedColumns.push(column);
      continue;
    }
    byName.set(name.toLowerCase(), { column, index: combinedColumns.length });
    combinedColumns.push(column);
  }
  if (overlayNode) {
    const overlayColumns = recordList(overlayNode.columns);
    for (const column of overlayColumns) {
      const name = str(column.name);
      if (!name) {
        combinedColumns.push({ ...column });
        continue;
      }
      const existing = byName.get(name.toLowerCase());
      if (!existing) {
        const copy = { ...column };
        byName.set(name.toLowerCase(), { column: copy, index: combinedColumns.length });
        combinedColumns.push(copy);
        continue;
      }
      const mergedColumn: Record<string, unknown> = { ...existing.column, ...column };
      if (column.descriptions === undefined && existing.column.descriptions !== undefined) {
        mergedColumn.descriptions = existing.column.descriptions;
      }
      if (column.type === undefined && existing.column.type !== undefined) {
        mergedColumn.type = existing.column.type;
      }
      combinedColumns[existing.index] = mergedColumn;
      byName.set(name.toLowerCase(), { column: mergedColumn, index: existing.index });
    }
  }
  if (combinedColumns.length > 0) combined.columns = combinedColumns;
  const combinedText = toYaml(combined);
  const reviewText =
    original.overlayYaml && !original.manifestYaml ? original.overlayYaml : combinedText;
  return {
    hasManifest,
    hasOverlay,
    text: combinedText,
    reviewText
  };
}

function normalizedColumnsFromView(view: SemanticView): NormalizedColumn[] {
  const out: NormalizedColumn[] = [];
  for (const column of view.columns) {
    const rec: Record<string, unknown> = { ...column };
    if (!str(rec.description)) {
      const descriptions = asRecord(column.descriptions);
      const description = str(descriptions.db) ?? str(descriptions.ai);
      if (description) rec.description = description;
    }
    const normalized = normalizeColumn(rec);
    if (normalized) out.push(normalized);
  }
  return out;
}

function mergeNormalizedColumns(
  originalColumns: NormalizedColumn[],
  materialColumns: NormalizedColumn[]
): NormalizedColumn[] {
  const merged = originalColumns.map((column) => ({ ...column }));
  const indexByName = new Map(merged.map((column, index) => [column.name.toLowerCase(), index]));
  for (const column of materialColumns) {
    const existingIndex = indexByName.get(column.name.toLowerCase());
    if (existingIndex === undefined) {
      indexByName.set(column.name.toLowerCase(), merged.length);
      merged.push({ ...column });
      continue;
    }
    const existing = merged[existingIndex];
    merged[existingIndex] = {
      ...existing,
      ...column,
      type: column.type ?? existing.type,
      rawType: column.rawType ?? existing.rawType,
      unit: column.unit ?? existing.unit,
      description: column.description ?? existing.description,
      aliases: column.aliases.length > 0 ? column.aliases : existing.aliases
    };
  }
  return merged;
}

/** 历史恢复只读差异：current 为当前内容，target 为目标历史候选，绝不改写候选。 */
function diffSemanticRestore(
  currentText: string,
  targetText: string,
  kind: "semantic" | "manifest",
  target: NormalizedTarget,
  ctx: ExecContext
): AuthorChange[] {
  const currentParsed = safeParseYaml(currentText);
  const targetParsed = safeParseYaml(targetText);
  if (!currentParsed.ok || !targetParsed.ok) return [];
  const currentResult = extractSemanticView(currentParsed.value, kind, target.table);
  const targetResult = extractSemanticView(targetParsed.value, kind, target.table);
  if (!currentResult.ok || !targetResult.ok) return [];
  const current = currentResult.view;
  const next = targetResult.view;
  const canRead = ctx.canRead;
  const changes: AuthorChange[] = [];

  const currentColumns = new Map<string, Record<string, unknown>>();
  for (const column of current.columns) {
    const name = str(column.name);
    if (name) currentColumns.set(name.toLowerCase(), column);
  }
  const targetColumns = new Map<string, Record<string, unknown>>();
  for (const column of next.columns) {
    const name = str(column.name);
    if (!name) continue;
    targetColumns.set(name.toLowerCase(), column);
    const before = currentColumns.get(name.toLowerCase());
    if (!before) {
      changes.push({ item: `columns.${name}`, action: "add", after: column, reason: "恢复历史版本新增列" });
    } else if (!deepEqual(before, column)) {
      changes.push({
        item: `columns.${name}`,
        action: "update",
        field: "columns",
        ...(canRead ? { before } : {}),
        after: column,
        reason: "恢复历史版本列定义"
      });
    }
  }
  for (const [lower, column] of currentColumns) {
    if (!targetColumns.has(lower)) {
      changes.push({
        item: `columns.${str(column.name) ?? lower}`,
        action: "remove",
        ...(canRead ? { before: column } : {}),
        reason: "恢复历史版本移除当前新增列"
      });
    }
  }
  if (!deepEqual(current.grain, next.grain)) {
    changes.push({
      item: "grain",
      action: next.grain === undefined ? "remove" : current.grain === undefined ? "add" : "update",
      ...(canRead && current.grain !== undefined ? { before: current.grain } : {}),
      ...(next.grain !== undefined ? { after: next.grain } : {}),
      reason: "恢复历史版本粒度"
    });
  }
  if (kind === "semantic") {
    const currentMeasures = new Map<string, Record<string, unknown>>();
    for (const measure of current.measures) {
      const name = str(measure.name);
      if (name) currentMeasures.set(name, measure);
    }
    const targetMeasures = new Map<string, Record<string, unknown>>();
    for (const measure of next.measures) {
      const name = str(measure.name);
      if (!name) continue;
      targetMeasures.set(name, measure);
      const before = currentMeasures.get(name);
      if (!before) {
        changes.push({ item: `measures.${name}`, action: "add", field: "expr", after: measure.expr, reason: "恢复历史版本指标" });
      } else if (!deepEqual(before, measure)) {
        changes.push({
          item: `measures.${name}`,
          action: "update",
          field: "expr",
          ...(canRead ? { before: before.expr } : {}),
          after: measure.expr,
          reason: "恢复历史版本指标定义"
        });
      }
    }
    for (const [name, measure] of currentMeasures) {
      if (!targetMeasures.has(name)) {
        changes.push({
          item: `measures.${name}`,
          action: "remove",
          ...(canRead ? { before: measure.expr } : {}),
          reason: "恢复历史版本移除当前指标"
        });
      }
    }
  }
  if (!deepEqual(current.root.descriptions, next.root.descriptions) || !deepEqual(current.node.descriptions, next.node.descriptions)) {
    const beforeDesc = asRecord(current.node.descriptions).db;
    const afterDesc = asRecord(next.node.descriptions).db;
    changes.push({
      item: "descriptions",
      action: "update",
      field: "descriptions.db",
      ...(canRead ? { before: beforeDesc } : {}),
      after: afterDesc,
      reason: "恢复历史版本表释义"
    });
  }
  return changes;
}

function handleSemanticTarget(
  ctx: ExecContext,
  input: AuthorInput,
  target: NormalizedTarget,
  materials: MaterialView
): void {
  const kind = target.kind === "manifest" ? "manifest" : "semantic";
  const cand = candidateAsText(input.candidate, kind);
  const originalBase = buildSemanticOriginalBase(kind, target, ctx.original);
  let originalView: SemanticView | undefined;
  // 可信原件中的 manifest 结构与已确认列定义进入材料视图：零搬运时也能定位列与做物理列核对。
  if (originalBase.text) {
    const parsedBase = safeParseYaml(originalBase.text);
    if (parsedBase.ok) {
      const baseViewResult = extractSemanticView(parsedBase.value, kind, target.table);
      if (baseViewResult.ok) {
        originalView = baseViewResult.view;
        const baseColumns = normalizedColumnsFromView(baseViewResult.view);
        materials = {
          ...materials,
          columns: mergeNormalizedColumns(baseColumns, materials.columns),
          rawGrain: materials.rawGrain ?? baseViewResult.view.grain,
          hasStructuredDefinition:
            materials.hasStructuredDefinition || baseViewResult.view.measures.length > 0
        };
      }
    }
  }

  runStep(ctx, "semantic_author", (api) => {
    // yaml_safety
    api.note("yaml_safety");
    api.note("structure_input");
    api.note("original_preservation");
    let candidateText: string | undefined;
    let parseError: string | undefined;
    if (originalBase.error) {
      api.finding("ORIGINAL_UNVERIFIED", "blocking", `原件无法核实：${originalBase.error}`, {
        field: "original",
        checkId: "original_preservation"
      });
      ctx.originalUnverified = true;
    }

    if (cand.provided) {
      if (cand.error || cand.text === undefined) {
        api.finding("INVALID_YAML", "blocking", cand.error ?? "candidate 为空", {
          field: "candidate",
          checkId: "yaml_safety"
        });
      } else {
        candidateText = cand.text;
        const parsed = safeParseYaml(candidateText);
        if (!parsed.ok) {
          parseError = parsed.message;
          api.finding("INVALID_YAML", "blocking", `候选 YAML 解析失败：${parsed.message}`, {
            field: "candidate",
            checkId: "yaml_safety"
          });
        } else {
          const extracted = extractSemanticView(parsed.value, kind, target.table);
          if (!extracted.ok) {
            api.finding(extracted.code, "blocking", extracted.message, {
              field: extracted.field,
              checkId: "structure_input"
            });
          } else {
            emitSemanticStructuralChecks(api, extracted.view, { kind, target, materials, ctx });
            // 指标表达式检查（既有候选校验分支）
            api.note("metric_expression");
            const knownColumns = new Set<string>();
            for (const c of extracted.view.columns) {
              const name = str(c.name);
              if (name) knownColumns.add(name.toLowerCase());
            }
            for (const c of materials.columns) knownColumns.add(c.name.toLowerCase());
            for (const measure of extracted.view.measures) {
              const name = str(measure.name);
              if (!name) {
                api.finding("MISSING_FIELD", "blocking", "measure 缺少 name", {
                  field: "measures",
                  checkId: "metric_expression"
                });
                continue;
              }
              const expr = str(measure.expr);
              if (!expr) {
                api.finding("MISSING_FIELD", "blocking", `measure ${name} 缺少 expr`, {
                  field: `measures.${name}.expr`,
                  item: name,
                  checkId: "metric_expression"
                });
                continue;
              }
              if (knownColumns.size > 0) {
                const qualified = expr.match(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)\b/gu) ?? [];
                for (const ref of qualified) {
                  const col = ref.split(".").pop()!.toLowerCase();
                  if (!knownColumns.has(col)) {
                    api.finding("MISSING_FIELD", "blocking", `measure ${name} 引用了未知字段：${ref}`, {
                      field: `measures.${name}.expr`,
                      item: name,
                      checkId: "metric_expression"
                    });
                  }
                }
              }
            }
          }
        }
        // 历史恢复：只做范围与差异校验，绝不改写历史候选字节。
        const restoreCurrentText =
          kind === "manifest"
            ? originalBase.text
            : ctx.original.overlayYaml ?? originalBase.text;
        if (ctx.restore && candidateText && restoreCurrentText) {
          ctx.changes.push(
            ...diffSemanticRestore(restoreCurrentText, candidateText, kind, target, ctx)
          );
        }
      }
    } else if (ctx.restore) {
      // 恢复缺目标历史快照：待核，不生成、不回填模板。
      candidateText = undefined;
      if (!hasFinding(ctx, "ORIGINAL_UNVERIFIED")) {
        api.finding("ORIGINAL_UNVERIFIED", "blocking", "历史恢复缺少目标历史快照，待核", {
          field: "candidate",
          checkId: "original_preservation"
        });
      }
      ctx.originalUnverified = true;
    } else if (input.intent === "review") {
      // 零搬运只审：可读原件由服务端提供，直接复核，不自行生成覆盖候选。
      candidateText = originalBase.reviewText;
    } else {
      // 生成分支
      if (materials.columns.length === 0) {
        api.finding("MISSING_FIELD", "blocking", "缺少物理列材料，无法生成语义候选", {
          field: "materials.columns",
          checkId: "structure_input",
          gap: "columns"
        });
      }
      const compiled = compileSemanticPayload(kind, target, materials, ctx);
      api.note("column_type");
      api.note("grain");
      api.note("metric_expression");
      api.note("denominator");
      api.note("overlay_table");
      api.note("row_count");
      api.note("join_relationship");
      for (const unresolved of compiled.unresolved) {
        api.finding("MISSING_FIELD", "blocking", unresolved.message, {
          item: unresolved.name,
          field: `metrics.${unresolved.name}`,
          checkId: "metric_expression",
          gap: `metric:${unresolved.name}`
        });
      }
      if (compiled.missingName) {
        api.finding("MISSING_FIELD", "blocking", "指标缺少 name", {
          field: "materials.metrics",
          checkId: "metric_expression",
          gap: "metric_name"
        });
      }
      for (const missing of compiled.missingDenominator) {
        api.finding("MISSING_DENOMINATOR_DEFINITION", "blocking", missing.message, {
          item: missing.name,
          field: `metrics.${missing.name}.denominator`,
          checkId: "denominator",
          gap: "denominator"
        });
      }
      for (const grain of compiled.grainMissing) {
        api.finding("GRAIN_COLUMN_ABSENT", "blocking", `grain 列不存在：${grain}`, {
          item: grain,
          field: "grain",
          checkId: "grain"
        });
      }
      for (const column of materials.columns) {
        if (column.rawType && !column.type) {
          api.finding("UNCONFIRMED", "warning", `列 ${column.name} 的物理类型无法映射为语义类型，已省略`, {
            item: column.name,
            field: `columns.${column.name}.type`,
            checkId: "column_type"
          });
        }
      }
      if (compiled.grainWarning) {
        api.finding("UNCONFIRMED", "warning", compiled.grainWarning, {
          field: "grain",
          checkId: "grain"
        });
      }
      if (Array.isArray(materials.raw?.joins)) {
        materials.raw!.joins.forEach((join, index) => {
          if (
            !isRecord(join) ||
            typeof join.relationship !== "string" ||
            !ALLOWED_RELATIONSHIPS.has(join.relationship) ||
            typeof join.to !== "string" ||
            !join.to.trim() ||
            typeof join.on !== "string" ||
            !join.on.trim()
          ) {
            api.finding(
              "INVALID_JOIN_RELATIONSHIP",
              "blocking",
              `joins[${index}] 关联关系非法（必须为 many_to_one|one_to_many|one_to_one 且含 to/on）`,
              { field: `joins[${index}]`, checkId: "join_relationship" }
            );
          }
        });
      }
      if (compiled.payload) {
        // 增量维护：有可信原件（manifest 结构 + overlay 定义）时对原件做最小差异
        if (originalBase.text) {
          const merged = mergeSemanticWithBase(kind, target, materials, ctx, compiled.payload, originalBase.text);
          if (merged.error) {
            api.finding("ORIGINAL_UNVERIFIED", "blocking", `原件无法核实：${merged.error}`, {
              field: "original",
              checkId: "original_preservation"
            });
            ctx.originalUnverified = true;
            candidateText = compiled.payload;
            ctx.changes.push(...compiled.changes);
          } else if (merged.text) {
            candidateText = merged.text;
            ctx.changes.push(...(merged.changes ?? []));
          }
        } else {
          candidateText = compiled.payload;
          ctx.changes.push(...compiled.changes);
        }
      } else {
        candidateText = undefined;
      }
    }
    ctx.extra.semanticCandidate = candidateText;
    if (parseError) ctx.extra.semanticParseError = parseError;
  });

  // semantic_review：独立复核（不重写候选）
  runStep(ctx, "semantic_review", (api) => {
    api.note("yaml_structure");
    api.note("no_rewrite");
    const candidateText =
      typeof ctx.extra.semanticCandidate === "string"
        ? ctx.extra.semanticCandidate
        : cand.text;
    ctx.verification = {
      structure: candidateText === undefined ? "unverified" : "failed",
      completeness: "unverified", business_logic: "unverified", evidence: "missing"
    };
    if (candidateText === undefined) {
      // 无候选（如材料不足导致无法生成）：记录结构检查不适用。
      for (const checkId of [
        "duplicate_column",
        "column_type",
        "grain_columns",
        "join_relationship",
        "overlay_fields",
        "row_count",
        "physical_columns",
        "weak_description",
        "repeated_description",
        "field_rules",
        "body_rules",
        "unit_mismatch",
        "denominator_definition",
        "independence",
        "zero_denominator_note",
        "original_unverified"
      ]) {
        api.note(checkId);
      }
      return;
    }
    const parsed = safeParseYaml(candidateText);
    if (!parsed.ok) {
      api.finding("INVALID_YAML", "blocking", `候选 YAML 解析失败：${parsed.message}`, {
        field: "candidate",
        checkId: "yaml_structure"
      });
      for (const checkId of [
        "duplicate_column",
        "column_type",
        "grain_columns",
        "join_relationship",
        "overlay_fields",
        "row_count",
        "physical_columns",
        "weak_description",
        "repeated_description",
        "field_rules",
        "body_rules",
        "unit_mismatch",
        "denominator_definition",
        "independence",
        "zero_denominator_note",
        "original_unverified"
      ]) {
        api.note(checkId);
      }
      return;
    }
    const extracted = extractSemanticView(parsed.value, kind, target.table);
    if (!extracted.ok) {
      api.finding(extracted.code, "blocking", extracted.message, {
        field: extracted.field,
        checkId: "yaml_structure"
      });
      for (const checkId of [
        "duplicate_column",
        "column_type",
        "grain_columns",
        "join_relationship",
        "overlay_fields",
        "row_count",
        "physical_columns",
        "weak_description",
        "repeated_description",
        "field_rules",
        "body_rules",
        "unit_mismatch",
        "denominator_definition",
        "independence",
        "zero_denominator_note",
        "original_unverified"
      ]) {
        api.note(checkId);
      }
      return;
    }
    const view = extracted.view;
    // 结构 lint 复核（与作者校验分支同码去重）
    emitSemanticStructuralChecks(api, view, { kind, target, materials, ctx });

    // weak_description / repeated_description
    api.note("weak_description");
    api.note("repeated_description");
    const descriptionLayers: Array<{ label: string; path: string; descriptions: Record<string, unknown> }> = [];
    if (view.manifestMode) {
      descriptionLayers.push({
        label: view.tableKey ?? target.table ?? "table",
        path: view.tableKey ? `tables.${view.tableKey}` : "node",
        descriptions: asRecord(view.node.descriptions)
      });
    } else if (Object.prototype.hasOwnProperty.call(view.node, "descriptions")) {
      descriptionLayers.push({
        label: view.name ?? target.table ?? "source",
        path: "descriptions",
        descriptions: asRecord(view.node.descriptions)
      });
    }
    for (const column of view.columns) {
      const name = str(column.name);
      if (!name) continue;
      descriptionLayers.push({
        label: name,
        path: `columns.${name}.descriptions`,
        descriptions: asRecord(column.descriptions)
      });
    }
    for (const layer of descriptionLayers) {
      for (const channel of ["db", "ai"]) {
        if (channel === "db" || channel in layer.descriptions) {
          if (isWeakDescription(layer.label, layer.descriptions[channel])) {
            api.finding(
              "WEAK_DESCRIPTION",
              "warning",
              `${layer.path}.${channel} 缺失、照抄字段名或为占位文本`,
              { field: `${layer.path}.${channel}`, item: layer.label, checkId: "weak_description" }
            );
          }
        }
      }
    }
    const repeatedGroups = new Map<string, Array<{ path: string; label: string }>>();
    for (const layer of descriptionLayers) {
      if (!layer.path.startsWith("columns.")) continue;
      for (const channel of ["db", "ai"]) {
        if (channel === "db" || channel in layer.descriptions) {
          const value = layer.descriptions[channel];
          if (typeof value !== "string" || !value.trim()) continue;
          let body = value.trim();
          if (layer.path.startsWith("columns.") && body.startsWith(layer.label)) {
            body = body.slice(layer.label.length).replace(/^[\s：:，。]+/u, "");
          }
          const key = `${channel}::${body}`;
          const list = repeatedGroups.get(key) ?? [];
          list.push({ path: `${layer.path}.${channel}`, label: layer.label });
          repeatedGroups.set(key, list);
        }
      }
    }
    for (const [key, places] of repeatedGroups) {
      if (places.length >= 3) {
        const channel = key.split("::")[0];
        for (const place of places) {
          api.finding(
            "REPEATED_DESCRIPTION",
            "warning",
            `同层至少 3 列在 ${channel} 渠道说明相同，需人工确认是否合理复用`,
            { field: place.path, item: place.label, checkId: "repeated_description" }
          );
        }
      }
    }

    // field_rules / independence
    api.note("field_rules");
    api.note("body_rules");
    api.note("independence");
    const fieldRules = readRuleObject(materials.rules);
    if (fieldRules.length === 0) {
      if (!materials.hasStructuredDefinition && view.measures.length === 0 && view.columns.length > 0 &&
          !(kind === "manifest" && materials.columns.length > 0)) {
        api.finding(
          "NO_RULES",
          "warning",
          "未提供独立业务口径或字段规则，只能作为待核草稿",
          { field: "materials", checkId: "independence" }
        );
      }
    }
    const grade = (materials.grade ?? "").toUpperCase();
    const sourceText = materials.source ?? "";
    if (grade === "C" || grade === "D" || /(样本|推测|推断)/u.test(sourceText) && !/A|B/u.test(grade)) {
      api.finding("UNCONFIRMED", "warning", "依据等级为样本推断或未知，保留待确认", {
        field: "materials.source",
        checkId: "independence"
      });
    }
    const columnsByName = new Map<string, Record<string, unknown>>();
    for (const column of view.columns) {
      const name = str(column.name);
      if (name) columnsByName.set(name, column);
    }
    for (const rule of fieldRules) {
      if (rule.grade && !["A", "B", "C", "D"].includes(rule.grade)) {
        api.finding("MISSING_FIELD", "blocking", `字段规则 grade 必须是 A|B|C|D：${rule.field}`, {
          field: `rules.${rule.field}.grade`,
          checkId: "field_rules"
        });
        continue;
      }
      if (rule.grade === "C" || rule.grade === "D") {
        api.finding("UNCONFIRMED", "warning", `字段 ${rule.field} 依据等级为 ${rule.grade}，需人工确认`, {
          field: `rules.${rule.field}`,
          item: rule.field,
          checkId: "field_rules"
        });
        continue;
      }
      const column = columnsByName.get(rule.field);
      if (!column) {
        api.finding("MISSING_FIELD", "blocking", `规则指定的字段不存在：${rule.field}`, {
          field: `rules.${rule.field}`,
          item: rule.field,
          checkId: "field_rules"
        });
        continue;
      }
      const desc = asRecord(column.descriptions);
      const db = typeof desc.db === "string" ? desc.db : "";
      if (rule.require.length > 0 && (rule.require.some((word) => !db.includes(word)))) {
        api.finding(
          "MISSING_TEXT",
          "blocking",
          `字段 ${rule.field} 的 db 说明缺少必含文本：${rule.require.join("、")}`,
          {
            field: `columns.${rule.field}.descriptions.db`,
            item: rule.field,
            checkId: "field_rules",
            evidence_ref: rule.evidence
          }
        );
      }
      for (const channel of ["db", "ai"]) {
        const value = desc[channel];
        if (typeof value === "string" && value.trim() && rule.forbid.some((word) => value.includes(word))) {
          api.finding(
            "FORBIDDEN_TEXT",
            "blocking",
            `字段 ${rule.field} 的 ${channel} 说明命中禁用文本`,
            {
              field: `columns.${rule.field}.descriptions.${channel}`,
              item: rule.field,
              checkId: "field_rules",
              evidence_ref: rule.evidence
            }
          );
        }
      }
    }

    // unit_mismatch / denominator_definition / zero_denominator_note
    api.note("unit_mismatch");
    api.note("denominator_definition");
    api.note("zero_denominator_note");
    api.note("original_unverified");
    const metricSpecsByName = new Map<string, MetricSpec>();
    for (const spec of materials.metrics) if (spec.name) metricSpecsByName.set(spec.name, spec);
    const fenColumns = new Set<string>();
    for (const column of materials.columns) {
      if (column.unit === "分") fenColumns.add(column.name.toLowerCase());
    }
    for (const column of view.columns) {
      const name = str(column.name);
      if (!name) continue;
      const desc = asRecord(column.descriptions);
      const units = new Set([column.description, desc.db, desc.ai]
        .map((text) => inferTextUnit(str(text))).filter(Boolean));
      if (column.unit === "分" || (!column.unit && units.size === 1 && units.has("分"))) {
        fenColumns.add(name.toLowerCase());
      }
    }
    for (const measure of view.measures) {
      const name = str(measure.name);
      if (!name) continue;
      const expr = str(measure.expr) ?? "";
      const description = str(measure.description) ?? "";
      const spec = metricSpecsByName.get(name);
      if (!expr) continue;
      if (hasPlaceholderDenominator(expr)) {
        api.finding("MISSING_DENOMINATOR_DEFINITION", "blocking", "比率表达式仍包含分母占位", {
          item: name, field: "measures." + name + ".expr", checkId: "denominator_definition", gap: "denominator"
        });
      }
      const claimsZeroDenominatorNull =
        declaresZeroDenominatorNull(description) ||
        declaresZeroDenominatorNull(spec?.text) ||
        declaresZeroDenominatorNull(spec?.description);
      if (hasColumnDenominator(expr) && !claimsZeroDenominatorNull) {
        api.finding(
          "UNCONFIRMED",
          "warning",
          `比率度量 ${name} 未说明零分母处理`,
          { field: `measures.${name}.description`, item: name, checkId: "zero_denominator_note" }
        );
      } else if (
        hasColumnDenominator(expr) &&
        claimsZeroDenominatorNull &&
        !hasZeroDenominatorGuard(expr)
      ) {
        api.finding(
          "UNCONFIRMED",
          "warning",
          `比率度量 ${name} 声称零分母返回空值，但表达式缺少 nullif 等零分母保护`,
          { field: `measures.${name}.expr`, item: name, checkId: "zero_denominator_note" }
        );
      }
      // 单位核对：材料与候选自身声明的单位/换算口径共同作为依据。
      // 来源列为“分”而输出声明为“元”，或材料/候选明确要求“除以 100 / 分转元”时，
      // 表达式必须体现换算（/ 100、/ 100.0 或 * 0.01）。
      const specText = spec ? (spec.text ?? spec.description ?? "") : "";
      const unit = spec?.unit;
      const declaredUnit = /单位[：:]\s*(元|分)/u.exec(description)?.[1];
      const referencesFen = (expr.match(/[\p{L}\p{N}_]+/gu) ?? [])
        .some((id) => fenColumns.has(id.toLowerCase()));
      const materialExpectsYuan = materials.metrics.some(
        (item) =>
          item.unit === "元" ||
          UNIT_CONVERSION_TEXT.test(item.text ?? item.description ?? "")
      );
      const declaresYuan = unit === "元" || declaredUnit === "元" ||
        inferTextUnit(specText) === "元" || inferTextUnit(description) === "元" ||
        (!spec && materialExpectsYuan && /元/u.test(description));
      const needsDivide100 = UNIT_CONVERSION_TEXT.test(specText) ||
        UNIT_CONVERSION_TEXT.test(description) || (declaresYuan && referencesFen);
      if (needsDivide100 && !expressionHasDivide100(expr)) {
        api.finding(
          "UNIT_MISMATCH",
          "blocking",
          `指标 ${name} 的金额来源单位为分，按材料应以元输出（需 / 100），候选缺少换算`,
          {
            item: name,
            field: `measures.${name}.expr`,
            checkId: "unit_mismatch",
            evidence_ref: materials.source
          }
        );
      }
      if (!spec) continue;
      const ratioLike =
        /(率|占比|比率|百分比|_rate$|rate|ratio)/iu.test(name) ||
        /(率|占比|比率|百分比)/u.test(specText);
      if (ratioLike) {
        // 材料缺少分母依据 → needs_input
        if (
          spec.explicitDenominator &&
          (spec.denominatorValue === undefined ||
            spec.denominatorValue === null ||
            (typeof spec.denominatorValue === "string" && !spec.denominatorValue.trim()))
        ) {
          api.finding(
            "MISSING_DENOMINATOR_DEFINITION",
            "blocking",
            `比率指标 ${name} 缺少分母定义`,
            {
              item: name,
              field: `measures.${name}.expr`,
              checkId: "denominator_definition",
              gap: "denominator"
            }
          );
        } else if (!spec.expression) {
          const compiledSpec = compileMetrics({ ...materials, metrics: [spec] }, undefined);
          if (compiledSpec.missingDenominator.length > 0) {
            api.finding(
              "MISSING_DENOMINATOR_DEFINITION",
              "blocking",
              compiledSpec.missingDenominator[0].message,
              {
                item: name,
                field: `measures.${name}.expr`,
                checkId: "denominator_definition",
                gap: "denominator"
              }
            );
          } else if (
            compiledSpec.metrics.length > 0 &&
            compiledSpec.metrics[0].denominatorColumn &&
            !expr.includes(compiledSpec.metrics[0].denominatorColumn)
          ) {
            api.finding(
              "MISSING_DENOMINATOR_DEFINITION",
              "blocking",
              `比率指标 ${name} 的分母应为 ${compiledSpec.metrics[0].denominatorColumn}，与材料不一致`,
              {
                item: name,
                field: `measures.${name}.expr`,
                checkId: "denominator_definition",
                gap: "denominator"
              }
            );
          }
        }
      }
      if (unit && (unit === "元" || unit === "分")) {
        if (declaredUnit && declaredUnit !== unit) {
          api.finding(
            "UNIT_MISMATCH",
            "blocking",
            `指标 ${name} 单位应为 ${unit}，候选描述声明为 ${declaredUnit}`,
            {
              item: name,
              field: `measures.${name}.description`,
              checkId: "unit_mismatch",
              evidence_ref: materials.source
            }
          );
        }
      }
    }
    for (const column of view.columns) {
      const name = str(column.name);
      if (!name) continue;
      const materialCol = materials.columns.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (!materialCol?.unit) continue;
      const db = asRecord(column.descriptions).db;
      if (typeof db === "string") {
        const declaredUnit = /单位[：:]\s*(元|分)/u.exec(db)?.[1];
        if (declaredUnit && declaredUnit !== materialCol.unit) {
          api.finding(
            "UNIT_MISMATCH",
            "blocking",
            `列 ${name} 单位应为 ${materialCol.unit}，候选描述声明为 ${declaredUnit}`,
            {
              item: name,
              field: `columns.${name}.descriptions.db`,
              checkId: "unit_mismatch",
              evidence_ref: materials.source
            }
          );
        }
      }
    }

    ctx.verification = checkBusinessMetrics(api, ctx, target, materials, view, originalView);
    // 只复核/预览不得改写候选
    if (cand.provided && cand.text !== undefined && candidateText !== cand.text) {
      api.finding("CANDIDATE_REWRITE_FORBIDDEN", "blocking", "复核/预览不得改写原候选字节", {
        field: "candidate",
        checkId: "no_rewrite"
      });
    }
  });
}

// ─── wiki_author ──────────────────────────────────────────────────────────────

function wikiRequiredHeadings(): string[] {
  const tpl = templateById("wiki-playbook");
  if (!tpl) return [];
  const headings: string[] = [];
  for (const line of tpl.content.split("\n")) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match && match[1]) headings.push(match[1]);
  }
  return headings;
}

function wikiRequiredHeadingList(): string[] {
  const all = wikiRequiredHeadings();
  const required = all.filter((heading) => !heading.includes("如有"));
  return required.length > 0 ? required : all;
}

function extractH1(body: string): string | undefined {
  const match = /^#\s+(.+?)\s*$/m.exec(body);
  return match ? match[1].trim() : undefined;
}

function buildWikiBody(sections: {
  title: string;
  schema?: string;
  materials: MaterialView;
  compiled: CompileMetricsResult;
  grain: string[];
  columns: NormalizedColumn[];
}): string {
  const { title, schema, materials, compiled, grain, columns } = sections;
  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push("");
  lines.push(
    `> 适用：${schema ? `\`${schema}\` 相关表` : "本业务口径所涉表"}。具体日期/维度以用户问题为准；口径与勾稽固定，随数据重算。`
  );
  lines.push("");
  lines.push("## 何时使用");
  lines.push("");
  lines.push("用户询问以下内容时，首选本页：");
  lines.push("");
  const metricNames = compiled.metrics.map((m) => m.name);
  if (metricNames.length > 0) {
    for (const name of metricNames) lines.push(`- 询问 ${name} 的口径、单位或计算方式`);
  } else {
    lines.push("- 询问本页涉及指标的统计口径、单位与计算方式");
  }
  lines.push("");
  lines.push("## 表角色与粒度");
  lines.push("");
  lines.push("| 角色 | 物理表 / source | 粒度 |");
  lines.push("|---|---|---|");
  const grainText = grain.length > 0 ? grain.join("、") : "待确认";
  const sourceName = sections.materials.raw?.table ? String(sections.materials.raw.table) : undefined;
  lines.push(`| 事实表 | ${sourceName ?? "见引用的语义来源"} | ${grainText} |`);
  lines.push("");
  lines.push("## 同义词与过滤规则");
  lines.push("");
  lines.push("| 用户说法 | 实际处理 |");
  lines.push("|---|---|");
  lines.push("| 业务简称 / 别名 | 以对应字段与材料定义为准，不按样本猜测 |");
  lines.push("");
  lines.push("## 单位与量纲");
  lines.push("");
  lines.push("| 字段/指标 | 单位 | 说明 |");
  lines.push("|---|---|---|");
  for (const metric of compiled.metrics) {
    lines.push(`| ${metric.name} | ${metric.unit ?? (metric.expr.includes("/") ? "比率" : "原始量纲")} | ${metric.description.replace(/\|/g, "\\|")} |`);
  }
  for (const column of columns) {
    if (column.unit) lines.push(`| ${column.name} | ${column.unit} | ${column.description ?? "原始单位"} |`);
  }
  if (compiled.metrics.length === 0 && columns.length === 0) {
    lines.push("| 见材料定义 | 以材料为准 | 未提供结构化单位 |");
  }
  lines.push("");
  lines.push("## 核心口径与公式");
  lines.push("");
  if (compiled.metrics.length > 0) {
    for (const metric of compiled.metrics) {
      lines.push(`### ${metric.name}`);
      lines.push("");
      lines.push("```text");
      lines.push(metric.expr);
      lines.push("```");
      lines.push("");
      lines.push(metric.description);
      lines.push("");
    }
  } else {
    lines.push("材料未提供可编译的指标公式，待补充口径后重核。");
    lines.push("");
  }
  lines.push("## 跨表关联（如有）");
  lines.push("");
  lines.push("未提供跨表关联依据时保留待确认，不自行编造关联键。");
  lines.push("");
  lines.push("## 推荐 measure");
  lines.push("");
  lines.push("| 业务问题 | 优先 measure |");
  lines.push("|---|---|");
  for (const metric of compiled.metrics) {
    lines.push(`| ${metric.name} 是多少 | ${metric.name} |`);
  }
  if (compiled.metrics.length === 0) lines.push("| 口径查询 | 见语义 source |");
  lines.push("");
  lines.push("## 常见错误");
  lines.push("");
  lines.push("1. 禁止对预计算比率列使用 AVG，比率应用 sum/sum 重算。");
  lines.push("2. 注意跨端 sum 去重风险；比率为空时不得补零。");
  lines.push("3. 日期与国家等过滤条件由用户问题给出，不写死样本日。");
  lines.push("");
  lines.push("## 回答策略");
  lines.push("");
  lines.push("1. 先确认问题主体、粒度与时间范围，再引用本页公式。");
  lines.push("2. 回答时给出单位、分子与分母口径、零分母处理与依据来源。");
  lines.push("3. 材料未核实的假设明确标注待核实，不推断未提供口径。");
  lines.push("");
  return lines.join("\n");
}

function knownWikiSources(materials: MaterialView, target: NormalizedTarget): Set<string> {
  const known = new Set<string>();
  for (const source of [
    ...nonEmptyStrList(materials.raw?.sources),
    ...nonEmptyStrList(materials.raw?.available_sources),
    ...nonEmptyStrList(materials.raw?.known_sources)
  ]) {
    known.add(source);
  }
  const connectionId = firstStr(materials.raw ?? {}, ["connection_id", "connectionId"]) ?? target.connectionId;
  const schema = firstStr(materials.raw ?? {}, ["schema", "schema_name"]) ?? target.schema;
  const table = firstStr(materials.raw ?? {}, ["table", "table_name"]) ?? target.table;
  if (connectionId && schema && table) {
    known.add(`${connectionId}/${schema}/${table.split(".").pop() ?? table}`);
    known.add(`${connectionId}/${schema}/${table}`);
  }
  return known;
}

function handleWikiTarget(
  ctx: ExecContext,
  input: AuthorInput,
  target: NormalizedTarget,
  materials: MaterialView
): void {
  const cand = candidateAsText(input.candidate, "wiki");
  const originalMarkdown = ctx.original.trusted ? ctx.original.markdown : undefined;
  const key = target.wikiKey ?? "";

  runStep(ctx, "wiki_author", (api) => {
    api.note("wiki_key");
    for (const checkId of [
      "frontmatter_defaults",
      "template_structure",
      "body_text",
      "body_rules",
      "sl_refs",
      "acl_preservation",
      "chinese_body",
      "draft_required"
    ]) {
      api.note(checkId);
    }
    if (!key) {
      api.finding("INVALID_TARGET", "blocking", "缺少合法 wiki_key", {
        field: "wiki_key",
        checkId: "wiki_key",
        gap: "wiki_key"
      });
      return;
    }

    const raw = materials.raw ?? {};
    const content = materials.content;
    const wikiTable = firstStr(raw, ["table", "table_name", "tableName"]) ?? target.table;
    const qualifier = wikiTable ? wikiTable.split(".").pop() : undefined;
    const structuredMetrics = compileMetrics(materials, qualifier);
    const grain = normalizeGrain(materials.rawGrain, materials.columns, false);
    const hasSubstance =
      Boolean(str(content)) ||
      materials.metrics.length > 0 ||
      materials.columns.length > 0 ||
      Boolean(str(raw.definitions)) ||
      Boolean(str(raw.definition));

    let candidateText: string | undefined;
    let finalBody = "";
    let finalFrontmatter: Record<string, unknown> = {};

    // 既有原件（update / review / restore），仅来自服务端可信 original
    let baseParts: MarkdownParts | undefined;
    if (originalMarkdown !== undefined) {
      const split = splitMarkdown(originalMarkdown);
      if (!split.ok) {
        api.finding("ORIGINAL_UNVERIFIED", "blocking", `原件无法核实：${split.message}`, {
          field: "original",
          checkId: "acl_preservation"
        });
        ctx.originalUnverified = true;
      } else {
        baseParts = split;
      }
    }

    if (cand.provided) {
      if (cand.error || cand.text === undefined) {
        api.finding("MISSING_FIELD", "blocking", cand.error ?? "candidate 为空", {
          field: "candidate",
          checkId: "frontmatter_defaults"
        });
        return;
      }
      candidateText = cand.text;
    } else if (ctx.restore) {
      // 历史恢复缺目标历史快照：待核，不生成、不回填模板。
      candidateText = undefined;
    } else if (input.intent === "review" && baseParts && !str(content)) {
      // 零搬运只审：只复核可信原件，不改写、不生成
      candidateText = originalMarkdown;
    } else if (input.intent !== "create" && baseParts && !hasSubstance) {
      // 更新缺内容材料：保留原件为待核候选
      candidateText = originalMarkdown;
    } else if (input.intent === "review" && !baseParts) {
      // 复核无候选且无可信原件：不自行生成候选
      candidateText = undefined;
    } else if (hasSubstance) {
      let fm: Record<string, unknown>;
      let body: string;
      if (baseParts) {
        fm = { ...baseParts.frontmatter };
        if (str(content)) {
          // 完整文档（含标题/模板结构）按替换处理，否则作为增量段落追加，保留原正文。
          const looksFullDocument =
            /^#{1,2}\s/m.test(content!) &&
            (content!.includes("## 何时使用") || content!.includes("## 核心口径与公式"));
          body = looksFullDocument
            ? content!
            : `${baseParts.body.trimEnd()}\n\n${content!.trim()}\n`;
        } else {
          body = buildWikiBody({
            title: str(fm.title) ?? extractH1(baseParts.body) ?? key.replace(/\.md$/u, ""),
            schema: firstStr(raw, ["schema", "schema_name"]) ?? target.schema,
            materials,
            compiled: structuredMetrics,
            grain: grain.grain ?? [],
            columns: materials.columns
          });
        }
      } else {
        const title =
          str(raw.title) ??
          extractH1(content ?? "") ??
          `${key.replace(/\.md$/u, "").split("/").pop() ?? "业务"} 口径说明`;
        let summary = str(raw.summary);
        if (!summary) {
          const metricsSummary = structuredMetrics.metrics.map((m) => m.description).join("；");
          const firstLine =
            (content ?? "").split("\n").find((line) => line.trim() && !line.startsWith("#"))?.trim() ??
            metricsSummary;
          summary = firstLine && firstLine.trim() ? firstLine.slice(0, 120) : `${title} 的口径边界与常见错误`;
        }
        const frontmatterInput = asRecord(raw.frontmatter);
        const slRefsRaw = raw.sl_refs ?? raw.slRefs ?? frontmatterInput.sl_refs;
        const slRefs = nonEmptyStrList(slRefsRaw);
        fm = {
          ...frontmatterInput,
          title: title,
          summary: summary,
          visibility: "private",
          allowed_roles: [],
          ...(slRefs.length > 0 ? { sl_refs: slRefs } : { sl_refs: [] })
        };
        body = str(content)
          ? content!
          : buildWikiBody({
              title,
              schema: firstStr(raw, ["schema", "schema_name"]),
              materials,
              compiled: structuredMetrics,
              grain: grain.grain ?? [],
              columns: materials.columns
            });
        if (!body.trimStart().startsWith("# ")) {
          body = `# ${title}\n\n${body}`;
        }
      }
      // 更新时保留原读者/可见性
      if (baseParts) {
        if (baseParts.frontmatter.visibility !== undefined) fm.visibility = baseParts.frontmatter.visibility;
        if (baseParts.frontmatter.allowed_roles !== undefined) fm.allowed_roles = baseParts.frontmatter.allowed_roles;
        if (raw.visibility !== undefined || raw.allowed_roles !== undefined) {
          // 生成路径拒绝自行改 ACL
          fm.visibility = baseParts.frontmatter.visibility ?? fm.visibility;
          fm.allowed_roles = baseParts.frontmatter.allowed_roles ?? fm.allowed_roles;
        }
      }
      candidateText = buildMarkdown(fm, body);
    } else if (input.intent === "create") {
      // 模板骨架 + DRAFT_REQUIRED（仅新建；更新/恢复缺可信原件不模板回填）
      const tpl = templateById("wiki-playbook");
      const title = str(raw.title) ?? `${key.replace(/\.md$/u, "")} 口径说明`;
      const summary = str(raw.summary) ?? `${title} 的口径边界与常见错误（待宿主起草正文）`;
      const skeletonFm: Record<string, unknown> = {
        title,
        summary,
        visibility: "private",
        allowed_roles: [],
        sl_refs: nonEmptyStrList(raw.sl_refs ?? raw.slRefs)
      };
      const headings = wikiRequiredHeadings();
      const skeletonBody = [
        `# ${title}`,
        "",
        ...headings.flatMap((heading) => [`## ${heading}`, "", "（待补充）", ""])
      ].join("\n");
      candidateText = buildMarkdown(skeletonFm, skeletonBody);
      if (tpl) api.note("draft_required");
      api.finding(
        "DRAFT_REQUIRED",
        "warning",
        "Wiki 正文需宿主按固定模板起草后回填 candidate 复核",
        { field: "candidate", checkId: "draft_required" }
      );
      ctx.draftRequired = true;
      ctx.changes.push({ item: "body", action: "add", reason: "模板骨架，待宿主起草正文" });
    }

    if (!candidateText) return;
    const split = splitMarkdown(candidateText);
    if (!split.ok) {
      api.finding("MISSING_FIELD", "blocking", `Wiki 候选无法解析：${split.message}`, {
        field: "candidate",
        checkId: "frontmatter_defaults"
      });
      return;
    }
    finalFrontmatter = split.frontmatter;
    finalBody = split.body;

    // frontmatter_defaults
    if (!str(finalFrontmatter.title) || !str(finalFrontmatter.summary)) {
      api.finding("MISSING_FIELD", "blocking", "Wiki frontmatter 需要非空 title 与 summary", {
        field: "frontmatter",
        checkId: "frontmatter_defaults"
      });
    }
    if (baseParts) {
      // 保留原 frontmatter / 读者
      for (const keyName of ["visibility", "allowed_roles"]) {
        if (baseParts.frontmatter[keyName] !== undefined && !deepEqual(baseParts.frontmatter[keyName], finalFrontmatter[keyName])) {
          api.finding(
            "ACL_CHANGE_FORBIDDEN",
            "blocking",
            `更新既有 Wiki 不得修改 ${keyName}（保留原读者）`,
            { field: `frontmatter.${keyName}`, checkId: "acl_preservation" }
          );
        }
      }
      if (keyNameChanged(baseParts.frontmatter, finalFrontmatter, "title")) {
        api.finding("MISSING_FIELD", "warning", "更新既有 Wiki 建议保留原标题", {
          field: "frontmatter.title",
          checkId: "acl_preservation"
        });
      }
      if (keyNameChanged(baseParts.frontmatter, finalFrontmatter, "sl_refs")) {
        // 引用变化按实际引用校验（下方 sl_refs）。
      }
    } else if (input.intent === "create" || !baseParts) {
      // 新候选固定 private 且空 allowed_roles
      if (finalFrontmatter.visibility !== "private") {
        api.finding("ACL_CHANGE_FORBIDDEN", "blocking", "新建 Wiki 必须为 visibility: private", {
          field: "frontmatter.visibility",
          checkId: "frontmatter_defaults"
        });
      }
      if (!Array.isArray(finalFrontmatter.allowed_roles) || finalFrontmatter.allowed_roles.length > 0) {
        api.finding("ACL_CHANGE_FORBIDDEN", "blocking", "新建 Wiki 的 allowed_roles 必须为空数组", {
          field: "frontmatter.allowed_roles",
          checkId: "frontmatter_defaults"
        });
      }
      if ("roles_allowed" in finalFrontmatter) {
        api.finding("ACL_CHANGE_FORBIDDEN", "blocking", "Wiki 不得使用 roles_allowed（仅业务规程使用）", {
          field: "frontmatter.roles_allowed",
          checkId: "frontmatter_defaults"
        });
      }
    }

    // template_structure
    const h1 = extractH1(finalBody);
    if (!h1) {
      api.finding("WIKI_TEMPLATE_MISSING", "blocking", "正文缺少一级中文标题（# 标题）", {
        field: "body",
        checkId: "template_structure"
      });
    }
    const requiredHeadings = wikiRequiredHeadingList();
    if (requiredHeadings.length === 0) {
      api.finding("WIKI_TEMPLATE_MISSING", "blocking", "规则清单缺少 Wiki 模板标题", {
        field: "template",
        checkId: "template_structure"
      });
    }
    for (const heading of requiredHeadings) {
      const pattern = new RegExp(`^##\\s+${escapeRegExp(heading)}\\s*$`, "m");
      if (!pattern.test(finalBody)) {
        api.finding("WIKI_TEMPLATE_MISSING", "blocking", `正文缺少模板必需标题：## ${heading}`, {
          field: `body.## ${heading}`,
          item: heading,
          checkId: "template_structure"
        });
      }
    }

    // body_text / body_rules
    const bodyRules = readBodyRuleSet(materials, "wiki");
    if (bodyRules.present) {
      for (const phrase of bodyRules.require) {
        if (!finalBody.includes(phrase)) {
          api.finding("MISSING_BODY_TEXT", "blocking", `正文缺少必含文本：${phrase}`, {
            field: "body",
            item: phrase,
            checkId: "body_rules"
          });
        }
      }
      for (const phrase of bodyRules.forbid) {
        if (finalBody.includes(phrase)) {
          api.finding("FORBIDDEN_BODY_TEXT", "blocking", `正文命中禁用文本：${phrase}`, {
            field: "body",
            item: phrase,
            checkId: "body_rules"
          });
        }
      }
    }

    // sl_refs
    const refsRaw = finalFrontmatter.sl_refs;
    if (refsRaw !== undefined && (!Array.isArray(refsRaw) || refsRaw.some((r) => typeof r !== "string"))) {
      api.finding("UNRESOLVED_REFERENCE", "blocking", "sl_refs 必须是字符串数组", {
        field: "frontmatter.sl_refs",
        checkId: "sl_refs"
      });
    } else {
      const refs = nonEmptyStrList(refsRaw);
      const known = knownWikiSources(materials, target);
      for (const ref of refs) {
        const parts = ref.split("/");
        if (parts.length !== 3 || parts.some((part) => !part.trim())) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `sl_refs 格式非法（应为 connection/schema/source）：${ref}`, {
            field: "frontmatter.sl_refs",
            item: ref,
            checkId: "sl_refs"
          });
          continue;
        }
        if (known.size > 0 && !known.has(ref)) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `sl_refs 指向未知来源：${ref}`, {
            field: "frontmatter.sl_refs",
            item: ref,
            checkId: "sl_refs"
          });
        }
      }
    }

    // chinese_body
    if (finalBody.trim() && !hasHan(finalBody)) {
      api.finding("MISSING_BODY_TEXT", "blocking", "Wiki 正文须以中文为主", {
        field: "body",
        checkId: "chinese_body"
      });
    }

    // changes（原件差异或新增项）
    if (baseParts && originalMarkdown !== undefined) {
      if (cand.text !== undefined && cand.text === originalMarkdown) {
        ctx.changes.push({ item: "body", action: "keep", reason: "只复核，未改写候选" });
      } else {
        if (baseParts.body !== finalBody) {
          ctx.changes.push({
            item: "body",
            action: "update",
            field: "body",
            ...(ctx.canRead ? { before: baseParts.body } : {}),
            after: finalBody,
            reason: "正文最小差异"
          });
        } else {
          ctx.changes.push({ item: "body", action: "keep", reason: "正文保持不变" });
        }
        const allKeys = unique([...Object.keys(baseParts.frontmatter), ...Object.keys(finalFrontmatter)]);
        for (const fmKey of allKeys) {
          if (fmKey === "visibility" || fmKey === "allowed_roles") continue;
          if (!deepEqual(baseParts.frontmatter[fmKey], finalFrontmatter[fmKey])) {
            ctx.changes.push({
              item: `frontmatter.${fmKey}`,
              action: baseParts.frontmatter[fmKey] === undefined ? "add" : finalFrontmatter[fmKey] === undefined ? "remove" : "update",
              field: fmKey,
              ...(ctx.canRead && baseParts.frontmatter[fmKey] !== undefined ? { before: baseParts.frontmatter[fmKey] } : {}),
              after: finalFrontmatter[fmKey],
              reason: "保留原头部并记录差异"
            });
          }
        }
      }
    } else if (cand.text === undefined) {
      ctx.changes.push({ item: "frontmatter", action: "add", after: finalFrontmatter, reason: "新建私有 Wiki 头部" });
      ctx.changes.push({ item: "body", action: "add", reason: "按模板生成中文正文" });
    }
    ctx.extra.wikiCandidate = candidateText;
  });
}

function keyNameChanged(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  key: string
): boolean {
  if (before[key] === undefined && after[key] === undefined) return false;
  return !deepEqual(before[key], after[key]);
}

// ─── procedure_author / eval_author（草稿，不保存不发布） ──────────────────────

function knownRefSet(materials: MaterialView, keys: string[]): Set<string> {
  const out = new Set<string>();
  for (const key of keys) {
    for (const item of nonEmptyStrList(materials.raw?.[key])) out.add(item);
  }
  return out;
}

function checkBodyRulesFor(
  api: StepApi,
  materials: MaterialView,
  kind: "wiki" | "skill",
  body: string
): void {
  const rules = readBodyRuleSet(materials, kind);
  if (!rules.present) return;
  for (const phrase of rules.require) {
    if (!body.includes(phrase)) {
      api.finding("MISSING_BODY_TEXT", "blocking", `正文缺少必含文本：${phrase}`, {
        field: "body",
        item: phrase,
        checkId: "body_rules"
      });
    }
  }
  for (const phrase of rules.forbid) {
    if (body.includes(phrase)) {
      api.finding("FORBIDDEN_BODY_TEXT", "blocking", `正文命中禁用文本：${phrase}`, {
        field: "body",
        item: phrase,
        checkId: "body_rules"
      });
    }
  }
}

function handleProcedureTarget(
  ctx: ExecContext,
  input: AuthorInput,
  target: NormalizedTarget,
  materials: MaterialView
): void {
  const cand = candidateAsText(input.candidate, "procedure" as TargetKind);
  const originalText = originalDocumentText(ctx.original);
  const raw = materials.raw ?? {};
  const subjectName =
    target.subjectKind === "wiki"
      ? target.subjectWikiKey?.replace(/\.md$/u, "")
      : target.subjectTable ?? target.subjectSchema ?? "procedure";

  runStep(ctx, "procedure_author", (api) => {
    for (const checkId of [
      "header_fields",
      "triggers",
      "branches",
      "draft_status",
      "references",
      "skill_version",
      "body_rules",
      "chinese_body",
      "draft_required"
    ]) {
      api.note(checkId);
    }
    let baseParts: MarkdownParts | undefined;
    if (originalText !== undefined) {
      const split = splitMarkdown(originalText);
      if (split.ok) baseParts = split;
      else {
        api.finding("ORIGINAL_UNVERIFIED", "blocking", `原件无法核实：${split.message}`, {
          field: "original",
          checkId: "draft_required"
        });
        ctx.originalUnverified = true;
      }
    }

    const triggers = nonEmptyStrList(raw.triggers);
    const branchesInput = raw.branches ?? raw.steps ?? raw.sections;
    const hasContent = Boolean(materials.content) || Boolean(str(raw.title)) || triggers.length > 0 || Boolean(branchesInput);
    let candidateText: string | undefined;

    if (cand.provided) {
      if (cand.error || cand.text === undefined) {
        api.finding("MISSING_FIELD", "blocking", cand.error ?? "candidate 为空", {
          field: "candidate",
          checkId: "header_fields"
        });
        return;
      }
      candidateText = cand.text;
    } else if (ctx.restore) {
      candidateText = undefined;
    } else if (input.intent === "review" && baseParts && !hasContent) {
      candidateText = originalText;
    } else if (input.intent !== "create" && baseParts && !hasContent) {
      candidateText = originalText;
    } else if (hasContent) {
      const version = str(raw.version) ?? str(baseParts?.frontmatter.version) ?? "v0.1";
      const header: Record<string, unknown> = baseParts ? { ...baseParts.frontmatter } : {};
      const setDefault = (key: string, value: unknown): void => {
        if (header[key] === undefined) header[key] = value;
      };
      setDefault("name", str(raw.name) ?? subjectName);
      setDefault("title", str(raw.title) ?? `${subjectName} 业务规程`);
      setDefault("domain", str(raw.domain) ?? subjectName);
      setDefault("version", version);
      setDefault("status", "draft");
      setDefault("description", str(raw.description) ?? `按材料口径编写 ${subjectName} 的核对与异常处理规程。`);
      setDefault("triggers", triggers.length > 0 ? triggers : ["口径核对", "异常处理"]);
      setDefault("owner", typeof raw.owner === "string" ? raw.owner : "");
      setDefault("roles_allowed", []);
      const prereq = asRecord(raw.prerequisites);
      setDefault("prerequisites", {
        sources: nonEmptyStrList(prereq.sources),
        measures: nonEmptyStrList(prereq.measures),
        wiki_docs: nonEmptyStrList(prereq.wiki_docs)
      });
      setDefault("eval_cases", nonEmptyStrList(raw.eval_cases));
      let body: string;
      if (materials.content) {
        body = materials.content;
        if (!body.trimStart().startsWith("# ")) body = `# ${String(header.title)}\n\n${body}`;
      } else if (baseParts) {
        body = baseParts.body;
      } else {
        const sourceText =
          nonEmptyStrList(prereq.sources).join("、") ||
          (target.subjectKind === "semantic"
            ? `${target.subjectConnectionId}/${target.subjectSchema}/${target.subjectTable}`
            : target.subjectWikiKey ?? "已获准目标");
        const lines: string[] = [];
        lines.push(`# ${String(header.title)}`);
        lines.push("");
        lines.push("## 触发条件");
        lines.push("");
        for (const trigger of triggers.length > 0 ? triggers : ["口径核对", "异常处理"]) {
          lines.push(`- 用户提问涉及：${trigger}`);
        }
        lines.push("- 纯单位换算或简单单表直查不触发本规程。");
        lines.push("");
        lines.push("## 选源");
        lines.push("");
        lines.push(`- 优先遵守用户指定的合法来源；依据材料限定的来源：${sourceText}。`);
        lines.push("- 未明确用途时分列口径或先澄清，不跨来源拼接。");
        lines.push("");
        lines.push("## 核对");
        lines.push("");
        lines.push("1. 核对主体标识、粒度、原值与单位、适用范围与时间窗。");
        lines.push("2. 非空结果仍需核对目标组合；空值与零值分开处理。");
        lines.push("3. 对已知来源保留纯 MCP 直接查询，不把 Wiki 清单当授权。");
        lines.push("");
        lines.push("## 异常分支");
        lines.push("");
        lines.push("1. 零行：仅说明当前筛选未命中，不断言不存在。");
        lines.push("2. 未取全、连接失败或权限不足：仅报告已核部分，不披露未授权对象。");
        lines.push("3. 主体缺失、多码歧义或仅有通配符：先澄清，不查表。");
        lines.push("");
        lines.push("## 停止规则");
        lines.push("");
        lines.push("证据足够或已说明无法核实的原因即停止，不为凑齐无关口径反复检索。输出依据、换算、未核条件与停止条件。");
        lines.push("");
        body = lines.join("\n");
      }
      // 更新时保留原状态与读者（不自动发布/改权限）
      if (baseParts) {
        if (baseParts.frontmatter.status !== undefined) header.status = baseParts.frontmatter.status;
        if (baseParts.frontmatter.roles_allowed !== undefined) header.roles_allowed = baseParts.frontmatter.roles_allowed;
      }
      candidateText = buildMarkdown(header, body);
    } else if (input.intent === "create") {
      // 模板骨架（仅新建；更新/恢复缺可信原件不模板回填）
      ctx.draftRequired = true;
      const header = {
        name: str(raw.name) ?? subjectName,
        title: str(raw.title) ?? `${subjectName} 业务规程`,
        domain: str(raw.domain) ?? subjectName,
        version: str(raw.version) ?? "v0.1",
        status: "draft",
        description: str(raw.description) ?? "待宿主按材料起草业务规程。",
        triggers: triggers.length > 0 ? triggers : ["待补充触发条件"],
        owner: typeof raw.owner === "string" ? raw.owner : "",
        roles_allowed: [],
        prerequisites: {
          sources: nonEmptyStrList(asRecord(raw.prerequisites).sources),
          measures: nonEmptyStrList(asRecord(raw.prerequisites).measures),
          wiki_docs: nonEmptyStrList(asRecord(raw.prerequisites).wiki_docs)
        },
        eval_cases: nonEmptyStrList(raw.eval_cases)
      };
      const body = [
        `# ${header.title}`,
        "",
        "## 触发条件",
        "",
        "（待补充）",
        "",
        "## 选源",
        "",
        "（待补充）",
        "",
        "## 核对",
        "",
        "（待补充）",
        "",
        "## 异常分支",
        "",
        "（待补充）",
        "",
        "## 停止规则",
        "",
        "（待补充）"
      ].join("\n");
      candidateText = buildMarkdown(header, body);
      api.finding("DRAFT_REQUIRED", "warning", "业务规程正文需宿主按固定模板起草后回填 candidate 复核", {
        field: "candidate",
        checkId: "draft_required"
      });
      ctx.changes.push({ item: "body", action: "add", reason: "规程骨架，待宿主起草" });
    }

    if (!candidateText) return;
    const split = splitMarkdown(candidateText);
    if (!split.ok) {
      api.finding("MISSING_FIELD", "blocking", `业务规程无法解析：${split.message}`, {
        field: "candidate",
        checkId: "header_fields"
      });
      return;
    }
    const fm = split.frontmatter;
    const body = split.body;

    // header_fields
    for (const key of ["name", "domain", "title", "version", "description"]) {
      if (!str(fm[key])) {
        api.finding("MISSING_FIELD", "blocking", `业务规程 frontmatter 缺少 ${key}`, {
          field: `frontmatter.${key}`,
          checkId: "header_fields"
        });
      }
    }
    if (typeof fm.owner !== "string" || fm.owner.length > 80 || /[\u0000-\u001f\u007f-\u009f]/u.test(fm.owner)) {
      api.finding("MISSING_FIELD", "blocking", "业务规程 owner 必须是 ≤80 字符且无控制字符的字符串", {
        field: "frontmatter.owner",
        checkId: "header_fields"
      });
    }
    // triggers
    const fmTriggers = fm.triggers;
    if (!Array.isArray(fmTriggers) || fmTriggers.length === 0 || !fmTriggers.every((t) => typeof t === "string" && t.trim())) {
      api.finding("MISSING_FIELD", "blocking", "业务规程 triggers 必须是非空字符串数组", {
        field: "frontmatter.triggers",
        checkId: "triggers"
      });
    } else if (new Set(fmTriggers.map((t) => (t as string).trim())).size !== fmTriggers.length) {
      api.finding("MISSING_FIELD", "blocking", "业务规程 triggers 不得重复", {
        field: "frontmatter.triggers",
        checkId: "triggers"
      });
    }
    // draft_status
    if (baseParts) {
      if (fm.status !== baseParts.frontmatter.status) {
        api.finding("DRAFT_STATUS_REQUIRED", "blocking", "更新既有业务规程不得改变状态", {
          field: "frontmatter.status",
          checkId: "draft_status"
        });
      }
      if (!deepEqual(fm.roles_allowed, baseParts.frontmatter.roles_allowed)) {
        api.finding("DRAFT_STATUS_REQUIRED", "blocking", "更新既有业务规程不得改变 readers（roles_allowed）", {
          field: "frontmatter.roles_allowed",
          checkId: "draft_status"
        });
      }
    } else {
      if (fm.status !== "draft") {
        api.finding("DRAFT_STATUS_REQUIRED", "blocking", "新业务规程草稿必须 status: draft", {
          field: "frontmatter.status",
          checkId: "draft_status"
        });
      }
      if (!Array.isArray(fm.roles_allowed) || fm.roles_allowed.length > 0) {
        api.finding("DRAFT_STATUS_REQUIRED", "blocking", "新业务规程草稿 roles_allowed 必须为空数组", {
          field: "frontmatter.roles_allowed",
          checkId: "draft_status"
        });
      }
      if ("allowed_roles" in fm) {
        api.finding("DRAFT_STATUS_REQUIRED", "blocking", "业务规程不得混用 Wiki 的 allowed_roles", {
          field: "frontmatter.allowed_roles",
          checkId: "draft_status"
        });
      }
    }
    // branches
    const branchChecks: Array<{ key: string; label: string; pattern: RegExp }> = [
      { key: "trigger", label: "触发条件", pattern: /触发/u },
      { key: "source", label: "选源", pattern: /(选源|来源)/u },
      { key: "verify", label: "核对", pattern: /核对/u },
      { key: "exception", label: "异常分支", pattern: /(异常|零行|未取全|权限|失败)/u },
      { key: "stop", label: "停止规则", pattern: /停止/u }
    ];
    for (const branch of branchChecks) {
      if (!branch.pattern.test(body)) {
        api.finding("SKILL_BRANCH_MISSING", "blocking", `业务规程正文缺少${branch.label}分支`, {
          field: `body.${branch.key}`,
          item: branch.key,
          checkId: "branches"
        });
      }
    }
    // references
    const prereq = asRecord(fm.prerequisites);
    if (
      !isRecord(fm.prerequisites) ||
      !deepEqual(Object.keys(prereq).sort(), ["measures", "sources", "wiki_docs"])
    ) {
      api.finding("MISSING_FIELD", "blocking", "prerequisites 必须且只能包含 sources/measures/wiki_docs", {
        field: "frontmatter.prerequisites",
        checkId: "references"
      });
    } else {
      const knownSources = knownRefSet(materials, [
        "sources",
        "available_sources",
        "known_sources"
      ]);
      if (target.subjectKind === "semantic" && target.subjectTable) {
        knownSources.add(target.subjectTable);
        knownSources.add(target.subjectTable.split(".").pop() ?? target.subjectTable);
      }
      const knownMeasures = knownRefSet(materials, ["measures", "available_measures"]);
      const knownWiki = new Set<string>([
        ...knownRefSet(materials, ["wiki_docs", "available_wiki_docs", "wiki_keys"]),
        ...(target.subjectKind === "wiki" && target.subjectWikiKey ? [target.subjectWikiKey] : [])
      ]);
      for (const ref of nonEmptyStrList(prereq.sources)) {
        if (knownSources.size > 0 && !knownSources.has(ref)) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `prerequisites.sources 指向未知来源：${ref}`, {
            field: "frontmatter.prerequisites.sources",
            item: ref,
            checkId: "references"
          });
        }
      }
      for (const ref of nonEmptyStrList(prereq.measures)) {
        if (knownMeasures.size > 0 && !knownMeasures.has(ref)) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `prerequisites.measures 指向未知度量：${ref}`, {
            field: "frontmatter.prerequisites.measures",
            item: ref,
            checkId: "references"
          });
        }
      }
      for (const ref of nonEmptyStrList(prereq.wiki_docs)) {
        if (knownWiki.size > 0 && !knownWiki.has(ref) && !knownWiki.has(`${ref}.md`)) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `prerequisites.wiki_docs 指向未知 Wiki：${ref}`, {
            field: "frontmatter.prerequisites.wiki_docs",
            item: ref,
            checkId: "references"
          });
        }
      }
    }
    // eval_cases refs
    const knownEvalCases = knownRefSet(materials, ["eval_cases", "available_eval_cases"]);
    const evalCaseVersions = asRecord(materials.raw?.eval_case_versions);
    if (!(fm.eval_cases === undefined || Array.isArray(fm.eval_cases))) {
      api.finding("MISSING_FIELD", "blocking", "eval_cases 必须是字符串数组", {
        field: "frontmatter.eval_cases",
        checkId: "references"
      });
    } else {
      for (const ref of nonEmptyStrList(fm.eval_cases)) {
        if (knownEvalCases.size > 0 && !knownEvalCases.has(ref)) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `eval_cases 指向未知用例：${ref}`, {
            field: "frontmatter.eval_cases",
            item: ref,
            checkId: "references"
          });
        }
        if (Object.prototype.hasOwnProperty.call(evalCaseVersions, ref)) {
          const caseVersion = evalCaseVersions[ref];
          if (caseVersion === null || caseVersion === undefined || !str(caseVersion)) {
            api.finding("UNCONFIRMED_SKILL_VERSION", "warning", `用例 ${ref} 缺少声明的规程版本`, {
              field: "frontmatter.eval_cases",
              item: ref,
              checkId: "skill_version"
            });
          } else if (str(caseVersion) !== str(fm.version)) {
            api.finding(
              "SKILL_VERSION_MISMATCH",
              "blocking",
              `用例 ${ref} 声明版本 ${String(caseVersion)} 与规程版本 ${String(fm.version)} 不一致`,
              { field: "frontmatter.eval_cases", item: ref, checkId: "skill_version" }
            );
          }
        }
      }
    }
    // skill_version
    const expectedVersion =
      str(materials.raw?.expected_skill_version) ??
      str(materials.raw?.skill_version_required) ??
      str(materials.raw?.target_skill_version);
    if (expectedVersion && str(fm.version) !== expectedVersion) {
      api.finding(
        "SKILL_VERSION_MISMATCH",
        "blocking",
        `业务规程版本应为 ${expectedVersion}，实际为 ${String(fm.version)}`,
        { field: "frontmatter.version", item: str(fm.name), checkId: "skill_version" }
      );
    }
    const skillVersions = asRecord(materials.raw?.skill_versions);
    for (const [skillName, version] of Object.entries(skillVersions)) {
      if (version === null || version === undefined || !str(version)) {
        api.finding("UNCONFIRMED_SKILL_VERSION", "warning", `引用 ${skillName} 的版本未确认`, {
          field: "frontmatter.version",
          item: skillName,
          checkId: "skill_version"
        });
      } else if (str(fm.version) && str(version) !== str(fm.version)) {
        api.finding(
          "SKILL_VERSION_MISMATCH",
          "blocking",
          `引用 ${skillName} 的版本 ${String(version)} 与规程版本不一致`,
          { field: "frontmatter.version", item: skillName, checkId: "skill_version" }
        );
      }
    }
    // body rules
    checkBodyRulesFor(api, materials, "skill", body);
    // chinese
    if (body.trim() && !hasHan(body)) {
      api.finding("MISSING_BODY_TEXT", "blocking", "业务规程正文须以中文为主", {
        field: "body",
        checkId: "chinese_body"
      });
    }
    // changes
    if (baseParts && originalText !== undefined) {
      if (cand.text === originalText) {
        ctx.changes.push({ item: "body", action: "keep", reason: "只复核，未改写候选" });
      } else {
        if (baseParts.body !== body) {
          ctx.changes.push({
            item: "body",
            action: "update",
            field: "body",
            ...(ctx.canRead ? { before: baseParts.body } : {}),
            after: body,
            reason: "按材料更新规程正文"
          });
        } else {
          ctx.changes.push({ item: "body", action: "keep", reason: "正文不变" });
        }
        for (const fmKey of Object.keys(fm)) {
          if (!deepEqual(baseParts.frontmatter[fmKey], fm[fmKey])) {
            ctx.changes.push({
              item: `frontmatter.${fmKey}`,
              action: baseParts.frontmatter[fmKey] === undefined ? "add" : "update",
              field: fmKey,
              ...(ctx.canRead ? { before: baseParts.frontmatter[fmKey] } : {}),
              after: fm[fmKey],
              reason: "更新规程头部字段"
            });
          }
        }
      }
    } else if (cand.text === undefined) {
      ctx.changes.push({ item: "frontmatter", action: "add", after: fm, reason: "新建 draft 业务规程" });
      ctx.changes.push({ item: "body", action: "add", reason: "按分支模板生成中文正文" });
    }
    ctx.extra.procedureCandidate = candidateText;
  });
}

function evalCaseLooksChinese(caseRec: Record<string, unknown>): boolean {
  const texts: string[] = [];
  if (typeof caseRec.question === "string") texts.push(caseRec.question);
  if (typeof caseRec.explanation === "string") texts.push(caseRec.explanation);
  if (Array.isArray(caseRec.turns)) {
    for (const turn of recordList(caseRec.turns)) {
      if (typeof turn.user === "string") texts.push(turn.user);
    }
  }
  return texts.some((text) => hasHan(text));
}

function handleEvalTarget(
  ctx: ExecContext,
  input: AuthorInput,
  target: NormalizedTarget,
  materials: MaterialView
): void {
  const cand = candidateAsText(input.candidate, "eval" as TargetKind);
  const originalText = originalDocumentText(ctx.original);
  const raw = materials.raw ?? {};
  const template = templateById("eval-case");
  const subjectName =
    target.subjectKind === "wiki"
      ? target.subjectWikiKey?.replace(/\.md$/u, "")
      : target.subjectTable ?? target.subjectSchema ?? "general";

  runStep(ctx, "eval_author", (api) => {
    for (const checkId of [
      "header",
      "case_type",
      "single_turn",
      "turns",
      "references",
      "skill_version",
      "chinese_copy",
      "no_expected_from_candidate",
      "draft_required"
    ]) {
      api.note(checkId);
    }
    if (!template) {
      api.finding("RULE_SET_EMPTY", "blocking", "规则清单缺少 eval-case 模板", {
        field: "templates.eval-case",
        checkId: "header"
      });
      return;
    }
    api.note("no_expected_from_candidate");
    if (
      raw.expected_from_candidate === true ||
      str(raw.expectation_source) === "candidate" ||
      recordList(raw.cases).some((c) => c.expected_from_candidate === true)
    ) {
      api.finding("UNCONFIRMED", "warning", "期望不得从候选反推，须来自独立口径", {
        field: "materials.cases",
        checkId: "no_expected_from_candidate"
      });
    }

    let baseParsed: Record<string, unknown> | undefined;
    if (originalText !== undefined) {
      const parsed = safeParseYaml(originalText);
      if (!parsed.ok || !isRecord(parsed.value)) {
        api.finding("ORIGINAL_UNVERIFIED", "blocking", `原件无法核实：${parsed.ok ? "顶层不是映射" : parsed.message}`, {
          field: "original",
          checkId: "draft_required"
        });
        ctx.originalUnverified = true;
      } else {
        baseParsed = parsed.value;
      }
    }

    const casesInput = raw.cases ?? raw.expected_cases ?? raw.questions;
    let candidateText: string | undefined;

    if (cand.provided) {
      if (cand.error || cand.text === undefined) {
        api.finding("MISSING_FIELD", "blocking", cand.error ?? "candidate 为空", {
          field: "candidate",
          checkId: "header"
        });
        return;
      }
      candidateText = cand.text;
    } else if (ctx.restore) {
      candidateText = undefined;
    } else if (materials.content && (input.intent === "review" || input.intent === "update" || input.intent === "create")) {
      candidateText = materials.content;
    } else if (input.intent === "review" && originalText) {
      candidateText = originalText;
    } else if (Array.isArray(casesInput) && casesInput.length > 0) {
      const domain = str(raw.domain) ?? subjectName ?? targetLabel(target);
      const suiteId = str(raw.suite_id) ?? str(raw.suiteId) ?? `${domain.replace(/[^A-Za-z0-9_]+/gu, "_")}_eval_v1`;
      const defaultVersion = str(raw.skill_version) ?? str(raw.version) ?? "v0.1";
      const cases: Record<string, unknown>[] = [];
      casesInput.forEach((entryRaw, index) => {
        if (typeof entryRaw === "string") {
          cases.push({
            id: `${suiteId}-${String(index + 1).padStart(3, "0")}`,
            case_type: "single_turn",
            skill_version: defaultVersion,
            semantic_version: "candidate",
            question: entryRaw,
            explanation:
              str(raw.expected_explanation) ??
              str(raw.explanation) ??
              str(raw.definition) ??
              "依据用户提供的独立口径核对结果，不从候选反推期望。"
          });
          return;
        }
        if (!isRecord(entryRaw)) return;
        const entry = { ...entryRaw };
        const id = str(entry.id) ?? `${suiteId}-${String(index + 1).padStart(3, "0")}`;
        const caseType =
          str(entry.case_type) ?? str(entry.type) ?? (Array.isArray(entry.turns) ? "multi_turn" : "single_turn");
        const normalized: Record<string, unknown> = {
          id,
          case_type: caseType,
          skill_version: entry.skill_version ?? defaultVersion,
          semantic_version: entry.semantic_version ?? "candidate"
        };
        if (caseType === "multi_turn") {
          const turns = recordList(entry.turns).map((turn, turnIndex) => ({
            turn_id: typeof turn.turn_id === "number" ? turn.turn_id : turnIndex + 1,
            user: str(turn.user) ?? str(turn.question) ?? str(turn.content) ?? ""
          }));
          normalized.turns = turns;
        } else {
          normalized.question = str(entry.question) ?? str(entry.text) ?? "";
        }
        normalized.explanation =
          str(entry.explanation) ??
          str(entry.expected) ??
          str(raw.expected_explanation) ??
          (str(entry.question) ? "依据用户提供的独立口径核对结果。" : "依据独立口径核对。");
        for (const key of ["expected_source", "trace_required", "notes", "skill_ref", "context_required", "tool_assertions"]) {
          if (entry[key] !== undefined) normalized[key] = entry[key];
        }
        cases.push(normalized);
      });
      const suite: Record<string, unknown> = {
        eval_schema_version: 1,
        kind: "eval_suite",
        suite_id: suiteId,
        domain,
        title: str(raw.title) ?? `${domain} 口径评测集`,
        cases
      };
      candidateText = toYaml(suite);
      ctx.changes.push({ item: "suite_id", action: "add", after: suiteId, reason: "生成 canonical v1 评测集" });
      ctx.changes.push({
        item: "cases",
        action: "add",
        after: cases.map((c) => c.id),
        reason: "按材料独立口径成题（已生成，未运行）"
      });
    } else if (input.intent !== "create" && baseParsed) {
      candidateText = originalText;
    } else if (input.intent === "create") {
      // 模板骨架（仅新建；更新/恢复缺可信原件不模板回填）
      ctx.draftRequired = true;
      const domain = str(raw.domain) ?? subjectName ?? targetLabel(target);
      const suiteId = str(raw.suite_id) ?? `${domain.replace(/[^A-Za-z0-9_]+/gu, "_")}_eval_v1`;
      const suite = {
        eval_schema_version: 1,
        kind: "eval_suite",
        suite_id: suiteId,
        domain,
        title: str(raw.title) ?? `${domain} 口径评测集`,
        cases: []
      };
      candidateText = toYaml(suite);
      api.finding("DRAFT_REQUIRED", "warning", "Eval 用例需宿主按 canonical v1 模板起草后回填 candidate 复核", {
        field: "candidate",
        checkId: "draft_required"
      });
      ctx.changes.push({ item: "cases", action: "add", reason: "模板骨架，待宿主起草用例" });
    }

    if (!candidateText) return;
    const parsed = safeParseYaml(candidateText);
    if (!parsed.ok) {
      api.finding("MISSING_FIELD", "blocking", `Eval YAML 解析失败：${parsed.message}`, {
        field: "candidate",
        checkId: "header"
      });
      return;
    }
    if (!isRecord(parsed.value)) {
      api.finding("MISSING_FIELD", "blocking", "Eval 顶层必须是映射", {
        field: "$",
        checkId: "header"
      });
      return;
    }
    const suite = parsed.value;
    if (!ctx.draftRequired) {
      if (suite.eval_schema_version !== 1 || typeof suite.eval_schema_version !== "number") {
        api.finding("MISSING_FIELD", "blocking", "eval_schema_version 必须为整数 1", {
          field: "eval_schema_version",
          checkId: "header"
        });
      }
      if (suite.kind !== "eval_suite") {
        api.finding("MISSING_FIELD", "blocking", "kind 必须为 eval_suite", {
          field: "kind",
          checkId: "header"
        });
      }
      if (!str(suite.suite_id)) {
        api.finding("MISSING_FIELD", "blocking", "suite_id 必须非空", {
          field: "suite_id",
          checkId: "header"
        });
      }
      if (!Array.isArray(suite.cases) || suite.cases.length === 0) {
        api.finding("MISSING_FIELD", "blocking", "cases 必须是非空数组", {
          field: "cases",
          checkId: "header"
        });
      }
    }
    const cases = recordList(suite.cases);
    const knownSkills = new Map<string, unknown>();
    for (const item of Array.isArray(raw.available_skills) ? raw.available_skills : []) {
      if (typeof item === "string") knownSkills.set(item, undefined);
      else if (isRecord(item) && str(item.name)) knownSkills.set(str(item.name)!, item.version);
    }
    const knownEvalCases = knownRefSet(materials, ["available_eval_cases", "eval_cases"]);
    const caseVersions = asRecord(raw.eval_case_versions ?? raw.available_eval_versions);
    const availableVersions = asRecord(raw.skill_versions);
    const expectedSkillVersion =
      str(raw.expected_skill_version) ??
      str(raw.target_skill_version) ??
      str(raw.skill_version_required);
    const seenIds = new Set<string>();
    for (const caseRec of cases) {
      const id = str(caseRec.id);
      if (!id) {
        api.finding("MISSING_FIELD", "blocking", "case 缺少 id", {
          field: "cases",
          checkId: "header"
        });
        continue;
      }
      if (seenIds.has(id)) {
        api.finding("MISSING_FIELD", "blocking", `case id 重复：${id}`, {
          field: `cases.${id}`,
          item: id,
          checkId: "header"
        });
      }
      seenIds.add(id);
      const caseType = caseRec.case_type;
      if (caseType === "single_turn") {
        if (!str(caseRec.question) || "turns" in caseRec) {
          api.finding("INVALID_SINGLE_TURN", "blocking", `single_turn 用例 ${id} 需要非空 question 且不得含 turns`, {
            field: `cases.${id}.question`,
            item: id,
            checkId: "single_turn"
          });
        }
      } else if (caseType === "multi_turn") {
        const turns = caseRec.turns;
        if (!Array.isArray(turns) || turns.length < 2) {
          api.finding("INVALID_TURNS", "blocking", `multi_turn 用例 ${id} 至少需要两轮`, {
            field: `cases.${id}.turns`,
            item: id,
            checkId: "turns"
          });
        } else {
          turns.forEach((turnRaw, index) => {
            const turn = asRecord(turnRaw);
            if (
              !isRecord(turnRaw) ||
              typeof turn.turn_id !== "number" ||
              !Number.isInteger(turn.turn_id) ||
              turn.turn_id !== index + 1 ||
              !str(turn.user)
            ) {
              api.finding(
                "INVALID_TURN",
                "blocking",
                `用例 ${id} 第 ${index + 1} 轮 turn_id 必须从 1 连续递增且 user 非空`,
                { field: `cases.${id}.turns[${index}]`, item: id, checkId: "turns" }
              );
            }
          });
        }
      } else {
        api.finding("INVALID_CASE_TYPE", "blocking", `用例 ${id} 的 case_type 仅允许 single_turn|multi_turn`, {
          field: `cases.${id}.case_type`,
          item: id,
          checkId: "case_type"
        });
      }
      // references
      const skillRef = str(caseRec.skill_ref) ?? str(caseRec.skill_name) ?? str(caseRec.skill);
      if (skillRef && knownSkills.size > 0 && !knownSkills.has(skillRef)) {
        api.finding("UNRESOLVED_REFERENCE", "blocking", `用例 ${id} 引用未知业务规程：${skillRef}`, {
          field: `cases.${id}.skill_ref`,
          item: id,
          checkId: "references"
        });
      }
      const contextRequired = asRecord(caseRec.context_required);
      const contextKeys = nonEmptyStrList(contextRequired.keys);
      const knownWiki = knownRefSet(materials, ["available_wiki_docs", "wiki_docs"]);
      for (const key of contextKeys) {
        if (knownWiki.size > 0 && !knownWiki.has(key) && !knownWiki.has(`${key}.md`)) {
          api.finding("UNRESOLVED_REFERENCE", "blocking", `用例 ${id} 引用未知 Wiki：${key}`, {
            field: `cases.${id}.context_required.keys`,
            item: id,
            checkId: "references"
          });
        }
      }
      if (knownEvalCases.size > 0 && skillRef && !knownEvalCases.has(id)) {
        // 仅约束 eval_cases 正向引用；此处不额外要求。
      }
      // skill_version
      const caseVersion = caseRec.skill_version;
      if (skillRef) {
        let referenceVersion: unknown;
        if (knownSkills.has(skillRef)) referenceVersion = knownSkills.get(skillRef);
        if (Object.prototype.hasOwnProperty.call(availableVersions, skillRef)) {
          referenceVersion = availableVersions[skillRef];
        }
        if (referenceVersion === null || referenceVersion === undefined || !str(referenceVersion)) {
          if (caseVersion === undefined || caseVersion === null || !str(caseVersion)) {
            api.finding(
              "UNCONFIRMED_SKILL_VERSION",
              "warning",
              `用例 ${id} 引用规程 ${skillRef} 但未确认版本`,
              { field: `cases.${id}.skill_version`, item: id, checkId: "skill_version" }
            );
          }
        } else if (str(caseVersion) && str(caseVersion) !== str(referenceVersion)) {
          api.finding(
            "SKILL_VERSION_MISMATCH",
            "blocking",
            `用例 ${id} 的 skill_version ${String(caseVersion)} 与规程 ${skillRef} 版本 ${String(referenceVersion)} 不一致`,
            { field: `cases.${id}.skill_version`, item: id, checkId: "skill_version" }
          );
        }
      }
      if (expectedSkillVersion) {
        if (caseVersion === undefined || caseVersion === null || !str(caseVersion)) {
          api.finding("UNCONFIRMED_SKILL_VERSION", "warning", `用例 ${id} 未声明 skill_version`, {
            field: `cases.${id}.skill_version`,
            item: id,
            checkId: "skill_version"
          });
        } else if (str(caseVersion) !== expectedSkillVersion) {
          api.finding(
            "SKILL_VERSION_MISMATCH",
            "blocking",
            `用例 ${id} 的 skill_version ${String(caseVersion)} 应为 ${expectedSkillVersion}`,
            { field: `cases.${id}.skill_version`, item: id, checkId: "skill_version" }
          );
        }
      }
      if (Object.prototype.hasOwnProperty.call(caseVersions, id)) {
        const version = caseVersions[id];
        if (version === null || version === undefined || !str(version)) {
          api.finding("UNCONFIRMED_SKILL_VERSION", "warning", `用例 ${id} 缺少版本声明`, {
            field: `cases.${id}.skill_version`,
            item: id,
            checkId: "skill_version"
          });
        }
      }
      if (!caseRec.id) continue;
      if (!caseRec.explanation) {
        api.finding("MISSING_FIELD", "blocking", `用例 ${id} 缺少 explanation`, {
          field: `cases.${id}.explanation`,
          item: id,
          checkId: "header"
        });
      }
      if (!evalCaseLooksChinese(caseRec)) {
        api.finding("MISSING_BODY_TEXT", "blocking", `用例 ${id} 的 question/explanation 须含中文`, {
          field: `cases.${id}`,
          item: id,
          checkId: "chinese_copy"
        });
      }
    }
    // changes baseline diff
    if (baseParsed) {
      const baseCases = recordList(baseParsed.cases);
      if (originalText === candidateText) {
        ctx.changes.push({ item: "cases", action: "keep", reason: "只复核，未改写候选" });
      } else {
        ctx.changes.push({
          item: "cases",
          action: "update",
          ...(ctx.canRead ? { before: baseCases.map((c) => c.id) } : {}),
          after: cases.map((c) => c.id),
          reason: "最小增量维护评测用例"
        });
      }
    }
    ctx.extra.evalCandidate = candidateText;
  });
}

// ─── table_scope（仅编排，只列增删项，不生成语义） ──────────────────────────────

function handleTableScope(
  ctx: ExecContext,
  input: AuthorInput,
  target: NormalizedTarget,
  materials: MaterialView
): void {
  const raw = materials.raw ?? {};
  const connectionId = target.connectionId ?? "";
  if (!connectionId) {
    ctx.inputGaps.push("connection_id");
    ctx.changes.push({ item: "target", action: "skip", reason: "缺少连接定位符" });
    return;
  }
  function parseTableList(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        const parsed = safeParseYaml(trimmed);
        if (parsed.ok) {
          if (Array.isArray(parsed.value)) return parseTableList(parsed.value);
          if (isRecord(parsed.value)) {
            return parseTableList(parsed.value.enabledTables ?? parsed.value.enabled_tables);
          }
        }
      }
      return trimmed
        .split(/[\n,，]/u)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (!Array.isArray(value)) return undefined;
    return value.filter((item): item is string => typeof item === "string").map((s) => s.trim()).filter(Boolean);
  }
  const desiredRaw =
    parseTableList(target.tables) ??
    parseTableList(raw.enabled_tables) ??
    parseTableList(raw.tables) ??
    parseTableList(raw.desired_enabled_tables) ??
    parseTableList(candidateAsText(input.candidate, "table_scope").text);
  const schemaFilter = target.schema ?? firstStr(raw, ["schema", "schema_name"]);
  const normalizeTable = (entry: string): string => {
    if (entry.includes(".")) return entry;
    return schemaFilter ? `${schemaFilter}.${entry}` : entry;
  };
  let desired: string[] | undefined;
  if (desiredRaw) {
    for (const entry of desiredRaw) {
      if (hasWildcard(entry)) {
        ctx.inputGaps.push("tables");
        ctx.changes.push({
          item: entry,
          action: "skip",
          reason: "表范围禁止 * 或正则通配"
        });
        ctx.extra.tableScopeCandidate = undefined;
        return;
      }
    }
    desired = unique(desiredRaw.map(normalizeTable));
  }
  const currentRaw =
    parseTableList(raw.current_enabled_tables) ??
    parseTableList(raw.current_tables) ??
    parseTableList(
      isRecord(raw.current) ? raw.current.enabledTables ?? raw.current.enabled_tables : raw.current
    ) ??
    parseTableList(target.raw.current_enabled_tables);
  let current: string[] | undefined = currentRaw ? unique(currentRaw.map(normalizeTable)) : undefined;
  if (!current) {
    const originalTables = originalTableScopeTables(ctx.original);
    if (originalTables) current = unique(originalTables.map(normalizeTable));
  }
  const removeSchema = target.removeSchema ?? firstStr(raw, ["remove_schema", "removeSchema"]);
  if (!desired && !removeSchema) {
    if (current) {
      desired = current;
    } else {
      ctx.inputGaps.push("tables");
      ctx.changes.push({ item: "tables", action: "skip", reason: "缺少目标表范围或 removeSchema" });
      return;
    }
  }
  if (removeSchema) {
    if (hasWildcard(removeSchema)) {
      ctx.inputGaps.push("remove_schema");
      ctx.changes.push({ item: removeSchema, action: "skip", reason: "Schema 禁止通配" });
      return;
    }
    ctx.changes.push({
      item: `removeSchema:${removeSchema}`,
      action: "remove",
      ...(ctx.canRead ? { before: removeSchema } : {}),
      reason: "仅移除 ktx.yaml 中该 Schema，不删除语义文件"
    });
    ctx.extra.tableScopeCandidate = JSON.stringify({ connectionId, removeSchema });
    return;
  }
  const desiredList = desired ?? [];
  const currentList = current ?? [];
  const currentSet = new Set(currentList);
  const desiredSet = new Set(desiredList);
  for (const table of desiredList) {
    if (currentSet.has(table)) {
      ctx.changes.push({ item: table, action: "keep", after: table, reason: "保持启用" });
    } else {
      ctx.changes.push({ item: table, action: "add", after: table, reason: "新增启用表" });
    }
  }
  for (const table of currentList) {
    if (!desiredSet.has(table)) {
      ctx.changes.push({
        item: table,
        action: "remove",
        ...(ctx.canRead ? { before: table } : {}),
        reason: "从启用表范围移除"
      });
    }
  }
  ctx.extra.tableScopeCandidate = JSON.stringify({ connectionId, enabledTables: desiredList });
  if (table_scope_hasNoopReason(ctx)) {
    // 仅保留变更项
  }
}

function table_scope_hasNoopReason(ctx: ExecContext): boolean {
  return ctx.changes.length === 0;
}

// ─── 编排、组合检查与依赖检查 ─────────────────────────────────────────────────

function dependencyStatuses(materials: MaterialView): Map<string, string> | undefined {
  const depsRaw = materials.raw?.dependencies ?? materials.raw?.dependency_statuses;
  const map = new Map<string, string>();
  if (isRecord(depsRaw)) {
    for (const [key, value] of Object.entries(depsRaw)) {
      if (typeof value === "string") map.set(key, value);
      else if (isRecord(value) && typeof value.status === "string") map.set(key, value.status);
    }
    return map;
  }
  if (Array.isArray(depsRaw)) {
    for (const item of depsRaw) {
      if (typeof item === "string") map.set(item, "ready");
      else if (isRecord(item)) {
        const name = firstStr(item, ["id", "name", "target"]);
        const status = firstStr(item, ["status", "state"]);
        if (name && status) map.set(name, status);
      }
    }
    return map;
  }
  return undefined;
}

function evaluateDependencies(
  target: NormalizedTarget,
  materials: MaterialView
): { blocked: false } | { blocked: true; denied: boolean; message: string } {
  const raw = materials.raw ?? {};
  if (
    target.raw.blocked_by_denied === true ||
    target.raw.dependencies_denied === true ||
    raw.dependency_denied === true ||
    raw.blocked_by_denied === true
  ) {
    return { blocked: true, denied: true, message: "依赖目标被拒绝，附属草稿同标 denied" };
  }
  if (raw.dependency_blocked === true || raw.blocked === true) {
    return { blocked: true, denied: false, message: "依赖前置未就绪，阻断相依子项" };
  }
  if (target.dependsOn.length > 0) {
    const statuses = dependencyStatuses(materials);
    if (!statuses) {
      return { blocked: true, denied: false, message: "缺少前置依赖状态，暂不能确认依赖闭包" };
    }
    for (const dep of target.dependsOn) {
      const key =
        typeof dep === "string"
          ? dep
          : isRecord(dep)
            ? firstStr(dep, ["id", "name", "target", "kind"])
            : undefined;
      if (!key) continue;
      let status = statuses.get(key);
      if (!status && isRecord(dep)) status = firstStr(dep, ["status", "state"]);
      if (!status) {
        return { blocked: true, denied: false, message: `缺少依赖 ${key} 的状态` };
      }
      const lower = status.toLowerCase();
      if (lower === "denied") {
        return { blocked: true, denied: true, message: `依赖 ${key} 被拒绝` };
      }
      if (!["ready", "passed", "ok", "satisfied", "done"].includes(lower)) {
        return { blocked: true, denied: false, message: `依赖 ${key} 尚未就绪（${status}）` };
      }
    }
  }
  if (target.kind === "procedure" || target.kind === "eval") {
    if (!target.hasSubject) {
      return { blocked: true, denied: false, message: "procedure/eval 必须绑定已获准的 semantic 或 wiki 目标" };
    }
    if (raw.subject_denied === true) {
      return { blocked: true, denied: true, message: "绑定的治理目标被拒绝" };
    }
    if (raw.subject_unresolved === true || raw.subject_blocked === true) {
      return { blocked: true, denied: false, message: "绑定的治理目标尚未解析或受阻" };
    }
  }
  return { blocked: false };
}

function inspectTableScopeMaterial(
  target: NormalizedTarget,
  materials: MaterialView,
  input: AuthorInput,
  original: OriginalView
): { wildcard?: string; missing?: boolean } {
  const raw = materials.raw ?? {};
  const collect = (value: unknown): string[] => {
    if (typeof value === "string") return value.split(/[\n,，]/u).map((s) => s.trim()).filter(Boolean);
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === "string").map((s) => s.trim()).filter(Boolean);
    }
    return [];
  };
  const desired = [
    ...collect(target.tables),
    ...collect(raw.enabled_tables),
    ...collect(raw.tables),
    ...collect(raw.desired_enabled_tables)
  ];
  for (const entry of desired) {
    if (hasWildcard(entry)) return { wildcard: entry };
  }
  const removeSchema = target.removeSchema ?? firstStr(raw, ["remove_schema", "removeSchema"]);
  if (removeSchema && hasWildcard(removeSchema)) return { wildcard: removeSchema };
  const current = [
    ...collect(raw.current_enabled_tables),
    ...collect(raw.current_tables),
    ...collect(isRecord(raw.current) ? raw.current.enabledTables ?? raw.current.enabled_tables : raw.current),
    ...collect(originalTableScopeTables(original))
  ];
  const hasDesired = target.tables !== undefined || desired.length > 0 || Boolean(removeSchema);
  const candText = candidateAsText(input.candidate, "table_scope").text;
  const hasCand = Boolean(candText && candText.trim());
  if (!hasDesired && current.length === 0 && !hasCand) {
    return { missing: true };
  }
  return {};
}

function stepsSkippedCount(ctx: ExecContext, stepIds: AuthorStepId[]): void {
  const existing = new Set(ctx.steps.map((step) => step.step_id));
  for (const stepId of stepIds) {
    if (!existing.has(stepId)) skipStep(ctx, stepId, "前置检查未通过或目标不适用");
  }
}

function findingSortKey(finding: AuthorFinding): string {
  const severityRank = finding.severity === "blocking" ? "0" : finding.severity === "warning" ? "1" : "2";
  return [severityRank, finding.field ?? "", finding.rule_id, finding.code, finding.message].join("\u0000");
}

function finalizeResult(
  ctx: ExecContext,
  input: AuthorInput,
  target: NormalizedTarget,
  candidate: string | undefined
): AuthorResult {
  const findings = unique(ctx.findings).sort((a, b) => {
    const ka = findingSortKey(a);
    const kb = findingSortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  let status: AuthorStatus;
  if (ctx.denied) {
    status = "denied";
  } else if (ctx.inputGaps.length > 0) {
    status = "needs_input";
  } else if (ctx.anyUnavailable) {
    status = "unavailable";
  } else if (findings.length > 0 || ctx.draftRequired || ctx.originalUnverified) {
    status = "needs_review";
  } else if (ctx.steps.some((step) => step.result === "passed") && candidate !== undefined) {
    status = "ready";
  } else {
    status = "needs_review";
  }

  if (status === "denied" || status === "unavailable") {
    candidate = undefined;
  }

  let changes = ctx.changes;
  if (status === "denied" || status === "unavailable") {
    changes = [];
  }
  if (!ctx.canRead) {
    changes = changes.map((change) => {
      const next: AuthorChange = { item: change.item, action: change.action };
      if (change.field !== undefined) next.field = change.field;
      if (change.action !== "remove" && change.after !== undefined) next.after = change.after;
      if (change.reason !== undefined) next.reason = change.reason;
      return next;
    });
  }
  // 稳定排序 changes（按 item、action、field）
  changes = [...changes].sort((a, b) => {
    const ka = `${a.item}\u0000${a.action}\u0000${a.field ?? ""}`;
    const kb = `${b.item}\u0000${b.action}\u0000${b.field ?? ""}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  const steps = [...ctx.steps].sort(
    (a, b) => STEP_IDS.indexOf(a.step_id) - STEP_IDS.indexOf(b.step_id)
  );
  let nextStep: AuthorNextStep;
  switch (status) {
    case "ready": {
      const tool = previewToolFor(target.kind);
      if (ctx.preview || !tool) nextStep = { action: "none" };
      else nextStep = { action: "preview", tool };
      break;
    }
    case "needs_input":
      nextStep = {
        action: "clarify",
        missing: ctx.inputGaps.length > 0 ? unique(ctx.inputGaps) : ["materials"]
      };
      break;
    case "needs_review": {
      if (ctx.draftRequired) {
        nextStep = { action: "draft_and_reverify", missing: ["candidate"] };
      } else if (ctx.originalUnverified) {
        const missing = unique(
          findings
            .filter((finding) => finding.code === "ORIGINAL_UNVERIFIED" && finding.field)
            .map((finding) => finding.field!)
        );
        nextStep = { action: "clarify", missing: missing.length > 0 ? missing : ["base_version"] };
      } else if (findings.some(f => f.code === "NO_RULES") && !findings.some(f => f.severity === "blocking")) {
        nextStep = { action: "clarify", missing: ["materials"] };
      } else {
        nextStep = { action: "fix_candidate" };
      }
      break;
    }
    case "unavailable":
      nextStep = { action: "retry" };
      break;
    case "denied":
    default:
      nextStep = { action: "none" };
      break;
  }

  const checksApplied = steps.reduce((sum, step) => sum + step.checks_applied, 0);
  const result: AuthorResult = {
    status,
    ...(candidate !== undefined ? { candidate } : {}),
    changes,
    findings,
    next_step: nextStep,
    authoring: {
      revision: authorRevision(),
      rules_digest: rulesDigest(),
      steps,
      status,
      checks_applied: checksApplied,
      ...(ctx.verification && status !== "denied" && status !== "unavailable"
        ? { verification: ctx.verification } : {}),
      candidate_digest: candidateDigestOf(candidate),
      findings_total: findings.length
    }
  };
  return result;
}

function unavailableRulesResult(): AuthorResult {
  const steps: AuthorStep[] = STEP_IDS.map((stepId) => ({
    step_id: stepId,
    rules_digest: "unavailable",
    result: "unavailable" as const,
    checks_applied: 0,
    findings_count: stepId === "orchestrate" ? 1 : 0,
    duration_ms: 0,
    failure_category: "rule_set_empty"
  }));
  const findings: AuthorFinding[] = [
    {
      code: "RULE_SET_EMPTY",
      severity: "blocking",
      rule_id: "bundle_check.finding_codes",
      field: "rules",
      message: `作者规则清单不可用：${RULES_VALIDATION.ok ? "unknown" : RULES_VALIDATION.reason}`
    }
  ];
  return {
    status: "unavailable",
    changes: [],
    findings,
    next_step: { action: "retry" },
    authoring: {
      revision: "unavailable",
      rules_digest: "unavailable",
      steps,
      status: "unavailable",
      checks_applied: 0,
      candidate_digest: sha256(""),
      findings_total: 1
    }
  };
}

function emptyUnavailableStep(ctx: ExecContext, stepId: AuthorStepId, message: string): void {
  ctx.anyUnavailable = true;
  pushFinding(ctx, {
    code: "RULE_SET_EMPTY",
    severity: "blocking",
    rule_id: `${stepId}.rule_set`,
    message
  });
  ctx.steps.push({
    step_id: stepId,
    rules_digest: rulesDigest(),
    result: "unavailable",
    checks_applied: 0,
    findings_count: 1,
    duration_ms: 0,
    failure_category: "rule_set_empty"
  });
}

// ─── 唯一入口 ─────────────────────────────────────────────────────────────────

export function executeAuthoring(input: AuthorInput): AuthorResult {
  if (!RULES_VALIDATION.ok) return unavailableRulesResult();

  const safeInput: AuthorInput = {
    intent: typeof input?.intent === "string" ? input.intent.trim() : "",
    target: isRecord(input?.target) ? input.target : {},
    ...(input?.materials !== undefined ? { materials: input.materials } : {}),
    ...(input?.candidate !== undefined ? { candidate: input.candidate } : {}),
    ...(input?.base_version !== undefined ? { base_version: input.base_version } : {}),
    ...(input?.original !== undefined ? { original: input.original } : {}),
    ...(input?.restore !== undefined ? { restore: input.restore } : {}),
    ...(input?.preview !== undefined ? { preview: input.preview } : {})
  };
  const intentValid = ["create", "update", "review"].includes(safeInput.intent);
  const materials = readMaterials(safeInput.materials);
  const rawTarget = safeInput.target;
  const normResult = normalizeTarget(rawTarget);
  const norm = normResult.target;
  const placeholder: NormalizedTarget = norm ?? {
    kind: "semantic",
    raw: rawTarget,
    hasSubject: false,
    dependsOn: []
  };
  const ctx = createContext(safeInput, placeholder, materials);
  const candInfo = candidateAsText(safeInput.candidate, norm?.kind ?? "semantic");

  runStep(ctx, "orchestrate", (api) => {
    api.note("intent");
    if (!intentValid) {
      api.finding("INVALID_INTENT", "blocking", "intent 仅允许 create|update|review", {
        field: "intent",
        checkId: "intent",
        gap: "intent"
      });
    }
    api.note("target_kind");
    api.note("target_scope");
    if (normResult.error) {
      api.finding("INVALID_TARGET", "blocking", normResult.error, {
        field: "target",
        checkId: "target_kind",
        gap: "target"
      });
    }
    for (const gap of normResult.gaps) {
      api.finding("INVALID_TARGET", "blocking", `目标缺少必填定位符：${gap}`, {
        field: gap,
        checkId: "target_scope",
        gap
      });
    }
    api.note("author_selection");
    if (norm) {
      const selectionNote =
        norm.kind === "table_scope"
          ? "仅编排表范围增删，不生成语义或 Wiki"
          : norm.kind === "procedure" || norm.kind === "eval"
            ? "绑定已获准治理目标，仅产出草稿"
            : `选择 ${norm.kind} 作者与复核`;
      void selectionNote;
    }
    if (norm?.kind === "table_scope") {
      const inspect = inspectTableScopeMaterial(norm, materials, safeInput, ctx.original);
      if (inspect.wildcard) {
        api.finding("INVALID_TARGET", "blocking", `表范围禁止 * 或正则通配：${inspect.wildcard}`, {
          field: "tables",
          item: inspect.wildcard,
          checkId: "target_scope",
          gap: "tables"
        });
      } else if (inspect.missing) {
        api.finding("INVALID_TARGET", "blocking", "表范围目标缺少 tables/enabled_tables 或 removeSchema", {
          field: "tables",
          checkId: "target_scope",
          gap: "tables"
        });
      }
    }
    api.note("dependency");
    const dep = evaluateDependencies(placeholder, materials);
    if (dep.blocked) {
      if (dep.denied) ctx.denied = true;
      api.finding("DEPENDENCY_BLOCKED", "blocking", dep.message, {
        field: "dependency",
        checkId: "dependency",
        ...(dep.denied ? {} : { gap: "dependency" })
      });
    }
    api.note("original_verification");
    const candProvided = safeInput.candidate !== undefined && safeInput.candidate !== null;
    const version = ctx.version;
    const originalForTarget = norm
      ? hasTrustedOriginalForTarget(norm.kind, ctx.original)
      : ctx.original.trusted;
    if (version.provided && version.error) {
      ctx.originalUnverified = true;
      api.finding("ORIGINAL_UNVERIFIED", "blocking", `原件无法核实：${version.error}`, {
        field: "base_version",
        checkId: "original_verification"
      });
    }
    // 恢复引用的是目标历史版本，当前版本由写工具另行校验。
    if (!ctx.restore && originalVersionConflict(version, ctx.original, norm?.kind)) {
      ctx.originalUnverified = true;
      api.finding(
        "ORIGINAL_UNVERIFIED",
        "blocking",
        "版本冲突：可信原件版本与 base_version 不一致，无法核实存量差异",
        { field: "base_version", checkId: "original_verification" }
      );
    }
    if (norm && norm.kind !== "table_scope") {
      if (ctx.restore) {
        if (!candProvided) {
          ctx.originalUnverified = true;
          api.finding(
            "ORIGINAL_UNVERIFIED",
            "blocking",
            "历史恢复缺少目标历史快照，待核",
            { field: "candidate", checkId: "original_verification" }
          );
        }
        if (!originalForTarget) {
          ctx.originalUnverified = true;
          api.finding(
            "ORIGINAL_UNVERIFIED",
            "blocking",
            "历史恢复缺少当前可信原件，待核",
            { field: "original", checkId: "original_verification" }
          );
        }
      } else {
        if (version.provided && !version.error && !originalForTarget) {
          ctx.originalUnverified = true;
          api.finding(
            "ORIGINAL_UNVERIFIED",
            "blocking",
            safeInput.intent === "review"
              ? "存量差异缺少由服务端取回的可信原件，无法核实；不生成覆盖计划。如为起草新草稿（含业务规程、Eval），请改用 intent=create 并把已确认依据放进 materials，不要用 intent=review 搭配 candidate/base_version 起草。"
              : "存量差异缺少由服务端取回的可信原件，无法核实；不生成覆盖计划",
            { field: "original", checkId: "original_verification" }
          );
        } else if (safeInput.intent === "review" && !candProvided && !originalForTarget && !version.provided) {
          ctx.originalUnverified = true;
          api.finding(
            "ORIGINAL_UNVERIFIED",
            "blocking",
            "复核缺少候选或服务端可信原件，只能给出待核建议。如为起草新草稿（含业务规程、Eval），请改用 intent=create 并把已确认依据放进 materials。",
            { field: "original", checkId: "original_verification" }
          );
        } else if (safeInput.intent === "update" && !originalForTarget && !version.provided) {
          ctx.originalUnverified = true;
          api.finding(
            "ORIGINAL_UNVERIFIED",
            "blocking",
            "更新既有对象需要服务端可信原件；无法确认存量时不生成覆盖计划",
            { field: "original", checkId: "original_verification" }
          );
        } else if (safeInput.intent === "create") {
          const markedExisting =
            rawTarget.existing === true || rawTarget.exists === true || materials.raw?.existing === true;
          // 语义 create：物理 Manifest 只是新增 overlay 的前提，不算同名语义定义；
          // 仅当服务端可信原件中已存在 overlay 时判定已存在同名对象。
          const existingForCreate =
            norm.kind === "semantic" ? Boolean(ctx.original.overlayYaml) : originalForTarget;
          if (existingForCreate || markedExisting) {
            ctx.originalUnverified = true;
            api.finding(
              "ORIGINAL_UNVERIFIED",
              "blocking",
              "同名对象已存在，应转入存量核对，不得以新增覆盖",
              { field: "target.existing", checkId: "original_verification" }
            );
          }
        }
      }
    }
    if (candInfo.error && candProvided && norm?.kind !== "table_scope") {
      // 非法 candidate 交由对应作者归一处理，避免与作者检查重复。
    }
  });

  if (ctx.denied) {
    skipStep(ctx, "semantic_author", "目标被拒绝，不探查不执行作者");
    skipStep(ctx, "semantic_review", "目标被拒绝，不探查不执行作者");
    skipStep(ctx, "wiki_author", "目标被拒绝，不探查不执行作者");
    skipStep(ctx, "procedure_author", "目标被拒绝，不探查不执行作者");
    skipStep(ctx, "eval_author", "目标被拒绝，不探查不执行作者");
    skipStep(ctx, "bundle_check", "目标被拒绝，不执行组合检查");
    skipStep(ctx, "dependency_check", "目标被拒绝，不执行依赖检查");
    return finalizeResult(ctx, safeInput, placeholder, undefined);
  }

  const targetUsable =
    intentValid && !normResult.error && normResult.gaps.length === 0 && Boolean(norm);
  if (!targetUsable || !norm) {
    const reason = !intentValid
      ? "意图非法，未执行作者"
      : normResult.error ?? "目标定位符不完整，未执行作者";
    stepsSkippedCount(ctx, [
      "semantic_author",
      "semantic_review",
      "wiki_author",
      "procedure_author",
      "eval_author",
      "bundle_check",
      "dependency_check"
    ]);
    for (const step of ctx.steps) {
      if (step.result === "skipped" && step.reason === "前置检查未通过或目标不适用") {
        step.reason = reason;
      }
    }
    return finalizeResult(ctx, safeInput, placeholder, undefined);
  }

  const target = norm;
  let candidate: string | undefined;

  const reviewWithoutSource =
    safeInput.intent === "review" &&
    (safeInput.candidate === undefined || safeInput.candidate === null) &&
    !hasTrustedOriginalForTarget(target.kind, ctx.original) &&
    target.kind !== "table_scope";
  if (reviewWithoutSource) {
    stepsSkippedCount(ctx, [
      "semantic_author",
      "semantic_review",
      "wiki_author",
      "procedure_author",
      "eval_author",
      "bundle_check",
      "dependency_check"
    ]);
    for (const stepRecord of ctx.steps) {
      if (stepRecord.result === "skipped" && stepRecord.reason === "前置检查未通过或目标不适用") {
        stepRecord.reason = "复核缺少候选或可信原件，不生成候选";
      }
    }
    return finalizeResult(ctx, safeInput, target, undefined);
  }

  switch (target.kind) {
    case "table_scope": {
      handleTableScope(ctx, safeInput, target, materials);
      skipStep(ctx, "semantic_author", "仅表范围任务，不生成语义");
      skipStep(ctx, "semantic_review", "仅表范围任务，不生成语义");
      skipStep(ctx, "wiki_author", "未请求 Wiki 作者");
      skipStep(ctx, "procedure_author", "未请求业务规程作者");
      skipStep(ctx, "eval_author", "未请求 Eval 作者");
      skipStep(ctx, "bundle_check", "仅表范围，无跨资产组合");
      skipStep(ctx, "dependency_check", "仅表范围，无跨目标依赖");
      candidate =
        typeof ctx.extra.tableScopeCandidate === "string"
          ? ctx.extra.tableScopeCandidate
          : undefined;
      break;
    }
    case "semantic":
    case "manifest": {
      handleSemanticTarget(ctx, safeInput, target, materials);
      skipStep(ctx, "wiki_author", "未请求 Wiki 作者（目标类型为语义）");
      skipStep(ctx, "procedure_author", "未请求业务规程作者（目标类型为语义）");
      skipStep(ctx, "eval_author", "未请求 Eval 作者（目标类型为语义）");
      skipStep(ctx, "bundle_check", "单语义目标，无跨资产组合");
      if (target.dependsOn.length > 0) {
        runStep(ctx, "dependency_check", (api) => {
          api.note("dependency_presence");
          api.note("subject_binding");
          const dep = evaluateDependencies(target, materials);
          if (dep.blocked) {
            api.finding("DEPENDENCY_BLOCKED", "blocking", dep.message, {
              field: "dependency",
              checkId: "dependency_presence",
              ...(dep.denied ? {} : { gap: "dependency" })
            });
          }
        });
      } else {
        skipStep(ctx, "dependency_check", "无跨目标依赖");
      }
      candidate =
        typeof ctx.extra.semanticCandidate === "string"
          ? ctx.extra.semanticCandidate
          : candInfo.provided
            ? candInfo.text
            : undefined;
      break;
    }
    case "wiki": {
      handleWikiTarget(ctx, safeInput, target, materials);
      skipStep(ctx, "semantic_author", "仅 Wiki 请求，不生成语义");
      skipStep(ctx, "semantic_review", "仅 Wiki 请求，不复核语义");
      skipStep(ctx, "procedure_author", "未请求业务规程作者（目标类型为 Wiki）");
      skipStep(ctx, "eval_author", "未请求 Eval 作者（目标类型为 Wiki）");
      skipStep(ctx, "bundle_check", "单 Wiki 目标，无跨资产组合");
      if (target.dependsOn.length > 0) {
        runStep(ctx, "dependency_check", (api) => {
          api.note("dependency_presence");
          api.note("subject_binding");
          const dep = evaluateDependencies(target, materials);
          if (dep.blocked) {
            api.finding("DEPENDENCY_BLOCKED", "blocking", dep.message, {
              field: "dependency",
              checkId: "dependency_presence",
              ...(dep.denied ? {} : { gap: "dependency" })
            });
          }
        });
      } else {
        skipStep(ctx, "dependency_check", "无跨目标依赖");
      }
      candidate =
        typeof ctx.extra.wikiCandidate === "string"
          ? ctx.extra.wikiCandidate
          : candInfo.provided
            ? candInfo.text
            : undefined;
      break;
    }
    case "procedure":
    case "eval": {
      skipStep(ctx, "semantic_author", "仅绑定已获准语义目标，不重写语义");
      skipStep(ctx, "semantic_review", "仅绑定已获准语义目标，不重写语义");
      skipStep(ctx, "wiki_author", "未请求 Wiki 作者");
      if (target.kind === "procedure") {
        handleProcedureTarget(ctx, safeInput, target, materials);
        skipStep(ctx, "eval_author", "未请求 Eval 作者");
        candidate =
          typeof ctx.extra.procedureCandidate === "string"
            ? ctx.extra.procedureCandidate
            : candInfo.provided
              ? candInfo.text
              : undefined;
      } else {
        skipStep(ctx, "procedure_author", "未请求业务规程作者");
        handleEvalTarget(ctx, safeInput, target, materials);
        candidate =
          typeof ctx.extra.evalCandidate === "string"
            ? ctx.extra.evalCandidate
            : candInfo.provided
              ? candInfo.text
              : undefined;
      }
      const primaryCandidate = candidate;
      runStep(ctx, "bundle_check", (api) => {
        api.note("candidate_present");
        api.note("default_acl");
        api.note("unrequested_authors");
        api.note("reference_closure");
        api.note("finding_codes");
        api.note("draft_required");
        if (ctx.draftRequired) {
          if (!hasFinding(ctx, "DRAFT_REQUIRED")) {
            api.finding("DRAFT_REQUIRED", "warning", "宿主需按固定模板起草正文并回填 candidate", {
              field: "candidate",
              checkId: "draft_required"
            });
          }
          return;
        }
        if (!primaryCandidate) {
          api.finding("DRAFT_REQUIRED", "warning", "缺少可核对的组合候选", {
            field: "candidate",
            checkId: "candidate_present"
          });
          return;
        }
        // 新规程无读者 / 新 Wiki 私有（组合权限默认值）
        if (target.kind === "procedure") {
          const split = splitMarkdown(primaryCandidate);
          if (split.ok && !hasTrustedOriginalForTarget("procedure", ctx.original)) {
            if (split.frontmatter.status !== "draft") {
              api.finding("DRAFT_STATUS_REQUIRED", "blocking", "新规程草稿必须 status: draft", {
                field: "frontmatter.status",
                checkId: "default_acl"
              });
            }
            if (
              !Array.isArray(split.frontmatter.roles_allowed) ||
              split.frontmatter.roles_allowed.length > 0
            ) {
              api.finding("DRAFT_STATUS_REQUIRED", "blocking", "新规程草稿 roles_allowed 必须为空数组", {
                field: "frontmatter.roles_allowed",
                checkId: "default_acl"
              });
            }
          }
        }
        // 未请求作者零执行
        const unexpected = ctx.steps.filter(
          (step) =>
            ["semantic_author", "semantic_review", "wiki_author", "procedure_author", "eval_author"].includes(
              step.step_id
            ) &&
            step.step_id !== (target.kind === "procedure" ? "procedure_author" : "eval_author") &&
            step.result === "passed"
        );
        if (unexpected.length > 0) {
          api.finding("UNSUPPORTED_AUTHOR", "blocking", "未请求的作者被意外执行", {
            field: "authoring.steps",
            checkId: "unrequested_authors"
          });
        }
        if (hasFinding(ctx, "RULE_SET_EMPTY")) {
          api.finding("RULE_SET_EMPTY", "blocking", "规则集为空，不得记通过", {
            field: "rules",
            checkId: "finding_codes"
          });
        }
        const dep = evaluateDependencies(target, materials);
        if (dep.blocked) {
          api.finding("DEPENDENCY_BLOCKED", "blocking", dep.message, {
            field: "dependency",
            checkId: "reference_closure",
            ...(dep.denied ? {} : { gap: "dependency" })
          });
        }
      });
      runStep(ctx, "dependency_check", (api) => {
        api.note("dependency_presence");
        api.note("subject_binding");
        const dep = evaluateDependencies(target, materials);
        if (dep.blocked) {
          if (dep.denied) ctx.denied = true;
          api.finding("DEPENDENCY_BLOCKED", "blocking", dep.message, {
            field: "dependency",
            checkId: "dependency_presence",
            ...(dep.denied ? {} : { gap: "dependency" })
          });
        }
        if (!target.hasSubject) {
          api.finding(
            "DEPENDENCY_BLOCKED",
            "blocking",
            "procedure/eval 必须绑定已获准的 semantic 或 wiki 目标",
            { field: "subject", checkId: "subject_binding", gap: "subject" }
          );
        } else if (target.subjectKind === "semantic") {
          if (!target.subjectConnectionId || !target.subjectSchema || !target.subjectTable) {
            api.finding("DEPENDENCY_BLOCKED", "blocking", "绑定的 semantic 目标定位符不完整", {
              field: "subject",
              checkId: "subject_binding",
              gap: "subject"
            });
          }
        } else if (target.subjectKind === "wiki" && !target.subjectWikiKey) {
          api.finding("DEPENDENCY_BLOCKED", "blocking", "绑定的 wiki 目标缺少 wiki_key", {
            field: "subject",
            checkId: "subject_binding",
            gap: "subject"
          });
        }
      });
      break;
    }
  }

  if (ctx.denied) candidate = undefined;
  return finalizeResult(ctx, safeInput, target, candidate);
}

// 保留：确保空规则步骤可被测试验证（仅内部使用）。
void emptyUnavailableStep;
