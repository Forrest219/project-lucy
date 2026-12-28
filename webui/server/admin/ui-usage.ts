import { dailySqlite } from "../runtime/daily-writer.js";
/**
 * Spec 148 — WebUI page and menu visit recording.
 * Stores page keys only. Never persist raw pathnames, query strings, or business object names.
 */
import type { FastifyInstance } from "fastify";
import { actorIdFromRequest } from "../auth/guard.js";
import { getAuditDb } from "./audit.js";
import { buildMetricWindow } from "./metric-window.js";

export const UI_PAGE_VIEW_UNKNOWN = "unknown";

const WINDOW_24H = 24;
const WINDOW_7D = 168;

export const CATALOG_NAVIGATION_EVENT_TYPES = [
  "visit_start",
  "tree_select",
  "tree_toggle",
  "search_commit",
  "scope_change",
  "completion_change",
  "row_open",
  "enabled_scope_exit"
] as const;

export const CATALOG_NAVIGATION_CONTEXT_LEVELS = ["root", "connection", "schema"] as const;

export type CatalogNavigationEventType = typeof CATALOG_NAVIGATION_EVENT_TYPES[number];
export type CatalogNavigationContextLevel = typeof CATALOG_NAVIGATION_CONTEXT_LEVELS[number];

export type CatalogNavigationEventInput = {
  visitId: string;
  eventType: CatalogNavigationEventType;
  contextLevel: CatalogNavigationContextLevel | null;
};

const CATALOG_SEMANTIC_ACTIONS = [
  "tree_select",
  "tree_toggle",
  "search_commit",
  "scope_change",
  "completion_change"
] as const satisfies readonly CatalogNavigationEventType[];

