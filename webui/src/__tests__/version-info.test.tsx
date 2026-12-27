/** @vitest-environment jsdom */
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { loadAggregatedCss } from "./css";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiGet } from "../lib/apiClient";
import { VersionInfo } from "../pages/admin/VersionInfo";

vi.mock("../lib/apiClient", async () => {
  const actual = await vi.importActual<typeof import("../lib/apiClient")>("../lib/apiClient");
  return { ...actual, apiGet: vi.fn() };
});

const SHA = "135b2a8a".padEnd(40, "b");
const UPPER_SHA = SHA.toUpperCase();
const NON_HEX_SHA = "z".repeat(40);
const SHORT_SHA = "135b2a8";
const REMOVED_DESCRIPTION = "核对这次运行对应的产品版本和构建提交。";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_CSS = loadAggregatedCss();
const VERSION_INFO_SOURCE = readFileSync(path.join(SRC_DIR, "../pages/admin/VersionInfo.tsx"), "utf8");

type Health = {
  productVersion?: string;
  lucyVersion?: string;
  gitSha?: string;
  gitDirty?: boolean;
  bundledKtxVersion?: string;
  releaseChannel?: string;
  candidateVersion?: string | null;
  displayVersion?: string;
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VersionInfo />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderPageStrict() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <VersionInfo />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  );
}

function previewHealth(version = "0.45.0", overrides: Partial<Health> = {}): Health {
  return {
    productVersion: version,
    lucyVersion: version,
    gitSha: SHA,
    gitDirty: false,
    bundledKtxVersion: "0.16.0",
    releaseChannel: "preview",
    candidateVersion: null,
    displayVersion: `${version} Preview`,
    ...overrides
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mockHealth(health: Health) {
  vi.mocked(apiGet).mockResolvedValue(health);
}

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText }
  });
  return writeText;
}

/** Render the page with a dirty build and return the commit node. */
async function renderWithSha(gitSha: string | undefined) {
  mockHealth({
    lucyVersion: "0.20.0",
    ...(gitSha === undefined ? {} : { gitSha }),
    gitDirty: true,
    bundledKtxVersion: "0.16.0"
  });
  renderPage();
  return screen.findByTestId("version-info-sha");
}

