import type { DetailFetchReceipt, DetailFetchRequest } from "./detail-fetch-session.js";

export const DETAIL_FETCH_TOOL = "lucy_fetch_detail";

const properties = {
  action: { type: "string", enum: ["start", "continue", "cancel"] },
  clientRequestId: { type: "string", minLength: 1, maxLength: 128 },
  resumeToken: { type: "string", pattern: "^[0-9a-f]{32}$" },
  connectionId: { type: "string", minLength: 1 },
  dimensions: {
    type: "array", minItems: 1, items: {
      type: "object", required: ["field"], additionalProperties: false,
      properties: { field: { type: "string", minLength: 1 } }
    }
  },
  filters: { type: "array", minItems: 1 }
};

export function detailFetchTool() {
  return {
    name: DETAIL_FETCH_TOOL,
    description: "取全指定 Hive 分区中获授权的明细。只在 complete=true 时确认已取完。",
    inputSchema: {
      type: "object",
      properties,
      required: ["action", "clientRequestId"],
      additionalProperties: false,
      oneOf: [
        { properties: { action: { const: "start" } }, required: ["connectionId", "dimensions", "filters"],
          not: { required: ["resumeToken"] } },
        { properties: { action: { const: "continue" } }, required: ["resumeToken"] },
        { properties: { action: { const: "cancel" } }, required: ["resumeToken"] }
      ]
    }
  };
}

function record(data: unknown): data is Record<string, unknown> {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}

export function parseDetailFetchRequest(data: unknown): DetailFetchRequest | null {
  if (!record(data) || Object.keys(data).some((key) => !Object.hasOwn(properties, key))) return null;
  const { action, clientRequestId, resumeToken, connectionId, dimensions, filters } = data;
  if (action !== "start" && action !== "continue" && action !== "cancel") return null;
  if (typeof clientRequestId !== "string" || !clientRequestId.trim() || clientRequestId.length > 128) return null;
  if (action === "start") {
    if (resumeToken !== undefined || connectionId === undefined || dimensions === undefined || filters === undefined) return null;
  } else if (typeof resumeToken !== "string" || !/^[0-9a-f]{32}$/.test(resumeToken)) {
    return null;
  }
  if (connectionId !== undefined && (typeof connectionId !== "string" || !connectionId.trim())) return null;
  if (dimensions !== undefined && (!Array.isArray(dimensions) || !dimensions.length || dimensions.some((entry) => {
    return !record(entry) || Object.keys(entry).length !== 1 || typeof entry.field !== "string" || !entry.field.trim();
  }))) return null;
  if (Array.isArray(dimensions)) {
    const fields = dimensions.map((entry) => (entry as { field: string }).field);
    if (new Set(fields).size !== fields.length) return null;
  }
  if (filters !== undefined && (!Array.isArray(filters) || !filters.length)) return null;
  return data as DetailFetchRequest;
}

export function detailFetchMcpResult(receipt: DetailFetchReceipt) {
  const message = receipt.complete ? `已取完，共 ${receipt.cumulativeRowCount} 行。`
    : receipt.incompleteReason === "unsupported" ? "此范围暂不支持取全明细。可用 lucy_query 预览。"
    : receipt.status === "incomplete" ? `本次取全已结束，尚未取完。已取得 ${receipt.cumulativeRowCount} 行。`
    : receipt.resumeToken ? `已取得 ${receipt.cumulativeRowCount} 行。请继续取数，续取凭据闲置 15 分钟后过期。`
    : `取数已推进至 ${receipt.cumulativeRowCount} 行。请使用最近一次回执继续取数。`;
  return {
    content: [{ type: "text", text: message }],
    structuredContent: receipt
  };
}
