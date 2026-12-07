// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateConnectionDrawer } from "../components/CreateConnectionDrawer";
import { Step1ConnectDb } from "../components/onboarding/Step1ConnectDb";
import { EditConnectionDialog } from "../components/connections/EditConnectionDialog";
import { ConnectionTestResultPanel } from "../components/connections/ConnectionTestResultPanel";
import { ConnectionOverview } from "../pages/connections/ConnectionOverview";
import { AuthProvider } from "../lib/auth";
import {
  DATABASE_TYPES,
  defaultPortForDriver,
  getDatabaseTypeConfig,
  isEnforcedReadOnlyDriver,
  isFileBasedDriver
} from "../lib/connectionId";
import type { ConnectionInfo } from "../lib/types";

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

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("REQ-0115 D1 orthogonal driver flags", () => {
  it("registers clickhouse and duckdb in DATABASE_TYPES with orthogonal flags", () => {
    expect(defaultPortForDriver("clickhouse")).toBe(8123);
    expect(getDatabaseTypeConfig("duckdb").defaultPort).toBeUndefined();
    expect(getDatabaseTypeConfig("duckdb").isFileBased).toBe(true);
    expect(isFileBasedDriver("sqlite")).toBe(true);
    expect(isFileBasedDriver("duckdb")).toBe(true);
    expect(isFileBasedDriver("clickhouse")).toBe(false);
    expect(isEnforcedReadOnlyDriver("clickhouse")).toBe(true);
    expect(isEnforcedReadOnlyDriver("duckdb")).toBe(true);
    expect(isEnforcedReadOnlyDriver("sqlserver")).toBe(true);
    expect(isEnforcedReadOnlyDriver("sqlite")).toBe(true);
    expect(isEnforcedReadOnlyDriver("mysql")).toBe(false);
    expect(DATABASE_TYPES.some((item) => item.key === "clickhouse")).toBe(true);
    expect(DATABASE_TYPES.some((item) => item.key === "duckdb")).toBe(true);
  });
});

