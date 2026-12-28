// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HelpCenter } from "../pages/HelpCenter";
import { breadcrumbItems } from "../lib/breadcrumbs";
import type { HelpNavResponse, HelpPage } from "../lib/types";

const MOCK_NAV: HelpNavResponse = {
  id: "system-handbook",
  title: "Lucy WebUI · 系统使用与运维手册",
  sourcePath: "docs/SYSTEM_HANDBOOK.md",
  updatedAt: "2026-12-04T09:00:00.000Z",
  etag: "sha256:test-v2",
  defaultPageId: "quick-start",
  groups: [
    {
      id: "getting-started",
      title: "快速开始",
      items: [
        {
          id: "quick-start",
          title: "快速上手",
          description: "本地启动与最小配置流程。",
          markdownUrl: "/api/help/pages/quick-start.md"
        }
      ]
    },
    {
      id: "ai-resources",
      title: "AI Resources",
      items: [
        {
          id: "ai-resources",
          title: "AI Resources · Agent 文档接入",
          description: "机器可读 Markdown 端点与任务路由表。",
          markdownUrl: "/api/help/pages/ai-resources.md"
        }
      ]
    }
  ],
  sectionToPage: {
    "quick-start": { pageId: "quick-start", anchorId: "quick-start" },
    "local-startup": { pageId: "quick-start", anchorId: "local-startup" },
    "asking-better": { pageId: "asking-better", anchorId: "asking-better" },
    "glossary": { pageId: "glossary", anchorId: "glossary" },
    "ai-resources": { pageId: "ai-resources", anchorId: "ai-resources" }
  },
  legacySectionMap: {
    "198f0630d2": "local-startup"
  }
};

const MOCK_PAGES: Record<string, HelpPage> = {
  "quick-start": {
    id: "quick-start",
    title: "快速上手",
    groupId: "getting-started",
    groupTitle: "快速开始",
    description: "按以下步骤完成本地启动。",
    descriptionDuplicatesLead: true,
    markdown: [
      "## 2. 快速上手",
      "",
      "按以下步骤完成本地启动。",
      "",
      "### 2.2 本地启动",
      "",
      "```bash",
      "npm run dev",
      "```"
    ].join("\n"),
    headings: [
      { id: "quick-start", level: 2, title: "快速上手" },
      { id: "local-startup", level: 3, title: "本地启动" }
    ],
    prev: null,
    next: { id: "ai-resources", title: "AI Resources · Agent 文档接入" },
    canonicalPath: "/help/quick-start",
    markdownUrl: "/api/help/pages/quick-start.md",
    updatedAt: "2026-12-04T09:00:00.000Z",
    etag: "sha256:test-v2"
  },
  "ai-resources": {
    id: "ai-resources",
    title: "AI Resources · Agent 文档接入",
    groupId: "ai-resources",
    groupTitle: "AI Resources",
    description: "机器可读 Markdown 端点与任务路由表。",
    descriptionDuplicatesLead: false,
    markdown: "## AI Resources · Agent 文档接入\n\n使用 `/api/help/llms.txt` 作为入口。",
    headings: [{ id: "ai-resources", level: 2, title: "AI Resources · Agent 文档接入" }],
    prev: { id: "quick-start", title: "快速上手" },
    next: null,
    canonicalPath: "/help/ai-resources",
    markdownUrl: "/api/help/pages/ai-resources.md",
    updatedAt: "2026-12-04T09:00:00.000Z",
    etag: "sha256:test-v2"
  }
};

