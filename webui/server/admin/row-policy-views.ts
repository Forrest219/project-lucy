/**
 * Lucy v0.25 P1 — L25-14 R3: 按表反查（行权限视图）.
 *
 * Authority: docs/specs/lucy-20261025-v0p25-row-policy-templates-and-view-spec.md
 *   §3.3 (R3 按表读取模型), §5.3 (R3 读取与降级), §6.2 (独立行权限视图);
 *   P1-D5（独立只读）、P1-D6（不可满足不是空集授权值）、P1-D7（同源不等于同数）.
 * Upstream: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §3.3, §5.2, §5.3.
 *
 * This module is READ-ONLY. It never writes configuration, never swaps the
 * committed policy in and never takes the publish lock.
 *
 * Three things it deliberately does NOT do (P1-D6 / §6.2):
 *
 *  1. It does not invent a third `RowGrant` variant. 「不可满足」stays a
 *     diagnostic on the Agent branch; the row grant itself is unchanged.
 *  2. It does not show 「行权限：全部行」unless a compiled branch really is
 *     `all`. Two restricted Roles stay two OR branches.
 *  3. It does not share one empty state between 「无授权」, 「不可满足」,
 *     「编译失败」 and 「空筛选」 — the four are distinct `status` values.
 *
 * The final-row computation is NOT re-implemented here: `computeFinalRowsForTable`
 * (P0-2 §5.2) is the single implementation of 「Role 间 OR 并集 + 每 Agent 交集」,
 * and `lookupFinalRows` is the single implementation of the per-Agent product.
 */
import {
  buildAdminPermissionContext,
  capabilityDigest,
  compileRoleForAdmin,
  createAdminSummaryRoleCompileMemo,
  resolveEffectivePermissionsBatchForAdmin,
  type AdminPermissionContext,
  type EffectiveCapability,
  type RoleCompileMemo
} from "../proxy/acl.js";
import {
  computeFinalRowsForTable,
  type PreviewAgentInput,
  type PreviewRoleGrant,
  type RowPolicyPreviewTableKey
} from "../proxy/row-policy-preview.js";
import { constraintsSourceKey } from "../proxy/agent-constraints.js";
import { loadSourceFieldCatalogWithProvenance } from "../proxy/row-policy-catalog.js";
import type { ResolvedRowPolicyPredicate, RowGrant, RowPolicyPredicateInput } from "../proxy/row-policy.js";
import { readAccessSnapshot, type AccessSnapshot } from "./permission-display.js";
import {
  currentPolicyGeneration,
  snapshotContextOf,
  type PolicyGeneration,
  type SnapshotContext
} from "./snapshot-identity.js";
import {
  expandRowPolicyTemplatesInConfig,
  selectorsOfRole,
  templateNameOf,
  type AccessConfigWithTemplates,
  type RowPolicyTemplateSelectorShape
} from "./row-policy-templates.js";
import { tableCountKey } from "./counting.js";

/** The full table identity. Two same-named tables of different Schemas never merge. */
export type RowPolicyTableIdentity = {
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable?: string;
};

/**
 * The outcome of one table lookup.
 *
 * The four states P1-1 §6.2 / RTV-03 require to be distinguishable are
 * `no_applicable_grant`（无授权）, `final_rows_unsatisfiable`（不可满足）,
 * `compile_failed`（编译失败）and `no_match`（空筛选）. `unavailable` is the
 * additional case where the snapshot itself could not be read.
 */
export type RowPolicyViewStatus =
  | "ok"
  | "no_applicable_grant"
  | "final_rows_unsatisfiable"
  | "compile_failed"
  | "no_match"
  | "unavailable";

/** One Role's branch for the table. */
export type RowPolicyViewRoleBranch = {
  roleId: string;
  /** `all` / `scoped` / `null`（该角色不授予这张表）. */
  rowAccess: "all" | "scoped" | null;
  /** The templates the matching selector(s) reference. */
  templateRefs: string[];
  /** The inline predicates of the matching selector(s), as authored. */
  inlinePredicates: RowPolicyPredicateInput[];
  /** This Role's own row grant for the table. Never merged with another Role. */
  rowGrant: RowGrant | null;
  /** Compile failure reason; present only when the Role could not be compiled. */
  error?: string;
};

/** One Agent's branch for the table. */
export type RowPolicyViewAgentBranch = {
  agentId: string;
  enabled: boolean;
  /** The Agent's personal row limits for this table. */
  constraints: RowPolicyPredicateInput[];
  /** The Agent's runtime product: the union AND the personal row limits. */
  finalRows: RowGrant | null;
  error?: string;
};

