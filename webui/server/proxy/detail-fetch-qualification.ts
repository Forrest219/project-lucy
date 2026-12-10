import { detailFetchOrder, type DetailOrderColumn } from "./detail-fetch-order.js";
import { quoteMysqlIdent } from "../catalog-database.js";

export type DetailKeyQualification = {
  view: string;
  scope: string;
  order: string[];
  types: string[];
};

/** Only call against a verified immutable view, using its bound partition predicate. */
export async function qualifyFrozenDetailKey(input: {
  view: string;
  scope: string;
  source: readonly [string, string, string];
  partitionPredicate: string;
  orderColumns: readonly DetailOrderColumn[];
  query(sql: string): Promise<{ rows: unknown[][]; truncated: boolean }>;
}): Promise<DetailKeyQualification | null> {
  const { view, scope, orderColumns } = input;
  if (!view || !scope || !input.partitionPredicate) return null;
  const order = detailFetchOrder(orderColumns.map((column) => ({ ...column, nullable: false })));
  if (!order) return null;

  const from = input.source.map(quoteMysqlIdent).join(".");
  const invalidKey = [
    "COUNT(*) > 1",
    ...order.expressions.map((expression) => `${expression} IS NULL`)
  ].join(" OR ");
  const sql = `SELECT 1 FROM ${from} WHERE (${input.partitionPredicate}) GROUP BY
    ${order.expressions.join(", ")} HAVING ${invalidKey} LIMIT 1`;
  const result = await input.query(sql);
  if (result.truncated || result.rows.length !== 0) return null;
  return { view, scope, order: order.expressions, types: orderColumns.map(({ type }) => type) };
}

export function acceptQualifiedDetailKey(input: {
  view: string;
  scope: string;
  orderColumns: readonly DetailOrderColumn[];
  qualification: DetailKeyQualification | null;
}): readonly DetailOrderColumn[] | null {
  const evidence = input.qualification;
  if (!evidence || evidence.view !== input.view || evidence.scope !== input.scope) return null;
  const columns = input.orderColumns.map((column) => ({ ...column, nullable: false }));
  const order = detailFetchOrder(columns);
  if (!order || JSON.stringify(order.expressions) !== JSON.stringify(evidence.order)
    || JSON.stringify(columns.map(({ type }) => type)) !== JSON.stringify(evidence.types)) return null;
  return columns;
}
