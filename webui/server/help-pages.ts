import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { helpHeaderFromBrandingState, readBrandingState } from "./branding.js";
import { resolveProjectRoot } from "./project.js";
import {
  cleanSectionTitle,
  HelpDocNotFoundError,
  HelpQueryTooLongError,
  LEGACY_SECTION_IDS,
  parseHelpToc,
  readHelpHandbook,
  resolveHelpAppRoot,
  resolveHelpEntryTitle,
  resolveLegacySectionId,
  type HelpHandbook,
  type HelpSearchItem,
  type HelpSearchResult,
  type HelpTocItem
} from "./help.js";

const HANDBOOK_REL_PATH = "docs/SYSTEM_HANDBOOK.md";
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_RE = /^```/;
const HELP_SEARCH_QUERY_MAX = 80;
const HELP_SEARCH_DEFAULT_LIMIT = 20;
const HELP_SEARCH_SNIPPET_RADIUS = 72;

export class HelpPageNotFoundError extends Error {
  code = "ERR_HELP_PAGE_NOT_FOUND";
  statusCode = 404;

  constructor(pageId: string) {
    super(`Help page "${pageId}" was not found`);
    this.name = "HelpPageNotFoundError";
  }
}

export type HelpPageHeading = {
  id: string;
  level: 2 | 3 | 4;
  title: string;
};

export type HelpPageLink = {
  id: string;
  title: string;
};

export type HelpPage = {
  id: string;
  title: string;
  groupId: string;
  groupTitle: string;
  description: string;
  markdown: string;
  headings: HelpPageHeading[];
  prev: HelpPageLink | null;
  next: HelpPageLink | null;
  canonicalPath: string;
  markdownUrl: string;
  updatedAt: string;
  etag: string;
};

export type HelpNavPageItem = {
  id: string;
  title: string;
  description: string;
  markdownUrl: string;
};

export type HelpNavGroup = {
  id: string;
  title: string;
  items: HelpNavPageItem[];
};

export type HelpSectionTarget = {
  pageId: string;
  anchorId: string;
};

export type HelpNavResponse = {
  id: "system-handbook";
  title: string;
  headerTitle?: string;
  sourcePath: typeof HANDBOOK_REL_PATH;
  updatedAt: string;
  etag: string;
  defaultPageId: string;
  groups: HelpNavGroup[];
  sectionToPage: Record<string, HelpSectionTarget>;
  legacySectionMap: Record<string, string>;
};

export type HelpSearchItemV2 = HelpSearchItem & {
  pageId?: string;
  groupTitle?: string;
};

export type HelpSearchResultV2 = {
  query: string;
  items: HelpSearchItemV2[];
};

type HelpSectionSlice = {
  item: HelpTocItem;
  body: string;
};

type HelpDocsModel = {
  handbook: HelpHandbook;
  nav: HelpNavResponse;
  pagesById: Map<string, HelpPage>;
  orderedPages: HelpPage[];
  searchSlices: Array<{
    sectionId: string;
    pageId: string;
    groupTitle: string;
    title: string;
    body: string;
  }>;
  llmsTxt: string;
  llmsFullTxt: string;
};

type HelpCacheEntry = {
  mtimeMs: number;
  size: number;
  entryTitle: string;
  model: HelpDocsModel;
};

const helpDocsCache = new Map<string, HelpCacheEntry>();

export function clearHelpCacheForTests(): void {
  helpDocsCache.clear();
}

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

function isHelpPeerHeading(line: string): boolean {
  return /^#{2,3}\s+\S/.test(line);
}

export function stripLeadingHandbookPreface(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  if (i >= lines.length || !/^#\s+/.test(lines[i] ?? "")) return markdown;
  i++;

  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;

  if (i + 1 >= lines.length) return markdown;
  const headerLine = lines[i] ?? "";
  const separatorLine = lines[i + 1] ?? "";
  if (!headerLine.includes("|") || !isHelpTableSeparatorLine(separatorLine)) return markdown;

  i += 2;
  while (i < lines.length && (lines[i] ?? "").trim() !== "") {
    if (!(lines[i] ?? "").includes("|")) break;
    i++;
  }

  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;

  if (/^##\s+目录\s*#*\s*$/.test(lines[i] ?? "")) {
    i++;
    while (i < lines.length && !isHelpPeerHeading(lines[i] ?? "")) i++;
    while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  }

  return lines.slice(i).join("\n");
}

function findHeadingOffsets(markdown: string): Array<{ index: number; level: number; title: string }> {
  const matches: Array<{ index: number; level: number; title: string }> = [];
  let offset = 0;
  let inFence = false;
  for (const line of markdown.split(/(\r?\n)/)) {
    if (line === "\n" || line === "\r\n") {
      offset += line.length;
      continue;
    }
    const trimmed = line.trim();
    if (FENCE_RE.test(trimmed)) {
      inFence = !inFence;
    } else if (!inFence) {
      const heading = line.match(HEADING_RE);
      if (heading && (heading[1]?.length ?? 0) >= 2) {
        matches.push({
          index: offset,
          level: heading[1]?.length ?? 2,
          title: (heading[2] ?? "").trim()
        });
      }
    }
    offset += line.length;
  }
  return matches;
}

function splitHandbookSections(markdown: string, toc: HelpTocItem[]): HelpSectionSlice[] {
  if (toc.length === 0) return [];
  const headingOffsets = findHeadingOffsets(markdown);
  const titleToIndex = new Map<string, number>();
  for (const heading of headingOffsets) {
    if (!titleToIndex.has(heading.title)) {
      titleToIndex.set(heading.title, heading.index);
    }
  }

  const slices: HelpSectionSlice[] = [];
  for (let i = 0; i < toc.length; i += 1) {
    const item = toc[i]!;
    const start = titleToIndex.get(item.title);
    if (start === undefined) continue;
    let end = markdown.length;
    for (let j = i + 1; j < toc.length; j += 1) {
      const nextStart = titleToIndex.get(toc[j]!.title);
      if (nextStart !== undefined && nextStart > start) {
        end = nextStart;
        break;
      }
    }
    slices.push({
      item,
      body: markdown.slice(start, end)
    });
  }
  return slices;
}

type GroupBlueprint = {
  id: string;
  title: string;
  pageIds: string[];
};

const HELP_GROUP_BLUEPRINTS: readonly GroupBlueprint[] = [
  {
    id: "getting-started",
    title: "快速开始",
    pageIds: [
      "faq-quick-reference",
      "system-overview",
      "quick-start",
      "onboarding-guide",
      "handbook-baseline"
    ]
  },
  {
    id: "data-semantic",
    title: "数据与语义",
    pageIds: [
      "data-access-connections",
      "semantic-layer",
      "business-wiki",
      "business-skill",
      "semantic-publish",
      "yaml-delivery-standard"
    ]
  },
  {
    id: "ops-governance",
    title: "运行与治理",
    pageIds: [
      "runtime-status-checklist",
      "access-governance",
      "user-portal",
      "role-list-preview",
      "row-level-policy",
      "mcp-session-upstream",
      "quality-evaluation"
    ]
  },
  {
    id: "integration-ref",
    title: "接入与参考",
    pageIds: [
      "mcp-integration",
      "configuration-reference",
      "troubleshooting"
    ]
  },
  {
    id: "ai-resources",
    title: "AI Resources",
    pageIds: ["ai-resources"]
  }
];

export function stripMarkdownForSnippet(value: string): string {
  return value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPageDescription(markdown: string, fallbackTitle: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line) continue;
    if (/^#{1,6}\s+/.test(line)) continue;
    if (line.startsWith("|") || line.startsWith("<!--") || /^-{3,}$/.test(line)) continue;
    const cleaned = stripMarkdownForSnippet(line);
    if (cleaned.length >= 8) {
      return cleaned.length > 140 ? `${cleaned.slice(0, 140)}…` : cleaned;
    }
  }
  return fallbackTitle;
}

function buildAiResourcesMarkdown(
  orderedPages: Array<{ id: string; title: string; groupTitle: string; description: string }>
): string {
  const routerRows = orderedPages
    .filter((p) => p.id !== "ai-resources")
    .map(
      (p) =>
        `| ${p.groupTitle} · ${p.title} | \`/api/help/pages/${p.id}.md\` | ${p.description.replace(/\|/g, "／")} |`
    )
    .join("\n");

  return [
    "## AI Resources · Agent 文档接入",
    "",
    "本页面向需要读取或引用 Lucy 文档的编码工具（Claude Code / Codex / Cursor）与自动化脚本，提供纯文本 Markdown 接口与任务路由表。",
    "",
    "### 机器可读 Markdown 端点",
    "",
    "所有帮助文档均提供免登录、纯文本 Markdown 接口，工具无需解析前端 HTML：",
    "",
    "| 端点 | 用途 | 推荐场景 |",
    "| --- | --- | --- |",
    "| `GET /api/help/llms.txt` | 精简文档索引与任务路由 | 首选入口：先读索引，再定位最小相关页面 |",
    "| `GET /api/help/pages/<pageId>.md` | 单页纯 Markdown 正文 | 读取具体操作指南、配置规范或排障章节 |",
    "| `GET /api/help/llms-full.txt` | 全量帮助文档纯 Markdown 语料 | 仅在跨多章节综合分析时拉取 |",
    "| `GET /api/help/search?q=<keywords>` | 多关键词全文检索 JSON | 快速定位特定错误码、字段名或概念 |",
    "",
    "每页正文顶部也提供「Copy as Markdown」按钮，可一键复制当前页干净的 Markdown 内容。",
    "",
    "### 推荐检索顺序",
    "",
    "1. 先请求 `/api/help/llms.txt` 获取完整页面清单与路由。",
    "2. 挑选 1–2 个最相关的 `/api/help/pages/<pageId>.md` 拉取正文。",
    "3. 仅当单页信息不足以覆盖跨模块问题时，再拉取 `/api/help/llms-full.txt`。",
    "",
    "```http",
    "GET /api/help/llms.txt",
    "GET /api/help/pages/quick-start.md",
    "GET /api/help/llms-full.txt",
    "```",
    "",
    "### 任务路由表（Task Router）",
    "",
    "| 主题 | Markdown 端点 | 摘要 |",
    "| --- | --- | --- |",
    routerRows,
    "",
    "### 查阅规范与边界",
    "",
    "- 核对配置键、CLI 参数或 API 路径时，优先拉取对应 `.md` 页面原文。",
    "- 优先使用 `.md` 路由而非抓取 HTML，完整保留代码块与表格结构。",
    "- `/api/help/llms.txt` 仅作为索引入口，具体口径以目标单页为准。"
  ].join("\n");
}

