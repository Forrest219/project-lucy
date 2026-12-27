// @vitest-environment jsdom
import { loadAggregatedCss } from "./css";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownPreview } from "../components/MarkdownPreview";
import { confirmApi } from "../components/ui";
import { WikiEditor } from "../pages/WikiEditor";
import { nextNewNoteKey } from "../lib/slRef";
import type { WikiAccessListEntry, WikiAclState, WikiDirectorySummary } from "../lib/types";
import {
  buildWikiDirectoryTree,
  extractWikiToc,
  groupWikiPages,
  validateWikiDraft,
  wikiAgentAccessCopy,
  wikiTitleFromContent
} from "../lib/wiki";
import { isFormalRolesListUrl } from "./helpers/formalRolesListUrl";

/** Spec 193 — the aggregate authorization entry every list row carries. */
function accessEntry(
  overrides: Partial<WikiAccessListEntry> = {}
): WikiAccessListEntry {
  return {
    file_version: "sha256:fixture-access",
    acl: { state: "missing" },
    declared_role_count: 0,
    declared_without_discover: 0,
    declared_without_read: 0,
    ...overrides
  };
}

const WIKI_PAGES = [
  {
    key: "global/superstore-analysis-playbook.md",
    summary: "Superstore guide",
    tags: ["analysis"],
    slRefs: ["mysql-aliyun/dataforai/superstore_orders"],
    access: accessEntry({
      acl: { state: "roles", roles: ["analyst", "finance_reader"] },
      declared_role_count: 2,
      declared_without_read: 1
    })
  },
  {
    key: "poc/active-analysis.md",
    summary: "POC active",
    tags: ["poc"],
    slRefs: ["mysql-aliyun/dataforai/superstore_orders"],
    access: accessEntry()
  },
  {
    key: "kx/financial-analysis-playbook.md",
    summary: "Financial playbook",
    tags: ["playbook"],
    slRefs: ["mysql-aliyun/dataforai/finance_orders"],
    access: accessEntry({
      acl: { state: "all" },
      declared_role_count: null
    })
  }
];

const SOURCES = [
  {
    conn: "mysql-aliyun",
    schema: "dataforai",
    table: "superstore_orders",
    filePath: "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
    columnCount: 3,
    columnNames: ["row_id", "order_id", "order_date"],
    hasTableDesc: true,
    hasGrain: true,
    measureCount: 1,
    joinCount: 0,
    wikiRefCount: 1,
    completion: "done",
    enabled: true,
    mtime: "2026-07-27T00:00:00.000Z"
  },
  {
    conn: "mysql-aliyun",
    schema: "dataforai",
    table: "finance_orders",
    filePath: "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
    columnCount: 3,
    columnNames: ["row_id", "amount", "date"],
    hasTableDesc: true,
    hasGrain: true,
    measureCount: 1,
    joinCount: 0,
    wikiRefCount: 1,
    completion: "done",
    enabled: true,
    mtime: "2026-07-27T00:00:00.000Z"
  }
];

const NESTED_WIKI_PAGES = [
  ...WIKI_PAGES,
  {
    key: "ops/playbooks/month-end-close.md",
    summary: "Month end close",
    tags: ["ops"],
    slRefs: [],
    access: accessEntry()
  },
  {
    key: "ops/runbooks/incident-response.md",
    summary: "Incident response",
    tags: ["ops"],
    slRefs: [],
    access: accessEntry()
  }
];

const EMPTY_WIKI_DIRECTORIES: WikiDirectorySummary[] = [
  {
    path: "global",
    name: "global",
    documentCount: 1,
    explicit: true,
    empty: false
  },
  {
    path: "ops",
    name: "ops",
    documentCount: 0,
    explicit: true,
    empty: true
  },
  {
    path: "ops/playbooks",
    name: "playbooks",
    documentCount: 0,
    explicit: true,
    empty: true
  }
];

const WIKI_VERSIONS = [
  {
    versionId: "v-upload-replace",
    key: "global/superstore-analysis-playbook.md",
    createdAt: "2026-08-02T08:30:00.000Z",
    operation: "upload_replace",
    title: "Superstore guide",
    summary: "Uploaded replacement",
    sourceFileName: "指标服务表设计草案.md",
    contentHash: "hash-upload-replace"
  },
  {
    versionId: "v-create",
    key: "global/superstore-analysis-playbook.md",
    createdAt: "2026-08-02T08:00:00.000Z",
    operation: "create",
    title: "Superstore guide",
    summary: "Initial version",
    contentHash: "hash-create"
  }
];

const WIKI_VERSION_DETAILS = {
  "v-upload-replace": {
    ...WIKI_VERSIONS[0],
    rawMarkdown: "# 指标服务表设计草案\n\n历史版本内容。",
    diffFromCurrent: "@@\n-Detailed notes here.\n+历史版本内容。\n"
  },
  "v-create": {
    ...WIKI_VERSIONS[1],
    rawMarkdown: "# Superstore guide\n\nInitial body.",
    diffFromCurrent: "@@\n-Detailed notes here.\n+Initial body.\n"
  }
};

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="current-location">{`${location.pathname}${location.search}`}</span>;
}

function renderWiki(initialPath: string) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/wiki" element={<WikiEditor />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

/** Spec 193 — the uploaded `allowed_roles` declaration of a Markdown file. */
function parseUploadedAcl(markdown: string): WikiAclState {
  const match = /allowed_roles:\s*(\[[^\]]*\]|[^\n]*)/.exec(markdown ?? "");
  if (!match) {
    return { state: "missing" };
  }
  const raw = match[1].trim();
  if (!raw.startsWith("[")) {
    // A non-array declaration is corrupt.
    return { state: "corrupt", detail: "allowed_roles 不是数组" };
  }
  const roles = raw
    .slice(1, -1)
    .split(",")
    .map((role) => role.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
  if (roles.length === 0) {
    return { state: "empty" };
  }
  if (roles.length === 1 && roles[0] === "*") {
    return { state: "all" };
  }
  if (roles.includes("*")) {
    // `*` mixed with a Role is a corrupt declaration.
    return { state: "corrupt", detail: "allowed_roles 混用了 *" };
  }
  return { state: "roles", roles };
}

const MOCK_ROLE_IDS = ["analyst", "finance_reader"];

function mockRoleEffects(acl: WikiAclState) {
  if (acl.state !== "roles") {
    return [];
  }
  return acl.roles.map((roleId) => {
    const known = MOCK_ROLE_IDS.includes(roleId);
    return {
      role_id: roleId,
      known,
      discover_enabled: known,
      read_enabled: known && roleId !== "finance_reader",
      assigned_agent_count: known ? 2 : 0,
      assigned_agent_ids: known ? [`agent-${roleId}`] : []
    };
  });
}

function mockUploadAccessPreview(
  body: Record<string, unknown>,
  exists: boolean,
  currentAcl: WikiAclState | null
) {
  const uploadedAcl = parseUploadedAcl(String(body.markdown ?? ""));
  const requested = (body.access ?? null) as
    | { mode: "preserve_current" | "use_uploaded" | "set"; allowed_roles?: string[] }
    | null;
  const suggestedSelection =
    exists
      ? { mode: "preserve_current" as const }
      : uploadedAcl.state === "corrupt" ||
          uploadedAcl.state === "missing" ||
          uploadedAcl.state === "empty"
        ? { mode: "set" as const, allowed_roles: [] }
        : { mode: "use_uploaded" as const };
  const selection = requested ?? suggestedSelection;
  let finalAcl: WikiAclState | null = uploadedAcl;
  if (selection.mode === "preserve_current") {
    finalAcl = currentAcl;
  } else if (selection.mode === "set") {
    const roles = selection.allowed_roles ?? [];
    finalAcl = roles.includes("*")
      ? { state: "all" }
      : roles.length === 0
        ? { state: "empty" }
        : { state: "roles", roles };
  }
  const declaredRoleCount =
    finalAcl?.state === "roles" ? finalAcl.roles.length : finalAcl?.state === "all" ? null : 0;
  const selectionKey =
    selection.mode === "set" ? (selection.allowed_roles ?? []).join("+") : selection.mode;
  return {
    current_acl: exists ? currentAcl : null,
    uploaded_acl: uploadedAcl,
    final_acl: finalAcl ?? { state: "missing" },
    suggested_selection: suggestedSelection,
    direction: "neutral",
    role_effects: mockRoleEffects(finalAcl ?? { state: "missing" }),
    declared_role_count: declaredRoleCount,
    declared_without_discover: 0,
    declared_without_read: finalAcl?.state === "roles" ? 1 : 0,
    role_channel_version: "rcv-fixture",
    preview_digest: `digest-${selectionKey}`,
    issues: []
  };
}