function renderHelpV2(initialPath = "/help") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/help/nav") {
      return new Response(JSON.stringify({ ok: true, data: MOCK_NAV }), { status: 200 });
    }
    if (url.startsWith("/api/help/pages/")) {
      const id = decodeURIComponent(url.replace("/api/help/pages/", ""));
      const page = MOCK_PAGES[id];
      if (!page) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "ERR_HELP_PAGE_NOT_FOUND", message: "Not found" } }),
          { status: 404 }
        );
      }
      return new Response(JSON.stringify({ ok: true, data: page }), { status: 200 });
    }
    if (url.startsWith("/api/help/search")) {
      const parsed = new URL(url, "http://localhost");
      const q = parsed.searchParams.get("q") ?? "";
      if (q.includes("llms")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              query: q,
              items: [
                {
                  sectionId: "ai-resources",
                  pageId: "ai-resources",
                  groupTitle: "AI Resources",
                  title: "AI Resources · Agent 文档接入",
                  snippet: "使用 /api/help/llms.txt 作为入口。"
                }
              ]
            }
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, data: { query: q, items: [] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "Not found" } }), {
      status: 404
    });
  });

  vi.stubGlobal("fetch", fetchMock);
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = vi.fn();
  }
  window.scrollTo = vi.fn();

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/help" element={<HelpCenter />} />
          <Route path="/help/:pageId" element={<HelpCenter />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );

  return { fetchMock };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("HelpCenter V2 (3-column AI-Native docs)", () => {
  it("renders 3-column layout with grouped sidebar, focused page, copy markdown, pager, and right-rail TOC", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true
    });

    renderHelpV2("/help/quick-start");

    // Page title & Copy as Markdown button
    expect(await screen.findByTestId("help-copy-markdown")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /\.md/i })).toHaveAttribute("href", "/api/help/pages/quick-start.md");

    // QW-1 & QW-4: Header uses 系统手册 breadcrumb, omits sourcePath & llms.txt, leaves return navigation to HelpLayout
    const header = screen.getByTestId("page-header");
    expect(within(header).getByRole("navigation", { name: "面包屑" })).toHaveTextContent("系统手册");
    expect(within(header).getByRole("navigation", { name: "面包屑" })).toHaveTextContent("快速开始");
    expect(within(header).queryByText("系统帮助")).not.toBeInTheDocument();
    expect(within(header).queryByText("docs/SYSTEM_HANDBOOK.md")).not.toBeInTheDocument();
    expect(within(header).queryByRole("link", { name: /llms\.txt/i })).not.toBeInTheDocument();
    expect(within(header).queryByRole("link", { name: "返回系统概览" })).not.toBeInTheDocument();
    expect(breadcrumbItems("/help")).toEqual(["系统手册"]);

    // QW-2: Duplicate leading heading & duplicate lead paragraph are hidden while preserving page anchor
    const article = screen.getByTestId("help-content");
    expect(document.getElementById("quick-start")).toHaveTextContent("快速上手");
    expect(within(article).getAllByRole("heading", { name: /快速上手/ })).toHaveLength(1);
    expect(article.querySelector(".pl-help-article-lead")).toBeNull();
    expect(within(article).getByText("按以下步骤完成本地启动。")).toBeInTheDocument();
    expect(within(article).getByRole("heading", { name: /本地启动/ })).toBeInTheDocument();

    // Copy as Markdown works
    fireEvent.click(screen.getByTestId("help-copy-markdown"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("# 快速上手"));
    });

    // Code block copy button exists
    const copyCodeBtn = screen.getByRole("button", { name: "复制代码" });
    fireEvent.click(copyCodeBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("npm run dev");
    });

    // Right rail "本页目录" shows headings
    const rightToc = screen.getByLabelText("本页目录");
    expect(within(rightToc).getByRole("link", { name: "本地启动" })).toHaveAttribute("href", "#local-startup");

    // Bottom Prev / Next pager navigates to AI Resources
    const nextCard = screen.getByRole("link", { name: /下一篇/ });
    fireEvent.click(nextCard);
    await waitFor(() => {
      expect(document.querySelector(".pl-help-article-title")?.textContent).toBe("AI Resources · Agent 文档接入");
    });

    // QW-4: AI Resources page surfaces sourcePath in article info area & llms.txt in article actions
    const aiSource = await screen.findByTestId("help-ai-source-info");
    expect(within(aiSource).getByText("docs/SYSTEM_HANDBOOK.md")).toHaveAttribute("translate", "no");
    expect(within(article).getByRole("link", { name: /llms\.txt/i })).toHaveAttribute(
      "href",
      "/api/help/llms.txt"
    );
    expect(within(header).queryByRole("link", { name: /llms\.txt/i })).not.toBeInTheDocument();
    expect(article.querySelector(".pl-help-article-lead")).toHaveTextContent(
      "机器可读 Markdown 端点与任务路由表。"
    );
  });

  it("QW-5: shows actionable empty search state without AI Resources and supports clearing search", async () => {
    renderHelpV2("/help/quick-start?q=不存在的词xyz");

    const empty = await screen.findByTestId("help-search-empty");
    expect(empty).toHaveTextContent("未找到与「不存在的词xyz」相关的手册内容。");
    expect(empty).not.toHaveTextContent(/AI Resources/i);
    expect(within(empty).getByRole("link", { name: "查看常见问题速查" })).toHaveAttribute(
      "href",
      "/help/faq-quick-reference"
    );
    expect(within(empty).getByRole("link", { name: "进入快速上手" })).toHaveAttribute(
      "href",
      "/help/quick-start"
    );

    fireEvent.click(within(empty).getByRole("button", { name: "清除关键词" }));
    await waitFor(() => {
      expect(screen.queryByTestId("help-search-results")).not.toBeInTheDocument();
    });
    expect(await screen.findByTestId("help-copy-markdown")).toBeInTheDocument();
  });

  it("clears search when clicking a sidebar page link", async () => {
    renderHelpV2("/help/quick-start?q=llms");

    expect(await screen.findByTestId("help-search-results")).toBeInTheDocument();
    const sidebar = screen.getByLabelText("系统手册目录");
    fireEvent.click(within(sidebar).getByRole("link", { name: "快速上手" }));

    await waitFor(() => {
      expect(screen.queryByTestId("help-search-results")).not.toBeInTheDocument();
    });
    expect(await screen.findByTestId("help-copy-markdown")).toBeInTheDocument();
  });
});

