import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, DataGrid, EmptyState } from "../../components/ui";
import { useObservationCapabilities } from "./capabilities";
import { productSchema, productsSchema, type Product } from "./contracts";
import { List } from "./List";
import { link, muted, ObservationPage, panel, Result, Status, ObservationHeader, Updated, when } from "./shared";
import { useObservation } from "./useObservation";

function Publication({ product }: { product: Product }) {
  const release = product.publication;
  const { localActions } = useObservationCapabilities();
  if (!localActions.includes("staging.read")) return <>未知</>;
  return <div className="space-y-1">
    <Status value={release?.state} />
    {release?.batch_id && <Link className={"block " + link}
      to={`/publish/workbench?batch_id=${release.batch_id}&product_id=${product.product_id}`}>查看批次 {release.batch_id}</Link>}
  </div>;
}

function Cutoff({ freshness }: Pick<Product, "freshness">) {
  return <div>
    {freshness.scope === "unknown" ? "未知" : when(freshness.data_as_of)}
    <div className={muted}>{freshness.scope === "product" ? "成品水位" : freshness.scope === "source_sync" ? "来源同步" : "水位范围未知"}</div>
  </div>;
}

function ProductsList() {
  const cap = useObservationCapabilities();
  return <List<Product> resource="products" schema={productsSchema} publication={p => p.publication?.state} rowKey={p => p.product_id}
    columns={[
      { id: "name", header: "数据产品", render: p => <><strong>{p.name}</strong><div className={muted}>{p.product_id}</div></> },
      { id: "team", header: "负责团队", render: p => p.team ?? "未知" },
      { id: "run", header: "最近加工", render: p => cap.actions.includes("run.read") && p.actions.includes("run.read") ? <Status value={p.last_prod_run?.state} /> : "受限" },
      { id: "publication", header: "消费发布", render: p => <Publication product={p} /> },
      { id: "cutoff", header: "数据截至", render: p => <Cutoff freshness={p.freshness} /> },
      { id: "freshness", header: "时效", render: p => <Status value={p.freshness.freshness_state} /> }
    ]}
    notice={products => {
      const target = products.find(p => p.publication?.state === "staged") ??
        products.find(p => p.freshness.freshness_state === "stale_error");
      if (target) return { target, text: target.name + (target.publication?.state === "staged"
        ? " 已送审，请核对候选版本与消费权限。" : " 数据已超时，请核对生产运行和实际水位。"), action: "复核产品" };
    }}
    footer="最近加工取自生产运行，消费发布取自已核实的本地批次。时效按产品规则判定，已发布的产品也可能超时。" />;
}