function buildFetchMock(
  pages = WIKI_PAGES,
  sources = SOURCES,
  directories: WikiDirectorySummary[] = []
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/wiki" && (!init || init.method === undefined)) {
      return new Response(JSON.stringify({ ok: true, data: { pages, directories } }));
    }
    if (url === "/api/wiki/directories" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const path = body.path ?? [body.parent, body.name].filter(Boolean).join("/");
      const name = String(path).split("/").filter(Boolean).at(-1) ?? String(path);
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            directory: {
              path,
              name,
              documentCount: 0,
              explicit: true,
              empty: true
            },
            created: true,
            filePath: `wiki/${path}/`
          }
        })
      );
    }
    const rawMatch = url.match(/^\/api\/wiki\/(.+)\/raw$/);
    if (rawMatch && (!init || init.method === undefined)) {
      const key = decodeURIComponent(rawMatch[1]);
      const page = pages.find((p) => p.key === key);
      return new Response(`# ${page?.summary ?? "Raw"}\n\nDownloaded body.\n`, {
        headers: { "Content-Type": "text/markdown" }
      });
    }
    if (url === "/api/wiki/upload/preview" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const sourceFileName: string =
        typeof body.sourceFileName === "string" && body.sourceFileName.trim()
          ? String(body.sourceFileName).split(/[\\/]/).pop() || String(body.sourceFileName)
          : body.key.split("/").pop() ?? body.key;
      const warnings: string[] = [];
      if (sourceFileName !== body.key.split("/").pop()) {
        warnings.push(
          `本地文件名 ${sourceFileName} 与目标路径文件名 ${body.key.split("/").pop()} 不一致，将按目标 Wiki 路径保存。`
        );
      }
      const exists = body.mode === "replace";
      const existing = pages.find((p) => p.key === body.key);
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: body.key,
            filePath: `wiki/${body.key}`,
            diff: `@@\n+# Uploaded\n`,
            proposedMarkdown: body.markdown,
            exists,
            mode: exists ? "replace" : "create",
            sourceFileName,
            targetKey: body.key,
            existingTitle: exists ? "Existing title" : null,
            targetTitle: "Uploaded",
            title: "Uploaded",
            slRefs: ["mysql-aliyun/dataforai/superstore_orders"],
            warnings,
            currentFileVersion: exists ? `sha256:fixture-${body.key}` : null,
            access: mockUploadAccessPreview(
              body,
              exists,
              existing?.access?.acl ?? { state: "missing" }
            )
          }
        })
      );
    }
    if (url === "/api/wiki/upload/commit" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const sourceFileName: string =
        typeof body.sourceFileName === "string" && body.sourceFileName.trim()
          ? String(body.sourceFileName).split(/[\\/]/).pop() || String(body.sourceFileName)
          : body.key.split("/").pop() ?? body.key;
      const exists = body.mode === "replace";
      const existing = pages.find((p) => p.key === body.key);
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: body.key,
            filePath: `wiki/${body.key}`,
            diff: `@@\n+# Uploaded\n`,
            proposedMarkdown: body.markdown,
            exists,
            mode: exists ? "replace" : "create",
            sourceFileName,
            targetKey: body.key,
            existingTitle: exists ? "Existing title" : null,
            targetTitle: "Uploaded",
            title: "Uploaded",
            slRefs: ["mysql-aliyun/dataforai/superstore_orders"],
            warnings: [],
            currentFileVersion: exists ? `sha256:fixture-${body.key}` : null,
            access: mockUploadAccessPreview(
              { ...body, access: body.access },
              exists,
              existing?.access?.acl ?? { state: "missing" }
            )
          }
        })
      );
    }
    if (init?.method === "DELETE" && url.startsWith("/api/wiki/directories/")) {
      const path = decodeURIComponent(url.replace("/api/wiki/directories/", ""));
      return new Response(
        JSON.stringify({
          ok: true,
          data: { path, deleted: true, filePath: `wiki/${path}/` }
        })
      );
    }
    if (init?.method === "DELETE" && url.startsWith("/api/wiki/") && !url.includes("/directories/")) {
      const key = decodeURIComponent(url.replace("/api/wiki/", ""));
      return new Response(
        JSON.stringify({
          ok: true,
          data: { key, deleted: true, filePath: `wiki/${key}` }
        })
      );
    }
    if (url === "/api/wiki/directories/rename/preview" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const sourcePath = String(body.sourcePath ?? "");
      const newName = String(body.newName ?? "").trim();
      const parent = sourcePath.split("/").filter(Boolean).slice(0, -1).join("/");
      const targetPath = parent ? `${parent}/${newName}` : newName;
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            sourcePath,
            targetPath,
            newName,
            documentCount: 0,
            directoryCount: 1,
            documents: [],
            directories: [{ sourcePath, targetPath }],
            conflicts: [],
            warnings: []
          }
        })
      );
    }
    if (url === "/api/wiki/directories/rename" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const sourcePath = String(body.sourcePath ?? "");
      const newName = String(body.newName ?? "").trim();
      const parent = sourcePath.split("/").filter(Boolean).slice(0, -1).join("/");
      const targetPath = parent ? `${parent}/${newName}` : newName;
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            sourcePath,
            targetPath,
            renamedDocuments: 0,
            renamedDirectories: 1,
            writtenFiles: [`wiki/${targetPath}/`, "wiki/.lucy-directories.json"]
          }
        })
      );
    }
    const movePreviewMatch = url.match(/^\/api\/wiki\/(.+)\/move\/preview$/);
    if (movePreviewMatch && init?.method === "POST") {
      const sourceKey = decodeURIComponent(movePreviewMatch[1]);
      const body = JSON.parse(String(init.body));
      const targetDirectory = String(body.targetDirectory ?? "").replace(/^\/+|\/+$/g, "");
      const basename = sourceKey.split("/").pop() ?? sourceKey;
      const targetKey = targetDirectory ? `${targetDirectory}/${basename}` : basename;
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: targetKey,
            filePath: `wiki/${targetKey}`,
            diff: "",
            proposedMarkdown: "",
            sourceKey,
            targetKey,
            targetDirectory: targetDirectory,
            exists: false,
            title: sourceKey.split("/").pop()?.replace(/\.md$/, "") ?? sourceKey,
            basenameChanged: false,
            warnings: []
          }
        })
      );
    }
    const moveMatch = url.match(/^\/api\/wiki\/(.+)\/move$/);
    if (moveMatch && init?.method === "POST") {
      const sourceKey = decodeURIComponent(moveMatch[1]);
      const body = JSON.parse(String(init.body));
      const targetDirectory = String(body.targetDirectory ?? "").replace(/^\/+|\/+$/g, "");
      const basename = sourceKey.split("/").pop() ?? sourceKey;
      const targetKey = targetDirectory ? `${targetDirectory}/${basename}` : basename;
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            sourceKey,
            key: targetKey,
            targetDirectory,
            previousKey: sourceKey,
            newVersionId: "v-move",
            filePath: `wiki/${targetKey}`
          }
        })
      );
    }
    const versionsMatch = url.match(/^\/api\/wiki\/(.+)\/versions$/);
    if (versionsMatch && (!init || init.method === undefined)) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: decodeURIComponent(versionsMatch[1]),
            retentionLimit: 5,
            versions: WIKI_VERSIONS
          }
        })
      );
    }
    const versionDetailMatch = url.match(/^\/api\/wiki\/(.+)\/versions\/([^/]+)$/);
    if (versionDetailMatch && (!init || init.method === undefined)) {
      const versionId = decodeURIComponent(versionDetailMatch[2]);
      const detail = WIKI_VERSION_DETAILS[versionId as keyof typeof WIKI_VERSION_DETAILS];
      return new Response(JSON.stringify({ ok: true, data: detail }));
    }
    const restorePreviewMatch = url.match(
      /^\/api\/wiki\/(.+)\/versions\/([^/]+)\/restore\/preview$/
    );
    if (restorePreviewMatch && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: decodeURIComponent(restorePreviewMatch[1]),
            versionId: decodeURIComponent(restorePreviewMatch[2]),
            currentFileVersion: "sha256:preview-baseline",
            targetTitle: "指标服务表设计草案",
            diff: "@@\n-Detailed notes here.\n+历史版本内容。\n"
          }
        })
      );
    }
    const restoreMatch = url.match(/^\/api\/wiki\/(.+)\/versions\/([^/]+)\/restore$/);
    if (restoreMatch && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: decodeURIComponent(restoreMatch[1]),
            restoredFromVersionId: decodeURIComponent(restoreMatch[2]),
            newVersionId: "v-restored",
            filePath: `wiki/${decodeURIComponent(restoreMatch[1])}`
          }
        })
      );
    }
    if (isFormalRolesListUrl(url)) {
      return new Response(JSON.stringify({ ok: true, data: { roles: [{ id: "analyst" }, { id: "finance_reader" }] } }));
    }
    const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
    if (pageMatch && (!init || init.method === undefined)) {
      const key = decodeURIComponent(pageMatch[1]);
      const page = pages.find((p) => p.key === key);
      if (!page) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "not found" } }),
          { status: 404 }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: page.key,
            frontmatter: {
              summary: page.summary,
              tags: page.tags,
              sl_refs: page.slRefs
            },
            content: `# ${page.summary}\n\nDetailed notes here.`,
            rawMarkdown: `---\nsummary: ${page.summary}\ntags:\n  - ${page.tags[0]}\nsl_refs:\n  - ${page.slRefs[0]}\n---\n# ${page.summary}\n\nDetailed notes here.\n`,
            file_version: `sha256:fixture-${page.key}`,
            acl: { state: "missing" }
          }
        })
      );
    }
    if (url === "/api/sources" && (!init || init.method === undefined)) {
      return new Response(JSON.stringify({ ok: true, data: { tables: sources } }));
    }
    if (pageMatch && init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            key: decodeURIComponent(pageMatch[1]),
            filePath: `wiki/${decodeURIComponent(pageMatch[1])}`,
            diff: body.dryRun
              ? `@@\n+summary: ${body.frontmatter?.summary ?? ""}\n+sl_refs:\n+  - ${(body.frontmatter?.sl_refs ?? []).join("\n  - ")}\n`
              : "",
            proposedMarkdown: body.dryRun
              ? `---\nsummary: ${body.frontmatter?.summary ?? ""}\nsl_refs:\n  - ${(body.frontmatter?.sl_refs ?? []).join("\n  - ")}\n---\n# ${body.frontmatter?.summary ?? "Draft"}\n`
              : ""
          }
        })
      );
    }
    return new Response(
      JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
      { status: 404 }
    );
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("MarkdownPreview", () => {
  it("renders GFM pipe tables with inline code translation defense", () => {
    render(
      <MarkdownPreview
        markdown={[
          "| 字段 | 说明 |",
          "|---|---|",
          "| `enabled_tables` | 启用表范围 |"
        ].join("\n")}
      />
    );

    const table = screen.getByRole("table");
    expect(table).toHaveClass("pl-markdown-table");
    expect(table).toHaveAttribute("translate", "no");
    expect(screen.getByRole("columnheader", { name: "字段" })).toBeInTheDocument();
    expect(screen.getByText("启用表范围")).toBeInTheDocument();
    expect(screen.getByText("enabled_tables")).toHaveAttribute("translate", "no");
  });

  it("escapes raw HTML instead of creating nodes", () => {
    render(<MarkdownPreview markdown="<img src=x onerror=alert(1)>" />);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText(/<img src=x/)).toBeInTheDocument();
  });

  it("keeps underscores inside inline code literal", () => {
    render(<MarkdownPreview markdown="配置键：`LUCY_AGENT_TOKEN`。" />);

    expect(screen.getByText("LUCY_AGENT_TOKEN")).toHaveAttribute("translate", "no");
    expect(screen.queryByText("AGENT")).not.toBeInTheDocument();
  });

  it("downgrades dangerous link protocols to plain text", () => {
    render(<MarkdownPreview markdown="[bad](javascript:alert)" />);

    expect(screen.queryByRole("link", { name: "bad" })).not.toBeInTheDocument();
    expect(screen.getByText("bad")).toBeInTheDocument();
  });

  it("drops a leading H1 that duplicates hideLeadingHeading (UX-WIKI-022)", () => {
    const { container } = render(
      <MarkdownPreview
        hideLeadingHeading="Superstore guide"
        markdown={"# Superstore guide\n\nDetailed notes here."}
      />
    );

    expect(container.querySelectorAll("h1")).toHaveLength(0);
    expect(screen.getByText("Detailed notes here.")).toBeInTheDocument();
  });

  it("keeps a leading H1 that does not match hideLeadingHeading (UX-WIKI-022)", () => {
    const { container } = render(
      <MarkdownPreview
        hideLeadingHeading="Superstore guide"
        markdown={"# Heading One\n\nDetailed notes here."}
      />
    );

    expect(container.querySelector("h1")?.textContent).toBe("Heading One");
  });

  it("emits unique anchor ids for duplicate H2/H3 headings so TOC links never collide (P2-1)", () => {
    const { container } = render(
      <MarkdownPreview
        markdown={[
          "## Notes",
          "first",
          "## Notes",
          "second",
          "## Notes",
          "third"
        ].join("\n")}
      />
    );
    const headings = container.querySelectorAll("h2");
    expect(headings).toHaveLength(3);
    const ids = Array.from(headings).map((node) => node.id);
    expect(ids).toEqual(["notes", "notes-2", "notes-3"]);
    expect(new Set(ids).size).toBe(3);
  });
});

describe("wiki lib helpers", () => {
  it("wikiTitleFromContent prefers first heading over basename", () => {
    expect(wikiTitleFromContent("# Real Title\n\nbody", "global/foo.md")).toBe("Real Title");
  });

  it("wikiTitleFromContent falls back to basename without .md", () => {
    expect(wikiTitleFromContent("body without heading", "global/foo.md")).toBe("foo");
  });

  it("extractWikiToc returns level 2/3 headings with slugged ids", () => {
    const toc = extractWikiToc("# Top\n\n## A heading\n\n### Sub heading\n\n## A heading");
    expect(toc.map((item) => item.text)).toEqual(["A heading", "Sub heading", "A heading"]);
    expect(toc.map((item) => item.level)).toEqual([2, 3, 2]);
    expect(new Set(toc.map((item) => item.id)).size).toBe(toc.length);
  });

  it("groupWikiPages groups by directory and sorts pages", () => {
    const groups = groupWikiPages(WIKI_PAGES);
    const labels = groups.map((g) => g.directoryLabel);
    expect(labels).toEqual(["global", "kx", "poc"]);
    expect(groups[0]?.pages[0]?.key).toBe("global/superstore-analysis-playbook.md");
  });

  it("buildWikiDirectoryTree preserves sibling and nested directories with subtree document counts", () => {
    const tree = buildWikiDirectoryTree(NESTED_WIKI_PAGES);
    const ops = tree.find((node) => node.path === "ops");
    expect(tree.map((node) => node.path)).toEqual(
      expect.arrayContaining(["global", "kx", "ops", "poc"])
    );
    expect(ops?.documentCount).toBe(2);
    expect(ops?.children.map((node) => node.path)).toEqual([
      "ops/playbooks",
      "ops/runbooks"
    ]);
    expect(ops?.children[0]?.pages[0]?.key).toBe("ops/playbooks/month-end-close.md");
  });

  it("buildWikiDirectoryTree keeps root-level markdown files separate from top-level directories", () => {
    const tree = buildWikiDirectoryTree([
      {
        key: "root-note.md",
        summary: "Root note",
        tags: [],
        slRefs: [],
        access: accessEntry()
      },
      {
        key: "global/guide.md",
        summary: "Guide",
        tags: [],
        slRefs: [],
        access: accessEntry()
      }
    ]);
    expect(tree.map((node) => node.path)).toEqual(["", "global"]);
    expect(tree[0]).toMatchObject({
      path: "",
      documentCount: 1
    });
    expect(tree[0]?.children).toEqual([]);
    expect(tree[1]?.documentCount).toBe(1);
  });

  it("nextNewNoteKey can allocate a draft under a selected directory", () => {
    expect(nextNewNoteKey(["kx/new-note.md"], "kx")).toBe("kx/new-note-2.md");
  });

  it("wikiAgentAccessCopy names Agent visibility for each ACL state", () => {
    expect(wikiAgentAccessCopy({ state: "missing" })).toMatchObject({
      kind: "none",
      shortLabel: "无人可见"
    });
    expect(wikiAgentAccessCopy({ state: "empty" }).kind).toBe("none");
    expect(wikiAgentAccessCopy({ state: "all" })).toMatchObject({
      kind: "all",
      shortLabel: "所有角色可见"
    });
    expect(wikiAgentAccessCopy({ state: "roles", roles: ["analyst"] }).label).toContain(
      "analyst"
    );
    expect(wikiAgentAccessCopy({ state: "corrupt", detail: "bad" }).kind).toBe("corrupt");
  });

  it("validateWikiDraft reports error / warning / info findings", () => {
    const findings = validateWikiDraft({
      key: "global/test",
      frontmatter: {},
      content: "<script>alert(1)</script>",
      knownSlRefs: new Set()
    });
    const levels = findings.map((f) => f.level);
    expect(levels).toContain("error");
    expect(levels).toContain("warning");
    expect(levels).toContain("info");
  });

  it("validateWikiDraft does not flag a single-line H1 as missing a title (P2-2)", () => {
    const findings = validateWikiDraft({
      key: "global/single-line-h1.md",
      frontmatter: {},
      content: "# Top heading\n\nbody paragraph",
      knownSlRefs: new Set()
    });
    const missingTitle = findings.find(
      (finding) => finding.message.includes("缺少 `# 一级标题`")
    );
    expect(missingTitle).toBeUndefined();
  });

  it("validateWikiDraft still flags a body that has no H1 at all (P2-2)", () => {
    const findings = validateWikiDraft({
      key: "global/no-h1.md",
      frontmatter: {},
      content: "Just a paragraph with no heading at all.",
      knownSlRefs: new Set()
    });
    const missingTitle = findings.find(
      (finding) => finding.message.includes("缺少 `# 一级标题`")
    );
    expect(missingTitle).toBeDefined();
    expect(missingTitle?.level).toBe("info");
  });
});

