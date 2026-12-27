// @vitest-environment jsdom
import { loadAggregatedCss } from "./css";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TableWhitelist } from "../pages/connections/TableWhitelist";
import { ConfirmDialogHost } from "../components/ui";
import {
  applyVisibleRowsBatch,
  projectScannedTableEnabled,
  type EnabledMatchStats,
  type VisibleTableRowRef
} from "../lib/enabled-table-identity";
import type { CatalogReloadRun, ConnectionInfo, SourceSummary } from "../lib/types";
import { assertNoForbiddenTerms } from "./forbidden-terms";

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn()
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastMocks.success,
    error: toastMocks.error
  }
}));

const TEST_CONN: ConnectionInfo = {
  id: "mysql-aliyun",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  readOnlyExpected: true,
  schemas: ["dataforai"],
  enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
};

const TEST_CONN_REPLICA: ConnectionInfo = {
  id: "analytics-pg",
  driver: "postgres",
  engine: "postgres",
  wireProtocol: "postgres",
  readOnlyExpected: true,
  schemas: ["analytics"],
  enabledTables: ["analytics.revenue_daily"]
};

const TEST_TABLES = [
  "dataforai.superstore_orders",
  "dataforai.superstore_people",
  "dataforai.superstore_returns"
];

function makeSource(table: string, overrides: Partial<SourceSummary> = {}): SourceSummary {
  return {
    conn: "mysql-aliyun",
    schema: "dataforai",
    table,
    qualifiedName: `dataforai.${table}`,
    filePath: "",
    columnCount: 1,
    columnNames: [],
    hasTableDesc: false,
    hasGrain: false,
    measureCount: 0,
    joinCount: 0,
    wikiRefCount: 0,
    completion: "not_started",
    mtime: "",
    enabled: true,
    authorizedAgentCount: 0,
    semanticUpdatedAt: "2026-06-15T08:00:00.000Z",
    semanticUpdatedAtSource: "manifest",
    ...overrides
  };
}

const TEST_SOURCES: SourceSummary[] = [
  makeSource("superstore_orders", { columnCount: 8, completion: "done", hasTableDesc: true }),
  makeSource("superstore_people", { columnCount: 2, completion: "partial", hasTableDesc: false }),
  makeSource("superstore_returns", { columnCount: 3, completion: "not_started", hasTableDesc: false })
];

type Handler = (body: unknown, init?: RequestInit) => Response;
type HandlerMap = Record<string, Handler>;

function defaultHandlers(opts: {
  connections?: ConnectionInfo[];
  connection?: ConnectionInfo;
  tables?: string[];
  tablesByConnection?: Record<string, string[]>;
  physicalNamesByConnection?: Record<string, Record<string, string>>;
  sources?: SourceSummary[];
  catalogReload?: Partial<CatalogReloadRun>;
} = {}): HandlerMap {
  const connections = opts.connections ?? [opts.connection ?? TEST_CONN];
  const sources = opts.sources ?? TEST_SOURCES;
  const persistedByConnection = new Map(connections.map((conn) => [conn.id, [...conn.enabledTables]]));
    const handlers: HandlerMap = {
      "GET /api/connections": () =>
        new Response(JSON.stringify({ ok: true, data: { connections } })),
      "GET /api/project": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: { root: "/tmp/project-lucy", ktxAvailable: true, connections }
          })
        ),
      "GET /api/sources": () =>
        new Response(JSON.stringify({ ok: true, data: { tables: sources } }))
  };

  for (const conn of connections) {
    const tables = opts.tablesByConnection?.[conn.id] ?? opts.tables ?? TEST_TABLES;
    handlers[`GET /api/connections/${conn.id}/tables`] = () =>
      new Response(JSON.stringify({
        ok: true,
        data: { tables, physicalNames: opts.physicalNamesByConnection?.[conn.id] ?? {} }
      }));
    handlers[`PUT /api/connections/${conn.id}/enabled-tables`] = (body) => {
      const b = body as { dryRun?: boolean; enabledTables?: string[] };
      const newEnabled = b.enabledTables ?? [];
      const persisted = persistedByConnection.get(conn.id) ?? [];
      const scanned = new Set(opts.tablesByConnection?.[conn.id] ?? opts.tables ?? TEST_TABLES);
      const warnings = newEnabled
        .filter((t) => !scanned.has(t) && persisted.includes(t))
        .map((table) => ({
          code: "ENABLED_TABLE_NOT_SCANNED" as const,
          table,
          message: `Table '${table}' is enabled but not present in scanned semantic-layer schema`
        }));
      if (b.dryRun === true) {
        const added = newEnabled.filter((t) => !persisted.includes(t));
        const diffLines = ["--- ktx.yaml", "+++ ktx.yaml", "@@"].concat(
          added.map((t) => `+      - ${t}`)
        );
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: diffLines.join("\n") + "\n",
              proposedYaml:
                "connections:\n  " +
                conn.id +
                ":\n    enabled_tables:\n      - " +
                newEnabled.join("\n      - ") +
                "\n",
              oldEnabledTables: persisted,
              newEnabledTables: newEnabled,
              warnings
            }
          })
        );
      }
      persistedByConnection.set(conn.id, newEnabled);
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            written: true,
            runtimeAck: true,
            policyRuntimeAck: true,
            policyRuntimeIssues: [],
            oldEnabledTables: persisted,
            newEnabledTables: newEnabled,
            warnings
          }
        })
      );
    };
    // M14: catalog reload endpoint replaces the deprecated ingest endpoint.
    handlers[`POST /api/catalog/reload`] = (body) => {
      const b = body as { connectionId?: string; schema?: string };
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: b.connectionId,
            requestedSchema: b.schema,
            connectionIds: b.connectionId ? [b.connectionId] : [conn.id],
            connections: 1,
            configuredSchemas: 1,
            manifestSchemas: 1,
            tables: opts.catalogReload?.tables ?? 3,
            enabledTables: opts.catalogReload?.enabledTables ?? 3,
            warnings: opts.catalogReload?.warnings ?? [],
            source: "static-yaml"
          }
        })
      );
    };
  }

  return handlers;
}

function stubWhitelistFetch(handlers: HandlerMap = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const key = `${method} ${url.replace(/^http:\/\/[^/]+/, "")}`;
    const handler = handlers[key] ?? handlers[`${method} ${url}`];
    if (!handler) {
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: key } }),
        { status: 404 }
      );
    }
    return handler(body, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, handlers };
}

function renderWhitelist(initialEntries: string[] = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <TableWhitelist />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client };
}

