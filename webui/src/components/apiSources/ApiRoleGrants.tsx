import { Link } from "react-router-dom";
import { useState } from "react";
import { AsyncRegion, Button, StatusPill } from "../ui";
import type { RoleApiGrant } from "../../lib/types";
import { grantIssue, matchesBinding, newGrant, semanticGrantIssue, type ActiveSource, type useApiSources } from "../../lib/apiSources";

const modeLabel = { A: "固定操作", B: "语义问数" };
const modeTool = { A: "data_api_run", B: "data_query_run" };

function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter((i) => i !== item) : [...items, item];
}

export function GrantSummary({ grants, active }: { grants: RoleApiGrant[]; active: ActiveSource[] }) {
  return (
    <ul className="notranslate grid gap-2 break-words text-xs" translate="no">
      {grants.map((g, index) => {
        const asset = active.find((a) => matchesBinding(g, a));
        return <li key={index} className="grid gap-1 rounded-md border border-border-default p-3">
          <strong>{asset ? `${asset.contract.connection_id}.${asset.contract.source} · ${asset.revision}` : g.asset_id} · 授权代次 {g.grant_epoch}</strong>
          <p>{modeLabel[g.mode]} · {g.scopes.join("、") || "未选范围"}</p>
          <p>授权工具 · data_catalog_list、data_schema_get、{modeTool[g.mode]}</p>
          <p>返回字段 · {g.fields.join("、") || "未选字段"}</p>
          <p>筛选 · {g.filter_fields.join("、") || "无"}　排序 · {g.sort_fields.join("、") || "无"}</p>
          <details>
            <summary className="cursor-pointer">请求约束（{Object.keys(g.parameter_domains).length} 项）</summary>
            {Object.entries(g.parameter_domains).map(([name, rule]) => (
              <p key={name}>{name} · {Object.keys(rule).length ? JSON.stringify(rule) : "沿用操作限制"}</p>
            ))}
            <p className="break-all">合同摘要 · {g.contract_digest}</p>
          </details>
        </li>;
      })}
    </ul>
  );
}

export function ApiGrantReview({ before, after, active }: { before: RoleApiGrant[]; after: RoleApiGrant[]; active: ActiveSource[] }) {
  if (!before.length && !after.length) return null;
  const difference = (a: RoleApiGrant[], b: RoleApiGrant[]) =>
    a.filter((g) => !b.some((other) => JSON.stringify(g) === JSON.stringify(other)));
  const removed = difference(before, after);
  const added = difference(after, before);
  return (
    <section className="notranslate grid gap-2" translate="no" aria-label="API 数据源授权预览">
      <h3 className="text-sm font-semibold">API 数据源 · 新增 {added.length} 项，移除 {removed.length} 项</h3>
      {removed.length > 0 && <><p className="text-xs text-danger">将移除的授权</p><GrantSummary grants={removed} active={active} /></>}
      {added.length > 0 && <><p className="text-xs">将新增的授权</p><GrantSummary grants={added} active={active} /></>}
      {!removed.length && !added.length && <GrantSummary grants={after} active={active} />}
    </section>
  );
}