describe("WikiEditor Read Mode default (P0)", () => {
  it("renders an 编辑 button, shows Markdown preview text, no textarea, no Diff/Raw tabs", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    // Primary action is 编辑
    expect(await screen.findByTestId("wiki-edit-button")).toHaveTextContent("编辑");
    // Wait for the loaded page to be applied to the read view body.
    await waitFor(() => {
      expect(screen.getByTestId("wiki-read-body")).toHaveTextContent("Detailed notes here.");
    });
    // No source textarea in the default surface
    expect(screen.queryByTestId("wiki-edit-textarea")).not.toBeInTheDocument();
    // No persistent Diff / Raw tabs in read mode
    expect(screen.queryByRole("tab", { name: "Diff" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Raw" })).not.toBeInTheDocument();
    // UX-WIKI-022: the fixture body's first heading equals the page
    // title ("Superstore guide"), so it must not be rendered twice.
    expect(screen.getByTestId("wiki-read-body").querySelectorAll("h1")).toHaveLength(0);
  });

  it("makes 编辑 the sole primary header action and keeps governance actions ghost (UX-WIKI-037)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    expect(await screen.findByTestId("wiki-edit-button")).toBeInTheDocument();
    const actions = screen.getByTestId("wiki-header-actions");
    const buttons = within(actions).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("data-testid"))).toEqual([
      "wiki-download-button",
      "wiki-move-button",
      "wiki-version-button",
      "wiki-upload-replace-button",
      "wiki-delete-document-button",
      "wiki-edit-button"
    ]);
    expect(screen.getByTestId("wiki-edit-button").className).toMatch(/pl-btn--primary/);
    expect(screen.getByTestId("wiki-upload-replace-button").className).not.toMatch(
      /pl-btn--primary/
    );
    expect(screen.getByTestId("wiki-upload-replace-button").className).toMatch(/pl-btn--ghost/);
    expect(screen.getByTestId("wiki-delete-document-button").className).toMatch(/pl-btn--ghost/);
    expect(screen.getByTestId("wiki-delete-document-button").className).not.toMatch(
      /pl-btn--primary/
    );
    for (const testId of [
      "wiki-download-button",
      "wiki-move-button",
      "wiki-version-button"
    ]) {
      expect(screen.getByTestId(testId).className).toMatch(/pl-btn--ghost/);
      expect(screen.getByTestId(testId).className).not.toMatch(/pl-btn--primary/);
    }
  });

  it("keeps the read view from stretching title and body tracks (UX-WIKI-036)", () => {
    const css = loadAggregatedCss();
    expect(css).toMatch(/\.pl-wiki-read-view\s*\{[^}]*content-start/s);
    expect(css).toMatch(/\.pl-wiki-read-layout\s*\{[^}]*content-start/s);
  });

  it("renders title, tags and linked table badges without a visible file path", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const title = await screen.findByTestId("wiki-read-title");
    await waitFor(() => {
      expect(title).toHaveTextContent("Superstore guide");
    });

    const access = screen.getByTestId("wiki-agent-access");
    expect(access).toHaveAttribute("data-kind", "none");
    expect(access).toHaveTextContent("Agent 权限：无人可见");
    expect(access).toHaveTextContent("问答 Agent 目前搜不到也读不到这篇文档");

    const meta = await screen.findByTestId("wiki-read-meta");
    expect(meta).not.toHaveTextContent("wiki/global/superstore-analysis-playbook.md");

    const tags = screen.getByTestId("wiki-read-tags");
    expect(tags.textContent).toContain("analysis");

    const refs = screen.getByTestId("wiki-read-refs");
    expect(refs.textContent).toContain("dataforai.superstore_orders");
  });

  it("opens the Agent ACL editor from the read-view authorize action", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-agent-access-authorize"));
    expect(await screen.findByTestId("wiki-edit-acl")).toHaveTextContent("Agent 可见范围");
    expect(screen.getByTestId("wiki-acl-field-hint")).toHaveTextContent(
      "决定问答 Agent 能否搜索和阅读"
    );
  });

  it("renders the TOC for ## and ### headings", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/wiki" && (!init || init.method === undefined)) {
        return new Response(JSON.stringify({ ok: true, data: { pages: WIKI_PAGES } }));
      }
      const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
      if (pageMatch && (!init || init.method === undefined)) {
        const key = decodeURIComponent(pageMatch[1]);
        const page = WIKI_PAGES.find((p) => p.key === key);
        if (!page) {
          return new Response(
            JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "not found" } }),
            { status: 404 }
          );
        }
        const md = [
          `# ${page.summary}`,
          "",
          "## 业务背景",
          "",
          "### 数据依赖",
          "",
          "## 分析步骤"
        ].join("\n");
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key: page.key,
              frontmatter: { summary: page.summary, tags: page.tags, sl_refs: page.slRefs },
              content: md,
              rawMarkdown: `---\n---\n${md}`
            }
          })
        );
      }
      if (url === "/api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: SOURCES } }));
      }
      if (pageMatch && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { key: decodeURIComponent(pageMatch[1]), filePath: "wiki/x", diff: "", proposedMarkdown: "" }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const toc = await screen.findByTestId("wiki-read-toc");
    await waitFor(() => {
      expect(toc.textContent).toContain("业务背景");
    });
    expect(toc.textContent).toContain("数据依赖");
    expect(toc.textContent).toContain("分析步骤");
  });

  it("links a known sl_ref badge to the table detail page", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const link = await screen.findByLabelText("打开 superstore_orders 表语义编辑器");
    expect(link).toHaveAttribute("href", "/catalog/mysql-aliyun/dataforai/superstore_orders");
  });

  it("marks an unknown sl_ref as a warning badge in Read Mode", async () => {
    const pages = [
      {
        key: "global/orphan.md",
        summary: "Orphan page",
        tags: [],
        slRefs: ["mysql-aliyun/dataforai/ghost_table"],
        access: accessEntry()
      }
    ];
    vi.stubGlobal("fetch", buildFetchMock(pages));
    renderWiki("/wiki?key=global%2Forphan.md");

    const refs = await screen.findByTestId("wiki-read-refs");
    const refItem = refs.querySelector('[data-sl-ref-state="unknown"]');
    expect(refItem).not.toBeNull();
    // The dot/tooltip carries the "未知语义对象" status; the chip
    // label itself stays as the schema.table shorthand.
    expect(refs.textContent).not.toContain("未知语义对象未知语义对象");
  });

  it("aggregates > 3 linked semantic objects into a summary with unknown count", async () => {
    const refs = [
      "mysql-aliyun/dataforai/superstore_orders",
      "mysql-aliyun/dataforai/finance_orders",
      "mysql-aliyun/dataforai/ghost_one",
      "mysql-aliyun/dataforai/ghost_two",
      "mysql-aliyun/dataforai/ghost_three"
    ];
    const pages = [
      {
        key: "global/ksc-financial-analysis-playbook.md",
        summary: "KSC playbook",
        tags: [],
        slRefs: refs,
        access: accessEntry()
      }
    ];
    vi.stubGlobal("fetch", buildFetchMock(pages));
    renderWiki("/wiki?key=global%2Fksc-financial-analysis-playbook.md");

    const summary = await screen.findByTestId("wiki-read-refs-summary");
    expect(summary).toHaveTextContent(`关联 ${refs.length} 个语义实体`);
    expect(summary).toHaveTextContent("3 未识别");

    // Expand to confirm the chip list renders all entries.
    fireEvent.click(screen.getByTestId("wiki-read-refs-summary-toggle"));
    const list = await screen.findByTestId("wiki-read-refs");
    const items = list.querySelectorAll('[data-testid="wiki-read-ref"]');
    expect(items.length).toBe(refs.length);
    const unknownChips = list.querySelectorAll('[data-sl-ref-state="unknown"]');
    expect(unknownChips.length).toBe(3);
  });

  it("keeps the desktop layout two-column so the article stays in the first viewport (P1-1)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const layout = await screen.findByTestId("wiki-layout");
    expect(layout.className.split(/\s+/)).toContain("pl-wiki-layout--read");

    // jsdom does not compute Tailwind-emitted CSS from app.css, so read
    // the stylesheet directly to pin the desktop rule that caused the
    // first-viewport regression.
    const css = loadAggregatedCss();
    expect(css).toContain("grid-template-columns: 260px minmax(0, 1fr);");
    // Desktop-only: wiki must not collapse to a single column below 1200px;
    // narrow viewports rely on --layout-min-readable-width horizontal scroll.
    expect(css).not.toMatch(
      /@media\s*\(\s*max-width:\s*768px\s*\)\s*\{[^}]*\.pl-wiki-layout/s
    );
  });

  it("gives the wiki sidebar an explorer panel border and directory text-sm (Spec 105)", () => {
    const css = loadAggregatedCss();
    const sidebar = css.match(/\.pl-wiki-sidebar\s*\{[^}]*\}/)?.[0] ?? "";
    expect(sidebar).toContain("border");
    expect(sidebar).toContain("bg-bg-subtle");
    const toggle = css.match(/\.pl-wiki-tree-group-toggle\s*\{[^}]*\}/)?.[0] ?? "";
    expect(toggle).toContain("text-sm");
    expect(css).toMatch(/\.pl-wiki-main\s*\{[^}]*border-l/);
  });

  it("gives nested directory lists a left guide line for hierarchy (UX-WIKI-019)", () => {
    const css = loadAggregatedCss();
    const rule = css.match(/\.pl-wiki-tree-pages\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("border-l");
  });

  it("renders Markdown preview content via MarkdownPreview (no source textarea)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/wiki" && (!init || init.method === undefined)) {
        return new Response(JSON.stringify({ ok: true, data: { pages: WIKI_PAGES } }));
      }
      const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
      if (pageMatch && (!init || init.method === undefined)) {
        const key = decodeURIComponent(pageMatch[1]);
        const page = WIKI_PAGES.find((p) => p.key === key);
        if (!page) {
          return new Response(
            JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "not found" } }),
            { status: 404 }
          );
        }
        const md = [
          "# Heading One",
          "",
          "## Heading Two",
          "",
          "- list item one",
          "- list item two",
          "",
          "Inline `code()` and a fenced block:",
          "",
          "```sql",
          "SELECT 1;",
          "```"
        ].join("\n");
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key: page.key,
              frontmatter: { summary: page.summary, tags: page.tags, sl_refs: page.slRefs },
              content: md,
              rawMarkdown: `---\n---\n${md}`
            }
          })
        );
      }
      if (url === "/api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: SOURCES } }));
      }
      if (pageMatch && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { key: decodeURIComponent(pageMatch[1]), filePath: "wiki/x", diff: "", proposedMarkdown: "" }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const preview = await screen.findByTestId("wiki-markdown-preview");
    expect(preview.querySelector("h1")?.textContent).toBe("Heading One");
    expect(preview.querySelector("h2")?.textContent).toBe("Heading Two");
    expect(preview.querySelectorAll("li").length).toBe(2);
    expect(preview.querySelector("p code")?.textContent).toBe("code()");
    expect(preview.querySelector("pre code")?.textContent).toContain("SELECT 1;");
  });

  it("shows the empty-state hint and a Template Picker entry on an empty draft", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?sl_ref=mysql-aliyun/dataforai/empty_table");

    const empty = await screen.findByTestId("wiki-read-empty");
    expect(empty.textContent).toContain("Wiki 维护 Markdown 业务说明");
    expect(empty.textContent).toContain("Schema Manifest 请在连接概览上传");
    expect(screen.getByTestId("wiki-read-empty-pick-template")).toBeInTheDocument();
  });

  it("clicking a template in the picker fills the editor and switches to Edit Mode", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?sl_ref=mysql-aliyun/dataforai/empty_table");

    // Open the dedicated Template Picker modal from the empty state.
    fireEvent.click(await screen.findByTestId("wiki-read-empty-pick-template"));
    const template = await screen.findByTestId("wiki-template-option-表使用说明");
    fireEvent.click(template);

    // After picking a template, Edit Mode should be active and the
    // source textarea should contain the seeded body.
    const textarea = await screen.findByTestId("wiki-edit-textarea");
    expect((textarea as HTMLTextAreaElement).value).toContain("[请输入表标题]");
    const layout = screen.getByTestId("wiki-layout");
    expect(layout).toHaveAttribute("data-mode", "edit");
  });
});

describe("WikiEditor Edit Mode (P0)", () => {
  it("clicking 编辑 shows the source textarea and hides Diff / Raw tabs", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const editButton = await screen.findByTestId("wiki-edit-button");
    fireEvent.click(editButton);

    expect(await screen.findByTestId("wiki-edit-textarea")).toBeInTheDocument();
    expect(await screen.findByTestId("wiki-edit-preview")).toBeInTheDocument();
    // Frontmatter form has been moved to a Drawer. The textarea is
    // never interrupted by inline form fields.
    expect(screen.queryByLabelText("添加关联语义对象")).not.toBeInTheDocument();
    // Persistent Diff / Raw tabs are absent
    expect(screen.queryByRole("tab", { name: "Diff" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Raw" })).not.toBeInTheDocument();
  });

  it("keeps low-frequency metadata and focus controls out of the edit header", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));

    expect(await screen.findByTestId("wiki-edit-textarea")).toBeInTheDocument();
    expect(screen.queryByTestId("wiki-meta-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("wiki-focus-toggle")).not.toBeInTheDocument();
    expect(screen.getByTestId("wiki-back-to-read")).toHaveTextContent("取消");
    expect(screen.getByTestId("wiki-save-preflight-button")).toHaveTextContent("保存预检");
    expect(screen.queryByText("保存并发布")).not.toBeInTheDocument();
    // Clean loaded edit: no stale "已保存" pill in the actions row.
    expect(screen.queryByTestId("wiki-status-pill")).not.toBeInTheDocument();
    expect(screen.queryByText("已保存")).not.toBeInTheDocument();
  });

  it("shows dirty status in the actions row and does not render a Markdown toolbar", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    expect(await screen.findByTestId("wiki-edit-textarea")).toBeInTheDocument();
    expect(screen.queryByTestId("wiki-markdown-toolbar")).not.toBeInTheDocument();
    expect(screen.getByText(/粘贴本地 Markdown/)).toBeInTheDocument();

    const textarea = screen.getByTestId("wiki-edit-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "# Unsaved\n\nDraft body" } });

    const status = await screen.findByTestId("wiki-status-pill");
    expect(status).toHaveTextContent("有未保存修改");
    expect(status).toHaveAttribute("data-status", "dirty");
  });

  it("keeps edit panel titles on one grid row and prevents preview track stretch", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");
    fireEvent.click(await screen.findByTestId("wiki-edit-button"));

    expect(await screen.findByTestId("wiki-edit-source-header")).toBeInTheDocument();
    expect(screen.getByTestId("wiki-edit-preview-header")).toBeInTheDocument();
    const css = loadAggregatedCss();
    expect(css).toMatch(/\.pl-wiki-edit-source\s*\{[^}]*content-start/s);
    expect(css).toMatch(/\.pl-wiki-edit-preview\s*\{[^}]*content-start/s);
    expect(css).toMatch(/grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)/);
    expect(css).not.toMatch(/\.pl-wiki-markdown-toolbar\s*\{/);
  });

  it("prompts before cancelling dirty edit mode and then restores the saved body", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    const confirmSpy = vi
      .spyOn(confirmApi, "requestConfirm")
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    const textarea = (await screen.findByTestId("wiki-edit-textarea")) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "# Unsaved\n\nDraft" } });

    fireEvent.click(await screen.findByTestId("wiki-back-to-read"));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("wiki-layout")).toHaveAttribute("data-mode", "edit");

    fireEvent.click(await screen.findByTestId("wiki-back-to-read"));
    await waitFor(() => {
      expect(screen.queryByTestId("wiki-edit-textarea")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("wiki-layout")).toHaveAttribute("data-mode", "read");
    expect(await screen.findByTestId("wiki-read-body")).toHaveTextContent("Detailed notes here.");
  });

  it("prompts before navigating away from a dirty document", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    const confirmSpy = vi
      .spyOn(confirmApi, "requestConfirm")
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    const textarea = (await screen.findByTestId("wiki-edit-textarea")) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "# Unsaved\n\nDraft" } });

    const tree = within(screen.getByTestId("wiki-tree"));
    // UX-WIKI-020: the tree no longer lists every document by default,
    // so search for the target document before clicking it.
    fireEvent.change(tree.getByTestId("wiki-tree-search"), {
      target: { value: "Financial playbook" }
    });
    fireEvent.click(tree.getByRole("button", { name: /Financial playbook/ }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("wiki-layout")).toHaveAttribute(
      "data-key",
      "global/superstore-analysis-playbook.md"
    );

    await waitFor(() => {
      expect(screen.getByTestId("wiki-layout")).toHaveAttribute("data-mode", "edit");
    });

    fireEvent.click(tree.getByRole("button", { name: /Financial playbook/ }));
    await waitFor(() => {
      expect(screen.getByTestId("wiki-layout")).toHaveAttribute(
        "data-key",
        "kx/financial-analysis-playbook.md"
      );
      expect(screen.getByTestId("wiki-layout")).toHaveAttribute("data-mode", "read");
    });
  });
});

