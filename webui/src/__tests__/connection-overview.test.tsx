// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { AuthProvider } from "../lib/auth";
import { queryKeys } from "../lib/queryKeys";
import type { ConnectionInfo } from "../lib/types";
import { ConnectionOverview } from "../pages/connections/ConnectionOverview";
import { assertNoForbiddenTerms } from "./forbidden-terms";

// REQ-0173 T05 tests assert toast feedback; every method is a spy.
vi.mock("sonner", () => {
  const spies = new Map<string, unknown>();
  const toast = new Proxy(
    {},
    {
      get: (_target, property) => {
        const name = String(property);
        if (!spies.has(name)) spies.set(name, vi.fn());
        return spies.get(name);
      }
    }
  );
  return { toast };
});

/** Manual refresh requests hang but honor the abort signal, like a slow server. */
function stubHangingRefreshFetch() {
  const base = stubOverviewFetch();
  const baseImpl = base.getMockImplementation();
  const hanging = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes("/live-schemas?") && url.includes("refresh=1")) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError"))
        );
      });
    }
    return baseImpl?.(input, init) as unknown as Promise<Response>;
  });
  vi.stubGlobal("fetch", hanging);
  return hanging;
}

/** Manual refresh answers 200 with the given payload; every other request uses the base stub. */
function stubRefreshResponse(payload: Record<string, unknown>, baseArgs?: Parameters<typeof stubOverviewFetch>[0]) {
  const base = stubOverviewFetch(baseArgs);
  const baseImpl = base.getMockImplementation();
  const stub = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes("/live-schemas?") && url.includes("refresh=1")) {
      return Promise.resolve(new Response(JSON.stringify({ ok: true, data: payload })));
    }
    return baseImpl?.(input, init) as unknown as Promise<Response>;
  });
  vi.stubGlobal("fetch", stub);
  return stub;
}

/** Manual refresh waits on a test-held promise the test resolves manually. */
function stubHeldRefreshFetch() {
  const base = stubOverviewFetch();
  const baseImpl = base.getMockImplementation();
  let resolveRefresh: (response: Response) => void = () => undefined;
  const held = new Promise<Response>((resolve) => {
    resolveRefresh = resolve;
  });
  const stub = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes("/live-schemas?") && url.includes("refresh=1")) {
      return held;
    }
    return baseImpl?.(input, init) as unknown as Promise<Response>;
  });
  vi.stubGlobal("fetch", stub);
  return { resolveRefresh: (response: Response) => resolveRefresh(response) };
}

function expectReadStructureRow(connectionId: string, schema: string) {
  const row = screen.getByTestId(`schema-row-${connectionId}-${schema}`);
  const read = within(row).getByTestId(`read-structure-${connectionId}-${schema}`);
  expect(read).toHaveTextContent("从数据库读取表结构");
  expect(read.closest(".pl-row-action-more-menu")).toBeNull();
  const upload = within(row).getByTestId(`upload-yaml-${connectionId}-${schema}`);
  expect(upload.closest(".pl-row-action-more-menu")).not.toBeNull();
}

function renderOverview() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <MemoryRouter>
          <ConnectionOverview />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
  return client;
}

function sourceSummary(table: string, schema = "dataforai") {
  return {
    conn: "mysql-aliyun",
    schema,
    table,
    qualifiedName: `${schema}.${table}`,
    filePath: "",
    columnCount: 1,
    columnNames: [],
    hasTableDesc: true,
    hasGrain: true,
    measureCount: 0,
    joinCount: 0,
    wikiRefCount: 0,
    completion: "partial" as const,
    mtime: "",
    enabled: true,
    authorizedAgentCount: 0,
    semanticUpdatedAt: "2026-06-15T08:00:00.000Z",
    semanticUpdatedAtSource: "manifest" as const
  };
}

type TestHandler = (body: unknown, init?: RequestInit) => Response | Promise<Response>;

function makeHandlerMap(
  projectHandler: TestHandler,
  catalogReloadsHandler?: TestHandler
): Record<string, TestHandler> {
  return {
    "GET /api/project": projectHandler,
    "GET /api/sources": () =>
      new Response(
        JSON.stringify({
          ok: true,
          data: { tables: [sourceSummary("superstore_orders"), sourceSummary("customers"), sourceSummary("orders", "crm")] }
        })
      ),
    "GET /api/catalog/reloads": catalogReloadsHandler ?? (() => new Response(JSON.stringify({ ok: true, data: { runs: [], last: null, lastByConnection: {} } })))
  };
}

