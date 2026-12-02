/**
 * REQ-0130 — 行权限配置任务向导 UI（页内，不改导航）。
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { apiGet, apiPost } from "../../lib/apiClient";

type WizardStep = "who" | "table" | "values" | "confirm" | "done";

type AgentRow = { id: string; roles?: string[]; role?: string; constraints?: unknown[] };

type PreviewData = {
  roleId: string;
  agentRolesBefore: string[];
  agentRolesAfter: string[];
  confirmation: unknown;
  constraintsDisclosure?: boolean;
  constraints?: unknown[];
  toolsDefault?: string[];
  previewOk?: boolean;
};

type CommitData = {
  roleId: string;
  roleHref: string;
  deepLinks?: { role?: string; authorizationSummary?: string; rowPolicyView?: string };
  action?: string;
};

const REPLACE_LOCK =
  "将把该 Agent 的角色集合替换为仅新建的专用 Role";

export function RowPolicySetupWizard({
  open,
  onClose,
  prefill
}: {
  open: boolean;
  onClose: () => void;
  prefill?: { connectionId?: string; schema?: string; sourceName?: string };
}) {
  const [step, setStep] = useState<WizardStep>("who");
  const [agentId, setAgentId] = useState("");
  const [connectionId, setConnectionId] = useState(prefill?.connectionId ?? "");
  const [schema, setSchema] = useState(prefill?.schema ?? "");
  const [sourceName, setSourceName] = useState(prefill?.sourceName ?? "");
  const [field, setField] = useState("region");
  const [op, setOp] = useState<"eq" | "in">("eq");
  const [valueText, setValueText] = useState("");
  const [roleIdOverride, setRoleIdOverride] = useState("");
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [result, setResult] = useState<CommitData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const agentsQuery = useQuery({
    queryKey: ["row-policy-setup-wizard-agents"],
    enabled: open,
    queryFn: async () => {
      // apiGet unwraps `{ ok, data }` → `data`.
      const payload = await apiGet<{ agents?: AgentRow[] } | AgentRow[]>("/api/admin/agents");
      if (Array.isArray(payload)) return payload;
      if (payload && Array.isArray(payload.agents)) return payload.agents;
      return [] as AgentRow[];
    }
  });

  const candidatesQuery = useQuery({
    queryKey: ["row-policy-value-candidates", connectionId, schema, sourceName, field],
    enabled: open && step === "values" && Boolean(connectionId && schema && sourceName && field),
    queryFn: async () => {
      const qs = new URLSearchParams({ connectionId, schema, sourceName, field });
      return apiGet<{ unavailable?: boolean; message?: string; values?: string[] }>(
        `/api/admin/row-policy/value-candidates?${qs.toString()}`
      );
    }
  });

  const selectedAgent = useMemo(
    () => (agentsQuery.data ?? []).find((row) => row.id === agentId) ?? null,
    [agentsQuery.data, agentId]
  );

  const currentRoles = selectedAgent
    ? Array.isArray(selectedAgent.roles) && selectedAgent.roles.length > 0
      ? selectedAgent.roles
      : selectedAgent.role
        ? [selectedAgent.role]
        : []
    : [];

  const dryRunMutation = useMutation({
    mutationFn: async () => {
      const predicates =
        op === "eq"
          ? [{ field, op: "eq" as const, value: valueText.trim() }]
          : [
              {
                field,
                op: "in" as const,
                values: valueText
                  .split(/[,，]/)
                  .map((part) => part.trim())
                  .filter(Boolean)
              }
            ];
      return apiPost<PreviewData>("/api/admin/row-policy/setup-wizard", {
        dryRun: true,
        agentId,
        connectionId,
        schema,
        sourceName,
        roleId: roleIdOverride.trim() || undefined,
        predicates
      });
    },
    onSuccess: (data) => {
      if (!data.confirmation || data.previewOk === false) {
        setError("最终行约束预览未通过，请检查表与条件后重试");
        setPreview(null);
        return;
      }
      setPreview(data);
      setError(null);
      setStep("confirm");
    },
    onError: (err: Error) => setError(err.message)
  });

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!preview?.confirmation) {
        throw new Error("缺少行策略预览确认，请返回重试预览");
      }
      const predicates =
        op === "eq"
          ? [{ field, op: "eq" as const, value: valueText.trim() }]
          : [
              {
                field,
                op: "in" as const,
                values: valueText
                  .split(/[,，]/)
                  .map((part) => part.trim())
                  .filter(Boolean)
              }
            ];
      return apiPost<CommitData>("/api/admin/row-policy/setup-wizard", {
        dryRun: false,
        replaceRoles: true,
        agentId,
        connectionId,
        schema,
        sourceName,
        roleId: preview.roleId,
        predicates,
        rowPolicyConfirmation: preview.confirmation
      });
    },
    onSuccess: (data) => {
      setResult(data);
      setError(null);
      setStep("done");
    },
    onError: (err: Error) => setError(err.message)
  });

  if (!open) return null;

  const candidatesUnavailable = Boolean(candidatesQuery.data?.unavailable);
  const candidateValues = candidatesQuery.data?.values ?? [];

  return (
    <section
      className="grid gap-3 rounded border border-border-default bg-surface p-4"
      data-testid="row-policy-setup-wizard"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-medium">配置行权限</h2>
        <button type="button" className="text-xs underline" onClick={onClose} data-testid="row-policy-setup-wizard-close">
          关闭
        </button>
      </div>

      {error ? (
        <p className="text-sm text-warning-strong" role="status" data-testid="row-policy-setup-wizard-error">
          {error}
        </p>
      ) : null}

      {step === "who" ? (
        <div className="grid gap-2" data-testid="row-policy-setup-wizard-step-who">
          <label className="text-xs text-fg-muted notranslate" translate="no" htmlFor="rp-wizard-agent">
            谁（已有 Agent）
          </label>
          <select
            id="rp-wizard-agent"
            className="rounded border border-line bg-surface px-2 py-1 text-sm notranslate"
            translate="no"
            value={agentId}
            onChange={(event) => setAgentId(event.target.value)}
            data-testid="row-policy-setup-wizard-agent"
          >
            <option className="notranslate" translate="no" value="">
              请选择 Agent
            </option>
            {(agentsQuery.data ?? []).map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.id}
              </option>
            ))}
          </select>
          {agentId ? (
            <p className="text-xs text-fg-muted notranslate" translate="no" data-testid="row-policy-setup-wizard-roles-before">
              当前角色：{currentRoles.length > 0 ? currentRoles.join("、") : "（无）"}
            </p>
          ) : null}
          <p className="text-xs text-warning-strong notranslate" translate="no">
            {REPLACE_LOCK}
          </p>
          <button
            type="button"
            className="pl-btn pl-btn--primary justify-self-start text-sm"
            disabled={!agentId}
            onClick={() => setStep("table")}
          >
            下一步
          </button>
        </div>
      ) : null}

      {step === "table" ? (
        <div className="grid gap-2" data-testid="row-policy-setup-wizard-step-table">
          <label className="text-xs text-fg-muted" htmlFor="rp-wizard-connection">
            连接
          </label>
          <input
            id="rp-wizard-connection"
            className="rounded border border-line px-2 py-1 text-sm notranslate"
            translate="no"
            value={connectionId}
            onChange={(event) => setConnectionId(event.target.value)}
          />
          <label className="text-xs text-fg-muted notranslate" translate="no" htmlFor="rp-wizard-schema">
            Schema
          </label>
          <input
            id="rp-wizard-schema"
            className="rounded border border-line px-2 py-1 text-sm notranslate"
            translate="no"
            value={schema}
            onChange={(event) => setSchema(event.target.value)}
          />
          <label className="text-xs text-fg-muted" htmlFor="rp-wizard-source">
            表
          </label>
          <input
            id="rp-wizard-source"
            className="rounded border border-line px-2 py-1 text-sm notranslate"
            translate="no"
            value={sourceName}
            onChange={(event) => setSourceName(event.target.value)}
          />
          {!connectionId || !schema || !sourceName ? (
            <p
              className="text-xs text-fg-muted notranslate"
              translate="no"
              data-testid="row-policy-setup-wizard-table-empty"
            >
              未选表时须先填写连接、Schema 与表名。
            </p>
          ) : null}
          <div className="flex gap-2">
            <button type="button" className="pl-btn pl-btn--secondary text-sm" onClick={() => setStep("who")}>
              上一步
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--primary text-sm"
              disabled={!connectionId || !schema || !sourceName}
              onClick={() => setStep("values")}
            >
              下一步
            </button>
          </div>
        </div>
      ) : null}

      {step === "values" ? (
        <div className="grid gap-2" data-testid="row-policy-setup-wizard-step-values">
          <label className="text-xs text-fg-muted" htmlFor="rp-wizard-field">
            字段
          </label>
          <input
            id="rp-wizard-field"
            className="rounded border border-line px-2 py-1 text-sm notranslate"
            translate="no"
            value={field}
            onChange={(event) => setField(event.target.value)}
          />
          <label className="text-xs text-fg-muted" htmlFor="rp-wizard-op">
            条件
          </label>
          <select
            id="rp-wizard-op"
            className="rounded border border-line px-2 py-1 text-sm"
            value={op}
            onChange={(event) => setOp(event.target.value === "in" ? "in" : "eq")}
          >
            <option value="eq">等于</option>
            <option value="in">属于</option>
          </select>
          <label className="text-xs text-fg-muted" htmlFor="rp-wizard-value">
            取值{op === "in" ? "（逗号分隔）" : ""}
          </label>
          <input
            id="rp-wizard-value"
            className="rounded border border-line px-2 py-1 text-sm notranslate"
            translate="no"
            value={valueText}
            onChange={(event) => setValueText(event.target.value)}
            list="rp-wizard-value-list"
            data-testid="row-policy-setup-wizard-value"
          />
          <datalist id="rp-wizard-value-list">
            {candidateValues.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          {candidatesQuery.isPending ? (
            <p className="text-xs text-fg-muted" data-testid="row-policy-setup-wizard-candidates-loading">
              正在加载候选…
            </p>
          ) : null}
          {candidatesUnavailable ? (
            <p className="text-xs text-fg-muted" data-testid="row-policy-setup-wizard-candidates-unavailable">
              候选暂不可用，请手填
            </p>
          ) : null}
          <div className="flex gap-2">
            <button type="button" className="pl-btn pl-btn--secondary text-sm" onClick={() => setStep("table")}>
              上一步
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--primary text-sm"
              disabled={!field.trim() || !valueText.trim() || dryRunMutation.isPending}
              onClick={() => dryRunMutation.mutate()}
              data-testid="row-policy-setup-wizard-preview"
            >
              预览并确认
            </button>
          </div>
        </div>
      ) : null}

      {step === "confirm" && preview ? (
        <div className="grid gap-2" data-testid="row-policy-setup-wizard-step-confirm">
          <p
            className="text-sm text-warning-strong notranslate"
            translate="no"
            data-testid="row-policy-setup-wizard-replace-lock"
          >
            {REPLACE_LOCK}
          </p>
          <label className="text-xs text-fg-muted" htmlFor="rp-wizard-role-id">
            专用 Role id
          </label>
          <input
            id="rp-wizard-role-id"
            className="rounded border border-line px-2 py-1 text-sm notranslate"
            translate="no"
            value={roleIdOverride || preview.roleId}
            onChange={(event) => setRoleIdOverride(event.target.value)}
          />
          <p className="text-xs text-fg-muted notranslate" translate="no">
            表：{connectionId}/{schema}/{sourceName}
          </p>
          <p className="text-xs text-fg-muted notranslate" translate="no">
            条件：{field} {op === "eq" ? "等于" : "属于"} {valueText}
          </p>
          <p className="text-xs text-fg-muted notranslate" translate="no" data-testid="row-policy-setup-wizard-roles-diff">
            角色：{(preview.agentRolesBefore ?? []).join("、") || "（无）"} → {(preview.agentRolesAfter ?? []).join("、")}
          </p>
          {preview.constraintsDisclosure ? (
            <p
              className="text-xs text-warning-strong notranslate"
              translate="no"
              data-testid="row-policy-setup-wizard-constraints"
            >
              该 Agent 仍有个人行限制，将与 Role 行条件取交集（AND）。
            </p>
          ) : null}
          <p className="text-xs text-fg-muted notranslate" translate="no">
            预估行约束为角色级并集（不含目标 Agent 的 FinalRows digest）。
          </p>
          <div className="flex gap-2">
            <button type="button" className="pl-btn pl-btn--secondary text-sm" onClick={() => setStep("values")}>
              上一步
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--primary text-sm"
              disabled={commitMutation.isPending || !preview.confirmation}
              onClick={() => commitMutation.mutate()}
              data-testid="row-policy-setup-wizard-commit"
            >
              确认并落库
            </button>
          </div>
        </div>
      ) : null}

      {step === "done" && result ? (
        <div className="grid gap-2" data-testid="row-policy-setup-wizard-step-done">
          <p className="text-sm notranslate" translate="no" data-testid="row-policy-setup-wizard-success">
            已创建专用 Role 并更新 Agent 角色绑定
          </p>
          <p className="text-xs notranslate" translate="no">
            Role：{result.roleId}
          </p>
          <div className="flex flex-wrap gap-3 text-sm">
            <Link className="underline" to={result.roleHref} data-testid="row-policy-setup-wizard-role-link">
              打开 Role
            </Link>
            {result.deepLinks?.authorizationSummary ? (
              <Link className="underline" to={result.deepLinks.authorizationSummary}>
                授权摘要
              </Link>
            ) : null}
            {result.deepLinks?.rowPolicyView ? (
              <Link className="underline" to={result.deepLinks.rowPolicyView}>
                行权限视图
              </Link>
            ) : null}
          </div>
          <button type="button" className="pl-btn pl-btn--secondary justify-self-start text-sm" onClick={onClose}>
            完成
          </button>
        </div>
      ) : null}
    </section>
  );
}
