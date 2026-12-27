import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, FileCode2, Sparkles } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { ApiDownloadLink } from "../../components/ApiDownloadLink";
import { MarkdownPreview } from "../../components/MarkdownPreview";
import { copyTextWithToast } from "../../lib/clipboard";
import { computeDescriptionDuplicatesLead } from "../../../shared/help-text";
import type { HelpNavResponse, HelpPage } from "../../lib/types";
import type { PageSection } from "../HelpCenter";
import { NextSteps, Troubleshooting } from "./HelpHomePortal";

export function HelpArticleView({ page, nav, missingAnchor, pageSections, handleAnchorClick, prefetchPage }: {
  page: HelpPage;
  nav: HelpNavResponse;
  missingAnchor: boolean;
  pageSections: PageSection[];
  handleAnchorClick: (id: string, event: MouseEvent<HTMLDivElement>) => void;
  prefetchPage: (id: string) => void;
}) {
  const location = useLocation();
  const [copiedPage, setCopiedPage] = useState(false);

  const copyGeneration = useRef(0);
  useEffect(() => {
    setCopiedPage(false);
    return () => { copyGeneration.current++; };
  }, [location.key]);

  const handleCopyMarkdown = useCallback(() => {
    const payload = [
      `# ${page.title}`,
      "",
      `> ${page.description}`,
      "",
      `Source: ${page.markdownUrl}`,
      "",
      page.markdown
    ].join("\n");
    const generation = ++copyGeneration.current;
    void copyTextWithToast(payload).then((ok) => {
      if (!ok || generation !== copyGeneration.current) return;
      setCopiedPage(true);
      window.setTimeout(() => { if (generation === copyGeneration.current) setCopiedPage(false); }, 2000);
    });
  }, [page]);

  return (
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
                  <span translate="no" className="notranslate">Copy as Markdown</span>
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

      {missingAnchor && <div role="status" className="pl-notice">该位置不存在。 <Link to={`/help/${page.id}`}>回到文章顶部</Link></div>}
      {page.id === "troubleshooting" && <Troubleshooting key={location.key} nav={nav} />}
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

      <NextSteps nav={nav} page={page} />
      {page.prev || page.next ? (
        <nav className="pl-help-pager" aria-label="上下篇导航">
          {page.prev ? (
            <Link
              className="pl-help-pager-card pl-help-pager-card--prev"
              to={`/help/${encodeURIComponent(page.prev.id)}`}
              onMouseEnter={() => prefetchPage(page.prev!.id)}
              onFocus={() => prefetchPage(page.prev!.id)}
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
              onFocus={() => prefetchPage(page.next!.id)}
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
  );
}
