/**
 * Tiny, dependency-free Markdown renderer for Wiki & Help Center.
 *
 * Scope:
 *   - H1-H6 headings with stable anchor ids
 *   - paragraphs & horizontal rules
 *   - unordered and ordered lists (including 1-level nested lists)
 *   - bold, italic, inline code
 *   - fenced code blocks with language badge & one-click copy
 *   - blockquotes
 *   - links (with optional internal anchor click interception)
 *   - GFM pipe tables
 *
 * Source markdown is split into lines first; each block is then re-joined
 * to escaped HTML with a small tag whitelist.
 */
import { memo, useCallback, useMemo, type MouseEvent } from "react";
import { copyTextWithToast } from "../lib/clipboard";
import { ensureUniqueHeadingId, slugifyHeading } from "../lib/wiki";
import { HelpDiagram, isSupportedHelpDiagram, type HelpDiagramId } from "./HelpDiagram";

type TableAlignment = "left" | "center" | "right";

type ListItem = {
  text: string;
  children?: { ordered: boolean; items: string[] };
};

type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "code"; language: string | null; text: string }
  | { kind: "quote"; text: string }
  | { kind: "table"; headers: string[]; alignments: TableAlignment[]; rows: string[][] };

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const FENCE_RE = /^```(\S+)?\s*$/;
const UL_ITEM_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_ITEM_RE = /^(\s*)\d+\.\s+(.*)$/;
const QUOTE_RE = /^>\s?(.*)$/;
const HR_RE = /^-{3,}$|^\*{3,}$$/;

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function markdownAnchorId(text: string): string {
  return slugifyHeading(text);
}

function renderInline(text: string): string {
  let safe = escapeHtml(text);
  const codePlaceholders: string[] = [];
  // Inline code first (before bold/italic) so underscores inside config keys
  // such as LUCY_AGENT_TOKEN stay literal.
  safe = safe.replace(/`([^`]+)`/g, (_match, code: string) => {
    const token = `\u0000CODE${codePlaceholders.length}\u0000`;
    codePlaceholders.push(`<code class="notranslate" translate="no">${code}</code>`);
    return token;
  });
  // Bold: **text** or __text__
  safe = safe.replace(/\*\*([^*]+)\*\*/g, (_match, body: string) => `<strong>${body}</strong>`);
  safe = safe.replace(/__([^_]+)__/g, (_match, body: string) => `<strong>${body}</strong>`);
  // Italic: *text* or _text_ (skip when adjacent to a closing tag boundary)
  safe = safe.replace(
    /(^|[^*])\*([^*\n]+)\*(?!\*)/g,
    (_match, prefix: string, body: string) => `${prefix}<em>${body}</em>`
  );
  safe = safe.replace(
    /(^|[^_])_([^_\n]+)_(?!_)/g,
    (_match, prefix: string, body: string) => `${prefix}<em>${body}</em>`
  );
  // Links: [text](url) — only allow http(s) and relative paths to avoid javascript: etc.
  safe = safe.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, url: string) => {
    const cleaned = url.trim();
    if (/^(https?:|\/|#|\?)/i.test(cleaned) || /^[a-zA-Z0-9_./-]+$/.test(cleaned)) {
      const href = escapeHtml(cleaned);
      if (/^(#|\?)/.test(cleaned)) {
        return `<a href="${href}">${label}</a>`;
      }
      return `<a href="${href}" rel="noopener noreferrer" target="_blank">${label}</a>`;
    }
    return label;
  });
  return safe.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codePlaceholders[Number(index)] ?? "");
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && trimmed.length > 0;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|")) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function parseTableAlignment(cell: string): TableAlignment {
  const trimmed = cell.trim();
  if (trimmed.startsWith(":") && trimmed.endsWith(":")) return "center";
  if (trimmed.endsWith(":")) return "right";
  return "left";
}

function normalizeTableRow(cells: string[], width: number): string[] {
  if (cells.length === width) return cells;
  if (cells.length > width) return cells.slice(0, width);
  return [...cells, ...Array.from({ length: width - cells.length }, () => "")];
}

function tryParseTable(lines: string[], startIndex: number): { block: Block; nextIndex: number } | null {
  const headerLine = lines[startIndex] ?? "";
  const separatorLine = lines[startIndex + 1] ?? "";
  if (!isTableRow(headerLine) || !isTableRow(separatorLine)) {
    return null;
  }
  const headers = splitTableRow(headerLine);
  const separators = splitTableRow(separatorLine);
  if (headers.length === 0 || !isTableSeparator(separators)) {
    return null;
  }

  const width = headers.length;
  const alignments = normalizeTableRow(separators, width).map(parseTableAlignment);
  const rows: string[][] = [];
  let i = startIndex + 2;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || !isTableRow(line)) {
      break;
    }
    rows.push(normalizeTableRow(splitTableRow(line), width));
    i += 1;
  }

  return {
    block: {
      kind: "table",
      headers,
      alignments,
      rows
    },
    nextIndex: i
  };
}

