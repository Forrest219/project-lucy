import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AsyncRegion,
  Button,
  EmptyState,
  ModalDialog,
  PageHeader,
  StatusPill,
  type StatusPillTone
} from "../../components/ui";

type ViewerProfile = {
  authorUid: string;
  username: string;
  displayName: string;
  bindingId: string | null;
  agentId: string | null;
  roleId: string | null;
  sessionExpiresAt: string;
};

type ViewerReportItem = {
  reportId: string;
  slug: string;
  version: number;
  status: string;
  title: string;
  sourceKey: string;
  readVersion: string;
  businessAsOf: string;
  confirmedAt: string | null;
  stoppedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type IntentDetail = {
  correlationId: string;
  status: "pending_approval" | "approved" | "reading" | "consumed" | "cancelled" | "expired";
  agentId: string;
  roleId: string;
  purpose: string;
  sourceKey: string;
  region: string;
  currentPeriod: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  metrics: string[];
  expiresAt: string;
  version: number;
  captureGroupId: string | null;
};

function reportStatusDisplay(status: string): { label: string; tone: StatusPillTone } {
  switch (status) {
    case "active":
      return { label: "已生效", tone: "success" };
    case "pending":
      return { label: "待确认", tone: "warning" };
    case "draft":
      return { label: "草稿", tone: "neutral" };
    case "stopped":
      return { label: "已停止", tone: "danger" };
    case "retired_recovery":
      return { label: "恢复已废弃", tone: "danger" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export function AppsListPage() {
  const [searchParams] = useSearchParams();
  const nextPath = searchParams.get("next") || "";

  const [authLoading, setAuthLoading] = useState(true);
  const [disabled, setDisabled] = useState(false);
  const [recoveryFrozen, setRecoveryFrozen] = useState(false);
  const [viewer, setViewer] = useState<ViewerProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<"login" | "activate">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [activationToken, setActivationToken] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [reports, setReports] = useState<ViewerReportItem[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState<string | null>(null);

  const [correlationInput, setCorrelationInput] = useState("");
  const [intentBusy, setIntentBusy] = useState(false);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [intentNotice, setIntentNotice] = useState<string | null>(null);
  const [activeIntent, setActiveIntent] = useState<IntentDetail | null>(null);
  const lookupBtnRef = useRef<HTMLButtonElement | null>(null);

  const loadReports = useCallback(async () => {
    setReportsLoading(true);
    setReportsError(null);
    try {
      const res = await fetch("/api/viewer/apps", { credentials: "include", cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setReportsError(data?.error?.message || "无法获取个人报告列表");
        return;
      }
      setReports(Array.isArray(data.reports) ? data.reports : []);
    } catch {
      setReportsError("网络连接异常，请稍后重试");
    } finally {
      setReportsLoading(false);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/viewer/auth/status", { credentials: "include", cache: "no-store" });
      if (res.status === 404) {
        setDisabled(true);
        setViewer(null);
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setAuthError(data?.error?.message || "无法获取作者登录状态");
        return;
      }
      setDisabled(false);
      setRecoveryFrozen(Boolean(data.recoveryFrozen));
      setViewer(data.authenticated ? data.viewer : null);
      if (data.authenticated) {
        void loadReports();
      }
    } catch {
      setAuthError("服务暂不可用，请稍后重试");
    } finally {
      setAuthLoading(false);
    }
  }, [loadReports]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const res = await fetch("/api/viewer/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setAuthError(data?.error?.message || "登录失败，请核对账号与密码");
        return;
      }
      setPassword("");
      setViewer(data.viewer);
      if (nextPath && nextPath.startsWith("/apps/")) {
        window.location.assign(nextPath);
        return;
      }
      void loadReports();
    } catch {
      setAuthError("登录请求失败，请检查网络连接");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleActivate(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const res = await fetch("/api/viewer/auth/activate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, activationToken, password })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setAuthError(data?.error?.message || "激活失败，请核对一次性激活凭据");
        return;
      }
      setActivationToken("");
      setPassword("");
      setAuthMode("login");
      setAuthNotice("账号已激活，请使用刚设定的密码登录个人报告页。");
    } catch {
      setAuthError("激活请求失败，请稍后重试");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/viewer/auth/logout", { method: "POST", credentials: "include" }).catch(() => null);
    setViewer(null);
    setReports([]);
    setActiveIntent(null);
  }

  async function handleLookupIntent(e: React.FormEvent) {
    e.preventDefault();
    const cid = correlationInput.trim();
    if (!cid) return;
    setIntentBusy(true);
    setIntentError(null);
    setIntentNotice(null);
    try {
      const res = await fetch(`/api/viewer/intents/${encodeURIComponent(cid)}`, {
        credentials: "include",
        cache: "no-store"
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setIntentError(data?.error?.message || "未找到该关联号对应的取数请求");
        setActiveIntent(null);
        return;
      }
      setActiveIntent(data.intent);
    } catch {
      setIntentError("查验请求失败，请稍后重试");
    } finally {
      setIntentBusy(false);
    }
  }

  async function handleApproveIntent() {
    if (!activeIntent) return;
    setIntentBusy(true);
    setIntentError(null);
    try {
      const res = await fetch(`/api/viewer/intents/${encodeURIComponent(activeIntent.correlationId)}/approve`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setIntentError(data?.error?.message || "允许本次取数失败");
        return;
      }
      setIntentNotice(data.guidance || "已允许本次取数，请回原对话输入「继续」。");
      setActiveIntent({ ...activeIntent, status: "approved", version: data.version ?? activeIntent.version + 1 });
    } catch {
      setIntentError("提交批准失败，请重试");
    } finally {
      setIntentBusy(false);
    }
  }

  async function handleCancelIntent() {
    if (!activeIntent) return;
    setIntentBusy(true);
    setIntentError(null);
    try {
      const res = await fetch(`/api/viewer/intents/${encodeURIComponent(activeIntent.correlationId)}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setIntentError(data?.error?.message || "取消请求失败");
        return;
      }
      setIntentNotice(data.message || "已处理取消请求");
      setActiveIntent(null);
      void loadReports();
    } catch {
      setIntentError("取消请求失败，请重试");
    } finally {
      setIntentBusy(false);
    }
  }

  if (disabled) {
    return (
      <main className="mx-auto max-w-4xl px-6 py-10">
        <section className="pl-page">
          <PageHeader title="个人报告" description="普通静态 HTML 个人报告托管与本人复访入口。" />
          <EmptyState
            kind="no-data"
            title="个人静态报告托管未启用"
            description="当前实例未开启个人报告托管功能，既有问数与本地 HTML 成果不受影响。"
          />
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-8">
      <section className="pl-page pl-page-stack">
        <PageHeader
          title="个人报告"
          description="核对本人取数请求、确认固定快照并独立复访已保存的静态报告。"
          badges={
            viewer ? (
              <>
                <StatusPill tone="success">
                  本人：<span className="notranslate" translate="no">{viewer.displayName}</span>
                </StatusPill>
                {viewer.agentId ? (
                  <StatusPill tone="neutral">
                    专属 <span className="notranslate" translate="no">Agent: {viewer.agentId}</span>
                  </StatusPill>
                ) : null}
              </>
            ) : null
          }
          actions={
            viewer ? (
              <Button variant="secondary" onClick={handleLogout}>
                退出登录
              </Button>
            ) : null
          }
        />

        {recoveryFrozen ? (
          <div className="pl-card" role="alert" data-testid="apps-recovery-frozen">
            <p className="text-sm font-medium">托管实例已进入保守恢复隔离</p>
            <p className="mt-1 text-sm text-fg-muted">
              无法证明历史撤销连续性，既有托管快照已废弃且不可复活。请联系所有者确认恢复状态后，按当前权限重新托管。
            </p>
          </div>
        ) : null}

        <AsyncRegion
          status={authLoading ? "pending" : authError && !viewer ? "error" : "success"}
          label="作者登录状态"
          error={authError}
          onRetry={loadStatus}
          minHeight={220}
        >
          {!viewer ? (
            <div className="pl-card mx-auto max-w-md">
              <div className="mb-4 flex gap-2">
                <Button
                  variant={authMode === "login" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => {
                    setAuthMode("login");
                    setAuthError(null);
                  }}
                >
                  作者登录
                </Button>
                <Button
                  variant={authMode === "activate" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => {
                    setAuthMode("activate");
                    setAuthError(null);
                  }}
                >
                  首次激活账号
                </Button>
              </div>

              {authNotice ? (
                <p className="mb-3 text-sm" role="status">
                  {authNotice}
                </p>
              ) : null}
              {authError ? (
                <p className="mb-3 text-sm" role="alert">
                  {authError}
                </p>
              ) : null}

              {authMode === "login" ? (
                <form className="grid gap-3" onSubmit={handleLogin} data-testid="viewer-login-form">
                  <label className="grid gap-1 text-sm">
                    <span>作者账号</span>
                    <input
                      className="pl-input"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="例如：analyst_east"
                      required
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span>登录密码</span>
                    <input
                      className="pl-input"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </label>
                  <Button type="submit" variant="primary" disabled={authBusy}>
                    登录个人报告
                  </Button>
                </form>
              ) : (
                <form className="grid gap-3" onSubmit={handleActivate} data-testid="viewer-activate-form">
                  <label className="grid gap-1 text-sm">
                    <span>作者账号</span>
                    <input
                      className="pl-input"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="例如：analyst_east"
                      required
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span>一次性激活凭据（15 分钟有效）</span>
                    <input
                      className="pl-input notranslate"
                      translate="no"
                      value={activationToken}
                      onChange={(e) => setActivationToken(e.target.value)}
                      placeholder="例如：act_..."
                      required
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span>设定个人登录密码</span>
                    <input
                      className="pl-input"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </label>
                  <Button type="submit" variant="primary" disabled={authBusy}>
                    激活并设定密码
                  </Button>
                </form>
              )}
            </div>
          ) : (
            <div className="grid gap-6">
              {/* Correlation ID Lookup for Capture Consent (works even when report list is empty) */}
              <section className="pl-card" aria-label="关联号查验">
                <h2 className="text-base font-semibold">凭关联号查验取数请求</h2>
                <p className="mt-1 text-sm text-fg-muted">
                  当专属 <span className="notranslate" translate="no">Agent</span> 发起本人托管取数时，输入其返回的关联号核对范围并决定是否允许本次取数。
                </p>
                <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={handleLookupIntent}>
                  <input
                    className="pl-input notranslate min-w-64 flex-1"
                    translate="no"
                    aria-label="关联号"
                    value={correlationInput}
                    onChange={(e) => setCorrelationInput(e.target.value)}
                    placeholder="例如：cid_a1b2c3d4"
                  />
                  <Button ref={lookupBtnRef} type="submit" variant="secondary" disabled={intentBusy || !correlationInput.trim()}>
                    查验请求
                  </Button>
                </form>
                {intentNotice ? (
                  <p className="mt-2 text-sm" role="status" data-testid="intent-notice">
                    {intentNotice}
                  </p>
                ) : null}
                {intentError ? (
                  <p className="mt-2 text-sm" role="alert" data-testid="intent-error">
                    {intentError}
                  </p>
                ) : null}
              </section>

              {/* Personal Reports Table */}
              <section className="pl-card" aria-label="我的个人报告">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">我的个人报告</h2>
                  <Button variant="secondary" size="sm" onClick={loadReports} disabled={reportsLoading}>
                    刷新列表
                  </Button>
                </div>

                <AsyncRegion
                  status={reportsLoading ? "pending" : reportsError ? "error" : "success"}
                  label="个人报告列表"
                  error={reportsError}
                  onRetry={loadReports}
                  minHeight={160}
                >
                  {reports.length === 0 ? (
                    <EmptyState
                      kind="no-data"
                      title="暂无个人报告"
                      description="你可以在上方输入关联号批准本次取数，或在专属 Agent 对话中明确要求生成并托管个人报告。"
                    />
                  ) : (
                    <div className="pl-data-grid-frame">
                      <div className="pl-data-grid-scroll">
                        <table className="pl-data-grid" data-testid="viewer-reports-table">
                          <thead>
                            <tr>
                              <th>报告标题</th>
                              <th>状态</th>
                              <th>来源与版本</th>
                              <th>业务截至日</th>
                              <th>更新时间</th>
                              <th>操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {reports.map((item) => {
                              const st = reportStatusDisplay(item.status);
                              return (
                                <tr key={item.reportId}>
                                  <td>{item.title}</td>
                                  <td>
                                    <StatusPill tone={st.tone}>{st.label}</StatusPill>
                                  </td>
                                  <td>
                                    <span className="notranslate" translate="no">
                                      {item.sourceKey} ({item.readVersion})
                                    </span>
                                  </td>
                                  <td>
                                    <span className="notranslate" translate="no">
                                      {item.businessAsOf}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="notranslate" translate="no">
                                      {item.updatedAt}
                                    </span>
                                  </td>
                                  <td>
                                    <Link to={`/apps/${encodeURIComponent(item.slug)}`} className="underline">
                                      {item.status === "pending" ? "核对并确认" : "查看报告"}
                                    </Link>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </AsyncRegion>
              </section>
            </div>
          )}
        </AsyncRegion>

        {/* Capture Consent Decision Modal */}
        <ModalDialog
          open={Boolean(activeIntent)}
          onClose={() => setActiveIntent(null)}
          title="核对本次托管取数请求"
          description="一次允许仅用于本次受控取数，默认不批准；批准后仍需在成稿预览页独立确认托管。"
          size="md"
          returnFocusTo={lookupBtnRef}
        >
          {activeIntent ? (
            <div className="grid gap-3 text-sm" data-testid="intent-consent-dialog">
              <dl className="grid grid-cols-2 gap-2">
                <dt className="text-fg-muted">关联号</dt>
                <dd className="notranslate font-mono" translate="no">
                  {activeIntent.correlationId}
                </dd>
                <dt className="text-fg-muted">当前状态</dt>
                <dd>{activeIntent.status}</dd>
                <dt className="text-fg-muted">发起 <span translate="no" className="notranslate">Agent</span></dt>
                <dd className="notranslate" translate="no">
                  {activeIntent.agentId}
                </dd>
                <dt className="text-fg-muted">用途</dt>
                <dd>本人静态 HTML 报告托管（不分享给他人）</dd>
                <dt className="text-fg-muted">数据来源与区域</dt>
                <dd className="notranslate" translate="no">
                  {activeIntent.sourceKey} · {activeIntent.region}
                </dd>
                <dt className="text-fg-muted">双期范围</dt>
                <dd className="notranslate" translate="no">
                  {activeIntent.currentPeriod.start} ~ {activeIntent.currentPeriod.end} 对比{" "}
                  {activeIntent.previousPeriod.start} ~ {activeIntent.previousPeriod.end}
                </dd>
                <dt className="text-fg-muted">指标范围</dt>
                <dd>销售额、利润、去重订单量、本期商品分类</dd>
                <dt className="text-fg-muted">有效期</dt>
                <dd className="notranslate" translate="no">
                  {activeIntent.expiresAt}（15 分钟不续时）
                </dd>
              </dl>

              <div className="mt-2 flex flex-wrap justify-end gap-2">
                <Button variant="secondary" onClick={handleCancelIntent} disabled={intentBusy}>
                  {activeIntent.status === "consumed" ? "查看止损提示" : "取消本次请求"}
                </Button>
                {activeIntent.status === "pending_approval" ? (
                  <Button variant="primary" onClick={handleApproveIntent} disabled={intentBusy}>
                    允许本次取数
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </ModalDialog>
      </section>
    </main>
  );
}