function stubOverviewFetch({
  connections = [
    {
      id: "mysql-aliyun",
      driver: "mysql",
      host: "127.0.0.1",
      port: "3306",
      database: "dataforai",
      schemas: ["dataforai"],
      enabledTables: ["dataforai.superstore_orders", "dataforai.customers"]
    }
  ],
  ktxAvailable = true,
  projectError = false,
  tables = [sourceSummary("superstore_orders"), sourceSummary("customers"), sourceSummary("orders", "crm")],
	  catalogReloadsResponse,
	  catalogReloadsPending = false,
	  catalogReloadsError,
	  catalogReloadPostError,
	  mcpEndpoint,
	  connectionTestById,
	  mcpExecutionStatus = "unknown",
	  mcpRuntimeRequestFails = false,
	  /** Spec 190: optional overrides for the continuous discovery endpoints. */
	  discoveryResponse,
	  tableDiffResponse,
	  liveTablesResponse,
	  liveSchemasPending = false,
	  liveSchemasResponse,
	  discoveryGetFails = false,
	  discoveryPutFails = false,
	  auth = { mode: "required" as const, role: "owner" as const, id: "admin_owner" }
	}: {
	  connections?: ConnectionInfo[];
	  ktxAvailable?: boolean;
	  projectError?: boolean;
  tables?: ReturnType<typeof sourceSummary>[];
	  catalogReloadsResponse?: { runs: unknown[]; last: unknown | null; lastByConnection: Record<string, unknown> };
	  catalogReloadsPending?: boolean;
	  catalogReloadsError?: string;
	  catalogReloadPostError?: string;
	  mcpEndpoint?: {
    url: string | null;
    status: "configured" | "fallback" | "invalid";
    source: "env" | "fallback";
    configured: boolean;
    diagnostics: Array<{ code: string; message: string }>;
  };
  /** Spec 108: optional per-connection POST .../test payload override. */
  connectionTestById?: Record<
    string,
    {
      status: "ok" | "error";
      latencyMs?: number;
      reason?: string;
      exitCode?: number | null;
      stdout?: string;
      stderr?: string;
    }
  >;
  mcpExecutionStatus?: "unknown" | "ok" | "stale" | "unavailable" | "error";
  mcpRuntimeRequestFails?: boolean;
  discoveryResponse?: unknown;
  tableDiffResponse?: unknown;
  liveTablesResponse?: unknown;
  liveSchemasPending?: boolean;
  liveSchemasResponse?: Record<string, unknown>;
  discoveryGetFails?: boolean;
  discoveryPutFails?: boolean;
  auth?: { mode: "required" | "open"; role?: "owner" | "operator" | null; id?: string };
} = {}) {
  const resolvedMcpEndpoint = mcpEndpoint ?? {
    url: "https://lucy.example.com/mcp",
    status: "configured" as const,
    source: "env" as const,
    configured: true,
    diagnostics: []
  };
  const handlers = makeHandlerMap(
    (() => {
      if (projectError) {
        return () =>
          new Response(
            JSON.stringify({ ok: false, error: { code: "PROJECT_FAILED", message: "project unavailable" } }),
            { status: 500 }
          );
      }
      return () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              root: "/tmp/project-lucy",
              ktxAvailable,
              connections,
              mcpEndpoint: resolvedMcpEndpoint
            }
          })
        );
    })(),
    catalogReloadsPending
      ? () => new Promise<Response>(() => {})
      : catalogReloadsError
        ? () =>
            new Response(
              JSON.stringify({ ok: false, error: { code: "CATALOG_RELOADS_FAILED", message: catalogReloadsError } }),
              { status: 500 }
            )
        : catalogReloadsResponse
          ? () => new Response(JSON.stringify({ ok: true, data: catalogReloadsResponse }))
          : undefined
  );
	  // tables override
	  handlers["GET /api/sources"] = () =>
	    new Response(JSON.stringify({ ok: true, data: { tables } }));
	  handlers["GET /api/auth/status"] = () =>
	    new Response(
	      JSON.stringify({
	        ok: true,
	        data: {
	          mode: auth.mode,
	          authEnabled: auth.mode !== "open",
	          me:
	            auth.role === null || auth.role === undefined
	              ? null
	              : {
	                  id: auth.id ?? (auth.role === "owner" ? "admin_owner" : "admin_operator"),
	                  displayName: auth.role === "owner" ? "所有者" : "运维",
	                  role: auth.role,
	                  enabled: true,
	                  createdAt: null
	                },
	          methods: ["local"]
	        }
	      })
	    );
	  handlers["GET /api/admin/mcp-runtime/status"] = mcpRuntimeRequestFails
	    ? () =>
	      new Response(
	        JSON.stringify({ ok: false, error: { code: "MCP_RUNTIME_STATUS_FAILED", message: "status failed" } }),
	        { status: 500 }
	      )
	    : () =>
	    new Response(JSON.stringify({
	      ok: true,
	      data: {
	        endpoint: { upstreamHost: "127.0.0.1", upstreamPort: 7878 },
	        config: {
	          projectRoot: "/tmp/project-lucy",
	          ktxYamlDigest: "a".repeat(64),
	          connectionIds: connections.map((connection) => connection.id),
	          updatedAt: "2026-09-08T00:00:00.000Z"
	        },
	        catalog: {
	          connectionIds: connections.map((connection) => connection.id),
	          lastByConnection: Object.fromEntries(connections.map((connection) => [
	            connection.id,
	            { id: `rel_${connection.id}`, status: "success", finishedAt: "2026-09-08T00:00:00.000Z" }
	          ]))
	        },
	        policy: {
	          policyVersion: "b".repeat(64),
	          degradedGlobal: false,
	          degradedAgents: [],
	          accessConfigDigest: "c".repeat(64),
	          sourceMapVersion: "d".repeat(64),
	          healthy: true
	        },
	        execution: {
	          status: mcpExecutionStatus,
	          lastCheckedAt: "2026-09-08T00:00:00.000Z",
	          ...(mcpExecutionStatus === "stale"
	            ? { missingConnections: connections.map((connection) => connection.id) }
	            : mcpExecutionStatus === "ok"
	              ? { loadedConnectionIds: connections.map((connection) => connection.id) }
	              : { unknownConnections: connections.map((connection) => connection.id) })
	        }
	      }
	    }));
	  handlers["POST /api/admin/mcp-runtime/canary"] = (body) => {
	    const connectionId = (body as { connectionId?: string })?.connectionId ?? "mysql-aliyun";
	    return new Response(JSON.stringify({
	      ok: true,
	      data: {
	        connectionId,
	        status: "blocked",
	        checks: [{ name: "execution_query", status: "blocked", detail: "尚无查询证据" }],
	        executionRuntimeAck: false,
	        decisionReason: "execution_canary_blocked"
	      }
	    }));
	  };
	  if (catalogReloadPostError) {
	    handlers["POST /api/catalog/reload"] = () =>
	      new Response(
	        JSON.stringify({
	          ok: false,
	          error: { code: "CATALOG_RELOAD_FAILED", message: catalogReloadPostError }
	        }),
	        { status: 500 }
	      );
	  }

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
      if (!handler && key.startsWith("GET /api/catalog/assets/schema-manifest?")) {
        const query = new URL(url, "http://localhost").searchParams;
        const schema = query.get("schema") ?? "dataforai";
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              connectionId: query.get("connectionId") ?? "mysql-aliyun",
              schema,
              assetKind: "schema_manifest",
              assetType: "schemaManifest",
              targetPath: `semantic-layer/mysql-aliyun/_schema/${schema}.yaml`,
              filename: `${schema}.yaml`,
              content: `tables:\n  superstore_orders:\n    table: ${schema}.superstore_orders\n`,
              sizeBytes: 64,
              sha256: "a".repeat(64)
            }
          })
        );
      }
      if (!handler && /^GET \/api\/connections\/[^/?]+\/live-schemas/.test(key.split("?")[0] ?? key)) {
        const connId = (key.match(/\/connections\/([^/?]+)\/live-schemas/) ?? [])[1] ?? "mysql-aliyun";
        if (liveSchemasPending) {
          return new Promise<Response>(() => {});
        }
        const payload = liveSchemasResponse ?? {
          status: "ok",
          connectionId: connId,
          schemas: [
            { schema: "dataforai", tableCount: 28 },
            { schema: "openclaw_db", tableCount: 9 },
            { schema: "crm", tableCount: 2 },
            { schema: "demo_finance", tableCount: 5 },
            { schema: "meta", tableCount: 4 }
          ],
          fetchedAt: "2026-08-06T00:00:00.000Z",
          cached: false,
          wireProtocol: "mysql"
        };
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              ...payload,
              connectionId: (payload.connectionId as string | undefined) ?? connId
            }
          })
        );
      }
      // Spec 190: continuous discovery status and the reconciliation state.
      if (!handler && /^GET \/api\/connections\/[^/?]+\/discovery$/.test(key)) {
        const connId = (key.match(/\/connections\/([^/?]+)\/discovery/) ?? [])[1] ?? "mysql-aliyun";
        if (discoveryGetFails) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: { code: "DISCOVERY_READ_FAILED", message: "discovery read failed" }
            }),
            { status: 500 }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data:
              discoveryResponse ?? {
                connectionId: connId,
                enabled: true,
                intervalMs: 3_600_000,
                generation: 0,
                status: "ok",
                lastAttemptAt: "2026-08-06T00:00:00.000Z",
                lastCompletedAt: "2026-08-06T00:00:00.000Z",
                lastReason: null,
                schemas: [
                  {
                    schema: "dataforai",
                    status: "ok",
                    lastAttemptAt: "2026-08-06T00:00:00.000Z",
                    lastCompletedAt: "2026-08-06T00:00:00.000Z",
                    lastReason: null,
                    consecutiveFailures: 0,
                    nextAttemptAt: null
                  }
                ],
                diffCount: { added: 0, missing: 0, columnCountChanged: 0 }
              }
          })
        );
      }
      if (!handler && /^GET \/api\/connections\/[^/?]+\/table-diff$/.test(key)) {
        const connId = (key.match(/\/connections\/([^/?]+)\/table-diff/) ?? [])[1] ?? "mysql-aliyun";
        return new Response(
          JSON.stringify({
            ok: true,
            data:
              tableDiffResponse ?? {
                connectionId: connId,
                generation: 0,
                computedAt: "2026-08-06T00:00:00.000Z",
                schemas: [
                  {
                    schema: "dataforai",
                    reconciliation: {
                      discoveredInLibrary: ["dataforai.superstore_orders"],
                      missingInManifest: [],
                      missingInEnabled: [],
                      notInLibrary: []
                    },
                    listDiff: { added: [], missing: [], columnCountChanged: [] },
                    snapshotAt: "2026-08-06T00:00:00.000Z"
                  }
                ],
                eventCount: 0
              }
          })
        );
      }
      if (!handler && /^PUT \/api\/connections\/[^/?]+\/discovery$/.test(key)) {
        const connId = (key.match(/\/connections\/([^/?]+)\/discovery/) ?? [])[1] ?? "mysql-aliyun";
        if (discoveryPutFails) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: { code: "DISCOVERY_WRITE_FAILED", message: "discovery write failed" }
            }),
            { status: 500 }
          );
        }
        const payload = (body ?? {}) as { enabled?: boolean; intervalMs?: number };
        const previous =
          (discoveryResponse as { enabled?: boolean; intervalMs?: number } | undefined) ?? {
            enabled: false,
            intervalMs: 3_600_000
          };
        const nextData = {
          ...(typeof discoveryResponse === "object" && discoveryResponse !== null
            ? discoveryResponse
            : {
                connectionId: connId,
                enabled: previous.enabled ?? false,
                intervalMs: previous.intervalMs ?? 3_600_000,
                generation: 0,
                status: "ok",
                lastAttemptAt: "2026-08-06T00:00:00.000Z",
                lastCompletedAt: "2026-08-06T00:00:00.000Z",
                lastReason: null,
                schemas: [
                  {
                    schema: "dataforai",
                    status: "ok",
                    lastAttemptAt: "2026-08-06T00:00:00.000Z",
                    lastCompletedAt: "2026-08-06T00:00:00.000Z",
                    lastReason: null,
                    consecutiveFailures: 0,
                    nextAttemptAt: null
                  }
                ],
                diffCount: { added: 0, missing: 0, columnCountChanged: 0 }
              }),
          enabled: typeof payload.enabled === "boolean" ? payload.enabled : previous.enabled ?? false,
          intervalMs:
            typeof payload.intervalMs === "number" ? payload.intervalMs : previous.intervalMs ?? 3_600_000
        };
        return new Response(JSON.stringify({ ok: true, data: nextData }));
      }
      if (!handler && /^GET \/api\/connections\/[^/?]+\/live-tables/.test(key.split("?")[0] ?? key)) {
        const connId = (key.match(/\/connections\/([^/?]+)\/live-tables/) ?? [])[1] ?? "mysql-aliyun";
        const schema = new URL(url, "http://localhost").searchParams.get("schema") ?? "dataforai";
        return new Response(
          JSON.stringify({
            ok: true,
            data:
              liveTablesResponse ?? {
                status: "ok",
                connectionId: connId,
                schema,
                tables: [
                  { table: "superstore_orders", tableType: "BASE TABLE", columnCount: 12 },
                  { table: "customers", tableType: "BASE TABLE", columnCount: 8 }
                ],
                fetchedAt: "2026-08-06T00:00:00.000Z",
                cached: false,
                wireProtocol: "mysql"
              }
          })
        );
      }
      // Spec 108: default connectivity probe for any connection.
      if (!handler && /^POST \/api\/connections\/[^/?]+\/test$/.test(key)) {
        const connId = (key.match(/\/connections\/([^/?]+)\/test/) ?? [])[1] ?? "mysql-aliyun";
        const override = connectionTestById?.[connId];
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              status: override?.status ?? "ok",
              latencyMs: override?.latencyMs ?? 42,
              reason: override?.reason,
              command: `ktx connection test ${connId}`,
              args: ["connection", "test", connId],
              exitCode: override?.exitCode ?? (override?.status === "error" ? 1 : 0),
              stdout: override?.stdout ?? (override?.status === "error" ? "" : "Status: ok"),
              stderr: override?.stderr ?? (override?.status === "error" ? "connection refused" : "")
            }
          })
        );
      }
      if (!handler) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: key } }),
          { status: 404 }
        );
      }
      return handler(body, init);
    })
  );
  return vi.mocked(globalThis.fetch);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ConnectionOverview", () => {
  it("SC-1/SC-8/SC-9/SC-10/SC-11: keeps execution notice page-level and off the cards", async () => {
    const fetchMock = stubOverviewFetch({
      connections: [
        { id: "demo-mysql", driver: "mysql", schemas: ["dataforai"], enabledTables: [] },
        { id: "mysql-aliyun", driver: "mysql", schemas: ["chatbi"], enabledTables: [] },
        { id: "invest-db", driver: "mysql", schemas: ["invest"], enabledTables: [] }
      ],
      mcpExecutionStatus: "unknown"
    });
    renderOverview();

    expect(await screen.findByTestId("connection-card-demo-mysql")).toBeInTheDocument();
    expect(screen.getByTestId("connection-card-mysql-aliyun")).toBeInTheDocument();
    expect(screen.getByTestId("connection-card-invest-db")).toBeInTheDocument();
    expect(screen.queryByText("Config")).not.toBeInTheDocument();
    expect(screen.queryByText("Policy Runtime")).not.toBeInTheDocument();
    expect(screen.queryByText("MCP Execution")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新检测执行层" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("execution-runtime-notice")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/admin/mcp-runtime/canary",
      expect.anything()
    );

    cleanup();
    stubOverviewFetch({ mcpExecutionStatus: "ok" });
    renderOverview();
    await screen.findByTestId("connection-card-mysql-aliyun");
    expect(screen.queryByTestId("execution-runtime-notice")).not.toBeInTheDocument();

    cleanup();
    stubOverviewFetch({ mcpExecutionStatus: "stale" });
    renderOverview();
    const stale = await screen.findByTestId("execution-runtime-notice");
    expect(stale).toHaveTextContent("问数服务仍在使用旧配置。已保存的连接里有尚未被它加载的项。");
    expect(within(stale).getByRole("link", { name: "打开 MCP 调试台" })).toHaveAttribute(
      "href",
      "/admin/mcp-playground"
    );
    expect(screen.getAllByTestId("execution-runtime-notice")).toHaveLength(1);

    cleanup();
    stubOverviewFetch({ mcpExecutionStatus: "unavailable" });
    renderOverview();
    expect(await screen.findByTestId("execution-runtime-notice")).toHaveTextContent(
      "问数服务当前不可用。连接配置已保存，问数要等服务恢复后才能使用这些连接。"
    );

    cleanup();
    stubOverviewFetch({ mcpExecutionStatus: "error" });
    renderOverview();
    expect(await screen.findByTestId("execution-runtime-notice")).toHaveTextContent("问数服务当前不可用");

    cleanup();
    stubOverviewFetch({ mcpRuntimeRequestFails: true });
    renderOverview();
    await screen.findByTestId("connection-card-mysql-aliyun");
    expect(screen.queryByTestId("execution-runtime-notice")).not.toBeInTheDocument();
    expect(screen.getByTestId("add-schema-mysql-aliyun")).toBeInTheDocument();
  });

  it("renders sourced status metrics and quick actions", async () => {
    stubOverviewFetch();

    renderOverview();

    expect(await screen.findByRole("heading", { name: "连接概览" })).toBeInTheDocument();
    // Spec 174: header renders before data; wait for the real connection card.
    await screen.findByTestId("connection-card-mysql-aliyun");
    expect(screen.getAllByTestId("connection-metric")).toHaveLength(4);
    expect(screen.getByTestId("metric-help-connections")).toBeInTheDocument();
    expect(screen.getByTestId("metric-help-missingManifestSchemas")).toBeInTheDocument();
    expect(screen.getAllByTestId("connection-metric")[0]).toHaveClass("pl-metric-card--with-help");
    expect(screen.getByText("数据连接")).toBeInTheDocument();
    expect(screen.getByText("缺 Manifest 的 Schema")).toBeInTheDocument();
    expect(screen.getByText("已发现的表")).toBeInTheDocument();
    expect(screen.getByText("未启用表")).toBeInTheDocument();
    expect(screen.queryByText("启用的表")).not.toBeInTheDocument();
    expect(screen.queryByText("语义层对象")).not.toBeInTheDocument();
    expect(screen.queryByText("Catalog 状态")).not.toBeInTheDocument();
    expect(screen.queryByText("语义源")).not.toBeInTheDocument();
    expect(screen.queryByText("KTX Runtime")).not.toBeInTheDocument();
    expect(screen.getByText("mysql-aliyun")).toBeInTheDocument();
    expect(screen.getByText("127.0.0.1:3306")).toBeInTheDocument();
    expect(screen.getAllByText("dataforai").length).toBeGreaterThan(0);
    const mysqlCard = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(mysqlCard.querySelector(".pl-connection-engine-icon")).not.toBeNull();
    expect(screen.getByTestId("engine-badge-mysql-aliyun")).toHaveTextContent("MySQL");
    // M17: cross-page navigation must NOT live in the page header anymore.
    expect(screen.queryByRole("link", { name: "表白名单" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "连通测试" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "打开表目录" })).not.toBeInTheDocument();
    // M44: connection-level upload is no longer in the card footer.
    // The row-level "上传 Manifest" link is the only upload affordance.
    expect(screen.queryByRole("button", { name: "上传 Schema Manifest" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上传 YAML" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "刷新本地目录" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "测试连接" })).not.toBeInTheDocument();
    expect(screen.queryByText("运行连通测试")).not.toBeInTheDocument();
    expect(screen.queryByText("MCP endpoint")).not.toBeInTheDocument();
  });

  it("renders an accessible ⓘ help trigger for every metric", async () => {
    stubOverviewFetch();
    renderOverview();

    for (const label of ["数据连接", "缺 Manifest 的 Schema", "已发现的表", "未启用表"]) {
      expect(
        await screen.findByRole("button", { name: `${label} 说明` })
      ).toBeInTheDocument();
    }
  });

  it("aggregates KPI cards from first-hand connection and local Manifest table facts", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "demo-mysql",
          driver: "mysql",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [
        { ...sourceSummary("superstore_orders"), conn: "demo-mysql", schema: "dataforai" },
        { ...sourceSummary("superstore_returns"), conn: "demo-mysql", schema: "dataforai" }
      ]
    });
    renderOverview();

    await screen.findByText("来自 1 个 Schema");
    const metrics = await screen.findAllByTestId("connection-metric");
    const metricByType = (type: string) => {
      const metric = metrics.find((node) => node.getAttribute("data-metric") === type);
      expect(metric).toBeDefined();
      return metric!;
    };

    expect(metricByType("connections")).toHaveTextContent("数据连接");
    expect(metricByType("connections")).toHaveTextContent("1");
    expect(metricByType("connections")).toHaveTextContent("2 个 Schema");
    expect(metricByType("missingManifestSchemas")).toHaveTextContent("缺 Manifest 的 Schema");
    expect(metricByType("missingManifestSchemas")).toHaveTextContent("1");
    expect(metricByType("missingManifestSchemas")).toHaveTextContent("2 个 Schema 中 1 个已有 Manifest");
    expect(metricByType("missingManifestSchemas")).toHaveClass("pl-metric-card--warning");
    expect(metricByType("localCatalogTables")).toHaveTextContent("已发现的表");
    expect(metricByType("localCatalogTables")).toHaveTextContent("2");
    expect(metricByType("localCatalogTables")).toHaveTextContent("来自 1 个 Schema");
    expect(metricByType("unenabledTables")).toHaveTextContent("未启用表");
    expect(metricByType("unenabledTables")).toHaveTextContent("1");
    expect(metricByType("unenabledTables")).toHaveTextContent("可查询 1 / 已发现 2 张表");
  });

  it("uses physical qualifiedName when matching local Manifest tables against enabled_tables", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "demo-mysql",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.orders_physical"]
        }
      ],
      tables: [
        {
          ...sourceSummary("orders_source"),
          conn: "demo-mysql",
          schema: "dataforai",
          qualifiedName: "dataforai.orders_physical"
        }
      ]
    });
    renderOverview();

    await screen.findByText("可查询 1 / 已发现 1 张表");
    const metrics = await screen.findAllByTestId("connection-metric");
    const unenabledMetric = metrics.find((node) => node.getAttribute("data-metric") === "unenabledTables");
    expect(unenabledMetric).toBeDefined();
    expect(unenabledMetric).toHaveTextContent("未启用表");
    expect(unenabledMetric).toHaveTextContent("0");
    expect(unenabledMetric).toHaveTextContent("可查询 1 / 已发现 1 张表");
  });

  it("shows per-schema manifest status and the correct next action", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders", "dataforai")],
      catalogReloadsResponse: {
        runs: [],
        last: null,
        lastByConnection: {
          "mysql-aliyun": {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "mysql-aliyun",
            connectionIds: ["mysql-aliyun"],
            connections: 1,
            configuredSchemas: 2,
            manifestSchemas: 1,
            tables: 1,
            enabledTables: 1,
            warnings: [
              {
                code: "SCHEMA_MANIFEST_MISSING",
                connectionId: "mysql-aliyun",
                schema: "openclaw_db",
                filePath: "semantic-layer/mysql-aliyun/_schema/openclaw_db.yaml",
                message: "openclaw_db manifest missing"
              }
            ],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    expect(await screen.findByTestId("schema-asset-table-mysql-aliyun")).toBeInTheDocument();
    expect(screen.queryByText("关联 Schema 资产列表")).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Schema" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Manifest 状态" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "已发现表数" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "已启用表数" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "操作" })).toBeInTheDocument();
    expect(
      await screen.findByTestId("schema-asset-status-mysql-aliyun-dataforai")
    ).toHaveTextContent("已存在");
    expect(screen.getByTestId("schema-row-mysql-aliyun-dataforai")).toHaveTextContent("1 张表");
    expect(screen.getByTestId("view-manifest-mysql-aliyun-dataforai")).toHaveTextContent("查看 Manifest");
    expect(screen.getByTestId("download-manifest-mysql-aliyun-dataforai")).toHaveTextContent("下载");
    expect(screen.getByTestId("reupload-manifest-mysql-aliyun-dataforai")).toHaveTextContent("重新上传");
    expect(screen.getByTestId("refresh-structure-mysql-aliyun-dataforai")).toHaveTextContent(
      "从数据库读取表结构"
    );
    expect(screen.getByTestId("refresh-structure-mysql-aliyun-dataforai").closest(".pl-row-action-more-menu")).not.toBeNull();
    expect(screen.getByTestId("schema-whitelist-mysql-aliyun-dataforai")).toHaveAttribute(
      "href",
      "/connections/enabled-tables?connection=mysql-aliyun&schema=dataforai"
    );
    expect(screen.getByTestId("schema-whitelist-mysql-aliyun-dataforai")).toHaveClass(
      "pl-row-action-link"
    );
    expect(screen.getByTestId("schema-whitelist-mysql-aliyun-dataforai")).toHaveTextContent(
      "维护启用表范围"
    );
    expect(screen.getByTestId("schema-whitelist-mysql-aliyun-dataforai")).not.toHaveClass(
      "pl-btn",
      "pl-btn--ghost",
      "pl-btn--primary",
      "pl-btn--secondary"
    );
    expect(screen.queryByText("维护白名单")).not.toBeInTheDocument();
    expect(screen.getByTestId("schema-enabled-count-mysql-aliyun-dataforai")).toHaveTextContent("1 张表");
    expect(screen.getByTestId("schema-enabled-count-mysql-aliyun-openclaw_db")).toHaveTextContent("0 张表");

    expect(screen.getByTestId("schema-asset-status-mysql-aliyun-openclaw_db")).toHaveTextContent(
      "缺失 Manifest"
    );
    expect(screen.getByTestId("schema-row-mysql-aliyun-openclaw_db")).toHaveAttribute(
      "data-tone",
      "warning"
    );
    expect(screen.getByTestId("schema-row-mysql-aliyun-openclaw_db")).not.toHaveClass(
      "pl-catalog-reload-warning"
    );
    expect(screen.getByTestId("schema-row-mysql-aliyun-openclaw_db")).toHaveTextContent("0 张表");
    expectReadStructureRow("mysql-aliyun", "openclaw_db");
    expect(screen.queryByTestId("read-structure-mysql-aliyun-dataforai")).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog-reload-warning-mysql-aliyun-openclaw_db")).not.toBeInTheDocument();
    const warningToggle = screen.getByTestId("catalog-reload-warning-toggle-mysql-aliyun-openclaw_db");
    expect(warningToggle).toHaveTextContent("查看详情");
    fireEvent.click(warningToggle);
    const warningSubrow = screen.getByTestId("catalog-reload-warning-mysql-aliyun-openclaw_db");
    expect(warningSubrow.tagName).toBe("TR");
    expect(warningSubrow).toHaveTextContent("缺少 Manifest");
  });

  it("M46: lets users view, download, and reupload an existing Schema Manifest", async () => {
    const createObjectURL = vi.fn(() => "blob:schema-manifest");
    const revokeObjectURL = vi.fn();
    const anchorClicks: string[] = [];
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL
    });

    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders", "dataforai")]
    });
    renderOverview();

    fireEvent.click(await screen.findByTestId("view-manifest-mysql-aliyun-dataforai"));
    const drawer = await screen.findByTestId("catalog-asset-manifest-drawer");
    expect(drawer).toHaveTextContent("查看 dataforai 的 Schema Manifest");
    expect(await screen.findByTestId("catalog-asset-manifest-target-file")).toHaveTextContent(
      "semantic-layer/mysql-aliyun/_schema/dataforai.yaml"
    );
    expect(
      (within(drawer).getByTestId("catalog-asset-manifest-content") as HTMLTextAreaElement).value
    ).toContain("dataforai.superstore_orders");
    expect(within(drawer).queryByTestId("catalog-asset-manifest-whitelist")).not.toBeInTheDocument();
    expect(within(drawer).queryByRole("link", { name: "维护启用表范围" })).not.toBeInTheDocument();

    vi.spyOn(document.body, "appendChild").mockImplementation((node: Node) => {
      if (node instanceof HTMLAnchorElement) {
        node.click = () => {
          anchorClicks.push(node.download);
        };
      }
      return node;
    });
    fireEvent.click(within(drawer).getByTestId("catalog-asset-manifest-download"));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchorClicks).toContain("dataforai.yaml");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:schema-manifest");

    fireEvent.click(within(drawer).getByTestId("catalog-asset-manifest-reupload"));
    expect(await screen.findByRole("heading", { name: /更新 dataforai 的 Schema Manifest/ })).toBeInTheDocument();
    expect((screen.getByTestId("catalog-asset-upload-textarea") as HTMLTextAreaElement).value).toContain(
      "dataforai.superstore_orders"
    );
    expect(screen.getByTestId("catalog-asset-upload-overwrite-note")).toHaveTextContent("将覆盖现有 YAML");
  });

  it("shows one-sentence Tooltip content on the 数据连接 help trigger", async () => {
    stubOverviewFetch();
    renderOverview();

    const trigger = await screen.findByRole("button", { name: "数据连接 说明" });
    fireEvent.focus(trigger);

    // Radix Tooltip 1.x renders a visual popper plus a visually-hidden a11y
    // mirror, so the hint shows up twice. Assert on the first occurrence.
    const hints = await screen.findAllByTestId("metric-tooltip-hint");
    expect(hints[0]).toHaveTextContent("已接入的数据库连接数量。可在下方卡片逐一查看。");
    expect(screen.queryByText("关注问题：")).not.toBeInTheDocument();
    expect(screen.queryByText("定义：")).not.toBeInTheDocument();
    expect(screen.queryByText("健康标准：")).not.toBeInTheDocument();
  });

  it("does not render MCP endpoint runtime config inside the connection overview", async () => {
    stubOverviewFetch({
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

    renderOverview();

    expect(await screen.findByText("mysql-aliyun")).toBeInTheDocument();
    expect(screen.queryByText("MCP endpoint")).not.toBeInTheDocument();
    expect(screen.queryByText("http://127.0.0.1:7879/mcp")).not.toBeInTheDocument();
    expect(screen.queryByTestId("copy-mcp-endpoint")).not.toBeInTheDocument();
  });

  it("shows the Doris R1 target connection profile", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "doris-r1",
          driver: "mysql",
          engine: "doris",
          wireProtocol: "mysql",
          r1Target: true,
          readOnlyExpected: true,
          host: "10.0.0.8",
          port: "9030",
          database: "mart",
          schemas: ["mart"],
          enabledTables: ["mart.ceo_metric_snapshot"]
        }
      ],
      tables: [sourceSummary("ceo_metric_snapshot", "mart")]
    });

    renderOverview();

    expect(await screen.findByText("doris-r1")).toBeInTheDocument();
    expect(screen.getByTestId("engine-badge-doris-r1")).toHaveTextContent("Doris");
    expect(screen.getByTestId("connection-card-doris-r1").querySelector(".pl-connection-engine-icon")).not.toBeNull();
    expect(screen.getByText("10.0.0.8:9030")).toBeInTheDocument();
    expect(screen.getByTestId("connection-card-doris-r1")).not.toHaveTextContent("预期只读");
    expect(screen.queryByTestId("connection-readonly-doris-r1")).not.toBeInTheDocument();
    expect(screen.getByTestId("connection-card-doris-r1")).not.toHaveTextContent("Read-only expected");
  });

  it("shows the StarRocks R1 target connection profile", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "starrocks-r1",
          driver: "mysql",
          engine: "starrocks",
          wireProtocol: "mysql",
          r1Target: true,
          readOnlyExpected: true,
          host: "10.0.0.9",
          port: "9030",
          database: "mart",
          schemas: ["mart"],
          enabledTables: ["mart.ceo_metric_snapshot"]
        }
      ],
      tables: [sourceSummary("ceo_metric_snapshot", "mart")]
    });

    renderOverview();

    expect(await screen.findByText("starrocks-r1")).toBeInTheDocument();
    expect(screen.getByTestId("engine-badge-starrocks-r1")).toHaveTextContent("StarRocks");
    expect(screen.getByTestId("connection-card-starrocks-r1").querySelector(".pl-connection-engine-icon")).not.toBeNull();
    expect(screen.getByText("10.0.0.9:9030")).toBeInTheDocument();
    const card = screen.getByTestId("connection-card-starrocks-r1");
    expect(card).not.toHaveTextContent("预期只读");
    expect(within(card).queryByTestId("connection-readonly-starrocks-r1")).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent("Read-only expected");
  });

  it("REQ-0191 E1: SQLite card shows the fixed「预期只读」status even in the safe state", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "sqlite-ro",
          driver: "sqlite",
          engine: "sqlite",
          wireProtocol: "unknown",
          readOnlyExpected: true,
          database: "data/sqlite-demo-fixture.sqlite",
          schemas: ["main"],
          enabledTables: []
        }
      ],
      tables: []
    });

    renderOverview();

    const card = await screen.findByTestId("connection-card-sqlite-ro");
    const badge = within(card).getByTestId("connection-readonly-sqlite-ro");
    expect(badge).toHaveTextContent("预期只读");
    expect(badge.className).toContain("pl-connection-readonly-status--safe");
  });

  it("shows localized status for non-read-only connection metadata", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "write-risk-db",
          driver: "mysql",
          readOnlyExpected: false,
          passwordSource: "inline",
          host: "127.0.0.1",
          port: "3306",
          database: "demo",
          schemas: ["demo"],
          enabledTables: ["demo.orders"]
        }
      ],
      tables: [sourceSummary("orders", "demo")]
    });

    renderOverview();

    const card = await screen.findByTestId("connection-card-write-risk-db");
    expect(card).toHaveTextContent("未声明只读");
    expect(card).not.toHaveTextContent("Write-risk");
    expect(within(card).getByTestId("connection-readonly-write-risk-db")).toHaveAttribute(
      "title",
      "来自 ktx.yaml 的 readonly 标记；真实只读能力由数据库账号权限保证。"
    );
    // M44: the credential source is no longer surfaced per card; only Host/Database
    // remain in the KeyValue grid.
    expect(within(card).queryByText("inline")).not.toBeInTheDocument();
    expect(within(card).queryByText("凭据：inline")).not.toBeInTheDocument();
    expect(within(card).queryByText("凭据来源")).not.toBeInTheDocument();
    expect(within(card).queryByText("配置文件")).not.toBeInTheDocument();
  });

  it("keeps the overview layout stable with no connections", async () => {
    stubOverviewFetch({ connections: [], tables: [] });
    renderOverview();

    expect(await screen.findByTestId("connections-empty-state")).toHaveTextContent("还没有接入数据库。");
    expect(screen.getByTestId("create-connection-empty-btn")).toHaveTextContent("新建连接");
    expect(screen.getByTestId("create-connection-btn")).toHaveTextContent("新建连接");
    expect(screen.getByTestId("create-connection-empty-btn")).toHaveClass("pl-btn--primary");
    expect(screen.getByText("数据连接")).toBeInTheDocument();
    expect(screen.getByText("已发现的表")).toBeInTheDocument();
  });

  it("opens Create Connection drawer from the header CTA", async () => {
    stubOverviewFetch();
    renderOverview();

    fireEvent.click(await screen.findByTestId("create-connection-btn"));
    expect(await screen.findByTestId("create-connection-drawer")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "新建连接" })).toBeInTheDocument();
  });

  it("SC-13 PageHeader 唯一实心 primary 仍为新建连接；编辑连接不是 primary", async () => {
    stubOverviewFetch();
    renderOverview();

    const createBtn = await screen.findByTestId("create-connection-btn");
    expect(createBtn).toHaveClass("pl-btn--primary");
    expect(createBtn).toHaveTextContent("新建连接");
    expect(screen.getByTestId("start-onboarding-assistant-btn")).not.toHaveClass("pl-btn--primary");

    fireEvent.click(await screen.findByTestId("connection-more-mysql-aliyun"));
    const editBtn = await screen.findByTestId("edit-connection-mysql-aliyun");
    expect(editBtn).toHaveTextContent("编辑连接");
    expect(editBtn).not.toHaveClass("pl-btn--primary");
    expect(editBtn).toHaveClass("pl-row-action-link");
  });

  it("shows project API errors", async () => {
    stubOverviewFetch({ projectError: true });
    renderOverview();

    // Spec 174: project failure stays inside the connection-list region with a retry.
    expect(await screen.findByText("连接列表加载失败：project unavailable")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "连接概览" })).toBeInTheDocument();
    expect(screen.getByTestId("async-region-retry")).toBeInTheDocument();
  });

  it("M44: keeps the header compact (no project-root context, no pill badge)", async () => {
    stubOverviewFetch({ ktxAvailable: false });
    renderOverview();

    const header = await screen.findByTestId("page-header");
    expect(header.querySelector(".pl-page-header-badges")).toBeNull();
    expect(header).toHaveTextContent("查看已接入的数据库，确认能否连上，并选择可以查询的表。");
    expect(within(header).queryByText("工作目录：")).not.toBeInTheDocument();
    expect(within(header).queryByText("/tmp/project-lucy")).not.toBeInTheDocument();
    expect(within(header).queryByText("KTX 不可用")).not.toBeInTheDocument();
    expect(within(header).queryByTestId("page-header-badge-root")).not.toBeInTheDocument();
  });

  it("M17: keeps the header compact (no connection count, no KTX badge, no big description card)", async () => {
    stubOverviewFetch();
    renderOverview();

    expect(await screen.findByRole("heading", { name: "连接概览" })).toBeInTheDocument();
    expect(screen.queryByText("1 个连接")).not.toBeInTheDocument();
    expect(screen.queryByText("KTX 可用")).not.toBeInTheDocument();
    expect(
      screen.queryByText("连接配置来自当前项目，不在 WebUI 中直接编辑凭据。")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("配置来源：ktx.yaml。凭据不在 WebUI 中编辑。")
    ).not.toBeInTheDocument();
    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    const kv = within(card).getByTestId("connection-kv-mysql-aliyun");
    expect(within(kv).getByText("地址：")).toBeInTheDocument();
    expect(within(kv).getByText("数据库：")).toBeInTheDocument();
    // M44: ktx.yaml and credential source no longer surface per card.
    expect(within(card).queryByText("配置文件")).not.toBeInTheDocument();
    expect(within(card).queryByText("凭据来源")).not.toBeInTheDocument();
    expect(within(card).queryByText("ktx.yaml")).not.toBeInTheDocument();
    expect(within(card).queryByText("配置：ktx.yaml")).not.toBeInTheDocument();
    expect(within(card).queryByText("凭据：file")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上传 Schema Manifest" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上传 YAML" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "刷新本地目录" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "测试连接" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新加载资产" })).not.toBeInTheDocument();
  });

  it("renders 删除连接 on each connection card footer", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")]
    });
    renderOverview();

    const button = await screen.findByTestId("delete-connection-mysql-aliyun");
    expect(button).toHaveTextContent("删除连接");
    expect(button).toHaveClass("pl-row-action-link--danger");
    expect(button).not.toHaveClass("pl-btn--secondary");
    expect(button).not.toHaveClass("pl-btn--primary");
  });

  it("renders 移除 Schema button for each schema row in the mysql-aliyun card", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")]
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(card.querySelector("[data-testid='remove-schema-mysql-aliyun-dataforai']")).not.toBeNull();
    expect(
      card.querySelector("[data-testid='remove-schema-mysql-aliyun-dataforai']")?.textContent
    ).toBe("移除 Schema");
    expect(
      card.querySelector("[data-testid='remove-schema-mysql-aliyun-dataforai']")
    ).toHaveClass("pl-row-action-link--danger");
  });

  it("closes the schema more menu after the pointer leaves", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai", "crm"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")]
    });
    renderOverview();

    const dataforaiMenu = await screen.findByTestId("schema-more-mysql-aliyun-dataforai");
    const crmMenu = screen.getByTestId("schema-more-mysql-aliyun-crm");
    const dataforaiSummary = dataforaiMenu.querySelector("summary");
    const crmSummary = crmMenu.querySelector("summary");
    expect(dataforaiSummary).not.toBeNull();
    expect(crmSummary).not.toBeNull();
    expect(dataforaiMenu).not.toHaveAttribute("open");

    fireEvent.click(dataforaiSummary!);
    expect(dataforaiMenu).toHaveAttribute("open");

    fireEvent.mouseLeave(dataforaiMenu!);
    fireEvent.mouseEnter(dataforaiMenu!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(dataforaiMenu).toHaveAttribute("open");

    fireEvent.mouseLeave(dataforaiMenu!);
    await waitFor(() => {
      expect(dataforaiMenu).not.toHaveAttribute("open");
    });

    fireEvent.click(dataforaiSummary!);
    expect(dataforaiMenu).toHaveAttribute("open");
    fireEvent.click(crmSummary!);
    expect(crmMenu).toHaveAttribute("open");
    expect(dataforaiMenu).not.toHaveAttribute("open");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(crmMenu).not.toHaveAttribute("open");

    fireEvent.click(crmSummary!);
    expect(crmMenu).toHaveAttribute("open");
    fireEvent.pointerDown(document.body);
    expect(crmMenu).not.toHaveAttribute("open");

    fireEvent.click(dataforaiSummary!);
    expect(dataforaiMenu).toHaveAttribute("open");
    fireEvent.click(screen.getByTestId("download-manifest-mysql-aliyun-dataforai"));
    expect(dataforaiMenu).not.toHaveAttribute("open");
  });

  it("closes the connection more menu on an outside click, Escape, and menu actions", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        },
        {
          id: "demo-mysql",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: []
        }
      ],
      tables: [sourceSummary("superstore_orders")]
    });
    renderOverview();

    const aliyun = await screen.findByTestId("connection-more-mysql-aliyun");
    const demo = screen.getByTestId("connection-more-demo-mysql");
    const aliyunSummary = aliyun.querySelector("summary");
    const demoSummary = demo.querySelector("summary");
    expect(aliyunSummary).not.toBeNull();
    expect(demoSummary).not.toBeNull();
    expect(aliyun).not.toHaveAttribute("open");

    fireEvent.click(aliyunSummary!);
    expect(aliyun).toHaveAttribute("open");
    fireEvent.pointerDown(document.body);
    expect(aliyun).not.toHaveAttribute("open");

    fireEvent.click(aliyunSummary!);
    expect(aliyun).toHaveAttribute("open");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(aliyun).not.toHaveAttribute("open");

    fireEvent.click(aliyunSummary!);
    fireEvent.click(demoSummary!);
    expect(demo).toHaveAttribute("open");
    expect(aliyun).not.toHaveAttribute("open");

    fireEvent.click(aliyunSummary!);
    expect(aliyun).toHaveAttribute("open");
    expect(demo).not.toHaveAttribute("open");
    const schemaMenu = screen.getByTestId("schema-more-mysql-aliyun-dataforai");
    const schemaSummary = schemaMenu.querySelector("summary");
    expect(schemaSummary).not.toBeNull();
    fireEvent.click(schemaSummary!);
    expect(schemaMenu).toHaveAttribute("open");
    expect(aliyun).not.toHaveAttribute("open");

    fireEvent.click(aliyunSummary!);
    expect(aliyun).toHaveAttribute("open");
    expect(schemaMenu).not.toHaveAttribute("open");
    fireEvent.mouseLeave(aliyun);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(aliyun).toHaveAttribute("open");

    fireEvent.pointerDown(within(aliyun).getByText(/向数据库查看现在有哪些/));
    expect(aliyun).toHaveAttribute("open");

    fireEvent.click(within(aliyun).getByTestId("delete-connection-mysql-aliyun"));
    expect(aliyun).not.toHaveAttribute("open");
    expect(await screen.findByTestId("delete-connection-drawer")).toBeInTheDocument();
  });

  it("SC-5/SC-6: connection more menu refreshes local YAML without calling it 同步配置变更", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsResponse: { runs: [], last: null, lastByConnection: {} }
    });
    renderOverview();

    expect(
      await screen.findByTestId("catalog-reload-mysql-aliyun")
    ).toHaveTextContent("刷新本地目录");
    expect(screen.getByTestId("catalog-reload-mysql-aliyun")).toHaveAttribute(
      "title",
      "重新读取本机 YAML，不连接数据库。"
    );
    expect(screen.queryByText(/触发 Ingest/)).not.toBeInTheDocument();
    expect(screen.queryByText(/重新扫描/)).not.toBeInTheDocument();
  });

  it("renders one compact catalog status line from the catalog-reloads sidecar", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsResponse: {
        runs: [
          {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "mysql-aliyun",
            connectionIds: ["mysql-aliyun"],
            connections: 1,
            configuredSchemas: 1,
            manifestSchemas: 1,
            tables: 4,
            enabledTables: 4,
            warnings: [],
            source: "static-yaml"
          }
        ],
        last: {
          id: "rel_20260729_103000_001",
          status: "success",
          startedAt: "2026-07-29T02:30:00.000Z",
          finishedAt: "2026-07-29T02:30:00.045Z",
          durationMs: 45,
          requestedConnectionId: "mysql-aliyun",
          connectionIds: ["mysql-aliyun"],
          connections: 1,
          configuredSchemas: 1,
          manifestSchemas: 1,
          tables: 4,
          enabledTables: 4,
          warnings: [],
          source: "static-yaml"
        },
        lastByConnection: {
          "mysql-aliyun": {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "mysql-aliyun",
            connectionIds: ["mysql-aliyun"],
            connections: 1,
            configuredSchemas: 1,
            manifestSchemas: 1,
            tables: 4,
            enabledTables: 4,
            warnings: [],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    // M44: success state lives in the header-right refresh timestamp only;
    // the body no longer renders `本地目录已刷新 ... 已完成 ... 4 张表`.
    const headerTimestamp = within(card).getByTestId("connection-last-reload-mysql-aliyun");
    expect(headerTimestamp).toHaveTextContent("上次刷新：");
    expect(headerTimestamp).toHaveTextContent("2026-07-29 10:30");
    expect(headerTimestamp).toHaveAttribute(
      "title",
      expect.stringContaining("2026-07-29T02:30:00.000Z")
    );
    expect(headerTimestamp).toHaveAttribute(
      "title",
      expect.stringContaining("不会连接数据库")
    );
    expect(within(card).queryByTestId("catalog-reload-status-mysql-aliyun")).not.toBeInTheDocument();
    expect(within(card).queryByText("本地目录已刷新")).not.toBeInTheDocument();
    expect(within(card).queryByText("已完成")).not.toBeInTheDocument();
    expect(within(card).queryByText("4 张表")).not.toBeInTheDocument();
    expect(screen.queryByTestId("catalog-last-run")).not.toBeInTheDocument();
    expect(within(card).queryByText("尚未读取最新本地 YAML")).not.toBeInTheDocument();
  });

  it("M24: renders card-local reload status, Schema context, and inline missing Manifest diagnostics", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "demo-mysql",
          driver: "mysql",
          host: "demo-db",
          port: "3306",
          database: "dataforai",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [
        { ...sourceSummary("superstore_orders"), conn: "demo-mysql", schema: "dataforai" },
        { ...sourceSummary("customers"), conn: "demo-mysql", schema: "dataforai" },
        { ...sourceSummary("orders"), conn: "demo-mysql", schema: "dataforai" }
      ],
      catalogReloadsResponse: {
        runs: [],
        last: {
          id: "rel_20260729_103000_001",
          status: "success",
          startedAt: "2026-07-29T02:30:00.000Z",
          finishedAt: "2026-07-29T02:30:00.045Z",
          durationMs: 45,
          requestedConnectionId: "demo-mysql",
          connectionIds: ["demo-mysql"],
          connections: 1,
          configuredSchemas: 2,
          manifestSchemas: 1,
          tables: 3,
          enabledTables: 1,
          warnings: [
            {
              code: "SCHEMA_MANIFEST_MISSING",
              connectionId: "demo-mysql",
              schema: "openclaw_db",
              filePath: "semantic-layer/demo-mysql/_schema/openclaw_db.yaml",
              message: "openclaw_db manifest missing"
            }
          ],
          source: "static-yaml"
        },
        lastByConnection: {
          "demo-mysql": {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "demo-mysql",
            connectionIds: ["demo-mysql"],
            connections: 1,
            configuredSchemas: 2,
            manifestSchemas: 1,
            tables: 3,
            enabledTables: 1,
            warnings: [
              {
                code: "SCHEMA_MANIFEST_MISSING",
                connectionId: "demo-mysql",
                schema: "openclaw_db",
                filePath: "semantic-layer/demo-mysql/_schema/openclaw_db.yaml",
                message: "openclaw_db manifest missing"
              }
            ],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-demo-mysql");
    const kv = within(card).getByTestId("connection-kv-demo-mysql");
    expect(within(kv).getByText("地址：")).toBeInTheDocument();
    expect(within(kv).getByText("数据库：")).toBeInTheDocument();
    expect(within(card).queryByText("配置文件")).not.toBeInTheDocument();
    expect(within(card).queryByText("凭据来源")).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent("配置：ktx.yaml");
    expect(card).not.toHaveTextContent("配置来源：ktx.yaml。凭据不在 WebUI 中编辑。");
    // M44: success status now lives in the header-right refresh timestamp;
    // the body no longer renders `pl-catalog-reload-status` while a Banner
    // would otherwise be hidden. Healthy status surfaces as `配置同步：<ts>`.
    const headerTimestamp = within(card).getByTestId("connection-last-reload-demo-mysql");
    expect(headerTimestamp).toHaveTextContent("上次刷新：");
    expect(within(card).queryByTestId("catalog-reload-status-demo-mysql")).not.toBeInTheDocument();
    expect(within(card).getByTestId("catalog-reload-demo-mysql")).toHaveTextContent("刷新本地目录");

    const table = within(card).getByTestId("schema-asset-table-demo-mysql");
    expect(within(card).queryByText("关联 Schema 资产列表")).not.toBeInTheDocument();
    expect(within(card).getByRole("columnheader", { name: "Manifest 状态" })).toBeInTheDocument();
    expect(within(card).getByTestId("schema-asset-status-demo-mysql-openclaw_db")).toHaveTextContent(
      "缺失 Manifest"
    );
    expect(within(card).getByTestId("schema-row-demo-mysql-openclaw_db")).toHaveTextContent("0 张表");
    expect(within(card).getByTestId("schema-enabled-count-demo-mysql-openclaw_db")).toHaveTextContent("0 张表");
    expect(within(card).queryByTestId("catalog-reload-warning-demo-mysql-openclaw_db")).not.toBeInTheDocument();
    const detailsButton = within(card).getByTestId("catalog-reload-warning-toggle-demo-mysql-openclaw_db");
    expect(detailsButton).toHaveTextContent("查看详情");
    expect(detailsButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(detailsButton);
    expect(detailsButton).toHaveTextContent("收起详情");
    expect(detailsButton).toHaveAttribute("aria-expanded", "true");
    const warning = within(card).getByTestId("catalog-reload-warning-demo-mysql-openclaw_db");
    expect(table).toContainElement(warning);
    expect(warning).toHaveTextContent("缺少 Manifest：openclaw_db");
    expect(warning).toHaveTextContent("semantic-layer/demo-mysql/_schema/openclaw_db.yaml");

    const collapseButton = within(warning).getByRole("button", { name: "收起详情" });
    expect(collapseButton).toHaveClass("pl-btn", "pl-btn--ghost", "pl-btn--sm");
    const copyButton = within(warning).getByRole("button", { name: "复制路径" });
    expect(copyButton).toHaveClass("pl-btn", "pl-btn--ghost", "pl-btn--sm");
    const recheckButton = within(warning).getByTestId("catalog-reload-recheck-demo-mysql-openclaw_db");
    expect(recheckButton).toHaveClass("pl-btn", "pl-btn--secondary", "pl-btn--sm");
    expect(recheckButton).toHaveTextContent("重新检查");
    expect(warning).toHaveTextContent("missing_manifest");
    expect(warning).toHaveTextContent("同步配置变更只读取本地 YAML，不会连接数据库。");
    expect(screen.queryByText("有提示")).not.toBeInTheDocument();
  });

  it("never-run: surfaces the refresh warning banner and hides the legacy muted status row", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsResponse: { runs: [], last: null, lastByConnection: {} }
    });
    renderOverview();

    const banner = await screen.findByTestId("connection-refresh-warning-mysql-aliyun");
    expect(banner).toHaveTextContent("尚未刷新本地目录：添加或更新表结构后，点刷新即可看到最新内容。");
    // M44: when a Banner is shown, the body no longer renders the legacy
    // `本地目录未刷新 · 尚未读取本地 YAML` muted status row.
    expect(within(banner).getByTestId("connection-refresh-warning-action-mysql-aliyun")).toHaveTextContent(
      "刷新本地目录"
    );
    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(within(card).queryByTestId("catalog-reload-status-mysql-aliyun")).not.toBeInTheDocument();
    expect(within(card).queryByText("尚未读取本地 YAML")).not.toBeInTheDocument();
    expect(within(card).queryByTestId("connection-last-reload-mysql-aliyun")).not.toBeInTheDocument();
  });

  it("M44: surfaces an amber refresh warning banner with 刷新本地目录 for never-run connections", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsResponse: { runs: [], last: null, lastByConnection: {} }
    });
    renderOverview();

    const banner = await screen.findByTestId("connection-refresh-warning-mysql-aliyun");
    expect(banner).toHaveTextContent("尚未刷新本地目录：添加或更新表结构后，点刷新即可看到最新内容。");
    expect(banner).toHaveClass("pl-connection-refresh-warning");
    const refreshAction = within(banner).getByTestId("connection-refresh-warning-action-mysql-aliyun");
    expect(refreshAction).toHaveTextContent("刷新本地目录");
    expect(refreshAction.textContent ?? "").not.toMatch(/[↗→]/);
    expect(refreshAction).toHaveClass("pl-btn--ghost");
    expect(refreshAction).not.toHaveClass("pl-btn--primary");
    expect(screen.queryByText("Catalog 状态")).not.toBeInTheDocument();
    assertNoForbiddenTerms(document.body);
  });

  it("M44: does not show never-run warnings while catalog reload history is still loading", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsPending: true
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(within(card).queryByTestId("connection-refresh-warning-mysql-aliyun")).not.toBeInTheDocument();
    expect(within(card).getByTestId("catalog-reload-status-mysql-aliyun")).toHaveTextContent(
      "正在读取刷新状态..."
    );
    expect(screen.queryByText("Catalog 状态")).not.toBeInTheDocument();
  });

  it("M44: does not show never-run warnings when catalog reload history fails to load", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsError: "reload history unavailable"
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(within(card).queryByTestId("connection-refresh-warning-mysql-aliyun")).not.toBeInTheDocument();
    expect(within(card).getByTestId("catalog-reload-status-mysql-aliyun")).toHaveTextContent(
      "刷新状态加载失败"
    );
    expect(screen.queryByText("Catalog 状态")).not.toBeInTheDocument();
  });

	  it("M44: hides the refresh warning and warning tone once a successful catalog run exists", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsResponse: {
        runs: [],
        last: {
          id: "rel_20260729_103000_001",
          status: "success",
          startedAt: "2026-07-29T02:30:00.000Z",
          finishedAt: "2026-07-29T02:30:00.045Z",
          durationMs: 45,
          requestedConnectionId: "mysql-aliyun",
          connectionIds: ["mysql-aliyun"],
          connections: 1,
          configuredSchemas: 1,
          manifestSchemas: 1,
          tables: 1,
          enabledTables: 1,
          warnings: [],
          source: "static-yaml"
        },
        lastByConnection: {
          "mysql-aliyun": {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "mysql-aliyun",
            connectionIds: ["mysql-aliyun"],
            connections: 1,
            configuredSchemas: 1,
            manifestSchemas: 1,
            tables: 1,
            enabledTables: 1,
            warnings: [],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    expect(
      screen.queryByTestId("connection-refresh-warning-mysql-aliyun")
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Catalog 状态")).not.toBeInTheDocument();
	  });

	  it("M44: surfaces a footer alert when manual catalog reload fails", async () => {
	    stubOverviewFetch({
	      catalogReloadPostError: "local YAML scan failed",
	      catalogReloadsResponse: {
	        runs: [],
	        last: {
	          id: "rel_20260729_103000_001",
	          status: "success",
	          startedAt: "2026-07-29T02:30:00.000Z",
	          finishedAt: "2026-07-29T02:30:00.045Z",
	          durationMs: 45,
	          requestedConnectionId: "mysql-aliyun",
	          connectionIds: ["mysql-aliyun"],
	          connections: 1,
	          configuredSchemas: 1,
	          manifestSchemas: 1,
	          tables: 1,
	          enabledTables: 1,
	          warnings: [],
	          source: "static-yaml"
	        },
	        lastByConnection: {
	          "mysql-aliyun": {
	            id: "rel_20260729_103000_001",
	            status: "success",
	            startedAt: "2026-07-29T02:30:00.000Z",
	            finishedAt: "2026-07-29T02:30:00.045Z",
	            durationMs: 45,
	            requestedConnectionId: "mysql-aliyun",
	            connectionIds: ["mysql-aliyun"],
	            connections: 1,
	            configuredSchemas: 1,
	            manifestSchemas: 1,
	            tables: 1,
	            enabledTables: 1,
	            warnings: [],
	            source: "static-yaml"
	          }
	        }
	      }
	    });
	    renderOverview();

	    const card = await screen.findByTestId("connection-card-mysql-aliyun");
	    fireEvent.click(within(card).getByTestId("catalog-reload-mysql-aliyun"));

	    const status = await within(card).findByTestId("catalog-reload-status-mysql-aliyun");
	    expect(status).toHaveAttribute("role", "alert");
	    expect(status).toHaveTextContent("刷新失败");
	    expect(status).toHaveTextContent("local YAML scan failed");
	  });

	  it("M44: long Host values render with overflow defenses and full value as title", async () => {
    const longHost = "rm-very-long-cluster-name-shanghai-1.cluster-abcdefghi.rds.aliyuncs.com";
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          host: longHost,
          port: "3306",
          database: "data_agent_poc",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"],
          passwordSource: "file"
        }
      ],
      tables: [sourceSummary("superstore_orders")],
      catalogReloadsResponse: { runs: [], last: null, lastByConnection: {} }
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(card.textContent ?? "").toContain(longHost);
    const hostNode = card.querySelector("code.pl-connection-kv-host");
    expect(hostNode).not.toBeNull();
    expect(hostNode).toHaveTextContent(`${longHost}:3306`);
    expect(hostNode).toHaveAttribute("title", `${longHost}:3306`);
    expect(hostNode).toHaveAttribute("dir", "ltr");
    expect(hostNode).toHaveClass("notranslate");
    expect(hostNode!.closest("[translate='no']")).not.toBeNull();
    const kvHost = hostNode!.closest(".pl-connection-kv");
    expect(kvHost).not.toBeNull();
    const dbNodes = Array.from(card.querySelectorAll("dd code"));
    const dbNode = dbNodes.find((node) => node.textContent === "data_agent_poc");
    expect(dbNode).toBeDefined();
    expect(dbNode).toHaveAttribute("dir", "ltr");
    expect(dbNode).toHaveClass("notranslate");
    expect(dbNode!.closest("[translate='no']")).not.toBeNull();
  });

  it("SC-2/SC-3/SC-4/SC-5/SC-7: card actions are 添加 Schema and 更多", async () => {
    stubOverviewFetch();
    renderOverview();

    const card = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(card.querySelector(".pl-connection-card-footer")).toBeNull();
    expect(within(card).getByTestId("connection-schema-toolbar-mysql-aliyun")).toBeInTheDocument();
    const addSchema = within(card).getByTestId("add-schema-mysql-aliyun");
    expect(addSchema).toHaveTextContent("添加 Schema");
    expect(addSchema).toHaveClass("pl-btn--secondary");
    expect(within(card).queryByRole("button", { name: "+ 添加 Schema" })).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "继续向导" })).not.toBeInTheDocument();

    const progress = within(card).getByTestId("resume-assistant-mysql-aliyun");
    expect(progress).toHaveTextContent(/^接入进度 · 第 \d 步$/);
    expect(progress).toHaveAttribute("aria-label", expect.stringMatching(/^继续向导，接入进度 · 第 \d 步$/));
    expect(progress).not.toHaveClass("pl-btn--secondary");

    const more = within(card).getByTestId("connection-more-mysql-aliyun");
    expect(within(more).getByText("更多")).toHaveAttribute("aria-label", "更多连接操作：mysql-aliyun");
    const menuText = more.textContent ?? "";
    const liveAt = menuText.indexOf("重新拉取库内目录");
    const localAt = menuText.indexOf("刷新本地目录");
    const deleteAt = menuText.indexOf("删除连接");
    expect(liveAt).toBeGreaterThanOrEqual(0);
    expect(localAt).toBeGreaterThan(liveAt);
    expect(deleteAt).toBeGreaterThan(localAt);
    expect(more.querySelector("[role='separator']")).not.toBeNull();
    const normalized = (more.textContent ?? "").replace(/\s+/g, "");
    expect(normalized).toContain("向数据库查看现在有哪些Schema和多少张表。");
    expect(normalized).toContain("重新读取本机已保存的表结构说明，不会连接数据库。");
    const deleteButton = within(more).getByTestId("delete-connection-mysql-aliyun");
    expect(deleteButton).toHaveClass("pl-row-action-link--danger");
    expect(deleteButton).not.toHaveClass("pl-btn--secondary");
    expect(within(card).queryByRole("button", { name: "同步配置变更" })).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "上传 Schema Manifest" })).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "测试连接" })).not.toBeInTheDocument();
    expect(within(card).getByRole("columnheader", { name: "操作" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上传语义包" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上传资产包" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "下载当前全量资产包" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("semantic-asset-export-panel")).not.toBeInTheDocument();
    expect(screen.queryByTestId("connections-export-hint")).not.toBeInTheDocument();
    expect(screen.queryByText("下载当前全量资产包")).not.toBeInTheDocument();

    cleanup();
    localStorage.setItem("lucy_setup_draft_mysql-aliyun", JSON.stringify({ step: 6 }));
    stubOverviewFetch();
    renderOverview();
    const ready = await screen.findByTestId("connection-card-mysql-aliyun");
    expect(within(ready).queryByTestId("resume-assistant-mysql-aliyun")).not.toBeInTheDocument();
    expect(within(ready).queryByText(/接入进度/)).not.toBeInTheDocument();
    expect(within(ready).queryByRole("button", { name: "继续向导" })).not.toBeInTheDocument();
    localStorage.removeItem("lucy_setup_draft_mysql-aliyun");
  });

  it("M21: missing-manifest row says 缺失 Manifest and shows the 上传 Manifest row action", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "demo-mysql",
          driver: "mysql",
          schemas: ["openclaw_db"],
          enabledTables: []
        }
      ],
      tables: [],
      catalogReloadsResponse: {
        runs: [],
        last: null,
        lastByConnection: {
          "demo-mysql": {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "demo-mysql",
            connectionIds: ["demo-mysql"],
            connections: 1,
            configuredSchemas: 1,
            manifestSchemas: 0,
            tables: 0,
            enabledTables: 0,
            warnings: [
              {
                code: "SCHEMA_MANIFEST_MISSING",
                connectionId: "demo-mysql",
                schema: "openclaw_db",
                filePath: "semantic-layer/demo-mysql/_schema/openclaw_db.yaml",
                message: "openclaw_db manifest missing"
              }
            ],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    expect(
      await screen.findByTestId("schema-asset-status-demo-mysql-openclaw_db")
    ).toHaveTextContent("缺失 Manifest");
    expectReadStructureRow("demo-mysql", "openclaw_db");
    const uploadBtn = await screen.findByTestId("upload-yaml-demo-mysql-openclaw_db");
    expect(uploadBtn).toHaveTextContent("上传 Manifest");
    expect(uploadBtn).toHaveClass("pl-row-action-link");
    expect(uploadBtn).toHaveClass("notranslate");
    expect(uploadBtn).toHaveAttribute("translate", "no");
    expect(uploadBtn).not.toHaveClass(
      "pl-btn",
      "pl-btn--ghost",
      "pl-btn--primary",
      "pl-btn--secondary"
    );
    fireEvent.click(uploadBtn);
    const drawer = await screen.findByTestId("catalog-asset-upload-drawer");
    expect(
      screen.getByRole("heading", { name: /上传 openclaw_db 的 Schema Manifest/ })
    ).toBeInTheDocument();
    expect(screen.queryByTestId("catalog-asset-upload-schema")).not.toBeInTheDocument();
    const more = uploadBtn.closest("details");
    expect(more).not.toBeNull();
    expect(more).not.toHaveAttribute("open");
    expect(drawer.closest("details")).toBeNull();
    expect(drawer.parentElement).toHaveClass("pl-page-stack");
  });

  it("M21: uses 缺失 Manifest (capital M) for missing manifest rows and exposes no machine-translation artifacts", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders", "dataforai")],
      catalogReloadsResponse: {
        runs: [],
        last: null,
        lastByConnection: {
          "mysql-aliyun": {
            id: "rel_20260729_103000_001",
            status: "success",
            startedAt: "2026-07-29T02:30:00.000Z",
            finishedAt: "2026-07-29T02:30:00.045Z",
            durationMs: 45,
            requestedConnectionId: "mysql-aliyun",
            connectionIds: ["mysql-aliyun"],
            connections: 1,
            configuredSchemas: 2,
            manifestSchemas: 1,
            tables: 1,
            enabledTables: 1,
            warnings: [
              {
                code: "SCHEMA_MANIFEST_MISSING",
                connectionId: "mysql-aliyun",
                schema: "openclaw_db",
                filePath: "semantic-layer/mysql-aliyun/_schema/openclaw_db.yaml",
                message: "openclaw_db manifest missing"
              }
            ],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    const status = await screen.findByTestId("schema-asset-status-mysql-aliyun-openclaw_db");
    expect(status).toHaveTextContent("缺失 Manifest");
    expect(status).toHaveClass("notranslate");
    expect(status).toHaveAttribute("translate", "no");
    expect(status).not.toHaveTextContent("缺失 manifest");
    expect(screen.queryByText("财政部舱单")).not.toBeInTheDocument();
    expect(screen.queryByText("模式清单")).not.toBeInTheDocument();
    assertNoForbiddenTerms(document.body);
  });

  it("uses 缺失 Manifest when local tables are empty even without a sync warning", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "starrocks-r1",
          driver: "mysql",
          schemas: ["demo_finance", "meta"],
          enabledTables: ["demo_finance.ceo_metric_snapshot"]
        }
      ],
      tables: [],
      catalogReloadsResponse: {
        runs: [],
        last: null,
        lastByConnection: {
          "starrocks-r1": {
            id: "rel_20260806_000001",
            status: "success",
            startedAt: "2026-08-06T02:00:00.000Z",
            finishedAt: "2026-08-06T02:00:00.040Z",
            durationMs: 40,
            requestedConnectionId: "starrocks-r1",
            connectionIds: ["starrocks-r1"],
            connections: 1,
            configuredSchemas: 2,
            manifestSchemas: 0,
            tables: 0,
            enabledTables: 1,
            warnings: [],
            source: "static-yaml"
          }
        }
      }
    });
    renderOverview();

    const financeStatus = await screen.findByTestId("schema-asset-status-starrocks-r1-demo_finance");
    expect(financeStatus).toHaveTextContent("缺失 Manifest");
    expect(financeStatus).toHaveAttribute("data-tone", "warning");
    expect(financeStatus).toHaveClass("bg-warning-soft");
    expect(screen.getByTestId("schema-row-starrocks-r1-demo_finance")).toHaveAttribute("data-tone", "warning");
    expectReadStructureRow("starrocks-r1", "demo_finance");

    const metaStatus = screen.getByTestId("schema-asset-status-starrocks-r1-meta");
    expect(metaStatus).toHaveTextContent("缺失 Manifest");
    expect(metaStatus).not.toHaveTextContent("未发现本地 Manifest");
    expect(screen.queryByText("未发现本地 Manifest")).not.toBeInTheDocument();
  });

  it("SC-9: a schema that cannot be read from the database still offers 上传 Manifest on the row", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "sqlite-main",
          driver: "sqlite",
          engine: "sqlite",
          wireProtocol: "unknown",
          schemas: ["main"],
          enabledTables: []
        }
      ],
      tables: [],
      catalogReloadsResponse: {
        runs: [],
        last: null,
        lastByConnection: {}
      }
    });
    renderOverview();
    const row = await screen.findByTestId("schema-row-sqlite-main-main");
    // REQ-0191 SC-05 — SQLite rows now expose「从数据库读取表结构」 alongside
    // the Manifest upload fallback.
    // REQ-0191 SC-05 — SQLite rows now expose「从数据库读取表结构」 inline, and
    // the Manifest upload fallback moves into the row's more-menu.
    expect(within(row).getByTestId("read-structure-sqlite-main-main")).toBeInTheDocument();
    const upload = within(row).getByTestId("upload-yaml-sqlite-main-main");
    expect(upload).toHaveTextContent("上传 Manifest");
  });

  it("REQ-0191 SC-03/SC-11: enables 编辑连接 for non-lucy-ops SQLite connections and completes path edit without crashing", async () => {
    const endpointBodies: Array<Record<string, unknown>> = [];
    stubOverviewFetch({
      connections: [
        {
          id: "sqlite-main",
          driver: "sqlite",
          engine: "sqlite",
          wireProtocol: "unknown",
          database: "data/app.sqlite",
          readOnlyExpected: true,
          schemas: ["main"],
          enabledTables: ["orders"]
        }
      ],
      tables: [],
      catalogReloadsResponse: {
        runs: [],
        last: null,
        lastByConnection: {}
      }
    });
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (method === "POST" && url.endsWith("/api/connections/sqlite-main/endpoint")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          endpointBodies.push(body);
          if (body.dryRun === true) {
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  diff: "--- ktx.yaml\n+++ ktx.yaml\n-    path: data/app.sqlite\n+    path: data/copy.sqlite",
                  proposedYaml: "connections:\n  sqlite-main:\n    path: data/copy.sqlite\n"
                }
              })
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                auditId: 12,
                connection: {
                  id: "sqlite-main",
                  driver: "sqlite",
                  database: "data/copy.sqlite",
                  schemas: ["main"],
                  enabledTables: ["orders"]
                },
                test: { status: "ok", message: "ok", durationMs: 8 },
                presence: { status: "ok", missingEnabledTables: [] },
                executionRuntimePending: false,
                executionRuntimeAck: true
              }
            })
          );
        }
        return baseFetch(input, init);
      })
    );
    renderOverview();
    fireEvent.click(await screen.findByTestId("connection-more-sqlite-main"));
    const editBtn = await screen.findByTestId("edit-connection-sqlite-main");
    expect(editBtn).not.toBeDisabled();
    fireEvent.click(editBtn);

    const pathInput = await screen.findByTestId("edit-connection-sqlite-path");
    expect(pathInput).toHaveValue("data/app.sqlite");
    fireEvent.change(pathInput, { target: { value: "data/copy.sqlite" } });
    fireEvent.click(screen.getByTestId("edit-connection-preview-btn"));

    await screen.findByTestId("edit-connection-preview");
    fireEvent.click(screen.getByTestId("edit-connection-confirm-btn"));

    const successPanel = await screen.findByTestId("edit-connection-success");
    expect(successPanel).toHaveTextContent("文件路径已更新并保存");
    expect(successPanel).toHaveTextContent("测试通过");
    expect(endpointBodies).toEqual([
      { path: "data/copy.sqlite", dryRun: true },
      { path: "data/copy.sqlite", dryRun: false }
    ]);
  });
});

