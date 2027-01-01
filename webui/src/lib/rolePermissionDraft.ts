/**
 * T1 — 草稿纯函数：角色权限配置信息架构 (Spec WO-202609-23)
 *
 * 纯函数，无副作用，无外部依赖。与 acl.ts 的 ABSOLUTE_DENY_TOOLS 保持集合相等
 * 由 server/__tests__/role-permission-draft-parity.test.ts 静态 import 断言。
 */

import type { RoleRowPolicyPredicate, RoleUserReference } from "./types";

// ─── AbsoluteDeny ────────────────────────────────────────────────────────────

/**
 * 系统绝对禁止工具名数组。成员集合必须与 webui/server/proxy/acl.ts 的
 * ABSOLUTE_DENY_TOOLS 相等（由 parity 测试静态断言）。
 */
export const ABSOLUTE_DENY_TOOL_NAMES = [
  "sl_query",
  "sl_read_source",
  "sql_execution",
  "sql_dialect_notes",
  "memory_ingest",
  "memory_ingest_status",
] as const;

// ─── Presets ─────────────────────────────────────────────────────────────────

/**
 * 只读问答预设：全部只读问答查数工具，不含 sl_validate、不含 Wiki / Skill 通道。
 *
 * 名单只以本常量为准。新建角色默认见 `BUSINESS_QA_PRESET`
 *（Spec lucy-20261104-role-create-business-qa-defaults）。
 */
export const READONLY_QA_PRESET = [
  "lucy_catalog",
  "lucy_read_source",
  "lucy_query",
  "lucy_explain_query",
  "lucy_freshness",
  "lucy_begin_question",
  "lucy_continue_question",
] as const;

/**
 * Wiki / Skill discover + read channels (Spec §4.2). A Role must list them to open a channel;
 * object ACL is decided separately.
 */
export const CONTEXT_TOOL_NAMES = [
  "wiki_search",
  "wiki_read",
  "lucy_skill_search",
  "lucy_skill_read",
] as const;

/**
 * 业务问答预设：只读问答 ∪ Wiki / Skill 通道。不含 sl_validate / lucy_ops_*。
 *
 * 新建角色默认预选该全集（Spec lucy-20261104-role-create-business-qa-defaults §3.1）。
 * 禁止在调用处另抄一份名单。
 */
export const BUSINESS_QA_PRESET = [
  ...READONLY_QA_PRESET,
  ...CONTEXT_TOOL_NAMES,
] as const;

/**
 * 控制面工具由 role.allow.ops 授权，不能在工具页写进 allow.tools。
 * 成员必须与 webui/server/ops/control-plane.ts 的 CONTROL_PLANE_TOOL_NAMES 相等。
 */
export const CONTROL_PLANE_TOOL_NAMES = [
  "lucy_ops_connection_tables",
  "lucy_ops_source_import",
  "ops_semantic_publish",
  "lucy_ops_concept_list",
  "lucy_ops_concept_show",
  "lucy_ops_concept_summary",
  "lucy_ops_concept_scan",
  "lucy_ops_concept_set_canonical",
  "lucy_ops_concept_reject",
  "lucy_ops_runtime_status",
  "lucy_ops_publish_status",
  "lucy_ops_connection_status",
  "lucy_ops_semantic_inventory",
  "lucy_ops_skill_inventory",
  "lucy_ops_wiki_inventory",
  "gov_wiki_content_apply",
  "gov_wiki_access_apply",
  "gov_role_apply",
  "gov_row_policy_apply",
  "gov_role_read",
  "gov_row_policy_read",
  "gov_agent_read",
  "gov_agent_apply",
  "gov_token_apply",
  "gov_token_read",
  "gov_schema_manifest_apply",
  "gov_source_semantic_get",
  "lucy_ops_diagnose",
] as const;

const controlPlaneNames = new Set<string>(CONTROL_PLANE_TOOL_NAMES);

/** The admin catalog may display an alias and supply its canonical name separately. */
export function isControlPlaneCandidate(tool: { name: string; canonicalName?: string }): boolean {
  return controlPlaneNames.has(tool.name) || (tool.canonicalName !== undefined && controlPlaneNames.has(tool.canonicalName));
}

// ─── Types ───────────────────────────────────────────────────────────────────

/** Spec 150: v2 editing supports explicit names or catalog binding only. */
export type ScopeMode = "names" | "catalog_bound";

