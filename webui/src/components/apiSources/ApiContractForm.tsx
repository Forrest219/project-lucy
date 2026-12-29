import type { InputHTMLAttributes, ReactNode } from "react";
import { Button } from "../ui";
import type { ApiInput, ImportedOperation } from "../../lib/apiSources";

type Parameter = ApiInput["parameters"][number];
type Field = ApiInput["fields"][number];
type Scalar = NonNullable<Parameter["value"]>;

const scopeField: Field = { name: "region", label: "业务区域", type: "string", internal: true };
const policy: Parameter = { name: "region", type: "string", source: "policy", in: "query" };
const defaults: ApiInput = {
  connection_id: "", source: "", target_id: "", method: "GET", path: "",
  owner: "", version: "", reviewer: "", read_only_evidence: "",
  parameters: [policy],
  fields: [scopeField],
  grain: "", keys: [], scope_field: "region", timezone: "Asia/Shanghai",
  response: { rows: "/data/rows", success: "/ok", success_value: true, scope: "/meta/scope", complete: "/meta/complete" },
  trial: { scope: "", parameters: {}, proof_pointer: "/meta/executed_partition", proof_value: "" },
};

export function initialContract(operation?: ImportedOperation, daily = false): ApiInput {
  if (operation) {
    const fields = operation.fields.map((f) => f.name === "region" ? { ...f, internal: true } : f);
    const parameters = operation.parameters.map((p) => p.name === "region"
      ? { ...p, source: "policy" as const, required: true } : p);
    return {
      ...defaults, method: operation.method === "POST" ? "POST" : "GET", path: operation.path,
      source: operation.source, fields, parameters,
    };
  }
  if (!daily) return {
    ...defaults,
    fields: [scopeField, { name: "", label: "", type: "string" }],
    parameters: [policy, { name: "", source: "user", type: "string", in: "query" }],
  };
  return {
    ...defaults, grain: "day", keys: ["day"],
    parameters: [...["from_date", "to_date"].map((name): Parameter => ({ name, in: "query", type: "date", source: "user" })), policy],
    fields: [{ name: "day", label: "业务日", type: "date" }, { name: "net_amount", label: "净销售额", type: "decimal", unit: "元" },
      { name: "orders", label: "订单数", type: "integer", unit: "单" }, { name: "estimated", label: "暂估", type: "boolean" }, scopeField],
    semantic: { dimensions: ["day"], measures: ["net_amount", "orders"], from: "from_date", to: "to_date", estimated: "estimated", max_days: 31 },
    response: { ...defaults.response, data_as_of: "/meta/data_as_of", missing_dates: "/meta/missing_dates" },
  };
}

function Input({ label, value, onEdit, ...props }: { label: string; value?: string | number; onEdit: (next: string) => void }
  & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return <label className="grid min-w-0 gap-1 text-xs text-fg-muted">{label}
    <input className="pl-input notranslate min-w-0 text-sm text-fg-default" translate="no"
      autoComplete="off" required {...props} value={value ?? ""} onChange={(e) => onEdit(e.target.value)} />
  </label>;
}