describe("ConnectionOverview schema-row source drift explanation (UX-CONNECTIONS-005)", () => {
  // UX-CONNECTIONS-005: when a schema has zero local Manifest tables but
  // enabled_tables lists >0 entries for that schema, surface the data-source
  // discrepancy via (a) a `data-state="drift"` hook on the local-count cell
  // for CSS styling, (b) a `title` tooltip explaining the dual-source origin,
  // (c) an inline drift tag so the explanation is visible without hover, and
  // (d) `aria-describedby` for screen-reader access.

  it("marks the local-count cell as `data-state=\"drift\"` and renders an inline source-drift tag", async () => {
    stubOverviewFetch({
      // Connection declares a `demo_finance` schema with two enabled tables,
      // but `/api/sources` returns no rows for it — i.e. local Manifest read
      // returned zero for this schema. This is the canonical "drift" case.
      connections: [
        {
          id: "starrocks-r1",
          driver: "mysql",
          schemas: ["demo_finance"],
          enabledTables: ["demo_finance.ceo_metric_snapshot", "demo_finance.fct_revenue"]
        }
      ],
      tables: []
    });

    renderOverview();

    const localCount = await screen.findByTestId("schema-local-count-starrocks-r1-demo_finance");
    expect(localCount).toHaveAttribute("data-state", "drift");
    expect(localCount).toHaveTextContent("0 张表");
    expect(localCount).toHaveAttribute(
      "title",
      expect.stringContaining("enabled_tables 已配置")
    );
    expect(localCount).toHaveAttribute(
      "aria-describedby",
      "schema-source-drift-hint-starrocks-r1-demo_finance"
    );

    const driftTag = screen.getByTestId("schema-source-drift-tag-starrocks-r1-demo_finance");
    expect(driftTag).toHaveTextContent("· 来源：enabled_tables");
    expect(driftTag).toHaveClass("pl-schema-asset-source-drift-tag");

    // Enabled-count cell must still report the real number, not collapse to 0.
    const enabledCount = screen.getByTestId("schema-enabled-count-starrocks-r1-demo_finance");
    expect(enabledCount).toHaveTextContent("2 张表");
  });

  it("does NOT mark the local-count cell as drift when both sources agree", async () => {
    stubOverviewFetch({
      // Both sources agree: enabled_tables has one entry, and one local
      // Manifest row exists for the same schema.
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders", "dataforai")]
    });

    renderOverview();

    const localCount = await screen.findByTestId("schema-local-count-mysql-aliyun-dataforai");
    expect(localCount).toHaveAttribute("data-state", "ok");
    expect(localCount).not.toHaveAttribute("title");
    expect(localCount).not.toHaveAttribute("aria-describedby");
    expect(
      screen.queryByTestId("schema-source-drift-tag-mysql-aliyun-dataforai")
    ).not.toBeInTheDocument();
  });
});