beforeEach(() => {
  vi.resetAllMocks();
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TableWhitelist", () => {
  async function clickBatchAction(name: "全选" | "反选") {
    fireEvent.click(await screen.findByRole("button", { name }));
  }

  it("renders toolbar, grouped table, and status badges from existing API data", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    expect(await screen.findByRole("heading", { name: "启用表范围" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "表白名单" })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("搜索表名/描述…")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "连接筛选" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Schema 筛选" })).toBeInTheDocument();
    expect(screen.getAllByText("已选 2/3 张表")[0]).toBeInTheDocument();
    expect(screen.getByText("连接：mysql-aliyun · Schema：dataforai")).toBeInTheDocument();
    expect(screen.getByText("superstore_orders")).toBeInTheDocument();
    expect(screen.getByText("8 个")).toBeInTheDocument();
    const whitelistTable = screen.getByTestId("pl-whitelist-table");
    expect(within(whitelistTable).getByText("已启用，语义完成")).toBeInTheDocument();
    expect(within(whitelistTable).getByText("已启用，待补语义")).toBeInTheDocument();
    expect(within(whitelistTable).getByText("未启用")).toBeInTheDocument();
    // Forbidden legacy labels from M45 terminology refresh must not appear.
    expect(screen.queryByText("已纳入")).not.toBeInTheDocument();
    expect(screen.queryByText("待同步")).not.toBeInTheDocument();
  });

  it("links semantic-ready whitelisted rows to the source detail page", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_orders");
    expect(within(row).getByRole("link", { name: /查看语义/ })).toHaveAttribute(
      "href",
      "/catalog/mysql-aliyun/dataforai/superstore_orders"
    );
  });

  it("links whitelisted rows without source completion so semantic work remains reachable", async () => {
    stubWhitelistFetch(defaultHandlers({ sources: [TEST_SOURCES[0]] }));
    renderWhitelist();

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_people");
    expect(within(row).getByText("已启用，待补语义")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: /编辑语义/ })).toHaveAttribute(
      "href",
      "/catalog/mysql-aliyun/dataforai/superstore_people"
    );
  });

  it("renders one shared table head plus a lightweight group header row per (connection, schema)", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const table = await screen.findByTestId("pl-whitelist-table");
    expect(table.className).toContain("pl-data-grid");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "选择",
      "表名 (Table)",
      "字段数",
      "状态",
      "操作"
    ]);
    const headers = within(table).getAllByRole("row", { name: /表名/ });
    expect(headers).toHaveLength(1);

    const groupRow = await screen.findByTestId("whitelist-group-mysql-aliyun-dataforai");
    expect(within(groupRow).getByText(/连接：mysql-aliyun/)).toBeInTheDocument();
    expect(within(groupRow).getByText(/共 3 张表/)).toBeInTheDocument();
  });

  it("replaces the 加入白名单 status-toggle button with a 查看字段 link for disabled rows", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    // superstore_returns is not in the persisted enabledTables — it is
    // currently 未启用. The action cell must be a navigation link, not a
    // status toggle button.
    const disabledRow = await screen.findByTestId(
      "whitelist-row-dataforai.superstore_returns"
    );
    expect(
      within(disabledRow).queryByRole("button", { name: "加入白名单" })
    ).not.toBeInTheDocument();
    const link = within(disabledRow).getByRole("link", { name: /查看字段/ });
    expect(link).toHaveAttribute(
      "href",
      "/catalog/mysql-aliyun/dataforai/superstore_returns"
    );
  });

  it("keeps table-scope controls in the toolbar without a page-level reload action", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    expect(screen.queryByTestId("page-header-actions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("whitelist-reload-catalog")).not.toBeInTheDocument();

    // Filter toolbar keeps filters + selection summary + direct batch actions.
    const toolbar = await screen.findByRole("toolbar", { name: "启用表范围工具栏" });
    expect(within(toolbar).getByRole("combobox", { name: "连接筛选" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "全选" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "反选" })).toBeInTheDocument();
    expect(within(toolbar).queryByText("批量操作")).not.toBeInTheDocument();
    expect(within(toolbar).getByTestId("pl-whitelist-selection-summary")).toHaveTextContent(
      "已选 2/3 张表"
    );
  });

  it("groups visible rows by connection and schema instead of reusing the first schema", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["analytics", "dataforai"],
          enabledTables: ["dataforai.superstore_orders", "analytics.revenue_daily"]
        },
        tables: ["dataforai.superstore_orders", "analytics.revenue_daily"],
        sources: [
          makeSource("superstore_orders", { columnCount: 8, completion: "done" }),
          makeSource("revenue_daily", {
            schema: "analytics",
            columnCount: 4,
            completion: "done"
          })
        ]
      })
    );
    renderWhitelist();

    await screen.findByRole("combobox", { name: "Schema 筛选" });
    await waitFor(() => {
      expect(screen.getByText("连接：mysql-aliyun · Schema：analytics")).toBeInTheDocument();
      expect(screen.getByText("连接：mysql-aliyun · Schema：dataforai")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole("combobox", { name: "Schema 筛选" }), {
      target: { value: "analytics" }
    });

    await waitFor(() => {
      expect(screen.getByText("连接：mysql-aliyun · Schema：analytics")).toBeInTheDocument();
    });
    expect(screen.queryByText("连接：mysql-aliyun · Schema：dataforai")).not.toBeInTheDocument();
    expect(screen.getByText("revenue_daily")).toBeInTheDocument();
    expect(screen.queryByText("superstore_orders")).not.toBeInTheDocument();
  });

  it("renders 状态筛选 with registered terminology options", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const statusSelect = await screen.findByRole("combobox", { name: "状态筛选" });
    expect(within(statusSelect).getByRole("option", { name: "全部" })).toBeInTheDocument();
    expect(within(statusSelect).getByRole("option", { name: "未启用" })).toBeInTheDocument();
    expect(
      within(statusSelect).getByRole("option", { name: "已启用，待补语义" })
    ).toBeInTheDocument();
    expect(
      within(statusSelect).getByRole("option", { name: "已启用，语义完成" })
    ).toBeInTheDocument();
    assertNoForbiddenTerms(document.body);
  });

  it("状态筛选=未启用 only lists currently unchecked tables and updates the selection summary", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    fireEvent.change(await screen.findByRole("combobox", { name: "状态筛选" }), {
      target: { value: "disabled" }
    });

    await waitFor(() => {
      expect(screen.getByText("superstore_returns")).toBeInTheDocument();
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });
    expect(screen.queryByText("superstore_orders")).not.toBeInTheDocument();
    expect(screen.queryByText("superstore_people")).not.toBeInTheDocument();
  });

  it("状态筛选=已启用，待补语义 only lists enabled tables without completed semantics", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    fireEvent.change(await screen.findByRole("combobox", { name: "状态筛选" }), {
      target: { value: "enabled_semantic_pending" }
    });

    await waitFor(() => {
      expect(screen.getByText("superstore_people")).toBeInTheDocument();
      expect(screen.getAllByText("已选 1/1 张表")[0]).toBeInTheDocument();
    });
    expect(screen.queryByText("superstore_orders")).not.toBeInTheDocument();
    expect(screen.queryByText("superstore_returns")).not.toBeInTheDocument();
  });

  it("状态筛选=已启用，语义完成 only lists enabled tables with completed semantics", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    fireEvent.change(await screen.findByRole("combobox", { name: "状态筛选" }), {
      target: { value: "enabled_complete" }
    });

    await waitFor(() => {
      expect(screen.getByText("superstore_orders")).toBeInTheDocument();
      expect(screen.getAllByText("已选 1/1 张表")[0]).toBeInTheDocument();
    });
    expect(screen.queryByText("superstore_people")).not.toBeInTheDocument();
    expect(screen.queryByText("superstore_returns")).not.toBeInTheDocument();
  });

  it("状态筛选 composes with the search box", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    fireEvent.change(await screen.findByRole("combobox", { name: "状态筛选" }), {
      target: { value: "disabled" }
    });
    fireEvent.change(screen.getByPlaceholderText("搜索表名/描述…"), {
      target: { value: "orders" }
    });

    await waitFor(() => {
      expect(screen.getAllByText("已选 0/0 张表")[0]).toBeInTheDocument();
    });
    expect(screen.queryByText("superstore_returns")).not.toBeInTheDocument();
  });

  it("keeps configured schemas in the filter even when the local manifest is missing", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist();

    const schemaSelect = await screen.findByRole("combobox", { name: "Schema 筛选" });
    expect(within(schemaSelect).getByRole("option", { name: "openclaw_db" })).toBeInTheDocument();
    const summary = screen.getByTestId("whitelist-missing-manifest-summary");
    expect(summary).toHaveTextContent(
      "openclaw_db 缺少 Manifest，暂不可配置表范围。"
    );
    expect(summary.compareDocumentPosition(screen.getByTestId("pl-whitelist-table"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(
      screen.queryByTestId("configured-schema-empty-mysql-aliyun-openclaw_db")
    ).not.toBeInTheDocument();

    fireEvent.change(schemaSelect, { target: { value: "openclaw_db" } });

    await waitFor(() => {
      expect(screen.getAllByText("已选 0/0 张表")[0]).toBeInTheDocument();
    });
    expect(screen.getByText("连接：mysql-aliyun · Schema：openclaw_db")).toBeInTheDocument();
    expect(screen.getByTestId("configured-schema-empty-mysql-aliyun-openclaw_db")).toHaveTextContent(
      "openclaw_db 已在连接配置中启用，但本地 schema 文件不存在。"
    );
    expect(screen.queryByText("连接：mysql-aliyun · Schema：dataforai")).not.toBeInTheDocument();
    expect(screen.queryByText("superstore_orders")).not.toBeInTheDocument();
  });

  it("filters the table-scope page by database connection before applying Schema filters", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connections: [TEST_CONN, TEST_CONN_REPLICA],
        tablesByConnection: {
          "mysql-aliyun": TEST_TABLES,
          "analytics-pg": ["analytics.revenue_daily", "analytics.revenue_monthly"]
        },
        sources: [
          ...TEST_SOURCES,
          makeSource("revenue_daily", {
            conn: "analytics-pg",
            schema: "analytics",
            columnCount: 4,
            completion: "done"
          }),
          makeSource("revenue_monthly", {
            conn: "analytics-pg",
            schema: "analytics",
            columnCount: 5,
            completion: "not_started"
          })
        ]
      })
    );
    renderWhitelist();

    const connectionSelect = await screen.findByRole("combobox", { name: "连接筛选" });
    expect(within(connectionSelect).getByRole("option", { name: "mysql-aliyun" })).toBeInTheDocument();
    expect(within(connectionSelect).getByRole("option", { name: "analytics-pg" })).toBeInTheDocument();

    fireEvent.change(connectionSelect, { target: { value: "analytics-pg" } });

    await waitFor(() => {
      expect(screen.getByText("连接：analytics-pg · Schema：analytics")).toBeInTheDocument();
    });
    expect(screen.queryByText("连接：mysql-aliyun · Schema：dataforai")).not.toBeInTheDocument();
    const schemaSelect = screen.getByRole("combobox", { name: "Schema 筛选" });
    expect(schemaSelect).toHaveValue("all");
    expect(within(schemaSelect).getByRole("option", { name: "analytics" })).toBeInTheDocument();
    expect(within(schemaSelect).queryByRole("option", { name: "dataforai" })).not.toBeInTheDocument();
    expect(screen.getByText("revenue_daily")).toBeInTheDocument();
    expect(screen.queryByText("superstore_orders")).not.toBeInTheDocument();
  });

  it("filters tables by name search and updates the visible selection summary", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });

    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });
    expect(screen.queryByText("superstore_orders")).not.toBeInTheDocument();
    expect(screen.queryByText("superstore_people")).not.toBeInTheDocument();
    expect(screen.getByText("superstore_returns")).toBeInTheDocument();
  });

  it("select-all visible adds rows to draft, surfaces floating bar; invert visible toggles back", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });

    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });

    await clickBatchAction("全选");

    expect(await screen.findAllByText("已选 1/1 张表")).toHaveLength(1);
    expect(screen.getByText(/已修改 1 张表/)).toBeInTheDocument();
    expect(screen.getByText(/新增 1 张表/)).toBeInTheDocument();

    await clickBatchAction("反选");

    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });
    expect(screen.queryByText(/变更未保存/)).not.toBeInTheDocument();
  });

  it("opens YAML preview drawer with the dry-run diff and added-table chips", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });

    await clickBatchAction("全选");
    fireEvent.click(screen.getByRole("button", { name: "预览 YAML" }));

    const drawer = await screen.findByRole("dialog", { name: "YAML 预览" });
    expect(within(drawer).getByText("启用表范围：2 -> 3")).toBeInTheDocument();
    expect(
      within(drawer).getAllByText(/dataforai\.superstore_returns/).length
    ).toBeGreaterThan(0);
    expect(drawer.querySelector(".pl-diff-viewer")).toBeTruthy();
  });

  it("opens YAML preview drawer with removed-table chips", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_people");
    fireEvent.click(within(row).getByRole("checkbox", { name: "选择 superstore_people" }));
    fireEvent.click(screen.getByRole("button", { name: "预览 YAML" }));

    const drawer = await screen.findByRole("dialog", { name: "YAML 预览" });
    expect(within(drawer).getByText("启用表范围：2 -> 1")).toBeInTheDocument();
    expect(within(drawer).getByText("移除：dataforai.superstore_people")).toBeInTheDocument();
  });

  it("closes the Radix YAML preview drawer through the close button and Escape", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument());
    await clickBatchAction("全选");

    fireEvent.click(screen.getByRole("button", { name: "预览 YAML" }));
    const drawer = await screen.findByTestId("yaml-preview-drawer");
    expect(screen.getByRole("dialog", { name: "YAML 预览" })).toBe(drawer);
    expect(screen.getByTestId("preview-diff-mysql-aliyun")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("yaml-preview-drawer-close"));
    await waitFor(() => expect(screen.queryByTestId("yaml-preview-drawer")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "预览 YAML" }));
    await screen.findByTestId("yaml-preview-drawer");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("yaml-preview-drawer")).not.toBeInTheDocument());
  });

  it("returns focus to the preview trigger after an async dry-run opens the drawer and Esc closes it", async () => {
    const handlers = defaultHandlers();
    const baseHandler = handlers["PUT /api/connections/mysql-aliyun/enabled-tables"];
    let releaseDryRun: (() => void) | null = null;
    handlers["PUT /api/connections/mysql-aliyun/enabled-tables"] = ((body: unknown, init?: RequestInit) => {
      const dryRun = (body as { dryRun?: boolean }).dryRun === true;
      if (!dryRun) return baseHandler(body, init);
      return new Promise<Response>((resolve) => {
        releaseDryRun = () => resolve(baseHandler(body, init));
      });
    }) as unknown as Handler;
    stubWhitelistFetch(handlers);
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });

    await clickBatchAction("全选");
    const trigger = screen.getByRole("button", { name: "预览 YAML" });
    trigger.focus();
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger).toBeDisabled());
    // Real browsers drop focus to <body> when the focused button becomes disabled.
    // jsdom ignores blur() on a disabled element, so move focus to <body> explicitly.
    document.body.setAttribute("tabindex", "-1");
    document.body.focus();
    document.body.removeAttribute("tabindex");
    expect(document.activeElement).toBe(document.body);

    await waitFor(() => expect(releaseDryRun).not.toBeNull());
    releaseDryRun!();

    const drawer = await screen.findByRole("dialog", { name: "YAML 预览" });
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement ?? drawer, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "YAML 预览" })).not.toBeInTheDocument()
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("previews every changed connection before saving writes them", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connections: [TEST_CONN, TEST_CONN_REPLICA],
        tablesByConnection: {
          "mysql-aliyun": TEST_TABLES,
          "analytics-pg": ["analytics.revenue_daily", "analytics.revenue_monthly"]
        },
        sources: [
          ...TEST_SOURCES,
          makeSource("revenue_daily", {
            conn: "analytics-pg",
            schema: "analytics",
            columnCount: 4,
            completion: "done"
          }),
          makeSource("revenue_monthly", {
            conn: "analytics-pg",
            schema: "analytics",
            columnCount: 5,
            completion: "not_started"
          })
        ]
      })
    );
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument());
    await clickBatchAction("全选");

    fireEvent.change(search, { target: { value: "monthly" } });
    await waitFor(() => expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument());
    await clickBatchAction("全选");

    fireEvent.click(screen.getByRole("button", { name: "预览 YAML" }));

    const drawer = await screen.findByRole("dialog", { name: "YAML 预览" });
    expect(within(drawer).getByText("写入 ktx.yaml 前的最终检查，共 2 个连接。")).toBeInTheDocument();
    expect(within(drawer).getByText("Connection: mysql-aliyun")).toBeInTheDocument();
    expect(within(drawer).getByText("Connection: analytics-pg")).toBeInTheDocument();
    expect(within(drawer).getAllByText(/dataforai\.superstore_returns/).length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText(/analytics\.revenue_monthly/).length).toBeGreaterThan(0);
  });

  it("persists enabled tables but does not auto-trigger ingest or catalog reload on save", async () => {
    const { fetchMock } = stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });

    await clickBatchAction("全选");
    // M45: saving the whitelist must only write enabled_tables; the page
    // will follow up by auto-reloading the local catalog. Ingest must
    // never be triggered.
    fireEvent.click(screen.getByRole("button", { name: "保存变更" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/connections/mysql-aliyun/enabled-tables"),
        expect.objectContaining({ method: "PUT" })
      );
    });
    const ingestCalls = fetchMock.mock.calls.filter((call) => {
      const url = String(call[0]);
      return url.includes("/api/connections/mysql-aliyun/ingest");
    });
    expect(ingestCalls).toHaveLength(0);
    // Auto-reload is allowed and expected (one POST per changed connection).
    await waitFor(() => {
      const reloadCalls = fetchMock.mock.calls.filter((call) =>
        String(call[0]).includes("/api/catalog/reload")
      );
      expect(reloadCalls.length).toBeGreaterThan(0);
    });
    expect(await screen.findByText(/启用表范围已保存/)).toBeInTheDocument();
    expect(screen.queryByText(/请刷新本地目录/)).not.toBeInTheDocument();
    expect(screen.queryByText(/保存不会自动刷新本地目录/)).not.toBeInTheDocument();
  });

  it("summarizes missing Manifest schemas by default and shows details only for a focused Schema", async () => {
    const { fetchMock } = stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist();

    const summary = await screen.findByTestId("whitelist-missing-manifest-summary");
    expect(summary).toHaveTextContent("openclaw_db 缺少 Manifest，暂不可配置表范围。");
    expect(summary.compareDocumentPosition(screen.getByTestId("pl-whitelist-table"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(within(screen.getByRole("toolbar", { name: "启用表范围工具栏" })).queryByTestId(
      "whitelist-missing-manifest-summary"
    )).not.toBeInTheDocument();
    const summaryLink = within(summary).getByRole("link", { name: /去连接概览上传 Manifest/ });
    expect(summaryLink).toHaveAttribute("href", "/connections");
    expect(summaryLink).toHaveClass("pl-card-cta");
    expect(summaryLink.textContent ?? "").toMatch(/↗/);
    expect(
      screen.queryByTestId("configured-schema-empty-mysql-aliyun-openclaw_db")
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Schema 筛选" }), {
      target: { value: "openclaw_db" }
    });

    const empty = await screen.findByTestId("configured-schema-empty-mysql-aliyun-openclaw_db");
    expect(within(empty).getByText(/缺少 Manifest：openclaw_db/)).toBeInTheDocument();
    expect(within(empty).getByText("openclaw_db 已在连接配置中启用，但本地 schema 文件不存在。")).toBeInTheDocument();
    expect(within(empty).getByText("semantic-layer/mysql-aliyun/_schema/openclaw_db.yaml")).toBeInTheDocument();
    expect(within(empty).getByRole("button", { name: "展开详情" })).toHaveAttribute("aria-expanded", "false");
    expect(within(empty).getByRole("button", { name: "复制路径" })).toBeInTheDocument();
    expect(within(empty).queryByRole("button", { name: "上传 Manifest" })).not.toBeInTheDocument();
    const emptyRepairLink = within(empty).getByRole("link", { name: /去连接概览上传 Manifest/ });
    expect(emptyRepairLink).toHaveAttribute("href", "/connections");
    expect(emptyRepairLink).toHaveClass("pl-card-cta");
    expect(emptyRepairLink.textContent ?? "").toMatch(/↗/);
    expect(within(empty).queryByText("上传该 Schema 的 YAML")).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog-asset-upload-drawer")).not.toBeInTheDocument();
    expect(
      within(empty).queryByTestId("whitelist-empty-reload-catalog-mysql-aliyun-openclaw_db")
    ).not.toBeInTheDocument();
    expect(within(empty).queryByTestId("whitelist-reload-catalog")).not.toBeInTheDocument();

    const reloadCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).includes("/api/catalog/reload")
    );
    expect(reloadCalls).toHaveLength(0);
  });

  it("keeps a count when more than one Schema is missing a Manifest", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db", "sandbox"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist();

    const summary = await screen.findByTestId("whitelist-missing-manifest-summary");
    expect(summary).toHaveTextContent("2 个 Schema 缺少 Manifest，暂不可配置表范围。");
    expect(summary).not.toHaveTextContent("openclaw_db 缺少 Manifest");
    expect(summary.compareDocumentPosition(screen.getByTestId("pl-whitelist-table"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it("preselects the Schema filter from the ?schema= query param without overwriting a later manual change", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist(["/connections/enabled-tables?schema=openclaw_db"]);

    const schemaSelect = await screen.findByRole("combobox", { name: "Schema 筛选" });
    expect(schemaSelect).toHaveValue("openclaw_db");
    expect(
      screen.getByTestId("configured-schema-empty-mysql-aliyun-openclaw_db")
    ).toBeInTheDocument();

    // User manually picks another option — the new value should stick.
    fireEvent.change(schemaSelect, { target: { value: "dataforai" } });
    // waitFor 兜底：整文件连跑时 React 提交可能被事件循环饥饿推迟，
    // 同步断言存在偶发读到旧值的情况（既有 flake，与本次改动无关）。
    await waitFor(() => expect(schemaSelect).toHaveValue("dataforai"), { timeout: 3000 });
  });

  it("falls back to 'all' when the ?schema= query param is unknown", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist(["/connections/enabled-tables?schema=ghost"]);
    const schemaSelect = await screen.findByRole("combobox", { name: "Schema 筛选" });
    expect(schemaSelect).toHaveValue("all");
  });

  it("routes missing Manifest repair from the configured empty state to the connection overview", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist(["/connections/enabled-tables?schema=openclaw_db"]);

    const empty = await screen.findByTestId(
      "configured-schema-empty-mysql-aliyun-openclaw_db"
    );
    const repairLink = within(empty).getByRole("link", {
      name: /去连接概览上传 Manifest/
    });
    expect(repairLink).toHaveAttribute("href", "/connections");
    expect(repairLink).toHaveClass("pl-card-cta");
    expect(repairLink.textContent ?? "").toMatch(/↗/);
    expect(within(empty).queryByRole("button", { name: "上传 Manifest" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog-asset-upload-drawer")).not.toBeInTheDocument();
    // The action should not be a duplicate global reload — the toolbar covers
    // that. Only the contextual repair link is rendered here.
    expect(
      within(empty).queryByTestId("whitelist-reload-catalog")
    ).not.toBeInTheDocument();
  });

  it("surfaces the save success copy and triggers auto-reload when the whitelist is saved", async () => {
    const { fetchMock } = stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => {
      expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument();
    });
    await clickBatchAction("全选");
    fireEvent.click(screen.getByRole("button", { name: "保存变更" }));

    // M45: success copy no longer carries "保存不会自动刷新本地目录".
    expect(
      await screen.findByText(/启用表范围已保存/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/保存不会自动刷新本地目录/)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/若你同时更新了 YAML 文件，请刷新本地目录/)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/请刷新本地目录/)).not.toBeInTheDocument();
    void fetchMock;
  });

  it("replaces the save banner with a reload summary that separates discovered and whitelisted table counts", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        catalogReload: {
          tables: 3,
          enabledTables: 2,
          warnings: [
            {
              code: "SCHEMA_MANIFEST_MISSING",
              connectionId: "mysql-aliyun",
              schema: "openclaw_db",
              filePath: "semantic-layer/mysql-aliyun/_schema/openclaw_db.yaml",
              message: "openclaw_db 已在连接配置中启用，但本地 schema 文件不存在。"
            }
          ]
        }
      })
    );
    renderWhitelist();

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_people");
    fireEvent.click(within(row).getByRole("checkbox", { name: "选择 superstore_people" }));
    fireEvent.click(screen.getByRole("button", { name: "保存变更" }));

    // M45: save must surface the auto-reload path and never the legacy
    // "保存不会自动刷新本地目录" copy.
    expect(await screen.findByText(/启用表范围已保存/)).toBeInTheDocument();
    expect(screen.queryByText(/保存不会自动刷新本地目录/)).not.toBeInTheDocument();

    // Auto-reload kicked off in onSuccess; the toast includes the standard
    // 启用表范围已保存 success message.
    await waitFor(() => {
      expect(
        toastMocks.success.mock.calls.some(([message]) =>
          String(message).includes("启用表范围已保存")
        )
      ).toBe(true);
    });

    // Save success banner now ends in 本地目录已刷新.
    expect(
      await screen.findByText(/本地目录已刷新/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/请刷新本地目录/)).not.toBeInTheDocument();
  });

  it("saves multi-connection whitelist changes without auto-triggering ingest", async () => {
    const { fetchMock } = stubWhitelistFetch(
      defaultHandlers({
        connections: [TEST_CONN, TEST_CONN_REPLICA],
        tablesByConnection: {
          "mysql-aliyun": TEST_TABLES,
          "analytics-pg": ["analytics.revenue_daily", "analytics.revenue_monthly"]
        },
        sources: [
          ...TEST_SOURCES,
          makeSource("revenue_daily", {
            conn: "analytics-pg",
            schema: "analytics",
            columnCount: 4,
            completion: "done"
          }),
          makeSource("revenue_monthly", {
            conn: "analytics-pg",
            schema: "analytics",
            columnCount: 5,
            completion: "not_started"
          })
        ]
      })
    );
    renderWhitelist();

    const search = await screen.findByPlaceholderText("搜索表名/描述…");
    fireEvent.change(search, { target: { value: "returns" } });
    await waitFor(() => expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument());
    await clickBatchAction("全选");

    fireEvent.change(search, { target: { value: "monthly" } });
    await waitFor(() => expect(screen.getAllByText("已选 0/1 张表")[0]).toBeInTheDocument());
    await clickBatchAction("全选");

    fireEvent.click(screen.getByRole("button", { name: "保存变更" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/connections/mysql-aliyun/enabled-tables"),
        expect.objectContaining({ method: "PUT" })
      );
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/connections/analytics-pg/enabled-tables"),
        expect.objectContaining({ method: "PUT" })
      );
    });
    const ingestCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).includes("/ingest")
    );
    expect(ingestCalls).toHaveLength(0);
  });

  it("M21: uses Schema 筛选 / 全部 Schema / 连接+Schema Chinese heading and Manifest terminology", async () => {
    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist();

    // Schema 筛选 control stays stable, with 全部 Schema as the placeholder.
    const schemaSelect = await screen.findByRole("combobox", { name: "Schema 筛选" });
    expect(within(schemaSelect).getByRole("option", { name: "全部 Schema" })).toBeInTheDocument();
    expect(screen.queryByText("全部架构")).not.toBeInTheDocument();
    expect(screen.queryByText("模式筛选")).not.toBeInTheDocument();

    // Group heading follows the canonical Chinese format with colon-typed dots.
    await waitFor(() => {
      expect(screen.getByText("连接：mysql-aliyun · Schema：dataforai")).toBeInTheDocument();
    });

    // Empty-schema copy uses Manifest terminology and stays compact until
    // the user focuses the affected Schema.
    expect(screen.getByTestId("whitelist-missing-manifest-summary")).toHaveTextContent(
      "openclaw_db 缺少 Manifest，暂不可配置表范围。"
    );
    fireEvent.change(schemaSelect, { target: { value: "openclaw_db" } });

    const empty = await screen.findByTestId(
      "configured-schema-empty-mysql-aliyun-openclaw_db"
    );
    expect(within(empty).getByText(/缺少 Manifest：openclaw_db/)).toBeInTheDocument();
    expect(within(empty).getByText("openclaw_db 已在连接配置中启用，但本地 schema 文件不存在。")).toBeInTheDocument();
    expect(within(empty).queryByText("表清单")).not.toBeInTheDocument();
    expect(within(empty).queryByText("上传该 Schema 的 YAML")).not.toBeInTheDocument();

    assertNoForbiddenTerms(document.body);
  });

  it("M46: toolbar keeps filters, selection summary, and direct batch actions without manual reload", async () => {
    const { fetchMock } = stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const toolbar = await screen.findByRole("toolbar", { name: "启用表范围工具栏" });
    expect(within(toolbar).getByTestId("pl-whitelist-filter-area")).toBeInTheDocument();
    expect(
      within(toolbar).getByTestId("pl-whitelist-selection-summary")
    ).toBeInTheDocument();
    expect(within(toolbar).getByRole("combobox", { name: "连接筛选" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("combobox", { name: "Schema 筛选" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "全选" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "反选" })).toBeInTheDocument();
    expect(within(toolbar).queryByText("批量操作")).not.toBeInTheDocument();
    expect(within(toolbar).queryByTestId("whitelist-reload-catalog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog-reload-inline")).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog-reload-error")).not.toBeInTheDocument();

    const reloadCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).includes("/api/catalog/reload")
    );
    expect(reloadCalls).toHaveLength(0);
  });

  it("M31: toolbar surfaces a copy-path error Toast when the Clipboard API is unavailable", async () => {
    // The jsdom environment does not implement navigator.clipboard by default,
    // so the copy action should fall back to a graceful error Toast.
    const writeText = vi.fn().mockRejectedValue(new Error("clipboard unavailable"));
    Object.defineProperty(global.navigator, "clipboard", {
      configurable: true,
      value: { writeText }
    });

    stubWhitelistFetch(
      defaultHandlers({
        connection: {
          ...TEST_CONN,
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
        },
        tables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
    );
    renderWhitelist();

    fireEvent.change(await screen.findByRole("combobox", { name: "Schema 筛选" }), {
      target: { value: "openclaw_db" }
    });

    const empty = await screen.findByTestId(
      "configured-schema-empty-mysql-aliyun-openclaw_db"
    );
    fireEvent.click(within(empty).getByRole("button", { name: "复制路径" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        "semantic-layer/mysql-aliyun/_schema/openclaw_db.yaml"
      );
      expect(
        toastMocks.error.mock.calls.some(([message]) =>
          String(message).includes("复制路径失败")
        )
      ).toBe(true);
    });
  });

  it("M31: 查看语义 uses lightweight link affordance and field count has no arrow glyph", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_orders");
    const link = within(row).getByRole("link", { name: /查看语义/ });

    expect(link).toHaveAttribute(
      "href",
      "/catalog/mysql-aliyun/dataforai/superstore_orders"
    );
    expect(link.className).toContain("pl-inline-link");
    expect(link.className).not.toContain("pl-btn--ghost");
    expect(link.className).not.toContain("pl-btn--primary");
    expect(link.className).not.toContain("pl-btn--secondary");
    expect(link.className).not.toContain("pl-btn");

    expect(within(row).getByText("8 个")).toBeInTheDocument();
    expect(within(row).queryByText(/↑/)).not.toBeInTheDocument();
    expect(within(row).queryByText(/↓/)).not.toBeInTheDocument();
    expect(within(row).queryByText(/→/)).not.toBeInTheDocument();
  });

  it("M31: 表头 (Table) and row table names carry browser translation defense per M31 spec", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const table = await screen.findByRole("table");
    const tableHead = within(table).getByRole("row", { name: /表名/ });
    const headerCell = within(tableHead).getByText("表名 (Table)");

    expect(headerCell.tagName).toBe("TH");
    expect(headerCell).toHaveAttribute("translate", "no");
    expect(headerCell.className).toContain("notranslate");

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_orders");
    const nameCell = within(row).getByText("superstore_orders");

    expect(nameCell.tagName).toBe("SPAN");
    expect(nameCell).toHaveAttribute("translate", "no");
    expect(nameCell.className).toContain("notranslate");
  });

  it("folds schema groups when the filtered list reaches hundreds of tables", async () => {
    const schemas = Array.from({ length: 30 }, (_, index) => `db_${String(index + 1).padStart(2, "0")}`);
    const tables = schemas.flatMap((schema) =>
      Array.from({ length: 30 }, (_, index) => `${schema}.t_${String(index + 1).padStart(2, "0")}`)
    );
    stubWhitelistFetch(
      defaultHandlers({
        connection: { ...TEST_CONN, schemas, enabledTables: [] },
        tables,
        sources: []
      })
    );
    renderWhitelist();

    expect(await screen.findByTestId("whitelist-large-list-notice")).toHaveTextContent(
      "共 900 张表，已按 Schema 折叠，一次展开一组。"
    );
    expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(30);
    expect(screen.getByTestId("whitelist-row-db_01.t_01")).toBeInTheDocument();
    expect(screen.queryByTestId("whitelist-row-db_02.t_01")).not.toBeInTheDocument();
    expect(screen.getByTestId("whitelist-group-mysql-aliyun-db_30")).toBeInTheDocument();
    expect(screen.getByTestId("pl-whitelist-selection-summary")).toHaveTextContent("已选 0/900 张表");

    fireEvent.click(screen.getByTestId("whitelist-group-toggle-mysql-aliyun-db_30"));

    expect(screen.queryByTestId("whitelist-row-db_01.t_01")).not.toBeInTheDocument();
    expect(screen.getByTestId("whitelist-row-db_30.t_30")).toBeInTheDocument();
    expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(30);

    await clickBatchAction("全选");
    expect(screen.getByTestId("pl-whitelist-selection-summary")).toHaveTextContent("已选 900/900 张表");
    expect(
      within(screen.getByTestId("whitelist-row-db_30.t_01")).getByRole("checkbox")
    ).toBeChecked();

    fireEvent.click(screen.getByTestId("whitelist-group-toggle-mysql-aliyun-db_02"));
    expect(
      within(screen.getByTestId("whitelist-row-db_02.t_01")).getByRole("checkbox")
    ).toBeChecked();
    expect(screen.queryAllByTestId(/^whitelist-row-/)).toHaveLength(30);

    fireEvent.change(screen.getByRole("combobox", { name: "Schema 筛选" }), {
      target: { value: "db_01" }
    });

    await waitFor(() => {
      expect(screen.queryByTestId("whitelist-large-list-notice")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("whitelist-group-toggle-mysql-aliyun-db_01")).not.toBeInTheDocument();
    expect(screen.getByTestId("whitelist-row-db_01.t_30")).toBeInTheDocument();
    expect(screen.queryByText(/Schema：db_02/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(30);
  });

  it("pages a single schema that itself exceeds the row budget", async () => {
    const tables = Array.from(
      { length: 80 },
      (_, index) => `dataforai.t_${String(index + 1).padStart(2, "0")}`
    );
    stubWhitelistFetch(
      defaultHandlers({
        connection: { ...TEST_CONN, enabledTables: [] },
        tables,
        sources: []
      })
    );
    renderWhitelist();

    expect(await screen.findByTestId("whitelist-pagination")).toHaveTextContent("显示 1–50 / 80");
    expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(50);
    expect(screen.getByTestId("whitelist-large-list-notice")).toHaveTextContent(
      "共 80 张表，已分页显示。"
    );
    expect(
      within(screen.getByTestId("whitelist-group-mysql-aliyun-dataforai")).getByText(/共 80 张表/)
    ).toBeInTheDocument();
    expect(screen.queryByTestId("whitelist-row-dataforai.t_51")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));

    expect(screen.getByTestId("whitelist-pagination")).toHaveTextContent("显示 51–80 / 80");
    expect(screen.getByTestId("whitelist-row-dataforai.t_51")).toBeInTheDocument();
    expect(screen.queryByTestId("whitelist-row-dataforai.t_01")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(30);

    await clickBatchAction("全选");
    expect(screen.getByTestId("pl-whitelist-selection-summary")).toHaveTextContent("已选 80/80 张表");
    expect(
      within(screen.getByTestId("whitelist-row-dataforai.t_80")).getByRole("checkbox")
    ).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    expect(
      within(screen.getByTestId("whitelist-row-dataforai.t_01")).getByRole("checkbox")
    ).toBeChecked();
  });

  describe("SQL Server logical and physical table names", () => {
    const SQL_SERVER_CONN: ConnectionInfo = {
      id: "sql_server",
      driver: "sqlserver",
      engine: "sqlserver",
      wireProtocol: "sqlserver",
      readOnlyExpected: true,
      schemas: ["BIDM"],
      enabledTables: ["bidm.dbo.hs_sy_company_metric"]
    };

    const SQL_SERVER_SOURCE = makeSource("hs_sy_company_metric", {
      conn: "sql_server",
      schema: "BIDM",
      qualifiedName: "bidm.dbo.hs_sy_company_metric",
      columnCount: 21,
      completion: "done"
    });

    it("matches a physical enabled table to one logical Manifest row", async () => {
      stubWhitelistFetch(
        defaultHandlers({
          connection: SQL_SERVER_CONN,
          tables: ["BIDM.hs_sy_company_metric"],
          physicalNamesByConnection: {
            sql_server: { "BIDM.hs_sy_company_metric": "bidm.dbo.hs_sy_company_metric" }
          },
          sources: [SQL_SERVER_SOURCE]
        })
      );
      renderWhitelist(["/?connection=sql_server&schema=BIDM"]);

      const row = await screen.findByTestId("whitelist-row-bidm.dbo.hs_sy_company_metric");
      expect(within(row).getByRole("checkbox")).toBeChecked();
      expect(await within(row).findByText("21 个")).toBeInTheDocument();
      expect(await within(row).findByText("已启用，语义完成")).toBeInTheDocument();
      expect(screen.queryByText("无效启用")).not.toBeInTheDocument();
      expect(screen.queryByTestId("whitelist-invalid-enabled-section")).not.toBeInTheDocument();
      expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(1);
    });

    it("keeps one row when logical and physical aliases are both enabled", async () => {
      stubWhitelistFetch(
        defaultHandlers({
          connection: {
            ...SQL_SERVER_CONN,
            enabledTables: ["BIDM.dm_cpu_asset_cost", "bidm.dbo.dm_cpu_asset_cost"]
          },
          tables: ["BIDM.dm_cpu_asset_cost"],
          physicalNamesByConnection: {
            sql_server: { "BIDM.dm_cpu_asset_cost": "bidm.dbo.dm_cpu_asset_cost" }
          },
          sources: [
            makeSource("dm_cpu_asset_cost", {
              conn: "sql_server",
              schema: "BIDM",
              qualifiedName: "bidm.dbo.dm_cpu_asset_cost",
              columnCount: 13,
              completion: "done"
            })
          ]
        })
      );
      renderWhitelist(["/?connection=sql_server&schema=BIDM"]);

      const row = await screen.findByTestId("whitelist-row-bidm.dbo.dm_cpu_asset_cost");
      expect(within(row).getByRole("checkbox")).toBeChecked();
      expect(screen.queryByText("无效启用")).not.toBeInTheDocument();
      expect(screen.getAllByTestId(/^whitelist-row-/)).toHaveLength(1);
    });

    it("saves the Manifest physical name when enabling a logical row", async () => {
      const { fetchMock } = stubWhitelistFetch(
        defaultHandlers({
          connection: { ...SQL_SERVER_CONN, enabledTables: [] },
          tables: ["BIDM.hs_sy_company_metric"],
          physicalNamesByConnection: {
            sql_server: { "BIDM.hs_sy_company_metric": "bidm.dbo.hs_sy_company_metric" }
          },
          sources: [SQL_SERVER_SOURCE]
        })
      );
      renderWhitelist(["/?connection=sql_server&schema=BIDM"]);

      const row = await screen.findByTestId("whitelist-row-bidm.dbo.hs_sy_company_metric");
      fireEvent.click(within(row).getByRole("checkbox"));
      fireEvent.click(await screen.findByTestId("whitelist-save-changes"));

      await waitFor(() => {
        const putCall = fetchMock.mock.calls.find(
          (call) =>
            String(call[0]).includes("/api/connections/sql_server/enabled-tables") &&
            (call[1] as RequestInit | undefined)?.method === "PUT"
        );
        expect(putCall).toBeTruthy();
        const body = JSON.parse(String((putCall?.[1] as RequestInit).body));
        expect(body.enabledTables).toEqual(["bidm.dbo.hs_sy_company_metric"]);
      });
    });

    it("leaves an unmapped enabled value in 无效启用", async () => {
      stubWhitelistFetch(
        defaultHandlers({
          connection: {
            ...SQL_SERVER_CONN,
            enabledTables: ["bidm.dbo.hs_sy_company_metric", "BIDM.not_in_manifest"]
          },
          tables: ["BIDM.hs_sy_company_metric"],
          physicalNamesByConnection: {
            sql_server: { "BIDM.hs_sy_company_metric": "bidm.dbo.hs_sy_company_metric" }
          },
          sources: [SQL_SERVER_SOURCE]
        })
      );
      renderWhitelist(["/?connection=sql_server&schema=BIDM"]);

      expect(await screen.findByTestId("whitelist-row-bidm.dbo.hs_sy_company_metric")).toBeInTheDocument();
      expect(await screen.findByTestId("whitelist-invalid-row-BIDM.not_in_manifest")).toBeInTheDocument();
      expect(screen.getAllByText("无效启用").length).toBeGreaterThan(0);
    });
  });

  describe("Spec 116: invalid enabled (orphan) drift", () => {
    const STARROCKS_CONN: ConnectionInfo = {
      id: "starrocks-r1",
      driver: "mysql",
      engine: "starrocks",
      wireProtocol: "mysql",
      readOnlyExpected: true,
      schemas: ["ai", "demo_finance", "meta"],
      enabledTables: [
        "demo_finance.ads_finance_revenue_day",
        "meta.field_abbr_dict",
        "meta.dict_enum"
      ]
    };

    const AI_TABLES = [
      "ai.ksc_balance_sheet_detail",
      "ai.ksc_cash_flow_statement_detail",
      "ai.ksc_income_statement_detail"
    ];

    it("surfaces invalid enabled rows and saves scanned tables while retaining orphans in payload", async () => {
      const { fetchMock } = stubWhitelistFetch(
        defaultHandlers({
          connection: STARROCKS_CONN,
          tables: AI_TABLES,
          sources: []
        })
      );
      renderWhitelist(["/?connection=starrocks-r1&schema=ai"]);

      await screen.findByTestId("whitelist-row-ai.ksc_balance_sheet_detail");
      expect(screen.getByTestId("whitelist-hidden-invalid-enabled-banner")).toBeInTheDocument();
      expect(screen.getByText(/本连接另有 3 张无效启用/)).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("whitelist-show-invalid-enabled"));
      // 放宽到 3s：该断言依赖点击后 Effect 链完成的二次渲染，在整文件连跑时
      // 事件循环竞争激烈，默认 1s 下存在偶发超时（HEAD 上亦可复现的既有 flake）。
      expect(
        await screen.findByTestId("whitelist-invalid-enabled-section", {}, { timeout: 3000 })
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("whitelist-invalid-row-demo_finance.ads_finance_revenue_day")
      ).toBeInTheDocument();
      expect(screen.getAllByText("无效启用").length).toBeGreaterThanOrEqual(1);

      fireEvent.click(
        within(screen.getByTestId("whitelist-row-ai.ksc_balance_sheet_detail")).getByRole(
          "checkbox"
        )
      );
      fireEvent.click(
        within(screen.getByTestId("whitelist-row-ai.ksc_cash_flow_statement_detail")).getByRole(
          "checkbox"
        )
      );
      fireEvent.click(
        within(screen.getByTestId("whitelist-row-ai.ksc_income_statement_detail")).getByRole(
          "checkbox"
        )
      );

      fireEvent.click(await screen.findByTestId("whitelist-save-changes"));

      await waitFor(() => {
        const putCall = fetchMock.mock.calls.find(
          (call) =>
            String(call[0]).includes("/api/connections/starrocks-r1/enabled-tables") &&
            (call[1] as RequestInit | undefined)?.method === "PUT"
        );
        expect(putCall).toBeTruthy();
        const body = JSON.parse(String((putCall?.[1] as RequestInit).body));
        expect(body.dryRun).toBe(false);
        expect(body.enabledTables).toEqual(
          expect.arrayContaining([
            "demo_finance.ads_finance_revenue_day",
            "meta.field_abbr_dict",
            "meta.dict_enum",
            ...AI_TABLES
          ])
        );
        expect(body.enabledTables).toHaveLength(6);
      });

      await waitFor(() => {
        expect(
          toastMocks.success.mock.calls.some(([message]) =>
            String(message).includes("无效启用")
          )
        ).toBe(true);
      });
    });

    it("one-click remove invalid enabled drops orphans from the save payload", async () => {
      const { fetchMock } = stubWhitelistFetch(
        defaultHandlers({
          connection: STARROCKS_CONN,
          tables: AI_TABLES,
          sources: []
        })
      );
      renderWhitelist(["/?connection=starrocks-r1"]);

      // 放宽到 3s：该断言依赖点击后 Effect 链完成的二次渲染，在整文件连跑时
      // 事件循环竞争激烈，默认 1s 下存在偶发超时（HEAD 上亦可复现的既有 flake）。
      expect(
        await screen.findByTestId("whitelist-invalid-enabled-section", {}, { timeout: 3000 })
      ).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("whitelist-remove-invalid-enabled"));

      await waitFor(() => {
        expect(screen.getByTestId("whitelist-floating-bar")).toBeInTheDocument();
      });

      const orphanRow = screen.getByTestId(
        "whitelist-invalid-row-demo_finance.ads_finance_revenue_day"
      );
      expect(within(orphanRow).getByText("待移出")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("whitelist-save-changes"));

      await waitFor(() => {
        const putCall = fetchMock.mock.calls.find(
          (call) =>
            String(call[0]).includes("/api/connections/starrocks-r1/enabled-tables") &&
            (call[1] as RequestInit | undefined)?.method === "PUT"
        );
        expect(putCall).toBeTruthy();
        const body = JSON.parse(String((putCall?.[1] as RequestInit).body));
        expect(body.enabledTables).toEqual([]);
      });
    });
  });
});

