import { z } from "zod";

export const METRIC_SCHEMA_VERSION = "1.0" as const;

/**
 * Canonical metric YAML version is the string `"1.0"`.
 * Legacy documents written before the contract fix used the numeric `1`;
 * they remain readable, but every write normalizes back to `"1.0"`.
 */
export const MetricSchemaVersionSchema = z.preprocess(
  (value) => (value === 1 || value === "1" ? METRIC_SCHEMA_VERSION : value),
  z.literal(METRIC_SCHEMA_VERSION)
);

export const METRIC_DOMAIN_RE = /^[a-z][a-z0-9_-]{0,47}$/;
export const METRIC_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;

export const METRIC_GOVERNANCE_STATUSES = ["draft", "certified", "deprecated"] as const;
export type MetricGovernanceStatus = (typeof METRIC_GOVERNANCE_STATUSES)[number];

export const METRIC_BINDING_STATUSES = ["unbound", "partial", "bound"] as const;
export type MetricBindingStatus = (typeof METRIC_BINDING_STATUSES)[number];

export const METRIC_TYPES = [
  "additive",
  "ratio",
  "distinct_count",
  "derived",
  "non_additive"
] as const;
export type MetricType = (typeof METRIC_TYPES)[number];

export const METRIC_DATATYPES = ["Decimal", "Integer", "Float"] as const;
export type MetricDatatype = (typeof METRIC_DATATYPES)[number];

export const METRIC_FORMAT_TYPES = ["number", "currency", "percentage"] as const;
export type MetricFormatType = (typeof METRIC_FORMAT_TYPES)[number];

function optionalTrimmedString(maxLength: number) {
  return z
    .string()
    .trim()
    .max(maxLength)
    .nullish()
    .transform((value) => (value && value.length > 0 ? value : undefined));
}

const MULTI_STATEMENT_SEMICOLON_RE = /;(?=\s*\S)/;

/**
 * Phase 1 SQL expression guard (Spec 01 O2 = A):
 * non-empty, <= 2000 chars, and no multi-statement semicolons.
 */
export function isValidMetricExpressionSql(sql: string): boolean {
  const trimmed = sql.trim();
  if (!trimmed || trimmed.length > 2000) return false;
  if (MULTI_STATEMENT_SEMICOLON_RE.test(trimmed)) return false;
  return true;
}

export function normalizeSynonyms(items: readonly string[] | undefined): string[] {
  if (!items || items.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function normalizeStringList(items: readonly string[] | undefined): string[] {
  if (!items || items.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export const MetricGovernanceSchema = z.object({
  status: z.enum(METRIC_GOVERNANCE_STATUSES).default("draft"),
  owner: z.string().trim().min(1, "负责人不能为空").max(120, "负责人长度不能超过 120 字符"),
  department: optionalTrimmedString(120),
  effective_from: optionalTrimmedString(64),
  deprecated_reason: optionalTrimmedString(500),
  replaced_by: optionalTrimmedString(120),
  updated_at: optionalTrimmedString(64),
  updated_by: optionalTrimmedString(120)
});

export const MetricExpressionSchema = z.object({
  sql: z.string().trim().min(1, "SQL 表达式不能为空").max(2000, "SQL 表达式不能超过 2000 字符"),
  dialect: z.string().trim().max(64).optional()
});

export const MetricBindingSchema = z
  .object({
    status: z.enum(METRIC_BINDING_STATUSES).default("unbound"),
    connection: z.string().trim().max(128).optional(),
    source: z.string().trim().max(256).optional(),
    measure_ref: z.string().trim().max(128).optional(),
    expression: MetricExpressionSchema.optional(),
    default_segments: z.array(z.string().trim().min(1).max(128)).max(20).optional(),
    default_time_dimension: z.string().trim().max(128).optional(),
    allowed_dimensions: z.array(z.string().trim().min(1).max(128)).max(50).optional()
  })
  .superRefine((binding, ctx) => {
    if (binding.expression && !isValidMetricExpressionSql(binding.expression.sql)) {
      ctx.addIssue({
        code: "custom",
        path: ["expression", "sql"],
        message: "SQL 表达式不允许包含多语句分号，且长度需在 1–2000 字符之间"
      });
    }

    if (binding.status === "partial" || binding.status === "bound") {
      if (!binding.connection?.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["connection"],
          message: "半绑定或已绑定状态下必须填写数据源连接（connection）"
        });
      }
      if (!binding.source?.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["source"],
          message: "半绑定或已绑定状态下必须填写语义源表（source）"
        });
      }
    }

    if (binding.status === "bound") {
      const hasMeasureRef = Boolean(binding.measure_ref?.trim());
      const hasExpressionSql = Boolean(binding.expression?.sql?.trim());
      if (!hasMeasureRef && !hasExpressionSql) {
        ctx.addIssue({
          code: "custom",
          path: ["measure_ref"],
          message: "已绑定状态下必须提供语义指标引用（measure_ref）或 SQL 表达式（expression.sql）"
        });
      }
    }
  });

