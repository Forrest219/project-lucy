import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Check, Copy, RefreshCw, ArrowDown, ArrowUpRight, ShieldCheck, Terminal, BookOpen } from "lucide-react";
import { BrandMark } from "../components/BrandMark";
import { apiGet } from "../lib/apiClient";
import { copyTextToClipboard } from "../lib/clipboard";
import { DEFAULT_BRAND_SLUG } from "../../shared/brand-slug";
import {
  MCP_TOKEN_PLACEHOLDER,
  buildCodexMcpToml,
  buildMcpConfig,
  clientServerName
} from "../lib/mcpEndpoint";
import { useBrandingDocumentHead } from "../lib/useBranding";
import "./start/start.css";

export type PublicStartData = {
  brand: {
    productName: string;
    productTitle: string;
    tagline: string;
    brandSlug: string;
    logoUrl: string | null;
  };
  mcp: {
    url: string | null;
    status: "configured" | "fallback" | "invalid";
    configured: boolean;
    protocol: string;
    auth: string;
    tokenPlaceholder: string;
  };
};

type ClientTabId = "claude-code" | "codex" | "hermes" | "generic";

const CLIENT_TABS: Array<{ id: ClientTabId; label: string; hint: string }> = [
  { id: "claude-code", label: "Claude Code", hint: "写入项目 .mcp.json 或全局 MCP 配置" },
  { id: "codex", label: "Codex", hint: "写入 ~/.codex/config.toml" },
  { id: "hermes", label: "Hermes", hint: "粘贴到 HTTP MCP 服务配置" },
  { id: "generic", label: "通用 MCP", hint: "适用于 Cursor 及其他支持 Streamable HTTP 的客户端" }
];

const CAPABILITY_CARDS = [
  {
    tool: "data_catalog_list",
    group: "找表与发现",
    title: "列出已授权数据目录",
    desc: "查看当前身份获准访问的数据源、Schema 与表清单。目录列表只反映可见范围，不等同于业务查询结果。"
  },
  {
    tool: "data_schema_get",
    group: "口径与结构",
    title: "读取表结构与业务口径",
    desc: "返回字段定义、指标说明、枚举含义与关联关系，帮助 Agent 在取数前先理解业务定义。"
  },
  {
    tool: "data_query_run",
    group: "受控问数",
    title: "执行受治理的聚合查询",
    desc: "按语义模型与行策略执行聚合分析与过滤，不支持提交任意完整 SQL，防止越权扫描与口径漂移。"
  },
  {
    tool: "data_detail_fetch",
    group: "受控明细",
    title: "拉取受限明细行",
    desc: "在授权范围与行数上限内读取明细样本，供排查异常记录或导出小批量对账核验。"
  },
  {
    tool: "data_query_explain",
    group: "透明溯源",
    title: "解释查询口径与过滤条件",
    desc: "回显本次查询采用的指标定义、生效过滤与安全裁剪信息，让结论可复核、可追踪。"
  },
  {
    tool: "Wiki / Skill 只读",
    group: "补充上下文",
    title: "读取业务知识与问数技能",
    desc: "按角色可见性获取平台 Wiki 说明与只读 Skill 指导，减少 Agent 在业务术语上的猜想。"
  }
] as const;

const DEEP_READ_LINKS = [
  {
    title: "MCP 技术常见问题",
    desc: "排查 401 鉴权、工具不可见与连接超时等高频问题。",
    href: "/help?section=mcp-technical-faq",
    external: false
  },
  {
    title: "MCP 工具与协议参考",
    desc: "查看规范工具的参数说明、返回结构与安全边界。",
    href: "/help?section=available-tools",
    external: false
  },
  {
    title: "Python / Java 接入示例",
    desc: "使用标准 HTTP JSON-RPC 客户端完成程序化集成。",
    href: "/help/mcp-integration?section=mcp-python-java-integration",
    external: false
  },
  {
    title: "机器可读索引 llms.txt",
    desc: "供 Agent 直接读取本实例帮助文档导航索引。",
    href: "/api/help/llms.txt",
    external: true
  }
] as const;

