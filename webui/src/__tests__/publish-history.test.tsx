// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeScopeTextFor, scaleTextFor } from "../lib/publishHistoryLabels";
import { PublishHistory } from "../pages/publish/PublishHistory";
import type { SemanticAssetReleaseRecord } from "../lib/types";

function makePublishRecord(overrides: Partial<SemanticAssetReleaseRecord> = {}): SemanticAssetReleaseRecord {
  return {
    id: "rel_20260731_150000_001",
    createdAt: "2026-07-31T07:00:00.000Z",
    actor: "local-admin",
    status: "published",
    trigger: "webui_publish",
    connectionIds: ["customer-db"],
    files: [
      {
        targetPath: "semantic-layer/customer-db/international_country_metrics.yaml",
        kind: "semanticSource",
        sha256: "b".repeat(64),
        overwritten: false
      }
    ],
    changedSources: [
      { connectionId: "customer-db", sourceName: "international_country_metrics" }
    ],
    diff: "Index: international_country_metrics.yaml\n+++ b/international_country_metrics.yaml\n",
    validation: {
      ok: true,
      results: [
        {
          connectionId: "customer-db",
          sourceName: "international_country_metrics",
          ok: true,
          exitCode: 0,
          issues: []
        }
      ]
    },
    reindex: { ok: true, exitCode: 0, stdout: "ok", stderr: "" },
    ...overrides
  };
}

function makeFailedReindexRecord(): SemanticAssetReleaseRecord {
  return makePublishRecord({
    id: "idx_20260731_121000_002",
    createdAt: "2026-07-31T04:10:00.000Z",
    trigger: "webui_manual_reindex",
    status: "reindex_failed",
    connectionIds: [],
    files: [],
    changedSources: [],
    diff: undefined,
    reindex: {
      ok: false,
      exitCode: 1,
      stdout: "",
      stderr: "ktx admin reindex failed: database not reachable"
    }
  });
}

function isReleasesListUrl(url: string): boolean {
  return url.startsWith("/api/semantic-assets/releases") && !url.includes("/export.csv") && !url.includes("/status");
}

function renderHistory(initialEntry = "/publish/history") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <PublishHistory />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (isReleasesListUrl(url)) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { records: [makePublishRecord(), makeFailedReindexRecord()], total: 2 }
          })
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    })
  );
});

describe("publish history change scope", () => {
  it("splits written overlays, deleted overlays, and schema manifests", () => {
    const record = makePublishRecord({
      connectionIds: ["mysql-aliyun"],
      changedSources: [
        { connectionId: "mysql-aliyun", sourceName: "ai_intl_ad_daily" },
        { connectionId: "mysql-aliyun", sourceName: "ai_intl_country_daily" }
      ],
      files: [
        {
          targetPath: "semantic-layer/mysql-aliyun/_schema/chatbi.yaml",
          kind: "schemaManifest",
          sha256: "a".repeat(64),
          overwritten: true
        },
        {
          targetPath: "semantic-layer/mysql-aliyun/ai_intl_ad_daily.yaml",
          kind: "semanticSource",
          sha256: "b".repeat(64),
          overwritten: true
        },
        {
          targetPath: "semantic-layer/mysql-aliyun/ai_intl_country_daily.yaml",
          kind: "semanticSource",
          sha256: "",
          overwritten: false
        }
      ]
    });

    expect(changeScopeTextFor(record)).toBe(
      "mysql-aliyun / 写入 ai_intl_ad_daily / 已删除 ai_intl_country_daily / Schema Manifest chatbi"
    );
    expect(scaleTextFor(record)).toBe("文件 3 · 语义源 1");
  });
});

