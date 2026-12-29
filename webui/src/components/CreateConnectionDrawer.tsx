import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Lock } from "lucide-react";
import { toast } from "sonner";
import { ApiError, apiGet, apiPost } from "../lib/apiClient";
import {
  ATHENA_CREDENTIAL_HINT,
  CONNECTION_ID_RULE_HINT,
  DATABASE_TYPES,
  getDatabaseTypeConfig,
  isEnforcedReadOnlyDriver,
  isFileBasedDriver,
  validateConnectionId,
  type DatabaseType,
  type DatabaseTypeConfig
} from "../lib/connectionId";
import { queryKeys } from "../lib/queryKeys";
import { SCHEMA_NAME_RULE_HINT, validateSchemaName } from "../lib/schemas";
import { CATALOG_DATABASE_HINT } from "../lib/catalogDatabase";
import { formatConnectionProbeMessage, classifyConnectionError } from "../lib/connectionErrors";
import {
  readEndpointGate,
  singleConflictSchema,
  type EndpointGateState
} from "../lib/connectionEndpointGate";
import { HiveConnectionDrawer } from "./connections/HiveConnectionDrawer";
import { EndpointConflictPanel } from "./connections/EndpointConflictPanel";
import type { LiveSchemasResponse } from "../lib/types";
import type {
  CreateConnectionPreview,
  CreateConnectionResult,
  ProbeConnectionResult
} from "../lib/types";
import { ApiSourceDrawer } from "./apiSources/ApiSourceDrawer";
import type { OverlayReturnFocusTarget } from "./ui";
import { DiffViewer } from "./DiffViewer";

type Step = "input" | "preview" | "submitting" | "success" | "fatal";

export type CreateConnectionDrawerProps = {
  open: boolean;
  onClose: () => void;
  existingIds?: string[];
  apiSourceOptions?: { targets: string[]; onRefresh: () => Promise<boolean>; returnFocusTo: OverlayReturnFocusTarget };
};

type EndpointFlags = {
  acknowledgeSeparateConnection?: boolean;
  acknowledgeDifferentDatabase?: boolean;
};

const AWS_REGION_RE = /^[a-z]{2}-[a-z]+-\d$/;

function connectionRequest(
  form: FormState,
  portNumber: number,
  schemas: string[],
  dryRun: boolean,
  flags: EndpointFlags,
  options: { includePassword?: boolean; password?: string } = {}
) {
  const isFileBased = isFileBasedDriver(form.driver) || isFileBasedDriver(form.databaseType);
  const isAthena = form.databaseType === "athena" || form.driver === "athena";
  const isSqlServer = form.databaseType === "sqlserver" || form.driver === "sqlserver";
  const enforcedReadOnly =
    isEnforcedReadOnlyDriver(form.driver) || isEnforcedReadOnlyDriver(form.databaseType);
  const flagsPayload = {
    ...(flags.acknowledgeSeparateConnection ? { acknowledgeSeparateConnection: true } : {}),
    ...(flags.acknowledgeDifferentDatabase ? { acknowledgeDifferentDatabase: true } : {})
  };
  // Preview (dryRun) must not send the password. Probe and confirm-create must.
  const sendPassword = options.includePassword === true || dryRun === false;
  const password = options.password ?? form.password;
  if (isAthena) {
    return {
      id: form.id.trim(),
      driver: "athena" as const,
      readonly: form.readonly,
      database: form.database.trim(),
      region: form.region.trim(),
      s3StagingDir: form.s3StagingDir.trim(),
      ...(form.workgroup.trim() ? { workgroup: form.workgroup.trim() } : {}),
      ...(form.catalog.trim() ? { catalog: form.catalog.trim() } : {}),
      schemas,
      dryRun,
      ...flagsPayload
    };
  }
  return {
    id: form.id.trim(),
    driver: form.driver,
    ...(form.engine.trim() ? { engine: form.engine.trim() } : {}),
    ...(form.wireProtocol.trim() ? { wireProtocol: form.wireProtocol.trim() } : {}),
    readonly: enforcedReadOnly ? true : form.readonly,
    ...(isSqlServer
      ? {
          encrypt: true,
          trustServerCertificate: form.trustServerCertificate
        }
      : {}),
    ...(isFileBased
      ? {}
      : {
          host: form.host.trim(),
          port: portNumber,
          username: form.username.trim(),
          ...(sendPassword && password ? { password } : {})
        }),
    database: form.database.trim(),
    schemas,
    dryRun,
    ...flagsPayload
  };
}

const STEP_LABELS = ["输入连接信息", "新建预览", "确认创建"];

type FormState = {
  id: string;
  databaseType: DatabaseType;
  driver: DatabaseTypeConfig["driver"];
  engine: string;
  wireProtocol: string;
  readonly: boolean;
  trustServerCertificate: boolean;
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  schemasText: string;
  region: string;
  s3StagingDir: string;
  workgroup: string;
  catalog: string;
};

const INITIAL_FORM: FormState = {
  id: "",
  databaseType: "mysql",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  readonly: true,
  trustServerCertificate: false,
  host: "",
  port: "3306",
  database: "",
  username: "",
  password: "",
  schemasText: "",
  region: "",
  s3StagingDir: "",
  workgroup: "primary",
  catalog: "AwsDataCatalog"
};