describe("WikiEditor Save Preflight (P0)", () => {
  it("clicking 保存预检 opens the dialog with target, validation, diff, and raw collapse", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    fireEvent.click(await screen.findByTestId("wiki-save-preflight-button"));

    const dialog = await screen.findByTestId("wiki-save-preflight");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("保存预检");
    expect(dialog.textContent).toContain("wiki/global/superstore-analysis-playbook.md");
    expect(dialog.textContent).toContain("Diff");
    // The Raw section is collapsed (secondary), not a persistent page tab
    expect(dialog.textContent).toContain("展开 Raw");
    expect(screen.queryByRole("tab", { name: "Raw" })).not.toBeInTheDocument();
    // Header no longer carries the reading/edit mode tablist.
    expect(screen.queryByTestId("wiki-header-modes")).not.toBeInTheDocument();
  });

  it("opening Save Preflight forces a fresh dry-run so Diff/Raw can never be stale (P0-1)", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    // Edit the buffer in a way that keeps the previous preview at the
    // previous draft version, then open the preflight and assert that a
    // brand new dry-run is issued rather than the stale preview being
    // shown.
    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    const textarea = await screen.findByTestId("wiki-edit-textarea");
    fireEvent.change(textarea, { target: { value: "# Edited body\n\nNew section." } });

    fireEvent.click(await screen.findByTestId("wiki-save-preflight-button"));

    // The most recent PUT must be a dry-run issued after the buffer
    // change — that is the "force fresh" behavior.
    await waitFor(() => {
      const putCalls = fetchMock.mock.calls.filter((call) => call[1]?.method === "PUT");
      const last = putCalls.at(-1);
      expect(last).toBeTruthy();
      const body = JSON.parse(String(last?.[1]?.body));
      expect(body.dryRun).toBe(true);
      expect(body.content).toContain("# Edited body");
    });

    // The confirm button stays disabled until the fresh preview lands.
    const confirm = await screen.findByTestId("wiki-save-preflight-confirm");
    await waitFor(() => {
      expect(confirm).not.toBeDisabled();
    });
  });

  it("Save Preflight disables the confirm button while the dry-run is loading (P0-2)", async () => {
    let resolveDryRun: ((value: Response) => void) | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/wiki" && (!init || init.method === undefined)) {
        return new Response(JSON.stringify({ ok: true, data: { pages: WIKI_PAGES } }));
      }
      const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
      if (pageMatch && (!init || init.method === undefined)) {
        const key = decodeURIComponent(pageMatch[1]);
        const page = WIKI_PAGES.find((p) => p.key === key);
        if (!page) {
          return new Response(
            JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "not found" } }),
            { status: 404 }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key: page.key,
              frontmatter: { summary: page.summary, tags: page.tags, sl_refs: page.slRefs },
              content: `# ${page.summary}\n\nDetailed notes here.`,
              rawMarkdown: `---\n---\n# ${page.summary}\n\nDetailed notes here.\n`
            }
          })
        );
      }
      if (url === "/api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: SOURCES } }));
      }
      if (pageMatch && init?.method === "PUT" && init.body && JSON.parse(String(init.body)).dryRun) {
        // Park the dry-run so the loading state is observable. The
        // latest caller wins; tests resolve the same promise to drive
        // the dialog out of the loading state.
        return await new Promise<Response>((resolve) => {
          resolveDryRun = resolve;
        });
      }
      if (pageMatch && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { key: decodeURIComponent(pageMatch[1]), filePath: "wiki/x", diff: "", proposedMarkdown: "" }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    // Wait for the page detail to land so the draft buffer matches the
    // loaded page before the Save Preflight captures a draft version.
    await screen.findByTestId("wiki-read-title");
    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    fireEvent.click(await screen.findByTestId("wiki-save-preflight-button"));

    const confirm = await screen.findByTestId("wiki-save-preflight-confirm");
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).toHaveAttribute("title", "正在生成 Dry-run 预览");

    // Resolve the dry-run so the dialog finishes loading and the
    // confirm button unlocks, then verify normal save flow.
    const completeDryRun = resolveDryRun as ((value: Response) => void) | null;
    if (completeDryRun) {
      completeDryRun(
        new Response(
          JSON.stringify({
            ok: true,
            data: { key: "global/superstore-analysis-playbook.md", filePath: "wiki/x", diff: "", proposedMarkdown: "" }
          })
        )
      );
    }

    await waitFor(() => {
      expect(confirm).not.toBeDisabled();
    });
  });

  it("confirming the dialog sends dryRun:false and switches back to read mode", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    fireEvent.click(await screen.findByTestId("wiki-save-preflight-button"));

    // The Save Preflight always forces a fresh dry-run when it opens,
    // so the confirm button stays disabled until that request lands.
    const confirm = await screen.findByTestId("wiki-save-preflight-confirm");
    await waitFor(() => {
      expect(confirm).not.toBeDisabled();
    });
    fireEvent.click(confirm);

    await waitFor(() => {
      const saveCall = fetchMock.mock.calls.find((call) => {
        if (call[1]?.method !== "PUT") return false;
        const body = JSON.parse(String(call[1]?.body));
        return body.dryRun === false;
      });
      expect(saveCall).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.queryByTestId("wiki-save-preflight")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("wiki-layout")).toHaveAttribute("data-mode", "read");
  });

  it("saves with the loaded file_version and the chosen allowed_roles (Spec §4.3)", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    const field = await screen.findByTestId("wiki-acl-field");
    expect(within(field).getByLabelText("无人可见")).toBeChecked();
    fireEvent.click(within(field).getByLabelText("指定角色"));
    fireEvent.click(await within(field).findByLabelText("analyst"));
    fireEvent.click(await screen.findByTestId("wiki-save-preflight-button"));

    const confirm = await screen.findByTestId("wiki-save-preflight-confirm");
    await waitFor(() => expect(confirm).not.toBeDisabled());
    fireEvent.click(confirm);
    await waitFor(() => {
      const save = fetchMock.mock.calls.find((call) => call[1]?.method === "PUT" && JSON.parse(String(call[1]?.body)).dryRun === false);
      expect(save).toBeTruthy();
      const body = JSON.parse(String(save![1]?.body));
      expect(body.frontmatter.allowed_roles).toEqual(["analyst"]);
      expect(body.expected_version).toBe("sha256:fixture-global/superstore-analysis-playbook.md");
    });
  });

  it("warns in the preflight when nobody is authorized and keeps the wildcard behind a confirmation", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");
    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    const field = await screen.findByTestId("wiki-acl-field");
    fireEvent.click(within(field).getByLabelText("所有角色可见"));
    expect(within(field).getByTestId("wiki-acl-field-all-apply")).toBeDisabled();
    fireEvent.click(await screen.findByTestId("wiki-save-preflight-button"));
    const findings = await screen.findByTestId("wiki-save-preflight-findings");
    expect(findings).toHaveTextContent("未授权任何角色");
  });

  it("Cmd/Ctrl+S opens the Save Preflight without writing dryRun:false", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true });
    document.body.dispatchEvent(event);

    const dialog = await screen.findByTestId("wiki-save-preflight");
    expect(dialog).toBeInTheDocument();

    const saveCall = fetchMock.mock.calls.find((call) => {
      if (call[1]?.method !== "PUT") return false;
      const body = JSON.parse(String(call[1]?.body));
      return body.dryRun === false;
    });
    expect(saveCall).toBeUndefined();
  });
});

describe("WikiEditor sl_ref handoff (existing M10 behavior)", () => {
  it("auto-selects a matching Wiki page when sl_ref resolves to an existing slRefs entry", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?sl_ref=mysql-aliyun/dataforai/superstore_orders");

    // The matched page should be marked active in the tree
    const matchedButton = await screen.findByRole("button", { name: /Superstore guide/ });
    expect(matchedButton).toHaveAttribute("aria-current", "page");

    // Page detail should be loaded into the read view
    expect(await screen.findByTestId("wiki-read-title")).toHaveTextContent("Superstore guide");
    const meta = await screen.findByTestId("wiki-read-meta");
    expect(meta).not.toHaveTextContent("wiki/global/superstore-analysis-playbook.md");
    expect(meta).toHaveTextContent("dataforai.superstore_orders");

    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent(
        "/wiki?key=global%2Fsuperstore-analysis-playbook.md&sl_ref=mysql-aliyun%2Fdataforai%2Fsuperstore_orders"
      );
    });
  });

  it("creates a local prefilled draft for an unmatched sl_ref without writing to disk", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?sl_ref=mysql-aliyun/dataforai/unknown_table");

    // The draft key should be derived from the table segment and is
    // surfaced on the layout data attribute (the page-path input was
    // removed in M42).
    await waitFor(() => {
      expect(screen.getByTestId("wiki-layout")).toHaveAttribute(
        "data-key",
        "global/unknown_table.md"
      );
    });

    // No PUT save should have been issued yet (only PUT dry-runs for the preview are allowed)
    const putCalls = fetchMock.mock.calls.filter((call) => call[1]?.method === "PUT");
    for (const call of putCalls) {
      const body = JSON.parse(String(call[1]?.body));
      expect(body.dryRun).toBe(true);
    }
  });

  it("avoids repeated draft key collisions for unmatched sl_ref handoff", async () => {
    vi.stubGlobal("fetch", buildFetchMock([
      {
        key: "global/foo.md",
        summary: "Foo",
        tags: [],
        slRefs: [],
        access: accessEntry()
      },
      {
        key: "global/foo-wiki.md",
        summary: "Foo Wiki",
        tags: [],
        slRefs: [],
        access: accessEntry()
      }
    ]));
    renderWiki("/wiki?sl_ref=mysql-aliyun/dataforai/foo");

    await waitFor(() => {
      expect(screen.getByTestId("wiki-layout")).toHaveAttribute(
        "data-key",
        "global/foo-wiki-2.md"
      );
    });
  });

  it("renders the Attu-style select prompt when no directory is selected (Spec 105)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    expect(screen.getByTestId("wiki-new-button")).toBeInTheDocument();
    expect(screen.getByTestId("wiki-upload-button")).toBeInTheDocument();
    const home = await screen.findByTestId("wiki-library-home");
    expect(home).toHaveAttribute("aria-label", "Markdown 文档库");
    expect(await screen.findByTestId("wiki-library-select-prompt")).toHaveTextContent(
      "从左侧选择目录或文档"
    );
    expect(screen.queryByTestId("wiki-library-documents")).not.toBeInTheDocument();
    expect(screen.queryByTestId("wiki-library-summary")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "上传 Markdown" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "新建文档" })).toHaveLength(1);
    expect(screen.getByTestId("wiki-body")).toHaveClass("pl-wiki-body--library");
    expect(screen.queryByTestId("wiki-library-groups")).not.toBeInTheDocument();
    expect(screen.queryByTestId("wiki-read-title")).not.toBeInTheDocument();
    expect(screen.getByTestId("wiki-layout")).not.toHaveAttribute("data-key");
  });

  it("scopes the right panel to documents under the selected directory (Spec 105)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      expect(within(tree).getByRole("button", { name: /global\s*1\s*篇/ })).toBeInTheDocument();
    });
    fireEvent.click(within(tree).getByRole("button", { name: /global\s*1\s*篇/ }));

    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent("/wiki?dir=global");
    });
    const summary = await screen.findByTestId("wiki-library-summary");
    expect(summary).toHaveTextContent("wiki/global");
    expect(summary).toHaveTextContent("1 篇");
    const documents = screen.getByTestId("wiki-library-documents");
    expect(within(documents).getAllByTestId("wiki-library-document")).toHaveLength(1);
    expect(documents).toHaveTextContent("Superstore guide");
    expect(documents).not.toHaveTextContent("Financial playbook");
  });

  it("shows an empty directory state when the selected directory has no Markdown (Spec 105)", async () => {
    vi.stubGlobal("fetch", buildFetchMock(WIKI_PAGES, SOURCES, EMPTY_WIKI_DIRECTORIES));
    renderWiki("/wiki?dir=ops");

    expect(await screen.findByTestId("wiki-library-directory-empty")).toHaveTextContent(
      "此目录还没有 Markdown 文档"
    );
    expect(screen.queryByTestId("wiki-library-documents")).not.toBeInTheDocument();
  });

  it("renders empty directories from the API as independent resources", async () => {
    vi.stubGlobal("fetch", buildFetchMock(WIKI_PAGES, SOURCES, EMPTY_WIKI_DIRECTORIES));
    renderWiki("/wiki");

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      expect(within(tree).getByRole("button", { name: /ops\s*0\s*篇/ })).toBeInTheDocument();
    });
    expect(within(tree).getByRole("button", { name: /playbooks\s*0\s*篇/ })).toBeInTheDocument();
    // Spec 105：未选中目录时右栏是选择提示；空目录只出现在左侧 tree
    expect(await screen.findByTestId("wiki-library-select-prompt")).toBeInTheDocument();
    expect(screen.queryByTestId("wiki-library-documents")).not.toBeInTheDocument();

    fireEvent.change(within(tree).getByTestId("wiki-tree-search"), {
      target: { value: "playbooks" }
    });
    expect(within(tree).getByRole("button", { name: /playbooks\s*0\s*篇/ })).toBeInTheDocument();
  });

  it("creates a draft in a selected subdirectory", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-new-button"));
    const dialog = await screen.findByTestId("wiki-new-document-dialog");
    fireEvent.change(within(dialog).getByTestId("wiki-new-directory-input"), {
      target: { value: "kx" }
    });
    fireEvent.change(within(dialog).getByTestId("wiki-new-file-input"), {
      target: { value: "metrics-playbook.md" }
    });
    expect(within(dialog).getByTestId("wiki-new-target-preview")).toHaveTextContent(
      "wiki/kx/metrics-playbook.md"
    );
    fireEvent.click(within(dialog).getByTestId("wiki-new-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("wiki-layout")).toHaveAttribute(
        "data-key",
        "kx/metrics-playbook.md"
      );
    });
    expect(screen.getByTestId("current-location")).toHaveTextContent(
      "/wiki?key=kx%2Fmetrics-playbook.md"
    );
  });

  it("jumps from 新建文档 to 新建目录 with the current target directory (UX-WIKI-021)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-new-button"));
    const documentDialog = await screen.findByTestId("wiki-new-document-dialog");
    fireEvent.change(within(documentDialog).getByTestId("wiki-new-directory-input"), {
      target: { value: "ops/playbooks" }
    });

    fireEvent.click(within(documentDialog).getByTestId("wiki-new-document-open-directory"));

    expect(screen.queryByTestId("wiki-new-document-dialog")).not.toBeInTheDocument();
    const directoryDialog = await screen.findByTestId("wiki-new-directory-dialog");
    expect(within(directoryDialog).getByTestId("wiki-new-directory-parent-input")).toHaveValue(
      "ops/playbooks"
    );
  });
});

