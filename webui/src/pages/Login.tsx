import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { consumeLoggedOut } from "../lib/logoutSignal";
import { ApiError, apiPost } from "../lib/apiClient";
import { BrandMark } from "../components/BrandMark";
import { useBrandingDocumentHead } from "../lib/useBranding";
import {
  OIDC_GENERIC_COPY,
  OIDC_LOGIN_ERROR_COPY,
  OIDC_LOGOUT_NOTICE,
  OIDC_NOT_AVAILABLE_COPY
} from "../components/admin/OidcMessages";

/**
 * L25-06 — only a Lucy-internal absolute path may travel to the identity
 * source as `returnTo` (Spec §5.2). Everything else is dropped so the server
 * falls back to `/overview`.
 */
function internalReturnTo(pathname: string): string | undefined {
  if (!pathname.startsWith("/")) return undefined;
  if (pathname.startsWith("//")) return undefined;
  if (pathname.includes("\\")) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(pathname)) return undefined;
  // The login page itself is never a useful return target.
  if (pathname === "/login") return undefined;
  return pathname;
}

function oidcStartErrorCopy(error: unknown): string {
  if (error instanceof ApiError && error.code === "OIDC_NOT_AVAILABLE") {
    return OIDC_NOT_AVAILABLE_COPY;
  }
  // Never echo a raw server message / IdP response / stack.
  return OIDC_GENERIC_COPY;
}

