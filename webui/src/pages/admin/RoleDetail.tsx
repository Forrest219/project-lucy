import { applyRoleActions, assistantTasks, editableActions, publicationScope, withPublicationScope } from "../../lib/delegatedRoleActions";
import { useRolesAgentDraftGuard } from "../../lib/useRolesAgentDraftGuard";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPatch, apiPost } from "../../lib/apiClient";
import type {
  AccessWriteAck,
  ConnectionTablesResponse,
  ConnectionsResponse,
  McpToolInfo,
  RoleDetail as RoleDetailType,
  RoleOpsGrant,
  RoleRowPolicyPredicate,
  RoleSelector,
} from "../../lib/types";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion } from "../../components/ui";
import { AuthorizationSummarySection } from "../../components/admin/AuthorizationSummarySection";
import { CheckboxCandidatePicker } from "../../components/CheckboxCandidatePicker";
import { RoleDeleteBlockedNotice } from "../../components/RoleDeleteBlockedNotice";
import { PolicyDegradeRepairText } from "../../components/PolicyDegradeBanner";
import { TagInput } from "../../components/TagInput";
import { RoleTableGrants } from "../../components/RoleTableGrants";
import { RoleToolGrants } from "../../components/RoleToolGrants";
import { DisabledSkippedAgentsBanner, RoleRowPolicyPanel } from "../../components/RoleRowPolicyPanel";
import {
  useRowPolicyPreview,
  type RowPolicyPreviewConfirmation,
  type RowPolicyPreviewOperation,
  type RowPolicyPreviewResponse
} from "../../lib/rowPolicyPreview";
import {
  describeAccessWriteFailure,
  describeAccessWriteOutcome
} from "../../lib/accessWriteOutcome";
import { RolePermissionReviewDrawer } from "../../components/RolePermissionReviewDrawer";
import {
  ABSOLUTE_DENY_TOOL_NAMES,
  buildTableAllow,
  derivePermissionImpact,
  isControlPlaneCandidate,
  partitionGrantableTools,
  permissionTableKey,
  BUSINESS_QA_PRESET,
  rolePermissionDraftHash,
  ROW_POLICY_TEMPLATE_NAME_PATTERN,
  type PermissionImpactSummary,
  type PermissionSection,
  type RolePermissionDraft,
  type RoleSelectorWithTemplate,
  type RowPolicyPredicateDraft,
  type TableGrant,
} from "../../lib/rolePermissionDraft";
import { isDeleteProtectedRole, LUCY_ADMIN_ROLE_ID } from "../../lib/lucyAdminRole";
import { isCatalogExplorerRoleId } from "../../lib/builtinIds";
import {
  LUCY_CONFIG_ROLE_ID,
  buildConfigCopyRolePayload,
  canCopyControlPlaneRole,
  configCopyFixedGrants,
  isLucyConfigRoleId
} from "../../lib/lucyConfigRole";
import { useAuthOptional } from "../../lib/auth";
import { isOpsEvidenceRole, OPS_EVIDENCE_ROLE_WARNING } from "../../lib/opsEvidence";
import { queryKeys } from "../../lib/queryKeys";
import { cancelAndInvalidateQueries } from "../../lib/queryInvalidation";
import { AccessWriteRecoveryPanel } from "../../components/admin/AccessWriteRecoveryPanel";
import {
  accessWriteAckFromCommittedStatus,
  buildRacsWriteBody,
  classifyRolesAgentWriteError,
  extractRacsPreviewBinding,
  newRolesAgentOperationId,
  isConfirmedAccessWriteStatus,
  pendingAccessActivation,
  pollAccessRuntimeActivation,
  pollAccessWriteStatusBounded,
  shouldOfferThreeWayCompare,
  type ClassifiedRolesAgentWriteError,
  type RacsPreviewBinding
} from "../../lib/rolesAgentAccessWrite";
import { ApiError } from "../../lib/apiClient";

type PageMode = "create" | "edit" | "copy";

/**
 * Lucy v0.25 P1-1 §3.1 — 写回配置的行策略引用形态。
 *
 * `template` 是引用（可缺省 `predicates`），`predicates` 是内联谓词；
 * 两者并用时服务端把模板谓词展开到内联谓词之前，在同一条选择器内取交集。
 */
type RoleRowPolicyPayload = {
  template?: string;
  predicates?: RoleRowPolicyPredicate[];
  version?: 2;
  any_of?: Array<{ all_of: RoleRowPolicyPredicate[] }>;
  sql_condition?: string;
};

type RoleSelectorPayload =
  | {
      connection?: string;
      schema: string;
      names: string[];
      row_access?: "all" | "scoped";
      row_policy?: RoleRowPolicyPayload;
    }
  | {
      connection?: string;
      schema: string;
      prefix: string;
      row_access?: "all" | "scoped";
      row_policy?: RoleRowPolicyPayload;
    };

type RoleAllowPayload = {
  connections?: string[];
  source_scope?: "catalog_bound";
  tableSelectors?: RoleSelectorPayload[];
  tools?: string[];
  /** REQ-0161 §5.3 — 配置运维复制载荷携带的控制面授权。 */
  ops?: RoleOpsGrant[];
};

type RoleWritePayload = {
  description?: string;
  permission_model_version: 2;
  allow: RoleAllowPayload;
};

const DATA_QUERY_COMPILE_TOOL = "data_query_compile" as const;
const COMPILE_DECISION_NOTE = "可看到物理表和公式，不执行查询。其他工具仍按各自授权生效";
const COMPILE_COPY_NOTICE =
  "复制已移除 SQL 编译授权与披露绑定；如需编译能力，请在新角色中重新选择具体范围并完成披露确认。";

type CompileIntentPayload = {
  action: "grant" | "refresh" | "revoke";
  sources: Array<{ connectionId: string; sourceName: string }>;
};

type CompilePreviewItem = {
  connectionId: string;
  sourceName: string;
  physicalMapping: {
    engine: string;
    instanceId: string;
    catalog: string | null;
    database: string;
    table: string;
    tableType: string;
    evidenceKind: string;
    routingMarker: string;
    physicalTable: string;
  } | null;
  formulas: Array<{ name: string; column: string; aggregation: string }>;
  visibleColumns: Array<{ name: string; type: string }>;
  disclosableRowPredicate:
    | { kind: "full_row" }
    | { kind: "column_eq"; column: string; valueType: string; value: string | number | boolean }
    | null;
  definitionDigest: string | null;
  status: "valid" | "stale" | "unavailable";
  recoverableReason?: string;
};

type CompileConfirmationPayload = {
  accepted: true;
  sources: Array<{ connectionId: string; sourceName: string; definitionDigest?: string }>;
};

type CompilePreviewState = {
  key: string;
  preview: CompilePreviewItem[];
  previewToken: string;
  baseObjectVersion: string;
  compileInputsDigest: string;
  expiresAt: string;
  loading: boolean;
  error?: string;
};

type ReviewSnapshot = {
  kind: "create" | "copy" | "patch" | "delete";
  draftHash: string;
  payload?: RoleWritePayload;
  roleId?: string;
  version?: string;
  racs?: RacsPreviewBinding;
  compileIntent?: CompileIntentPayload;
  compileConfirmation?: CompileConfirmationPayload;
  diff: string;
  proposedYaml: string;
  impact: PermissionImpactSummary;
};

type DryRunPreview = {
  diff: string;
  proposedYaml: string;
  version?: string;
  baseObjectVersion?: string;
  previewToken?: string;
  compileInputsDigest?: string;
  expiresAt?: string;
  compilePreview?: CompilePreviewItem[];
};

function compileSourceKeyOf(source: { connectionId: string; sourceName: string }): string {
  return `${source.connectionId.trim()}::${source.sourceName.trim()}`;
}

function concreteCompileSourcesFromDraft(draft: RolePermissionDraft): Array<{ connectionId: string; sourceName: string }> {
  if (draft.scope.mode !== "names") return [];
  const seen = new Set<string>();
  const sources: Array<{ connectionId: string; sourceName: string }> = [];
  for (const table of draft.scope.tables) {
    const connectionId = table.connection.trim();
    const sourceName = table.name.trim();
    if (!connectionId || !sourceName) continue;
    const key = compileSourceKeyOf({ connectionId, sourceName });
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push({ connectionId, sourceName });
  }
  return sources.sort((a, b) => compileSourceKeyOf(a).localeCompare(compileSourceKeyOf(b)));
}

function tableGrantSignature(table: TableGrant): string {
  return JSON.stringify({
    connection: table.connection,
    schema: table.schema,
    name: table.name,
    predicates: table.predicates ?? null,
    rowPolicyV2: table.rowPolicyV2 ?? null,
    sqlCondition: table.sqlCondition ?? null,
    rowPolicyTemplate: table.rowPolicyTemplate ?? null
  });
}

function compileConfirmationFromPreview(preview: CompilePreviewItem[]): CompileConfirmationPayload {
  return {
    accepted: true,
    sources: preview.map((item) => ({
      connectionId: item.connectionId,
      sourceName: item.sourceName,
      ...(item.definitionDigest ? { definitionDigest: item.definitionDigest } : {})
    }))
  };
}

function compileStatusLabel(status: "valid" | "stale" | "unavailable"): string {
  if (status === "valid") return "有效";
  if (status === "stale") return "待重新确认";
  return "暂不可用";
}

function compilePreviewDigestsMatch(left: CompilePreviewItem[], right: CompilePreviewItem[]): boolean {
  if (left.length !== right.length) return false;
  const rightByKey = new Map(right.map((item) => [compileSourceKeyOf(item), item]));
  return left.every((item) => {
    const other = rightByKey.get(compileSourceKeyOf(item));
    return Boolean(other) && (other!.definitionDigest ?? null) === (item.definitionDigest ?? null);
  });
}

type DraftInit = {
  baseline: RolePermissionDraft;
  draft: RolePermissionDraft;
  rejectedTools: string[];
  migrationBlocked: string | null;
  migratedPrefix: boolean;
};

/**
 * Spec 194 §4.2 — 一次本地校验的结果。
 *
 * `kind` 只在需要页内提示时给出：空可授予工具必须落在工具页里，
 * Toast 不能替代它。
 */
type DraftValidation = {
  section: PermissionSection;
  message: string;
  kind?: "no-grantable-tools";
};

/**
 * Spec lucy-20261104 — 新建草稿的默认工具全集（业务问答）。
 *
 * 唯一事实源是 `BUSINESS_QA_PRESET`；这里只复制它的独立副本，
 * 不另抄一份工具名单。编辑、复制与模板沿用各自已有的工具。
 */
function newCreateDraft(): RolePermissionDraft {
  return {
    roleId: "",
    description: "",
    scope: { mode: "names", tables: [] },
    tools: [...BUSINESS_QA_PRESET],
  };
}

/**
 * Spec 194 §4.1 — 空权限草稿。
 *
 * 新建时它只作为「新增权限」的比较起点，不是新建草稿本身。
 */
function newEmptyDraft(): RolePermissionDraft {
  return {
    roleId: "",
    description: "",
    scope: { mode: "names", tables: [] },
    tools: [],
  };
}

/**
 * Spec 194 §4.2 — 没有可授予工具时的页内校验提示。
 *
 * 与 Toast 用的是同一句话；页内提示另外给 `MCP` 加翻译防御。
 */
const EMPTY_GRANTABLE_TOOLS_MESSAGE = "请至少选择一个 MCP 工具。常规场景可选择“业务问答”。";

const ROW_POLICY_INCOMPATIBLE_TOOLS = new Set([
  "lucy_read_source",
  "lucy_freshness",
  "entity_details",
  "sl_validate",
]);

/**
 * Spec §14.3.2 — only `committed` is a success.
 *
 * A rolled-back write reverted the change and the old policy was verified back;
 * a `recovery_required` write left the affected reads and the subsequent writes
 * blocked. Neither may be reported as 「保存成功」.
 */
function toastAccessWriteAck(result: AccessWriteAck, message: string): boolean {
  const outcome = describeAccessWriteOutcome(result, message);
  if (outcome.ok) toast.success(outcome.message);
  else toast.error(outcome.message);
  return outcome.ok;
}

/**
 * Spec §14.3.2 — a REJECTED write carries the same three terminal states.
 *
 * `rolled_back` is HTTP 500 and `recovery_required` is HTTP 503, both with
 * `ok:false`, so the client raises them as an error. The terminal state is read
 * from the error envelope, never from the HTTP status alone.
 */
function toastAccessWriteError(error: unknown): void {
  const outcome = describeAccessWriteFailure(error);
  toast.error(outcome.message);
}

function racsObjectProtocolAvailable(detail: RoleDetailType | null, mode: PageMode): boolean {
  return Boolean(detail?.baseObjectVersion && mode === "edit" && detail.source === "yaml");
}

function copyPredicates(selector: RoleSelectorWithTemplate): RowPolicyPredicateDraft[] | undefined {
  if (selector.row_access !== "scoped" || !selector.row_policy?.predicates?.length) return undefined;
  return selector.row_policy.predicates
    .filter((predicate): predicate is typeof predicate & { op: "eq" | "in" } => predicate.op === "eq" || predicate.op === "in")
    .map((predicate) => ({
      field: String(predicate.field),
      op: predicate.op,
      // REQ-0172 CR-02 — 回显精确保留：标量类型（number/boolean/string）、字符串空白
      // 与 in 有序成员原样进草稿，只浅拷贝切断与服务端响应对象的引用共享；
      // 禁止 String 强转（会把 1/false 变成 "1"/"false"，真实保存时写回错误类型）。
      value: predicate.op === "in"
        ? [...(predicate.values ?? [])]
        : (predicate.value ?? ""),
    }));
}

/** REQ-0273 — 服务端回读的 v2 分组策略原样进草稿，避免编辑或复制丢组。 */
function copyRowPolicyV2(selector: RoleSelectorWithTemplate): TableGrant["rowPolicyV2"] {
  if (selector.row_access !== "scoped") return undefined;
  const rp = selector.row_policy;
  if (!rp || rp.version !== 2 || !Array.isArray(rp.any_of) || rp.any_of.length === 0) return undefined;
  return {
    version: 2,
    any_of: rp.any_of.map((group) => ({
      all_of: group.all_of.map((pred) =>
        pred.op === "eq"
          ? { field: String(pred.field), op: "eq" as const, value: pred.value }
          : { field: String(pred.field), op: pred.op, values: [...(pred.values ?? [])] }
      )
    }))
  };
}

/**
 * Lucy v0.25 P1-1 §3.1 — 选择器引用的行策略模板名。
 *
 * 引用形态原样读回草稿：配置里存的是引用，不是展开后的谓词。
 */
function copyTemplate(selector: RoleSelectorWithTemplate): string | undefined {
  if (selector.row_access !== "scoped") return undefined;
  const template = selector.row_policy?.template;
  return typeof template === "string" && template.trim() ? template.trim() : undefined;
}

