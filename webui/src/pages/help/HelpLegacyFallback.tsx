import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/PageHeader";
import { MarkdownPreview } from "../../components/MarkdownPreview";
import type { HelpHandbook, HelpTocItem } from "../../lib/types";
import { displayTitle, formatUpdatedAt } from "./helpLabels";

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

export function HelpLegacyFallback({ handbook, resolvedLegacySection, activeQuery, field, results, unknown, retry }: {
  handbook: HelpHandbook;
  resolvedLegacySection: string;
  activeQuery: string;
  field: ReactNode;
  results: ReactNode;
  unknown: boolean;
  retry: () => void;
}) {
  const legacySections = useMemo(() => splitLegacyHandbook(handbook.markdown, handbook.toc), [handbook]);
  const renderedIds = new Set(legacySections.map((s) => s.id));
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
      />
      <div className="pl-notice">导航暂不可用，正在显示整本手册。 <button type="button" className="pl-inline-link" onClick={retry}>重试导航</button></div>
      <div className="pl-help-layout">
        <aside className="pl-help-toc" aria-label="系统手册目录">
          {field}
          <div className="pl-help-toc-title">目录</div>
          <nav className="grid gap-1">
            {visibleLegacyToc.map((item) => (
              <Link
                aria-current={resolvedLegacySection === item.id ? "location" : undefined}
                className={`pl-help-toc-link pl-help-toc-link--level-${item.level}`}
                key={item.id}
                to={`/help?section=${encodeURIComponent(item.id)}`}
              >
                {displayTitle(item.title)}
              </Link>
            ))}
          </nav>
        </aside>
        <article className="pl-help-content" data-testid="help-content">
          {!activeQuery && unknown &&
            <p className="pl-notice" role="status">未找到指定章节，请从整本目录重新选择。</p>}
          {activeQuery ? results : (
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