describe("ConnectionOverview grid visual consistency (M72)", () => {
  it("uses the shared pl-data-grid contract for Schema asset tables", async () => {
    stubOverviewFetch();
    renderOverview();

    const table = await screen.findByTestId("schema-asset-table-mysql-aliyun");
    expect(table.className).toContain("pl-data-grid");
    expect(table.className).toContain("pl-data-table");
    expect(table.className).toContain("pl-schema-asset-table");

    const localHead = within(table).getByRole("columnheader", { name: "已发现表数" });
    const enabledHead = within(table).getByRole("columnheader", { name: "已启用表数" });
    expect(localHead.className).toContain("pl-schema-asset-table-num-head");
    expect(enabledHead.className).toContain("pl-schema-asset-table-num-head");

    const localCell = await screen.findByTestId("schema-local-count-mysql-aliyun-dataforai");
    const enabledCell = await screen.findByTestId("schema-enabled-count-mysql-aliyun-dataforai");
    expect(localCell.className).toContain("pl-schema-asset-local-count");
    expect(enabledCell.className).toContain("pl-schema-asset-table-num");
  });

  it("keeps schema asset table typography and action-column width aligned with shared grid tokens", () => {
    const css = readFileSync("src/styles/primitives.css", "utf8");
    const tableRule = css.match(/\.pl-schema-asset-table td\s*\{[^}]*\}/);
    expect(tableRule).not.toBeNull();
    expect(tableRule![0]).toMatch(/py-1\.5/);
    expect(tableRule![0]).toMatch(/text-xs/);
    expect(tableRule![0]).toMatch(/font-medium/);
    expect(tableRule![0]).toMatch(/text-fg-default/);

    const codeRule = css.match(/\.pl-schema-asset-table code\s*\{[^}]*\}/);
    expect(codeRule).not.toBeNull();
    expect(codeRule![0]).toMatch(/text-xs/);
    expect(codeRule![0]).toMatch(/font-medium/);
    expect(codeRule![0]).toMatch(/text-fg-default/);
    expect(codeRule![0]).not.toMatch(/text-sm/);

    const numRule = css.match(/\.pl-schema-asset-table-num\s*\{[^}]*\}/);
    expect(numRule).not.toBeNull();
    expect(numRule![0]).toMatch(/font-normal/);
    expect(numRule![0]).toMatch(/text-fg-body/);

    // Spec 190 / REQ-0167: 库内表数列同时承载清单入口；持续感知单独一列。
    const widthOf = (className: string): number => {
      const rule = css.match(new RegExp(`\\.${className}\\s*\\{[^}]*\\}`));
      expect(rule).not.toBeNull();
      const width = rule![0].match(/width:\s*(\d+)%/);
      expect(width).not.toBeNull();
      return Number(width![1]);
    };
    const countColumns = [
      "pl-schema-asset-col-live-count",
      "pl-schema-asset-col-local-count",
      "pl-schema-asset-col-enabled-count"
    ];
    const actionWidth = widthOf("pl-schema-asset-col-action");
    for (const className of countColumns) {
      expect(widthOf(className)).toBeGreaterThan(0);
      expect(actionWidth).toBeGreaterThanOrEqual(widthOf(className));
    }
    const totalWidth =
      widthOf("pl-schema-asset-col-schema") +
      widthOf("pl-schema-asset-col-status") +
      countColumns.reduce((sum, className) => sum + widthOf(className), 0) +
      widthOf("pl-schema-asset-col-discovery") +
      actionWidth;
    expect(totalWidth).toBe(100);

    // Design System 02 / page-layout: do not hide core row actions via overflow clipping.
    const actionsRule = css.match(/\.pl-schema-asset-actions\s*\{[^}]*\}/)?.[0] ?? "";
    expect(actionsRule).toMatch(/flex-wrap/);
    expect(actionsRule).not.toMatch(/overflow-hidden/);
    expect(actionsRule).not.toMatch(/flex-nowrap/);
  });

  it("Spec 107: shows live DB table counts distinct from Manifest and enabled counts", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          host: "127.0.0.1",
          port: "3306",
          database: "dataforai",
          schemas: ["dataforai", "openclaw_db"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ]
    });
    renderOverview();

    expect(await screen.findByRole("columnheader", { name: "库内表数" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "已发现表数" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "已启用表数" })).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByTestId("live-table-list-toggle-mysql-aliyun-dataforai")).toHaveTextContent("28 张表")
    );
    expect(screen.getByTestId("live-table-list-toggle-mysql-aliyun-openclaw_db")).toHaveTextContent("9 张表");
    expect(screen.getByTestId("schema-local-count-mysql-aliyun-openclaw_db")).toHaveTextContent("0 张表");
    expect(screen.getByRole("button", { name: "重新拉取库内目录" })).toBeInTheDocument();
  });

  it("REQ-0173 T05: manual live-catalog refresh sends an abort signal and restores the action", async () => {
    stubOverviewFetch();
    renderOverview();
    const button = await screen.findByRole("button", { name: "重新拉取库内目录" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(
          ([input, init]) =>
            String(input).includes("/live-schemas?refresh=1&purpose=manual") && init?.signal instanceof AbortSignal
        )
      ).toBe(true)
    );
    // 完整结果写入既有 query key，按钮恢复可用。
    await waitFor(() => expect(screen.getByRole("button", { name: "重新拉取库内目录" })).toBeEnabled());
  });

  it("REQ-0173 T05: the manual refresh is bounded at 185 s with retryable feedback", async () => {
    vi.mocked(toast.error).mockClear();
    stubHangingRefreshFetch();
    renderOverview();
    const more = await screen.findByTestId("connection-more-mysql-aliyun");
    fireEvent.click(within(more).getByText("更多"));
    const button = await screen.findByRole("button", { name: "重新拉取库内目录" });
    await waitFor(() => expect(button).toBeEnabled());
    // Finish the deferred automatic probe before advancing the manual deadline.
    await waitFor(() =>
      expect(screen.getByTestId("live-table-list-toggle-mysql-aliyun-dataforai")).toHaveTextContent("28 张表")
    );
    vi.useFakeTimers();
    try {
      fireEvent.click(button);
      expect(screen.getByTestId("refresh-live-catalog-mysql-aliyun")).toBeDisabled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(185_000);
      });
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("重新拉取库内目录超时，请稍后重试。");
      expect(screen.getByTestId("refresh-live-catalog-mysql-aliyun")).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("REQ-0173 T05: leaving the page cancels the in-flight refresh without feedback", async () => {
    vi.mocked(toast.error).mockClear();
    stubHangingRefreshFetch();
    renderOverview();
    const button = await screen.findByRole("button", { name: "重新拉取库内目录" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "拉取库内目录..." })).toBeInTheDocument();
    // 卸载终止旧等待；晚到的中止回执被丢弃，不再触发错误反馈。
    await act(async () => {
      cleanup();
      await Promise.resolve();
    });
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it("REQ-0173 T05: a 200 error payload keeps the previous complete catalog and shows the retryable reason", async () => {
    vi.mocked(toast.error).mockClear();
    stubRefreshResponse({
      status: "error",
      connectionId: "mysql-aliyun",
      schemas: [],
      fetchedAt: "2026-08-06T00:10:00.000Z",
      cached: false,
      reason: "Access denied for database dw",
      wireProtocol: "mysql"
    });
    const client = renderOverview();
    const key = queryKeys.connectionLiveSchemas("mysql-aliyun");
    const button = await screen.findByRole("button", { name: "重新拉取库内目录" });
    await waitFor(() => expect(button).toBeEnabled());
    await waitFor(() =>
      expect((client.getQueryData(key) as { status?: string } | undefined)?.status).toBe("ok")
    );
    fireEvent.click(button);
    // 失败回执给出现有可重试反馈，按钮恢复；错误回执不覆盖完整缓存。
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("Access denied for database dw"));
    expect(screen.getByRole("button", { name: "重新拉取库内目录" })).toBeEnabled();
    const cached = client.getQueryData(key) as {
      status: string;
      schemas: Array<{ schema: string; tableCount: number }>;
    };
    expect(cached.status).toBe("ok");
    expect(cached.schemas.map((row) => `${row.schema}:${row.tableCount}`)).toContain("dataforai:28");
  });

  it("REQ-0173 T05: without previous complete data a 200 error payload is written as the error state", async () => {
    vi.mocked(toast.error).mockClear();
    stubRefreshResponse(
      {
        status: "error",
        connectionId: "mysql-aliyun",
        schemas: [],
        fetchedAt: "2026-08-06T00:11:00.000Z",
        cached: false,
        reason: "Access denied for database dw",
        wireProtocol: "mysql"
      },
      {
        liveSchemasResponse: {
          status: "error",
          connectionId: "mysql-aliyun",
          schemas: [],
          fetchedAt: "2026-08-06T00:01:00.000Z",
          cached: false,
          reason: "Catalog connection/query timed out",
          wireProtocol: "mysql"
        }
      }
    );
    const client = renderOverview();
    const key = queryKeys.connectionLiveSchemas("mysql-aliyun");
    const button = await screen.findByRole("button", { name: "重新拉取库内目录" });
    await waitFor(() => expect(button).toBeEnabled());
    await waitFor(() =>
      expect((client.getQueryData(key) as { reason?: string } | undefined)?.reason).toBe(
        "Catalog connection/query timed out"
      )
    );
    fireEvent.click(button);
    // 无完整数据时写入错误态，卡片呈现最新失败原因，操作可重试。
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("Access denied for database dw"));
    expect(screen.getByRole("button", { name: "重新拉取库内目录" })).toBeEnabled();
    const cached = client.getQueryData(key) as { status: string; reason?: string };
    expect(cached.status).toBe("error");
    expect(cached.reason).toBe("Access denied for database dw");
  });

  it("REQ-0173 T05: a response landing past the 185 s absolute bound is discarded before its timer fires", async () => {
    vi.mocked(toast.error).mockClear();
    const held = stubHeldRefreshFetch();
    let nowMs = 1_000_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    try {
      const client = renderOverview();
      const key = queryKeys.connectionLiveSchemas("mysql-aliyun");
      const button = await screen.findByRole("button", { name: "重新拉取库内目录" });
      await waitFor(() => expect(button).toBeEnabled());
      await waitFor(() =>
        expect((client.getQueryData(key) as { status?: string } | undefined)?.status).toBe("ok")
      );
      fireEvent.click(button);
      expect(screen.getByRole("button", { name: "拉取库内目录..." })).toBeDisabled();
      // 回执在绝对上限之后到达，但 185 s 定时器回调尚未被处理（真实定时器）。
      nowMs += 186_000;
      await act(async () => {
        held.resolveRefresh(
          new Response(
            JSON.stringify({
              ok: true,
              data: {
                status: "ok",
                connectionId: "mysql-aliyun",
                schemas: [{ schema: "late_schema", tableCount: 999 }],
                fetchedAt: "2026-08-06T00:15:00.000Z",
                cached: false,
                wireProtocol: "mysql"
              }
            })
          )
        );
      });
      // 晚到回执按超时反馈处理：丢弃、不写缓存、恢复可重试操作。
      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("重新拉取库内目录超时，请稍后重试。"));
      expect(screen.getByRole("button", { name: "重新拉取库内目录" })).toBeEnabled();
      const cached = client.getQueryData(key) as { schemas: Array<{ schema: string }> };
      expect(cached.schemas.map((row) => row.schema)).toContain("dataforai");
      expect(cached.schemas.map((row) => row.schema)).not.toContain("late_schema");
    } finally {
      clock.mockRestore();
    }
  });

  it("Spec 108: probes each connection on mount and shows health summary on the card", async () => {
    const fetchMock = stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          host: "127.0.0.1",
          port: "3306",
          database: "dataforai",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        },
        {
          id: "starrocks-r1",
          driver: "mysql",
          engine: "starrocks",
          host: "10.0.0.2",
          port: "9030",
          database: "ai",
          schemas: ["ai"],
          enabledTables: []
        }
      ]
    });
    renderOverview();

    const mysqlHealth = await screen.findByTestId("connection-health-mysql-aliyun");
    await waitFor(() => expect(mysqlHealth).toHaveTextContent("通"));
    expect(mysqlHealth).toHaveTextContent("42 ms");
    expect(mysqlHealth).toHaveAttribute("data-tone", "success");

    expect(await screen.findByTestId("connection-health-starrocks-r1")).toHaveTextContent("通");

    const postTests = fetchMock.mock.calls.filter(([input, init]) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      return method === "POST" && /\/api\/connections\/[^/]+\/test$/.test(url.replace(/^http:\/\/[^/]+/, ""));
    });
    expect(postTests.length).toBeGreaterThanOrEqual(2);
    // Footer must not regain a large 「测试连接」 button (Spec 44 / 108).
    expect(screen.queryByRole("button", { name: "测试连接" })).not.toBeInTheDocument();
  });

  it("Spec 108: opens ConnectionTestDrawer from health summary with shared result", async () => {
    stubOverviewFetch();
    renderOverview();

    const health = await screen.findByTestId("connection-health-mysql-aliyun");
    await waitFor(() => expect(health).toHaveTextContent("42 ms"));
    expect(health).toHaveAttribute("aria-haspopup", "dialog");
    expect(health.querySelector(".pl-connection-health-chevron")).not.toBeNull();
    fireEvent.click(health);

    expect(await screen.findByTestId("connection-test-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("connection-test-latency")).toHaveTextContent("响应延时: 42 ms");
    expect(screen.getByRole("heading", { name: "连通测试" })).toBeInTheDocument();
  });

  it("Spec 174: page-entry probes are automatic; the Drawer re-test is manual", async () => {
    stubOverviewFetch();
    renderOverview();
    const health = await screen.findByTestId("connection-health-mysql-aliyun");
    await waitFor(() => expect(health).toHaveTextContent("42 ms"));
    const testBodies = () =>
      vi.mocked(fetch).mock.calls
        .filter(([input, init]) => String(input).endsWith("/api/connections/mysql-aliyun/test") && init?.method === "POST")
        .map(([, init]) => JSON.parse(String(init?.body)));
    expect(testBodies()).toEqual([{ purpose: "automatic" }]);
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/live-schemas?purpose=automatic"))).toBe(true);
    fireEvent.click(health);
    fireEvent.click(await screen.findByRole("button", { name: "重新测试连接" }));
    await waitFor(() => expect(testBodies()).toEqual([{ purpose: "automatic" }, { purpose: "manual" }]));
  });

  it("Spec 108: isolates connectivity failure to one connection card", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          host: "127.0.0.1",
          port: "3306",
          database: "dataforai",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        },
        {
          id: "bad-conn",
          driver: "mysql",
          host: "10.0.0.9",
          port: "3306",
          database: "x",
          schemas: ["x"],
          enabledTables: []
        }
      ],
      connectionTestById: {
        "bad-conn": {
          status: "error",
          latencyMs: 1200,
          reason: "ECONNREFUSED",
          exitCode: 1,
          stderr: "connection refused"
        }
      }
    });

    renderOverview();

    await waitFor(() => expect(screen.getByTestId("connection-health-mysql-aliyun")).toHaveTextContent("通"));
    const bad = await screen.findByTestId("connection-health-bad-conn");
    expect(bad).toHaveTextContent("不可用");
    expect(bad).toHaveAttribute("data-tone", "danger");
    expect(bad).toHaveTextContent("1200 ms");
    // Local schema table still renders for the healthy connection.
    expect(screen.getByTestId("schema-asset-table-mysql-aliyun")).toBeInTheDocument();
  });

  it("Spec 108: opens Drawer with error result when probe HTTP fails", async () => {
    stubOverviewFetch();
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const path = url.replace(/^http:\/\/[^/]+/, "");
      const key = `${method} ${path}`;
      if (key === "POST /api/connections/mysql-aliyun/test") {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "KTX_CLI", message: "ktx missing" } }),
          { status: 500 }
        );
      }
      if (key === "GET /api/project") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              root: "/tmp/project-lucy",
              ktxAvailable: true,
              connections: [
                {
                  id: "mysql-aliyun",
                  driver: "mysql",
                  host: "127.0.0.1",
                  port: "3306",
                  database: "dataforai",
                  schemas: ["dataforai"],
                  enabledTables: ["dataforai.superstore_orders"]
                }
              ],
              mcpEndpoint: {
                url: "https://lucy.example.com/mcp",
                status: "configured",
                source: "env",
                configured: true,
                diagnostics: []
              }
            }
          })
        );
      }
      if (key === "GET /api/sources") {
        return new Response(JSON.stringify({ ok: true, data: { tables: [sourceSummary("superstore_orders")] } }));
      }
      if (key === "GET /api/catalog/reloads") {
        return new Response(JSON.stringify({ ok: true, data: { runs: [], last: null, lastByConnection: {} } }));
      }
      if (/^GET \/api\/connections\/[^/?]+\/live-schemas/.test(key.split("?")[0] ?? key)) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              status: "ok",
              connectionId: "mysql-aliyun",
              schemas: [{ schema: "dataforai", tableCount: 1 }],
              fetchedAt: "2026-08-06T00:00:00.000Z",
              cached: false,
              wireProtocol: "mysql"
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: key } }), {
        status: 404
      });
    });

    renderOverview();

    const health = await screen.findByTestId("connection-health-mysql-aliyun");
    await waitFor(() => expect(health).toHaveTextContent("不可用"));
    fireEvent.click(health);
    expect(await screen.findByTestId("connection-test-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("connection-test-banner")).not.toHaveTextContent("尚未测试");
    expect(screen.queryByText("尚未测试")).not.toBeInTheDocument();
  });

  /**
   * Spec 190 §7.9 / SC-34 — the Schema row carries the live table list entry,
   * the continuous discovery state and the table-list difference counters; the
   * connection card carries the paused notice with its reason.
   */
  it("SC-34: shows the live table list entry, the discovery state and the difference counters", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          host: "127.0.0.1",
          port: "3306",
          database: "dataforai",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tableDiffResponse: {
        connectionId: "mysql-aliyun",
        generation: 0,
        computedAt: "2026-08-06T00:00:00.000Z",
        schemas: [
          {
            schema: "dataforai",
            reconciliation: {
              discoveredInLibrary: ["dataforai.superstore_orders", "dataforai.orders"],
              missingInManifest: [],
              missingInEnabled: [],
              notInLibrary: []
            },
            listDiff: {
              added: ["dataforai.orders"],
              missing: [],
              columnCountChanged: [{ table: "dataforai.superstore_orders", before: 11, after: 12 }]
            },
            snapshotAt: "2026-08-06T00:00:00.000Z"
          }
        ],
        eventCount: 1
      }
    });
    renderOverview();

    const row = await screen.findByTestId("schema-row-mysql-aliyun-dataforai");
    // The entry shows the live-schemas catalog count (not snapshot reconciliation length).
    const toggle = within(row).getByTestId("live-table-list-toggle-mysql-aliyun-dataforai");
    await waitFor(() => expect(toggle).toHaveTextContent("28 张表"));

    // Expanding reads the library and lists table name + column count.
    fireEvent.click(toggle);
    const list = await screen.findByTestId("live-table-list-mysql-aliyun-dataforai");
    expect(await within(list).findByText("superstore_orders")).toBeInTheDocument();
    expect(within(list).getByText("12 列")).toBeInTheDocument();

    // The difference counters are shown when they are not all zero.
    const diff = within(row).getByTestId("table-diff-count-mysql-aliyun-dataforai");
    expect(diff).toHaveTextContent("新增 1");
    expect(diff).toHaveTextContent("已消失 0");
    expect(diff).toHaveTextContent("列数变化 1");

    const state = within(row).getByTestId("discovery-state-mysql-aliyun-dataforai");
    expect(state).toHaveTextContent("上次感知");
  });

  it("SC-34: a paused Schema shows the reason and the card shows the paused notice", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: []
        }
      ],
      discoveryResponse: {
        connectionId: "mysql-aliyun",
        enabled: true,
        intervalMs: 3_600_000,
        generation: 0,
        status: "paused",
        lastAttemptAt: "2026-08-06T00:00:00.000Z",
        lastCompletedAt: null,
        lastReason: "AUTH_FAILED",
        schemas: [
          {
            schema: "dataforai",
            status: "paused",
            lastAttemptAt: "2026-08-06T00:00:00.000Z",
            lastCompletedAt: null,
            lastReason: "AUTH_FAILED",
            consecutiveFailures: 10,
            nextAttemptAt: null
          }
        ],
        diffCount: { added: 0, missing: 0, columnCountChanged: 0 }
      }
    });
    renderOverview();

    const notice = await screen.findByTestId("connection-discovery-notice-mysql-aliyun");
    expect(notice).toHaveTextContent("持续感知已暂停");
    expect(notice).toHaveTextContent("凭据无效或被拒绝");

    const row = await screen.findByTestId("schema-row-mysql-aliyun-dataforai");
    const state = within(row).getByTestId("discovery-state-mysql-aliyun-dataforai");
    expect(state).toHaveTextContent("持续感知已暂停");
    // SC-11 (0167 §9): paused rows still show the last successful snapshot time.
    expect(state).toHaveTextContent("上次成功");
    const reason = within(row).getByTestId("discovery-paused-reason-mysql-aliyun-dataforai");
    expect(reason).toHaveTextContent("凭据无效或被拒绝");
  });
});

