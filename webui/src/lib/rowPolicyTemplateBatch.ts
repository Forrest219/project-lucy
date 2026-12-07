import type { RowPolicyTemplateListResponse } from "../components/admin/RowPolicyTemplatePanel";
import { apiPost } from "./apiClient";
import { permissionTableKey, type TableGrant } from "./rolePermissionDraft";

export const ROW_POLICY_TEMPLATES_BATCH_SIZE = 600;

export type RowPolicyTemplateBatchItemStatus = "ok" | "no_template" | "not_bindable" | "error";

export type RowPolicyTemplateBatchItem = {
  status: RowPolicyTemplateBatchItemStatus;
  summary?: RowPolicyTemplateListResponse;
  error?: { code: string; message: string };
};

export type RowPolicyTemplateBatchResponse = {
  items: Record<string, RowPolicyTemplateBatchItem>;
  missingCount: number;
};

export function tableIdentityFromGrant(table: TableGrant): {
  connectionId: string;
  schema: string;
  sourceName: string;
} {
  return {
    connectionId: table.connection.trim(),
    schema: table.schema.trim(),
    sourceName: table.name.trim(),
  };
}

export function isCompleteTableIdentity(identity: {
  connectionId: string;
  schema: string;
  sourceName: string;
}): boolean {
  return Boolean(identity.connectionId && identity.schema && identity.sourceName);
}

export function chunkTableGrants(tables: TableGrant[], size = ROW_POLICY_TEMPLATES_BATCH_SIZE): TableGrant[][] {
  const chunks: TableGrant[][] = [];
  for (let index = 0; index < tables.length; index += size) {
    chunks.push(tables.slice(index, index + size));
  }
  return chunks;
}

export async function fetchRowPolicyTemplateBatch(
  tables: TableGrant[],
  onlyWithTemplates?: boolean,
  signal?: AbortSignal
): Promise<RowPolicyTemplateBatchResponse> {
  const payload = {
    tables: tables.map((table) => tableIdentityFromGrant(table)),
    ...(onlyWithTemplates ? { onlyWithTemplates: true } : {}),
  };
  return apiPost<RowPolicyTemplateBatchResponse>("/api/admin/row-policy/templates/batch", payload, { signal });
}

export function mergeBatchResponses(
  responses: RowPolicyTemplateBatchResponse[]
): RowPolicyTemplateBatchResponse {
  const items: Record<string, RowPolicyTemplateBatchItem> = {};
  let missingCount = 0;
  for (const response of responses) {
    Object.assign(items, response.items);
    missingCount += response.missingCount;
  }
  return { items, missingCount };
}

export function batchItemForTable(
  items: Record<string, RowPolicyTemplateBatchItem>,
  table: TableGrant
): RowPolicyTemplateBatchItem | undefined {
  const identity = tableIdentityFromGrant(table);
  if (!isCompleteTableIdentity(identity)) return undefined;
  return items[permissionTableKey(table)];
}