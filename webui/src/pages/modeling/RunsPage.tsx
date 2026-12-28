import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "../../components/ui";
import { copyTextToClipboard } from "../../lib/clipboard";
import { useObservationCapabilities } from "./capabilities";
import { detailSchema, runsSchema, type Detail, type Run } from "./contracts";
import { List } from "./List";
import { labels, link, muted, ObservationPage, panel, Result, Status, ObservationHeader, sourceName, Updated, when } from "./shared";
import { TaskLogs } from "./TaskLogs";
import { useObservation } from "./useObservation";

function duration(ms: number | null) {
  return ms == null ? "未知" : ms < 1000 ? ms + " 毫秒" : (ms / 1000).toLocaleString("zh-CN") + " 秒";
}
function RunsList() {
  return <List<Run> resource="runs" schema={runsSchema} rowKey={r => r.run_id}
    columns={[
      { id: "product_id", header: "数据产品 / 版本", render: r => <><strong>{r.product_id}</strong>
        <div className={muted}>{r.revision_id ?? r.git_sha ?? "版本未知"}</div></> },
      { id: "start", header: "开始时间", render: r => <>{when(r.started_at ?? r.queued_at)}
        {!r.started_at && r.queued_at && <div className={muted}>排队时间</div>}</> },
      { id: "run", header: "环境 / 运行", render: r => <>{labels[r.environment]}<div className={muted}>{r.run_id}</div></> },
      { id: "duration", header: "耗时", render: r => duration(r.duration_ms) },
      { id: "state", header: "执行结果", render: r => <Status value={r.state} /> },
      { id: "blocker", header: "首个阻断项", render: r => r.failed_task_id ?? (r.state === "failed" ? "未知" : "—") }
    ]}
    notice={runs => {
      const target = runs.find(r => r.state === "failed");
      if (target) return { target,
        text: `${target.product_id} · ${target.run_id} 加工失败，${target.failed_task_id ? "首个阻断项为 " + target.failed_task_id : "首个阻断项未知"}。`,
        action: target.failed_task_id ? "定位失败步骤" : "查看运行摘要" };
    }}
    footer="按开始时间倒序，未开始的运行按排队时间排序。运行中耗时截至采集时刻。" />;
}

function Trace({ id }: { id: string }) {
  const [status, setStatus] = useState("");
  return <div className="flex flex-wrap gap-2 items-center">
    <span className={muted}>追踪号</span><code className="select-all break-all">{id}</code>
    <Button size="sm" onClick={async () => {
      const result = await copyTextToClipboard(id);
      setStatus(result.ok ? "已复制" : "复制失败，请手动选择追踪号。");
    }}>复制追踪号</Button>
    <span className={muted} role="status">{status}</span>
  </div>;
}

const eventLabels: Record<string, string> = {
  run_started: "运行开始", run_finished: "运行结束", task_started: "任务开始", task_finished: "任务结束",
  handoff: "交接", publish: "发布", activation: "版本生效", request: "问询"
};
const referenceLabels: Record<string, string> = {
  handoff_id: "交接单", job_id: "作业", product_id: "产品", revision_id: "版本", git_sha: "版本",
  activation_id: "生效记录", run_id: "运行", publish_id: "发布", batch_id: "批次"
};
function Events({ run, collected }: { run: Detail; collected: Record<string, string | null> }) {
  const { localActions } = useObservationCapabilities();
  const events = [...run.events].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  return <section className={panel}>
    <h2 className="font-semibold">关联事件</h2>
    {run.link_state === "missing_link" && <p className={muted}>部分引用缺失，仅展示可核验的关联记录。</p>}
    {run.link_state === "conflict" && <p className="text-warning-strong">关联证据存在冲突，请分别核对来源记录。</p>}
    <ol className="space-y-4">
      {events.map(e => <li key={e.source_kind + "/" + e.event_id} className="space-y-2 border-l-2 border-border-strong pl-4">
        <div className="flex flex-wrap gap-3 items-center">
          <strong>{Object.hasOwn(eventLabels, e.kind) ? eventLabels[e.kind] : e.kind}</strong>
          <span className={muted}>发生 {when(e.occurred_at)} · {sourceName(e.source_kind)} 采集 {when(collected[e.source_kind])}</span>
        </div>
        <div className="flex flex-wrap gap-3 break-all">
          {Object.entries(e.refs).map(([key, value]) => key === "batch_id" && localActions.includes("staging.read") && run.link_state === "verified"
            ? <Link key={key} className={link} to={`/publish/workbench?batch_id=${value}&product_id=${run.product_id}`}>批次 {value}</Link>
            : key === "handoff_id" && localActions.includes("audit.read") && run.link_state === "verified"
            ? <Link key={key} className={link} to={"/admin/audit?handoff_id=" + value}>交接单 {value}</Link>
            : <span key={key}><span className={muted}>{referenceLabels[key]}</span> {value}</span>)}
          {e.trace_id && <span><span className={muted}>追踪号</span> {e.trace_id}</span>}
        </div>
      </li>)}
    </ol>
    {!events.length && <p className={muted}>暂无可见事件。</p>}
  </section>;
}

function RunDetail({ runId }: { runId: string }) {
  const cap = useObservationCapabilities();
  const query = useObservation("/runs/" + runId, detailSchema);
  return <>
    <ObservationHeader title="运行详情" resource="runs" query={query}
      identity={query.data?.run_id === runId ? runId : undefined} />
    <Result query={query} label="运行详情" valid={r => r.run_id === runId}>{r => {
      const allowed = (action: string) => cap.actions.includes(action) && r.actions.includes(action);
      return <>
        <section className={panel}>
          <div className="flex justify-between gap-4 items-center">
            <h2 className="font-semibold">执行结果　<Status value={r.state} /></h2>
            {allowed("product.read") && <Link className={link} to={"/modeling/products/" + r.product_id}>查看数据产品 →</Link>}
          </div>
          <p>产品 {r.product_id} · 版本 {r.revision_id ?? r.git_sha ?? "未知"} · {labels[r.environment]} · {labels[r.trigger]} · 耗时 {duration(r.duration_ms)}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 items-center">
            <span className={muted}>开始 {when(r.started_at)} · 结束 {when(r.finished_at)} · 来源 {sourceName(r.source_kind)}</span>
            <Updated query={query} />
          </div>
          {r.state === "failed" && <p className="rounded-md bg-danger-soft px-3 py-2 text-danger-strong">
            本次加工失败。{r.failed_task_id ? `首个阻断项为 ${r.failed_task_id}。` : "未能确定首个阻断项。"}
            {r.environment === "sandbox" ? "沙箱结果不能代表生产状态。" : "请在数据产品中核对最新水位和发布状态。"}
          </p>}
          {r.trace_id && <Trace key={r.trace_id} id={r.trace_id} />}
        </section>
        <TaskLogs key={r.product_id + "/" + r.run_id} run={r} allowed={allowed("log.read")} />
        {allowed("events.read") && r.link_state !== "restricted" &&
          <Events run={r} collected={Object.fromEntries((query.sources ?? []).map(s => [s.source_kind, s.collected_at]))} />}
      </>;
    }}</Result>
  </>;
}
export default function RunsPage() {
  const { runId } = useParams();
  return <ObservationPage resource="runs" target={runId}>
    {runId ? <RunDetail runId={runId} /> : <RunsList />}
  </ObservationPage>;
}
