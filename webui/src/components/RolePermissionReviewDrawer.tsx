import * as Dialog from "@radix-ui/react-dialog";
import type { RefObject } from "react";
import type { PermissionImpactSummary } from "../lib/rolePermissionDraft";
import { formatToolNameLabel, type ToolNameIndex } from "../lib/mcpToolNames";

/** REQ-0161 §5.3 — 配置运维复制在确认面展示的控制面授权摘要（完整连接 ID 可核对）。 */
export type ControlPlaneCopySummary = {
  roleId: string;
  grants: Array<{
    tools: string[];
    asset_kinds: string[];
    connections?: string[];
  }>;
};

export type RolePermissionReviewDrawerProps = {
  open: boolean;
  impact: PermissionImpactSummary;
  diff: string;
  proposedYaml?: string;
  assistantChanges?: string[];
  /** REQ-0389 SC-01 / E5 — 仅备注变更：明确本次不提交授权变更。 */
  descriptionOnly?: boolean;
  /** REQ-0389 E7 / SC-04 — 历史未分类工具边界提示（不改写授权）。 */
  unclassifiedTools?: string[];
  controlPlaneCopy?: ControlPlaneCopySummary;
  onClose: () => void;
  onConfirm: () => void;
  pending?: boolean;
  deleteMode?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** REQ-0378 — read-only tool-name projection. Raw YAML/diff stays verbatim. */
  toolIndex?: ToolNameIndex;
};

const RISK_LABEL: Record<PermissionImpactSummary["risk"], string> = {
  expanded: "权限扩大",
  contracted: "权限收缩",
  mixed: "同时扩大与收缩",
  unchanged: "未检测到范围变化",
};

function ChangeList({ title, values, empty = "无", className, translate, formatValue }: { title: string; values: string[]; empty?: string; className?: string; translate?: "no"; formatValue?: (value: string) => string }) {
  return (
    <div className={className} translate={translate}>
      <p className="text-sm font-medium">{title}</p>
      {values.length === 0 ? <p className="mt-1 text-xs text-fg-muted">{empty}</p> : (
        <ul className="mt-1 grid gap-1 text-xs text-fg-muted">
          {values.map((value) => <li key={value} className="notranslate" translate="no">{formatValue ? formatValue(value) : value}</li>)}
        </ul>
      )}
    </div>
  );
}