function parseSchemas(text: string): { schemas: string[]; issue: string | null } {
  const parts = text
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  for (const schema of parts) {
    const issue = validateSchemaName(schema);
    if (issue) {
      return {
        schemas: parts,
        issue: `初始 Schema「${schema}」无效：${issue.message}`
      };
    }
  }
  return { schemas: parts, issue: null };
}

function mapCreateErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) {
    return err instanceof Error ? err.message : String(err);
  }
  switch (err.code) {
    case "CONNECTION_ALREADY_EXISTS":
      return "连接 ID 已存在";
    case "CONNECTION_ID_INVALID":
      return "连接 ID 不符合命名规则";
    case "SECRET_ALREADY_EXISTS":
      return "密码文件已存在，请更换连接 ID 或由运维清理后重试";
    case "CONNECTION_TEST_FAILED":
      return err.message;
    case "CONNECTION_PASSWORD_REQUIRED":
      return "数据库密码为必填项";
    case "SQLSERVER_READONLY_REQUIRED":
      return "SQL Server 连接必须启用只读账号意图（readonly: true）";
    case "CLICKHOUSE_READONLY_REQUIRED":
      return "ClickHouse 连接必须启用只读账号意图（readonly: true）";
    case "DUCKDB_READONLY_REQUIRED":
      return "DuckDB 连接必须启用只读账号意图（readonly: true）";
    case "DUCKDB_PATH_FORBIDDEN":
      return "DuckDB 文件路径不合法，仅允许受控目录内的 .duckdb / .db 文件";
    case "SQLITE_READONLY_REQUIRED":
      return "SQLite 连接必须启用只读账号意图（readonly: true）";
    case "SQLITE_PATH_FORBIDDEN":
      return "SQLite 文件路径不合法，仅允许受控目录内的 .sqlite / .sqlite3 / .db 文件";
    case "FORBIDDEN_PATH":
      return "无法写入连接配置或密码文件";
    case "EXECUTION_RUNTIME_NOT_LOADED":
      return err.message || "配置已保存，但执行层未加载。请到 MCP 调试台点「重载执行层」重试。";
    default:
      return err.message;
  }
}