export type PresetName = "业务问答" | "只读问答";

export interface PartitionedTools {
  /** 可授予工具（不属于 AbsoluteDeny）。 */
  grantable: string[];
  /** 被拒绝工具（仅含 AbsoluteDeny 成员）。 */
  rejected: string[];
}

/** 行策略谓词标量取值——与服务端 access.yaml 载荷（`RoleRowPolicyPredicate`）同源。 */
export type RowPolicyPredicateScalar = NonNullable<RoleRowPolicyPredicate["value"]>;

export interface RowPolicyPredicateDraft {
  field: string;
  op: "eq" | "in";
  /**
   * eq 时为单值标量，in 时为有序标量数组。
   *
   * REQ-0172 CR-02 — 回显精确保留服务端读回的标量类型（number/boolean/string）、
   * 字符串空白与 in 成员顺序；用户真实编辑产生的新值是文本输入的字符串，
   * 未编辑的谓词成员不得被强转变型。
   */
  value: RowPolicyPredicateScalar | RowPolicyPredicateScalar[];
}

/**
 * Lucy v0.25 P1-1 §3.1 — 行策略模板名的形状。
 *
 * 与服务端 `webui/server/admin/row-policy-types.ts` 的
 * `ROW_POLICY_TEMPLATE_NAME_PATTERN` 同源：模板名要能当 YAML 键、也要能当界面标识。
 * 前端只做**同形校验**（提前拒绝明显非法的名字），可绑定性仍然只由服务端目录判定。
 */
export const ROW_POLICY_TEMPLATE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export interface RowPolicyV2Draft {
  version: 2;
  any_of: Array<{ all_of: RoleRowPolicyPredicate[] }>;
}

export interface TableGrant {
  connection: string;
  schema: string;
  /** 表的 source name（schema 内）。 */
  name: string;
  /** 行级策略谓词列表（v1 简单表单）。空或 undefined 表示无 v1 内联条件。 */
  predicates?: RowPolicyPredicateDraft[];
  /** REQ-0273 — 服务端回读或规范化后的 v2 分组结构（保留分支边界，不丢组）。 */
  rowPolicyV2?: RowPolicyV2Draft;
  /** REQ-0273 — 单表抽屉内编辑的临时 SQL 条件文本（仅治理请求发送，服务端解析为 v2）。 */
  sqlCondition?: string;
  /**
   * Lucy v0.25 P1-1 §3.1 — 引用的行策略模板名。
   *
   * 引用只作**溯源**：模板谓词在运行态展开后与内联谓词进入同一份 `predicates`
   * （同一条选择器内 AND）。配置里保留引用形态，不写展开后的产物。
   */
  rowPolicyTemplate?: string;
}

export type PermissionSection = "overview" | "tables" | "tools" | "rowPolicy" | "usage";

export type RolePermissionDraft = {
  roleId: string;
  description: string;
  scope:
    | { mode: "names"; tables: TableGrant[] }
    | { mode: "catalog_bound"; connections: string[] };
  tools: string[];
  /**
   * REQ-0161 §5.3 — 配置运维复制的授权连接选择（精确连接 ID，初始待选）。
   * 仅 lucy_config 复制模式使用；普通新建／编辑／复制保持缺省，不参与序列化。
   */
  opsConnections?: string[];
  assistantActions?: string[];
  publishConnections?: string[];
  wikiPresetEdits?: Record<number, { mode: string; ids: string }>;
};

export type PermissionRisk = "expanded" | "contracted" | "mixed" | "unchanged";

export interface PermissionImpactSummary {
  tablesAdded: string[];
  tablesRemoved: string[];
  toolsAdded: string[];
  toolsRemoved: string[];
  rowPoliciesChanged: string[];
  rejectedToolsRemoved: string[];
  catalogBoundChange: "enabled" | "disabled" | null;
  risk: PermissionRisk;
  affectedAgents: RoleUserReference[];
}

/**
 * Lucy v0.25 P1-1 §3.1 — 选择器上的行策略引用形态。
 *
 * `template` 是引用（可缺省 `predicates`），`predicates` 是内联谓词。
 * 两者同时存在时，运行态把它们展开进同一份谓词列表，在同一条选择器内取交集。
 */
