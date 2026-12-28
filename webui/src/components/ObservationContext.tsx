import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { z } from "zod";
import { apiGet } from "../lib/apiClient";
import { AsyncRegion, Button } from "./ui";
import { trackRead, useObservationCapabilities, validLease } from "../pages/modeling/capabilities";
import { id, productsSchema, runsSchema, type Product } from "../pages/modeling/contracts";
import { link, muted, Pager, Result, Status, Updated, when } from "../pages/modeling/shared";
import { useObservation } from "../pages/modeling/useObservation";

const system = z.object({ components: z.array(z.object({
  component_id: id, health: z.enum(["healthy", "degraded", "unavailable", "unknown"]),
  source: z.object({ collected_at: z.iso.datetime().nullable(), availability: id })
})) });
const health = { healthy: "正常", degraded: "已降级", unavailable: "不可用", unknown: "未知" };

function Health() {
  const query = useObservation("/system", system);
  return <Result label="组件健康" query={query}>{({ components }) =>
    <div className="flex flex-wrap gap-4">
      {!components.length && <span>暂无可核验的组件。</span>}
      {components.map(c => <span key={c.component_id}>
        {c.component_id} · {c.source.availability === "available" ? health[c.health] : "未知"}
        <span className={muted}>　采集于 {when(c.source.collected_at)}</span>
      </span>)}
    </div>}
  </Result>;
}

function Overview({ runs }: { runs: boolean }) {
  const query = useObservation(runs ? "/runs?state=failed&limit=20" : null, runsSchema, { paged: true });
  const stale = useObservation(!runs ? "/products?freshness_state=stale_error&limit=20" : null, productsSchema, { paged: true });
  if (!runs) return <Result label="超时产品" query={stale}>{({ summary }) => <div className="flex flex-wrap items-center gap-4">
    <strong>数据加工</strong>
    {summary.complete ? (summary.total ? `已超时 ${summary.total} 个产品` : "暂无超时产品") : "统计暂不可用"}
    <Link className={link} to="/modeling/products?freshness_state=stale_error">查看超时产品</Link><Updated query={stale} />
  </div>}</Result>;
  return <Result label="加工待办" query={query}>{({ summary, items }) => {
    const failed = items.find(r => r.state === "failed");
    return <div className="flex flex-wrap items-center gap-4">
      <strong>数据加工</strong>
      <span>近 24 小时 · {summary.complete ? (summary.total ? `失败 ${summary.total} 次` : "暂无失败运行") : "统计暂不可用"}</span>
      {failed && <Link className={link} to={"/modeling/runs/" + failed.run_id}>
        {failed.run_id} · {failed.failed_task_id ? "定位失败步骤" : "查看运行摘要"} →
      </Link>}
      <Link className={link} to="/modeling/runs?state=failed">查看失败运行</Link>
      <Updated query={query} />
    </div>;
  }}</Result>;
}