export type RowPolicyTableView = {
  snapshot: SnapshotContext;
  table: RowPolicyTableIdentity & { physicalTable: string };
  /** The snapshot degradation state (`ok` / `partial` / `unavailable`). */
  state: SnapshotContext["state"];
  /** The table outcome — the four states never share one empty state. */
  status: RowPolicyViewStatus;
  /** Why the status is what it is. */
  reason?: string;
  roles: RowPolicyViewRoleBranch[];
  /** The union across Roles. `null` when no Role grants the table. */
  effectiveRowGrant: RowGrant | null;
  agents: RowPolicyViewAgentBranch[];
  catalog: {
    status: "loaded" | "manifest_unavailable" | "catalog_capability_unknown";
    catalogLoaded: boolean;
    stage?: string;
    reason?: string;
  };
  /** The Roles / Agents that failed to resolve. */
  failures: Array<{ subjectId: string; reason: string }>;
};

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Does a selector cover this table?
 *
 * Deliberately mirrors the runtime's own selector matching (connection /
 * schema / names / prefix). A selector whose shape is unknown is treated as
 * "may cover the table" — over-approximating keeps a broken Role visible
 * instead of silently dropping it from the view.
 */
export function selectorCoversTable(
  selector: RowPolicyTemplateSelectorShape,
  table: { connectionId: string; schema: string; sourceName: string; physicalTable?: string }
): boolean {
  if (selector.connection && normalize(selector.connection) !== normalize(table.connectionId)) return false;
  if (selector.schema && normalize(selector.schema) !== normalize(table.schema)) return false;
  const names = Array.isArray(selector.names) ? selector.names : [];
  if (names.length > 0) {
    const target = new Set([normalize(table.sourceName)]);
    if (table.physicalTable) target.add(normalize(table.physicalTable));
    return names.some((name) => target.has(normalize(name)));
  }
  if (typeof selector.prefix === "string" && selector.prefix.trim()) {
    return normalize(table.sourceName).startsWith(normalize(selector.prefix));
  }
  return true;
}

function inlinePredicatesOf(selector: RowPolicyTemplateSelectorShape): RowPolicyPredicateInput[] {
  const raw = selector.row_policy;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const predicates = (raw as Record<string, unknown>).predicates;
  if (!Array.isArray(predicates)) return [];
  return predicates as RowPolicyPredicateInput[];
}

/** The compiled state shared by the list and the single-table read. */
export type RowPolicyViewBase = {
  snapshot: AccessSnapshot;
  context: AdminPermissionContext;
  config: AccessConfigWithTemplates;
  /** Per Role: the compiled capabilities and the compile error, if any. */
  roles: Array<{ roleId: string; ok: boolean; reason?: string; capabilities: EffectiveCapability[] }>;
  /** The roles whose template reference did not resolve. */
  templateIssueRoleIds: string[];
  generation: PolicyGeneration;
  /** REQ-0172 SC-06 — request-scoped role compile memo seeded from T2 RolePolicyIndex. */
  roleCompileMemo?: RoleCompileMemo;
};

/**
 * Read the shared base: snapshot → expanded config → admin context → per-Role compile.
 *
 * The Roles are compiled ONE BY ONE (`compileRoleForAdmin`), never by splitting
 * the merged Agent permissions — a union loses 「which table came from which
 * Role」and P1-1 §3.3 needs the per-Role branch.
 */
type CapturedAccessFile = { raw: string; version: string };

export async function readRowPolicyViewBase(projectRoot: string, captured?: CapturedAccessFile): Promise<
  | { ok: true; base: RowPolicyViewBase }
  | { ok: false; snapshot: AccessSnapshot }
> {
  const snapshot = await readAccessSnapshot(projectRoot, captured?.raw, captured?.version);
  if (!snapshot.runtimeConfig) return { ok: false, snapshot };
  const expanded = expandRowPolicyTemplatesInConfig(snapshot.runtimeConfig);
  const context = await buildAdminPermissionContext(expanded.config);
  const roleCompileMemo = createAdminSummaryRoleCompileMemo();
  const roles: RowPolicyViewBase["roles"] = [];
  for (const roleId of Object.keys(expanded.config.roles ?? {}).sort()) {
    const compiled = await compileRoleForAdmin(roleId, context, { roleCompileMemo });
    roles.push({
      roleId,
      ok: compiled.ok,
      reason: compiled.reason,
      capabilities: compiled.ok ? (compiled.capabilities ?? []) : []
    });
  }
  const templateIssueRoleIds = [
    ...new Set(expanded.issues.map((issue) => issue.roleId).filter(Boolean))
  ] as string[];
  return {
    ok: true,
    base: {
      snapshot,
      context,
      config: expanded.config,
      roles,
      templateIssueRoleIds,
      generation: currentPolicyGeneration(),
      roleCompileMemo
    }
  };
}

/** The snapshot identity of one view, with the capability digest of what it displays. */
function snapshotContextOfBase(
  base: RowPolicyViewBase,
  capabilities: EffectiveCapability[],
  failures: Array<{ subjectId: string; reason: string }>
): SnapshotContext {
  return snapshotContextOf({
    snapshot: base.snapshot,
    capabilityDigest: capabilityDigest(capabilities),
    failures,
    generation: base.generation
  });
}

