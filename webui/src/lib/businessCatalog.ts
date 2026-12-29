/** REQ-0361. The scope is an intent, never a materialized list of connections. */
export const BUSINESS_CATALOG = "all_business_catalog" as const;
export const BUSINESS_DECLARATION = "global_business_v1" as const;
export const BUSINESS_LABEL = "全启用表（含未来业务连接）";
export const BUSINESS_NOTICE = "当前和未来全部业务连接的可查询启用表都会自动授权，包括作为业务库接入的测试库、评估库及敏感库。排除平台用量、内部及未分类连接。";
export const BUSINESS_TOOLS = ["data_catalog_list", "data_schema_get", "data_query_run",
  "data_session_begin", "data_session_continue", "data_query_explain"] as const;
