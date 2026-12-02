import type {
  QueryBindRisk,
  SemanticAssetValidateResponse,
  SemanticAssetWarning,
  SemanticAssetWarningCode
} from "../../lib/types";

export const QUERY_BIND_WARNING_CODES: ReadonlyArray<SemanticAssetWarningCode> = [
  "QUERY_BIND_REF_UNKNOWN",
  "QUERY_BIND_MANIFEST_EXPR",
  "QUERY_BIND_DIALECT_HINT",
  "QUERY_BIND_IMPORT_DROPPED",
  "QUERY_BIND_TABLE_MISSING",
  "QUERY_BIND_COLUMN_MISSING"
];

export function queryBindWarningsFromValidation(
  validation: SemanticAssetValidateResponse | null | undefined
): SemanticAssetWarning[] {
  if (!validation) return [];
  return validation.warnings.filter((warning) =>
    QUERY_BIND_WARNING_CODES.includes(warning.code)
  );
}

export function mergeQueryBindRisks(
  validation: SemanticAssetValidateResponse | null | undefined,
  extra?: QueryBindRisk[] | null
): QueryBindRisk[] {
  const fromValidation = validation?.queryBindRisks ?? [];
  if (!extra?.length) return fromValidation;
  if (fromValidation.length === 0) return extra;
  const seen = new Set(fromValidation.map((risk) => `${risk.code}|${risk.message}|${risk.sourceName}`));
  const merged = [...fromValidation];
  for (const risk of extra) {
    const key = `${risk.code}|${risk.message}|${risk.sourceName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(risk);
  }
  return merged;
}

export function validationHasQueryBindExposure(
  validation: SemanticAssetValidateResponse | null | undefined,
  extraRisks?: QueryBindRisk[] | null
): boolean {
  if ((extraRisks?.length ?? 0) > 0) return true;
  if (!validation) return false;
  if ((validation.queryBindRisks?.length ?? 0) > 0) return true;
  return queryBindWarningsFromValidation(validation).length > 0;
}

export function validationRequiresManifestShadowAck(
  validation: SemanticAssetValidateResponse | null | undefined
): boolean {
  if (!validation) return false;
  return validation.warnings.some((warning) => warning.code === "MANIFEST_SHADOW");
}

export type PublishGatePayload = {
  pendingConfirmations?: string[];
  nextSteps?: string[];
  queryBindRisks?: QueryBindRisk[];
  errors?: Array<{ code?: string; message: string }>;
};

export function parsePublishGatePayload(data: unknown): PublishGatePayload {
  if (!data || typeof data !== "object") return {};
  const record = data as Record<string, unknown>;
  return {
    pendingConfirmations: Array.isArray(record.pendingConfirmations)
      ? (record.pendingConfirmations as string[])
      : undefined,
    nextSteps: Array.isArray(record.nextSteps) ? (record.nextSteps as string[]) : undefined,
    queryBindRisks: Array.isArray(record.queryBindRisks)
      ? (record.queryBindRisks as QueryBindRisk[])
      : undefined,
    errors: Array.isArray(record.errors)
      ? (record.errors as Array<{ code?: string; message: string }>)
      : undefined
  };
}