export function CreateConnectionDrawer({
  open,
  onClose,
  apiSourceOptions,
  existingIds = []
}: CreateConnectionDrawerProps) {
  const queryClient = useQueryClient();
  const gateEpoch = useRef(0);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const [apiMode, setApiMode] = useState(false);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [previewAttempted, setPreviewAttempted] = useState(false);
  const [probeAttempted, setProbeAttempted] = useState(false);
  const [probeOverride, setProbeOverride] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeConnectionResult | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<Step>("input");
  const [gate, setGate] = useState<EndpointGateState | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [live, setLive] = useState<{ status: "idle" | "checking" | "missing" | "error"; message?: string }>({
    status: "idle"
  });
  const [writeFlags, setWriteFlags] = useState<EndpointFlags>({});
  const [preview, setPreview] = useState<CreateConnectionPreview | null>(null);
  const [created, setCreated] = useState<CreateConnectionResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isFileBased = isFileBasedDriver(form.driver) || isFileBasedDriver(form.databaseType);
  const isDuckdb = form.databaseType === "duckdb" || form.driver === "duckdb";
  const isAthena = form.databaseType === "athena" || form.driver === "athena";
  const isSqlServer = form.databaseType === "sqlserver" || form.driver === "sqlserver";
  const enforcedReadOnly =
    isEnforcedReadOnlyDriver(form.driver) || isEnforcedReadOnlyDriver(form.databaseType);
  const skipsHost = isFileBased || isAthena;
  const currentConfig = useMemo(
    () => getDatabaseTypeConfig(form.databaseType),
    [form.databaseType]
  );

  const idIssue = useMemo(
    () => validateConnectionId(form.id, existingIds),
    [form.id, existingIds]
  );
  const schemasParsed = useMemo(() => parseSchemas(form.schemasText), [form.schemasText]);
  const portNumber = Number(form.port);
  const portIssue = skipsHost
    ? null
    : !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535
      ? "端口须为 1–65535 的整数"
      : null;
  const hostIssue = skipsHost || form.host.trim() ? null : "主机为必填项";
  const databaseIssue = form.database.trim()
    ? null
    : isFileBased
      ? "数据库文件路径为必填项"
      : isAthena
        ? "默认数据库为必填项"
        : "数据库为必填项";
  const usernameIssue = skipsHost || form.username.trim() ? null : "用户名为必填项";
  const passwordIssue = skipsHost || form.password.length > 0 ? null : "数据库密码为必填项";
  const regionIssue = !isAthena
    ? null
    : AWS_REGION_RE.test(form.region.trim())
      ? null
      : "区域须类似 eu-west-1";
  const stagingDir = form.s3StagingDir.trim();
  const s3Issue = !isAthena
    ? null
    : stagingDir.startsWith("s3://") && !/\s/.test(stagingDir)
      ? null
      : "结果目录须为 s3:// 路径";

  const canPreview =
    !idIssue &&
    !hostIssue &&
    !portIssue &&
    !databaseIssue &&
    !usernameIssue &&
    !passwordIssue &&
    !regionIssue &&
    !s3Issue &&
    !schemasParsed.issue;
  const probeFailed = probeAttempted && probeResult?.status === "error";
  const canPreviewWithProbe = canPreview && (!probeFailed || probeOverride);
  const canProbe = isAthena
    ? !regionIssue && !s3Issue && !databaseIssue
    : isFileBased
      ? !databaseIssue
      : !hostIssue && !portIssue && !databaseIssue && !usernameIssue && !passwordIssue;

  const show = (field: string) => Boolean(touched[field] || previewAttempted || probeAttempted);

  const previewMutation = useMutation({
    mutationFn: (input: { flags: EndpointFlags; epoch: number }) =>
      apiPost<CreateConnectionPreview>(
        "/api/connections",
        connectionRequest(form, portNumber, schemasParsed.schemas, true, input.flags)
      ),
    onSuccess: (data, input) => {
      if (input.epoch !== gateEpoch.current) return;
      setPreview(data);
      setGate(null);
      setStep("preview");
      setSubmitError(null);
    },
    onError: (err, input) => {
      if (input.epoch !== gateEpoch.current) return;
      const nextGate = readEndpointGate(err);
      if (nextGate) {
        setGate(nextGate);
        setLive({ status: "idle" });
        setSelectedMatchId(null);
        setSubmitError(null);
        return;
      }
      setSubmitError(mapCreateErrorMessage(err));
      toast.error(mapCreateErrorMessage(err));
    }
  });

  const probeMutation = useMutation({
    mutationFn: (password: string) =>
      apiPost<ProbeConnectionResult>("/api/connections/probe", (() => {
        const { dryRun: _dryRun, id: _id, schemas: _schemas, ...probe } = connectionRequest(
          form,
          portNumber,
          [],
          true,
          {},
          { includePassword: true, password }
        );
        // The probe endpoint REQUIRES the password — the server rejects a probe without
        // it (CONNECTION_PASSWORD_REQUIRED / "数据库密码为必填项"). But `connectionRequest`
        // only carries the password when dryRun is FALSE, and the probe reuses the dry-run
        // builder and then strips the flag, so the password was structurally dropped: EVERY
        // credentialed engine (postgres/mysql/sqlserver/oracle) failed the connectivity test
        // no matter what the user typed. Put it back for the probe ONLY. The dry-run
        // PREVIEW keeps omitting it on purpose: there the server answers with a secret-file
        // reference instead of taking the plaintext.
        return form.password ? { ...probe, password: form.password } : probe;
      })()),
    onSuccess: (data) => {
      setProbeResult(
        data.status === "error"
          ? { ...data, message: formatConnectionProbeMessage(data.message) }
          : data
      );
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "CONNECTION_PASSWORD_REQUIRED") {
        setProbeResult({
          status: "error",
          message: mapCreateErrorMessage(err)
        });
        return;
      }
      const raw = err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
      setProbeResult({
        status: "error",
        message: formatConnectionProbeMessage(raw)
      });
    }
  });

  const writeMutation = useMutation({
    mutationFn: (flags: EndpointFlags) =>
      apiPost<CreateConnectionResult>(
        "/api/connections",
        connectionRequest(form, portNumber, schemasParsed.schemas, false, flags, {
          password: passwordInputRef.current?.value || form.password
        })
      ),
    onSuccess: (data) => {
      setCreated(data);
      setStep("success");
      setSubmitError(null);
      setForm((prev) => ({ ...prev, password: "" }));
      void queryClient.invalidateQueries({ queryKey: queryKeys.project });
      void queryClient.invalidateQueries({ queryKey: queryKeys.connections });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
      void queryClient.invalidateQueries({ queryKey: queryKeys.catalogReloads });

      // Spec 14 §0.3 / P1-64 D11 — missing or false runtimeAck is not full availability.
      if (data.runtimeAck !== true) {
        const sourceMapReasons = (data.policyRuntimeIssues ?? [])
          .map((issue) => issue.reason ?? "")
          .filter((reason) => reason.startsWith("source_map_compile_failed:"));
        const issueSummary =
          sourceMapReasons.length > 0
            ? `Source Map 编译失败：${sourceMapReasons.slice(0, 3).join("；")}`
            : "策略运行态未确认（runtimeAck≠true）";
        toast.error(
          `连接已写入磁盘，但策略运行态未确认。${issueSummary}。请修复后重试保存或检查策略降级状态。`
        );
        return;
      }

      const executionHint =
        data.executionRuntimeAck === true
          ? ""
          : data.executionRuntimeAck === false
            ? "（配置已保存，执行层尚未确认加载）"
            : "";
      toast.success(
        data.test.status === "error"
          ? `连接已创建：${data.connection.id}（连通测试未通过，配置已保存）${executionHint}`
          : `连接已创建：${data.connection.id}${executionHint}`
      );
    },
    onError: (err) => {
      const nextGate = readEndpointGate(err);
      if (nextGate) {
        setGate(nextGate);
        setLive({ status: "idle" });
        setStep("input");
        setSubmitError(null);
        return;
      }
      const message = mapCreateErrorMessage(err);
      setSubmitError(message);
      setStep("input");
      toast.error(message);
    }
  });

  function reset() {
    setApiMode(false);
    setForm(INITIAL_FORM);
    setTouched({});
    setPreviewAttempted(false);
    setProbeAttempted(false);
    setProbeOverride(false);
    setProbeResult(null);
    setShowPassword(false);
    setStep("input");
    setGate(null);
    setSelectedMatchId(null);
    setLive({ status: "idle" });
    setWriteFlags({});
    setPreview(null);
    setCreated(null);
    setSubmitError(null);
    previewMutation.reset();
    writeMutation.reset();
    probeMutation.reset();
  }

  function close() {
    reset();
    onClose();
  }

  useEffect(() => {
    if (open) {
      reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    // The Hive drawer owns dismissal, including its busy-state guard.
    if (!open || apiMode || form.databaseType === "hive") return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        close();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // close() is recreated each render; bind to the current open/onClose pair.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onClose, form.databaseType, apiMode]);

  useEffect(() => {
    setProbeResult(null);
    setProbeOverride(false);
  }, [
    form.driver,
    form.databaseType,
    form.engine,
    form.wireProtocol,
    form.trustServerCertificate,
    form.host,
    form.port,
    form.database,
    form.username,
    form.password,
    form.schemasText,
    form.region,
    form.s3StagingDir,
    form.workgroup,
    form.catalog
  ]);

  useEffect(() => {
    gateEpoch.current += 1;
    setGate(null);
    setLive({ status: "idle" });
    setSelectedMatchId(null);
  }, [form.driver, form.databaseType, form.engine, form.host, form.port, form.database, form.username, form.schemasText]);

  function handleDatabaseTypeChange(nextKey: DatabaseType) {
    const config = getDatabaseTypeConfig(nextKey);
    setForm((prev) => {
      const prevConfig = getDatabaseTypeConfig(prev.databaseType);
      const prevDefaultPort = prevConfig.defaultPort != null ? String(prevConfig.defaultPort) : "";
      const nextDefaultPort = config.defaultPort != null ? String(config.defaultPort) : "";

      let nextPort = prev.port;
      if (!prev.port.trim() || prev.port === prevDefaultPort) {
        nextPort = nextDefaultPort;
      }

      return {
        ...prev,
        databaseType: nextKey,
        driver: config.driver,
        engine: config.engine,
        wireProtocol: config.wireProtocol,
        port: nextPort,
        workgroup: nextKey === "athena" && !prev.workgroup.trim() ? "primary" : prev.workgroup,
        catalog: nextKey === "athena" && !prev.catalog.trim() ? "AwsDataCatalog" : prev.catalog
      };
    });
  }

  function patchForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const conflictSchema = singleConflictSchema({
    driver: form.driver,
    engine: form.engine.trim(),
    database: form.database.trim(),
    schemas: schemasParsed.schemas
  });

  async function addSchemaToExisting(connectionId: string, schema: string) {
    setLive({ status: "checking" });
    try {
      const found = await apiGet<LiveSchemasResponse>(
        `/api/connections/${encodeURIComponent(connectionId)}/live-schemas?refresh=1`
      );
      if (found.status !== "ok") {
        setLive({ status: "error", message: found.reason || "无法读取库内 Schema" });
        return;
      }
      if (!found.schemas.some((item) => item.schema === schema)) {
        setLive({ status: "missing" });
        return;
      }
      await apiPost(`/api/connections/${encodeURIComponent(connectionId)}/schemas`, {
        schema,
        dryRun: false
      });
      setLive({ status: "idle" });
      void queryClient.invalidateQueries({ queryKey: queryKeys.project });
      void queryClient.invalidateQueries({ queryKey: queryKeys.connections });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
      void queryClient.invalidateQueries({ queryKey: queryKeys.connectionTables(connectionId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.connectionLiveSchemas(connectionId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.catalogReloads });
      toast.success(`已添加 Schema: ${schema}`);
      close();
    } catch (err) {
      setLive({
        status: "error",
        message: err instanceof Error ? err.message : "无法读取库内 Schema"
      });
    }
  }

  if (!open) return null;
  if (apiMode && apiSourceOptions) return <ApiSourceDrawer {...apiSourceOptions} onClose={close} onDatabase={() => setApiMode(false)} />;
  if (form.databaseType === "hive") return <HiveConnectionDrawer existingIds={existingIds} onClose={close} onBack={() => handleDatabaseTypeChange("mysql")} />;

  return (
    <div
      className="pl-drawer-backdrop notranslate"
      role="dialog"
      aria-modal="true"
      aria-label="新建连接"
      translate="no"
      data-testid="create-connection-drawer-backdrop"
    >
      <div className="pl-drawer-panel" data-testid="create-connection-drawer">
        <header className="pl-drawer-header">
          <div>
            <h2 className="pl-panel-title notranslate" translate="no">
              新建连接
            </h2>
            <div
              className="pl-secret-banner notranslate"
              role="note"
              data-testid="create-connection-secret-banner"
              translate="no"
            >
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>
                {skipsHost ? (
                  "此类型不保存数据库密码，也不会写入密码文件。"
                ) : (
                  <>
                    密码仅提交一次，写入{" "}
                    <code className="notranslate" translate="no">
                      .ktx/secrets/&lt;连接 ID&gt;-password
                    </code>
                    ；<code className="notranslate" translate="no">ktx.yaml</code> 只保存{" "}
                    <code className="notranslate" translate="no">
                      file:
                    </code>{" "}
                    引用。
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="pl-btn pl-btn--ghost pl-drawer-close"
            onClick={close}
            aria-label="关闭"
            data-testid="create-connection-close"
          >
            关闭
          </button>
        </header>

        <ol className="pl-steps" aria-label="步骤">
          {STEP_LABELS.map((label, idx) => {
            const activeIndex =
              step === "success" ? 2 : step === "preview" || step === "submitting" ? 1 : 0;
            const state = idx < activeIndex ? "complete" : idx === activeIndex ? "active" : "upcoming";
            return (
              <li
                key={label}
                className={`pl-step pl-step--${state}`}
                data-step={idx}
                aria-current={state === "active" ? "step" : undefined}
              >
                <span className="pl-step-index">{state === "complete" ? "✓" : idx + 1}</span>
                <span>{label}</span>
              </li>
            );
          })}
        </ol>

        {step === "input" && (
          <section className="pl-drawer-body notranslate" aria-label="输入连接信息" translate="no">
            <div className="grid gap-3">
              {apiSourceOptions && <label className="grid gap-1 text-sm">连接类型
                <select data-testid="create-connection-type" className="pl-input" value="database"
                  disabled={previewMutation.isPending || probeMutation.isPending}
                  onChange={(event) => setApiMode(event.target.value === "api")}>
                  <option value="database">数据库</option>
                  <option value="api">API 数据源</option>
                </select>
              </label>}
              <Field
                label="连接标识 (ID)"
                required
                error={show("id") ? idIssue?.message : null}
                hint={CONNECTION_ID_RULE_HINT}
              >
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={form.id}
                  onChange={(e) => patchForm("id", e.target.value)}
                  onBlur={() => setTouched((t) => ({ ...t, id: true }))}
                  placeholder={`例如 ${currentConfig.placeholderId}`}
                  data-testid="create-connection-id"
                  aria-invalid={show("id") && idIssue ? true : undefined}
                />
              </Field>

              <FieldPair>
                <Field
                  label="数据库类型"
                  required
                  pair
                  hint={
                    isAthena
                      ? ATHENA_CREDENTIAL_HINT
                      : form.databaseType === "starrocks" || form.databaseType === "doris"
                        ? "底层走 MySQL 协议；超时策略与原生 MySQL 不同，请优先选此类型而非 MySQL。"
                        : undefined
                  }
                  hintTestId={
                    isAthena
                      ? "create-connection-athena-hint"
                      : form.databaseType === "starrocks" || form.databaseType === "doris"
                        ? "create-connection-engine-hint"
                        : undefined
                  }
                >
                  <select
                    className="pl-input notranslate"
                    translate="no"
                    value={form.databaseType}
                    onChange={(e) =>
                      handleDatabaseTypeChange(e.target.value as DatabaseType)
                    }
                    data-testid="create-connection-driver"
                  >
                    {DATABASE_TYPES.map((dt) => (
                      <option key={dt.key} value={dt.key}>
                        {dt.label}
                      </option>
                    ))}
                  </select>
                </Field>
                {enforcedReadOnly ? (
                  <Field label="只读账号意图" pair>
                    <span
                      className="text-sm text-fg-muted"
                      data-testid={`create-connection-${form.driver}-readonly`}
                    >
                      预期只读（<span className="notranslate" translate="no">{currentConfig.label}</span> 连接固定只读）
                    </span>
                  </Field>
                ) : (
                  <Field label="只读账号意图（可选）" pair>
                    <span className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={form.readonly}
                        onChange={(e) => patchForm("readonly", e.target.checked)}
                        data-testid="create-connection-readonly"
                      />
                      <span>默认开启</span>
                    </span>
                  </Field>
                )}
              </FieldPair>

              {isSqlServer ? (
                <div
                  className="rounded-md border border-border-default bg-bg-subtle px-3 py-2 text-xs text-fg-muted space-y-1.5"
                  data-testid="create-connection-sqlserver-tls"
                >
                  <div>
                    <span className="notranslate font-medium text-fg-default" translate="no">TLS</span>{" "}
                    传输加密：默认启用 <code className="notranslate" translate="no">TDS</code> 加密（
                    <code className="notranslate" translate="no">encrypt: true</code>）。
                  </div>
                  <label className="flex items-center gap-2 text-sm text-fg-default">
                    <input
                      type="checkbox"
                      checked={form.trustServerCertificate}
                      onChange={(e) => patchForm("trustServerCertificate", e.target.checked)}
                      data-testid="create-connection-trust-server-certificate"
                    />
                    <span>
                      信任服务器证书（自签证书场景可勾选{" "}
                      <code className="notranslate" translate="no">trustServerCertificate</code>）
                    </span>
                  </label>
                </div>
              ) : null}

              {isAthena ? (
                <>
                  <FieldPair>
                    <Field label="区域" required error={show("region") ? regionIssue : null} pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.region}
                        onChange={(e) => patchForm("region", e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, region: true }))}
                        placeholder="例如 eu-west-1"
                        data-testid="create-connection-region"
                      />
                    </Field>
                    <Field label="工作组" hint="写入 workgroup，留空时 KTX 使用 primary" pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.workgroup}
                        onChange={(e) => patchForm("workgroup", e.target.value)}
                        data-testid="create-connection-workgroup"
                      />
                    </Field>
                  </FieldPair>
                  <Field
                    label="结果目录"
                    required
                    error={show("s3StagingDir") ? s3Issue : null}
                    hint="写入 s3_staging_dir，查询结果落到这个 S3 前缀"
                  >
                    <input
                      className="pl-input notranslate"
                      translate="no"
                      value={form.s3StagingDir}
                      onChange={(e) => patchForm("s3StagingDir", e.target.value)}
                      onBlur={() => setTouched((t) => ({ ...t, s3StagingDir: true }))}
                      placeholder="例如 s3://bucket/athena-results/"
                      data-testid="create-connection-s3-staging-dir"
                    />
                  </Field>
                  <FieldPair>
                    <Field label="默认数据库" required error={show("database") ? databaseIssue : null} pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.database}
                        onChange={(e) => patchForm("database", e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, database: true }))}
                        placeholder="例如 da_moji"
                        data-testid="create-connection-database"
                      />
                    </Field>
                    <Field label="数据目录" hint="写入 catalog，留空时 KTX 使用 AwsDataCatalog" pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.catalog}
                        onChange={(e) => patchForm("catalog", e.target.value)}
                        data-testid="create-connection-catalog"
                      />
                    </Field>
                  </FieldPair>
                </>
              ) : !isFileBased ? (
                <>
                  <FieldPair>
                    <Field label="主机" required error={show("host") ? hostIssue : null} pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.host}
                        onChange={(e) => patchForm("host", e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, host: true }))}
                        data-testid="create-connection-host"
                      />
                    </Field>
                    <Field label="端口" required error={show("port") ? portIssue : null} pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.port}
                        onChange={(e) => patchForm("port", e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, port: true }))}
                        data-testid="create-connection-port"
                      />
                    </Field>
                  </FieldPair>

                  <Field
                    label="数据库"
                    required
                    error={show("database") ? databaseIssue : null}
                    hint={
                      form.databaseType === "doris" ||
                      form.databaseType === "starrocks" ||
                      form.databaseType === "mysql"
                        ? CATALOG_DATABASE_HINT
                        : "连接时使用的默认数据库名称，与下方初始 Schema 不是同一项"
                    }
                    hintTestId="create-connection-database-hint"
                  >
                    <input
                      className="pl-input notranslate"
                      translate="no"
                      value={form.database}
                      onChange={(e) => patchForm("database", e.target.value)}
                      onBlur={() => setTouched((t) => ({ ...t, database: true }))}
                      data-testid="create-connection-database"
                    />
                  </Field>

                  <FieldPair>
                    <Field label="用户名" required error={show("username") ? usernameIssue : null} pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.username}
                        onChange={(e) => patchForm("username", e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, username: true }))}
                        data-testid="create-connection-username"
                      />
                    </Field>
                    <Field
                      label="数据库密码"
                      required
                      error={show("password") ? passwordIssue : null}
                      hint="仅本次提交使用；成功后不会回显"
                      pair
                    >
                      <div className="relative w-full">
                        <input
                          ref={passwordInputRef}
                          type={showPassword ? "text" : "password"}
                          className="pl-input pr-10"
                          value={form.password}
                          onChange={(e) => patchForm("password", e.target.value)}
                          onInput={(e) => patchForm("password", (e.target as HTMLInputElement).value)}
                          onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                          autoComplete="new-password"
                          data-testid="create-connection-password"
                        />
                        <button
                          type="button"
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-fg-muted hover:text-fg-default"
                          onClick={() => setShowPassword((value) => !value)}
                          aria-label={showPassword ? "隐藏密码" : "显示密码"}
                          aria-pressed={showPassword}
                          data-testid="create-connection-password-toggle"
                        >
                          {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                        </button>
                      </div>
                    </Field>
                  </FieldPair>
                </>
              ) : (
                <Field
                  label="数据库文件路径"
                  required
                  error={show("database") ? databaseIssue : null}
                  hint={
                    isDuckdb
                      ? "相对于项目根目录的 DuckDB 数据库文件路径（仅 .duckdb / .db），例如 data/analytics.duckdb"
                      : "相对于项目根目录的 SQLite 数据库文件路径，例如 db/analytics.sqlite"
                  }
                >
                  <input
                    className="pl-input notranslate"
                    translate="no"
                    value={form.database}
                    onChange={(e) => patchForm("database", e.target.value)}
                    onBlur={() => setTouched((t) => ({ ...t, database: true }))}
                    placeholder={isDuckdb ? "例如 data/analytics.duckdb" : "例如 db/analytics.sqlite"}
                    data-testid="create-connection-database"
                  />
                </Field>
              )}

              <Field
                label={isAthena ? "初始 Glue 数据库（可选）" : "初始 Schema（可选）"}
                error={schemasParsed.issue}
                hint={
                  isAthena
                    ? `写入 ktx.yaml 的 databases。多个用逗号或空格分隔；${SCHEMA_NAME_RULE_HINT}`
                    : `多个用逗号或空格分隔；${SCHEMA_NAME_RULE_HINT}`
                }
              >
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={form.schemasText}
                  onChange={(e) => patchForm("schemasText", e.target.value)}
                  placeholder="例如 analytics"
                  data-testid="create-connection-schemas"
                />
              </Field>

              {!isAthena ? (
              <details
                className="rounded-md border border-border-default bg-bg-base px-3 py-2"
                data-testid="create-connection-advanced"
              >
                <summary className="cursor-pointer text-sm text-fg-muted">高级配置（可选）</summary>
                <div className="pt-3">
                  <FieldPair>
                    <Field label="引擎（可选）" hint="自定义底层方言引擎代码" pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.engine}
                        onChange={(e) => patchForm("engine", e.target.value)}
                        data-testid="create-connection-engine"
                      />
                    </Field>
                    <Field label="传输协议（可选）" hint="自定义底层传输协议" pair>
                      <input
                        className="pl-input notranslate"
                        translate="no"
                        value={form.wireProtocol}
                        onChange={(e) => patchForm("wireProtocol", e.target.value)}
                        data-testid="create-connection-wire-protocol"
                      />
                    </Field>
                  </FieldPair>
                </div>
              </details>
              ) : null}
            </div>

            <div className="pl-drawer-footer">
              <button
                type="button"
                className="pl-btn pl-btn--ghost mr-auto"
                disabled={probeMutation.isPending}
                onClick={() => {
                  const password = passwordInputRef.current?.value ?? form.password;
                  if (password !== form.password) patchForm("password", password);
                  setProbeAttempted(true);
                  const ready = isAthena
                    ? !regionIssue && !s3Issue && !databaseIssue
                    : isFileBased
                      ? !databaseIssue
                      : !hostIssue && !portIssue && !databaseIssue && !usernameIssue && password.length > 0;
                  if (!ready) return;
                  probeMutation.mutate(password);
                }}
                data-testid="create-connection-test-btn"
              >
                {probeMutation.isPending ? "测试中..." : "测试连接"}
              </button>
              <button type="button" className="pl-btn pl-btn--ghost" onClick={close}>
                取消
              </button>
              <button
                type="button"
                className="pl-btn pl-btn--primary"
                disabled={previewMutation.isPending || (probeFailed && !probeOverride)}
                hidden={Boolean(gate && gate.kind !== "schema_count")}
                onClick={() => {
                  setPreviewAttempted(true);
                  if (!canPreviewWithProbe) return;
                  setWriteFlags({});
                  previewMutation.mutate({ flags: {}, epoch: gateEpoch.current });
                }}
                data-testid="create-connection-preview-btn"
              >
                {previewMutation.isPending ? "生成预览..." : "下一步：新建预览"}
              </button>
            </div>
            {probeMutation.isPending ? (
              <p className="text-xs text-fg-muted" role="status" data-testid="create-connection-probe-result">
                正在测试连接...
              </p>
            ) : probeResult ? (
              <div
                className={
                  probeResult.status === "ok" ? "text-sm text-success-strong" : "text-sm text-danger"
                }
                role="status"
                data-testid="create-connection-probe-result"
              >
                {probeResult.status === "ok"
                  ? `连接成功${probeResult.latencyMs != null ? `，${probeResult.latencyMs} ms` : ""}`
                  : `连接失败：${probeResult.message}`}
                {probeFailed ? (
                  <label className="mt-2 flex items-start gap-2 text-fg-default">
                    <input
                      type="checkbox"
                      checked={probeOverride}
                      onChange={(e) => setProbeOverride(e.target.checked)}
                      data-testid="create-connection-probe-override"
                    />
                    <span>
                      我了解连通测试未通过，仍要创建（后续 catalog / 查数可能不可用）
                    </span>
                  </label>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-fg-muted">
                建议先测试连接。未通过时将无法进入下一步，除非勾选确认仍要创建。
              </p>
            )}
            {submitError ? (
              <p className="text-sm text-danger" role="alert" data-testid="create-connection-error">
                {submitError}
              </p>
            ) : null}
            {gate ? (
              <EndpointConflictPanel
                gate={gate}
                schemaName={conflictSchema}
                selectedId={selectedMatchId}
                onSelect={setSelectedMatchId}
                live={live}
                pending={writeMutation.isPending}
                onAddSchema={(connectionId, schema) => {
                  void addSchemaToExisting(connectionId, schema);
                }}
                onRetryLive={(connectionId, schema) => {
                  void addSchemaToExisting(connectionId, schema);
                }}
                onSeparateConnection={() => {
                  setStep("submitting");
                  writeMutation.mutate({ acknowledgeSeparateConnection: true });
                }}
                onDifferentDatabase={() => {
                  const flags = { acknowledgeDifferentDatabase: true };
                  setWriteFlags(flags);
                  previewMutation.mutate({ flags, epoch: gateEpoch.current });
                }}
                onBackToExisting={close}
              />
            ) : null}
          </section>
        )}

        {step === "preview" && preview && (
          <section className="pl-drawer-body" aria-label="新建预览">
            <p className="text-sm notranslate" translate="no">
              {skipsHost
                ? "ktx.yaml 计划变更（unified diff）："
                : "ktx.yaml 计划变更（unified diff；密码仅为 file: 引用）："}
            </p>
            <DiffViewer diff={preview.diff} />
            {preview.secretRelPath && (
              <p className="text-xs text-fg-muted notranslate" translate="no">
                将写入密码文件：
                <code className="notranslate" translate="no">
                  {preview.secretRelPath}
                </code>
              </p>
            )}
            <div className="pl-drawer-footer">
              <button
                type="button"
                className="pl-btn pl-btn--ghost"
                onClick={() => setStep("input")}
                disabled={writeMutation.isPending}
              >
                返回修改
              </button>
              <button
                type="button"
                className="pl-btn pl-btn--primary"
                onClick={() => {
                  setStep("submitting");
                  writeMutation.mutate(writeFlags);
                }}
                disabled={writeMutation.isPending}
                data-testid="create-connection-confirm-btn"
              >
                {writeMutation.isPending ? "创建中..." : "确认创建"}
              </button>
            </div>
            {submitError ? (
              <p className="text-sm text-danger" role="alert" data-testid="create-connection-error">
                {submitError}
              </p>
            ) : null}
          </section>
        )}

        {step === "submitting" && (
          <section className="pl-drawer-body" aria-label="创建中">
            <p className="text-sm text-fg-muted">
              {skipsHost ? "正在写入配置，并执行连通测试..." : "正在写入配置与密码文件，并执行连通测试..."}
            </p>
          </section>
        )}

        {step === "success" && created && (
          <section className="pl-drawer-body notranslate" aria-label="创建完成" translate="no">
            <div
              className={
                created.runtimeAck === true
                  ? "rounded-md border border-success-strong/40 bg-success-soft/30 p-3"
                  : "rounded-md border border-warning-strong/40 bg-warning-soft/30 p-3"
              }
            >
              <p
                className={
                  created.runtimeAck === true
                    ? "text-sm font-medium text-success-strong"
                    : "text-sm font-medium text-warning-strong"
                }
                data-testid="create-connection-success"
              >
                {created.runtimeAck === true
                  ? "连接已成功创建并保存"
                  : "连接已写入磁盘，策略运行态未确认"}
              </p>
              <p className="mt-1 text-xs text-fg-muted">
                连接 ID：<strong className="notranslate" translate="no">{created.connection.id}</strong>
              </p>
              {created.secretRelPath && (
                <p className="text-xs text-fg-muted">
                  密码文件：<code className="notranslate" translate="no">{created.secretRelPath}</code>
                </p>
              )}
              <p className="mt-2 text-xs">
                连通测试：
                {created.test.status === "ok" ? (
                  <span className="text-success-strong">
                    测试通过{created.test.durationMs != null ? `（${created.test.durationMs} ms）` : ""}
                  </span>
                ) : (
                  <span className="text-danger" data-testid="create-connection-test-warning">
                    连通测试未通过（{created.test.message || "连接失败"}），配置已保存
                  </span>
                )}
              </p>
              <p className="mt-2 text-xs" data-testid="create-connection-policy-runtime">
                策略运行态：
                {created.runtimeAck === true ? (
                  <span className="text-success-strong">已确认</span>
                ) : (
                  <span className="text-danger">
                    未确认
                    {(() => {
                      const reasons = (created.policyRuntimeIssues ?? [])
                        .map((issue) => issue.reason ?? "")
                        .filter((reason) => reason.startsWith("source_map_compile_failed:"));
                      return reasons.length > 0
                        ? `（${reasons.slice(0, 3).join("；")}）`
                        : "（runtimeAck≠true）";
                    })()}
                    。配置已落盘，但问数能力可能不可用，请修复 Source Map 冲突后重新保存。
                  </span>
                )}
              </p>
              <p className="mt-2 text-xs" data-testid="create-connection-execution-runtime">
                执行层：
                {created.executionRuntimeAck === true ? (
                  <span className="text-success-strong">已加载新连接</span>
                ) : created.executionRuntimeAck === false ? (
                  <span className="text-danger">
                    尚未确认加载
                    {created.executionRuntimeError
                      ? `（${created.executionRuntimeError}）`
                      : created.executionDecisionReason
                        ? `（${created.executionDecisionReason}）`
                        : ""}
                    。请到 <span className="notranslate" translate="no">MCP</span> 调试台点「重载执行层」重试。
                  </span>
                ) : (
                  <span className="text-fg-muted">状态未回报</span>
                )}
              </p>
            </div>
            <div className="pl-drawer-footer">
              <button
                type="button"
                className="pl-btn pl-btn--primary"
                onClick={close}
                data-testid="create-connection-done-btn"
              >
                完成
              </button>
            </div>
          </section>
        )}

        {step === "fatal" && (
          <section className="pl-drawer-body" aria-label="无法继续">
            <p className="text-sm text-danger" role="alert">
              {submitError ?? "无法继续创建连接"}
            </p>
            <div className="pl-drawer-footer">
              <button type="button" className="pl-btn pl-btn--ghost" onClick={close}>
                关闭
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function FieldPair({ children }: { children: ReactNode }) {
  return <div className="pl-connection-field-pair">{children}</div>;
}

function Field({
  label,
  children,
  error,
  hint,
  hintTestId,
  pair = false,
  required = false
}: {
  label: string;
  children: ReactNode;
  error?: string | null;
  hint?: string;
  hintTestId?: string;
  pair?: boolean;
  required?: boolean;
}) {
  const message = error ? (
    <span className="text-danger">{error}</span>
  ) : hint ? (
    <span className="text-fg-muted notranslate" translate="no" data-testid={hintTestId}>
      {hint}
    </span>
  ) : null;
  return (
    <label className={pair ? "pl-connection-field pl-connection-field--pair" : "pl-connection-field"}>
      <span className="flex items-center gap-1">
        <span>{label}</span>
        {required && <span className="text-danger select-none" aria-hidden="true">*</span>}
      </span>
      <div className="pl-connection-field-control">{children}</div>
      <span className="pl-connection-field-message">{message}</span>
    </label>
  );
}
