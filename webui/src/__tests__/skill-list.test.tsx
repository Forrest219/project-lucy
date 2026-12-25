// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { confirmApi } from "../components/ui";
import { SkillList } from "../pages/skills/SkillList";
import type { SkillAsset, SkillWritePreview } from "../lib/skills";
import { isFormalRolesListUrl } from "./helpers/formalRolesListUrl";

const skill: SkillAsset = {
  name: "profit-check",
  domain: "kx_financial",
  title: "Profit Check",
  version: "1.0.0",
  status: "draft",
  roles_allowed: ["analyst"],
  prerequisites: { sources: ["orders"], measures: [], wiki_docs: [] },
  triggers: ["profit"],
  eval_cases: [],
  description: "Check profit",
  owner: "",
  uri: "lucy-skill://kx_financial/profit-check",
  relativePath: "skills/kx_financial/SKILL.md",
  file_version: "version-1",
  content: "# Body\n\n## First\nText\n\n## Second\nText",
  validation: { valid: true, issues: [] }
};

const corruptOwnerSkill: SkillAsset = {
  ...skill,
  name: "corrupt-owner",
  owner: "",
  owner_invalid: true,
  uri: "lucy-skill://kx_financial/corrupt-owner"
};

function previewFor(body: Record<string, unknown>, operation: "create" | "update" = "update"): SkillWritePreview {
  const roles = (body.roles_allowed as string[]) ?? [];
  return {
    operation,
    uri: `lucy-skill://${body.domain}/${body.name}`,
    relativePath: `skills/${body.domain}/${body.name}.md`,
    proposedMarkdown: "---\n---\n",
    diff: "+ proposed",
    validation: { valid: true, issues: [] },
    impact: {
      status: { from: operation === "create" ? null : "draft", to: (body.status as "draft") ?? "draft" },
      rolesAllowed: { from: operation === "create" ? [] : ["analyst"], to: roles },
      owner: { from: operation === "create" ? null : "", to: (body.owner as string) ?? "" },
      enteredWildcard: roles.includes("*"),
      exitedWildcard: false,
      affectedRoleIds: roles.includes("*") ? ["analyst", "finance_reader"] : roles,
      affectedAgentCount: roles.length
    },
    expectedVersion: operation === "create" ? null : "version-1"
  };
}