describe("TableWhitelist column density (P0/P1/P2)", () => {
  it("marks field-count cells as numeric and action cells as nowrap", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const table = await screen.findByTestId("pl-whitelist-table");
    expect(table.className).toContain("pl-whitelist-table");

    const numHead = within(table).getByRole("columnheader", { name: "字段数" });
    expect(numHead.className).toContain("pl-whitelist-table-num-head");

    const row = await screen.findByTestId("whitelist-row-dataforai.superstore_orders");
    const cells = within(row).getAllByRole("cell");
    expect(cells[2].className).toContain("pl-whitelist-table-num");
    expect(cells[2]).toHaveTextContent("8 个");
    expect(cells[3].querySelector(".pl-status-badge")).not.toBeNull();
    expect(cells[4].className).toContain("pl-whitelist-table-action");
  });

  it("pins a shared colgroup and truncates table names with a title fallback", async () => {
    stubWhitelistFetch(defaultHandlers());
    renderWhitelist();

    const table = await screen.findByTestId("pl-whitelist-table");
    const cols = table.querySelectorAll(":scope > colgroup > col");
    expect([...cols].map((col) => col.className)).toEqual([
      "pl-whitelist-col-select",
      "pl-whitelist-col-table",
      "pl-whitelist-col-columns",
      "pl-whitelist-col-status",
      "pl-whitelist-col-action"
    ]);

    const name = within(
      await screen.findByTestId("whitelist-row-dataforai.superstore_orders")
    ).getByText("superstore_orders");
    expect(name.className).toContain("pl-whitelist-table-name");
    expect(name).toHaveAttribute("title", "superstore_orders");
  });

  it("keeps whitelist fixed layout, numeric, status, and action CSS tokens aligned", () => {
    const css = loadAggregatedCss();

    const tableRule = css.match(/\.pl-whitelist-table\s*\{[^}]*\}/);
    expect(tableRule).not.toBeNull();
    expect(tableRule![0]).toMatch(/table-layout:\s*fixed/);

    const widthOf = (className: string): number => {
      const rule = css.match(new RegExp(`\\.${className}\\s*\\{[^}]*\\}`));
      expect(rule).not.toBeNull();
      const width = rule![0].match(/width:\s*(\d+)%/);
      expect(width).not.toBeNull();
      return Number(width![1]);
    };
    expect(
      widthOf("pl-whitelist-col-select") +
        widthOf("pl-whitelist-col-table") +
        widthOf("pl-whitelist-col-columns") +
        widthOf("pl-whitelist-col-status") +
        widthOf("pl-whitelist-col-action")
    ).toBe(100);

    const nameRule = css.match(/\.pl-whitelist-table-name\s*\{[^}]*\}/);
    expect(nameRule).not.toBeNull();
    expect(nameRule![0]).toMatch(/truncate/);

    const numRule = css.match(/\.pl-whitelist-table-num\s*\{[^}]*\}/);
    expect(numRule).not.toBeNull();
    expect(numRule![0]).toMatch(/tabular-nums/);
    expect(numRule![0]).toMatch(/whitespace-nowrap/);
    expect(numRule![0]).toMatch(/font-normal/);
    expect(numRule![0]).toMatch(/text-fg-body/);

    const badgeRule = css.match(/\.pl-whitelist-table\s+\.pl-status-badge\s*\{[^}]*\}/);
    expect(badgeRule).not.toBeNull();
    expect(badgeRule![0]).toMatch(/min-w-\[64px\]/);
    expect(badgeRule![0]).toMatch(/whitespace-nowrap/);

    const actionRule = css.match(/\.pl-whitelist-table-action\s*\{[^}]*\}/);
    expect(actionRule).not.toBeNull();
    expect(actionRule![0]).toMatch(/whitespace-nowrap/);
  });
});

