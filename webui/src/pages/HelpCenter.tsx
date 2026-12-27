import { HelpArticleView } from "./help/HelpArticleView";
import { HelpLegacyFallback } from "./help/HelpLegacyFallback";
import { displayTitle, formatUpdatedAt } from "./help/helpLabels";
import { HelpHomePortal } from "./help/HelpHomePortal";
import { HelpToolsMatrix } from "./help/HelpToolsMatrix";
import { useHelpSearch } from "./help/HelpSearchPanel";
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Sparkles } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { AsyncRegion, asyncStatus } from "../components/ui";
import { helpTarget, handbookTarget } from "../lib/helpNavigation";
import { apiGet } from "../lib/apiClient";
import { queryKeys } from "../lib/queryKeys";
import type {
  HelpHandbook,
  HelpNavResponse,
  HelpPage,
  HelpPageHeading
} from "../lib/types";

export type PageSection = {
  id: string;
  level: 2 | 3 | 4;
  title: string;
  markdown: string;
};

const bookUrl = "/api/help/handbook";
const HELP_STALE_MS = 5 * 60_000;


function stripLeadingDuplicateHeading(markdown: string, pageTitle: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  const firstLine = lines[i] ?? "";
  const match = firstLine.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
  if (!match) return markdown;
  const headingText = displayTitle((match[2] ?? "").trim());
  if (headingText !== displayTitle(pageTitle)) return markdown;
  i++;
  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  return lines.slice(i).join("\n");
}

function splitPageIntoSections(markdown: string, headings: HelpPageHeading[], fallbackId: string): PageSection[] {
  if (!markdown.trim()) return [];
  const headingByCleanTitle = new Map(headings.map((h) => [displayTitle(h.title), h]));
  const matches: Array<{ index: number; level: 2 | 3 | 4; title: string; id: string }> = [];

  let offset = 0;
  let inFence = false;
  for (const line of markdown.split(/(\r?\n)/)) {
    if (line === "\n" || line === "\r\n") {
      offset += line.length;
      continue;
    }
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = line.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
      if (m) {
        const level = (m[1]?.length ?? 2) as 2 | 3 | 4;
        const rawTitle = (m[2] ?? "").trim();
        const clean = displayTitle(rawTitle);
        const matched = headingByCleanTitle.get(clean);
        if (matched) {
          matches.push({ index: offset, level, title: clean, id: matched.id });
        }
      }
    }
    offset += line.length;
  }

  if (matches.length === 0) {
    return [{ id: fallbackId, level: 2, title: headings[0]?.title ?? fallbackId, markdown: markdown.trim() }];
  }

  const sections: PageSection[] = [];
  const first = matches[0]!;
  if (first.index > 0) {
    const intro = markdown.slice(0, first.index).trim();
    if (intro) {
      sections.push({ id: `${fallbackId}-intro`, level: 2, title: "", markdown: intro });
    }
  }
  matches.forEach((match, idx) => {
    const end = matches[idx + 1]?.index ?? markdown.length;
    sections.push({
      id: match.id,
      level: match.level,
      title: match.title,
      markdown: markdown.slice(match.index, end).trim()
    });
  });

  return sections.filter((s) => s.markdown.length > 0);
}

async function loadArticle(id: string) {
  const article = await apiGet<HelpPage>(`/api/help/pages/${encodeURIComponent(id)}`);
  if (article.id !== id) throw new Error("章节与请求不一致，请重试。");
  return article;
}

