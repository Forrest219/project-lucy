import { useQuery } from "@tanstack/react-query";
import type { ApiContract, ApiInput, ImportedOperation } from "../../server/modules/api-sources/contract";
import { apiGet, apiPost, apiPut, ApiError } from "./apiClient";
import { useAuthOptional } from "./auth";
import type { RoleApiGrant } from "./types";

export type { ApiInput, ApiContract, ImportedOperation };
export type ActiveSource = Pick<RoleApiGrant, "asset_id" | "contract_digest" | "grant_epoch"> & {
  revision: string;
  contract: ApiContract;
  scopes: string[];
};
export type ApiSource = {
  asset_id: string;
  version: number;
  draft: ApiContract;
  active: ActiveSource | null;
  previous: ApiContract | null;
  pending_operation_id?: string;
  can_disable?: boolean;
};
export type SourceIndex = { enabled: boolean; assets: ApiSource[]; targets: string[] };
export type SourceAction = "publish" | "disable" | "rollback" | "delete";
export type SourcePreview = {
  preview_id: string;
  expires_at: number;
  affected_roles: string[];
  affected_subjects: string[];
};
export type SourceReceipt = {
  operation_id: string;
  status: "pending" | "active" | "disabled" | "aborted" | "deleted";
  asset_id: string;
  revision?: string;
  preview_id?: string;
  action?: SourceAction;
};
export type SourceValidation = { ok: true; elapsed_ms: number; expires_at?: number };

const root = "/api/admin/api-sources";
const path = (asset: ApiSource) => `${root}/${encodeURIComponent(asset.asset_id)}`;
export const sourceApi = {
  importFile: (raw: string) => apiPost<{ operations: ImportedOperation[] }>(root + "/import", { raw }),
  save: (contract: ApiInput, asset?: ApiSource) => asset
    ? apiPut<ApiSource>(path(asset) + "/draft", { contract, version: asset.version })
    : apiPost<ApiSource>(root + "/drafts", { contract }),
  validate: (asset: ApiSource, mode: "offline" | "trial", action: "publish" | "rollback") =>
    apiPost<SourceValidation>(path(asset) + "/validate", { version: asset.version, mode, action }),
  preview: (asset: ApiSource, action: SourceAction) =>
    apiPost<SourcePreview>(path(asset) + "/preview", { version: asset.version, action }),
  // Reconstruct the same key after a reload from the actor-bound receipt.
  // Neither credentials nor preview data need to be kept in browser storage.
  commit: (asset: ApiSource, previewId: string) =>
    apiPost<SourceReceipt>(path(asset) + "/commit", { preview_id: previewId, idempotency_key: "api-source-" + previewId }),
  status: (id: string) => apiGet<SourceReceipt>(`${root}/operations/${encodeURIComponent(id)}`),
  read: (asset: ApiSource) => apiGet<ApiSource>(path(asset)),
};

export function useApiSources(ready: boolean) {
  const auth = useAuthOptional();
  const owner = Boolean(auth && !auth.loading && (auth.status?.mode === "open" || auth.status?.me?.role === "owner"));
  const query = useQuery({
    queryKey: ["admin", "api-sources", auth?.status?.me?.id ?? auth?.status?.mode],
    enabled: ready && owner,
    queryFn: ({ signal }) => apiGet<SourceIndex>(root, { signal }),
    retry: false,
    gcTime: 0,
  });
  // Never re-expose a retained snapshot to a changed or downgraded identity.
  const unavailable = query.error instanceof ApiError && [401, 403, 404].includes(query.error.httpStatus ?? 0);
  const visible = owner && !unavailable && query.data?.enabled === true;
  return { ...query, visible, owner, unavailable };
}

export function sourceFailure(error: unknown): string {
  if (!(error instanceof ApiError)) return "连接中断。请检查网络，再刷新核对当前状态。";
  if (error.code === "CONNECTION_CONFLICT") return "连接 ID 已由数据库使用，请改用其他标识。";
  if (error.code === "source_timeout") return "上游请求超时，请稍后重试。";
  if (error.code === "source_busy") return "上游请求繁忙，请稍后重试。";
  if (error.code === "source_unavailable") return "批准目标不可用，请检查部署绑定后重试。";
  if (error.code === "incomplete_result") return "响应不完整。请核对快照、分页与完整性声明。";
  if (error.code === "source_contract_changed") return "响应与声明不符。请核对字段映射、粒度键和范围。";
  if (error.code === "source_error") return "上游请求失败。请检查只读操作及成功状态映射。";
  if (error.code === "invalid_import") return "文件不符合要求。请检查 OpenAPI 版本、外部引用、重复键和凭据内容。";
  if (error.httpStatus === 409) return "配置或试查证明已变化。请刷新当前版本，重新核验并预览。";
  if (error.httpStatus === 403 || error.httpStatus === 401) return "当前身份无权操作。请使用所有者账户重新登录。";
  if (error.httpStatus === 404) return "操作已不可用。请关闭后刷新列表。";
  if (error.httpStatus === 413) return "文件过大。请拆分到 1 MiB 以内再导入。";
  if (error.httpStatus === 429 || error.httpStatus === 503) return "服务繁忙。请稍后重试，已提交的操作请按操作号核对。";
  // Do not echo arbitrary response messages, upstream diagnostics or input values.
  const pointer = typeof error.detail === "object" && error.detail && "pointer" in error.detail
    ? String(error.detail.pointer) : "";
  return "请检查只读依据、批准目标、隔离证明和字段映射。" +
    (/^(\/[a-zA-Z0-9_-]{1,64}){1,12}$/.test(pointer) ? ` 请更正 ${pointer}。` : "");
}