describe("REQ-0167 — continuous discovery WebUI switch", () => {
  function discoveryPutCalls(fetchMock: ReturnType<typeof vi.fn>) {
    return fetchMock.mock.calls.filter(([input, init]) => {
      const method = init?.method ?? "GET";
      const path = String(input).replace(/^http:\/\/[^/]+/, "");
      return method === "PUT" && /\/api\/connections\/[^/]+\/discovery$/.test(path);
    });
  }

  it("owner enable sends PUT /discovery", async () => {
    const fetchMock = stubOverviewFetch({
      discoveryResponse: {
        connectionId: "mysql-aliyun",
        enabled: false,
        intervalMs: 3_600_000,
        generation: 0,
        status: "never_run",
        lastAttemptAt: null,
        lastCompletedAt: null,
        lastReason: null,
        schemas: [],
        diffCount: { added: 0, missing: 0, columnCountChanged: 0 }
      }
    });
    renderOverview();

    const toggle = await screen.findByTestId("discovery-enable-mysql-aliyun");
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);

    await waitFor(() => expect(discoveryPutCalls(fetchMock)).toHaveLength(1));
    const [, init] = discoveryPutCalls(fetchMock)[0]!;
    expect(JSON.parse(String(init?.body))).toMatchObject({ enabled: true, intervalMs: 3_600_000 });
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("closed-state interval change does not PUT", async () => {
    const fetchMock = stubOverviewFetch({
      discoveryResponse: {
        connectionId: "mysql-aliyun",
        enabled: false,
        intervalMs: 3_600_000,
        generation: 0,
        status: "never_run",
        lastAttemptAt: null,
        lastCompletedAt: null,
        lastReason: null,
        schemas: [],
        diffCount: { added: 0, missing: 0, columnCountChanged: 0 }
      }
    });
    renderOverview();

    const select = await screen.findByTestId("discovery-interval-mysql-aliyun");
    await waitFor(() => expect(select).toBeDisabled());
    fireEvent.change(select, { target: { value: "900000" } });
    expect(discoveryPutCalls(fetchMock)).toHaveLength(0);
  });

  it("non-owner and open mode never PUT", async () => {
    const requiredFetch = stubOverviewFetch({
      auth: { mode: "required", role: "operator", id: "admin_operator" }
    });
    renderOverview();
    const toggle = await screen.findByTestId("discovery-enable-mysql-aliyun");
    await waitFor(() => expect(toggle).toBeDisabled());
    expect(screen.getByText("仅所有者可调整持续感知配置")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(discoveryPutCalls(requiredFetch)).toHaveLength(0);
    cleanup();
    vi.unstubAllGlobals();

    const openFetch = stubOverviewFetch({ auth: { mode: "open", role: null } });
    renderOverview();
    const openToggle = await screen.findByTestId("discovery-enable-mysql-aliyun");
    await waitFor(() => expect(openToggle).toBeDisabled());
    fireEvent.click(openToggle);
    expect(discoveryPutCalls(openFetch)).toHaveLength(0);
  });

  it("ops_evidence hides discovery-config strip", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "lucy-ops",
          driver: "sqlite",
          schemas: ["main"],
          enabledTables: []
        },
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: []
        }
      ]
    });
    renderOverview();
    await screen.findByTestId("discovery-config-mysql-aliyun");
    expect(screen.queryByTestId("discovery-config-lucy-ops")).not.toBeInTheDocument();
  });

  it("unsupported protocol renders disabled strip with reason", async () => {
    const fetchMock = stubOverviewFetch({
      connections: [
        {
          id: "athena-conn",
          driver: "athena",
          schemas: ["default"],
          enabledTables: []
        }
      ]
    });
    renderOverview();
    const strip = await screen.findByTestId("discovery-config-athena-conn");
    expect(within(strip).getByText("当前数据库类型暂不提供库内表清单")).toBeInTheDocument();
    const toggle = within(strip).getByTestId("discovery-enable-athena-conn");
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(discoveryPutCalls(fetchMock)).toHaveLength(0);
  });

  it("GET error surfaces retry without fake off state", async () => {
    stubOverviewFetch({ discoveryGetFails: true });
    renderOverview();
    const error = await screen.findByTestId("discovery-config-error-mysql-aliyun");
    expect(error).toHaveTextContent("discovery read failed");
    expect(screen.queryByTestId("discovery-enable-mysql-aliyun")).not.toBeInTheDocument();
  });

  function liveTablesGetCalls(fetchMock: ReturnType<typeof vi.fn>) {
    return fetchMock.mock.calls.filter(([input, init]) => {
      const method = init?.method ?? "GET";
      const path = String(input).replace(/^http:\/\/[^/]+/, "");
      return method === "GET" && /\/live-tables/.test(path);
    });
  }

  it("shows a readable empty list after retrying a failed manual read", async () => {
    const liveTablesResponse = { status: "error", reason: "CONNECTION_FAILED", tables: [] };
    const fetchMock = stubOverviewFetch({ liveTablesResponse });
    renderOverview();

    const toggle = await screen.findByTestId("live-table-list-toggle-mysql-aliyun-dataforai");
    fireEvent.click(toggle);
    const panel = await screen.findByTestId("live-table-list-mysql-aliyun-dataforai");
    expect(await within(panel).findByText("无法连接数据库")).toBeInTheDocument();

    liveTablesResponse.status = "ok";
    fireEvent.click(within(panel).getByRole("button", { name: "重试" }));
    expect(await within(panel).findByText("库内表清单为空")).toBeInTheDocument();
    expect(liveTablesGetCalls(fetchMock)).toHaveLength(2);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("I-1: catalog loading keeps 查看表清单 clickable with loading hint", async () => {
    stubOverviewFetch({ liveSchemasPending: true });
    renderOverview();
    const toggle = await screen.findByTestId("live-table-list-toggle-mysql-aliyun-dataforai");
    expect(toggle).toHaveTextContent("查看表清单");
    expect(toggle).not.toBeDisabled();
    await waitFor(() =>
      expect(screen.getByTestId("live-catalog-hint-mysql-aliyun-dataforai")).toHaveTextContent(
        "正在加载库内目录"
      )
    );
    fireEvent.click(toggle);
    expect(await screen.findByTestId("live-table-list-mysql-aliyun-dataforai")).toBeInTheDocument();
  });

  it("I-1: missing catalog row shows readable hint and 查看表清单", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["lonely_schema"],
          enabledTables: []
        }
      ]
    });
    renderOverview();
    const toggle = await screen.findByTestId("live-table-list-toggle-mysql-aliyun-lonely_schema");
    expect(toggle).toHaveTextContent("查看表清单");
    expect(toggle).not.toBeDisabled();
    await waitFor(() =>
      expect(screen.getByTestId("live-catalog-hint-mysql-aliyun-lonely_schema")).toHaveTextContent(
        "当前账号可见目录中未找到该 Schema"
      )
    );
  });

  it("I-1: live-schemas failure shows readable catalog hint", async () => {
    stubOverviewFetch({
      liveSchemasResponse: {
        status: "error",
        connectionId: "mysql-aliyun",
        schemas: [],
        reason: "CONNECTION_FAILED",
        fetchedAt: "2026-08-06T00:00:00.000Z",
        cached: false,
        wireProtocol: "mysql"
      }
    });
    renderOverview();
    const toggle = await screen.findByTestId("live-table-list-toggle-mysql-aliyun-dataforai");
    expect(toggle).toHaveTextContent("查看表清单");
    await waitFor(() =>
      expect(screen.getByTestId("live-catalog-hint-mysql-aliyun-dataforai")).toHaveTextContent(
        "无法连接数据库"
      )
    );
  });

  it("I-2: unsupported protocol disables expand and never calls live-tables (oracle)", async () => {
    const fetchMock = stubOverviewFetch({
      connections: [
        {
          id: "ora-1",
          driver: "oracle",
          wireProtocol: "oracle",
          host: "127.0.0.1",
          schemas: ["APP"],
          enabledTables: []
        }
      ]
    });
    renderOverview();
    const row = await screen.findByTestId("schema-row-ora-1-APP");
    const toggle = within(row).getByTestId("live-table-list-toggle-ora-1-APP");
    expect(toggle).toBeDisabled();
    const hint = within(row).getByTestId("live-catalog-hint-ora-1-APP");
    expect(hint).toHaveTextContent("当前数据库类型暂不提供库内表清单");
    fireEvent.click(toggle);
    expect(screen.queryByTestId("live-table-list-ora-1-APP")).not.toBeInTheDocument();
    expect(liveTablesGetCalls(fetchMock)).toHaveLength(0);
  });

  it("REQ-0196 SC-04/SC-05/SC-11: renders SQL Server engine badge, fixed 预期只读, live table list expand, and 从数据库读取表结构", async () => {
    const fetchMock = stubOverviewFetch({
      connections: [
        {
          id: "mssql-1",
          driver: "sqlserver",
          engine: "sqlserver",
          wireProtocol: "sqlserver",
          readOnlyExpected: true,
          trustServerCertificate: false,
          host: "127.0.0.1",
          port: "1433",
          database: "lucy_demo",
          schemas: ["dbo"],
          enabledTables: []
        }
      ],
      liveTablesResponse: {
        status: "ok",
        connectionId: "mssql-1",
        schema: "dbo",
        wireProtocol: "sqlserver",
        tables: [
          { table: "orders", tableType: "BASE TABLE", columnCount: null },
          { table: "v_orders", tableType: "VIEW", columnCount: null }
        ],
        fetchedAt: "2026-12-06T12:00:00.000Z",
        cached: false
      }
    });
    renderOverview();
    const badge = await screen.findByTestId("engine-badge-mssql-1");
    expect(badge).toHaveTextContent("SQL Server");
    expect(badge).toHaveAttribute("translate", "no");
    expect(badge).toHaveClass("notranslate");
    expect(screen.getByTestId("connection-readonly-mssql-1")).toHaveTextContent("预期只读");

    const row = await screen.findByTestId("schema-row-mssql-1-dbo");
    expectReadStructureRow("mssql-1", "dbo");
    const toggle = within(row).getByTestId("live-table-list-toggle-mssql-1-dbo");
    expect(toggle).not.toBeDisabled();
    fireEvent.click(toggle);
    const list = await screen.findByTestId("live-table-list-mssql-1-dbo");
    await waitFor(() => {
      expect(list).toHaveTextContent("orders");
      expect(list).toHaveTextContent("v_orders");
    });
    expect(liveTablesGetCalls(fetchMock).length).toBeGreaterThanOrEqual(1);
  });

  it("PUT failure keeps switch aligned with pre-write cache (no optimistic update)", async () => {
    stubOverviewFetch({
      discoveryPutFails: true,
      discoveryResponse: {
        connectionId: "mysql-aliyun",
        enabled: false,
        intervalMs: 3_600_000,
        generation: 0,
        status: "never_run",
        lastAttemptAt: null,
        lastCompletedAt: null,
        lastReason: null,
        schemas: [],
        diffCount: { added: 0, missing: 0, columnCountChanged: 0 }
      }
    });
    renderOverview();
    const toggle = await screen.findByTestId("discovery-enable-mysql-aliyun");
    await waitFor(() => expect(toggle).not.toBeDisabled());
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
  });
});