type CatalogSemanticAction = typeof CATALOG_SEMANTIC_ACTIONS[number];
const CATALOG_OUTCOMES = new Set<CatalogNavigationEventType>(["row_open", "enabled_scope_exit"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type UiUsageRankRow = {
  id: string;
  label: string;
  visits: number;
};

export type UiPageDefinition = {
  pageKey: string;
  label: string;
  menuId: string | null;
  groupId: string | null;
};

type MenuDefinition = { id: string; label: string };
type GroupDefinition = { id: string; label: string };

export const UI_USAGE_GROUPS: GroupDefinition[] = [
  { id: "runtime-status", label: "运行状态" },
  { id: "connections", label: "数据接入" },
  { id: "data-modeling", label: "数据加工" },
  { id: "semantic-modeling", label: "业务上下文" },
  { id: "publish", label: "语义发布" },
  { id: "evaluation", label: "质量评测" },
  { id: "governance", label: "访问治理" },
  { id: "system-settings", label: "系统设置" }
];

export const UI_USAGE_MENUS: MenuDefinition[] = [
  { id: "overview", label: "系统概览" },
  { id: "ops-calls", label: "调用监控" },
  { id: "admin-governance", label: "使用概况" },
  { id: "admin-ops-steps", label: "运维步骤" },
  { id: "connections-overview", label: "连接概览" },
  { id: "connections-enabled-tables", label: "启用表范围" },
  { id: "modeling-products", label: "数据产品" },
  { id: "modeling-runs", label: "加工运行" },
  { id: "semantic-catalog", label: "语义资产" },
  { id: "semantic-wiki", label: "业务 Wiki" },
  { id: "semantic-skills", label: "业务 Skill" },
  { id: "semantic-metrics", label: "指标清单" },
  { id: "publish-workbench", label: "发布工作台" },
  { id: "publish-history", label: "发布记录" },
  { id: "eval-cases", label: "评测用例" },
  { id: "eval-runs", label: "运行历史" },
  { id: "eval-monitor", label: "趋势监控" },
  { id: "eval-field-questions", label: "现场提问" },
  { id: "eval-security-candidates", label: "安全评测候选" },
  { id: "admin-agents", label: "Agent" },
  { id: "admin-tokens", label: "Token 凭据" },
  { id: "admin-roles", label: "角色权限" },
  { id: "admin-row-policies", label: "行权限视图" },
  { id: "admin-access-map", label: "访问关系图" },
  { id: "admin-audit", label: "访问日志" },
  { id: "admin-mcp-playground", label: "MCP 调试台" },
  { id: "admin-config-audit", label: "配置审计" },
  { id: "admin-branding", label: "品牌外观" },
  { id: "admin-accounts", label: "登录账户" },
  { id: "admin-version", label: "版本信息" }
];

const PAGE = {
  overview: { pageKey: "overview", label: "系统概览", menuId: "overview", groupId: "runtime-status" },
  callMonitor: { pageKey: "ops-calls", label: "调用监控", menuId: "ops-calls", groupId: "runtime-status" },
  connections: { pageKey: "connections", label: "连接概览", menuId: "connections-overview", groupId: "connections" },
  enabledTables: { pageKey: "enabled-tables", label: "启用表范围", menuId: "connections-enabled-tables", groupId: "connections" },
  connectionTest: { pageKey: "connection-test", label: "连通测试", menuId: "connections-overview", groupId: "connections" },
  products: { pageKey: "modeling-products", label: "数据产品", menuId: "modeling-products", groupId: "data-modeling" },
  product: { pageKey: "modeling-product", label: "产品详情", menuId: "modeling-products", groupId: "data-modeling" },
  runs: { pageKey: "modeling-runs", label: "加工运行", menuId: "modeling-runs", groupId: "data-modeling" },
  run: { pageKey: "modeling-run", label: "运行详情", menuId: "modeling-runs", groupId: "data-modeling" },
  catalog: { pageKey: "catalog", label: "语义资产", menuId: "semantic-catalog", groupId: "semantic-modeling" },
  tableEditor: { pageKey: "table-editor", label: "表语义编辑", menuId: "semantic-catalog", groupId: "semantic-modeling" },
  joins: { pageKey: "joins", label: "关联关系", menuId: "semantic-catalog", groupId: "semantic-modeling" },
  wiki: { pageKey: "wiki", label: "业务 Wiki", menuId: "semantic-wiki", groupId: "semantic-modeling" },
  skills: { pageKey: "skills", label: "业务 Skill", menuId: "semantic-skills", groupId: "semantic-modeling" },
  metrics: { pageKey: "metrics", label: "指标清单", menuId: "semantic-metrics", groupId: "semantic-modeling" },
  publishWorkbench: { pageKey: "publish-workbench", label: "发布工作台", menuId: "publish-workbench", groupId: "publish" },
  publishHistory: { pageKey: "publish-history", label: "发布记录", menuId: "publish-history", groupId: "publish" },
  evalCases: { pageKey: "eval-cases", label: "评测用例", menuId: "eval-cases", groupId: "evaluation" },
  evalCaseEditor: { pageKey: "eval-case-editor", label: "评测用例编辑", menuId: "eval-cases", groupId: "evaluation" },
  evalRuns: { pageKey: "eval-runs", label: "运行历史", menuId: "eval-runs", groupId: "evaluation" },
  evalRunDetail: { pageKey: "eval-run-detail", label: "运行详情", menuId: "eval-runs", groupId: "evaluation" },
  evalMonitor: { pageKey: "eval-monitor", label: "趋势监控", menuId: "eval-monitor", groupId: "evaluation" },
  evalFieldQuestions: { pageKey: "eval-field-questions", label: "现场提问", menuId: "eval-field-questions", groupId: "evaluation" },
  evalSecurity: { pageKey: "eval-security-candidates", label: "安全评测候选", menuId: "eval-security-candidates", groupId: "evaluation" },
  usage: { pageKey: "admin-usage", label: "使用概况", menuId: "admin-governance", groupId: "runtime-status" },
  opsSteps: { pageKey: "admin-ops-steps", label: "运维步骤", menuId: "admin-ops-steps", groupId: "runtime-status" },
  agents: { pageKey: "admin-agents", label: "Agent", menuId: "admin-agents", groupId: "governance" },
  agentDetail: { pageKey: "agent-detail", label: "Agent 详情", menuId: "admin-agents", groupId: "governance" },
  issueTokenAgent: { pageKey: "issue-token", label: "签发 Token", menuId: "admin-agents", groupId: "governance" },
  issueToken: { pageKey: "issue-token", label: "签发 Token", menuId: "admin-tokens", groupId: "governance" },
  tokens: { pageKey: "admin-tokens", label: "Token 凭据", menuId: "admin-tokens", groupId: "governance" },
  roles: { pageKey: "admin-roles", label: "角色权限", menuId: "admin-roles", groupId: "governance" },
  roleCreate: { pageKey: "role-create", label: "新建角色", menuId: "admin-roles", groupId: "governance" },
  roleDetail: { pageKey: "role-detail", label: "角色详情", menuId: "admin-roles", groupId: "governance" },
  rowPolicies: { pageKey: "admin-row-policies", label: "行权限视图", menuId: "admin-row-policies", groupId: "governance" },
  rowPolicyTemplates: { pageKey: "admin-row-policy-templates", label: "行策略模板", menuId: "admin-row-policies", groupId: "governance" },
  accessMap: { pageKey: "admin-access-map", label: "访问关系图", menuId: "admin-access-map", groupId: "governance" },
  // 授权摘要有独立路由但**不占侧栏导航位**（P1-2 §4.2 的深链落点），
  // 因此 menuId/groupId 置空，与「帮助中心」同一口径：不计入菜单排名，也不算未映射。
  authorizationSummary: { pageKey: "admin-authorization-summary", label: "授权摘要", menuId: null, groupId: null },
  audit: { pageKey: "admin-audit", label: "访问日志", menuId: "admin-audit", groupId: "governance" },
  playground: { pageKey: "mcp-playground", label: "MCP 调试台", menuId: "admin-mcp-playground", groupId: "governance" },
  configAudit: { pageKey: "config-audit", label: "配置审计", menuId: "admin-config-audit", groupId: "governance" },
  branding: { pageKey: "admin-branding", label: "品牌外观", menuId: "admin-branding", groupId: "system-settings" },
  admins: { pageKey: "admin-accounts", label: "登录账户", menuId: "admin-accounts", groupId: "system-settings" },
  version: { pageKey: "admin-version", label: "版本信息", menuId: "admin-version", groupId: "system-settings" },
  help: { pageKey: "help", label: "帮助中心", menuId: null, groupId: null }
} as const satisfies Record<string, UiPageDefinition>;

/** Unique pages for the ranking. Route variants that share a page key appear once. */
export const UI_USAGE_PAGES: UiPageDefinition[] = [
  PAGE.overview,
  PAGE.callMonitor,
  PAGE.connections,
  PAGE.enabledTables,
  PAGE.connectionTest,
  PAGE.products,
  PAGE.product,
  PAGE.runs,
  PAGE.run,
  PAGE.catalog,
  PAGE.tableEditor,
  PAGE.joins,
  PAGE.wiki,
  PAGE.skills,
  PAGE.metrics,
  PAGE.publishWorkbench,
  PAGE.publishHistory,
  PAGE.evalCases,
  PAGE.evalCaseEditor,
  PAGE.evalRuns,
  PAGE.evalRunDetail,
  PAGE.evalMonitor,
  PAGE.evalFieldQuestions,
  PAGE.evalSecurity,
  PAGE.usage,
  PAGE.opsSteps,
  PAGE.agents,
  PAGE.agentDetail,
  PAGE.issueToken,
  PAGE.tokens,
  PAGE.roles,
  PAGE.roleCreate,
  PAGE.roleDetail,
  PAGE.rowPolicies,
  PAGE.rowPolicyTemplates,
  PAGE.accessMap,
  PAGE.authorizationSummary,
  PAGE.audit,
  PAGE.playground,
  PAGE.configAudit,
  PAGE.branding,
  PAGE.admins,
  PAGE.version,
  PAGE.help
];

const EXACT_PAGES = new Map<string, UiPageDefinition>([
  ["/overview", PAGE.overview],
  ["/ops/calls", PAGE.callMonitor],
  ["/connections", PAGE.connections],
  ["/connections/enabled-tables", PAGE.enabledTables],
  ["/connections/test", PAGE.connectionTest],
  ["/modeling/products", PAGE.products],
  ["/modeling/runs", PAGE.runs],
  ["/catalog", PAGE.catalog],
  ["/wiki", PAGE.wiki],
  ["/skills", PAGE.skills],
  ["/metrics", PAGE.metrics],
  ["/publish/workbench", PAGE.publishWorkbench],
  ["/publish/history", PAGE.publishHistory],
  ["/eval/cases", PAGE.evalCases],
  ["/eval/runs", PAGE.evalRuns],
  ["/eval/monitor", PAGE.evalMonitor],
  ["/eval/field-questions", PAGE.evalFieldQuestions],
  ["/eval/security-candidates", PAGE.evalSecurity],
  ["/admin/usage", PAGE.usage],
  ["/admin/ops-steps", PAGE.opsSteps],
  ["/admin/agents", PAGE.agents],
  ["/admin/tokens", PAGE.tokens],
  ["/admin/tokens/new", PAGE.issueToken],
  ["/admin/roles", PAGE.roles],
  ["/admin/roles/new", PAGE.roleCreate],
  ["/admin/row-policies", PAGE.rowPolicies],
  ["/admin/row-policy-templates", PAGE.rowPolicyTemplates],
  ["/admin/access-map", PAGE.accessMap],
  ["/admin/authorization-summary", PAGE.authorizationSummary],
  ["/admin/audit", PAGE.audit],
  ["/admin/mcp-playground", PAGE.playground],
  ["/admin/config-audit", PAGE.configAudit],
  ["/admin/branding", PAGE.branding],
  ["/admin/accounts", PAGE.admins],
  ["/admin/version", PAGE.version],
  ["/help", PAGE.help]
]);

const REDIRECT_EXACT = new Set([
  "/",
  "/onboarding",
  "/admin/governance",
  "/admin/admins",
  "/review",
  "/connections/whitelist",
  "/admin/audit-sources",
  "/admin/license"
]);

const DYNAMIC_PAGES: Array<{ pattern: RegExp; page: UiPageDefinition }> = [
  { pattern: /^\/modeling\/products\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/, page: PAGE.product },
  { pattern: /^\/modeling\/runs\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/, page: PAGE.run },
  { pattern: /^\/catalog\/[^/]+\/[^/]+\/[^/]+$/, page: PAGE.tableEditor },
  { pattern: /^\/joins\/[^/]+\/[^/]+\/[^/]+$/, page: PAGE.joins },
  { pattern: /^\/admin\/agents\/[^/]+\/tokens\/new$/, page: PAGE.issueTokenAgent },
  { pattern: /^\/admin\/agents\/[^/]+$/, page: PAGE.agentDetail },
  { pattern: /^\/admin\/roles\/[^/]+$/, page: PAGE.roleDetail },
  { pattern: /^\/eval\/cases\/[^/]+\/new$/, page: PAGE.evalCaseEditor },
  { pattern: /^\/eval\/cases\/[^/]+\/[^/]+$/, page: PAGE.evalCaseEditor },
  { pattern: /^\/eval\/cases\/[^/]+$/, page: PAGE.evalCases },
  { pattern: /^\/eval\/runs\/[^/]+$/, page: PAGE.evalRunDetail }
];

const SOURCES_REDIRECT = /^\/sources\/[^/]+\/[^/]+\/[^/]+$/;

export type PageViewClassification =
  | { kind: "redirect" }
  | { kind: "page"; page: UiPageDefinition }
  | { kind: "unknown" };

export function normalizeUsagePathname(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed.length > 512) return null;
  if (/[?#\\\s]/.test(trimmed)) return null;
  if (trimmed.includes("..")) return null;
  const stripped = trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
  return stripped || null;
}

export function classifyUsagePathname(pathname: string): PageViewClassification {
  if (REDIRECT_EXACT.has(pathname) || SOURCES_REDIRECT.test(pathname)) {
    return { kind: "redirect" };
  }
  const exact = EXACT_PAGES.get(pathname);
  if (exact) return { kind: "page", page: exact };
  for (const entry of DYNAMIC_PAGES) {
    if (entry.pattern.test(pathname)) return { kind: "page", page: entry.page };
  }
  return { kind: "unknown" };
}

export function parseUsageHours(value: unknown): 24 | 168 {
  if (value === 24 || value === "24") return WINDOW_24H;
  if (value === 168 || value === "168") return WINDOW_7D;
  return WINDOW_7D;
}

export function parseCatalogNavigationEvent(input: {
  visitId?: unknown;
  eventType?: unknown;
  contextLevel?: unknown;
}): CatalogNavigationEventInput | null {
  const visitId = typeof input.visitId === "string" ? input.visitId.trim() : "";
  if (!UUID_RE.test(visitId)) return null;
  if (
    typeof input.eventType !== "string" ||
    !CATALOG_NAVIGATION_EVENT_TYPES.includes(input.eventType as CatalogNavigationEventType)
  ) {
    return null;
  }
  const eventType = input.eventType as CatalogNavigationEventType;
  const contextLevel = input.contextLevel === undefined || input.contextLevel === null
    ? null
    : typeof input.contextLevel === "string" &&
        CATALOG_NAVIGATION_CONTEXT_LEVELS.includes(input.contextLevel as CatalogNavigationContextLevel)
      ? input.contextLevel as CatalogNavigationContextLevel
      : undefined;
  if (contextLevel === undefined) return null;

  if (eventType === "tree_toggle") {
    if (contextLevel !== "connection") return null;
  } else if (eventType === "tree_select" || eventType === "row_open" || eventType === "enabled_scope_exit") {
    if (contextLevel === null) return null;
  } else if (contextLevel !== null) {
    return null;
  }

  return { visitId, eventType, contextLevel };
}

function ensureUiPageViews(db: Awaited<ReturnType<typeof getAuditDb>>): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ui_page_views (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      ts        TEXT    NOT NULL,
      admin_id  TEXT    NOT NULL,
      page_key  TEXT    NOT NULL,
      menu_id   TEXT,
      group_id  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ui_page_views_ts ON ui_page_views(ts);
    -- Covering index for the overview aggregates (P1-33 / F-5): window scans never touch the table rows.
    CREATE INDEX IF NOT EXISTS idx_ui_page_views_ts_cover ON ui_page_views(ts, page_key, menu_id, admin_id);
  `);
}

function ensureCatalogNavigationEvents(db: Awaited<ReturnType<typeof getAuditDb>>): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ui_catalog_navigation_events (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      ts             TEXT NOT NULL,
      visit_id       TEXT NOT NULL,
      event_type     TEXT NOT NULL,
      context_level  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ui_catalog_navigation_events_ts
      ON ui_catalog_navigation_events(ts);
    CREATE INDEX IF NOT EXISTS idx_ui_catalog_navigation_events_visit
      ON ui_catalog_navigation_events(visit_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ui_catalog_navigation_events_visit_start
      ON ui_catalog_navigation_events(visit_id)
      WHERE event_type = 'visit_start';
  `);
}

export async function recordCatalogNavigationEvent(
  input: CatalogNavigationEventInput & { now?: Date }
): Promise<{ recorded: boolean }> {
  const db = await getAuditDb();
  return dailySqlite(db, "navigation", () => {
    ensureCatalogNavigationEvents(db);
    const statement = input.eventType === "visit_start"
      ? `INSERT OR IGNORE INTO ui_catalog_navigation_events
           (ts, visit_id, event_type, context_level) VALUES (?, ?, ?, ?)`
      : `INSERT INTO ui_catalog_navigation_events
           (ts, visit_id, event_type, context_level) VALUES (?, ?, ?, ?)`;
    const result = db.prepare(statement).run(
      (input.now ?? new Date()).toISOString(),
      input.visitId,
      input.eventType,
      input.contextLevel
    );
    return { recorded: result.changes > 0 };
  });
}

function quantile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower] ?? 0;
  const lowerValue = sorted[lower] ?? 0;
  const upperValue = sorted[upper] ?? lowerValue;
  return Number((lowerValue + (upperValue - lowerValue) * (position - lower)).toFixed(2));
}

