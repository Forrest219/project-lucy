import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, isStaleResponseError } from "../../lib/apiClient";
import { CLIPBOARD_COPY_FAILED_MESSAGE, copyTextToClipboard } from "../../lib/clipboard";
import { queryKeys } from "../../lib/queryKeys";
import { cancelAndInvalidateQueries } from "../../lib/queryInvalidation";
import type {
  Agent,
  CreateTokenResponse,
  McpEndpointInfo,
  TokenIssuanceView,
  TokenProtocol,
  TokensResponse
} from "../../lib/types";
import { buildCodexMcpToml, buildMcpConfig, clientServerName } from "../../lib/mcpEndpoint";
import { useBranding } from "../../lib/useBranding";
import {
  buildTokenConfigDownloadFilename,
  downloadTextFile
} from "../../lib/tokenConfigDownload";
import { PageHeader } from "../../components/PageHeader";
import { adminAgentsIdentityQueryOptions, projectQueryOptions } from "../../lib/displayQueryOptions";

type ClientId = "hermes" | "claude-code" | "codex" | "generic";

type ClientSnippet = {
  id: ClientId;
  label: string;
  language: "json" | "bash" | "env" | "toml";
  description: string;
  build: (token: string) => string;
};

export function buildClientSnippets(
  token: string,
  endpoint: string,
  brandSlug?: string
): Record<ClientId, string> {
  const serverName = clientServerName(brandSlug);
  return {
    hermes: buildMcpConfig(endpoint, token, serverName),
    "claude-code": buildMcpConfig(endpoint, token, serverName),
    codex: buildCodexMcpToml(endpoint, token, serverName),
    generic: buildMcpConfig(endpoint, token, serverName)
  };
}

const CLIENT_TABS: Array<{ id: ClientId; label: string; description: string }> = [
  { id: "hermes", label: "Hermes", description: "MCP JSON 配置（兼容 OpenAI Hermes），放入 ~/.hermes/config.json 或项目 mcp.json" },
  { id: "claude-code", label: "Claude Code", description: ".mcp.json，可直接放入项目根目录或 ~/.claude.json" },
  { id: "codex", label: "Codex", description: "config.toml 片段，配合环境变量使用" },
  { id: "generic", label: "通用客户端", description: "任意支持 MCP over HTTP 的客户端（标准 JSON 配置）" }
];

function EndpointFallbackNotice({ endpointInfo }: { endpointInfo?: McpEndpointInfo }) {
  if (endpointInfo?.status !== "fallback") return null;
  return (
    <div className="pl-notice" data-testid="mcp-fallback-notice">
      当前为本地开发 <span className="notranslate" translate="no">fallback</span>，不可用于客户交付。请配置{" "}
      <code className="notranslate" translate="no">LUCY_PUBLIC_MCP_URL</code> 为{" "}
      <span className="notranslate" translate="no">Agent</span> 可达的对外{" "}
      <span className="notranslate" translate="no">MCP</span> <span className="notranslate" translate="no">Endpoint</span>
      （须与宿主发布端口或反向代理 URL 一致）。
    </div>
  );
}

/** Spec 14 §0.3 — the token is ready to use only when the runtime acknowledged the write. */
function TokenRuntimeNotice({ runtimeAck }: { runtimeAck: boolean | undefined }) {
  if (runtimeAck === true) return (
    <p className="pl-notice" data-testid="token-handoff-next">
      凭据已签发。请通过私密渠道交给接收人，由本人确认领取。问数用户请用新凭据完成首次问数，其他用户请验证获授工具。核对结果后才算接入成功。
    </p>
  );
  return (
    <div className="pl-error" role="alert" data-testid="token-runtime-unconfirmed">
      <span className="notranslate" translate="no">Token</span> 已写入，但运行态策略未确认生效，此 <span className="notranslate" translate="no">Token</span> 暂时可能无法使用。请先查看策略降级提示或稍后重新核验，再交给使用者。
    </div>
  );
}

function TokenPlaintext({
  token,
  copied,
  onCopy
}: {
  token: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="pl-secret-copy">
      <code
        className="pl-secret-copy__value notranslate"
        translate="no"
        data-testid="plaintext-token"
      >
        {token}
      </code>
      <button
        type="button"
        className="pl-secret-copy__action"
        data-copied={copied ? "true" : "false"}
        onClick={onCopy}
        aria-label="复制 token 明文"
      >
        {copied ? "已复制" : (
          <>
            复制 <span className="notranslate" translate="no">Token</span>
          </>
        )}
      </button>
    </div>
  );
}

