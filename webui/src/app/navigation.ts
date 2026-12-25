// Single source of truth for the WebUI sidebar IA. Help Center §1.5 (Handbook) and
// `webui/src/__tests__/navigation.test.ts` both import from this module so the
// Runtime Status + 6 domain groups structure cannot drift without breaking the test.
//
// Spec 143: pinned top-level「系统概览」was folded into the「运行状态」group
// together with「调用监控」(`/ops/calls`).
// Spec 156:「使用概况」(`/admin/usage`) moved into the same group.
//
// Extracted in M59 to satisfy Help Sidebar Entry Map spec v0.2 §4.1.
// M60 Sidebar Brand Navigation Polish: added stable `id` fields + `iconKey`
// so the AppFrame can render lucide-react icons without forcing this module
// to import React. Do not import React here; this module must remain a pure
// data + type module.
//
// M70 command palette result context: added optional `description` + `keywords`
// on every nav item so the command palette can render page-search-result
// context (breadcrumb / title / description / route hint) and rank matches by
// label vs keyword vs description vs group vs route.

export type NavItem = {
  /** Stable id used for collapsible group state, command palette keys and tests. */
  id: string;
  label: string;
  to: string;
  /**
   * 该导航入口对应的系统手册章节 id（`webui/server/help.ts` 的 `SECTION_ID_CONTRACT`）。
   *
   * 门禁 `lint:handbook-coverage` 的判据 D 要求每个入口都登记一个**已存在**的章节
   * id，且该章节正文（含其子节）必须提到本入口的 `to` 路径。登记 id 只是声明
   * 「这个入口在手册里由哪一节负责」，真正的覆盖度由门禁校验，不靠自觉。
   *
   * 多个入口可以指向同一节（一节覆盖多个入口是合理的）；但不允许留空。
   */
  handbookSection?: string;
  /** Lucide icon name. Resolved by AppFrame via a static icon registry. */
  iconKey: NavIconKey;
  active: (pathname: string) => boolean;
  /**
   * One-sentence, user-facing description of what the page does. Rendered
   * as the secondary line of a command palette result so users understand
   * what they'll see after clicking. Keep within ~48 CJK glyphs / 96 ASCII
   * chars so the result row stays a single line.
   */
  description?: string;
  /**
   * Short aliases that don't appear in `label` but a user might search for
   * (e.g. 指标, Role, Wiki). Never include empty strings.
   */
  keywords?: string[];
};

export type NavIconKey =
  | "overview"
  | "callMonitor"
  | "connections"
  | "whitelist"
  | "catalog"
  | "wiki"
  | "skills"
  | "metrics"
  | "publish"
  | "history"
  | "evalCases"
  | "evalRuns"
  | "monitor"
  | "fieldQuestions"
  | "securityEval"
  | "governanceOverview"
  | "opsSteps"
  | "agents"
  | "tokens"
  | "roles"
  | "rowPolicies"
  | "accessMap"
  | "audit"
  | "mcpPlayground"
  | "configAudit"
  | "admins"
  | "branding"
  | "versionInfo"
  | "help"
  | "memberPermissions";

/**
 * Spec 143: overview is no longer a pinned top-level entry. Kept as a named
 * export alias of the Runtime Status → 系统概览 item for transitional imports
 * (Help handbook copy, older tests). Prefer iterating `navGroups` for IA.
 */
export const topLevelEntry: NavItem = {
  id: "overview",
  label: "系统概览",
  to: "/overview",
  handbookSection: "runtime-status-checklist",
  iconKey: "overview",
  active: (path) => path === "/overview",
  description: "确认系统可用，处理当前待办。",
  keywords: ["控制台", "Dashboard", "健康", "巡检", "MCP", "KTX", "Agent"]
};