export async function queryCatalogNavigationOverview(hours: 24 | 168, now = new Date()) {
  const window = buildMetricWindow(hours, now);
  const db = await getAuditDb();
  ensureCatalogNavigationEvents(db);
  const rows = db.prepare(`
    SELECT id, visit_id, event_type, context_level
    FROM ui_catalog_navigation_events
    WHERE ts >= ? AND ts < ?
    ORDER BY ts ASC, id ASC
  `).all(window.startIso, window.endIso) as Array<{
    id: number;
    visit_id: string;
    event_type: CatalogNavigationEventType;
    context_level: CatalogNavigationContextLevel | null;
  }>;

  const startedVisits = new Set(
    rows.filter((row) => row.event_type === "visit_start").map((row) => row.visit_id)
  );
  const eventsByVisit = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!startedVisits.has(row.visit_id)) continue;
    const events = eventsByVisit.get(row.visit_id) ?? [];
    events.push(row);
    eventsByVisit.set(row.visit_id, events);
  }

  const actionCounts = Object.fromEntries(
    CATALOG_SEMANTIC_ACTIONS.map((eventType) => [eventType, 0])
  ) as Record<CatalogSemanticAction, number>;
  const treeSelectionsByLevel: Record<CatalogNavigationContextLevel, number> = {
    root: 0,
    connection: 0,
    schema: 0
  };
  const actionsBeforeOutcome: number[] = [];
  let rowOpenVisits = 0;
  let enabledScopeExitVisits = 0;

  for (const events of eventsByVisit.values()) {
    if (events.some((event) => event.event_type === "row_open")) rowOpenVisits += 1;
    if (events.some((event) => event.event_type === "enabled_scope_exit")) enabledScopeExitVisits += 1;

    for (const event of events) {
      if (CATALOG_SEMANTIC_ACTIONS.includes(event.event_type as CatalogSemanticAction)) {
        actionCounts[event.event_type as CatalogSemanticAction] += 1;
      }
      if (event.event_type === "tree_select" && event.context_level) {
        treeSelectionsByLevel[event.context_level] += 1;
      }
    }

    const outcomeIndex = events.findIndex((event) => CATALOG_OUTCOMES.has(event.event_type));
    if (outcomeIndex >= 0) {
      actionsBeforeOutcome.push(
        events
          .slice(0, outcomeIndex)
          .filter((event) => CATALOG_SEMANTIC_ACTIONS.includes(event.event_type as CatalogSemanticAction))
          .length
      );
    }
  }

  return {
    windowHours: hours,
    visits: eventsByVisit.size,
    rowOpenVisits,
    enabledScopeExitVisits,
    medianSemanticActionsBeforeOutcome: quantile(actionsBeforeOutcome, 0.5),
    p75SemanticActionsBeforeOutcome: quantile(actionsBeforeOutcome, 0.75),
    actionCounts,
    treeSelectionsByLevel
  };
}