function GrantEditor({ value, asset, onChange, onRemove }: {
  value: RoleApiGrant;
  asset: ActiveSource;
  onChange: (next: RoleApiGrant) => void;
  onRemove: () => void;
}) {
  const contract = asset.contract;
  const sem = contract.semantic;
  const issue = grantIssue(value, asset);
  const patch = (change: Partial<RoleApiGrant>) => onChange({ ...value, ...change });
  const scopes = [...new Set([...asset.scopes, ...value.scopes])].filter((s) => s !== contract.trial.scope);
  return (
    <fieldset className="grid gap-3 rounded-md bg-bg-muted p-3 text-sm" aria-label={modeLabel[value.mode] + "授权"}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-medium">{modeLabel[value.mode]} · {modeTool[value.mode]}</span>
        <Button variant="danger-ghost" size="sm" onClick={onRemove}>移除这项授权</Button>
      </div>
      <div>
        <p className="mb-2 text-xs text-fg-muted">业务范围 · 每个范围独立授权，查询时只能选一个。</p>
        <div className="flex flex-wrap gap-3">
          {scopes.map((s) => <label key={s} className="flex items-center gap-1.5">
            <input type="checkbox" checked={value.scopes.includes(s)} disabled={!asset.scopes.includes(s) && !value.scopes.includes(s)}
              onChange={() => patch({ scopes: toggle(value.scopes, s) })} />
            {s}{!asset.scopes.includes(s) && "（已失效）"}
          </label>)}
        </div>
      </div>
      <div>
        <p className="mb-2 text-xs text-fg-muted">允许返回的字段</p>
        <div className="flex flex-wrap gap-3">
          {contract.fields.filter((f) => !f.internal).map((f) => {
            const day = sem?.dimensions.includes(f.name);
            const locked = value.mode === "B" && (day || !sem?.measures.includes(f.name));
            return <label key={f.name} className="flex items-center gap-1.5">
              <input type="checkbox" checked={value.fields.includes(f.name)} disabled={locked}
                onChange={() => patch({ fields: toggle(value.fields, f.name) })} />
              {f.label} · {f.name}{locked && (day ? "（必选维度）" : "（未声明为度量）")}
            </label>;
          })}
        </div>
      </div>
      {sem && <div className="grid gap-2">
        <p className="text-xs text-fg-muted">使用业务日区间时必须允许日期筛选。</p>
        <div className="flex flex-wrap gap-3">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked disabled readOnly />日期筛选 · {sem.dimensions[0]}</label>
          {value.mode === "B" && <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={value.sort_fields.includes(sem.dimensions[0])}
              onChange={() => patch({ sort_fields: toggle(value.sort_fields, sem.dimensions[0]) })} />
            允许按业务日升序
          </label>}
        </div>
        <label className="grid gap-1 text-xs">最多查询天数（不超过 {sem.max_days} 天）
          <input className="pl-input" type="number" min={1} max={sem.max_days}
            value={value.parameter_domains[sem.from]?.max_days ?? ""}
            placeholder={`默认 ${sem.max_days} 天`}
            onChange={(e) => {
              const domains = { ...value.parameter_domains };
              for (const name of [sem.from, sem.to]) {
                const domain = { ...domains[name] };
                if (e.target.value) domain.max_days = Number(e.target.value);
                else delete domain.max_days;
                domains[name] = domain;
              }
              patch({ parameter_domains: domains });
            }} />
        </label>
      </div>}
      {value.mode === "A" && contract.parameters.filter((p) => p.source === "user" && ![sem?.from, sem?.to].includes(p.name)).map((p) => {
        const domain = value.parameter_domains[p.name] ?? {};
        const update = (next: typeof domain) => patch({ parameter_domains: { ...value.parameter_domains, [p.name]: next } });
        return <fieldset key={p.name} className="grid gap-1 text-xs">
          <legend>{p.name} · 允许值（留空沿用操作声明）</legend>
          {p.type === "integer" && <div className="grid grid-cols-2 gap-2">
            {(["min", "max"] as const).map((key) => <label key={key} className="grid gap-1">
              {key === "min" ? "最小值" : "最大值"}
              <input type="number" className="pl-input" min={p.min} max={p.max}
                value={domain[key] ?? ""} placeholder={String(p[key] ?? "沿用操作声明")}
                onChange={(e) => update({ ...domain, [key]: e.target.value ? Number(e.target.value) : undefined })} />
            </label>)}
          </div>}
          {domain.values?.map((v, i) => {
            const values = domain.values!;
            const options = p.enum ?? (p.type === "boolean" ? [true, false] : undefined);
            const label = p.name + " 允许值 " + (i + 1);
            const replace = (next: typeof v) => update({ ...domain, values: values.map((val, j) => i === j ? next : val) });
            return <div key={i} className="flex items-center gap-2">
              {options ? <select className="pl-input" aria-label={label}
                value={options.indexOf(v)} onChange={(e) => replace(options[Number(e.target.value)] ?? "")}>
                <option value="-1">请选择</option>
                {options.map((candidate, j) => <option key={j} value={j}>{String(candidate)}</option>)}
              </select> : <input aria-label={label} className="pl-input" maxLength={512}
                type={p.type === "integer" ? "number" : p.type === "date" ? "date" : "text"} value={String(v)}
                onChange={(e) => replace(p.type === "integer" && e.target.value ? Number(e.target.value) : e.target.value)} />}
              <Button variant="ghost" size="sm" onClick={() =>
                update({ ...domain, values: values.length > 1 ? values.filter((_, j) => i !== j) : undefined })}>移除允许值</Button>
            </div>;
          })}
          <Button size="sm" className="justify-self-start" disabled={(domain.values?.length ?? 0) >= 100}
            onClick={() => update({ ...domain, values: [...(domain.values ?? []), ""] })}>添加允许值</Button>
        </fieldset>;
      })}
      {issue && <p role="alert" className="pl-error text-xs">{issue}</p>}
    </fieldset>
  );
}