/**
 * The snapshot identity + degradation state of one request's view base.
 *
 * REQ-0172 SC-05: consumers that only need the snapshot identity of the table
 * list (the template read model) must NOT pay for the full per-table union
 * compile — they share the ONE base the request already built. The derivation
 * stays the single implementation `listRowPolicyTables` has always used: a
 * snapshot where every required compile failed is `unavailable` (P1-1 §5.3),
 * never a zero fill.
 */
export type RowPolicyViewSummary = {
  snapshot: SnapshotContext;
  state: SnapshotContext["state"];
  /** Every required Role compile failed and nothing was granted. */
  allCompilesFailed: boolean;
  failures: Array<{ subjectId: string; reason: string }>;
};

/** Derive the summary from an already-built base — the tails of both read paths agree. */
export function rowPolicyViewSummaryOfBase(base: RowPolicyViewBase): RowPolicyViewSummary {
  const failures = base.roles
    .filter((role) => !role.ok)
    .map((role) => ({ subjectId: role.roleId, reason: role.reason ?? "role_resolution_failed" }));
  const capabilities = base.roles.flatMap((role) => role.capabilities);
  const snapshot = snapshotContextOfBase(base, capabilities, failures);
  const allCompilesFailed = everyCompileFailed(capabilities.length, failures.length);
  return {
    snapshot,
    state: allCompilesFailed ? "unavailable" : snapshot.state,
    allCompilesFailed,
    failures
  };
}

/**
 * Read the base ONCE and return its summary.
 *
 * An unreadable snapshot degrades to `unavailable` exactly like
 * `listRowPolicyTables` has always answered for the same condition — the two
 * read paths of the same module can never disagree (RTV-05).
 */
export async function readRowPolicyViewSummary(
  projectRoot: string,
  captured: CapturedAccessFile
): Promise<RowPolicyViewSummary> {
  const read = await readRowPolicyViewBase(projectRoot, captured);
  if (!read.ok) {
    return {
      snapshot: snapshotContextOf({
        snapshot: read.snapshot,
        failures: [],
        generation: currentPolicyGeneration()
      }),
      state: "unavailable",
      allCompilesFailed: false,
      failures: []
    };
  }
  return rowPolicyViewSummaryOfBase(read.base);
}

/**
 * The grant a Role gives to one table.
 *
 * The Schema decides when both sides know it: two Schemas of one connection may
 * share a source name, and matching on `(connection, sourceName)` alone made
 * the single-table view show ANOTHER table's grant (possibly `all`) for the
 * requested one — the exact merge RTV-04 / P1-D7 forbid. When either side has
 * no Schema, the comparison stays on connection + source name, because an
 * incomplete identity is not evidence of a different table.
 */
function grantForTable(
  capabilities: EffectiveCapability[],
  table: { connectionId: string; schema: string; sourceName: string }
): RowGrant | null {
  const hit = capabilities.find(
    (capability) =>
      normalize(capability.connectionId) === normalize(table.connectionId) &&
      normalize(capability.sourceName) === normalize(table.sourceName) &&
      (normalize(table.schema) === "" ||
        normalize(capability.schema) === "" ||
        normalize(capability.schema) === normalize(table.schema))
  );
  return hit?.rowGrant ?? null;
}

/**
 * Every required compile failed and nothing was granted ⇒ `unavailable`.
 *
 * P1-1 §5.3 / RTV-05: 「全部失败为 `unavailable`，不显示零授权」. An empty table
 * list would be indistinguishable from 「没有授权」, so the two read paths share
 * this one predicate and can never disagree on the same condition.
 */
function everyCompileFailed(grantedCount: number, failureCount: number): boolean {
  return grantedCount === 0 && failureCount > 0;
}

/**
 * One Role's branch for one table.
 *
 * The Role's OWN grant is used — never the merged union — so the DNF shape
 * stays visible (P1-D5 / §6.2 「OR-of-AND 不得拍平」).
 */
