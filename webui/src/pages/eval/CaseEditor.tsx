import { useState } from "react";
import { stringify as yamlStringify } from "yaml";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ApiError, apiGet, apiPut, apiPost } from "../../lib/apiClient";
import type { EvalCase, EvalDomainInfo, ToolAssertion } from "../../lib/types";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion } from "../../components/ui";

type DomainsResponse = { domains: EvalDomainInfo[] };
type EditorMode = "edit" | "copy" | "new" | "invalid-copy";

function caseReadFailureReason(error: unknown, mode: "edit" | "copy", id: string): string {
  const label = mode === "copy" ? "复制源用例" : "评测用例";
  if (error instanceof ApiError) {
    if (
      error.httpStatus === 404 ||
      error.code === "CASE_NOT_FOUND" ||
      error.code === "NOT_FOUND"
    ) {
      return `未找到${label} ${id}，可能已被删除或 ID 无效。`;
    }
    if (error.httpStatus === 401 || error.httpStatus === 403) {
      return `没有权限读取${label} ${id}，请确认登录状态后重试。`;
    }
    const detail = error.message?.trim();
    if (detail && /[一-鿿]/.test(detail)) {
      return `读取${label} ${id} 失败：${detail}`;
    }
    return `读取${label} ${id} 失败，请稍后重试。`;
  }
  return `读取${label} ${id} 失败：网络请求未完成，请检查网络连接后重试。`;
}

function emptyCase(domain: string): EvalCase {
  return {
    id: "",
    case_type: "single_turn",
    question: "",
    domain,
    expected_source: "semantic_layer",
    expected_measures: [],
    sql_assertions: [],
    tool_assertions: [],
    result_assertions: [{ value_type: "scalar", compare_mode: "approx", data: {}, numeric_tolerance: 0.0001, check_schema: true }],
    snapshot_date: new Date().toISOString().slice(0, 10),
    notes: ""
  };
}

/**
 * Parse the comma-separated measure list. This is a **consumption point**
 * normalization — it must never be applied to the value the input box holds
 * (Spec §5.4 / INV-2 / SC-19).
 */
const KNOWN_TOOL_ASSERTION_TYPES = new Set([
  "required_tool",
  "forbidden_tool",
  "required_tool_input_regex",
  "forbidden_tool_input_regex",
  "max_total_tool_calls",
  "max_tool_calls",
  "max_repeated_tool_input",
  "max_tool_calls_by_input"
]);

const REGEX_TOOL_ASSERTION_TYPES = new Set([
  "required_tool_input_regex",
  "forbidden_tool_input_regex"
]);

/**
 * REQ-030-025 D7 / SC-11 — client-side pre-validation for the regex selection
 * assertions. The server save validation remains the authoritative boundary.
 */
export function validateToolAssertionsForEditor(assertions: readonly ToolAssertion[] | undefined): string[] {
  const problems: string[] = [];
  (assertions ?? []).forEach((raw, index) => {
    const assertion = raw as unknown as Record<string, unknown>;
    const type = typeof assertion.type === "string" ? assertion.type : "";
    const label = `工具断言 #${index + 1}（${type || "未知"}）`;
    if (!KNOWN_TOOL_ASSERTION_TYPES.has(type)) {
      problems.push(`${label}: 不支持的工具断言类型`);
      return;
    }
    if (REGEX_TOOL_ASSERTION_TYPES.has(type)) {
      if (Object.prototype.hasOwnProperty.call(assertion, "tool")) {
        problems.push(`${label}: regex 断言不得声明 tool 字段`);
      }
      if (Object.prototype.hasOwnProperty.call(assertion, "pattern")) {
        problems.push(`${label}: 不支持 pattern 字段，请使用 value`);
      }
      const value = assertion.value;
      if (typeof value !== "string" || value.trim() === "") {
        problems.push(`${label}: value 不能为空`);
      } else {
        try {
          new RegExp(value, "i");
        } catch {
          problems.push(`${label}: value 不是合法正则`);
        }
      }
    }
  });
  return problems;
}

