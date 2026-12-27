// @vitest-environment jsdom
import { loadAggregatedCss } from "./css";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppFrame, AppSurface } from "../app/App";
import { PageHeader } from "../components/PageHeader";
import { AuthProvider, type AuthStatus } from "../lib/auth";
import { assertNoForbiddenTerms } from "./forbidden-terms";

function StubPage({ name }: { name: string }) {
  return <div data-testid="route-page">{name}</div>;
}

// M39 review follow-up (P1): when `/onboarding` redirects to `/overview`, the
// canonical route must keep the incoming `search` and `hash` so legacy
// bookmarks like `/onboarding?object=table&conn=...` continue to open the
// ObjectDetailDrawer after the redirect. The mock captures the post-redirect
// location via a side-channel so individual tests can assert against it.
let lastOnboardingLocation: { pathname: string; search: string; hash: string } | null = null;
let lastTableEditorLocation: { pathname: string; search: string; hash: string } | null = null;

vi.mock("../pages/Catalog", () => ({ Catalog: () => <StubPage name="Catalog" /> }));
vi.mock("../pages/JoinEditor", () => ({ JoinEditor: () => <StubPage name="JoinEditor" /> }));
vi.mock("../pages/Onboarding", async () => {
  const { useLocation } = await vi.importActual<typeof import("react-router-dom")>(
    "react-router-dom"
  );
  return {
    Onboarding: () => {
      const loc = useLocation();
      lastOnboardingLocation = { pathname: loc.pathname, search: loc.search, hash: loc.hash };
      return <div data-testid="route-page">Onboarding</div>;
    }
  };
});
vi.mock("../pages/ops/CallMonitor", () => ({ CallMonitor: () => <StubPage name="CallMonitor" /> }));
vi.mock("../pages/publish/PublishWorkbench", () => ({ PublishWorkbench: () => <StubPage name="PublishWorkbench" /> }));
vi.mock("../pages/publish/PublishHistory", () => ({ PublishHistory: () => <StubPage name="PublishHistory" /> }));
vi.mock("../pages/TableEditor", async () => {
  const { useLocation } = await vi.importActual<typeof import("react-router-dom")>(
    "react-router-dom"
  );
  return {
    TableEditor: () => {
      const loc = useLocation();
      lastTableEditorLocation = { pathname: loc.pathname, search: loc.search, hash: loc.hash };
      return <div data-testid="route-page">TableEditor</div>;
    }
  };
});
vi.mock("../pages/WikiEditor", () => ({ WikiEditor: () => <StubPage name="WikiEditor" /> }));
vi.mock("../pages/skills/SkillList", () => ({ SkillList: () => <StubPage name="SkillList" /> }));
vi.mock("../pages/admin/AgentList", () => ({ AgentList: () => <StubPage name="AgentList" /> }));
vi.mock("../pages/admin/AgentDetail", () => ({ AgentDetail: () => <StubPage name="AgentDetail" /> }));
vi.mock("../pages/admin/NewToken", () => ({ NewToken: () => <StubPage name="NewToken" /> }));
vi.mock("../pages/admin/Audit", () => ({ Audit: () => <StubPage name="Audit" /> }));
vi.mock("../pages/admin/AuditSources", () => ({ AuditSources: () => <StubPage name="AuditSources" /> }));
vi.mock("../pages/admin/McpPlayground", () => ({ McpPlayground: () => <StubPage name="McpPlayground" /> }));
vi.mock("../pages/admin/ConfigAudit", () => ({ ConfigAudit: () => <StubPage name="ConfigAudit" /> }));
vi.mock("../pages/admin/BrandingSettings", () => ({ BrandingSettings: () => <StubPage name="BrandingSettings" /> }));
vi.mock("../pages/admin/VersionInfo", () => ({ VersionInfo: () => <StubPage name="VersionInfo" /> }));
vi.mock("../pages/admin/RoleList", () => ({ RoleList: () => <StubPage name="RoleList" /> }));
vi.mock("../pages/admin/RoleDetail", () => ({ RoleDetail: () => <StubPage name="RoleDetail" /> }));
vi.mock("../pages/eval/CaseList", () => ({ CaseList: () => <StubPage name="CaseList" /> }));
vi.mock("../pages/eval/CaseEditor", () => ({ CaseEditor: () => <StubPage name="CaseEditor" /> }));
vi.mock("../pages/eval/RunList", () => ({ RunList: () => <StubPage name="RunList" /> }));
vi.mock("../pages/eval/RunDetail", () => ({ RunDetail: () => <StubPage name="RunDetail" /> }));
vi.mock("../pages/eval/Monitor", () => ({ Monitor: () => <StubPage name="Monitor" /> }));
vi.mock("../pages/connections/ConnectionOverview", () => ({ ConnectionOverview: () => <StubPage name="ConnectionOverview" /> }));
vi.mock("../pages/connections/TableWhitelist", () => ({ TableWhitelist: () => <StubPage name="TableWhitelist" /> }));
vi.mock("../pages/connections/ConnectionTest", () => ({ ConnectionTest: () => <StubPage name="ConnectionTest" /> }));
vi.mock("../pages/HelpCenter", () => ({ HelpCenter: () => <StubPage name="HelpCenter" /> }));