export const MetricAiContextSchema = z.object({
  instructions: z.string().trim().max(2000).optional(),
  caveats: z.array(z.string().trim().min(1).max(500)).max(20, "避坑提示最多 20 条").optional(),
  example_questions: z.array(z.string().trim().min(1).max(300)).max(20).optional()
});

export const MetricFormatSchema = z.object({
  type: z.enum(METRIC_FORMAT_TYPES),
  decimal_places: z.number().int().min(0).max(12).optional(),
  unit: optionalTrimmedString(32)
});

export const MetricVerifiedQuerySchema = z.object({
  question: z.string().trim().min(1, "示例问题不能为空").max(500),
  eval_case_id: z.string().trim().max(128).optional(),
  expected_sql: z.string().trim().max(4000).optional(),
  notes: z.string().trim().max(500).optional()
});

export const MetricItemSchema = z
  .object({
    id: z.string().trim().optional(),
    name: z
      .string()
      .trim()
      .regex(METRIC_NAME_RE, "英文标识需以小写字母开头，仅含小写字母、数字和下划线，长度 1–64"),
    display_name: z.string().trim().min(1, "指标名称不能为空").max(80, "指标名称不能超过 80 字符"),
    domain: z
      .string()
      .trim()
      .regex(METRIC_DOMAIN_RE, "业务域需以小写字母开头，仅含小写字母、数字、下划线或连字符，长度 1–48"),
    synonyms: z.preprocess(
      (val) =>
        Array.isArray(val)
          ? val
              .map((v) => (typeof v === "string" ? v.trim() : v))
              .filter((v) => v !== "")
          : val,
      z
        .array(z.string().min(1, "同义词不能为空").max(64, "单个同义词不能超过 64 字符"))
        .max(20, "同义词最多 20 条")
        .default([])
    ),
    description: z.string().trim().min(1, "口径说明不能为空").max(2000, "口径说明不能超过 2000 字符"),
    business_formula: z.string().trim().max(1000, "业务公式不能超过 1000 字符").optional(),
    unit: z.string().trim().max(32).optional(),
    metric_type: z.enum(METRIC_TYPES).optional(),
    datatype: z.enum(METRIC_DATATYPES).optional(),
    format: MetricFormatSchema.optional(),
    governance: MetricGovernanceSchema,
    binding: MetricBindingSchema.default({ status: "unbound" }),
    ai_context: MetricAiContextSchema.optional(),
    verified_queries: z.array(MetricVerifiedQuerySchema).max(30, "已验证问法最多 30 条").optional(),
    updated_at: z.string().trim().max(64).optional(),
    updated_by: z.string().trim().max(120).optional()
  })
  .superRefine((item, ctx) => {
    const expectedId = `${item.domain}.${item.name}`;
    if (item.id && item.id !== expectedId) {
      ctx.addIssue({
        code: "custom",
        path: ["id"],
        message: `指标 ID 必须等于 ${expectedId}`
      });
    }
  })
  .transform((item) => {
    const id = `${item.domain}.${item.name}`;
    const synonyms = normalizeSynonyms(item.synonyms);
    const cleanedBinding: MetricBinding = {
      status: item.binding.status,
      ...(item.binding.connection ? { connection: item.binding.connection } : {}),
      ...(item.binding.source ? { source: item.binding.source } : {}),
      ...(item.binding.measure_ref ? { measure_ref: item.binding.measure_ref } : {}),
      ...(item.binding.expression
        ? {
            expression: {
              sql: item.binding.expression.sql,
              ...(item.binding.expression.dialect ? { dialect: item.binding.expression.dialect } : {})
            }
          }
        : {}),
      ...(item.binding.default_segments?.length
        ? { default_segments: normalizeStringList(item.binding.default_segments) }
        : {}),
      ...(item.binding.default_time_dimension
        ? { default_time_dimension: item.binding.default_time_dimension }
        : {}),
      ...(item.binding.allowed_dimensions?.length
        ? { allowed_dimensions: normalizeStringList(item.binding.allowed_dimensions) }
        : {})
    };

    const cleanedAiContext =
      item.ai_context &&
      (item.ai_context.instructions ||
        item.ai_context.caveats?.length ||
        item.ai_context.example_questions?.length)
        ? {
            ...(item.ai_context.instructions ? { instructions: item.ai_context.instructions } : {}),
            ...(item.ai_context.caveats?.length
              ? { caveats: normalizeStringList(item.ai_context.caveats) }
              : {}),
            ...(item.ai_context.example_questions?.length
              ? { example_questions: normalizeStringList(item.ai_context.example_questions) }
              : {})
          }
        : undefined;

    return {
      id,
      name: item.name,
      display_name: item.display_name,
      domain: item.domain,
      synonyms,
      description: item.description,
      ...(item.business_formula ? { business_formula: item.business_formula } : {}),
      ...(item.unit ? { unit: item.unit } : {}),
      ...(item.metric_type ? { metric_type: item.metric_type } : {}),
      ...(item.datatype ? { datatype: item.datatype } : {}),
      ...(item.format ? { format: item.format } : {}),
      governance: {
        status: item.governance.status,
        owner: item.governance.owner,
        ...(item.governance.department ? { department: item.governance.department } : {}),
        ...(item.governance.effective_from ? { effective_from: item.governance.effective_from } : {}),
        ...(item.governance.deprecated_reason
          ? { deprecated_reason: item.governance.deprecated_reason }
          : {}),
        ...(item.governance.replaced_by ? { replaced_by: item.governance.replaced_by } : {}),
        ...(item.governance.updated_at || item.updated_at
          ? { updated_at: item.governance.updated_at ?? item.updated_at }
          : {}),
        ...(item.governance.updated_by || item.updated_by
          ? { updated_by: item.governance.updated_by ?? item.updated_by }
          : {})
      },
      binding: cleanedBinding,
      ...(cleanedAiContext ? { ai_context: cleanedAiContext } : {}),
      ...(item.verified_queries?.length ? { verified_queries: item.verified_queries } : {}),
      ...(item.updated_at ? { updated_at: item.updated_at } : {}),
      ...(item.updated_by ? { updated_by: item.updated_by } : {})
    };
  });

