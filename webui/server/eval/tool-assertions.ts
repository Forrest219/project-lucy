/**
 * REQ-030-019 / REQ-030-025 — tool assertion type registry and fail-closed
 * validation.
 *
 * This module is the single server-side source of truth for:
 *   - the 8 tool-assertion types supported by `scripts/eval/eval-runner.mjs`
 *   - the fail-closed validation contract (D11 for regex assertions)
 *
 * The runner checks the same regex contract at execution time
 * (`scripts/eval/eval-runner.mjs`, `checkToolAssertions`). Server-side save /
 * import validation rejects invalid assertions before they reach YAML.
 */

export const PATH_TOOL_ASSERTION_TYPES = [
  "required_tool",
  "forbidden_tool",
  "required_tool_input_regex",
  "forbidden_tool_input_regex"
] as const;

export const BUDGET_TOOL_ASSERTION_TYPES = [
  "max_total_tool_calls",
  "max_tool_calls",
  "max_repeated_tool_input",
  "max_tool_calls_by_input"
] as const;

export const KNOWN_TOOL_ASSERTION_TYPES = [
  ...PATH_TOOL_ASSERTION_TYPES,
  ...BUDGET_TOOL_ASSERTION_TYPES
] as const;

export type ToolAssertionType = (typeof KNOWN_TOOL_ASSERTION_TYPES)[number];

/** REQ-030-025 D7 — the two regex path assertions are editable in this scope. */
export const REGEX_TOOL_ASSERTION_TYPES = [
  "required_tool_input_regex",
  "forbidden_tool_input_regex"
] as const;

export type RegexToolAssertionType = (typeof REGEX_TOOL_ASSERTION_TYPES)[number];

export type ToolAssertion = {
  type: ToolAssertionType;
  value?: string | number;
  reason: string;
  tool?: string;
  input_path?: string;
  max?: number;
  max_per_value?: number;
};

export type RawToolAssertion = Record<string, unknown>;

const KNOWN_TYPE_SET = new Set<string>(KNOWN_TOOL_ASSERTION_TYPES);
const REGEX_TYPE_SET = new Set<string>(REGEX_TOOL_ASSERTION_TYPES);
const PATH_TYPE_SET = new Set<string>(PATH_TOOL_ASSERTION_TYPES);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function numericPresent(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  return Number.isFinite(Number(value));
}

const BUDGET_FIELD_CONTRACT: Record<string, string[]> = {
  max_total_tool_calls: ["max"],
  max_tool_calls: ["tool|value", "max"],
  max_repeated_tool_input: ["tool|value", "input_path", "max_per_value|max"],
  max_tool_calls_by_input: ["tool", "input_path", "value", "max"]
};

/**
 * Validates a raw `tool_assertions` value. Returns a list of human-readable
 * problems; an empty list means the assertions are accepted.
 *
 * Failure-closed rules for the regex types (REQ-030-025 D11 / SC-15):
 *   - a `tool` field is rejected (regex matching ignores `tool`; declaring it
 *     would mislead the author into thinking the assertion is tool-scoped);
 *   - `pattern` is rejected (the contract field is `value`; a mistyped
 *     `pattern` leaves `value` empty and compiles to `new RegExp('', 'i')`,
 *     which matches everything);
 *   - `value` must be a non-empty string and must compile with `new RegExp(value, 'i')`.
 */
export function validateToolAssertions(assertions: unknown): string[] {
  if (assertions === undefined || assertions === null) return [];
  if (!Array.isArray(assertions)) return ["tool_assertions 必须是数组"];
  const problems: string[] = [];

  assertions.forEach((raw, index) => {
    if (!isPlainObject(raw)) {
      problems.push(`tool_assertions[${index}] 必须是对象`);
      return;
    }
    const type = typeof raw.type === "string" ? raw.type : "";
    const label = `tool_assertions[${index}] (${type || "unknown"})`;
    if (!KNOWN_TYPE_SET.has(type)) {
      problems.push(`${label}: 不支持的工具断言类型：${type || "(missing)"}`);
      return;
    }

    if (REGEX_TYPE_SET.has(type)) {
      if (hasOwn(raw, "tool")) {
        problems.push(`${label}: regex 断言不得声明 tool 字段`);
      }
      if (hasOwn(raw, "pattern")) {
        problems.push(`${label}: 不支持 pattern 字段，请使用 value`);
      }
      const value = raw.value;
      if (typeof value !== "string" || value.trim() === "") {
        problems.push(`${label}: 缺少非空字符串 value`);
      } else {
        try {
          new RegExp(value, "i");
        } catch {
          problems.push(`${label}: value 不是合法正则`);
        }
      }
      return;
    }

    if (PATH_TYPE_SET.has(type)) {
      const value = raw.value;
      if (typeof value !== "string" || value.trim() === "") {
        problems.push(`${label}: 缺少非空字符串 value`);
      }
      return;
    }

    const contract = BUDGET_FIELD_CONTRACT[type] ?? [];
    for (const requirement of contract) {
      const alternatives = requirement.split("|");
      const satisfied = alternatives.some((field) => {
        const value = raw[field];
        if (field === "max" || field === "max_per_value") return numericPresent(value);
        return present(value) && String(value).trim() !== "";
      });
      if (!satisfied) {
        problems.push(`${label}: 缺少必填字段 ${requirement}`);
      }
    }
  });

  return problems;
}

export function isRegexToolAssertion(value: unknown): value is RawToolAssertion & { type: RegexToolAssertionType; value: string } {
  return (
    isPlainObject(value) &&
    typeof value.type === "string" &&
    REGEX_TYPE_SET.has(value.type) &&
    typeof value.value === "string" &&
    value.value.trim() !== ""
  );
}
