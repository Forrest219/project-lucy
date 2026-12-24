import { FormEvent, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import {
  AsyncRegion,
  Button,
  ConfirmDialog,
  EmptyState,
  ModalDialog,
  asyncStatus
} from "../../components/ui";
import { apiDelete, apiGet, apiPatch, apiPost, ApiError } from "../../lib/apiClient";
import { copyTextWithToast } from "../../lib/clipboard";
import { downloadTextFile } from "../../lib/tokenConfigDownload";
import { useAuth } from "../../lib/auth";
import { PortalDegradedBanner, fetchMeProfile } from "./portalShared";

type TokenRow = {
  token_id: string;
  label: string;
  device_name: string | null;
  hash_prefix: string;
  token_hint: string | null;
  created: string;
  expires_at: string | null;
  last_used_at: string | null;
  status: string;
  actions: { renew: boolean; revoke: boolean };
};

type TokensPayload = {
  max_active_tokens: number;
  used: number;
  tokens: TokenRow[];
};

type IssuedConfig = { label: string; filename: string; snippet: string };

type IssuedToken = {
  token_id: string;
  token: string;
  label: string;
  expires_at: string;
  hash_prefix: string;
  configs: Record<string, IssuedConfig>;
};

function statusLabel(status: string): string {
  if (status === "active") return "有效";
  if (status === "expired") return "已过期";
  if (status === "revoked") return "已吊销";
  if (status === "agent_disabled") return "绑定身份已禁用";
  return status;
}

export function MeTokens() {
  const { status: authStatus } = useAuth();
  const identity = authStatus?.me?.id ?? "";
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [issueOpen, setIssueOpen] = useState(searchParams.get("issue") === "1");
  const [label, setLabel] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [expiresIn, setExpiresIn] = useState<"30d" | "90d">("30d");
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const [filter, setFilter] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<TokenRow | null>(null);
  const [renewTarget, setRenewTarget] = useState<TokenRow | null>(null);
  const [renewDate, setRenewDate] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const profileQuery = useQuery({ queryKey: ["me", "profile"], queryFn: fetchMeProfile });
  const tokensQuery = useQuery({
    queryKey: ["me", "tokens"],
    queryFn: () => apiGet<TokensPayload>("/api/me/tokens")
  });

  useEffect(() => {
    setIssued(null);
  }, [identity]);

  useEffect(() => {
    return () => setIssued(null);
  }, []);

  useEffect(() => {
    if (searchParams.get("issue") === "1") setIssueOpen(true);
  }, [searchParams]);

  const issueMutation = useMutation({
    mutationFn: () =>
      apiPost<IssuedToken>("/api/me/tokens", {
        label: label.trim(),
        ...(deviceName.trim() ? { device_name: deviceName.trim() } : {}),
        expires_in: expiresIn
      }),
    onSuccess: (data) => {
      setIssued(data);
      setIssueOpen(false);
      setLabel("");
      setDeviceName("");
      setFormError(null);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete("issue");
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : "签发失败")
  });

  const renewMutation = useMutation({
    mutationFn: (input: { tokenId: string; expires_at: string }) =>
      apiPatch(`/api/me/tokens/${encodeURIComponent(input.tokenId)}/renew`, { expires_at: input.expires_at }),
    onSuccess: () => {
      toast.success("凭证已续期");
      setRenewTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "续期失败")
  });

  const revokeMutation = useMutation({
    mutationFn: (tokenId: string) => apiDelete<void>(`/api/me/tokens/${encodeURIComponent(tokenId)}`),
    onSuccess: () => {
      toast.success("凭证已吊销");
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "吊销失败")
  });

  const tokens = tokensQuery.data?.tokens ?? [];
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter((row) =>
      [row.label, row.device_name, row.hash_prefix, row.token_hint, row.status]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q))
    );
  }, [filter, tokens]);

  const canIssue = Boolean(profileQuery.data?.can_issue);
  const maxActive = tokensQuery.data?.max_active_tokens ?? profileQuery.data?.max_active_tokens ?? 5;
  const used = tokensQuery.data?.used ?? 0;

  function closeIssue() {
    if (issueMutation.isPending) return;
    setIssueOpen(false);
    setFormError(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("issue");
      return next;
    });
  }

  function onIssue(event: FormEvent) {
    event.preventDefault();
    if (!label.trim()) {
      setFormError("请填写凭证标签");
      return;
    }
    issueMutation.mutate();
  }

  async function copySnippet(text: string) {
    await copyTextWithToast(text, { successMessage: "已复制配置", failureMessage: "复制失败，请手动选择文本" });
  }

  function downloadSnippet(filename: string, snippet: string) {
    const result = downloadTextFile(filename, snippet);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("配置文件已下载。文件含密钥，请妥善保存。");
  }

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="我的凭证"
        description={
          <>
            管理本人本批 <span className="notranslate" translate="no">MCP Token</span>
            。明文只展示一次，关闭后无法再次查看。
          </>
        }
        actions={
          <Button
            variant="primary"
            disabled={!canIssue || issueMutation.isPending}
            disabledReason={!canIssue ? "当前不能签发新凭证" : undefined}
            onClick={() => setIssueOpen(true)}
            data-testid="me-tokens-issue"
          >
            签发新 <span className="notranslate" translate="no">Token</span>
          </Button>
        }
      />

      <PortalDegradedBanner reason={profileQuery.data?.degraded_reason} />

      <p className="text-sm text-fg-muted" data-testid="me-tokens-quota">
        有效凭证 {used} / {maxActive}
        {!canIssue ? "。当前不能签发新凭证。" : "。"}
      </p>

      <div className="flex flex-wrap gap-2">
        <input
          className="pl-input max-w-xs"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="搜索标签、设备或前缀…"
          aria-label="搜索标签、设备或前缀"
        />
        {filter ? (
          <Button variant="ghost" onClick={() => setFilter("")}>
            重置筛选
          </Button>
        ) : null}
      </div>

      <AsyncRegion
        status={asyncStatus(tokensQuery)}
        label="个人凭证"
        error={tokensQuery.error}
        onRetry={() => void tokensQuery.refetch()}
        minHeight={240}
      >
        {tokens.length === 0 ? (
          <EmptyState
            kind="no-data"
            title="尚无个人凭证"
            description="签发后会一次性展示明文和客户端配置。仅在合规且有配额时可创建。"
            action={
              canIssue ? (
                <Button variant="secondary" onClick={() => setIssueOpen(true)}>
                  签发新 <span className="notranslate" translate="no">Token</span>
                </Button>
              ) : undefined
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            kind="no-match"
            title="没有匹配的凭证"
            description="请调整关键字，或重置筛选后查看全部凭证。"
            action={
              <Button variant="secondary" onClick={() => setFilter("")}>
                重置筛选
              </Button>
            }
          />
        ) : (
          <div className="pl-data-grid-frame">
            <div className="pl-data-grid-scroll">
              <table className="pl-data-grid pl-data-table w-full" data-testid="me-tokens-table">
                <thead>
                  <tr>
                    <th>标签</th>
                    <th>前缀</th>
                    <th>设备</th>
                    <th>状态</th>
                    <th>到期时间</th>
                    <th>最近使用</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => (
                    <tr key={row.token_id} data-testid={`me-token-row-${row.token_id}`}>
                      <td>{row.label}</td>
                      <td className="notranslate font-mono" translate="no">
                        {row.token_hint || row.hash_prefix}
                      </td>
                      <td>{row.device_name || "—"}</td>
                      <td>{statusLabel(row.status)}</td>
                      <td className="notranslate" translate="no">
                        {row.expires_at || "—"}
                      </td>
                      <td className="notranslate" translate="no">
                        {row.last_used_at || "—"}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-2">
                          {row.actions.renew ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setRenewTarget(row);
                                setRenewDate("");
                              }}
                            >
                              续期
                            </Button>
                          ) : null}
                          {row.actions.revoke ? (
                            <Button variant="danger-ghost" size="sm" onClick={() => setRevokeTarget(row)}>
                              吊销
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </AsyncRegion>

      <ModalDialog
        open={issueOpen}
        onClose={closeIssue}
        title={
          <>
            签发新 <span className="notranslate" translate="no">Token</span>
          </>
        }
        footer={
          <>
            <Button variant="ghost" onClick={closeIssue}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={issueMutation.isPending}
              onClick={() => {
                if (!label.trim()) {
                  setFormError("请填写凭证标签");
                  return;
                }
                issueMutation.mutate();
              }}
              data-testid="me-tokens-issue-submit"
            >
              {issueMutation.isPending ? "签发中…" : "确认签发"}
            </Button>
          </>
        }
      >
        <form className="grid gap-3" onSubmit={onIssue}>
          <label className="grid gap-1">
            <span className="text-sm font-medium">标签</span>
            <input className="pl-input" value={label} onChange={(e) => setLabel(e.target.value)} required />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">设备名（可选）</span>
            <input className="pl-input" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">有效期</span>
            <select className="pl-input" value={expiresIn} onChange={(e) => setExpiresIn(e.target.value as "30d" | "90d")}>
              <option value="30d">30 天</option>
              <option value="90d">90 天</option>
            </select>
          </label>
          {formError ? (
            <p className="text-sm text-danger" role="alert">
              {formError}
            </p>
          ) : null}
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(issued)}
        onClose={() => setIssued(null)}
        title={
          <>
            请立即保存 <span className="notranslate" translate="no">Token</span> 明文
          </>
        }
        size="lg"
        data-testid="me-token-plaintext-dialog"
      >
        {issued ? (
          <div className="grid gap-3">
            <p className="text-sm">关闭后无法再次查看明文。请立即复制，或下载客户端配置。配置文件含密钥。</p>
            <code className="pl-secret-copy__value notranslate" translate="no" data-testid="me-plaintext-token">
              {issued.token}
            </code>
            <Button
              variant="secondary"
              onClick={() =>
                void copyTextWithToast(issued.token, { successMessage: "已复制凭证明文", failureMessage: "复制失败，请手动选择文本" })
              }
            >
              复制 <span className="notranslate" translate="no">Token</span>
            </Button>
            {Object.entries(issued.configs).map(([key, config]) => (
              <section key={key} className="pl-card grid gap-2 p-3">
                <strong>{config.label}</strong>
                <pre className="overflow-auto text-xs notranslate" translate="no">
                  {config.snippet}
                </pre>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => void copySnippet(config.snippet)}>
                    复制配置
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => downloadSnippet(config.filename, config.snippet)}>
                    下载配置
                  </Button>
                </div>
              </section>
            ))}
          </div>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(renewTarget)}
        onClose={() => setRenewTarget(null)}
        title="续期凭证"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenewTarget(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={renewMutation.isPending}
              onClick={() => {
                if (!renewTarget || !renewDate) return;
                renewMutation.mutate({ tokenId: renewTarget.token_id, expires_at: `${renewDate}T23:59:59.000Z` });
              }}
            >
              确认续期
            </Button>
          </>
        }
      >
        <label className="grid gap-1">
          <span className="text-sm font-medium">新的到期日（UTC）</span>
          <input className="pl-input" type="date" value={renewDate} onChange={(e) => setRenewDate(e.target.value)} />
        </label>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        tone="danger"
        title="确认吊销凭证"
        description="吊销后该凭证立即失效，且不可恢复。"
        impactItems={revokeTarget ? [`将吊销标签为 ${revokeTarget.label} 的凭证`] : []}
        confirmLabel="确认吊销"
        pending={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeTarget) revokeMutation.mutate(revokeTarget.token_id);
        }}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      />
    </div>
  );
}