export function HelpCenter() {
  const { pageId: routePageId } = useParams<{ pageId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const rawSection = searchParams.get("section") ?? "";
  const location = useLocation();
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [activeAnchor, setActiveAnchor] = useState<string>("");
  const [missingAnchor, setMissingAnchor] = useState(false);
  useEffect(() => setMissingAnchor(false), [location.key]);

  // 1. Primary fast path: lightweight navigation tree
  const navQuery = useQuery({
    queryKey: queryKeys.helpNav,
    queryFn: () => apiGet<HelpNavResponse>("/api/help/nav"),
    staleTime: HELP_STALE_MS,
    retry: false
  });

  // 2. Fallback to legacy full handbook if /api/help/nav is unavailable
  const useLegacyFallback = navQuery.isError && !navQuery.data;
  const legacyHandbookQuery = useQuery({
    queryKey: queryKeys.helpHandbook,
    queryFn: () => apiGet<HelpHandbook>("/api/help/handbook"),
    enabled: useLegacyFallback,
    staleTime: HELP_STALE_MS
  });

  const navigation = navQuery.data;
  const section = navigation && helpTarget(navigation, rawSection);
  const pathTarget = navigation && helpTarget(navigation, routePageId ?? "");
  const resolvedPageId = section?.pageId ?? pathTarget?.pageId ?? "";
  const resolvedAnchorId = section?.anchorId ?? pathTarget?.anchorId ?? "";
  const book = legacyHandbookQuery.data;
  const legacySection = book && handbookTarget(book, rawSection);
  const resolvedLegacySection = legacySection || (book && handbookTarget(book, routePageId === "tools" ? "mcp-integration" : routePageId ?? "")) || "";
  const { query: activeQuery, field, results } = useHelpSearch(navigation, Boolean(navigation || book));
  const home = !section && !routePageId;
  const tools = !section && routePageId === "tools";

  // 3. Per-page content fetch (only the active page, ~5–15 KB)
  const pageQuery = useQuery({
    queryKey: queryKeys.helpPage(resolvedPageId),
    queryFn: () => loadArticle(resolvedPageId),
    enabled: Boolean(!activeQuery && navQuery.data && resolvedPageId),
    staleTime: HELP_STALE_MS
  });

  const pageSections = useMemo(() => {
    if (!pageQuery.data) return [];
    const sections = splitPageIntoSections(pageQuery.data.markdown, pageQuery.data.headings, pageQuery.data.id);
    if (sections.length === 0) return sections;
    const first = sections[0]!;
    if (first.id === pageQuery.data.id) {
      const stripped = stripLeadingDuplicateHeading(first.markdown, pageQuery.data.title);
      if (!stripped) {
        return sections.slice(1);
      }
      return [{ ...first, markdown: stripped }, ...sections.slice(1)];
    }
    return sections;
  }, [pageQuery.data]);

  // Auto-expand the group containing the active page
  useEffect(() => {
    const groupId = pageQuery.data?.groupId;
    if (!groupId) return;
    setCollapsedGroups((prev) => {
      if (!prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.delete(groupId);
      return next;
    });
  }, [pageQuery.data?.groupId]);

  // Scroll to target anchor on page load or section change
  useEffect(() => {
    if (activeQuery) return;
    if (useLegacyFallback) {
      const targetId = resolvedLegacySection;
      if (!targetId) {
        if (window.scrollY) window.scrollTo({ top: 0, behavior: "auto" });
        return;
      }
      const frame = window.requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (!pageQuery.data) {
      if (window.scrollY) window.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      if (resolvedAnchorId && resolvedAnchorId !== pageQuery.data.id) {
        const el = document.getElementById(resolvedAnchorId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          setActiveAnchor(resolvedAnchorId);
          return;
        }
        setMissingAnchor(true);
      }
      if (window.scrollY) window.scrollTo({ top: 0, behavior: "auto" });
      setActiveAnchor(pageQuery.data.headings[0]?.id ?? pageQuery.data.id);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeQuery,
    useLegacyFallback,
    legacyHandbookQuery.data,
    resolvedLegacySection,
    location.key,
    pageQuery.data,
    resolvedAnchorId
  ]);

  // ScrollSpy for right-rail "On this page"
  useEffect(() => {
    if (activeQuery || useLegacyFallback || !pageQuery.data || typeof IntersectionObserver === "undefined") {
      return;
    }
    const ids = pageQuery.data.headings.map((h) => h.id);
    if (ids.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveAnchor(visible[0].target.id);
        }
      },
      { rootMargin: "-80px 0px -65% 0px", threshold: [0, 0.25] }
    );

    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [activeQuery, useLegacyFallback, pageQuery.data, pageSections.length]);

  const prefetchPage = useCallback(
    (id: string) => {
      if (!id || useLegacyFallback) return;
      void queryClient.prefetchQuery({
        queryKey: queryKeys.helpPage(id),
        queryFn: () => loadArticle(id),
        staleTime: HELP_STALE_MS
      });
    },
    [queryClient, useLegacyFallback]
  );

  const goToAnchor = (anchor: string) => {
    if (!navigation || !pageQuery.data) return;
    const local = document.getElementById(anchor);
    const target = local ? { pageId: pageQuery.data.id, anchorId: anchor } : helpTarget(navigation, anchor);
    if (!target) {
      setMissingAnchor(true);
      return;
    }
    const url = `/help/${encodeURIComponent(target.pageId)}?section=${encodeURIComponent(target.anchorId)}`;
    if (location.pathname + location.search !== url) navigate(url);
    else local?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleAnchorClick = (id: string, event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    goToAnchor(id);
  };

  const toggleGroup = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  // ─── Legacy full-handbook fallback view ──────────────────────────────────
  if (useLegacyFallback) {
    if (legacyHandbookQuery.isLoading || legacyHandbookQuery.isError || !legacyHandbookQuery.data) {
      return (
        <>
          <AsyncRegion
            status={asyncStatus(legacyHandbookQuery)}
            label="系统手册"
            error={
              legacyHandbookQuery.error ??
              (legacyHandbookQuery.isError ? new Error("系统手册加载失败。") : undefined)
            }
            onRetry={() => { void navQuery.refetch(); void legacyHandbookQuery.refetch(); }}
            minHeight={320}
          />
          {legacyHandbookQuery.isError && <a className="pl-inline-link" href={bookUrl}>打开整本手册原文</a>}
        </>
      );
    }

    return <HelpLegacyFallback handbook={legacyHandbookQuery.data} resolvedLegacySection={resolvedLegacySection}
      activeQuery={activeQuery} field={field} results={results}
      unknown={Boolean((rawSection && !legacySection) || (routePageId && !resolvedLegacySection))}
      retry={() => void navQuery.refetch()} />;
  }

  // ─── Primary AI-Native 3-column docs experience ──────────────────────────
  if (navQuery.isLoading || !navQuery.data) {
    return (
      <AsyncRegion
        status={asyncStatus(navQuery)}
        label="系统手册"
        error={navQuery.error ?? undefined}
        onRetry={() => void navQuery.refetch()}
        minHeight={320}
      />
    );
  }

  const nav = navQuery.data;
  const page = pageQuery.data?.id === resolvedPageId ? pageQuery.data : undefined;
  const showSearchResults = activeQuery.length > 0;
  const onThisPageHeadings = page && !activeQuery ? page.headings.filter((h) => h.id !== page.id || page.headings.length === 1) : [];

  if (home) {
    return <div className="pl-docs-portal">
      <div className="pl-docs-hero">
        <PageHeader title="系统手册" description="从业务问数到客户端接入，查找操作步骤和问题解答。" />
        {field}
        <p>无需登录即可查看　·　更新于 {formatUpdatedAt(nav.updatedAt)}</p>
      </div>
      {!activeQuery && rawSection && <p className="pl-notice" role="status">未找到指定章节，请尝试搜索。</p>}
      {activeQuery ? results : <HelpHomePortal nav={nav} />}
    </div>;
  }

  return (
    <div className="pl-help-page">
      <PageHeader
        title="系统手册"
        breadcrumbs={page ? ["系统手册", page.groupTitle] : ["系统手册"]}
        actions={field}
        badges={
          <>
            <span>无需登录即可查看</span>
            <span>更新时间 {formatUpdatedAt(nav.updatedAt)}</span>
          </>
        }
      />

      <div className="pl-help-docs-shell">
        {/* Left Column: Search + Grouped Navigation */}
        <aside className="pl-help-sidebar" aria-label="系统手册目录">
          <nav className="pl-help-nav-groups" aria-label="文档分组导航">
            {nav.groups.map((group) => {
              const isOpen = !collapsedGroups.has(group.id);
              return (
                <div className="pl-help-nav-group" key={group.id}>
                  <button
                    type="button"
                    className="pl-help-nav-group-toggle"
                    aria-expanded={isOpen}
                    onClick={() => toggleGroup(group.id)}
                  >
                    <span>{group.title}</span>
                    <ChevronRight
                      aria-hidden="true"
                      className={`pl-help-nav-group-chevron size-3.5${isOpen ? " is-open" : ""}`}
                    />
                  </button>
                  {isOpen ? (
                    <div className="pl-help-nav-group-list">
                      {group.items.map((item) => {
                        const isActive = !showSearchResults && resolvedPageId === item.id;
                        return (
                          <Link
                            key={item.id}
                            to={`/help/${encodeURIComponent(item.id)}`}
                            aria-current={isActive ? "page" : undefined}
                            className={`pl-help-toc-link${isActive ? " pl-help-toc-link--active" : ""}`}
                            onMouseEnter={() => prefetchPage(item.id)}
                            onFocus={() => prefetchPage(item.id)}
                          >
                            {item.title}
                          </Link>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </nav>

          <div className="pl-help-sidebar-ai-footer">
            <Link
              to="/help/ai-resources"
              className="pl-help-ai-pill"
              onMouseEnter={() => prefetchPage("ai-resources")}
              onFocus={() => prefetchPage("ai-resources")}
            >
              <Sparkles aria-hidden="true" className="size-3.5" />
              <span translate="no" className="notranslate">AI Resources · 机器可读</span>
            </Link>
          </div>
        </aside>

        {/* Center Column: Focused Single Page OR Search Results */}
        <article className="pl-help-main" data-testid="help-content">
          {!showSearchResults && rawSection && !section && <p className="pl-notice" role="status">未找到指定章节，请从目录重新选择。</p>}
          {showSearchResults ? results : tools ? (
            <HelpToolsMatrix nav={nav} />
          ) : !resolvedPageId ? (
            <AsyncRegion status="error" label="文档" error={new Error("未找到该页面。请返回手册首页或搜索。")}
              onRetry={() => void navQuery.refetch()} />
          ) : pageQuery.isLoading ? (
            <AsyncRegion status="pending" label="文档内容" minHeight={360} />
          ) : pageQuery.isError || !page ? (
            <AsyncRegion
              status="error"
              label="文档内容"
              error={pageQuery.error ?? new Error("未找到对应的帮助页面。")}
              onRetry={() => void pageQuery.refetch()}
              minHeight={280}
            />
          ) : (
            <HelpArticleView page={page} nav={nav} missingAnchor={missingAnchor}
              pageSections={pageSections} handleAnchorClick={handleAnchorClick} prefetchPage={prefetchPage} />
          )}
        </article>

        {/* Right Column: On This Page (ScrollSpy) */}
        <aside className="pl-help-on-this-page" aria-label="本页目录">
          {!showSearchResults && onThisPageHeadings.length > 0 ? (
            <div className="pl-help-otp-card">
              <div className="pl-help-otp-title">本页目录</div>
              <nav className="pl-help-otp-nav">
                {onThisPageHeadings.map((heading) => {
                  const isCurrent = activeAnchor === heading.id;
                  return (
                    <a
                      key={heading.id}
                      href={`#${heading.id}`}
                      aria-current={isCurrent ? "location" : undefined}
                      className={`pl-help-otp-link pl-help-otp-link--level-${heading.level}${
                        isCurrent ? " is-active" : ""
                      }`}
                      onClick={(event) => {
                        event.preventDefault();
                        goToAnchor(heading.id);
                      }}
                    >
                      {heading.title}
                    </a>
                  );
                })}
              </nav>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