export const navGroups: Array<{
  /** Stable id used for collapsible group state and command palette keys. */
  id: string;
  title: string;
  items: NavItem[];
}> = [
  {
    id: "runtime-status",
    title: "运行状态",
    items: [
      topLevelEntry,
      {
        id: "ops-calls",
        label: "调用监控",
        to: "/ops/calls",
        handbookSection: "call-monitor",
        iconKey: "callMonitor",
        active: (path) => path === "/ops/calls" || path.startsWith("/ops/calls/"),
        description: "准实时查看 MCP 工具调用量、成败与请求时效。",
        keywords: ["MCP", "调用", "延迟", "P95", "失败", "拒绝"]
      },
      {
        id: "admin-governance",
        label: "使用概况",
        to: "/admin/usage",
        handbookSection: "admin-usage",
        iconKey: "governanceOverview",
        active: (path) => path === "/admin/usage" || path === "/admin/governance",
        description: "查看 Agent、Token、数据表的活跃率，以及 WebUI 页面访问情况。",
        keywords: ["Governance", "Dashboard", "使用概况", "活跃率", "界面使用"]
      },
      {
        id: "admin-ops-steps",
        label: "运维步骤",
        to: "/admin/ops-steps",
        handbookSection: "runtime-status-checklist",
        iconKey: "opsSteps",
        active: (path) => path === "/admin/ops-steps" || path.startsWith("/admin/ops-steps/"),
        description: "按操作号查看进行中、已结束的运维步骤及写入降级。",
        keywords: ["运维步骤", "操作号", "步骤名", "丢行", "Ops Step"]
      }
    ]
  },
  {
    id: "connections",
    title: "数据接入",
    items: [
      {
        id: "connections-overview",
        label: "连接概览",
        to: "/connections",
        handbookSection: "data-access-connections",
        iconKey: "connections",
        active: (path) => path === "/connections",
        description: "管理数据库连接、Schema 与 Schema Manifest，并查看连通性和本地目录同步状态。",
        keywords: ["Connection", "Schema", "Manifest"]
      },
      {
        id: "connections-enabled-tables",
        label: "启用表范围",
        to: "/connections/enabled-tables",
        handbookSection: "data-access-connections",
        iconKey: "whitelist",
        active: (path) => path === "/connections/enabled-tables" || path === "/connections/whitelist",
        description: "配置各连接进入语义层的表范围，并审阅保存前变更。",
        keywords: ["白名单", "Whitelist", "Schema", "Table"]
      }
      // v1.9.0: 连通测试（兼容）从主导航移除；连接卡内测试 Drawer（M25）成为主推入口。
      // /connections/test 路由继续保留为兼容页（见下方 <Route>）：它仍是可交互的完整页面，
      // 不是跳转页——保留外链与历史书签。
    ]
  },
  {
    id: "semantic-modeling",
    title: "业务上下文",
    items: [
      {
        id: "semantic-catalog",
        label: "语义资产",
        to: "/catalog",
        handbookSection: "semantic-layer",
        iconKey: "catalog",
        active: (path) =>
          path === "/" ||
          path === "/catalog" ||
          path.startsWith("/catalog/") ||
          path.startsWith("/sources/") ||
          path.startsWith("/joins/"),
        description: "管理表、字段、指标、分群与关联等结构化语义资产。",
        keywords: ["指标", "字段", "分群", "Catalog", "Metric"]
      },
      {
        id: "semantic-wiki",
        label: "业务 Wiki",
        to: "/wiki",
        handbookSection: "business-wiki",
        iconKey: "wiki",
        active: (path) => path === "/wiki",
        description: "管理业务口径、指标说明与分析指引等业务文档。",
        keywords: ["文档", "Markdown", "Wiki"]
      },
      {
        id: "semantic-skills",
        label: "业务 Skill",
        to: "/skills",
        handbookSection: "business-skill",
        iconKey: "skills",
        active: (path) => path === "/skills" || path.startsWith("/skills/"),
        description: "查看受治理的业务 Skill 资产及其发布状态与角色授权。",
        keywords: ["Skill", "SOP", "业务 Skill"]
      },
      {
        id: "semantic-metrics",
        label: "指标清单",
        to: "/metrics",
        handbookSection: "metric-catalog",
        iconKey: "metrics",
        active: (path) => path === "/metrics" || path.startsWith("/metrics/"),
        description: "管理业务指标定义、计算口径、数据绑定与认证状态。",
        keywords: ["指标", "Metric", "口径", "指标清单"]
      }
    ]
  },
  {
    id: "publish",
    title: "语义发布",
    items: [
      {
        id: "publish-workbench",
        label: "发布工作台",
        to: "/publish/workbench",
        handbookSection: "publish-workbench",
        iconKey: "publish",
        active: (path) => path.startsWith("/publish/workbench"),
        description: "审阅并校验语义与 Wiki 变更，同步索引后使其对 Agent 生效。",
        keywords: ["Workbench", "校验", "导出"]
      },
      {
        id: "publish-history",
        label: "发布记录",
        to: "/publish/history",
        handbookSection: "publish-history",
        iconKey: "history",
        active: (path) => path.startsWith("/publish/history"),
        description: "查看历次语义发布的变更范围、执行结果与操作记录。",
        keywords: ["历史", "归档", "交付"]
      }
    ]
  },
  {
    id: "evaluation",
    title: "质量评测",
    items: [
      {
        id: "eval-cases",
        label: "评测用例",
        to: "/eval/cases",
        handbookSection: "quality-evaluation",
        iconKey: "evalCases",
        active: (path) => path.startsWith("/eval/cases"),
        description: "管理数据问答与语义质量的评测用例及预期结果。",
        keywords: ["Case", "YAML"]
      },
      {
        id: "eval-runs",
        label: "运行历史",
        to: "/eval/runs",
        handbookSection: "quality-evaluation",
        iconKey: "evalRuns",
        active: (path) => path.startsWith("/eval/runs"),
        description: "查看评测运行记录、通过率、结果明细与失败诊断。",
        keywords: ["Run", "失败", "诊断"]
      },
      {
        id: "eval-monitor",
        label: "趋势监控",
        to: "/eval/monitor",
        handbookSection: "eval-monitor",
        iconKey: "monitor",
        active: (path) => path === "/eval/monitor",
        description: "监控评测通过率、失败集中度与质量漂移趋势。",
        keywords: ["Monitor", "趋势", "基线"]
      },
      {
        id: "eval-field-questions",
        label: "现场提问",
        to: "/eval/field-questions",
        handbookSection: "field-questions",
        iconKey: "fieldQuestions",
        active: (path) => path === "/eval/field-questions",
        description: "审定访问日志里反复出现的业务问法，补问法后收成评测用例。",
        keywords: ["现场", "提问"]
      },
      {
        id: "eval-security-candidates",
        label: "安全评测候选",
        to: "/eval/security-candidates",
        handbookSection: "security-candidates",
        iconKey: "securityEval",
        active: (path) => path === "/eval/security-candidates",
        description: "从访问拒绝日志中提取权限与数据隔离场景，审定后转为安全评测用例。",
        keywords: ["Security Eval", "权限", "候选"]
      }
    ]
  },
  {
    id: "governance",
    title: "访问治理",
    items: [
      {
        id: "admin-agents",
        label: "Agent",
        to: "/admin/agents",
        handbookSection: "access-governance",
        iconKey: "agents",
        active: (path) => path.startsWith("/admin/agents"),
        description: "管理 Agent 身份、角色、Token 及数据访问边界。",
        keywords: ["Agent", "Token", "访问"]
      },
      {
        id: "admin-tokens",
        label: "Token 凭据",
        to: "/admin/tokens",
        handbookSection: "agent-tokens",
        iconKey: "tokens",
        active: (path) => path === "/admin/tokens" || path.startsWith("/admin/tokens/"),
        description: "全局查看、签发与定向吊销 Agent 访问凭据。",
        keywords: ["Token", "凭据", "Secret", "Key", "API Key"]
      },
      {
        id: "admin-roles",
        label: "角色权限",
        to: "/admin/roles",
        handbookSection: "access-governance",
        iconKey: "roles",
        active: (path) => path.startsWith("/admin/roles"),
        description: "管理角色的数据库连接、数据表与 MCP 工具授权范围。",
        keywords: ["Role", "权限", "MCP 工具"]
      },
      {
        id: "admin-row-policies",
        label: "行权限视图",
        to: "/admin/row-policies",
        handbookSection: "admin-row-policy-view",
        iconKey: "rowPolicies",
        active: (path) => path === "/admin/row-policies" || path.startsWith("/admin/row-policy-templates"),
        description: "按表反查角色的行策略与 Agent 的最终行约束。",
        keywords: ["行策略", "行权限", "Row Policy", "模板"]
      },
      {
        id: "admin-access-map",
        label: "访问关系图",
        to: "/admin/access-map",
        handbookSection: "admin-access-map",
        iconKey: "accessMap",
        active: (path) => path === "/admin/access-map" || path.startsWith("/admin/access-map"),
        description: "查看授权路径与实际访问路径的对应关系。",
        keywords: ["访问关系", "授权路径", "Access Map", "Sankey"]
      },
      {
        id: "admin-audit",
        label: "访问日志",
        to: "/admin/audit",
        handbookSection: "access-governance",
        iconKey: "audit",
        active: (path) => path === "/admin/audit" || path.startsWith("/admin/audit/"),
        description: "按问询和工具调用追溯 Agent 访问行为、权限裁决与执行耗时。",
        keywords: ["ACL", "审计", "日志"]
      },
      {
        id: "admin-mcp-playground",
        label: "MCP 调试台",
        to: "/admin/mcp-playground",
        handbookSection: "mcp-playground",
        iconKey: "mcpPlayground",
        active: (path) => path === "/admin/mcp-playground" || path.startsWith("/admin/mcp-playground"),
        description: "检查 Agent 能不能连上，或者能不能查某张表。",
        keywords: ["MCP", "Playground", "ACL", "调试"]
      },
      {
        id: "admin-config-audit",
        label: "配置审计",
        to: "/admin/config-audit",
        handbookSection: "admin-config-audit",
        iconKey: "configAudit",
        active: (path) => path === "/admin/config-audit",
        description: "查看各类配置与内容资产的写入记录、变更内容和操作者。",
        keywords: ["配置变更", "影响", "治理"]
      }
    ]
  },
  {
    id: "system-settings",
    title: "系统设置",
    items: [
      {
        id: "admin-branding",
        label: "品牌外观",
        to: "/admin/branding",
        handbookSection: "admin-branding",
        iconKey: "branding",
        active: (path) => path === "/admin/branding" || path.startsWith("/admin/branding/"),
        description: "配置客户 Logo、产品名称与品牌副标题。",
        keywords: ["Logo", "品牌", "外观"]
      },
      {
        id: "admin-accounts",
        label: "登录账户",
        to: "/admin/accounts",
        handbookSection: "admin-accounts",
        iconKey: "admins",
        active: (path) => path === "/admin/accounts" || path.startsWith("/admin/accounts/"),
        description: "管理 WebUI 登录账户，并配置所有者或运维角色。",
        keywords: ["登录", "Owner", "运维", "管理员账户"]
      },
      {
        id: "admin-version",
        label: "版本信息",
        to: "/admin/version",
        handbookSection: "admin-version",
        iconKey: "versionInfo",
        active: (path) => path === "/admin/version" || path.startsWith("/admin/version/"),
        description: "查看产品版本、构建提交和随包 KTX 版本。",
        keywords: ["提交", "构建", "KTX"]
      }
    ]
  }
];

