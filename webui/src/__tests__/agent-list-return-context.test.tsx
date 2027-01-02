// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { AuthProvider, useAuthOptional } from "../lib/auth";
import { AgentDetail } from "../pages/admin/AgentDetail";
import { AgentList } from "../pages/admin/AgentList";
import { ObjectDetailDrawer } from "../components/ObjectDetailDrawer";
import {
  clearAgentListSourceSnapshots,
  readAgentListSourceSnapshot,
  storeAgentListSourceSnapshot,
  type AgentListSourceContext
} from "../lib/agentListSourceSnapshot";
import type { Agent, AgentStats, Role } from "../lib/types";

const analystRole: Role = {
  id: "analyst",
  description: "Analyst role",
  source: "yaml",
  tools: ["lucy_query"],
  connections: ["mysql-aliyun"],
  sourceNames: ["superstore_orders"],
  sourceCount: 1,
  invalid: false,
  warnings: []
};

function makeAgent(id: string, name: string, overrides: Partial<Agent> = {}): Agent {
  const stats: AgentStats = {
    callsLast7d: 0,
    usageCallsLast7d: 0,
    evalProbeCallsLast7d: 0,
    deniedLast7d: 0,
    activeTokensLast7d: 0,
    configuredTokens: 0,
    topTables: []
  };
  return {
    id,
    name,
    enabled: true,
    role: "analyst",
    tokens: [],
    effectivePermissions: {
      roleIds: ["analyst"],
      snapshotHash: "snap-1234",
      sourceMapVersion: "v1",
      tools: ["lucy_query"],
      connections: ["mysql-aliyun"],
      sources: [],
      legacyAllow: false
    },
    permissionWarnings: [],
    stats,
    ...overrides
  };
}

type ListGate = { promise: Promise<void>; release: () => void };
type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type FetchMock = Mock<FetchImpl>;