it("starts with a portal without loading a default article", async () => {
  const { fetchMock } = renderHelpV2();
  expect(await screen.findByRole("link", { name: /更好地提问/ })).toHaveAttribute("href", "/help/asking-better");
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/help/pages/"))).toBe(false);
});

it("does not resolve the virtual tools route as an article", async () => {
  const { fetchMock } = renderHelpV2("/help/tools");
  expect(await screen.findByRole("tablist", { name: "选择客户端" })).toBeInTheDocument();
  expect(document.querySelector("select")).toBeNull();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/help/pages/"))).toBe(false);
});

it("prioritizes a valid section over tools and accepts the first section only", async () => {
  renderHelpV2("/help/tools?section=quick-start&section=ai-resources");
  expect(await screen.findByTestId("help-copy-markdown")).toBeInTheDocument();
  expect(document.querySelector(".pl-help-article-title")).toHaveTextContent("快速上手");
});

it("opens a search result with the keyboard without fetching the underlying article", async () => {
  const { fetchMock } = renderHelpV2("/help/quick-start?q=llms");
  const input = await screen.findByLabelText("搜索系统手册");
  await waitFor(() => expect(document.querySelector(".pl-help-search-result-link")).toBeTruthy());
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/help/pages/"))).toBe(false);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(await screen.findByTestId("help-ai-source-info")).toBeInTheDocument();
});

it("waits for composition end and cancels a pending draft after following the sidebar", async () => {
  const { fetchMock } = renderHelpV2("/help/quick-start");
  const input = await screen.findByLabelText("搜索系统手册");
  const searches = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/help/search"));
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "llms" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await new Promise(resolve => setTimeout(resolve, 210));
  expect(searches()).toHaveLength(0);
  fireEvent.compositionEnd(input);
  expect(await screen.findByTestId("help-search-results")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "late" } });
  fireEvent.click(within(screen.getByLabelText("系统手册目录")).getByRole("link", { name: "快速上手" }));
  await new Promise(resolve => setTimeout(resolve, 210));
  expect(searches()).toHaveLength(1);
  expect(screen.getByLabelText("搜索系统手册")).toHaveValue("");
  expect(screen.getByTestId("help-copy-markdown")).toBeInTheDocument();
});

it("does not submit oversized queries or interpret them as zero matches", async () => {
  const { fetchMock } = renderHelpV2("/help?q=" + "x".repeat(81));
  expect(await screen.findByRole("alert")).toHaveTextContent("80");
  expect(screen.queryByTestId("help-search-empty")).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/help/search"))).toBe(false);
});

it("keeps the last client selection free of stale copy feedback", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  const writeText = vi.fn(() => pending);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  renderHelpV2("/help/tools");
  const tablist = await screen.findByRole("tablist", { name: "选择客户端" });
  fireEvent.click(screen.getByRole("button", { name: "复制配置模板" }));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("<LUCY_AGENT_TOKEN>"));
  const cursorTab = within(tablist).getByRole("tab", { name: "Cursor" });
  fireEvent.click(cursorTab);
  resolve();
  await pending;
  expect(cursorTab).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("button", { name: "复制配置模板" })).toBeInTheDocument();
});

it("supports keyboard navigation on client tabs and omits login/updated badges", async () => {
  renderHelpV2("/help/tools");
  const tablist = await screen.findByRole("tablist", { name: "选择客户端" });
  const firstTab = within(tablist).getByRole("tab", { name: "Claude Code" });
  const secondTab = within(tablist).getByRole("tab", { name: "Codex" });
  const lastTab = within(tablist).getByRole("tab", { name: "Java" });

  expect(firstTab).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(firstTab, { key: "ArrowRight" });
  expect(secondTab).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(secondTab, { key: "End" });
  expect(lastTab).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(lastTab, { key: "Home" });
  expect(firstTab).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByText(/无需登录/)).not.toBeInTheDocument();
  expect(screen.queryByText(/更新时间/)).not.toBeInTheDocument();
});