/**
 * REQ-0311 普通用户自助工作台侧栏。独立导出，不得并入 `navGroups`。
 * 管理员控制面仍是 7 组 / 28 项。
 */
export const memberNavItems: NavItem[] = [
  {
    id: "me-overview",
    label: "概览",
    to: "/me",
    handbookSection: "user-portal",
    iconKey: "overview",
    active: (path) => path === "/me",
    description: "查看绑定 Agent、凭证配额与近期调用摘要。",
    keywords: ["自助工作台", "User Portal", "普通用户"]
  },
  {
    id: "me-tokens",
    label: "我的凭证",
    to: "/me/tokens",
    handbookSection: "user-portal-tokens",
    iconKey: "tokens",
    active: (path) => path === "/me/tokens" || path.startsWith("/me/tokens/"),
    description: "签发、续期与吊销本人本批 MCP Token。",
    keywords: ["Token", "凭证", "MCP"]
  },
  {
    id: "me-permissions",
    label: "我的权限",
    to: "/me/permissions",
    handbookSection: "user-portal-permissions",
    iconKey: "memberPermissions",
    active: (path) => path === "/me/permissions" || path.startsWith("/me/permissions/"),
    description: "只读核验个人数据权限与工具权限。",
    keywords: ["权限", "数据权限", "工具权限"]
  },
  {
    id: "me-audit",
    label: "我的访问日志",
    to: "/me/audit",
    handbookSection: "user-portal-audit",
    iconKey: "audit",
    active: (path) => path === "/me/audit" || path.startsWith("/me/audit/"),
    description: "查询本人本批凭证产生的 MCP 调用记录。",
    keywords: ["访问日志", "审计", "调用"]
  },
  {
    id: "me-help",
    label: "帮助",
    to: "/help",
    handbookSection: "user-portal",
    iconKey: "help",
    active: (path) => path === "/help" || path.startsWith("/help/"),
    description: "打开内置系统手册与操作说明。",
    keywords: ["手册", "帮助", "Help"]
  }
];

