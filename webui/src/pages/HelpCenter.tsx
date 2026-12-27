import { computeDescriptionDuplicatesLead } from "../../shared/help-text";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, FileCode2, Search, Sparkles } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiDownloadLink } from "../components/ApiDownloadLink";
import { PageHeader } from "../components/PageHeader";
import { AsyncRegion, asyncStatus } from "../components/ui";
import { MarkdownPreview } from "../components/MarkdownPreview";
import { apiGet } from "../lib/apiClient";
import { copyTextWithToast } from "../lib/clipboard";
import { queryKeys } from "../lib/queryKeys";
import type {
  HelpHandbook,
  HelpNavResponse,
  HelpPage,
  HelpPageHeading,
  HelpSearchResult,
  HelpTocItem
} from "../lib/types";

type PageSection = {
  id: string;
  level: 2 | 3 | 4;
  title: string;
  markdown: string;
};

const HELP_STALE_MS = 5 * 60_000;
const SEARCH_DEBOUNCE_MS = 180;

function displayTitle(title: string): string {
  return title.replace(/^\d+(?:\.\d+)*\.?\s*/, "").trim();
}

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

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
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

// ─── Legacy handbook fallback helpers (for older backends or legacy tests) ───

function isHelpTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  if (!inner) return false;
  return inner
    .split("|")
    .map((cell) => cell.trim())
    .every((cell) => /^:?-{3,}:?$/.test(cell));
}