export interface RowPolicyReferenceDraft {
  /** 引用的行策略模板名。 */
  template?: string;
  /**
   * REQ-0172 CR-01 — 组级内联谓词，整个选择器只存一份（长度 = 组内互异谓词数 P）。
   */
  predicates?: Array<{
    field: string;
    op: "eq" | "in" | "not_in";
    value?: RowPolicyPredicateScalar;
    values?: RowPolicyPredicateScalar[];
  }>;
  /** REQ-0273 — v2 持久化分组形态，与 predicates / sql_condition 互斥。 */
  version?: 2;
  any_of?: Array<{ all_of: RoleRowPolicyPredicate[] }>;
  /** REQ-0273 — 临时治理请求 SQL 条件文本，服务端解析规范化为 v2，不落盘。 */
  sql_condition?: string;
}

/** 输出给 access.yaml 的 names selector（草稿形态）。 */
export interface NamesSelectorDraft {
  connection: string;
  schema: string;
  names: string[];
  /** 仅在有行策略时写入 "scoped"。 */
  row_access?: "scoped";
  /**
   * 仅在 row_access === "scoped" 时写入。
   * predicates 格式与 acl.ts compileScopedRowGrant 期待的 YAML 形状一致；
   * template 是 P1-1 的引用形态（模板谓词在前、内联谓词在后，同一条选择器内 AND）。
   */
  row_policy?: RowPolicyReferenceDraft;
}

/**
 * Lucy v0.25 P1-1 §3.1 — 服务端回读的 Role 选择器（带模板引用）。
 *
 * 服务端的 `role_policy` 是 `{ template?, predicates? }`；`types.ts` 的
 * `RoleRowPolicy` 仍是旧形态（只有 `predicates`），所以角色详情读回时用这个
 * 放宽后的形状，不改共享类型文件。
 */
export interface RoleSelectorWithTemplate {
  connection?: string;
  schema: string;
  names?: string[];
  prefix?: string;
  row_access?: "all" | "scoped";
  row_policy?: {
    template?: string;
    predicates?: Array<{
      field: string;
      op: "eq" | "in" | "not_in";
      value?: string | number | boolean;
      values?: Array<string | number | boolean>;
    }>;
    version?: 2;
    any_of?: Array<{ all_of: RoleRowPolicyPredicate[] }>;
    sql_condition?: string;
  };
}

export interface RowPolicyDigestEntry {
  /** 表名（用于摘要文案）。 */
  table: string;
  field: string;
  /** 取值（eq 时为单值字符串，in 时为 "v1, v2" 形式）。 */
  value: string;
}

export interface DigestInput {
  connections: string[];
  tableCount: number;
  /** null 时省略「（对应 M 个已发布指标）」，禁止输出「对应 0 个」。 */
  publishedMeasureCount: number | null;
  toolCount: number;
  mode: ScopeMode;
  rowPolicies?: RowPolicyDigestEntry[];
}

// ─── Preset functions ─────────────────────────────────────────────────────────

/**
 * Stamp：返回预设的完整副本，忽略 current。不是并集。
 */
export function stampPreset(
  _current: readonly string[] | string[],
  preset: readonly string[] | string[]
): string[] {
  return [...preset];
}

/**
 * 集合精确相等时返回预设名称；多一个或少一个返回 null；顺序无关。
 * 业务问答优先于只读问答（全集匹配）。
 */
export function matchingPresetName(tools: string[]): PresetName | null {
  const toolSet = new Set(tools);
  const businessSet = new Set<string>(BUSINESS_QA_PRESET);
  const readonlySet = new Set<string>(READONLY_QA_PRESET);

  if (toolSet.size === businessSet.size && [...businessSet].every((tool) => toolSet.has(tool))) {
    return "业务问答";
  }
  if (toolSet.size === readonlySet.size && [...readonlySet].every((tool) => toolSet.has(tool))) {
    return "只读问答";
  }
  return null;
}

// ─── Tool partition ───────────────────────────────────────────────────────────

/**
 * 拆分可授与工具和拒绝工具。rejected 只含 AbsoluteDeny 成员。
 */
export function partitionGrantableTools(tools: string[]): PartitionedTools {
  const denySet = new Set<string>(ABSOLUTE_DENY_TOOL_NAMES);
  const grantable: string[] = [];
  const rejected: string[] = [];
  for (const tool of tools) {
    if (denySet.has(tool)) {
      rejected.push(tool);
    } else {
      grantable.push(tool);
    }
  }
  return { grantable, rejected };
}

// ─── Connection derivation ────────────────────────────────────────────────────

