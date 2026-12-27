import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, BookOpen, Braces, ChartNoAxesCombined, ChevronRight, ShieldCheck } from "lucide-react";
import { helpHref, helpTarget } from "../../lib/helpNavigation";
import type { HelpNavResponse, HelpPage } from "../../lib/types";

const tasks = [
  { name: "业务问数与口径理解", icon: ChartNoAxesCombined, start: "更好地提问", id: "asking-better.html",
    links: [["术语表", "glossary.html"], ["指标清单", "metric-catalog"], ["业务 Wiki", "business-wiki"]] },
  { name: "管理员部署与权限治理", icon: ShieldCheck, start: "快速上手", id: "quick-start",
    links: [["数据连接", "data-access-connections"], ["权限", "access-governance"], ["行策略", "row-level-policy"], ["语义发布", "semantic-publish"]] },
  { name: "Agent / 客户端接入", icon: Braces, start: "客户端接入", id: "tools",
    links: [["可用工具", "available-tools"], ["接入自检", "onboarding-self-check"], ["技术问答", "mcp-technical-faq"]] }
] as const;
const frequent = [
  ["忘记管理员密码", "admin-break-glass"], ["排查故障", "troubleshooting"], ["AI Resources", "ai-resources"],
  ["系统架构图", "lucy-architecture-diagram.html"], ["文档流转图", "lucy-docs-flows.html"]
] as const;
const questions = [
  ["开发者", "faq-developer", "在哪里新建数据库连接？", "数据库密码应该放在哪里？", "刷新目录后去哪里看表？"],
  ["管理员", "faq-admin", "站点角色与授权角色有何不同？", "如何开通不同用户的权限？", "如何导出问询记录与调用流水？"],
  ["接入协作者", "faq-agent-integration", "MCP 返回 401 是什么原因？", "一次问询如何得到结果？", "为什么看不到刚启用的表？"]
] as const;

type NavProps = { nav: HelpNavResponse };

function Destination({ nav, id, label, main }: NavProps & { id: string; label: string; main?: boolean }) {
  const guide = id.endsWith(".html") ? `/api/help/guide/${id}` : undefined;
  const href = id === "tools" ? "/help/tools" : helpHref(nav, id);
  const content = <>{label}{guide ? <ArrowUpRight aria-hidden size={15} /> : main && <ArrowRight aria-hidden size={17} />}</>;
  return guide
    ? <a href={guide} target="_blank" rel="noopener noreferrer" aria-description="在新标签页打开">{content}</a>
    : href ? <Link to={href}>{content}</Link> : null;
}

export function HelpHomePortal({ nav }: NavProps) {
  return <div className="pl-docs-home" data-testid="help-portal">
    <div className="pl-docs-columns">
      {tasks.map(({ name, icon: Icon, start, id, links }) => <section className="pl-docs-task" key={id}>
        <Icon aria-hidden size={23} strokeWidth={1.8} />
        <h2 translate="no" className="notranslate">{name}</h2>
        <div className="pl-docs-start"><Destination nav={nav} id={id} label={start} main /></div>
        <div className="pl-docs-links">{links.map(([label, to]) => <Destination key={to} nav={nav} id={to} label={label} />)}</div>
      </section>)}
    </div>
    <section className="pl-docs-frequent">
      <h2>高频任务</h2>
      <div className="pl-docs-links notranslate" translate="no">
        {frequent.map(([label, id]) => <Destination key={id} nav={nav} label={label} id={id} />)}
      </div>
    </section>
    <section className="pl-docs-faq">
      <div className="flex items-center justify-between"><h2>常见问题速查</h2>
        <Destination nav={nav} id="faq-quick-reference" label="查看全部问题" main />
      </div>
      <div className="pl-docs-columns">
        {questions.map(([name, id, ...items]) => <div key={id}>
          <h3>{name}</h3>
          {items.map(label => <Destination key={label} label={label} id={id} nav={nav} />)}
        </div>)}
      </div>
    </section>
    <details className="pl-docs-directory">
      <summary><BookOpen aria-hidden size={18} />完整目录<ChevronRight aria-hidden size={16} /></summary>
      <div className="pl-docs-columns">{nav.groups.map(group =>
        <section key={group.id}><h3>{group.title}</h3>
          {group.items.map(item => <Link key={item.id} to={`/help/${item.id}`}>{item.title}</Link>)}
        </section>)}</div>
    </details>
  </div>;
}