describe("WikiEditor Markdown file operations (M47)", () => {
  it("downloads the saved raw Markdown for the selected document", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn(() => "blob:wiki-download");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");
    fireEvent.click(await screen.findByTestId("wiki-download-button"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/wiki/global%2Fsuperstore-analysis-playbook.md/raw"
      );
    });
    expect(createObjectURL).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:wiki-download");
  });

  it("opens upload preview from the library home and commits a new Markdown document", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-upload-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    const file = new File(
      ["---\nsummary: Uploaded\nsl_refs:\n  - mysql-aliyun/dataforai/superstore_orders\n---\n# Uploaded\n"],
      "uploaded.md",
      { type: "text/markdown" }
    );
    fireEvent.change(input, { target: { files: [file] } });

    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(dialog).toHaveTextContent("wiki/global/uploaded.md");
    });
    expect(dialog).toHaveTextContent("关联表");
    expect(dialog).toHaveTextContent("mysql-aliyun/dataforai/superstore_orders");
    const aclField = within(dialog).getByTestId("wiki-upload-access-editor-field");
    expect(within(aclField).getByLabelText("无人可见")).toBeChecked();
    fireEvent.click(within(aclField).getByLabelText("指定角色"));
    fireEvent.click(await within(aclField).findByLabelText("analyst"));

    // Selecting roles re-previews; wait for the form to return before editing directory.
    const directoryInput = await within(dialog).findByTestId("wiki-upload-directory-input");
    fireEvent.change(directoryInput, {
      target: { value: "ops/playbooks" }
    });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("wiki/ops/playbooks/uploaded.md");
    });

    // SC-01: a new upload without any declared role stays 无人可见 until the
    // administrator confirms it — the submit button stays disabled.
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "我确认上传后 Agent 暂时无法访问" })
    );
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent(
      "上传并保持无人可见"
    );

    fireEvent.click(screen.getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      const commit = fetchMock.mock.calls.find((call) => call[0] === "/api/wiki/upload/commit");
      expect(commit).toBeTruthy();
      const body = JSON.parse(String(commit?.[1]?.body));
      expect(body.key).toBe("ops/playbooks/uploaded.md");
      expect(body.markdown).toContain("# Uploaded");
      expect(body.sourceFileName).toBe("uploaded.md");
      // SC-05: the commit always carries the explicit access selection, the
      // preview digest and the empty confirmation.
      expect(body.access).toEqual({ mode: "set", allowed_roles: [] });
      expect(body.preview_digest).toBe("digest-");
      expect(body.confirmed_empty).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent(
        "/wiki?key=ops%2Fplaybooks%2Fuploaded.md"
      );
    });
  });

  it("opens upload overwrite preview for the current document", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-upload-replace-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    const file = new File(["# Replacement\n"], "replacement.md", { type: "text/markdown" });
    fireEvent.change(input, { target: { files: [file] } });

    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(dialog).toHaveTextContent("上传覆盖预检");
    });
    expect(dialog).toHaveTextContent("wiki/global/superstore-analysis-playbook.md");
    expect(within(dialog).getByTestId("wiki-upload-summary-source")).toHaveTextContent("replacement.md");
    expect(within(dialog).getByTestId("wiki-upload-summary-target")).toHaveTextContent(
      "wiki/global/superstore-analysis-playbook.md"
    );
    expect(within(dialog).getByTestId("wiki-upload-summary-existing")).toHaveTextContent("Existing title");
    expect(within(dialog).getByTestId("wiki-upload-summary-title")).toHaveTextContent("Uploaded");
    expect(within(dialog).getByTestId("wiki-upload-warnings")).toHaveTextContent("replacement.md");

    // P1-65 D2: the file declares nothing while the document has roles — a
    // declaration mismatch starts without a selection and cannot commit.
    expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
      "待选择（尚未确定）"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-preserve"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-editor-source")).toHaveTextContent(
        "保留现有授权"
      );
    });
    expect(within(dialog).getByTestId("wiki-upload-access-current")).toHaveTextContent(
      "analyst、finance_reader"
    );
    expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
      "analyst、finance_reader（保留现有授权）"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent(
      "覆盖并保留授权"
    );

    fireEvent.click(screen.getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      const commit = fetchMock.mock.calls.find((call) => call[0] === "/api/wiki/upload/commit");
      expect(commit).toBeTruthy();
      const body = JSON.parse(String(commit?.[1]?.body));
      expect(body.key).toBe("global/superstore-analysis-playbook.md");
      expect(body.mode).toBe("replace");
      expect(body.access).toEqual({ mode: "preserve_current" });
      expect(body.sourceFileName).toBe("replacement.md");
      // SC-05: the ORIGINAL file text is the commit source.
      expect(body.markdown).toBe("# Replacement\n");
    });
  });

  it("opens version history, previews a historical Markdown version and restores it", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    await waitFor(() => {
      expect(screen.getByTestId("wiki-read-body")).toHaveTextContent("Detailed notes here.");
    });
    fireEvent.click(await screen.findByTestId("wiki-version-button"));

    const dialog = await screen.findByTestId("wiki-version-history-dialog");
    await waitFor(() => {
      expect(dialog).toHaveTextContent("保留最近 5 版 Markdown 快照");
    });
    expect(dialog).toHaveTextContent("指标服务表设计草案.md");

    // UX-WIKI-031–035 / Spec 80: list-first table with business columns.
    // UX-WIKI-038–040 / Spec 83: pl-data-grid baseline + empty current actions.
    const table = within(dialog).getByTestId("wiki-version-table");
    expect(table.tagName).toBe("TABLE");
    expect(table.className).toContain("pl-data-grid");
    expect(table).toHaveTextContent("版本");
    expect(table).toHaveTextContent("变更说明");
    expect(table).toHaveTextContent("时间");
    expect(table).toHaveTextContent("操作");
    expect(table).not.toHaveTextContent("操作类型");
    expect(table).toHaveTextContent("上传覆盖");
    expect(table).toHaveTextContent("新建文档");
    expect(table).toHaveTextContent("修订 2（当前）");
    expect(table).toHaveTextContent("修订 1");
    // List-pane section title removed — Dialog title「版本记录」is enough.
    expect(dialog.querySelector(".pl-wiki-preflight-section-title")).toBeNull();
    expect(within(dialog).queryByRole("heading", { name: "历史版本" })).not.toBeInTheDocument();

    // Newest snapshot is current: no view/restore and no redundant 当前 hint.
    expect(screen.queryByTestId("wiki-version-view-v-upload-replace")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("wiki-version-restore-v-upload-replace")
    ).not.toBeInTheDocument();
    expect(dialog.querySelector(".pl-wiki-version-current-hint")).toBeNull();

    const css = loadAggregatedCss();
    expect(css).toMatch(/\.pl-wiki-version-row-actions\s*\{[^}]*inline-flex/s);
    expect(css).not.toMatch(/td\.pl-wiki-version-row-actions/);
    expect(css).not.toMatch(/\.pl-wiki-version-current-hint/);

    // No side-pane placeholder; detail stays lazy until 查看.
    expect(screen.queryByTestId("wiki-version-markdown-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("wiki-version-diff")).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("选择一个历史版本查看 Markdown 预览和 Diff。");
    expect(screen.queryByTestId("wiki-version-detail")).not.toBeInTheDocument();

    fireEvent.click(await screen.findByTestId("wiki-version-view-v-create"));
    await waitFor(() => {
      expect(screen.getByTestId("wiki-version-markdown-preview")).toHaveTextContent(
        "Initial body"
      );
    });
    expect(screen.getByTestId("wiki-version-diff")).toHaveTextContent("Detailed notes here");
    expect(screen.getByTestId("wiki-version-detail-meta")).toHaveTextContent("新建文档");

    fireEvent.click(screen.getByTestId("wiki-version-back-to-list"));
    await waitFor(() => {
      expect(screen.queryByTestId("wiki-version-markdown-preview")).not.toBeInTheDocument();
    });
    expect(within(dialog).getByTestId("wiki-version-table")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("wiki-version-restore-v-create"));
    const restoreDialog = await screen.findByTestId("wiki-restore-preflight");
    await waitFor(() => {
      expect(restoreDialog).toHaveTextContent("指标服务表设计草案");
    });
    expect(restoreDialog).toHaveTextContent("v-create");

    fireEvent.click(screen.getByTestId("wiki-restore-confirm"));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/wiki/global%2Fsuperstore-analysis-playbook.md/versions/v-create/restore",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ expected_version: "sha256:preview-baseline" }) })
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId("wiki-restore-preflight")).not.toBeInTheDocument();
    });
  });
});

describe("WikiEditor Tree View (P1)", () => {
  it("groups pages by directory and shows document title without visible raw path", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      expect(within(tree).getAllByTestId("wiki-tree-group").length).toBeGreaterThan(0);
    });
    const groups = within(tree).getAllByTestId("wiki-tree-group");
    const labels = groups.map((group) =>
      group.querySelector(".pl-wiki-tree-group-label")?.textContent
    );
    expect(labels).toEqual(expect.arrayContaining(["global", "poc", "kx"]));
    expect(groups[0]).toHaveTextContent("1 篇");

    // UX-WIKI-020: by default the tree only shows directories + counts,
    // no document rows.
    expect(
      within(tree).queryByRole("button", { name: /Superstore guide/ })
    ).not.toBeInTheDocument();

    // Searching reveals the matching document row with its summary as
    // the primary title.
    fireEvent.change(within(tree).getByTestId("wiki-tree-search"), {
      target: { value: "Superstore" }
    });
    const superstoreRow = within(tree).getByRole("button", { name: /Superstore guide/ });
    expect(superstoreRow.textContent).not.toContain("global/superstore-analysis-playbook.md");
    const title = superstoreRow.querySelector(".pl-wiki-tree-page-title")?.textContent;
    expect(title).toBe("Superstore guide");
  });

  it("renders nested directories and keeps ancestor folders during search", async () => {
    vi.stubGlobal("fetch", buildFetchMock(NESTED_WIKI_PAGES));
    renderWiki("/wiki");

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      expect(within(tree).getByRole("button", { name: /ops\s*2\s*篇/ })).toBeInTheDocument();
    });
    expect(within(tree).getByRole("button", { name: /playbooks\s*1\s*篇/ })).toBeInTheDocument();
    expect(within(tree).getByRole("button", { name: /runbooks\s*1\s*篇/ })).toBeInTheDocument();

    fireEvent.click(within(tree).getByRole("button", { name: /ops\s*2\s*篇/ }));
    expect(within(tree).queryByRole("button", { name: /Month end close/ })).not.toBeInTheDocument();

    fireEvent.change(within(tree).getByTestId("wiki-tree-search"), {
      target: { value: "Month end" }
    });

    expect(within(tree).getByRole("button", { name: /ops\s*1\s*篇/ })).toBeInTheDocument();
    expect(within(tree).getByRole("button", { name: /playbooks\s*1\s*篇/ })).toBeInTheDocument();
    expect(within(tree).getByRole("button", { name: /Month end close/ })).toBeInTheDocument();
    expect(within(tree).queryByRole("button", { name: /runbooks\s*1\s*篇/ })).not.toBeInTheDocument();
  });

  it("separates sidebar create-directory and create-document actions", async () => {
    const fetchMock = buildFetchMock(WIKI_PAGES, SOURCES, EMPTY_WIKI_DIRECTORIES);
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-sidebar-create-directory"));
    const directoryDialog = await screen.findByTestId("wiki-new-directory-dialog");
    expect(within(directoryDialog).getByTestId("wiki-new-directory-parent-input")).toHaveValue("global");
    fireEvent.change(within(directoryDialog).getByTestId("wiki-new-directory-name-input"), {
      target: { value: "playbooks" }
    });
    expect(within(directoryDialog).getByTestId("wiki-new-directory-target-preview")).toHaveTextContent(
      "wiki/global/playbooks/"
    );
    fireEvent.click(within(directoryDialog).getByTestId("wiki-new-directory-confirm"));

    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find((call) => call[0] === "/api/wiki/directories");
      expect(createCall).toBeTruthy();
      expect(JSON.parse(String(createCall?.[1]?.body))).toEqual({
        parent: "global",
        name: "playbooks"
      });
    });

    fireEvent.click(await screen.findByTestId("wiki-sidebar-create-document"));
    const documentDialog = await screen.findByTestId("wiki-new-document-dialog");
    expect(within(documentDialog).getByTestId("wiki-new-directory-input")).toHaveValue("global");
  });

  it("opens scoped directory menus for child directories and documents", async () => {
    vi.stubGlobal("fetch", buildFetchMock(NESTED_WIKI_PAGES));
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-sidebar-create-document"));
    let dialog = await screen.findByTestId("wiki-new-document-dialog");
    expect(within(dialog).getByTestId("wiki-new-directory-input")).toHaveValue("global");
    expect(dialog.querySelector('option[value="ops"]')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));

    const tree = await screen.findByTestId("wiki-tree");
    fireEvent.click(await within(tree).findByRole("button", { name: "ops/playbooks 目录操作" }));
    fireEvent.click(await within(tree).findByTestId("wiki-tree-create-document-ops-playbooks"));
    dialog = await screen.findByTestId("wiki-new-document-dialog");
    expect(within(dialog).getByTestId("wiki-new-directory-input")).toHaveValue("ops/playbooks");
    expect(within(dialog).getByTestId("wiki-new-target-preview")).toHaveTextContent(
      "wiki/ops/playbooks/new-note.md"
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));

    fireEvent.click(await within(tree).findByRole("button", { name: "ops/playbooks 目录操作" }));
    fireEvent.click(await within(tree).findByTestId("wiki-tree-create-directory-ops-playbooks"));
    const directoryDialog = await screen.findByTestId("wiki-new-directory-dialog");
    expect(within(directoryDialog).getByTestId("wiki-new-directory-parent-input")).toHaveValue(
      "ops/playbooks"
    );
  });
});

