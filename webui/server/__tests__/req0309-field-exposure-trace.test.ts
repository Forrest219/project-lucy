import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertPublicBodyHasNoDetailExecution } from "../proxy/detail-execution-diagnostics.js";

const testState = vi.hoisted(() => ({
  projectRoot: "",
  writeLogMock: vi.fn((_entry: { argsSummary?: unknown }) => Promise.resolve()),
  writeAccessLogSourcesMock: vi.fn((_entries: unknown[]) => Promise.resolve()),
  isTokenRevokedMock: vi.fn(() => false),
  getAuditDbMock: vi.fn(() => Promise.resolve({ name: "<test>" })),
  recordMcpToolsCallMock: vi.fn(
    (_event: string, _input: { status?: string; toolName?: string; metadata?: Record<string, unknown> }) => ({
      callEventId: 1,
      policyEventId: 2
    })
  )
}));

vi.mock("../proxy/audit.js", () => ({
  isTokenRevoked: testState.isTokenRevokedMock,
  writeLog: testState.writeLogMock,
  writeAccessLogSources: testState.writeAccessLogSourcesMock,
  markIngressLive: vi.fn(),
  markIngressSettled: vi.fn(),
  ensureAttributionJournalBaseline: vi.fn(() => Promise.resolve())
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: testState.getAuditDbMock
}));

vi.mock("../trace/evidence.js", async () => {
  const actual = await vi.importActual<typeof import("../trace/evidence.js")>("../trace/evidence.js");
  return {
    ...actual,
    recordMcpToolsCall: testState.recordMcpToolsCallMock
  };
});

const TOKEN = "req0309-trace-token";
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousRequireMeasures: string | undefined;

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: superstore_agent
    name: Superstore Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: req0309-trace-test
        created: 2026-12-23
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_query
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: row_id
      - name: region
`;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0309-trace-"));
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    SCHEMA_YAML,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"),
    "name: superstore_orders\ngrain:\n  - row_id\n",
    "utf8"
  );
  return root;
}

async function callTool(port: number, token: string, id: string, name: string, args: unknown) {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args }
    })
  });
}

beforeEach(async () => {
  testState.writeLogMock.mockClear();
  testState.writeAccessLogSourcesMock.mockClear();
  testState.isTokenRevokedMock.mockReset();
  testState.isTokenRevokedMock.mockReturnValue(false);
  testState.recordMcpToolsCallMock.mockClear();
  testState.recordMcpToolsCallMock.mockReturnValue({ callEventId: 1, policyEventId: 2 });
  testState.projectRoot = await makeProject();
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = testState.projectRoot;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  previousRequireMeasures = process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
  delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
});

afterEach(async () => {
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousRequireMeasures === undefined) delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
  else process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES = previousRequireMeasures;
  await rm(testState.projectRoot, { recursive: true, force: true });
  testState.projectRoot = "";
});

async function withProxy<T>(run: (port: number) => Promise<T>): Promise<T> {
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    return await run(port);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function traceInputs(): Array<Record<string, unknown>> {
  return testState.recordMcpToolsCallMock.mock.calls.map(
    ([, input]) => input as unknown as Record<string, unknown>
  );
}

describe("REQ-0309 SC-03 — field_exposure_unavailable rejection trace detailExecution", () => {
  it("attaches allowlisted detailExecution to mcp_tools_call trace only, never to the public body", async () => {
    let responseText = "";
    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "req0309-plan-1", "lucy_query", {
        connectionId: "mysql-aliyun",
        dimensions: [{ field: "superstore_orders.region" }],
        limit: 10
      });
      expect(res.status).toBe(200);
      responseText = await res.text();
    });

    expect(assertPublicBodyHasNoDetailExecution(responseText)).toBe(true);
    const parsed = JSON.parse(responseText) as { result?: { data?: Record<string, unknown> } };
    expect(parsed.result?.data?.detail_reason).toBe("index_not_synced");

    const matched = traceInputs().find((input) => input.requestId === "req0309-plan-1");
    expect(matched).toBeDefined();
    expect(matched?.toolName).toBe("lucy_query");
    const metadata = matched?.metadata as Record<string, unknown>;
    expect(metadata.detailExecution).toEqual({
      stage: "planning",
      cause: "view_stale",
      reason: "field_exposure_unavailable",
      detailReason: "index_not_synced",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
  });

  it("does not attach detailExecution to non-field_exposure_unavailable denials", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "req0309-acl-deny-1", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "dataforai.superstore_orders"
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toBeDefined();
    });

    const matched = traceInputs().find((input) => input.requestId === "req0309-acl-deny-1");
    expect(matched).toBeDefined();
    expect(matched?.status).toBe("denied");
    const metadata = matched?.metadata as Record<string, unknown> | undefined;
    expect(metadata?.detailExecution).toBeUndefined();
  });

  it("keeps access_log argsSummary free of detailExecution", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "req0309-audit-1", "lucy_query", {
        connectionId: "mysql-aliyun",
        dimensions: [{ field: "superstore_orders.region" }],
        limit: 10
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toBeDefined();
    });

    const entries = testState.writeLogMock.mock.calls.map(
      ([entry]) => entry as unknown as { argsSummary?: Record<string, unknown> }
    );
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.argsSummary?.detailExecution).toBeUndefined();
    }
  });
});
