// Shared by the proxy transport and the planner. Do not import workers here.
export const AUTHORING_PREPARE_TOTAL_BUDGET_MS = 8_000;
export const AUTHORING_PREVIEW_TIMEOUT_MS = 3_000;

// ─── 工具 → 作者目标映射 ─────────────────────────────────────────────────────

export type DirectPreviewKind = "table_scope" | "semantic" | "manifest" | "wiki";

const TOOL_KIND: Record<string, DirectPreviewKind> = {
  lucy_ops_connection_tables: "table_scope",
  gov_connection_tables_apply: "table_scope",
  lucy_ops_source_import: "semantic",
  gov_source_semantic_apply: "semantic",
  gov_schema_manifest_apply: "manifest",
  gov_wiki_content_apply: "wiki"
};

export function directPreviewKindOf(toolName: string): DirectPreviewKind | undefined {
  return TOOL_KIND[toolName];
}

export function isDirectPreviewAuthoringTool(toolName: string): boolean {
  return directPreviewKindOf(toolName) !== undefined;
}

/**
 * 仅四个原写工具的**预览分支**运行作者；提交、状态查询、重放一律不运行。
 *
 * `ops-tools.ts` 在 dry_run 分支调用 `runOpsPreview`：
 * - `gov_schema_manifest_apply` 省略 `dry_run` 默认预演（`dry_run !== false`）；
 * - 其余写工具保持 `dry_run === true` 才预演。
 */
export function shouldRunDirectPreviewAuthoring(
  toolName: string,
  request: Record<string, unknown>
): boolean {
  const kind = directPreviewKindOf(toolName);
  if (!kind) return false;
  if (kind === "manifest") return request.dry_run !== false;
  return request.dry_run === true;
}