describe("WikiEditor directory and document governance (M56)", () => {
  it("creates a top-level directory via the 顶层目录 checkbox (UX-WIKI-008)", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-sidebar-create-directory"));
    const dialog = await screen.findByTestId("wiki-new-directory-dialog");
    const checkbox = within(dialog).getByTestId("wiki-new-directory-top-level-checkbox") as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    fireEvent.change(within(dialog).getByTestId("wiki-new-directory-name-input"), {
      target: { value: "browser-top" }
    });

    // Parent input is disabled + cleared when the top-level checkbox is on,
    // and the preview reflects wiki/browser-top/.
    expect(within(dialog).getByTestId("wiki-new-directory-parent-input")).toHaveValue("");
    expect(within(dialog).getByTestId("wiki-new-directory-parent-input")).toBeDisabled();
    expect(within(dialog).getByTestId("wiki-new-directory-target-preview")).toHaveTextContent(
      "wiki/browser-top/"
    );

    fireEvent.click(within(dialog).getByTestId("wiki-new-directory-confirm"));

    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find((call) => call[0] === "/api/wiki/directories");
      expect(createCall).toBeTruthy();
      const body = JSON.parse(String(createCall?.[1]?.body));
      expect(body).toEqual({ path: "browser-top" });
    });
  });

  it("deletes an empty directory through the WikiTree menu (UX-WIKI-010)", async () => {
    const fetchMock = buildFetchMock(WIKI_PAGES, SOURCES, EMPTY_WIKI_DIRECTORIES);
    vi.stubGlobal("fetch", fetchMock);
    // Start on the empty directory itself — after delete the URL must leave
    // that dir, otherwise the library panel keeps the same empty state.
    renderWiki("/wiki?dir=ops");

    const tree = await screen.findByTestId("wiki-tree");
    // Open the ops directory `...` menu and pick 删除目录.
    fireEvent.click(await within(tree).findByRole("button", { name: "ops 目录操作" }));
    const deleteItem = await within(tree).findByTestId("wiki-tree-delete-directory-ops");
    expect(deleteItem).not.toBeDisabled();
    fireEvent.click(deleteItem);

    const confirmDialog = await screen.findByTestId("wiki-delete-directory-dialog");
    expect(within(confirmDialog).getByTestId("wiki-delete-directory-target")).toHaveTextContent(
      "wiki/ops/"
    );

    fireEvent.click(within(confirmDialog).getByTestId("wiki-delete-directory-confirm"));

    await waitFor(() => {
      const deleteCall = fetchMock.mock.calls.find(
        (call) => call[0] === "/api/wiki/directories/ops" && call[1]?.method === "DELETE"
      );
      expect(deleteCall).toBeTruthy();
    });

    await waitFor(() => {
      expect(screen.getByTestId("current-location").textContent).toBe("/wiki");
    });
    expect(await screen.findByTestId("wiki-library-select-prompt")).toBeInTheDocument();
  });

  it("navigates to the parent directory after deleting a nested empty directory", async () => {
    const fetchMock = buildFetchMock(WIKI_PAGES, SOURCES, EMPTY_WIKI_DIRECTORIES);
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?dir=ops%2Fplaybooks");

    const tree = await screen.findByTestId("wiki-tree");
    fireEvent.click(
      await within(tree).findByRole("button", { name: "ops/playbooks 目录操作" })
    );
    fireEvent.click(
      await within(tree).findByTestId("wiki-tree-delete-directory-ops-playbooks")
    );

    const confirmDialog = await screen.findByTestId("wiki-delete-directory-dialog");
    fireEvent.click(within(confirmDialog).getByTestId("wiki-delete-directory-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("current-location").textContent).toContain("dir=ops");
      expect(screen.getByTestId("current-location").textContent).not.toContain(
        "ops/playbooks"
      );
    });
  });

  it("deletes the current Markdown document from the header actions (UX-WIKI-045)", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    expect(await screen.findByTestId("wiki-delete-document-button")).toHaveTextContent("删除文档");
    fireEvent.click(screen.getByTestId("wiki-delete-document-button"));

    const confirmDialog = await screen.findByTestId("wiki-delete-document-dialog");
    expect(within(confirmDialog).getByTestId("wiki-delete-document-target")).toHaveTextContent(
      "wiki/global/superstore-analysis-playbook.md"
    );

    fireEvent.click(within(confirmDialog).getByTestId("wiki-delete-document-confirm"));

    await waitFor(() => {
      const deleteCall = fetchMock.mock.calls.find(
        (call) =>
          call[0] === "/api/wiki/global%2Fsuperstore-analysis-playbook.md" &&
          call[1]?.method === "DELETE"
      );
      expect(deleteCall).toBeTruthy();
    });

    await waitFor(() => {
      expect(screen.getByTestId("current-location").textContent).toBe("/wiki?dir=global");
    });
  });

  it("disables 删除目录 for non-empty directories and explains why (UX-WIKI-010)", async () => {
    const fetchMock = buildFetchMock(WIKI_PAGES, SOURCES, [
      {
        path: "global",
        name: "global",
        documentCount: 1,
        explicit: true,
        empty: false
      }
    ]);
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const tree = await screen.findByTestId("wiki-tree");
    fireEvent.click(await within(tree).findByRole("button", { name: "global 目录操作" }));
    const deleteItem = await within(tree).findByTestId("wiki-tree-delete-directory-global");
    expect(deleteItem).toHaveAttribute("aria-disabled", "true");
    expect(deleteItem).toHaveTextContent("请先移动或删除内容");
    fireEvent.click(deleteItem);
    expect(within(tree).queryByTestId("wiki-tree-delete-directory-global")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "DELETE")).toBe(false);
  });

  it("renames a directory through the WikiTree menu (UX-WIKI-044 / Spec 109)", async () => {
    const fetchMock = buildFetchMock(WIKI_PAGES, SOURCES, EMPTY_WIKI_DIRECTORIES);
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?dir=ops");

    const tree = await screen.findByTestId("wiki-tree");
    fireEvent.click(await within(tree).findByRole("button", { name: "ops 目录操作" }));
    const renameItem = await within(tree).findByTestId("wiki-tree-rename-directory-ops");
    expect(renameItem).not.toBeDisabled();
    fireEvent.click(renameItem);

    const dialog = await screen.findByTestId("wiki-rename-directory-dialog");
    expect(within(dialog).getByTestId("wiki-rename-directory-source")).toHaveTextContent(
      "wiki/ops/"
    );

    const nameInput = within(dialog).getByTestId("wiki-rename-directory-name-input");
    fireEvent.change(nameInput, { target: { value: "operations" } });

    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-rename-directory-target")).toHaveTextContent(
        "wiki/operations/"
      );
    });

    fireEvent.click(within(dialog).getByTestId("wiki-rename-directory-confirm"));

    await waitFor(() => {
      const renameCall = fetchMock.mock.calls.find(
        (call) => call[0] === "/api/wiki/directories/rename" && call[1]?.method === "POST"
      );
      expect(renameCall).toBeTruthy();
      expect(JSON.parse(String(renameCall?.[1]?.body))).toEqual({
        sourcePath: "ops",
        newName: "operations"
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("current-location").textContent).toContain("dir=operations");
    });
  });

  it("moves the current document into another directory (UX-WIKI-011)", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-move-button"));
    const dialog = await screen.findByTestId("wiki-move-document-dialog");
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-move-target-key-preview")).toHaveTextContent(
        "wiki/global/superstore-analysis-playbook.md"
      );
    });

    // UX-WIKI-023: "目标目录" appears exactly once (the section title),
    // not duplicated as a separate field label.
    expect(within(dialog).getAllByText("目标目录")).toHaveLength(1);
    // UX-WIKI-024: moving a document does not need a content Diff.
    expect(within(dialog).queryByTestId("wiki-move-diff")).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("文档内容");

    // Pick a new target directory.
    const targetInput = within(dialog).getByTestId("wiki-move-target-directory-input");
    fireEvent.change(targetInput, { target: { value: "ops/playbooks" } });

    await waitFor(() => {
      const previewCall = fetchMock.mock.calls
        .filter(
          (call) =>
            typeof call[0] === "string" &&
            call[0].endsWith("/global%2Fsuperstore-analysis-playbook.md/move/preview")
        )
        .at(-1);
      expect(previewCall).toBeTruthy();
      const body = JSON.parse(String(previewCall?.[1]?.body));
      expect(body.targetDirectory).toBe("ops/playbooks");
    });

    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-move-target-key-preview")).toHaveTextContent(
        "wiki/ops/playbooks/superstore-analysis-playbook.md"
      );
    });

    fireEvent.click(within(dialog).getByTestId("wiki-move-confirm"));

    await waitFor(() => {
      const commitCall = fetchMock.mock.calls.find(
        (call) =>
          typeof call[0] === "string" &&
          call[0].endsWith("/global%2Fsuperstore-analysis-playbook.md/move")
      );
      expect(commitCall).toBeTruthy();
      const body = JSON.parse(String(commitCall?.[1]?.body));
      expect(body.targetDirectory).toBe("ops/playbooks");
    });
    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent(
        "/wiki?key=ops%2Fplaybooks%2Fsuperstore-analysis-playbook.md"
      );
    });
  });

  it("surfaces source file name, target key and titles in the upload preflight (UX-WIKI-013)", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-upload-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    const file = new File(["# Body\n"], "本地导入.md", { type: "text/markdown" });
    fireEvent.change(input, { target: { files: [file] } });

    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-summary-source")).toHaveTextContent(
        "本地导入.md"
      );
      expect(within(dialog).getByTestId("wiki-upload-summary-target")).toHaveTextContent(
        "wiki/global/本地导入.md"
      );
      expect(within(dialog).getByTestId("wiki-upload-summary-title")).toHaveTextContent(
        "Uploaded"
      );
    });
    expect(within(dialog).queryByTestId("wiki-upload-warnings")).not.toBeInTheDocument();
  });

  it("search matches title, tag, and sl_ref", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    const tree = await screen.findByTestId("wiki-tree");
    const search = within(tree).getByTestId("wiki-tree-search");
    // Search by tag
    fireEvent.change(search, { target: { value: "playbook" } });
    await waitFor(() => {
      expect(within(tree).queryByRole("button", { name: /Superstore guide/ })).not.toBeInTheDocument();
    });
    expect(within(tree).getByRole("button", { name: /Financial playbook/ })).toBeInTheDocument();

    // Search by linked table.
    fireEvent.change(search, { target: { value: "finance_orders" } });
    expect(within(tree).getByRole("button", { name: /Financial playbook/ })).toBeInTheDocument();
    expect(within(tree).queryByRole("button", { name: /POC active/ })).not.toBeInTheDocument();

    // Reset search: UX-WIKI-020 hides document rows again once the
    // search term is cleared and no document is active.
    fireEvent.change(search, { target: { value: "" } });
    expect(within(tree).queryByRole("button", { name: /POC active/ })).not.toBeInTheDocument();
  });
});

describe("Catalog table-level Wiki action", () => {
  let origFetch: typeof fetch | undefined;
  beforeEach(() => {
    origFetch = globalThis.fetch;
  });
  afterEach(() => {
    if (origFetch) {
      vi.stubGlobal("fetch", origFetch);
    } else {
      vi.unstubAllGlobals();
    }
  });

  it("renders a 查看关联的 业务 Wiki action for rows with Wiki refs", async () => {
    const { Catalog } = await import("../pages/Catalog");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/sources") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { tables: SOURCES }
          })
        );
      }
      return new Response(JSON.stringify({ ok: true, data: {} }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route path="/" element={<Catalog />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Catalog exposes the Wiki action through a RowMoreMenu, so we open
    // the menu for the superstore_orders row before asserting on the
    // menu item link.
    const triggers = await screen.findAllByTestId("row-more-trigger");
    fireEvent.click(triggers[0] ?? triggers[0]);

    const wikiLink = await screen.findByTestId("catalog-row-wiki-superstore_orders");
    expect(wikiLink).toHaveTextContent("查看关联的 业务 Wiki");
    expect(wikiLink).toHaveAttribute(
      "href",
      "/wiki?sl_ref=mysql-aliyun%2Fdataforai%2Fsuperstore_orders"
    );
  });
});

describe("Wiki home and tree visual clarity (M64 / Spec 105)", () => {
  it("shows select prompt on /wiki and a scoped Markdown list after directory selection (Spec 105)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    const home = await screen.findByTestId("wiki-library-home");
    expect(home).not.toHaveTextContent("按目录管理业务口径文档");
    expect(await screen.findByTestId("wiki-library-select-prompt")).toBeInTheDocument();
    expect(screen.queryByTestId("wiki-library-groups")).not.toBeInTheDocument();

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      expect(within(tree).getByRole("button", { name: /global\s*1\s*篇/ })).toBeInTheDocument();
    });
    fireEvent.click(within(tree).getByRole("button", { name: /global\s*1\s*篇/ }));

    const documents = await screen.findByTestId("wiki-library-documents");
    const items = within(documents).getAllByTestId("wiki-library-document");
    expect(items.length).toBeGreaterThan(0);
    const firstItem = items[0];
    expect(within(firstItem).getByTestId("wiki-library-document-title").textContent).toMatch(
      /\S+/
    );
    const path = within(firstItem).getByTestId("wiki-library-document-path");
    expect(path.textContent).toMatch(/^wiki\/.+/);
    expect(path).toHaveAttribute("translate", "no");
    expect(path.className).toContain("notranslate");
    const access = within(firstItem).getByTestId(
      "wiki-library-agent-access-global/superstore-analysis-playbook.md"
    );
    expect(access).toHaveAttribute("data-kind", "none");
    expect(access).toHaveTextContent("无人可见");
  });

  it("does not render triangle or chevron glyphs anywhere in the /wiki home or sidebar (M64)", async () => {
    vi.stubGlobal("fetch", buildFetchMock(NESTED_WIKI_PAGES));
    renderWiki("/wiki");

    const tree = await screen.findByTestId("wiki-tree");
    // 等 fetch mock 完成的实际目录组渲染
    await waitFor(() => {
      expect(within(tree).getAllByTestId("wiki-tree-group").length).toBeGreaterThan(0);
    });

    const body = document.body;
    const text = body.textContent ?? "";
    for (const glyph of ["▼", "▶", "▾", "▸"]) {
      expect(text).not.toContain(glyph);
    }

    // 目录 row 仍然有可访问展开状态
    const group = within(tree).getAllByTestId("wiki-tree-group")[0];
    expect(group).toHaveAttribute("aria-expanded");
    // Spec 105：未选中时 accessible name 为「选择目录」
    const toggle = within(group).getByTestId("wiki-tree-group-toggle");
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle).toHaveAttribute("aria-expanded", group.getAttribute("aria-expanded"));
    expect(toggle).toHaveAccessibleName(/.+\s+\d+\s+篇，(收起目录|展开目录|选择目录)/);
  });

  it("separates 目标目录 / 目标 Wiki 路径 / status badge in the upload preflight (M64)", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki");

    fireEvent.click(await screen.findByTestId("wiki-upload-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    const file = new File(
      ["# Body\n"],
      "smoke.md",
      { type: "text/markdown" }
    );
    fireEvent.change(input, { target: { files: [file] } });

    const dialog = await screen.findByTestId("wiki-upload-preflight");
    const target = within(dialog).getByTestId("wiki-upload-target");

    // 1) 目标 section 仍能区分 目标目录 input + 目标 Wiki 路径 preview
    expect(within(target).getByTestId("wiki-upload-directory-input")).toBeInTheDocument();
    expect(within(target).getByTestId("wiki-upload-target-path")).toBeInTheDocument();
    expect(within(target).getByTestId("wiki-upload-target-path").textContent).toContain("wiki/");

    // 2) 新建 / 覆盖状态使用稳定 badge testid
    expect(within(target).getByTestId("wiki-upload-target-status")).toBeInTheDocument();

    // 3) 解析摘要里 label / value class contract
    const summary = within(dialog).getByTestId("wiki-upload-summary");
    const summaryRows = ["source", "target", "existing", "title", "refs"] as const;
    for (const key of summaryRows) {
      const row = within(summary).getByTestId(`wiki-upload-summary-${key}`);
      const dt = row.querySelector("dt");
      const dd = row.querySelector("dd");
      expect(dt).not.toBeNull();
      expect(dd).not.toBeNull();
      expect(dt!.className).toContain("pl-wiki-preflight-summary-label");
      expect(dd!.className).toContain("pl-wiki-preflight-summary-value");
    }

    // 4) 关联表纳入 summary row，旧的游离 <p> 已移除
    const refsRow = within(summary).getByTestId("wiki-upload-summary-refs");
    expect(refsRow).toHaveTextContent("关联表");
  });
});

