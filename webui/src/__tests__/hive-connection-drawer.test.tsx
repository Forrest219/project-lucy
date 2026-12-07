// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HiveConnectionDrawer } from "../components/connections/HiveConnectionDrawer";

const SAVED = {
  id: "hive-demo",
  host: "hs2",
  port: 10000,
  defaultDatabase: "default",
  allowedDatabases: ["default"],
  enabledTables: [],
  transport: "tcp",
  auth: { kind: "none" }
};

function json(data: unknown) {
  return new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "content-type": "application/json" } });
}

function renderDrawer(id?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HiveConnectionDrawer id={id} onClose={vi.fn()} />
    </QueryClientProvider>
  );
}

function stubSync(tables: Promise<unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/sync-metadata") && init?.method === "POST") return json({ tables: await tables });
    if (url.endsWith("/api/admin/hive/connections")) return json({ hive: [SAVED] });
    return json({});
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Hive 连接抽屉", () => {
  it("新建时说明 HIV25 专网认证边界，且不提供关闭只读的选项", () => {
    renderDrawer();
    expect(screen.getByRole("combobox")).toHaveTextContent("NONENOSASLLDAP");
    expect(screen.getByText(/HIV25/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("同步期间展示进行中文案；不可判定的表说明拒绝原因且不可启用", async () => {
    let resolve!: (tables: unknown) => void;
    stubSync(new Promise((done) => { resolve = done; }));
    renderDrawer("hive-demo");
    fireEvent.click(await screen.findByRole("button", { name: "同步分区画像" }));
    expect(await screen.findByText("正在同步分区画像…")).toBeInTheDocument();

    resolve([
      { physicalTable: "default.orders_part", partitionStatus: "partitioned", partitionKeys: [{ name: "dt" }] },
      { physicalTable: "default.fault_profile", partitionStatus: "unknown", partitionKeys: [] }
    ]);
    expect(await screen.findByText(/分区画像不可判定/)).toBeInTheDocument();
    const [partitioned, unknown] = screen.getAllByRole("checkbox");
    expect(partitioned).toBeEnabled();
    expect(unknown).toBeDisabled();
    expect(screen.queryByText("正在同步分区画像…")).not.toBeInTheDocument();
  });

  it("库内没有用户表时明确提示", async () => {
    stubSync(Promise.resolve([]));
    renderDrawer("hive-demo");
    fireEvent.click(await screen.findByRole("button", { name: "同步分区画像" }));
    expect(await screen.findByText("库内未发现用户表")).toBeInTheDocument();
  });
});
