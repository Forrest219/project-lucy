import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiPost, isStaleResponseError } from "../../lib/apiClient";
import { CLIPBOARD_COPY_FAILED_MESSAGE, copyTextToClipboard } from "../../lib/clipboard";
import { queryKeys } from "../../lib/queryKeys";
import { cancelAndInvalidateQueries } from "../../lib/queryInvalidation";
import type { Agent, CreateTokenResponse, McpEndpointInfo } from "../../lib/types";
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
  const [generatedToken, setGeneratedToken] = useState<CreateTokenResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeSnippet, setActiveSnippet] = useState<ClientId>("hermes");
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const targetUserId = routeUserId || selectedUserId;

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
    mutationFn: (body: { label: string; device_name?: string | null; expires_at: string }) =>
      apiPost<CreateTokenResponse>(`/api/admin/agents/${encodeURIComponent(targetUserId)}/tokens`, body),
    onSuccess: (data) => {
      setGeneratedToken(data);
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

  function handleGenerate() {
    if (!targetUserId) {
      toast.error("请先选择所属 Agent");
      return;
    }
    if (!label.trim()) {
      toast.error("Token 标签不能为空");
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
      expires_at: expiresAt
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

  if (generatedToken && snippets) {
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
          disabled={mutation.isPending || (!routeUserId && !selectedUserId)}
        >
          {mutation.isPending ? "生成中…" : "生成 Token"}
        </button>
      </div>
    </div>
  );
}