function parseMeasureList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function CaseEditor() {
  const { domain = "", caseId } = useParams<{ domain: string; caseId?: string }>();
  const [searchParams] = useSearchParams();
  const copyParamPresent = searchParams.has("copyFrom");
  const copyFromRaw = searchParams.get("copyFrom") ?? "";
  const copyFrom = copyFromRaw.trim();
  const isNew = !caseId || caseId === "new";
  const mode: EditorMode = !isNew
    ? "edit"
    : copyParamPresent
      ? copyFrom
        ? "copy"
        : "invalid-copy"
      : "new";
  const sourceId = mode === "copy" ? copyFrom : mode === "edit" ? (caseId ?? "") : "";
  const targetKey = JSON.stringify([mode, domain, sourceId]);
  const navigate = useNavigate();
  const sourceQuery = useQuery({
    retry: false,
    queryKey: ["eval", "case", domain, sourceId],
    queryFn: () => apiGet<EvalCase>(`/api/eval/cases/${encodeURIComponent(domain)}/${encodeURIComponent(sourceId)}`),
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: (mode === "edit" || mode === "copy") && Boolean(domain) && Boolean(sourceId)
  });
  const sourceData = sourceQuery.data;

  const backToCases = () => navigate(`/eval/cases/${domain}`);

  if (mode === "invalid-copy") {
    return (
      <div className="pl-page-stack">
        <PageHeader title="新建评测用例" />
        <section className="pl-notice" role="alert">
          <p>复制源参数为空，无法确定要复制的用例。请返回评测用例列表重新选择。</p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="pl-btn pl-btn--secondary text-sm"
              onClick={backToCases}
            >
              返回评测用例
            </button>
          </div>
        </section>
      </div>
    );
  }

  if ((mode === "edit" || mode === "copy") && (sourceQuery.isError || (sourceQuery.isSuccess && sourceData?.id !== sourceId))) {
    return (
      <div className="pl-page-stack">
        <PageHeader title={mode === "copy" ? "新建评测用例" : caseId ?? "评测用例"} />
        <section className="pl-notice" role="alert">
          <p>{sourceQuery.isError ? caseReadFailureReason(sourceQuery.error, mode, sourceId) : "读取结果与所选用例不一致，请重试。"}</p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="pl-btn pl-btn--secondary text-sm"
              onClick={backToCases}
            >
              返回评测用例
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--secondary text-sm"
              disabled={sourceQuery.isFetching}
              onClick={() => void sourceQuery.refetch()}
            >
              重试
            </button>
          </div>
        </section>
      </div>
    );
  }

  // A cached response must not enable writes before this visit has read the source.
  if (mode !== "new" && (!sourceQuery.isFetchedAfterMount || !sourceData)) {
    return <AsyncRegion status="pending" label="评测用例" minHeight={320} />;
  }
  return <CaseForm key={targetKey} domain={domain} caseId={caseId} isNew={isNew}
    initial={mode === "new" ? emptyCase(domain) : mode === "copy"
      ? { ...sourceData!, id: `${sourceId}-copy` } : sourceData!} />;
}