function renderAt(path: string, authStatus?: AuthStatus) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/auth/status" && authStatus) {
      return new Response(JSON.stringify({ ok: true, data: authStatus }));
    }
    if (url === "/api/auth/logout" && authStatus) {
      authStatus = { ...authStatus, me: null };
      return new Response(JSON.stringify({ ok: true, data: {} }));
    }
    if (url === "/api/project") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: { root: "/tmp/project-lucy", connections: [{ name: "mysql-aliyun" }], ktxAvailable: true }
        })
      );
    }
    if (url === "/api/connections") {
      return new Response(JSON.stringify({ ok: true, data: { connections: [] } }));
    }
    if (url === "/api/admin/policy-runtime") {
      return new Response(JSON.stringify({ ok: true, data: { policyVersion: "v", degradedGlobal: false, degradedAgents: [] } }));
    }
    if (url.startsWith("/api/branding")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            productTitle: "Lucy WebUI",
            tagline: "可信 Agent 数据层",
            productTitleOverride: "",
            taglineOverride: "",
            hasCustomLogo: false,
            logoUrl: null,
            logoContentType: null,
            logoWidth: null,
            logoHeight: null,
            updatedAt: null,
            defaults: { productTitle: "Lucy WebUI", tagline: "可信 Agent 数据层" }
          }
        })
      );
    }
    if (url.startsWith("/api/sources/mysql-aliyun/dataforai/superstore_orders")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            model: {
              conn: "mysql-aliyun",
              schema: "dataforai",
              table: "superstore_orders",
              filePath: "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
              descriptions: {},
              columns: []
            },
            rawYaml: "",
            completion: "done"
          }
        })
      );
    }
    return new Response(JSON.stringify({ ok: true, data: {} }));
  });
  vi.stubGlobal(
    "fetch",
    fetchMock
  );
  const app = (
    <MemoryRouter initialEntries={[path]}>
      <AppFrame />
    </MemoryRouter>
  );
  render(
    <QueryClientProvider client={client}>
      {authStatus ? <AuthProvider>{app}</AuthProvider> : app}
    </QueryClientProvider>
  );
  return { fetchMock };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  lastOnboardingLocation = null;
  lastTableEditorLocation = null;
});

beforeEach(() => {
  // M60: each test starts from a clean collapsible-state localStorage so a
  // stray value from a previous test never leaks into the auto-expand logic.
  window.localStorage.clear();
});

