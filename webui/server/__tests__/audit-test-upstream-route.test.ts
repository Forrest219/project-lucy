/**
 * REQ-0219 fixture S2 — the `upstreamRoute` test fault sends exactly the armed number of
 * upstream `tools/call` requests to a standalone mock instead of KTX, without the KTX
 * internal bearer token, and leaves every later call on KTX.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "s2-route-token";
const USER_ID = "s2_route_agent";
const CONNECTION = "probe-orders";

const tokenHash = (token: string) => "sha256:" + createHash("sha256").update(token).digest("hex");

const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: S2 Route Agent
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: s2-route-test
        created: 2026-12-10
        eval_mark: true
    allow:
      connections: [${CONNECTION}]
      tables:
        - ${CONNECTION}.superstore_orders
      tools:
        - lucy_query
        - lucy_read_source
        - lucy_catalog
defaults:
  deny_tools: []
`;

type Seen = { auth: string | undefined; body: string };

function createRecordingUpstream(label: string, seen: Seen[]): Server {
  return createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      seen.push({ auth: req.headers.authorization, body });
      let id: unknown = 1;
      try { id = (JSON.parse(body) as { id?: unknown }).id ?? 1; } catch { /* non-JSON body */ }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify({ rows: [], from: label }) }] } }));
    });
  });
}

const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

let projectRoot: string;
let ktx: Server;
let mock: Server;
const ktxSeen: Seen[] = [];
const mockSeen: Seen[] = [];
const saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  ktxSeen.length = 0;
  mockSeen.length = 0;
  ktx = createRecordingUpstream("ktx", ktxSeen);
  mock = createRecordingUpstream("mock", mockSeen);
  const ktxPort = await listen(ktx);
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-s2-route-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  for (const [rel, content] of [
    ["webui/config/access.yaml", ACCESS_YAML],
    [`semantic-layer/${CONNECTION}/_schema/${CONNECTION}.yaml`, `tables:\n  superstore_orders:\n    table: ${CONNECTION}.superstore_orders\n`]
  ] as const) {
    const abs = path.join(projectRoot, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }
  await mkdir(path.join(projectRoot, "caliber-bindings"), { recursive: true });
  const env = {
    KTX_PROJECT_ROOT: projectRoot,
    LUCY_CONTENT_ROOT: ".",
    LUCY_PROXY_UPSTREAM_PORT: String(ktxPort),
    LUCY_AUDIT_DB: path.join(projectRoot, "audit.sqlite")
  };
  for (const [key, value] of Object.entries(env)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
});

afterEach(async () => {
  await close(ktx);
  await close(mock);
  try {
    (await import("../proxy/audit")).closeAuditDb();
  } catch { /* teardown best effort */ }
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.resetModules();
  await rm(projectRoot, { recursive: true, force: true });
});

async function startProxy() {
  vi.resetModules();
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  return { port: (server.address() as AddressInfo).port, close: () => close(server) };
}

const toolCall = (port: number, id: string) =>
  fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "mcp-session-id": "s2-route-session" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
    })
  });

describe("REQ-0219 S2 upstreamRoute reaches the proxy upstream hop", () => {
  it("routes only the armed tools/call to the mock, without the KTX bearer, then falls back to KTX", async () => {
    const mockPort = await listen(mock);
    const proxy = await startProxy();
    try {
      const faults = await import("../proxy/audit-test-faults");
      expect(faults.configureAuditTestFaultsForTests({ upstreamRoute: { host: "127.0.0.1", port: mockPort, calls: 1 } }, { NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(true);

      const first = await toolCall(proxy.port, "s2-first");
      expect(first.status).toBe(200);
      const toolCallsAt = (seen: Seen[]) => seen.filter((entry) => entry.body.includes('"tools/call"'));
      expect(toolCallsAt(mockSeen)).toHaveLength(1);
      expect(toolCallsAt(mockSeen)[0].auth).toBeUndefined();
      const ktxBefore = toolCallsAt(ktxSeen).length;
      expect(ktxBefore).toBe(0);

      const second = await toolCall(proxy.port, "s2-second");
      expect(second.status).toBe(200);
      expect(toolCallsAt(mockSeen)).toHaveLength(1);
      expect(toolCallsAt(ktxSeen).length).toBeGreaterThan(0);
      expect(faults.readAuditTestFaultState().events.filter((event) => event.kind === "upstream_route")).toHaveLength(1);
    } finally {
      await proxy.close();
    }
  });

  it("never re-routes without an armed fault", async () => {
    await listen(mock);
    const proxy = await startProxy();
    try {
      const res = await toolCall(proxy.port, "s2-none");
      expect(res.status).toBe(200);
      expect(mockSeen).toHaveLength(0);
      expect(ktxSeen.some((entry) => entry.body.includes('"tools/call"'))).toBe(true);
    } finally {
      await proxy.close();
    }
  });
});