function roleBranch(
  base: RowPolicyViewBase,
  role: RowPolicyViewBase["roles"][number],
  table: RowPolicyTableIdentity
): RowPolicyViewRoleBranch {
  const templateRefs: string[] = [];
  const inlinePredicates: RowPolicyPredicateInput[] = [];
  const roleConfig = base.config.roles?.[role.roleId];
  // 模板展开会把 v2+template 收成无 template 的 any_of；视图要展示编写时的模板引用。
  const authoredRole = base.snapshot.runtimeConfig?.roles?.[role.roleId] ?? roleConfig;
  const selectors = selectorsOfRole(roleConfig);
  const authoredSelectors = selectorsOfRole(authoredRole);
  let coversTable = false;
  for (const selector of selectors) {
    if (!selectorCoversTable(selector, table)) continue;
    coversTable = true;
  }
  for (const selector of authoredSelectors) {
    if (!selectorCoversTable(selector, table)) continue;
    const templateName = templateNameOf(selector);
    if (templateName && !templateRefs.includes(templateName)) templateRefs.push(templateName);
    inlinePredicates.push(...inlinePredicatesOf(selector));
  }
  if (!role.ok) {
    // A Role that failed to compile only fails the tables it MAY target. A
    // broken Role for another table must not turn a healthy table into a
    // partial one.
    if (!coversTable) {
      return { roleId: role.roleId, rowAccess: null, templateRefs, inlinePredicates, rowGrant: null };
    }
    return {
      roleId: role.roleId,
      rowAccess: null,
      templateRefs,
      inlinePredicates,
      rowGrant: null,
      error: role.reason ?? "role_resolution_failed"
    };
  }
  const grant = grantForTable(role.capabilities, table);
  if (!grant) {
    return { roleId: role.roleId, rowAccess: null, templateRefs, inlinePredicates, rowGrant: null };
  }
  return {
    roleId: role.roleId,
    rowAccess: grant.kind === "all" ? "all" : "scoped",
    templateRefs,
    inlinePredicates,
    rowGrant: grant
  };
}

type AgentRead = {
  branches: RowPolicyViewAgentBranch[];
  failures: Array<{ subjectId: string; reason: string }>;
  /** The inputs `computeFinalRowsForTable` needs. */
  inputs: PreviewAgentInput[];
};

/**
 * Resolve the Agents that can reach the table and their personal row limits.
 *
 * The Agents are resolved ONCE — the same resolution the runtime uses — so the
 * view and the runtime cannot drift.
 */
async function readAgentBranches(
  base: RowPolicyViewBase,
  table: RowPolicyTableIdentity,
  grantingRoleIds: string[]
): Promise<AgentRead> {
  const branches: RowPolicyViewAgentBranch[] = [];
  const failures: Array<{ subjectId: string; reason: string }> = [];
  const inputs: PreviewAgentInput[] = [];
  if (grantingRoleIds.length === 0) return { branches, failures, inputs };

  const grantingRoleIdSet = new Set(grantingRoleIds);
  const users = base.config.users ?? [];
  const reachable = users.filter((user) => {
    const roleIds = Array.isArray(user.roles)
      ? user.roles.filter((value): value is string => typeof value === "string")
      : typeof user.role === "string" && user.role.trim()
        ? [user.role.trim()]
        : [];
    return roleIds.some((roleId) => grantingRoleIdSet.has(roleId));
  });
  if (reachable.length === 0) return { branches, failures, inputs };

  const batch = await resolveEffectivePermissionsBatchForAdmin(
    reachable.map((user) => user.id),
    base.context,
    base.roleCompileMemo ? { roleCompileMemo: base.roleCompileMemo } : undefined
  );
  for (const user of reachable) {
    const enabled = user.enabled !== false;
    const resolved = batch.get(user.id);
    if (!resolved || !resolved.ok) {
      const reason = resolved && !resolved.ok ? resolved.reason : "role_resolution_failed";
      failures.push({ subjectId: user.id, reason });
      branches.push({ agentId: user.id, enabled, constraints: [], finalRows: null, error: reason });
      continue;
    }
    const constraints =
      resolved.permissions.agentConstraintsBySource?.[
        constraintsSourceKey(table.connectionId, table.sourceName)
      ] ?? [];
    branches.push({
      agentId: user.id,
      enabled,
      constraints: constraints as RowPolicyPredicateInput[],
      finalRows: null
    });
    inputs.push({ agentId: user.id, finalRowsBySource: resolved.permissions.finalRowsBySource });
  }
  return { branches, failures, inputs };
}

/**
 * Read the single-table view (P1-1 §3.3).
 *
 * The four states are separated:
 *  - `no_match` — the filter matched no table at all (空筛选).
 *  - `no_applicable_grant` — the table exists but no Role grants it (无授权).
 *  - `final_rows_unsatisfiable` — the Agent's own row limits prune every DNF
 *    arm (不可满足). It stays a DIAGNOSTIC; no third `RowGrant` is invented.
 *  - `compile_failed` — every relevant Role failed to compile (编译失败).
 */