export function ApiRoleGrants({ query, active, grants, onChange, disabled }: {
  query: ReturnType<typeof useApiSources>;
  active: ActiveSource[];
  grants: RoleApiGrant[];
  onChange: (next: RoleApiGrant[]) => void;
  disabled: boolean;
}) {
  const [filter, setFilter] = useState("");
  const visible = active.filter(({ contract }) => (contract.connection_id + "." + contract.source).toLowerCase().includes(filter.trim().toLowerCase()));
  if (!query.owner || query.unavailable || (!query.visible && !query.isError && !query.isFetching)) return null;
  const remove = (index: number) => onChange(grants.filter((_, i) => i !== index));
  const obsolete = grants.map((g, i) => ({ g, i })).filter(({ g }) => !active.some((a) => matchesBinding(g, a)));
  return (
    <section className="notranslate grid gap-3 border-t border-border-default pt-4" translate="no" aria-label="API 数据源授权" id="api-source-grants" tabIndex={-1}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">API 数据源</h3>
        <Button size="sm" onClick={() => void query.refetch()} loading={query.isFetching}>{query.isFetching ? "刷新中…" : "刷新操作"}</Button>
      </div>
      <AsyncRegion label="可授操作" status={query.isError ? "error" : query.isPending ? "pending" : "success"}
        error={new Error("请检查权限和连接后重试，已选范围保留。")} onRetry={() => void query.refetch()} minHeight={96}>
        <p className="text-xs text-fg-muted">每项授权包含目录、定义和所选查询工具。全选常规工具不会授予下列操作。</p>
        {active.length === 0 ? <p className="pl-empty-state">还没有可用的只读操作。请先在<Link to="/connections" className="underline">连接概览</Link>发布，已有数据库权限仍可保存。</p>
          : <input type="search" className="pl-input" aria-label="搜索可授操作" placeholder="搜索连接、只读操作…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        {active.length > 0 && !visible.length && <div className="pl-empty-state">筛选后没有匹配的操作，已选择的授权会保留。<Button size="sm" onClick={() => setFilter("")}>清空筛选</Button></div>}
        <fieldset className="grid min-w-0 gap-3" disabled={disabled}>
          {obsolete.map(({ g, i }) => <div key={i} className="grid gap-2 text-xs" role="alert">
            <p className="text-danger">此操作已停用或换版。先移除旧授权，需要继续访问时再独立授予新版本。</p>
            <GrantSummary grants={[g]} active={active} />
            <Button size="sm" variant="danger-ghost" onClick={() => remove(i)}>移除已失效授权</Button>
          </div>)}
          {visible.map((a) => {
            const { contract } = a;
            const semanticIssue = semanticGrantIssue(contract);
            return <div key={a.asset_id} className="grid min-w-0 gap-3 rounded-md border border-border-default p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-all text-sm">{contract.connection_id}.{contract.source}</strong>
                <StatusPill size="xs" tone="success">{a.revision}</StatusPill>
                <span className="text-xs text-fg-muted">粒度 · {contract.grain}</span>
              </div>
              {grants.map((g, i) => matchesBinding(g, a) && <GrantEditor key={i} value={g} asset={a}
                onChange={(next) => onChange(grants.map((other, j) => i === j ? next : other))} onRemove={() => remove(i)} />)}
              <div className="flex flex-wrap items-center gap-2">
                {(["A", "B"] as const).map((mode) => <Button key={mode} size="sm"
                  disabled={!a.scopes.length || (mode === "B" && Boolean(semanticIssue))}
                  onClick={() => onChange([...grants, newGrant(a, mode)])}>添加{modeLabel[mode]}授权</Button>)}
              </div>
              {!a.scopes.length ? <p className="text-xs text-warning-strong">没有可授予的业务范围，请核对批准目标。</p>
                : semanticIssue && <p className="text-xs text-fg-muted">{semanticIssue}</p>}
            </div>;
          })}
        </fieldset>
      </AsyncRegion>
    </section>
  );
}
