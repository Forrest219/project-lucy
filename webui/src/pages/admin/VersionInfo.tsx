import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "../../components/PageHeader";
import { Button } from "../../components/ui";
import { ApiError, apiGet } from "../../lib/apiClient";
import { copyTextWithToast } from "../../lib/clipboard";
import {
  LUCY_NO_VERSION_NOTICE,
  LUCY_PREVIEW_LABEL,
  LUCY_STAGE_UNRECORDED_NOTICE,
  LUCY_UNTRUSTED_VERSION_NOTICE,
  LUCY_VERSION_CONFLICT_NOTICE,
  resolveVersionDisplay,
  type HealthVersionPayload
} from "../../lib/lucyVersion";
import {
  copiableCommit,
  formatBundledKtxVersion,
  formatVisibleBuildCommit
} from "../../lib/lucyRevision";

type VersionInfoState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; data: HealthVersionPayload };

export function VersionInfo() {
  const [state, setState] = useState<VersionInfoState>({ status: "loading" });
  const [copyFeedback, setCopyFeedback] = useState<"idle" | "copied" | "failed">("idle");
  const requestTokenRef = useRef(0);
  const copyTokenRef = useRef(0);

  const loadVersion = useCallback(() => {
    const token = requestTokenRef.current + 1;
    requestTokenRef.current = token;
    copyTokenRef.current += 1;
    setCopyFeedback("idle");
    setState({ status: "loading" });
    void apiGet<HealthVersionPayload>("/api/health").then(
      (data) => {
        // Late responses from an older load / unmounted page must not overwrite.
        if (requestTokenRef.current !== token) return;
        setState({ status: "success", data: data ?? {} });
      },
      (error: unknown) => {
        if (requestTokenRef.current !== token) return;
        setState({
          status: "error",
          message: error instanceof ApiError ? error.message : "加载版本信息失败"
        });
      }
    );
  }, []);

  useEffect(() => {
    loadVersion();
    return () => {
      requestTokenRef.current += 1;
    };
  }, [loadVersion]);

  const data = state.status === "success" ? state.data : undefined;
  const display = data ? resolveVersionDisplay(data) : null;
  const gitSha = typeof data?.gitSha === "string" ? data.gitSha : "unknown";
  const copyableSha = copiableCommit(gitSha);
  const visibleSha = formatVisibleBuildCommit(gitSha);
  const ktxVersion = formatBundledKtxVersion(
    typeof data?.bundledKtxVersion === "string" ? data.bundledKtxVersion : undefined
  );

  async function copySha() {
    if (!copyableSha) return;
    const copyToken = copyTokenRef.current + 1;
    copyTokenRef.current = copyToken;
    const identityToken = requestTokenRef.current;
    setCopyFeedback("idle");
    const ok = await copyTextWithToast(copyableSha, {
      successMessage: "已复制构建提交",
      failureMessage: "复制失败，请重试"
    });
    if (copyTokenRef.current !== copyToken || requestTokenRef.current !== identityToken) return;
    setCopyFeedback(ok ? "copied" : "failed");
  }

  return (
    <div className="pl-page-stack">
      <PageHeader title="版本信息" breadcrumbs={["系统设置"]} />

      {state.status === "loading" && (
        <p className="text-sm text-fg-muted" data-testid="version-info-loading">
          正在加载版本信息…
        </p>
      )}

      {state.status === "error" && (
        <div className="pl-card p-4 text-sm text-danger" role="alert" data-testid="version-info-error">
          <p>{state.message}</p>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={loadVersion}>
              重试
            </Button>
          </div>
        </div>
      )}

      {state.status === "success" && display && (
        <div className="max-w-xl space-y-4" data-testid="version-info">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-fg-muted">产品版本</span>
            <div className="flex flex-wrap items-baseline gap-1">
              <span
                className="notranslate text-2xl font-semibold tracking-tight text-fg-default"
                translate="no"
                data-testid="version-info-product"
              >
                {display.productText}
              </span>
              {display.preview && (
                <span className="notranslate text-sm font-medium text-fg-muted" translate="no">
                  {LUCY_PREVIEW_LABEL}
                </span>
              )}
            </div>
            {display.noVersion && (
              <span className="text-xs text-fg-muted" role="status">
                {LUCY_NO_VERSION_NOTICE}
              </span>
            )}
            {display.untrustedVersion && (
              <span className="text-xs text-danger" role="status">
                {LUCY_UNTRUSTED_VERSION_NOTICE}
              </span>
            )}
            {display.versionConflict && (
              <span className="text-xs text-danger" role="status">
                {LUCY_VERSION_CONFLICT_NOTICE}
              </span>
            )}
            {display.stageUnrecorded && (
              <span className="text-xs text-fg-muted" role="status">
                {LUCY_STAGE_UNRECORDED_NOTICE}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-fg-muted">构建提交</span>
            <span
              className="notranslate font-mono text-fg-default"
              translate="no"
              title={copyableSha ?? undefined}
              data-testid="version-info-sha"
            >
              {visibleSha}
            </span>
            {copyableSha && (
              <Button
                variant="ghost"
                size="sm"
                className="text-sm"
                data-testid="version-info-copy"
                onClick={() => void copySha()}
              >
                复制
              </Button>
            )}
            {copyFeedback !== "idle" && (
              <span
                className={copyFeedback === "failed" ? "text-xs text-danger" : "text-xs text-fg-muted"}
                role={copyFeedback === "failed" ? "alert" : "status"}
              >
                {copyFeedback === "copied" ? "已复制构建提交" : "复制失败，请重试"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-3 text-xs text-fg-muted" data-testid="version-info-ktx">
            <span>
              随包 <span className="notranslate" translate="no">KTX</span> 版本
            </span>
            <span className="notranslate font-mono" translate="no">
              {ktxVersion}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