/**
 * 从已选表或手工列表推导连接列表。
 * - names：连接 = 已选表的连接去重（顺序保留首次出现）。
 * - catalog_bound：连接 = 调用方传入的手工列表，不从空表树推导。
 */
export function deriveConnections(
  tables: Array<{ connection: string }>,
  mode: ScopeMode,
  catalogConnections?: string[]
): string[] {
  if (mode === "catalog_bound") {
    return catalogConnections ? [...catalogConnections] : [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const t of tables) {
    if (!seen.has(t.connection)) {
      seen.add(t.connection);
      result.push(t.connection);
    }
  }
  return result;
}

// ─── Table grant grouping ─────────────────────────────────────────────────────

/**
 * 把表授权列表合并为 names selector 数组：
 * - 同连接 + 同 Schema + 行策略完全相同的表，合并为一个 names selector。
 * - 策略不同的表拆成独立 selector。
 * - 全部行：不写 row_policy，不写 row_access。
 * - 限定行：写 row_access: "scoped" 与组级 row_policy.predicates（REQ-0172 CR-01：
 *   组内谓词是单一副本，长度 = P，不按表数 N × P 复制，也不注入伪 sourceName）。
 *
 * Lucy v0.25 P1-1 §3.1：引用模板的表按**模板名**分组——模板不同的表不能合并，
 * 否则一条选择器只能写一个模板名。分组键因此包含模板名。
 */
function formatSqlScalarClient(value: RowPolicyPredicateScalar): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * REQ-0273 — Render persisted v2 `any_of` groups into readable canonical SQL for
 * the single-table drawer editor.
 */
export function formatRowPolicyV2ToSqlClient(v2: RowPolicyV2Draft): string {
  const groupExprs = v2.any_of.map((group) => {
    const parts = group.all_of.map((pred) => {
      if (pred.op === "eq") {
        return `${pred.field} = ${formatSqlScalarClient(pred.value ?? "")}`;
      }
      const vals = (pred.values ?? []).map(formatSqlScalarClient).join(", ");
      return `${pred.field} ${pred.op === "not_in" ? "NOT IN" : "IN"} (${vals})`;
    });
    const joined = parts.join(" AND ");
    return v2.any_of.length > 1 && parts.length > 1 ? `(${joined})` : joined;
  });
  return groupExprs.join(" OR ");
}

/**
 * REQ-0273 (E10) — Determine whether a v2 policy can be losslessly switched back
 * to the legacy simple eq/in form.
 */
export function canSwitchV2ToSimpleForm(
  v2: RowPolicyV2Draft | undefined
): { allowed: true; predicates: RowPolicyPredicateDraft[] } | { allowed: false; reason: string } {
  if (!v2) return { allowed: true, predicates: [] };
  if (v2.any_of.length !== 1) {
    return { allowed: false, reason: "包含多个 OR 分组，无法无损切回简单表单" };
  }
  const group = v2.any_of[0]!;
  if (group.all_of.some((p) => p.op === "not_in")) {
    return { allowed: false, reason: "包含「不属于（NOT IN）」条件，无法无损切回简单表单" };
  }
  return {
    allowed: true,
    predicates: group.all_of.map((p) => ({
      field: p.field,
      op: p.op === "in" ? "in" : "eq",
      value: p.op === "in" ? [...(p.values ?? [])] : (p.value ?? "")
    }))
  };
}

export function groupTableGrants(tables: TableGrant[]): NamesSelectorDraft[] {
  const groups = new Map<
    string,
    {
      connection: string;
      schema: string;
      names: string[];
      predicates?: RowPolicyPredicateDraft[];
      rowPolicyV2?: RowPolicyV2Draft;
      sqlCondition?: string;
      template?: string;
    }
  >();

  for (const table of tables) {
    const template = table.rowPolicyTemplate?.trim() || undefined;
    const sqlCondition = table.sqlCondition?.trim() ? table.sqlCondition : undefined;
    const rowPolicyV2 = !sqlCondition && table.rowPolicyV2?.any_of?.length ? table.rowPolicyV2 : undefined;
    const predicates = !sqlCondition && !rowPolicyV2 && table.predicates?.length ? table.predicates : undefined;

    // REQ-0273: SQL condition & v2 policies keep their exact group/table boundaries.
    const policyPart = sqlCondition
      ? `sql:${table.name}:${sqlCondition}`
      : rowPolicyV2
        ? `v2:${JSON.stringify(rowPolicyV2)}`
        : predicates
          ? `v1:${JSON.stringify(predicates.map((p) => ({ field: p.field, op: p.op, value: p.value })))}`
          : "";
    const groupKey = `${table.connection}\0${table.schema}\0${template ?? ""}\0${policyPart}`;

    const existing = groups.get(groupKey);
    if (existing) {
      existing.names.push(table.name);
    } else {
      groups.set(groupKey, {
        connection: table.connection,
        schema: table.schema,
        names: [table.name],
        predicates,
        rowPolicyV2,
        sqlCondition,
        template,
      });
    }
  }

  return [...groups.values()].map((group): NamesSelectorDraft => {
    if (!group.template && !group.sqlCondition && !group.rowPolicyV2 && (!group.predicates || group.predicates.length === 0)) {
      return {
        connection: group.connection,
        schema: group.schema,
        names: group.names,
      };
    }

    if (group.sqlCondition) {
      return {
        connection: group.connection,
        schema: group.schema,
        names: group.names,
        row_access: "scoped",
        row_policy: {
          ...(group.template ? { template: group.template } : {}),
          sql_condition: group.sqlCondition,
        },
      };
    }

    if (group.rowPolicyV2) {
      return {
        connection: group.connection,
        schema: group.schema,
        names: group.names,
        row_access: "scoped",
        row_policy: {
          ...(group.template ? { template: group.template } : {}),
          version: 2,
          any_of: group.rowPolicyV2.any_of,
        },
      };
    }

    const predicates: NonNullable<RowPolicyReferenceDraft["predicates"]> = (group.predicates ?? []).map((p) => {
      if (p.op === "in") {
        return {
          field: p.field,
          op: "in" as const,
          values: Array.isArray(p.value) ? [...p.value] : [p.value],
        };
      }
      return {
        field: p.field,
        op: "eq" as const,
        value: Array.isArray(p.value) ? p.value[0] : p.value,
      };
    });

    return {
      connection: group.connection,
      schema: group.schema,
      names: group.names,
      row_access: "scoped",
      row_policy: {
        ...(group.template ? { template: group.template } : {}),
        ...(predicates.length > 0 ? { predicates } : {}),
      },
    };
  });
}

// ─── Expansion notice ─────────────────────────────────────────────────────────

/**
 * 扩权模式的警示文案。
 * - names：null（无扩权）。
 * - catalog_bound：「已声明连接上，后续新启用的表自动进入，并走扩权审计」。
 */
export function expansionNotice(mode: ScopeMode): string | null {
  switch (mode) {
    case "names":
      return null;
    case "catalog_bound":
      return "已声明连接上，后续新启用的表自动进入，并走扩权审计";
  }
}

// ─── buildTableAllow ─────────────────────────────────────────────────────────

/**
 * Output type for buildTableAllow.
 * Differs from NamesSelectorDraft: all-row tables carry row_access: "all" explicitly.
 */
export interface TableAllowSelector {
  connection: string;
  schema: string;
  names: string[];
  /** "all" = no row restriction (explicit); "scoped" = row_policy applies. */
  row_access?: "all" | "scoped";
  /**
   * P1-1 §3.1：`template` 是引用，`predicates` 是内联谓词。
   * 只引用模板时 `predicates` 缺省；两者并用时服务端把模板谓词展开到内联谓词之前，
   * 在同一条选择器内取交集。
   */
  row_policy?: RowPolicyReferenceDraft;
}

export interface TableAllowOutput {
  connections: string[];
  /** Absent for catalog_bound mode. */
  tableSelectors?: TableAllowSelector[];
  /** Present only for catalog_bound. */
  source_scope?: "catalog_bound";
}

export interface BuildTableAllowInput {
  mode: ScopeMode;
  tables: TableGrant[];
  /** Connections passed explicitly for catalog_bound mode. */
  manualConnections?: string[];
}

/**
 * Converts the form state into access.yaml–shaped table allow spec.
 *
 * Behaviours locked by T5:
 * - Two same-schema all-row tables → one names selector; row_access: "all".
 * - One table with row policy → two selectors; scoped has row_policy; all-row has row_access: "all".
 * - catalog_bound → connections from manualConnections; source_scope: "catalog_bound"; no tableSelectors.
 */
export function buildTableAllow({
  mode,
  tables,
  manualConnections,
}: BuildTableAllowInput): TableAllowOutput {
  if (mode === "catalog_bound") {
    return {
      connections: manualConnections ? [...manualConnections] : [],
      source_scope: "catalog_bound",
    };
  }

  const connections = deriveConnections(tables, mode, manualConnections);
  const grouped = groupTableGrants(tables);

  const tableSelectors: TableAllowSelector[] = grouped.map((sel) => {
    if (!sel.row_access) {
      // All-row: write explicit "all" so downstream callers can distinguish from absent.
      return {
        connection: sel.connection,
        schema: sel.schema,
        names: sel.names,
        row_access: "all" as const,
      };
    }
    return {
      connection: sel.connection,
      schema: sel.schema,
      names: sel.names,
      row_access: "scoped" as const,
      row_policy: sel.row_policy,
    };
  });

  return { connections, tableSelectors };
}

// ─── Spec 150 shared draft / impact helpers ────────────────────────────────

export function permissionTableKey(table: Pick<TableGrant, "connection" | "schema" | "name">): string {
  return `${table.connection}/${table.schema}/${table.name}`;
}

/**
 * hash / 影响比较共用的谓词归一化。
 *
 * REQ-0172 CR-02 — 保留标量类型：1 与 "1"、false 与 "false" 是不同取值，
 * 必须计为变更，不得 String 强转抹平；空串过滤只丢 ""，不得误丢 0 / false。
 * 字符串成员沿用 trim 与空串剔除，in 成员排序去重的语义归一不变。
 */
function normalizedPredicate(predicate: RowPolicyPredicateDraft): RowPolicyPredicateDraft {
  const field = predicate.field.trim();
  if (predicate.op === "in") {
    const values = (Array.isArray(predicate.value) ? predicate.value : String(predicate.value).split(","))
      .map((value) => (typeof value === "string" ? value.trim() : value))
      .filter((value) => value !== "");
    return { field, op: "in", value: [...new Set(values)].sort() };
  }
  const scalar = Array.isArray(predicate.value) ? (predicate.value[0] ?? "") : predicate.value;
  return { field, op: "eq", value: typeof scalar === "string" ? scalar.trim() : scalar };
}

export function normalizeRolePermissionDraft(draft: RolePermissionDraft): RolePermissionDraft {
  const tools = [...new Set(draft.tools.map((tool) => tool.trim()).filter(Boolean))].sort();
  // REQ-0161 §5.3 — 授权连接选择参与草稿指纹：连接变化必须使确认面失效并重新预览。
  const opsConnections = draft.opsConnections === undefined
    ? undefined
    : [...new Set(draft.opsConnections.map((connection) => connection.trim()).filter(Boolean))].sort();
  const opsPart = {
    ...(opsConnections === undefined ? {} : { opsConnections }),
    ...(draft.publishConnections ? { publishConnections: [...new Set(draft.publishConnections)].sort() } : {}),
    ...(draft.assistantActions ? { assistantActions: [...draft.assistantActions].sort() } : {}),
    ...(draft.wikiPresetEdits ? { wikiPresetEdits: draft.wikiPresetEdits } : {})
  };
  if (draft.scope.mode === "catalog_bound") {
    return {
      roleId: draft.roleId.trim(),
      description: draft.description.trim(),
      scope: {
        mode: "catalog_bound",
        connections: [...new Set(draft.scope.connections.map((connection) => connection.trim()).filter(Boolean))].sort(),
      },
      tools,
      ...opsPart,
    };
  }

  const tables = draft.scope.tables
    .map((table) => ({
      connection: table.connection.trim(),
      schema: table.schema.trim(),
      name: table.name.trim(),
      // P1-1 §3.1：模板引用参与草稿摘要——只加模板（不加内联条件）也是一次变更。
      ...(table.rowPolicyTemplate?.trim()
        ? { rowPolicyTemplate: table.rowPolicyTemplate.trim() }
        : {}),
      ...(table.sqlCondition?.trim()
        ? { sqlCondition: table.sqlCondition }
        : {}),
      ...(table.rowPolicyV2?.any_of?.length
        ? { rowPolicyV2: table.rowPolicyV2 }
        : {}),
      ...(table.predicates?.length
        ? { predicates: table.predicates.map(normalizedPredicate).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) }
        : {}),
    }))
    .filter((table) => table.connection && table.schema && table.name)
    .sort((a, b) => permissionTableKey(a).localeCompare(permissionTableKey(b)));

  return {
    roleId: draft.roleId.trim(),
    description: draft.description.trim(),
    scope: { mode: "names", tables },
    tools,
    ...opsPart,
  };
}

