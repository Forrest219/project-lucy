import { useCallback, useEffect, useState } from "react";
import { Button, ConfirmDialog, ModalDialog, StatusPill } from "./ui";

type AuthorRow = {
  authorUid: string;
  username: string;
  displayName: string;
  status: "pending_activation" | "active" | "disabled";
  bindingId: string | null;
  agentId: string | null;
  roleId: string | null;
  bindingGeneration: number | null;
};

type AgentOption = {
  id: string;
  name: string;
  enabled: boolean;
};

/**
 * REQ-0393 (A1): Embedded collapsible author provisioning panel inside RoleDetail's usage section.
 * Zero navigation IA changes, zero extra PageHeader actions, hidden automatically when feature flag is OFF.
 */
export function RoleAppAuthorsSection({
  roleId,
  agents
}: {
  roleId: string;
  agents: AgentOption[];
}) {
  const [available, setAvailable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [authors, setAuthors] = useState<AuthorRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [agentId, setAgentId] = useState("");

  const [issuedToken, setIssuedToken] = useState<{
    username: string;
    token: string;
    expiresAt: string;
  } | null>(null);
  const [disableTarget, setDisableTarget] = useState<AuthorRow | null>(null);

  const loadAuthors = useCallback(async () => {
    if (!roleId) return;
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(roleId)}/app-authors`, {
        credentials: "include",
        cache: "no-store"
      });
      if (res.status === 404 || res.status === 403) {
        setAvailable(false);
        return;
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setAvailable(true);
        setAuthors(Array.isArray(data.authors) ? data.authors : []);
      }
    } catch {
      setAvailable(false);
    }
  }, [roleId]);

  useEffect(() => {
    void loadAuthors();
  }, [loadAuthors]);

  if (!available) return null;

  async function handleProvision(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(roleId)}/app-authors`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, displayName, agentId })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || "预配个人作者失败");
        return;
      }
      setIssuedToken({
        username: data.author.username,
        token: data.activationToken,
        expiresAt: data.activationExpiresAt
      });
      setUsername("");
      setDisplayName("");
      setAgentId("");
      await loadAuthors();
    } catch {
      setError("请求失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(row: AuthorRow) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/roles/${encodeURIComponent(roleId)}/app-authors/${encodeURIComponent(row.authorUid)}/reset`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || "重置激活凭据失败");
        return;
      }
      setIssuedToken({
        username: row.username,
        token: data.activationToken,
        expiresAt: data.activationExpiresAt
      });
      await loadAuthors();
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(row: AuthorRow) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/roles/${encodeURIComponent(roleId)}/app-authors/${encodeURIComponent(row.authorUid)}/disable`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || "停用作者失败");
        return;
      }
      setDisableTarget(null);
      await loadAuthors();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pl-card mt-4" aria-label="个人报告作者授权区" data-testid="role-app-authors-section">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">个人报告作者绑定（可选）</h3>
          <p className="text-xs text-fg-muted">
            所有者在此核实本人并建立个人作者与专属 <span className="notranslate" translate="no">Agent</span> 的一对一绑定；不授予管理员权限。
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "收起" : `展开（${authors.length}）`}
        </Button>
      </div>

      {expanded ? (
        <div className="mt-4 grid gap-4">
          {error ? (
            <p className="text-sm" role="alert">
              {error}
            </p>
          ) : null}

          <form className="grid grid-cols-1 gap-2 sm:grid-cols-4" onSubmit={handleProvision}>
            <input
              className="pl-input"
              aria-label="作者账号"
              placeholder="例如：analyst_east"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
            <input
              className="pl-input"
              aria-label="显示名称"
              placeholder="例如：华东销售分析师"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <select
              className="pl-input notranslate"
              translate="no"
              aria-label="专属 Agent"
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              required
            >
              <option value="" translate="no" className="notranslate">选择专属 Agent</option>
              {agents.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.name} ({ag.id})
                </option>
              ))}
            </select>
            <Button type="submit" variant="secondary" disabled={busy}>
              预配个人作者
            </Button>
          </form>

          {authors.length === 0 ? (
            <p className="text-xs text-fg-muted">该角色尚未预配个人报告作者。</p>
          ) : (
            <div className="grid gap-2">
              {authors.map((row) => (
                <div key={row.authorUid} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-default p-2 text-xs">
                  <div>
                    <span className="font-medium">{row.displayName}</span>{" "}
                    <span className="notranslate text-fg-muted" translate="no">
                      ({row.username} · Agent: {row.agentId ?? "未绑定"})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill tone={row.status === "active" ? "success" : row.status === "disabled" ? "danger" : "warning"}>
                      {row.status === "active" ? "已激活" : row.status === "disabled" ? "已停用" : "待激活"}
                    </StatusPill>
                    {row.status !== "disabled" ? (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => void handleReset(row)} disabled={busy}>
                          重置凭据
                        </Button>
                        <Button variant="danger" size="sm" onClick={() => setDisableTarget(row)} disabled={busy}>
                          停用并解绑
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <ModalDialog
        open={Boolean(issuedToken)}
        onClose={() => setIssuedToken(null)}
        title="一次性激活凭据（仅显示一次）"
        description="请通过独立可信渠道交付给作者本人，禁止经由 Agent、报告链接或日志传递。"
        size="sm"
      >
        {issuedToken ? (
          <div className="grid gap-2 text-sm">
            <p>
              作者账号：<code className="notranslate" translate="no">{issuedToken.username}</code>
            </p>
            <p>
              激活凭据：<code className="notranslate break-all" translate="no">{issuedToken.token}</code>
            </p>
            <p className="text-xs text-fg-muted">
              有效期至 <span className="notranslate" translate="no">{issuedToken.expiresAt}</span>（15 分钟、单次有效）
            </p>
          </div>
        ) : null}
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(disableTarget)}
        tone="danger"
        title="确认停用并解绑作者"
        description="停用后该作者会话将立即失效，关联专属 Agent 解除绑定，其活跃报告立即停止交付。"
        impactItems={[
          `作者：${disableTarget?.displayName ?? ""}`,
          `专属 Agent：${disableTarget?.agentId ?? "无"}`,
          "已停止的报告不可通过重新激活自动复活"
        ]}
        confirmLabel="确认停用"
        onConfirm={() => {
          if (disableTarget) void handleDisable(disableTarget);
        }}
        onOpenChange={(open) => {
          if (!open) setDisableTarget(null);
        }}
      />
    </section>
  );
}