function renderPage(path = "/skills?skill=kx_financial/profit-check") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/skills" element={<SkillList />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function stubApis(options: { detail?: SkillAsset; summaries?: SkillAsset[]; holdPut?: Promise<void> } = {}) {
  const detail = options.detail ?? skill;
  const summaries = options.summaries ?? [detail];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/skills?includeContent=false" && method === "GET") {
      const summaryList = summaries.map(({ content: _content, ...summary }) => summary);
      return new Response(JSON.stringify({ ok: true, count: summaryList.length, skills: summaryList }));
    }
    if (url === "/api/skills/kx_financial/profit-check" && method === "GET") {
      return new Response(JSON.stringify({ ok: true, skill: detail }));
    }
    if (isFormalRolesListUrl(url)) {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          roles: [
            { id: "analyst", tools: [], connections: [], sourceNames: [], sourceCount: 0, invalid: false, warnings: [] },
            { id: "finance_reader", tools: [], connections: [], sourceNames: [], sourceCount: 0, invalid: false, warnings: [] }
          ]
        }
      }));
    }
    if (url.endsWith("/preview") && method === "POST") {
      const body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true, preview: previewFor(body) }));
    }
    if (url === "/api/skills/preview" && method === "POST") {
      const body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true, preview: previewFor(body, "create") }));
    }
    if (url === "/api/skills/kx_financial/profit-check" && method === "PUT") {
      if (options.holdPut) await options.holdPut;
      const body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true, skill: { ...skill, ...body, file_version: "version-2" } }));
    }
    return new Response(JSON.stringify({ ok: false, error: `not found: ${url}` }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("unified Skill workbench", () => {
  it("loads summaries first and lazily loads the selected Skill into the main read view", async () => {
    const fetchMock = stubApis();
    renderPage();
    expect(await screen.findByTestId("skills-explorer")).toBeInTheDocument();
    expect(await screen.findByTestId("skill-detail")).toBeInTheDocument();
    expect(screen.queryByTestId("skill-detail-drawer")).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Skill 页内目录" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/skills?includeContent=false", expect.anything());
    expect(fetchMock).toHaveBeenCalledWith("/api/skills/kx_financial/profit-check", expect.anything());
  });

  it("shows the all-domain governance overview by default", async () => {
    stubApis();
    renderPage("/skills");
    expect(await screen.findByText("Skill 治理总览")).toBeInTheDocument();
    expect(screen.getByTestId("skills-all")).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("skills-open-detail")).toHaveTextContent("profit-check");
  });

  it("locks identity, protects dirty edits, and only writes after a successful preflight", async () => {
    const fetchMock = stubApis();
    const confirm = vi.spyOn(confirmApi, "requestConfirm").mockResolvedValue(false);
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    expect(screen.getByTestId("skill-metadata-toggle")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByTestId("skill-metadata-toggle"));
    expect(screen.getByTestId("skill-field-name")).toBeDisabled();
    expect(screen.getByTestId("skill-field-domain")).toBeDisabled();
    fireEvent.change(screen.getByTestId("skill-field-content"), { target: { value: "# Changed" } });
    expect(screen.getByTestId("skill-dirty")).toHaveTextContent("有未保存修改");

    fireEvent.click(screen.getByTestId("skill-cancel-edit"));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(screen.getByTestId("skill-editor-form")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("skill-save"));
    expect(await screen.findByTestId("skill-preflight")).toBeInTheDocument();
    expect(screen.getByTestId("skill-preflight-diff")).toHaveTextContent("proposed");
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith("/preview") && init?.method === "POST")).toBe(true);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    fireEvent.click(screen.getByTestId("skill-preflight-confirm"));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(true));
  });

  it("offers object authorization: read view, role picker, confirmed wildcard and preflight impact (Spec §4.3)", async () => {
    const fetchMock = stubApis();
    renderPage();
    expect(await screen.findByTestId("skill-detail")).toBeInTheDocument();
    expect(screen.getByTestId("skill-detail-roles")).toHaveTextContent("analyst");
    fireEvent.click(screen.getByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-metadata-toggle"));

    const field = screen.getByTestId("skill-field-roles");
    expect(within(field).getByLabelText("无人可见")).not.toBeChecked();
    expect(within(field).getByLabelText("指定角色")).toBeChecked();
    expect(await within(field).findByLabelText("analyst")).toBeChecked();
    expect(within(field).getByLabelText("finance_reader")).not.toBeChecked();

    // Wildcard needs its own confirmation: picking the radio alone changes nothing.
    fireEvent.click(within(field).getByLabelText("所有角色可见"));
    const apply = within(field).getByTestId("skill-field-roles-all-apply");
    expect(apply).toBeDisabled();
    expect(screen.queryByTestId("skill-dirty")).not.toBeInTheDocument();
    fireEvent.click(within(field).getByLabelText("我确认所有角色可见"));
    fireEvent.click(apply);
    expect(screen.getByTestId("skill-dirty")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("skill-save"));
    const dialog = await screen.findByTestId("skill-preflight");
    expect(within(dialog).getByTestId("skill-preflight-roles")).toHaveTextContent("analyst → 所有角色");
    expect(within(dialog).getByTestId("skill-preflight-roles")).toHaveTextContent("扩权");
    fireEvent.click(within(dialog).getByTestId("skill-preflight-confirm"));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
      expect(put).toBeTruthy();
      const body = JSON.parse(String(put![1]?.body));
      expect(body.roles_allowed).toEqual(["*"]);
      expect(body.expected_version).toBe("version-1");
    });
  });

  it("can choose 无人可见 explicitly and saves it as an empty list", async () => {
    const fetchMock = stubApis();
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-metadata-toggle"));
    fireEvent.click(within(screen.getByTestId("skill-field-roles")).getByLabelText("无人可见"));
    fireEvent.click(screen.getByTestId("skill-save"));
    fireEvent.click(await within(await screen.findByTestId("skill-preflight")).findByTestId("skill-preflight-confirm"));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
      expect(JSON.parse(String(put![1]?.body)).roles_allowed).toEqual([]);
    });
  });

  it("creates with the selected domain prefilled and metadata expanded", async () => {
    stubApis();
    renderPage("/skills?new=1&domain=kx_financial");
    expect(await screen.findByTestId("skill-editor-form")).toBeInTheDocument();
    expect(screen.getByTestId("skill-metadata-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("skill-field-domain")).toHaveValue("kx_financial");
    expect(screen.queryByTestId("skill-role-none")).not.toBeInTheDocument();
  });
});

