import { BUSINESS_CATALOG, BUSINESS_TOOLS } from "../../src/lib/businessCatalog.js";
import { isBuiltinRoleId, isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import { canonicalizeToolName, TOOL_REGISTRY_VERSION } from "../mcp/tool-registry.js";
import type { ConnectionInfo } from "../model.js";

const businessDrivers = new Set(["mysql", "postgres", "postgresql", "sqlserver", "mssql",
  "oracle", "sqlite", "athena", "clickhouse", "duckdb", "doris", "starrocks"]);

// Keep classification on the very same snapshot as enabled_tables. A plain map
// (e.g. an old projection) is insufficient evidence to grant a global role.
export class EnabledCatalog extends Map<string, Set<string>> {
  publication = "";
  published: ReadonlySet<string> = new Set();
  readonly business = new Set<string>();
  register(id: string, connection: ConnectionInfo, tables: Set<string>) {
    if (this.has(id)) {
      this.business.delete(id);
    } else if (!isTelemetryConnectionId(id) && !connection.excludedFromBusinessCatalog &&
        (connection.origin === "hive" || businessDrivers.has(connection.driver?.trim().toLowerCase() ?? ""))) {
      this.business.add(id);
    }
    this.set(id, tables);
  }
}

export function businessIds(enabled: Map<string, Set<string>>): string[] {
  return enabled instanceof EnabledCatalog ? [...enabled.business] : [];
}

type Role = {
  permission_model_version?: unknown;
  allow?: {
    source_scope?: unknown;
    tools?: unknown;
    ops?: unknown;
    connections?: unknown;
    tableSelectors?: unknown;
    tables?: unknown;
  };
};

export function isGlobal(role?: Role) {
  return role?.allow?.source_scope === BUSINESS_CATALOG;
}

// Restrict aliases to exact equivalents. Registry aliases with a narrower
// action/view (e.g. freshness-only) cannot stand in for a primary capability.
const aliases = new Set<string>([...BUSINESS_TOOLS, "lucy_catalog", "lucy_read_source", "lucy_query",
  "lucy_begin_question", "lucy_continue_question", "lucy_explain_query"]);
export function globalRoleError(role: Role, roleId?: string): string | undefined {
  if (!isGlobal(role)) return;
  const allow = role.allow!;
  if (isBuiltinRoleId(roleId) || role.permission_model_version !== 2 ||
      Object.entries(allow).some(([key, value]) => value !== undefined && !["source_scope", "tools"].includes(key))) {
    return "全启用表仅用于独立的第二版自定义授权角色，不能同时指定连接、表、行策略或控制面授权";
  }
  const tools = allow.tools;
  if (TOOL_REGISTRY_VERSION !== "mcp-tool-registry-v1" || !Array.isArray(tools) ||
      !tools.every(t => typeof t === "string" && aliases.has(t))) return "全启用表仅支持已注册的只读问数工具";
  const capabilities = new Set(tools.map(canonicalizeToolName));
  if (!BUSINESS_TOOLS.slice(0, 5).every(t => capabilities.has(t))) return "全启用表需要目录、定义、查询、开题和续查工具";
}

export function globalBindingError(
  roles: Record<string, Role> | undefined, ids: readonly string[], user: { delegated_from?: unknown; allow?: unknown }
): string | undefined {
  if (!ids.some(id => isGlobal(roles?.[id]))) return;
  const unsafe = ids.some(id => {
    const allow = roles?.[id]?.allow;
    if (!allow || isGlobal(roles?.[id])) return !allow;
    return Boolean((Array.isArray(allow.ops) && allow.ops.length) || allow.tables ||
      (Array.isArray(allow.connections) && allow.connections.some(c => c === "*" || isTelemetryConnectionId(c))) ||
      (Array.isArray(allow.tableSelectors) && allow.tableSelectors.some(s =>
        s?.row_access === "scoped" || s?.row_policy || isTelemetryConnectionId(s?.connection))));
  });
  if (user.delegated_from || user.allow || unsafe) return "全启用表不能与委托、直接授权、平台用量、行策略或控制面权限混用，请使用独立问数 Agent";
}
