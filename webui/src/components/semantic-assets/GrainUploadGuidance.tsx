/**
 * REQ-0271 · GR upload-zone guidance for PublishWorkbench.
 *
 * Spec: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md
 * - First visit: explain single-table merge vs full definition scope.
 * - Merge-style OVERLAY_MISSING_TABLE: surface maintenance-package path.
 * - Query-bind honesty: never claim “无风险” when QUERY_BIND_REF_UNKNOWN is present.
 */

import { Link } from "react-router-dom";
import type { SemanticAssetError, SemanticAssetValidateResponse, SemanticAssetWarning } from "../../lib/types";

export const MAINTENANCE_PACKAGE_CATALOG_HINT =
  "单表声明请走语义维护包：在表目录勾选目标表 → 批量下载 → 只改目标覆盖文件的 grain → 回传。完整 Schema Manifest／多表 overlay 才使用本区普通上传。";

export type QueryBindHonestyState = "has_bind_risk" | "clean" | "invalid" | "idle";

export function resolveQueryBindHonesty(
  validation: SemanticAssetValidateResponse | null | undefined
): QueryBindHonestyState {
  if (!validation) return "idle";
  if (!validation.valid) return "invalid";
  const warningCodes = validation.warnings.map((row) => row.code);
  const riskCodes = (validation.queryBindRisks ?? []).map((row) => row.code);
  const codes = new Set([...warningCodes, ...riskCodes]);
  if (codes.has("QUERY_BIND_REF_UNKNOWN")) return "has_bind_risk";
  for (const code of codes) {
    if (String(code).startsWith("QUERY_BIND_")) return "has_bind_risk";
  }
  return "clean";
}

export function queryBindHonestyLabel(state: QueryBindHonestyState): string | null {
  if (state === "has_bind_risk") return "存在绑定风险，请展开核对；不得视为无风险。";
  if (state === "clean") return null;
  return null;
}

export function findOverlayMissingTableErrors(
  errors: readonly SemanticAssetError[] | undefined
): SemanticAssetError[] {
  if (!errors?.length) return [];
  return errors.filter((error) => error.code === "OVERLAY_MISSING_TABLE");
}

export function hasMaintenancePackagePathHint(message: string): boolean {
  return (
    message.includes("semantic-maintenance-package/v1") ||
    message.includes("语义维护包")
  );
}

export type GrainUploadGuidanceProps = {
  /** When true, show the first-visit / empty-state scope note. */
  showScopeNote?: boolean;
  validation?: SemanticAssetValidateResponse | null;
  /** Optional compact mode for embedding inside the pending column. */
  compact?: boolean;
};

function RetainedFileList({
  files
}: {
  files: NonNullable<SemanticAssetValidateResponse["files"]>;
}) {
  if (files.length === 0) return null;
  return (
    <ul
      className="list-none p-0 m-0 mt-2 grid gap-1"
      data-testid="grain-upload-retained-files"
    >
      {files.map((file) => (
        <li
          key={file.targetPath || file.originalFilename}
          className="notranslate"
          translate="no"
        >
          <code className="font-mono">{file.originalFilename}</code>
        </li>
      ))}
    </ul>
  );
}