function computePresetDate(days: number): string {
  const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

const EXPIRY_PRESETS = [
  { id: "30d", days: 30, label: "30 天" },
  { id: "90d", days: 90, label: "90 天" },
  { id: "180d", days: 180, label: "180 天" },
  { id: "365d", days: 365, label: "1 年" }
] as const;

export function NewToken() {
  const { userId: routeUserId } = useParams<{ userId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedUserId, setSelectedUserId] = useState(routeUserId ?? "");
  const [label, setLabel] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [expiresAt, setExpiresAt] = useState(() => computePresetDate(365));
  const [protocols, setProtocols] = useState<TokenProtocol[]>(["mcp"]);
  const [generatedToken, setGeneratedToken] = useState<CreateTokenResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeSnippet, setActiveSnippet] = useState<ClientId>("hermes");
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [checkedIssuance, setCheckedIssuance] = useState<TokenIssuanceView | null>(null);
  const [checkingIssuance, setCheckingIssuance] = useState(false);

  const targetUserId = routeUserId || selectedUserId;

  const tokensMetaQuery = useQuery({
    queryKey: ["admin", "tokens", "data-api-status"],
    queryFn: () => apiGet<TokensResponse>("/api/admin/tokens?page=1&pageSize=1"),
    staleTime: 15_000
  });
  const dataApiStatus = tokensMetaQuery.data?.dataApiStatus;
  const dataApiEnabled = dataApiStatus?.enabled === true;

  const pendingOpStorageKey = targetUserId ? `lucy:req0198:pending-issuance:${targetUserId}` : null;
  const [savedOperationId, setSavedOperationId] = useState<string | null>(() => {
    if (!pendingOpStorageKey) return null;
    try {
      return window.localStorage.getItem(pendingOpStorageKey);
    } catch {
      return null;
    }
  });

  const agentsQuery = useQuery({
    ...adminAgentsIdentityQueryOptions(),
    enabled: !routeUserId
  });
  const agents = agentsQuery.data?.agents ?? [];

  const projectQuery = useQuery({
    ...projectQueryOptions()
  });
  const { data: branding } = useBranding();
  const productTitle =
    branding?.productTitle?.trim() ||
    branding?.defaults?.productTitle?.trim() ||
    "Lucy";
  const endpointInfo: McpEndpointInfo | undefined = projectQuery.data?.mcpEndpoint;
  const endpoint = endpointInfo?.url ?? null;

  const mutation = useMutation({
    mutationFn: async (body: {
      label: string;
      device_name?: string | null;
      expires_at: string;
      protocols: TokenProtocol[];
    }) => {
      const wantsDataApi = body.protocols.includes("data_api");
      if (wantsDataApi) {
        // Spec §2.5.1 (B1): Reserve operationId first, persist recovery index locally, then submit with Idempotency-Key.
        const reserved = await apiPost<TokenIssuanceView>(
          `/api/admin/agents/${encodeURIComponent(targetUserId)}/token-issuances`,
          body
        );
        if (pendingOpStorageKey) {
          try {
            window.localStorage.setItem(pendingOpStorageKey, reserved.operationId);
            setSavedOperationId(reserved.operationId);
          } catch {
            throw new Error("无法在本地保存签发恢复索引，已中止提交以避免丢失操作号");
          }
        }
        const res = await fetch(`/api/admin/agents/${encodeURIComponent(targetUserId)}/tokens`, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/json",
            "Idempotency-Key": reserved.operationId
          },
          body: JSON.stringify(body)
        });
        const payload = (await res.json().catch(() => null)) as
          | { ok?: boolean; data?: CreateTokenResponse; error?: { message?: string } }
          | null;
        if (!res.ok || !payload?.ok || !payload.data) {
          throw new Error(payload?.error?.message || `签发失败（HTTP ${res.status}）`);
        }
        return payload.data;
      }
      return apiPost<CreateTokenResponse>(`/api/admin/agents/${encodeURIComponent(targetUserId)}/tokens`, body);
    },
    onSuccess: (data) => {
      setGeneratedToken(data);
      if (pendingOpStorageKey && data.token) {
        try {
          window.localStorage.removeItem(pendingOpStorageKey);
          setSavedOperationId(null);
        } catch {
          // ignore storage cleanup errors
        }
      }
      void cancelAndInvalidateQueries(queryClient, queryKeys.adminAgents);
      void cancelAndInvalidateQueries(queryClient, ["admin", "tokens"]);
      if (targetUserId) {
        void cancelAndInvalidateQueries(queryClient, ["admin", "agent", targetUserId]);
      }
    },
    onError: (err: Error) => {
      if (!isStaleResponseError(err)) toast.error(err.message);
    }
  });

  function toggleProtocol(proto: TokenProtocol) {
    setProtocols((prev) =>
      prev.includes(proto) ? prev.filter((p) => p !== proto) : [...prev, proto]
    );
  }

  async function handleCheckSavedIssuance() {
    const opId = savedOperationId || (pendingOpStorageKey ? window.localStorage.getItem(pendingOpStorageKey) : null);
    if (!targetUserId || !opId) {
      toast.error("当前无本地待核签发操作号");
      return;
    }
    setCheckingIssuance(true);
    try {
      const view = await apiGet<TokenIssuanceView>(
        `/api/admin/agents/${encodeURIComponent(targetUserId)}/token-issuances/${encodeURIComponent(opId)}`
      );
      setCheckedIssuance(view);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "核对签发状态失败");
    } finally {
      setCheckingIssuance(false);
    }
  }

  function handleGenerate() {
    if (!targetUserId) {
      toast.error("请先选择所属 Agent");
      return;
    }
    if (!label.trim()) {
      toast.error("Token 标签不能为空");
      return;
    }
    if (protocols.length === 0) {
      toast.error("请至少选择一种接入协议");
      return;
    }
    if (!expiresAt) {
      toast.error("请设置 Token 过期时间");
      return;
    }
    if (expiresAt <= computePresetDate(0)) {
      toast.error("Token 过期时间必须晚于今天");
      return;
    }
    if (expiresAt > computePresetDate(365)) {
      toast.error("Token 有效期最长为 365 天");
      return;
    }
    mutation.mutate({
      label: label.trim(),
      device_name: deviceName.trim() || null,
      expires_at: expiresAt,
      protocols
    });
  }

  async function handleCopyToken() {
    if (!generatedToken) return;
    const result = await copyTextToClipboard(generatedToken.token);
    if (!result.ok) {
      toast.error(CLIPBOARD_COPY_FAILED_MESSAGE);
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleClose() {
    setGeneratedToken(null);
    if (routeUserId) {
      navigate(`/admin/agents/${routeUserId}`);
    } else {
      navigate("/admin/tokens");
    }
  }

  const snippets = generatedToken && endpoint
    ? buildClientSnippets(generatedToken.token, endpoint, branding?.brandSlug)
    : null;
  const activeSnippetContent = snippets ? snippets[activeSnippet] : "";

  async function handleCopySnippet() {
    if (!activeSnippetContent) return;
    const result = await copyTextToClipboard(activeSnippetContent);
    if (!result.ok) {
      toast.error("客户端配置复制失败，请手动选择文本");
      return;
    }
    setCopiedSnippet(true);
    toast.success("客户端配置已复制");
    setTimeout(() => setCopiedSnippet(false), 2000);
  }

  function handleDownloadSnippet() {
    if (!activeSnippetContent || !generatedToken) return;
    const built = buildTokenConfigDownloadFilename({
      productTitle,
      agentId: targetUserId,
      createdIso: generatedToken.created,
      defaultProductTitle: branding?.defaults?.productTitle?.trim() || "Lucy"
    });
    if (!built.ok) {
      toast.error("无法下载：缺少所属 Agent，请检查所属 Agent 后重试");
      return;
    }
    const result = downloadTextFile(built.filename, activeSnippetContent);
    if (!result.ok) {
      toast.error("配置文件下载失败，请改用「复制当前配置」");
      return;
    }
    toast.success("配置文件已下载，请通过安全渠道发给对方");
  }

  const generatedProtocols = generatedToken?.protocols ?? protocols;
  const generatedHasMcp = generatedProtocols.includes("mcp");
  const generatedHasDataApi = generatedProtocols.includes("data_api");

  if (generatedToken && (!generatedHasMcp || snippets)) {
    return (
      <div className="pl-page-stack max-w-2xl">
        <PageHeader
          title={<><span className="notranslate" translate="no">Token</span> 已生成</>}
          backAction={
            targetUserId ? (
              <Link to={`/admin/agents/${targetUserId}`} className="pl-page-header-back">
                ‹ 返回 <span className="notranslate" translate="no">Agent</span> 详情
              </Link>
            ) : (
              <Link to="/admin/tokens" className="pl-page-header-back">
                ‹ 返回 <span className="notranslate" translate="no">Token</span> 凭据
              </Link>
            )
          }
          description={
            <>
              <span className="notranslate" translate="no">⚠</span> 关闭后无法再次查看凭据明文。请立即安全保存，勿粘贴到聊天或工单中。
            </>
          }
        />

        <TokenRuntimeNotice runtimeAck={generatedToken.runtimeAck} />
        <div className="pl-card grid gap-3">
          <TokenPlaintext token={generatedToken.token} copied={copied} onCopy={handleCopyToken} />
          <div className="text-xs text-fg-muted">
            <span>所属 <span className="notranslate" translate="no">Agent</span>：<span className="font-mono notranslate" translate="no">{targetUserId}</span></span>
            {" · "}
            <span>标签：<span className="notranslate" translate="no">{generatedToken.label}</span></span>
            {generatedToken.device_name ? (
              <>
                {" · "}
                <span>
                  设备备注：
                  <span className="notranslate" translate="no">{generatedToken.device_name}</span>
                </span>
              </>
            ) : null}
            {" · "}
            <span>创建：{generatedToken.created}</span>
            {generatedToken.expires_at && <><span>{" · 过期："}{generatedToken.expires_at}</span></>}
          </div>
        </div>

        {generatedHasDataApi && (
          <div className="pl-card grid gap-2" data-testid="data-api-delivery-examples">
            <div className="text-sm font-medium">语义数据 API 调用样例</div>
            {generatedToken.partialDelivery?.mcpConfigFailed && (
              <div className="text-xs text-warning-strong" data-testid="partial-delivery-notice">
                {generatedToken.partialDelivery.message}，请先保存当前凭据明文并核对服务端地址。
              </div>
            )}
            <div className="text-xs text-fg-muted">
              <span className="notranslate" translate="no">OpenAPI 3.1</span>：
              <code className="notranslate font-mono" translate="no">
                {generatedToken.dataApiExamples?.openApiUrl ?? "/api/v1/data/openapi.json"}
              </code>
            </div>
            <pre className="pl-diff-viewer text-xs max-h-56 overflow-auto notranslate" translate="no">
{`curl -sS -H "Authorization: Bearer ${generatedToken.token}" \\
  "${generatedToken.dataApiExamples?.catalogUrl ?? "http://127.0.0.1:7879/api/v1/data/catalog"}"`}
            </pre>
          </div>
        )}

        {generatedHasMcp && snippets && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-fg-muted">选择客户端，将以下配置交给 <span className="notranslate" translate="no">Agent</span> 使用者：</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="pl-btn pl-btn--secondary text-sm"
                onClick={handleCopySnippet}
                aria-label={
                  copiedSnippet ? "已复制当前配置" : "复制当前配置（当前选中的客户端）"
                }
              >
                {copiedSnippet ? "已复制" : "复制当前配置"}
              </button>
              <button
                type="button"
                className="pl-btn pl-btn--secondary text-sm"
                data-testid="snippet-download-button"
                onClick={handleDownloadSnippet}
                aria-label="下载当前配置文件"
              >
                下载配置文件
              </button>
            </div>
          </div>
          <EndpointFallbackNotice endpointInfo={endpointInfo} />
          <div
            role="tablist"
            aria-label="客户端接入配置"
            className="flex flex-wrap gap-1 border-b border-border-default"
          >
            {CLIENT_TABS.map((tab) => {
              const selected = activeSnippet === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`pl-admin-tab notranslate ${selected ? "pl-admin-tab--active" : ""}`}
                  translate="no"
                  onClick={() => setActiveSnippet(tab.id)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-fg-muted notranslate" translate="no">
            {CLIENT_TABS.find((tab) => tab.id === activeSnippet)?.description}
          </p>
          <pre
            className="pl-diff-viewer text-xs max-h-72 overflow-auto notranslate"
            translate="no"
            data-testid="snippet-active"
            data-snippet-id={activeSnippet}
          >
            {activeSnippetContent}
          </pre>
        </div>
        )}

        <div className="flex justify-end">
          <button type="button" className="pl-btn pl-btn--primary" onClick={handleClose}>
            我已保存，关闭
          </button>
        </div>
      </div>
    );
  }

  if (generatedToken && !snippets) {
    const endpointDiagnostic =
      endpointInfo?.diagnostics.length
        ? endpointInfo.diagnostics
        : [
            {
              code: "MCP_ENDPOINT_UNAVAILABLE",
              message: projectQuery.error instanceof Error
                ? `无法加载 MCP Endpoint：${projectQuery.error.message}`
                : "无法加载 MCP Endpoint，请刷新后重试。"
            }
          ];
    return (
      <div className="pl-page-stack max-w-2xl">
        <PageHeader
          title={<><span className="notranslate" translate="no">Token</span> 已生成</>}
          backAction={
            targetUserId ? (
              <Link to={`/admin/agents/${targetUserId}`} className="pl-page-header-back">
                ‹ 返回 <span className="notranslate" translate="no">Agent</span> 详情
              </Link>
            ) : (
              <Link to="/admin/tokens" className="pl-page-header-back">
                ‹ 返回 <span className="notranslate" translate="no">Token</span> 凭据
              </Link>
            )
          }
          description={
            <>
              <span className="notranslate" translate="no">⚠</span> <span className="notranslate" translate="no">Token</span> 已生成，但 <span className="notranslate" translate="no">MCP</span> <span className="notranslate" translate="no">Endpoint</span> 当前不可用，无法生成可复制的客户端配置片段。
            </>
          }
        />
        <TokenRuntimeNotice runtimeAck={generatedToken.runtimeAck} />
        <div className="pl-card grid gap-3">
          <TokenPlaintext token={generatedToken.token} copied={copied} onCopy={handleCopyToken} />
          <div className="pl-error" data-testid="mcp-endpoint-diagnostic">
            {endpointDiagnostic.map((d, i) => (
              <div key={`${d.code}-${i}`} className="notranslate" translate="no">{d.message}</div>
            ))}
          </div>
        </div>
        <div className="flex justify-end">
          <button type="button" className="pl-btn pl-btn--primary" onClick={handleClose}>
            我已保存，关闭
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pl-page-stack max-w-xl">
      <PageHeader
        title={routeUserId ? <>为 <span className="notranslate" translate="no">{routeUserId}</span> 创建新 <span className="notranslate" translate="no">Token</span></> : <>签发新 <span className="notranslate" translate="no">Token</span></>}
        backAction={
          routeUserId ? (
            <Link to={`/admin/agents/${routeUserId}`} className="pl-page-header-back">
              ‹ 返回 <span className="notranslate" translate="no">Agent</span> 详情
            </Link>
          ) : (
            <Link to="/admin/tokens" className="pl-page-header-back">
              ‹ 返回 <span className="notranslate" translate="no">Token</span> 凭据
            </Link>
          )
        }
        description={
          <>
            推荐一台客户端安装使用一个 <span className="notranslate" translate="no">Token</span>
            。一旦关闭生成页面，将无法再看到 <span className="notranslate" translate="no">token</span>{" "}
            明文。请立即复制保存。
          </>
        }
      />

      <div className="pl-card grid gap-4">
        {!routeUserId && (
          <label className="grid gap-1">
            <span className="text-sm font-medium">所属 <span className="notranslate" translate="no">Agent</span> <span className="text-danger">*</span></span>
            <select
              className="pl-input notranslate"
              translate="no"
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              aria-label="选择所属 Agent"
            >
              <option value="" disabled className="notranslate" translate="no">请选择 Agent</option>
              {agents.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.name} ({ag.id})
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="grid gap-1">
          <span className="text-sm font-medium"><span className="notranslate" translate="no">Token</span> 标签 <span className="text-danger">*</span></span>
          <input
            className="pl-input notranslate"
            translate="no"
            aria-label="Token 标签"
            placeholder="例：cursor-laptop-xingchen"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className="text-sm font-medium">设备名备注（可选）</span>
          <input
            className="pl-input notranslate"
            translate="no"
            placeholder="例：xingchen-mbp（仅备注，不参与鉴权）"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            aria-label="设备名备注"
          />
          <span className="text-xs text-fg-muted">
            仅用于管理员标识设备或用途（如：张三的 MacBook），不参与权限校验。可留空。
          </span>
        </label>
        <fieldset className="grid gap-2" data-testid="token-protocols-fieldset">
          <legend className="text-sm font-medium">接入协议 <span className="text-danger">*</span></legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={protocols.includes("mcp")}
                onChange={() => toggleProtocol("mcp")}
                data-testid="protocol-checkbox-mcp"
              />
              <span className="notranslate" translate="no">MCP</span>
            </label>
            <label
              className={`flex items-center gap-2 text-sm ${dataApiEnabled ? "cursor-pointer" : "opacity-60 cursor-not-allowed"}`}
            >
              <input
                type="checkbox"
                checked={protocols.includes("data_api")}
                disabled={!dataApiEnabled}
                onChange={() => toggleProtocol("data_api")}
                data-testid="protocol-checkbox-data_api"
              />
              <span>语义数据 API</span>
            </label>
          </div>
          <span className="text-xs text-fg-muted">
            签发后不可修改；变更须签发新 <span className="notranslate" translate="no">Token</span> 并吊销旧 <span className="notranslate" translate="no">Token</span>。
          </span>
          {!dataApiEnabled && (
            <span className="text-xs text-warning-strong" data-testid="data-api-disabled-reason">
              {dataApiStatus?.message ?? "当前部署未启用独立数据面与完整 WAL 权威模式，语义数据 API 暂不可选。"}
            </span>
          )}
          {protocols.length === 0 && (
            <span className="text-xs text-danger" data-testid="protocols-empty-error">
              请至少选择一种接入协议。
            </span>
          )}
        </fieldset>

        {savedOperationId && (
          <div className="pl-card grid gap-2 bg-bg-muted/40" data-testid="issuance-recovery-panel">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-fg-muted">
                检测到上次未闭环签发操作号：<code className="font-mono notranslate" translate="no">{savedOperationId}</code>
              </span>
              <button
                type="button"
                className="pl-btn pl-btn--secondary text-xs"
                onClick={handleCheckSavedIssuance}
                disabled={checkingIssuance}
                data-testid="check-issuance-status-btn"
              >
                {checkingIssuance ? "核对中…" : "核对签发状态"}
              </button>
            </div>
            {checkedIssuance && (
              <div className="text-xs text-fg-default" data-testid="checked-issuance-result">
                状态：<span className="font-mono notranslate" translate="no">{checkedIssuance.status}</span> · 标签：
                <span className="notranslate" translate="no">{checkedIssuance.label}</span>
              </div>
            )}
          </div>
        )}

        <div className="grid gap-1">
          <span className="text-sm font-medium">过期时间（必填）</span>
          <input
            className="pl-input"
            aria-label="过期时间"
            type="date"
            value={expiresAt}
            min={computePresetDate(1)}
            max={computePresetDate(365)}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
          <div className="grid gap-1.5 pt-1">
            <span className="text-xs text-fg-muted">快捷预设</span>
            <div
              className="pl-segmented-control pl-segmented-control--cols-4"
              role="group"
              aria-label="快捷预设"
              data-testid="new-token-expiry-presets"
            >
              {EXPIRY_PRESETS.map((preset) => {
                const date = computePresetDate(preset.days);
                const active = expiresAt === date;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={
                      active
                        ? "pl-segmented-control-item pl-segmented-control-item--active"
                        : "pl-segmented-control-item"
                    }
                    aria-pressed={active}
                    data-testid={`new-token-expiry-preset-${preset.id}`}
                    onClick={() => setExpiresAt(date)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="pl-btn pl-btn--ghost"
          onClick={() => {
            if (routeUserId) navigate(`/admin/agents/${routeUserId}`);
            else navigate("/admin/tokens");
          }}
        >
          取消
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--primary notranslate"
          translate="no"
          onClick={handleGenerate}
          disabled={mutation.isPending || protocols.length === 0 || (!routeUserId && !selectedUserId)}
        >
          {mutation.isPending ? "生成中…" : "生成 Token"}
        </button>
      </div>
    </div>
  );
}