function Select<T extends string>({ label, value, onEdit, options }: {
  label: string; value: T; onEdit: (next: T) => void; options: Record<T, string>;
}) {
  return <label className="grid min-w-0 gap-1 text-xs text-fg-muted">{label}
    <select className="pl-input notranslate min-w-0 text-sm text-fg-default" translate="no"
      value={value} onChange={(e) => onEdit(e.target.value as T)}>
      {Object.entries<string>(options).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
    </select>
  </label>;
}

function ScalarInput({ label, kind, value, onEdit, required = true }: {
  label: string; kind: Parameter["type"]; value?: Scalar; onEdit: (next?: Scalar) => void; required?: boolean;
}) {
  if (kind === "boolean") return <label className="grid gap-1 text-xs text-fg-muted">{label}
    <select className="pl-input" required={required} value={value === undefined ? "" : String(value)}
      onChange={(e) => onEdit(e.target.value ? e.target.value === "true" : undefined)}>
      <option value="">请选择</option><option value="true">true</option><option value="false">false</option>
    </select>
  </label>;
  return <Input label={label} type={kind === "date" ? "date" : kind === "integer" ? "number" : "text"}
    value={value === undefined ? "" : String(value)} required={required}
    onEdit={(v) => onEdit(v === "" ? undefined : kind === "integer" ? Number(v) : v)} />;
}

function Block({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return <section className="grid min-w-0 gap-3 border-t border-border-default pt-4">
    <div><h3 className="text-sm font-semibold">{title}</h3>
      {hint && <p className="mt-1 text-xs text-fg-muted">{hint}</p>}</div>
    {children}
  </section>;
}

const parameterTypes = { string: "文本", integer: "整数", boolean: "布尔值", date: "日期" };
const fieldTypes = { ...parameterTypes, decimal: "精确小数" };

function ParameterFields({ item, edit, remove }: {
  item: Parameter; edit: (next: Partial<Parameter>) => void; remove: () => void;
}) {
  return <fieldset className="grid min-w-0 gap-2 rounded-md bg-bg-muted p-3">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Input label="参数名" value={item.name} onEdit={(name) => edit({ name })} />
      <Select label="来源" options={{ user: "用户提供", policy: "策略范围", page: "内部分页", constant: "固定常量" }}
        value={item.source} onEdit={(source) => edit({ source, value: undefined })} />
      <Select label="位置" options={{ path: "路径", query: "查询参数", body: "请求体" }}
        value={item.in} onEdit={(location) => edit({ in: location })} />
      <Select label="类型" options={parameterTypes} value={item.type}
        onEdit={(type) => edit({ type, enum: undefined, min: undefined, max: undefined, value: undefined })} />
    </div>
    {item.source === "constant" && <ScalarInput label="固定值" kind={item.type} value={item.value} onEdit={(value) => edit({ value })} />}
    {item.source !== "page" && <details open={item.min !== undefined || item.max !== undefined || Boolean(item.enum)}>
      <summary className="cursor-pointer text-xs text-fg-muted">可选限制 · 枚举和范围</summary>
      {(item.type === "integer" || item.type === "string") && <div className="mt-2 grid grid-cols-2 gap-2">
        <Input label={item.type === "integer" ? "最小值" : "最短长度"} type="number" required={false} value={item.min}
          onEdit={(v) => edit({ min: v ? Number(v) : undefined })} />
        <Input label={item.type === "integer" ? "最大值" : "最长长度"} type="number" required={false} value={item.max}
          onEdit={(v) => edit({ max: v ? Number(v) : undefined })} />
      </div>}
      {item.enum?.map((v, index) => <div className="mt-2 flex items-end gap-1" key={index}>
        <ScalarInput label={`枚举值 ${index + 1}`} kind={item.type} value={v} onEdit={(next) =>
          edit({ enum: item.enum!.map((value, i) => i === index ? next ?? "" : value) })} />
        <Button variant="ghost" size="sm" onClick={() => edit({ enum: item.enum!.length === 1 ? undefined : item.enum!.filter((_, i) => i !== index) })}>移除枚举值</Button>
      </div>)}
      <Button size="sm" className="mt-2" onClick={() => edit({ enum: [...(item.enum ?? []), ""] })}>添加枚举值</Button>
    </details>}
    <div className="flex items-center justify-between gap-2 text-xs">
      <label><input type="checkbox" checked={item.required ?? true} onChange={(e) => edit({ required: e.target.checked })} /> 必填</label>
      <Button size="sm" variant="ghost" onClick={remove}>移除参数</Button>
    </div>
  </fieldset>;
}

function OutputFields({ item, edit, remove }: {
  item: Field; edit: (next: Partial<Field>) => void; remove: () => void;
}) {
  return <fieldset className="grid min-w-0 gap-2 rounded-md bg-bg-muted p-3">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Input label="字段名" value={item.name} onEdit={(name) => edit({ name })} />
      <Input label="业务名称" value={item.label} onEdit={(label) => edit({ label })} />
      <Select label="字段类型" value={item.type} options={fieldTypes} onEdit={(type) => edit({ type })} />
      <Input label="单位" required={item.type === "decimal"} value={item.unit} onEdit={(unit) => edit({ unit: unit || undefined })} />
    </div>
    <div className="flex flex-wrap items-end gap-4 text-xs">
      <Input label="行内指针（可选）" required={false} placeholder={item.name ? "/" + item.name : "例如：/amount"}
        value={item.pointer} onEdit={(pointer) => edit({ pointer: pointer || undefined })} />
      <label><input type="checkbox" checked={Boolean(item.internal)} onChange={(e) => edit({ internal: e.target.checked })} /> 仅内部校验</label>
      <label><input type="checkbox" checked={Boolean(item.nullable)} onChange={(e) => edit({ nullable: e.target.checked })} /> 允许空值</label>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={remove}>移除字段</Button>
    </div>
  </fieldset>;
}

const responseFields = {
  rows: "业务行", success: "成功状态", scope: "实际范围", complete: "完整性",
  data_as_of: "数据截止时间", missing_dates: "缺失日期", estimated: "暂估状态"
} as const;

export function ApiContractForm({ value: c, targets, existing, onChange, onSave, busy }: {
  value: ApiInput; targets: string[]; existing: boolean; onChange: (value: ApiInput) => void; onSave: () => void; busy: boolean;
}) {
  const update = (changes: Partial<ApiInput>) => onChange({ ...c, ...changes });
  const { semantic, response, trial, pagination } = c;
  function updateParameter(i: number, changes?: Partial<Parameter>) {
    const old = c.parameters[i];
    const item = changes ? { ...old, ...changes } : undefined;
    const parameters = item ? c.parameters.map((p, j) => j === i ? item : p) : c.parameters.filter((_, j) => j !== i);
    const samples = { ...trial.parameters };
    if (old.source === "user" && (old.name !== item?.name || item?.source !== "user" || old.type !== item.type)) delete samples[old.name];
    update({ parameters, trial: { ...trial, parameters: samples } });
  }
  const successKind = typeof response.success_value === "number" ? "integer" : typeof response.success_value === "boolean" ? "boolean" : "string";
  return <form id="api-operation-form" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
    <fieldset disabled={busy} className="grid min-w-0 gap-5">
      <div className="grid grid-cols-2 gap-3">
        <Input label="连接 ID" value={c.connection_id} disabled={existing} placeholder="例如：sales_live" onEdit={(connection_id) => update({ connection_id })} />
        <Input label="只读操作" value={c.source} disabled={existing} placeholder="例如：daily_net" onEdit={(source) => update({ source })} />
        <label className="grid gap-1 text-xs text-fg-muted">批准目标
          <select className="pl-input" required value={c.target_id} onChange={(e) => update({ target_id: e.target.value })}>
            <option value="">请选择目标别名</option>
            {targets.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <Select label="请求方法" value={c.method} options={{ GET: "GET", POST: "POST · 只读查询" }} onEdit={(method) => update({ method })} />
        <div className="col-span-2">
          <Input label="固定路径" placeholder="例如：/sales/daily" value={c.path} onEdit={(path) => update({ path })} />
        </div>
        <Input label="接口版本" value={c.version} onEdit={(version) => update({ version })} />
        <Input label="负责人" value={c.owner} onEdit={(owner) => update({ owner })} />
        <Input label="只读依据" placeholder="例如：提供方只读审批编号" value={c.read_only_evidence}
          onEdit={(read_only_evidence) => update({ read_only_evidence })} />
        <Input label="复核人" value={c.reviewer} onEdit={(reviewer) => update({ reviewer })} />
      </div>
      {!targets.length && <p className="pl-error" role="alert">尚未批准任何目标。请联系部署方绑定上游及正式凭据。</p>}
      <Block title="请求参数" hint="必须指定一个必填的文本参数作为策略范围。POST 仍须提供只读依据。">
        {c.parameters.map((item, index) => <ParameterFields key={index} item={item}
          edit={(change) => updateParameter(index, change)} remove={() => updateParameter(index)} />)}
        <Button className="justify-self-start" size="sm" disabled={c.parameters.length >= 64}
          onClick={() => update({ parameters: [...c.parameters, { name: "", source: "user", in: "query", type: "string" }] })}>添加参数</Button>
      </Block>
      <Block title="返回字段" hint="将范围字段标记为仅内部校验。精确小数应同时标注单位。">
        {c.fields.map((item, index) => <OutputFields key={index} item={item}
          edit={(change) => update({ fields: c.fields.map((f, i) => i === index ? { ...item, ...change } : f) })}
          remove={() => update({ fields: c.fields.filter((_, i) => i !== index) })} />)}
        <Button className="justify-self-start" size="sm" disabled={c.fields.length >= 100}
          onClick={() => update({ fields: [...c.fields, { name: "", label: "", type: "string" }] })}>添加字段</Button>
        <div className="grid grid-cols-2 gap-3">
          <Input label="范围字段名" value={c.scope_field} onEdit={(scope_field) => update({ scope_field })} />
          <Input label="业务时区" value={c.timezone} onEdit={(timezone) => update({ timezone })} />
          <Input label="业务粒度" value={c.grain} placeholder="例如：order" onEdit={(grain) => update({ grain })} />
          <Input label="粒度键（多个用英文逗号分隔）" value={c.keys.join(",")} onEdit={(keys) => update({ keys: keys.split(",") })} />
        </div>
      </Block>
      <Block title="响应校验" hint="填写从响应根节点开始的 JSON 指针。无数据截止时间时，单据可留空，日序列必须提供。">
        <div className="grid grid-cols-2 gap-3">
          <Select label="成功值类型" value={successKind} options={{ integer: "整数", string: "文本", boolean: "布尔值" }}
            onEdit={(kind) => update({ response: { ...response, success_value: kind === "boolean" ? true : kind === "integer" ? 0 : "" } })} />
          <ScalarInput label="成功值" kind={successKind} value={response.success_value}
            onEdit={(next) => update({ response: { ...response, success_value: next ?? "" } })} />
          {(Object.keys(responseFields) as (keyof typeof responseFields)[]).map((key) =>
            key === "missing_dates" && !semantic ? null : <Input key={key} label={responseFields[key]} value={response[key]}
              required={key !== "estimated" && (key !== "data_as_of" || Boolean(semantic))}
              onEdit={(v) => update({ response: { ...response, [key]: v || undefined } })} />)}
        </div>
        <label className="text-sm"><input type="checkbox" checked={Boolean(pagination)} onChange={(e) =>
          update({ pagination: e.target.checked ? { kind: "cursor", next: "", snapshot: "" } : undefined })} /> 上游分页</label>
        {pagination && <div className="grid grid-cols-3 gap-3">
          <Select label="分页方式" value={pagination.kind} options={{ cursor: "游标", page: "页号" }}
            onEdit={(kind) => update({ pagination: { ...pagination, kind } })} />
          <Input label="下一页指针" value={pagination.next} onEdit={(next) => update({ pagination: { ...pagination, next } })} />
          <Input label="快照指针" value={pagination.snapshot} onEdit={(snapshot) => update({ pagination: { ...pagination, snapshot } })} />
          <p className="col-span-3 text-xs text-fg-muted">请在请求参数中指定一个内部分页参数。</p>
        </div>}
      </Block>
      <Block title="查询能力" hint="默认仅支持固定操作。日序列还可按单一业务日维度做语义问数。">
        <label className="text-sm"><input type="checkbox" checked={Boolean(semantic)} onChange={(e) =>
          update(e.target.checked
            ? { grain: "day", semantic: { dimensions: [c.keys[0] ?? ""], measures: [], from: "", to: "", estimated: "", max_days: 31 } }
            : { semantic: undefined, response: { ...response, missing_dates: undefined }, grain: c.grain === "day" ? "" : c.grain })} /> 支持按日语义问数</label>
        {semantic && <div className="grid grid-cols-2 gap-3">
          <Input label="日期维度" value={semantic.dimensions[0]} onEdit={(day) => update({ semantic: { ...semantic, dimensions: [day] }, keys: [day] })} />
          <Input label="度量（多个用英文逗号分隔）" value={semantic.measures.join(",")}
            onEdit={(v) => update({ semantic: { ...semantic, measures: v.split(",") } })} />
          <Input label="起始日期参数" value={semantic.from} onEdit={(from) => update({ semantic: { ...semantic, from } })} />
          <Input label="结束日期参数" value={semantic.to} onEdit={(to) => update({ semantic: { ...semantic, to } })} />
          <Input label="暂估字段名" value={semantic.estimated} onEdit={(estimated) => update({ semantic: { ...semantic, estimated } })} />
          <Input label="最多查询天数" type="number" min={1} max={31} value={semantic.max_days}
            onEdit={(v) => update({ semantic: { ...semantic, max_days: v ? Number(v) : undefined } })} />
        </div>}
      </Block>
      <Block title="隔离试查" hint="只填上游批准的测试分区和合成样本。请勿填写密钥或真实业务数据。">
        <div className="grid grid-cols-2 gap-3">
          <Input label="测试分区" value={trial.scope} onEdit={(scope) => update({ trial: { ...trial, scope } })} />
          <Input label="分区证明指针" value={trial.proof_pointer} onEdit={(proof_pointer) => update({ trial: { ...trial, proof_pointer } })} />
          <Input label="证明期望值" value={trial.proof_value} onEdit={(proof_value) => update({ trial: { ...trial, proof_value } })} />
          {c.parameters.filter((p) => p.source === "user" && p.name).map((p, i) =>
            <ScalarInput key={i} label={`合成样本 · ${p.name}`} kind={p.type} required={p.required ?? true}
              value={Object.hasOwn(trial.parameters, p.name) ? trial.parameters[p.name] : undefined}
              onEdit={(value) => {
                const parameters = { ...trial.parameters };
                if (value === undefined) delete parameters[p.name];
                else if (!["__proto__", "constructor", "prototype"].includes(p.name)) parameters[p.name] = value;
                update({ trial: { ...trial, parameters } });
              }} />)}
        </div>
      </Block>
    </fieldset>
  </form>;
}
