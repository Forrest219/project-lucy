import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../../components/PageHeader";
import { MetricCard } from "../../components/MetricCard";
import { AsyncRegion, asyncStatus } from "../../components/ui";
import {
  IssueTokenLink,
  PortalDegradedBanner,
  fetchMeProfile,
  formatUnknownCount
} from "./portalShared";

export function MeOverview() {
  const query = useQuery({
    queryKey: ["me", "profile"],
    queryFn: fetchMeProfile
  });
  const profile = query.data;
  const firstVisit = Boolean(profile?.can_issue && profile.stats.active_tokens === 0);

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="概览"
        description={
          <>
            查看当前普通用户身份、绑定 <span className="notranslate" translate="no">Agent</span>
            、凭证配额与近 24 小时调用。
          </>
        }
        actions={
          profile ? (
            <IssueTokenLink
              enabled={profile.can_issue}
              reason={
                profile.can_issue
                  ? null
                  : profile.degraded_reason
                    ? "当前不能签发新凭证，见上方说明。"
                    : `有效凭证已达上限 ${profile.max_active_tokens} 枚，可先吊销后再签发。`
              }
            />
          ) : undefined
        }
      />

      <AsyncRegion
        status={asyncStatus(query)}
        label="概览摘要"
        error={query.error}
        onRetry={() => void query.refetch()}
        minHeight={240}
      >
        {profile ? (
          <>
            <PortalDegradedBanner reason={profile.degraded_reason} />

            {firstVisit ? (
              <section className="pl-card grid gap-3 p-4" data-testid="me-first-visit">
                <h2 className="text-sm font-semibold">开始接入</h2>
                <ol className="list-decimal pl-5 text-sm grid gap-1">
                  <li>确认绑定 <span className="notranslate" translate="no">Agent</span> 已启用。</li>
                  <li>签发一枚个人 <span className="notranslate" translate="no">Token</span>，明文只展示一次。</li>
                  <li>把客户端配置复制或下载到本机，再用该凭证发起问数。</li>
                </ol>
                <div>
                  <Link to="/me/tokens?issue=1" className="pl-btn pl-btn--secondary" data-testid="me-first-visit-issue">
                    前往签发
                  </Link>
                </div>
              </section>
            ) : null}

            <section className="pl-card grid gap-2 p-4" data-testid="me-identity-summary">
              <p className="text-sm">
                登录账户{" "}
                <span className="notranslate font-mono" translate="no">
                  {profile.id}
                </span>
                {profile.display_name ? `（${profile.display_name}）` : ""}
                ，角色为普通用户。
              </p>
              <p className="text-sm">
                绑定 <span className="notranslate" translate="no">Agent</span>：{" "}
                {profile.bound_agent ? (
                  <>
                    <span className="notranslate" translate="no">
                      {profile.bound_agent.name || profile.bound_agent.id}
                    </span>
                    {profile.bound_agent.enabled ? "（启用）" : "（已禁用）"}
                  </>
                ) : (
                  "尚未绑定"
                )}
              </p>
            </section>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" data-testid="me-overview-kpis">
              <MetricCard
                helpId="me-kpi-active-tokens"
                label="有效凭证"
                value={profile.stats.active_tokens}
                help={
                  <>
                    本绑定批次内尚未撤销且未过期的个人 <span className="notranslate" translate="no">Token</span> 数。
                    <span className="notranslate" translate="no">Agent</span> 禁用时显示为 0。
                  </>
                }
                subValue={`配额占用 ${profile.stats.quota_occupied} / ${profile.max_active_tokens}`}
              />
              <MetricCard
                helpId="me-kpi-expiring"
                label="7 天内到期"
                value={profile.stats.expiring_7d}
                help={
                  <>
                    7 天内到期的有效个人 <span className="notranslate" translate="no">Token</span>。
                  </>
                }
                tone={profile.stats.expiring_7d > 0 ? "warning" : undefined}
              />
              <MetricCard
                helpId="me-kpi-tables"
                label="数据表"
                value={formatUnknownCount(profile.stats.tables)}
                help="当前已提交权限中的可见表数。未知时不写成 0。"
                state={profile.stats.tables == null ? "unavailable" : "ok"}
                unavailableReason="权限尚未就绪"
              />
              <MetricCard
                helpId="me-kpi-calls"
                label="近 24 小时调用"
                value={profile.stats.calls_24h}
                help="本批自签凭证在近 24 小时内可归属的调用次数。"
                subValue={
                  profile.stats.calls_24h === 0 ? (
                    <Link to="/me/tokens" className="underline">
                      尚无调用记录，可先查看我的凭证
                    </Link>
                  ) : (
                    `工具授权 ${profile.stats.tools == null ? "未知" : profile.stats.tools}`
                  )
                }
              />
            </div>

            {profile.stats.active_tokens === 0 && !firstVisit ? (
              <p className="text-sm text-fg-muted" data-testid="me-overview-empty-tokens">
                尚无个人有效 <span className="notranslate" translate="no">Token</span>
                。若当前具备签发资格，请使用页头「签发新{" "}
                <span className="notranslate" translate="no">Token</span>」；否则请联系所有者。
              </p>
            ) : null}

            <section className="grid gap-2 md:grid-cols-3" data-testid="me-overview-shortcuts">
              <Link to="/me/tokens" className="pl-card p-4 underline-offset-2 hover:underline">
                我的凭证
              </Link>
              <Link to="/me/permissions" className="pl-card p-4 underline-offset-2 hover:underline">
                我的权限
              </Link>
              <Link to="/me/audit" className="pl-card p-4 underline-offset-2 hover:underline">
                我的访问日志
              </Link>
            </section>
          </>
        ) : null}
      </AsyncRegion>
    </div>
  );
}
