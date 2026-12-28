import { useState } from "react";
import { useRolesAgentDraftGuard } from "../../lib/useRolesAgentDraftGuard";
import { Link } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { AsyncRegion, Button, ConfirmDialog, DataGrid } from "../../components/ui";
import { useOverlayFocusReturn } from "../../components/ui/useOverlayFocusReturn";
import { useFieldPruning, type FieldPruning, type physicalTableScope } from "./useFieldPruning";

const filters = { all: "全部", exposed: "已暴露", hidden: "未暴露", suggested: "建议裁剪" };
const display = (value: unknown) => value == null ? "空值" : typeof value === "object" ? JSON.stringify(value) : String(value);
const status = (visible: boolean) => visible ? "已暴露" : "未暴露";
const referenceNames: Record<string, string> = {
  measure: "指标", dimension: "维度", join: "关联", row_policy: "行级策略", segment: "分群", grain: "行粒度"
};

function References({ entries, inline = false }: { entries: NonNullable<FieldPruning["save"]["conflicts"]>; inline?: boolean }) {
  return <ul className="grid gap-1 break-all text-xs">
    {entries.map((ref, index) => (
      <li key={index}>
        {!inline && <span className="notranslate" translate="no">{ref.column} · </span>}{referenceNames[ref.kind] ?? "引用"}
        {" "}<span className="notranslate" translate="no">{ref.name} · {ref.filePath} {ref.location}</span>
      </li>
    ))}
  </ul>;
}

function Preview({ state }: { state: FieldPruning }) {
  const { pending, value, error } = state.preview;
  if (error) return <div role="alert" className="pl-notice" data-testid="adpp-preview-error">
    {error} <Button size="sm" onClick={() => state.probe("preview")}>重试</Button>
  </div>;
  if (pending) return <div data-testid="adpp-preview-loading">
    <AsyncRegion label="样本预览" status="pending" minHeight={40}>{null}</AsyncRegion>
  </div>;
  if (!value) return null;
  const { columns, rows, rowCount, rowCountEstimated, truncated } = value;
  return (
    <div className="grid min-w-0 gap-2" data-testid={rows.length ? "adpp-preview-ready" : "adpp-preview-empty"}>
      <div className="pl-notice flex flex-wrap items-center gap-2" role="status">
        <span data-testid="adpp-row-count">{rowCount == null ? "暂无行数估算" :
          (rowCountEstimated ? "估算 " : "共 ") + rowCount.toLocaleString("zh-CN") + " 行"}</span>
        <span>本次预览 {rows.length} 行</span>
        {truncated ? <span data-testid="adpp-truncated">样本已截断，达到行数或字节上限。</span> : null}
      </div>
      {rows.length ? (
        <div data-adpp-sensitive="" className="min-w-0">
          <DataGrid<unknown[]> aria-label="样本预览" rows={rows} scrollClassName="max-h-40" stickyHeader
            getRowKey={(_, index) => index}
            columns={columns.map((name, i) => ({
              id: String(i),
              header: <span className="notranslate" translate="no">{name}</span>,
              render: row => <span className="notranslate block max-w-48 truncate" translate="no">{display(row[i])}</span>
            }))}
          />
        </div>
      ) : <p className="pl-notice">{truncated ? "受字节上限限制，没有可展示的样本行。" : "当前表为 0 行，暂无样本。"}</p>}
    </div>
  );
}