/**
 * REQ-0173 SC-04：3,000 张全部启用下投影与批量选择／反选的逐表全量扫描为 0，
 * 1,500→3,000 固定比例夹具的匹配／规范化访问计数增长 ≤ 2.5 倍。
 */
describe("REQ-0173 SC-04: 启用表投影与批量更新的匹配／规范化访问保持线性", () => {
  const makeStats = (): EnabledMatchStats => ({ normalizations: 0, indexProbes: 0 });
  const totalAccesses = (stats: EnabledMatchStats) => stats.normalizations + stats.indexProbes;

  function buildAllEnabledFixture(size: number) {
    const logicalNames: string[] = [];
    for (let i = 0; i < size; i += 1) {
      logicalNames.push(`dataforai.t_${String(i).padStart(5, "0")}`);
    }
    return { logicalNames, persisted: [...logicalNames] };
  }

  const toRows = (names: string[]): VisibleTableRowRef[] =>
    names.map((name) => ({ logicalName: name, qualifiedName: name, invalidEnabled: false }));

  it("connectionRows 投影在 3,000 张全部启用下不做逐表全扫，1500→3000 访问增长 ≤2.5", () => {
    const small = buildAllEnabledFixture(1500);
    const large = buildAllEnabledFixture(3000);
    const smallStats = makeStats();
    const largeStats = makeStats();

    const smallResult = projectScannedTableEnabled({
      logicalNames: small.logicalNames,
      persisted: small.persisted,
      draft: small.persisted,
      caseInsensitive: false,
      stats: smallStats
    });
    const largeResult = projectScannedTableEnabled({
      logicalNames: large.logicalNames,
      persisted: large.persisted,
      draft: large.persisted,
      caseInsensitive: false,
      stats: largeStats
    });

    expect(smallResult.rows).toHaveLength(1500);
    expect(largeResult.rows).toHaveLength(3000);
    expect(smallResult.rows.every((row) => row.enabledPersisted && row.enabledDraft)).toBe(true);
    expect(largeResult.rows.every((row) => row.enabledPersisted && row.enabledDraft)).toBe(true);
    expect(smallResult.invalidCandidates).toEqual([]);
    expect(largeResult.invalidCandidates).toEqual([]);

    const smallTotal = totalAccesses(smallStats);
    const largeTotal = totalAccesses(largeStats);
    expect(smallTotal).toBeGreaterThan(0);
    // 旧实现为逐表全扫，计数随行数×启用数平方增长（此处比值会趋于 4）。
    expect(largeTotal / smallTotal).toBeLessThanOrEqual(2.5);
    // 线性量级上限：3,000 张下总数远低于旧平方级（9M 次比较标记）。
    expect(largeTotal).toBeLessThanOrEqual(3000 * 16);
  });

  it("SQLServer 重复／大小写互撞别名下投影检查随行数＋raw 名数线性，raw 孤儿原样列出", () => {
    // 病理形状：大量逻辑别名映射到同一物理表（行键折叠共享），persisted／draft 又含
    // 大量与该键大小写互撞或逐项重复的 raw 别名。旧投影逐行回取并枚举整个命中桶
    // （行数×桶大小平方）；新实现只做键集合成员判定，桶深不参与行级成本。
    const sharedPhysical = "bidm.dbo.shared_alias_target";
    const sharedVariants = [
      "BIDM.DBO.SHARED_ALIAS_TARGET",
      "bidm.dbo.shared_alias_target",
      "Bidm.Dbo.Shared_Alias_Target"
    ];
    function buildCollidingFixture(rowCount: number, aliasCount: number) {
      const logicalNames: string[] = [];
      const physicalNames: Record<string, string> = {};
      for (let i = 0; i < rowCount; i += 1) {
        const logical = `BIDM.alias_${String(i).padStart(5, "0")}`;
        logicalNames.push(logical);
        physicalNames[logical] = sharedPhysical;
      }
      const persisted = ["BIDM.alias_00000", "LEGACY.Orphan_Persisted", "legacy.orphan_persisted"];
      const draft = [sharedPhysical, "Legacy.ORPHAN_DRAFT"];
      for (let i = 0; i < aliasCount; i += 1) {
        persisted.push(sharedVariants[i % sharedVariants.length]);
        draft.push(sharedVariants[(i + 1) % sharedVariants.length]);
      }
      return { logicalNames, physicalNames, persisted, draft };
    }
    const runProjection = (
      fixture: ReturnType<typeof buildCollidingFixture>,
      stats: EnabledMatchStats
    ) =>
      projectScannedTableEnabled({
        logicalNames: fixture.logicalNames,
        physicalNames: fixture.physicalNames,
        persisted: fixture.persisted,
        draft: fixture.draft,
        caseInsensitive: true,
        stats
      });
    const small = buildCollidingFixture(1500, 750);
    const large = buildCollidingFixture(3000, 1500);
    const smallStats = makeStats();
    const largeStats = makeStats();

    // Set.prototype.add 调用数直接量化「按行枚举命中桶」：旧实现 large 夹具此行要做
    // 约 9M 次 matched 集写入（3,000 行 × 每行两个深桶），新实现只有键集合构建、
    // scannedKeys 与 invalidCandidates 的线性写入。
    const addSpy = vi.spyOn(Set.prototype, "add");
    const smallResult = runProjection(small, smallStats);
    const smallSetAdds = addSpy.mock.calls.length;
    const largeResult = runProjection(large, largeStats);
    const largeSetAdds = addSpy.mock.calls.length - smallSetAdds;
    addSpy.mockRestore();

    expect(smallResult.rows).toHaveLength(1500);
    expect(largeResult.rows).toHaveLength(3000);
    expect(largeResult.rows.every((row) => row.enabledPersisted && row.enabledDraft)).toBe(true);
    // raw 孤儿语义不变：raw 串原样列出（大小写互撞的两个持久化孤儿都保留）、按排序输出。
    const expectedOrphans = [
      "LEGACY.Orphan_Persisted",
      "Legacy.ORPHAN_DRAFT",
      "legacy.orphan_persisted"
    ];
    expect(smallResult.invalidCandidates).toEqual(expectedOrphans);
    expect(largeResult.invalidCandidates).toEqual(expectedOrphans);

    const smallTotal = totalAccesses(smallStats);
    const largeTotal = totalAccesses(largeStats);
    expect(smallTotal).toBeGreaterThan(0);
    expect(largeTotal / smallTotal).toBeLessThanOrEqual(2.5);
    const linearBound = 16 * (3000 + large.persisted.length + large.draft.length);
    expect(largeTotal).toBeLessThanOrEqual(linearBound);
    expect(largeSetAdds).toBeLessThanOrEqual(linearBound);
  });

  it("selectAll 与 invert 批量更新在 1500→3000 下访问增长 ≤2.5", () => {
    const small = buildAllEnabledFixture(1500);
    const large = buildAllEnabledFixture(3000);

    const selectSmallStats = makeStats();
    const selectLargeStats = makeStats();
    const smallSelected = applyVisibleRowsBatch(
      small.persisted,
      toRows(small.logicalNames),
      false,
      "selectAll",
      selectSmallStats
    );
    const largeSelected = applyVisibleRowsBatch(
      large.persisted,
      toRows(large.logicalNames),
      false,
      "selectAll",
      selectLargeStats
    );
    expect(smallSelected).toEqual(small.persisted);
    expect(largeSelected).toEqual(large.persisted);
    expect(totalAccesses(selectLargeStats) / totalAccesses(selectSmallStats)).toBeLessThanOrEqual(2.5);
    expect(totalAccesses(selectLargeStats)).toBeLessThanOrEqual(3000 * 16);

    const invertSmallStats = makeStats();
    const invertLargeStats = makeStats();
    const smallInverted = applyVisibleRowsBatch(
      smallSelected,
      toRows(small.logicalNames),
      false,
      "invert",
      invertSmallStats
    );
    const largeInverted = applyVisibleRowsBatch(
      largeSelected,
      toRows(large.logicalNames),
      false,
      "invert",
      invertLargeStats
    );
    expect(smallInverted).toEqual([]);
    expect(largeInverted).toEqual([]);
    expect(totalAccesses(invertLargeStats) / totalAccesses(invertSmallStats)).toBeLessThanOrEqual(2.5);
    expect(totalAccesses(invertLargeStats)).toBeLessThanOrEqual(3000 * 16);

    const restored = applyVisibleRowsBatch(
      smallInverted,
      toRows(small.logicalNames),
      false,
      "invert"
    );
    expect(restored).toEqual(small.persisted);
  });

  it("投影沿用 SQLServer 大小写别名与三段物理名，无效启用按原 raw 项列出", () => {
    const result = projectScannedTableEnabled({
      logicalNames: ["BIDM.dm_cpu_asset_cost"],
      physicalNames: { "BIDM.dm_cpu_asset_cost": "bidm.dbo.dm_cpu_asset_cost" },
      persisted: ["BIDM.dm_cpu_asset_cost", "BIDM.DBO.DM_CPU_ASSET_COST", "BIDM.not_in_manifest"],
      draft: ["bidm.dbo.dm_cpu_asset_cost"],
      caseInsensitive: true
    });
    expect(result.rows).toEqual([
      {
        logicalName: "BIDM.dm_cpu_asset_cost",
        physicalName: "bidm.dbo.dm_cpu_asset_cost",
        enabledPersisted: true,
        enabledDraft: true
      }
    ]);
    expect(result.invalidCandidates).toEqual(["BIDM.not_in_manifest"]);
  });

  it("selectAll 保留未选中范围与历史无效项，重复别名按行序折叠（SQLServer 大小写）", () => {
    const out = applyVisibleRowsBatch(
      ["old.gone_table", "other.keep", "S.Alpha", "s.alpha"],
      [
        { logicalName: "S.a", qualifiedName: "S.Alpha", invalidEnabled: false },
        { logicalName: "S.b", qualifiedName: "s.alpha", invalidEnabled: false }
      ],
      true,
      "selectAll"
    );
    // 旧串行口径：row1 移除 "S.Alpha"/"s.alpha" 后追加 "S.Alpha"；row2 再移除
    // 该别名并追加 "s.alpha"；未触及项维持原顺序在前。
    expect(out).toEqual(["old.gone_table", "other.keep", "s.alpha"]);
  });

  it("invert 与旧串行一致地折叠重复 raw 出现并按原序保留未触及项", () => {
    const out = applyVisibleRowsBatch(
      ["s.dup", "s.dup", "other.keep"],
      [{ logicalName: "s.dup", qualifiedName: "s.dup", invalidEnabled: false }],
      false,
      "invert"
    );
    expect(out).toEqual(["other.keep"]);
  });

  it("invert 对无效启用项只按原始串精确匹配，历史无效项保留到保存回执", () => {
    const out = applyVisibleRowsBatch(
      ["legacy.orphan"],
      [
        { logicalName: "legacy.orphan", qualifiedName: "legacy.orphan", invalidEnabled: true },
        { logicalName: "s.new_table", qualifiedName: "s.new_table", invalidEnabled: false }
      ],
      false,
      "invert"
    );
    expect(out).toEqual(["s.new_table"]);
  });

  it("selectAll 把逻辑别名改写为 SQLServer 物理名", () => {
    const out = applyVisibleRowsBatch(
      ["BIDM.hs_sy_company_metric", "keep.this_one"],
      [
        {
          logicalName: "BIDM.hs_sy_company_metric",
          qualifiedName: "bidm.dbo.hs_sy_company_metric",
          invalidEnabled: false
        }
      ],
      true,
      "selectAll"
    );
    expect(out).toEqual(["keep.this_one", "bidm.dbo.hs_sy_company_metric"]);
  });
});

