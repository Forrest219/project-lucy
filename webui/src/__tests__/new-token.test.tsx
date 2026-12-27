// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { NewToken } from "../pages/admin/NewToken";
import * as tokenConfigDownload from "../lib/tokenConfigDownload";

function renderNewToken() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/admin/agents/zhangsan/tokens/new"]}>
        <Routes>
          <Route path="/admin/agents/:userId/tokens/new" element={<NewToken />} />
          <Route path="/admin/agents/:userId" element={<div data-testid="agent-detail">Agent detail</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

type McpEndpointStub = {
  url: string | null;
  status: "configured" | "fallback" | "invalid";
  source: "env" | "fallback";
  configured: boolean;
  diagnostics: Array<{ code: string; message: string }>;
};

type FetchOptions = {
  mcpEndpoint?: McpEndpointStub;
  tokenResponse?: { token: string; label: string; expires_at?: string; runtimeAck?: boolean };
  projectError?: boolean;
  brandingProductTitle?: string;
  brandSlug?: string;
};

const DEFAULT_MCP_ENDPOINT: McpEndpointStub = {
  url: "https://lucy.example.com/mcp",
  status: "configured",
  source: "env",
  configured: true,
  diagnostics: []
};

const DEFAULT_TOKEN_RESPONSE = {
  token: "lucy_oneshot_token",
  hash: "sha256:hash",
  label: "hermes-laptop",
  created: "2026-06-20T00:00:00.000Z",
  expires_at: "2026-09-18T23:59:59.999Z",
  runtimeAck: true
};

function stubNewTokenFetch(opts: FetchOptions = {}) {
  const mcpEndpoint = opts.mcpEndpoint ?? DEFAULT_MCP_ENDPOINT;
  const tokenResponse = { ...DEFAULT_TOKEN_RESPONSE, ...(opts.tokenResponse ?? {}) };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/project") {
        if (opts.projectError) {
          return new Response(
            JSON.stringify({ ok: false, error: { code: "PROJECT_ERROR", message: "project unavailable" } }),
            { status: 500 }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              root: "/tmp/project-lucy",
              ktxAvailable: true,
              connections: [],
              mcpEndpoint
            }
          })
        );
      }
      if (url === "/api/branding") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              productName: "Lucy",
              productTitle: opts.brandingProductTitle ?? "Lucy WebUI",
              tagline: "可信 Agent 数据层",
              brandSlug: opts.brandSlug ?? "semantic",
              productNameOverride: "",
              productTitleOverride: "",
              taglineOverride: "",
              brandSlugOverride: opts.brandSlug ?? "",
              hasCustomLogo: false,
              logoUrl: null,
              logoContentType: null,
              logoWidth: null,
              logoHeight: null,
              updatedAt: null,
              defaults: {
                productName: "Lucy",
                productTitle: "Lucy WebUI",
                tagline: "可信 Agent 数据层",
                brandSlug: "semantic"
              }
            }
          })
        );
      }
      if (url === "/api/admin/agents/zhangsan/tokens" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: tokenResponse
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    })
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("NewToken", () => {
  it("shows plaintext token only on the creation success screen", async () => {
    stubNewTokenFetch();

    renderNewToken();

    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    const token = await screen.findByTestId("plaintext-token");
    expect(token).toHaveAttribute("translate", "no");
    expect(screen.getByText("hermes-laptop")).toHaveAttribute("translate", "no");
    expect(screen.getByTestId("token-handoff-next")).toHaveTextContent(/已签发.*确认领取.*首次问数.*接入成功/);
    expect(token).toHaveTextContent("lucy_oneshot_token");
    expect(token).toHaveClass("pl-secret-copy__value");
    expect(token.className).not.toContain("break-all");
    expect(token.parentElement).toHaveClass("pl-secret-copy");
    expect(screen.getByRole("button", { name: "复制 token 明文" })).toHaveClass("pl-secret-copy__action");
    fireEvent.click(screen.getByRole("button", { name: "我已保存，关闭" }));

    expect(await screen.findByTestId("agent-detail")).toBeInTheDocument();
    expect(screen.queryByText("lucy_oneshot_token")).not.toBeInTheDocument();
  });

  // P1-42 — Spec 14 §0.3: the screen must not present the token as ready to use
  // unless the runtime acknowledged the write (`runtimeAck === true`).
  it("warns that the token is not confirmed yet when the runtime did not acknowledge the write", async () => {
    stubNewTokenFetch({ tokenResponse: { token: "lucy_oneshot_token", label: "hermes-laptop", runtimeAck: false } });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    const warning = await screen.findByTestId("token-runtime-unconfirmed");
    expect(warning).toHaveTextContent("运行态");
    expect(warning).toHaveTextContent("未确认");
    expect(screen.queryByTestId("token-handoff-next")).not.toBeInTheDocument();
    // The one-time plaintext must stay reachable: withholding it would strand the token.
    expect(screen.getByTestId("plaintext-token")).toHaveTextContent("lucy_oneshot_token");
  });

  it("shows no unconfirmed warning when the runtime acknowledged the write", async () => {
    stubNewTokenFetch();

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    expect(await screen.findByTestId("plaintext-token")).toBeInTheDocument();
    expect(screen.queryByTestId("token-runtime-unconfirmed")).not.toBeInTheDocument();
  });

  it("renders delivery tabs for Hermes, Claude Code, Codex, and 通用客户端", async () => {
    stubNewTokenFetch();

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();
    const tabbar = screen.getByRole("tablist", { name: "客户端接入配置" });
    const tabs = within(tabbar).getAllByRole("tab");
    const tabNames = tabs.map((tab) => tab.textContent);
    expect(tabNames).toEqual(expect.arrayContaining(["Hermes", "Claude Code", "Codex", "通用客户端"]));
  });

  it("default active snippet is Hermes and includes the generated token", async () => {
    stubNewTokenFetch();

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();
    const hermesTab = screen.getByRole("tab", { name: "Hermes" });
    expect(hermesTab).toHaveAttribute("aria-selected", "true");
    const snippet = screen.getByTestId("snippet-active");
    expect(snippet.textContent).toContain("Bearer lucy_oneshot_token");
    expect(snippet.textContent).toContain("https://lucy.example.com/mcp");
    expect(snippet.textContent).not.toContain("http://localhost:7879/mcp");
    expect(snippet.textContent).not.toContain("http://127.0.0.1:7879/mcp");
  });

  it("copy snippet button writes bearer with plaintext token to clipboard", async () => {
    stubNewTokenFetch();
    const writeText = vi.fn<(value: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /复制当前/ }));

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    const payload = String((writeText.mock.calls as Array<[string]>).at(-1)?.[0] ?? "");
    expect(payload).toContain("Bearer lucy_oneshot_token");
    expect(payload).toContain("https://lucy.example.com/mcp");
    expect(payload).not.toContain("http://localhost:7879/mcp");
  });

  // REQ-0283 SC-01／SC-02：成功页片段工具条的下载按钮与「复制当前配置」并列且同为 secondary；
  // 文件名取 branding 产品名＋Agent id＋生成时刻，恒为 .txt；正文与当前 Tab 预览一致；
  // 切换 Tab 后正文变、同一次签发文件名不变。
  it("REQ-0283: download button uses branding product name, agent id, .txt, and current snippet", async () => {
    stubNewTokenFetch({ brandingProductTitle: "合众问数" });
    const successSpy = vi.spyOn(toast, "success").mockImplementation((() => "") as never);
    const downloadSpy = vi
      .spyOn(tokenConfigDownload, "downloadTextFile")
      .mockReturnValue({ ok: true });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    const downloadButton = await screen.findByTestId("snippet-download-button");
    expect(downloadButton).toHaveTextContent("下载配置文件");
    expect(downloadButton).toHaveAttribute("aria-label", "下载当前配置文件");
    expect(downloadButton).toHaveClass("pl-btn", "pl-btn--secondary");

    const copyButton = screen.getByRole("button", { name: /复制当前配置/ });
    expect(copyButton).toHaveClass("pl-btn", "pl-btn--secondary");
    expect(downloadButton.parentElement).toBe(copyButton.parentElement);

    const footerButtons = screen
      .getAllByRole("button")
      .filter((button) => button.className.includes("pl-btn--primary"));
    expect(footerButtons).toHaveLength(1);
    expect(footerButtons[0]).toHaveTextContent("我已保存，关闭");

    const hermesBody = screen.getByTestId("snippet-active").textContent ?? "";
    fireEvent.click(downloadButton);
    await vi.waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledTimes(1);
      expect(successSpy).toHaveBeenCalledWith("配置文件已下载，请通过安全渠道发给对方");
    });
    const firstCall = downloadSpy.mock.calls[0] as [string, string];
    expect(firstCall[0]).toMatch(/^合众问数-token-zhangsan-\d{8}-\d{6}\.txt$/);
    expect(firstCall[0].endsWith(".txt")).toBe(true);
    expect(firstCall[1]).toBe(hermesBody);
    expect(Object.keys(JSON.parse(firstCall[1]).mcpServers)).toEqual(["semantic-data-agent"]);

    fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
    const codexBody = screen.getByTestId("snippet-active").textContent ?? "";
    expect(codexBody).not.toBe(hermesBody);
    fireEvent.click(screen.getByTestId("snippet-download-button"));
    await vi.waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledTimes(2);
    });
    const secondCall = downloadSpy.mock.calls[1] as [string, string];
    expect(secondCall[0]).toBe(firstCall[0]);
    expect(secondCall[1]).toBe(codexBody);
    expect(secondCall[1]).toContain("[mcp_servers.semantic-data-agent]");
  });

  it("uses the saved customer prefix for every client download", async () => {
    stubNewTokenFetch({ brandSlug: "mj" });
    const download = vi.spyOn(tokenConfigDownload, "downloadTextFile").mockReturnValue({ ok: true });
    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "client" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    const button = await screen.findByTestId("snippet-download-button");
    for (const name of ["Hermes", "Claude Code", "Codex", "通用客户端"]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      fireEvent.click(button);
      const content = download.mock.lastCall![1];
      if (name === "Codex") expect(content).toContain("[mcp_servers.mj-data-agent]");
      else expect(Object.keys(JSON.parse(content).mcpServers)).toEqual(["mj-data-agent"]);
    }
    expect(download).toHaveBeenCalledTimes(4);
  });

  it("REQ-0283: failed download shows a guided error toast instead of failing silently", async () => {
    stubNewTokenFetch();
    const errorSpy = vi.spyOn(toast, "error").mockImplementation((() => "") as never);
    const successSpy = vi.spyOn(toast, "success").mockImplementation((() => "") as never);
    vi.spyOn(tokenConfigDownload, "downloadTextFile").mockReturnValue({
      ok: false,
      message: "blob blocked"
    });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    const downloadButton = await screen.findByTestId("snippet-download-button");
    fireEvent.click(downloadButton);

    await vi.waitFor(() => {
      expect(errorSpy).toHaveBeenCalled();
    });
    const message = String(errorSpy.mock.calls[0]?.[0] ?? "");
    expect(message).toContain("配置文件下载失败");
    expect(message).toContain("复制当前配置");
    expect(successSpy).not.toHaveBeenCalled();
    // The copy path stays available after a failed download.
    expect(screen.getByRole("button", { name: /复制当前配置/ })).toHaveClass("pl-btn--secondary");
  });

  // REQ-0283 SC-03：Endpoint 不可用分支与复制片段区一并缺席，不渲染可点击下载。
  it("REQ-0283: hides download button when MCP endpoint is unavailable", async () => {
    stubNewTokenFetch({
      mcpEndpoint: {
        url: null,
        status: "invalid",
        source: "env",
        configured: false,
        diagnostics: [{ code: "MCP_ENDPOINT_UNAVAILABLE", message: "endpoint missing" }]
      }
    });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    expect(await screen.findByTestId("plaintext-token")).toBeInTheDocument();
    expect(screen.queryByTestId("snippet-download-button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("snippet-active")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /复制当前配置/ })).not.toBeInTheDocument();
  });

  // Spec 189 / Plan M65 — the Clipboard API is `[SecureContext]`-gated, so on
  // the supported intranet-HTTP customer mode `navigator.clipboard` does not
  // exist at all. The copy must still succeed through the fallback.
  describe("Spec 189 非安全上下文降级", () => {
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const execCommandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");

    afterEach(() => {
      if (clipboardDescriptor) {
        Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
      } else {
        Reflect.deleteProperty(navigator, "clipboard");
      }
      if (execCommandDescriptor) {
        Object.defineProperty(document, "execCommand", execCommandDescriptor);
      } else {
        Reflect.deleteProperty(document, "execCommand");
      }
    });

    async function renderGeneratedToken() {
      renderNewToken();
      fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
      fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
      expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();
    }

    it("复制当前配置 在没有 Clipboard API 时回退到 execCommand 并进入成功态", async () => {
      stubNewTokenFetch();
      Reflect.deleteProperty(navigator, "clipboard");
      const execCommand = vi.fn(() => true);
      Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });

      await renderGeneratedToken();
      fireEvent.click(screen.getByRole("button", { name: /复制当前/ }));

      await vi.waitFor(() => {
        expect(screen.getByRole("button", { name: /已复制/ })).toBeInTheDocument();
      });
      expect(execCommand).toHaveBeenCalledWith("copy");
    });

    it("复制当前配置 在两条路径都不可用时提示失败且不谎报成功", async () => {
      stubNewTokenFetch();
      const errorSpy = vi.spyOn(toast, "error").mockImplementation((() => "") as never);
      Reflect.deleteProperty(navigator, "clipboard");
      Object.defineProperty(document, "execCommand", { configurable: true, value: undefined });

      await renderGeneratedToken();
      fireEvent.click(screen.getByRole("button", { name: /复制当前/ }));

      const btn = screen.getByRole("button", { name: /复制当前/ });
      fireEvent.click(btn);

      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalled();
      });
      expect(String(errorSpy.mock.calls[0]?.[0])).not.toContain("lucy_oneshot_token");
      expect(screen.queryByRole("button", { name: /已复制/ })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /复制当前/ })).toBeInTheDocument();
    });

    it("复制 Token 在没有 Clipboard API 时同样回退成功", async () => {
      stubNewTokenFetch();
      Reflect.deleteProperty(navigator, "clipboard");
      const execCommand = vi.fn(() => true);
      Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });

      await renderGeneratedToken();
      fireEvent.click(screen.getByRole("button", { name: "复制 token 明文" }));

      await vi.waitFor(() => {
        expect(execCommand).toHaveBeenCalledWith("copy");
      });
    });

    it("复制当前配置 的可访问名称包含可见文案", async () => {
      stubNewTokenFetch();

      await renderGeneratedToken();
      const button = screen.getByRole("button", { name: /复制当前配置/ });
      expect(button.textContent).toContain("复制当前配置");
      expect(button.getAttribute("aria-label")).toContain("复制当前配置");
    });
  });

  it("switching to 通用客户端 updates the snippet to JSON config", async () => {
    stubNewTokenFetch();

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "通用客户端" }));
    const snippet = screen.getByTestId("snippet-active");
    expect(snippet.textContent).toContain("mcpServers");
    expect(snippet.textContent).toContain("Bearer lucy_oneshot_token");
    expect(snippet.textContent).toContain("https://lucy.example.com/mcp");
  });

  it("switching to Codex copies a config that includes bearer with plaintext token", async () => {
    stubNewTokenFetch({ tokenResponse: { token: "lucy_oneshot_token", label: "codex-laptop" } });
    const writeText = vi.fn<(value: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "codex-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
    const codexSnippet = screen.getByTestId("snippet-active");
    expect(codexSnippet.textContent).toContain("Bearer lucy_oneshot_token");
    expect(codexSnippet.textContent).toContain("https://lucy.example.com/mcp");
    expect(codexSnippet.textContent).not.toContain("http://localhost:7879/mcp");
    fireEvent.click(screen.getByRole("button", { name: /复制当前/ }));

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Bearer lucy_oneshot_token"));
    });
    const payload = String((writeText.mock.calls as Array<[string]>).at(-1)?.[0] ?? "");
    expect(payload).toContain("https://lucy.example.com/mcp");
  });

  it("hides ready-to-copy snippets and surfaces the runtime diagnostic when MCP endpoint is invalid", async () => {
    stubNewTokenFetch({
      mcpEndpoint: {
        url: null,
        status: "invalid",
        source: "env",
        configured: false,
        diagnostics: [
          {
            code: "INVALID_PUBLIC_MCP_URL",
            message: "LUCY_PUBLIC_MCP_URL must be a valid absolute URL."
          }
        ]
      }
    });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();

    expect(
      screen.getByText("LUCY_PUBLIC_MCP_URL must be a valid absolute URL.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("snippet-active")).not.toBeInTheDocument();
  });

  it("keeps the plaintext token visible when project endpoint lookup fails after token creation", async () => {
    stubNewTokenFetch({ projectError: true });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();
    expect(screen.getByText(/无法加载 MCP Endpoint/)).toBeInTheDocument();
    expect(screen.queryByTestId("snippet-active")).not.toBeInTheDocument();
  });

  it("shows a deployment warning when token snippets use the local fallback endpoint", async () => {
    stubNewTokenFetch({
      mcpEndpoint: {
        url: "http://127.0.0.1:7879/mcp",
        status: "fallback",
        source: "fallback",
        configured: false,
        diagnostics: [
          {
            code: "MISSING_PUBLIC_MCP_URL",
            message: "LUCY_PUBLIC_MCP_URL is not configured; using local development MCP endpoint."
          }
        ]
      }
    });

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));

    expect(await screen.findByText("lucy_oneshot_token")).toBeInTheDocument();
    expect(screen.getByText(/不可用于客户交付/)).toBeInTheDocument();
    expect(screen.getByTestId("snippet-active")).toHaveTextContent("http://127.0.0.1:7879/mcp");
  });

  it("defaults expiry to 365 days and enforces the 365-day UI boundary", async () => {
    stubNewTokenFetch();
    renderNewToken();

    const dateInput = screen.getByLabelText(/过期时间/) as HTMLInputElement;
    const today = Date.now();
    const toDate = (days: number) => new Date(today + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(dateInput.value).toBe(toDate(365));
    expect(dateInput.min).toBe(toDate(1));
    expect(dateInput.max).toBe(toDate(365));
    expect(screen.queryByRole("button", { name: "永不过期" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("new-token-expiry-policy-notice")).not.toBeInTheDocument();
    expect(screen.queryByText(/默认有效期为 90 天/)).not.toBeInTheDocument();

    const presets = screen.getByTestId("new-token-expiry-presets");
    expect(presets).toHaveClass("pl-segmented-control", "pl-segmented-control--cols-4");
    expect(presets).toHaveAttribute("aria-label", "快捷预设");
    expect(presets.className).not.toMatch(/pl-btn/);
    expect(screen.getByTestId("new-token-expiry-preset-365d")).toHaveClass(
      "pl-segmented-control-item",
      "pl-segmented-control-item--active"
    );
    expect(screen.getByTestId("new-token-expiry-preset-365d")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("new-token-expiry-preset-30d")).toHaveClass("pl-segmented-control-item");
    expect(screen.getByTestId("new-token-expiry-preset-30d")).not.toHaveClass("pl-segmented-control-item--active");
    expect(screen.getByTestId("new-token-expiry-preset-30d")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("new-token-expiry-preset-365d").className).not.toMatch(/pl-btn--primary/);

    fireEvent.click(screen.getByRole("button", { name: "30 天" }));
    expect(dateInput.value).toBe(toDate(30));
    expect(screen.getByTestId("new-token-expiry-preset-30d")).toHaveClass("pl-segmented-control-item--active");
    expect(screen.getByTestId("new-token-expiry-preset-30d")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("new-token-expiry-preset-365d")).not.toHaveClass("pl-segmented-control-item--active");
    expect(screen.getByTestId("new-token-expiry-preset-365d")).toHaveAttribute("aria-pressed", "false");

    fireEvent.change(dateInput, { target: { value: toDate(45) } });
    expect(dateInput.value).toBe(toDate(45));
    for (const id of ["30d", "90d", "180d", "365d"] as const) {
      expect(screen.getByTestId(`new-token-expiry-preset-${id}`)).not.toHaveClass(
        "pl-segmented-control-item--active"
      );
      expect(screen.getByTestId(`new-token-expiry-preset-${id}`)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("supports standalone agent selection when accessed from /admin/tokens/new", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/project") {
          return new Response(JSON.stringify({ ok: true, data: { mcpEndpoint: DEFAULT_MCP_ENDPOINT } }));
        }
        if (url === "/api/admin/agents") {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                agents: [
                  { id: "agent1", name: "Agent 1", enabled: true, tokens: [] },
                  { id: "agent2", name: "Agent 2", enabled: true, tokens: [] }
                ]
              }
            })
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      })
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/admin/tokens/new"]}>
          <Routes>
            <Route path="/admin/tokens/new" element={<NewToken />} />
            <Route path="/admin/tokens" element={<div>Tokens Table</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByRole("heading", { name: /签发新 Token/ })).toBeInTheDocument();
    expect(await screen.findByLabelText("选择所属 Agent")).toBeInTheDocument();
  });
});