describe("L25-04 业务 Skill 负责人", () => {
  it("SKO-01 总览有负责人列，缺省显示「未指定」", async () => {
    stubApis();
    renderPage("/skills");
    expect(await screen.findByTestId("skills-table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "负责人" })).toBeInTheDocument();
    expect(screen.getByTestId("skill-owner")).toHaveTextContent("未指定");
  });

  it("SKO-02/03 编辑态可填写负责人，保存时随载荷提交", async () => {
    const fetchMock = stubApis();
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-metadata-toggle"));

    const field = screen.getByTestId("skill-field-owner");
    expect(field).toHaveValue("");
    fireEvent.change(field, { target: { value: "数据治理组" } });
    expect(screen.getByTestId("skill-dirty")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("skill-save"));
    const dialog = await screen.findByTestId("skill-preflight");
    fireEvent.click(within(dialog).getByTestId("skill-preflight-confirm"));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put![1]?.body)).owner).toBe("数据治理组");
    });
  });

  it("SKO-05 预检显示负责人旧值 → 新值", async () => {
    stubApis();
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-metadata-toggle"));
    fireEvent.change(screen.getByTestId("skill-field-owner"), { target: { value: "财务 BP 团队" } });
    fireEvent.click(screen.getByTestId("skill-save"));
    const dialog = await screen.findByTestId("skill-preflight");
    expect(within(dialog).getByTestId("skill-preflight-owner")).toHaveTextContent("未指定 → 财务 BP 团队");
  });

  it("SKO-06 损坏声明在阅读态披露，且不显示为负责人", async () => {
    stubApis({ detail: corruptOwnerSkill });
    renderPage();
    expect(await screen.findByTestId("skill-detail-owner")).toHaveTextContent("负责人声明无效，请编辑修复");
  });

  it("SKO-07 损坏声明未修复前不随保存静默清除", async () => {
    const fetchMock = stubApis({ detail: corruptOwnerSkill });
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-metadata-toggle"));
    expect(screen.getByTestId("skill-field-owner")).toHaveValue("");
    fireEvent.click(screen.getByTestId("skill-save"));
    const dialog = await screen.findByTestId("skill-preflight");
    fireEvent.click(within(dialog).getByTestId("skill-preflight-confirm"));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
      expect(put).toBeTruthy();
      // The corrupt declaration is never rewritten implicitly.
      expect(JSON.parse(String(put![1]?.body)).owner).toBeUndefined();
    });
  });
});

/**
 * REQ-0160 — the skills list query carries a bounded `staleTime: 60_000`
 * (never `Infinity`): a remount within the window reuses the cached list
 * and must not force a full refetch.
 */
