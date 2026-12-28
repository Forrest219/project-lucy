// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StartPage, type PublicStartData } from "../pages/Start";

function renderStart() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/start"]}>
        <StartPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

const CONFIGURED_START: PublicStartData = {
  brand: {
    productName: "星辰数仓",
    productTitle: "星辰数据平台",
    tagline: "企业级可信分析底座",
    brandSlug: "star-data",
    logoUrl: null
  },
  mcp: {
    url: "https://example.com/mcp",
    status: "configured",
    configured: true,
    protocol: "HTTP JSON-RPC",
    auth: "Bearer",
    tokenPlaceholder: "<LUCY_AGENT_TOKEN>"
  }
};

function mockConfiguredStartFetch() {
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/public/start") return mockJsonResponse({ ok: true, data: CONFIGURED_START });
    return mockJsonResponse({ ok: true, data: {} });
  }) as typeof fetch;
}

describe("REQ-0320 StartPage (/start)", () => {
  const originalFetch = global.fetch;
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (originalExecCommand) Object.defineProperty(document, "execCommand", originalExecCommand);
    else Reflect.deleteProperty(document, "execCommand");
  });

  it("links dynamically with custom branding and renders configured MCP snippets without hardcoded Lucy", async () => {
    const startPayload: PublicStartData = {
      brand: {
        productName: "星辰数仓",
        productTitle: "星辰数据平台",
        tagline: "企业级可信分析底座",
        brandSlug: "star-data",
        logoUrl: null
      },
      mcp: {
        url: "https://example.com/mcp",
        status: "configured",
        configured: true,
        protocol: "HTTP JSON-RPC",
        auth: "Bearer",
        tokenPlaceholder: "<LUCY_AGENT_TOKEN>"
      }
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/public/start") return mockJsonResponse({ ok: true, data: startPayload });
      if (url === "/api/branding") {
        return mockJsonResponse({
          ok: true,
          data: {
            ...startPayload.brand,
            productNameOverride: "星辰数仓",
            productTitleOverride: "星辰数据平台",
            taglineOverride: "企业级可信分析底座",
            brandSlugOverride: "star-data",
            hasCustomLogo: false,
            logoContentType: null,
            logoWidth: null,
            logoHeight: null,
            updatedAt: null,
            defaults: startPayload.brand
          }
        });
      }
      return mockJsonResponse({ ok: false, error: { code: "NOT_FOUND", message: "unexpected" } }, 404);
    });
    global.fetch = fetchMock as typeof fetch;

    renderStart();

    await waitFor(() => {
      expect(screen.getByTestId("start-mcp-url")).toHaveTextContent("https://example.com/mcp");
    });

    expect(screen.getByTestId("start-brand-title")).toHaveTextContent("星辰数据平台");
    expect(screen.getByTestId("start-brand-name")).toHaveTextContent("星辰数仓");
    expect(screen.getByTestId("start-brand-tagline")).toHaveTextContent("企业级可信分析底座");
    expect(screen.getByTestId("start-server-name")).toHaveTextContent("star-data-data-agent");
    expect(screen.getByTestId("start-snippet")).toHaveTextContent("star-data-data-agent");
    expect(screen.getByTestId("start-snippet")).toHaveTextContent("<LUCY_AGENT_TOKEN>");
    expect(screen.getByTestId("start-copy-btn")).not.toBeDisabled();

    // Ensure /api/project is never called on the public page
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/project"))).toBe(false);

    // Ensure promotional hero copy does not hardcode Lucy when custom brand is active
    const hero = document.getElementById("hero");
    expect(hero?.textContent).toContain("星辰数仓");
    expect(hero?.textContent).not.toMatch(/Lucy/);
  });

  it("copies the configured snippet through the shared clipboard helper only after success", async () => {
    mockConfiguredStartFetch();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    renderStart();
    const button = await screen.findByTestId("start-copy-btn");
    await waitFor(() => expect(button).not.toBeDisabled());

    fireEvent.click(button);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain("https://example.com/mcp");
    expect(writeText.mock.calls[0]?.[0]).toContain("<LUCY_AGENT_TOKEN>");
    await waitFor(() => expect(button).toHaveTextContent("已复制配置"));
    expect(screen.queryByTestId("start-copy-error")).not.toBeInTheDocument();
  });

  it("shows a visible copy error when clipboard and fallback are unavailable", async () => {
    mockConfiguredStartFetch();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    Object.defineProperty(document, "execCommand", { configurable: true, value: undefined });

    renderStart();
    const button = await screen.findByTestId("start-copy-btn");
    await waitFor(() => expect(button).not.toBeDisabled());

    fireEvent.click(button);

    await waitFor(() => expect(screen.getByTestId("start-copy-error")).toHaveTextContent("复制失败"));
    expect(button).not.toHaveTextContent("已复制配置");
  });

  it("shows fallback warning for local dev MCP URL", async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/public/start") {
        return mockJsonResponse({
          ok: true,
          data: {
            brand: {
              productName: "ACME",
              productTitle: "ACME Data",
              tagline: "Trusted Data Layer",
              brandSlug: "acme-data",
              logoUrl: null
            },
            mcp: {
              url: "http://127.0.0.1:7879/mcp",
              status: "fallback",
              configured: false,
              protocol: "HTTP JSON-RPC",
              auth: "Bearer",
              tokenPlaceholder: "<LUCY_AGENT_TOKEN>"
            }
          }
        });
      }
      return mockJsonResponse({ ok: true, data: {} });
    }) as typeof fetch;

    renderStart();
    await waitFor(() => {
      expect(screen.getByTestId("start-fallback-warning")).toBeInTheDocument();
    });
    expect(screen.getByTestId("start-mcp-status")).toHaveTextContent("本地开发回退");
  });

  it("hides copyable snippet and shows retry when MCP endpoint is invalid", async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/public/start") {
        return mockJsonResponse({
          ok: true,
          data: {
            brand: {
              productName: "ACME",
              productTitle: "ACME Data",
              tagline: "Trusted Data Layer",
              brandSlug: "acme-data",
              logoUrl: null
            },
            mcp: {
              url: null,
              status: "invalid",
              configured: false,
              protocol: "HTTP JSON-RPC",
              auth: "Bearer",
              tokenPlaceholder: "<LUCY_AGENT_TOKEN>"
            }
          }
        });
      }
      return mockJsonResponse({ ok: true, data: {} });
    }) as typeof fetch;

    renderStart();
    await waitFor(() => {
      expect(screen.getByTestId("start-invalid-warning")).toBeInTheDocument();
    });
    expect(screen.getByTestId("start-snippet-hidden")).toBeInTheDocument();
    expect(screen.getByTestId("start-copy-btn")).toBeDisabled();
    expect(screen.getByTestId("start-retry-btn")).toBeInTheDocument();
  });

  it("keeps static sections readable and never calls /api/project when API fails", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => {
      return mockJsonResponse({ ok: false, error: { code: "BOOM", message: "down" } }, 500);
    });
    global.fetch = fetchMock as typeof fetch;

    renderStart();
    await waitFor(() => {
      expect(screen.getByTestId("start-api-error")).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "准备与核验" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "能力概览" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "边界说明" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "适用场景" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "安全承诺与密钥保管" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "深入阅读" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/project"))).toBe(false);
  });
});