const DEFAULT_BRAND = {
  productName: "Lucy",
  productTitle: "Lucy WebUI",
  tagline: "可信 Agent 数据层",
  brandSlug: DEFAULT_BRAND_SLUG,
  logoUrl: null as string | null
};

export function StartPage() {
  const { data: liveBranding } = useBrandingDocumentHead("接入首页");
  const startQuery = useQuery({
    queryKey: ["public", "start"],
    queryFn: () => apiGet<PublicStartData>("/api/public/start"),
    staleTime: 30_000,
    retry: false
  });

  const [activeTab, setActiveTab] = useState<ClientTabId>("claude-code");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [copyError, setCopyError] = useState<string | null>(null);
  const [brokenLogo, setBrokenLogo] = useState<string | null>(null);

  // Merge public start branding first, then /api/branding cache, then neutral default.
  const brand = useMemo(() => {
    const fromStart = startQuery.data?.brand;
    const fromHook = liveBranding;
    const productName = (fromStart?.productName || fromHook?.productName || DEFAULT_BRAND.productName).trim();
    const productTitle = (fromStart?.productTitle || fromHook?.productTitle || DEFAULT_BRAND.productTitle).trim();
    const tagline = (fromStart?.tagline || fromHook?.tagline || DEFAULT_BRAND.tagline).trim();
    const brandSlug = (fromStart?.brandSlug || fromHook?.brandSlug || DEFAULT_BRAND.brandSlug).trim();
    const logoUrl = fromStart?.logoUrl ?? fromHook?.logoUrl ?? null;
    return { productName, productTitle, tagline, brandSlug, logoUrl };
  }, [startQuery.data?.brand, liveBranding]);

  const serverName = useMemo(() => clientServerName(brand.brandSlug), [brand.brandSlug]);
  const mcp = startQuery.data?.mcp ?? null;
  const mcpStatus = startQuery.isPending
    ? "loading"
    : startQuery.isError || !mcp
      ? "error"
      : mcp.status;

  const canCopyConfig = (mcpStatus === "configured" || mcpStatus === "fallback") && Boolean(mcp?.url);
  const displayUrl = canCopyConfig && mcp?.url ? mcp.url : null;
  const tokenPlaceholder = mcp?.tokenPlaceholder || MCP_TOKEN_PLACEHOLDER;

  const activeSnippet = useMemo(() => {
    const targetUrl = displayUrl ?? "https://<your-instance>/mcp";
    if (activeTab === "codex") {
      return buildCodexMcpToml(targetUrl, tokenPlaceholder, serverName);
    }
    return buildMcpConfig(targetUrl, tokenPlaceholder, serverName);
  }, [activeTab, displayUrl, tokenPlaceholder, serverName]);

  const activeTabMeta = CLIENT_TABS.find((t) => t.id === activeTab) ?? CLIENT_TABS[0]!;

  async function handleCopy() {
    if (!canCopyConfig || !displayUrl) return;
    setCopyError(null);
    try {
      const result = await copyTextToClipboard(activeSnippet);
      if (!result.ok) {
        setCopyState("error");
        setCopyError("复制失败，请手动选中配置片段复制。");
        return;
      }
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 2200);
    } catch (err) {
      setCopyState("error");
      setCopyError(err instanceof Error && err.message ? err.message : "复制失败，请手动选中配置片段复制。");
    }
  }

  function renderBrandMark() {
    if (brand.logoUrl && brand.logoUrl !== brokenLogo) {
      return (
        <img
          src={brand.logoUrl}
          alt=""
          className="pl-brand-mark pl-brand-mark--image"
          data-testid="start-brand-logo"
          draggable={false}
          onError={() => setBrokenLogo(brand.logoUrl)}
        />
      );
    }
    return <BrandMark productTitle={brand.productTitle} logoUrl={null} />;
  }

  const statusLabel =
    mcpStatus === "configured"
      ? "已配置"
      : mcpStatus === "fallback"
        ? "本地开发回退"
        : mcpStatus === "invalid"
          ? "地址不可用"
          : mcpStatus === "loading"
            ? "读取中…"
            : "暂时不可用";

  return (
    <div className="ls-page" data-testid="start-page">
      {/* Topbar */}
      <header className="ls-topbar">
        <div className="ls-container ls-topbar-inner">
          <Link to="/start" className="ls-brand">
            {renderBrandMark()}
            <span className="ls-brand-name notranslate" translate="no" data-testid="start-brand-title">
              {brand.productTitle}
            </span>
            <span className="ls-brand-tag notranslate" translate="no">MCP</span>
          </Link>
          <nav className="ls-nav" aria-label="页面导航">
            <a href="#prepare">准备与核验</a>
            <a href="#capabilities">能力概览</a>
            <a href="#boundaries">边界</a>
            <a href="#scenarios">场景</a>
            <a href="#security">安全</a>
            <a href="#connect">接入配置</a>
            <a href="#docs">深入阅读</a>
          </nav>
          <div className="ls-nav-actions">
            <Link to="/help" className="ls-btn ls-btn--ghost ls-btn--sm">系统手册</Link>
            <Link to="/login" className="ls-btn ls-btn--secondary ls-btn--sm">管理台登录</Link>
          </div>
        </div>
      </header>

      <main>
        {/* 1. 首屏（Hero） */}
        <section id="hero" className="ls-hero">
          <div className="ls-container ls-hero-grid">
            <div>
              <span className="ls-eyebrow">
                <span className="ls-eyebrow-dot" aria-hidden="true" />
                <span className="notranslate" translate="no" data-testid="start-brand-name">
                  {brand.productName}
                </span>
                <span className="notranslate" translate="no">MCP</span>
                <span>·</span>
                <span><span className="notranslate" translate="no">Agent</span> 自接入入口</span>
              </span>
              <h1 className="ls-hero-title">
                让 AI <span className="notranslate" translate="no">Agent</span> 安全连接{" "}
                <span className="ls-hero-accent notranslate" translate="no">{brand.productName}</span>{" "}
                数据与语义
              </h1>
              <p className="ls-hero-lead" data-testid="start-brand-tagline">
                <span className="notranslate" translate="no">{brand.tagline}</span>。
                无需翻找复杂文档，只需一段标准{" "}
                <span className="notranslate" translate="no">HTTP JSON-RPC</span>{" "}
                配置，即可让你的 <span className="notranslate" translate="no">Agent</span> 按权限完成找表、读口径、取聚合结果与明细核验。
              </p>
              <div className="ls-hero-cta">
                <a href="#connect" className="ls-btn ls-btn--secondary ls-btn--lg">
                  <ArrowDown className="size-4" aria-hidden="true" />
                  <span>开始配置</span>
                </a>
                <a href="#capabilities" className="ls-btn ls-btn--ghost ls-btn--lg">
                  <span>浏览能力</span>
                </a>
              </div>
              <div className="ls-hero-metrics">
                <div>
                  <div className="ls-metric-value notranslate" translate="no">HTTP JSON-RPC</div>
                  <div className="ls-metric-label">标准 <span className="notranslate" translate="no">MCP</span> 传输协议</div>
                </div>
                <div>
                  <div className="ls-metric-value notranslate" translate="no">Bearer Token</div>
                  <div className="ls-metric-label">按身份最小权限授权</div>
                </div>
                <div>
                  <div className="ls-metric-value">受控只读问数</div>
                  <div className="ls-metric-label">禁止任意完整 SQL</div>
                </div>
              </div>
            </div>

            {/* High-fidelity dark terminal preview card */}
            <div className="ls-terminal" aria-label="客户端配置预览">
              <div className="ls-term-bar">
                <div className="ls-term-dots" aria-hidden="true">
                  <span className="ls-term-dot ls-term-dot--red" />
                  <span className="ls-term-dot ls-term-dot--yellow" />
                  <span className="ls-term-dot ls-term-dot--green" />
                </div>
                <span className="ls-term-title notranslate" translate="no">
                  {serverName} · {activeTab === "codex" ? "config.toml" : "mcp.json"}
                </span>
                <span className="ls-term-title notranslate" translate="no">Bearer</span>
              </div>
              <div className="ls-term-tabs" role="tablist" aria-label="预览客户端切换">
                {CLIENT_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className="ls-term-tab notranslate"
                    translate="no"
                    onClick={() => {
                      setActiveTab(tab.id);
                      setCopyState("idle");
                      setCopyError(null);
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <pre className="ls-term-body notranslate" translate="no">
                <code>{activeSnippet}</code>
              </pre>
              <div className="ls-term-footer">
                <span>标准工作流</span>
                <span className="ls-term-flow notranslate" translate="no">
                  data_catalog_list → data_schema_get → data_query_run
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* 2. 准备与核验 */}
        <section id="prepare" className="ls-section">
          <div className="ls-container">
            <div className="ls-section-head">
              <span className="ls-kicker">快速开始</span>
              <h2 className="ls-section-title">准备与核验</h2>
              <p className="ls-section-sub">
                三步完成接入自检。本页面不代持 <span className="notranslate" translate="no">Token</span>，也不代发真实 <span className="notranslate" translate="no">MCP</span> 请求。
              </p>
            </div>
            <div className="ls-grid-3">
              <article className="ls-card">
                <div className="ls-step-num">1</div>
                <h3 className="ls-card-title">准备凭据与客户端</h3>
                <p className="ls-card-desc">
                  向管理员申请绑定相应角色的个人或 <span className="notranslate" translate="no">Agent</span> <span className="notranslate" translate="no">Token</span>，并确认你的客户端支持{" "}
                  <span className="notranslate" translate="no">HTTP JSON-RPC</span>（如 Claude Code、Codex、Hermes 或 Cursor）。
                </p>
              </article>
              <article className="ls-card">
                <div className="ls-step-num">2</div>
                <h3 className="ls-card-title">填入本实例地址与配置</h3>
                <p className="ls-card-desc">
                  在下方「<span className="notranslate" translate="no">Agent</span> 接入」区域复制只含占位符{" "}
                  <code className="notranslate" translate="no">{tokenPlaceholder}</code>{" "}
                  的配置片段，本地替换为你自己的真实 <span className="notranslate" translate="no">Token</span>。
                </p>
              </article>
              <article className="ls-card">
                <div className="ls-step-num">3</div>
                <h3 className="ls-card-title">由客户端完成握手自检</h3>
                <p className="ls-card-desc">
                  重启或刷新客户端的 <span className="notranslate" translate="no">MCP</span> 连接，调用{" "}
                  <code className="notranslate" translate="no">data_catalog_list</code>{" "}
                  确认能看到获准访问的数据目录，即表示接入通畅。
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* 3. 能力概览 */}
        <section id="capabilities" className="ls-section ls-section--surface">
          <div className="ls-container">
            <div className="ls-section-head">
              <span className="ls-kicker">核心能力</span>
              <h2 className="ls-section-title">能力概览</h2>
              <p className="ls-section-sub">
                围绕可信问数设计的现行规范工具集。实际可调用工具集合以当次身份授权与{" "}
                <code className="notranslate" translate="no">tools/list</code> 返回为准。
              </p>
            </div>
            <div className="ls-grid-3">
              {CAPABILITY_CARDS.map((item) => (
                <article className="ls-card" key={item.tool}>
                  <div>
                    <span className="ls-tool-badge notranslate" translate="no">{item.tool}</span>
                    <span className="ls-tool-meta">{item.group}</span>
                  </div>
                  <h3 className="ls-card-title">{item.title}</h3>
                  <p className="ls-card-desc">{item.desc}</p>
                </article>
              ))}
            </div>
            <div className="ls-callout">
              <strong>使用提示：</strong>目录列表（<code className="notranslate" translate="no">data_catalog_list</code>）不是查询结果；
              问数工具遵循语义模型与权限策略，<strong>查询不能提交任意完整 SQL</strong>。
              旧客户端可继续使用兼容别名；如需旧名称清单，可在会话头声明{" "}
              <code className="notranslate" translate="no">X-MCP-Tool-Profile: legacy</code>，默认会话使用规范名。
            </div>
          </div>
        </section>

        {/* 4. 边界 */}
        <section id="boundaries" className="ls-section">
          <div className="ls-container">
            <div className="ls-section-head">
              <span className="ls-kicker">权限与约束</span>
              <h2 className="ls-section-title">边界说明</h2>
              <p className="ls-section-sub">
                接入首页本身免登录可读，但所有数据与语义调用均受严格的服务端边界约束。
              </p>
            </div>
            <div className="ls-grid-3">
              <article className="ls-card">
                <h3 className="ls-card-title">无匿名 <span className="notranslate" translate="no">MCP</span> 访问</h3>
                <p className="ls-card-desc">
                  本实例不开放匿名 <span className="notranslate" translate="no">MCP</span> 问数接口。每次请求都必须携带有效且未吊销的{" "}
                  <span className="notranslate" translate="no">Bearer Token</span>。
                </p>
              </article>
              <article className="ls-card">
                <h3 className="ls-card-title">鉴权失败统一返回 401</h3>
                <p className="ls-card-desc">
                  未携带 <span className="notranslate" translate="no">Token</span>、<span className="notranslate" translate="no">Token</span>{" "}
                  已过期或无效时，服务端直接拒绝并返回 <code className="notranslate" translate="no">401</code>，不返回任何目录或业务元数据。
                </p>
              </article>
              <article className="ls-card">
                <h3 className="ls-card-title">授权决定可见表与工具</h3>
                <p className="ls-card-desc">
                  你的角色与行级策略决定能看到哪些工具、表、字段和明细行。未授权对象不会出现在结果中，也不会绕过策略执行。
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* 5. 场景 */}
        <section id="scenarios" className="ls-section ls-section--surface">
          <div className="ls-container">
            <div className="ls-section-head">
              <span className="ls-kicker">典型用法</span>
              <h2 className="ls-section-title">适用场景</h2>
              <p className="ls-section-sub">
                把 <span className="notranslate" translate="no">{brand.productName}</span>{" "}
                的数据能力自然嵌入日常对话、分析脚本与企业内部 <span className="notranslate" translate="no">Agent</span> 流程。
              </p>
            </div>
            <div className="ls-grid-3">
              <article className="ls-card">
                <h3 className="ls-card-title">业务问数</h3>
                <p className="ls-card-desc">
                  在对话客户端中直接用自然语言提问指标趋势、渠道对比与同比变化，由 <span className="notranslate" translate="no">Agent</span> 自动调用受控查询并给出可溯源口径。
                </p>
                <pre className="ls-mini-code notranslate" translate="no">
                  <code>{`1. data_query_run\n2. data_query_explain`}</code>
                </pre>
              </article>
              <article className="ls-card">
                <h3 className="ls-card-title">先理解再取数</h3>
                <p className="ls-card-desc">
                  面对陌生主题域时，先浏览授权目录与字段定义，确认口径与枚举含义后再拉取聚合结果或小批量明细样本。
                </p>
                <pre className="ls-mini-code notranslate" translate="no">
                  <code>{`1. data_catalog_list\n2. data_schema_get\n3. data_detail_fetch`}</code>
                </pre>
              </article>
              <article className="ls-card">
                <h3 className="ls-card-title">程序化接入</h3>
                <p className="ls-card-desc">
                  在 Python、Java 或定时巡检脚本中以标准{" "}
                  <span className="notranslate" translate="no">HTTP JSON-RPC</span>{" "}
                  方式调用，把数据核验无缝纳入自动化工作流。
                </p>
                <pre className="ls-mini-code notranslate" translate="no">
                  <code>{`POST <MCP_URL>\nAuthorization: Bearer <TOKEN>`}</code>
                </pre>
              </article>
            </div>
          </div>
        </section>

        {/* 6. 安全 */}
        <section id="security" className="ls-section">
          <div className="ls-container">
            <div className="ls-security-box">
              <div className="flex items-center gap-2 text-terminal-fg text-xs font-bold tracking-wider uppercase">
                <ShieldCheck className="size-4" aria-hidden="true" />
                <span>安全与凭据规范</span>
              </div>
              <h2 className="ls-section-title" style={{ marginTop: 10 }}>
                安全承诺与密钥保管
              </h2>
              <p className="ls-section-sub" style={{ maxWidth: 720 }}>
                <span className="notranslate" translate="no">{brand.productName}</span>{" "}
                把凭据安全作为公开接入体验的前提：本页永不返回、不保存、也不回显任何真实{" "}
                <span className="notranslate" translate="no">Token</span>。
              </p>
              <div className="ls-security-grid">
                <div className="ls-security-item">
                  <h3><span className="notranslate" translate="no">Token</span> 是秘密</h3>
                  <p>
                    请勿将真实 <span className="notranslate" translate="no">Token</span> 粘贴到群聊、截图、工单或提交至代码仓库；若疑似泄露，立即联系管理员吊销轮换。
                  </p>
                </div>
                <div className="ls-security-item">
                  <h3>片段仅使用占位符</h3>
                  <p>
                    本页所有可复制配置固定使用{" "}
                    <code className="notranslate" translate="no">{tokenPlaceholder}</code>{" "}
                    占位符，避免在浏览器或共享屏幕中意外暴露密钥。
                  </p>
                </div>
                <div className="ls-security-item">
                  <h3>生产使用客户端密钥存储</h3>
                  <p>
                    在团队或生产环境中，请将秘密保存在环境变量、系统钥匙串或客户端受控密钥存储中，而非明文写在共享配置文件里。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 7. Agent 接入 */}
        <section id="connect" className="ls-section ls-section--surface">
          <div className="ls-container">
            <div className="ls-section-head">
              <span className="ls-kicker">即时配置</span>
              <h2 className="ls-section-title"><span className="notranslate" translate="no">Agent</span> 接入</h2>
              <p className="ls-section-sub">
                本实例 <span className="notranslate" translate="no">MCP Endpoint</span> 地址与服务名实时源自服务端配置与「品牌外观」设置。
              </p>
            </div>

            <div className="ls-connect-grid">
              {/* Left: Instance Status & Facts */}
              <div className="ls-panel">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="ls-card-title">本实例接入信息</h3>
                  <span
                    className={`ls-status-pill ls-status-pill--${mcpStatus}`}
                    data-testid="start-mcp-status"
                  >
                    {statusLabel}
                  </span>
                </div>

                <dl className="ls-meta-list">
                  <div className="ls-meta-row">
                    <dt className="ls-meta-key">
                      <span className="notranslate" translate="no">MCP Endpoint</span> 地址
                    </dt>
                    <dd className="ls-meta-val notranslate" translate="no" data-testid="start-mcp-url">
                      {mcpStatus === "loading"
                        ? "正在读取本实例地址…"
                        : displayUrl ?? "不可用"}
                    </dd>
                  </div>
                  <div className="ls-meta-row">
                    <dt className="ls-meta-key">客户端服务名（随品牌标识）</dt>
                    <dd className="ls-meta-val notranslate" translate="no" data-testid="start-server-name">
                      {serverName}
                    </dd>
                  </div>
                  <div className="ls-meta-row">
                    <dt className="ls-meta-key">协议与鉴权</dt>
                    <dd className="ls-meta-val notranslate" translate="no">
                      {mcp?.protocol || "HTTP JSON-RPC"} · {mcp?.auth || "Bearer"}
                    </dd>
                  </div>
                  <div className="ls-meta-row">
                    <dt className="ls-meta-key">凭据占位符</dt>
                    <dd className="ls-meta-val notranslate" translate="no">
                      {tokenPlaceholder}
                    </dd>
                  </div>
                </dl>

                {mcpStatus === "fallback" && (
                  <div className="ls-banner ls-banner--warn" role="status" data-testid="start-fallback-warning">
                    当前地址为本地开发回退地址（未配置{" "}
                    <code className="notranslate" translate="no">LUCY_PUBLIC_MCP_URL</code>），不能当作对外生产接入已完成。
                  </div>
                )}

                {mcpStatus === "invalid" && (
                  <div className="ls-banner ls-banner--err" role="alert" data-testid="start-invalid-warning">
                    服务端未配置合法的 <span className="notranslate" translate="no">MCP Endpoint</span>（地址为空或协议非法）。请联系管理员修复后重试，本页不编造或推断地址。
                  </div>
                )}

                {mcpStatus === "error" && (
                  <div className="ls-banner ls-banner--err" role="alert" data-testid="start-api-error">
                    暂时无法读取本实例接入信息。你可以继续阅读页面上的说明与手册，或稍后重试。
                  </div>
                )}

                {(mcpStatus === "invalid" || mcpStatus === "error") && (
                  <div style={{ marginTop: 14 }}>
                    <button
                      type="button"
                      className="ls-btn ls-btn--secondary ls-btn--sm"
                      data-testid="start-retry-btn"
                      onClick={() => void startQuery.refetch()}
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      <span>重试</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Right: Client Snippet & Copy */}
              <div className="ls-panel">
                <div className="flex items-center justify-between gap-3" style={{ marginBottom: 12 }}>
                  <div className="flex items-center gap-2">
                    <Terminal className="size-4 text-fg-muted" aria-hidden="true" />
                    <h3 className="ls-card-title">客户端配置片段</h3>
                  </div>
                  <span className="text-xs text-fg-muted">{activeTabMeta.hint}</span>
                </div>

                {canCopyConfig ? (
                  <div className="ls-terminal" style={{ boxShadow: "none" }}>
                    <div className="ls-term-tabs" role="tablist" aria-label="接入配置客户端">
                      {CLIENT_TABS.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={activeTab === tab.id}
                          className="ls-term-tab notranslate"
                          translate="no"
                          data-testid={`start-tab-${tab.id}`}
                          onClick={() => {
                            setActiveTab(tab.id);
                            setCopyState("idle");
                            setCopyError(null);
                          }}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    <pre className="ls-term-body notranslate" translate="no" data-testid="start-snippet">
                      <code>{activeSnippet}</code>
                    </pre>
                  </div>
                ) : (
                  <div className="ls-callout" style={{ marginTop: 0 }} data-testid="start-snippet-hidden">
                    {mcpStatus === "loading"
                      ? "正在加载本实例地址，加载完成后将生成可复制的配置片段。"
                      : "当前无可用的合法 MCP 地址，已隐藏可复制配置片段。请修复配置后点击左侧「重试」。"}
                  </div>
                )}

                <div className="ls-connect-actions">
                  <span className="text-xs text-fg-muted">
                    仅包含占位符 <code className="notranslate" translate="no">{tokenPlaceholder}</code>，不含真实 <span className="notranslate" translate="no">Token</span>。
                  </span>
                  <button
                    type="button"
                    className="ls-btn ls-btn--primary"
                    data-testid="start-copy-btn"
                    disabled={!canCopyConfig}
                    onClick={() => void handleCopy()}
                  >
                    {copyState === "copied" ? (
                      <>
                        <Check className="size-4" aria-hidden="true" />
                        <span>已复制配置</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-4" aria-hidden="true" />
                        <span>复制客户端配置</span>
                      </>
                    )}
                  </button>
                </div>
                {copyError && (
                  <div className="ls-banner ls-banner--err" role="alert" data-testid="start-copy-error">
                    {copyError}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* 8. 深入阅读 */}
        <section id="docs" className="ls-section">
          <div className="ls-container">
            <div className="ls-section-head">
              <span className="ls-kicker">参考资料</span>
              <h2 className="ls-section-title">深入阅读</h2>
              <p className="ls-section-sub">
                以下入口均支持免登录访问，方便排查接入细节或交由 <span className="notranslate" translate="no">Agent</span> 直接索引。
              </p>
            </div>
            <div className="ls-grid-2">
              {DEEP_READ_LINKS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="ls-doc-card"
                  {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="ls-card-title flex items-center gap-2">
                      <BookOpen className="size-4 text-accent" aria-hidden="true" />
                      <span>{item.title}</span>
                    </span>
                    <ArrowUpRight className="size-4 text-fg-subtle" aria-hidden="true" />
                  </div>
                  <p className="ls-card-desc" style={{ marginTop: 2 }}>{item.desc}</p>
                  <span className="ls-doc-path notranslate" translate="no">{item.href}</span>
                </a>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="ls-footer">
        <div className="ls-container ls-footer-inner">
          <div className="flex items-center gap-2.5">
            {renderBrandMark()}
            <div>
              <strong className="notranslate" translate="no" style={{ color: "var(--ls-ink)" }}>
                {brand.productTitle}
              </strong>
              <span className="mx-2 text-fg-subtle">·</span>
              <span className="notranslate" translate="no">{brand.tagline}</span>
            </div>
          </div>
          <div className="ls-footer-links">
            <Link to="/help">系统手册</Link>
            <Link to="/login">管理台登录</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