describe("Spec 174 R2 — Token creation result from a previous account", () => {
  it("never shows the old account's token or a Toast after the identity changed", async () => {
    const { bumpAuthEpoch } = await import("../lib/apiClient");
    const { toast } = await import("sonner");
    const toastError = vi.spyOn(toast, "error");
    let releaseToken!: () => void;
    const tokenGate = new Promise<void>((resolve) => {
      releaseToken = resolve;
    });
    let tokenPosts = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/project") {
        return new Response(JSON.stringify({ ok: true, data: { root: "/tmp/p", ktxAvailable: true, connections: [], mcpEndpoint: DEFAULT_MCP_ENDPOINT } }));
      }
      if (url === "/api/admin/agents/zhangsan/tokens" && init?.method === "POST") {
        tokenPosts += 1;
        await tokenGate;
        return new Response(JSON.stringify({ ok: true, data: DEFAULT_TOKEN_RESPONSE }));
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    }));

    renderNewToken();
    fireEvent.change(screen.getByLabelText(/Token 标签/), { target: { value: "hermes-laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "生成 Token" }));
    await vi.waitFor(() => expect(tokenPosts).toBe(1));
    bumpAuthEpoch();
    releaseToken();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.queryByText("lucy_oneshot_token")).not.toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(tokenPosts).toBe(1);
  });
});
