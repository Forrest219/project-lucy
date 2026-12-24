import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { apiGet } from "../../lib/apiClient";

export type MeBoundAgent = {
  id: string;
  name: string;
  enabled: boolean;
  eligible_for_self_service: boolean;
};

export type MeProfile = {
  id: string;
  display_name: string;
  role: "member";
  bound_agent: MeBoundAgent | null;
  degraded_reason: string | null;
  max_active_tokens: number;
  can_issue: boolean;
  stats: {
    active_tokens: number;
    expiring_7d: number;
    quota_occupied: number;
    tables: number | null;
    tools: number | null;
    calls_24h: number;
  };
};

export function fetchMeProfile() {
  return apiGet<MeProfile>("/api/me/profile");
}

export function degradedBannerCopy(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (reason === "unbound") return "当前账号尚未绑定身份。请联系所有者完成绑定后再使用自助工作台。";
  if (reason === "agent_missing") return "绑定身份已不存在。请联系所有者核查绑定关系。";
  if (reason === "agent_disabled") return "绑定身份已禁用。当前不能签发或续期凭证；仍可查看历史并吊销本批凭证。权限暂停生效。";
  if (reason === "agent_privileged") return "绑定身份持有高权限，自助签发与续期已停止。请联系所有者处理。";
  if (reason === "pending") return "权限快照正在发布，表与工具数量暂不可用。请稍后重试。";
  return `当前自助能力受限：${reason}。请联系所有者。`;
}

export function PortalDegradedBanner({ reason }: { reason: string | null | undefined }) {
  const copy = degradedBannerCopy(reason);
  if (!copy) return null;
  return (
    <div className="pl-card p-4 text-sm" role="status" data-testid="me-degraded-banner">
      {copy}
    </div>
  );
}

export function formatUnknownCount(value: number | null | undefined): ReactNode {
  return value == null ? "未知" : value;
}

export function contactOwnerHint() {
  return (
    <>
      如需开通或调整，请联系所有者。本页不提供管理入口。
    </>
  );
}

export function IssueTokenLink({ enabled, reason }: { enabled: boolean; reason?: string | null }) {
  if (!enabled) {
    return (
      <span className="text-sm text-fg-muted" data-testid="me-issue-disabled-reason">
        {reason || "当前不能签发新凭证"}
      </span>
    );
  }
  return (
    <Link to="/me/tokens?issue=1" className="pl-btn pl-btn--primary" data-testid="me-issue-token">
      签发新 <span className="notranslate" translate="no">Token</span>
    </Link>
  );
}
