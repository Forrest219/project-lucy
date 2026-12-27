import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { JoinEvidence, JoinSuggestionList } from "../../../shared/join-suggestions";
import { ApiError, apiGet, apiPost } from "../../lib/apiClient";
import { RELATIONSHIP_LABELS } from "./join-utils";

const evidenceLabels: Record<JoinEvidence, string> = {
  foreign_key: "外键约束（高）", audit_sql: "审计高频关联（中）", naming: "字段命名匹配（低）", stored: "已保留候选"
};

type Props = { sourceUrl: string; sourceKey: readonly string[]; hasUnsavedChanges: boolean; onManual: () => void };

export function JoinSuggestions({ sourceUrl, sourceKey, hasUnsavedChanges, onManual }: Props) {
  const client = useQueryClient();
  const url = sourceUrl + "/join-suggestions";
  const queryKey = ["join-suggestions", sourceUrl];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiGet<JoinSuggestionList>(url, { signal }),
    retry: false,
    gcTime: 0
  });
  const decide = useMutation({
    mutationFn: ({ id, revision, action }: { id: string; revision: string; action: "accept" | "ignore" | "keep" }) =>
      apiPost<{ warning?: string }>(url + "/" + action, { id, revision }),
    retry: false,
    onSuccess: async (_, { action }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        ...(action === "accept" ? [client.invalidateQueries({ queryKey: sourceKey })] : [])
      ]);
    }
  });
  const blocked = decide.isPending || decide.isError || query.isFetching;
  const conflict = decide.error instanceof ApiError && decide.error.status === 409;
  const sharedYaml = decide.error instanceof ApiError && decide.error.code === "JOIN_SHARED_YAML";
  const refresh = () => {
    decide.reset();
    void query.refetch();
  };
  return (
    <section className="grid gap-2" aria-label="推荐关联">
      <p className="pl-panel-title">推荐关联</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="pl-notice">要手工配置，请导入含字段和关联的 <span translate="no" className="notranslate">Schema Manifest</span> 表片段。</span>
        <button type="button" className="pl-btn pl-btn--ghost pl-btn--sm" onClick={onManual}>手工配置关联</button>
      </div>
      {decide.isSuccess && (
        <p role="status" className="pl-notice">
          {decide.variables.action === "keep" ? "已保留为候选，尚未写入表结构。" :
            decide.variables.action === "ignore" ? "已忽略这条推荐。" :
            <>关联已保存，发布后生效。{decide.data.warning === "VERSION_SNAPSHOT_FAILED" && "版本快照未保存，请先核对配置。"}<Link className="pl-btn pl-btn--ghost pl-btn--sm" to="/review">前往发布工作台</Link></>}
        </p>
      )}
      {query.isError || decide.isError ? (
        <div role="alert" className="pl-notice">
          {sharedYaml ? "表结构包含共享引用，请改为手工配置关联。" : conflict ? "推荐已变化，请刷新后重新核对。" : "无法确认最新关联状态，请刷新并检查表配置。"}
          <button type="button" className="pl-btn pl-btn--ghost pl-btn--sm" onClick={refresh}>刷新关联</button>
        </div>
      ) : query.isPending ? <p role="status" className="pl-notice">正在核对表间关联…</p> : (
        <>
          {query.data.auditUnavailable && <p className="pl-notice">暂时无法读取历史关联，仅展示其他依据。</p>}
          {hasUnsavedChanges && <p className="pl-notice">当前表仍有未保存修改，请先保存或撤销后再采纳关联。</p>}
          {!query.data.suggestions.length && <p className="pl-notice">暂无待处理的推荐，请核对启用表和字段，或手工维护表结构。</p>}
          {query.data.suggestions.map(item => (
            <div key={item.id} className="pl-join-row">
              <div className="min-w-0">
                <strong translate="no" className="notranslate break-all">{item.targetSchema}.{item.target}</strong>
                <p translate="no" className="notranslate break-all">{item.sourceColumn} → {item.targetColumn}</p>
                <p className="pl-notice">{item.evidence.map(value => evidenceLabels[value]).join(" · ")}</p>
              </div>
              <div>
                <span>{item.relationship ? RELATIONSHIP_LABELS[item.relationship] : "关系待核对，请手工配置"}</span>
                {item.sampleBased && <p className="pl-notice">仅为样本推断，请核对唯一性。</p>}
                {item.fanOutRisk && <p className="pl-notice">重复汇总风险。若目标表中同一个键对应多行，请核对汇总粒度。</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                {!item.evidence.includes("stored") && (
                  <button type="button" className="pl-btn pl-btn--ghost pl-btn--sm"
                    disabled={blocked} onClick={() => decide.mutate({ id: item.id, revision: query.data.revision, action: "keep" })}>保留为候选</button>
                )}
                <button type="button" className="pl-btn pl-btn--ghost pl-btn--sm"
                  disabled={blocked} onClick={() => decide.mutate({ id: item.id, revision: query.data.revision, action: "ignore" })}>忽略</button>
                <button type="button" className="pl-btn pl-btn--primary pl-btn--sm"
                  disabled={blocked || hasUnsavedChanges || !item.relationship}
                  onClick={() => decide.mutate({ id: item.id, revision: query.data.revision, action: "accept" })}>采纳</button>
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