export type MetricGovernance = z.infer<typeof MetricGovernanceSchema>;
export type MetricBinding = z.infer<typeof MetricBindingSchema>;
export type MetricAiContext = z.infer<typeof MetricAiContextSchema>;
export type MetricFormat = z.infer<typeof MetricFormatSchema>;
export type MetricVerifiedQuery = z.infer<typeof MetricVerifiedQuerySchema>;
export type MetricItem = z.output<typeof MetricItemSchema>;
export type MetricItemInput = z.input<typeof MetricItemSchema>;

export const MetricDomainFileSchema = z.object({
  schema_version: MetricSchemaVersionSchema,
  domain: z.string().trim().regex(METRIC_DOMAIN_RE, "业务域标识格式不合法"),
  display_name: z.string().trim().min(1, "业务域显示名不能为空").max(80),
  metrics: z.array(MetricItemSchema).default([])
});

export type MetricDomainFile = z.output<typeof MetricDomainFileSchema>;

export function makeMetricId(domain: string, name: string): string {
  return `${domain}.${name}`;
}

export function parseMetricId(id: string): { domain: string; name: string } | null {
  const trimmed = id.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 2) return null;
  const [domain, name] = parts;
  if (!domain || !name) return null;
  if (!METRIC_DOMAIN_RE.test(domain) || !METRIC_NAME_RE.test(name)) return null;
  return { domain, name };
}

/**
 * Derive a valid snake_case metric `name` from a free-text display name (used in UI & CSV fallback).
 * Non-ASCII characters are stripped; if nothing remains, falls back to a deterministic prefix.
 */
export function suggestMetricName(displayName: string, fallbackPrefix = "metric"): string {
  const ascii = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
  if (!ascii) return fallbackPrefix;
  const prefixed = /^[a-z]/.test(ascii) ? ascii : `${fallbackPrefix}_${ascii}`;
  return prefixed.slice(0, 64);
}
