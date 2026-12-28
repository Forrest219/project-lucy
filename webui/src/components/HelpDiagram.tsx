/**
 * Declarative, zero-dependency SVG/React diagrams for Help Center (/help).
 *
 * Renders whitelisted `diagram:<id>` fenced blocks from SYSTEM_HANDBOOK.md
 * in a clean Kaelio-inspired architectural visual grammar while keeping the
 * underlying Markdown plain-text and machine-readable for /api/help/pages/*.md
 * and llms.txt.
 */
import type { ReactNode } from "react";

export type HelpDiagramId =
  | "lucy-architecture"
  | "mcp-query-flow"
  | "access-setup-order";

const SUPPORTED_DIAGRAMS = new Set<HelpDiagramId>([
  "lucy-architecture",
  "mcp-query-flow",
  "access-setup-order"
]);

export function isSupportedHelpDiagram(id: string): id is HelpDiagramId {
  return SUPPORTED_DIAGRAMS.has(id as HelpDiagramId);
}

type DiagramMeta = {
  kicker: string;
  title: string;
  caption: string;
  render: () => ReactNode;
};

function LucyArchitectureSvg() {
  return (
    <svg
      viewBox="0 0 880 432"
      className="pl-help-diagram-svg notranslate"
      translate="no"
      role="img"
      aria-label="Project Lucy 系统架构拓扑图"
    >
      <defs>
        <marker
          id="pl-arrow-neutral"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="var(--token-color-border-strong)" />
        </marker>
        <marker
          id="pl-arrow-accent"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="var(--token-color-accent)" />
        </marker>
      </defs>

      {/* Lane 1: WebUI Management Path */}
      <rect
        x="16"
        y="16"
        width="410"
        height="278"
        rx="12"
        className="pl-diagram-lane"
      />
      <text x="32" y="40" className="pl-diagram-lane-label">WebUI 管理链路</text>

      {/* Browser -> React WebUI */}
      <rect x="32" y="54" width="166" height="54" rx="8" className="pl-diagram-node" />
      <text x="46" y="76" className="pl-diagram-node-title">浏览器 / WebUI 用户</text>
      <text x="46" y="94" className="pl-diagram-node-sub">http://127.0.0.1:5173</text>

      <line
        x1="198"
        y1="81"
        x2="236"
        y2="81"
        className="pl-diagram-edge"
        markerEnd="url(#pl-arrow-neutral)"
      />
      <text x="217" y="72" textAnchor="middle" className="pl-diagram-edge-label">Vite</text>

      <rect x="240" y="54" width="170" height="54" rx="8" className="pl-diagram-node" />
      <text x="254" y="76" className="pl-diagram-node-title">React WebUI</text>
      <text x="254" y="94" className="pl-diagram-node-sub">/api 代理到 :5174</text>

      {/* React WebUI -> Fastify API */}
      <line
        x1="325"
        y1="108"
        x2="325"
        y2="144"
        className="pl-diagram-edge"
        markerEnd="url(#pl-arrow-neutral)"
      />
      <text x="336" y="131" className="pl-diagram-edge-label">REST /api</text>

      {/* Fastify WebUI API :5174 */}
      <rect x="32" y="148" width="378" height="130" rx="10" className="pl-diagram-node pl-diagram-node--primary" />
      <text x="48" y="173" className="pl-diagram-node-title">Fastify WebUI API</text>
      <rect x="344" y="158" width="52" height="20" rx="10" className="pl-diagram-pill" />
      <text x="370" y="172" textAnchor="middle" className="pl-diagram-pill-text">:5174</text>
      <text x="48" y="198" className="pl-diagram-node-bullet notranslate" translate="no">• 读写 ktx.yaml、semantic-layer/、wiki/、evals/、.ktx-ui/</text>
      <text x="48" y="220" className="pl-diagram-node-bullet">• 调用 ktx CLI 执行 connection test / sl validate</text>
      <text x="48" y="242" className="pl-diagram-node-bullet notranslate" translate="no">• 同进程启动 Lucy MCP Proxy (:7879)</text>

      {/* Cross-lane dashed link: same process spawns Proxy */}
      <line
        x1="410"
        y1="238"
        x2="466"
        y2="238"
        className="pl-diagram-edge pl-diagram-edge--dashed"
        markerEnd="url(#pl-arrow-neutral)"
      />
      <text x="438" y="229" textAnchor="middle" className="pl-diagram-edge-label">同进程</text>

      {/* Lane 2: Agent MCP Path */}
      <rect
        x="454"
        y="16"
        width="410"
        height="278"
        rx="12"
        className="pl-diagram-lane pl-diagram-lane--accent"
      />
      <text x="470" y="40" className="pl-diagram-lane-label notranslate" translate="no">Agent 问数链路</text>

      {/* Agent Client */}
      <rect x="470" y="54" width="378" height="54" rx="8" className="pl-diagram-node" />
      <text x="486" y="76" className="pl-diagram-node-title notranslate" translate="no">Agent 客户端</text>
      <text x="486" y="94" className="pl-diagram-node-sub">POST &lt;LUCY_PUBLIC_MCP_URL&gt; · Authorization: Bearer &lt;agent-token&gt;</text>

      <line
        x1="659"
        y1="108"
        x2="659"
        y2="144"
        className="pl-diagram-edge pl-diagram-edge--accent"
        markerEnd="url(#pl-arrow-accent)"
      />
      <text x="670" y="131" className="pl-diagram-edge-label notranslate" translate="no">Streamable HTTP MCP</text>

      {/* Lucy MCP Auth Proxy :7879 */}
      <rect x="470" y="148" width="378" height="130" rx="10" className="pl-diagram-node pl-diagram-node--accent" />
      <text x="486" y="173" className="pl-diagram-node-title notranslate" translate="no">Lucy MCP Auth Proxy</text>
      <rect x="782" y="158" width="52" height="20" rx="10" className="pl-diagram-pill pl-diagram-pill--accent" />
      <text x="808" y="172" textAnchor="middle" className="pl-diagram-pill-text pl-diagram-pill-text--accent">:7879</text>
      <text x="486" y="198" className="pl-diagram-node-bullet notranslate" translate="no">• 读取 webui/config/access.yaml 做身份与 ACL 裁决</text>
      <text x="486" y="220" className="pl-diagram-node-bullet">• 写入 .ktx-ui/audit.sqlite 访问审计</text>
      <text x="486" y="242" className="pl-diagram-node-bullet">• 注入 data-qa-instructions.md 运行时指令并转发至 :7878</text>

      {/* Connectors down to KTX CLI / MCP daemon */}
      <line
        x1="221"
        y1="278"
        x2="221"
        y2="320"
        className="pl-diagram-edge"
        markerEnd="url(#pl-arrow-neutral)"
      />
      <text x="232" y="305" className="pl-diagram-edge-label">CLI 校验与配置读写</text>

      <line
        x1="659"
        y1="278"
        x2="659"
        y2="320"
        className="pl-diagram-edge pl-diagram-edge--accent"
        markerEnd="url(#pl-arrow-accent)"
      />
      <text x="670" y="305" className="pl-diagram-edge-label notranslate" translate="no">转发允许的 MCP 请求</text>

      {/* Bottom Foundation: KTX CLI / MCP daemon :7878 */}
      <rect x="16" y="324" width="848" height="92" rx="12" className="pl-diagram-node pl-diagram-node--foundation" />
      <text x="34" y="350" className="pl-diagram-node-title notranslate" translate="no">KTX CLI / MCP daemon</text>
      <rect x="794" y="334" width="54" height="20" rx="10" className="pl-diagram-pill" />
      <text x="821" y="348" textAnchor="middle" className="pl-diagram-pill-text">:7878</text>

      {/* 4 Workspace Artifact Chips */}
      <rect x="34" y="366" width="132" height="34" rx="6" className="pl-diagram-chip" />
      <text x="100" y="387" textAnchor="middle" className="pl-diagram-chip-text notranslate" translate="no">ktx.yaml</text>

      <rect x="178" y="366" width="268" height="34" rx="6" className="pl-diagram-chip" />
      <text x="312" y="387" textAnchor="middle" className="pl-diagram-chip-text notranslate" translate="no">semantic-layer/&lt;conn&gt;/_schema/*.yaml</text>

      <rect x="458" y="366" width="248" height="34" rx="6" className="pl-diagram-chip" />
      <text x="582" y="387" textAnchor="middle" className="pl-diagram-chip-text notranslate" translate="no">semantic-layer/&lt;conn&gt;/&lt;source&gt;.yaml</text>

      <rect x="718" y="366" width="130" height="34" rx="6" className="pl-diagram-chip" />
      <text x="783" y="387" textAnchor="middle" className="pl-diagram-chip-text">wiki/**/*.md</text>
    </svg>
  );
}

