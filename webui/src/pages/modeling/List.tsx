import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { CircleAlert } from "lucide-react";
import type { z } from "zod";
import { Button, DataGrid, EmptyState, MetricCard, type DataGridColumn } from "../../components/ui";
import { listMemory, useObservationCapabilities } from "./capabilities";
import { id } from "./contracts";
import { labels, link, muted, ObservationHeader, Updated, Pager, Result } from "./shared";
import { useObservation } from "./useObservation";

const exact: Record<string, string> = {
  product_id: "产品号", run_id: "运行号", handoff_id: "交接单号", trace_id: "追踪号", job_id: "作业号", revision_id: "版本号"
};
const environments = ["production", "sandbox", "unknown"];
const states = ["failed", "running", "succeeded", "queued", "cancelled", "skipped", "unknown"];
const freshness = ["fresh", "stale_warn", "stale_error", "unknown"];
type Filters = Record<string, string>;
function initial(search: string, products: boolean) {
  const params = new URLSearchParams(search);
  const result: Filters = {};
  for (const [key, value] of params) {
    const valid = products
      ? (key === "handoff_id" && id.safeParse(value).success) || (key === "freshness_state" && freshness.includes(value))
      : (Object.hasOwn(exact, key) && id.safeParse(value).success)
        || (key === "environment" && environments.includes(value)) || (key === "state" && states.includes(value));
    if (valid) result[key] = value;
  }
  return result;
}