describe("skills list staleTime (REQ-0160)", () => {
  it("a remount within staleTime reuses the cached list without refetching", async () => {
    const fetchMock = stubApis();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderWith = () =>
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/skills"]}>
            <Routes><Route path="/skills" element={<SkillList />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

    const first = renderWith();
    expect(await screen.findByTestId("skills-explorer")).toBeInTheDocument();
    const listCallsAfterFirstMount = fetchMock.mock.calls.filter(
      (call) => String(call[0]) === "/api/skills?includeContent=false"
    ).length;
    expect(listCallsAfterFirstMount).toBe(1);
    first.unmount();

    renderWith();
    expect(await screen.findByTestId("skills-explorer")).toBeInTheDocument();
    const listCallsAfterRemount = fetchMock.mock.calls.filter(
      (call) => String(call[0]) === "/api/skills?includeContent=false"
    ).length;
    expect(listCallsAfterRemount).toBe(1);
  });
});

describe("skills list staleTime r2 (REQ-0160 review)", () => {
  it("refetches the list after the 60s staleTime expires", async () => {
    const fetchMock = stubApis();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderWith = () =>
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/skills"]}>
            <Routes><Route path="/skills" element={<SkillList />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

    const first = renderWith();
    expect(await screen.findByTestId("skills-explorer")).toBeInTheDocument();
    const listCalls = () =>
      fetchMock.mock.calls.filter((call) => String(call[0]) === "/api/skills?includeContent=false").length;
    expect(listCalls()).toBe(1);
    first.unmount();

    // Simulate the staleTime window elapsing: the cached entry is stale and
    // the remount must refetch (this is what forbids a staleTime: Infinity).
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    try {
      renderWith();
      expect(await screen.findByTestId("skills-explorer")).toBeInTheDocument();
      expect(listCalls()).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("REQ-0214 S3 基准页原语收敛", () => {
  it("maps skill status and validation labels to semantic StatusPill tones at 12px", async () => {
    const published: SkillAsset = { ...skill, status: "published" };
    const deprecated: SkillAsset = {
      ...skill,
      name: "old-skill",
      status: "deprecated",
      uri: "lucy-skill://kx_financial/old-skill"
    };
    stubApis({ summaries: [published, deprecated] });
    renderPage("/skills");

    const rows = await screen.findAllByTestId("skills-row");
    const statuses = rows.map((row) => within(row).getByTestId("skill-status"));
    expect(statuses.map((el) => el.getAttribute("data-tone"))).toEqual(["success", "danger"]);
    for (const pill of statuses) {
      expect(pill).toHaveAttribute("data-size", "xs");
      expect(pill).toHaveClass("text-xs");
      expect(pill).not.toHaveClass("pl-status-badge");
    }

    const validation = screen.getAllByTestId("skill-validation")[0].querySelector("[data-tone]");
    expect(validation).toHaveAttribute("data-tone", "success");
    expect(validation).toHaveAttribute("data-size", "xs");
  });

  it("renders list loading and error states through AsyncRegion with retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "boom" }), { status: 500 }))
    );
    renderPage("/skills");

    const error = await screen.findByTestId("async-region-error");
    expect(error).toHaveTextContent("业务 Skill加载失败：boom");
    expect(screen.getByTestId("async-region-retry")).toBeInTheDocument();
    expect(screen.queryByText("正在加载业务 Skill…")).not.toBeInTheDocument();
  });

  it("preflight uses ModalDialog with an accessible name and closes back to edit", async () => {
    stubApis();
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-save"));

    const dialog = await screen.findByTestId("skill-preflight");
    expect(screen.getByRole("dialog", { name: "保存 Skill 前预检" })).toBe(dialog);
    expect(screen.getByTestId("skill-preflight-close")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "返回编辑" }));
    await waitFor(() => expect(screen.queryByTestId("skill-preflight")).not.toBeInTheDocument());
  });

  it("preflight closeDisabled protects the in-flight save", async () => {
    let release!: () => void;
    const holdPut = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = stubApis({ holdPut });
    renderPage();
    fireEvent.click(await screen.findByTestId("skill-edit"));
    fireEvent.click(screen.getByTestId("skill-save"));
    const dialog = await screen.findByTestId("skill-preflight");

    fireEvent.click(within(dialog).getByTestId("skill-preflight-confirm"));
    await waitFor(() => expect(screen.getByTestId("skill-preflight-close")).toBeDisabled());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("skill-preflight")).toBeInTheDocument();

    release();
    await waitFor(() => expect(screen.queryByTestId("skill-preflight")).not.toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(true);
  });
});
