import { useState } from "react";
import { Button, EmptyState } from "../../components/ui";
import { logSchema, type Detail, type Task } from "./contracts";
import { muted, Pager, panel, Result, Status, when } from "./shared";
import { useObservation } from "./useObservation";

function Logs({ run, task, attempt }: { run: Detail; task: Task; attempt: number }) {
  const [level, setLevel] = useState("all");
  const [cursors, setCursors] = useState<string[]>([]);
  const params = new URLSearchParams({ level, limit: "100" });
  if (cursors.length) params.set("cursor", cursors[cursors.length - 1]);
  const path = `/runs/${run.run_id}/tasks/${task.task_id}/attempts/${attempt}/logs?${params}`;
  const query = useObservation(path, logSchema, { manual: true, paged: true });
  return <>
    <div className="flex items-center justify-between gap-3">
      <select className="pl-input w-40" aria-label="日志级别" value={level}
        onChange={event => { setLevel(event.target.value); setCursors([]); }}>
        <option value="all">全部级别</option><option value="warn_error">警告和错误</option>
      </select>
      <Button size="sm" onClick={query.reload} loading={query.loading} disabled={!!query.error}>重读本页</Button>
    </div>
    <Result label="任务日志" query={query} reset={() => setCursors([])}
      valid={data => data.run_id === run.run_id && data.product_id === run.product_id && data.task_id === task.task_id
        && data.attempt === attempt && (level === "all" || data.entries.every(e => e.level !== "INFO"))}>
      {data => <>
        {data.entries.length ? <div className="max-h-96 overflow-auto rounded-md bg-terminal-bg p-4 font-mono text-xs leading-6 text-terminal-fg"
          role="region" tabIndex={0} aria-label="脱敏日志正文">
          {data.entries.map(entry => <div key={entry.position} className="break-all whitespace-pre-wrap">
            <time className="text-terminal-muted">{when(entry.timestamp)}</time>{" "}
            <strong>{entry.level}</strong>{" "}{entry.code}　<span>{entry.message}</span>
          </div>)}
        </div> : level === "all"
          ? <EmptyState kind="no-data" title="本次尝试暂无可见日志" />
          : <EmptyState kind="no-match" title="没有符合当前级别的日志"
              action={<Button size="sm" onClick={() => { setLevel("all"); setCursors([]); }}>查看全部级别</Button>} />}
        {data.truncated && <p className="text-xs text-warning-strong">本页部分消息已截断。</p>}
        <Pager logs cursors={cursors} setCursors={setCursors} next={query.page?.next_cursor} />
      </>}
    </Result>
  </>;
}

function latest(task: Task, failed: boolean) {
  return task.attempts.filter(a => !failed || a.state === "failed").sort((a, b) => b.attempt - a.attempt)[0];
}

function Attempts({ run, task, allowed }: { run: Detail; task: Task; allowed: boolean }) {
  const [selected, setSelected] = useState<number>();
  const attempt = selected ? task.attempts.find(a => a.attempt === selected) : latest(task, task.state === "failed");
  const availability = allowed ? attempt?.log_availability : "restricted";
  return <div className="space-y-3 min-w-0">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-semibold break-all">{task.label}　<code className={muted}>{task.task_id}</code></h3>
      {!!task.attempts.length && <select aria-label="任务尝试" className="pl-input w-40" value={attempt?.attempt ?? ""}
        onChange={event => setSelected(Number(event.target.value))}>
        {!attempt && <option value="">选择尝试</option>}
        {[...task.attempts].sort((a, b) => a.attempt - b.attempt).map(a =>
          <option key={a.attempt} value={a.attempt}>第 {a.attempt} 次尝试</option>)}
      </select>}
    </div>
    {attempt ? <>
      <div className="flex flex-wrap gap-2 items-center">
        <Status value={attempt.state} /><span className={muted}>开始 {when(attempt.started_at)} · 结束 {when(attempt.finished_at)}</span>
        <code>{attempt.reason_code}</code>
      </div>
      {availability === "available" ? <Logs key={attempt.attempt} run={run} task={task} attempt={attempt.attempt} />
        : <p role="status" className="rounded-md bg-bg-muted p-4">
          {availability === "restricted" ? "仅可查看运行摘要，请联系管理员申请日志读取权限。"
            : availability === "expired" ? "日志已过期。" : "本次尝试的日志暂不可用。"}
        </p>}
    </> : <p className={muted}>暂无可核验的尝试记录。</p>}
  </div>;
}

export function TaskLogs({ run, allowed }: { run: Detail; allowed: boolean }) {
  const [selected, setSelected] = useState<string>();
  const failed = run.tasks.find(t => t.task_id === run.failed_task_id && t.state === "failed" && latest(t, true)?.finished_at);
  const task = selected ? run.tasks.find(t => t.task_id === selected) : run.state === "failed" ? failed : run.tasks[0];
  return <section className={panel}>
    <div className="flex items-center justify-between border-b border-border-default pb-3">
      <h2 className="font-semibold">步骤与任务日志</h2>
      <span className={muted}>只读 · 日志内容已脱敏</span>
    </div>
    <div className="grid grid-cols-[minmax(12rem,1fr)_minmax(0,3fr)] gap-5">
      <div className="space-y-1 border-r border-border-default pr-3">
        {run.tasks.map((row, index) =>
          <Button key={row.task_id} variant={task === row ? "secondary" : "ghost"} aria-pressed={task === row}
            className="w-full h-auto justify-between gap-2 py-3" onClick={() => setSelected(row.task_id)}>
            <span className="min-w-0 break-all whitespace-normal text-left">{index + 1}. {row.label}</span>
            <Status value={row.state} />
          </Button>)}
      </div>
      {task ? <Attempts key={task.task_id} run={run} task={task} allowed={allowed} />
        : <p className={muted}>{run.state === "failed" ? "缺少首个阻断任务或最后失败尝试的证据，无法自动定位。" : "暂无可见的步骤记录。"}</p>}
    </div>
  </section>;
}