describe("Wiki directory-scoped library (Spec 105)", () => {
  it("lists recursive descendants under the selected directory prefix", async () => {
    vi.stubGlobal("fetch", buildFetchMock(NESTED_WIKI_PAGES));
    renderWiki("/wiki?dir=ops");

    const summary = await screen.findByTestId("wiki-library-summary");
    await waitFor(() => {
      expect(summary).toHaveTextContent("wiki/ops");
      expect(summary).toHaveTextContent("2 篇");
    });
    const documents = screen.getByTestId("wiki-library-documents");
    expect(documents).toHaveTextContent("Month end close");
    expect(documents).toHaveTextContent("Incident response");
    expect(documents).not.toHaveTextContent("Superstore guide");
  });

  it("marks the selected directory active in the tree", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?dir=global");

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      const active = within(tree)
        .getAllByTestId("wiki-tree-group")
        .find((el) => el.getAttribute("data-selected") === "true");
      expect(active).toBeTruthy();
      expect(active).toHaveTextContent("global");
    });
  });

  it("opens a document from the scoped list and clears dir from the URL", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?dir=global");

    fireEvent.click(
      await screen.findByTestId("wiki-library-document-button-global/superstore-analysis-playbook.md")
    );
    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent(
        "/wiki?key=global%2Fsuperstore-analysis-playbook.md"
      );
    });
    expect(screen.getByTestId("current-location")).not.toHaveTextContent("dir=");
  });

  it("returns to the directory library when clicking the parent directory from a document", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const tree = await screen.findByTestId("wiki-tree");
    await waitFor(() => {
      expect(within(tree).getByRole("button", { name: /global\s*1\s*篇/ })).toBeInTheDocument();
    });
    fireEvent.click(within(tree).getByRole("button", { name: /global\s*1\s*篇，选择目录/ }));

    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent("/wiki?dir=global");
    });
    expect(await screen.findByTestId("wiki-library-documents")).toBeInTheDocument();
  });
});

describe("Business Wiki upload authorization (Spec 193 §5 / SC-01 – SC-05)", () => {
  async function openUpload(content: string, fileName = "uploaded.md") {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki");
    fireEvent.click(await screen.findByTestId("wiki-upload-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File([content], fileName, { type: "text/markdown" })] }
    });
    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access")).toBeInTheDocument();
    });
    return { dialog, fetchMock };
  }

  it("uses the uploaded declaration as the initial selection and shows its source", async () => {
    const { dialog } = await openUpload(
      "---\nallowed_roles: [analyst, finance_reader]\n---\n# Uploaded\n"
    );

    expect(within(dialog).getByTestId("wiki-upload-access-editor-source")).toHaveTextContent(
      "来自上传文件"
    );
    expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
      "analyst、finance_reader（来自上传文件）"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent("上传并授权");
    // The selection is editable.
    expect(within(dialog).getByLabelText("analyst")).toBeChecked();
  });

  it("blocks the commit of a file without any declared role until it is confirmed", async () => {
    const { dialog } = await openUpload("---\nsummary: Uploaded\n---\n# Uploaded\n");

    expect(within(dialog).getByTestId("wiki-upload-access-editor-source")).toHaveTextContent(
      "重新设置"
    );
    expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
      "无人可见（重新设置）"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent(
      "上传并保持无人可见"
    );
  });

  it("requires the independent all-roles confirmation for a file that declares [*]", async () => {
    const { dialog } = await openUpload("---\nallowed_roles: ['*']\n---\n# Uploaded\n");

    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent(
      "上传并设为所有角色可见"
    );
    const confirm = within(dialog).getByRole("checkbox", { name: "我确认所有角色可见" });
    expect(confirm).not.toBeChecked();
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
  });

  it("blocks a corrupt uploaded declaration until it is explicitly re-set", async () => {
    const { dialog, fetchMock } = await openUpload(
      "---\nallowed_roles: finance\n---\n# Uploaded\n"
    );

    expect(within(dialog).getByTestId("wiki-upload-access-corrupt")).toBeInTheDocument();
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();

    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-ignore-corrupt"));
    await waitFor(() => {
      expect(
        within(dialog).queryByTestId("wiki-upload-access-corrupt")
      ).not.toBeInTheDocument();
    });

    // The empty state still needs its own confirmation.
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "我确认上传后 Agent 暂时无法访问" })
    );
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });

    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      const commit = fetchMock.mock.calls.find((call) => call[0] === "/api/wiki/upload/commit");
      expect(commit).toBeTruthy();
      const body = JSON.parse(String(commit?.[1]?.body));
      expect(body.access).toEqual({ mode: "set", allowed_roles: [] });
      expect(body.confirmed_empty).toBe(true);
    });
  });

  it("shows the current / uploaded / final comparison for a replace upload", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");
    fireEvent.click(await screen.findByTestId("wiki-upload-replace-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(["---\nallowed_roles: [analyst]\n---\n# Replacement\n"], "replacement.md", {
            type: "text/markdown"
          })
        ]
      }
    });

    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-current")).toHaveTextContent(
        "analyst、finance_reader"
      );
    });
    expect(within(dialog).getByTestId("wiki-upload-access-uploaded")).toHaveTextContent("analyst");
    // P1-65: the narrowing upload is never adopted nor preserved by default.
    expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
      "待选择（尚未确定）"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();

    // The uploaded declaration is visible but not adopted until requested.
    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-adopt"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
        "analyst（来自上传文件）"
      );
    });
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent(
      "覆盖并更新授权"
    );
  });
});

/** P1-65 — replace-upload YAML ACL adoption (SC-01 – SC-13). */
describe("Wiki replace upload declaration difference gate (P1-65 / REQ-030-086)", () => {
  const REPLACE_KEY = "global/superstore-analysis-playbook.md";

  /** The uploaded Markdown carrying one declaration. */
  function markdownWith(acl: WikiAclState): string {
    switch (acl.state) {
      case "missing":
        return "---\nsummary: Uploaded\n---\n# Replacement\n";
      case "empty":
        return "---\nallowed_roles: []\n---\n# Replacement\n";
      case "all":
        return "---\nallowed_roles: ['*']\n---\n# Replacement\n";
      case "corrupt":
        return "---\nallowed_roles: finance\n---\n# Replacement\n";
      case "roles":
        return `---\nallowed_roles: [${acl.roles.join(", ")}]\n---\n# Replacement\n`;
    }
  }

  async function openReplace(current: WikiAclState, uploaded: WikiAclState) {
    const pages = [
      { ...WIKI_PAGES[0], access: accessEntry({ acl: current }) },
      ...WIKI_PAGES.slice(1)
    ];
    const fetchMock = buildFetchMock(pages);
    vi.stubGlobal("fetch", fetchMock);
    renderWiki(`/wiki?key=${encodeURIComponent(REPLACE_KEY)}`);
    fireEvent.click(await screen.findByTestId("wiki-upload-replace-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [new File([markdownWith(uploaded)], "replacement.md", { type: "text/markdown" })]
      }
    });
    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-final")).toBeInTheDocument();
    });
    return { dialog, fetchMock };
  }

  function commitCalls(fetchMock: ReturnType<typeof buildFetchMock>) {
    return fetchMock.mock.calls.filter((call) => call[0] === "/api/wiki/upload/commit");
  }

  function previewBodies(fetchMock: ReturnType<typeof buildFetchMock>) {
    return fetchMock.mock.calls
      .filter((call) => call[0] === "/api/wiki/upload/preview")
      .map((call) => JSON.parse(String(call[1]?.body)));
  }

  const roles = (...ids: string[]): WikiAclState => ({ state: "roles", roles: ids });
  const corrupt: WikiAclState = { state: "corrupt", detail: "allowed_roles 不是数组" };

  const DIFFERENCE_MATRIX: Array<[string, WikiAclState, WikiAclState]> = [
    ["M1 widen", roles("analyst"), roles("analyst", "finance_reader")],
    ["M2 narrow", roles("analyst", "finance_reader"), roles("analyst")],
    ["M3 role replace", roles("analyst"), roles("finance_reader")],
    ["M4 all → roles", { state: "all" }, roles("analyst")],
    ["M4b roles → all", roles("analyst"), { state: "all" }],
    ["M5 roles → missing", roles("analyst"), { state: "missing" }],
    ["M5b roles → empty", roles("analyst"), { state: "empty" }],
    ["M5c missing → roles", { state: "missing" }, roles("analyst")],
    ["M5d empty → roles", { state: "empty" }, roles("analyst")],
    ["M6 missing → empty", { state: "missing" }, { state: "empty" }],
    ["M7 empty → missing", { state: "empty" }, { state: "missing" }],
    ["M8 uploaded corrupt, current roles", roles("analyst"), corrupt],
    ["M8b uploaded corrupt, current missing", { state: "missing" }, corrupt],
    ["M9 current corrupt, uploaded roles", corrupt, roles("analyst")],
    ["M9b both corrupt", corrupt, corrupt]
  ];

  it.each(DIFFERENCE_MATRIX)(
    "SC-01 %s: starts without a selection, commit disabled, no commit sent",
    async (_label, current, uploaded) => {
      const { dialog, fetchMock } = await openReplace(current, uploaded);

      expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
        "待选择（尚未确定）"
      );
      expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
      expect(within(dialog).getByTestId("wiki-upload-commit-reason")).toBeInTheDocument();
      expect(within(dialog).getByTestId("wiki-upload-access-preserve")).toBeInTheDocument();
      // The initial preview carries no selection: the server suggestion is not a choice.
      expect(previewBodies(fetchMock)).toHaveLength(1);
      expect(previewBodies(fetchMock)[0].access).toBeUndefined();

      fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
      expect(commitCalls(fetchMock)).toHaveLength(0);
    }
  );

  it("SC-06 keeps 未声明 and 显式 [] apart in the declaration summaries", async () => {
    const { dialog } = await openReplace({ state: "missing" }, { state: "empty" });
    expect(within(dialog).getByTestId("wiki-upload-access-current")).toHaveTextContent(
      "未声明（无人可见）"
    );
    expect(within(dialog).getByTestId("wiki-upload-access-uploaded")).toHaveTextContent(
      "显式 []（无人可见）"
    );
  });

  it("SC-12 a legal same-key declaration defaults to preserve_current (reordered/duplicated roles)", async () => {
    const { dialog, fetchMock } = await openReplace(
      roles("analyst", "finance_reader"),
      roles("finance_reader", "analyst", "analyst")
    );

    expect(within(dialog).getByTestId("wiki-upload-access-editor-source")).toHaveTextContent(
      "保留现有授权"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toHaveTextContent("覆盖并保留授权");
    expect(within(dialog).queryByTestId("wiki-upload-access-adopt")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    const body = JSON.parse(String(commitCalls(fetchMock)[0][1]?.body));
    expect(body.access).toEqual({ mode: "preserve_current" });
  });

  it("SC-13 a same-key missing declaration still needs the empty confirmation", async () => {
    const { dialog } = await openReplace({ state: "missing" }, { state: "missing" });
    expect(within(dialog).getByTestId("wiki-upload-access-editor-source")).toHaveTextContent(
      "保留现有授权"
    );
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "我确认上传后 Agent 暂时无法访问" })
    );
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
  });

  it("SC-02 explicit preserve_current re-previews, binds the digest and commits", async () => {
    const { dialog, fetchMock } = await openReplace(
      roles("analyst"),
      roles("analyst", "finance_reader")
    );

    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-preserve"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
        "analyst（保留现有授权）"
      );
    });
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    expect(previewBodies(fetchMock).at(-1)?.access).toEqual({ mode: "preserve_current" });

    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    const body = JSON.parse(String(commitCalls(fetchMock)[0][1]?.body));
    expect(body.access).toEqual({ mode: "preserve_current" });
    expect(body.preview_digest).toBe("digest-preserve_current");
    expect(body.markdown).toContain("allowed_roles: [analyst, finance_reader]");
  });

  it("SC-03 explicit use_uploaded re-previews, binds the digest and commits", async () => {
    const { dialog, fetchMock } = await openReplace(
      roles("analyst", "finance_reader"),
      roles("analyst")
    );

    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-adopt"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
        "analyst（来自上传文件）"
      );
    });
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    expect(previewBodies(fetchMock).at(-1)?.access).toEqual({ mode: "use_uploaded" });

    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    const body = JSON.parse(String(commitCalls(fetchMock)[0][1]?.body));
    expect(body.access).toEqual({ mode: "use_uploaded" });
    expect(body.preview_digest).toBe("digest-use_uploaded");
  });

  it("SC-11 explicit set differs from current and uploaded and never falls back", async () => {
    const { dialog, fetchMock } = await openReplace(
      roles("analyst"),
      roles("analyst", "finance_reader")
    );

    const field = within(dialog).getByTestId("wiki-upload-access-editor-field");
    fireEvent.click(within(field).getByLabelText("指定角色"));
    fireEvent.click(await within(field).findByLabelText("finance_reader"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-final")).toHaveTextContent(
        "finance_reader（重新设置）"
      );
    });
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });

    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    const body = JSON.parse(String(commitCalls(fetchMock)[0][1]?.body));
    expect(body.access).toEqual({ mode: "set", allowed_roles: ["finance_reader"] });
    expect(body.preview_digest).toBe("digest-finance_reader");
  });

  it("SC-10 uploaded corrupt cannot be adopted; replace may preserve the current declaration", async () => {
    const { dialog, fetchMock } = await openReplace(roles("analyst"), corrupt);

    expect(within(dialog).getByTestId("wiki-upload-access-corrupt")).toBeInTheDocument();
    expect(within(dialog).queryByTestId("wiki-upload-access-adopt")).not.toBeInTheDocument();
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();

    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-preserve"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    expect(JSON.parse(String(commitCalls(fetchMock)[0][1]?.body)).access).toEqual({
      mode: "preserve_current"
    });
  });

  it("SC-10 uploaded corrupt: replace may explicitly re-set after ignoring the declaration", async () => {
    const { dialog, fetchMock } = await openReplace(roles("analyst"), corrupt);

    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-ignore-corrupt"));
    await waitFor(() => {
      expect(
        within(dialog).queryByTestId("wiki-upload-access-corrupt")
      ).not.toBeInTheDocument();
    });
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "我确认上传后 Agent 暂时无法访问" })
    );
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    const body = JSON.parse(String(commitCalls(fetchMock)[0][1]?.body));
    expect(body.access).toEqual({ mode: "set", allowed_roles: [] });
    expect(body.confirmed_empty).toBe(true);
  });

  it("SC-10 current corrupt: explicit use_uploaded of a legal declaration repairs it", async () => {
    const { dialog, fetchMock } = await openReplace(corrupt, roles("analyst"));

    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-adopt"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    expect(JSON.parse(String(commitCalls(fetchMock)[0][1]?.body)).access).toEqual({
      mode: "use_uploaded"
    });
  });

  it("SC-10 both corrupt: no adopt action, preserve remains reachable", async () => {
    const { dialog } = await openReplace(corrupt, corrupt);

    expect(within(dialog).queryByTestId("wiki-upload-access-adopt")).not.toBeInTheDocument();
    expect(within(dialog).getByTestId("wiki-upload-access-preserve")).toBeInTheDocument();
    expect(within(dialog).getByTestId("wiki-upload-confirm")).toBeDisabled();
  });

  it("SC-09 / SC-10 create: no preserve action; a legal upload starts from use_uploaded, corrupt must be re-set", async () => {
    const fetchMock = buildFetchMock();
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki");
    fireEvent.click(await screen.findByTestId("wiki-upload-button"));
    const input = screen.getByTestId("wiki-upload-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(["---\nallowed_roles: [analyst]\n---\n# New\n"], "new.md", {
            type: "text/markdown"
          })
        ]
      }
    });
    const dialog = await screen.findByTestId("wiki-upload-preflight");
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-access-editor-source")).toHaveTextContent(
        "来自上传文件"
      );
    });
    expect(within(dialog).queryByTestId("wiki-upload-access-preserve")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
  });

  it("SC-14 a selection change discards the stale digest and re-previews before commit", async () => {
    const { dialog, fetchMock } = await openReplace(
      roles("analyst", "finance_reader"),
      roles("analyst")
    );

    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-preserve"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    fireEvent.click(within(dialog).getByTestId("wiki-upload-access-adopt"));
    // The digest of the preserve preview must not stay usable for use_uploaded.
    await waitFor(() => {
      expect(previewBodies(fetchMock).at(-1)?.access).toEqual({ mode: "use_uploaded" });
    });
    await waitFor(() => {
      expect(within(dialog).getByTestId("wiki-upload-confirm")).not.toBeDisabled();
    });
    fireEvent.click(within(dialog).getByTestId("wiki-upload-confirm"));
    await waitFor(() => {
      expect(commitCalls(fetchMock)).toHaveLength(1);
    });
    const body = JSON.parse(String(commitCalls(fetchMock)[0][1]?.body));
    expect(body.access).toEqual({ mode: "use_uploaded" });
    expect(body.preview_digest).toBe("digest-use_uploaded");
  });
});