export function formatHelpPageMarkdown(page: HelpPage): string {
  return (
    [
      `# ${page.title}`,
      "",
      `> ${page.description}`,
      "",
      `Canonical URL: ${page.canonicalPath}`,
      `Markdown URL: ${page.markdownUrl}`,
      `Group: ${page.groupTitle}`,
      `Updated At: ${page.updatedAt}`,
      "",
      page.markdown
    ].join("\n") + "\n"
  );
}

export function buildHelpDocsModel(handbook: HelpHandbook, entryTitle = handbook.title): HelpDocsModel {
  const body = stripLeadingHandbookPreface(handbook.markdown);
  const toc = handbook.toc;
  const slices = splitHandbookSections(body, toc);

  type RawPage = {
    id: string;
    title: string;
    slices: HelpSectionSlice[];
  };

  const rawPages: RawPage[] = [];
  let currentPage: RawPage | null = null;
  let insideFunctionalModules = false;
  let prefacePage: RawPage | null = null;

  for (const slice of slices) {
    const { item } = slice;
    if (item.title === "目录") continue;

    if (item.level === 2) {
      if (item.id === "functional-modules") {
        insideFunctionalModules = true;
        currentPage = null;
        continue;
      }
      insideFunctionalModules = false;
      currentPage = {
        id: item.id,
        title: cleanSectionTitle(item.title),
        slices: [slice]
      };
      rawPages.push(currentPage);
      continue;
    }

    if (item.level === 3 && !currentPage && !insideFunctionalModules) {
      if (!prefacePage) {
        prefacePage = {
          id: item.id,
          title: item.id === "handbook-baseline" ? "文档基线与版本说明" : cleanSectionTitle(item.title),
          slices: []
        };
        rawPages.push(prefacePage);
      }
      prefacePage.slices.push(slice);
      continue;
    }

    if (item.level === 3 && insideFunctionalModules) {
      currentPage = {
        id: item.id,
        title: cleanSectionTitle(item.title),
        slices: [slice]
      };
      rawPages.push(currentPage);
      continue;
    }

    if (currentPage) {
      currentPage.slices.push(slice);
    } else if (prefacePage) {
      prefacePage.slices.push(slice);
    }
  }

  if (rawPages.length === 0) {
    rawPages.push({
      id: "system-overview",
      title: handbook.title,
      slices: [
        {
          item: { id: "system-overview", level: 2, title: handbook.title },
          body: body.trim() || handbook.markdown
        }
      ]
    });
  }

  const rawPageById = new Map(rawPages.map((p) => [p.id, p]));
  const orderedRawPages: Array<RawPage & { groupId: string; groupTitle: string }> = [];
  const usedPageIds = new Set<string>();

  for (const group of HELP_GROUP_BLUEPRINTS) {
    for (const pageId of group.pageIds) {
      const found = rawPageById.get(pageId);
      if (found) {
        orderedRawPages.push({ ...found, groupId: group.id, groupTitle: group.title });
        usedPageIds.add(pageId);
      }
    }
  }
  for (const raw of rawPages) {
    if (!usedPageIds.has(raw.id)) {
      orderedRawPages.push({ ...raw, groupId: "more", groupTitle: "更多章节" });
      usedPageIds.add(raw.id);
    }
  }

  const assembledPages: HelpPage[] = orderedRawPages.map((raw) => {
    const markdown = raw.slices.map((s) => s.body.trim()).filter(Boolean).join("\n\n");
    const headings: HelpPageHeading[] = raw.slices.map((s) => ({
      id: s.item.id,
      level: s.item.level,
      title: cleanSectionTitle(s.item.title)
    }));
    return {
      id: raw.id,
      title: raw.title,
      groupId: raw.groupId,
      groupTitle: raw.groupTitle,
      description: extractPageDescription(markdown, raw.title),
      markdown,
      headings,
      prev: null,
      next: null,
      canonicalPath: `/help/${raw.id}`,
      markdownUrl: `/api/help/pages/${raw.id}.md`,
      updatedAt: handbook.updatedAt,
      etag: handbook.etag
    };
  });

  const aiMarkdown = buildAiResourcesMarkdown(
    assembledPages.map((p) => ({
      id: p.id,
      title: p.title,
      groupTitle: p.groupTitle,
      description: p.description
    }))
  );
  const aiHeadings: HelpPageHeading[] = [
    { id: "ai-resources", level: 2, title: "AI Resources · Agent 文档接入" },
    { id: "ai-markdown-endpoints", level: 3, title: "机器可读 Markdown 端点" },
    { id: "ai-retrieval-order", level: 3, title: "推荐检索顺序" },
    { id: "ai-task-router", level: 3, title: "任务路由表（Task Router）" },
    { id: "ai-guardrails", level: 3, title: "查阅规范与边界" }
  ];
  assembledPages.push({
    id: "ai-resources",
    title: "AI Resources · Agent 文档接入",
    groupId: "ai-resources",
    groupTitle: "AI Resources",
    description: "面向编码工具与自动化脚本的机器可读 Markdown 端点、任务路由表与查阅规范。",
    markdown: aiMarkdown,
    headings: aiHeadings,
    prev: null,
    next: null,
    canonicalPath: "/help/ai-resources",
    markdownUrl: "/api/help/pages/ai-resources.md",
    updatedAt: handbook.updatedAt,
    etag: handbook.etag
  });

  for (let i = 0; i < assembledPages.length; i += 1) {
    const page = assembledPages[i]!;
    const prevPage = assembledPages[i - 1];
    const nextPage = assembledPages[i + 1];
    page.prev = prevPage ? { id: prevPage.id, title: prevPage.title } : null;
    page.next = nextPage ? { id: nextPage.id, title: nextPage.title } : null;
  }

  const groupMap = new Map<string, HelpNavGroup>();
  for (const page of assembledPages) {
    let group = groupMap.get(page.groupId);
    if (!group) {
      group = { id: page.groupId, title: page.groupTitle, items: [] };
      groupMap.set(page.groupId, group);
    }
    group.items.push({
      id: page.id,
      title: page.title,
      description: page.description,
      markdownUrl: page.markdownUrl
    });
  }
  const groups = Array.from(groupMap.values());

  const sectionToPage: Record<string, HelpSectionTarget> = {};
  for (const page of assembledPages) {
    sectionToPage[page.id] = { pageId: page.id, anchorId: page.id };
    for (const heading of page.headings) {
      sectionToPage[heading.id] = { pageId: page.id, anchorId: heading.id };
    }
  }
  const firstModulePage =
    assembledPages.find((p) => p.id === "runtime-status-checklist") ?? assembledPages[0];
  if (firstModulePage && !sectionToPage["functional-modules"]) {
    sectionToPage["functional-modules"] = {
      pageId: firstModulePage.id,
      anchorId: firstModulePage.id
    };
  }

  const searchSlices: HelpDocsModel["searchSlices"] = [];
  for (const raw of orderedRawPages) {
    for (const slice of raw.slices) {
      searchSlices.push({
        sectionId: slice.item.id,
        pageId: raw.id,
        groupTitle: raw.groupTitle,
        title: slice.item.title,
        body: slice.body
      });
    }
  }
  searchSlices.push({
    sectionId: "ai-resources",
    pageId: "ai-resources",
    groupTitle: "AI Resources",
    title: "AI Resources · Agent 文档接入",
    body: aiMarkdown
  });

  const pagesById = new Map(assembledPages.map((p) => [p.id, p]));
  const defaultPageId =
    (pagesById.has("faq-quick-reference") ? "faq-quick-reference" : assembledPages[0]?.id) ??
    "system-overview";

  const nav: HelpNavResponse = {
    id: "system-handbook",
    title: entryTitle,
    sourcePath: handbook.sourcePath,
    updatedAt: handbook.updatedAt,
    etag: handbook.etag,
    defaultPageId,
    groups,
    sectionToPage,
    legacySectionMap: { ...LEGACY_SECTION_IDS }
  };

  const llmsLines: string[] = [
    `# ${entryTitle}`,
    "",
    "> 系统使用、治理与 MCP 接入文档索引（机器可读入口）。",
    "",
    "## Retrieval Order",
    "- Index: /api/help/llms.txt",
    "- Per-page Markdown: /api/help/pages/<pageId>.md",
    "- Full corpus: /api/help/llms-full.txt",
    ""
  ];
  for (const group of groups) {
    llmsLines.push(`## ${group.title}`);
    for (const item of group.items) {
      llmsLines.push(`- [${item.title}](${item.markdownUrl}): ${item.description}`);
    }
    llmsLines.push("");
  }
  const llmsTxt = `${llmsLines.join("\n").trim()}\n`;

  const llmsFullTxt = assembledPages
    .map((page) => formatHelpPageMarkdown(page))
    .join("\n\n---\n\n");

  return {
    handbook,
    nav,
    pagesById,
    orderedPages: assembledPages,
    searchSlices,
    llmsTxt,
    llmsFullTxt
  };
}

