/**
 * Lucy v0.25 — L25-14 R2 最终行约束预览 / DNF 展示 (§3.2 / §6.1, V08–V11).
 *
 * Authority: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §3.2 (展示结构必须保持 DNF 形态), §6.1 (预览区固定边界说明),
 *   webui/docs/00-product-terminology-standard.md (行权限：全部行 / 等于 / 属于).
 * Presentation revision: docs/specs/lucy-20261030-row-policy-view-presentation-spec.md
 *   §5.4 (本页传入的可选 prop), D9 / D10.
 * Phase 0 UX: docs/specs/lucy-20261128-row-policy-config-ux-phase0-spec.md (A／B).
 *
 * Why this component exists instead of reusing `lib/row-grant-preview.ts`:
 * that formatter flattens the predicates into one ` AND ` string and truncates at
 * three predicates, so it cannot show the OR-of-AND structure and it loses
 * information. A flattened display would make the union look STRICTER than it is.
 *
 * The component never claims 「行权限：全部行」 when the catalog was unavailable or
 * the preview failed — an operations-side reason is shown instead.
 *
 * ─── 可选 prop 的合同 ────────────────────────────────────────────────────────
 *
 * The four optional props below are used by the row policy VIEW page only.
 * Every one of them has a default that keeps the CURRENT behaviour, so the
 * role editor (which passes none of them) renders exactly as before:
 *
 *   boundaryPlacement   "top"（默认）= 边界句在上；"footnote" = 边界句在结论下方
 *   children             undefined（默认）= 没有中间插槽
 *   collapseUniformAllRows false（默认）= Agent 不折叠，逐个平铺
 *   predicateLayout      "inline"（默认）= 今天的单行；"stacked" = 一支一块
 *
 * Phase 0 extras (also optional, defaults preserve prior behaviour):
 *
 *   thisRoleHasRowConditions  undefined = 不展示「本角色条件」区（视图页）
 *   hideAllRowAgents          false = 不隐藏全部行 Agent（角色编辑页）
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

export interface RowPolicyDnfPredicate {
  field: string;
  op: "eq" | "in" | "not_in";
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
}

/** Inline draft predicates from Role editor. Scalar members keep their read-back types. */
export interface RowPolicyThisRolePredicate {
  field: string;
  op: "eq" | "in" | "not_in";
  value?: string | number | boolean | Array<string | number | boolean>;
  values?: Array<string | number | boolean>;
}

export type RowPolicyDnfGrant =
  | { kind: "all" }
  | { kind: "scoped"; digest?: string; orArms?: RowPolicyDnfPredicate[][] }
  | null
  | undefined;

export interface RowPolicyDnfAgentRow {
  agentId: string;
  finalRows: RowPolicyDnfGrant;
  /**
   * The read-only authorization summary deep link of this Agent. When absent
   * the Agent row renders no link — the role editor never passes one.
   */
  summaryHref?: string;
}

export interface RowPolicyDnfPreviewProps {
  /** The union across Roles (OR). */
  effectiveRowGrant?: RowPolicyDnfGrant;
  /** The Roles that contributed a branch to the union. */
  roleIds?: string[];
  /** Per-Agent final rows: the union AND the Agent's personal row limits. */
  finalRowsByAgent?: RowPolicyDnfAgentRow[];
  /**
   * The operations-side reason when the final row constraints could not be
   * computed (清单不可用 / 目录能力未知 / 编译失败). When set, the component must
   * NOT claim 「行权限：全部行」.
   */
  unavailableReason?: string | null;
  /** Extra content rendered under the preview (e.g. the candidate digest). */
  footer?: ReactNode;
  /**
   * Where the boundary sentence sits. `"top"` (default) keeps today's order —
   * the sentence is above the union. `"footnote"` puts it right under the
   * union, so the conclusion is read before the caveat.
   */
  boundaryPlacement?: "top" | "footnote";
  /**
   * Extra content between the union section and the Agent section. The row
   * policy view puts the Role groups here so the reading order is
   * 结论 → 边界句 → 角色 → Agent.
   */
  children?: ReactNode;
  /**
   * Collapse the Agent list into ONE uniform sentence when every Agent's final
   * rows are `all`. The per-Agent rows still render after 「展开」. Default
   * `false` keeps today's flat list. Ignored when `hideAllRowAgents` is true
   * (Phase 0 B takes precedence).
   */
  collapseUniformAllRows?: boolean;
  /**
   * How the OR branches are laid out. `"inline"` (default) is today's single
   * line; `"stacked"` gives every branch its own block with a visible 「或」
   * between the branches.
   */
  predicateLayout?: "inline" | "stacked";
  /**
   * Visible heading for the union section. Default keeps today's
   * 「最终行约束（角色并集）」 so the role editor is unchanged.
   */
  unionHeading?: string;
  /**
   * Visible heading for the per-Agent section. Default keeps today's
   * 「最终行约束（与个人行限制相交）」.
   */
  agentsHeading?: string;
  /**
   * How each Agent row lays out the subject and the conclusion. `"stack"`
   * (default) keeps today's flex wrap; `"columns"` is the row-policy view's
   * left-subject / right-conclusion grid (Spec §5.5).
   */
  subjectRowLayout?: "stack" | "columns";
  /**
   * Phase 0 A — when defined (boolean), show 「本角色对该表的行条件」.
   * Role editor always passes this; the view page omits it.
   */
  thisRoleHasRowConditions?: boolean;
  /** Phase 0 A — template name bound on this Role for the table. */
  thisRoleTemplateName?: string;
  /** Phase 0 A — inline predicates drafted on this Role for the table. */
  thisRoleInlinePredicates?: RowPolicyThisRolePredicate[];
  /**
   * Phase 0 B — hide Agents whose finalRows are `all` until the operator
   * expands them. Row policy view enables this; role editor leaves default.
   */
  hideAllRowAgents?: boolean;
}

function formatValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value ?? "");
}

/** Terminology: 等于 / 属于 / 不属于 (webui/docs/00-product-terminology-standard.md). */
export function formatDnfPredicate(predicate: RowPolicyDnfPredicate): string {
  const field = predicate.field;
  if (predicate.op === "eq") {
    return `${field} 等于 ${formatValue(predicate.value)}`;
  }
  const values = Array.isArray(predicate.values) ? predicate.values : [];
  const label = predicate.op === "not_in" ? "不属于" : "属于";
  return `${field} ${label} ${values.map((value) => formatValue(value)).join("、")}`;
}

function formatThisRolePredicate(predicate: RowPolicyThisRolePredicate): string {
  const field = predicate.field;
  if (predicate.op === "eq") {
    const raw = Array.isArray(predicate.value) ? predicate.value[0] : predicate.value;
    return `${field} 等于 ${formatValue(raw)}`;
  }
  const values = Array.isArray(predicate.values)
    ? predicate.values
    : Array.isArray(predicate.value)
      ? predicate.value
      : predicate.value !== undefined
        ? [predicate.value]
        : [];
  const label = predicate.op === "not_in" ? "不属于" : "属于";
  return `${field} ${label} ${values.map((value) => formatValue(value)).join("、")}`;
}

function DnfGrantBody({
  grant,
  testId,
  layout = "inline"
}: {
  grant: RowPolicyDnfGrant;
  testId: string;
  layout?: "inline" | "stacked";
}) {
  if (!grant) {
    return (
      <p className="text-sm text-fg-muted" data-testid={`${testId}-empty`}>
        该表没有可用的行授权分支，不能按「行权限：全部行」理解。
      </p>
    );
  }
  if (grant.kind === "all") {
    return (
      <p className="text-base font-semibold" data-testid={`${testId}-all`}>
        行权限：全部行
      </p>
    );
  }
  const arms = grant.orArms ?? [];
  if (arms.length === 0) {
    return (
      <p className="text-sm text-fg-muted" data-testid={`${testId}-empty`}>
        未产生行条件分支。
      </p>
    );
  }
  return (
    <div className="grid gap-1" data-testid={testId}>
      <p className="text-xs text-fg-muted">满足以下任一分支即可：</p>
      <ol className="grid gap-1">
        {arms.map((arm, index) => (
          <li
            key={index}
            className={layout === "stacked" ? "grid gap-1 text-sm" : "text-sm"}
            data-testid={`${testId}-arm-${index}`}
          >
            {/* 分支之间必须看得见「或」——OR-of-AND 不得拍平成一条 AND。 */}
            {layout === "stacked" && index > 0 ? (
              <span className="text-xs text-fg-muted">或</span>
            ) : null}
            <span className="notranslate" translate="no">
              {arm.map((predicate) => formatDnfPredicate(predicate)).join(" 且 ")}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The fixed boundary sentence (spec §6.1): the union across Roles may be WIDER
 * than any single Role, and the Agent personal row limits narrow it further.
 */
export const ROW_POLICY_PREVIEW_BOUNDARY =
  "同一张表上，多个角色的行授权取并集，并集可能比任意单个角色更宽；个人行限制在其上再收窄。";

/** Phase 0 A — union widened to all-rows while this Role still has conditions. */
export const ROW_POLICY_UNION_WIDENED_WARNING =
  "本角色配置了行条件；下列角色并集因存在全部行角色而放宽为全部行。仅绑定本角色的 Agent 仍按本角色条件生效。";

function AgentRowItem({
  row,
  predicateLayout,
  subjectRowLayout
}: {
  row: RowPolicyDnfAgentRow;
  predicateLayout: "inline" | "stacked";
  subjectRowLayout: "stack" | "columns";
}) {
  return (
    <li key={row.agentId} className="grid gap-1" data-testid={`row-policy-dnf-agent-${row.agentId}`}>
      {subjectRowLayout === "columns" ? (
        <div
          className="grid grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)] items-start gap-x-3 gap-y-1"
          data-testid="row-policy-view-subject-row"
        >
          <p className="text-sm notranslate" translate="no">
            {row.agentId}
          </p>
          <div className="grid gap-1">
            {row.summaryHref ? (
              <Link className="justify-self-start text-xs underline" to={row.summaryHref}>
                授权摘要
              </Link>
            ) : null}
            <DnfGrantBody
              grant={row.finalRows}
              testId={`row-policy-dnf-agent-${row.agentId}-rows`}
              layout={predicateLayout}
            />
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-fg-muted notranslate" translate="no">
              {row.agentId}
            </p>
            {row.summaryHref ? (
              <Link className="text-xs underline" to={row.summaryHref}>
                授权摘要
              </Link>
            ) : null}
          </div>
          <DnfGrantBody
            grant={row.finalRows}
            testId={`row-policy-dnf-agent-${row.agentId}-rows`}
            layout={predicateLayout}
          />
        </>
      )}
    </li>
  );
}

export function RowPolicyDnfPreview({
  effectiveRowGrant,
  roleIds,
  finalRowsByAgent = [],
  unavailableReason,
  footer,
  boundaryPlacement = "top",
  children,
  collapseUniformAllRows = false,
  predicateLayout = "inline",
  unionHeading = "最终行约束（角色并集）",
  agentsHeading = "最终行约束（与个人行限制相交）",
  subjectRowLayout = "stack",
  thisRoleHasRowConditions,
  thisRoleTemplateName,
  thisRoleInlinePredicates,
  hideAllRowAgents = false
}: RowPolicyDnfPreviewProps) {
  const [agentsExpanded, setAgentsExpanded] = useState(false);
  const [showAllRowAgents, setShowAllRowAgents] = useState(false);
  const hasReason = Boolean(unavailableReason);
  const showThisRoleSection = thisRoleHasRowConditions !== undefined;
  const thisRoleHasConditions = Boolean(thisRoleHasRowConditions);
  const showUnionWidenedWarning =
    showThisRoleSection &&
    thisRoleHasConditions &&
    !hasReason &&
    effectiveRowGrant?.kind === "all";

  const allRowAgents = finalRowsByAgent.filter((row) => row.finalRows?.kind === "all");
  const restrictedAgents = finalRowsByAgent.filter((row) => row.finalRows?.kind !== "all");
  /**
   * 全体都是全部行：保留既有统一句（collapseUniformAllRows）。
   * 混排：Phase 0 B 默认隐藏全部行 Agent，只突出受限行。
   */
  const uniformAllRows =
    collapseUniformAllRows &&
    finalRowsByAgent.length > 0 &&
    finalRowsByAgent.every((row) => row.finalRows?.kind === "all");
  const hideMixedAllRowAgents = hideAllRowAgents && !uniformAllRows;
  const hiddenAllRowCount =
    hideMixedAllRowAgents && !showAllRowAgents ? allRowAgents.length : 0;

  const agentsToRender = uniformAllRows
    ? agentsExpanded
      ? finalRowsByAgent
      : []
    : hideMixedAllRowAgents
      ? showAllRowAgents
        ? finalRowsByAgent
        : restrictedAgents
      : finalRowsByAgent;

  const inlinePredicates = thisRoleInlinePredicates ?? [];

  const boundary = (
    <p className="text-xs text-fg-muted" data-testid="row-policy-dnf-boundary">
      {ROW_POLICY_PREVIEW_BOUNDARY}
    </p>
  );
  const channelException = !hasReason && (effectiveRowGrant?.kind === "scoped" || thisRoleHasConditions) ? (
    <p className="text-xs text-fg-muted" data-testid="row-policy-dnf-channel-exception">
      新渠道默认可见；未知渠道与 NULL 只有满足例外分支才可见。
    </p>
  ) : null;

  return (
    <div className="grid gap-2" data-testid="row-policy-dnf-preview">
      {boundaryPlacement === "top" ? boundary : null}
      {channelException}

      {hasReason ? (
        <p className="text-sm text-warning-strong" role="status" data-testid="row-policy-dnf-unavailable">
          {unavailableReason}
        </p>
      ) : null}

      {showThisRoleSection ? (
        <section className="grid gap-1" data-testid="row-policy-dnf-this-role-section">
          <h2 className="pl-panel-title text-base">本角色对该表的行条件</h2>
          {thisRoleTemplateName ? (
            <p className="text-sm notranslate" translate="no" data-testid="row-policy-dnf-this-role-template">
              模板：{thisRoleTemplateName}
            </p>
          ) : null}
          {inlinePredicates.length > 0 ? (
            <ul className="grid gap-1" data-testid="row-policy-dnf-this-role-predicates">
              {inlinePredicates.map((predicate, index) => (
                <li key={index} className="text-sm notranslate" translate="no">
                  {formatThisRolePredicate(predicate)}
                </li>
              ))}
            </ul>
          ) : null}
          {!thisRoleHasConditions ? (
            <p className="text-sm text-fg-muted" data-testid="row-policy-dnf-this-role-all">
              全部行（本角色未加行条件）
            </p>
          ) : null}
        </section>
      ) : null}

      {showUnionWidenedWarning ? (
        <p
          className="text-sm text-warning-strong"
          role="status"
          data-testid="row-policy-dnf-union-widened"
        >
          {ROW_POLICY_UNION_WIDENED_WARNING}
        </p>
      ) : null}

      <section className="grid gap-1" data-testid="row-policy-dnf-union-section">
        <h2 className="pl-panel-title text-base">{unionHeading}</h2>
        {roleIds && roleIds.length > 0 ? (
          <p className="text-xs text-fg-muted notranslate" translate="no" data-testid="row-policy-dnf-source-roles">
            来源角色：{roleIds.join("、")}
          </p>
        ) : null}
        {hasReason ? (
          <p className="text-sm text-fg-muted" data-testid="row-policy-dnf-union-unavailable">
            目录或编译状态未知，未展示并集结果。
          </p>
        ) : (
          <DnfGrantBody
            grant={effectiveRowGrant}
            testId="row-policy-dnf-union"
            layout={predicateLayout}
          />
        )}
      </section>

      {boundaryPlacement === "footnote" ? boundary : null}

      {children}

      {finalRowsByAgent.length > 0 ? (
        <section className="grid gap-1" data-testid="row-policy-dnf-agents-section">
          <h3 className="text-sm font-medium">{agentsHeading}</h3>
          {uniformAllRows ? (
            <div className="grid gap-1">
              <p
                className="text-sm text-fg-muted notranslate"
                translate="no"
                data-testid="row-policy-view-agent-uniform"
              >
                这 {finalRowsByAgent.length} 个 Agent 的最终行约束都是行权限：全部行。
              </p>
              <button
                type="button"
                className="justify-self-start text-xs underline"
                data-testid="row-policy-view-agent-expand"
                aria-expanded={agentsExpanded}
                onClick={() => setAgentsExpanded((previous) => !previous)}
              >
                {agentsExpanded ? "收起" : "展开"}
              </button>
            </div>
          ) : null}
          {hiddenAllRowCount > 0 ? (
            <div className="grid gap-1">
              <p
                className="text-sm text-fg-muted notranslate"
                translate="no"
                data-testid="row-policy-dnf-agents-hidden"
              >
                已隐藏 {hiddenAllRowCount} 个最终行为全部行的 Agent
              </p>
              <button
                type="button"
                className="justify-self-start text-xs underline notranslate"
                translate="no"
                data-testid="row-policy-dnf-agents-show-all-rows"
                aria-expanded={showAllRowAgents}
                onClick={() => setShowAllRowAgents(true)}
              >
                显示全部行 Agent
              </button>
            </div>
          ) : null}
          {showAllRowAgents && hideAllRowAgents && allRowAgents.length > 0 ? (
            <button
              type="button"
              className="justify-self-start text-xs underline notranslate"
              translate="no"
              data-testid="row-policy-dnf-agents-hide-all-rows"
              aria-expanded={showAllRowAgents}
              onClick={() => setShowAllRowAgents(false)}
            >
              隐藏全部行 Agent
            </button>
          ) : null}
          {agentsToRender.length > 0 ? (
            <ul className="grid gap-2">
              {agentsToRender.map((row) => (
                <AgentRowItem
                  key={row.agentId}
                  row={row}
                  predicateLayout={predicateLayout}
                  subjectRowLayout={subjectRowLayout}
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {footer}
    </div>
  );
}