export function rolePermissionDraftHash(draft: RolePermissionDraft): string {
  return JSON.stringify(normalizeRolePermissionDraft(draft));
}

/**
 * REQ-0389 — 只覆盖授权字段的指纹（不含 description / roleId）。
 *
 * 仅用于判断「本次保存是否只改了备注」；绝不用于重建权威 allow。基线保留服务端
 * 原始工具列表（含顺序、重复项与被拒绝工具），因此被 UI 过滤掉系统禁止工具时
 * 两侧指纹不相等，仍走完整授权提交流程（沿用既有显式移除告警）。
 */
export function roleAuthorizationFingerprint(draft: RolePermissionDraft): string {
  const normalized = normalizeRolePermissionDraft(draft);
  return JSON.stringify({
    scope: normalized.scope,
    tools: normalized.tools,
    ...(normalized.opsConnections === undefined ? {} : { opsConnections: normalized.opsConnections }),
    ...(normalized.assistantActions === undefined ? {} : { assistantActions: normalized.assistantActions }),
    ...(normalized.publishConnections === undefined ? {} : { publishConnections: normalized.publishConnections }),
    ...(normalized.wikiPresetEdits === undefined ? {} : { wikiPresetEdits: normalized.wikiPresetEdits })
  });
}

/**
 * REQ-0389 SC-01 — 同一版本基线与当前草稿仅 description 不同。
 *
 * 行策略、连接、目录绑定、工具、授权连接与助手授权任一变化都返回 false；
 * 描述未变化也返回 false（避免把无变更保存误判为「仅改备注」）。
 */
