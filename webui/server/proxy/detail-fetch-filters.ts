import { quoteMysqlIdent } from "../catalog-database.js";
import type { ForcedFiltersPayload } from "./row-policy.js";

type Scalar = string | number | boolean;
type BoundFilter = { field: string; operator: string; values: Scalar[] };

function scalar(value: unknown): value is Scalar {
  return typeof value === "string" || typeof value === "boolean"
    || (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER);
}

function literal(value: Scalar): string {
  if (typeof value === "string") return `CAST(UNHEX('${Buffer.from(value, "utf8").toString("hex")}') AS STRING)`;
  return value === true ? "TRUE" : value === false ? "FALSE" : String(value);
}

const compare: Readonly<Record<string, string>> = {
  eq: "=", "=": "=", "==": "=", equals: "=", ne: "!=", neq: "!=", "!=": "!=", "<>": "!=",
  gt: ">", ">": ">", gte: ">=", ">=": ">=", lt: "<", "<": "<", lte: "<=", "<=": "<=",
  in: "IN", contains: "LIKE", like: "LIKE", starts_with: "LIKE", ends_with: "LIKE"
};

function bindFilter(filter: unknown, source: string, columns: ReadonlySet<string>): BoundFilter | null {
  if (typeof filter === "string") {
    const match = filter.trim().match(/^([\p{L}_][\p{L}\p{N}_$]*\.[\p{L}_][\p{L}\p{N}_$]*)\s+IS\s+(NOT\s+)?NULL$/iu);
    if (!match || !match[1].startsWith(`${source}.`)) return null;
    const name = match[1].slice(source.length + 1);
    if (!columns.has(name)) return null;
    return { field: name, operator: match[2] ? "IS NOT NULL" : "IS NULL", values: [] };
  }
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) return null;
  const { field, op, value, values } = filter as Record<string, unknown>;
  if (typeof field !== "string" || !field.startsWith(`${source}.`) || !columns.has(field.slice(source.length + 1))) return null;
  const name = field.slice(source.length + 1);
  const operation = op === undefined ? "eq" : typeof op === "string" ? op.toLowerCase().trim() : "";
  if (!Object.hasOwn(compare, operation)) return null;
  const operator = compare[operation];
  const scalars = operator === "IN"
    ? (Array.isArray(values) ? values : Array.isArray(value) ? value : null)
    : [value ?? (Array.isArray(values) ? values[0] : undefined)];
  if (!scalars || !scalars.length || !scalars.every(scalar)) return null;
  if (operator === "LIKE") {
    if (typeof scalars[0] !== "string") return null;
    const pattern = scalars[0];
    scalars[0] = operation === "contains" ? `%${pattern}%`
      : operation === "starts_with" ? `${pattern}%` : operation === "ends_with" ? `%${pattern}` : pattern;
  }
  return { field: name, operator, values: scalars };
}

function bindForcedLeaf(filter: unknown, source: string, columns: ReadonlySet<string>): BoundFilter | null {
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) return null;
  const { field, op, value, values } = filter as Record<string, unknown>;
  if (typeof field !== "string" || !field.startsWith(`${source}.`) || !columns.has(field.slice(source.length + 1))) return null;
  const name = field.slice(source.length + 1);
  const operation = typeof op === "string" ? op.toLowerCase().trim() : "";
  if (operation === "not_in") {
    const scalars = Array.isArray(values) ? values : null;
    if (!scalars || !scalars.length || !scalars.every(scalar)) return null;
    return { field: name, operator: "NOT IN", values: scalars };
  }
  return bindFilter(filter, source, columns);
}

function expression(filter: BoundFilter): string {
  const field = quoteMysqlIdent(filter.field);
  if (filter.operator === "IS NULL" || filter.operator === "IS NOT NULL") return `${field} ${filter.operator}`;
  const sql = filter.values.map(literal);
  if (filter.operator === "NOT IN") return `NOT (${field} IN (${sql.join(", ")}))`;
  return filter.operator === "IN" ? `${field} IN (${sql.join(", ")})` : `${field} ${filter.operator} ${sql[0]}`;
}

export function bindFrozenDetailFilters(input: {
  source: string; columns: ReadonlySet<string>; partitionKey: string;
  filters: unknown[]; forced?: ForcedFiltersPayload;
}): { predicate: string; partitionPredicate: string; partitions: string[] } | null {
  const { source, columns } = input;
  const filters = input.filters.map((filter) => bindFilter(filter, source, columns));
  if (filters.some((filter) => filter === null)) return null;
  const typed = filters as BoundFilter[];
  // A bounded explicit selection is required even when a row policy has a partition condition.
  const ranges = typed.filter(({ field, operator }) => field === input.partitionKey && (operator === "=" || operator === "IN"));
  if (!ranges.length || ranges.some(({ values }) => values.some((value) => typeof value !== "string"))) return null;

  let forced = "";
  if (input.forced) {
    const arms = input.forced.or.map(({ and }) => and.map((leaf) => bindForcedLeaf(leaf, source, columns)));
    if (!arms.length || arms.some((arm) => !arm.length || arm.some((leaf) => !leaf))) return null;
    forced = ` AND (${(arms as BoundFilter[][]).map((arm) => `(${arm.map(expression).join(" AND ")})`).join(" OR ")})`;
  }
  const values = ranges[0].values.filter((value) => ranges.every((range) => range.values.includes(value)));
  return {
    predicate: typed.map(expression).join(" AND ") + forced,
    partitionPredicate: ranges.map(expression).join(" AND "),
    partitions: [...new Set(values as string[])].sort()
  };
}