describe("Spec 149 — 运维问数连接卡片", () => {
  it("主称是「运维问数连接」，连接 ID 用 translate=no，删除入口不可用", async () => {
    stubOverviewFetch({
      connections: [
        {
          id: "lucy-ops",
          driver: "sqlite",
          schemas: ["main"],
          enabledTables: ["ops_calls", "ops_call_tables"]
        },
        {
          id: "mysql-aliyun",
          driver: "mysql",
          schemas: ["dataforai"],
          enabledTables: ["dataforai.superstore_orders"]
        }
      ],
      tables: [sourceSummary("superstore_orders")]
    });
    renderOverview();

    const card = await screen.findByTestId("connection-card-lucy-ops");
    const title = within(card).getByTestId("connection-title-lucy-ops");
    expect(title).toHaveTextContent("运维问数连接");
    expect(within(card).getByTestId("engine-badge-lucy-ops")).toHaveTextContent("SQLite");

    const idNode = within(card).getByTestId("connection-id-lucy-ops");
    expect(idNode).toHaveTextContent("lucy-ops");
    expect(idNode).toHaveClass("notranslate");
    expect(idNode).toHaveAttribute("translate", "no");

    const deleteButton = within(card).getByTestId("delete-connection-lucy-ops");
    expect(deleteButton).toBeDisabled();

    // 普通连接的删除入口仍然可用。
    const normalDelete = await screen.findByTestId("delete-connection-mysql-aliyun");
    expect(normalDelete).not.toBeDisabled();
  });
});