export async function readRowPolicyTableView(
  projectRoot: string,
  requested: { connectionId: string; schema: string; sourceName: string }
): Promise<RowPolicyTableView> {
  const tableKey: RowPolicyPreviewTableKey = {
    connectionId: normalize(requested.connectionId),
    schema: normalize(requested.schema),
    sourceName: normalize(requested.sourceName)
  };
  const read = await readRowPolicyViewBase(projectRoot);
  if (!read.ok) {
    const snapshot = read.snapshot;
    const problem = snapshot.problem ?? "access_unreadable";
    return {
      snapshot: snapshotContextOf({ snapshot, failures: [], generation: currentPolicyGeneration() }),
      table: { ...tableKey, physicalTable: tableKey.sourceName },
      state: "unavailable",
      status: "unavailable",
      reason: problem,
      roles: [],
      effectiveRowGrant: null,
      agents: [],
      catalog: { status: "catalog_capability_unknown", catalogLoaded: false, reason: problem },
      failures: []
    };
  }
  const base = read.base;

  // The canonical table identity comes from the source map, so the same-named
  // table of another Schema never merges (RTV-04).
  const entry = [...base.context.sourceMap.forward.values()].find(
    (candidate) =>
      normalize(candidate.connectionId) === tableKey.connectionId &&
      normalize(candidate.schema) === tableKey.schema &&
      (normalize(candidate.sourceName) === tableKey.sourceName ||
        normalize(candidate.physicalTable) === tableKey.sourceName)
  );
  const table: RowPolicyTableIdentity & { physicalTable: string } = {
    connectionId: tableKey.connectionId,
    schema: entry?.schema ?? tableKey.schema,
    sourceName: entry?.sourceName ?? tableKey.sourceName,
    physicalTable: entry?.physicalTable ?? tableKey.sourceName
  };

  const catalogResult = await loadSourceFieldCatalogWithProvenance({
    connectionId: table.connectionId,
    schema: table.schema,
    sourceName: table.sourceName
  });
  const catalog: RowPolicyTableView["catalog"] =
    catalogResult.status === "loaded"
      ? { status: "loaded", catalogLoaded: true }
      : catalogResult.status === "manifest_unavailable"
        ? {
            status: "manifest_unavailable",
            catalogLoaded: false,
            stage: catalogResult.stage,
            reason: `row_policy_catalog_unavailable:${catalogResult.stage}:${catalogResult.reason}`
          }
        : {
            status: "catalog_capability_unknown",
            catalogLoaded: false,
            reason: `row_policy_catalog_capability_unknown:${catalogResult.reason}`
          };

  const roleBranches = base.roles.map((role) => roleBranch(base, role, table));
  const roleGrants: PreviewRoleGrant[] = roleBranches
    .filter((branch) => branch.rowGrant !== null)
    .map((branch) => ({ roleId: branch.roleId, grant: branch.rowGrant! }));
  const roleFailures = roleBranches
    .filter((branch) => branch.error)
    .map((branch) => ({ subjectId: branch.roleId, reason: branch.error! }));

  const agentRead = await readAgentBranches(
    base,
    table,
    roleGrants.map((grant) => grant.roleId)
  );

  // The final rows are the runtime product: the union AND the Agent's personal
  // row limits. `computeFinalRowsForTable` is the ONE implementation.
  const computed = computeFinalRowsForTable(tableKey, roleGrants, agentRead.inputs);

  const finalRowsByAgentId = new Map<string, RowGrant | null>();
  if (computed.ok) {
    for (const row of computed.preview.finalRowsByAgent) {
      if (!finalRowsByAgentId.has(row.agentId)) finalRowsByAgentId.set(row.agentId, row.finalRows);
    }
  }
  const agents: RowPolicyViewAgentBranch[] = agentRead.branches.map((branch) => ({
    ...branch,
    finalRows: finalRowsByAgentId.get(branch.agentId) ?? null
  }));

  const failures = [...roleFailures, ...agentRead.failures];
  const capabilities = base.roles.flatMap((role) => role.capabilities);
  const snapshot = snapshotContextOfBase(base, capabilities, failures);
  // Every required compile failed ⇒ `unavailable`, not a partial table (P1-1 §5.3).
  // A zero-row table would be indistinguishable from 「没有授权」.
  const state: RowPolicyTableView["state"] =
    everyCompileFailed(roleGrants.length, roleFailures.length) ? "unavailable" : snapshot.state;

  let status: RowPolicyViewStatus = "ok";
  let reason: string | undefined;
  let effectiveRowGrant: RowGrant | null = null;

  if (roleGrants.length === 0) {
    if (roleFailures.length > 0) {
      status = "compile_failed";
      reason = roleFailures[0]?.reason;
    } else {
      status = "no_applicable_grant";
      reason = "row_policy_no_applicable_grant";
    }
  } else {
    effectiveRowGrant = computed.ok ? computed.preview.effectiveRowGrant : null;
    const unsatisfiable = agentRead.failures.filter((failure) =>
      failure.reason.includes("final_rows_unsatisfiable")
    );
    if (agentRead.failures.length > 0 && agentRead.failures.length === unsatisfiable.length) {
      status = "final_rows_unsatisfiable";
      reason = "final_rows_unsatisfiable";
    } else if (!computed.ok) {
      status = "compile_failed";
      reason = computed.reason;
    }
  }

  return {
    snapshot,
    table,
    state,
    status,
    reason,
    roles: roleBranches,
    effectiveRowGrant,
    agents,
    catalog,
    failures
  };
}