export function FieldControls({ state, quick = false }: { state: FieldPruning; quick?: boolean }) {
  const [expanded, setExpanded] = useState(true);
  const { exposure, fields, hidden, save, profile, preview } = state;
  const snapshot = exposure.value;
  const suggestions = [...fields.values()].filter(field => field.suggestion && field.exposed);
  const busy = profile.pending || preview.pending;
  return (
    <div className="grid min-w-0 gap-2">
      <p className="pl-notice mb-0">
        业务暴露裁剪 ≠ 列级安全。字段列表保留全量库存，字段暴露开关随待发布进入发布激活后才对
        {" "}<span className="notranslate" translate="no">Agent</span>{" "}数据面生效。所有角色共用同一暴露范围。
      </p>
      {state.denied ? <p className="pl-notice" data-testid="adpp-denied">当前账号没有此连接的数据治理权限。</p> :
        state.noInventory ? <p className="pl-notice" data-testid="adpp-inventory-empty">
          未找到表或表中没有可用物理列。<Button size="sm" onClick={state.read}>重新读取</Button>
        </p> : <AsyncRegion label="字段暴露" status={exposure.error ? "error" : snapshot ? "success" : "pending"}
          error={exposure.error && new Error(exposure.error)} onRetry={state.read} minHeight={40}>
          {snapshot && <>
            <div className="flex flex-wrap items-center justify-between gap-2" data-testid="adpp-inventory">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <strong>字段暴露</strong>
                <span>当前激活 · 未暴露 {snapshot.activeExcluded.length} 列</span>
                <span>{snapshot.hasDraft ? "草稿 · 未暴露 " + snapshot.draftExcluded.length + " 列" : "暂无待发布草稿"}</span>
                {state.dirty && <span className="pl-status-badge pl-status-badge--pending" data-testid="adpp-dirty">
                  未保存 · 将隐藏 {hidden.size} 列
                </span>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!quick && <>
                  <Button size="sm" disabled={busy} onClick={() => {
                    if (preview.value) setExpanded(!expanded);
                    else { setExpanded(true); void state.probe("preview"); }
                  }}>{preview.value && expanded ? "收起样本预览" : "查看样本预览"}</Button>
                  <Button size="sm" disabled={busy} onClick={() => state.probe("profile")}>
                    {profile.value ? "刷新画像" : "生成画像"}
                  </Button>
                </>}
                <Button size="sm" variant="primary" loading={save.pending}
                  disabled={!state.dirty || save.stale} onClick={state.persist}>
                  {quick ? "保存裁剪草稿" : "保存草稿"}
                </Button>
              </div>
            </div>
            {save.saved && <p className="pl-notice" role="status" data-testid="adpp-saved">
              字段暴露草稿已保存，当前激活范围未变。请前往
              <Link className="pl-link" to="/publish/workbench">发布工作台</Link>校验并发布激活。
            </p>}
            {save.error && <div role="alert" className="pl-notice">
              {save.error}
              {save.conflicts?.length ? <div data-testid="adpp-conflicts">
                <References entries={save.conflicts} />
                <Button size="sm" onClick={() => {
                  const next = new Set(hidden);
                  save.conflicts?.forEach(ref => next.delete(ref.column));
                  state.edit(next);
                }}>保留冲突字段</Button>
              </div> : <Button size="sm" onClick={state.read}>放弃本次修改并重新读取</Button>}
            </div>}
            {expanded && <Preview state={state} />}
            {profile.pending && <div data-testid="adpp-profile-loading">
              <AsyncRegion label="字段画像" status="pending" minHeight={40}>{null}</AsyncRegion>
            </div>}
            {profile.error && <div className="pl-notice" role="alert" data-testid="adpp-profile-error">
              {profile.error} <Button size="sm" onClick={() => state.probe("profile")}>重试</Button>
            </div>}
            {profile.value && <p className="pl-notice mb-0" data-testid="adpp-profile-ready" role="status">
              字段画像来自 {profile.value.sampledRows} 行样本{profile.value.cacheHit ? "（缓存）" : ""}。
              {profile.value.sampledRows ? "非空率和近似基数仅反映样本，建议裁剪需手动应用。" : "暂无样本，无法判断字段分布。"}
            </p>}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-sm">暴露状态
                <select className="pl-input w-auto" value={state.filter}
                  onChange={e => state.setFilter(e.target.value as FieldPruning["filter"])}>
                  {Object.entries(filters).filter(([key]) => !quick || key !== "suggested")
                    .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <Button size="sm" variant="ghost" disabled={save.pending || !hidden.size} onClick={() => state.edit(new Set())}>
                全选暴露
              </Button>
              {!quick && <Button size="sm" disabled={save.pending || !suggestions.length}
                onClick={() => state.edit(new Set([...hidden, ...suggestions.map(s => s.name)]))}>应用建议裁剪</Button>}
              <Button size="sm" variant="ghost" disabled={save.pending || !state.dirty}
                onClick={() => state.edit(new Set(snapshot.draftExcluded))}>重置未保存修改</Button>
            </div>
            {!snapshot.inventoryColumns.length && <p className="pl-notice">当前表暂无物理列，请核对表结构。</p>}
          </>}
        </AsyncRegion>}
    </div>
  );
}

export function ExposureCell({ state, name }: { state: FieldPruning; name: string }) {
  const field = state.fields.get(name);
  if (!field) return <span className="text-xs text-fg-muted">未匹配物理列</span>;
  return <div className="grid gap-1 text-xs">
    <label className="inline-flex items-center gap-2 whitespace-nowrap">
      <input type="checkbox" role="switch" className="size-4 accent-primary" checked={field.exposed}
        data-testid={"adpp-toggle-" + name} aria-label={"字段暴露 " + name}
        disabled={state.save.pending || (field.locked && field.exposed)}
        onChange={e => {
          const next = new Set(state.hidden);
          if (e.currentTarget.checked) next.delete(name);
          else next.add(name);
          state.edit(next);
        }}
      />{status(field.exposed)}
    </label>
    {field.active !== field.draft && <span>激活{status(field.active)} → 草稿{status(field.draft)}</span>}
    {field.draft !== field.exposed && <span className="text-fg-muted">未保存</span>}
    {field.locked ? (field.refs.length ? <details className="max-w-48">
      <summary className="cursor-pointer">引用锁定 · {referenceNames[field.refs[0].kind] ?? "业务口径"} {field.refs.length} 处</summary>
      <References entries={field.refs} inline />
    </details> : <span>引用锁定，需先移除引用</span>) : null}
    {field.suggestion && <span className="pl-status-badge pl-status-badge--pending" data-testid="adpp-suggestion">
      建议裁剪 · {field.suggestion}
    </span>}
  </div>;
}

export function ProfileCell({ state, name }: { state: FieldPruning; name: string }) {
  const item = state.fields.get(name)?.stat;
  if (!item || !state.profile.value?.sampledRows) return <span>暂无样本</span>;
  return <div className="grid min-w-40 gap-1 text-xs" data-testid="adpp-profile-stats">
    <span>非空率 {item.nullRate == null ? "未知" : ((1 - item.nullRate) * 100).toFixed(1) + "%"} · 近似基数 {item.approxDistinct}</span>
    <span className="notranslate max-w-48 break-all line-clamp-2" translate="no" data-adpp-sensitive="">
      {item.topValues.length ? item.topValues.map(display).join("、") : "无非空样例"}
    </span>
    {item.min != null && item.max != null && <span className="notranslate max-w-48 truncate" translate="no" data-adpp-sensitive="">
      {display(item.min)} – {display(item.max)}
    </span>}
  </div>;
}

export function NoMatchingFields({ onClear }: { onClear: () => void }) {
  return <div className="pl-notice" data-testid="adpp-zero">匹配字段 0 条。
    <Button variant="ghost" size="sm" onClick={onClear}>清除筛选</Button>
  </div>;
}

// The enabled-table list remains scrollable while this drawer is loading (E12).
export function QuickTablePreview({ scope, opener, onClose, hostPending }: {
  hostPending: boolean;
  scope: ReturnType<typeof physicalTableScope>;
  opener: HTMLButtonElement;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState(false);
  const state = useFieldPruning(scope.url, true, true);
  useRolesAgentDraftGuard(hostPending || state.dirty || !!state.save.pending, false);
  const focus = useOverlayFocusReturn(opener);
  const rows = [...state.fields.values()].filter(field =>
    (!state.accepted || state.accepted.has(field.name)) &&
    field.name.toLowerCase().includes(search.trim().toLowerCase()));
  function close() {
    if (state.save.pending) return;
    if (state.dirty) setConfirm(true);
    else onClose();
  }
  return <>
    <Dialog.Root open modal={false} onOpenChange={open => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Content className="pl-drawer-panel max-w-3xl" data-testid="adpp-drawer"
          onInteractOutside={event => event.preventDefault()} {...focus}>
          <header className="pl-drawer-header">
            <div className="grid min-w-0 gap-1">
              <Dialog.Title className="text-base font-semibold">快速探查</Dialog.Title>
              <Dialog.Description className="notranslate break-all text-sm text-fg-muted" translate="no">
                {scope.label}
              </Dialog.Description>
            </div>
            <Button variant="ghost" size="sm" onClick={close} disabled={state.save.pending}>关闭</Button>
          </header>
          <FieldControls state={state} quick />
          {state.exposure.value && !!state.fields.size && <>
            <input aria-label="搜索字段" placeholder="搜索字段…" type="search" data-testid="adpp-search"
              className="pl-input" value={search} onChange={e => setSearch(e.target.value)} />
            {rows.length ? <DataGrid rows={rows} aria-label="快速修剪" stickyHeader getRowKey={row => row.name}
              columns={[
                { id: "name", header: "字段名", render: row =>
                  <span className="notranslate break-all" translate="no">{row.name}</span> },
                { id: "type", header: "类型", render: row =>
                  <span className="notranslate" translate="no">{row.type}</span> },
                { id: "exposed", header: "字段暴露", render: row => <ExposureCell state={state} name={row.name} /> }
              ]} /> : <NoMatchingFields onClear={() => { setSearch(""); state.setFilter("all"); }} />}
          </>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    <ConfirmDialog open={confirm} title="放弃未保存的裁剪修改？" description="关闭后将丢失本次修改，已保存的草稿不受影响。"
      confirmLabel="放弃修改" onOpenChange={setConfirm} onConfirm={onClose} />
  </>;
}
