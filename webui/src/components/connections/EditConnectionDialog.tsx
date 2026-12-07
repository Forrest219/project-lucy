import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, apiPost } from "../../lib/apiClient";
import { isEnforcedReadOnlyDriver, isFileBasedDriver } from "../../lib/connectionId";
import { queryKeys } from "../../lib/queryKeys";
import type { ConnectionInfo } from "../../lib/types";
import { DiffViewer } from "../DiffViewer";

type Step = "input" | "preview" | "submitting" | "success";

export type EditConnectionDialogProps = {
  open: boolean;
  connection: ConnectionInfo;
  onClose: () => void;
};

type EndpointPreview = {
  diff: string;
  proposedYaml: string;
  current: { host: string; port: number; username: string };
  passwordAction: "keep" | "replace";
};

type SqlitePathPreview = {
  diff: string;
  proposedYaml: string;
};

function SqlitePreviewBody({ preview }: { preview: EndpointPreview }) {
  return <DiffViewer diff={preview.diff || "(无变更)"} />;
}

type EndpointResult = {
  written: true;
  current?: { host: string; port: number; username: string };
  test?: { status: "ok" | "error"; message?: string; durationMs?: number };
  presence: {
    status: "ok" | "missing" | "not_completed";
    missingEnabledTables?: string[];
    reason?: string;
  };
  executionRuntimePending?: boolean;
  executionRuntimeAck?: boolean;
  executionRuntimeStatus?: string;
  executionDecisionReason?: string;
  executionRuntimeError?: string;
};