async function readHelpDocsModel(appRoot = resolveHelpAppRoot()): Promise<HelpDocsModel> {
  const target = path.resolve(appRoot, HANDBOOK_REL_PATH);
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new HelpDocNotFoundError();
    }
    throw error;
  }

  const entryTitle = await resolveHelpEntryTitle();
  const cached = helpDocsCache.get(target);
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size && cached.entryTitle === entryTitle) {
    return cached.model;
  }

  const handbook = await readHelpHandbook(appRoot);
  const etag = `sha256:${createHash("sha256").update(`${handbook.etag}\0${entryTitle}`).digest("hex")}`;
  const titled = { ...handbook, title: entryTitle, etag };
  const model = buildHelpDocsModel(titled, entryTitle);
  helpDocsCache.set(target, { mtimeMs: info.mtimeMs, size: info.size, entryTitle, model });
  return model;
}

export async function readHelpHandbookCached(appRoot = resolveHelpAppRoot()): Promise<HelpHandbook> {
  const model = await readHelpDocsModel(appRoot);
  return model.handbook;
}

export async function readHelpNav(appRoot = resolveHelpAppRoot()): Promise<HelpNavResponse> {
  const model = await readHelpDocsModel(appRoot);
  return model.nav;
}

export async function readHelpPage(
  pageId: string,
  appRoot = resolveHelpAppRoot()
): Promise<HelpPage> {
  const model = await readHelpDocsModel(appRoot);
  const direct = model.pagesById.get(pageId);
  if (direct) return direct;
  const resolvedLegacy = resolveLegacySectionId(pageId);
  const target = model.nav.sectionToPage[resolvedLegacy] ?? model.nav.sectionToPage[pageId];
  if (target) {
    const mapped = model.pagesById.get(target.pageId);
    if (mapped) return mapped;
  }
  throw new HelpPageNotFoundError(pageId);
}