function alignStyle(align: TableAlignment): string {
  return align === "left" ? "" : ` style="text-align: ${align}"`;
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  let buffer: string[] = [];
  let listItems: ListItem[] | null = null;
  let listOrdered: boolean | null = null;
  let quoteBuffer: string[] | null = null;
  let codeBuffer: string[] | null = null;
  let codeLanguage: string | null = null;

  function flushParagraph() {
    if (buffer.length === 0) {
      return;
    }
    const text = buffer.join(" ").trim();
    if (text) {
      blocks.push({ kind: "paragraph", text });
    }
    buffer = [];
  }
  function flushList() {
    if (listItems && listItems.length > 0) {
      blocks.push({ kind: "list", ordered: listOrdered === true, items: listItems });
    }
    listItems = null;
    listOrdered = null;
  }
  function flushQuote() {
    if (quoteBuffer && quoteBuffer.length > 0) {
      blocks.push({ kind: "quote", text: quoteBuffer.join(" ") });
    }
    quoteBuffer = null;
  }
  function flushCode() {
    if (codeBuffer !== null) {
      blocks.push({ kind: "code", language: codeLanguage, text: codeBuffer.join("\n") });
    }
    codeBuffer = null;
    codeLanguage = null;
  }

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = line.match(FENCE_RE);
    if (codeBuffer !== null) {
      if (fence) {
        flushCode();
      } else {
        codeBuffer.push(line);
      }
      i += 1;
      continue;
    }
    if (fence) {
      flushParagraph();
      flushList();
      flushQuote();
      codeBuffer = [];
      codeLanguage = fence[1] ?? null;
      i += 1;
      continue;
    }
    if (HR_RE.test(line.trim())) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push({ kind: "paragraph", text: "---" });
      i += 1;
      continue;
    }
    const heading = line.match(HEADING_RE);
    if (heading) {
      flushParagraph();
      flushList();
      flushQuote();
      const hashes = heading[1] ?? "";
      const text = heading[2] ?? "";
      const level = Math.min(hashes.length, 6) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: "heading", level, text });
      i += 1;
      continue;
    }
    const table = tryParseTable(lines, i);
    if (table) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push(table.block);
      i = table.nextIndex;
      continue;
    }
    const ul = line.match(UL_ITEM_RE);
    const ol = line.match(OL_ITEM_RE);
    if (ul || ol) {
      flushParagraph();
      flushQuote();
      const indent = (ul?.[1] ?? ol?.[1] ?? "").length;
      const ordered = Boolean(ol);
      const itemText = ((ul?.[2] ?? ol?.[2]) ?? "").trim();

      if (indent >= 2 && listItems && listItems.length > 0) {
        const parent = listItems[listItems.length - 1]!;
        if (!parent.children) {
          parent.children = { ordered, items: [] };
        }
        parent.children.items.push(itemText);
      } else {
        if (listOrdered !== ordered) {
          flushList();
          listItems = [];
          listOrdered = ordered;
        } else if (!listItems) {
          listItems = [];
          listOrdered = ordered;
        }
        listItems?.push({ text: itemText });
      }
      i += 1;
      continue;
    }
    const quote = line.match(QUOTE_RE);
    if (quote) {
      flushParagraph();
      flushList();
      if (!quoteBuffer) {
        quoteBuffer = [];
      }
      quoteBuffer.push((quote[1] ?? "").trim());
      i += 1;
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      flushQuote();
      i += 1;
      continue;
    }
    flushList();
    flushQuote();
    buffer.push(line);
    i += 1;
  }
  flushParagraph();
  flushList();
  flushQuote();
  flushCode();
  return blocks;
}

function renderBlocks(blocks: Block[], usedIds = new Set<string>()): string {
  const out: string[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case "heading": {
        const id = ensureUniqueHeadingId(markdownAnchorId(block.text), usedIds);
        const idAttr = id ? ` id="${escapeHtml(id)}"` : "";
        out.push(`<h${block.level}${idAttr}>${renderInline(block.text)}</h${block.level}>`);
        break;
      }
      case "paragraph": {
        if (block.text === "---") {
          out.push("<hr />");
        } else {
          out.push(`<p>${renderInline(block.text)}</p>`);
        }
        break;
      }
      case "list": {
        const tag = block.ordered ? "ol" : "ul";
        const items = block.items
          .map((item) => {
            if (item.children && item.children.items.length > 0) {
              const childTag = item.children.ordered ? "ol" : "ul";
              const childHtml = item.children.items
                .map((child) => `<li>${renderInline(child)}</li>`)
                .join("");
              return `<li>${renderInline(item.text)}<${childTag}>${childHtml}</${childTag}></li>`;
            }
            return `<li>${renderInline(item.text)}</li>`;
          })
          .join("");
        out.push(`<${tag}>${items}</${tag}>`);
        break;
      }
      case "code": {
        const langLabel = block.language ? escapeHtml(block.language) : "text";
        const langAttr = block.language ? ` data-lang="${escapeHtml(block.language)}"` : "";
        out.push(
          `<div class="pl-code-block">` +
            `<div class="pl-code-block-header">` +
            `<span class="pl-code-block-lang notranslate" translate="no">${langLabel}</span>` +
            `<button type="button" class="pl-code-copy-btn" data-copy-code="true" aria-label="复制代码">复制</button>` +
            `</div>` +
            `<pre${langAttr} class="notranslate" translate="no"><code class="notranslate" translate="no">${escapeHtml(block.text)}</code></pre>` +
            `</div>`
        );
        break;
      }
      case "quote": {
        out.push(`<blockquote><p>${renderInline(block.text)}</p></blockquote>`);
        break;
      }
      case "table": {
        const headers = block.headers
          .map(
            (header, index) =>
              `<th scope="col"${alignStyle(block.alignments[index] ?? "left")}>${renderInline(header)}</th>`
          )
          .join("");
        const rows = block.rows
          .map((row) => {
            const cells = row
              .map(
                (cell, index) =>
                  `<td${alignStyle(block.alignments[index] ?? "left")}>${renderInline(cell)}</td>`
              )
              .join("");
            return `<tr>${cells}</tr>`;
          })
          .join("");
        out.push(
          `<div class="pl-markdown-table-wrap"><table class="pl-markdown-table notranslate" translate="no"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></div>`
        );
        break;
      }
    }
  }
  return out.join("");
}