function CaseForm({ domain, caseId, isNew, initial }: {
  domain: string;
  caseId?: string;
  isNew: boolean;
  initial: EvalCase;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState(initial);
  const [diffPreview, setDiffPreview] = useState<{ diff: string; proposedYaml: string } | null>(null);
  const [activeTab, setActiveTab] = useState<"meta" | "question" | "sql" | "tool" | "result" | "advanced" | "yaml" | "raw">("meta");
  const [rawText, setRawText] = useState("");
  const [rawError, setRawError] = useState<string | null>(null);
  /**
   * ★ 伴生缺陷 C-2（Spec §5.4）：期望指标的**原文 draft**。
   * 旧写法把 `form.expected_measures.join(", ")` 直接绑给输入框，onChange 里
   * 立刻 split/trim/filter 再写回 ⇒ state ≠ DOM 值 ⇒ React 回写 node.value
   * ⇒ IME 组合可被打断；且用户键入的 `", "` 会被立即抹掉。
   * 现在：受控输入框绑定原文 draft，解析值只用于下游；提交前再解析。
   * `null` 表示「还没被用户编辑过」，此时显示服务端返回的期望指标。
   */
  const [expectedMeasuresDraft, setExpectedMeasuresDraft] = useState<string | null>(null);
  const expectedMeasuresText =
    expectedMeasuresDraft ?? (form.expected_measures ?? []).join(", ");

  const saveMutation = useMutation({
    mutationFn: async (dryRun: boolean) => {
      if (!form.question?.trim()) {
        throw new Error("问法不能为空");
      }
      const toolProblems = validateToolAssertionsForEditor(form.tool_assertions);
      if (toolProblems.length > 0) {
        throw new Error(toolProblems.join("；"));
      }
      // 提交前再解析一次原文 draft（Spec §5.4）。
      const payload: EvalCase = {
        ...form,
        expected_measures: parseMeasureList(expectedMeasuresText)
      };
      if (isNew) {
        return apiPost<{ diff?: string; proposedYaml?: string; written?: boolean }>(
          `/api/eval/cases/${domain}`,
          { dryRun, case: payload }
        );
      }
      return apiPut<{ diff?: string; proposedYaml?: string; written?: boolean }>(
        `/api/eval/cases/${domain}/${caseId}`,
        { dryRun, case: payload }
      );
    },
    onSuccess: (data, dryRun) => {
      if (isNew) {
        if (dryRun) {
          const result = data as { diff?: string; proposedYaml?: string };
          setDiffPreview({ diff: result.diff ?? "", proposedYaml: result.proposedYaml ?? "" });
        } else {
          toast.success("Case 已创建");
          setDiffPreview(null);
          void qc.invalidateQueries({ queryKey: ["eval", "cases", domain] });
          navigate(`/eval/cases/${domain}`);
        }
        return;
      }
      if (dryRun) {
        const result = data as { diff?: string; proposedYaml?: string };
        setDiffPreview({ diff: result.diff ?? "", proposedYaml: result.proposedYaml ?? "" });
      } else {
        toast.success("Case 已保存");
        setDiffPreview(null);
        void qc.invalidateQueries({ queryKey: ["eval", "cases", domain] });
        void qc.invalidateQueries({ queryKey: ["eval", "case", domain, caseId] });
      }
    },
    onError: (err) => toast.error(`保存失败：${(err as Error).message}`)
  });

  const field = (key: keyof EvalCase) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
  };

  const tabs = [
    { key: "meta", label: "元数据" },
    { key: "question", label: "问题 & 期望" },
    { key: "sql", label: "SQL 断言" },
    { key: "tool", label: "工具断言" },
    { key: "result", label: "结果断言" },
    { key: "advanced", label: "关联 & 上下文" },
    { key: "yaml", label: "YAML 预览" },
    { key: "raw", label: "Raw JSON" }
  ] as const;

  return (
    <div className="pl-page-stack">
      <PageHeader
        title={isNew ? "新建评测用例" : form.id}
        backAction={
          <button
            type="button"
            className="pl-page-header-back"
            onClick={() => navigate(`/eval/cases/${domain}`)}
          >
            ‹ 返回评测用例
          </button>
        }
        actions={
          <>
            {!isNew && (
              <button
                type="button"
                className="pl-btn pl-btn--ghost text-sm"
                onClick={() => navigate(`/eval/cases/${domain}/new?copyFrom=${encodeURIComponent(form.id)}`)}
                disabled={saveMutation.isPending}
              >
                复制
              </button>
            )}
            <button
              type="button"
              className="pl-btn pl-btn--ghost text-sm"
              onClick={() => saveMutation.mutate(true)}
              disabled={saveMutation.isPending}
            >
              预览 Diff
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--primary text-sm"
              onClick={() => saveMutation.mutate(false)}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? "保存中…" : "保存"}
            </button>
          </>
        }
      />

      {/* Diff preview */}
      {diffPreview && (
        <div className="border border-border-default rounded p-4 grid gap-3">
          <div className="flex items-center justify-between">
            <span className="font-medium text-sm">变更预览</span>
            <div className="flex gap-2">
              <button
                type="button"
                className="pl-btn pl-btn--ghost text-sm"
                onClick={() => setDiffPreview(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="pl-btn pl-btn--primary text-sm"
                onClick={() => saveMutation.mutate(false)}
              >
                确认写入
              </button>
            </div>
          </div>
          <pre className="text-xs font-mono bg-bg-muted p-3 rounded overflow-x-auto whitespace-pre-wrap">
            {diffPreview.diff || "(无变更)"}
          </pre>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 border-b border-border-default">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`px-4 py-2 text-sm ${activeTab === t.key ? "border-b-2 border-fg font-medium" : "text-fg-muted hover:text-fg"}`}
            onClick={() => {
              if (t.key === "raw") {
                setRawText(JSON.stringify(form, null, 2));
                setRawError(null);
              }
              setActiveTab(t.key);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4">
        {activeTab === "meta" && (
          <div className="grid gap-4 max-w-lg">
            <div className="grid gap-1">
              <label className="text-sm font-medium">Case ID {isNew && <span className="text-danger-strong">*</span>}</label>
              <input className="pl-input" value={form.id} onChange={field("id")} placeholder="superstore-discount-001" readOnly={!isNew} />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">case_type</label>
              <select className="pl-input" value={form.case_type} onChange={field("case_type")}>
                <option value="single_turn">single_turn</option>
                <option value="multi_turn">multi_turn</option>
              </select>
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">评测域（只读）</label>
              <input className="pl-input opacity-60 notranslate" translate="no" value={domain} readOnly />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">skill_version</label>
              <input className="pl-input" value={form.skill_version ?? ""} onChange={field("skill_version")} placeholder="v1.0" />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">semantic_version</label>
              <input className="pl-input" value={form.semantic_version ?? ""} onChange={field("semantic_version")} placeholder="v1.0" />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">model_id</label>
              <input className="pl-input" value={form.model_id ?? ""} onChange={field("model_id")} placeholder="claude-sonnet-4-6" />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">snapshot_date</label>
              <input className="pl-input" type="date" value={form.snapshot_date ?? ""} onChange={field("snapshot_date")} />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">coverage</label>
              <select className="pl-input" value={form.coverage ?? ""} onChange={field("coverage")}>
                <option value="">— 未设置 —</option>
                <option value="basic">basic</option>
                <option value="anti_pattern">anti_pattern</option>
                <option value="edge">edge</option>
                <option value="fallback">fallback</option>
                <option value="multi_turn">multi_turn</option>
                <option value="path">path</option>
              </select>
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">notes</label>
              <textarea className="pl-input min-h-[80px]" value={form.notes ?? ""} onChange={field("notes")} />
            </div>
          </div>
        )}

        {activeTab === "question" && (
          <div className="grid gap-4 max-w-lg">
            <div className="grid gap-1">
              <label className="text-sm font-medium">question <span className="text-danger-strong">*</span></label>
              <textarea className="pl-input min-h-[80px]" value={form.question ?? ""} onChange={field("question")} />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">expected_source</label>
              <select className="pl-input" value={form.expected_source ?? "semantic_layer"} onChange={field("expected_source")}>
                <option value="semantic_layer">semantic_layer</option>
                <option value="raw_sql_fallback">raw_sql_fallback</option>
              </select>
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">expected_measures（逗号分隔）</label>
              <input
                className="pl-input"
                value={expectedMeasuresText}
                onChange={(e) => {
                  const raw = e.target.value;
                  setExpectedMeasuresDraft(raw);
                  setForm((p) => ({ ...p, expected_measures: parseMeasureList(raw) }));
                }}
                placeholder="weighted_discount, profit_margin"
              />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">截止日期</label>
              <select
                className="pl-input"
                value={form.as_of_binding?.kind ?? ""}
                onChange={(e) => setForm((p) => ({
                  ...p,
                  as_of_binding: e.target.value
                    ? { kind: e.target.value as "yesterday" | "this_month" | "business_period", period: p.as_of_binding?.period }
                    : undefined
                }))}
              >
                <option value="">— 未绑定 —</option>
                <option value="yesterday">昨天</option>
                <option value="this_month">本月截至截止日期</option>
                <option value="business_period">业务期间</option>
              </select>
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">粒度（逗号分隔）</label>
              <input
                className="pl-input"
                value={(form.executable?.grain ?? []).join(", ")}
                onChange={(e) => setForm((p) => ({
                  ...p,
                  executable: {
                    required_measures: p.executable?.required_measures ?? p.expected_measures ?? [],
                    grain: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                    required_columns: p.executable?.required_columns ?? [],
                    required_filters: p.executable?.required_filters ?? [],
                    reconciliation: p.executable?.reconciliation
                  }
                }))}
              />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">必须出现的列（逗号分隔）</label>
              <input
                className="pl-input"
                value={(form.executable?.required_columns ?? []).join(", ")}
                onChange={(e) => setForm((p) => ({
                  ...p,
                  executable: {
                    required_measures: p.executable?.required_measures ?? p.expected_measures ?? [],
                    grain: p.executable?.grain ?? [],
                    required_columns: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                    required_filters: p.executable?.required_filters ?? [],
                    reconciliation: p.executable?.reconciliation
                  }
                }))}
              />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">条件字段（逗号分隔）</label>
              <input
                className="pl-input"
                value={(form.executable?.required_filters ?? []).map((item) => item.field).join(", ")}
                onChange={(e) => setForm((p) => ({
                  ...p,
                  executable: {
                    required_measures: p.executable?.required_measures ?? p.expected_measures ?? [],
                    grain: p.executable?.grain ?? [],
                    required_columns: p.executable?.required_columns ?? [],
                    required_filters: e.target.value.split(",").map((s) => s.trim()).filter(Boolean).map((field) => ({ field, bind: "case_value" as const })),
                    reconciliation: p.executable?.reconciliation
                  }
                }))}
              />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">业务指标（逗号分隔）</label>
              <input
                className="pl-input"
                value={(form.executable?.required_measures ?? []).join(", ")}
                onChange={(e) => {
                  const required_measures = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
                  setForm((p) => ({
                    ...p,
                    expected_measures: required_measures,
                    executable: {
                      required_measures,
                      grain: p.executable?.grain ?? [],
                      required_columns: p.executable?.required_columns ?? [],
                      required_filters: p.executable?.required_filters ?? [],
                      reconciliation: p.executable?.reconciliation
                    }
                  }));
                }}
              />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">勾稽（左侧指标 = 右侧指标）</label>
              <input
                className="pl-input"
                placeholder="sales, revenue"
                value={form.executable?.reconciliation?.[0] ? `${form.executable.reconciliation[0].left.measures[0] ?? ""}, ${form.executable.reconciliation[0].right.measures[0] ?? ""}` : ""}
                onChange={(e) => {
                  const [left, right] = e.target.value.split(",").map((s) => s.trim());
                  setForm((p) => ({
                    ...p,
                    executable: {
                      required_measures: p.executable?.required_measures ?? p.expected_measures ?? [],
                      grain: p.executable?.grain ?? [],
                      required_columns: p.executable?.required_columns ?? [],
                      required_filters: p.executable?.required_filters ?? [],
                      reconciliation: left && right ? [{
                        id: "sum-equals",
                        left: { measures: [left], grain: p.executable?.grain ?? [] },
                        right: { measures: [right], grain: [] },
                        relation: "sum_equals"
                      }] : undefined
                    }
                  }));
                }}
              />
            </div>
            {form.review_status === "needs_review" && (
              <button
                type="button"
                className="pl-btn pl-btn--ghost text-sm justify-self-start"
                onClick={() => {
                  void apiPost(`/api/eval/cases/${domain}/${form.id}/confirm-review`, {}).then(() => {
                    setForm((p) => ({ ...p, review_status: "active" }));
                    toast.success("已确认，用例回到通过率");
                  });
                }}
              >
                确认复核
              </button>
            )}
            <div className="grid gap-1">
              <label className="text-sm font-medium">linked_quiz_questions（逗号分隔）</label>
              <input
                className="pl-input"
                value={(form.linked_quiz_questions ?? []).join(", ")}
                onChange={(e) => setForm((p) => ({
                  ...p,
                  linked_quiz_questions: e.target.value.split(",").map((s) => s.trim()).filter(Boolean)
                }))}
                placeholder="Q1, Q6"
              />
            </div>
          </div>
        )}

        {activeTab === "sql" && (
          <div className="grid gap-4">
            <p className="text-sm text-fg-muted">SQL 断言列表（type / value / reason）</p>
            {(form.sql_assertions ?? []).map((assertion, idx) => (
              <div key={idx} className="border border-border-default rounded p-4 grid gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">断言 #{idx + 1}</span>
                  <button
                    type="button"
                    className="pl-btn pl-btn--danger-ghost text-xs"
                    onClick={() => setForm((p) => ({ ...p, sql_assertions: (p.sql_assertions ?? []).filter((_, i) => i !== idx) }))}
                  >
                    删除
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">type</label>
                    <select
                      className="pl-input text-sm"
                      value={assertion.type}
                      onChange={(e) => {
                        const updated = [...(form.sql_assertions ?? [])];
                        updated[idx] = { ...updated[idx], type: e.target.value as typeof assertion.type };
                        setForm((p) => ({ ...p, sql_assertions: updated }));
                      }}
                    >
                      <option value="measure_lineage">measure_lineage</option>
                      <option value="required_ast">required_ast</option>
                      <option value="forbidden_ast">forbidden_ast</option>
                      <option value="required_sql_pattern">required_sql_pattern</option>
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">normalize</label>
                    <input
                      type="checkbox"
                      className="mt-2"
                      checked={assertion.normalize ?? false}
                      onChange={(e) => {
                        const updated = [...(form.sql_assertions ?? [])];
                        updated[idx] = { ...updated[idx], normalize: e.target.checked };
                        setForm((p) => ({ ...p, sql_assertions: updated }));
                      }}
                    />
                  </div>
                </div>
                <div className="grid gap-1">
                  <label className="text-xs font-medium">value</label>
                  <input
                    className="pl-input text-sm font-mono"
                    value={assertion.value}
                    onChange={(e) => {
                      const updated = [...(form.sql_assertions ?? [])];
                      updated[idx] = { ...updated[idx], value: e.target.value };
                      setForm((p) => ({ ...p, sql_assertions: updated }));
                    }}
                  />
                </div>
                <div className="grid gap-1">
                  <label className="text-xs font-medium">reason</label>
                  <input
                    className="pl-input text-sm"
                    value={assertion.reason}
                    onChange={(e) => {
                      const updated = [...(form.sql_assertions ?? [])];
                      updated[idx] = { ...updated[idx], reason: e.target.value };
                      setForm((p) => ({ ...p, sql_assertions: updated }));
                    }}
                  />
                </div>
              </div>
            ))}
            <button
              type="button"
              className="pl-btn pl-btn--ghost text-sm"
              onClick={() => setForm((p) => ({
                ...p,
                sql_assertions: [...(p.sql_assertions ?? []), { type: "measure_lineage", value: "", normalize: true, reason: "" }]
              }))}
            >
              + 增加 SQL 断言
            </button>
          </div>
        )}

        {activeTab === "tool" && (
          <div className="grid gap-4">
            <p className="text-sm text-fg-muted">
              工具断言：选表正则可编辑{" "}
              <span className="notranslate" translate="no">required_tool_input_regex</span> /{" "}
              <span className="notranslate" translate="no">forbidden_tool_input_regex</span>
              （value 必须为非空合法正则，且不得写 tool 字段）；其它类型只读保留、保存时原样带回。
            </p>
            {(form.tool_assertions ?? []).map((assertion, idx) => {
              const editable = REGEX_TOOL_ASSERTION_TYPES.has(assertion.type);
              if (!editable) {
                return (
                  <div
                    key={idx}
                    className="border border-border-default rounded p-4 grid gap-2"
                    data-testid={`tool-assertion-readonly-${idx}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">断言 #{idx + 1}</span>
                      <span className="text-xs text-fg-muted">本条不支持编辑该断言类型，请在 YAML / Raw JSON 中编辑</span>
                    </div>
                    <p className="text-xs text-fg-muted notranslate" translate="no">{assertion.type}</p>
                  </div>
                );
              }
              return (
                <div
                  key={idx}
                  className="border border-border-default rounded p-4 grid gap-3"
                  data-testid={`tool-assertion-${idx}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">断言 #{idx + 1}</span>
                    <button
                      type="button"
                      className="pl-btn pl-btn--danger-ghost text-xs"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          tool_assertions: (p.tool_assertions ?? []).filter((_, i) => i !== idx)
                        }))
                      }
                    >
                      删除
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1">
                      <label className="text-xs font-medium">type</label>
                      <select
                        className="pl-input text-sm notranslate"
                        translate="no"
                        data-testid={`tool-assertion-type-${idx}`}
                        value={assertion.type}
                        onChange={(e) => {
                          const updated = [...(form.tool_assertions ?? [])];
                          updated[idx] = {
                            ...updated[idx],
                            type: e.target.value as ToolAssertion["type"]
                          };
                          setForm((p) => ({ ...p, tool_assertions: updated }));
                        }}
                      >
                        <option value="required_tool_input_regex">required_tool_input_regex</option>
                        <option value="forbidden_tool_input_regex">forbidden_tool_input_regex</option>
                      </select>
                    </div>
                    <div className="grid gap-1">
                      <label className="text-xs font-medium">value</label>
                      <input
                        className="pl-input text-sm font-mono notranslate"
                        translate="no"
                        data-testid={`tool-assertion-value-${idx}`}
                        value={typeof assertion.value === "string" ? assertion.value : String(assertion.value ?? "")}
                        placeholder="例如 fact_asset_count"
                        onChange={(e) => {
                          const updated = [...(form.tool_assertions ?? [])];
                          updated[idx] = { ...updated[idx], value: e.target.value };
                          setForm((p) => ({ ...p, tool_assertions: updated }));
                        }}
                      />
                    </div>
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">reason</label>
                    <input
                      className="pl-input text-sm"
                      data-testid={`tool-assertion-reason-${idx}`}
                      value={assertion.reason ?? ""}
                      onChange={(e) => {
                        const updated = [...(form.tool_assertions ?? [])];
                        updated[idx] = { ...updated[idx], reason: e.target.value };
                        setForm((p) => ({ ...p, tool_assertions: updated }));
                      }}
                    />
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              className="pl-btn pl-btn--ghost text-sm"
              data-testid="add-tool-assertion"
              onClick={() =>
                setForm((p) => ({
                  ...p,
                  tool_assertions: [
                    ...(p.tool_assertions ?? []),
                    { type: "required_tool_input_regex", value: "", reason: "" }
                  ]
                }))
              }
            >
              + 增加工具断言
            </button>
          </div>
        )}

        {activeTab === "result" && (
          <div className="grid gap-4">
            <p className="text-sm text-fg-muted">结果断言列表</p>
            {(form.result_assertions ?? []).map((assertion, idx) => (
              <div key={idx} className="border border-border-default rounded p-4 grid gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">断言 #{idx + 1}</span>
                  <button
                    type="button"
                    className="pl-btn pl-btn--danger-ghost text-xs"
                    onClick={() => setForm((p) => ({ ...p, result_assertions: (p.result_assertions ?? []).filter((_, i) => i !== idx) }))}
                  >
                    删除
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">value_type</label>
                    <select
                      className="pl-input text-sm"
                      value={assertion.value_type}
                      onChange={(e) => {
                        const updated = [...(form.result_assertions ?? [])];
                        updated[idx] = { ...updated[idx], value_type: e.target.value as typeof assertion.value_type };
                        setForm((p) => ({ ...p, result_assertions: updated }));
                      }}
                    >
                      <option value="scalar">scalar</option>
                      <option value="dataframe">dataframe</option>
                      <option value="text">text</option>
                      <option value="empty_result">empty_result</option>
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">compare_mode</label>
                    <select
                      className="pl-input text-sm"
                      value={assertion.compare_mode ?? "approx"}
                      onChange={(e) => {
                        const updated = [...(form.result_assertions ?? [])];
                        updated[idx] = { ...updated[idx], compare_mode: e.target.value };
                        setForm((p) => ({ ...p, result_assertions: updated }));
                      }}
                    >
                      <option value="exact">exact</option>
                      <option value="approx">approx</option>
                      <option value="schema_only">schema_only</option>
                      <option value="checksum">checksum</option>
                      <option value="subset">subset</option>
                      <option value="unordered_rows">unordered_rows</option>
                    </select>
                  </div>
                </div>
                {assertion.value_type !== "empty_result" && (
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">data (JSON)</label>
                    <textarea
                      className="pl-input font-mono text-xs min-h-[80px]"
                      value={typeof assertion.data === "object" ? JSON.stringify(assertion.data, null, 2) : String(assertion.data ?? "")}
                      onChange={(e) => {
                        const updated = [...(form.result_assertions ?? [])];
                        try {
                          updated[idx] = { ...updated[idx], data: JSON.parse(e.target.value) };
                        } catch {
                          // keep raw string during editing
                        }
                        setForm((p) => ({ ...p, result_assertions: updated }));
                      }}
                    />
                  </div>
                )}
                {assertion.compare_mode === "approx" && (
                  <div className="grid gap-1">
                    <label className="text-xs font-medium">numeric_tolerance</label>
                    <input
                      className="pl-input text-sm"
                      type="number"
                      step="0.0001"
                      value={assertion.numeric_tolerance ?? 0.0001}
                      onChange={(e) => {
                        const updated = [...(form.result_assertions ?? [])];
                        updated[idx] = { ...updated[idx], numeric_tolerance: parseFloat(e.target.value) };
                        setForm((p) => ({ ...p, result_assertions: updated }));
                      }}
                    />
                  </div>
                )}
              </div>
            ))}
            <button
              type="button"
              className="pl-btn pl-btn--ghost text-sm"
              onClick={() => setForm((p) => ({
                ...p,
                result_assertions: [
                  ...(p.result_assertions ?? []),
                  { value_type: "scalar", compare_mode: "approx", data: {}, numeric_tolerance: 0.0001, check_schema: true }
                ]
              }))}
            >
              + 增加结果断言
            </button>
          </div>
        )}

        {activeTab === "advanced" && (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <label className="text-sm font-medium">turns (JSON)</label>
              <textarea
                className="pl-input font-mono text-xs min-h-[140px]"
                value={JSON.stringify(form.turns ?? [], null, 2)}
                onChange={(e) => {
                  try {
                    const turns = JSON.parse(e.target.value) as unknown[];
                    setForm((p) => ({ ...p, turns }));
                  } catch {
                    // keep last valid value
                  }
                }}
              />
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium">context_assertions (JSON)</label>
              <textarea
                className="pl-input font-mono text-xs min-h-[120px]"
                value={JSON.stringify(form.context_assertions ?? {}, null, 2)}
                onChange={(e) => {
                  try {
                    const context_assertions = JSON.parse(e.target.value);
                    setForm((p) => ({ ...p, context_assertions }));
                  } catch {
                    // keep last valid value
                  }
                }}
              />
            </div>
          </div>
        )}

        {activeTab === "yaml" && (
          <div className="grid gap-2">
            <p className="text-sm text-fg-muted">当前表单对应的 YAML 序列化（预览，不可直接编辑）</p>
            <pre className="text-xs font-mono bg-bg-muted p-4 rounded overflow-x-auto whitespace-pre-wrap">
              {yamlStringify(form)}
            </pre>
          </div>
        )}

        {activeTab === "raw" && (
          <div className="grid gap-2">
            <p className="text-sm text-fg-muted">编辑完整 EvalCase JSON；用于保留或修改表单尚未建模的字段。</p>
            {rawError && <div className="text-sm text-danger-strong">{rawError}</div>}
            <textarea
              className="pl-input font-mono text-xs min-h-[420px]"
              value={rawText}
              onChange={(e) => {
                const next = e.target.value;
                setRawText(next);
                try {
                  const parsed = JSON.parse(next) as EvalCase;
                  setForm(parsed);
                  setRawError(null);
                } catch (error) {
                  setRawError((error as Error).message);
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