export async function recordUiPageView(input: {
  pathname: string;
  adminId: string;
  now?: Date;
}): Promise<{ recorded: boolean }> {
  const classification = classifyUsagePathname(input.pathname);
  if (classification.kind === "redirect") return { recorded: false };
  const page = classification.kind === "page"
    ? classification.page
    : { pageKey: UI_PAGE_VIEW_UNKNOWN, menuId: null, groupId: null };
  const db = await getAuditDb();
  return dailySqlite(db, "page-view", () => {
    ensureUiPageViews(db);
    db.prepare(`
      INSERT INTO ui_page_views (ts, admin_id, page_key, menu_id, group_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      (input.now ?? new Date()).toISOString(),
      input.adminId,
      page.pageKey,
      page.menuId,
      page.groupId
    );
    return { recorded: true };
  });
}

function rankByVisits(
  definitions: Array<{ id: string; label: string }>,
  counts: Map<string, number>
): UiUsageRankRow[] {
  return definitions
    .map((item) => ({ id: item.id, label: item.label, visits: counts.get(item.id) ?? 0 }))
    .sort((a, b) => {
      if (b.visits !== a.visits) return b.visits - a.visits;
      return a.label.localeCompare(b.label, "zh");
    });
}

function groupVisitsByCurrentCatalog(pageCounts: Map<string, number>): Map<string, number> {
  const groupIdByPageKey = new Map<string, string>();
  for (const page of UI_USAGE_PAGES) {
    if (page.groupId && !groupIdByPageKey.has(page.pageKey)) {
      groupIdByPageKey.set(page.pageKey, page.groupId);
    }
  }
  const visits = new Map<string, number>();
  for (const [pageKey, count] of pageCounts) {
    const groupId = groupIdByPageKey.get(pageKey);
    if (!groupId) continue;
    visits.set(groupId, (visits.get(groupId) ?? 0) + count);
  }
  return visits;
}

export type UsagePageViewSeries = {
  bucket: "hour" | "day";
  since: string;
  until: string;
  points: Array<{ start: string; end: string; pageViews: number }>;
};

export type PageViewSeriesBucket = {
  bucket: number;
  pageViews: number;
};

type PageViewSeriesDb = {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
  };
};

function pageViewSeriesLayout(
  hours: 24 | 168,
  window: { startIso: string; endIso: string }
): {
  count: number;
  stepMs: number;
  startMs: number;
  points: Array<{ start: string; end: string; pageViews: number }>;
} {
  const count = hours === WINDOW_24H ? 24 : 7;
  const stepMs = hours === WINDOW_24H ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const startMs = Date.parse(window.startIso);
  const points = Array.from({ length: count }, (_, index) => {
    const start = startMs + index * stepMs;
    return {
      start: new Date(start).toISOString(),
      end: new Date(start + stepMs).toISOString(),
      pageViews: 0
    };
  });
  return { count, stepMs, startMs, points };
}

function pageViewSeriesResult(
  hours: 24 | 168,
  window: { startIso: string; endIso: string },
  layout: ReturnType<typeof pageViewSeriesLayout>
): UsagePageViewSeries {
  return {
    bucket: hours === WINDOW_24H ? "hour" : "day",
    since: layout.points[0]?.start ?? window.startIso,
    until: layout.points[layout.count - 1]?.end ?? window.endIso,
    points: layout.points
  };
}

/** Equal slices of the rolling metric window. A day here is 24 hours, not a calendar date. */
export function buildPageViewSeries(
  hours: 24 | 168,
  window: { startIso: string; endIso: string },
  timestamps: readonly string[]
): UsagePageViewSeries {
  const layout = pageViewSeriesLayout(hours, window);
  for (const ts of timestamps) {
    const at = Date.parse(ts);
    if (!Number.isFinite(at)) continue;
    const index = Math.floor((at - layout.startMs) / layout.stepMs);
    if (index >= 0 && index < layout.count) layout.points[index].pageViews += 1;
  }
  return pageViewSeriesResult(hours, window, layout);
}

export function buildPageViewSeriesFromBuckets(
  hours: 24 | 168,
  window: { startIso: string; endIso: string },
  buckets: readonly PageViewSeriesBucket[]
): UsagePageViewSeries {
  const layout = pageViewSeriesLayout(hours, window);
  for (const entry of buckets) {
    if (!Number.isInteger(entry.bucket) || entry.bucket < 0 || entry.bucket >= layout.count) continue;
    if (!Number.isFinite(entry.pageViews)) continue;
    layout.points[entry.bucket].pageViews += entry.pageViews;
  }
  return pageViewSeriesResult(hours, window, layout);
}

/**
 * Epoch milliseconds matching `Date.parse(ts)` for Lucy's canonical
 * `YYYY-MM-DDTHH:mm:ss.sssZ` timestamps (exact millisecond truncation) while
 * falling back to SQLite `strftime` for other ISO forms. Unparseable values
 * yield NULL and are skipped just like `Number.isFinite(at)`.
 */
const PAGE_VIEW_EPOCH_MS_SQL = `(CAST(strftime('%s', ts) AS INTEGER) * 1000 + CASE WHEN ts GLOB '????-??-??T??:??:??.???*Z' THEN CAST(substr(ts, 21, 3) AS INTEGER) ELSE CAST(substr(strftime('%f', ts), 4, 3) AS INTEGER) END)`;

/**
 * Aggregate page-view timestamps into rolling-window buckets in SQL so at most
 * 24 (24h) or 7 (168h) rows cross into JS. Bucket index matches `buildPageViewSeries`:
 * `Math.floor((Date.parse(ts) - startMs) / stepMs)`.
 */
export function queryPageViewSeriesBuckets(
  db: PageViewSeriesDb,
  hours: 24 | 168,
  window: { startIso: string; endIso: string }
): PageViewSeriesBucket[] {
  const layout = pageViewSeriesLayout(hours, window);
  if (!Number.isFinite(layout.startMs)) return [];
  const rows = db.prepare(`
    SELECT bucket, COUNT(*) AS page_views
    FROM (
      SELECT CASE
        WHEN epoch_ms IS NULL THEN NULL
        WHEN epoch_ms < CAST(? AS INTEGER) THEN -1
        ELSE (epoch_ms - CAST(? AS INTEGER)) / CAST(? AS INTEGER)
      END AS bucket
      FROM (
        SELECT ${PAGE_VIEW_EPOCH_MS_SQL} AS epoch_ms
        FROM ui_page_views
        WHERE ts >= ? AND ts < ?
      )
    )
    WHERE bucket IS NOT NULL AND bucket >= 0 AND bucket < ?
    GROUP BY bucket
    ORDER BY bucket
  `).all(
    layout.startMs,
    layout.startMs,
    layout.stepMs,
    window.startIso,
    window.endIso,
    layout.count
  ) as Array<{ bucket: number; page_views: number }>;
  return rows.map((row) => ({
    bucket: Number(row.bucket),
    pageViews: Number(row.page_views)
  }));
}

export async function queryUiUsageOverview(hours: 24 | 168, now = new Date()) {
  const window = buildMetricWindow(hours, now);
  const db = await getAuditDb();
  ensureUiPageViews(db);
  const totals = db.prepare(`
    SELECT
      COUNT(*) AS page_views,
      COUNT(DISTINCT admin_id) AS visitor_count,
      COUNT(DISTINCT menu_id) AS active_menu_count,
      SUM(CASE WHEN page_key = ? THEN 1 ELSE 0 END) AS unmapped_views
    FROM ui_page_views
    WHERE ts >= ? AND ts < ?
  `).get(UI_PAGE_VIEW_UNKNOWN, window.startIso, window.endIso) as {
    page_views: number;
    visitor_count: number;
    active_menu_count: number;
    unmapped_views: number | null;
  };
  const pageViewSeries = buildPageViewSeriesFromBuckets(
    hours,
    window,
    queryPageViewSeriesBuckets(db, hours, window)
  );

  const countRows = (column: "menu_id" | "page_key") => {
    const rows = db.prepare(`
      SELECT ${column} AS id, COUNT(*) AS visits
      FROM ui_page_views
      WHERE ts >= ? AND ts < ? AND ${column} IS NOT NULL AND page_key != ?
      GROUP BY ${column}
    `).all(window.startIso, window.endIso, UI_PAGE_VIEW_UNKNOWN) as Array<{ id: string; visits: number }>;
    return new Map(rows.map((row) => [row.id, row.visits]));
  };

  const pageCounts = countRows("page_key"); // one scan feeds both the group and the page rankings
  return {
    windowHours: hours,
    pageViews: totals.page_views ?? 0,
    visitorCount: totals.visitor_count ?? 0,
    activeMenuCount: totals.active_menu_count ?? 0,
    unmappedViews: totals.unmapped_views ?? 0,
    pageViewSeries,
    groups: rankByVisits(UI_USAGE_GROUPS, groupVisitsByCurrentCatalog(pageCounts)),
    menus: rankByVisits(UI_USAGE_MENUS, countRows("menu_id")),
    pages: rankByVisits(
      UI_USAGE_PAGES.map((page) => ({ id: page.pageKey, label: page.label })),
      pageCounts
    )
  };
}

export function registerUiUsageRoutes(app: FastifyInstance): void {
  app.post<{ Body: { pathname?: unknown } }>("/api/admin/ui-usage/page-view", async (request, reply) => {
    const pathname = normalizeUsagePathname(request.body?.pathname);
    if (!pathname) {
      return reply.status(400).send({
        ok: false,
        error: { code: "UI_USAGE_PATH_INVALID", message: "无法记录这次页面打开" }
      });
    }
    const result = await recordUiPageView({
      pathname,
      adminId: actorIdFromRequest(request)
    });
    return { ok: true, data: result };
  });

  app.get<{ Querystring: { hours?: string } }>("/api/admin/ui-usage/overview", async (request) => {
    const hours = parseUsageHours(request.query.hours);
    const data = await queryUiUsageOverview(hours);
    return { ok: true, data };
  });

  app.post<{
    Body: { visitId?: unknown; eventType?: unknown; contextLevel?: unknown };
  }>("/api/admin/ui-usage/catalog-navigation-event", async (request, reply) => {
    const input = parseCatalogNavigationEvent(request.body ?? {});
    if (!input) {
      return reply.status(400).send({
        ok: false,
        error: { code: "CATALOG_NAVIGATION_EVENT_INVALID", message: "无法记录这次语义资产导航" }
      });
    }
    const result = await recordCatalogNavigationEvent(input);
    return { ok: true, data: result };
  });

  app.get<{ Querystring: { hours?: string } }>("/api/admin/ui-usage/catalog-navigation", async (request) => {
    const hours = parseUsageHours(request.query.hours);
    const data = await queryCatalogNavigationOverview(hours);
    return { ok: true, data };
  });
}