function FiltersForm({ products, filters, apply }: {
  products: boolean; filters: Filters; apply: (filters: Filters) => void;
}) {
  const [draft, setDraft] = useState(filters);
  const [error, setError] = useState("");
  const [field, setField] = useState(Object.keys(exact).find(key => filters[key]) ?? "product_id");
  function control(key: string) {
    return { value: draft[key] ?? "", onChange: (event: { target: { value: string } }) =>
      setDraft({ ...draft, [key]: event.target.value }) };
  }
  function select(key: string, label: string, values: string[]) {
    return <select className="pl-input w-28" aria-label={label} {...control(key)}>
      <option value="">{label}</option>
      {values.map(value => <option value={value} key={value}>{labels[value]}</option>)}
    </select>;
  }
  function submit() {
    const values = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    if (Object.keys(exact).some(k => values[k] && !id.safeParse(values[k]).success)) {
      return setError("请输入完整标识，仅支持字母、数字、点、短横线和下划线。");
    }
    if (values.from || values.to) {
      const delta = Date.parse(values.to) - Date.parse(values.from);
      if (!Number.isFinite(delta) || delta <= 0 || delta > 604800000) return setError("请选择起止时间，范围最长 7 天。");
    }
    setError("");
    apply(values);
  }
  return <form className="pl-admin-filterbar items-center" autoComplete="off"
    onSubmit={event => { event.preventDefault(); submit(); }}>
    {products ? <>
      <input className="pl-input w-64" aria-label="产品搜索" placeholder="搜索名称、团队、产品号…" maxLength={100} {...control("q")} />
      <input className="pl-input w-44" aria-label="交接单号" placeholder="搜索交接单号…" maxLength={160} {...control("handoff_id")} />
      {select("freshness_state", "全部时效", freshness)}
    </> : <>
      <select aria-label="定位方式" className="pl-input w-28" value={field} onChange={e => setField(e.target.value)}>
        {Object.entries(exact).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <input className="pl-input w-44" aria-label={exact[field]} placeholder={`搜索${exact[field]}…`} maxLength={160} {...control(field)} />
      {select("environment", "全部环境", environments)}
      {select("state", "全部结果", states)}
      <label className="flex items-center gap-2">
        <span>时间</span>
        <select className="pl-input w-32" aria-label="时间范围" value={draft.from != null ? "custom" : "24h"}
          onChange={e => {
            const next = { ...draft };
            if (e.target.value === "custom") { next.from = ""; next.to = ""; }
            else { delete next.from; delete next.to; }
            setDraft(next);
          }}>
          <option value="24h">近 24 小时</option><option value="custom">自定义时间</option>
        </select>
      </label>
      {draft.from != null && <><input className="pl-input w-48" type="datetime-local" required aria-label="开始时间" {...control("from")} />
        <input className="pl-input w-48" type="datetime-local" required aria-label="结束时间" {...control("to")} /></>}
      {Object.entries(exact).map(([k, label]) => k !== field && draft[k] &&
        <Button key={k} size="sm" onClick={() => setDraft({ ...draft, [k]: "" })}>{label} {draft[k]} ×</Button>)}
    </>}
    <Button type="submit" variant="primary">查询</Button>
    <Button variant="ghost" onClick={() => { setError(""); setDraft({}); apply({}); }}>清空筛选</Button>
    {error && <span role="alert" className="text-danger-strong">{error}</span>}
  </form>;
}

type Publication = "staged" | "published";
type ListData<T> = { publication_counts?: Record<Publication, number> | null; items: T[]; summary: { complete: boolean; total: number | null; counts: Record<string, number> | null } };
export function List<T>({ resource, schema, columns, rowKey, notice, footer, publication }: {
  publication?: (item: T) => string | undefined;
  resource: "products" | "runs"; schema: z.ZodType<ListData<T>>;
  columns: DataGridColumn<T>[]; rowKey: (row: T) => string;
  notice: (rows: T[]) => { target: T; text: string; action: string } | undefined; footer: ReactNode;
}) {
  const location = useLocation();
  const caps = useObservationCapabilities();
  const products = resource === "products";
  const title = products ? "数据产品" : "加工运行";
  const memoryKey = resource + ":" + location.key;
  const saved = listMemory.get(memoryKey);
  const [filters, setFilters] = useState(() => saved?.filters ?? initial(location.search, products));
  const [cursors, setCursors] = useState<string[]>(() => saved?.cursors ?? []);
  const [release, setRelease] = useState<Publication | undefined>(saved?.release);
  const params = new URLSearchParams({ limit: "20" });
  for (const [k, v] of Object.entries(filters)) {
    if (k !== "q" && v) params.set(k, k === "from" || k === "to" ? new Date(v).toISOString() : v);
  }
  if (cursors.length) params.set("cursor", cursors[cursors.length - 1]);
  const query = useObservation("/" + resource + "?" + params, schema, { search: filters.q, paged: true });
  useEffect(() => {
    if (!query.data || !saved?.focus) return;
    const target = document.getElementById(saved.focus);
    target?.focus({ preventScroll: true });
    if (saved.scroll) window.scrollTo(0, saved.scroll);
    listMemory.delete(memoryKey);
  }, [memoryKey, saved, query.data]);

  function apply(next: Filters) {
    setRelease(undefined);
    if (!cursors.length && JSON.stringify(next) === JSON.stringify(filters)) query.reload();
    setFilters(next);
    setCursors([]);
  }
  function detail(row: T, action: string, prefix = "row") {
    const key = rowKey(row);
    const focus = prefix + "-" + key;
    return <Link id={focus} className={link} to={"/modeling/" + resource + "/" + key} state={{ from: resource }}
      onClick={() => {
        if (listMemory.size >= 8) listMemory.clear();
        listMemory.set(memoryKey, { filters, cursors, release, focus, scroll: window.scrollY });
      }}>{action} →</Link>;
  }
  return <>
    <ObservationHeader title={title} query={query}
      description={products ? "核对产品口径、消费发布和数据更新情况。" : "查看每次执行的结果，定位失败步骤和任务日志。"}
      refresh={() => cursors.length ? setCursors([]) : query.reload()} />
    <FiltersForm key={JSON.stringify(filters)} products={products} apply={apply} filters={filters} />
    <Result query={query} label={title} reset={() => setCursors([])}>{({ items: snapshot, summary, publication_counts }) => {
      const showRelease = products && publication && caps.localActions.includes("staging.read");
      const counts = showRelease && !query.partial && !query.page?.has_more && !cursors.length &&
        summary.complete && summary.total === snapshot.length ? publication_counts : null;
      const items = counts && release && publication ? snapshot.filter(row => publication(row) === release) : snapshot;
      const warning = notice(items);
      const filtered = Object.keys(filters).length > 0 || Boolean(counts && release);
      const metrics = products ? ["", "fresh", "stale_warn", "stale_error"] : ["", "succeeded", "running", "failed"];
      return <>
        {summary.complete && summary.counts ? <div className="pl-metric-grid">
          {metrics.map(bucket => {
            const label = labels[bucket] ?? (products ? "全部产品" : "全部运行");
            const value = bucket ? summary.counts?.[bucket] : summary.total;
            return <MetricCard key={bucket} helpId={resource + "-" + (bucket || "all")} label={label}
              help={`授权范围内符合查询条件的${label}数量，包含所有分页${showRelease ? "，不受消费发布筛选影响" : ""}。`}
              tone={["failed", "stale_error"].includes(bucket) && value ? "danger" : undefined}
              value={value} />;
          })}
        </div> : <span className={muted}>统计暂不可用，以下仅显示当前页。</span>}
        {showRelease && <div className="flex flex-wrap items-center gap-3">
          <span className={muted}>消费发布</span>
          {counts ? <div role="group" aria-label="消费发布" className="pl-segmented-control pl-segmented-control--auto">
            {([undefined, "staged", "published"] as const).map(state =>
              <button key={state ?? "all"} type="button" aria-pressed={release === state}
                className={"pl-segmented-control-item" + (release === state ? " pl-segmented-control-item--active" : "")}
                onClick={() => setRelease(state)}>{state ? labels[state] + " " + counts[state] : "全部状态"}</button>)}
          </div> : <>
            <span className={muted}>批次证据不完整，发布统计暂不可用。</span>
            <Link className={link} to="/publish/workbench">查看发布工作台</Link>
          </>}
        </div>}
        {warning && <aside className="flex items-center gap-3 rounded-lg bg-warning-soft px-4 py-3 text-warning-strong">
          <CircleAlert size={18} aria-hidden /><span className="min-w-0 flex-1 break-words">{warning.text}</span>
          {detail(warning.target, warning.action, "alert")}
        </aside>}
        <DataGrid aria-label={title} rows={items} getRowKey={rowKey}
          columns={[...columns, { id: "detail", header: "操作", render: row => detail(row, "详情") }]}
          emptyState={filtered
            ? <EmptyState kind="no-match" title="没有符合当前筛选条件的记录"
                action={<Button size="sm" onClick={() => apply({})}>清除筛选</Button>} />
            : <EmptyState kind="no-data" title={products ? "当前授权范围内暂无数据产品" : "近 24 小时内暂无可见的加工运行"}
                description={products ? "产品接入后，可在这里核对发布状态和数据时效。" : "可选择自定义时间查询其他时段。"} />}
          pagination={<Pager cursors={cursors} setCursors={setCursors} next={query.page?.next_cursor} />} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={muted}>{footer}</span>
          <Updated query={query} />
        </div>
      </>;
    }}</Result>
  </>;
}