export async function readHelpPageMarkdown(
  pageId: string,
  appRoot = resolveHelpAppRoot()
): Promise<{ page: HelpPage; markdown: string }> {
  const page = await readHelpPage(pageId, appRoot);
  return { page, markdown: formatHelpPageMarkdown(page) };
}

export async function withHelpBrandingHeader<T extends { headerTitle?: string; etag: string }>(
  data: T
): Promise<T> {
  try {
    const projectRoot = await resolveProjectRoot();
    const state = await readBrandingState(projectRoot);
    // ETag is an HTTP header: keep the branding suffix ASCII-only. Raw
    // productTitle may contain spaces or non-Latin-1 characters and would
    // make /help return 500 (ERR_INVALID_CHAR).
    const brandStamp = createHash("sha256")
      .update(`${state.status}\0${state.view.productTitle}`)
      .digest("hex")
      .slice(0, 16);
    return {
      ...data,
      headerTitle: helpHeaderFromBrandingState(state),
      etag: `${data.etag}:branding:${state.status}:${brandStamp}`
    };
  } catch {
    return { ...data, headerTitle: "系统使用与运维手册" };
  }
}

async function brandingIndexIntro(): Promise<string> {
  try {
    const projectRoot = await resolveProjectRoot();
    const state = await readBrandingState(projectRoot);
    if (state.status === "corrupted" || state.status === "unreadable") {
      return "系统使用、治理与 MCP 接入文档索引（机器可读入口）。";
    }
    return `${state.view.productTitle} · 系统使用、治理与 MCP 接入文档索引（机器可读入口）。`;
  } catch {
    return "系统使用、治理与 MCP 接入文档索引（机器可读入口）。";
  }
}

