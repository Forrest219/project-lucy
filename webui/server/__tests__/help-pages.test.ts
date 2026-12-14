import { afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildServer } from "../index.js";
import {
  clearHelpCacheForTests,
  readHelpLlmsFullTxt,
  readHelpLlmsTxt,
  readHelpNav,
  readHelpPage,
  readHelpPageMarkdown,
  searchHelpHandbookV2,
  stripMarkdownForSnippet
} from "../help-pages.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

afterEach(() => {
  clearHelpCacheForTests();
});

describe("Help pages & AI-Native endpoints", () => {
  it("builds grouped navigation and splits §3 modules into focused pages plus ai-resources", async () => {
    const nav = await readHelpNav(REPO_ROOT);

    expect(nav.groups.map((g) => g.id)).toEqual([
      "getting-started",
      "data-semantic",
      "ops-governance",
      "integration-ref",
      "more",
      "ai-resources"
    ]);
    expect(nav.groups.find((group) => group.id === "more")?.items.map((item) => item.id)).toEqual(["metric-catalog"]);
    expect(nav.defaultPageId).toBe("faq-quick-reference");
    expect(nav.sectionToPage["database-connection-acl-sync"]).toEqual({
      pageId: "data-access-connections",
      anchorId: "database-connection-acl-sync"
    });
    expect(nav.sectionToPage["ai-resources"]).toEqual({
      pageId: "ai-resources",
      anchorId: "ai-resources"
    });

    const page = await readHelpPage("data-access-connections", REPO_ROOT);
    expect(page.groupId).toBe("data-semantic");
    expect(page.markdownUrl).toBe("/api/help/pages/data-access-connections.md");
    expect(page.headings.some((h) => h.id === "database-connection-acl-sync")).toBe(true);
    expect(page.prev).toBeTruthy();
    expect(page.next).toBeTruthy();

    // Legacy section id resolves to its modern page
    const legacyResolved = await readHelpPage("deployment-checklist", REPO_ROOT);
    expect(legacyResolved.id).toBe("runtime-status-checklist");
  });

  it("generates llms.txt, llms-full.txt, and per-page plain Markdown", async () => {
    const llms = await readHelpLlmsTxt(REPO_ROOT);
    expect(llms.text).toContain("## Retrieval Order");
    expect(llms.text).toContain("/api/help/pages/quick-start.md");
    expect(llms.text).toContain("/api/help/pages/ai-resources.md");

    const full = await readHelpLlmsFullTxt(REPO_ROOT);
    expect(full.text).toContain("# 快速上手");
    expect(full.text).toContain("# AI Resources · Agent 文档接入");

    const { markdown } = await readHelpPageMarkdown("quick-start", REPO_ROOT);
    expect(markdown).toContain("# 快速上手");
    expect(markdown).toContain("Canonical URL: /help/quick-start");
    expect(markdown).toContain("Markdown URL: /api/help/pages/quick-start.md");
  });

  it("supports multi-token search and strips raw Markdown syntax from snippets", async () => {
    const multi = await searchHelpHandbookV2("token 401", { appRoot: REPO_ROOT });
    expect(multi.items.length).toBeGreaterThan(0);
    expect(multi.items.some((item) => item.sectionId === "mcp-401")).toBe(true);
    expect(multi.items[0]?.pageId).toBeTruthy();
    expect(multi.items[0]?.groupTitle).toBeTruthy();

    const cleaned = stripMarkdownForSnippet("| **列名** | `code_val` | [链接](#sec) |\n| --- | --- | --- |");
    expect(cleaned).not.toContain("**");
    expect(cleaned).not.toContain("`");
    expect(cleaned).not.toContain("---");
    expect(cleaned).toContain("列名");
    expect(cleaned).toContain("code_val");
    expect(cleaned).toContain("链接");
  });

  it("serves /api/help/nav, /api/help/pages/:id, .md, llms.txt, and HTTP 304 ETag via app.inject", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const navRes = await app.inject({ method: "GET", url: "/api/help/nav" });
      expect(navRes.statusCode).toBe(200);
      expect(navRes.headers.etag).toBeTruthy();
      const navBody = navRes.json();
      expect(navBody.ok).toBe(true);
      expect(navBody.data.groups.length).toBeGreaterThanOrEqual(5);

      // Conditional GET returns 304 Not Modified
      const nav304 = await app.inject({
        method: "GET",
        url: "/api/help/nav",
        headers: { "if-none-match": String(navRes.headers.etag) }
      });
      expect(nav304.statusCode).toBe(304);

      const pageRes = await app.inject({ method: "GET", url: "/api/help/pages/quick-start" });
      expect(pageRes.statusCode).toBe(200);
      expect(pageRes.json().data.id).toBe("quick-start");

      const mdRes = await app.inject({ method: "GET", url: "/api/help/pages/quick-start.md" });
      expect(mdRes.statusCode).toBe(200);
      expect(mdRes.headers["content-type"]).toMatch(/text\/markdown/);
      expect(mdRes.body).toContain("# 快速上手");

      const md404 = await app.inject({ method: "GET", url: "/api/help/pages/nonexistent-page.md" });
      expect(md404.statusCode).toBe(404);
      expect(md404.headers["content-type"]).toMatch(/text\/plain/);

      const llmsRes = await app.inject({ method: "GET", url: "/api/help/llms.txt" });
      expect(llmsRes.statusCode).toBe(200);
      expect(llmsRes.headers["content-type"]).toMatch(/text\/plain/);
      expect(llmsRes.body).toContain("/api/help/pages/ai-resources.md");

      const llmsFullRes = await app.inject({ method: "GET", url: "/api/help/llms-full.txt" });
      expect(llmsFullRes.statusCode).toBe(200);
      expect(llmsFullRes.body.length).toBeGreaterThan(llmsRes.body.length);
    } finally {
      await app.close();
    }
  });
});