function McpQueryFlowSvg() {
  return (
    <svg
      viewBox="0 0 880 392"
      className="pl-help-diagram-svg notranslate"
      translate="no"
      role="img"
      aria-label="一轮 MCP 问询逻辑职责流转图"
    >
      <defs>
        <marker
          id="pl-flow-arrow"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="var(--token-color-border-strong)" />
        </marker>
        <marker
          id="pl-flow-arrow-accent"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="var(--token-color-accent)" />
        </marker>
      </defs>

      {/* Row 1: User -> Agent/Host */}
      <rect x="24" y="20" width="160" height="58" rx="10" className="pl-diagram-node" />
      <text x="104" y="45" textAnchor="middle" className="pl-diagram-node-title">用户</text>
      <text x="104" y="64" textAnchor="middle" className="pl-diagram-node-sub">提出业务问题</text>

      <line
        x1="184"
        y1="49"
        x2="262"
        y2="49"
        className="pl-diagram-edge pl-diagram-edge--accent"
        markerEnd="url(#pl-flow-arrow-accent)"
      />
      <text x="223" y="40" textAnchor="middle" className="pl-diagram-edge-label">自然语言</text>

      <rect x="266" y="20" width="348" height="58" rx="10" className="pl-diagram-node pl-diagram-node--primary" />
      <text x="440" y="45" textAnchor="middle" className="pl-diagram-node-title notranslate" translate="no">Agent／宿主应用</text>
      <text x="440" y="64" textAnchor="middle" className="pl-diagram-node-sub">拆解问题 · 选择工具 · 构造结构化语义参数</text>

      {/* Arrow down to Lucy MCP Proxy */}
      <line
        x1="440"
        y1="78"
        x2="440"
        y2="118"
        className="pl-diagram-edge pl-diagram-edge--accent"
        markerEnd="url(#pl-flow-arrow-accent)"
      />
      <text x="454" y="103" className="pl-diagram-edge-label notranslate" translate="no">MCP：发现工具、读取上下文、提交结构化语义查询</text>

      {/* Row 2: Lucy MCP Proxy */}
      <rect x="190" y="122" width="500" height="58" rx="10" className="pl-diagram-node pl-diagram-node--accent" />
      <text x="440" y="147" textAnchor="middle" className="pl-diagram-node-title notranslate" translate="no">Lucy MCP Proxy</text>
      <text x="440" y="166" textAnchor="middle" className="pl-diagram-node-sub">身份认证 · ACL / 行策略裁决 · 参数改写 · 分流与审计</text>

      {/* Branching arrows */}
      <path
        d="M 330 180 L 330 198 L 235 198 L 235 218"
        fill="none"
        className="pl-diagram-edge"
        markerEnd="url(#pl-flow-arrow)"
      />
      <rect x="192" y="188" width="76" height="20" rx="10" className="pl-diagram-pill" />
      <text x="230" y="202" textAnchor="middle" className="pl-diagram-pill-text">常规查询</text>

      <path
        d="M 550 180 L 550 198 L 645 198 L 645 218"
        fill="none"
        className="pl-diagram-edge"
        markerEnd="url(#pl-flow-arrow)"
      />
      <rect x="607" y="188" width="76" height="20" rx="10" className="pl-diagram-pill" />
      <text x="645" y="202" textAnchor="middle" className="pl-diagram-pill-text">Hive 分支</text>

      {/* Left Branch: KTX MCP -> Database */}
      <rect x="52" y="222" width="150" height="54" rx="8" className="pl-diagram-node" />
      <text x="127" y="245" textAnchor="middle" className="pl-diagram-node-title notranslate" translate="no">KTX MCP</text>
      <text x="127" y="263" textAnchor="middle" className="pl-diagram-node-sub">语义编译与执行</text>

      <line
        x1="202"
        y1="249"
        x2="248"
        y2="249"
        className="pl-diagram-edge"
        markerEnd="url(#pl-flow-arrow)"
      />

      <rect x="252" y="222" width="156" height="54" rx="8" className="pl-diagram-node pl-diagram-node--foundation" />
      <text x="330" y="245" textAnchor="middle" className="pl-diagram-node-title">目标数据库</text>
      <text x="330" y="263" textAnchor="middle" className="pl-diagram-node-sub">按库账号权限执行 SQL</text>

      {/* Right Branch: KTX Compile -> Lucy JDBC -> HiveServer2 */}
      <rect x="458" y="222" width="212" height="54" rx="8" className="pl-diagram-node" />
      <text x="564" y="245" textAnchor="middle" className="pl-diagram-node-title notranslate" translate="no">KTX 语义编译 → Lucy 检查</text>
      <text x="564" y="263" textAnchor="middle" className="pl-diagram-node-sub">JDBC worker 受控执行</text>

      <line
        x1="670"
        y1="249"
        x2="704"
        y2="249"
        className="pl-diagram-edge"
        markerEnd="url(#pl-flow-arrow)"
      />

      <rect x="708" y="222" width="148" height="54" rx="8" className="pl-diagram-node pl-diagram-node--foundation" />
      <text x="782" y="245" textAnchor="middle" className="pl-diagram-node-title">HiveServer2</text>
      <text x="782" y="263" textAnchor="middle" className="pl-diagram-node-sub">返回查询结果行</text>

      {/* Return Path Strip */}
      <line
        x1="330"
        y1="276"
        x2="330"
        y2="314"
        className="pl-diagram-edge pl-diagram-edge--dashed"
        markerEnd="url(#pl-flow-arrow)"
      />
      <line
        x1="782"
        y1="276"
        x2="782"
        y2="314"
        className="pl-diagram-edge pl-diagram-edge--dashed"
        markerEnd="url(#pl-flow-arrow)"
      />

      <rect x="24" y="318" width="832" height="54" rx="10" className="pl-diagram-lane" />
      <text x="440" y="341" textAnchor="middle" className="pl-diagram-node-title notranslate" translate="no">
        结果回传：列／结果行 → Lucy 工具结果与可核对信息 → Agent → 用户答案
      </text>
      <text x="440" y="360" textAnchor="middle" className="pl-diagram-node-sub">
        逻辑职责链路（不含未交付的多副本或控制/数据面隔离承诺）
      </text>
    </svg>
  );
}