export function LoginPage() {
  const { status, loading, login, bootstrap } = useAuth();
  const { data: branding } = useBrandingDocumentHead(null);
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [adminId, setAdminId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [oidcError, setOidcError] = useState<string | null>(null);
  const [oidcStartError, setOidcStartError] = useState<string | null>(null);
  const [oidcPending, setOidcPending] = useState(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const handledOidcError = useRef<string | null>(null);
  const productTitle = branding?.productTitle ?? "Lucy WebUI";
  const tagline = branding?.tagline ?? "可信 Agent 数据层";
  const logoUrl = branding?.logoUrl ?? null;
  const redirectedFrom = (location.state as { from?: string } | null)?.from ?? "";
  const isBootstrap = status?.mode === "bootstrap";
  const configUnavailable = status?.mode === "unavailable";
  // 单点登录 is an additional entry point, never a replacement: the local
  // 「登录账户＋密码」 form stays available in every mode (Spec §5.1).
  const oidcAvailable =
    status?.mode === "required" && !isBootstrap && (status.methods ?? []).includes("oidc");
  const oidcErrorCode = searchParams.get("oidc_error");

  useEffect(() => {
    if (!oidcErrorCode || handledOidcError.current === oidcErrorCode) return;
    handledOidcError.current = oidcErrorCode;
    setOidcError(OIDC_LOGIN_ERROR_COPY[oidcErrorCode] ?? OIDC_GENERIC_COPY);
    // Drop the error code from the URL so a refresh does not show it again.
    const next = new URLSearchParams(searchParams);
    next.delete("oidc_error");
    const query = next.toString();
    try {
      window.history.replaceState(
        window.history.state,
        "",
        `${location.pathname}${query ? `?${query}` : ""}`
      );
    } catch {
      // Environments without a writable history keep the parameter in place.
    }
  }, [oidcErrorCode, searchParams, location.pathname]);

  // The notice belongs to an explicit logout, not to "the session is gone".
  useEffect(() => {
    if (consumeLoggedOut()) setLoggedOut(true);
  }, []);

  if (!loading && status?.mode === "open") {
    return <Navigate to="/overview" replace />;
  }
  if (!loading && status?.mode === "required" && status.me) {
    const redirectTo = redirectedFrom || "/overview";
    return <Navigate to={redirectTo} replace />;
  }

  async function startOidcLogin() {
    if (oidcPending) return;
    setOidcStartError(null);
    setOidcPending(true);
    try {
      // The protected page the user was bounced from is the useful return
      // target; the login page itself never is.
      const returnTo = internalReturnTo(redirectedFrom) ?? internalReturnTo(location.pathname);
      const data = await apiPost<{ authorizationUrl: string }>(
        "/api/auth/oidc/start",
        returnTo ? { returnTo } : {}
      );
      const authorizationUrl = data?.authorizationUrl;
      if (!authorizationUrl) throw new Error("missing authorizationUrl");
      window.location.assign(authorizationUrl);
    } catch (err) {
      setOidcStartError(oidcStartErrorCopy(err));
    } finally {
      setOidcPending(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      if (isBootstrap) {
        await bootstrap({ adminId, displayName: displayName || undefined, password, bootstrapToken: bootstrapToken || undefined });
      } else {
        await login(adminId, password);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "登录失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="pl-login-page">
      <div className="w-full max-w-md pl-card grid gap-5 p-6">
        <div className="grid gap-1">
          <div className="flex items-center gap-2">
            <BrandMark productTitle={productTitle} logoUrl={logoUrl} />
            <div className="grid gap-0.5">
              <strong className="text-lg notranslate" translate="no" data-testid="login-brand-title">
                {productTitle}
              </strong>
              <span className="text-xs text-fg-muted notranslate" translate="no">
                {tagline}
              </span>
            </div>
          </div>
          {isBootstrap && <h1 className="text-xl font-semibold">创建首个所有者</h1>}
          {isBootstrap && (
            <p className="text-sm text-fg-muted">
              当前实例要求登录。请创建首个所有者账户；之后可在「登录账户」页添加运维人员，负责连接、语义、<span className="notranslate" translate="no">Eval</span> 与 <span className="notranslate" translate="no">Agent Role</span> 等日常工作。
            </p>
          )}
        </div>

        {configUnavailable && (
          <p className="text-sm text-danger" role="alert" data-testid="login-config-unavailable">
            管理员配置不可用，暂时无法登录。请联系部署人员修复管理员配置后重试。
          </p>
        )}

        {oidcError && (
          <p className="text-sm text-danger" role="alert" data-testid="login-oidc-error">
            {oidcError}
          </p>
        )}

        {oidcStartError && (
          <p className="text-sm text-danger" role="alert" data-testid="login-oidc-start-error">
            {oidcStartError}
          </p>
        )}

        {loggedOut && (
          <p className="text-sm text-fg-muted" role="status" data-testid="login-logout-notice">
            {OIDC_LOGOUT_NOTICE}
          </p>
        )}

        {oidcAvailable && (
          <div className="grid gap-2" data-testid="login-oidc">
            <button
              type="button"
              className="pl-btn pl-btn--primary min-h-11"
              disabled={oidcPending}
              onClick={() => void startOidcLogin()}
              data-testid="login-oidc-button"
            >
              {oidcPending ? "正在跳转…" : "使用单点登录"}
            </button>
            <p className="text-xs text-fg-muted">由贵组织的身份源完成认证</p>
            <p className="text-xs text-fg-muted">或使用本地账户登录</p>
          </div>
        )}

        <form className="grid gap-4" onSubmit={onSubmit} hidden={configUnavailable}>
          <label className="grid gap-1">
            <span className="text-sm font-medium">登录账户</span>
            <input
              className="pl-input min-h-11 notranslate"
              translate="no"
              autoComplete="username"
              value={adminId}
              onChange={(e) => setAdminId(e.target.value)}
              placeholder="例：lucy"
              required
            />
          </label>
          {isBootstrap && (
            <label className="grid gap-1">
              <span className="text-sm font-medium">引导密钥</span>
              <input
                className="pl-input min-h-11"
                type="password"
                autoComplete="off"
                value={bootstrapToken}
                onChange={(e) => setBootstrapToken(e.target.value)}
                placeholder="由部署人员提供"
                data-testid="login-bootstrap-token"
              />
              <span className="text-xs text-fg-muted">
                客户部署必填；仅保存在当前页面内存中，不会写入浏览器存储。
              </span>
            </label>
          )}
          {isBootstrap && (
            <label className="grid gap-1">
              <span className="text-sm font-medium">显示名（可选）</span>
              <input
                className="pl-input min-h-11"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例：星尘"
              />
            </label>
          )}
          <div className="grid gap-1">
            <label className="text-sm font-medium" htmlFor="login-password">密码</label>
            <div className="relative">
              <input
                id="login-password"
                className="pl-input min-h-11 pr-11"
                type={passwordVisible ? "text" : "password"}
                autoComplete={isBootstrap ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
              />
              <button
                type="button"
                className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center text-fg-muted hover:text-fg-default"
                aria-label={passwordVisible ? "隐藏密码" : "显示密码"}
                aria-pressed={passwordVisible}
                data-testid="login-password-toggle"
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                {passwordVisible ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
            {isBootstrap && (
              <span className="text-xs text-fg-muted">至少 10 个字符</span>
            )}
          </div>
          {error && (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="pl-btn pl-btn--primary mt-2 min-h-11" disabled={pending || loading}>
            {pending ? "提交中…" : isBootstrap ? "创建并登录" : "登录"}
          </button>
        </form>

        <p className="text-xs text-fg-muted">
          无法登录？{" "}
          <Link
            className="underline underline-offset-2"
            to="/help?section=admin-break-glass" target="_blank" rel="noopener noreferrer" aria-description="在新标签页打开"
          >
            查看系统手册
          </Link>
          {" · "}
          <Link className="underline underline-offset-2" to="/start" data-testid="login-start-link">
            接入首页
          </Link>
        </p>
      </div>
    </div>
  );
}

function EyeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M9.9 9.9A3 3 0 0 0 12 15a3 3 0 0 0 2.1-.9M6.1 6.3C4.2 7.6 2.8 9.5 2 12c1.2 2.2 4.2 6 10 6 1.6 0 3-.3 4.2-.9M10.6 6.1A11 11 0 0 1 12 6c6.5 0 10 6 10 6a18 18 0 0 1-3.2 3.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
