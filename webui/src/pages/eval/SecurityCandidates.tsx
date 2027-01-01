import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "../../lib/apiClient";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, asyncStatus, EmptyState } from "../../components/ui";
import { ToolNameEvidence } from "../../components/ToolNameEvidence";
import {
  buildToolNameIndex,
  formatToolDisplay,
  type ToolNameIndex
} from "../../lib/mcpToolNames";
import type { McpToolsResponse, ToolDisplayProjection } from "../../lib/types";

type SecurityCandidate = {
  id: string;
  normalizedEvent: string;
  decisionReason: string;
  tool: string | null;
  /** REQ-0378 — additive server display projection when available. */
  toolDisplay?: ToolDisplayProjection;
  userId: string | null;
  roleIds: string[];
  tableRefs: string[];
  riskTier: "P0" | "P1";
  status: "candidate" | "accepted" | "rejected" | "promoted";
  redactionStatus: string;
  sourceTraceId: string | null;
};

/**
 * REQ-0378 — project one candidate's tool label from the server projection
 * (`toolDisplay`) or `/api/admin/mcp-tools` index. Unknown values stay verbatim
 * and carry the `未映射` indicator.
 */
function CandidateToolLabel({
  candidate,
  index,
  testId
}: {
  candidate: Pick<SecurityCandidate, "id" | "tool" | "toolDisplay">;
  index: ToolNameIndex;
  testId: string;
}) {
  if (candidate.toolDisplay) {
    return <ToolNameEvidence projection={candidate.toolDisplay} fallback={candidate.tool ?? ""} testId={testId} />;
  }
  const raw = candidate.tool ?? "";
  if (!raw) {
    return (
      <span className="text-xs text-fg-muted notranslate" translate="no" data-testid={testId}>
        unknown_tool
      </span>
    );
  }
  if (!index.hasCapabilityMetadata) {
    return (
      <span className="font-mono text-xs notranslate" translate="no" data-testid={testId}>
        {raw}
      </span>
    );
  }
  const display = formatToolDisplay(raw, index);
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1"
      data-testid={testId}
      data-evidence-state={display.isUnmapped ? "unmapped" : display.isLegacyAlias ? "legacy_mapped" : "verified"}
    >
      <span className="font-mono text-xs notranslate" translate="no">
        {display.primaryName}
      </span>
      {display.isUnmapped ? (
        <span className="pl-status-badge pl-status-partial">未映射</span>
      ) : display.isLegacyAlias ? (
        <span className="text-xs text-fg-muted">
          记录值{" "}
          <span className="font-mono notranslate" translate="no">
            {raw}
          </span>
        </span>
      ) : null}
    </span>
  );
}

type ExtractResponse = {
  scanned: number;
  inserted: number;
  rejected: number;
  duplicate: number;
};

const EXTRACT_LIMIT = 200;

type PreviewResponse = {
  candidateId: string;
  relPath: string;
  diff: string;
};

function statusLabel(status: SecurityCandidate["status"]): string {
  if (status === "candidate") return "待审定";
  if (status === "accepted") return "已接受";
  if (status === "promoted") return "已入库";
  return "已拒绝";
}

function statusClass(status: SecurityCandidate["status"]): string {
  if (status === "candidate") return "pl-status-partial";
  if (status === "accepted") return "pl-status-done";
  if (status === "promoted") return "pl-status-done";
  return "pl-status-validation_failed";
}

