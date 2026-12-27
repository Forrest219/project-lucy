// REQ-0199 · tool identity and declaration shared by the registry, ACL and descriptors.
// This module has no server dependencies. Listing a tool never opens a data connection.
const scope = {
  connectionId: { type: "string" },
  schema: { type: "string" },
  sourceName: { type: "string", description: "物理表名，不含 schema 前缀" }
};
const table = { type: "object", required: Object.keys(scope), additionalProperties: false };
const columns = { type: "array", items: { type: "string" }, uniqueItems: true };
const edit = {
  ...table,
  required: [...table.required, "mode"],
  properties: {
    ...scope,
    mode: { type: "string", enum: ["patch", "replace"] },
    exclude: columns,
    include: columns,
    excludedColumns: columns,
    expectedRevision: { type: "string" }
  }
};
export const PRUNING_TOOLS = [
  {
    name: "gov_field_exposure_get", capability: "gov.field_exposure.get", write: false,
    title: "读取字段暴露草稿",
    description: "查看物理库存、已激活及草稿排除集、差异和引用。已画像的表另含当前净表统计。",
    inputSchema: { ...table, properties: scope }
  },
  {
    name: "gov_field_exposure_set", capability: "gov.field_exposure.set", write: true,
    title: "保存字段暴露草稿",
    description: "在 targets 中指定一张或多张表。patch 使用 exclude / include，replace 使用 excludedColumns。dryRun 仅预检。保存后仍须在发布工作台激活。业务暴露裁剪 ≠ 列级安全。",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["targets"],
      properties: {
        targets: { type: "array", minItems: 1, items: edit },
        dryRun: { type: "boolean" },
        idempotencyKey: { type: "string" }
      }
    }
  },
  {
    name: "gov_table_preview", capability: "gov.table.preview", write: false,
    title: "预览物理表样本",
    description: "只读查看授权连接的受限原始样本及行数估算。默认 20 行，最多 100 行。请留意截断标志。",
    inputSchema: { ...table, properties: { ...scope, limit: { type: "integer", minimum: 1, maximum: 100 } } }
  },
  {
    name: "gov_table_profile", capability: "gov.table.profile", write: false,
    title: "探查字段分布",
    description: "查看授权连接的有界抽样画像与裁剪建议。默认 1000 行，最多 5000 行。refresh 可刷新缓存，建议不会自动写入。",
    inputSchema: {
      ...table, properties: {
        ...scope, sampleRows: { type: "integer", minimum: 1, maximum: 5000 },
        refresh: { type: "boolean" }
      }
    }
  }
] as const;

export type PruningTool = (typeof PRUNING_TOOLS)[number]["name"];
export function isPruningTool(name?: string): name is PruningTool {
  return PRUNING_TOOLS.some((tool) => tool.name === name);
}
