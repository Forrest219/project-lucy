import { blankLimit, type LimitRow } from "../../lib/delegationLimits";
import { Button } from "../ui";

type Props = { personal: boolean; rows: LimitRow[]; onChange: (rows: LimitRow[]) => void };
export function DelegationLimits({ personal, rows, onChange }: Props) {
  return <fieldset className="grid gap-2">
    <legend className="font-medium">{personal ? "个人行限制上限" : "可授来源和工具"}</legend>
    <p className="text-fg-muted">{personal
      ? "每行指定一列，值用逗号分隔。只允许收窄现有范围。"
      : "每行只允许一个来源使用一种工具。逐项列出需要保留和新增的组合。"}</p>
    {rows.map((row, index) => {
      const input = (key: keyof LimitRow, label: string, placeholder: string) =>
        <label>{label}<input className="pl-input" translate="no" placeholder={placeholder} value={row[key]}
          onChange={e => onChange(rows.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item))} /></label>;
      return <div key={index} role="group" aria-label={"范围 " + (index + 1)} className="flex flex-wrap items-end gap-2">
        {input("connection", "连接标识", "sqlite-demo")}
        {input("source", "来源", "main.orders")}
        {personal ? input("field", "列名", "region") : input("field", "工具标识", "data_query_run")}
        {personal && input("values", "允许值", "东区,西区")}
        {rows.length > 1 && <Button variant="ghost" onClick={() => onChange(rows.filter((_, i) => i !== index))}>移除此行</Button>}
      </div>;
    })}
    <div><Button onClick={() => onChange([...rows, blankLimit()])}>增加一行</Button></div>
  </fieldset>;
}