function explicitTables(selectors: RoleSelectorWithTemplate[] | undefined): TableGrant[] {
  const result: TableGrant[] = [];
  for (const selector of selectors ?? []) {
    if (!("names" in selector)) continue;
    for (const name of selector.names ?? []) {
      result.push({
        connection: selector.connection ?? "",
        schema: selector.schema,
        name,
        predicates: copyPredicates(selector),
        rowPolicyV2: copyRowPolicyV2(selector),
        rowPolicyTemplate: copyTemplate(selector),
      });
    }
  }
  return result;
}

function expandLegacyPrefixes(detail: RoleDetailType): {
  tables: TableGrant[];
  migrated: boolean;
  blocked: string | null;
} {
  const tables = explicitTables(detail.role.allow.tableSelectors);
  const prefixSelectors = (detail.role.allow.tableSelectors ?? []).filter(
    (selector): selector is Extract<RoleSelector, { prefix: string }> => "prefix" in selector
  );
  if (prefixSelectors.length === 0) return { tables, migrated: false, blocked: null };

  const sources = detail.effectivePermissions?.sources ?? [];
  for (const selector of prefixSelectors) {
    const matches = sources.filter((source) =>
      source.schema === selector.schema
      && (!selector.connection || source.connectionId === selector.connection)
      && source.sourceName.startsWith(selector.prefix)
    );
    if (matches.length === 0) {
      return {
        tables,
        migrated: true,
        blocked: `旧版前缀 ${selector.schema}.${selector.prefix} 无法从当前生效源确定性展开，请先修复 Role 配置。`,
      };
    }
    for (const source of matches) {
      const next = {
        connection: source.connectionId,
        schema: source.schema,
        name: source.sourceName,
        predicates: copyPredicates(selector),
        rowPolicyTemplate: copyTemplate(selector),
      };
      if (!tables.some((table) => permissionTableKey(table) === permissionTableKey(next))) tables.push(next);
    }
  }
  return { tables, migrated: true, blocked: null };
}

/**
 * 服务端角色详情 → 草稿的真实回显入口。
 *
 * 导出给回归测试复用：回显往返测试必须经由它与 serializeDraft，
 * 不得在测试里平行再实现一份谓词拷贝逻辑。
 */
export function initializeDraft(detail: RoleDetailType | null, mode: PageMode): DraftInit {
  if (!detail) {
    // Spec 194 §4.1 — 只有新建模式带默认工具；编辑与复制走各自的初始化。
    // 草稿与基线各拿一份独立副本，默认工具数组不会跨生命周期共享。
    const factory = mode === "create" ? newCreateDraft : newEmptyDraft;
    return {
      baseline: factory(),
      draft: factory(),
      rejectedTools: [],
      migrationBlocked: null,
      migratedPrefix: false,
    };
  }

  const prefix = expandLegacyPrefixes(detail);
  const partitioned = partitionGrantableTools(detail.role.allow.tools ?? []);
  const catalogBound = detail.role.allow.source_scope === "catalog_bound";
  const adminCatalog = catalogBound && isCatalogExplorerRoleId(detail.id) && mode !== "copy";
  const catalogConnections = adminCatalog ? ["*"] : [...(detail.role.allow.connections ?? [])].filter((id) => id !== "*");
  const scope: RolePermissionDraft["scope"] = catalogBound
    ? { mode: "catalog_bound", connections: catalogConnections }
    : { mode: "names", tables: prefix.tables };
  const rawBaseline: RolePermissionDraft = {
    roleId: detail.id,
    description: detail.role.description ?? "",
    scope: catalogBound
      ? { mode: "catalog_bound", connections: isCatalogExplorerRoleId(detail.id) ? ["*"] : catalogConnections }
      : { mode: "names", tables: explicitTables(detail.role.allow.tableSelectors) },
    tools: [...(detail.role.allow.tools ?? [])],
  };
  return {
    baseline: rawBaseline,
    draft: {
      roleId: mode === "copy" ? "" : detail.id,
      description: detail.role.description ?? "",
      scope,
      tools: mode === "copy"
        ? partitioned.grantable.filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL)
        : partitioned.grantable,
      // REQ-0161 §5.3 — 配置运维复制：授权连接初始待选（空），由所有者显式选择。
      // 按同 ID 识别（源授权面畸形时同样进入合同路径，由专用恢复显示拦下）。
      ...(mode === "copy" && isLucyConfigRoleId(detail.id) ? { opsConnections: [] as string[] } : {}),
    },
    rejectedTools: partitioned.rejected,
    migrationBlocked: prefix.blocked,
    migratedPrefix: prefix.migrated,
  };
}

/**
 * REQ-0171 T01B / REQ-0172 CR-01 — 同一选择器内剥掉 sourceName 后精确等价的内联谓词只写一次。
 *
 * HTTP 载荷的谓词语义是「对本选择器内全部 names 生效」（服务端 compileScopedRowGrant
 * 把整份列表套用到每个匹配源），重复副本是纯冗余——AND 幂等，语义不变。
 *
 * REQ-0172 起 `groupTableGrants` 直接产出组级单一副本（长度 = P，不带 sourceName），
 * 本函数降级为防御性兜底：仅当调用方或旧形态再次注入按表复制的 N × P 副本时才实际折叠，
 * 正常路径下是恒等映射。回归测试直接断言上游原始输出即为单写，不得靠本函数掩盖上游膨胀。
 * 精确等价键 = 谓词 JSON：eq / in 区分，value / values 的类型与取值按原样比较；
 * 只折叠完全相同项，谓词顺序按首次出现保留。
 */
function dedupeInlineRowPolicyPredicates(predicates: RoleRowPolicyPredicate[]): RoleRowPolicyPredicate[] {
  const seen = new Set<string>();
  const unique: RoleRowPolicyPredicate[] = [];
  for (const predicate of predicates) {
    const key = JSON.stringify(predicate);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(predicate);
  }
  return unique;
}

export function serializeDraft(draft: RolePermissionDraft): RoleWritePayload {
  const partitioned = partitionGrantableTools(draft.tools);
  let allow: RoleAllowPayload;
  if (draft.scope.mode === "catalog_bound") {
    const connections = isCatalogExplorerRoleId(draft.roleId)
      ? ["*"]
      : draft.scope.connections.filter((id) => id !== "*");
    allow = {
      connections: connections.length ? connections : undefined,
      source_scope: "catalog_bound",
      tools: partitioned.grantable.length ? partitioned.grantable : undefined,
    };
  } else {
    const built = buildTableAllow({ mode: "names", tables: draft.scope.tables });
    const tableSelectors: RoleSelectorPayload[] = (built.tableSelectors ?? []).map((selector) => {
      // REQ-0172 CR-01：上游组级载荷已不带 sourceName；剥离与去重仅作防御性兜底，
      // 防某条路径再次注入按表复制的旧形态（含伪 sourceName）时发出 N × P 副本。
      const predicates = selector.row_policy?.predicates
        ? dedupeInlineRowPolicyPredicates(
            selector.row_policy.predicates.map((predicate) => {
              const { sourceName: _legacySourceName, ...clean } = predicate as RoleRowPolicyPredicate & { sourceName?: string };
              return clean;
            })
          )
        : undefined;
      // P1-1 §3.1：引用形态原样写回——`template` 与内联 `predicates` 可以并存，
      // 只引用模板时 `predicates` 整体缺省（空数组会被服务端判为形状错误）。
      const template = selector.row_policy?.template;
      const sqlCondition = typeof selector.row_policy?.sql_condition === "string" && selector.row_policy.sql_condition.trim()
        ? selector.row_policy.sql_condition
        : undefined;
      const anyOf = selector.row_policy?.version === 2 && Array.isArray(selector.row_policy.any_of) && selector.row_policy.any_of.length > 0
        ? selector.row_policy.any_of
        : undefined;
      // REQ-0273 — SQL 草稿与已保存的 v2 分组必须进入预览／保存载荷；丢掉它们会把
      // scoped 选择器收成无策略，预览只剩 row_policy_invalid。
      const rowPolicy: RoleRowPolicyPayload | undefined = sqlCondition
        ? { ...(template ? { template } : {}), sql_condition: sqlCondition }
        : anyOf
          ? { ...(template ? { template } : {}), version: 2, any_of: anyOf }
          : template
            ? { template, ...(predicates?.length ? { predicates } : {}) }
            : predicates?.length
              ? { predicates }
              : undefined;
      return {
        connection: selector.connection || undefined,
        schema: selector.schema,
        names: selector.names,
        row_access: selector.row_access,
        ...(rowPolicy ? { row_policy: rowPolicy } : {}),
      };
    });
    allow = {
      connections: built.connections.length ? built.connections : undefined,
      tableSelectors: tableSelectors.length ? tableSelectors : undefined,
      tools: partitioned.grantable.length ? partitioned.grantable : undefined,
    };
  }
  return {
    description: draft.description.trim() || undefined,
    permission_model_version: 2,
    allow,
  };
}

function tablesForSchema(flatTables: string[], schema: string): string[] {
  const prefix = `${schema}.`;
  return flatTables.filter((item) => item.startsWith(prefix)).map((item) => item.slice(prefix.length)).filter(Boolean);
}

function tabsFor(mode: PageMode, source?: RoleDetailType["source"]): Array<{ key: PermissionSection; label: string }> {
  if (mode === "create" || mode === "copy") {
    return [
      { key: "overview", label: "基本信息" },
      { key: "tables", label: "可访问的表" },
      { key: "tools", label: "允许的 MCP 工具" },
      { key: "rowPolicy", label: "行级策略（可选）" },
    ];
  }
  const base: Array<{ key: PermissionSection; label: string }> = [
    { key: "overview", label: "概览" },
    { key: "tables", label: "可访问的表" },
    { key: "tools", label: "允许的 MCP 工具" },
    { key: "rowPolicy", label: "行级策略（可选）" },
    { key: "usage", label: "使用情况" },
  ];
  return source === "template" ? base : base;
}

function canonicalSection(raw: string | null): PermissionSection {
  if (raw === "permissions") return "tables";
  if (raw === "effective" || raw === "identity" || raw === "diff") return "overview";
  if (raw === "tables" || raw === "tools" || raw === "rowPolicy" || raw === "usage" || raw === "overview") return raw;
  return "overview";
}

function validateDraft(
  draft: RolePermissionDraft,
  migrationBlocked: string | null,
  options: { allowEmptyGrantableTools?: boolean } = {}
): DraftValidation | null {
  if (migrationBlocked) return { section: "tables", message: migrationBlocked };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(draft.roleId)) {
    return { section: "overview", message: "角色标识必须匹配 ^[A-Za-z0-9_-]{1,64}$" };
  }
  if (draft.tools.some((tool) => tool.includes("*"))) {
    return { section: "tools", message: "允许的 MCP 工具禁止使用 * 通配符" };
  }
  // Spec 194 §4.2 — 空可授予工具的校验排在通配符之后、数据范围与行级策略之前。
  // REQ-0161 §5.3 — 纯配置运维正式 Role 的普通编辑（如说明）不授予数据面工具，
  // 允许空工具草稿；服务端保留已存 `allow.ops`。
  if (!options.allowEmptyGrantableTools && partitionGrantableTools(draft.tools).grantable.length === 0) {
    return { section: "tools", message: EMPTY_GRANTABLE_TOOLS_MESSAGE, kind: "no-grantable-tools" };
  }
  if (draft.scope.mode === "catalog_bound" && draft.scope.connections.length === 0) {
    return { section: "tables", message: "启用目录绑定时至少选择一个允许的连接" };
  }
  if (draft.scope.mode === "names") {
    for (const table of draft.scope.tables) {
      // P1-1 §3.1：模板名要能当 YAML 键，也要能当界面标识。
      const template = table.rowPolicyTemplate?.trim();
      if (template && !ROW_POLICY_TEMPLATE_NAME_PATTERN.test(template)) {
        return { section: "rowPolicy", message: `${table.name} 引用的行策略模板名不合法（只允许字母、数字、下划线和连字符，且不能以数字开头）` };
      }
      for (const predicate of table.predicates ?? []) {
        if (!predicate.field.trim()) return { section: "rowPolicy", message: `${table.name} 的行级策略缺少字段` };
        const values = Array.isArray(predicate.value) ? predicate.value : [predicate.value];
        if (values.map(String).map((value) => value.trim()).filter(Boolean).length === 0) {
          return { section: "rowPolicy", message: `${table.name} 的行级策略缺少取值` };
        }
      }
    }
  }
  return null;
}

function riskLabel(risk: PermissionImpactSummary["risk"]): string {
  if (risk === "expanded") return "权限扩大";
  if (risk === "contracted") return "权限收缩";
  if (risk === "mixed") return "扩大与收缩并存";
  return "范围未变化";
}

