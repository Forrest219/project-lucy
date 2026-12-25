import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, Button, EmptyState, asyncStatus } from "../../components/ui";
import { apiGet } from "../../lib/apiClient";
import { PortalDegradedBanner, fetchMeProfile } from "./portalShared";

type AuditRow = {
  ts: string;
  tool: string;
  outcome: string;
  eval_mark: boolean | null;
  tables: string[] | null;
  token_hash_prefix: string | null;
  args_summary: string | null;
  args_truncated: boolean | null;
  args_note: string | null;
  reason: string | null;
};

type AuditPayload = {
  rows: AuditRow[];
  next_cursor: string | null;
};

function outcomeLabel(outcome: string): string {
  if (outcome === "allow") return "允许";
  if (outcome === "deny") return "拒绝";
  if (outcome === "error") return "错误";
  if (outcome === "budget_stop") return "预算停止";
  return "未知";
}

export function MeAudit() {
  const profileQuery = useQuery({ queryKey: ["me", "profile"], queryFn: fetchMeProfile });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tool, setTool] = useState("");
  const [outcome, setOutcome] = useState("");
  const [prefix, setPrefix] = useState("");
  const [applied, setApplied] = useState({ from: "", to: "", tool: "", outcome: "", prefix: "" });
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([]);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (applied.from) params.set("from", new Date(applied.from).toISOString());
    if (applied.to) params.set("to", new Date(applied.to).toISOString());
    if (applied.tool) params.set("tool", applied.tool);
    if (applied.outcome) params.set("outcome", applied.outcome);
    if (applied.prefix) params.set("token_hash_prefix", applied.prefix);
    params.set("limit", "50");
    if (cursor) params.set("cursor", cursor);
    return params.toString();
  }, [applied, cursor]);

  const query = useQuery({
    queryKey: ["me", "audit", queryString],
    queryFn: () => apiGet<AuditPayload>(`/api/me/audit?${queryString}`)
  });

  const rows = query.data?.rows ?? [];
  const hasFilters = Boolean(applied.from || applied.to || applied.tool || applied.outcome || applied.prefix);

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    setCursor(null);
    setCursorStack([]);
    setApplied({ from, to, tool: tool.trim(), outcome, prefix: prefix.trim() });
  }

  function resetFilters() {
    setFrom("");
    setTo("");
    setTool("");
    setOutcome("");
    setPrefix("");
    setApplied({ from: "", to: "", tool: "", outcome: "", prefix: "" });
    setCursor(null);
    setCursorStack([]);
  }

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="我的访问日志"
        description={
          <>
            只读查询当前绑定批次内本人凭证产生的 <span className="notranslate" translate="no">MCP</span> 调用。不含他人或其他批次记录。
          </>
        }
      />
      <PortalDegradedBanner reason={profileQuery.data?.degraded_reason} />

      <form className="pl-card grid gap-3 p-4 md:grid-cols-3" onSubmit={applyFilters}>
        <label className="grid gap-1 text-sm">
          开始时间
          <input className="pl-input" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          结束时间
          <input className="pl-input" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          工具
          <input className="pl-input notranslate" translate="no" value={tool} onChange={(e) => setTool(e.target.value)} placeholder="例如：lucy_query" />
        </label>
        <label className="grid gap-1 text-sm">
          结果
          <select className="pl-input" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">全部</option>
            <option value="allow">允许</option>
            <option value="deny">拒绝</option>
            <option value="error">错误</option>
            <option value="budget_stop">预算停止</option>
            <option value="unknown">未知</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="notranslate" translate="no">Token</span> 前缀
          <input
            className="pl-input notranslate"
            translate="no"
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="例如：sha256:0123456789ab"
          />
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit" variant="secondary">
            查询
          </Button>
          <Button type="button" variant="ghost" onClick={resetFilters}>
            重置筛选
          </Button>
        </div>
      </form>

      <AsyncRegion
        status={asyncStatus(query)}
        label="访问日志"
        error={query.error}
        onRetry={() => void query.refetch()}
        minHeight={240}
      >
        {rows.length === 0 ? (
          <EmptyState
            kind={hasFilters ? "no-match" : "no-data"}
            title={hasFilters ? "没有匹配的访问日志" : "尚无可归属的访问日志"}
            description={
              hasFilters
                ? "请调整筛选条件，或重置筛选后重试。"
                : "使用个人凭证发起调用后，本批记录会出现在这里。"
            }
            action={
              hasFilters ? (
                <Button variant="secondary" onClick={resetFilters}>
                  重置筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="pl-data-grid-frame">
              <div className="pl-data-grid-scroll">
                <table className="pl-data-grid pl-data-table w-full" data-testid="me-audit-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>工具</th>
                      <th>结果</th>
                      <th>评估标记</th>
                      <th>表</th>
                      <th>
                        <span className="notranslate" translate="no">Token</span> 前缀
                      </th>
                      <th>参数摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={`${row.ts}-${index}`}>
                        <td className="notranslate" translate="no">{row.ts}</td>
                        <td className="notranslate" translate="no">{row.tool}</td>
                        <td>{outcomeLabel(row.outcome)}</td>
                        <td>{row.eval_mark == null ? "未知" : row.eval_mark ? "是" : "否"}</td>
                        <td className="notranslate" translate="no">{row.tables?.join(", ") || row.reason || "—"}</td>
                        <td className="notranslate font-mono" translate="no">{row.token_hash_prefix || "—"}</td>
                        <td>
                          {row.args_summary || "—"}
                          {row.args_truncated ? `（已截断${row.args_note ? `：${row.args_note}` : ""}）` : ""}
                          {row.args_truncated == null && row.args_note ? `（${row.args_note}）` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                disabled={cursorStack.length === 0}
                onClick={() => {
                  const prev = cursorStack[cursorStack.length - 1] ?? null;
                  setCursorStack((stack) => stack.slice(0, -1));
                  setCursor(prev);
                }}
              >
                上一页
              </Button>
              <Button
                variant="secondary"
                disabled={!query.data?.next_cursor}
                onClick={() => {
                  setCursorStack((stack) => [...stack, cursor]);
                  setCursor(query.data?.next_cursor ?? null);
                }}
              >
                下一页
              </Button>
            </div>
          </>
        )}
      </AsyncRegion>
    </div>
  );
}