export function EditConnectionDialog({ open, connection, onClose }: EditConnectionDialogProps) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>("input");
  const [host, setHost] = useState(connection.host ?? "");
  const [port, setPort] = useState(connection.port ?? "3306");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [ackShared, setAckShared] = useState(false);
  const [preview, setPreview] = useState<EndpointPreview | null>(null);
  const [result, setResult] = useState<EndpointResult | null>(null);
  const [gateError, setGateError] = useState<{ message: string; reason?: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sqlitePath, setSqlitePath] = useState(connection.database ?? "");
  const [trustServerCertificate, setTrustServerCertificate] = useState(
    Boolean(connection.trustServerCertificate)
  );

  const isFileBased = isFileBasedDriver(connection.driver);
  const isDuckdb = connection.driver === "duckdb";
  const isSqlServer = connection.driver === "sqlserver";
  const isClickhouse = connection.driver === "clickhouse";
  const enforcedReadOnly = isEnforcedReadOnlyDriver(connection.driver);

  const submitting = step === "submitting";

  function requestClose() {
    if (submitting) return;
    onClose();
  }

  useEffect(() => {
    if (!open) return;
    setStep("input");
    setPassword("");
    setAckShared(false);
    setPreview(null);
    setResult(null);
    setGateError(null);
    setLoadError(null);
    setTrustServerCertificate(Boolean(connection.trustServerCertificate));
    if (isFileBased) {
      setSqlitePath(connection.database ?? "");
      return;
    }
    const portNumber = Number(connection.port);
    void apiPost<EndpointPreview>(`/api/connections/${encodeURIComponent(connection.id)}/endpoint`, {
      host: connection.host ?? "localhost",
      port: Number.isFinite(portNumber) && portNumber > 0
        ? portNumber
        : isSqlServer
          ? 1433
          : isClickhouse
            ? 8123
            : 3306,
      username: "__hydrate__",
      dryRun: true
    })
      .then((data) => {
        setHost(data.current.host);
        setPort(String(data.current.port));
        setUsername(data.current.username);
      })
      .catch((error) => {
        setLoadError(error instanceof ApiError ? error.message : "无法读取当前连接");
      });
  }, [
    open,
    connection.id,
    connection.host,
    connection.port,
    connection.database,
    connection.trustServerCertificate,
    isFileBased,
    isSqlServer,
    isClickhouse
  ]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const focusTarget =
      panel?.querySelector<HTMLElement>("input:not([disabled]),button:not([disabled])") ?? panel;
    focusTarget?.focus();
  }, [open, loadError]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (submitting) return;
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  const previewMutation = useMutation({
    mutationFn: async () => {
      if (isFileBased) {
        if (!sqlitePath.trim()) throw new Error("文件路径不能为空");
        const data = await apiPost<SqlitePathPreview>(
          `/api/connections/${encodeURIComponent(connection.id)}/endpoint`,
          { path: sqlitePath.trim(), dryRun: true }
        );
        return {
          ...data,
          current: { host: "", port: 0, username: "" },
          passwordAction: "keep" as const
        };
      }
      const portNumber = Number(port);
      if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
        throw new Error("端口须为 1–65535 的整数");
      }
      return apiPost<EndpointPreview>(`/api/connections/${encodeURIComponent(connection.id)}/endpoint`, {
        host: host.trim(),
        port: portNumber,
        username: username.trim(),
        ...(password.trim() ? { password: password.trim() } : {}),
        ...(isSqlServer
          ? { readonly: true, encrypt: true, trustServerCertificate }
          : enforcedReadOnly
            ? { readonly: true }
            : {}),
        dryRun: true,
        ...(ackShared ? { acknowledgeSharedEndpoint: true } : {})
      });
    },
    onSuccess: (data) => {
      setGateError(null);
      setPreview(data);
      setStep("preview");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "ENDPOINT_EDIT_CONFLICT") {
        const detail = error.detail as { reason?: string } | undefined;
        setGateError({ message: error.message, reason: detail?.reason });
        return;
      }
      toast.error(error instanceof Error ? error.message : "预览失败");
    }
  });

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (isFileBased) {
        return apiPost<EndpointResult>(
          `/api/connections/${encodeURIComponent(connection.id)}/endpoint`,
          { path: sqlitePath.trim(), dryRun: false }
        );
      }
      const portNumber = Number(port);
      return apiPost<EndpointResult>(`/api/connections/${encodeURIComponent(connection.id)}/endpoint`, {
        host: host.trim(),
        port: portNumber,
        username: username.trim(),
        ...(password.trim() ? { password: password.trim() } : {}),
        ...(isSqlServer
          ? { readonly: true, encrypt: true, trustServerCertificate }
          : enforcedReadOnly
            ? { readonly: true }
            : {}),
        dryRun: false,
        ...(ackShared ? { acknowledgeSharedEndpoint: true } : {})
      });
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.project });
      setResult(data);
      setStep("success");
      if (isFileBased) {
        if (data.presence.status === "missing") {
          toast.warning(
            `文件路径已更新；部分启用表未在新库找到：${(data.presence.missingEnabledTables ?? []).join("、")}`
          );
        } else if (data.presence.status === "not_completed") {
          toast.warning("文件路径已更新；启用表存在性抽检未完成");
        } else if (data.executionRuntimeAck === false) {
          toast.warning("文件路径已更新；执行层尚未确认加载");
        } else {
          toast.success("文件路径已更新");
        }
        return;
      }
      if (data.presence.status === "missing") {
        toast.warning(
          `服务器地址已更新；部分启用表未在新库找到：${(data.presence.missingEnabledTables ?? []).join("、")}`
        );
      } else if (data.presence.status === "not_completed") {
        toast.warning("服务器地址已更新；启用表存在性抽检未完成");
      } else if (data.executionRuntimeAck === false) {
        toast.warning("服务器地址已更新；执行层尚未确认加载");
      } else {
        toast.success("服务器地址已更新");
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "写入失败");
      setStep("preview");
    }
  });

  if (!open) return null;

  const showSavePrimary = (step === "preview" || step === "submitting") && preview && !gateError;
  const currentSqlitePath = connection.database ?? "";
  const currentHostPort =
    connection.host && connection.port ? `${connection.host}:${connection.port}` : connection.host ?? "";

  return (
    <div
      className="pl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="edit-connection-dialog"
      onClick={requestClose}
    >
      <div
        ref={panelRef}
        className="pl-modal-panel max-w-xl"
        data-testid="edit-connection-dialog-panel"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-fg-default">
              编辑连接
            </h2>
            <p className="mt-1 text-sm text-fg-muted">
              {isFileBased
                ? isDuckdb
                  ? "修改 DuckDB 文件路径。连接 ID、"
                  : "修改 SQLite 文件路径。连接 ID、"
                : "切换服务器地址。连接 ID、"}
              <span className="notranslate" translate="no">
                Schema
              </span>{" "}
              与启用表范围保持不变。
            </p>
            {isFileBased && currentSqlitePath ? (
              <p className="mt-1 text-xs text-fg-muted">
                当前：
                <code className="notranslate ml-1" translate="no">
                  {currentSqlitePath}
                </code>
              </p>
            ) : currentHostPort ? (
              <p className="mt-1 text-xs text-fg-muted">
                当前：
                <code className="notranslate ml-1" translate="no">
                  {currentHostPort}
                </code>
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="pl-btn pl-btn--ghost"
            data-testid="edit-connection-close"
            onClick={requestClose}
            disabled={submitting}
          >
            关闭
          </button>
        </header>

        <div className="grid gap-3">
          {loadError ? <p className="pl-notice pl-notice--danger">{loadError}</p> : null}
          <label className="pl-connection-field">
            <span>连接 ID</span>
            <div className="pl-connection-field-control">
              <input
                className="pl-input notranslate"
                translate="no"
                value={connection.id}
                readOnly
                disabled
                data-testid="edit-connection-id"
              />
            </div>
          </label>
          {isFileBased ? (
            <label className="pl-connection-field">
              <span>文件路径</span>
              <div className="pl-connection-field-control">
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={sqlitePath}
                  onChange={(event) => setSqlitePath(event.target.value)}
                  data-testid={isDuckdb ? "edit-connection-duckdb-path" : "edit-connection-sqlite-path"}
                  disabled={submitting}
                  placeholder={isDuckdb ? "如 data/analytics.duckdb" : "如 data/app.sqlite"}
                />
              </div>
              <p className="mt-1 text-xs text-fg-muted">
                {isDuckdb ? (
                  <>
                    仅允许 <span className="notranslate" translate="no">.duckdb</span>／
                    <span className="notranslate" translate="no">.db</span> 文件，且必须位于受控目录内；
                    连接固定为「预期只读」。
                  </>
                ) : (
                  <>
                    仅允许 <span className="notranslate" translate="no">.sqlite</span>／
                    <span className="notranslate" translate="no">.sqlite3</span>／
                    <span className="notranslate" translate="no">.db</span> 文件，且必须位于受控目录内；
                    连接固定为「预期只读」。
                  </>
                )}
              </p>
            </label>
          ) : (
            <>
              <label className="pl-connection-field">
                <span>服务器地址</span>
                <div className="pl-connection-field-control">
                  <input
                    className="pl-input notranslate"
                    translate="no"
                    value={host}
                    onChange={(event) => setHost(event.target.value)}
                    data-testid="edit-connection-host"
                    disabled={submitting}
                  />
                </div>
              </label>
              <label className="pl-connection-field">
                <span>端口</span>
                <div className="pl-connection-field-control">
                  <input
                    className="pl-input notranslate"
                    translate="no"
                    value={port}
                    onChange={(event) => setPort(event.target.value)}
                    data-testid="edit-connection-port"
                    disabled={submitting}
                  />
                </div>
              </label>
              <label className="pl-connection-field">
                <span>用户名</span>
                <div className="pl-connection-field-control">
                  <input
                    className="pl-input notranslate"
                    translate="no"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    data-testid="edit-connection-username"
                    disabled={submitting}
                  />
                </div>
              </label>
              <label className="pl-connection-field">
                <span>数据库密码</span>
                <div className="pl-connection-field-control">
                  <input
                    className="pl-input"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="留空则保留原密码"
                    data-testid="edit-connection-password"
                    disabled={submitting}
                  />
                </div>
              </label>
              {isSqlServer ? (
                <div
                  className="rounded-md border border-border-default bg-bg-subtle px-3 py-2 text-xs text-fg-muted space-y-1.5"
                  data-testid="edit-connection-sqlserver-tls"
                >
                  <p data-testid="edit-connection-sqlserver-readonly">
                    只读状态：预期只读（<span className="notranslate" translate="no">SQL Server</span> 连接固定只读）；
                    <span className="notranslate" translate="no">TDS</span> 传输加密默认启用{" "}
                    <code className="notranslate" translate="no">encrypt: true</code>。
                  </p>
                  <label className="pl-checkbox text-fg-default">
                    <input
                      type="checkbox"
                      checked={trustServerCertificate}
                      onChange={(event) => setTrustServerCertificate(event.target.checked)}
                      data-testid="edit-connection-trust-server-certificate"
                      disabled={submitting}
                    />
                    <span>
                      信任服务器证书（自签证书场景可勾选{" "}
                      <code className="notranslate" translate="no">trustServerCertificate</code>）
                    </span>
                  </label>
                </div>
              ) : isClickhouse ? (
                <div
                  className="rounded-md border border-border-default bg-bg-subtle px-3 py-2 text-xs text-fg-muted"
                  data-testid="edit-connection-clickhouse-readonly"
                >
                  只读状态：预期只读（<span className="notranslate" translate="no">ClickHouse</span> 连接固定只读）。
                </div>
              ) : null}
            </>
          )}
          {gateError ? (
            <div className="pl-notice pl-notice--warning" data-testid="edit-connection-conflict">
              <p>{gateError.message}</p>
              <label className="pl-checkbox">
                <input
                  type="checkbox"
                  checked={ackShared}
                  onChange={(event) => setAckShared(event.target.checked)}
                  data-testid="edit-connection-ack-shared"
                />
                <span>仍要改到相同端点</span>
              </label>
            </div>
          ) : null}
          {step === "preview" && preview ? (
            <div data-testid="edit-connection-preview">
              {isFileBased ? (
                <SqlitePreviewBody preview={preview} />
              ) : (
                <>
                  <p className="pl-muted text-sm">
                    密码操作：{preview.passwordAction === "keep" ? "保留原密码" : "覆盖密码"}
                  </p>
                  <DiffViewer diff={preview.diff || "(无变更)"} />
                </>
              )}
            </div>
          ) : null}
          {step === "success" && result ? (
            <div
              className="rounded-md border border-success-strong/40 bg-success-soft/30 p-3 notranslate"
              translate="no"
              data-testid="edit-connection-success"
            >
              <p className="text-sm font-medium text-success-strong">
                {isFileBased ? "文件路径已更新并保存" : "服务器地址已更新并保存"}
              </p>
              <p className="mt-2 text-xs">
                连通测试：
                {!result.test || result.test.status === "ok" ? (
                  <span className="text-success-strong">
                    测试通过
                    {result.test?.durationMs != null ? `（${result.test.durationMs} ms）` : ""}
                  </span>
                ) : (
                  <span className="text-danger" data-testid="edit-connection-test-warning">
                    连通测试未通过（{result.test.message || "连接失败"}），配置已保存
                  </span>
                )}
              </p>
              <p className="mt-2 text-xs" data-testid="edit-connection-execution-runtime">
                执行层：
                {result.executionRuntimeAck === true ? (
                  <span className="text-success-strong">已加载新连接</span>
                ) : result.executionRuntimeAck === false ? (
                  <span className="text-danger">
                    尚未确认加载
                    {result.executionRuntimeError
                      ? `（${result.executionRuntimeError}）`
                      : result.executionDecisionReason
                        ? `（${result.executionDecisionReason}）`
                        : ""}
                    。请到 <span className="notranslate" translate="no">MCP</span> 调试台点「重载执行层」重试。
                  </span>
                ) : (
                  <span className="text-fg-muted">状态未回报</span>
                )}
              </p>
            </div>
          ) : null}
        </div>

        <footer className="mt-6 flex justify-end gap-2" data-testid="edit-connection-actions">
          {step === "success" ? (
            <button
              type="button"
              className="pl-btn pl-btn--primary"
              data-testid="edit-connection-done-btn"
              onClick={onClose}
            >
              完成
            </button>
          ) : showSavePrimary ? (
            <button
              type="button"
              className="pl-btn pl-btn--primary"
              data-testid="edit-connection-confirm-btn"
              disabled={commitMutation.isPending || submitting}
              onClick={() => {
                setStep("submitting");
                commitMutation.mutate();
              }}
            >
              {submitting ? "保存中…" : "保存"}
            </button>
          ) : (
            <button
              type="button"
              className="pl-btn pl-btn--primary"
              data-testid="edit-connection-preview-btn"
              disabled={previewMutation.isPending || Boolean(loadError) || submitting}
              onClick={() => previewMutation.mutate()}
            >
              预览变更
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
