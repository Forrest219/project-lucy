import type { QueryBindRisk } from "../../lib/types";

export type QueryBindRiskPanelProps = {
  risks: QueryBindRisk[];
  /** REQ-0126 — 确认勾选行（单文件 publish 必做；batch 仅摘要时不传）。 */
  showAcknowledgement?: boolean;
  acknowledgeQueryBindRisk?: boolean;
  onAcknowledgeChange?: (checked: boolean) => void;
};

export function QueryBindRiskPanel(props: QueryBindRiskPanelProps) {
  const { risks, showAcknowledgement, acknowledgeQueryBindRisk, onAcknowledgeChange } = props;
  if (risks.length === 0 && !showAcknowledgement) return null;

  return (
    <section
      className="grid gap-2 rounded-md border border-warning bg-warning-soft p-3 text-sm"
      data-testid="semantic-asset-query-bind-risks"
      aria-label="Query-bind 风险摘要"
    >
      <p className="font-medium text-warning-strong">Query-bind 风险摘要</p>
      <p className="text-xs text-fg-muted">
        以下为静态／探针差分项，未经运行期问询验证。勾选确认仅表示自愿承担落盘风险，不表示已验证可查。
      </p>
      {risks.length > 0 ? (
        <ul className="list-none p-0 m-0 grid gap-1 text-xs" data-testid="semantic-asset-query-bind-risk-list">
          {risks.map((risk, index) => (
            <li
              key={`${risk.code}-${risk.sourceName}-${index}`}
              className="notranslate"
              translate="no"
              data-testid="semantic-asset-query-bind-risk-item"
            >
              <code className="font-mono">{risk.code}</code>
              {risk.physicalTable ? (
                <span className="ml-1 text-fg-muted">表 {risk.physicalTable}</span>
              ) : null}
              <span className="ml-1">
                {risk.connectionId}/{risk.sourceName} — {risk.message}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-fg-muted" data-testid="semantic-asset-query-bind-risk-empty">
          服务端要求确认 query-bind 风险；详情可在校验结果中查看。
        </p>
      )}
      {showAcknowledgement ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={acknowledgeQueryBindRisk === true}
            onChange={(event) => onAcknowledgeChange?.(event.target.checked)}
            data-testid="semantic-asset-publish-ack-query-bind"
          />
          <span>
            我已阅读上述 query-bind 风险摘要，并确认在知情前提下继续发布（不表示字段已在库中验证可查）。
          </span>
        </label>
      ) : null}
    </section>
  );
}