describe("PublishHistory", () => {
  it("renders the publish history page header with CSV export", async () => {
    renderHistory();
    expect(screen.getByRole("heading", { name: "发布记录" })).toBeInTheDocument();
    expect(screen.queryByTestId("publish-history-count")).not.toBeInTheDocument();
    expect(screen.queryByTestId("page-header-badges")).not.toBeInTheDocument();
    const exportLink = screen.getByRole("link", { name: "导出 CSV" });
    expect(exportLink).toHaveClass("pl-btn--secondary");
    expect(exportLink).toHaveAttribute("href", expect.stringContaining("/api/semantic-assets/releases/export.csv"));
    expect(screen.queryByRole("button", { name: /导出当前语义资产包/ })).not.toBeInTheDocument();
  });

  it("renders filter bar, 序号 column, pagination, and business columns", async () => {
    renderHistory();
    expect(await screen.findByTestId("publish-history-filterbar")).toBeInTheDocument();
    expect(screen.getByTestId("publish-history-time-label")).toHaveTextContent("时间");
    const table = await screen.findByTestId("publish-history-table");
    expect(table).toHaveClass("pl-data-grid");
    expect(screen.getByRole("columnheader", { name: "序号" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "#" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "变更范围" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "规模" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "操作" })).toBeInTheDocument();

    const serials = screen.getAllByTestId("publish-history-serial");
    expect(serials[0]).toHaveTextContent("1");
    expect(serials[1]).toHaveTextContent("2");

    expect(screen.getByTestId("publish-history-page-range")).toHaveTextContent("1–2 / 共 2 条");
    expect(screen.getByTestId("publish-history-page-index")).toHaveTextContent("1 / 1");

    expect(await screen.findByText("customer-db")).toBeInTheDocument();
    expect(screen.getByTestId("publish-history-scope-written")).toHaveTextContent("写入");
    expect(screen.getByText("international_country_metrics")).toBeInTheDocument();
    expect(screen.getByText(/文件 1 · 语义源 1/)).toBeInTheDocument();
    expect(screen.getByText("全库索引重建（无资产变更）")).toBeInTheDocument();

    const rows = screen.getAllByTestId("publish-history-row");
    expect(rows[0]).toHaveAttribute("data-trigger", "webui_publish");
    expect(rows[1]).toHaveAttribute("data-trigger", "webui_manual_reindex");
    expect(screen.getAllByText("成功").length).toBeGreaterThan(0);
    expect(screen.getAllByText("失败").length).toBeGreaterThan(0);

    expect(screen.getByRole("button", { name: "查看 Diff" })).toBeInTheDocument();
    // The first published legacy row lacks execution evidence.
    expect(within(rows[0]).getByRole("button", { name: "查看错误" })).toBeInTheDocument();
    expect(within(rows[1]).getByRole("button", { name: "查看错误" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "下载当前快照" })).toHaveLength(0);
  });

  it("defaults time filter to 近 24 小时 with hour-rounded since", async () => {
    const fixedNow = new Date("2026-08-07T01:45:30.000+08:00");
    vi.spyOn(Date, "now").mockReturnValue(fixedNow.getTime());

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (isReleasesListUrl(url)) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { records: [makePublishRecord()], total: 1 }
          })
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    });
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);

    renderHistory();

    await waitFor(() => {
      expect(screen.getByTestId("publish-history-window")).toHaveValue("24h");
    });
    expect(screen.getByTestId("publish-history-time-label")).toHaveTextContent("时间");

    const sinceInput = screen.getByTestId("publish-history-since") as HTMLInputElement;
    expect(sinceInput.value).toMatch(/:00$/);
    expect(sinceInput.value).not.toBe("");

    // 预设选中时必须同时给出结束时间：筛选条不能出现「有开始、无结束」的残缺区间
    // （发版前 WebUI 三层检查 Spec D3 / UX-R07）。
    const untilInput = screen.getByTestId("publish-history-until") as HTMLInputElement;
    expect(untilInput.value).not.toBe("");

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes("since="))).toBe(true);
      expect(urls.some((url) => url.includes("until="))).toBe(true);
    });

    const sinceQuery = fetchMock.mock.calls
      .map((call) => String(call[0]))
      .find((url) => url.includes("since="));
    expect(sinceQuery).toBeTruthy();
    const sinceParam = new URL(sinceQuery!, "http://localhost").searchParams.get("since");
    expect(sinceParam).toBeTruthy();
    const sinceDate = new Date(sinceParam!);
    expect(sinceDate.getMinutes()).toBe(0);
    expect(sinceDate.getSeconds()).toBe(0);
    expect(sinceDate.getMilliseconds()).toBe(0);

    fireEvent.change(screen.getByTestId("publish-history-window"), { target: { value: "" } });
    await waitFor(() => {
      expect(screen.getByTestId("publish-history-window")).toHaveValue("");
      expect(screen.getByTestId("publish-history-since")).toHaveValue("");
      expect(screen.getByTestId("publish-history-until")).toHaveValue("");
    });
  });

  it("keeps a filled end time when the time preset switches", async () => {
    const fixedNow = new Date("2026-08-07T01:45:30.000+08:00");
    vi.spyOn(Date, "now").mockReturnValue(fixedNow.getTime());

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (isReleasesListUrl(url)) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { records: [makePublishRecord()], total: 1 }
          })
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    });
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);

    renderHistory();

    await waitFor(() => {
      expect(screen.getByTestId("publish-history-window")).toHaveValue("24h");
    });

    fireEvent.change(screen.getByTestId("publish-history-window"), { target: { value: "7d" } });

    await waitFor(() => {
      expect(screen.getByTestId("publish-history-window")).toHaveValue("7d");
    });
    expect(screen.getByTestId("publish-history-since")).not.toHaveValue("");
    expect(screen.getByTestId("publish-history-until")).not.toHaveValue("");
  });

  it("requests filtered releases when trigger filter changes", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (isReleasesListUrl(url)) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { records: [makePublishRecord()], total: 1 }
          })
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    });
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);

    renderHistory();
    await screen.findByTestId("publish-history-table");
    fireEvent.change(screen.getByTestId("publish-history-trigger"), {
      target: { value: "webui_publish" }
    });

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes("trigger=webui_publish"))).toBe(true);
    });

    const exportLink = screen.getByRole("link", { name: "导出 CSV" });
    expect(exportLink.getAttribute("href")).toContain("trigger=webui_publish");
  });

  it("keeps CSV export actor immediate while the list request waits for debounce", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (isReleasesListUrl(url)) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { records: [makePublishRecord()], total: 1 }
          })
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    });
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);

    renderHistory();
    await screen.findByTestId("publish-history-table");
    fireEvent.change(screen.getByTestId("publish-history-actor"), {
      target: { value: "alice" }
    });

    const exportLink = screen.getByRole("link", { name: "导出 CSV" });
    expect(exportLink.getAttribute("href")).toContain("actor=alice");

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => isReleasesListUrl(url) && url.includes("actor=alice"))).toBe(true);
    });
  });

  it("does not fire an old-actor request when the actor changes from page 2", async () => {
    const records = Array.from({ length: 21 }, (_, index) =>
      makePublishRecord({ id: `rel_${index}`, actor: "alice" })
    );
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (isReleasesListUrl(url)) {
        const parsed = new URL(url, "http://lucy.test");
        const offset = Number(parsed.searchParams.get("offset") ?? "0");
        return new Response(JSON.stringify({
          ok: true,
          data: { records: records.slice(offset, offset + 20), total: records.length }
        }));
      }
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
        { status: 404 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHistory();
    await screen.findByTestId("publish-history-table");
    fireEvent.click(screen.getByTestId("publish-history-next"));
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url)).filter(isReleasesListUrl);
      expect(urls.some((url) => url.includes("offset=20"))).toBe(true);
    });
    fetchMock.mockClear();

    fireEvent.change(screen.getByTestId("publish-history-actor"), {
      target: { value: "bob" }
    });
    expect(screen.getByTestId("publish-history-next")).toBeDisabled();
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url)).filter(isReleasesListUrl);
      expect(urls.some((url) => url.includes("actor=bob") && url.includes("offset=0"))).toBe(true);
    });
    const duringEdit = fetchMock.mock.calls.map(([url]) => String(url)).filter(isReleasesListUrl);
    expect(duringEdit.some((url) => url.includes("actor=alice"))).toBe(false);
    expect(duringEdit.every((url) => url.includes("offset=0"))).toBe(true);
  });

  it("expands the diff panel when 查看 Diff is clicked", async () => {
    renderHistory();
    const toggle = await screen.findByRole("button", { name: "查看 Diff" });
    fireEvent.click(toggle);
    expect(await screen.findByTestId("publish-history-expanded-panel")).toHaveTextContent(
      "Index: international_country_metrics.yaml"
    );
    expect(screen.getByRole("button", { name: "收起 Diff" })).toBeInTheDocument();
  });

  it("expands the error panel when 查看错误 is clicked", async () => {
    renderHistory();
    const rows = await screen.findAllByTestId("publish-history-row");
    const toggle = within(rows[1]).getByRole("button", { name: "查看错误" });
    fireEvent.click(toggle);
    const panel = await screen.findByTestId("publish-history-expanded-panel");
    expect(panel).toHaveTextContent("ktx admin reindex failed");
    expect(screen.getByRole("button", { name: "收起错误" })).toBeInTheDocument();
  });

  it("renders the empty state when no records exist", async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(JSON.stringify({ ok: true, data: { records: [], total: 0 } }));
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    expect(await screen.findByTestId("publish-history-empty")).toBeInTheDocument();
    expect(screen.getByTestId("publish-history-page-range")).toHaveTextContent("共 0 条");
  });

  it("treats records missing the trigger field as WebUI 发布 for backwards compatibility", async () => {
    vi.unstubAllGlobals();
    const legacy = makePublishRecord();
    delete (legacy as { trigger?: string }).trigger;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(JSON.stringify({ ok: true, data: { records: [legacy], total: 1 } }));
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    expect(await screen.findByText("WebUI 发布")).toBeInTheDocument();
  });

  it("exposes a 查看错误 action for blocked publish records and surfaces validation issues", async () => {
    vi.unstubAllGlobals();
    const blocked = makePublishRecord({
      id: "rel_20260731_140000_blocked",
      createdAt: "2026-07-31T06:00:00.000Z",
      trigger: "webui_publish",
      status: "blocked",
      reindex: undefined,
      validation: {
        ok: false,
        results: [
          {
            connectionId: "customer-db",
            sourceName: "superstore_orders",
            ok: false,
            exitCode: 1,
            stderr: "ktx sl validate failed",
            issues: [
              {
                message: "measure expr is invalid",
                filePath: "semantic-layer/customer-db/superstore_orders.yaml",
                line: 42,
                column: 7
              }
            ]
          }
        ]
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(JSON.stringify({ ok: true, data: { records: [blocked], total: 1 } }));
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    const toggle = await screen.findByRole("button", { name: "查看错误" });
    fireEvent.click(toggle);
    const panel = await screen.findByTestId("publish-history-expanded-panel");
    expect(panel).toHaveTextContent("发布被阻断");
    expect(panel).toHaveTextContent("measure expr is invalid");
    expect(panel).toHaveTextContent("superstore_orders.yaml");
    expect(screen.getByRole("button", { name: "收起错误" })).toBeInTheDocument();
  });

  it("shows contractGate.blocking when a blocked release has no validation issues", async () => {
    vi.unstubAllGlobals();
    const blocked = makePublishRecord({
      id: "rel_20261013_contract_blocked",
      createdAt: "2026-10-13T02:00:00.000Z",
      trigger: "webui_publish",
      status: "blocked",
      reindex: undefined,
      validation: {
        ok: false,
        results: [
          {
            connectionId: "customer-db",
            sourceName: "orders",
            ok: true,
            exitCode: 0,
            issues: []
          }
        ]
      },
      contractGate: {
        blocking: [
          {
            checkId: "columns.0.type",
            filePath: "semantic-layer/customer-db/orders.yaml",
            message: "columns.0.type 的值 float 不符合 TS/Python SourceColumn 契约"
          }
        ]
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(JSON.stringify({ ok: true, data: { records: [blocked], total: 1 } }));
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "查看错误" }));
    const panel = await screen.findByTestId("publish-history-expanded-panel");
    expect(panel).toHaveTextContent("columns.0.type");
    expect(panel).toHaveTextContent("float");
    expect(panel).toHaveTextContent("semantic-layer/customer-db/orders.yaml");
    expect(panel).not.toHaveTextContent("未提供具体错误信息");
  });

  it("exposes a 查看错误 action for promote_failed records and links back to the gate", async () => {
    vi.unstubAllGlobals();
    const promoteFailed = makePublishRecord({
      id: "rel_20260731_141000_promote_failed",
      createdAt: "2026-07-31T06:10:00.000Z",
      trigger: "webui_publish",
      status: "promote_failed",
      reindex: undefined,
      validation: {
        ok: false,
        results: [
          {
            connectionId: "customer-db",
            sourceName: "orders",
            ok: false,
            exitCode: 2,
            issues: [{ message: "rename collision" }]
          }
        ]
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(
            JSON.stringify({ ok: true, data: { records: [promoteFailed], total: 1 } })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    const toggle = await screen.findByRole("button", { name: "查看错误" });
    fireEvent.click(toggle);
    const panel = await screen.findByTestId("publish-history-expanded-panel");
    expect(panel).toHaveTextContent("Promote 失败");
    expect(panel).toHaveTextContent("rename collision");
  });

  it("exposes a 查看错误 action when validation.ok is false even if status is not blocked", async () => {
    vi.unstubAllGlobals();
    const partialFailure = makePublishRecord({
      id: "rel_20260731_142000_partial",
      createdAt: "2026-07-31T06:20:00.000Z",
      trigger: "webui_publish",
      status: "reindexing",
      reindex: { ok: true, exitCode: 0, stdout: "ok", stderr: "" },
      validation: {
        ok: false,
        results: [
          {
            connectionId: "customer-db",
            sourceName: "orders",
            ok: false,
            exitCode: 1,
            issues: [{ message: "secondary validation gap" }]
          }
        ]
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(
            JSON.stringify({ ok: true, data: { records: [partialFailure], total: 1 } })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    const toggle = await screen.findByRole("button", { name: "查看错误" });
    fireEvent.click(toggle);
    const panel = await screen.findByTestId("publish-history-expanded-panel");
    expect(panel).toHaveTextContent("校验失败");
    expect(panel).toHaveTextContent("secondary validation gap");
  });

  it("renders the in-progress label for reindexing status rows", async () => {
    vi.unstubAllGlobals();
    const inflight = makePublishRecord({
      id: "rel_20260731_150000_inflight",
      status: "reindexing",
      trigger: "webui_publish",
      reindex: undefined
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (isReleasesListUrl(url)) {
          return new Response(JSON.stringify({ ok: true, data: { records: [inflight], total: 1 } }));
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );
    renderHistory();
    const reindexBadge = await screen.findByTestId("publish-history-reindex-status");
    expect(reindexBadge).toHaveTextContent("进行中");
  });

  it("shows the loading and error states gracefully", async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "BOOM", message: "无法连接历史 sidecar" } }),
          { status: 500 }
        );
      })
    );
    renderHistory();
    await waitFor(() =>
      expect(screen.getByText(/发布历史加载失败：无法连接历史 sidecar.*请刷新页面重试/)).toBeInTheDocument()
    );
  });
});