function ProductDetail({ productId }: { productId: string }) {
  const cap = useObservationCapabilities();
  const [outputFilter, setOutputFilter] = useState("");
  const query = useObservation("/products/" + productId, productSchema);
  return <>
    <ObservationHeader title="产品详情" resource="products" query={query}
      identity={query.data?.product_id === productId ? query.data.name : undefined} />
    <Result label="产品详情" query={query} valid={p => p.product_id === productId}>{p => {
      const allowed = (action: string) => cap.actions.includes(action) && p.actions.includes(action);
      const gate = p.gate_summary;
      const last = p.last_prod_run;
      const success = p.last_successful_prod_run;
      const lineage = allowed("lineage.read");
      return <>
        <section className={panel}>
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-semibold break-all">产品号 {productId} · {p.team ?? "负责团队未知"}</h2>
            {allowed("run.read") && <Link className={link} to={"/modeling/runs?product_id=" + productId}>查看加工运行 →</Link>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="break-words">{p.definition ?? "产品口径未知"}</p>
            <Updated query={query} />
          </div>
          <div className="grid grid-cols-4 gap-4 border-t border-border-default pt-3">
            <div className="space-y-2"><h3 className={muted}>最近加工 · 生产</h3>
              {allowed("run.read") ? <Status value={last?.state} /> : "受限"}
              {last && allowed("run.read") && <Link className={"block " + link} to={"/modeling/runs/" + last.run_id}>{last.run_id}</Link>}
            </div>
            <div className="space-y-2"><h3 className={muted}>消费发布 · 本地批次</h3><Publication product={p} /></div>
            <div className="space-y-2"><h3 className={muted}>数据截至</h3><Cutoff freshness={p.freshness} /></div>
            <div className="space-y-2"><h3 className={muted}>时效 · 产品规则</h3><Status value={p.freshness.freshness_state} />
              <p className={muted}>{p.freshness.threshold_minutes == null ? "阈值未知" : `阈值 ${p.freshness.threshold_minutes} 分钟`}</p>
            </div>
          </div>
          {!p.publication?.batch_id && <p className={muted}>暂无可核验的发布批次。</p>}
        </section>
        <div className="grid grid-cols-2 gap-4">
          <section className={panel}>
            <h2 className="font-semibold">版本与计划</h2>
            <div className="grid grid-cols-2 gap-2 break-words">
              <p>生效版本　{p.active_revision_id ?? "未知"}</p><p>候选版本　{p.candidate_revision_ids.join("、") || "暂无"}</p>
              <p>产品阶段　<Status value={p.stage} /></p><p>需求状态　<Status value={p.card_status} /></p>
            </div>
            <p>最近生产成功　{allowed("run.read") ? when(success?.finished_at) : "受限"} {success && allowed("run.read") &&
              <Link className={link} to={"/modeling/runs/" + success.run_id}>{success.run_id}</Link>}</p>
            <p>计划　{p.schedule_label ?? "未知"} · {p.schedule_paused == null ? "暂停状态未知" : p.schedule_paused ? "已暂停" : "未暂停"}</p>
            <p>下次计划　{when(p.next_scheduled_at)}</p>
          </section>
          <section className={panel}>
            <h2 className="font-semibold">质量检查　<Status value={gate?.result} /></h2>
            {gate ? <>
              <p>检查时间　{when(gate.checked_at)}</p>
              <p>版本　{gate.revision_id ?? "未知"}　运行　{gate.run_id ?? "未知"}</p>
              {gate.checks.map((check, i) => <div key={i} className="flex items-center gap-2">
                <Status value={check.result} />{check.name}<span className={muted}>{check.reason_code}</span>
              </div>)}
            </> : <p className={muted}>暂无可核验的质量证据。</p>}
          </section>
        </div>
        <div className="flex items-center gap-3">
          <h2 className="font-semibold">产品输出</h2>
          <input className="pl-input w-56" autoComplete="off" aria-label="输出搜索" placeholder="搜索输出名称、输出号…"
            value={outputFilter} onChange={event => setOutputFilter(event.target.value)} />
          {outputFilter && <Button size="sm" variant="ghost" onClick={() => setOutputFilter("")}>清空筛选</Button>}
        </div>
        <DataGrid aria-label="产品输出" rows={p.outputs.filter(o => o.label.includes(outputFilter) || o.output_id.includes(outputFilter))} getRowKey={(row, i) => row.output_id + i}
          emptyState={outputFilter
            ? <EmptyState kind="no-match" title="没有匹配的输出" description="清空上方筛选可查看全部可见输出。" />
            : <EmptyState kind="no-data" title="此产品暂无可见输出" />}
          columns={[
            { id: "label", header: "输出", render: o => <>{o.label}<div className={muted}>{o.output_id}</div></> },
            { id: "revision", header: "版本", render: o => o.revision_id ?? o.git_sha ?? "未知" },
            { id: "definition", header: "产品口径", render: () => p.definition ?? "未知" },
            ...(lineage ? [{ id: "sources", header: "可见来源", render: (o: Product["outputs"][number]) =>
              p.lineage.filter(s => s.output_id === o.output_id).map(s => s.label + " · " + s.source_ref).join("、") || "未知" }] : [])
          ]} />
      </>;
    }}</Result>
  </>;
}

export default function ProductsPage() {
  const { productId } = useParams();
  return <ObservationPage resource="products" target={productId}>
    {productId ? <ProductDetail productId={productId} /> : <ProductsList />}
  </ObservationPage>;
}