export function isMemberPortalPath(pathname: string): boolean {
  return pathname === "/me" || pathname.startsWith("/me/");
}

/**
 * Find the canonical sidebar group id that owns a given pathname. Used by
 * `AppFrame` to auto-expand the group that contains the active route so
 * users never get stranded with an empty collapsed section. Returns
 * `undefined` when the pathname doesn't belong to any sidebar group (e.g.
 * `/help`, `/onboarding` redirect target, or unknown paths).
 */
export function findGroupIdForPathname(pathname: string): string | undefined {
  for (const group of navGroups) {
    for (const item of group.items) {
      if (item.active(pathname)) return group.id;
    }
  }
  return undefined;
}

/** Browser tab label. Overview first screen uses productTitle only. */
export function findPageLabelForPathname(pathname: string): string | null {
  if (pathname === "/overview" || pathname === "/") return null;
  for (const item of memberNavItems) {
    if (item.to !== "/help" && item.active(pathname)) return item.label;
  }
  for (const group of navGroups) {
    for (const item of group.items) {
      if (item.active(pathname)) {
        return item.to === "/overview" ? null : item.label;
      }
    }
  }
  if (pathname === "/help" || pathname.startsWith("/help/")) return "系统手册";
  if (pathname === "/onboarding" || pathname.startsWith("/onboarding/")) return "接入向导";
  return null;
}
