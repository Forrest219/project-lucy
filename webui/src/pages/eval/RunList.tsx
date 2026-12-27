import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { apiGet, apiPost } from "../../lib/apiClient";
import { buildObjectDetailSearch } from "../../lib/objectDetail";
import type { EvalCase, EvalRun, EvalDomainInfo } from "../../lib/types";
import { PageHeader } from "../../components/PageHeader";
import {
  AsyncRegion,
  asyncStatus,
  DataGridShell,
  EmptyState,
  SortableTh,
  sortByDataGridState,
  useDataGridSortState
} from "../../components/ui";

type DomainsResponse = { domains: EvalDomainInfo[] };
type RunsResponse = { total: number; runs: EvalRun[] };
type CasesResponse = { cases: EvalCase[] };

const STATUS_LABELS: Record<string, string> = {
  queued: "等待中",
  running: "运行中",
  succeeded: "成功",
  failed: "失败",
  cancelled: "已取消"
};

const STATUS_CLASS: Record<string, string> = {
  queued: "pl-status-partial",
  running: "pl-status-partial",
  succeeded: "pl-status-done",
  failed: "pl-status-validation_failed",
  cancelled: "pl-status-not_started"
};

export function RunList() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlDomain = searchParams.get("domain") ?? "";

  // REQ-030-025 D6 / SC-10 — initialise the filter AND the trigger form from
  // the URL `?domain=` (e.g. links coming from the publish workbench).
  const [domain, setDomain] = useState(urlDomain);
  const [showTrigger, setShowTrigger] = useState(false);
  const [triggerForm, setTriggerForm] = useState({
    domain: urlDomain,
    caseSelectionMode: "all",
    selectedCaseId: "",
    ktxMcpUrl: "http://localhost:7878/mcp",
    triggerReason: ""
  });

  useEffect(() => {
    setDomain(urlDomain);
    setTriggerForm((prev) => (urlDomain ? { ...prev, domain: urlDomain } : prev));
  }, [urlDomain]);
  const [sortState, setSortState] = useDataGridSortState();

  const domainsQuery = useQuery({
    queryKey: ["eval", "domains"],
    queryFn: () => apiGet<DomainsResponse>("/api/eval/domains")
  });
  const domains = domainsQuery.data?.domains ?? [];
  const canTrigger = domainsQuery.isSuccess && domains.length > 0;
  const validTriggerDomain = canTrigger && domains.some((item) => item.domain === triggerForm.domain);

  const runsQuery = useQuery({
    queryKey: ["eval", "runs", domain],
    queryFn: () => apiGet<RunsResponse>(`/api/eval/runs${domain ? `?domain=${domain}` : ""}`)
  });
  const { data: runsData } = runsQuery;

  const { data: triggerCasesData } = useQuery({
    queryKey: ["eval", "cases", triggerForm.domain],
    queryFn: () => apiGet<CasesResponse>(`/api/eval/cases/${triggerForm.domain}`),
    enabled: showTrigger && validTriggerDomain
  });

  const triggerCases = triggerCasesData?.cases ?? [];

  const triggerMutation = useMutation({
    mutationFn: () => {
      const caseSelection = triggerForm.caseSelectionMode === "ids"
        ? { mode: "ids", ids: [triggerForm.selectedCaseId] }
        : { mode: triggerForm.caseSelectionMode };
      return apiPost<{ runId: number; status: string }>("/api/eval/runs", {
        domain: triggerForm.domain,
        caseSelection,
        ktxMcpUrl: triggerForm.ktxMcpUrl,
        triggerReason: triggerForm.triggerReason || undefined
      });
    },
    onSuccess: (data) => {
      toast.success(`Run #${data.runId} 已启动`);
      setShowTrigger(false);
      void qc.invalidateQueries({ queryKey: ["eval", "runs"] });
      navigate(`/eval/runs/${data.runId}`);
    },
    onError: (err) => {
      const code = (err as { code?: string }).code;
      if (code === "RUNNER_BUSY") {
        toast.error("当前已有 run 正在执行，请等待完成后再触发");
      } else if (code === "RUNNER_PRECHECK_FAILED") {
        toast.error(`Agent 预检失败：${(err as Error).message}`);
      } else if (code === "NO_CASES_SELECTED") {
        toast.error("上次成功运行中没有失败 case，未触发回归 run");
      } else {
        toast.error(`触发失败：${(err as Error).message}`);
      }
    }
  });

  const runs = runsData?.runs ?? [];
  const sortedRuns = useMemo(
    () =>
      sortByDataGridState(runs, sortState, (run, columnId) => {
        if (columnId === "id") return run.id;
        if (columnId === "passRate") return run.passRate ?? null;
        if (columnId === "startedAt") return run.startedAt;
        return null;
      }),
    [runs, sortState]
  );

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="运行历史"
        description="查看评测运行记录、通过率、结果明细与失败诊断。"
        actions={
          <button
            type="button"
            className="pl-btn pl-btn--ghost text-sm"
            disabled={!canTrigger}
            aria-describedby={canTrigger ? undefined : "eval-trigger-unavailable"}
            onClick={() => {
              setTriggerForm((p) => ({
                ...p,
                domain: domains.find((item) => item.domain === domain)?.domain ?? domains[0]?.domain ?? "",
                selectedCaseId: ""
              }));
              setShowTrigger(true);
            }}
          >
            服务器运行
          </button>
        }
      />

      {!canTrigger && (
        <div id="eval-trigger-unavailable">
          <AsyncRegion status={domainsQuery.status} label="评测域" error={domainsQuery.error}
            onRetry={() => void domainsQuery.refetch()}>
            <p className="pl-notice">暂无评测域。请先配置评测域，再使用「服务器运行」。</p>
          </AsyncRegion>
        </div>
      )}

      {/* Trigger dialog */}
      {showTrigger && canTrigger && (
        <div className="border border-border-default rounded p-5 grid gap-4 max-w-lg bg-bg-muted/30">
          <h2 className="font-medium">触发一次 <span className="notranslate" translate="no">Eval Run</span></h2>
          <div className="grid gap-1">
            <label className="text-sm font-medium">评测域 <span className="text-danger-strong">*</span></label>
            <select
              className="pl-input"
              data-testid="eval-runs-trigger-domain"
              value={triggerForm.domain}
              onChange={(e) => setTriggerForm((p) => ({ ...p, domain: e.target.value, selectedCaseId: "" }))}
            >
              <option value="">— 选择评测域 —</option>
              {domains.map((d) => (
                <option key={d.domain} value={d.domain} className="notranslate" translate="no">
                  {d.domain}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label className="text-sm font-medium">Case 选择</label>
            <select
              className="pl-input"
              value={triggerForm.caseSelectionMode}
              onChange={(e) => setTriggerForm((p) => ({ ...p, caseSelectionMode: e.target.value }))}
            >
              <option value="all">全部</option>
              <option value="ids">单个 Case</option>
              <option value="failed_in_last">上次失败回归</option>
            </select>
          </div>
          {triggerForm.caseSelectionMode === "ids" && (
            <div className="grid gap-1">
              <label className="text-sm font-medium">Case ID <span className="text-danger-strong">*</span></label>
              <select
                className="pl-input"
                value={triggerForm.selectedCaseId}
                onChange={(e) => setTriggerForm((p) => ({ ...p, selectedCaseId: e.target.value }))}
              >
                <option value="">— 选择 case —</option>
                {triggerCases.map((c) => (
                  <option key={c.id} value={c.id}>{c.id}</option>
                ))}
              </select>
            </div>
          )}
          <div className="grid gap-1">
            <label className="text-sm font-medium"><span className="notranslate" translate="no">KTX MCP</span> URL</label>
            <input
              className="pl-input"
              value={triggerForm.ktxMcpUrl}
              onChange={(e) => setTriggerForm((p) => ({ ...p, ktxMcpUrl: e.target.value }))}
            />
          </div>
          <div className="grid gap-1">
            <label className="text-sm font-medium">触发原因（备注）</label>
            <input
              className="pl-input"
              placeholder="例如：语义层 measure 公式更新后验证"
              value={triggerForm.triggerReason}
              onChange={(e) => setTriggerForm((p) => ({ ...p, triggerReason: e.target.value }))}
            />
          </div>
          <div className="flex gap-2 justify-end">
            <button type="button" className="pl-btn pl-btn--ghost text-sm" onClick={() => setShowTrigger(false)}>
              取消
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--primary text-sm"
              onClick={() => triggerMutation.mutate()}
              disabled={!validTriggerDomain || (triggerForm.caseSelectionMode === "ids" && !triggerForm.selectedCaseId) || triggerMutation.isPending}
            >
              {triggerMutation.isPending ? "启动中…" : "开始"}
            </button>
          </div>
        </div>
      )}

      {/* Filter */}
      <div className="flex gap-3">
        <select
          className="pl-input w-40"
          data-testid="eval-runs-domain-filter"
          value={domain}
          onChange={(e) => {
            const next = e.target.value;
            setDomain(next);
            const nextParams = new URLSearchParams(searchParams);
            if (next) nextParams.set("domain", next);
            else nextParams.delete("domain");
            setSearchParams(nextParams, { replace: true });
          }}
          aria-label="评测域"
        >
          <option value="">全部评测域</option>
          {domains.map((d) => (
            <option key={d.domain} value={d.domain} className="notranslate" translate="no">
              {d.domain}
            </option>
          ))}
        </select>
      </div>

      {/* Runs table */}
      <AsyncRegion
        status={asyncStatus(runsQuery)}
        label="评测运行"
        error={runsQuery.error}
        onRetry={() => void runsQuery.refetch()}
        minHeight={240}
      >
        {runs.length === 0 ? (
          <EmptyState
            kind={domain ? "no-match" : "no-data"}
            title="暂无 run 记录"
            description={
              domain
                ? "当前评测域筛选下没有运行记录。可清除筛选查看全部记录。"
                : canTrigger ? "还没有评测运行记录。可点击「服务器运行」开始一次评测。" : "还没有评测运行记录。"
            }
            data-testid="eval-runs-empty"
          />
        ) : (
          <DataGridShell
            stickyHeader
            data-testid="eval-runs-grid-frame"
            scrollTestId="eval-runs-grid-scroll"
            aria-label="评测运行表格，可滚动"
          >
            <table className="pl-data-grid pl-data-table w-full" data-testid="eval-runs-table">
              <thead>
                <tr>
                  <SortableTh columnId="id" sortState={sortState} onSortChange={setSortState} numeric>
                    Run ID
                  </SortableTh>
                  <th scope="col">评测域</th>
                  <th scope="col">状态</th>
                  <SortableTh
                    columnId="passRate"
                    sortState={sortState}
                    onSortChange={setSortState}
                    numeric
                  >
                    通过率
                  </SortableTh>
                  <SortableTh
                    columnId="startedAt"
                    sortState={sortState}
                    onSortChange={setSortState}
                    numeric
                  >
                    开始时间
                  </SortableTh>
                  <th scope="col">触发原因</th>
                </tr>
              </thead>
              <tbody>
                {sortedRuns.map((run) => (
                  <tr
                    key={run.id}
                    className="cursor-pointer"
                    onClick={() => navigate(`/eval/runs/${run.id}`)}
                  >
                    <td className="font-mono text-xs">
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums">#{run.id}</span>
                        <a
                          href={buildObjectDetailSearch({ kind: "evalRun", runId: run.id })}
                          className="pl-inline-link notranslate"
                          translate="no"
                          aria-label={`查看 Run #${run.id} 的对象详情`}
                          data-testid={`run-row-detail-${run.id}`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          查看详情
                        </a>
                      </div>
                    </td>
                    <td className="notranslate" translate="no">{run.domain}</td>
                    <td>
                      <span className={`pl-status-badge ${STATUS_CLASS[run.status] ?? "pl-status-partial"}`}>
                        {STATUS_LABELS[run.status] ?? run.status}
                      </span>
                    </td>
                    <td className="tabular-nums pl-data-grid-td--numeric">
                      {run.totalCases > 0
                        ? `${run.passCount}/${run.totalCases} (${Math.round((run.passRate ?? 0) * 100)}%)`
                        : "—"}
                    </td>
                    <td className="text-xs text-fg-muted whitespace-nowrap pl-data-grid-td--numeric">
                      {new Date(run.startedAt).toLocaleString("zh-CN")}
                    </td>
                    <td className="text-xs text-fg-muted max-w-xs truncate">
                      {run.triggerReason ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataGridShell>
        )}
      </AsyncRegion>
    </div>
  );
}