describe("Hive 连接卡片", () => {
  it("展示传输协议、认证方式与分区画像摘要", async () => {
    stubOverviewFetch({
      connections: [{
        id: "hive-demo", origin: "hive", driver: "hive", engine: "hive", host: "hs2", port: "10000",
        schemas: ["default"], enabledTables: [], readOnlyExpected: true, transport: "tcp", authKind: "ldap",
        partitionSummary: { partitioned: 1, unpartitioned: 1, unknown: 1 }
      }]
    });
    renderOverview();
    const card = await screen.findByTestId("connection-card-hive-demo");
    expect(card).toHaveTextContent("预期只读");
    expect(card).toHaveTextContent("TCP · LDAP");
    expect(card).toHaveTextContent("分区画像：已分区 1 · 未分区 1 · 不可判定 1");
  });

  const hiveConnection: ConnectionInfo = {
    id: "hive-demo", origin: "hive", driver: "hive", engine: "hive", host: "hs2", port: "10000",
    schemas: ["default"], enabledTables: [], readOnlyExpected: true, transport: "tcp", authKind: "none"
  };

  it("加载时不探测 Hive，点击「连通测试」后才请求并展示结果", async () => {
    const base = stubOverviewFetch({ connections: [hiveConnection] });
    const baseImpl = base.getMockImplementation();
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/hive/connections/hive-demo/test")) {
        calls.push(url);
        return Promise.resolve(new Response(JSON.stringify({ ok: true, data: { serverVersion: "4.0.0" } })));
      }
      return baseImpl?.(input, init) as unknown as Promise<Response>;
    }));
    renderOverview();
    const card = await screen.findByTestId("connection-card-hive-demo");
    expect(calls).toHaveLength(0);
    expect(card).not.toHaveTextContent("连接正常");
    fireEvent.click(within(card).getByRole("button", { name: "连通测试" }));
    expect(await within(card).findByTestId("hive-probe-hive-demo")).toHaveTextContent("连接正常 · HiveServer2 4.0.0");
    expect(calls).toHaveLength(1);
  });

  it("连通测试失败时在卡片上展示分类原因", async () => {
    const base = stubOverviewFetch({ connections: [hiveConnection] });
    const baseImpl = base.getMockImplementation();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/admin/hive/connections/hive-demo/test")) {
        return Promise.resolve(new Response(JSON.stringify({
          ok: false, error: { code: "HIVE_PROBE_NETWORK_FAILED", message: "无法连接到 Hive 服务端，请检查主机与端口" }
        }), { status: 422 }));
      }
      return baseImpl?.(input, init) as unknown as Promise<Response>;
    }));
    renderOverview();
    const card = await screen.findByTestId("connection-card-hive-demo");
    fireEvent.click(within(card).getByRole("button", { name: "连通测试" }));
    expect(await within(card).findByText(/无法连接到 Hive 服务端/)).toBeInTheDocument();
  });
});