/** One row of the table list (P1-1 §6.2). */
export type RowPolicyTableListEntry = {
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable: string;
  /** How many Roles grant this table. */
  roleCount: number;
  /** How many Agents reach this table. */
  agentCount: number;
  /** The union across Roles, or `null` when no Role grants the table. */
  effectiveRowGrant: RowGrant | null;
  /** `scoped` when any branch restricts rows. */
  restricted: boolean;
  /**
   * The grant column state, derived from the union this list already computed
   * (Spec §5.3). It is NOT a second read: no catalog is loaded per table.
   */
  grantStatus: RowPolicyGrantStatus;
  /**
   * The machine reason behind a failed `grantStatus`. It is never the visible
   * label — the page puts it on the cell's `title` only.
   */
  grantStatusReason?: string;
};

/**
 * The four states of the list's grant column (Spec §5.3).
 *
 * `no_applicable_grant` and `compile_failed` are two DIFFERENT failures: the
 * first says no Role grants the table, the second says the compile did not
 * produce a usable result. Folding them into one `null` is the 「—」 misread.
 */
export type RowPolicyGrantStatus =
  | "all"
  | "scoped"
  | "no_applicable_grant"
  | "compile_failed";

/**
 * Derive the grant column state from the union result the list already has.
 *
 * The union is the SAME `computeFinalRowsForTable(..., agents: [])` call the
 * list has always made — this only reads its outcome. `all` is claimed only
 * when the union really is `all`; a failed union splits on its reason so that
 * 「无授权」and「编译失败」never share one wording.
 */
export function rowPolicyGrantStatusOf(
  union:
    | { ok: true; preview: { effectiveRowGrant: RowGrant } }
    | { ok: false; reason: string }
): { grantStatus: RowPolicyGrantStatus; grantStatusReason?: string } {
  if (union.ok) {
    const grant = union.preview.effectiveRowGrant;
    return grant.kind === "all" ? { grantStatus: "all" } : { grantStatus: "scoped" };
  }
  return union.reason === "row_policy_no_applicable_grant"
    ? { grantStatus: "no_applicable_grant", grantStatusReason: union.reason }
    : { grantStatus: "compile_failed", grantStatusReason: union.reason };
}

// ─── REQ-0172 SC-06 — exact (Role × grant) folding keys ──────────────────────
//
// A Role's compiled capabilities are fan out per (tool × source), so one Role
// grants one table through EVERY data-plane tool it holds — the same `RowGrant`
// object repeated per tool. Folding those duplicates keeps the union honest
// (OR of identical arms is the identical arm) and shrinks the per-table work
// from O(R × Tools) to O(R). The fold is EXACT, never value-normalizing:
// `rowGrantDigest` is deliberately unusable here (it lower-cases fields /
// values and sorts `in` lists before hashing), so `1` vs `"1"` vs `true`,
// `0` vs `-0`, `NaN` vs `Infinity`, `eq` vs single-value `in`, reordered `in`
// lists and case/whitespace differences all keep their own entries and the
// existing union semantics decide.

function exactScalarFoldToken(value: string | number | boolean): string {
  if (typeof value === "string") return `s:${value}`;
  if (typeof value === "boolean") return `b:${value}`;
  return `n:${Object.is(value, -0) ? "-0" : String(value)}`;
}

function exactPredicateFoldToken(predicate: ResolvedRowPolicyPredicate): string {
  const values =
    predicate.op === "eq"
      ? [predicate.value === undefined ? null : exactScalarFoldToken(predicate.value)]
      : (predicate.values ?? []).map(exactScalarFoldToken);
  return JSON.stringify([predicate.field, predicate.sourceName, predicate.op, values]);
}

function exactGrantFoldKey(roleId: string, grant: RowGrant): string {
  return grant.kind === "all"
    ? JSON.stringify([roleId, "all"])
    : JSON.stringify([roleId, "scoped", grant.orArms.map((arm) => arm.map(exactPredicateFoldToken))]);
}

export type RowPolicyTableListFilters = {
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  roleId?: string;
  agentId?: string;
  /** Only tables whose row access is restricted. */
  restrictedOnly?: boolean;
};

export type RowPolicyTableList = {
  snapshot: SnapshotContext;
  state: SnapshotContext["state"];
  status: RowPolicyViewStatus;
  tables: RowPolicyTableListEntry[];
  failures: Array<{ subjectId: string; reason: string }>;
  page?: { page: number; pageSize: number; total: number };
  index?: Array<{ connectionId: string; schema: string; sourceName: string }>;
};

/**
 * List the tables that carry a row policy.
 *
 * The table set is deduplicated by the CANONICAL source key (connection /
 * schema / source name), so the same-named table of two Schemas stays two
 * entries (RTV-04 / P1-D7). The Role and Agent counts are NOT table counts and
 * are reported in their own columns.
 */
