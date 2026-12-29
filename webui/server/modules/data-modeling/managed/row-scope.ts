import { digest } from "../managed-batch.js";
import type { StagedBatchRecord } from "../staging.js";
import type { TrustedSourcePolicy } from "./contracts.js";

// Supplied only by the trusted policy resolver. No SQL or client predicate is accepted.
export type SourceGrant = {
  role: string;
  source: string;
  policy: string;
  equals: Record<string, string | number>;
};
export type ViewScope = {
  view: string;
  predicates: { field: string; op: "eq"; value: string | number }[];
};

function check(value: unknown): asserts value {
  if (!value) throw Error("managed_scope_unavailable");
}

export function compileScope(
  batch: StagedBatchRecord, sources: TrustedSourcePolicy[], roles: string[], grants?: SourceGrant[]
): ViewScope[] | undefined {
  const scoped = batch.bundle.target_storage.views.filter(v => v.row_policy_inheritance.requires_row_policy);
  if (!scoped.length) return undefined;
  check(roles.length && Array.isArray(grants));
  return scoped.map(view => {
    const inheritance = view.row_policy_inheritance;
    const fields = new Map<string, string | number>();
    for (const id of inheritance.inherited_from_tables) {
      const source = sources.find(s => s.source_id === id);
      check(source?.keys.length && source.policy_id);
      for (const role of roles) {
        const matches = grants.filter(g => g.role === role && g.source === id);
        check(matches.length === 1 && matches[0].policy === source.policy_id);
        const values = matches[0].equals;
        check(digest(Object.keys(values).sort()) === digest([...source.keys].sort()));
        for (const key of source.keys) {
          const value = values[key];
          check((typeof value === "string" && value.length <= 256 && value.trim().length > 0) ||
            Number.isSafeInteger(value));
          // Conjunction only. Conflicting intersections cannot become a role union.
          check(!fields.has(key) || fields.get(key) === value);
          fields.set(key, value);
        }
      }
    }
    check(fields.size && digest([...fields.keys()].sort()) === digest(inheritance.preserved_keys));
    return {view:view.name, predicates:inheritance.preserved_keys.map(field => ({
      field, op:"eq" as const, value:fields.get(field)!
    }))};
  });
}

export function sameScope(left?: ViewScope[], right?: ViewScope[]) {
  return digest(left ?? []) === digest(right ?? []);
}

// Only explicit exact-name selectors can enter the dedicated execution policy.
export function managedRowSelector(
  connection: string, schema: string, view: string, requiredKeys: string[], scope: ViewScope[]
) {
  const match = scope.filter(row => row.view === view);
  check(connection && schema && view && requiredKeys.length && match.length === 1);
  const { predicates } = match[0];
  check(digest(predicates.map(p => p.field).sort()) === digest([...new Set(requiredKeys)].sort()));
  check(predicates.every(p => p.op === "eq" && typeof p.field === "string" &&
    ((typeof p.value === "string" && p.value.length <= 256 && p.value.trim()) || Number.isSafeInteger(p.value))));
  return {
    connection, schema, names: [view], row_access: "scoped" as const,
    row_policy: { predicates: predicates.map(({field, op, value}) => ({field, op, value})) }
  };
}
