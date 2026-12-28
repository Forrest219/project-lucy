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
      "ai-resources"
    ]);
    expect(nav.groups.find((group) => group.id === "getting-started")?.items.map((item) => item.id)).toContain("asking-better");
    expect(nav.groups.find((group) => group.id === "data-semantic")?.items.map((item) => item.id)).toContain("metric-catalog");
    expect(nav.groups.find((group) => group.id === "integration-ref")?.items.map((item) => item.id)).toContain("glossary");
    expect(nav.defaultPageId).toBe("faq-quick-reference");
    expect(nav.sectionToPage["asking-better"]).toEqual({ pageId: "asking-better", anchorId: "asking-better" });
    expect(nav.sectionToPage["glossary"]).toEqual({ pageId: "glossary", anchorId: "glossary" });
    expect(nav.sectionToPage["database-support-matrix"]).toEqual({
      pageId: "data-access-connections",
      anchorId: "database-support-matrix"
    });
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

  it("QW-2: marks descriptionDuplicatesLead without dropping description from nav, llms.txt, or AI Resources router", async () => {
    const nav = await readHelpNav(REPO_ROOT);
    const faqPage = await readHelpPage("faq-quick-reference", REPO_ROOT);
    const aiPage = await readHelpPage("ai-resources", REPO_ROOT);
    const llms = await readHelpLlmsTxt(REPO_ROOT);

    expect(faqPage.description.length).toBeGreaterThan(8);
    expect(faqPage.descriptionDuplicatesLead).toBe(true);

    // AI Resources has an independent summary distinct from its body lead paragraph
    expect(aiPage.description.length).toBeGreaterThan(8);
    expect(aiPage.descriptionDuplicatesLead).toBe(false);
    expect(nav.sourcePath).toBe("docs/SYSTEM_HANDBOOK.md");

    // Downstream consumers keep full description
    const navFaq = nav.groups.flatMap((g) => g.items).find((item) => item.id === "faq-quick-reference");
    expect(navFaq?.description).toBe(faqPage.description);
    expect(llms.text).toContain(faqPage.description);
    expect(aiPage.markdown).toContain(faqPage.description.replace(/\|/g, "／"));
  });

  it("QW-3: strips deep-link templates from search matching and snippets while preserving normal entry guidance", async () => {
    const sample = [
      "入口：`/overview`，入口地址：`/connections`。",
      "深链：`/help?section=admin-audit-hot-cold-store`。",
      "",
      "深链地址：",
      "",
      "```text",
      "/help?section=data-access-connections",
      "```",
      "",
      "支持冷热分层归档检索。"
    ].join("\n");

    expect(stripMarkdownForSnippet("[文档入口](/help?section=mcp-401)")).toBe("文档入口");
    const cleaned = stripMarkdownForSnippet(sample);
    expect(cleaned).not.toContain("深链：");
    expect(cleaned).not.toContain("深链地址");
    expect(cleaned).not.toContain("/help?section=");
    expect(cleaned).toContain("入口：/overview");
    expect(cleaned).toContain("入口地址：/connections");
    expect(cleaned).toContain("支持冷热分层归档检索");

    // Matching and snippet generation share the same cleaned text: searching stripped deep-link slug must not match
    const { searchHelpSlicesV2 } = await import("../help-pages.js");
    const deepLinkHit = searchHelpSlicesV2(
      [{ sectionId: "sec-1", title: "归档说明", body: sample }],
      "admin-audit-hot-cold-store"
    );
    expect(deepLinkHit.items).toHaveLength(0);

    const businessHit = searchHelpSlicesV2(
      [{ sectionId: "sec-1", title: "归档说明", body: sample }],
      "冷热分层"
    );
    expect(businessHit.items).toHaveLength(1);
    expect(businessHit.items[0]?.snippet).not.toContain("深链");
    expect(businessHit.items[0]?.snippet).not.toContain("/help?section=");
    expect(businessHit.items[0]?.snippet).toContain("入口：/overview");

    // Real handbook search snippets must not leak /help?section=
    const realSearch = await searchHelpHandbookV2("审计", { appRoot: REPO_ROOT });
    expect(realSearch.items.length).toBeGreaterThan(0);
    for (const item of realSearch.items) {
      expect(item.snippet).not.toContain("/help?section=");
      expect(item.snippet).not.toContain("深链：");
    }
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
      const endpoint = "/api/help/pages/quick-start";
      const oldTag = String(mdRes.headers.etag);
      const jsonTag = String(pageRes.headers.etag);
      expect(jsonTag).not.toEqual(oldTag);
      for (const [url, etag, expected] of [
        [endpoint, oldTag, 200], [endpoint, jsonTag, 304],
        [endpoint + ".md", jsonTag, 200], [endpoint + ".md", oldTag, 304]
      ] as const) {
        const result = await app.inject({ method: "GET", url, headers: { "if-none-match": etag } });
        expect(result.statusCode).toBe(expected);
        if (expected === 304) expect(result.body).toBe("");
      }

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