export function recommendations(nav: HelpNavResponse, page: HelpPage) {
  const all = nav.groups.flatMap(g => g.items);
  const related = tasks.map(t => [t.id, ...t.links.map(([, id]) => id)].map(id => helpTarget(nav, id)?.pageId))
    .find(ids => ids.includes(page.id)) ?? [];
  const candidates = new Set([...related, "quick-start", "mcp-integration", "troubleshooting", "faq-quick-reference", "business-wiki", "access-governance"]);
  const skip = [page.id, page.prev?.id, page.next?.id];
  return [...candidates].flatMap(id => skip.includes(id) ? [] : all.filter(item => item.id === id)).slice(0, 2);
}

export function NextSteps({ nav, page }: NavProps & { page: HelpPage }) {
  const next = recommendations(nav, page);
  return <div className="pl-docs-next">
    <h3>下一步</h3>
    {next.map(item => <Link key={item.id} to={`/help/${item.id}`}>{item.title}<ArrowRight size={14} aria-hidden /></Link>)}
    {next.length < 2 && <Link to="/help">返回手册首页</Link>}
  </div>;
}

const issues = [
  ["权限拒绝", "Access denied", "检查角色、授权范围与拒绝原因", "json-rpc-access-denied-decision-reason"],
  ["连接失败", "上游不可用", "确认 KTX 服务与网络连接", "ktx-upstream-unavailable"],
  ["SQL 与口径", "找不到关联路径", "检查跨表关联声明", "lucy-query-no-join-path"],
  ["SQL 与口径", "聚合被拒绝", "核对度量粒度与关联基数", "lucy-query-fanout-locality"],
  ["发布与索引", "新口径未生效", "确认发布与索引是否同步", "manifest-wiki-reindex-sync"],
  ["客户端接入", "MCP 返回 401", "核对令牌与请求头", "mcp-401"]
];

const issueCategories = ["全部", ...new Set(issues.map(row => row[0]))];

export function Troubleshooting({ nav }: NavProps) {
  const [filter, setFilter] = useState("全部");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectCategory = (index: number) => {
    const next = issueCategories[index];
    if (!next) return;
    setFilter(next);
    tabRefs.current[index]?.focus();
  };
  return <section className="pl-docs-issues">
    <div className="pl-docs-tabs-bar">
      <span id="troubleshooting-filter-label" className="pl-docs-tabs-label">按现象排查</span>
      <div role="tablist" aria-labelledby="troubleshooting-filter-label" className="pl-docs-tabs">
        {issueCategories.map((name, index) => {
          const isSelected = filter === name;
          return (
            <button
              key={name}
              ref={el => { tabRefs.current[index] = el; }}
              type="button"
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              className="pl-docs-tab"
              onClick={() => setFilter(name)}
              onKeyDown={event => {
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  selectCategory((index + 1) % issueCategories.length);
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  selectCategory((index - 1 + issueCategories.length) % issueCategories.length);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  selectCategory(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  selectCategory(issueCategories.length - 1);
                }
              }}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
    {issues.map(([type, label, hint, id]) => {
      const to = helpHref(nav, id);
      return to && (filter === "全部" || type === filter) &&
        <Link to={to} key={id}><b translate="no" className="notranslate">{label}</b>{hint}<ArrowRight aria-hidden size={14} /></Link>;
    })}
  </section>;
}