describe("Business Wiki read / list authorization status (Spec 193 §6.1 / SC-06 – SC-09)", () => {
  it("shows the compact authorization summary and the access drawer entry on the read view", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    const summary = await screen.findByTestId("wiki-access-summary");
    expect(summary).toHaveTextContent("可访问角色：");
    expect(summary).toHaveTextContent("analyst、finance_reader");
    expect(summary).toHaveTextContent("1 个角色缺少读取通道");
    expect(screen.getByTestId("wiki-manage-access-button")).toBeEnabled();
  });

  it("disables the access drawer entry while the editor has an unsaved draft", async () => {
    vi.stubGlobal("fetch", buildFetchMock());
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-edit-button"));
    fireEvent.change(await screen.findByTestId("wiki-edit-textarea"), {
      target: { value: "# Edited" }
    });

    const button = screen.getByTestId("wiki-manage-access-button");
    expect(button).toBeDisabled();
    expect(screen.getByTestId("wiki-manage-access-blocked")).toHaveTextContent(
      "请先保存或放弃正文草稿"
    );
  });

  it("lists one primary authorization status per row and filters without per-row access calls", async () => {
    const pages = [
      {
        key: "global/none.md",
        summary: "None",
        tags: [],
        slRefs: [],
        access: accessEntry({ acl: { state: "missing" } })
      },
      {
        key: "global/roles.md",
        summary: "Roles",
        tags: [],
        slRefs: [],
        access: accessEntry({
          acl: { state: "roles", roles: ["analyst"] },
          declared_role_count: 1,
          declared_without_read: 1
        })
      },
      {
        key: "global/all.md",
        summary: "All",
        tags: [],
        slRefs: [],
        access: accessEntry({ acl: { state: "all" }, declared_role_count: null })
      },
      {
        key: "global/broken.md",
        summary: "Broken",
        tags: [],
        slRefs: [],
        access: accessEntry({
          acl: { state: "corrupt", detail: "broken" },
          declared_role_count: null
        })
      }
    ];
    const fetchMock = buildFetchMock(pages as never);
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?dir=global");

    await screen.findByTestId("wiki-library-documents");
    expect(screen.getByTestId("wiki-library-access-status-global/none.md-primary")).toHaveTextContent(
      "无人可见"
    );
    expect(
      screen.getByTestId("wiki-library-access-status-global/roles.md-primary")
    ).toHaveTextContent("1 个角色");
    expect(
      screen.getByTestId("wiki-library-access-status-global/roles.md-secondary")
    ).toHaveTextContent("1 个角色缺少读取通道");
    expect(
      screen.getByTestId("wiki-library-access-status-global/all.md-primary")
    ).toHaveTextContent("所有角色可见");
    expect(
      screen.getByTestId("wiki-library-access-status-global/broken.md-primary")
    ).toHaveTextContent("授权异常");

    // The filter is a view concern only.
    fireEvent.click(screen.getByTestId("wiki-library-access-filter-none"));
    await waitFor(() => {
      expect(screen.getAllByTestId("wiki-library-document")).toHaveLength(1);
    });
    expect(screen.getByTestId("wiki-library-document-title")).toHaveTextContent("None");

    fireEvent.click(screen.getByTestId("wiki-library-access-filter-all"));
    await waitFor(() => {
      expect(screen.getAllByTestId("wiki-library-document")).toHaveLength(4);
    });

    // The list never calls the per-document access API.
    const perRowCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).endsWith("/access")
    );
    expect(perRowCalls).toHaveLength(0);
  });

  it("renders the access_update version operation with the registered label", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/wiki") {
        return new Response(
          JSON.stringify({ ok: true, data: { pages: WIKI_PAGES, directories: [] } })
        );
      }
      if (isFormalRolesListUrl(url)) {
        return new Response(
          JSON.stringify({ ok: true, data: { roles: [{ id: "analyst" }] } })
        );
      }
      if (url === "/api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: [] } }));
      }
      if (url === "/api/wiki/global%2Fsuperstore-analysis-playbook.md/versions") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key: "global/superstore-analysis-playbook.md",
              retentionLimit: 5,
              versions: [
                {
                  versionId: "v-access",
                  key: "global/superstore-analysis-playbook.md",
                  createdAt: "2026-10-27T08:00:00.000Z",
                  operation: "access_update",
                  title: "Superstore guide",
                  contentHash: "hash-access"
                }
              ]
            }
          })
        );
      }
      const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
      if (pageMatch) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key: decodeURIComponent(pageMatch[1]),
              frontmatter: { summary: "Superstore guide" },
              content: "# Superstore guide",
              rawMarkdown: "# Superstore guide",
              file_version: "sha256:fixture",
              acl: { state: "missing" }
            }
          })
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");

    fireEvent.click(await screen.findByTestId("wiki-version-button"));
    const dialog = await screen.findByTestId("wiki-version-history-dialog");
    await waitFor(() => {
      expect(dialog).toHaveTextContent("管理访问权限");
    });
  });
});

/**
 * REQ-0160 — the wiki list query carries a bounded `staleTime: 60_000`
 * (never `Infinity`): a remount within the window reuses the cached list
 * and must not force a full refetch.
 */
describe("wiki list staleTime (REQ-0160)", () => {
  it("a remount within staleTime reuses the cached list without refetching", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/wiki") {
        return new Response(JSON.stringify({ ok: true, data: { pages: WIKI_PAGES, directories: [] } }));
      }
      if (url === "/api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: SOURCES } }));
      }
      const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
      if (pageMatch) {
        const key = decodeURIComponent(pageMatch[1]);
        const page = WIKI_PAGES.find((p) => p.key === key);
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key,
              frontmatter: { summary: page?.summary, tags: page?.tags ?? [], sl_refs: page?.slRefs ?? [] },
              content: `# ${page?.summary ?? ""}`,
              rawMarkdown: `---\n---\n# ${page?.summary ?? ""}`
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderWith = () =>
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/wiki"]}>
            <Routes><Route path="/wiki" element={<WikiEditor />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

    const first = renderWith();
    expect(await screen.findByTestId("wiki-sidebar")).toBeInTheDocument();
    const listCallsAfterFirstMount = fetchMock.mock.calls.filter(
      (call) => String(call[0]) === "/api/wiki"
    ).length;
    expect(listCallsAfterFirstMount).toBe(1);
    first.unmount();

    renderWith();
    expect(await screen.findByTestId("wiki-sidebar")).toBeInTheDocument();
    const listCallsAfterRemount = fetchMock.mock.calls.filter(
      (call) => String(call[0]) === "/api/wiki"
    ).length;
    expect(listCallsAfterRemount).toBe(1);
  });
});

describe("wiki list staleTime r2 (REQ-0160 review)", () => {
  it("refetches the list after the 60s staleTime expires", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/wiki") {
        return new Response(JSON.stringify({ ok: true, data: { pages: WIKI_PAGES, directories: [] } }));
      }
      if (url === "/api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: SOURCES } }));
      }
      const pageMatch = url.match(/^\/api\/wiki\/(.+)$/);
      if (pageMatch) {
        const key = decodeURIComponent(pageMatch[1]);
        const page = WIKI_PAGES.find((p) => p.key === key);
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              key,
              frontmatter: { summary: page?.summary, tags: page?.tags ?? [], sl_refs: page?.slRefs ?? [] },
              content: `# ${page?.summary ?? ""}`,
              rawMarkdown: `---\n---\n# ${page?.summary ?? ""}`
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderWith = () =>
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/wiki"]}>
            <Routes><Route path="/wiki" element={<WikiEditor />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

    const first = renderWith();
    expect(await screen.findByTestId("wiki-sidebar")).toBeInTheDocument();
    const listCalls = () => fetchMock.mock.calls.filter((call) => String(call[0]) === "/api/wiki").length;
    expect(listCalls()).toBe(1);
    first.unmount();

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    try {
      renderWith();
      expect(await screen.findByTestId("wiki-sidebar")).toBeInTheDocument();
      expect(listCalls()).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

it("isolates the editor and automatic preview from a failed document switch (UX-WIKI-048)", async () => {
  const read = buildFetchMock();
  const next = "/api/wiki/" + encodeURIComponent("poc/active-analysis.md");
  let fail = true;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (fail && String(input) === next && !init?.method) return new Response("", { status: 500 });
    return read(input, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWiki("/wiki?key=global%2Fsuperstore-analysis-playbook.md");
  expect(await screen.findByTestId("wiki-read-title")).toHaveTextContent("Superstore guide");
  fireEvent.click(within(screen.getByTestId("wiki-tree")).getByRole("button", { name: /poc\s*1\s*篇，选择目录/ }));
  fireEvent.click(await screen.findByTestId("wiki-library-document-button-poc/active-analysis.md"));
  expect(await screen.findByTestId("async-region-error")).toHaveTextContent("文档正文加载失败");
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  for (const name of ["wiki-read-body", "wiki-edit-button", "wiki-save-preflight", "wiki-delete-document-button"]) {
    expect(screen.queryByTestId(name)).not.toBeInTheDocument();
  }
  expect(fetchMock.mock.calls.some(([url, init]) => String(url) === next && init?.method === "PUT")).toBe(false);
  fail = false;
  fireEvent.click(screen.getByTestId("async-region-retry"));
  fireEvent.click(await screen.findByTestId("wiki-edit-button"));
  const editor = await screen.findByTestId("wiki-edit-textarea");
  expect((editor as HTMLTextAreaElement).value).toContain("POC active");
  await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) =>
    String(url) === next && init?.method === "PUT" && String(init.body).includes("POC active")
  )).toBe(true));
  expect(fetchMock.mock.calls.some(([url, init]) =>
    String(url) === next && String(init?.body).includes("Superstore guide")
  )).toBe(false);
});

it("keeps the Wiki creation dialogs on the same modal layer as their overlay (UX-WIKI-050)", () => {
  const css = loadAggregatedCss();
  for (const selector of [".pl-wiki-new-document-content", ".pl-wiki-preflight-overlay"]) {
    const rule = css.split(selector + " {")[1]?.split("}")[0];
    expect(rule).toContain("z-index: var(--z-modal)");
    expect(rule).not.toMatch(/\bz-\d+\b/);
  }
});