export function RolePermissionReviewDrawer({
  open,
  impact,
  diff,
  proposedYaml,
  assistantChanges,
  descriptionOnly = false,
  unclassifiedTools,
  controlPlaneCopy,
  onClose,
  onConfirm,
  pending = false,
  deleteMode = false,
  returnFocusRef,
  toolIndex,
}: RolePermissionReviewDrawerProps) {
  const formatToolValue = (value: string) => formatToolNameLabel(value, toolIndex);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !pending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="pl-drawer-overlay" />
        <Dialog.Content
          className="pl-drawer-panel pl-drawer-panel--change-detail"
          data-testid="role-permission-review-drawer"
          aria-describedby="permission-review-description"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocusRef?.current?.focus();
          }}
        >
          <header className="pl-drawer-header">
            <div>
              <Dialog.Title className="pl-panel-title">{deleteMode ? "确认删除 Role" : "确认权限变更"}</Dialog.Title>
              <Dialog.Description id="permission-review-description" className="mt-1 text-sm text-fg-muted">
                {deleteMode ? "删除后无法由此页面恢复，请确认影响范围。" : "系统已完成 dryRun。确认后才会正式写入权限配置。"}
              </Dialog.Description>
            </div>
            <Dialog.Close className="pl-btn pl-btn--ghost pl-drawer-close pl-drawer-close--prominent" disabled={pending}>关闭</Dialog.Close>
          </header>

          <div className="pl-drawer-body min-h-0 flex-1 content-start overflow-auto">
            {descriptionOnly && !deleteMode ? (
              <section
                className="mb-3 grid gap-2 rounded-md border border-border-default bg-bg-muted/40 p-3"
                aria-label="仅更新备注"
                data-testid="role-review-description-only"
              >
                <h3 className="text-sm font-semibold">仅更新备注</h3>
                <p className="text-xs text-fg-muted">
                  本次保存只修改角色说明，不提交授权（allow）变更；现有工具、连接与行级策略保持原样。
                </p>
              </section>
            ) : null}
            {!!unclassifiedTools?.length && !deleteMode ? (
              <section
                className="mb-3 grid gap-2 rounded-md border border-warning-strong p-3"
                aria-label="历史未分类工具"
                data-testid="role-review-unclassified-tools"
              >
                <h3 className="text-sm font-semibold text-warning-strong">历史未分类工具</h3>
                <p className="text-xs text-fg-muted">
                  以下工具未在工具目录中登记：仅修改备注保存时会原样保留授权且运行时仍会拒绝执行；显式修改授权后如仍未移除，服务端将拒绝保存。
                </p>
                <ul className="grid gap-1 text-xs text-warning-strong">
                  {unclassifiedTools.map((tool) => (
                    <li key={tool}>
                      <code className="notranslate" translate="no">{tool}</code>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {!!assistantChanges?.length && <section className="mb-3 grid gap-2" aria-label="配置助手任务变更">
              <h3 className="text-sm font-semibold">配置助手任务变更</h3>
              <ul>{assistantChanges.map(item => <li key={item}>{item}</li>)}</ul>
              <p className="text-sm">影响所有引用此角色的助手。仍需单独核对对象委托、业务权限和凭证。</p>
            </section>}
            {controlPlaneCopy ? (
              <section className="mb-3 grid gap-2" aria-label="控制面授权" data-testid="role-review-ops-summary">
                <h3 className="text-sm font-semibold">控制面授权</h3>
                <p className="text-xs text-fg-muted">
                  新 Role <code className="notranslate" translate="no">{controlPlaneCopy.roleId}</code>
                  将授予如下固定工具与授权连接；保存后落入正式配置。
                </p>
                <ul className="grid gap-2">
                  {controlPlaneCopy.grants.map((grant) => (
                    <li key={grant.tools.join(",")} className="rounded-md border border-border-default p-3 text-xs">
                      <p className="font-medium"><code className="notranslate" translate="no">{grant.tools.map(formatToolValue).join("、")}</code></p>
                      <p className="mt-1 text-fg-muted">资产种类：<code className="notranslate" translate="no">{grant.asset_kinds.join("、")}</code></p>
                      <p className="mt-1 text-fg-muted">授权连接：<code className="notranslate" translate="no">{grant.connections?.join("、") || "未配置"}</code></p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="grid gap-3" aria-label="结构化变化">
              <h3 className="text-sm font-semibold">结构化变化</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <ChangeList title="新增表" values={impact.tablesAdded} />
                <ChangeList title="移除表" values={impact.tablesRemoved} />
                <ChangeList title="新增 MCP 工具" values={impact.toolsAdded} className="notranslate" translate="no" formatValue={formatToolValue} />
                <ChangeList title="移除 MCP 工具" values={impact.toolsRemoved} className="notranslate" translate="no" formatValue={formatToolValue} />
                <ChangeList title="行级策略变化" values={impact.rowPoliciesChanged} />
                <div>
                  <p className="text-sm font-medium">启用目录绑定</p>
                  <p className="mt-1 text-xs text-fg-muted">
                    {impact.catalogBoundChange === "enabled" ? "将启用" : impact.catalogBoundChange === "disabled" ? "将关闭" : "无变化"}
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-md border border-warning-strong bg-warning-soft p-3" aria-label="风险">
              <h3 className="text-sm font-semibold text-warning-strong">风险：{RISK_LABEL[impact.risk]}</h3>
              {impact.catalogBoundChange === "enabled" ? <p className="mt-1 text-xs text-warning-strong">后续新启用的表会自动进入，并走扩权审计。</p> : null}
            </section>

            <section>
              <h3 className="notranslate text-sm font-semibold" translate="no">受影响 Agent</h3>
              {impact.affectedAgents.length === 0 ? <p className="notranslate mt-1 text-xs text-fg-muted" translate="no">当前没有 Agent 引用此 Role。</p> : (
                <ul className="mt-2 grid gap-1 text-xs text-fg-muted">
                  {impact.affectedAgents.map((user) => <li key={user.id}><span>{user.name}</span>（<code className="notranslate" translate="no">{user.id}</code>）</li>)}
                </ul>
              )}
            </section>

            {impact.rejectedToolsRemoved.length > 0 ? (
              <section className="rounded-md border border-warning-strong p-3" data-testid="role-review-rejected-tools">
                <h3 className="text-sm font-semibold">保存时将移除的系统禁止工具</h3>
                <ul className="mt-2 grid gap-1 text-xs text-warning-strong">
                  {impact.rejectedToolsRemoved.map((tool) => <li key={tool}><code className="notranslate" translate="no">{tool}</code>：系统拒绝，保存后从授权中移除</li>)}
                </ul>
              </section>
            ) : null}

            <details>
              <summary className="cursor-pointer text-sm font-medium">完整 YAML diff</summary>
              <pre className="pl-diff-viewer mt-2 max-h-96 overflow-auto text-xs notranslate" translate="no" data-testid="role-diff">{diff}</pre>
              {proposedYaml ? (
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs">完整 proposed YAML</summary>
                  <pre className="pl-diff-viewer mt-2 max-h-80 overflow-auto text-xs notranslate" translate="no">{proposedYaml}</pre>
                </details>
              ) : null}
            </details>
          </div>

          <footer className="pl-drawer-footer pl-drawer-footer-border-t">
            <Dialog.Close className="pl-btn pl-btn--ghost" disabled={pending}>取消</Dialog.Close>
            <button type="button" data-testid="role-review-confirm" className={`pl-btn ${deleteMode ? "pl-btn--danger" : "pl-btn--primary"}`} onClick={onConfirm} disabled={pending}>
              {pending ? "保存中…" : deleteMode ? "确认删除" : "确认保存"}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