describe("VersionInfo", () => {
  afterEach(() => {
    vi.mocked(apiGet).mockReset();
  });

  it("SC-01 keeps the page header and its divider, and drops the description", async () => {
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    expect(await screen.findByRole("heading", { name: "版本信息" })).toBeInTheDocument();
    expect(screen.getByText("系统设置")).toBeInTheDocument();
    expect(screen.queryByText(REMOVED_DESCRIPTION)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(REMOVED_DESCRIPTION);

    // The page must not hide or override the shared header divider.
    expect(VERSION_INFO_SOURCE).not.toMatch(/hideDivider/i);
    expect(VERSION_INFO_SOURCE).not.toContain("pl-page-header");

    const headerBlock = APP_CSS.match(/\.pl-page-header\s*\{[^}]*\}/);
    expect(headerBlock).not.toBeNull();
    expect(headerBlock?.[0] ?? "").toContain("border-b");
  });

  it("SC-02 presents the identity block with the product version as the focus", async () => {
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    const product = await screen.findByTestId("version-info-product");
    expect(product.textContent?.trim()).toBe("0.20.0");
    expect(product.className).toContain("text-2xl");
    expect(product).toHaveAttribute("translate", "no");
    expect(product.className).toContain("notranslate");

    const block = screen.getByTestId("version-info");
    expect(block.className).toContain("max-w-xl");
    expect(block.className).toContain("space-y-4");
    expect(block.className).not.toContain("mt-4");

    const productGroup = product.parentElement;
    expect(productGroup?.className ?? "").toContain("gap-1");

    const buildRow = screen.getByTestId("version-info-sha").parentElement;
    expect(buildRow?.className ?? "").not.toContain("mt-4");
    expect(screen.getByTestId("version-info-ktx").className).not.toContain("mt-4");
  });

  it("REQ-0262 SC-04 prefers canonical productVersion over legacy lucyVersion", async () => {
    mockHealth({
      productVersion: "0.45.0",
      lucyVersion: "0.44.9",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    const product = await screen.findByTestId("version-info-product");
    expect(product.textContent?.trim()).toBe("0.45.0");
  });

  it("SC-02 strips a v prefix from the health payload", async () => {
    mockHealth({
      lucyVersion: "v0.20.0",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    const product = await screen.findByTestId("version-info-product");
    expect(product.textContent?.trim()).toBe("0.20.0");
  });

  it("SC-03 shows the first 12 characters and copies the full commit", async () => {
    const writeText = mockClipboard();
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    const sha = await screen.findByTestId("version-info-sha");
    expect(sha).toHaveTextContent(SHA.slice(0, 12));
    expect(sha.textContent).not.toContain(SHA);
    expect(sha).toHaveAttribute("title", SHA);

    fireEvent.click(screen.getByTestId("version-info-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SHA));
  });

  it.each([
    ["a missing commit", undefined, "unknown"],
    ["an empty commit", "", "unknown"],
    ["the unknown placeholder", "unknown", "unknown"],
    ["a 40-character uppercase commit", UPPER_SHA, UPPER_SHA],
    ["a 40-character non-hex commit", NON_HEX_SHA, NON_HEX_SHA],
    ["a 7-character commit", SHORT_SHA, SHORT_SHA]
  ])("SC-04 shows %s as-is and offers no copy or title", async (_label, gitSha, expected) => {
    const sha = await renderWithSha(gitSha);

    expect(sha).toHaveTextContent(expected);
    expect(sha).not.toHaveAttribute("title");
    expect(screen.queryByTestId("version-info-copy")).not.toBeInTheDocument();
  });

  it("SC-05 hides workspace status when the recorded build is dirty", async () => {
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: true,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    const sha = await screen.findByTestId("version-info-sha");
    expect(sha.textContent?.trim()).toBe(SHA.slice(0, 12));
    expect(screen.getByTestId("version-info-copy")).toBeInTheDocument();
    expect(screen.queryByTestId("version-info-workspace")).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("构建时工作区有未提交改动");
  });

  it("SC-06 renders the build commit row without workspace status", async () => {
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    expect(await screen.findByTestId("version-info-sha")).toHaveTextContent(SHA.slice(0, 12));
    expect(screen.getByTestId("version-info-copy")).toBeInTheDocument();
    expect(screen.queryByTestId("version-info-workspace")).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("构建时工作区有未提交改动");
  });

  it("SC-07 keeps the bundled KTX version visible without a disclosure", async () => {
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    const ktxRow = await screen.findByTestId("version-info-ktx");
    expect(ktxRow).toHaveTextContent("随包");
    expect(ktxRow).toHaveTextContent("KTX");
    expect(ktxRow).toHaveTextContent("版本");
    expect(ktxRow).toHaveTextContent("0.16.0");
    expect(ktxRow.className).toContain("text-xs");
    expect(ktxRow.className).toContain("text-fg-muted");
    expect(ktxRow.className).not.toContain("mt-4");

    const ktxVersion = within(ktxRow).getByText("0.16.0");
    expect(ktxVersion.className).toContain("font-mono");
    expect(ktxVersion).toHaveAttribute("translate", "no");

    expect(screen.queryByText("组件")).not.toBeInTheDocument();
    expect(document.querySelector("details")).toBeNull();
    expect(document.querySelector("[aria-expanded]")).toBeNull();
  });

  it("SC-08 never shows the word dirty and keeps the ghost copy button", async () => {
    mockHealth({
      lucyVersion: "0.20.0",
      gitSha: SHA,
      gitDirty: true,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    await screen.findByTestId("version-info-sha");
    expect(document.body.textContent ?? "").not.toMatch(/dirty/i);
    expect(screen.getByTestId("version-info-copy").className).toContain("pl-btn--ghost");
  });

  it("SC-09 shows the request error and does not invent a commit", async () => {
    vi.mocked(apiGet).mockRejectedValue(new ApiError({ code: "unavailable", message: "健康检查失败" }));

    renderPage();

    expect(await screen.findByTestId("version-info-error")).toHaveTextContent("健康检查失败");
    expect(screen.queryByTestId("version-info")).not.toBeInTheDocument();
    expect(screen.queryByTestId("version-info-sha")).not.toBeInTheDocument();
  });

  it("does not offer copy or title for a suffixed commit", async () => {
    const sha = await renderWithSha(`${SHA}-dirty`);

    expect(sha).toHaveTextContent(`${SHA}-dirty`);
    expect(sha).not.toHaveAttribute("title");
    expect(screen.queryByTestId("version-info-copy")).not.toBeInTheDocument();
  });

  it("E5 shows Preview next to the pure numeric product node in reading order", async () => {
    mockHealth(previewHealth());

    renderPage();

    const product = await screen.findByTestId("version-info-product");
    expect(product.textContent?.trim()).toBe("0.45.0");
    expect(product).toHaveAttribute("translate", "no");
    const preview = screen.getByText("Preview");
    expect(preview).toHaveAttribute("translate", "no");
    expect(preview.className).toContain("notranslate");
    expect(
      Boolean(product.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    const productGroup = product.parentElement?.parentElement;
    expect((productGroup?.textContent ?? "").replace(/\s+/g, "")).toContain("产品版本0.45.0Preview");
    expect(screen.queryByText("阶段未记录")).not.toBeInTheDocument();
    expect(screen.getByTestId("version-info-ktx")).toHaveTextContent("0.16.0");
  });

  it("E5 shows the legacy backend as stage unrecorded without Preview", async () => {
    mockHealth({
      lucyVersion: "0.44.2",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.44.2");
    expect(screen.getByText("阶段未记录")).toBeInTheDocument();
    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
  });

  it("E6 shows unknown controlled builds as stage unrecorded without Preview", async () => {
    mockHealth({
      productVersion: "0.45.0",
      lucyVersion: "0.45.0",
      releaseChannel: "unknown",
      candidateVersion: null,
      displayVersion: "0.45.0",
      gitSha: SHA,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.45.0");
    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
    expect(screen.getByText("阶段未记录")).toBeInTheDocument();
  });

  it.each([
    ["missing releaseChannel", { releaseChannel: undefined }],
    ["unknown releaseChannel enum", { releaseChannel: "stable" }],
    ["missing candidateVersion", { candidateVersion: undefined }],
    ["non-null candidateVersion", { candidateVersion: "0.45.0-rc.1" }],
    ["missing displayVersion", { displayVersion: undefined }],
    ["mismatched displayVersion", { displayVersion: "0.46.0 Preview" }]
  ])("E6 hides Preview for %s but keeps the valid product number", async (_label, overrides) => {
    mockHealth(previewHealth("0.45.0", overrides as Partial<Health>));

    renderPage();

    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.45.0");
    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
    expect(screen.getByText("阶段未记录")).toBeInTheDocument();
  });

  it("E6 keeps the canonical primary key and separately reports a dual-key conflict", async () => {
    mockHealth({
      productVersion: "0.45.0",
      lucyVersion: "0.44.9",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.45.0");
    expect(screen.getByText("版本信息不一致")).toBeInTheDocument();
    expect(screen.getByText("阶段未记录")).toBeInTheDocument();
    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("0.44.9");
  });

  it("E6 never falls back to legacy when the primary key is illegal", async () => {
    mockHealth({
      productVersion: "garbage",
      lucyVersion: "0.44.0",
      releaseChannel: "preview",
      candidateVersion: null,
      displayVersion: "0.44.0 Preview",
      gitSha: SHA,
      gitDirty: false,
      bundledKtxVersion: "0.16.0"
    });

    renderPage();

    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("unknown");
    expect(screen.getByText("未取得可信数字")).toBeInTheDocument();
    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("0.44.0");
  });

  it("E2 explains empty version data without inventing a default version", async () => {
    mockHealth({});

    renderPage();

    expect(await screen.findByTestId("version-info")).toBeInTheDocument();
    expect(screen.getByTestId("version-info-product")).toHaveTextContent("unknown");
    expect(screen.getByText("未取得版本")).toBeInTheDocument();
    expect(screen.queryByText("Preview")).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("0.44.2");
    expect(screen.queryByTestId("version-info-copy")).not.toBeInTheDocument();
  });

  it("E3 shows loading text and no previous identity while the health request is pending", async () => {
    const pending = deferred<Health>();
    vi.mocked(apiGet).mockReturnValue(pending.promise);

    renderPage();

    expect(screen.getByTestId("version-info-loading")).toHaveTextContent("正在加载版本信息");
    expect(screen.queryByTestId("version-info")).not.toBeInTheDocument();
    expect(screen.queryByTestId("version-info-product")).not.toBeInTheDocument();
    await act(async () => {
      pending.resolve(previewHealth());
      await pending.promise;
    });
    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.45.0");
  });

  it("E4 clears the error and recovers through retry", async () => {
    const retry = deferred<Health>();
    vi.mocked(apiGet)
      .mockRejectedValueOnce(new ApiError({ code: "unavailable", message: "健康检查失败" }))
      .mockReturnValueOnce(retry.promise);

    renderPage();

    const error = await screen.findByTestId("version-info-error");
    expect(error).toHaveTextContent("健康检查失败");
    expect(screen.queryByTestId("version-info")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(screen.getByTestId("version-info-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("version-info-error")).not.toBeInTheDocument();
    await act(async () => {
      retry.resolve(previewHealth());
      await retry.promise;
    });
    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.45.0");
    expect(screen.queryByTestId("version-info-error")).not.toBeInTheDocument();
  });

  it("E4 re-entering the page does not present a cached identity when the refresh fails", async () => {
    vi.mocked(apiGet)
      .mockResolvedValueOnce(previewHealth("0.45.0"))
      .mockRejectedValueOnce(new ApiError({ code: "unavailable", message: "健康检查失败" }));
    const first = renderPage();
    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.45.0");
    first.unmount();

    renderPage();

    expect(await screen.findByTestId("version-info-error")).toHaveTextContent("健康检查失败");
    expect(screen.queryByTestId("version-info")).not.toBeInTheDocument();
    expect(screen.queryByTestId("version-info-product")).not.toBeInTheDocument();
    expect(screen.queryByTestId("version-info-copy")).not.toBeInTheDocument();
  });

  it("E7 explains copy failure in place and lets the user retry", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText }
    });
    mockHealth(previewHealth());

    renderPage();

    fireEvent.click(await screen.findByTestId("version-info-copy"));
    expect(await screen.findByText("复制失败，请重试")).toBeInTheDocument();
    expect(screen.getByTestId("version-info-copy")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("version-info-copy"));
    expect(await screen.findByText("已复制构建提交")).toBeInTheDocument();
    expect(writeText).toHaveBeenNthCalledWith(1, SHA);
    expect(writeText).toHaveBeenNthCalledWith(2, SHA);
  });

  it("E7 copies the original 40-hex commit and never the preview suffix", async () => {
    const writeText = mockClipboard();
    mockHealth(previewHealth());

    renderPage();

    const sha = await screen.findByTestId("version-info-sha");
    expect(sha).toHaveTextContent(SHA.slice(0, 12));
    expect(sha).toHaveAttribute("title", SHA);
    fireEvent.click(screen.getByTestId("version-info-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SHA));
    expect(writeText).not.toHaveBeenCalledWith(expect.stringContaining("Preview"));
  });

  it("PV-09 ignores a late response from an older request", async () => {
    const first = deferred<Health>();
    const second = deferred<Health>();
    vi.mocked(apiGet).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    renderPageStrict();
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));

    await act(async () => {
      second.resolve(previewHealth("0.46.0"));
      await second.promise;
    });
    expect(await screen.findByTestId("version-info-product")).toHaveTextContent("0.46.0");

    await act(async () => {
      first.resolve(previewHealth("0.45.0"));
      await first.promise;
    });
    expect(screen.getByTestId("version-info-product")).toHaveTextContent("0.46.0");
    expect(screen.queryByText("0.45.0")).not.toBeInTheDocument();
  });
});