export function matchesBinding(grant: RoleApiGrant, active: ActiveSource) {
  return grant.asset_id === active.asset_id && grant.contract_digest === active.contract_digest
    && grant.grant_epoch === active.grant_epoch;
}

export function newGrant(asset: ActiveSource, mode: RoleApiGrant["mode"]): RoleApiGrant {
  const semantic = asset.contract.semantic;
  const dates = semantic?.dimensions ?? [];
  return {
    asset_id: asset.asset_id,
    contract_digest: asset.contract_digest,
    grant_epoch: asset.grant_epoch,
    mode,
    scopes: [],
    fields: mode === "B" ? [...dates] : [],
    filter_fields: [...dates],
    sort_fields: [],
    parameter_domains: Object.fromEntries(asset.contract.parameters.filter((p) => p.source === "user").map((p) => [p.name, {}])),
  };
}

export function semanticGrantIssue(contract: ApiContract): string | undefined {
  const sem = contract.semantic;
  if (!sem) return "此操作未声明语义查询，仅支持固定操作。";
  const extra = contract.parameters.find((p) => p.source === "user" && p.required && p.name !== sem.from && p.name !== sem.to);
  if (extra) return `语义问数无法传入必填参数 ${extra.name}，请添加固定操作授权。`;
}

export function grantIssue(grant: RoleApiGrant, asset?: ActiveSource): string | undefined {
  if (!asset || !matchesBinding(grant, asset)) return "操作已停用或版本已变化，请移除旧授权后重新选择。";
  if (!grant.scopes.length) return "至少选择一个业务范围。";
  if (grant.scopes.some((s) => !asset.scopes.includes(s) || s === asset.contract.trial.scope)) return "范围已不可用，请缩小范围或刷新。";
  if (!grant.fields.length) return "至少选择一个允许返回的字段。";
  const semantic = asset.contract.semantic;
  if (grant.mode === "B") {
    const problem = semanticGrantIssue(asset.contract);
    if (problem) return problem;
    if (!semantic?.measures.some((m) => grant.fields.includes(m))) return "语义问数需要业务日和至少一个度量。";
  }
  for (const param of asset.contract.parameters.filter((p) => p.source === "user")) {
    const domain = grant.parameter_domains[param.name];
    if (!domain) return `请核对 ${param.name} 的请求约束。`;
    if (grant.mode === "B" && param.name !== semantic?.from && param.name !== semantic?.to && Object.keys(domain).length) {
      return `语义问数无法使用 ${param.name} 的请求约束。请移除这项授权，按需重新添加。`;
    }
    const lower = param.min ?? -Infinity;
    const upper = param.max ?? Infinity;
    if ((domain.min !== undefined && (!Number.isSafeInteger(domain.min) || domain.min < lower || domain.min > upper))
      || (domain.max !== undefined && (!Number.isSafeInteger(domain.max) || domain.max > upper || domain.max < lower))) {
      return `请将 ${param.name} 的上下界缩小到操作声明的范围。`;
    }
    if (domain.values?.some((v) => v === "" || (param.enum && !param.enum.includes(v)) ||
      (param.type === "integer" && (typeof v !== "number" || !Number.isSafeInteger(v)
        || v < (domain.min ?? lower) || v > (domain.max ?? upper))))) {
      return `请检查 ${param.name} 的允许值，或移除尚未填写的条目。`;
    }
    if (domain.max_days !== undefined && (!Number.isInteger(domain.max_days) || domain.max_days < 1 || domain.max_days > (semantic?.max_days ?? 31))) {
      return `日期区间应为 1 至 ${semantic?.max_days ?? 31} 天。`;
    }
    if (domain.min !== undefined && domain.max !== undefined && domain.min > domain.max) return "最小值不能大于最大值。";
  }
}
