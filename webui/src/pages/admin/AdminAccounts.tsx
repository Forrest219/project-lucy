import { FormEvent, type ReactElement, useEffect, useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { DutyPanel } from "../../components/admin/DutyPanel";
import { PageHeader } from "../../components/PageHeader";
import { useOverlayFocusReturn } from "../../components/ui/useOverlayFocusReturn";
import { AsyncRegion, requestConfirm } from "../../components/ui";
import { apiDelete, apiGet, apiPatch, apiPost, ApiError } from "../../lib/apiClient";
import { useAuth } from "../../lib/auth";
import {
  OidcBindingSection,
  readBinding,
  readLoginMethods
} from "../../components/admin/OidcBindingPanel";
import { normalizeAccountEmail } from "../../lib/account-email";

type AdminRole = "owner" | "operator";

const ACCOUNT_EMAIL_HINT =
  "选填。不能包含空格；英文字母不区分大小写，保存为小写；需要包含 @ 和域名后缀（如 .com）。不用于登录。";

type AdminRow = {
  id: string;
  displayName: string;
  email?: string | null;
  role: AdminRole;
  enabled: boolean;
  createdAt: string | null;
  /**
   * Owner-only view fields (L25-06). The backend owns the exact field names
   * (`loginMethods` is fixed by Spec §5.3; the binding detail field name is
   * not), so they are read defensively: a missing value means "not bound"
   * instead of breaking the page.
   */
  loginMethods?: unknown;
  login_methods?: unknown;
  oidcBinding?: unknown;
  oidc_bindings?: unknown;
  oidcBindings?: unknown;
  bindings?: unknown;
};

type AdminsResponse = {
  mode: string;
  admins: AdminRow[];
};

/** The three protections of Spec §6 that block a write on the account roster. */
export type GuardAction = "disable" | "delete" | "demote";

export const CURRENT_LOGIN_DISABLE_REASON = "无法禁用当前登录账户";
export const CURRENT_LOGIN_DELETE_REASON = "无法删除当前登录账户";
export const ENABLED_OWNER_FLOOR_REASON = "至少保留一名启用中的所有者";
export const LOCAL_OWNER_FLOOR_REASON = "至少保留一名可使用本地密码登录的启用中所有者";

/**
 * Spec §6 / D16 — a missing `loginMethods` field means the account still has a
 * local password; an empty array means it does not.
 */
export function treatsAsLocalPassword(row: AdminRow): boolean {
  const methods = readLoginMethods(row);
  if (methods === null) return true;
  return methods.includes("local");
}

/**
 * Spec §6 「核心流程（伪代码）」`guard` — the reasons one action on one row may
 * not run. The order is fixed: 当前登录, then 启用所有者底线, then 本地密码底线.
 * The count is taken from the roster already on screen; no extra request.
 */
export function guardReasons(
  row: AdminRow,
  action: GuardAction,
  meId: string | undefined,
  rows: AdminRow[]
): string[] {
  const reasons: string[] = [];
  const owners = rows.filter((item) => item.enabled && item.role === "owner");
  const localOwners = owners.filter(treatsAsLocalPassword);
  if (action === "disable" && row.id === meId) reasons.push(CURRENT_LOGIN_DISABLE_REASON);
  if (action === "delete" && row.id === meId) reasons.push(CURRENT_LOGIN_DELETE_REASON);
  if (row.role === "owner" && row.enabled) {
    if (owners.length === 1) reasons.push(ENABLED_OWNER_FLOOR_REASON);
    if (treatsAsLocalPassword(row) && localOwners.length === 1) {
      reasons.push(LOCAL_OWNER_FLOOR_REASON);
    }
  }
  return reasons;
}

/** The reasons read as one sentence — the order is the order of `guardReasons`. */
export function joinReasons(reasons: string[]): string {
  return reasons.length ? `${reasons.join("。")}。` : "";
}

/**
 * Spec §6 / D18 — the delete confirmation compares the typed id after
 * removing the leading and trailing whitespace only (space, tab, CR, LF).
 * The case is significant and no character in the middle is removed.
 */
export function trimEdges(value: string): string {
  return value.replace(/^[ \t\r\n]+/, "").replace(/[ \t\r\n]+$/, "");
}

/**
 * Spec §6 — the interface copy for the codes the account endpoints answer
 * with. It is the wording the backend itself returns (see
 * `server/auth/routes.ts`), kept here so the page never invents its own.
 */
const ACCOUNT_ERROR_COPY: Readonly<Record<string, string>> = {
  LAST_OWNER_REQUIRED: ENABLED_OWNER_FLOOR_REASON,
  LOCAL_OWNER_REQUIRED: LOCAL_OWNER_FLOOR_REASON,
  AUTH_CREDENTIAL_REQUIRED: "登录账户至少需要一种可用登录方式"
};

function accountErrorCopy(error: unknown): string {
  if (error instanceof ApiError) {
    const fixed = ACCOUNT_ERROR_COPY[error.code];
    if (fixed) return fixed;
    return error.message;
  }
  return "操作失败，请稍后重试";
}

/** REQ-0170 SC-02 — site-role display names (Admin／Ops); API enums stay owner／operator. */
function SiteRoleLabel({ role }: { role: AdminRole }) {
  if (role === "owner") {
    return (
      <span data-testid="site-role-label-owner">
        <span className="notranslate" translate="no">
          Admin
        </span>
        （所有者）
      </span>
    );
  }
  return (
    <span data-testid="site-role-label-operator">
      <span className="notranslate" translate="no">
        Ops
      </span>
      （运维）
    </span>
  );
}

function siteRoleOptionLabel(role: AdminRole): string {
  return role === "owner" ? "Admin（所有者）" : "Ops（运维）";
}

function loginMethodLabel(row: AdminRow): string {
  const methods = readLoginMethods(row);
  const binding = readBinding(row);
  if (!methods) return binding ? "单点登录" : "本地账户登录";
  const parts: string[] = [];
  if (methods.includes("local")) parts.push("本地账户登录");
  if (methods.includes("oidc")) parts.push("单点登录");
  return parts.length ? parts.join(" · ") : "无可用登录方式";
}

/**
 * A button blocked by a protection stays on the page with
 * `aria-disabled="true"` instead of the native `disabled`, so it can still be
 * focused and can show the reason on hover and on focus. The reason node lives
 * in the DOM even while the tooltip is closed, and the tooltip repeats the
 * very same sentence.
 */
function GuardedButton({
  label,
  reasons,
  variant = "ghost",
  testId
}: {
  label: string;
  reasons: string[];
  variant?: "ghost" | "danger";
  testId: string;
}) {
  const reasonId = useId();
  const text = joinReasons(reasons);
  return (
    <Tooltip.Provider delayDuration={200} skipDelayDuration={0}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            className={`pl-btn pl-btn--${variant}`}
            aria-disabled="true"
            aria-describedby={reasonId}
            data-testid={testId}
            onClick={(event) => {
              // A blocked action never reaches the interface.
              event.preventDefault();
            }}
            onKeyDown={(event) => {
              // Enter and Space would otherwise synthesize a click.
              if (event.key === "Enter" || event.key === " ") event.preventDefault();
            }}
          >
            {label}
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            className="pl-tooltip-content"
            side="top"
            sideOffset={8}
            collisionPadding={8}
            data-testid={`${testId}-tooltip`}
          >
            <p className="m-0">{text}</p>
            <Tooltip.Arrow className="pl-tooltip-arrow" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      <span id={reasonId} className="sr-only" data-testid={`${testId}-reason`}>
        {text}
      </span>
    </Tooltip.Provider>
  );
}

/** Preserve the existing panels and let Radix own focus, including nested confirms. */
function AccountOverlay({ children, onDismiss, preventEscape }: {
  children: ReactElement;
  onDismiss: () => void;
  preventEscape: boolean;
}) {
  const focus = useOverlayFocusReturn();
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !preventEscape) onDismiss(); }}>
      <Dialog.Portal>
        <Dialog.Content asChild aria-describedby={undefined} aria-modal="true" {...focus}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => { if (preventEscape) event.preventDefault(); }}>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AdminAccounts() {
  const { status } = useAuth();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [managedId, setManagedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["admin-accounts"],
    queryFn: () => apiGet<AdminsResponse>("/api/admin/admins")
  });

  const rows = useMemo<AdminRow[]>(() => query.data?.admins ?? [], [query.data]);

  const isOwner = status?.me?.role === "owner";
  const authRequired = status?.mode === "required";
  // 单点登录 binding writes only make sense while the deployment exposes the
  // OIDC login method; the view stays visible either way.
  const oidcEnabled = (status?.methods ?? []).includes("oidc");
  const meId = status?.me?.id;
  // 运维 and 开放模式 see a read-only roster of four columns.
  const ownerView = Boolean(isOwner && authRequired);

  const managedRow = managedId ? rows.find((row) => row.id === managedId) ?? null : null;
  const confirmRow = confirmDeleteId ? rows.find((row) => row.id === confirmDeleteId) ?? null : null;

  const patchMutation = useMutation({
    mutationFn: (input: { id: string; body: Record<string, unknown> }) =>
      apiPatch(`/api/admin/admins/${input.id}`, input.body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-accounts"] });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiDelete(`/api/admin/admins/${id}`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-accounts"] });
    }
  });

  function patchAccount(id: string, body: Record<string, unknown>, onDone?: () => void) {
    patchMutation.mutate(
      { id, body },
      { onSuccess: () => onDone?.() }
    );
  }

  function forgetAccountErrors() {
    // D15: a rejection stays on the drawer or confirm that produced it.
    // Leaving that account drops the message so the next account starts clean.
    patchMutation.reset();
    deleteMutation.reset();
  }

  function openDrawer(id: string) {
    if (id !== managedId) forgetAccountErrors();
    setCreateOpen(false);
    setManagedId(id);
    setConfirmDeleteId(null);
  }

  function closeDrawer() {
    setManagedId(null);
    setConfirmDeleteId(null);
    forgetAccountErrors();
  }

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="登录账户"
        description={
          <>
            管理 <span className="notranslate" translate="no">WebUI</span> 登录账户的站点角色（
            <span className="notranslate" translate="no">
              Admin
            </span>
            ／
            <span className="notranslate" translate="no">
              Ops
            </span>
            ）。站点角色管登录与高危发权；授权角色在「角色权限」页配置，二者不是同一概念。
          </>
        }
        actions={
          ownerView ? (
            <button
              type="button"
              className="pl-btn pl-btn--primary"
              onClick={() => {
                setManagedId(null);
                setConfirmDeleteId(null);
                forgetAccountErrors();
                setCreateOpen(true);
              }}
              data-testid="admin-account-create-open"
            >
              新建账户
            </button>
          ) : undefined
        }
      />

      <section
        className="pl-card grid gap-3 p-4"
        aria-labelledby="site-vs-access-role-heading"
        data-testid="site-vs-access-role-comparison"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="site-vs-access-role-heading" className="text-sm font-semibold">
            站点角色 vs 授权角色
          </h2>
          <Link
            to="/help?section=site-role-vs-access-role" target="_blank" rel="noopener noreferrer" aria-description="在新标签页打开"
            className="text-xs underline"
            data-testid="site-vs-access-role-help-link"
          >
            帮助：站点角色 vs 授权角色
          </Link>
        </div>
        <div className="pl-data-grid-scroll">
          <table className="pl-data-grid pl-data-table w-full text-sm">
            <thead>
              <tr>
                <th scope="col">概念</th>
                <th scope="col">管什么</th>
                <th scope="col">入口</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>站点角色</td>
                <td>
                  谁能登录、能做哪些治理（
                  <span className="notranslate" translate="no">
                    Admin
                  </span>
                  ／
                  <span className="notranslate" translate="no">
                    Ops
                  </span>
                  ；
                  <span className="notranslate" translate="no">
                    Explorer
                  </span>
                  通常无登录账户）
                </td>
                <td>本页登录账户</td>
              </tr>
              <tr>
                <td>授权角色</td>
                <td>
                  给{" "}
                  <span className="notranslate" translate="no">
                    Agent
                  </span>{" "}
                  的权限包（问数范围、全启用表、配置助手能力等）
                </td>
                <td>
                  <Link to="/admin/roles" className="underline">
                    角色权限
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-fg-muted">
          <span className="notranslate" translate="no">
            Explorer
          </span>{" "}
          ≠ Tableau Explorer；问数{" "}
          <span className="notranslate" translate="no">
            Agent
          </span>
          ／配置助手是能力称呼，不是第四站点档。旧称 Consumer 已弃用。
        </p>
      </section>

      {!authRequired && (
        <div className="pl-card p-4 text-sm text-fg-muted" data-testid="admin-accounts-open-honesty">
          当前为开放模式（尚未配置登录账户）：
          <strong>不提供账户隔离</strong>
          ，不能借开放模式宣称{" "}
          <span className="notranslate" translate="no">
            Admin
          </span>
          ／
          <span className="notranslate" translate="no">
            Ops
          </span>{" "}
          权限门禁已通过。设置环境变量{" "}
          <code className="notranslate" translate="no">
            LUCY_WEBUI_AUTH=required
          </code>{" "}
          并打开{" "}
          <Link to="/login" className="underline">
            登录页
          </Link>{" "}
          创建首个所有者后，即可添加运维账户，并按站点角色分别验收。若丢失全部登录凭据，见系统手册「丢失管理员账号或密码时如何恢复（break-glass）」——自托管不提供邮箱找回。
        </div>
      )}
      {authRequired && (
        <p className="text-xs text-fg-muted" data-testid="admin-accounts-required-dual-roles">
          当前为需登录模式：站点角色仅{" "}
          <span className="notranslate" translate="no">
            Admin
          </span>
          （所有者）与{" "}
          <span className="notranslate" translate="no">
            Ops
          </span>
          （运维）两档；高危发权与账户治理走所有者路径，日常治理走运维路径。不为{" "}
          <span className="notranslate" translate="no">
            Explorer
          </span>
          ／全启用表／配置助手新增登录枚举。
        </p>
      )}

      {ownerView && authRequired && status?.me && <DutyPanel key={status.me.id} actor={status.me.id} />}
      {ownerView && !oidcEnabled && (
        <p className="text-xs text-fg-muted" data-testid="admin-accounts-oidc-disabled-notice">
          当前未启用单点登录；新增或替换绑定需要先启用身份源配置。
        </p>
      )}

      <section className="pl-data-grid-frame" data-testid="admin-accounts-grid-frame">
        <div className="pl-data-grid-scroll" data-testid="admin-accounts-grid-scroll">
          <table className="pl-data-grid pl-data-table w-full" data-testid="admin-accounts-table">
            <thead>
              <tr>
                <th>登录账户</th>
                <th>邮箱</th>
                <th>显示名</th>
                <th>站点角色</th>
                <th>状态</th>
                {ownerView && <th>登录方式</th>}
                {ownerView && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {!query.isSuccess ? (
                <tr>
                  <td colSpan={ownerView ? 7 : 5}>
                    <AsyncRegion status={query.status} label="登录账户列表" error={query.error}
                      onRetry={() => void query.refetch()} minHeight={80} />
                  </td>
                </tr>
              ) : rows.map((row) => (
                <tr key={row.id} data-testid={`admin-account-row-${row.id}`}>
                  <td className="font-mono notranslate" translate="no">
                    {row.id}
                    {row.id === meId ? (
                      <span
                        className="ml-2 rounded-sm bg-bg-muted px-1.5 py-0.5 text-xs text-fg-muted"
                        data-testid={`admin-account-current-${row.id}`}
                      >
                        当前登录
                      </span>
                    ) : null}
                  </td>
                  <td className="notranslate" translate="no" data-testid={`admin-account-email-${row.id}`}>
                    {row.email || "—"}
                  </td>
                  <td>{row.displayName}</td>
                  <td data-testid={`admin-account-site-role-${row.id}`}>
                    <SiteRoleLabel role={row.role} />
                  </td>
                  <td>{row.enabled ? "启用" : "已禁用"}</td>
                  {ownerView && (
                    <td data-testid={`admin-login-methods-${row.id}`}>{loginMethodLabel(row)}</td>
                  )}
                  {ownerView && (
                    <td>
                      <button
                        type="button"
                        className="pl-btn pl-btn--ghost"
                        onClick={() => openDrawer(row.id)}
                        data-testid={`admin-account-manage-${row.id}`}
                      >
                        管理
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {createOpen ? (
        <CreateAccountDialog
          oidcEnabled={oidcEnabled}
          onClose={() => setCreateOpen(false)}
          onCreated={async () => {
            setCreateOpen(false);
            await queryClient.invalidateQueries({ queryKey: ["admin-accounts"] });
          }}
        />
      ) : null}

      {managedRow ? (
        <AccountDrawer
          pending={patchMutation.isPending}
          row={managedRow}
          rows={rows}
          meId={meId}
          oidcEnabled={oidcEnabled}
          error={
            patchMutation.isError && patchMutation.variables?.id === managedRow.id
              ? accountErrorCopy(patchMutation.error)
              : null
          }
          onClose={closeDrawer}
          onOpenDeleteConfirm={() => setConfirmDeleteId(managedRow.id)}
          onPatch={(body, onDone) => patchAccount(managedRow.id, body, onDone)}
          onChanged={async () => {
            await queryClient.invalidateQueries({ queryKey: ["admin-accounts"] });
          }}
        />
      ) : null}

      {confirmRow ? (
        <DeleteAccountConfirm
          pending={deleteMutation.isPending}
          row={confirmRow}
          error={
            deleteMutation.isError && deleteMutation.variables === confirmRow.id
              ? accountErrorCopy(deleteMutation.error)
              : null
          }
          onCancel={() => {
            deleteMutation.reset();
            setConfirmDeleteId(null);
          }}
          onConfirm={() => {
            deleteMutation.mutate(confirmRow.id, {
              onSuccess: () => {
                setConfirmDeleteId(null);
                setManagedId(null);
              }
            });
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Spec §5.3 — the create dialog. 单点登录 not enabled means no binding fields
 * at all; enabled means the binding appears only behind 「同时绑定单点登录」.
 */
function CreateAccountDialog({
  oidcEnabled,
  onClose,
  onCreated
}: {
  oidcEnabled: boolean;
  onClose: () => void;
  onCreated: () => void | Promise<void>;
}) {
  const [adminId, setAdminId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<AdminRole>("operator");
  const [bindChecked, setBindChecked] = useState(false);
  const [bindingIssuer, setBindingIssuer] = useState("");
  const [bindingSub, setBindingSub] = useState("");
  const [bindingEmail, setBindingEmail] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // The binding only travels when 「同时绑定单点登录」is checked: unchecking the
  // box must drop a binding that was already typed (Spec §5.3).
  const bindingDraft =
    oidcEnabled &&
    bindChecked &&
    bindingIssuer.trim() !== "" &&
    bindingSub.trim() !== "" &&
    bindingEmail.trim() !== ""
      ? { issuer: bindingIssuer.trim(), sub: bindingSub.trim(), email: bindingEmail.trim() }
      : null;

  const createMutation = useMutation({
    mutationFn: (normalizedEmail: string | null) =>
      apiPost<{ admin: AdminRow }>("/api/admin/admins", {
        adminId,
        displayName: displayName || undefined,
        password: password || undefined,
        role,
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        ...(bindingDraft ? { oidcBinding: bindingDraft } : {})
      }),
    onSuccess: async () => {
      setFormError(null);
      await onCreated();
    },
    onError: (err) => setFormError(accountErrorCopy(err))
  });

  function onCreate(event: FormEvent) {
    event.preventDefault();
    const checked = normalizeAccountEmail(email);
    if (!checked.ok) {
      setFormError(checked.message);
      return;
    }
    setFormError(null);
    createMutation.mutate(checked.email);
  }

  const dirty = Boolean(adminId || displayName || email || password || role !== "operator" || bindChecked ||
    bindingIssuer || bindingSub || bindingEmail);
  return (
    <AccountOverlay onDismiss={onClose} preventEscape={dirty || createMutation.isPending}>
    <div className="pl-modal-backdrop">
      <div
        className="pl-modal-panel flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden"
        data-testid="admin-account-create-modal"
      >
        <Dialog.Title className="mb-4 shrink-0 text-lg font-semibold">新建账户</Dialog.Title>
        <form className="grid min-h-0 gap-4 overflow-y-auto" onSubmit={onCreate}>
          <label className="grid gap-1">
            <span className="text-sm font-medium">登录账户</span>
            <input
              className="pl-input notranslate"
              translate="no"
              autoComplete="username"
              value={adminId}
              onChange={(e) => setAdminId(e.target.value)}
              placeholder="请输入登录账户"
              required
            />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">显示名</span>
            <input
              className="pl-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
          <div className="grid gap-1">
            <label className="text-sm font-medium" htmlFor="admin-new-email">
              邮箱
            </label>
            <input
              id="admin-new-email"
              className="pl-input notranslate"
              translate="no"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              data-testid="admin-create-email"
            />
            <span className="text-xs text-fg-muted">{ACCOUNT_EMAIL_HINT}</span>
          </div>
          {/* The role select must NOT stay inside the <label>: a label's text content
              also captures the control's own option text and the help text below it, so
              the accessible name of the select became a long blob. The label now names
              the control through htmlFor, and the help text is a sibling. */}
          <div className="grid gap-1">
            <label className="text-sm font-medium" htmlFor="admin-new-role">
              站点角色
            </label>
            <select
              id="admin-new-role"
              className="pl-input notranslate"
              translate="no"
              value={role}
              onChange={(e) => setRole(e.target.value as AdminRole)}
              data-testid="admin-create-site-role"
            >
              <option value="operator">{siteRoleOptionLabel("operator")}</option>
              <option value="owner">{siteRoleOptionLabel("owner")}</option>
            </select>
            <span className="text-xs text-fg-muted">
              <span className="notranslate" translate="no">
                Ops
              </span>
              （运维）：连接、语义、Wiki、发布、Eval、
              <span className="notranslate" translate="no">
                Agent
              </span>
              {" / "}
              <span className="notranslate" translate="no">
                Role
              </span>
              {" / "}
              <span className="notranslate" translate="no">
                Token
              </span>
              。
              <span className="notranslate" translate="no">
                Admin
              </span>
              （所有者）：另含登录账户治理。站点三档中的{" "}
              <span className="notranslate" translate="no">
                Explorer
              </span>{" "}
              通常无登录账户，不在本页勾选。
            </span>
          </div>
          <label className="grid gap-1">
            <span className="text-sm font-medium">初始密码</span>
            <input
              className="pl-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={10}
              required={!(oidcEnabled && bindChecked)}
            />
            {oidcEnabled && bindChecked && (
              <span className="text-xs text-fg-muted">
                已填写单点登录身份绑定，本地密码可以留空（仅单点登录登录方式）。
              </span>
            )}
          </label>
          {oidcEnabled && (
            <div className="grid gap-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={bindChecked}
                  onChange={(e) => setBindChecked(e.target.checked)}
                  data-testid="admin-create-bind-toggle"
                />
                同时绑定单点登录
              </label>
              {bindChecked && (
                <>
                  <label className="grid gap-1">
                    <span className="text-xs text-fg-muted">
                      身份源<span className="notranslate" translate="no">（issuer）</span>
                    </span>
                    <input
                      className="pl-input notranslate"
                      translate="no"
                      value={bindingIssuer}
                      onChange={(e) => setBindingIssuer(e.target.value)}
                      placeholder="https://idp.example.com"
                      required
                      data-testid="admin-create-binding-issuer"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-xs text-fg-muted">
                      主体<span className="notranslate" translate="no">（sub）</span>
                    </span>
                    <input
                      className="pl-input notranslate"
                      translate="no"
                      value={bindingSub}
                      onChange={(e) => setBindingSub(e.target.value)}
                      required
                      data-testid="admin-create-binding-sub"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-xs text-fg-muted">
                      联系邮箱<span className="notranslate" translate="no">（email）</span>
                    </span>
                    <input
                      className="pl-input notranslate"
                      translate="no"
                      value={bindingEmail}
                      onChange={(e) => setBindingEmail(e.target.value)}
                      required
                      data-testid="admin-create-binding-email"
                    />
                  </label>
                  <span className="text-xs text-fg-muted">
                    三个字段需要一起填写；邮箱仅作所有者维护的联系信息，不参与登录匹配。
                  </span>
                </>
              )}
            </div>
          )}
          {formError && (
            <p className="text-sm text-danger" role="alert" data-testid="admin-account-create-error">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="pl-btn pl-btn--ghost" disabled={createMutation.isPending} onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="pl-btn pl-btn--primary"
              disabled={createMutation.isPending}
              data-testid="admin-account-create-submit"
            >
              {createMutation.isPending ? "创建中…" : "创建账户"}
            </button>
          </div>
        </form>
      </div>
    </div>
    </AccountOverlay>
  );
}

/**
 * Spec §5.4 — the account drawer. One account at a time; the role, the status,
 * the local password, the identity binding and the delete entry live here.
 */
function AccountDrawer({
  pending,
  row,
  rows,
  meId,
  oidcEnabled,
  error,
  onClose,
  onOpenDeleteConfirm,
  onPatch,
  onChanged
}: {
  row: AdminRow;
  rows: AdminRow[];
  meId: string | undefined;
  oidcEnabled: boolean;
  error: string | null;
  onClose: () => void;
  pending: boolean;
  onOpenDeleteConfirm: () => void;
  onPatch: (body: Record<string, unknown>, onDone?: () => void) => void;
  onChanged: () => void | Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [email, setEmail] = useState(row.email ?? "");
  const [emailError, setEmailError] = useState<string | null>(null);
  const roleReasonId = useId();

  useEffect(() => {
    setEmail(row.email ?? "");
    setEmailError(null);
  }, [row.id, row.email]);

  const disableReasons = row.enabled ? guardReasons(row, "disable", meId, rows) : [];
  const deleteReasons = guardReasons(row, "delete", meId, rows);
  const demoteReasons = guardReasons(row, "demote", meId, rows);
  const demoteBlocked = demoteReasons.length > 0;

  const owners = rows.filter((item) => item.enabled && item.role === "owner");
  const localOwners = owners.filter(treatsAsLocalPassword);
  const showRemoveLocalPassword =
    oidcEnabled &&
    readBinding(row) !== null &&
    treatsAsLocalPassword(row) &&
    !(row.role === "owner" && row.enabled && localOwners.length === 1);

  function onRoleChange(next: AdminRole) {
    if (next === "operator" && demoteBlocked) {
      // The 运维 option is disabled; a blocked change never reaches the interface.
      return;
    }
    onPatch({ role: next });
  }

  const [bindingBusy, setBindingBusy] = useState(false);
  const dirty = Boolean(password || email !== (row.email ?? ""));
  return (
    <AccountOverlay onDismiss={onClose} preventEscape={pending || bindingBusy || dirty}>
    <div
      className="pl-drawer-backdrop notranslate"
      aria-label={row.id}
      translate="no"
      data-testid={`admin-account-drawer-${row.id}`}
    >
      <div className="pl-drawer-panel">
        <header className="pl-drawer-header">
          <div>
            <Dialog.Title className="pl-panel-title notranslate" translate="no" data-testid="admin-account-drawer-title">
              {row.id}
            </Dialog.Title>
            <p className="pl-notice">
              显示名：{row.displayName || "—"}（只读）
            </p>
          </div>
          <button
            type="button"
            className="pl-btn pl-btn--ghost pl-drawer-close"
            onClick={onClose}
            aria-label="关闭"
            disabled={pending}
            data-testid="admin-account-drawer-close"
          >
            关闭
          </button>
        </header>

        {error && (
          <p className="text-sm text-danger" role="alert" data-testid="admin-account-drawer-error">
            {error}
          </p>
        )}

        <div className="pl-drawer-body">
          <section className="grid gap-1">
            <label className="text-sm font-medium" htmlFor={`admin-account-email-${row.id}`}>
              邮箱
            </label>
            <input
              id={`admin-account-email-${row.id}`}
              className="pl-input notranslate"
              translate="no"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setEmailError(null);
              }}
              placeholder="name@company.com"
              data-testid={`admin-account-email-input-${row.id}`}
            />
            <span className="text-xs text-fg-muted">{ACCOUNT_EMAIL_HINT}</span>
            {emailError ? (
              <p className="text-sm text-danger" role="alert" data-testid={`admin-account-email-error-${row.id}`}>
                {emailError}
              </p>
            ) : null}
            <div>
              <button
                type="button"
                className="pl-btn pl-btn--ghost"
                onClick={() => {
                  const checked = normalizeAccountEmail(email);
                  if (!checked.ok) {
                    setEmailError(checked.message);
                    return;
                  }
                  setEmailError(null);
                  onPatch({ email: checked.email ?? "" });
                }}
                data-testid={`admin-account-email-save-${row.id}`}
              >
                保存邮箱
              </button>
            </div>
          </section>

          <section className="grid gap-1">
            <label className="text-sm font-medium" htmlFor={`admin-account-role-${row.id}`}>
              站点角色
            </label>
            <select
              id={`admin-account-role-${row.id}`}
              className="pl-input notranslate"
              translate="no"
              value={row.role}
              aria-describedby={demoteBlocked ? roleReasonId : undefined}
              onChange={(e) => onRoleChange(e.target.value as AdminRole)}
              data-testid={`admin-account-role-select-${row.id}`}
            >
              <option value="operator" disabled={demoteBlocked}>
                {siteRoleOptionLabel("operator")}
              </option>
              <option value="owner">{siteRoleOptionLabel("owner")}</option>
            </select>
            {demoteBlocked ? (
              <span
                id={roleReasonId}
                className="text-xs text-fg-muted"
                data-testid={`admin-account-role-reason-${row.id}`}
              >
                {joinReasons(demoteReasons)}
              </span>
            ) : null}
          </section>

          <section className="grid gap-1">
            <span className="text-sm font-medium">状态</span>
            {row.enabled ? (
              disableReasons.length > 0 ? (
                <GuardedButton
                  label="禁用"
                  reasons={disableReasons}
                  testId={`admin-account-toggle-${row.id}`}
                />
              ) : (
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost"
                  onClick={() => onPatch({ enabled: false })}
                  data-testid={`admin-account-toggle-${row.id}`}
                >
                  禁用
                </button>
              )
            ) : (
              <button
                type="button"
                className="pl-btn pl-btn--ghost"
                onClick={() => onPatch({ enabled: true })}
                data-testid={`admin-account-toggle-${row.id}`}
              >
                启用
              </button>
            )}
          </section>

          <section className="grid gap-1">
            <span className="text-sm font-medium">本地密码</span>
            <input
              className="pl-input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setPasswordSaved(false);
              }}
              aria-label="新密码"
              data-testid={`admin-account-password-input-${row.id}`}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="pl-btn pl-btn--ghost"
                onClick={() => {
                  setPasswordSaved(false);
                  onPatch({ password }, () => {
                    setPassword("");
                    setPasswordSaved(true);
                  });
                }}
                data-testid={`admin-account-password-save-${row.id}`}
              >
                保存密码
              </button>
              {showRemoveLocalPassword ? (
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost"
                  onClick={() => {
                    void requestConfirm({
                      title: "确认移除本地密码",
                      description: `确定移除登录账户 ${row.id} 的本地密码？该账户之后使用单点登录登录。`,
                      impactItems: [
                        `将移除登录账户 ${row.id} 的本地密码`,
                        "该账户之后使用单点登录登录"
                      ],
                      confirmLabel: "确认移除本地密码",
                      tone: "danger"
                    }).then((ok) => {
                      if (ok) onPatch({ removeLocalPassword: true });
                    });
                  }}
                  data-testid={`oidc-password-remove-${row.id}`}
                >
                  移除本地密码
                </button>
              ) : null}
            </div>
            {passwordSaved ? (
              <p className="text-xs text-fg-muted" data-testid="admin-account-password-saved">
                本地密码已更新。
              </p>
            ) : null}
          </section>

          <section className="grid gap-1">
            <span className="text-sm font-medium">身份绑定</span>
            <OidcBindingSection
              accountId={row.id}
              binding={readBinding(row)}
              oidcEnabled={oidcEnabled}
              onChanged={onChanged}
              onBusyChange={setBindingBusy}
            />
          </section>
        </div>

        <footer className="flex justify-end">
          {deleteReasons.length > 0 ? (
            <GuardedButton
              label="删除账户"
              variant="danger"
              reasons={deleteReasons}
              testId={`admin-account-delete-${row.id}`}
            />
          ) : (
            <button
              type="button"
              className="pl-btn pl-btn--danger"
              onClick={onOpenDeleteConfirm}
              data-testid={`admin-account-delete-${row.id}`}
            >
              删除账户
            </button>
          )}
        </footer>
      </div>
    </div>
    </AccountOverlay>
  );
}

/**
 * Spec §5.5 — the delete confirmation. The 「删除账户」 button stays inert
 * until the typed 登录账户 id equals the account id after the leading and
 * trailing whitespace is removed.
 */
function DeleteAccountConfirm({
  pending,
  row,
  error,
  onCancel,
  onConfirm
}: {
  row: AdminRow;
  error: string | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  const matches = trimEdges(typed) === row.id;

  return (
    <AccountOverlay onDismiss={onCancel} preventEscape={pending || Boolean(typed)}>
    <div className="pl-modal-backdrop">
      <div className="pl-modal-panel" data-testid="admin-account-delete-modal">
        <Dialog.Title className="mb-2 text-lg font-semibold">删除登录账户</Dialog.Title>
        <p className="text-sm text-fg-muted">
          输入该登录账户以确认删除。此操作不可撤销。
        </p>
        <label className="mt-3 grid gap-1">
          <span className="text-sm font-medium">登录账户</span>
          {/* A textarea, not a single-line input: the comparison of Spec §5.5
              trims the leading and trailing whitespace (space, tab, CR, LF) and
              keeps every character in the middle. A text input silently drops
              CR and LF, so a pasted id that still carries a newline would be
              mangled before the comparison ever runs. */}
          <textarea
            className="pl-input notranslate"
            translate="no"
            rows={1}
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            data-testid="admin-account-delete-input"
          />
        </label>
        {error && (
          <p className="mt-2 text-sm text-danger" role="alert" data-testid="admin-account-delete-error">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="pl-btn pl-btn--ghost" onClick={onCancel} disabled={pending} data-testid="admin-account-delete-cancel">
            取消
          </button>
          {matches ? (
            <button
              type="button"
              className="pl-btn pl-btn--danger"
              onClick={onConfirm}
              disabled={pending}
              data-testid="admin-account-delete-confirm"
            >
              删除账户
            </button>
          ) : (
            <GuardedButton
              label="删除账户"
              variant="danger"
              reasons={["请输入该登录账户 id 以确认删除。"]}
              testId="admin-account-delete-confirm"
            />
          )}
        </div>
      </div>
    </div>
    </AccountOverlay>
  );
}