export async function readHelpLlmsTxt(
  appRoot = resolveHelpAppRoot()
): Promise<{ text: string; etag: string }> {
  const model = await readHelpDocsModel(appRoot);
  const intro = await brandingIndexIntro();
  const text = model.llmsTxt.replace(
    /^> .+$/m,
    `> ${intro}`
  );
  return { text, etag: `${model.handbook.etag}:branding` };
}

export async function readHelpLlmsFullTxt(
  appRoot = resolveHelpAppRoot()
): Promise<{ text: string; etag: string }> {
  const model = await readHelpDocsModel(appRoot);
  return { text: model.llmsFullTxt, etag: model.handbook.etag };
}

function countOccurrences(haystackLower: string, needleLower: string): number {
  if (!needleLower) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor < haystackLower.length) {
    const index = haystackLower.indexOf(needleLower, cursor);
    if (index === -1) break;
    count += 1;
    cursor = index + needleLower.length;
  }
  return count;
}

function buildCleanSnippet(body: string, query: string, tokens: string[]): string {
  const cleaned = stripMarkdownForSnippet(body);
  const lower = cleaned.toLowerCase();
  const phrase = query.toLowerCase();
  let index = lower.indexOf(phrase);
  let matchLen = phrase.length;
  if (index === -1) {
    for (const token of tokens) {
      const pos = lower.indexOf(token);
      if (pos !== -1 && (index === -1 || pos < index)) {
        index = pos;
        matchLen = token.length;
      }
    }
  }
  if (index === -1) {
    return cleaned.slice(0, HELP_SEARCH_SNIPPET_RADIUS * 2);
  }
  const start = Math.max(0, index - HELP_SEARCH_SNIPPET_RADIUS);
  const end = Math.min(cleaned.length, index + matchLen + HELP_SEARCH_SNIPPET_RADIUS);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < cleaned.length ? "…" : "";
  return `${prefix}${cleaned.slice(start, end)}${suffix}`;
}

