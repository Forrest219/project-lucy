import { displayTitle } from "./helpLabels";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { apiGet } from "../../lib/apiClient";
import { queryKeys } from "../../lib/queryKeys";
import { helpHref } from "../../lib/helpNavigation";
import { Button, AsyncRegion } from "../../components/ui";
import type { HelpNavResponse, HelpSearchResult } from "../../lib/types";

const tips = new Map([
  ["401", ["mcp-401", "排查 MCP 401"]],
  ["token", ["token-boundaries", "令牌使用边界"]],
  ["权限", ["json-rpc-access-denied-decision-reason", "排查权限拒绝"]],
  ["fanout", ["lucy-query-fanout-locality", "聚合粒度与关联"]],
  ["join", ["lucy-query-no-join-path", "检查关联路径"]],
  ["超时", ["mcp-session-troubleshooting", "会话排查参考"]]
]);

export function useHelpSearch(nav: HelpNavResponse | undefined, ready: boolean) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { key } = useLocation();
  const query = params.get("q")?.trim() ?? "";
  const [draft, setDraft] = useState(query);
  const [group, setGroup] = useState("");
  const [index, select] = useState(-1);
  const composing = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const tooLong = query.length > 80;
  const search = useQuery({
    queryKey: queryKeys.helpSearch(query),
    queryFn: () => apiGet<HelpSearchResult>(`/api/help/search?q=${encodeURIComponent(query)}`),
    enabled: !!query && ready && !tooLong,
    staleTime: 60_000, retry: false
  });
  const all = search.data?.items ?? [];
  const groups = all.every(i => i.groupTitle) ? [...new Set(all.map(i => i.groupTitle!))] : [];
  const items = group && groups.includes(group) ? all.filter(i => i.groupTitle === group) : all;
  const tip = tips.get(query.toLowerCase());
  const suggestion = nav && tip && helpHref(nav, tip[0]);
  const url = (id: string) => nav ? "/help/" + id : "/help?section=" + id;

  useLayoutEffect(() => {
    setDraft(query);
    setGroup("");
    select(-1);
    composing.current = false;
    return () => window.clearTimeout(timer.current);
  }, [key, query]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.isComposing || composing.current || e.defaultPrevented || e.altKey ||
          document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open],[role="menu"]')) return;
      const editing = e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest("input, textarea, select, [role=textbox]"));
      const slash = e.key === "/" && !editing && !e.ctrlKey && !e.metaKey;
      if (!slash && !(e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  function commit(value: string) {
    window.clearTimeout(timer.current);
    const next = new URLSearchParams(params);
    if (value.trim()) next.set("q", value.trim());
    else next.delete("q");
    setParams(next, { replace: true });
  }
  function clear() {
    setDraft("");
    commit("");
    input.current?.focus();
  }
  function update(text: string) {
    setDraft(text);
    select(-1);
    window.clearTimeout(timer.current);
    if (composing.current) return;
    if (!text.trim()) commit("");
    else timer.current = window.setTimeout(() => commit(text), 180);
  }
  const destinations = items.map(({ sectionId, pageId }) =>
    nav && pageId ? `/help/${encodeURIComponent(pageId)}` + (sectionId && pageId !== sectionId ? `?section=${encodeURIComponent(sectionId)}` : "")
      : (nav && helpHref(nav, sectionId)) || `/help?section=${encodeURIComponent(sectionId)}`);
  const field = <div className="pl-docs-find">
    <Search aria-hidden size={18} />
    <input ref={input} id="help-search-input" aria-label="搜索系统手册" type="search"
      placeholder="搜索问题、操作步骤或错误代码" autoComplete="off"
      value={draft} onChange={e => update(e.target.value)}
      onCompositionStart={() => { composing.current = true; window.clearTimeout(timer.current); select(-1); }}
      onCompositionEnd={e => { composing.current = false; update(e.currentTarget.value); }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
        if (e.key === "Escape") { e.preventDefault(); clear(); }
        if (e.key === "Enter") {
          e.preventDefault();
          if (destinations[index]) navigate(destinations[index]);
          else commit(draft);
        }
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length && draft.trim() === query) {
          e.preventDefault();
          const next = Math.max(0, Math.min(items.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
          select(next);
          document.getElementById(`help-hit-${next}`)?.scrollIntoView?.({ block: "nearest" });
        }
      }} />
    {!draft && <kbd aria-hidden>/</kbd>}
    <span className="sr-only" aria-live="polite">{items[index] && `第 ${index + 1} 条，${items[index].title}`}</span>
  </div>;
  const results = <section className="pl-help-search-results" data-testid="help-search-results">
    <div className="pl-help-search-results-header">
      <h2 className="pl-help-search-results-title">搜索结果</h2>
      <p className="pl-help-search-results-meta">关键词「{query}」{search.isSuccess && ` · 本次结果 ${items.length}/${all.length}`}</p>
      {groups.length > 0 && <select aria-label="按分组筛选" value={group} onChange={e => { setGroup(e.target.value); select(-1); }}>
        <option value="">全部</option>{groups.map(name => <option key={name}>{name}</option>)}
      </select>}
      <Button size="sm" onClick={clear}>清除搜索</Button>
    </div>
    {suggestion && <div>相关建议　<Link className="pl-inline-link" to={suggestion}>{tip?.[1]}</Link></div>}
    {tooLong ? <p role="alert">关键词超过 80 个字符，请缩短后重试。</p> :
      search.isError ? <AsyncRegion status="error" label="手册搜索" error={search.error} onRetry={() => void search.refetch()} /> :
      search.isPending ? <AsyncRegion status="pending" label="搜索结果" /> :
      !items.length ? <div className="pl-notice pl-help-search-empty" data-testid="help-search-empty">
        <p>未找到与「{query}」相关的手册内容。</p>
        <div className="pl-help-search-empty-actions">
          <Button size="sm" onClick={clear}>清除关键词</Button>
          <Link className="pl-btn pl-btn--secondary pl-btn--sm" to={url("faq-quick-reference")}>查看常见问题速查</Link>
          <Link className="pl-btn pl-btn--secondary pl-btn--sm" to={url("quick-start")}>进入快速上手</Link>
        </div>
      </div> :
      <ul className="pl-help-search-result-list">{items.map((item, i) => (
        <li key={item.sectionId} className="pl-help-search-result-item">
          <Link className="pl-help-search-result-link" aria-current={index === i ? "true" : undefined}
            id={`help-hit-${i}`} to={destinations[i]}>
            <span className="pl-help-search-result-head">
              <span className="pl-help-search-result-title">{highlightText(displayTitle(item.title), query)}</span>
              {item.groupTitle && <span className="pl-help-search-result-badge">{item.groupTitle}</span>}
            </span>
            <span className="pl-help-search-result-snippet">{highlightText(item.snippet, query)}</span>
          </Link>
        </li>
      ))}</ul>}
  </section>;
  return { query, field, results };
}

function highlightText(text: string, query: string): ReactNode {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0 || !text) return text;

  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) => {
    const isMatch = tokens.some((t) => part.toLowerCase() === t);
    if (isMatch) {
      return (
        <mark className="pl-help-search-highlight" key={`m-${idx}`}>
          {part}
        </mark>
      );
    }
    return <span key={`t-${idx}`}>{part}</span>;
  });
}
