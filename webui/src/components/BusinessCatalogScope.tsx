import { BUSINESS_CATALOG, BUSINESS_LABEL, BUSINESS_NOTICE } from "../lib/businessCatalog";
import type { RolePermissionDraft } from "../lib/rolePermissionDraft";

type Scope = RolePermissionDraft["scope"];
export function BusinessCatalogConfirmation({ checked, onChange }: {
  checked: boolean; onChange: (value: boolean) => void;
}) {
  return <label className="my-3 flex items-start gap-2 rounded-md border border-border-default p-3 text-sm">
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
    <span>我确认授予{BUSINESS_LABEL}。{BUSINESS_NOTICE}</span>
  </label>;
}

export function TableScopeOptions({ value, onChange, owner, disabled }: {
  value: Scope; onChange: (mode: Scope["mode"]) => void; owner: boolean; disabled: boolean;
}) {
  return <fieldset className="grid gap-2" disabled={disabled}>
    <legend className="mb-2 text-sm font-medium">表范围</legend>
    {([
      ["names", "指定数据表", "只授权明确选择的表，可设置行限制。"],
      ["catalog_bound", "跟随指定连接的启用表", "只跟随选定连接内的启用表，未来新连接不加入。"],
      [BUSINESS_CATALOG, BUSINESS_LABEL, owner ? BUSINESS_NOTICE : "仅所有者可以授予此范围。"]
    ] as const).map(([mode, label, help]) =>
      <label className="flex items-start gap-2 text-sm" key={mode}>
        <input type="radio" name="role-table-scope" checked={value.mode === mode}
          disabled={mode === BUSINESS_CATALOG && !owner} onChange={() => onChange(mode)} />
        <span>{label}<span className="block text-xs text-fg-muted">{help}</span></span>
      </label>)}
  </fieldset>;
}