type ApiHarness = {
  fetchMock: FetchMock;
  roster: Agent[];
  listRequests: string[];
  authMe: string;
  holdNextListResponse: () => ListGate;
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function createGate(): ListGate {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function stubApi(initialRoster: Agent[]): ApiHarness {
  let listGate: ListGate | null = null;
  let harness = {} as ApiHarness;
  const fetchMock = vi.fn<FetchImpl>(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const parsed = new URL(url, "http://localhost");
    const method = init?.method ?? "GET";
    const pathname = parsed.pathname;

    if (pathname === "/api/auth/status") {
      return jsonResponse({
        ok: true,
        data: {
          mode: "required",
          me: {
            id: harness.authMe,
            displayName: harness.authMe,
            role: "owner",
            enabled: true,
            createdAt: null
          },
          authEnabled: true,
          methods: ["local"]
        }
      });
    }

    if (pathname === "/api/admin/agents" && method === "GET") {
      harness.listRequests.push(url);
      const gate = listGate;
      if (gate) {
        listGate = null;
        await gate.promise;
      }
      const search = (parsed.searchParams.get("search") ?? "").toLowerCase();
      const range = parsed.searchParams.get("range") ?? "30d";
      const page = Number.parseInt(parsed.searchParams.get("page") ?? "1", 10) || 1;
      const pageSize = 2;
      const filtered = search
        ? harness.roster.filter(
            (agent) =>
              agent.id.toLowerCase().includes(search) || agent.name.toLowerCase().includes(search)
          )
        : harness.roster;
      const rows = filtered.slice((page - 1) * pageSize, page * pageSize);
      return jsonResponse({
        ok: true,
        data: {
          agents: rows,
          page: { page, pageSize, total: filtered.length },
          version: "v1",
          meta: {
            snapshotVersion: "snap-test",
            runtimeConsistency: "matched",
            statisticsAsOf: "2026-01-08T00:00:00.000Z",
            generatedAt: "2026-01-08T00:00:00.000Z",
            permissionsState: "ok"
          },
          summary: {
            agentCount: harness.roster.length,
            enabledAgentCount: harness.roster.filter((agent) => agent.enabled).length,
            configuredTokenCount: 0,
            activeTokenCountLast7d: 0,
            callsLast7d: 0,
            deniedLast7d: 0,
            metricsState: "ok",
            usageCallsLast7d: 0,
            usageActiveAgentCountLast7d: 0,
            windowStart: "2026-01-01T00:00:00.000Z",
            windowEnd: "2026-01-08T00:00:00.000Z",
            range
          }
        }
      });
    }

    if (pathname === "/api/admin/policy-runtime") {
      return jsonResponse({
        ok: true,
        data: {
          policyVersion: "pv-test",
          degradedGlobal: false,
          degradedAgents: [],
          issues: [],
          healthy: true,
          accessConfigDigest: "cfg",
          sourceMapVersion: "map"
        }
      });
    }

    if (pathname.startsWith("/api/admin/roles")) {
      return jsonResponse({ ok: true, data: { roles: [analystRole] } });
    }

    if (pathname.startsWith("/api/admin/agents/")) {
      const remainder = pathname.slice("/api/admin/agents/".length);
      if (remainder.includes("/")) {
        return jsonResponse({ ok: false, error: { code: "NOT_FOUND", message: url } }, 404);
      }
      const id = decodeURIComponent(remainder);
      const agent = harness.roster.find((item) => item.id === id);
      if (!agent) {
        return jsonResponse(
          { ok: false, error: { code: "AGENT_NOT_FOUND", message: "未找到该 Agent" } },
          404
        );
      }
      if (method === "GET") {
        return jsonResponse({
          ok: true,
          data: {
            version: "v1",
            agent: {
              ...agent,
              tokens: Array.isArray(agent.tokens) ? agent.tokens : [],
              permissionWarnings: agent.permissionWarnings ?? []
            }
          }
        });
      }
      if (method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as {
          dryRun?: boolean;
          patch?: Record<string, unknown>;
        };
        if (body.dryRun) {
          return jsonResponse({
            ok: true,
            data: {
              diff: "+ changed",
              proposedYaml: "yaml"
            }
          });
        }
        const patch = body.patch ?? {};
        if (typeof patch.name === "string") agent.name = patch.name;
        if (typeof patch.note === "string") agent.note = patch.note;
        if (typeof patch.enabled === "boolean") agent.enabled = patch.enabled;
        if (Array.isArray(patch.roles)) agent.roles = patch.roles as string[];
        return jsonResponse({
          ok: true,
          data: {
            written: true,
            runtimeAck: true,
            policyVersion: "pv-test",
            agent
          }
        });
      }
    }

    return jsonResponse({ ok: false, error: { code: "NOT_FOUND", message: url } }, 404);
  });

  harness = {
    fetchMock,
    roster: initialRoster,
    listRequests: [],
    authMe: "alice",
    holdNextListResponse() {
      const gate = createGate();
      listGate = gate;
      return gate;
    }
  };
  vi.stubGlobal("fetch", fetchMock);
  return harness;
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="probe-location">{`${location.pathname}${location.search}`}</output>;
}

type InitialEntryLike = string | { pathname: string; search?: string; state?: unknown };

function renderAgentRoutes(initialEntries: InitialEntryLike[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <LocationProbe />
        <Routes>
          <Route
            path="/admin/agents"
            element={
              <>
                <AgentList />
                <ObjectDetailDrawer />
              </>
            }
          />
          <Route path="/admin/agents/:userId" element={<AgentDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function probeUrl(): URL {
  return new URL(screen.getByTestId("probe-location").textContent ?? "/", "http://localhost");
}

function rowIds(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>("[data-testid='agent-list-table'] tbody tr[data-testid]")
  ].map((row) => (row.getAttribute("data-testid") ?? "").replace(/^agent-row-/, ""));
}

async function waitForRoster(expectedId?: string) {
  await waitFor(
    () => {
      const ready =
        screen.queryByTestId("agent-list-table")
        || screen.queryByTestId("agent-list-empty")
        || screen.queryByText(/未找到符合条件的/);
      expect(ready).toBeTruthy();
    },
    { timeout: 5000 }
  );
  await waitFor(
    () => {
      const settled =
        screen.queryByTestId("agent-statistics-as-of")
        || screen.queryByTestId("agent-statistics-error");
      expect(settled).toBeTruthy();
    },
    { timeout: 5000 }
  );
  if (expectedId) await screen.findByTestId(`agent-row-${expectedId}`);
}

function installScrollTopMock(): () => void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTop");
  const values = new WeakMap<object, number>();
  Object.defineProperty(HTMLElement.prototype, "scrollTop", {
    configurable: true,
    get() {
      return values.get(this) ?? 0;
    },
    set(value: number) {
      values.set(this, value);
    }
  });
  return () => {
    if (original) Object.defineProperty(HTMLElement.prototype, "scrollTop", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollTop");
  };
}

const sampleSourceContext: AgentListSourceContext = {
  sourceSearch: "?search=east_agent",
  range: "7d",
  page: 2,
  search: "east_agent",
  filters: { enabled: "enabled", role: "all", activity: "all" },
  sort: { columnId: "name", direction: "asc" },
  scrollTop: 0,
  scrollLeft: 0
};

afterEach(() => {
  cleanup();
  clearAgentListSourceSnapshots();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Agent list return source context (REQ-0214 UAT-JX-06 / J4)", () => {
  it("keeps search results, filters and the edit trigger after switching all four detail tabs", async () => {
    stubApi([
      makeAgent("east_agent", "东区样板甲"),
      makeAgent("other_agent", "普通乙"),
      makeAgent("third_agent", "普通丙")
    ]);
    renderAgentRoutes(["/admin/agents"]);
    await waitForRoster("east_agent");

    fireEvent.change(screen.getByLabelText("搜索显示名或用户 ID"), {
      target: { value: "east_agent" }
    });
    await waitFor(
      () => expect(screen.queryByTestId("agent-row-other_agent")).not.toBeInTheDocument(),
      { timeout: 3000 }
    );
    await waitFor(() => expect(probeUrl().searchParams.get("search")).toBe("east_agent"));
    fireEvent.change(screen.getByRole("combobox", { name: "当前状态" }), {
      target: { value: "enabled" }
    });

    fireEvent.click(
      within(screen.getByTestId("agent-row-east_agent")).getByRole("link", { name: "编辑" })
    );
    expect(await screen.findByDisplayValue("东区样板甲")).toBeInTheDocument();
    await screen.findByRole("checkbox", { name: "analyst" });

    for (const name of ["Token", "权限预览", "变更预览", "基本信息"]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      await waitFor(() =>
        expect(screen.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true")
      );
    }

    fireEvent.click(screen.getByRole("link", { name: /返回\s*Agent/ }));
    await waitFor(() => expect(probeUrl().pathname).toBe("/admin/agents"));
    await screen.findByTestId("agent-row-east_agent");
    expect(screen.queryByTestId("agent-row-other_agent")).not.toBeInTheDocument();
    expect(probeUrl().searchParams.get("search")).toBe("east_agent");
    expect(screen.getByRole("combobox", { name: "当前状态" })).toHaveValue("enabled");

    await waitFor(() => {
      const row = screen.getByTestId("agent-row-east_agent");
      expect(document.activeElement).toBe(within(row).getByRole("link", { name: "编辑" }));
    });
    expect(screen.queryByText(/未在当前(?:结果|名册)中找到/)).not.toBeInTheDocument();
  });

  it("restores multi-page range, sort, filters, scroll and the name trigger from the preview drawer", async () => {
    stubApi([
      makeAgent("a1", "甲"),
      makeAgent("a2", "乙"),
      makeAgent("west_agent", "Beta"),
      makeAgent("east_agent", "Alpha")
    ]);
    const restoreScrollTop = installScrollTopMock();
    try {
      renderAgentRoutes(["/admin/agents?range=7d&page=2"]);
      await waitForRoster();
      await screen.findByTestId("agent-row-east_agent");
      expect(screen.getByTestId("agent-stats-range-7d")).toHaveAttribute("aria-selected", "true");
      expect(rowIds()).toEqual(["west_agent", "east_agent"]);

      fireEvent.click(screen.getByTestId("data-grid-sort-name"));
      await waitFor(() => expect(rowIds()).toEqual(["east_agent", "west_agent"]));
      expect(screen.getByRole("columnheader", { name: "显示名/用户 ID" })).toHaveAttribute(
        "aria-sort",
        "ascending"
      );
      fireEvent.change(screen.getByRole("combobox", { name: "当前状态" }), {
        target: { value: "enabled" }
      });
      const scrollEl = screen.getByTestId("agent-list-grid-scroll");
      scrollEl.scrollTop = 120;

      fireEvent.click(screen.getByTestId("agent-name-link-east_agent"));
      await screen.findByTestId("object-detail-agent-body");
      fireEvent.click(screen.getByTestId("object-detail-deep-link"));
      expect(await screen.findByDisplayValue("Alpha")).toBeInTheDocument();
      await screen.findByRole("checkbox", { name: "analyst" });

      fireEvent.click(screen.getByRole("link", { name: /返回\s*Agent/ }));
      await waitFor(() => expect(probeUrl().pathname).toBe("/admin/agents"));
      await screen.findByTestId("agent-row-east_agent");

      const returnedUrl = probeUrl();
      expect(returnedUrl.searchParams.get("range")).toBe("7d");
      expect(returnedUrl.searchParams.get("page")).toBe("2");
      expect(returnedUrl.searchParams.get("object")).toBeNull();
      expect(rowIds()).toEqual(["east_agent", "west_agent"]);
      expect(screen.getByRole("columnheader", { name: "显示名/用户 ID" })).toHaveAttribute(
        "aria-sort",
        "ascending"
      );
      expect(screen.getByRole("combobox", { name: "当前状态" })).toHaveValue("enabled");
      expect(screen.getByTestId("agent-stats-range-7d")).toHaveAttribute("aria-selected", "true");

      await waitFor(() => {
        expect(screen.getByTestId("agent-list-grid-scroll").scrollTop).toBe(120);
        expect(document.activeElement).toBe(screen.getByTestId("agent-name-link-east_agent"));
      });
    } finally {
      restoreScrollTop();
    }
  });

  it("explains a renamed object mismatch, keeps conditions and focuses the search box", async () => {
    const harness = stubApi([
      makeAgent("east_agent", "东区样板甲"),
      makeAgent("north_agent", "北区乙"),
      makeAgent("south_agent", "南区丙")
    ]);
    const search = "东区样板";
    renderAgentRoutes([`/admin/agents?search=${encodeURIComponent(search)}`]);
    await waitForRoster("east_agent");

    fireEvent.change(screen.getByRole("combobox", { name: "当前状态" }), {
      target: { value: "enabled" }
    });
    fireEvent.click(
      within(screen.getByTestId("agent-row-east_agent")).getByRole("link", { name: "编辑" })
    );
    const nameInput = await screen.findByDisplayValue("东区样板甲");
    await screen.findByRole("checkbox", { name: "analyst" });

    fireEvent.change(nameInput, { target: { value: "北区样板乙" } });
    await screen.findByTestId("sticky-save-bar");
    fireEvent.click(screen.getByRole("button", { name: /^保存$/ }));
    await waitFor(() => {
      expect(
        harness.fetchMock.mock.calls.some(
          ([, init]) =>
            (init as RequestInit | undefined)?.method === "PATCH"
            && JSON.parse(String((init as RequestInit | undefined)?.body)).dryRun === false
        )
      ).toBe(true);
    });
    await waitFor(() => expect(screen.getByDisplayValue("北区样板乙")).toBeInTheDocument(), {
      timeout: 3000
    });

    fireEvent.click(screen.getByRole("link", { name: /返回\s*Agent/ }));
    const notice = await screen.findByText(
      /未在当前结果中找到 Agent 东区样板甲（east_agent）/,
      {},
      { timeout: 3000 }
    );
    expect(notice).toHaveAttribute("role", "status");
    expect(notice).toHaveTextContent("已保留原搜索、筛选、页码与时间窗条件");
    expect(screen.getByLabelText("搜索显示名或用户 ID")).toHaveValue(search);
    expect(screen.getByRole("combobox", { name: "当前状态" })).toHaveValue("enabled");
    expect(probeUrl().searchParams.get("search")).toBe(search);
    expect(screen.queryByTestId("agent-row-east_agent")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("搜索显示名或用户 ID"))
    );
  });

  it("confirms before leaving an unsaved draft and keeps the draft on cancel", async () => {
    stubApi([makeAgent("east_agent", "东区样板甲"), makeAgent("other_agent", "普通乙")]);
    renderAgentRoutes(["/admin/agents?search=east_agent"]);
    await waitForRoster("east_agent");

    fireEvent.click(
      within(screen.getByTestId("agent-row-east_agent")).getByRole("link", { name: "编辑" })
    );
    const nameInput = await screen.findByDisplayValue("东区样板甲");
    await screen.findByRole("checkbox", { name: "analyst" });
    fireEvent.change(nameInput, { target: { value: "未保存草稿" } });
    await screen.findByTestId("sticky-save-bar");

    fireEvent.click(screen.getByRole("link", { name: /返回\s*Agent/ }));
    const modal = await screen.findByTestId("agent-leave-confirm-modal");
    fireEvent.click(within(modal).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByTestId("agent-leave-confirm-modal")).not.toBeInTheDocument()
    );
    expect(probeUrl().pathname).toBe("/admin/agents/east_agent");
    expect(screen.getByDisplayValue("未保存草稿")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: /返回\s*Agent/ }));
    const modalAgain = await screen.findByTestId("agent-leave-confirm-modal");
    fireEvent.click(within(modalAgain).getByRole("button", { name: "确认离开" }));
    await waitFor(() => expect(probeUrl().pathname).toBe("/admin/agents"));
    await screen.findByTestId("agent-row-east_agent");
    expect(probeUrl().searchParams.get("search")).toBe("east_agent");
    await waitFor(() => {
      const row = screen.getByTestId("agent-row-east_agent");
      expect(document.activeElement).toBe(within(row).getByRole("link", { name: "编辑" }));
    });
  });

  it("waits for restored roster data before focusing the trigger", async () => {
    const harness = stubApi([
      makeAgent("east_agent", "东区样板甲"),
      makeAgent("other_agent", "普通乙")
    ]);
    renderAgentRoutes(["/admin/agents?search=east_agent"]);
    await waitForRoster("east_agent");

    fireEvent.click(
      within(screen.getByTestId("agent-row-east_agent")).getByRole("link", { name: "编辑" })
    );
    expect(await screen.findByDisplayValue("东区样板甲")).toBeInTheDocument();
    const gate = harness.holdNextListResponse();
    try {
      fireEvent.click(screen.getByRole("link", { name: /返回\s*Agent/ }));
      await waitFor(() => expect(probeUrl().pathname).toBe("/admin/agents"));
      await new Promise((resolve) => setTimeout(resolve, 40));
      const staleRow = screen.queryByTestId("agent-row-east_agent");
      if (staleRow) {
        expect(document.activeElement).not.toBe(
          within(staleRow).getByRole("link", { name: "编辑" })
        );
      }
      gate.release();
      await waitFor(() => {
        const row = screen.getByTestId("agent-row-east_agent");
        expect(document.activeElement).toBe(within(row).getByRole("link", { name: "编辑" }));
      });
    } finally {
      gate.release();
    }
  });

  it("does not reuse old context on direct detail, lost snapshot or identity change", async () => {
    stubApi([makeAgent("east_agent", "东区样板甲"), makeAgent("other_agent", "普通乙")]);
    renderAgentRoutes(["/admin/agents?search=east_agent"]);
    await waitForRoster("east_agent");

    fireEvent.click(
      within(screen.getByTestId("agent-row-east_agent")).getByRole("link", { name: "编辑" })
    );
    expect(await screen.findByDisplayValue("东区样板甲")).toBeInTheDocument();
    cleanup();

    // Refresh: history state keeps the token but the in-memory snapshot is gone.
    clearAgentListSourceSnapshots();
    renderAgentRoutes([
      {
        pathname: "/admin/agents/east_agent",
        state: { agentListSourceToken: "lost-source" }
      }
    ]);
    expect(await screen.findByDisplayValue("东区样板甲")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /返回\s*Agent/ })).toHaveAttribute(
      "href",
      "/admin/agents"
    );
    cleanup();

    // Direct detail navigation has no source state at all.
    renderAgentRoutes(["/admin/agents/east_agent"]);
    expect(await screen.findByDisplayValue("东区样板甲")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /返回\s*Agent/ })).toHaveAttribute(
      "href",
      "/admin/agents"
    );
  });

  it("scopes source snapshots to the current identity", async () => {
    const snapshot = storeAgentListSourceSnapshot({
      identity: "required:alice",
      agentId: "east_agent",
      agentName: "东区样板甲",
      trigger: "edit",
      context: sampleSourceContext
    });
    expect(readAgentListSourceSnapshot(snapshot.token, "required:alice", "east_agent")).not.toBeNull();
    expect(readAgentListSourceSnapshot(snapshot.token, "required:bob", "east_agent")).toBeNull();

    const harness = stubApi([makeAgent("east_agent", "东区样板甲")]);
    harness.authMe = "bob";
    function IdentityProbe() {
      const auth = useAuthOptional();
      return <output data-testid="auth-identity">{auth?.status?.me?.id ?? ""}</output>;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <MemoryRouter
            initialEntries={[
              {
                pathname: "/admin/agents/east_agent",
                state: { agentListSourceToken: snapshot.token }
              }
            ]}
          >
            <IdentityProbe />
            <Routes>
              <Route path="/admin/agents/:userId" element={<AgentDetail />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByDisplayValue("东区样板甲")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("auth-identity")).toHaveTextContent("bob")
    );
    expect(screen.getByRole("link", { name: /返回\s*Agent/ })).toHaveAttribute(
      "href",
      "/admin/agents"
    );
  });
});
