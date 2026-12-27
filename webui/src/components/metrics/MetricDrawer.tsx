import { useEffect, useMemo, useRef, useState } from "react";
import type { MetricAction } from "../../../shared/metric-actions";
import { ChevronDown, ChevronRight, Plus, Trash2, X } from "lucide-react";
import {
  suggestMetricName,
  MetricItemSchema,
  type MetricBindingStatus,
  type MetricGovernanceStatus,

  type MetricVerifiedQuery
} from "../../../shared/metric-schema";
import {
  type MetricRow,
  type MetricBindingOptions,
  type MetricDomainSummary,
  type MetricUpsertPayload
} from "../../lib/metrics-api";
import { userFacingApiErrorMessage } from "../../lib/apiClient";
import { Button, requestConfirm, SideDrawer, StatusPill } from "../ui";

export type MetricDrawerProps = {
  open: boolean;
  mode: "create" | "edit";
  metric: MetricRow | null;
  actions?: MetricAction[];
  onContextChange?: (domain:string,name:string) => void;
  domains: MetricDomainSummary[];
  bindingOptions: MetricBindingOptions | null;
  readOnly: boolean;
  onClose: () => void;
  onSave: (payload: MetricUpsertPayload, currentId?: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
};

const GOVERNANCE_LABELS: Record<MetricGovernanceStatus, string> = {
  draft: "草稿",
  certified: "已认证",
  deprecated: "已废弃"
};

const BINDING_LABELS: Record<MetricBindingStatus, string> = {
  unbound: "未绑表",
  partial: "部分绑定",
  bound: "已绑表"
};

export function MetricDrawer({
  open,
  mode,
  metric,
  actions,
  domains,
  bindingOptions,
  readOnly,
  onClose,
  onSave,
  onContextChange,
  onDelete
}: MetricDrawerProps) {
  // Section 1: 基础口径 (expanded by default)
  const [displayName, setDisplayName] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [domain, setDomain] = useState("");
  const [domainDisplayName, setDomainDisplayName] = useState("");
  const [owner, setOwner] = useState("");
  const [governanceStatus, setGovernanceStatus] = useState<MetricGovernanceStatus>("draft");
  const [synonyms, setSynonyms] = useState<string[]>([]);
  const [synonymInput, setSynonymInput] = useState("");
  const [description, setDescription] = useState("");
  const [businessFormula, setBusinessFormula] = useState("");
  const [unit, setUnit] = useState("");

  // Section 2: 表与语义绑定（可选）
  const [bindingExpanded, setBindingExpanded] = useState(false);
  const [bindingDirty, setBindingDirty] = useState(false);
  const [bindingStatus, setBindingStatus] = useState<MetricBindingStatus>("unbound");
  const [connection, setConnection] = useState("");
  const [source, setSource] = useState("");
  const [bindingMode, setBindingMode] = useState<"measure" | "expression">("measure");
  const [measureRef, setMeasureRef] = useState("");
  const [expressionSql, setExpressionSql] = useState("");
  const [defaultTimeDimension, setDefaultTimeDimension] = useState("");
  const [defaultSegments, setDefaultSegments] = useState<string[]>([]);
  const [allowedDimensions, setAllowedDimensions] = useState<string[]>([]);

  // Section 3: Agent 避坑与校验（可选）
  const [aiExpanded, setAiExpanded] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [caveatsText, setCaveatsText] = useState("");
  const [verifiedQueries, setVerifiedQueries] = useState<MetricVerifiedQuery[]>([]);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const initializedKey = useRef<string | null>(null);
  const generatedName = useRef("");
  const lastOwner = useRef("");
  const closePending = useRef(false);

  const can = (action: MetricAction) => !actions || actions.includes(action);
  const previousStatus = metric?.governance.status;
  const canRestore = previousStatus !== "deprecated" || can("restore");
  const fixedKey = mode === "edit" && !can("move");
  const restricted = metric?.binding_restricted === true;
  useEffect(() => {
    if (!open || !onContextChange || restricted || mode !== "create") return;
    const timer = setTimeout(() => onContextChange(domain.trim(),name.trim()),300);
    return () => clearTimeout(timer);
  },[open,onContextChange,domain,name,restricted,mode]);

  const effectiveBindingStatus: MetricBindingStatus = bindingStatus === "unbound"
    ? "unbound"
    : connection.trim() && source.trim() && (bindingMode === "measure" ? measureRef.trim() : expressionSql.trim())
      ? "bound"
      : "partial";

  useEffect(() => {
    if (!open) {
      initializedKey.current = null;
      return;
    }
    const nextKey = `${mode}:${metric?.id ?? "new"}`;
    // Refreshing domain options must not replace an in-progress form.
    if (initializedKey.current === nextKey) return;
    initializedKey.current = nextKey;
    setErrorMessage(null);
    setDirty(false);
    setBindingDirty(false);
    if (mode === "edit" && metric) {
      setDisplayName(metric.display_name);
      setName(metric.name);
      setNameTouched(true);
      setDomain(metric.domain);
      const matchedDomain = domains.find((d) => d.domain === metric.domain);
      setDomainDisplayName(matchedDomain?.display_name ?? "");
      setOwner(metric.governance.owner);
      setGovernanceStatus(metric.governance.status);
      setSynonyms(metric.synonyms ?? []);
      setSynonymInput("");
      setDescription(metric.description);
      setBusinessFormula(metric.business_formula ?? "");
      setUnit(metric.unit ?? "");

      const b = metric.binding;
      setBindingStatus(b.status);
      setConnection(b.connection ?? "");
      setSource(b.source ?? "");
      setMeasureRef(b.measure_ref ?? "");
      setExpressionSql(b.expression?.sql ?? "");
      setBindingMode(b.expression?.sql && !b.measure_ref ? "expression" : "measure");
      setDefaultTimeDimension(b.default_time_dimension ?? "");
      setDefaultSegments(b.default_segments ?? []);
      setAllowedDimensions(b.allowed_dimensions ?? []);
      setBindingExpanded(false);

      setInstructions(metric.ai_context?.instructions ?? "");
      setCaveatsText((metric.ai_context?.caveats ?? []).join("\n"));
      setVerifiedQueries(metric.verified_queries ?? []);
      setAiExpanded(false);
    } else {
      setDisplayName("");
      const seed = globalThis.crypto?.randomUUID?.()
        ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      generatedName.current = `metric_${seed.replaceAll("-", "").slice(0, 16)}`;
      setName("");
      setNameTouched(false);
      setDomain(domains[0]?.domain ?? "");
      setDomainDisplayName("");
      setOwner(lastOwner.current);
      setGovernanceStatus("draft");
      setSynonyms([]);
      setSynonymInput("");
      setDescription("");
      setBusinessFormula("");
      setUnit("");

      setBindingStatus("unbound");
      setConnection("");
      setSource("");
      setBindingMode("measure");
      setMeasureRef("");
      setExpressionSql("");
      setDefaultTimeDimension("");
      setDefaultSegments([]);
      setAllowedDimensions([]);
      setBindingExpanded(false);

      setInstructions("");
      setCaveatsText("");
      setVerifiedQueries([]);
      setAiExpanded(false);
    }
  }, [open, mode, metric, domains]);

  const selectedConnObj = useMemo(
    () => bindingOptions?.connections.find((c) => c.connection === connection) ?? null,
    [bindingOptions, connection]
  );

  const selectedSourceObj = useMemo(
    () => selectedConnObj?.sources.find((s) => s.source === source) ?? null,
    [selectedConnObj, source]
  );

  const handleDisplayNameChange = (value: string) => {
    setDisplayName(value);
    if (mode === "create" && !nameTouched) {
      const suggested = suggestMetricName(value, generatedName.current);
      if (suggested) setName(suggested);
    }
  };

  const handleAddSynonym = () => {
    const trimmed = synonymInput.trim();
    if (!trimmed) return;
    setDirty(true);
    if (!synonyms.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
      setSynonyms([...synonyms, trimmed]);
    }
    setSynonymInput("");
  };

  const clearBindingReferences = () => {
    setMeasureRef("");
    setExpressionSql("");
    setDefaultTimeDimension("");
    setDefaultSegments([]);
    setAllowedDimensions([]);
  };

  const handleSubmit = async () => {
    if (saving || deleting || readOnly) return;
    setErrorMessage(null);
    const trimmedDomain = domain.trim();
    const trimmedName = name.trim() || suggestMetricName(displayName, generatedName.current);
    if (!displayName.trim()) {
      setErrorMessage("请填写指标名称。");
      return;
    }
    if (!trimmedName) {
      setErrorMessage("请填写英文标识（如 gmv、order_count）。");
      return;
    }
    if (!trimmedDomain) {
      setErrorMessage("请填写或选择业务域（如 ecommerce、finance）。");
      return;
    }
    if (!owner.trim()) {
      setErrorMessage("请填写负责人。");
      return;
    }
    if (!description.trim()) {
      setErrorMessage("请填写口径说明。");
      return;
    }
    if (!restricted && bindingStatus !== "unbound" && (!connection.trim() || !source.trim())) {
      setErrorMessage("请选择数据源连接与语义源表，或关闭语义层绑定后保存纯文字口径。");
      setBindingExpanded(true);
      return;
    }

    const caveats = caveatsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const cleanedQueries = verifiedQueries
      .filter((q) => q.question.trim().length > 0)
      .map((q) => ({
        ...q,
        question: q.question.trim(),
        ...(q.eval_case_id?.trim() ? { eval_case_id: q.eval_case_id.trim() } : {})
      }));

    const payload: MetricUpsertPayload = {
      name: trimmedName,
      display_name: displayName.trim(),
      domain: trimmedDomain,
      ...(domainDisplayName.trim() ? { domain_display_name: domainDisplayName.trim() } : {}),
      synonyms: [...synonyms, ...(synonymInput.trim() ? [synonymInput.trim()] : [])],
      description: description.trim(),
      ...(businessFormula.trim() ? { business_formula: businessFormula.trim() } : {}),
      ...(unit.trim() ? { unit: unit.trim() } : {}),
      governance: {
        ...metric?.governance,
        status: governanceStatus,
        owner: owner.trim()
      },
      binding:
        mode === "edit" && metric && !bindingDirty
          ? metric.binding
          : effectiveBindingStatus === "unbound"
          ? { status: "unbound" }
          : {
              status: effectiveBindingStatus,
              ...(connection.trim() ? { connection: connection.trim() } : {}),
              ...(source.trim() ? { source: source.trim() } : {}),
              ...(effectiveBindingStatus === "bound" && bindingMode === "measure" && measureRef.trim()
                ? { measure_ref: measureRef.trim() }
                : {}),
              ...(effectiveBindingStatus === "bound" && bindingMode === "expression" && expressionSql.trim()
                ? { expression: { ...metric?.binding.expression, sql: expressionSql.trim() } }
                : {}),
              ...(defaultTimeDimension.trim()
                ? { default_time_dimension: defaultTimeDimension.trim() }
                : {}),
              ...(defaultSegments.length > 0 ? { default_segments: defaultSegments } : {}),
              ...(allowedDimensions.length > 0 ? { allowed_dimensions: allowedDimensions } : {})
            },
      ...(instructions.trim() || caveats.length > 0 || metric?.ai_context?.example_questions?.length
        ? {
            ai_context: {
              ...metric?.ai_context,
              instructions: instructions.trim() || undefined,
              caveats: caveats.length > 0 ? caveats : undefined
            }
          }
        : {}),
      ...(cleanedQueries.length > 0 ? { verified_queries: cleanedQueries } : {})
    };

    if (restricted) delete payload.binding;
    if (metric?.metric_type) payload.metric_type = metric.metric_type;
    if (metric?.datatype) payload.datatype = metric.datatype;
    if (metric?.format) payload.format = metric.format;
    const checked = MetricItemSchema.safeParse(payload);
    if (!checked.success) {
      setErrorMessage(checked.error.issues[0]?.message ?? "请检查指标信息后重试。");
      return;
    }

    setSaving(true);
    try {
      await onSave(payload, mode === "edit" ? metric?.id : undefined);
      lastOwner.current = owner.trim();
      setDirty(false);
      onClose();
    } catch (error) {
      setErrorMessage(userFacingApiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!metric || !onDelete) return;
    const confirmed = await requestConfirm({
      title: `删除指标「${metric.display_name}」？`,
      description: `删除后将从 ${metric.domain}.yaml 中移除指标 ${metric.id}，且不会删除其他指标或业务域配置。`,
      confirmLabel: "确认删除",
      tone: "danger"
    });
    if (!confirmed) return;
    setDeleting(true);
    setErrorMessage(null);
    try {
      await onDelete(metric.id);
      onClose();
    } catch (error) {
      setErrorMessage(userFacingApiErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const busy = saving || deleting;
  const requestClose = async () => {
    if (busy || closePending.current) return;
    closePending.current = true;
    try {
      if (!readOnly && dirty && !(await requestConfirm({
        title: "放弃未保存的指标修改？",
        description: "关闭后将放弃本次修改，已保存的指标不受影响。",
        confirmLabel: "放弃修改"
      }))) return;
      onClose();
    } finally {
      closePending.current = false;
    }
  };

  return (
    <SideDrawer
      open={open}
      onClose={() => { void requestClose(); }}
      closeDisabled={busy}
      size="lg"
      data-testid="metric-drawer"
      title={
        mode === "create"
          ? "新建指标"
          : readOnly
            ? `查看指标：${metric?.display_name ?? ""}`
            : `编辑指标：${metric?.display_name ?? ""}`
      }
      description={
        mode === "edit" && metric ? (
          <span className="inline-flex items-center gap-2">
            <code className="font-mono text-xs" translate="no">
              {metric.id}
            </code>
            <StatusPill
              tone={
                metric.governance.status === "certified"
                  ? "success"
                  : metric.governance.status === "deprecated"
                    ? "warning"
                    : "neutral"
              }
              size="xs"
            >
              {GOVERNANCE_LABELS[metric.governance.status]}
            </StatusPill>
            <StatusPill tone={effectiveBindingStatus === "bound" ? "success" : effectiveBindingStatus === "partial" ? "info" : "neutral"} size="xs">
              {restricted ? "来源范围未获授" : BINDING_LABELS[effectiveBindingStatus]}
            </StatusPill>
          </span>
        ) : (
          "先录入基础业务口径即可保存草稿，表与语义绑定可后续补充。"
        )
      }
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div>
            {mode === "edit" && !readOnly && onDelete ? (
              <Button
                variant="danger"
                size="sm"
                loading={deleting}
                disabled={busy}
                onClick={handleDelete}
                data-testid="metric-delete-btn"
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除指标
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void requestClose(); }}>
              {readOnly ? "关闭" : "取消"}
            </Button>
            {!readOnly ? (
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                disabled={busy}
                onClick={handleSubmit}
                data-testid="metric-save-btn"
              >
                {mode === "create" ? "保存指标" : "保存更改"}
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-5" onChangeCapture={() => { if (!readOnly) setDirty(true); }}>
        {errorMessage ? (
          <div
            role="alert"
            className="rounded-md border border-danger-strong/40 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
            data-testid="metric-drawer-error"
          >
            {errorMessage}
          </div>
        ) : null}

        {/* Section 1: 基础口径（默认展开） */}
        <section className="flex flex-col gap-3 rounded-lg border border-border-default bg-bg-surface p-4">
          <h2 className="text-sm font-semibold text-fg-default">1. 基础口径</h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
              <span>
                指标名称 <span className="text-danger-strong">*</span>
              </span>
              <input
                type="text"
                className="pl-input"
                value={displayName}
                disabled={readOnly}
                placeholder="例如：成交总额"
                onChange={(e) => handleDisplayNameChange(e.target.value)}
                data-testid="metric-input-display-name"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
              <span>
                英文标识（自动生成，可修改）
              </span>
              <input
                type="text"
                className="pl-input font-mono"
                translate="no"
                value={name}
                disabled={readOnly || fixedKey}
                placeholder="例如：gmv"
                onChange={(e) => {
                  setNameTouched(true);
                  setName(e.target.value);
                }}
                data-testid="metric-input-name"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
              <span>
                业务域 <span className="text-danger-strong">*</span>
              </span>
              <input
                type="text"
                list="metric-domain-suggestions"
                className="pl-input font-mono"
                translate="no"
                value={domain}
                disabled={readOnly || fixedKey}
                placeholder="例如：ecommerce"
                onChange={(e) => {
                  setDomain(e.target.value);
                  setDomainDisplayName(domains.find((item) => item.domain === e.target.value)?.display_name ?? "");
                }}
                data-testid="metric-input-domain"
              />
              <datalist id="metric-domain-suggestions">
                {domains.map((d) => (
                  <option key={d.domain} value={d.domain}>
                    {d.display_name}
                  </option>
                ))}
              </datalist>
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
              <span>
                负责人 <span className="text-danger-strong">*</span>
              </span>
              <input
                type="text"
                className="pl-input"
                value={owner}
                disabled={readOnly}
                placeholder="例如：张敏"
                onChange={(e) => setOwner(e.target.value)}
                data-testid="metric-input-owner"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
              <span>治理状态</span>
              <select
                className="pl-input"
                value={governanceStatus}
                disabled={readOnly}
                onChange={(e) => setGovernanceStatus(e.target.value as MetricGovernanceStatus)}
                data-testid="metric-input-status"
              >
                <option value="draft" disabled={!canRestore || previousStatus === "certified" && !can("uncertify")}>草稿</option>
                <option value="certified" disabled={!canRestore || previousStatus !== "certified" && !can("certify")}>已认证</option>
                <option value="deprecated" disabled={previousStatus !== "deprecated" && !can("deprecate")}>已废弃</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
              <span>单位（可选）</span>
              <input
                type="text"
                className="pl-input"
                value={unit}
                disabled={readOnly}
                placeholder="例如：元、%、次"
                onChange={(e) => setUnit(e.target.value)}
              />
            </label>
          </div>

          <div className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            <span>同义词（可选，便于业务搜索与问数识别）</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {synonyms.map((syn) => (
                <span
                  key={syn}
                  className="inline-flex items-center gap-1 rounded-pill bg-bg-muted px-2.5 py-0.5 text-xs text-fg-default"
                >
                  {syn}
                  {!readOnly ? (
                    <button
                      type="button"
                      className="text-fg-muted hover:text-fg-default"
                      aria-label={`移除同义词 ${syn}`}
                      onClick={() => { setDirty(true); setSynonyms(synonyms.filter((s) => s !== syn)); }}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  ) : null}
                </span>
              ))}
              {!readOnly ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    className="pl-input h-7 w-36 text-xs"
                    value={synonymInput}
                    placeholder="输入同义词后回车"
                    onChange={(e) => setSynonymInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddSynonym();
                      }
                    }}
                  />
                  <Button variant="secondary" size="sm" onClick={handleAddSynonym}>
                    添加
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            <span>
              口径说明 <span className="text-danger-strong">*</span>
            </span>
            <textarea
              className="pl-input min-h-20 py-2"
              value={description}
              disabled={readOnly}
              placeholder="清晰说明统计范围、剔除条件与时间基准…"
              onChange={(e) => setDescription(e.target.value)}
              data-testid="metric-input-description"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            <span>业务公式（可选）</span>
            <input
              type="text"
              className="pl-input"
              value={businessFormula}
              disabled={readOnly}
              placeholder="例如：已支付订单金额 - 已退款金额"
              onChange={(e) => setBusinessFormula(e.target.value)}
            />
          </label>
        </section>

        {/* Section 2: 表与语义绑定（可选，默认折叠） */}
        <section className="rounded-lg border border-border-default bg-bg-surface">
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-fg-default"
            onClick={() => setBindingExpanded((v) => !v)}
            aria-expanded={bindingExpanded}
            aria-controls="metric-binding-section"
            data-testid="metric-section-binding-toggle"
          >
            <span className="inline-flex items-center gap-2">
              {bindingExpanded ? (
                <ChevronDown className="h-4 w-4 text-fg-muted" />
              ) : (
                <ChevronRight className="h-4 w-4 text-fg-muted" />
              )}
              2. 表与语义绑定（可选）
            </span>
            <StatusPill
              tone={
                effectiveBindingStatus === "bound"
                  ? "success"
                  : effectiveBindingStatus === "partial"
                    ? "info"
                    : "neutral"
              }
              size="xs"
            >
              {restricted ? "来源范围未获授" : BINDING_LABELS[effectiveBindingStatus]}
            </StatusPill>
          </button>

          {bindingExpanded && !restricted && !can("binding.apply") && !readOnly && (
            <p className="p-4 text-sm text-fg-muted">未获授调整绑定的职责。仍可维护口径，调整来源请联系所有者。</p>
          )}
          {bindingExpanded && restricted ? (
            <p className="p-4 text-sm text-fg-muted">无权查看或修改来源。保存口径将保留原绑定。</p>
          ) : bindingExpanded ? (
            <fieldset disabled={!can("binding.apply")} id="metric-binding-section" className="flex flex-col gap-3 border-t border-border-default p-4" onChangeCapture={() => setBindingDirty(true)}>
              {bindingOptions?.degraded ? (
                <div className="rounded-md border border-warning-strong/40 bg-warning-soft px-3 py-2 text-xs text-warning-strong">
                  {bindingOptions.message ?? "语义层候选项暂不可用，仍可手填绑定信息或保存为未绑表草稿。"}
                </div>
              ) : null}

              <label className="inline-flex items-center gap-2 text-xs font-medium text-fg-default">
                <input
                  type="checkbox"
                  checked={bindingStatus !== "unbound"}
                  disabled={readOnly}
                  onChange={(e) => setBindingStatus(e.target.checked ? "partial" : "unbound")}
                  data-testid="metric-input-binding-status"
                />
                <span>绑定到语义层表</span>
              </label>

              {bindingStatus !== "unbound" ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                      <span>数据源连接（connection）</span>
                      {bindingOptions && bindingOptions.connections.length > 0 ? (
                        <select
                          className="pl-input font-mono"
                          translate="no"
                          value={connection}
                          disabled={readOnly}
                          onChange={(e) => {
                            setConnection(e.target.value);
                            setSource("");
                            clearBindingReferences();
                          }}
                          data-testid="metric-input-connection"
                        >
                          <option value="">请选择连接…</option>
                          {bindingOptions.connections.map((c) => (
                            <option key={c.connection} value={c.connection}>
                              {c.connection}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="pl-input font-mono"
                          translate="no"
                          value={connection}
                          disabled={readOnly}
                          placeholder="例如：pg_prod"
                          onChange={(e) => { setConnection(e.target.value); setSource(""); clearBindingReferences(); }}
                          data-testid="metric-input-connection"
                        />
                      )}
                    </label>

                    <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                      <span>语义源表（source）</span>
                      {selectedConnObj && selectedConnObj.sources.length > 0 ? (
                        <select
                          className="pl-input font-mono"
                          translate="no"
                          value={source}
                          disabled={readOnly}
                          onChange={(e) => {
                            setSource(e.target.value);
                            clearBindingReferences();
                          }}
                          data-testid="metric-input-source"
                        >
                          <option value="">请选择源表…</option>
                          {selectedConnObj.sources.map((s) => (
                            <option key={s.source} value={s.source}>
                              {s.source}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="pl-input font-mono"
                          translate="no"
                          value={source}
                          disabled={readOnly}
                          placeholder="例如：public.orders"
                          onChange={(e) => { setSource(e.target.value); clearBindingReferences(); }}
                          data-testid="metric-input-source"
                        />
                      )}
                    </label>
                  </div>

                    <div className="flex flex-col gap-3">
                      <div className="flex items-center gap-4 text-xs text-fg-default">
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="radio"
                            name="metric-binding-mode"
                            checked={bindingMode === "measure"}
                            disabled={readOnly}
                            onChange={() => setBindingMode("measure")}
                          />
                          引用语义层指标（measure_ref）
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="radio"
                            name="metric-binding-mode"
                            checked={bindingMode === "expression"}
                            disabled={readOnly}
                            onChange={() => setBindingMode("expression")}
                          />
                          自定义聚合 SQL（expression.sql）
                        </label>
                      </div>

                      {bindingMode === "measure" ? (
                        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                          <span>语义层指标（measure_ref）</span>
                          {selectedSourceObj && selectedSourceObj.measures.length > 0 ? (
                            <select
                              className="pl-input font-mono"
                              translate="no"
                              value={measureRef}
                              disabled={readOnly}
                              onChange={(e) => setMeasureRef(e.target.value)}
                              data-testid="metric-input-measure-ref"
                            >
                              <option value="">请选择语义指标…</option>
                              {selectedSourceObj.measures.map((m) => (
                                <option key={m.name} value={m.name}>
                                  {m.name}
                                  {m.description ? ` — ${m.description}` : ""}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              className="pl-input font-mono"
                              translate="no"
                              value={measureRef}
                              disabled={readOnly}
                              placeholder="例如：total_gmv"
                              onChange={(e) => setMeasureRef(e.target.value)}
                              data-testid="metric-input-measure-ref"
                            />
                          )}
                        </label>
                      ) : (
                        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                          <span>聚合 SQL 表达式（单语句，不含多语句分号）</span>
                          <textarea
                            className="pl-input min-h-16 py-2 font-mono text-xs"
                            translate="no"
                            value={expressionSql}
                            disabled={readOnly}
                            placeholder="例如：SUM(amount - refund_amount)"
                            onChange={(e) => setExpressionSql(e.target.value)}
                            data-testid="metric-input-expression-sql"
                          />
                        </label>
                      )}
                    </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                      <span>默认时间维度（可选）</span>
                      <input
                        type="text"
                        list="metric-time-dim-options"
                        className="pl-input font-mono"
                        translate="no"
                        value={defaultTimeDimension}
                        disabled={readOnly}
                        placeholder="例如：order_date"
                        onChange={(e) => setDefaultTimeDimension(e.target.value)}
                      />
                      <datalist id="metric-time-dim-options">
                        {(selectedSourceObj?.timeDimensions ?? []).map((col) => (
                          <option key={col} value={col} />
                        ))}
                      </datalist>
                    </label>

                    <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                      <span>默认过滤分群（逗号分隔，可选）</span>
                      <input
                        type="text"
                        className="pl-input font-mono"
                        translate="no"
                        value={defaultSegments.join(", ")}
                        disabled={readOnly}
                        placeholder="例如：paid_orders"
                        onChange={(e) =>
                          setDefaultSegments(
                            e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean)
                          )
                        }
                      />
                    </label>
                  </div>
                </>
              ) : null}
            </fieldset>
          ) : null}
        </section>

        {/* Section 3: Agent 避坑与校验（可选，默认折叠） */}
        <section className="rounded-lg border border-border-default bg-bg-surface">
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-fg-default"
            onClick={() => setAiExpanded((v) => !v)}
            aria-expanded={aiExpanded}
            aria-controls="metric-ai-section"
            data-testid="metric-section-ai-toggle"
          >
            <span className="notranslate inline-flex items-center gap-2" translate="no">
              {aiExpanded ? (
                <ChevronDown className="h-4 w-4 text-fg-muted" />
              ) : (
                <ChevronRight className="h-4 w-4 text-fg-muted" />
              )}
              3. Agent 避坑与校验（可选）
            </span>
            <span className="text-xs font-normal text-fg-muted">
              {verifiedQueries.length > 0 ? `${verifiedQueries.length} 条示例问法` : "选填"}
            </span>
          </button>

          {aiExpanded ? (
            <div id="metric-ai-section" className="flex flex-col gap-3 border-t border-border-default p-4">
              <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                <span className="notranslate" translate="no">Agent 问数说明（ai_context.instructions）</span>
                <textarea
                  className="pl-input notranslate min-h-16 py-2"
                  translate="no"
                  value={instructions}
                  disabled={readOnly}
                  placeholder="告诉 Agent 何时优先选用该指标、如何向用户解释口径差异…"
                  onChange={(e) => setInstructions(e.target.value)}
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
                <span>避坑提示（每行一条）</span>
                <textarea
                  className="pl-input min-h-16 py-2"
                  value={caveatsText}
                  disabled={readOnly}
                  placeholder="例如：不要与已发货金额混淆&#10;统计月度趋势时按支付时间而非下单时间"
                  onChange={(e) => setCaveatsText(e.target.value)}
                />
              </label>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-fg-muted">已验证问法（verified_queries）</span>
                  {!readOnly ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setDirty(true);
                        setVerifiedQueries([...verifiedQueries, { question: "", eval_case_id: "" }]);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加示例问法
                    </Button>
                  ) : null}
                </div>
                {verifiedQueries.map((vq, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_160px_auto]">
                    <input
                      type="text"
                      className="pl-input text-xs"
                      value={vq.question}
                      disabled={readOnly}
                      placeholder="示例业务提问，如：上月华东区成交总额是多少？"
                      onChange={(e) => {
                        const next = [...verifiedQueries];
                        next[idx] = { ...vq, question: e.target.value };
                        setVerifiedQueries(next);
                      }}
                    />
                    <input
                      type="text"
                      className="pl-input font-mono text-xs"
                      translate="no"
                      value={vq.eval_case_id ?? ""}
                      disabled={readOnly}
                      placeholder="关联评测用例 ID（选填）"
                      onChange={(e) => {
                        const next = [...verifiedQueries];
                        next[idx] = { ...vq, eval_case_id: e.target.value };
                        setVerifiedQueries(next);
                      }}
                    />
                    {!readOnly ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="删除示例问法"
                        onClick={() => {
                          setDirty(true);
                          setVerifiedQueries(verifiedQueries.filter((_, i) => i !== idx));
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </SideDrawer>
  );
}