export function SecurityCandidates() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<SecurityCandidate | null>(null);
  const [reviewer, setReviewer] = useState("local-admin");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);

  const candidatesQuery = useQuery({
    queryKey: ["eval", "security-candidates"],
    queryFn: () => apiGet<{ candidates: SecurityCandidate[] }>("/api/eval/security-candidates")
  });
  const mcpToolsQuery = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiGet<McpToolsResponse>("/api/admin/mcp-tools"),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });
  const toolIndex = useMemo(
    () =>
      buildToolNameIndex(mcpToolsQuery.data?.tools ?? [], mcpToolsQuery.data?.capabilities, {
        mappingVersion: mcpToolsQuery.data?.mappingVersion ?? null,
        supportedToolModes: mcpToolsQuery.data?.supportedToolModes
      }),
    [mcpToolsQuery.data]
  );
  const { data } = candidatesQuery;
  const candidates = data?.candidates ?? [];

  const extractMutation = useMutation({
    mutationFn: () => apiPost<ExtractResponse>("/api/eval/security-candidates/extract", { limit: EXTRACT_LIMIT }),
    onSuccess: (result) => {
      toast.success(`已抽取 ${result.inserted} 个候选，拒绝 ${result.rejected} 个高风险日志`);
      void qc.invalidateQueries({ queryKey: ["eval", "security-candidates"] });
    },
    onError: (err) => toast.error(`抽取失败：${(err as Error).message}`)
  });

  const reviewMutation = useMutation({
    mutationFn: (candidate: SecurityCandidate) => apiPost<{ status: string }>(
      `/api/eval/security-candidates/${encodeURIComponent(candidate.id)}/review`,
      {
        decision: "accept",
        reviewer: { actorKind: "admin", actorId: reviewer, identityProvider: "local-admin" },
        permissionBoundaryConfirmed: true,
        expectedDenialConfirmed: true,
        businessContextConfirmed: true,
        note: "Reviewed from Admin Security Candidate page"
      }
    ),
    onSuccess: () => {
      toast.success("候选已审定");
      setPreview(null);
      void qc.invalidateQueries({ queryKey: ["eval", "security-candidates"] });
    },
    onError: (err) => toast.error(`审定失败：${(err as Error).message}`)
  });

  const previewMutation = useMutation({
    mutationFn: (candidate: SecurityCandidate) => apiPost<PreviewResponse>(
      `/api/eval/security-candidates/${encodeURIComponent(candidate.id)}/promote/preview`,
      {}
    ),
    onSuccess: (result) => setPreview(result),
    onError: (err) => toast.error(`生成 Diff 失败：${(err as Error).message}`)
  });

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="安全评测候选"
        description="从访问拒绝日志中提取权限与数据隔离场景，审定后转为安全评测用例。"
        actions={
          <button
            className="pl-btn pl-btn--primary text-sm"
            type="button"
            onClick={() => extractMutation.mutate()}
            disabled={extractMutation.isPending}
          >
            抽取候选
          </button>
        }
      />

      <div className="mt-6 grid gap-4 grid-cols-[minmax(0,1fr)_360px]">
        <AsyncRegion
          status={asyncStatus(candidatesQuery)}
          label="安全评测候选"
          error={candidatesQuery.error}
          onRetry={() => void candidatesQuery.refetch()}
          minHeight={320}
        >
          <section className="rounded-md border border-border-default bg-bg-surface">
            <div className="border-b border-border-default px-4 py-3 text-sm text-fg-muted">
              {candidates.length} 个候选
            </div>
            <div className="divide-y divide-border-default">
              {candidates.map((candidate) => (
                <button
                  className="block w-full px-4 py-3 text-left hover:bg-bg-muted"
                  key={candidate.id}
                  type="button"
                  onClick={() => {
                    setSelected(candidate);
                    setPreview(null);
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="pl-status-badge pl-status-validation_failed">{candidate.riskTier}</span>
                      <span className={`pl-status-badge ${statusClass(candidate.status)}`}>{statusLabel(candidate.status)}</span>
                    </div>
                    <CandidateToolLabel
                      candidate={candidate}
                      index={toolIndex}
                      testId={`security-candidate-tool-${candidate.id}`}
                    />
                  </div>
                  <div className="mt-2 line-clamp-2 text-sm text-fg-body">{candidate.normalizedEvent}</div>
                  <div className="mt-1 text-xs text-fg-muted notranslate" translate="no">{candidate.decisionReason}</div>
                </button>
              ))}
              {candidates.length === 0 ? (
                <EmptyState
                  kind="no-data"
                  className="m-4"
                  title="暂无安全评测候选"
                  description={`点击「抽取候选」可读取最近最多 ${EXTRACT_LIMIT} 条符合条件的访问拒绝记录。若仍为空，请到访问日志调整时间范围和结果筛选，核对拒绝记录。`}
                  data-testid="security-candidates-empty"
                />
              ) : null}
            </div>
          </section>
        </AsyncRegion>

        <aside className="rounded-md border border-border-default bg-bg-surface p-4">
          {selected ? (
            <div className="grid gap-4">
              <div>
                <div className="text-xs text-fg-muted">Candidate ID</div>
                <div className="mt-1 break-all font-mono text-xs notranslate" translate="no">{selected.id}</div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">证据摘要</div>
                <div className="mt-1 text-sm">{selected.normalizedEvent}</div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">工具</div>
                <div className="mt-1 text-sm">
                  <CandidateToolLabel
                    candidate={selected}
                    index={toolIndex}
                    testId="security-candidate-detail-tool"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-fg-muted notranslate" translate="no">Agent</div>
                  <div className="notranslate" translate="no">{selected.userId ?? "unknown"}</div>
                </div>
                <div>
                  <div className="text-xs text-fg-muted">Trace</div>
                  <div className="truncate notranslate" translate="no">{selected.sourceTraceId ?? "none"}</div>
                </div>
              </div>
              <label className="grid gap-1 text-sm">
                <span className="text-xs text-fg-muted">Reviewer</span>
                <input
                  className="rounded-md border border-border-default bg-bg-surface px-3 py-2"
                  value={reviewer}
                  onChange={(event) => setReviewer(event.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  className="rounded-md border border-border-default px-3 py-2 text-sm"
                  type="button"
                  onClick={() => reviewMutation.mutate(selected)}
                  disabled={reviewMutation.isPending || selected.status === "promoted"}
                >
                  审定接受
                </button>
                <button
                  className="rounded-md border border-border-default px-3 py-2 text-sm"
                  type="button"
                  onClick={() => previewMutation.mutate(selected)}
                  disabled={previewMutation.isPending}
                >
                  生成 Diff
                </button>
              </div>
              {preview ? (
                <div>
                  <div className="mb-2 text-xs text-fg-muted notranslate" translate="no">{preview.relPath}</div>
                  <pre className="max-h-80 overflow-auto rounded-md bg-bg-muted p-3 text-xs notranslate" translate="no">{preview.diff}</pre>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-fg-muted">选择候选后审定或生成 Diff</div>
          )}
        </aside>
      </div>
    </div>
  );
}