describe("REQ-0199 quick preview on enabled and candidate tables", () => {
  const root = "/api/sources/mysql-aliyun/dbo/orders";
  const snapshot = {
    connectionId: "mysql-aliyun", schema: "dbo", sourceName: "orders",
    inventoryColumns: [{ name: "debug", type: "text", referenced: false }],
    activeExcluded: [], draftExcluded: [], references: [], hasDraft: false, revision: "rev1"
  };
  const ok = (data: unknown) => new Response(JSON.stringify({ok: true, data}));
  function setup(handlers: HandlerMap) {
    const { fetchMock } = stubWhitelistFetch({
      ...defaultHandlers({
        physicalNamesByConnection: { "mysql-aliyun": { "dataforai.superstore_returns": "dbo.orders" } }
      }),
      ["GET " + root + "/field-exposure"]: () => ok(snapshot),
      ...handlers
    });
    renderWhitelist();
    return fetchMock;
  }

  it("E10 E12 E14–E18 opens only on demand, keeps table selection separate and saves a physical draft", async () => {
    const put = vi.fn(() => ok({ activated: false, dryRun: false,
      results:[{ ...snapshot, draftExcluded: ["debug"], hasDraft:true, revision:"rev2" }] }));
    const fetch = setup({
      ["POST " + root + "/preview"]: () =>
        ok({ columns:["debug"], rows:[["one"]], rowCount:300, rowCountEstimated:true, truncated:true }),
      ["PUT " + root + "/field-exposure"]: put
    });
    const quick = await screen.findByTestId("adpp-quick-mysql-aliyun-dbo-orders");
    expect(screen.getAllByRole("button", { name:"快速探查" })).toHaveLength(3);
    expect(fetch.mock.calls.some(([path]) => String(path).startsWith(root))).toBe(false);
    const selected = screen.getByRole("checkbox", { name: "选择 superstore_returns" });
    fireEvent.click(selected);
    fireEvent.click(quick);
    const drawer = within(await screen.findByTestId("adpp-drawer"));
    expect(await drawer.findByTestId("adpp-preview-ready")).toHaveTextContent("估算 300 行");
    expect(drawer.getByTestId("adpp-truncated")).toBeInTheDocument();
    expect(drawer.getByText(/业务暴露裁剪 ≠ 列级安全/)).toBeInTheDocument();
    expect(document.querySelectorAll(".pl-btn--primary")).toHaveLength(1);
    fireEvent.change(drawer.getByTestId("adpp-search"), { target:{ value:"missing" } });
    fireEvent.click(within(drawer.getByTestId("adpp-zero")).getByText("清除筛选"));
    fireEvent.click(drawer.getByRole("switch", { name: "字段暴露 debug" }));
    fireEvent.click(drawer.getByRole("button", { name:"保存裁剪草稿" }));
    expect(await drawer.findByTestId("adpp-saved")).toHaveTextContent("发布工作台");
    expect(put).toHaveBeenCalledWith({mode:"replace", expectedRevision:"rev1", excludedColumns:["debug"], dryRun:false},
      expect.anything());
    expect(selected).toBeChecked();
    // A saved pruning draft is independent from the unsaved whitelist.
    expect(screen.getByTestId("whitelist-save-changes")).toBeEnabled();
    render(<ConfirmDialogHost />);
    fireEvent.click(drawer.getByRole("link", { name: "发布工作台" }));
    const leave = await screen.findByRole("dialog", { name: "确认离开" });
    fireEvent.click(within(leave).getByRole("button", { name: "取消" }));
    expect(selected).toBeChecked();
    expect(screen.getByTestId("whitelist-save-changes")).toBeEnabled();
    expect(fetch.mock.calls.some(([path, init]) => String(path).endsWith("/enabled-tables") && init?.method === "PUT")).toBe(false);
  });

  it("lets a get/set-only operator save when automatic preview is forbidden", async () => {
    const put = vi.fn(() => ok({ activated: false, dryRun: false,
      results:[{ ...snapshot, draftExcluded: ["debug"], hasDraft:true, revision:"rev2" }] }));
    setup({
      ["POST " + root + "/preview"]: () => new Response(JSON.stringify({
        ok:false, error:{code:"FORBIDDEN", message:"private"}
      }), {status:403}),
      ["PUT " + root + "/field-exposure"]: put
    });
    fireEvent.click(await screen.findByTestId("adpp-quick-mysql-aliyun-dbo-orders"));
    expect(await screen.findByTestId("adpp-preview-error")).toHaveTextContent("没有查看样本预览的权限");
    fireEvent.click(screen.getByTestId("adpp-toggle-debug"));
    fireEvent.click(screen.getByRole("button", {name:"保存裁剪草稿"}));
    expect(await screen.findByTestId("adpp-saved")).toBeInTheDocument();
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("E11 E13 recovers a failed preview as a genuine zero-row result and confirms dirty dismissal", async () => {
    let requests = 0;
    setup({ ["POST " + root + "/preview"]: () => requests++ === 0
      ? new Response(JSON.stringify({ok:false,error:{code:"PROFILING_TIMEOUT",message:"private"}}), {status:504})
      : ok({ columns:["debug"], rows:[], rowCount:0, rowCountEstimated:false, truncated:false }) });
    fireEvent.click(await screen.findByTestId("adpp-quick-mysql-aliyun-dbo-orders"));
    expect(await screen.findByTestId("adpp-preview-error")).toHaveTextContent("探查超时");
    fireEvent.click(screen.getByRole("button", {name:"重试"}));
    expect(await screen.findByTestId("adpp-preview-empty")).toHaveTextContent("当前表为 0 行");
    fireEvent.click(screen.getByTestId("adpp-toggle-debug"));
    fireEvent.click(screen.getByRole("button", { name:"关闭" }));
    expect(await screen.findByText("放弃未保存的裁剪修改？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name:"放弃修改" }));
    expect(screen.queryByTestId("adpp-drawer")).not.toBeInTheDocument();
  });
});