export type RowPolicyTableListOptions = {
  page?: number;
  pageSize?: number;
  /** When false, skips per-table grant compile (index-only read). */
  compileGrants?: boolean;
  /** When true, adds lightweight `index` rows for connection/schema pickers. */
  exposeIndex?: boolean;
};

export async function listRowPolicyTables(
  projectRoot: string,
  filters: RowPolicyTableListFilters = {},
  listOptions?: RowPolicyTableListOptions
): Promise<RowPolicyTableList> {
  const read = await readRowPolicyViewBase(projectRoot);
  if (!read.ok) {
    const snapshot = read.snapshot;
    return {
      snapshot: snapshotContextOf({ snapshot, failures: [], generation: currentPolicyGeneration() }),
      state: "unavailable",
      status: "unavailable",
      tables: [],
      failures: []
    };
  }
  const base = read.base;

  const byTable = new Map<
    string,
    {
      table: RowPolicyTableIdentity & { physicalTable: string };
      roleIds: Set<string>;
      grants: Array<{ roleId: string; grant: RowGrant }>;
      /** REQ-0172 SC-06 — exact fold keys already kept (same Role + same grant). */
      grantKeys: Set<string>;
    }
  >();
  for (const role of base.roles) {
    if (!role.ok) continue;
    for (const capability of role.capabilities) {
      // The CANONICAL source key, not a hand-rolled concatenation. The old
      // `${conn}${schema}${source}` had no separator, so
      // (conn="wh", schema="c", src="orders") and (conn="w", schema="hc",
      // src="orders") collapsed into one entry — two different tables merged,
      // their grants unioned, and an `all` grant absorbed the `scoped` one
      // (RTV-04 / P1-D7).
      const key = tableCountKey(capability);
      const entry = byTable.get(key) ?? {
        table: {
          connectionId: capability.connectionId,
          schema: capability.schema,
          sourceName: capability.sourceName,
          physicalTable: capability.physicalTable
        },
        roleIds: new Set<string>(),
        grants: [],
        grantKeys: new Set<string>()
      };
      entry.roleIds.add(role.roleId);
      // REQ-0172 SC-06 — capabilities are materialized per (tool × source), so
      // the SAME Role repeats the SAME grant for every data-plane tool it
      // holds. Only the (Role + EXACT grant) duplicates fold; any true
      // difference keeps its own entry and the existing union/merge decides.
      const foldKey = exactGrantFoldKey(role.roleId, capability.rowGrant);
      if (!entry.grantKeys.has(foldKey)) {
        entry.grantKeys.add(foldKey);
        entry.grants.push({ roleId: role.roleId, grant: capability.rowGrant });
      }
      byTable.set(key, entry);
    }
  }

  // The Agents that reach a table are the Agents whose Role set intersects the
  // granting Roles of that table. The count is the CONFIGURED reach (P1-1 §6.2
  // 「涉及 Agent 数」): membership of the granting Roles, same as the single-
  // table view that keeps disabled Agents visible with their `enabled` flag —
  // the enabled-only 「有效授权」count lives on a different surface
  // (`authorizedCountsFromBatch`) and must not leak into this column.
  //
  // REQ-0172 SC-06 — index members per Role ONCE, then reuse the union per
  // ACTUAL granting-role combination instead of scanning every user against
  // every table (was O(U × T_all)): 200 tables granted by the same 1-Role
  // combination with 500 Agents build the member union exactly once.
  const membersByRole = new Map<string, string[]>();
  const users = base.config.users ?? [];
  for (const user of users) {
    const roleIds = Array.isArray(user.roles)
      ? user.roles.filter((value): value is string => typeof value === "string")
      : typeof user.role === "string" && user.role.trim()
        ? [user.role.trim()]
        : [];
    for (const roleId of roleIds) {
      const members = membersByRole.get(roleId);
      if (members) members.push(user.id);
      else membersByRole.set(roleId, [user.id]);
    }
  }
  const agentReachByCombination = new Map<string, Set<string>>();
  const agentReachOf = (roleIds: Set<string>): Set<string> => {
    const combinationKey = JSON.stringify([...roleIds].sort());
    const hit = agentReachByCombination.get(combinationKey);
    if (hit) return hit;
    const reach = new Set<string>();
    for (const roleId of roleIds) {
      for (const memberId of membersByRole.get(roleId) ?? []) reach.add(memberId);
    }
    agentReachByCombination.set(combinationKey, reach);
    return reach;
  };

  type RowPolicyTableIndexRow = {
    table: RowPolicyTableIdentity & { physicalTable: string };
    roleCount: number;
    agentCount: number;
    restricted: boolean;
    roleGrants: PreviewRoleGrant[];
  };

  const indexRows: RowPolicyTableIndexRow[] = [];
  for (const entry of byTable.values()) {
    if (filters.connectionId && normalize(filters.connectionId) !== normalize(entry.table.connectionId)) continue;
    if (filters.schema && normalize(filters.schema) !== normalize(entry.table.schema)) continue;
    if (filters.sourceName && normalize(filters.sourceName) !== normalize(entry.table.sourceName)) continue;
    if (filters.roleId && !entry.roleIds.has(filters.roleId)) continue;
    const agents = agentReachOf(entry.roleIds);
    if (filters.agentId && !agents.has(filters.agentId)) continue;
    const roleGrants: PreviewRoleGrant[] = entry.grants.map((item) => ({
      roleId: item.roleId,
      grant: item.grant
    }));
    const restricted = entry.grants.some((item) => item.grant.kind === "scoped");
    if (filters.restrictedOnly && !restricted) continue;
    indexRows.push({
      table: entry.table,
      roleCount: entry.roleIds.size,
      agentCount: agents.size,
      restricted,
      roleGrants
    });
  }
  indexRows.sort(
    (a, b) =>
      a.table.connectionId.localeCompare(b.table.connectionId) ||
      a.table.schema.localeCompare(b.table.schema) ||
      a.table.sourceName.localeCompare(b.table.sourceName)
  );

  const enrichRowPolicyTableIndexRow = (row: RowPolicyTableIndexRow): RowPolicyTableListEntry => {
    const union = computeFinalRowsForTable(
      {
        connectionId: row.table.connectionId,
        schema: row.table.schema,
        sourceName: row.table.sourceName
      },
      row.roleGrants,
      []
    );
    const grantState = rowPolicyGrantStatusOf(union);
    return {
      ...row.table,
      roleCount: row.roleCount,
      agentCount: row.agentCount,
      effectiveRowGrant: union.ok ? union.preview.effectiveRowGrant : null,
      restricted: row.restricted,
      grantStatus: grantState.grantStatus,
      grantStatusReason: grantState.grantStatusReason
    };
  };

  const compileGrants = listOptions?.compileGrants !== false;
  const rowsForCompile =
    listOptions?.page !== undefined && listOptions?.pageSize !== undefined
      ? indexRows.slice(
          (listOptions.page - 1) * listOptions.pageSize,
          listOptions.page * listOptions.pageSize
        )
      : indexRows;
  const tables: RowPolicyTableListEntry[] = compileGrants
    ? rowsForCompile.map(enrichRowPolicyTableIndexRow)
    : [];

  // Every required compile failed ⇒ `unavailable`, NOT 「0 张表」. The single-
  // table view already answered this with `everyCompileFailed`; the list view
  // answered it with `no_match` + `partial`, so the two read paths of the SAME
  // module disagreed on the same condition (P1-1 §5.3 / RTV-05).
  const summary = rowPolicyViewSummaryOfBase(base);
  return {
    snapshot: summary.snapshot,
    state: summary.state,
    // A DEGRADED snapshot (`state: "unavailable"` without a compile failure)
    // still lists its rows; 「全部失败」alone flips the status (RTV-05).
    status: summary.allCompilesFailed ? "unavailable" : indexRows.length === 0 ? "no_match" : "ok",
    tables,
    failures: summary.failures,
    ...(listOptions?.page !== undefined && listOptions?.pageSize !== undefined
      ? { page: { page: listOptions.page, pageSize: listOptions.pageSize, total: indexRows.length } }
      : {}),
    ...(listOptions?.exposeIndex
      ? {
          index: indexRows.map((row) => ({
            connectionId: row.table.connectionId,
            schema: row.table.schema,
            sourceName: row.table.sourceName
          }))
        }
      : {})
  };
}