function AccessSetupOrderSvg() {
  const steps = [
    { num: "1", title: "配置角色（权限边界）", route: "/admin/roles", note: "先定义连接 / 表 / 行策略与工具边界" },
    { num: "2", title: "创建 Agent 并绑定角色", route: "/admin/agents", note: "按使用主体拆 Agent，而非按设备" },
    { num: "3", title: "为 Agent 签发 Token", route: "Agent 详情 → Token", note: "一 Agent 可多 Token，换电脑只增 Token" },
    { num: "4", title: "客户端接入并自检", route: "/admin/audit", note: "配 MCP URL + Bearer，确认 smoke allow" }
  ];
  return (
    <svg
      viewBox="0 0 880 232"
      className="pl-help-diagram-svg notranslate"
      translate="no"
      role="img"
      aria-label="权限治理推荐操作顺序图"
    >
      <defs>
        <marker
          id="pl-step-arrow"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="var(--token-color-accent)" />
        </marker>
      </defs>

      {/* Precondition banner */}
      <rect x="260" y="14" width="360" height="32" rx="16" className="pl-diagram-pill pl-diagram-pill--accent" />
      <text x="440" y="34" textAnchor="middle" className="pl-diagram-pill-text pl-diagram-pill-text--accent">
        前置条件：连接 / 语义 / 启用表已就绪
      </text>
      <line
        x1="440"
        y1="46"
        x2="440"
        y2="72"
        className="pl-diagram-edge pl-diagram-edge--accent"
        markerEnd="url(#pl-step-arrow)"
      />

      {steps.map((step, index) => {
        const x = 16 + index * 216;
        return (
          <g key={step.num}>
            <rect x={x} y="76" width="198" height="138" rx="10" className="pl-diagram-node" />
            <circle cx={x + 24} cy="102" r="12" className="pl-diagram-step-badge" />
            <text x={x + 24} y="106" textAnchor="middle" className="pl-diagram-step-num">{step.num}</text>
            <text x={x + 44} y="106" className="pl-diagram-node-title">{step.title}</text>
            <rect x={x + 14} y="124" width="170" height="26" rx="6" className="pl-diagram-chip" />
            <text x={x + 99} y="141" textAnchor="middle" className="pl-diagram-chip-text">{step.route}</text>
            <text x={x + 14} y="174" className="pl-diagram-node-sub">{step.note}</text>
            {index < steps.length - 1 && (
              <line
                x1={x + 198}
                y1="145"
                x2={x + 214}
                y2="145"
                className="pl-diagram-edge pl-diagram-edge--accent"
                markerEnd="url(#pl-step-arrow)"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

const DIAGRAMS: Record<HelpDiagramId, DiagramMeta> = {
  "lucy-architecture": {
    kicker: "ARCHITECTURE",
    title: "Project Lucy 架构拓扑",
    caption: "WebUI 管理面 (:5174) 与 Agent 问数代理 (:7879) 同进程协同，统一对接 KTX daemon (:7878) 与工作区配置。",
    render: () => <LucyArchitectureSvg />
  },
  "mcp-query-flow": {
    kicker: "DATA FLOW",
    title: "一轮 MCP 问询的职责链路",
    caption: "Agent 经 Lucy MCP Proxy 鉴权与裁决后，按数据源分流至常规 KTX MCP 或 Hive 受控执行链，并回传可核对结果。",
    render: () => <McpQueryFlowSvg />
  },
  "access-setup-order": {
    kicker: "WORKFLOW",
    title: "权限开通推荐操作顺序",
    caption: "遵循 Role-first 模型：先配角色边界，再绑定 Agent 与签发 Token，最后做客户端 smoke 与审计核验。",
    render: () => <AccessSetupOrderSvg />
  }
};

export function HelpDiagram({ id }: { id: HelpDiagramId; fallbackText?: string }) {
  const meta = DIAGRAMS[id];
  return (
    <figure
      className="pl-help-diagram notranslate"
      translate="no"
      role="figure"
      aria-label={meta.title}
      data-testid={`help-diagram-${id}`}
    >
      <div className="pl-help-diagram-head">
        <span className="pl-help-diagram-kicker">{meta.kicker}</span>
        <span className="pl-help-diagram-title">{meta.title}</span>
      </div>
      <div className="pl-help-diagram-canvas">{meta.render()}</div>
      <figcaption className="pl-help-diagram-caption">{meta.caption}</figcaption>
    </figure>
  );
}