function RoleBoundarySummary({
  draft,
  detail,
  impact,
  contextAccess,
  expectingContextAccess,
}: {
  draft: RolePermissionDraft;
  detail: RoleDetailType | null;
  impact: PermissionImpactSummary;
  contextAccess: UseQueryResult<{ skillAccess?: RoleDetailType["skillAccess"]; wikiAccess?: RoleDetailType["wikiAccess"]; contextPolicyVersion?: string }, Error>;
  /** v1.5 — 本页应自动拉取上下文（edit/copy 模式）；门闩两帧空窗期骨架也要在位，避免高度跳变。 */
  expectingContextAccess?: boolean;
}) {
  const tables = draft.scope.mode === "names" ? draft.scope.tables : [];
  const followsAllConnections = isCatalogExplorerRoleId(draft.roleId) && draft.scope.mode === "catalog_bound";
  const connections = followsAllConnections
    ? []
    : draft.scope.mode === "catalog_bound"
    ? draft.scope.connections.filter((id) => id !== "*")
    : [...new Set(tables.map((table) => table.connection).filter(Boolean))];
  const restricted = tables.filter((table) =>
    table.predicates?.length
    || table.rowPolicyTemplate
    || Boolean(table.sqlCondition?.trim())
    || (table.rowPolicyV2?.any_of?.length ?? 0) > 0
  ).length;
  const incompatible = draft.tools.filter((tool) => ROW_POLICY_INCOMPATIBLE_TOOLS.has(tool));

  return (
    <aside className="pl-card order-first grid content-start gap-4 xl:order-none xl:sticky xl:top-4" data-testid="role-boundary-summary" aria-label="生效边界摘要">
      <div>
        <h2 className="text-sm font-semibold">生效边界摘要</h2>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-xs text-fg-muted">允许的连接</dt><dd className="mt-1 font-semibold">{followsAllConnections ? "全部" : connections.length}</dd></div>
        <div><dt className="text-xs text-fg-muted">可访问的表</dt><dd className="mt-1 font-semibold">{draft.scope.mode === "catalog_bound" ? "目录绑定" : tables.length}</dd></div>
        <div><dt className="notranslate text-xs text-fg-muted" translate="no">MCP 工具</dt><dd className="mt-1 font-semibold">{draft.tools.length}</dd></div>
        <div><dt className="text-xs text-fg-muted">限定行表</dt><dd className="mt-1 font-semibold">{restricted}</dd></div>
      </dl>
      <p className={`text-xs ${impact.risk === "unchanged" ? "text-fg-muted" : "font-medium text-warning-strong"}`}>
        {riskLabel(impact.risk)}
        <span className="notranslate" translate="no"> · 受影响 Agent {detail?.usageCount ?? 0} 个</span>
      </p>
      {restricted > 0 && incompatible.length > 0 ? (
        <div className="rounded-md border border-warning-strong p-3 text-xs text-warning-strong" data-testid="row-policy-tool-warning">
          受行级策略保护的表上，以下工具会被运行时拒绝：{" "}
          <span className="notranslate font-mono" translate="no">{incompatible.join("、")}</span>
        </div>
      ) : null}
      {detail?.invalid ? (
        <div className="grid gap-1 rounded-md border border-warning-strong/40 bg-warning-soft p-3 text-xs text-fg-default" role="status" data-testid="role-repair-hint">
          {detail.warnings.map((warning) => (
            <p key={warning}>
              <PolicyDegradeRepairText reason={warning} />
            </p>
          ))}
        </div>
      ) : null}
      {detail?.effectivePermissions ? (
        <details>
          <summary className="notranslate cursor-pointer text-xs font-medium" translate="no">Data Capability Preview</summary>
          <div className="mt-2 text-xs text-fg-muted">
            <p>
              服务器当前解析：
              {detail.effectivePermissions.capabilityCount
                ?? detail.effectivePermissions.capabilities?.length
                ?? 0}{" "}
              个能力元组
            </p>
            {detail.effectivePermissions.capabilityDigest ? <code className="notranslate mt-1 block break-all" translate="no">{detail.effectivePermissions.capabilityDigest}</code> : null}
          </div>
        </details>
      ) : null}
      {/* REQ-0151 — 上下文可见范围来自异步第二查询；加载／失败诚实呈现，不打倒已成功的授权摘要（E4／E8）。 */}
      {/* v1.5 CR P1-1 — 门闩两帧空窗（firstPaintCommitted 未置位、isFetching=false）期间骨架也要在位：
          以 expectingContextAccess && isPending 判定，FE cache 命中时 isPending=false 直接出正文，无闪烁。 */}
      {expectingContextAccess && contextAccess.isPending ? (
        /* REQ-0151 v1.5 SC-08c — 可机判骨架：固定占位高度，避免无占位空白猛跳成最终块（E11）。 */
        <div
          className="grid gap-2"
          data-testid="role-context-access-skeleton"
          aria-label="上下文可见范围：正在加载"
          aria-busy="true"
        >
          <p className="text-xs text-fg-muted" data-testid="role-context-access-loading">上下文可见范围：正在加载…</p>
          <div className="h-4 w-3/4 animate-pulse rounded bg-fg-muted/20" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-fg-muted/20" />
        </div>
      ) : contextAccess.isError ? (
        <p className="text-xs text-warning-strong" data-testid="role-context-access-error">上下文可见范围获取失败：{contextAccess.error instanceof Error ? contextAccess.error.message : "未知错误"}</p>
      ) : contextAccess.data?.wikiAccess || contextAccess.data?.skillAccess ? (
        <section aria-label="上下文可见范围" className="text-xs" data-testid="role-context-access">
          <p className="font-medium">上下文可见范围（只读）</p>
          <ul className="mt-1 grid gap-1 text-fg-muted">
            {[
              { label: "业务 Wiki", access: contextAccess.data.wikiAccess },
              { label: "业务 Skill", access: contextAccess.data.skillAccess }
            ].map(({ label, access }) =>
              access ? (
                <li key={label}>
                  {label}：可发现 {access.discoverable.length} / 可读取 {access.readable.length}
                  {access.declaredWithoutChannel.length > 0 ? `；${access.declaredWithoutChannel.length} 个已授权对象缺少通道` : ""}
                </li>
              ) : null
            )}
          </ul>
          <p className="mt-1 text-fg-muted">对象授权只在 Wiki / Skill 编辑页修改；通道由「允许的 <span className="notranslate" translate="no">MCP</span> 工具」决定。</p>
        </section>
      ) : null}
    </aside>
  );
}