export type RowPolicyFilterOptions = {
  snapshot: SnapshotContext;
  state: SnapshotContext["state"];
  status: RowPolicyViewStatus;
  connections: string[];
  schemaOptions: Array<{ connectionId: string; schema: string }>;
  failures: Array<{ subjectId: string; reason: string }>;
};

/** Connection / Schema only — no per-table row grants (REQ-0145). */
export async function listRowPolicyFilterOptions(projectRoot: string): Promise<RowPolicyFilterOptions> {
  const list = await listRowPolicyTables(projectRoot, {}, { compileGrants: false, exposeIndex: true });
  const schemaOptionMap = new Map<string, { connectionId: string; schema: string }>();
  for (const row of list.index ?? []) {
    const key = `${row.connectionId}\u0000${row.schema}`;
    if (!schemaOptionMap.has(key)) schemaOptionMap.set(key, { connectionId: row.connectionId, schema: row.schema });
  }
  const schemaOptions = [...schemaOptionMap.values()].sort(
    (a, b) => a.connectionId.localeCompare(b.connectionId) || a.schema.localeCompare(b.schema)
  );
  const connections = [...new Set(schemaOptions.map((row) => row.connectionId))].sort();
  return {
    snapshot: list.snapshot,
    state: list.state,
    status: list.status,
    connections,
    schemaOptions,
    failures: list.failures
  };
}
