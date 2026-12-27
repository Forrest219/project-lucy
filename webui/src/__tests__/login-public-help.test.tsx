// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { readHelpHandbook } from "../../server/help";
import { LoginPage } from "../pages/Login";

const authState = vi.hoisted(() => ({
  status: {
    mode: "required" as const,
    me: null,
    authEnabled: true
  },
  loading: false,
  login: vi.fn(),
  bootstrap: vi.fn(),
  logout: vi.fn(),
  refresh: vi.fn()
}));

vi.mock("../lib/auth", () => ({
  useAuth: () => authState
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LoginPage public help link", () => {
  it("links to the handbook break-glass section without requiring login", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const helpLink = screen.getByRole("link", { name: "查看系统手册" });
    expect(helpLink).toHaveAttribute("target", "_blank");
    expect(helpLink).toHaveAttribute("rel", "noopener noreferrer");
    expect(helpLink).toHaveAttribute("href", "/help?section=admin-break-glass");
    expect(screen.getByLabelText("登录账户")).toHaveAttribute("placeholder", "例：lucy");
    expect(screen.queryByRole("heading", { name: "登录" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
    expect(screen.getByLabelText("密码")).toHaveAttribute("type", "password");
    expect(screen.queryByText("账户 id")).not.toBeInTheDocument();
    expect(screen.getByText(/无法登录/)).toBeInTheDocument();
    expect(screen.getByText(/可信 Agent 数据层/)).toBeInTheDocument();
    expect(screen.queryByText(/无需登录/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Agent Token/)).not.toBeInTheDocument();
    expect(screen.queryByText(/break-glass/)).not.toBeInTheDocument();
  });

  it("points the help link at a section id that actually exists in the handbook", async () => {
    // 回归：登录失败时这是唯一的自助入口。链接曾写成 webui-admin-break-glass，
    // 该 id 在 help.ts 的 SECTION_ALIASES 中不存在，Help 页能打开但滚不到任何章节。
    // 只断言 href 字符串相等的测试无法发现这类断链，必须对真实 handbook TOC 校验。
    const handbook = await readHelpHandbook();
    const tocIds = new Set(handbook.toc.map((t) => t.id));

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const href = screen.getByRole("link", { name: "查看系统手册" }).getAttribute("href");
    const sectionId = new URL(href!, "https://lucy.local").searchParams.get("section");

    expect(sectionId).toBeTruthy();
    expect(tocIds.has(sectionId!), `Help 链接指向不存在的 section id：${sectionId}`).toBe(true);
  });

  it("reveals the password and keeps the bootstrap heading", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const password = screen.getByLabelText("密码");
    fireEvent.click(screen.getByRole("button", { name: "显示密码" }));
    expect(password).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "隐藏密码" })).toHaveAttribute("aria-pressed", "true");
    unmount();

    const original = authState.status;
    authState.status = { ...original, mode: "bootstrap" } as unknown as typeof original;
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </QueryClientProvider>
      );
      expect(screen.getByRole("heading", { name: "创建首个所有者" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "创建并登录" })).toBeInTheDocument();
    } finally {
      authState.status = original;
    }
  });

  it("shows a notice instead of the form when the admin configuration is unavailable", () => {
    const original = authState.status;
    authState.status = { ...original, mode: "unavailable" } as unknown as typeof original;
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { container } = render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </QueryClientProvider>
      );
      expect(screen.getByTestId("login-config-unavailable")).toBeInTheDocument();
      expect(container.querySelector("form")).toHaveAttribute("hidden");
      expect(screen.getByRole("link", { name: "查看系统手册" })).toBeInTheDocument();
    } finally {
      authState.status = original;
    }
  });
});