export function GrainUploadGuidance(props: GrainUploadGuidanceProps) {
  const { showScopeNote = true, validation = null, compact = false } = props;
  const missingTableErrors = findOverlayMissingTableErrors(validation?.errors);
  const otherErrors =
    validation?.errors?.filter((error) => error.code !== "OVERLAY_MISSING_TABLE") ?? [];
  const honesty = resolveQueryBindHonesty(validation);
  const honestyLabel = queryBindHonestyLabel(honesty);
  const retainedFiles = validation?.files ?? [];

  return (
    <section
      className={compact ? "grid gap-2 text-xs" : "grid gap-2 rounded-md border border-border-default bg-bg-subtle p-3 text-sm"}
      data-testid="grain-upload-guidance"
      aria-label="粒度声明上传指引"
    >
      {showScopeNote ? (
        <p className="text-xs text-fg-muted" data-testid="grain-upload-scope-note">
          {MAINTENANCE_PACKAGE_CATALOG_HINT}{" "}
          <Link
            to="/catalog"
            className="pl-link text-xs"
            data-testid="grain-upload-catalog-link"
          >
            打开表目录
          </Link>
        </p>
      ) : null}

      {missingTableErrors.length > 0 ? (
        <div
          className="rounded-md border border-warning bg-warning-soft p-2 text-xs"
          data-testid="grain-upload-missing-table-hint"
          role="status"
        >
          <p className="font-medium text-warning-strong mb-1">合并型文件缺表</p>
          <ul className="list-none p-0 m-0 grid gap-1">
            {missingTableErrors.map((error, index) => (
              <li
                key={`${error.filePath ?? "file"}-${index}`}
                className="notranslate"
                translate="no"
                data-testid="grain-upload-missing-table-item"
              >
                {error.filePath ? (
                  <code className="font-mono mr-1">{error.filePath}</code>
                ) : null}
                {error.message}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-fg-muted">
            请改用语义维护包路径，不要自动补写表名。
          </p>
        </div>
      ) : null}

      {otherErrors.length > 0 ? (
        <div
          className="rounded-md border border-danger bg-danger-soft p-2 text-xs"
          data-testid="grain-upload-validation-retain"
          role="status"
        >
          <p className="font-medium text-danger-strong mb-1">校验未通过</p>
          <ul className="list-none p-0 m-0 grid gap-1">
            {otherErrors.map((error, index) => (
              <li
                key={`${error.code}-${error.filePath ?? "file"}-${index}`}
                className="notranslate"
                translate="no"
                data-testid="grain-upload-validation-error-item"
              >
                <code className="font-mono mr-1">{error.code}</code>
                {error.filePath ? (
                  <code className="font-mono mr-1">{error.filePath}</code>
                ) : null}
                {error.message}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-fg-muted">
            请按上方具体原因修改后重新校验；这不是「缺表」提示。
          </p>
        </div>
      ) : null}

      {missingTableErrors.length > 0 || otherErrors.length > 0 ? (
        <div className="text-xs text-fg-muted" data-testid="grain-upload-retain-note">
          <p className="mb-1">原文件仍保留在上传区，可修改后再次校验。</p>
          <RetainedFileList files={retainedFiles} />
        </div>
      ) : null}

      {honestyLabel ? (
        <p
          className="text-xs text-warning-strong"
          data-testid="grain-upload-bind-risk-honesty"
          data-honesty={honesty}
        >
          {honestyLabel}
        </p>
      ) : null}

      {honesty === "has_bind_risk" ? (
        <BindRiskWarningList
          warnings={validation?.warnings ?? []}
          queryBindRisks={validation?.queryBindRisks ?? []}
        />
      ) : null}
    </section>
  );
}

function BindRiskWarningList({
  warnings,
  queryBindRisks
}: {
  warnings: SemanticAssetWarning[];
  queryBindRisks: Array<{ code: string; message: string }>;
}) {
  const fromWarnings = warnings.filter((row) => String(row.code).startsWith("QUERY_BIND_"));
  const seen = new Set(fromWarnings.map((row) => `${row.code}:${row.message}`));
  const extras = queryBindRisks.filter((row) => {
    if (!String(row.code).startsWith("QUERY_BIND_")) return false;
    const key = `${row.code}:${row.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const rows = [...fromWarnings, ...extras];
  if (rows.length === 0) return null;
  return (
    <ul
      className="list-none p-0 m-0 grid gap-1 text-xs"
      data-testid="grain-upload-bind-risk-list"
    >
      {rows.map((row, index) => (
        <li key={`${row.code}-${index}`} className="notranslate" translate="no">
          <code className="font-mono">{row.code}</code>
          <span className="ml-1">{row.message}</span>
        </li>
      ))}
    </ul>
  );
}