function stripLeadingHandbookPreface(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  if (i >= lines.length || !/^#\s+/.test(lines[i] ?? "")) return markdown;
  i++;
  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  if (i + 1 >= lines.length) return markdown;
  if (!(lines[i] ?? "").includes("|") || !isHelpTableSeparatorLine(lines[i + 1] ?? "")) return markdown;
  i += 2;
  while (i < lines.length && (lines[i] ?? "").trim() !== "") {
    if (!(lines[i] ?? "").includes("|")) break;
    i++;
  }
  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  if (/^##\s+目录\s*#*\s*$/.test(lines[i] ?? "")) {
    i++;
    while (i < lines.length && !/^#{2,3}\s+\S/.test(lines[i] ?? "")) i++;
    while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  }
  return lines.slice(i).join("\n");
}

function splitLegacyHandbook(markdown: string, toc: HelpTocItem[]): Array<{ id: string; markdown: string }> {
  const stripped = stripLeadingHandbookPreface(markdown);
  if (toc.length === 0) return [{ id: "system-overview", markdown: stripped }];
  const headingToItem = new Map(toc.map((item) => [item.title, item]));
  const tocTitles = new Set(toc.map((item) => item.title));
  const matches: Array<{ index: number; title: string }> = [];
  let offset = 0;
  let inFence = false;
  for (const line of stripped.split(/(\r?\n)/)) {
    if (line === "\n" || line === "\r\n") {
      offset += line.length;
      continue;
    }
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = line.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
      if (m) {
        const level = m[1]?.length ?? 2;
        const title = (m[2] ?? "").trim();
        if (level <= 3 || tocTitles.has(title)) {
          matches.push({ index: offset, title });
        }
      }
    }
    offset += line.length;
  }
  const sections: Array<{ id: string; markdown: string }> = [];
  matches.forEach((match, idx) => {
    const item = headingToItem.get(match.title);
    const end = matches[idx + 1]?.index ?? stripped.length;
    sections.push({
      id: item?.id ?? `section-${idx}`,
      markdown: stripped.slice(match.index, end).trim()
    });
  });
  return sections.filter((s) => s.markdown.length > 0);
}

export function HelpCenter() {
  const { pageId: routePageId } = useParams<{ pageId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const rawSection = searchParams.get("section") ?? "";
  const queryFromUrl = searchParams.get("q") ?? "";
  const [draftQuery, setDraftQuery] = useState(queryFromUrl);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [activeAnchor, setActiveAnchor] = useState<string>("");
  const [copiedPage, setCopiedPage] = useState(false);

  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraftQuery(queryFromUrl);
  }, [queryFromUrl]);

  // Press `/` outside inputs to focus help search
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 1. Primary fast path: lightweight navigation tree
  const navQuery = useQuery({
    queryKey: queryKeys.helpNav,
    queryFn: () => apiGet<HelpNavResponse>("/api/help/nav"),
    staleTime: HELP_STALE_MS,
    retry: false
  });

  // 2. Fallback to legacy full handbook if /api/help/nav is unavailable
  const useLegacyFallback = navQuery.isError;
  const legacyHandbookQuery = useQuery({
    queryKey: queryKeys.helpHandbook,
    queryFn: () => apiGet<HelpHandbook>("/api/help/handbook"),
    enabled: useLegacyFallback,
    staleTime: HELP_STALE_MS
  });

  // Resolve active pageId + target anchor from route param + ?section=
  const { resolvedPageId, resolvedAnchorId } = useMemo(() => {
    const nav = navQuery.data;
    if (!nav) {
      return { resolvedPageId: routePageId ?? "", resolvedAnchorId: rawSection };
    }
    const mappedSection = rawSection
      ? nav.sectionToPage[rawSection]
        ? rawSection
        : nav.legacySectionMap[rawSection] ?? rawSection
      : "";
    if (mappedSection && nav.sectionToPage[mappedSection]) {
      const target = nav.sectionToPage[mappedSection]!;
      return { resolvedPageId: target.pageId, resolvedAnchorId: target.anchorId };
    }
    if (routePageId) {
      const direct = nav.sectionToPage[routePageId];
      if (direct) return { resolvedPageId: direct.pageId, resolvedAnchorId: direct.anchorId };
      const legacy = nav.legacySectionMap[routePageId];
      if (legacy && nav.sectionToPage[legacy]) {
        const t = nav.sectionToPage[legacy]!;
        return { resolvedPageId: t.pageId, resolvedAnchorId: t.anchorId };
      }
      return { resolvedPageId: routePageId, resolvedAnchorId: "" };
    }
    return { resolvedPageId: nav.defaultPageId, resolvedAnchorId: "" };
  }, [navQuery.data, routePageId, rawSection]);

  // 3. Per-page content fetch (only the active page, ~5–15 KB)
  const pageQuery = useQuery({
    queryKey: queryKeys.helpPage(resolvedPageId),
    queryFn: () => apiGet<HelpPage>(`/api/help/pages/${encodeURIComponent(resolvedPageId)}`),
    enabled: Boolean(navQuery.data && resolvedPageId),
    staleTime: HELP_STALE_MS
  });

  const activeQuery = queryFromUrl.trim();
  const searchQuery = useQuery({
    queryKey: queryKeys.helpSearch(activeQuery),
    queryFn: () =>
      apiGet<HelpSearchResult>(`/api/help/search?q=${encodeURIComponent(activeQuery)}`),
    enabled: activeQuery.length > 0,
    staleTime: 60_000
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
      const hb = legacyHandbookQuery.data;
      if (!hb || !rawSection) return;
      const targetId = hb.toc.some((t) => t.id === rawSection)
        ? rawSection
        : hb.legacySectionMap?.[rawSection] ?? rawSection;
      const frame = window.requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (!pageQuery.data) return;
    const frame = window.requestAnimationFrame(() => {
      if (resolvedAnchorId && resolvedAnchorId !== pageQuery.data.id) {
        const el = document.getElementById(resolvedAnchorId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          setActiveAnchor(resolvedAnchorId);
          return;
        }
      }
      window.scrollTo({ top: 0, behavior: "auto" });
      setActiveAnchor(pageQuery.data.headings[0]?.id ?? pageQuery.data.id);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeQuery,
    useLegacyFallback,
    legacyHandbookQuery.data,
    rawSection,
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

  const commitSearch = useCallback(
    (nextQuery: string) => {
      const trimmed = nextQuery.trim();
      const next = new URLSearchParams(searchParams);
      if (trimmed) {
        next.set("q", trimmed);
      } else {
        next.delete("q");
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const scheduleSearch = useCallback(
    (value: string) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (!value.trim()) {
        commitSearch("");
        return;
      }
      debounceTimerRef.current = window.setTimeout(() => {
        commitSearch(value);
      }, SEARCH_DEBOUNCE_MS);
    },
    [commitSearch]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const clearSearch = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    setDraftQuery("");
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const prefetchPage = useCallback(
    (id: string) => {
      if (!id || useLegacyFallback) return;
      void queryClient.prefetchQuery({
        queryKey: queryKeys.helpPage(id),
        queryFn: () => apiGet<HelpPage>(`/api/help/pages/${encodeURIComponent(id)}`),
        staleTime: HELP_STALE_MS
      });
    },
    [queryClient, useLegacyFallback]
  );

  const navigateToPage = useCallback(
    (targetPageId: string, anchorId?: string) => {
      setDraftQuery("");
      if (anchorId && anchorId !== targetPageId) {
        navigate(`/help/${encodeURIComponent(targetPageId)}?section=${encodeURIComponent(anchorId)}`);
      } else {
        navigate(`/help/${encodeURIComponent(targetPageId)}`);
      }
    },
    [navigate]
  );

  const handleAnchorClick = useCallback(
    (anchorId: string, event: MouseEvent<HTMLDivElement>) => {
      // 1. If the target exists on the current page, smooth-scroll to it
      const localTarget = document.getElementById(anchorId);
      if (localTarget) {
        event.preventDefault();
        localTarget.scrollIntoView({ behavior: "smooth", block: "start" });
        setActiveAnchor(anchorId);
        return;
      }
      // 2. Otherwise check if it belongs to another page via nav.sectionToPage
      const nav = navQuery.data;
      if (!nav) return;
      const resolved = nav.sectionToPage[anchorId]
        ? anchorId
        : nav.legacySectionMap[anchorId] ?? anchorId;
      const target = nav.sectionToPage[resolved];
      if (target) {
        event.preventDefault();
        navigateToPage(target.pageId, target.anchorId);
      }
    },
    [navQuery.data, navigateToPage]
  );

  const handleCopyMarkdown = useCallback(() => {
    const page = pageQuery.data;
    if (!page) return;
    const payload = [
      `# ${page.title}`,
      "",
      `> ${page.description}`,
      "",
      `Source: ${page.markdownUrl}`,
      "",
      page.markdown
    ].join("\n");
    void copyTextWithToast(payload).then((ok) => {
      if (!ok) return;
      setCopiedPage(true);
      window.setTimeout(() => setCopiedPage(false), 2000);
    });
  }, [pageQuery.data]);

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
        <AsyncRegion
          status={asyncStatus(legacyHandbookQuery)}
          label="系统手册"
          error={
            legacyHandbookQuery.error ??
            (legacyHandbookQuery.isError ? new Error("系统手册加载失败。") : undefined)
          }
          onRetry={() => void legacyHandbookQuery.refetch()}
          minHeight={320}
        />
      );
    }

    const handbook = legacyHandbookQuery.data;
    const legacySections = splitLegacyHandbook(handbook.markdown, handbook.toc);
    const renderedIds = new Set(legacySections.map((s) => s.id));
    const resolvedLegacySection = rawSection
      ? handbook.toc.some((t) => t.id === rawSection)
        ? rawSection
        : handbook.legacySectionMap?.[rawSection] ?? rawSection
      : "";
    const activeIdx = handbook.toc.findIndex((t) => t.id === resolvedLegacySection);
    const visibleLegacyToc = handbook.toc.filter((item, idx) => {
      if (!renderedIds.has(item.id)) return false;
      if (item.level <= 3) return true;
      if (activeIdx === -1 || (handbook.toc[activeIdx]?.level ?? 2) < 4) return false;
      let parentIdx = activeIdx;
      while (parentIdx >= 0 && handbook.toc[parentIdx]?.level !== 3) parentIdx--;
      const nextPeer = handbook.toc.findIndex((t, i) => i > parentIdx && t.level <= 3);
      const endIdx = nextPeer === -1 ? handbook.toc.length : nextPeer;
      return idx > parentIdx && idx < endIdx;
    });
    const searchItems = searchQuery.data?.items ?? [];

    return (
      <div className="pl-help-page">
        <PageHeader
          title="系统手册"
          breadcrumbs={["系统手册"]}
          description={handbook.headerTitle ?? handbook.title}
          badges={
            <>
              <span>无需登录即可查看</span>
              <span>更新时间 {formatUpdatedAt(handbook.updatedAt)}</span>
            </>
          }
          actions={
            <Link className="pl-btn pl-btn--secondary" to="/overview">
              返回系统概览
            </Link>
          }
        />
        <div className="pl-help-layout">
          <aside className="pl-help-toc" aria-label="系统手册目录">
            <div className="pl-help-search">
              <label className="sr-only" htmlFor="help-search-input">
                搜索系统手册
              </label>
              <input
                ref={searchInputRef}
                className="pl-help-search-input"
                id="help-search-input"
                placeholder="搜索手册内容…"
                type="search"
                value={draftQuery}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraftQuery(v);
                  if (!isComposingRef.current) commitSearch(v);
                }}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={(e) => {
                  isComposingRef.current = false;
                  commitSearch(e.currentTarget.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    clearSearch();
                  }
                }}
              />
            </div>
            <div className="pl-help-toc-title">目录</div>
            <nav className="grid gap-1">
              {visibleLegacyToc.map((item) => (
                <Link
                  aria-current={resolvedLegacySection === item.id ? "location" : undefined}
                  className={`pl-help-toc-link pl-help-toc-link--level-${item.level}`}
                  key={item.id}
                  to={`/help?section=${encodeURIComponent(item.id)}`}
                  onClick={() => setDraftQuery("")}
                >
                  {displayTitle(item.title)}
                </Link>
              ))}
            </nav>
          </aside>
          <article className="pl-help-content" data-testid="help-content">
            {activeQuery ? (
              <div className="pl-help-search-results" data-testid="help-search-results">
                <div className="pl-help-search-results-header">
                  <h2 className="pl-help-search-results-title">搜索结果</h2>
                  <p className="pl-help-search-results-meta">
                    关键词「{activeQuery}」
                    {searchQuery.isFetching ? " · 搜索中…" : ` · ${searchItems.length} 条`}
                  </p>
                  <button className="pl-btn pl-btn--secondary pl-btn--sm" onClick={clearSearch} type="button">
                    清除搜索
                  </button>
                </div>
                {searchQuery.isError ? <p className="pl-error">手册搜索失败。</p> : null}
                {!searchQuery.isFetching && !searchQuery.isError && searchItems.length === 0 ? (
                  <div className="pl-notice pl-help-search-empty" data-testid="help-search-empty">
                    <p className="m-0">未找到与「{activeQuery}」相关的手册内容。</p>
                    <div className="pl-help-search-empty-actions">
                      <button
                        className="pl-btn pl-btn--secondary pl-btn--sm"
                        onClick={clearSearch}
                        type="button"
                      >
                        清除关键词
                      </button>
                      <Link
                        className="pl-btn pl-btn--secondary pl-btn--sm"
                        to="/help?section=faq-quick-reference"
                        onClick={() => {
                          const next = new URLSearchParams();
                          next.set("section", "faq-quick-reference");
                          setSearchParams(next, { replace: true });
                          setDraftQuery("");
                        }}
                      >
                        查看常见问题速查
                      </Link>
                      <Link
                        className="pl-btn pl-btn--secondary pl-btn--sm"
                        to="/help?section=quick-start"
                        onClick={() => {
                          const next = new URLSearchParams();
                          next.set("section", "quick-start");
                          setSearchParams(next, { replace: true });
                          setDraftQuery("");
                        }}
                      >
                        进入快速上手
                      </Link>
                    </div>
                  </div>
                ) : null}
                <ul className="pl-help-search-result-list">
                  {searchItems.map((item) => (
                    <li className="pl-help-search-result-item" key={`${item.sectionId}-${item.title}`}>
                      <Link
                        className="pl-help-search-result-link"
                        to={`/help?section=${encodeURIComponent(item.sectionId)}`}
                        onClick={() => {
                          const next = new URLSearchParams();
                          next.set("section", item.sectionId);
                          setSearchParams(next, { replace: true });
                          setDraftQuery("");
                        }}
                      >
                        <span className="pl-help-search-result-title">
                          {highlightText(displayTitle(item.title), activeQuery)}
                        </span>
                        <span className="pl-help-search-result-snippet">
                          {highlightText(item.snippet, activeQuery)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              legacySections.map((section) => (
                <section className="pl-help-section" id={section.id} key={section.id}>
                  <MarkdownPreview markdown={section.markdown} />
                </section>
              ))
            )}
          </article>
        </div>
      </div>
    );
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
  const page = pageQuery.data;
  const searchItems = searchQuery.data?.items ?? [];
  const showSearchResults = activeQuery.length > 0;
  const onThisPageHeadings = page ? page.headings.filter((h) => h.id !== page.id || page.headings.length === 1) : [];

  return (
    <div className="pl-help-page">
      <PageHeader
        title="系统手册"
        breadcrumbs={page ? ["系统手册", page.groupTitle] : ["系统手册"]}
        description={nav.headerTitle ?? nav.title}
        badges={
          <>
            <span>无需登录即可查看</span>
            <span>更新时间 {formatUpdatedAt(nav.updatedAt)}</span>
          </>
        }
        actions={
          <Link className="pl-btn pl-btn--secondary pl-btn--sm" to="/overview">
            返回系统概览
          </Link>
        }
      />

      <div className="pl-help-docs-shell">
        {/* Left Column: Search + Grouped Navigation */}
        <aside className="pl-help-sidebar" aria-label="系统手册目录">
          <div className="pl-help-search pl-help-search--with-icon">
            <Search aria-hidden="true" className="pl-help-search-icon size-3.5" />
            <label className="sr-only" htmlFor="help-search-input">
              搜索系统手册
            </label>
            <input
              ref={searchInputRef}
              className="pl-help-search-input pl-help-search-input--docs"
              id="help-search-input"
              placeholder="搜索文档（支持多词）…"
              type="search"
              value={draftQuery}
              onChange={(event) => {
                const value = event.target.value;
                setDraftQuery(value);
                if (!isComposingRef.current) {
                  scheduleSearch(value);
                }
              }}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                isComposingRef.current = false;
                scheduleSearch(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  clearSearch();
                } else if (event.key === "Enter") {
                  if (debounceTimerRef.current !== null) {
                    window.clearTimeout(debounceTimerRef.current);
                  }
                  commitSearch(draftQuery);
                }
              }}
            />
            {!draftQuery ? (
              <kbd className="pl-help-search-kbd" aria-hidden="true">
                /
              </kbd>
            ) : null}
          </div>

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
                            onClick={() => setDraftQuery("")}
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
              onClick={() => setDraftQuery("")}
            >
              <Sparkles aria-hidden="true" className="size-3.5" />
              <span>AI Resources · 机器可读</span>
            </Link>
          </div>
        </aside>

        {/* Center Column: Focused Single Page OR Search Results */}
        <article className="pl-help-main" data-testid="help-content">
          {showSearchResults ? (
            <div className="pl-help-search-results" data-testid="help-search-results">
              <div className="pl-help-search-results-header">
                <h2 className="pl-help-search-results-title">搜索结果</h2>
                <p className="pl-help-search-results-meta">
                  关键词「{activeQuery}」
                  {searchQuery.isFetching ? " · 搜索中…" : ` · ${searchItems.length} 条`}
                </p>
                <button className="pl-btn pl-btn--secondary pl-btn--sm" onClick={clearSearch} type="button">
                  清除搜索
                </button>
              </div>
              {searchQuery.isError ? <p className="pl-error">手册搜索失败。</p> : null}
              {!searchQuery.isFetching && !searchQuery.isError && searchItems.length === 0 ? (
                <div className="pl-notice pl-help-search-empty" data-testid="help-search-empty">
                  <p className="m-0">未找到与「{activeQuery}」相关的手册内容。</p>
                  <div className="pl-help-search-empty-actions">
                    <button
                      className="pl-btn pl-btn--secondary pl-btn--sm"
                      onClick={clearSearch}
                      type="button"
                    >
                      清除关键词
                    </button>
                    <Link
                      className="pl-btn pl-btn--secondary pl-btn--sm"
                      to="/help/faq-quick-reference"
                      onMouseEnter={() => prefetchPage("faq-quick-reference")}
                      onClick={() => setDraftQuery("")}
                    >
                      查看常见问题速查
                    </Link>
                    <Link
                      className="pl-btn pl-btn--secondary pl-btn--sm"
                      to="/help/quick-start"
                      onMouseEnter={() => prefetchPage("quick-start")}
                      onClick={() => setDraftQuery("")}
                    >
                      进入快速上手
                    </Link>
                  </div>
                </div>
              ) : null}
              <ul className="pl-help-search-result-list">
                {searchItems.map((item) => {
                  const targetPage =
                    item.pageId ?? nav.sectionToPage[item.sectionId]?.pageId ?? nav.defaultPageId;
                  const href =
                    item.sectionId && item.sectionId !== targetPage
                      ? `/help/${encodeURIComponent(targetPage)}?section=${encodeURIComponent(item.sectionId)}`
                      : `/help/${encodeURIComponent(targetPage)}`;
                  return (
                    <li className="pl-help-search-result-item" key={`${item.sectionId}-${item.title}`}>
                      <Link
                        className="pl-help-search-result-link"
                        to={href}
                        onMouseEnter={() => prefetchPage(targetPage)}
                        onClick={() => setDraftQuery("")}
                      >
                        <div className="pl-help-search-result-head">
                          <span className="pl-help-search-result-title">
                            {highlightText(displayTitle(item.title), activeQuery)}
                          </span>
                          {item.groupTitle ? (
                            <span className="pl-help-search-result-badge">{item.groupTitle}</span>
                          ) : null}
                        </div>
                        <span className="pl-help-search-result-snippet">
                          {highlightText(item.snippet, activeQuery)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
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
            <div className="pl-help-article-wrap">
              <header className="pl-help-article-header">
                <div className="pl-help-article-meta-row">
                  <span
                    className={`pl-help-article-eyebrow${page.id === "ai-resources" ? " notranslate" : ""}`}
                    translate={page.id === "ai-resources" ? "no" : undefined}
                  >
                    {page.groupTitle}
                  </span>
                  <div className="pl-help-article-actions">
                    {page.id === "ai-resources" ? (
                      <ApiDownloadLink
                        className="pl-help-raw-md-link"
                        href="/api/help/llms.txt"
                        fallbackFilename="llms.txt"
                        failurePrefix="下载 llms.txt 失败"
                      >
                        <Sparkles aria-hidden="true" className="size-3.5" />
                        <span className="notranslate" translate="no">llms.txt</span>
                      </ApiDownloadLink>
                    ) : null}
                    <button
                      type="button"
                      className="pl-help-copy-md-btn"
                      data-testid="help-copy-markdown"
                      onClick={handleCopyMarkdown}
                    >
                      {copiedPage ? (
                        <>
                          <Check aria-hidden="true" className="size-3.5" />
                          <span>已复制 Markdown</span>
                        </>
                      ) : (
                        <>
                          <Copy aria-hidden="true" className="size-3.5" />
                          <span>Copy as Markdown</span>
                        </>
                      )}
                    </button>
                    <a
                      className="pl-help-raw-md-link notranslate"
                      translate="no"
                      href={page.markdownUrl}
                      rel="noopener noreferrer"
                      target="_blank"
                      title="以纯文本 Markdown 打开"
                    >
                      <FileCode2 aria-hidden="true" className="size-3.5" />
                      <span className="notranslate" translate="no">.md</span>
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  </div>
                </div>
                <h2 className="pl-help-article-title" id={page.id}>
                  {page.title}
                </h2>
                {page.description && page.description !== page.title && !(page.descriptionDuplicatesLead ?? computeDescriptionDuplicatesLead(page.markdown, page.description)) ? (
                  <p className="pl-help-article-lead">{page.description}</p>
                ) : null}
                {page.id === "ai-resources" ? (
                  <div className="pl-help-article-source" data-testid="help-ai-source-info">
                    <span>来源</span>
                    <code className="notranslate" translate="no">{nav.sourcePath}</code>
                  </div>
                ) : null}
              </header>

              <div className="pl-help-article-body">
                {pageSections.map((section) => (
                  <section
                    className="pl-help-section"
                    id={section.id === page.id ? undefined : section.id}
                    key={section.id}
                  >
                    <MarkdownPreview
                      markdown={section.markdown}
                      onAnchorClick={handleAnchorClick}
                    />
                  </section>
                ))}
              </div>

              {page.prev || page.next ? (
                <nav className="pl-help-pager" aria-label="上下篇导航">
                  {page.prev ? (
                    <Link
                      className="pl-help-pager-card pl-help-pager-card--prev"
                      to={`/help/${encodeURIComponent(page.prev.id)}`}
                      onMouseEnter={() => prefetchPage(page.prev!.id)}
                    >
                      <span className="pl-help-pager-label">
                        <ChevronLeft aria-hidden="true" className="size-3.5" />
                        上一篇
                      </span>
                      <span className="pl-help-pager-title">{page.prev.title}</span>
                    </Link>
                  ) : (
                    <div />
                  )}
                  {page.next ? (
                    <Link
                      className="pl-help-pager-card pl-help-pager-card--next"
                      to={`/help/${encodeURIComponent(page.next.id)}`}
                      onMouseEnter={() => prefetchPage(page.next!.id)}
                    >
                      <span className="pl-help-pager-label">
                        下一篇
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                      </span>
                      <span className="pl-help-pager-title">{page.next.title}</span>
                    </Link>
                  ) : (
                    <div />
                  )}
                </nav>
              ) : null}
            </div>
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
                        const el = document.getElementById(heading.id);
                        if (el) {
                          el.scrollIntoView({ behavior: "smooth", block: "start" });
                          setActiveAnchor(heading.id);
                        }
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
