import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/apiClient";
import {
  deriveTemporarilyUnableToQueryMetric,
  type PolicyDegradeIssue
} from "../lib/policyDegradeMetric";
import type { PolicyRuntimeStatus } from "../lib/types";
import { MetricCard } from "./MetricCard";
import { PolicyDegradeIssueList } from "./PolicyDegradeBanner";
import { SideDrawer } from "./ui/SideDrawer";

type PolicyDegradeMetricProps = {
  rosterAgentIds: string[];
  agentNames: Record<string, string>;
};

/** Keep each Agent's reasons contiguous while preserving every original issue row. */
function groupLocalIssuesByAgent(issues: PolicyDegradeIssue[]): PolicyDegradeIssue[] {
  const grouped = new Map<string, PolicyDegradeIssue[]>();
  for (const issue of issues) {
    const existing = grouped.get(issue.agentId);
    if (existing) existing.push(issue);
    else grouped.set(issue.agentId, [issue]);
  }
  return Array.from(grouped.values()).flat();
}

/**
 * Agent 名册 Spec §5.1.1 — fixed fourth KPI for Agents temporarily unable to query.
 */
export function PolicyDegradeMetric({ rosterAgentIds, agentNames }: PolicyDegradeMetricProps) {
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["admin", "policy-runtime"],
    queryFn: () => apiGet<PolicyRuntimeStatus>("/api/admin/policy-runtime"),
    refetchInterval: 15_000,
    staleTime: 5_000,
    retry: false
  });

  const loading = query.data == null && !query.isError;
  const failed = query.isError;
  const metric =
    query.isSuccess && query.data
      ? deriveTemporarilyUnableToQueryMetric(query.data, rosterAgentIds)
      : null;
  const count = metric?.count ?? 0;
  const global = metric?.global ?? false;
  const mcpProxyCircuitOpen = query.data?.mcpProxyCircuitOpen === true;
  const showExpand = !failed && metric != null && (count > 0 || global);
  useEffect(() => { if (!showExpand) setOpen(false); }, [showExpand]);
  const tone = failed
    ? undefined
    : global
      ? "danger"
      : count === 0
        ? undefined
        : "warning";
  const subValue = global ? "全局降级，全部 Agent 受影响" : undefined;
  const issues = metric
    ? global
      ? metric.issues
      : groupLocalIssuesByAgent(metric.issues)
    : [];

  return (
    <div className="pl-policy-degrade-metric" data-testid="metric-temporarily-unable-to-query">
      <MetricCard
        label="本页暂时不能查数"
        labelText="本页暂时不能查数"
        value={loading ? "加载中" : failed ? "—" : count}
        state={failed ? "unavailable" : "ok"}
        unavailableReason="数据源不可用"
        help="因 EffectivePolicy 无法应用而暂停查数的本页 Agent 个数。本页筛选前计数，0 仅表示本页无此策略异常；全局降级时等于本页 Agent 总数。与「可用 Token／无可用 Token」不是同一个指标。"
        subValue={subValue}
        tone={tone}
        helpId="temporarily-unable-to-query-agents"
        testId="metric-temporarily-unable-to-query-card"
      />
      {mcpProxyCircuitOpen ? (
        <div
          className="pl-policy-degrade-notice pl-policy-degrade-circuit"
          role="alert"
          data-testid="policy-degrade-mcp-circuit-open"
        >
          <span className="notranslate" translate="no">MCP Proxy</span> 暂时不可用，请联系运维人员检查查数通道。
        </div>
      ) : null}
      {showExpand ? (
        <div className="pl-policy-degrade-metric-expand">
          <button
            type="button"
            className="pl-policy-degrade-metric-toggle"
            ref={opener}
            aria-expanded={open}
            aria-haspopup="dialog"
            data-testid="policy-degrade-metric-toggle"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "收起修复说明" : "查看修复说明"}
          </button>
          <SideDrawer
            returnFocusTo={opener}
            open={open}
            onClose={() => setOpen(false)}
            size="md"
            title="修复说明"
            data-testid="policy-degrade-metric-panel"
          >
            <div
              className={`pl-policy-degrade-notice pl-policy-degrade-metric-panel${global ? " pl-policy-degrade-metric-panel--danger" : ""}`}
              role="status"
            >
              <PolicyDegradeIssueList issues={issues} agentNames={agentNames} />
            </div>
          </SideDrawer>
        </div>
      ) : null}
    </div>
  );
}