export function RoleDetail({ mode: initialMode }: { mode?: "create" } = {}) {
  const { roleId: routeRoleId } = useParams<{ roleId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const deleteIntent = searchParams.get("mode") === "delete" || searchParams.get("action") === "delete";
  const mode: PageMode = initialMode === "create"
    ? "create"
    : searchParams.get("mode") === "copy"
      ? "copy"
      : "edit";
  const roleId = routeRoleId ?? "";
  const needsDetail = mode !== "create";

  const detailQuery = useQuery({
    queryKey: ["admin", "role", roleId],
    queryFn: () => apiGet<RoleDetailType>(`/api/admin/roles/${encodeURIComponent(roleId)}`),
    enabled: needsDetail && roleId.length > 0,
  });
  const detail = detailQuery.data ?? null;
  // REQ-0161 §5.3 — 配置运维复制按同 ID 源识别：正式 Role 同 ID 覆盖参考模板；
  // 同 ID 正式源的授权面畸形（缺失／越域）时不落回通用复制——固定授权校验失败，
  // 基本信息区进入本合同的专用恢复显示（先修复正式 Role 或改用参考模板）。
  const isConfigCopy = mode === "copy" && isLucyConfigRoleId(detail?.id);
  const configGrants = useMemo(() => (isConfigCopy ? configCopyFixedGrants(detail) : null), [isConfigCopy, detail]);
  const auth = useAuthOptional();
  // 运维可查看列表、详情与现有权限范围；控制面写复制动作不开放（服务端仍是最终口径）。
  // 会话身份未知／未就绪（Provider 内 loading 或 status 未解析）一律视为不可写：
  // 授权连接选择与保存都不可操作；open／owner 路径在会话就绪后照常可用。
  const configCopyAuthPending = auth !== null && (auth.loading || auth.status == null);
  const canManageConfigCopy = auth === null ? true : !configCopyAuthPending && canCopyControlPlaneRole(auth.status);
  // REQ-0161 — 正式 Role 详情展示控制面授权摘要（只读，来自详情原样字段）。
  const detailOpsGrants = mode === "edit" ? (detail?.role.allow.ops ?? []) : [];
  // REQ-0151 SC-08a — enrichment 调度门闩：detail 就绪且首帧提交（双 rAF）后才启用，
  // 禁止仅以 detail 返回同刻 enabled=true（易与 primaryReady 测量竞态并与 summary 抢事件循环）。
  const [firstPaintCommitted, setFirstPaintCommitted] = useState(false);
  useEffect(() => {
    if (!detailQuery.isSuccess) {
      setFirstPaintCommitted(false);
      return;
    }
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setFirstPaintCommitted(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [detailQuery.isSuccess, roleId]);
  // REQ-0151 — 上下文可见范围异步第二查询：不阻塞概览关键路径；失败不打倒授权摘要（E8）。
  const contextAccessQuery = useQuery({
    queryKey: ["admin", "role", roleId, "context-access"],
    queryFn: () => apiGet<{ skillAccess?: RoleDetailType["skillAccess"]; wikiAccess?: RoleDetailType["wikiAccess"]; contextPolicyVersion?: string }>(`/api/admin/roles/${encodeURIComponent(roleId)}/context-access`),
    enabled: needsDetail && roleId.length > 0 && firstPaintCommitted,
    // REQ-0151 SC-06 — 落稳墙钟覆盖概览窗口内全部 /api 请求：30s 缓存并关闭 focus/reconnect
    // refetch，避免 SPA 再进与 blur→focus 探针反复触发全量扫描；保存后由 invalidateQueries 刷新。
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [baseline, setBaseline] = useState<RolePermissionDraft>(() => (mode === "create" ? newCreateDraft() : newEmptyDraft()));
  const [draft, setDraft] = useState<RolePermissionDraft>(() => (mode === "create" ? newCreateDraft() : newEmptyDraft()));
  const [rejectedTools, setRejectedTools] = useState<string[]>([]);
  const [migrationBlocked, setMigrationBlocked] = useState<string | null>(null);
  const [migratedPrefix, setMigratedPrefix] = useState(false);
  const [review, setReview] = useState<ReviewSnapshot | null>(null);
  const [writeRecoveryError, setWriteRecoveryError] = useState<ClassifiedRolesAgentWriteError | null>(null);
  const [pendingOperation, setPendingOperation] = useState<{
    operationId: string;
    checking?: boolean;
    status?: import("../../lib/rolesAgentAccessWrite").AccessWriteStatusResult;
  } | null>(null);
  const [compareCurrentDraft, setCompareCurrentDraft] = useState<RolePermissionDraft | null>(null);
  const [compareDraftMatchesCurrent, setCompareDraftMatchesCurrent] = useState(false);
  const writeInflightOperationIdRef = useRef<string | null>(null);
  const writeActionRef = useRef<"save" | "delete">("save");
  const draftBaselineRef = useRef<{ roleId: string; version?: string; baseObjectVersion?: string } | null>(null);
  /** Spec 194 §4.2 — 空可授予工具的页内提示（只在保存失败后出现）。 */
  const [toolGrantError, setToolGrantError] = useState<string | null>(null);
  const toolGrantAlertRef = useRef<HTMLParagraphElement | null>(null);
  const reviewTriggerRef = useRef<HTMLElement | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const handledDeleteIntentRef = useRef<string | null>(null);
  const [activeSection, setActiveSectionState] = useState<PermissionSection>(() => canonicalSection(searchParams.get("tab")));
  const [compilePreviewState, setCompilePreviewState] = useState<CompilePreviewState | null>(null);
  const [compileConfirmed, setCompileConfirmed] = useState(false);
  const [reconfirmRequested, setReconfirmRequested] = useState(false);
  const [compileRetryToken, setCompileRetryToken] = useState(0);
  const [compileDismissedKey, setCompileDismissedKey] = useState("");
  const compileDismissedKeyRef = useRef(compileDismissedKey);
  compileDismissedKeyRef.current = compileDismissedKey;
  const compilePreviewGenerationRef = useRef(0);

  const connectionsQuery = useQuery({ queryKey: ["connections"], queryFn: () => apiGet<ConnectionsResponse>("/api/connections") });
  // REQ-0151 v1.5 — mcp-tools 不属于概览主路径：仅在「允许的 MCP 工具」tab 启用拉取。
  // REQ-0161 — 配置运维复制的固定工具说明也读同一份候选元数据。
  const toolsNeeded = activeSection === "tools" || isConfigCopy;
  const toolsQuery = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiGet<{ tools: McpToolInfo[] }>("/api/admin/mcp-tools"),
    enabled: toolsNeeded,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const grantableToolCandidateCount = useMemo(() => {
    const deny = new Set<string>(ABSOLUTE_DENY_TOOL_NAMES);
    return (toolsQuery.data?.tools ?? []).filter(
      (tool) => !tool.globalDenied && !deny.has(tool.name) && !isControlPlaneCandidate(tool)
    ).length;
  }, [toolsQuery.data]);
  const connectionCandidates = connectionsQuery.data?.connections ?? [];
  const connectionIds = useMemo(() => connectionCandidates.map((connection) => connection.id), [connectionCandidates]);
  // REQ-0151 — 候选表 /tables 仅在「可访问的表」需要编辑候选时启用；概览挂载与
  // blur→focus／reconnect 探针在 enabled=false 下不会打出全连接 fan-out（SC-02）。
  const tablesNeeded = activeSection === "tables";
  const tableQueries = useQueries({
    queries: connectionIds.map((connectionId) => ({
      queryKey: ["connection-tables", connectionId],
      queryFn: () => apiGet<ConnectionTablesResponse>(`/api/connections/${encodeURIComponent(connectionId)}/tables`),
      enabled: tablesNeeded,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    })),
  });
  const candidateTablesByKey = useMemo(() => {
    const result: Record<string, string[]> = {};
    connectionCandidates.forEach((connection, index) => {
      const flatTables = tableQueries[index]?.data?.tables ?? [];
      for (const schema of connection.schemas ?? []) result[`${connection.id}\0${schema}`] = tablesForSchema(flatTables, schema);
    });
    return result;
  }, [connectionCandidates, tableQueries]);
  // REQ-0151 — 单连接 /tables 报错不得把整个面板卡死在「候选表加载中…」（SC-03）；
  // error 视为已完结，对应 schema 按空候选呈现（不再展示加载文案）。
  const candidatesLoaded = connectionIds.length === 0
    ? !connectionsQuery.isLoading
    : tableQueries.every((query) => !query.isLoading);
  // REQ-0151 评审 P1 — 按连接粒度上报 /tables 失败，报错连接跳过失效授权判定与「约 0 张」计数。
  const failedConnectionIds = useMemo(() => {
    const failed = new Set<string>();
    connectionIds.forEach((connectionId, index) => {
      if (tableQueries[index]?.isError) failed.add(connectionId);
    });
    return failed;
  }, [connectionIds, tableQueries]);

  useEffect(() => {
    if (needsDetail && !detail) return;
    const preserveDraft =
      rolePermissionDraftHash(draft) !== rolePermissionDraftHash(baseline)
      || writeRecoveryError !== null
      || pendingOperation !== null;
    if (preserveDraft) return;
    const initialized = initializeDraft(detail, mode);
    draftBaselineRef.current = { roleId, version: detail?.version, baseObjectVersion: detail?.baseObjectVersion };
    setBaseline(initialized.baseline);
    setDraft(initialized.draft);
    setRejectedTools(initialized.rejectedTools);
    setMigrationBlocked(initialized.migrationBlocked);
    setMigratedPrefix(initialized.migratedPrefix);
    setReview(null);
    setToolGrantError(null);
    setCompareCurrentDraft(null);
    setCompareDraftMatchesCurrent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- preserve in-memory draft across detail refetch
  }, [detail, mode, needsDetail, writeRecoveryError, pendingOperation]);

  const tabs = useMemo(() => tabsFor(mode, detail?.source), [mode, detail?.source]);
  useEffect(() => {
    const requested = canonicalSection(searchParams.get("tab"));
    const next = tabs.some((tab) => tab.key === requested) ? requested : tabs[0]?.key ?? "overview";
    setActiveSectionState(next);
    if (searchParams.get("tab") !== next) {
      const params = new URLSearchParams(searchParams);
      params.set("tab", next);
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams, tabs]);

  function setActiveSection(section: PermissionSection) {
    setActiveSectionState(section);
    const params = new URLSearchParams(searchParams);
    params.set("tab", section);
    setSearchParams(params, { replace: true });
  }

  function updateDraft(next: RolePermissionDraft) {
    setDraft(next);
    setReview(null);
    // E8 — any draft edit immediately invalidates a stale disclosure preview
    // and its confirmation; the effect re-requests only for the new draft.
    setCompilePreviewState(null);
    setCompileConfirmed(false);
    setCompileDismissedKey("");
    compilePreviewGenerationRef.current += 1;
    // Spec 194 §4.2 — 工具恢复为非空后，空工具提示随之消除。
    if (toolGrantError && partitionGrantableTools(next.tools).grantable.length > 0) {
      setToolGrantError(null);
    }
  }

  /**
   * Spec 194 §4.1 — 「新增权限」与「是否已修改」用两个基线。
   *
   * dirty 基线是带默认工具的初始草稿；权限比较基线是空权限草稿，
   * 所以默认工具会完整出现在审阅摘要里。编辑与复制沿用各自基线。
   */
  const impactBaseline = useMemo(
    () => (mode === "create" ? newEmptyDraft() : baseline),
    [mode, baseline]
  );
  const impact = useMemo(
    () => derivePermissionImpact(impactBaseline, draft, rejectedTools, detail?.users ?? []),
    [impactBaseline, draft, rejectedTools, detail?.users]
  );
  /**
   * Lucy v0.25 (L25-14 §3.2) — the candidate Role the final-row preview is
   * computed from. It is the in-memory draft, never the committed configuration.
   */
  const storedActions = detailOpsGrants.flatMap(g => editableActions(g) ?? []);
  const storedPublish = [...new Set(detailOpsGrants.flatMap(g => publicationScope(g) ?? []))].sort();
  const publishScope = draft.publishConnections ?? storedPublish;
  const selectedActions = draft.assistantActions ?? storedActions;
  const editableAssistant = canManageConfigCopy && (mode === "create" ||
    (mode === "edit" && detail?.source === "yaml" && !isLucyConfigRoleId(detail.id)));
  const changes = assistantTasks.filter(t => selectedActions.includes(t.id) !== storedActions.includes(t.id))
    .map(t => (selectedActions.includes(t.id) ? "新增 " : "撤回 ") + t.label);
  if (draft.publishConnections) {
    changes.push(...storedPublish.filter(id => !publishScope.includes(id)).map(id => "撤回语义发布 · " + id),
      ...publishScope.filter(id => !storedPublish.includes(id)).map(id => "新增语义发布 · " + id));
  }
  const rowPolicyPreviewRole = useMemo(() => {
    const role = serializeDraft(draft);
    if (draft.assistantActions) role.allow.ops = applyRoleActions(detail?.role.allow.ops ?? [], draft.assistantActions);
    if (draft.publishConnections) role.allow.ops = withPublicationScope(role.allow.ops ?? detail?.role.allow.ops ?? [], draft.publishConnections);
    return role;
  }, [draft, detail]);
  const tables = draft.scope.mode === "names" ? draft.scope.tables : [];
  const rowPolicyPreviewTables = useMemo(
    () => tables.filter((table) =>
      Boolean(table.rowPolicyTemplate)
      || (table.predicates?.length ?? 0) > 0
      || Boolean(table.sqlCondition?.trim())
      || (table.rowPolicyV2?.any_of?.length ?? 0) > 0
    ),
    [tables]
  );
  /**
   * Spec §14.2.1 — the save confirmation.
   *
   * This query always walks the complete impact. The row-policy panel asks
   * separately for the tables on screen and does not sign this confirmation.
   *
   * REQ-0172 (B-1) — the preview declares the write operation it signs for.
   * The issued `previewProof` rides inside the confirmation object through
   * dryRun / review / save unchanged. A legacy confirmation without the field
   * keeps saving via the strict recompute on the server.
   */
  const previewOperation: RowPolicyPreviewOperation =
    mode === "create" ? "role.create" : mode === "copy" ? "role.copy" : "role.patch";
  const previewCopySourceRoleId = mode === "copy" ? roleId : undefined;
  const dirty = mode === "copy"
    || migratedPrefix
    || rejectedTools.length > 0
    || reconfirmRequested
    || rolePermissionDraftHash(draft) !== rolePermissionDraftHash(baseline);
  /**
   * Confirmation-only: the server still validates every affected table, but
   * it does not retain the per-table display. Opening the row-policy tab
   * does not start this walk — the panel displays the tables on screen.
   * The walk starts when the draft is dirty, which is when a save can be
   * asked to carry the confirmation.
   */
  const rowPolicyPreview = useRowPolicyPreview({
    roleId: draft.roleId,
    previewRole: rowPolicyPreviewRole,
    tables: rowPolicyPreviewTables,
    operation: previewOperation,
    copySourceRoleId: previewCopySourceRoleId,
    confirmationOnly: true,
    enabled: dirty,
  });
  const rowPolicyConfirmation: RowPolicyPreviewConfirmation | null =
    rowPolicyPreview.data?.confirmation ?? null;
  /**
   * Does this draft touch a row policy at all? A Role that never carries one
   * has no row-policy impact to confirm.
   */
  const draftCarriesRowPolicy = useMemo(() => {
    const selectors = rowPolicyPreviewRole.allow?.tableSelectors ?? [];
    return selectors.some(
      (selector) => selector.row_access === "scoped" || selector.row_policy !== undefined
    );
  }, [rowPolicyPreviewRole]);
  const isReadOnlyTemplate = mode === "edit" && detail?.source === "template";
  const hasConcreteSources = draft.scope.mode === "names" && draft.scope.tables.length > 0;
  const concreteSources = useMemo(() => concreteCompileSourcesFromDraft(draft), [draft.scope]);
  const baselineConcreteSources = useMemo(() => concreteCompileSourcesFromDraft(baseline), [baseline.scope]);
  const draftHasCompileTool = draft.tools.includes(DATA_QUERY_COMPILE_TOOL);
  const baselineHasCompileTool = baseline.tools.includes(DATA_QUERY_COMPILE_TOOL);
  const compileDraftChanged = useMemo(() => {
    if ([...draft.tools].sort().join(",") !== [...baseline.tools].sort().join(",")) return true;
    const baselineTables = baseline.scope.mode === "names" ? baseline.scope.tables : [];
    const draftTables = draft.scope.mode === "names" ? draft.scope.tables : [];
    const baseMap = new Map(
      baselineTables.map((table) => [`${table.connection}\0${table.schema}\0${table.name}`, tableGrantSignature(table)])
    );
    if (draftTables.length !== baselineTables.length) return true;
    for (const table of draftTables) {
      const key = `${table.connection}\0${table.schema}\0${table.name}`;
      if (baseMap.get(key) !== tableGrantSignature(table)) return true;
    }
    return false;
  }, [draft.tools, draft.scope, baseline.tools, baseline.scope]);
  const compileIntent = useMemo<CompileIntentPayload | null>(() => {
    if (isReadOnlyTemplate || mode === "copy") return null;
    if (draftHasCompileTool) {
      if (!hasConcreteSources) return null;
      if (!baselineHasCompileTool) return { action: "grant", sources: concreteSources };
      if (!compileDraftChanged && !reconfirmRequested) return null;
      const stale = (detail?.compileStatus ?? [])
        .filter((item) => item.status !== "valid")
        .map((item) => ({ connectionId: item.connectionId, sourceName: item.sourceName }));
      const staleInScope = stale.filter((source) =>
        concreteSources.some((candidate) => compileSourceKeyOf(candidate) === compileSourceKeyOf(source))
      );
      const baselineTables = baseline.scope.mode === "names" ? baseline.scope.tables : [];
      const baseTableMap = new Map(
        baselineTables.map((table) => [`${table.connection}\0${table.schema}\0${table.name}`, tableGrantSignature(table)])
      );
      const changed = new Map<string, { connectionId: string; sourceName: string }>();
      for (const table of draft.scope.mode === "names" ? draft.scope.tables : []) {
        const key = `${table.connection}\0${table.schema}\0${table.name}`;
        if (baseTableMap.get(key) !== tableGrantSignature(table)) {
          const source = { connectionId: table.connection, sourceName: table.name };
          changed.set(compileSourceKeyOf(source), source);
        }
      }
      if (compileDraftChanged && changed.size === 0) {
        for (const source of concreteSources) changed.set(compileSourceKeyOf(source), source);
      }
      const combined = new Map<string, { connectionId: string; sourceName: string }>();
      for (const source of [...staleInScope, ...changed.values()]) combined.set(compileSourceKeyOf(source), source);
      if (combined.size === 0) return null;
      return { action: "refresh", sources: [...combined.values()] };
    }
    if (baselineHasCompileTool) {
      const sourceMap = new Map<string, { connectionId: string; sourceName: string }>();
      for (const source of [
        ...baselineConcreteSources,
        ...(detail?.compileStatus ?? []).map((item) => ({ connectionId: item.connectionId, sourceName: item.sourceName }))
      ]) {
        if (source.connectionId && source.sourceName) sourceMap.set(compileSourceKeyOf(source), source);
      }
      const sources = [...sourceMap.values()];
      return sources.length > 0 ? { action: "revoke", sources } : null;
    }
    return null;
  }, [
    isReadOnlyTemplate,
    mode,
    draftHasCompileTool,
    baselineHasCompileTool,
    hasConcreteSources,
    concreteSources,
    baselineConcreteSources,
    compileDraftChanged,
    reconfirmRequested,
    detail?.compileStatus,
    draft.scope,
    baseline.scope
  ]);
  const compileIntentKey = compileIntent
    ? `${compileIntent.action}:${compileIntent.sources.map(compileSourceKeyOf).sort().join("|")}`
    : "";
  const compileRequestKey = useMemo(
    () => JSON.stringify({ mode, roleId, draft: serializeDraft(draft), compileIntent }),
    [mode, roleId, draft, compileIntent]
  );
  useEffect(() => {
    compilePreviewGenerationRef.current += 1;
    const generation = compilePreviewGenerationRef.current;
    setCompilePreviewState(null);
    setCompileConfirmed(false);
    if (isReadOnlyTemplate || mode === "copy" || !compileIntent) return;
    if (compileDismissedKeyRef.current === compileRequestKey) return;
    if (draftHasCompileTool && !hasConcreteSources) return;
    if (mode !== "create" && !roleId) return;
    const payload = serializeDraft(draft);
    const baseBody: Record<string, unknown> = { dryRun: true, compileIntent };
    let request: Promise<DryRunPreview | AccessWriteAck>;
    if (mode === "create") {
      request = apiPost<DryRunPreview | AccessWriteAck>("/api/admin/roles", {
        ...baseBody,
        roleId: draft.roleId,
        role: payload
      });
    } else {
      const basis = draftBaselineRef.current?.roleId === roleId ? draftBaselineRef.current : detail;
      request = apiPatch<DryRunPreview | AccessWriteAck>(`/api/admin/roles/${encodeURIComponent(roleId)}`, {
        ...baseBody,
        patch: { description: payload.description, allow: payload.allow },
        ...(basis?.baseObjectVersion
          ? { baseObjectVersion: basis.baseObjectVersion }
          : basis?.version
            ? { version: basis.version }
            : {})
      });
    }
    setCompilePreviewState({
      key: compileRequestKey,
      preview: [],
      previewToken: "",
      baseObjectVersion: "",
      compileInputsDigest: "",
      expiresAt: "",
      loading: true
    });
    request
      .then((data) => {
        if (generation !== compilePreviewGenerationRef.current) return;
        const previewData = data as DryRunPreview;
        const preview = Array.isArray(previewData.compilePreview) ? previewData.compilePreview : [];
        if (preview.length === 0 || !previewData.previewToken) {
          setCompilePreviewState({
            key: compileRequestKey,
            preview: [],
            previewToken: "",
            baseObjectVersion: "",
            compileInputsDigest: "",
            expiresAt: "",
            loading: false,
            error: "服务端未返回 SQL 编译披露预览。"
          });
          return;
        }
        setCompilePreviewState({
          key: compileRequestKey,
          preview,
          previewToken: previewData.previewToken,
          baseObjectVersion: previewData.baseObjectVersion ?? "",
          compileInputsDigest: previewData.compileInputsDigest ?? "",
          expiresAt: previewData.expiresAt ?? "",
          loading: false
        });
      })
      .catch((error: unknown) => {
        if (generation !== compilePreviewGenerationRef.current) return;
        setCompilePreviewState({
          key: compileRequestKey,
          preview: [],
          previewToken: "",
          baseObjectVersion: "",
          compileInputsDigest: "",
          expiresAt: "",
          loading: false,
          error: error instanceof Error ? error.message : "SQL 编译披露预览失败"
        });
      });
  }, [compileRequestKey, compileRetryToken, isReadOnlyTemplate, mode, roleId, draftHasCompileTool, hasConcreteSources, compileIntent]);
  useRolesAgentDraftGuard(!isReadOnlyTemplate && (dirty || Boolean(pendingOperation)), Boolean(pendingOperation));

  function clearWriteRecovery() {
    setWriteRecoveryError(null);
    setPendingOperation(null);
    setCompareCurrentDraft(null);
    setCompareDraftMatchesCurrent(false);
    writeInflightOperationIdRef.current = null;
  }

  function handleClassifiedWriteError(error: unknown) {
    const classified = classifyRolesAgentWriteError(error);
    const inflight = writeInflightOperationIdRef.current;
    if (inflight && classified.kind === "transport_uncertain") {
      // 恢复面板渲染在主页面：先关审阅抽屉，否则 modal 遮罩会挡住面板（草稿保留）
      setReview(null);
      setWriteRecoveryError(classified);
      setPendingOperation({ operationId: inflight, checking: true });
      void pollAccessWriteStatusBounded(inflight).then((status) => {
        setPendingOperation({ operationId: inflight, checking: false, status });
        if (isConfirmedAccessWriteStatus(status)) {
          const ack = accessWriteAckFromCommittedStatus(status);
          if (writeActionRef.current === "delete") {
            void cancelAndInvalidateQueries(queryClient, ["admin", "roles"]); navigate("/admin/roles"); clearWriteRecovery();
          } else if (ack && finishSave(ack, "Role 已保存", status.objectId ?? roleId)) clearWriteRecovery();
        }
      });
      writeInflightOperationIdRef.current = null;
      return;
    }
    writeInflightOperationIdRef.current = null;
    if (classified.kind === "write_terminal_failure") {
      toastAccessWriteError(error);
      return;
    }
    if (classified.kind === "auth" || classified.kind === "rate_limited" || classified.kind === "other") {
      if (!(error instanceof ApiError && (error.data as { status?: string } | undefined)?.status)) {
        toast.error(classified.userMessage);
      } else {
        toastAccessWriteError(error);
      }
      return;
    }
    // 恢复面板渲染在主页面：先关审阅抽屉，否则 modal 遮罩会挡住面板（草稿保留）
    setReview(null);
    setWriteRecoveryError(classified);
    if (shouldOfferThreeWayCompare(classified.kind)) {
      void refreshCurrentValueForCompare();
    }
  }

  async function refreshCurrentValueForCompare() {
    if (!roleId || mode !== "edit") return;
    try {
      const fresh = await apiGet<RoleDetailType>(`/api/admin/roles/${encodeURIComponent(roleId)}`);
      const currentDraft = initializeDraft(fresh, "edit").draft;
      setCompareCurrentDraft(currentDraft);
      setCompareDraftMatchesCurrent(rolePermissionDraftHash(draft) === rolePermissionDraftHash(currentDraft));
      await queryClient.invalidateQueries({ queryKey: ["admin", "role", roleId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "读取最新值失败");
    }
  }

  async function recheckPendingOperation() {
    if (!pendingOperation?.operationId) return;
    setPendingOperation({ ...pendingOperation, checking: true });
    const previous = pendingOperation.status;
    const status = previous?.persisted === true && previous.runtimeAck === false
      ? await pollAccessRuntimeActivation(previous) : await pollAccessWriteStatusBounded(pendingOperation.operationId);
    setPendingOperation({ operationId: pendingOperation.operationId, checking: false, status });
    if (isConfirmedAccessWriteStatus(status)) {
      const ack = accessWriteAckFromCommittedStatus(status);
      if (writeActionRef.current === "delete") {
            void cancelAndInvalidateQueries(queryClient, ["admin", "roles"]); navigate("/admin/roles"); clearWriteRecovery();
          } else if (ack && finishSave(ack, "Role 已保存", status.objectId ?? roleId)) clearWriteRecovery();
    }
  }

  function patchDryRunBody(vars: {
    dryRun: boolean;
    payload: RoleWritePayload;
    version?: string;
    rowPolicyConfirmation?: RowPolicyPreviewConfirmation | null;
    compileIntent?: CompileIntentPayload;
    compileConfirmation?: CompileConfirmationPayload;
  }): Record<string, unknown> {
    const { description, allow } = vars.payload;
    const body: Record<string, unknown> = {
      dryRun: vars.dryRun,
      patch: { description, allow },
      rowPolicyConfirmation: vars.rowPolicyConfirmation ?? undefined,
      ...(vars.compileIntent ? { compileIntent: vars.compileIntent } : {}),
      ...(vars.compileConfirmation ? { compileConfirmation: vars.compileConfirmation } : {})
    };
    const basis = draftBaselineRef.current?.roleId === roleId ? draftBaselineRef.current : detail;
    if (mode === "edit" && basis?.baseObjectVersion) {
      body.baseObjectVersion = basis.baseObjectVersion;
    } else if (basis?.version || vars.version) {
      body.version = basis?.version ?? vars.version;
    }
    return body;
  }

  function acceptCompileDryRunPreview(preview: DryRunPreview): {
    ok: boolean;
    compileIntent?: CompileIntentPayload;
    compileConfirmation?: CompileConfirmationPayload;
  } {
    if (!compileIntent) return { ok: true };
    const returned = Array.isArray(preview.compilePreview) ? preview.compilePreview : [];
    const current = compilePreviewState?.preview ?? [];
    if (!compileConfirmed || returned.length === 0 || !compilePreviewDigestsMatch(current, returned)) {
      if (returned.length > 0 && preview.previewToken) {
        setCompilePreviewState({
          key: compileRequestKey,
          preview: returned,
          previewToken: preview.previewToken,
          baseObjectVersion: preview.baseObjectVersion ?? "",
          compileInputsDigest: preview.compileInputsDigest ?? "",
          expiresAt: preview.expiresAt ?? "",
          loading: false
        });
      }
      setCompileConfirmed(false);
      toast.error("SQL 编译披露内容已变化，请重新核对并确认。");
      return { ok: false };
    }
    return {
      ok: true,
      compileIntent,
      compileConfirmation: compileConfirmationFromPreview(returned)
    };
  }

  function finishSave(result: AccessWriteAck, message: string, targetRoleId: string): boolean {
    void queryClient.invalidateQueries({ queryKey: ["admin", "policy-runtime"] });
    if (!toastAccessWriteAck(result, message)) return false;
    void cancelAndInvalidateQueries(queryClient, ["admin", "roles"]);
    void cancelAndInvalidateQueries(queryClient, queryKeys.adminAgents);
    void queryClient.invalidateQueries({ queryKey: ["admin", "role", targetRoleId] });
    setBaseline(draft);
    setRejectedTools([]);
    setMigratedPrefix(false);
    setReconfirmRequested(false);
    setCompilePreviewState(null);
    setCompileConfirmed(false);
    setReview(null);
    clearWriteRecovery();
    navigate(`/admin/roles/${encodeURIComponent(targetRoleId)}?tab=overview`);
    return true;
  }

  async function confirmSavedActivation(result: AccessWriteAck): Promise<AccessWriteAck | null> {
    const pending = pendingAccessActivation(result);
    if (!pending) return result;
    setReview(null);
    setPendingOperation({ operationId: pending.operationId, checking: true, status: pending });
    const status = await pollAccessRuntimeActivation(pending);
    setPendingOperation({ operationId: pending.operationId, checking: false, status });
    const confirmed = accessWriteAckFromCommittedStatus(status);
    return confirmed ? { ...result, ...confirmed } : null;
  }

  function creationWriteBody(dryRun: boolean, body: Record<string, unknown>) {
    if (dryRun || !review?.racs) return body;
    const operationId = newRolesAgentOperationId();
    writeInflightOperationIdRef.current = operationId;
    writeActionRef.current = review.kind === "delete" ? "delete" : "save";
    return buildRacsWriteBody(review.racs, operationId, body);
  }

  const createMutation = useMutation({
    mutationFn: (vars: { dryRun: boolean; roleId: string; payload: RoleWritePayload; draftHash: string; impact: PermissionImpactSummary; rowPolicyConfirmation?: RowPolicyPreviewConfirmation | null; compileIntent?: CompileIntentPayload; compileConfirmation?: CompileConfirmationPayload }) =>
      apiPost<DryRunPreview | AccessWriteAck>("/api/admin/roles", creationWriteBody(vars.dryRun, {
        dryRun: vars.dryRun,
        roleId: vars.roleId,
        role: vars.payload,
        rowPolicyConfirmation: vars.rowPolicyConfirmation ?? undefined,
        ...(vars.compileIntent ? { compileIntent: vars.compileIntent } : {}),
        ...(vars.compileConfirmation ? { compileConfirmation: vars.compileConfirmation } : {})
      })),
    onSuccess: async (data, vars) => {
      if (vars.dryRun) {
        const preview = data as DryRunPreview;
        const compileAccept = acceptCompileDryRunPreview(preview);
        if (!compileAccept.ok) return;
        setReview({
          kind: "create",
          racs: extractRacsPreviewBinding(preview),
          ...(compileAccept.compileIntent ? { compileIntent: compileAccept.compileIntent } : {}),
          ...(compileAccept.compileConfirmation ? { compileConfirmation: compileAccept.compileConfirmation } : {}),
          draftHash: vars.draftHash,
          payload: vars.payload,
          roleId: vars.roleId,
          diff: preview.diff,
          proposedYaml: preview.proposedYaml,
          impact: vars.impact
        });
      } else {
        const confirmed = await confirmSavedActivation(data as AccessWriteAck);
        if (confirmed) finishSave(confirmed, "Role 已创建", vars.roleId);
      }
    },
    onError: (error: Error) => handleClassifiedWriteError(error),
  });

  const copyMutation = useMutation({
    mutationFn: (vars: { dryRun: boolean; roleId: string; payload: RoleWritePayload; draftHash: string; impact: PermissionImpactSummary; rowPolicyConfirmation?: RowPolicyPreviewConfirmation | null }) =>
      apiPost<DryRunPreview | AccessWriteAck>(`/api/admin/roles/${encodeURIComponent(roleId)}/copy`, creationWriteBody(vars.dryRun, { dryRun: vars.dryRun, newRoleId: vars.roleId, role: vars.payload, rowPolicyConfirmation: vars.rowPolicyConfirmation ?? undefined })),
    onSuccess: async (data, vars) => {
      if (vars.dryRun) {
        const preview = data as DryRunPreview;
        setReview({ kind: "copy", racs: extractRacsPreviewBinding(preview), draftHash: vars.draftHash, payload: vars.payload, roleId: vars.roleId, diff: preview.diff, proposedYaml: preview.proposedYaml, impact: vars.impact });
      } else {
        const confirmed = await confirmSavedActivation(data as AccessWriteAck);
        if (confirmed) finishSave(confirmed, `Role '${vars.roleId}' 已复制`, vars.roleId);
      }
    },
    onError: (error: Error) => handleClassifiedWriteError(error),
  });

  const patchMutation = useMutation({
    mutationFn: (vars: {
      dryRun: boolean;
      payload: RoleWritePayload;
      version?: string;
      racs?: RacsPreviewBinding;
      operationId?: string;
      draftHash: string;
      impact: PermissionImpactSummary;
      rowPolicyConfirmation?: RowPolicyPreviewConfirmation | null;
      compileIntent?: CompileIntentPayload;
      compileConfirmation?: CompileConfirmationPayload;
    }) => {
      let body = patchDryRunBody(vars);
      if (!vars.dryRun && vars.racs && vars.operationId) {
        writeActionRef.current = "save";
        body = buildRacsWriteBody(vars.racs, vars.operationId, body);
      }
      return apiPatch<DryRunPreview | AccessWriteAck>(`/api/admin/roles/${encodeURIComponent(roleId)}`, body);
    },
    onSuccess: async (data, vars) => {
      if (vars.dryRun) {
        const preview = data as DryRunPreview;
        const compileAccept = acceptCompileDryRunPreview(preview);
        if (!compileAccept.ok) return;
        setReview({
          kind: "patch",
          draftHash: vars.draftHash,
          payload: vars.payload,
          version: preview.version ?? vars.version,
          racs: extractRacsPreviewBinding(preview),
          ...(compileAccept.compileIntent ? { compileIntent: compileAccept.compileIntent } : {}),
          ...(compileAccept.compileConfirmation ? { compileConfirmation: compileAccept.compileConfirmation } : {}),
          diff: preview.diff,
          proposedYaml: preview.proposedYaml,
          impact: vars.impact
        });
        setWriteRecoveryError(null);
      } else {
        const confirmed = await confirmSavedActivation(data as AccessWriteAck);
        if (confirmed) finishSave(confirmed, "Role 已保存", roleId);
      }
    },
    onError: (error: Error) => handleClassifiedWriteError(error),
  });

  const deleteMutation = useMutation({
    mutationFn: (vars: { dryRun: boolean; version?: string; rowPolicyConfirmation?: RowPolicyPreviewConfirmation }) =>
      apiDelete<DryRunPreview | AccessWriteAck>(`/api/admin/roles/${encodeURIComponent(roleId)}`, creationWriteBody(vars.dryRun, {
        dryRun: vars.dryRun,
        version: vars.version,
        rowPolicyConfirmation: vars.rowPolicyConfirmation
      })),
    onSuccess: async (data, vars) => {
      if (vars.dryRun) {
        const preview = data as DryRunPreview;
        const empty: RolePermissionDraft = { roleId: draft.roleId, description: "", scope: { mode: "names", tables: [] }, tools: [] };
        setReview({ kind: "delete", racs: extractRacsPreviewBinding(preview), draftHash: rolePermissionDraftHash(draft), version: preview.version ?? vars.version, diff: preview.diff, proposedYaml: preview.proposedYaml, impact: derivePermissionImpact(draft, empty, [], detail?.users ?? []) });
      } else {
        const confirmed = await confirmSavedActivation(data as AccessWriteAck);
        if (!confirmed || !toastAccessWriteAck(confirmed, `Role '${roleId}' 已删除`)) return;
        clearWriteRecovery();
        void cancelAndInvalidateQueries(queryClient, ["admin", "roles"]);
        void cancelAndInvalidateQueries(queryClient, queryKeys.adminAgents);
        navigate("/admin/roles");
      }
    },
    onError: (error: Error) => handleClassifiedWriteError(error),
  });

  useEffect(() => {
    if (!deleteIntent || !detail) return;
    const intentKey = `${detail.id}:${detail.version ?? "unknown"}`;
    if (handledDeleteIntentRef.current === intentKey) return;
    handledDeleteIntentRef.current = intentKey;

    const params = new URLSearchParams(searchParams);
    params.delete("mode");
    params.delete("action");
    params.set("tab", "overview");
    setSearchParams(params, { replace: true });

    if (detail.source !== "yaml" || isDeleteProtectedRole(detail.id)) return;
    if (detail.usageCount > 0) {
      toast.message(
        <RoleDeleteBlockedNotice users={detail.users} className="text-sm leading-5 text-fg-default" />
      );
      return;
    }
    reviewTriggerRef.current = deleteButtonRef.current;
    deleteMutation.mutate({ dryRun: true, version: detail.version });
  }, [deleteIntent, detail, searchParams, setSearchParams]);

  function editWikiPreset(index: number, mode: string, ids: string) {
    updateDraft({ ...draft, wikiPresetEdits: { ...draft.wikiPresetEdits, [index]: { mode, ids } } });
  }

  function requestSave() {
    // REQ-0161 §5.3 — 配置运维复制：沿用现有 copy API 与确认流程，载荷为
    // 固定两项工具＋资产种类＋所有者选择的精确授权连接。
    if (isConfigCopy) {
      if (!canManageConfigCopy) {
        toast.error("复制配置运维 Role 会写入控制面授权，仅所有者可保存。");
        return;
      }
      if (!configGrants) {
        toast.error("复制源的控制面授权不完整，无法复制。请先修复正式 Role 或改用参考模板。");
        return;
      }
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(draft.roleId)) {
        toast.error("角色标识必须匹配 ^[A-Za-z0-9_-]{1,64}$");
        setActiveSection("overview");
        setTimeout(() => document.getElementById("role-id-input")?.focus(), 0);
        return;
      }
      if (connectionsQuery.isError) {
        toast.error("连接候选读取失败，请先在下方重试，再保存。");
        return;
      }
      if ((draft.opsConnections ?? []).length === 0) {
        toast.error("请至少选择一个授权连接（本实例内已配置的精确连接 ID）。");
        setActiveSection("overview");
        setTimeout(() => document.getElementById("config-copy-connections")?.focus(), 0);
        return;
      }
      const payload = buildConfigCopyRolePayload(draft.description, configGrants, draft.opsConnections ?? []);
      copyMutation.mutate({
        dryRun: true,
        roleId: draft.roleId,
        payload,
        draftHash: rolePermissionDraftHash(draft),
        impact
      });
      return;
    }
    // REQ-0161 §5.3 — 纯配置运维正式 Role（无数据面字段）的普通编辑允许空工具草稿，
    // 服务端会保留已存 `allow.ops`。
    const pureConfigRoleEdit = mode === "edit"
      && (detail?.role.allow.ops?.length ?? 0) > 0
      && (detail?.role.allow.tools?.length ?? 0) === 0
      && (detail?.role.allow.tableSelectors?.length ?? 0) === 0
      && (detail?.role.allow.connections?.length ?? 0) === 0
      && detail?.role.allow.source_scope !== "catalog_bound";
    if ((draft.assistantActions || draft.publishConnections) && !editableAssistant) {
      toast.error("助手授权只允许所有者维护，请重新核对身份。");
      return;
    }
    if (draft.publishConnections?.some(id => !connectionIds.includes(id))) {
      toast.error("请核对当前可用的发布连接。");
      return;
    }
    const assistantOnly = !!(draft.assistantActions?.length || draft.publishConnections?.length) && draft.scope.mode === "names" && !draft.scope.tables.length;
    const validation = validateDraft(draft, migrationBlocked, { allowEmptyGrantableTools: pureConfigRoleEdit || assistantOnly });
    if (validation) {
      setActiveSection(validation.section);
      toast.error(validation.message);
      if (validation.section === "overview") setTimeout(() => document.getElementById("role-id-input")?.focus(), 0);
      if (validation.kind === "no-grantable-tools") {
        // Spec 194 §4.2 — 页内提示与焦点都在工具页；此时不发 dryRun、不写角色、不开 Drawer。
        setToolGrantError(validation.message);
        setTimeout(() => toolGrantAlertRef.current?.focus(), 0);
      } else {
        setToolGrantError(null);
      }
      return;
    }
    if (draft.tools.includes(DATA_QUERY_COMPILE_TOOL) && !hasConcreteSources) {
      toast.error("请选择具体适用数据范围后再授予 SQL 编译。");
      setActiveSection("tools");
      return;
    }
    if (compileIntent) {
      if (!compilePreviewState || compilePreviewState.loading) {
        toast.error("SQL 编译披露预览尚未完成，请稍候重试或重新预览。");
        return;
      }
      if (compilePreviewState.error) {
        toast.error("SQL 编译披露预览失败，无法保存。请先重试预览。");
        return;
      }
      if (!compileConfirmed) {
        toast.error("请先核对并确认 SQL 编译披露内容后再保存。");
        return;
      }
    }
    const payload = serializeDraft(draft);
    if (draft.wikiPresetEdits) {
      if (!canManageConfigCopy || mode !== "edit" || detail?.source !== "yaml") {
        toast.error("请由所有者在正式角色上维护新建文档的初始读者。");
        return;
      }
      const ops = [...detailOpsGrants];
      for (const [index, edit] of Object.entries(draft.wikiPresetEdits)) {
        const grant = ops[Number(index)];
        if (!grant?.tools.includes("gov_wiki_content_apply")) {
          toast.error("正文授权已变化，请刷新后重新核对。");
          return;
        }
        const { wiki_initial_readers: old, ...unchanged } = grant;
        const roles = edit.mode === "all" ? ["*"] : edit.mode === "roles"
          ? [...new Set(edit.ids.trim().split(/[、，,\s]+/).filter(Boolean))] : [];
        if (edit.mode === "roles" && (!roles.length || roles.includes("*"))) {
          setActiveSection("overview");
          toast.error("请输入明确的角色标识。公开或无人可见须独立选择。");
          return;
        }
        ops[Number(index)] = edit.mode === "off" ? unchanged : {
          ...unchanged,
          wiki_initial_readers: { roles, ...(old?.expires_at ? { expires_at: old.expires_at } : {}) }
        };
      }
      payload.allow.ops = ops;
    }
    if (draft.assistantActions) {
      payload.allow.ops = applyRoleActions(payload.allow.ops ?? detailOpsGrants, draft.assistantActions);
    }
    if (draft.publishConnections) {
      payload.allow.ops = withPublicationScope(payload.allow.ops ?? detailOpsGrants, draft.publishConnections);
    }
    const draftHash = rolePermissionDraftHash(draft);
    const compileVars = compileIntent ? { compileIntent } : {};
    if (mode === "create") createMutation.mutate({ dryRun: true, roleId: draft.roleId, payload, draftHash, impact, ...compileVars });
    else if (mode === "copy") copyMutation.mutate({ dryRun: true, roleId: draft.roleId, payload, draftHash, impact });
    else patchMutation.mutate({ dryRun: true, payload, version: detail?.version, draftHash, impact, ...compileVars });
  }

  async function confirmReview() {
    if (!review) return;
    if (review.kind !== "delete" && rolePermissionDraftHash(draft) !== review.draftHash) {
      setReview(null);
      toast.error("配置已变化，请重新检查");
      return;
    }
    if (review.kind === "delete") {
      const selectors = detail?.role.allow.tableSelectors ?? [];
      const carriesRowPolicy = selectors.some(
        (selector) => selector.row_access === "scoped" || selector.row_policy !== undefined
      );
      let rowPolicyConfirmation: RowPolicyPreviewConfirmation | undefined;
      if (carriesRowPolicy) {
        const tables = selectors.flatMap((selector) =>
          "names" in selector
            ? selector.names.map((name) => ({
                connection: selector.connection ?? "",
                schema: selector.schema,
                name
              }))
            : []
        );
        try {
          const preview = await apiPost<RowPolicyPreviewResponse>("/api/admin/roles/preview-row-policy", {
            roleId,
            removeRole: true,
            tables,
            // REQ-0172 (B-1) — the delete declares its operation so the
            // complete preview signs the proof the DELETE below consumes.
            operation: "role.delete",
            // This flow consumes nothing but `ok` / `confirmation` — same
            // confirmation-only retention as the page-level preview query.
            confirmationOnly: true
          });
          if (!preview.ok || !preview.confirmation) {
            toast.error("最终行约束预览失败，无法删除带行级策略的 Role。请先解决预览报错。");
            return;
          }
          rowPolicyConfirmation = preview.confirmation;
        } catch (error) {
          toastAccessWriteError(error instanceof Error ? error : new Error(String(error)));
          return;
        }
      }
      deleteMutation.mutate({ dryRun: false, version: review.version, rowPolicyConfirmation });
      return;
    }
    /**
     * Spec §14.2.1 — a save that can change a row policy MUST carry the
     * final-row-constraint preview confirmation. Without one the save is
     * refused here, before anything is written.
     */
    if (draftCarriesRowPolicy && !rowPolicyConfirmation) {
      setReview(null);
      toast.error(
        rowPolicyPreview.isError
          ? "最终行约束预览失败，无法保存行级策略配置。请先解决预览报错。"
          : "最终行约束预览尚未成功，无法保存行级策略配置。请稍候重试或先查看预览报错。"
      );
      return;
    }
    const common = {
      dryRun: false,
      payload: review.payload!,
      draftHash: review.draftHash,
      impact: review.impact,
      rowPolicyConfirmation: draftCarriesRowPolicy ? rowPolicyConfirmation : null,
      ...(review.compileIntent ? { compileIntent: review.compileIntent } : {}),
      ...(review.compileConfirmation ? { compileConfirmation: review.compileConfirmation } : {})
    };
    if (review.kind === "create") createMutation.mutate({ ...common, roleId: review.roleId! });
    else if (review.kind === "copy") copyMutation.mutate({ ...common, roleId: review.roleId! });
    else {
      const operationId = review.racs ? newRolesAgentOperationId() : undefined;
      if (review.racs && operationId) writeInflightOperationIdRef.current = operationId;
      patchMutation.mutate({
        ...common,
        version: review.version,
        racs: review.racs,
        operationId
      });
    }
  }

  function discardChanges() {
    const initialized = initializeDraft(detail, mode);
    draftBaselineRef.current = { roleId, version: detail?.version, baseObjectVersion: detail?.baseObjectVersion };
    setBaseline(initialized.baseline);
    setDraft(initialized.draft);
    setRejectedTools(initialized.rejectedTools);
    setMigrationBlocked(initialized.migrationBlocked);
    setMigratedPrefix(initialized.migratedPrefix);
    setReconfirmRequested(false);
    setCompilePreviewState(null);
    setCompileConfirmed(false);
    setReview(null);
    setToolGrantError(null);
    clearWriteRecovery();
  }

  if (needsDetail && !detail && detailQuery.isLoading) {
    return <AsyncRegion status="pending" label="角色详情" minHeight={320} />;
  }
  if (needsDetail && !detail) {
    return (
      <div className="pl-notice" data-testid="role-detail-load-error">
        加载失败：{detailQuery.error instanceof Error ? detailQuery.error.message : "Role 不存在"}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="pl-btn pl-btn--ghost text-sm" onClick={() => void detailQuery.refetch()} data-testid="role-detail-retry">
            重试
          </button>
          <Link to="/admin/roles" className="pl-btn pl-btn--ghost text-sm">‹ 返回角色权限</Link>
        </div>
      </div>
    );
  }

  const mutationPending = createMutation.isPending || copyMutation.isPending || patchMutation.isPending || deleteMutation.isPending;

  return (
    <div className="pl-page-stack min-w-[880px] xl:min-w-[960px]">
      <PageHeader
        title={mode === "create" ? "新建 Role" : mode === "copy" ? `复制 Role · ${roleId}` : detail?.id ?? roleId}
        backAction={<Link to="/admin/roles" className="pl-page-header-back">‹ 返回角色权限</Link>}
        description={
          mode === "create" ? (
            <>
              新建<strong>授权角色</strong>（给{" "}
              <span className="notranslate" translate="no">
                Agent
              </span>{" "}
              的权限包），不是站点角色。按表、
              <span className="notranslate" translate="no">MCP</span> 工具和行级策略分别配置，最后一次确认并保存。
            </>
          ) : isReadOnlyTemplate ? (
            <>这是参考模板，全部配置只读。可基于模板创建正式 Role。</>
          ) : undefined
        }
        badges={detail ? <><span>{detail.source === "template" ? "参考模板" : "正式 Role"}</span><span>{detail.usageCount} 个 <span className="notranslate" translate="no">Agent</span> 引用</span></> : null}
        actions={
          isReadOnlyTemplate ? <Link to={`/admin/roles/${encodeURIComponent(detail!.id)}?mode=copy&tab=overview`} className="pl-btn pl-btn--primary text-sm">基于此模板创建 Role</Link>
            : detail?.source === "yaml" && !isDeleteProtectedRole(detail.id) ? (
              <div className="flex max-w-sm flex-col items-end gap-1">
                <button
                  ref={deleteButtonRef}
                  type="button"
                  className="pl-btn pl-btn--danger text-sm"
                  disabled={detail.usageCount > 0 || deleteMutation.isPending}
                  aria-describedby={detail.usageCount > 0 ? "role-delete-blocked-reason" : undefined}
                  onClick={(event) => { reviewTriggerRef.current = event.currentTarget; deleteMutation.mutate({ dryRun: true, version: detail.version }); }}
                >
                  {deleteMutation.isPending ? "检查中…" : "删除 Role"}
                </button>
                {detail.usageCount > 0 ? (
                  <RoleDeleteBlockedNotice
                    id="role-delete-blocked-reason"
                    testId="role-delete-blocked-reason"
                    users={detail.users}
                    className="max-w-sm text-right text-xs leading-4 text-fg-muted"
                  />
                ) : null}
              </div>
            ) : null
        }
      />

      {migratedPrefix ? (
        <div className={`rounded-md border p-3 text-sm ${migrationBlocked ? "border-danger-strong bg-danger-soft text-danger" : "border-warning-strong bg-warning-soft text-warning-strong"}`} data-testid="legacy-prefix-migration">
          {migrationBlocked ?? "已将旧版前缀规则展开为当前明确表清单；保存后完成 v2 迁移，不再保留 prefix。"}
        </div>
      ) : null}

      {mode === "copy" && (detail?.role.allow.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL) ? (
        <div className="rounded-md border border-border-default bg-bg-muted/40 p-3 text-sm text-fg-default" data-testid="role-compile-notice">
          {COMPILE_COPY_NOTICE}
        </div>
      ) : null}

      {needsDetail && detail && detailQuery.isError ? (
        <div className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong" data-testid="role-detail-refresh-error">
          配置刷新失败，已保留当前授权草稿。
          <button type="button" className="pl-btn pl-btn--ghost ml-2 text-xs" onClick={() => void detailQuery.refetch()} data-testid="role-detail-retry">
            重试
          </button>
        </div>
      ) : null}

      <AccessWriteRecoveryPanel
        error={writeRecoveryError}
        pending={pendingOperation}
        compare={
          writeRecoveryError && shouldOfferThreeWayCompare(writeRecoveryError.kind)
            ? {
                baseline: { title: "原始值", draft: baseline, subtitle: "打开页面时的基线" },
                mine: { title: "我的修改", draft },
                current: compareCurrentDraft ? { title: "当前值", draft: compareCurrentDraft } : null,
                draftMatchesCurrent: compareDraftMatchesCurrent
              }
            : null
        }
        onDismiss={clearWriteRecovery}
        onRepreview={() => {
          void (async () => {
            if (mode === "edit") {
              const fresh = await apiGet<RoleDetailType>(`/api/admin/roles/${encodeURIComponent(roleId)}`);
              draftBaselineRef.current = { roleId, version: fresh.version, baseObjectVersion: fresh.baseObjectVersion };
              queryClient.setQueryData(["admin", "role", roleId], fresh);
            }
            clearWriteRecovery();
            setReview(null);
            requestSave();
          })().catch(handleClassifiedWriteError);
        }}
        onRefreshCurrent={() => void refreshCurrentValueForCompare()}
        onRecheckStatus={() => void recheckPendingOperation()}
        onDiscardDraft={discardChanges}
      />

      {/* Spec 149 §6 / SC-23 — 运维问数角色的高权限警示。
          文案不含「所有者」「登录管理员」「超管」。 */}
      {isOpsEvidenceRole(detail) ? (
        <div
          className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong"
          data-testid="ops-evidence-role-warning"
        >
          {OPS_EVIDENCE_ROLE_WARNING}
        </div>
      ) : null}

      <DisabledSkippedAgentsBanner
        count={rowPolicyPreview.data?.disabledSkippedCount ?? 0}
        agents={rowPolicyPreview.data?.disabledSkippedAgents ?? []}
      />

      <div className="pl-admin-tabbar" role="tablist" aria-label="Role 权限编辑面">
        {tabs.map((tab) => (
          <button key={tab.key} type="button" role="tab" aria-selected={activeSection === tab.key} className={`pl-admin-tab ${activeSection === tab.key ? "pl-admin-tab--active" : ""}`} onClick={() => setActiveSection(tab.key)}>
            {tab.label}
            {tab.key === "tables" && <span className="ml-1 text-xs text-fg-muted">{draft.scope.mode === "catalog_bound" ? "目录" : tables.length}</span>}
            {tab.key === "tools" && <span className="ml-1 text-xs text-fg-muted">{draft.tools.length}</span>}
            {tab.key === "rowPolicy" && <span className="ml-1 text-xs text-fg-muted">{tables.filter((table) => table.predicates?.length || table.rowPolicyTemplate || Boolean(table.sqlCondition?.trim()) || (table.rowPolicyV2?.any_of?.length ?? 0) > 0).length}</span>}
          </button>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]">
        <main className="pl-admin-tab-panel min-w-0" role="tabpanel">
          {activeSection === "overview" ? (
            <div className="grid max-w-2xl gap-4 pb-28">
              {/* Lucy v0.25 P1-2 §4.2 —「概览」显示当前 Role 授权摘要（只读投影）。 */}
              {mode !== "create" && roleId ? (
                <AuthorizationSummarySection
                  kind="role"
                  id={roleId}
                  title="授权摘要"
                  testId="role-authorization-summary"
                />
              ) : null}
              {mode === "create" ? (
                <section
                  className="grid gap-2 rounded-md border border-border-default bg-bg-muted/40 p-3 text-sm"
                  aria-labelledby="access-role-purpose-heading"
                  data-testid="access-role-purpose-callout"
                >
                  <h3 id="access-role-purpose-heading" className="text-sm font-semibold">
                    用途说明
                  </h3>
                  <ul className="grid list-disc gap-1 pl-5 text-xs text-fg-muted">
                    <li>
                      本页创建的是<strong>授权角色</strong>，绑定到{" "}
                      <span className="notranslate" translate="no">
                        Agent
                      </span>{" "}
                      后决定问数／配置能力；不是登录账户上的站点角色。
                    </li>
                    <li>
                      不可把站点三档（
                      <span className="notranslate" translate="no">
                        Admin
                      </span>
                      ／
                      <span className="notranslate" translate="no">
                        Ops
                      </span>
                      ／
                      <span className="notranslate" translate="no">
                        Explorer
                      </span>
                      ）当作授权角色在本向导勾选。
                    </li>
                    <li>
                      <span className="notranslate" translate="no">
                        Explorer
                      </span>{" "}
                      是站点成员档（通常无 WebUI 登录），默认只用显式数据面授权；≠ Tableau Explorer。旧称 Consumer 已弃用。
                    </li>
                    <li>
                      <strong>全启用表</strong>是覆盖当前全部业务已启用表的宽只读授权角色模板（旧称{" "}
                      <span className="notranslate" translate="no">
                        Platform Explorer
                      </span>
                      ），不是第四站点角色，也不是{" "}
                      <span className="notranslate" translate="no">
                        Admin
                      </span>
                      。
                    </li>
                    <li>
                      问数{" "}
                      <span className="notranslate" translate="no">
                        Agent
                      </span>
                      ／配置助手是按有效授权展示的能力称呼，不是站点档。
                    </li>
                  </ul>
                </section>
              ) : null}
              <label className="grid gap-1" htmlFor="role-id-input">
                <span className="text-sm font-medium">授权角色标识</span>
                {/* 删除深链（?mode=delete）解析后落在 edit 模式——PageMode 只有 create/edit/copy，
                    删除意图由 deleteIntent 单独承载。所以只读判定只需覆盖 edit。 */}
                <input id="role-id-input" className="pl-input notranslate" translate="no" value={draft.roleId} disabled={isReadOnlyTemplate || mode === "edit"} onChange={(event) => updateDraft({ ...draft, roleId: event.target.value })} placeholder="例：poc_data_engineer" />
                <span className="text-xs text-fg-muted">供 <span className="notranslate" translate="no">Agent</span> 引用的技术标识；仅字母、数字、下划线和连字符，最多 64 位。</span>
              </label>
              <label className="grid gap-1" htmlFor="role-description-input">
                <span className="text-sm font-medium">说明</span>
                <input id="role-description-input" className="pl-input" value={draft.description} disabled={isReadOnlyTemplate} onChange={(event) => updateDraft({ ...draft, description: event.target.value })} placeholder="例如：POC 只读问答授权角色" />
              </label>
              {isConfigCopy ? (
                <>
                  <p className="text-xs text-fg-muted" data-testid="config-copy-source-note">
                    复制来源：{detail?.source === "template" ? "参考模板" : "正式 Role"}{" "}
                    <code className="notranslate" translate="no">{detail?.id}</code>
                  </p>
                  <section className="grid gap-2" aria-label="固定控制面授权" data-testid="config-copy-fixed-grants">
                    <h3 className="text-sm font-semibold">固定控制面授权（只读）</h3>
                    <p className="text-xs text-fg-muted">配置运维 Role 固定授予两项工具及各自资产种类；复制时不可更改。</p>
                    {configGrants ? (
                      <ul className="grid gap-2">
                        {configGrants.map((grant) => (
                          <li key={grant.tools.join(",")} className="rounded-md border border-border-default p-3 text-xs">
                            <p className="font-medium"><code className="notranslate" translate="no">{grant.tools.join("、")}</code></p>
                            <p className="mt-1 text-fg-muted">资产种类：<code className="notranslate" translate="no">{grant.asset_kinds.join("、")}</code></p>
                            {grant.tools.map((toolName) => {
                              const meta = toolsQuery.data?.tools?.find((tool) => tool.name === toolName);
                              return meta?.description
                                ? <p key={toolName} className="mt-1 text-fg-muted" data-testid={`config-copy-tool-desc-${toolName}`}>{meta.description}</p>
                                : null;
                            })}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="rounded-md border border-danger-strong bg-danger-soft p-3 text-xs text-danger" role="alert" data-testid="config-copy-grants-invalid">
                        复制源的控制面授权不完整，无法复制。请先修复正式 Role 或改用参考模板。
                      </p>
                    )}
                  </section>
                  <section className="grid gap-2" aria-label="授权连接" id="config-copy-connections" tabIndex={-1} data-testid="config-copy-connections">
                    <h3 className="text-sm font-semibold">授权连接</h3>
                    <p className="text-xs text-fg-muted">至少勾选一个本实例已配置的精确连接 ID；空、未知 ID 或通配符都不能保存。</p>
                    {connectionsQuery.isError ? (
                      <div className="rounded-md border border-warning-strong bg-warning-soft p-3 text-xs text-warning-strong" data-testid="config-copy-connections-error">
                        <p>连接候选读取失败：{connectionsQuery.error instanceof Error ? connectionsQuery.error.message : "未知错误"}</p>
                        <button type="button" className="pl-btn pl-btn--ghost mt-2 text-xs" onClick={() => void connectionsQuery.refetch()}>重试</button>
                      </div>
                    ) : connectionsQuery.isPending ? (
                      <p className="text-xs text-fg-muted" data-testid="config-copy-connections-loading">连接候选加载中…</p>
                    ) : connectionCandidates.length === 0 ? (
                      <div className="rounded-md border border-warning-strong bg-warning-soft p-3 text-xs text-warning-strong" data-testid="config-copy-no-connections">
                        当前实例没有可授权的连接。请到<Link to="/connections" className="underline">连接概览</Link>核对连接后，再回到本页重新选择。
                      </div>
                    ) : (
                      <CheckboxCandidatePicker
                        items={connectionCandidates.map((connection) => ({
                          id: connection.id,
                          label: <span className="notranslate" translate="no">{connection.id}</span>
                        }))}
                        value={draft.opsConnections ?? []}
                        onChange={(next) => updateDraft({ ...draft, opsConnections: next })}
                        ariaLabel="授权连接候选"
                        testIdPrefix="config-copy-connection"
                        disabled={!canManageConfigCopy}
                      />
                    )}
                    {(draft.opsConnections ?? []).length === 0 && connectionCandidates.length > 0 && !connectionsQuery.isError ? (
                      <p className="text-xs text-fg-muted" data-testid="config-copy-connections-blank">授权连接待选：保存前至少勾选一项。</p>
                    ) : null}
                  </section>
                  {!canManageConfigCopy && configCopyAuthPending ? (
                    <div className="rounded-md border border-border-default p-3 text-sm text-fg-muted" data-testid="config-copy-auth-pending">
                      正在核对当前管理会话，就绪后才能发起复制；来源与授权范围可先查看。
                    </div>
                  ) : null}
                  {!canManageConfigCopy && !configCopyAuthPending ? (
                    <div className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong" data-testid="config-copy-owner-required">
                      复制配置运维 Role 会写入控制面授权（allow.ops），仅所有者可发起并保存；当前可查看来源与授权范围。
                    </div>
                  ) : null}
                  {detail?.description ? (
                    <p className="text-xs text-fg-muted" data-testid="config-copy-source-description">{detail.description}</p>
                  ) : null}
                </>
              ) : null}
              {editableAssistant && (
                <details className="rounded-md border border-border-default p-3 text-sm">
                  <summary className="cursor-pointer font-medium">配置助手任务（已选 {selectedActions.length + (publishScope.length ? 1 : 0)} 项）</summary>
                  <p className="my-2">仅所有者可授予。角色决定可用动作，还需在账户管理中单独委托目标和期限。首次获得写权限或失去全部写权限后重授，请先吊销旧凭证，完成授权后重新签发。</p>
                  {detailOpsGrants.some(g => !editableActions(g) && !publicationScope(g)) &&
                    <p className="text-fg-muted">下方授权摘要中的其他授权会保留。包含多种工具或额外限制的授权不在此处编辑。</p>}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {assistantTasks.map(t => <label className="flex items-center gap-2" key={t.id}>
                      <input type="checkbox" checked={selectedActions.includes(t.id)} onChange={e => {
                        const next = e.target.checked ? [...selectedActions, t.id] : selectedActions.filter(id => id !== t.id);
                        const unchanged = next.length === storedActions.length && next.every(id => storedActions.includes(id));
                        updateDraft({ ...draft, assistantActions: unchanged ? undefined : next });
                      }} />
                      {t.label}
                    </label>)}
                  </div>
                  <fieldset className="mt-3 grid gap-1">
                    <legend className="font-medium">语义发布 · 按连接授权</legend>
                    <p>仅允许发布另行委托的完整批次。请核对所有一并生效的连接。取消勾选可撤回对应连接的单项授权。</p>
                    {connectionsQuery.isError ? <p role="alert">发布连接加载失败，请重新加载后再授权。</p>
                      : connectionsQuery.isLoading ? <p>正在读取连接…</p>
                      : !connectionIds.length && <p>当前没有可选连接。</p>}
                    {[...new Set([...connectionIds, ...storedPublish])].filter(id => !id.includes("*")).map(id =>
                      <label key={id} className="flex items-center gap-2">
                        <input type="checkbox" checked={publishScope.includes(id)} onChange={e => {
                          const next = e.target.checked ? [...publishScope, id].sort() : publishScope.filter(item => item !== id);
                          updateDraft({ ...draft, publishConnections: JSON.stringify(next) === JSON.stringify(storedPublish) ? undefined : next });
                        }} />
                        发布语义批次 · <span translate="no">{id}</span>
                        {!connectionIds.includes(id) && <span>当前列表不可见</span>}
                      </label>)}
                  </fieldset>
                  {mode === "create" && (selectedActions.length > 0 || publishScope.length > 0) && draft.tools.length > 0 &&
                    <p className="mt-2">当前还选有 {draft.tools.length} 项业务工具。
                      <button type="button" className="pl-btn pl-btn--ghost" onClick={() => updateDraft({ ...draft, tools: [] })}>清空业务工具</button>
                    </p>}
                </details>
              )}
              {detailOpsGrants.length > 0 ? (
                <section className="grid gap-2 rounded-md border border-border-default p-3" aria-label="控制面授权摘要" data-testid="role-ops-summary">
                  <h3 className="text-sm font-semibold">控制面授权</h3>
                  <ul className="grid gap-2 text-xs">
                    {detailOpsGrants.map((grant, index) => {
                      const preset = grant.wiki_initial_readers;
                      const edit = draft.wikiPresetEdits?.[index];
                      const selection = edit?.mode ?? (!preset ? "off" : !preset.roles.length ? "empty" : preset.roles.includes("*") ? "all" : "roles");
                      const ids = edit?.ids ?? (preset && !preset.roles.includes("*") ? preset.roles.join(", ") : "");
                      const paths = [...(grant.wiki_keys ?? []), ...(grant.wiki_path_prefixes ?? []).map(path => path + "/")];
                      return (
                      <li key={`${grant.tools.join(",")}-${index}`}>
                        <p className="font-medium"><code className="notranslate" translate="no">{grant.tools.join("、")}</code></p>
                        <p className="mt-1 text-fg-muted">资产种类：<code className="notranslate" translate="no">{grant.asset_kinds.join("、")}</code></p>
                        {grant.actions?.length ? <p>授权动作 <code className="notranslate" translate="no">{grant.actions.join("、")}</code></p> : null}
                        {paths.length ? (
                          <p className="mt-1 text-fg-muted">授权文档和目录 <code className="notranslate" translate="no">{paths.join("、")}</code></p>
                        ) : (
                          <p className="mt-1 text-fg-muted">授权连接：
                            {grant.connections?.length
                              ? <code className="notranslate" translate="no">{grant.connections.join("、")}</code>
                              : "未配置"}
                          </p>
                        )}
                        {grant.allowed_target_roles && <p>可授角色上限 <code className="notranslate" translate="no">{grant.allowed_target_roles.join("、")}</code></p>}
                        {grant.tools.includes("gov_wiki_content_apply") && (
                          <div className="mt-2 grid gap-2">
                            <p>新建文档的当前预设 <code className="notranslate" translate="no">{!preset ? "未设置" :
                              !preset.roles.length ? "无人可见" : preset.roles.includes("*") ? "全部角色可见" : preset.roles.join("、")}</code></p>
                            {preset && <p className="text-fg-muted">批准人 <code className="notranslate" translate="no">{preset.approved_by}</code> · 版本 <code className="notranslate" translate="no">{preset.version}</code>
                              {preset.expires_at && <> · 到期时间 <time className="notranslate" translate="no">{preset.expires_at}</time></>}</p>}
                            {canManageConfigCopy && detail?.source === "yaml" && (
                              <>
                                <label className="grid gap-1">初始读者
                                  <select className="pl-input" value={selection} onChange={e => editWikiPreset(index, e.target.value, ids)}>
                                    <option value="off">不设置或撤回预设</option>
                                    <option value="roles">指定角色</option>
                                    <option value="empty">无人可见</option>
                                    <option value="all">全部角色可见</option>
                                  </select>
                                </label>
                                {selection === "roles" && <label className="grid gap-1">读者角色标识
                                  <input className="pl-input notranslate" translate="no" value={ids} placeholder="多个标识用逗号分隔"
                                    onChange={e => editWikiPreset(index, "roles", e.target.value)} />
                                </label>}
                                <p>保存变更后，旧预演失效，已有文档读者保持不变。</p>
                              </>
                            )}
                            {selection === "off" && <p>请由有权管理员在 Wiki 页面预建受限文档，作者随后可更新正文。</p>}
                            {selection === "all" && <p className="text-warning-strong">此范围内的新文档将对全部角色公开。作者新建时还需确认。</p>}
                          </div>
                        )}
                      </li>
                    );})}
                  </ul>
                </section>
              ) : null}
              {isReadOnlyTemplate ? <p className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong">参考模板不会直接写入 <span className="notranslate" translate="no">access.yaml</span>，请基于模板创建正式 Role。</p> : null}
              {mode === "create" ? (
                /* Spec 194 §4.2 — 新建时的默认能力引导。 */
                <p className="text-xs text-fg-muted" data-testid="role-create-default-tools-hint">
                  已默认启用业务问答工具，请选择可访问的表；如需调整工具，可前往“允许的 <span className="notranslate" translate="no">MCP</span> 工具”。
                </p>
              ) : null}
            </div>
          ) : null}

          {activeSection === "tables" ? (
            <div className="grid gap-4 pb-28">
              <h2 className="text-base font-semibold">可访问的表</h2>
              {isConfigCopy ? (
                /* REQ-0161 §5.3 — 既有 Tab 原样保留；配置运维复制下数据面页只读展示浓缩范围。 */
                <p className="rounded-md border border-border-default p-3 text-sm text-fg-muted" data-testid="config-copy-tables-scope">
                  配置运维复制品不授予任何数据表——权限范围固定为「基本信息」页列出的两项控制面授权与所选授权连接；本页不可编辑。
                </p>
              ) : (
                <>
                  {connectionsQuery.isError ? <p className="text-sm text-warning-strong">连接候选暂不可用，不能修改表范围。</p> : null}
                  <RoleTableGrants value={draft.scope} connections={connectionCandidates.map((connection) => ({ id: connection.id, schemas: connection.schemas ?? [] }))} candidateTablesByKey={candidateTablesByKey} candidatesLoaded={candidatesLoaded} failedConnectionIds={failedConnectionIds} onChange={(scope) => updateDraft({ ...draft, scope })} disabled={isReadOnlyTemplate || connectionsQuery.isError} grantAllConnections={isCatalogExplorerRoleId(draft.roleId)} />
                </>
              )}
            </div>
          ) : null}

          {activeSection === "tools" ? (
            <div className="grid max-w-2xl gap-4 pb-28" data-testid="role-tools-field">
              <div><h2 className="notranslate text-base font-semibold" translate="no">允许的 MCP 工具</h2>{isConfigCopy ? null : <p className="mt-1 text-sm text-fg-muted">可用职责预设，或在下方勾选具体 <span className="notranslate" translate="no">MCP</span> 工具。全选会勾选当前全部可授予工具（不含 SQL 编译）。</p>}</div>
              {isConfigCopy ? (
                /* REQ-0161 §5.3 — 既有 Tab 原样保留；配置运维复制下数据面页只读展示浓缩范围。 */
                <p className="rounded-md border border-border-default p-3 text-sm text-fg-muted" data-testid="config-copy-tools-scope">
                  配置运维复制品不授予数据面 <span className="notranslate" translate="no">MCP</span> 工具；固定两项工具及各自资产种类以「基本信息」页的固定控制面授权为准，复制时不可更改。
                </p>
              ) : (
                <>
              {toolGrantError ? (
                /* Spec 194 §4.2 — 空可授予工具的页内提示；焦点由保存失败触发。 */
                <p
                  className="pl-error text-sm"
                  role="alert"
                  tabIndex={-1}
                  ref={toolGrantAlertRef}
                  data-testid="role-tools-empty-error"
                >
                  请至少选择一个 <span className="notranslate" translate="no">MCP</span> 工具。常规场景可选择“业务问答”。
                </p>
              ) : null}
              {rejectedTools.length > 0 ? <div className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong">旧配置包含 {rejectedTools.length} 个系统禁止工具，保存时将移除。</div> : null}
              {toolsQuery.isSuccess && grantableToolCandidateCount === 0 ? (
                <p className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong" data-testid="role-compile-empty-candidates">
                  当前没有可选的 <span className="notranslate" translate="no">MCP</span> 工具候选；已保存的授权保持不变，不会因保存被清空。
                </p>
              ) : null}
              <RoleToolGrants
                candidates={toolsQuery.data?.tools ?? []}
                candidatesLoading={toolsNeeded && toolsQuery.isLoading}
                value={draft.tools}
                onChange={(tools) => updateDraft({ ...draft, tools })}
                disabled={isReadOnlyTemplate}
                compileDisabled={!hasConcreteSources}
                compileDisabledReason="请选择具体适用数据范围"
              />
              {toolsQuery.isError ? <><p className="text-xs text-warning-strong">工具候选暂不可用，可手工填写工具 ID。</p><TagInput value={draft.tools} onChange={(tools) => updateDraft({ ...draft, tools })} placeholder="输入工具 ID 后回车" /></> : null}

              {mode === "edit" && (detail?.compileStatus?.length ?? 0) > 0 ? (
                <section className="grid gap-2 rounded-md border border-border-default p-3 text-sm" aria-label="SQL 编译状态" data-testid="role-compile-status">
                  <h3 className="text-sm font-semibold">SQL 编译状态</h3>
                  <p className="text-xs text-fg-muted">{COMPILE_DECISION_NOTE}</p>
                  <ul className="grid gap-2">
                    {(detail?.compileStatus ?? []).map((item) => (
                      <li
                        key={`${item.connectionId}::${item.sourceName}`}
                        className="flex flex-wrap items-center gap-2 rounded-md border border-border-default px-2 py-1.5 text-xs"
                        data-testid="role-compile-status-item"
                        data-status={item.status}
                      >
                        <span className="notranslate font-mono" translate="no">{item.connectionId}</span>
                        <span aria-hidden="true">/</span>
                        <span className="notranslate font-mono" translate="no">{item.sourceName}</span>
                        <span
                          className={`pl-status-badge ${
                            item.status === "valid"
                              ? "pl-status-done"
                              : item.status === "stale"
                                ? "pl-status-blocked"
                                : "pl-status-not_started"
                          }`}
                        >
                          {compileStatusLabel(item.status)}
                        </span>
                        {item.recoverableReason ? (
                          <span className="notranslate font-mono text-[11px] text-fg-muted" translate="no">{item.recoverableReason}</span>
                        ) : null}
                        {item.confirmedAt ? (
                          <span className="notranslate text-[11px] text-fg-muted" translate="no">{item.confirmedAt}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {!isReadOnlyTemplate ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="pl-btn pl-btn--secondary text-xs"
                        data-testid="role-compile-reconfirm"
                        disabled={(detail?.compileStatus ?? []).every((item) => item.status === "valid")}
                        onClick={() => setReconfirmRequested(true)}
                      >
                        重新确认失效来源
                      </button>
                      <button
                        type="button"
                        className="pl-btn pl-btn--ghost text-xs"
                        data-testid="role-compile-revoke"
                        disabled={!draft.tools.includes(DATA_QUERY_COMPILE_TOOL)}
                        onClick={() =>
                          updateDraft({
                            ...draft,
                            tools: draft.tools.filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL)
                          })
                        }
                      >
                        撤销 SQL 编译
                      </button>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {compileIntent && compilePreviewState && !isReadOnlyTemplate && (hasConcreteSources || compileIntent.action === "revoke") ? (
                <section className="grid gap-3 rounded-md border border-border-default p-3 text-sm" aria-label="SQL 编译披露确认" data-testid="role-compile-disclosure">
                  <div>
                    <h3 className="text-sm font-semibold">SQL 编译披露确认</h3>
                    <p className="mt-1 text-xs text-fg-muted">{COMPILE_DECISION_NOTE}</p>
                  </div>
                  {compilePreviewState?.loading ? (
                    <p className="text-xs text-fg-muted" aria-live="polite">SQL 编译披露：正在加载…</p>
                  ) : null}
                  {compilePreviewState?.error ? (
                    <div className="rounded-md border border-warning-strong bg-warning-soft p-3 text-xs text-warning-strong" role="alert">
                      <p>SQL 编译披露预览失败：{compilePreviewState.error}</p>
                      <button
                        type="button"
                        className="pl-btn pl-btn--ghost mt-2 text-xs"
                        data-testid="role-compile-retry"
                        onClick={() => {
                          setCompileDismissedKey("");
                          setCompileRetryToken((value) => value + 1);
                        }}
                      >
                        重试预览
                      </button>
                    </div>
                  ) : null}
                  {compilePreviewState && !compilePreviewState.loading && !compilePreviewState.error ? (
                    <>
                      <ul className="grid gap-3">
                        {compilePreviewState.preview.map((item) => (
                          <li
                            key={`${item.connectionId}::${item.sourceName}`}
                            className="grid gap-1.5 rounded-md border border-border-default p-3 text-xs"
                            data-testid="role-compile-preview-item"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="notranslate font-mono font-medium" translate="no">{item.connectionId}</span>
                              <span aria-hidden="true">/</span>
                              <span className="notranslate font-mono font-medium" translate="no">{item.sourceName}</span>
                              <span
                                className={`pl-status-badge ${
                                  item.status === "valid"
                                    ? "pl-status-done"
                                    : item.status === "stale"
                                      ? "pl-status-blocked"
                                      : "pl-status-not_started"
                                }`}
                              >
                                {compileStatusLabel(item.status)}
                              </span>
                            </div>
                            {item.physicalMapping ? (
                              <div className="grid gap-1">
                                <span className="font-medium">物理映射</span>
                                <div className="grid gap-0.5 text-fg-muted">
                                  <span>引擎：<span className="notranslate" translate="no">{item.physicalMapping.engine}</span></span>
                                  <span>物理表：<span className="notranslate font-mono" translate="no">{item.physicalMapping.physicalTable}</span></span>
                                  <span>目标实例：<span className="notranslate font-mono" translate="no">{item.physicalMapping.instanceId}</span></span>
                                  <span>目录：<span className="notranslate font-mono" translate="no">{item.physicalMapping.catalog ?? "—"}</span></span>
                                  <span>库表：<span className="notranslate font-mono" translate="no">{item.physicalMapping.database}.{item.physicalMapping.table}</span></span>
                                  <span>表类型：<span className="notranslate" translate="no">{item.physicalMapping.tableType}</span> · 证据类别：<span className="notranslate" translate="no">{item.physicalMapping.evidenceKind}</span></span>
                                </div>
                              </div>
                            ) : (
                              <p className="text-fg-muted">仅撤销目标键，不依赖当前元数据。</p>
                            )}
                            <div className="grid gap-1">
                              <span className="font-medium">公式（直接 SUM）</span>
                              {item.formulas.length > 0 ? (
                                <ul className="grid gap-0.5 text-fg-muted">
                                  {item.formulas.map((formula) => (
                                    <li key={formula.name}>
                                      <span className="notranslate font-mono" translate="no">{formula.name}</span>
                                      {" = "}
                                      <span className="notranslate font-mono" translate="no">{formula.aggregation}({formula.column})</span>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <span className="text-fg-muted">无直接 SUM 公式</span>
                              )}
                            </div>
                            <div className="grid gap-1">
                              <span className="font-medium">可见列</span>
                              {item.visibleColumns.length > 0 ? (
                                <ul className="flex flex-wrap gap-1.5 text-fg-muted">
                                  {item.visibleColumns.map((column) => (
                                    <li key={column.name} className="rounded bg-bg-subtle px-1.5 py-0.5">
                                      <span className="notranslate font-mono" translate="no">{column.name}</span>
                                      {column.type ? (
                                        <>
                                          {" · "}
                                          <span className="notranslate font-mono" translate="no">{column.type}</span>
                                        </>
                                      ) : null}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <span className="text-fg-muted">无可见列</span>
                              )}
                            </div>
                            <div className="grid gap-1">
                              <span className="font-medium">可披露行条件</span>
                              {item.disclosableRowPredicate === null ? (
                                <span className="text-fg-muted">仅撤销目标键</span>
                              ) : item.disclosableRowPredicate.kind === "full_row" ? (
                                <span className="text-fg-muted">全行</span>
                              ) : (
                                <span className="text-fg-muted">
                                  <span className="notranslate font-mono" translate="no">{item.disclosableRowPredicate.column}</span>
                                  {" = "}
                                  <span className="notranslate font-mono" translate="no">{String(item.disclosableRowPredicate.value)}</span>
                                </span>
                              )}
                            </div>
                            {item.definitionDigest ? (
                              <div className="grid gap-1">
                                <span className="font-medium">定义摘要</span>
                                <code className="notranslate break-all font-mono text-[11px] text-fg-muted" translate="no">{item.definitionDigest}</code>
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          data-testid="role-compile-confirm-checkbox"
                          checked={compileConfirmed}
                          onChange={(event) => setCompileConfirmed(event.target.checked)}
                        />
                        我已核对以上 SQL 编译披露内容并确认
                      </label>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          className="pl-btn pl-btn--ghost text-xs"
                          data-testid="role-compile-cancel"
                          onClick={() => {
                            setCompileDismissedKey(compileRequestKey);
                            setCompilePreviewState(null);
                            setCompileConfirmed(false);
                            setReconfirmRequested(false);
                          }}
                        >
                          取消披露确认
                        </button>
                      </div>
                    </>
                  ) : null}
                </section>
              ) : null}
                </>
              )}
            </div>
          ) : null}

          {activeSection === "rowPolicy" ? (
            <div className="grid max-w-3xl gap-4 pb-28">
              <div><h2 className="text-base font-semibold">行级策略（可选）</h2>{isConfigCopy ? null : <p className="mt-1 text-sm text-fg-muted">只为必须限制行的表配置静态条件；其余表保持全部行。</p>}</div>
              {isConfigCopy ? (
                /* REQ-0161 §5.3 — 既有 Tab 原样保留；配置运维复制下数据面页只读展示浓缩范围。 */
                <p className="rounded-md border border-border-default p-3 text-sm text-fg-muted" data-testid="config-copy-rowpolicy-scope">
                  本复制合同不含行级策略——复制品不授予任何数据表，无需也无法配置行级策略。
                </p>
              ) : (
                <RoleRowPolicyPanel tables={tables} onChange={(nextTables) => updateDraft({ ...draft, scope: { mode: "names", tables: nextTables } })} disabled={isReadOnlyTemplate} catalogBound={draft.scope.mode === "catalog_bound"} roleId={draft.roleId} previewRole={rowPolicyPreviewRole} previewOperation={previewOperation} copySourceRoleId={previewCopySourceRoleId} />
              )}
            </div>
          ) : null}

          {activeSection === "usage" ? (
            <div className="grid max-w-3xl gap-3 pb-28">
              {(detail?.users ?? []).length === 0 ? <p className="text-sm text-fg-muted">当前没有 <span className="notranslate" translate="no">Agent</span> 引用此 Role。</p> : detail!.users.map((user) => (
                <Link key={user.id} to={`/admin/agents/${encodeURIComponent(user.id)}`} className="pl-card flex items-center justify-between gap-3 no-underline">
                  <span><span className="block text-sm font-medium">{user.name}</span><span className="notranslate text-xs text-fg-muted" translate="no">{user.id} · {user.tokenCount} 个 Token</span></span>
                  <span className={`pl-status-badge ${user.enabled ? "pl-status-done" : "pl-status-not_started"}`}>{user.enabled ? "启用" : "禁用"}</span>
                </Link>
              ))}
            </div>
          ) : null}
        </main>
        <RoleBoundarySummary draft={draft} detail={detail} impact={impact} contextAccess={contextAccessQuery} expectingContextAccess={needsDetail && roleId.length > 0} />
      </div>

      {dirty && !isReadOnlyTemplate ? (
        <div className="pl-floating-action-bar" role="region" aria-label="未保存修改" data-testid="role-dirty-bar">
          <span className="pl-floating-action-bar-text">您有未保存的修改</span>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="pl-btn pl-btn--ghost" onClick={discardChanges}>放弃修改</button>
            <button type="button" className="pl-btn pl-btn--primary" onClick={(event) => { reviewTriggerRef.current = event.currentTarget; requestSave(); }} disabled={mutationPending || Boolean(migrationBlocked) || (isConfigCopy && !canManageConfigCopy)}>{mutationPending ? "检查中…" : "保存权限配置"}</button>
          </div>
        </div>
      ) : null}

      <RolePermissionReviewDrawer
        open={Boolean(review)}
        impact={review?.impact ?? impact}
        assistantChanges={review?.kind === "delete" ? undefined : changes}
        diff={review?.diff ?? ""}
        proposedYaml={review?.proposedYaml}
        controlPlaneCopy={review?.kind === "copy" && (review.payload?.allow.ops?.length ?? 0) > 0
          ? { roleId: review.roleId ?? "", grants: review.payload!.allow.ops! }
          : undefined}
        onClose={() => setReview(null)}
        onConfirm={confirmReview}
        pending={mutationPending}
        deleteMode={review?.kind === "delete"}
        returnFocusRef={reviewTriggerRef}
      />
    </div>
  );
}