type RenderedSegment =
  | { kind: "html"; html: string }
  | { kind: "diagram"; id: HelpDiagramId; fallbackText: string };

function extractSupportedDiagramId(block: Block): HelpDiagramId | null {
  if (block.kind !== "code" || !block.language?.startsWith("diagram:")) {
    return null;
  }
  const id = block.language.slice("diagram:".length).trim();
  return isSupportedHelpDiagram(id) ? id : null;
}

function buildRenderedSegments(blocks: Block[]): RenderedSegment[] {
  const segments: RenderedSegment[] = [];
  const usedIds = new Set<string>();
  let htmlChunk: Block[] = [];

  const flushHtmlChunk = () => {
    if (htmlChunk.length === 0) return;
    const html = renderBlocks(htmlChunk, usedIds);
    if (html) {
      segments.push({ kind: "html", html });
    }
    htmlChunk = [];
  };

  for (const block of blocks) {
    const diagramId = extractSupportedDiagramId(block);
    if (diagramId && block.kind === "code") {
      flushHtmlChunk();
      segments.push({ kind: "diagram", id: diagramId, fallbackText: block.text });
    } else {
      htmlChunk.push(block);
    }
  }
  flushHtmlChunk();
  return segments;
}

type Props = {
  markdown: string;
  hideLeadingHeading?: string;
  onAnchorClick?: (anchorId: string, event: MouseEvent<HTMLDivElement>) => void;
};

/**
 * Render Markdown to a small escaped HTML whitelist, then inject the
 * generated string. Scripts / iframes / style tags are never produced.
 * Whitelisted `diagram:*` code fences render as declarative React/SVG diagrams.
 */
export const MarkdownPreview = memo(function MarkdownPreview({
  markdown,
  hideLeadingHeading,
  onAnchorClick
}: Props) {
  const segments = useMemo(() => {
    const blocks = parseBlocks(markdown);
    const leading = blocks[0];
    const shouldHideLeading =
      Boolean(hideLeadingHeading?.trim()) &&
      leading?.kind === "heading" &&
      leading.level === 1 &&
      leading.text.trim() === hideLeadingHeading?.trim();
    return buildRenderedSegments(shouldHideLeading ? blocks.slice(1) : blocks);
  }, [markdown, hideLeadingHeading]);

  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const copyBtn = target.closest<HTMLButtonElement>("button[data-copy-code='true']");
      if (copyBtn) {
        const codeEl = copyBtn.closest(".pl-code-block")?.querySelector("pre code");
        const text = codeEl?.textContent ?? "";
        if (text) {
          void copyTextWithToast(text).then((ok) => {
            if (!ok) return;
            copyBtn.textContent = "已复制";
            copyBtn.dataset.copied = "true";
            window.setTimeout(() => {
              copyBtn.textContent = "复制";
              delete copyBtn.dataset.copied;
            }, 1800);
          });
        }
        return;
      }

      if (onAnchorClick) {
        const link = target.closest<HTMLAnchorElement>("a[href^='#']");
        if (link) {
          const href = link.getAttribute("href") ?? "";
          const anchorId = href.replace(/^#/, "");
          if (anchorId) {
            onAnchorClick(anchorId, event);
          }
        }
      }
    },
    [onAnchorClick]
  );

  if (segments.length === 1 && segments[0]?.kind === "html") {
    return (
      <div
        className="pl-markdown-preview"
        data-testid="wiki-markdown-preview"
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: segments[0].html }}
      />
    );
  }

  return (
    <div
      className="pl-markdown-preview"
      data-testid="wiki-markdown-preview"
      onClick={handleClick}
    >
      {segments.map((segment, index) =>
        segment.kind === "diagram" ? (
          <HelpDiagram key={`${segment.id}-${index}`} id={segment.id} fallbackText={segment.fallbackText} />
        ) : (
          <div key={`html-${index}`} dangerouslySetInnerHTML={{ __html: segment.html }} />
        )
      )}
    </div>
  );
});