export function isDescriptionOnlyDraftChange(
  baseline: RolePermissionDraft,
  draft: RolePermissionDraft
): boolean {
  if (baseline.description.trim() === draft.description.trim()) return false;
  return roleAuthorizationFingerprint(baseline) === roleAuthorizationFingerprint(draft);
}

/**
 * 一张表的行策略指纹。
 *
 * P1-1 §3.1：模板引用参与指纹——「只加模板、不加内联条件」也是一次行策略变更，
 * 不能因为谓词数组为空就被当成没变。
 */
function policyHash(table: TableGrant | undefined): string {
  if (!table) return "";
  const template = table.rowPolicyTemplate?.trim() ?? "";
  const sqlCond = table.sqlCondition?.trim() ? table.sqlCondition : "";
  const v2 = table.rowPolicyV2?.any_of?.length ? JSON.stringify(table.rowPolicyV2) : "";
  const predicates = table.predicates?.length
    ? JSON.stringify(table.predicates.map(normalizedPredicate).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
    : "";
  if (!template && !sqlCond && !v2 && !predicates) return "";
  return `${template}|${sqlCond}|${v2}|${predicates}`;
}

export function derivePermissionImpact(
  baseline: RolePermissionDraft,
  draft: RolePermissionDraft,
  rejectedToolsRemoved: string[] = [],
  affectedAgents: RoleUserReference[] = []
): PermissionImpactSummary {
  const before = normalizeRolePermissionDraft(baseline);
  const after = normalizeRolePermissionDraft(draft);
  const beforeTables = before.scope.mode === "names" ? before.scope.tables : [];
  const afterTables = after.scope.mode === "names" ? after.scope.tables : [];
  const beforeByKey = new Map(beforeTables.map((table) => [permissionTableKey(table), table]));
  const afterByKey = new Map(afterTables.map((table) => [permissionTableKey(table), table]));
  const tablesAdded = [...afterByKey.keys()].filter((key) => !beforeByKey.has(key));
  const tablesRemoved = [...beforeByKey.keys()].filter((key) => !afterByKey.has(key));
  const rowPoliciesChanged = [...new Set([...beforeByKey.keys(), ...afterByKey.keys()])]
    .filter((key) => beforeByKey.has(key) && afterByKey.has(key))
    .filter((key) => policyHash(beforeByKey.get(key)) !== policyHash(afterByKey.get(key)));
  const rowPolicyExpanded = rowPoliciesChanged.some((key) => {
    const beforeHash = policyHash(beforeByKey.get(key));
    const afterHash = policyHash(afterByKey.get(key));
    // REQ-0273：SQL／v2 与旧谓词一样参与扩缩判定；只改分组也算范围变化。
    if (beforeHash && (!afterHash || beforeHash !== afterHash)) return true;
    // P1-1 §3.1：移除模板引用 = 移除一层限制 = 放宽。
    return Boolean(beforeByKey.get(key)?.rowPolicyTemplate) && !afterByKey.get(key)?.rowPolicyTemplate;
  });
  const rowPolicyContracted = rowPoliciesChanged.some((key) => {
    const beforeHash = policyHash(beforeByKey.get(key));
    const afterHash = policyHash(afterByKey.get(key));
    if (afterHash && (!beforeHash || beforeHash !== afterHash)) return true;
    // P1-1 §3.1：新增模板引用 = 新增一层限制 = 收紧。
    return Boolean(afterByKey.get(key)?.rowPolicyTemplate) && !beforeByKey.get(key)?.rowPolicyTemplate;
  });
  const beforeTools = new Set(before.tools);
  const afterTools = new Set(after.tools);
  const toolsAdded = after.tools.filter((tool) => !beforeTools.has(tool));
  const toolsRemoved = before.tools.filter((tool) => !afterTools.has(tool));
  const catalogBoundChange = before.scope.mode === after.scope.mode
    ? null
    : after.scope.mode === "catalog_bound" ? "enabled" : "disabled";

  const expanded = tablesAdded.length > 0 || toolsAdded.length > 0 || catalogBoundChange === "enabled" || rowPolicyExpanded;
  const contracted = tablesRemoved.length > 0 || toolsRemoved.length > 0 || rejectedToolsRemoved.length > 0 || catalogBoundChange === "disabled" || rowPolicyContracted;
  const risk: PermissionRisk = expanded && contracted ? "mixed" : expanded ? "expanded" : contracted ? "contracted" : "unchanged";

  return {
    tablesAdded,
    tablesRemoved,
    toolsAdded,
    toolsRemoved,
    rowPoliciesChanged,
    rejectedToolsRemoved: [...new Set(rejectedToolsRemoved)].sort(),
    catalogBoundChange,
    risk,
    affectedAgents: affectedAgents.map((agent) => ({ ...agent })),
  };
}

// ─── Effective digest ─────────────────────────────────────────────────────────

/**
 * 生成「生效边界」自然语言摘要。
 *
 * 规则（来自 WO-202609-23 §2 / 定稿规格 §5.1）：
 * 1. publishedMeasureCount === null 时省略「（对应 M 个已发布指标）」，禁止输出「对应 0 个」。
 * 2. 无行策略：「已授权表均不限制行。」
 * 3. 有行策略的表：逐表输出行级闸门句；其余表写「其余 N 张表不限制行。」。
 * 4. 系统边界句固定不变。
 * 5. mode !== "names" 时，可访问资产句末尾追加 expansionNotice 原文。
 */
export function buildEffectiveDigest(input: DigestInput): string {
  const { connections, tableCount, publishedMeasureCount, toolCount, mode, rowPolicies = [] } = input;

  const connectionStr = connections.join("、");
  const measurePart =
    publishedMeasureCount !== null ? `（对应 ${publishedMeasureCount} 个已发布指标）` : "";
  const notice = expansionNotice(mode);

  // 1. 可访问资产句
  let assetLine = `可访问资产：使用连接 ${connectionStr}，包含 ${tableCount} 张表${measurePart}，生效 ${toolCount} 个 MCP 工具。`;
  if (notice) {
    assetLine = assetLine + notice;
  }

  const lines: string[] = [assetLine];

  // 2. 行级闸门句
  if (rowPolicies.length === 0) {
    lines.push("已授权表均不限制行。");
  } else {
    for (const policy of rowPolicies) {
      lines.push(
        `${policy.table} 已配置行级策略 ${policy.field} = ${policy.value}。取数走受控查询（lucy_query 强制注入过滤）；读定义、新鲜度、实体详情在该表上将被直接拒绝。解释查询不取数，只返回本地安全说明。`
      );
    }
    const unrestrictedCount = tableCount - rowPolicies.length;
    if (unrestrictedCount > 0) {
      lines.push(`其余 ${unrestrictedCount} 张表不限制行。`);
    }
  }

  // 3. 系统边界句（固定）
  lines.push("角色只能授予受控查数与知识能力；不能授予直接执行 SQL，也不能绕过 Lucy 的权限与审计通道。");

  return lines.join("\n");
}