describe("REQ-0115 WebUI drawer, setup step 1, edit dialog, test panel, and overview", () => {
  it("CreateConnectionDrawer adapts to ClickHouse (port 8123 + readonly fixed) and DuckDB (file mode + readonly fixed)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { status: "ok", latencyMs: 3, detail: "ok", command: "", args: [], exitCode: 0, stdout: "", stderr: "" } })));
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<CreateConnectionDrawer open onClose={vi.fn()} existingIds={[]} />);

    const driverSelect = screen.getByTestId("create-connection-driver");
    fireEvent.change(driverSelect, { target: { value: "clickhouse" } });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("8123");
    expect(screen.getByTestId("create-connection-clickhouse-readonly")).toHaveTextContent("预期只读");
    expect(screen.queryByTestId("create-connection-readonly")).not.toBeInTheDocument();

    fireEvent.change(driverSelect, { target: { value: "duckdb" } });
    expect(screen.getByTestId("create-connection-duckdb-readonly")).toHaveTextContent("预期只读");
    expect(screen.queryByTestId("create-connection-host")).not.toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-password")).not.toBeInTheDocument();
    const dbInput = screen.getByTestId("create-connection-database");
    expect(dbInput).toHaveAttribute("placeholder", "例如 data/analytics.duckdb");
  });

  it("Step1ConnectDb adapts to ClickHouse and DuckDB", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, data: {} }))));
    renderWithQuery(<Step1ConnectDb onSuccess={vi.fn()} />);

    const driver = screen.getByTestId("setup-driver");
    fireEvent.change(driver, { target: { value: "clickhouse" } });
    expect(screen.getByTestId("setup-port")).toHaveValue("8123");
    expect(screen.getByTestId("setup-clickhouse-readonly")).toHaveTextContent("预期只读");

    fireEvent.change(driver, { target: { value: "duckdb" } });
    expect(screen.getByTestId("setup-duckdb-readonly")).toHaveTextContent("预期只读");
    expect(screen.queryByTestId("setup-host")).not.toBeInTheDocument();
    expect(screen.getByTestId("setup-schema")).toHaveAttribute("placeholder", "留空默认为 main");
  });

  it("EditConnectionDialog handles DuckDB path edits and ClickHouse fixed readonly edits", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            diff: "--- ktx.yaml\n+++ ktx.yaml\n-    path: data/a.duckdb\n+    path: data/b.duckdb",
            proposedYaml: "connections:\n  local-duckdb:\n    path: data/b.duckdb\n"
          }
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const duckdbConn: ConnectionInfo = {
      id: "local-duckdb",
      driver: "duckdb",
      engine: "duckdb",
      wireProtocol: "duckdb",
      database: "data/a.duckdb",
      schemas: ["main"],
      enabledTables: ["orders"]
    };

    const { rerender } = renderWithQuery(
      <EditConnectionDialog open connection={duckdbConn} onClose={vi.fn()} />
    );

    const pathInput = screen.getByTestId("edit-connection-duckdb-path");
    expect(pathInput).toHaveValue("data/a.duckdb");
    fireEvent.change(pathInput, { target: { value: "data/b.duckdb" } });
    fireEvent.click(screen.getByTestId("edit-connection-preview-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("edit-connection-preview")).toBeInTheDocument();
    });

    const chFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            diff: "",
            proposedYaml: "",
            current: { host: "ch-1", port: 8123, username: "lucy_ro" },
            passwordAction: "keep"
          }
        })
      )
    );
    vi.stubGlobal("fetch", chFetch);

    const chConn: ConnectionInfo = {
      id: "ch-analytics",
      driver: "clickhouse",
      engine: "clickhouse",
      wireProtocol: "clickhouse",
      host: "ch-1",
      port: "8123",
      database: "ch_demo",
      schemas: ["ch_demo"],
      enabledTables: ["ch_demo.orders"]
    };

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <MemoryRouter>
            <EditConnectionDialog open connection={chConn} onClose={vi.fn()} />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("edit-connection-clickhouse-readonly")).toHaveTextContent("预期只读");
    });
  });

  it("ConnectionTestResultPanel labels ClickHouse HTTP and DuckDB (Local)", () => {
    const { rerender } = render(
      <ConnectionTestResultPanel
        result={{
          status: "ok",
          latencyMs: 12,
          detail: "ok",
          command: "ktx connection test ch-analytics",
          args: [],
          exitCode: 0,
          stdout: "",
          stderr: ""
        }}
        connection={{
          id: "ch-analytics",
          driver: "clickhouse",
          engine: "clickhouse",
          wireProtocol: "clickhouse",
          schemas: ["ch_demo"],
          enabledTables: []
        }}
        isPending={false}
        logsExpanded={false}
        onToggleLogs={vi.fn()}
      />
    );
    expect(screen.getByText("ClickHouse HTTP")).toBeInTheDocument();

    rerender(
      <ConnectionTestResultPanel
        result={{
          status: "ok",
          latencyMs: 5,
          detail: "ok",
          command: "ktx connection test local-duckdb",
          args: [],
          exitCode: 0,
          stdout: "",
          stderr: ""
        }}
        connection={{
          id: "local-duckdb",
          driver: "duckdb",
          engine: "duckdb",
          wireProtocol: "duckdb",
          database: "data/a.duckdb",
          schemas: ["main"],
          enabledTables: []
        }}
        isPending={false}
        logsExpanded={false}
        onToggleLogs={vi.fn()}
      />
    );
    expect(screen.getByText("DuckDB (Local)")).toBeInTheDocument();
  });

  it("ConnectionOverview enables Edit button for file-based DuckDB without host and renders ClickHouse/DuckDB badges", async () => {
    const connections: ConnectionInfo[] = [
      {
        id: "ch-analytics",
        driver: "clickhouse",
        engine: "clickhouse",
        wireProtocol: "clickhouse",
        host: "ch-db",
        port: "8123",
        database: "ch_demo",
        readOnlyExpected: true,
        schemas: ["ch_demo"],
        enabledTables: ["ch_demo.orders"]
      },
      {
        id: "local-duckdb",
        driver: "duckdb",
        engine: "duckdb",
        wireProtocol: "duckdb",
        database: "data/analytics.duckdb",
        readOnlyExpected: true,
        schemas: ["main"],
        enabledTables: ["orders"]
      }
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) {
          return new Response(
            JSON.stringify({ ok: true, data: { mode: "required", authenticated: true, role: "owner", id: "admin" } })
          );
        }
        if (url.includes("/api/project")) {
          return new Response(
            JSON.stringify({ ok: true, data: { root: "/tmp/p", ktxAvailable: true, connections } })
          );
        }
        if (url.includes("/api/sources")) {
          return new Response(JSON.stringify({ ok: true, data: { tables: [] } }));
        }
        if (url.includes("/api/catalog/reloads")) {
          return new Response(JSON.stringify({ ok: true, data: { runs: [], last: null, lastByConnection: {} } }));
        }
        return new Response(JSON.stringify({ ok: true, data: { status: "ok", schemas: [] } }));
      })
    );

    renderWithQuery(<ConnectionOverview />);

    const duckCard = await screen.findByTestId("connection-card-local-duckdb");
    expect(within(duckCard).getByTestId("engine-badge-local-duckdb")).toHaveTextContent("DuckDB");
    expect(within(duckCard).getByTestId("connection-readonly-local-duckdb")).toHaveTextContent("预期只读");

    fireEvent.click(within(duckCard).getByTestId("connection-more-local-duckdb"));
    const editBtn = await screen.findByTestId("edit-connection-local-duckdb");
    expect(editBtn).not.toBeDisabled();

    const chCard = await screen.findByTestId("connection-card-ch-analytics");
    expect(within(chCard).getByTestId("engine-badge-ch-analytics")).toHaveTextContent("ClickHouse");
    expect(within(chCard).getByTestId("connection-readonly-ch-analytics")).toHaveTextContent("预期只读");
    expect(within(chCard).getByTestId("read-structure-ch-analytics-ch_demo")).toBeInTheDocument();
  });
});