export function searchHelpSlicesV2(
  slices: Array<{ sectionId: string; title: string; body: string; pageId?: string; groupTitle?: string }>,
  query: string,
  options?: { limit?: number }
): HelpSearchResultV2 {
  const trimmed = query.trim();
  if (trimmed.length > HELP_SEARCH_QUERY_MAX) {
    throw new HelpQueryTooLongError();
  }
  if (!trimmed) {
    return { query: "", items: [] };
  }

  const limit = Math.max(1, Math.min(options?.limit ?? HELP_SEARCH_DEFAULT_LIMIT, 50));
  const phrase = trimmed.toLowerCase();
  const tokens = phrase.split(/\s+/).filter(Boolean);
  const ranked: Array<
    HelpSearchItemV2 & {
      titleExact: boolean;
      titleAllTokens: boolean;
      phraseHit: boolean;
      hits: number;
      firstIndex: number;
    }
  > = [];

  for (const slice of slices) {
    const titleLower = slice.title.toLowerCase();
    const bodyLower = slice.body.toLowerCase();
    const combinedLower = `${titleLower}\n${bodyLower}`;

    if (!tokens.every((token) => combinedLower.includes(token))) continue;

    const titleExact = titleLower.includes(phrase);
    const titleAllTokens = tokens.every((token) => titleLower.includes(token));
    const phraseHit = bodyLower.includes(phrase) || titleExact;
    let bodyHits = 0;
    let firstIndex = Number.MAX_SAFE_INTEGER;
    for (const token of tokens) {
      bodyHits += countOccurrences(bodyLower, token);
      const idx = bodyLower.indexOf(token);
      if (idx !== -1 && idx < firstIndex) firstIndex = idx;
    }

    ranked.push({
      sectionId: slice.sectionId,
      title: slice.title,
      snippet: buildCleanSnippet(slice.body, trimmed, tokens),
      ...(slice.pageId ? { pageId: slice.pageId } : {}),
      ...(slice.groupTitle ? { groupTitle: slice.groupTitle } : {}),
      titleExact,
      titleAllTokens,
      phraseHit,
      hits: bodyHits + (titleExact ? 20 : titleAllTokens ? 12 : 0) + (phraseHit ? 5 : 0),
      firstIndex: titleExact || titleAllTokens ? -1 : firstIndex
    });
  }

  ranked.sort((a, b) => {
    if (a.titleExact !== b.titleExact) return a.titleExact ? -1 : 1;
    if (a.titleAllTokens !== b.titleAllTokens) return a.titleAllTokens ? -1 : 1;
    if (a.phraseHit !== b.phraseHit) return a.phraseHit ? -1 : 1;
    if (b.hits !== a.hits) return b.hits - a.hits;
    if (a.firstIndex !== b.firstIndex) return a.firstIndex - b.firstIndex;
    return a.sectionId.localeCompare(b.sectionId);
  });

  return {
    query: trimmed,
    items: ranked.slice(0, limit).map(({ sectionId, title, snippet, pageId, groupTitle }) => ({
      sectionId,
      title,
      snippet,
      ...(pageId ? { pageId } : {}),
      ...(groupTitle ? { groupTitle } : {})
    }))
  };
}

export async function searchHelpHandbookV2(
  query: string,
  options?: { limit?: number; appRoot?: string }
): Promise<HelpSearchResultV2> {
  const trimmed = query.trim();
  if (trimmed.length > HELP_SEARCH_QUERY_MAX) {
    throw new HelpQueryTooLongError();
  }
  if (!trimmed) {
    return { query: "", items: [] };
  }
  const model = await readHelpDocsModel(options?.appRoot);
  return searchHelpSlicesV2(model.searchSlices, query, { limit: options?.limit });
}

export function searchHelpMarkdownV2(
  markdown: string,
  query: string,
  options?: { limit?: number }
): HelpSearchResult {
  const trimmed = query.trim();
  if (trimmed.length > HELP_SEARCH_QUERY_MAX) {
    throw new HelpQueryTooLongError();
  }
  if (!trimmed) {
    return { query: "", items: [] };
  }
  const toc = parseHelpToc(markdown);
  const slices = splitHandbookSections(markdown, toc).map((s) => ({
    sectionId: s.item.id,
    title: s.item.title,
    body: s.body
  }));
  return searchHelpSlicesV2(slices, query, options);
}