// This independently authorized, local read runs only on user expansion. Keep
// neither the full response nor any arguments beyond the exact handoff id.
const tools = { data_handoff_prepare: "数据交接", data_modeling_status: "进度查询", data_modeling_preview: "预览查询" };
const localCall = z.object({
  id: z.int().positive(), tool: z.enum(["data_handoff_prepare", "data_modeling_status", "data_modeling_preview"]),
  durationMs: z.number().nonnegative().optional(), outcome: z.enum(["ok", "error", "denied"]),
  requestId: z.union([id, z.number()]).nullish().catch(null), ts: z.iso.datetime({ offset: true }),
  argsSummary: z.object({ handoff_id: id.optional() }).nullish().catch(null)
});
const decisions = { ok: "成功", denied: "已拒绝", error: "出错" };
function Calls({ runs, leaseId }: { runs: boolean; leaseId: string }) {
  const location = useLocation();
  const selected = new URLSearchParams(location.search).get("handoff_id");
  const [handoff, setHandoff] = useState(id.safeParse(selected).success ? selected! : "");
  const [tool, setTool] = useState("data_handoff_prepare");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ rows: z.infer<typeof localCall>[]; more: boolean; partial: boolean }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const release = trackRead(controller);
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    let active = true;
    setData(undefined);
    setFailed(false);
    const params = new URLSearchParams({ hours: "24", limit: "20", offset: String(page * 20), tool, includeAuthFailures: "0", accessClass: "all" });
    void apiGet<{ entries: unknown[]; hasMore?: boolean; partialScan?: boolean; total: number }>(
      "/api/admin/audit?" + params, { signal: controller.signal }
    ).then(view => {
      if (!active || !validLease(leaseId)) return;
      const rows = view.entries.map(item => localCall.safeParse(item))
        .flatMap(item => item.success && item.data.tool === tool ? [item.data] : []);
      setData({ rows, more: view.hasMore ?? view.total > (page + 1) * 20, partial: !!view.partialScan || rows.length !== view.entries.length });
    }).catch(() => {
      if (active && validLease(leaseId)) setFailed(true);
    }).finally(() => { window.clearTimeout(timeout); release(); });
    return () => { active = false; controller.abort(); };
  }, [leaseId, page, revision, tool]);
  const rows = data?.rows.filter(row => !handoff || row.argsSummary?.handoff_id === handoff);
  return <>
    <div className="flex items-center gap-2">
      <select aria-label="加工工具" className="pl-input w-36" value={tool} onChange={e => { setTool(e.target.value); setPage(0); }}>
        {Object.entries(tools).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <input className="pl-input w-56" aria-label="本页交接单号" placeholder="搜索本页交接单号…" autoComplete="off"
        maxLength={160} value={handoff} onChange={e => setHandoff(e.target.value)} />
      {handoff && <Button size="sm" onClick={() => setHandoff("")}>清空筛选</Button>}
      <span className={muted}>近 24 小时 · 接口耗时单独统计</span>
    </div>
    <AsyncRegion label="加工接口" status={failed ? "error" : data ? "success" : "pending"}
      error={new Error("暂时无法读取获权调用，请确认访问日志权限。")} onRetry={() => setRevision(revision + 1)}>
      {data?.partial && <p className={muted}>仅显示已核验的部分记录。</p>}
      {!rows?.length && <p>本页暂无符合条件的调用。</p>}
      {rows?.map(row => {
        const ref = row.argsSummary?.handoff_id;
        return <div key={row.id} className="flex flex-wrap gap-4 border-t border-border-default pt-2">
          <span>{when(row.ts)}</span><span>请求 {row.requestId ?? "未知"}</span>
          <span>{decisions[row.outcome]} · {row.durationMs == null ? "耗时未知" : row.durationMs + " 毫秒"}</span>
          <Link className={link} to={"/admin/audit?view=calls&eventId=" + row.id}>查看请求</Link>
          {ref && (runs && row.outcome === "ok" ? <Link className={link} to={"/modeling/runs?handoff_id=" + ref}>按交接单 {ref} 查找运行</Link>
            : <span>交接单 {ref}</span>)}
        </div>;
      })}
      {(page > 0 || data?.more) && <div className="flex gap-3">
        <Button size="sm" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
        <Button size="sm" disabled={!data?.more} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </AsyncRegion>
  </>;
}

function Batch({ product, audit }: { product: Product; audit: boolean }) {
  const batch = product.publication;
  if (!batch?.batch_id) return null;
  return <>
    <Link className={link} to={`/publish/workbench?batch_id=${batch.batch_id}&product_id=${product.product_id}`}>核对批次 {batch.batch_id}</Link>
    <Status value={batch.state} />
    {audit && <>
      <span>提交人 {batch.submitted_by ?? "未知"} · 审批人 {batch.approved_by ?? "未知"}</span>
      <span>重载{batch.reloaded == null ? "未知" : batch.reloaded ? "完成" : "未完成"}</span>
      {batch.approval_audit_pending && <span className="text-warning-strong">审批回执待补</span>}
    </>}
  </>;
}
const sections: Record<string, string> = {
  "/connections": "加工接入能力", "/connections/enabled-tables": "可见加工来源",
  "/catalog": "加工产品输出与数据水位", "/metrics": "加工口径与版本",
  "/admin/ops-steps": "加工批次与本地重载", "/publish/workbench": "加工批次与审批范围",
  "/publish/history": "加工审批与发布记录", "/admin/config-audit": "加工授权变更与审批主体"
};
const batchRoutes = new Set(["/admin/ops-steps", "/publish/workbench", "/publish/history", "/admin/config-audit"]);

function ProductEvidence({ route, audit, lineage }: { route: string; audit: boolean; lineage: boolean }) {
  const location = useLocation();
  const batch = batchRoutes.has(route);
  const source = route.startsWith("/connections");
  const selected = new URLSearchParams(location.search).get("batch_id");
  const [filter, setFilter] = useState(id.safeParse(selected).success ? selected! : "");
  const [cursors, setCursors] = useState<string[]>([]);
  const params = new URLSearchParams({ limit: "20" });
  if (cursors.length) params.set("cursor", cursors[cursors.length - 1]);
  const query = useObservation("/products?" + params, productsSchema, { paged: true });
  return <>
    <div className="flex flex-wrap items-center gap-3">
      <input className="pl-input w-60" aria-label="加工引用搜索" placeholder={batch ? "搜索本页批次、版本…" : "搜索本页加工引用…"}
        value={filter} autoComplete="off" maxLength={160} onChange={event => setFilter(event.target.value)} />
      {filter && <Button size="sm" variant="ghost" onClick={() => setFilter("")}>清空筛选</Button>}
      <Updated query={query} />
    </div>
    <Result label={sections[route]} query={query} reset={() => setCursors([])}>{({ items }) => {
      const rows = items.flatMap(p => {
        const sources = lineage && p.actions.includes("lineage.read") ? p.lineage : [];
        if (batch && !p.publication?.batch_id) return [];
        if (route === "/publish/workbench" && p.publication?.state !== "staged" && !selected) return [];
        const refs = [p.product_id, p.name, p.active_revision_id, p.publication?.batch_id,
          ...p.outputs.flatMap(o => [o.output_id, o.label, o.revision_id, o.git_sha]), ...sources.flatMap(s => [s.label, s.source_ref])];
        if (filter && !refs.some(v => v?.includes(filter))) return [];
        return [<div className="flex flex-wrap items-center gap-3 border-t border-border-default pt-2 break-all" key={p.product_id}>
          <Link className={link} to={"/modeling/products/" + p.product_id}>{p.name} · {p.product_id}</Link>
          {batch ? <Batch product={p} audit={audit} /> : source ? <>
            <span>已核验来源　{sources.map(s => s.label + " · " + s.source_ref).join("、") || "未知"}</span>
            <span className={muted}>当前接入许可未知，请核对启用表范围。</span>
          </> : <>
            <span>生效版本 {p.active_revision_id ?? "未知"}</span>
            <span>{p.outputs.map(o => o.output_id + " · " + (o.revision_id ?? o.git_sha ?? "版本未知")).join("、") || "暂无可见输出"}</span>
            {route === "/metrics" ? <span>产品口径　{p.definition ?? "未知"}</span>
              : <span>成品数据截至 {p.freshness.scope === "product" ? when(p.freshness.data_as_of) : "未知"}</span>}
            {sources.length > 0 && <span>来源　{sources.map(s => s.label).join("、")}</span>}
          </>}
        </div>];
      });
      return <>
        {rows.length ? rows : <p>本页暂无可核验的关联记录。</p>}
        <Pager cursors={cursors} setCursors={setCursors} next={query.page?.next_cursor} />
        <p className={muted}>{batch ? "仅展示精确匹配的批次，授权差异和行权限键见对应批次。" :
          "这里只列出获权的加工引用。缺少精确映射时，当前对象与产品的关联未知。"}</p>
      </>;
    }}</Result>
  </>;
}

function Expand({ title, children, initial = false }: { title: string; children: ReactNode; initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return <details open={open} className="space-y-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{title}</summary>
    {open && <div className="space-y-3 max-h-80 overflow-auto">{children}</div>}
  </details>;
}

export default function ObservationContext() {
  const { pathname, search } = useLocation();
  const caps = useObservationCapabilities();
  if (!caps.enabled || !caps.leaseId) return null;
  const runs = caps.actions.includes("run.read");
  const products = caps.actions.includes("product.read");
  const audit = caps.localActions.includes("config-audit.read");
  let body: ReactNode;
  if (pathname === "/overview") {
    if (!products && !caps.actions.includes("health.read")) return null;
    body = <>
      {products && <Overview runs={runs} />}
      {caps.actions.includes("health.read") && <Expand title="加工组件健康"><Health /></Expand>}
    </>;
  } else if (pathname === "/admin/audit" || pathname === "/ops/calls") {
    if (!caps.localActions.includes("audit.read")) return null;
    body = <Expand title="数据加工接口与访问裁决" initial={new URLSearchParams(search).has("handoff_id")}>
      <Calls runs={runs} leaseId={caps.leaseId} />
    </Expand>;
  } else {
    if (!products || !Object.hasOwn(sections, pathname) || (batchRoutes.has(pathname) && !caps.localActions.includes("staging.read"))
      || (pathname === "/admin/config-audit" && !audit)) return null;
    body = <Expand title={sections[pathname]} initial={pathname === "/admin/config-audit" && new URLSearchParams(search).has("batch_id")}>
      <ProductEvidence route={pathname} audit={audit} lineage={caps.actions.includes("lineage.read")} />
    </Expand>;
  }
  return <aside className="pl-panel notranslate text-sm space-y-3" aria-label="数据加工关联信息" translate="no"
    key={caps.leaseId + pathname}>{body}</aside>;
}