describe("AppFrame shell", () => {
  it("consolidates authenticated footer actions and uses the existing logout flow", async () => {
    // Render on a stable route. "/" is a redirecting route (it canonicalises to
    // /catalog), and the account menu closes on navigation by design - so the
    // redirect raced the menu click and the popover was gone before it could be used.
    // The footer consolidation and the logout flow do not depend on the route.
    const { fetchMock } = renderAt("/overview", {
      mode: "required", authEnabled: true,
      me: { id: "xingchen", displayName: "星辰", role: "operator", enabled: true, createdAt: null }
    });
    const footer = screen.getByTestId("sidebar-footer");
    const trigger = await within(footer).findByRole("button", { name: "账户菜单：xingchen" });
    expect(within(footer).getAllByRole("button")).toHaveLength(1);
    expect(within(footer).queryByRole("link", { name: "打开系统手册" })).not.toBeInTheDocument();
    expect(screen.queryByText("退出登录")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "退出登录" }));
    await within(footer).findByRole("link", { name: "打开系统手册" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(footer).queryByRole("button")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/auth/logout")).toHaveLength(1);
  });

  it.each(["open", "required"] as const)("keeps handbook access without an identity in %s mode", async (mode) => {
    renderAt("/overview", { mode, authEnabled: mode === "required", me: null });
    await screen.findByTestId("route-page");
    const footer = screen.getByTestId("sidebar-footer");
    expect(within(footer).getByRole("link", { name: "打开系统手册" })).toHaveAttribute("href", "/help");
    expect(within(footer).queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["/overview", "Onboarding", "系统概览"],
    ["/ops/calls", "CallMonitor", "调用监控"],
    ["/connections", "ConnectionOverview", "连接概览"],
    ["/connections/enabled-tables", "TableWhitelist", "启用表范围"],
    ["/", "Catalog", "语义资产"],
    ["/catalog", "Catalog", "语义资产"],
    ["/publish/workbench", "PublishWorkbench", "发布工作台"],
    ["/publish/history", "PublishHistory", "发布记录"],
    ["/eval/cases", "CaseList", "评测用例"],
    ["/eval/runs", "RunList", "运行历史"],
    ["/eval/monitor", "Monitor", "趋势监控"],
    ["/admin/agents", "AgentList", "Agent"],
    ["/admin/audit", "Audit", "访问日志"],
    ["/admin/audit?tab=turns", "Audit", "访问日志"],
    ["/admin/mcp-playground", "McpPlayground", "MCP 调试台"],
    ["/admin/roles", "RoleList", "角色权限"],
    ["/admin/config-audit", "ConfigAudit", "配置审计"]
  ])("renders route %s and marks active navigation", async (path, pageName, activeLink) => {
    renderAt(path);
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent(pageName));
    expect(screen.getByRole("link", { name: activeLink })).toHaveAttribute("aria-current", "page");
  });

  it("keeps /connections/whitelist as a compatibility alias for enabled table scope", async () => {
    renderAt("/connections/whitelist?schema=dataforai");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("TableWhitelist"));
    expect(screen.getByRole("link", { name: "启用表范围" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps global navigation visible on the Wiki route", async () => {
    renderAt("/wiki");

    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("WikiEditor"));
    expect(document.querySelector(".pl-app-shell")).not.toHaveClass("pl-app-shell--wiki");
    expect(document.querySelector(".pl-sidebar")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "语义资产" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "业务 Wiki" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps /connections/test as a compat alias route with no sidebar entry", async () => {
    // v1.9.0: 连通测试（兼容）已从主导航移除，但 /connections/test 仍需可访问，
    // 承接外链/历史书签。连接卡内测试 Drawer（M25）是当前正式入口。
    renderAt("/connections/test");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("ConnectionTest"));
    expect(screen.queryByRole("link", { name: /连通测试/ })).not.toBeInTheDocument();
  });

  it("treats /overview as the canonical system overview route and keeps /onboarding as a redirect", async () => {
    renderAt("/overview");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("Onboarding"));
    const overviewLink = screen.getByRole("link", { name: "系统概览" });
    expect(overviewLink).toHaveAttribute("href", "/overview");
    expect(overviewLink).toHaveAttribute("aria-current", "page");
  });

  it("redirects /onboarding to /overview and renders the system overview page", async () => {
    renderAt("/onboarding");
    // MemoryRouter issues a history.replace("/overview") so the final render
    // must show the Onboarding stub. The sidebar link "系统概览" remains
    // active because the canonical predicate is now keyed on /overview.
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("Onboarding"));
    const overviewLink = screen.getByRole("link", { name: "系统概览" });
    expect(overviewLink).toHaveAttribute("href", "/overview");
    expect(overviewLink).toHaveAttribute("aria-current", "page");
  });

  it("preserves search and hash when redirecting /onboarding to /overview", async () => {
    // Legacy bookmark from M36 / pre-M39 — must still resolve to /overview
    // with the same query so ObjectDetailDrawer can open the right object.
    renderAt("/onboarding?object=table&conn=mysql-aliyun&schema=dataforai&table=orders#section-1");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("Onboarding"));
    // The post-redirect location must be /overview with the original
    // `search` and `hash` intact. A naive `<Navigate to="/overview" />`
    // would silently drop both.
    expect(lastOnboardingLocation?.pathname).toBe("/overview");
    expect(lastOnboardingLocation?.search).toContain("object=table");
    expect(lastOnboardingLocation?.search).toContain("conn=mysql-aliyun");
    expect(lastOnboardingLocation?.hash).toBe("#section-1");
  });

  it("redirects / to the canonical /catalog route and marks 语义资产 active", async () => {
    renderAt("/");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("Catalog"));
    const catalogLink = screen.getByRole("link", { name: "语义资产" });
    expect(catalogLink).toHaveAttribute("href", "/catalog");
    expect(catalogLink).toHaveAttribute("aria-current", "page");
  });

  it("redirects legacy /sources table URLs to the canonical /catalog table route", async () => {
    renderAt("/sources/mysql-aliyun/dataforai/superstore_orders?tab=diff#preview");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("TableEditor"));
    expect(lastTableEditorLocation).toEqual({
      pathname: "/catalog/mysql-aliyun/dataforai/superstore_orders",
      search: "?tab=diff",
      hash: "#preview"
    });
    expect(screen.getByRole("link", { name: "语义资产" })).toHaveAttribute("aria-current", "page");
  });

  it("exposes each navigation group heading exactly once", async () => {
    // Group titles are collapsible <button>s with `aria-expanded`.
    renderAt("/overview");
    const groupTitles = ["运行状态", "数据接入", "业务上下文", "语义发布", "质量评测", "访问治理", "系统设置"];
    for (const title of groupTitles) {
      expect(screen.getAllByRole("button", { name: title })).toHaveLength(1);
    }
    // Guard against the heading flavor silently coming back.
    for (const title of groupTitles) {
      expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
    }
  });

  it("does not render any nav section inside the sidebar footer", async () => {
    renderAt("/overview");
    const sidebarFooter = screen.getByTestId("sidebar-footer");
    expect(sidebarFooter.querySelectorAll(".pl-nav-section")).toHaveLength(0);
    // The footer must still carry the help link — guards against an accidental
    // re-introduction of the full nav into the footer.
    expect(within(sidebarFooter).getByRole("link", { name: "打开系统手册" })).toHaveAttribute("href", "/help");
  });

  it("labels the system overview entry as the runtime control plane", async () => {
    // M61: brand block is now a Link to /overview with copy
    // `Lucy WebUI` + `可信 Agent 数据层`. Bare `Lucy` (the M60 wordmark)
    // and the legacy long Chinese caption must not silently come back,
    // and the KTX brand must stay banned.
    renderAt("/overview");
    expect(screen.getByTestId("brand-title")).toHaveTextContent("Lucy WebUI");
    expect(screen.getByText("可信 Agent 数据层")).toBeInTheDocument();
    expect(screen.queryByText("KTX WebUI")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "运行状态" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "系统概览" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("部署向导")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "上线检查" })).not.toBeInTheDocument();
  });

  it("makes the brand block a clickable link back to /overview", async () => {
    // M61 Brand Link: clicking the logo/title anywhere on the brand block
    // must navigate back to /overview. The accessible name is the explicit
    // `返回系统概览` so screen-reader users get a single, meaningful label
    // regardless of the logo mark glyph.
    renderAt("/connections");
    const brandLink = screen.getByRole("link", { name: "返回系统概览" });
    expect(brandLink).toHaveAttribute("href", "/overview");
    // The visible brand copy must live INSIDE this same link so a single
    // click on either the mark or the wordmark navigates.
    const brandBlock = screen.getByTestId("sidebar-brand");
    expect(brandBlock).toBe(brandLink);
    expect(within(brandLink).getByTestId("brand-title")).toHaveTextContent("Lucy WebUI");
    expect(within(brandLink).getByText("可信 Agent 数据层")).toBeInTheDocument();
  });

  it("does not expose the decorative logo glyph in the brand link's accessible name", async () => {
    // M61: aria-label is the single source of truth for the brand link so
    // screen readers don't read `L · Lucy WebUI 可信 Agent 数据层`.
    renderAt("/overview");
    const brandLink = screen.getByRole("link", { name: "返回系统概览" });
    expect(brandLink).not.toHaveAccessibleName(/^L\s/);
  });

  it("renders the shortened brand tagline without legacy captions", async () => {
    // Brand caption is `可信 Agent 数据层` (width-matched to 16px Lucy WebUI).
    // Legacy Chinese / English duplicates must stay gone.
    renderAt("/overview");
    expect(screen.getByText("可信 Agent 数据层")).toBeInTheDocument();
    expect(screen.queryByText("Data Agent 运维控制台")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Data Agent Ops Control Plane"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("语义维护工作台"),
    ).not.toBeInTheDocument();
  });

  it("renders the Runtime Status sidebar shape with Spec 143 call monitor", async () => {
    renderAt("/");

    // Group titles are buttons, not headings.
    const groups = ["运行状态", "数据接入", "业务上下文", "语义发布", "质量评测", "访问治理", "系统设置"];
    for (const group of groups) {
      expect(screen.getByRole("button", { name: group })).toBeInTheDocument();
    }

    const overviewLink = screen.getByRole("link", { name: "系统概览" });
    expect(overviewLink).toBeInTheDocument();
    expect(overviewLink.closest("[data-testid='nav-group-runtime-status']")).not.toBeNull();
    expect(screen.getByRole("link", { name: "调用监控" })).toHaveAttribute("href", "/ops/calls");

    for (const title of ["语义层维护", "业务文档", "数据库接入"]) {
      expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
    }

    for (const label of ["启用表范围", "业务 Wiki", "业务 Skill", "评测用例", "角色权限", "配置审计", "品牌外观", "登录账户", "版本信息"]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }

    // Spec 89: 数据热力 Tab 已移除；`/admin/audit-sources` 重定向到 `/admin/audit`。
    expect(screen.queryByRole("link", { name: "数据热力" })).not.toBeInTheDocument();

    // v1.9.0: 连通测试（兼容）从主导航移除，连接卡内测试 Drawer（M25）成为唯一入口。
    expect(screen.queryByRole("link", { name: /连通测试/ })).not.toBeInTheDocument();

    for (const label of ["表白名单", "Wiki 文档", "Case 管理", "角色配置", "数据源热力"]) {
      expect(screen.queryByRole("link", { name: new RegExp(`^${label}$`) })).not.toBeInTheDocument();
    }
  });

  it("exposes the semantic-publish module with only workbench + history in the sidebar", async () => {
    renderAt("/publish/workbench");
    expect(screen.getByText("语义发布")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "发布工作台" })).toHaveAttribute("href", "/publish/workbench");
    expect(screen.getByRole("link", { name: "发布记录" })).toHaveAttribute("href", "/publish/history");
    expect(screen.queryByText("审阅与校验")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "变更审阅" })).not.toBeInTheDocument();
    // No second-level item such as `待发布变更`, `索引生效`, or `资产包` is allowed.
    expect(screen.queryByRole("link", { name: "待发布变更" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "索引生效" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "资产包" })).not.toBeInTheDocument();
  });

  it("redirects the legacy /review route to the publish workbench", async () => {
    renderAt("/review");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("PublishWorkbench"));
    expect(screen.getByRole("link", { name: "发布工作台" })).toHaveAttribute("aria-current", "page");
  });

  it("renders a global help button", async () => {
    renderAt("/");
    expect(document.querySelector(".pl-topbar")).not.toBeInTheDocument();

    const sidebarFooter = screen.getByTestId("sidebar-footer");
    const sidebarHelp = within(sidebarFooter).getByRole("link", { name: "打开系统手册" });
    expect(sidebarHelp).toHaveAttribute("href", "/help");
    expect(sidebarHelp).toHaveTextContent("系统手册");
    expect(within(sidebarHelp).getByText("系统手册")).toHaveClass("whitespace-nowrap");
    expect(sidebarHelp.querySelector("svg")).not.toBeNull();
    expect(sidebarHelp).not.toHaveTextContent("?");
    expect(within(sidebarFooter).queryByTestId("sidebar-version")).not.toBeInTheDocument();
    expect(within(sidebarFooter).queryByTestId("sidebar-revision")).not.toBeInTheDocument();
    expect(sidebarFooter).not.toHaveTextContent(/dirty/i);
    expect(within(sidebarFooter).getAllByRole("link")).toHaveLength(1);
    expect(within(sidebarFooter).queryByRole("link", { name: "配置变更" })).not.toBeInTheDocument();
    expect(within(sidebarFooter).queryByRole("navigation")).not.toBeInTheDocument();
    expect(sidebarFooter.querySelector(".pl-nav-section")).not.toBeInTheDocument();
  });

  it.each(["/help", "/help/quick-start/", "/help?section=admin-break-glass"])(
    "renders %s outside the management shell without waiting for auth",
    async path => {
      const fetch = vi.fn(() => new Promise<Response>(() => {}));
      vi.stubGlobal("fetch", fetch);
      render(<MemoryRouter initialEntries={[path]}><AppSurface /></MemoryRouter>);
      expect(await screen.findByTestId("route-page")).toHaveTextContent("HelpCenter");
      expect(document.querySelector(".pl-app-shell")).toBeNull();
      expect(screen.getByRole("link", { name: "返回系统概览" })).toHaveAttribute("href", "/overview");
      for (const [url] of fetch.mock.calls as unknown as string[][]) {
        expect(["/api/version", "/api/branding", "/api/auth/status"]).toContain(url);
      }
    }
  );

  it("marks source and join pages as semantic asset navigation", async () => {
    renderAt("/sources/mysql-aliyun/dataforai/superstore_orders");
    expect(screen.getByRole("link", { name: "语义资产" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("TableEditor"));

    cleanup();
    renderAt("/catalog/mysql-aliyun/dataforai/superstore_orders");
    expect(screen.getByRole("link", { name: "语义资产" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("TableEditor"));
  });

  it("exposes density shell classes and active nav styling hook", async () => {
    renderAt("/connections");
    expect(document.querySelector(".pl-app-root")).toBeInTheDocument();
    expect(document.querySelector(".pl-app-shell")).toBeInTheDocument();
    expect(document.querySelector(".pl-app-shell")).not.toHaveClass("pl-app-shell--help");
    expect(document.querySelector(".pl-sidebar")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "主导航" })).toHaveClass("pl-nav");
    expect(screen.getByRole("link", { name: "连接概览" })).toHaveClass("pl-nav-link", "pl-nav-link--active");
  });

  it("locks desktop shell to --layout-min-readable-width with html overflow-x (Design System 02)", async () => {
    // jsdom does not compute Tailwind/CSSOM from app.css; assert the contract
    // source so viewport zoom / sub-1200 windows keep desktop layout width.
    const css = loadAggregatedCss();
    expect(css).toMatch(/--layout-min-readable-width:\s*1200px/);
    expect(css).toMatch(/html\s*\{[^}]*overflow-x:\s*auto/s);
    const shellRule = css.match(/\.pl-app-shell\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(shellRule).toContain("min-width: var(--layout-min-readable-width)");
  });

  it("forbids max-width layout stacks below 1200px for shell, PageHeader, and wiki (Design System 02)", async () => {
    const css = loadAggregatedCss();
    // Help must keep desktop shell + TOC; no max-width collapse of --help shell.
    expect(css).not.toMatch(
      /@media\s*\(\s*max-width:\s*900px\s*\)\s*\{[^}]*\.pl-app-shell--help/s
    );
    expect(css).not.toMatch(
      /@media\s*\(\s*max-width:\s*900px\s*\)\s*\{[^}]*\.pl-help-layout/s
    );
    // PageHeader stays two-column; no mobile left-align stack.
    expect(css).not.toMatch(
      /@media\s*\(\s*max-width:\s*767px\s*\)\s*\{[^}]*\.pl-page-header/s
    );
    const pageHeaderGrid = css.match(/\.pl-page-header-grid\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(pageHeaderGrid).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(pageHeaderGrid).not.toContain("grid-cols-1");
    expect(pageHeaderGrid).not.toContain("md:grid-cols-");
    // Wiki workbench must not single-column stack below 768.
    expect(css).not.toMatch(
      /@media\s*\(\s*max-width:\s*768px\s*\)\s*\{[^}]*\.pl-wiki-layout/s
    );
  });

  it("mounts global Toaster at bottom-right away from PageHeader actions (Spec 120)", async () => {
    const appSource = readFileSync("src/app/App.tsx", "utf8");
    expect(appSource).toMatch(/<Toaster\b[^>]*\bposition="bottom-right"/);
    expect(appSource).not.toMatch(/<Toaster\b[^>]*\bposition="top-right"/);
  });

  it("renders PageHeader with the global H1 styling hook", async () => {
    render(
      <MemoryRouter>
        <PageHeader title="连接概览" breadcrumbs={["数据接入"]} />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { level: 1, name: "连接概览" })).toHaveClass("pl-page-header-title");
    expect(screen.getByTestId("page-header")).toHaveClass("pl-page-header");
    expect(screen.queryByRole("link", { name: "打开系统手册" })).not.toBeInTheDocument();
  });

  it("marks admin agent context pages as agent navigation", async () => {
    renderAt("/admin/agents/zhangsan/tokens/new");
    expect(screen.getByRole("link", { name: "Agent" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(screen.getByTestId("route-page")).toHaveTextContent("NewToken"));
  });

  it("removes the compat 连通测试 sidebar entry while keeping no machine-translation artifacts", async () => {
    // v1.9.0: 连通测试（兼容）已从主导航移除；/connections/test 路由继续保留为兼容页。
    renderAt("/connections");
    expect(screen.queryByRole("link", { name: "连通测试（兼容）" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "替代测试" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "添加架构" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "上传报价包" })).not.toBeInTheDocument();
    assertNoForbiddenTerms(document.body);
  });

  describe("M60 sidebar brand + navigation polish", () => {
    it("renders the sidebar search / command entry with the ⌘ K shortcut hint", async () => {
      renderAt("/overview");
      const trigger = screen.getByTestId("sidebar-search-trigger");
      expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("命令面板"));
      expect(trigger).toHaveTextContent("搜索页面和导航入口");
      expect(trigger).toHaveTextContent("⌘ K");
    });

    it("auto-expands the sidebar group that owns the current route", async () => {
      renderAt("/admin/agents");
      const group = screen.getByTestId("nav-group-governance");
      expect(group).toHaveAttribute("data-open", "true");
      expect(screen.getByRole("button", { name: "访问治理" })).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("link", { name: "Agent" })).toBeVisible();
    });

    it("hides a group's children when the user collapses it and restores them on toggle", async () => {
      renderAt("/overview");
      const toggle = screen.getByTestId("nav-group-toggle-publish");
      const group = screen.getByTestId("nav-group-publish");

      // Starts open because no route belongs to the publish group.
      expect(group).toHaveAttribute("data-open", "true");
      expect(toggle).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(toggle);
      expect(group).toHaveAttribute("data-open", "false");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByTestId("nav-group-items-publish")).not.toBeVisible();

      fireEvent.click(toggle);
      expect(group).toHaveAttribute("data-open", "true");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("link", { name: "发布工作台" })).toBeVisible();
    });

    it("persists collapsed group state across mounts in a versioned localStorage key", async () => {
      renderAt("/overview");
      fireEvent.click(screen.getByTestId("nav-group-toggle-publish"));
      expect(window.localStorage.getItem("lucy.sidebar.collapsedGroups.v1")).toContain("publish");

      cleanup();

      // Re-mount on an unrelated route — the publish group must remain
      // collapsed because the user previously chose to hide it.
      renderAt("/connections");
      expect(screen.getByTestId("nav-group-publish")).toHaveAttribute("data-open", "false");
    });

    it("re-expands a collapsed group when the user navigates to a route inside it", async () => {
      renderAt("/overview");
      fireEvent.click(screen.getByTestId("nav-group-toggle-evaluation"));
      expect(screen.getByTestId("nav-group-evaluation")).toHaveAttribute("data-open", "false");

      cleanup();
      renderAt("/eval/cases");
      const evaluationGroup = screen.getByTestId("nav-group-evaluation");
      expect(evaluationGroup).toHaveAttribute("data-open", "true");
      expect(screen.getByRole("link", { name: "评测用例" })).toBeVisible();
    });

    it("keeps the active nav-link styling hook even after the brand polish", async () => {
      renderAt("/connections");
      const link = screen.getByRole("link", { name: "连接概览" });
      expect(link).toHaveClass("pl-nav-link", "pl-nav-link--active");
      expect(link).toHaveAttribute("aria-current", "page");
    });

    it("keeps second-level navigation on a dedicated inset rail", async () => {
      renderAt("/connections");
      const groupItems = screen.getByTestId("nav-group-items-connections");
      const childLink = screen.getByRole("link", { name: "连接概览" });
      const overviewLink = screen.getByRole("link", { name: "系统概览" });

      expect(groupItems).toHaveClass("pl-nav-group-items");
      expect(childLink).toHaveClass("pl-nav-link", "pl-nav-link--child", "pl-nav-link--active");
      // Spec 143: overview is a Runtime Status child, not a pinned top-level link.
      expect(overviewLink).toHaveClass("pl-nav-link", "pl-nav-link--child");
      expect(overviewLink.closest("[data-testid='nav-group-runtime-status']")).not.toBeNull();
    });

    it("does not break the 系统手册 footer entry after the sidebar rewrite", async () => {
      renderAt("/overview");
      const footer = screen.getByTestId("sidebar-footer");
      const helpLink = within(footer).getByRole("link", { name: "打开系统手册" });
      expect(helpLink).toHaveAttribute("href", "/help");
      expect(helpLink).toHaveTextContent("系统手册");
      expect(within(helpLink).getByText("系统手册")).toHaveClass("whitespace-nowrap");
      expect(helpLink.querySelector("svg")).not.toBeNull();
      expect(within(footer).queryByTestId("sidebar-version")).not.toBeInTheDocument();
      expect(within(footer).queryByTestId("sidebar-revision")).not.toBeInTheDocument();
      expect(footer).not.toHaveTextContent(/dirty/i);
      expect(within(footer).getAllByRole("link")).toHaveLength(1);
    });
  });

  describe("M66 brand block left/right alignment", () => {
    it("keeps Lucy WebUI as one wordmark sized against 可信 Agent 数据层", async () => {
      // Title stays a single string (no Lucy / WebUI split). Caption is the
      // shorter `可信 Agent 数据层` so natural widths match under 16px title.
      renderAt("/overview");

      const brandLink = screen.getByRole("link", { name: "返回系统概览" });
      const brandText = brandLink.querySelector(".pl-brand-text");
      expect(brandText).not.toBeNull();
      expect(brandText).toHaveClass("pl-brand-text");

      const title = screen.getByTestId("brand-title");
      const tagline = screen.getByTestId("brand-tagline");
      expect(title).toHaveTextContent("Lucy WebUI");
      expect(title.querySelectorAll("span")).toHaveLength(0);
      expect(tagline).toHaveTextContent("可信 Agent 数据层");
      expect(title).toHaveClass("pl-brand-title");
      expect(tagline.className).not.toContain("truncate");
    });
  });
});
