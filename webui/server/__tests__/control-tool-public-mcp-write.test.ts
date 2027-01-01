/**
 * REQ-0171 T08／G-171-WRITE — 公共 MCP（7879）→ 唯一控制面写者转发。
 *
 * 覆盖：
 * - 两 Wave-A 工具经 `dataPlane.invokeControlPlaneTool`（forwardControlTool）成交；
 * - 0161 合同形 `lucy_config` Role／种子身份夹具；
 * - 同幂等键重放返回权威回执（persisted／runtimeAck／operationId），不双提交；
 * - 「sole-writer 已提交、私有 UDS 回包被丢」后同键重放（控制面 handler 成交后
 *   `shouldDropSuccessfulReply` 毁连接，不写 IPC 回执；非客户端 HTTP 断交付）；
 * - 未装配 `invokeControlPlaneTool` 时写口 fail-closed（sole writer）。
 *
 * 本文件不启动 Docker split；默认 `splitReadOnlyTest` HTTP 写口诚实保留，不在此重开。
 */

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createUdsIpcClient, createUdsIpcServer } from "../ipc/uds-provider.js";
import { getOpsDatabase } from "../ops/ops-idempotency.js";
import {
  annotateWaveAWriteReceipt,
  createSnapshotOpsAuthority,
  invokeOpsTool,
  normalizeOpsIdempotencyKey,
  OPS_IDEMPOTENCY_KEY_MAX_LENGTH,
  OPS_TOOL_CODES
} from "../ops/ops-tools.js";
import { WAVE_A_OPS_WRITE_TOOL_NAMES } from "../ops/ops-grants.js";
import {
  hashRequestBearer,
  identifyRequestDetailed,
  invalidateAccessConfigCache
} from "../proxy/identity.js";
import {
  createControlToolHandlers,
  forwardControlTool,
  INVOKE_CONTROL_TOOL
} from "../runtime/control-tool-channel.js";
import { markProcessServing, resetProcessDrainForTests } from "../runtime/process-drain.js";

vi.mock("../ktx", () => ({
  validateSource: vi.fn(async () => ({
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    issues: []
  }))
}));

const TOKEN = "lucy-config-write-fixture-token";
const TOKEN_HASH = hashRequestBearer(`Bearer ${TOKEN}`)!;
const ACTOR = "demo_config";
/** 与 ops-authority／demo 语义层夹具同形的连接 id（非强制 demo-mysql 现网名）。 */
const CONNECTION = "conn_a";

const ACCESS_YAML = `roles:
  lucy_config:
    description: 配置运维（REQ-0161 合同形夹具）
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - ${CONNECTION}
        - tools:
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - ${CONNECTION}
users:
  - id: ${ACTOR}
    name: Demo Config
    enabled: true
    role: lucy_config
    tokens:
      - value: ${TOKEN}
        label: lucy-config-write-fixture
defaults:
  deny_tools: []
  known_tools:
    - lucy_catalog
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

const KTX_YAML = `connections:
  ${CONNECTION}:
    driver: mysql
    schemas:
      - s1
    enabled_tables:
      - s1.orders
      - s1.legacy
`;

/** 省略短 `table:`，物理名＝逻辑名 `s1.orders`（避免规范化成单段名触发 INVALID_ENABLED_TABLE）。 */
const MANIFEST = `tables:
  orders:
    columns:
      - name: id
        type: integer
  legacy:
    columns:
      - name: id
        type: integer
`;

const OVERLAY_YAML = `grain:
  - id
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousUpstreamHost: string | undefined;
let previousUpstreamPort: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp("/tmp/lucy-t08-public-mcp-");
  await mkdir(join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(join(projectRoot, "semantic-layer", CONNECTION, "_schema"), { recursive: true });
  await writeFile(
    join(projectRoot, "semantic-layer", CONNECTION, "_schema", "s1.yaml"),
    MANIFEST,
    "utf8"
  );
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousUpstreamHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
  else process.env.LUCY_PROXY_UPSTREAM_HOST = previousUpstreamHost;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  try {
    const { resetAuditDbForTests } = await import("../admin/audit.js");
    resetAuditDbForTests();
  } catch {
    // optional
  }
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  resetProcessDrainForTests();
  await writeFile(join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    join(projectRoot, "semantic-layer", CONNECTION, "_schema", "s1.yaml"),
    MANIFEST,
    "utf8"
  );
  await rm(join(projectRoot, "semantic-layer", CONNECTION, "orders.yaml"), { force: true });
  invalidateAccessConfigCache();
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
});

afterEach(() => {
  resetProcessDrainForTests();
});

type PublicHarness = {
  proxyUrl: string;
  dispatchCount: () => number;
  invocations: () => Array<Record<string, unknown>>;
  close: () => Promise<void>;
};

function isControlWriteCommitParams(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const payload = params as Record<string, unknown>;
  if (typeof payload.toolName !== "string") return false;
  if (!WAVE_A_OPS_WRITE_TOOL_NAMES.includes(payload.toolName)) return false;
  if (!payload.args || typeof payload.args !== "object" || Array.isArray(payload.args)) return false;
  return (payload.args as Record<string, unknown>).dry_run !== true;
}

async function startForwardingProxy(options?: {
  /** Drop the private UDS reply after the sole-writer handler returns (commit done). */
  dropFirstWriteReply?: boolean;
}): Promise<PublicHarness> {
  const authority = createSnapshotOpsAuthority({
    raw: ACCESS_YAML,
    revokedTokenHashes: []
  });
  let dispatched = 0;
  const invocations: Array<Record<string, unknown>> = [];
  let dropNextWrite = Boolean(options?.dropFirstWriteReply);
  const directory = await mkdtemp("/tmp/lucy-t08-control-sock-");
  const socketPath = join(directory, "control.sock");
  const peer = await createUdsIpcServer({
    socketPath,
    shouldDropSuccessfulReply: ({ method, params }) => {
      if (!dropNextWrite || method !== INVOKE_CONTROL_TOOL) return false;
      if (!isControlWriteCommitParams(params)) return false;
      dropNextWrite = false;
      return true;
    },
    handlers: createControlToolHandlers({
      projectRoot,
      excludeWrites: false,
      writeTools: new Set(WAVE_A_OPS_WRITE_TOOL_NAMES),
      authenticate: async () => {
        throw new Error("legacy authenticate must not run when authority is supplied");
      },
      authority: async (tokenHash) => {
        if (tokenHash !== TOKEN_HASH) return { ok: false, reason: "unconfirmed" };
        return {
          ok: true,
          userId: ACTOR,
          authority,
          writeActiveProof: true
        };
      },
      dispatch: async (invocation) => {
        dispatched += 1;
        invocations.push(invocation as unknown as Record<string, unknown>);
        return invokeOpsTool(invocation);
      }
    })
  });

  const invokeControlPlaneTool = forwardControlTool(
    createUdsIpcClient({ socketPath, timeoutMs: 5_000 })
  );

  const upstream = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id: "upstream",
      result: { tools: [{ name: "lucy_catalog", description: "upstream" }] }
    }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = (upstream.address() as AddressInfo).port;
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

  invalidateAccessConfigCache();
  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  resetProcessDrainForTests();
  markProcessServing();
  const { server, host } = buildProxy({
    dataPlane: {
      isReady: () => true,
      identifyBearer: identifyRequestDetailed,
      invokeControlPlaneTool
    }
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const proxyPort = (server.address() as AddressInfo).port;

  return {
    proxyUrl: `http://127.0.0.1:${proxyPort}/mcp`,
    dispatchCount: () => dispatched,
    invocations: () => invocations,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
      await peer.close();
      await rm(directory, { recursive: true, force: true });
    }
  };
}

async function callTool(
  proxyUrl: string,
  name: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<Record<string, unknown>> {
  const res = await fetch(proxyUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
      ...extraHeaders
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `call-${name}-${createHash("sha256").update(JSON.stringify(args)).digest("hex").slice(0, 8)}`,
      method: "tools/call",
      params: { name, arguments: args }
    })
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    result?: { isError?: boolean; data?: Record<string, unknown> };
  };
  expect(body.result).toBeDefined();
  return body.result as Record<string, unknown>;
}

async function previewAndCommit(
  proxyUrl: string,
  toolName: string,
  targets: unknown[],
  idempotencyKey: string
): Promise<{ first: Record<string, unknown>; replay: Record<string, unknown> }> {
  const preview = await callTool(proxyUrl, toolName, { targets, dry_run: true });
  expect(preview.isError).toBeUndefined();
  const previewData = preview.data as { plan_id: string; confirm_digest: string };
  expect(typeof previewData.plan_id).toBe("string");
  expect(typeof previewData.confirm_digest).toBe("string");

  const commitArgs = {
    targets,
    dry_run: false,
    idempotency_key: idempotencyKey,
    plan_id: previewData.plan_id,
    confirm_digest: previewData.confirm_digest
  };
  const first = await callTool(proxyUrl, toolName, commitArgs);
  const replay = await callTool(proxyUrl, toolName, commitArgs);
  return { first, replay };
}

describe("REQ-0171 T08 Wave-A receipt annotation + idempotency key gate", () => {
  it("annotateWaveAWriteReceipt covers succeeded / persisted-without-ack / pending-or-unknown", () => {
    expect(
      annotateWaveAWriteReceipt({ operation_state: "succeeded", succeeded: 1 }, "op-ok")
    ).toMatchObject({
      operationId: "op-ok",
      persisted: true,
      runtimeAck: true
    });
    for (const state of ["pending_activation", "recovery_required"] as const) {
      expect(
        annotateWaveAWriteReceipt({ operation_state: state }, `op-${state}`)
      ).toMatchObject({
        operationId: `op-${state}`,
        persisted: true,
        runtimeAck: false
      });
    }
    // REQ-0264 — failed（写前拒绝或回滚成功）必须 persisted:false。
    expect(
      annotateWaveAWriteReceipt({ operation_state: "failed" }, "op-failed")
    ).toMatchObject({
      operationId: "op-failed",
      persisted: false,
      runtimeAck: false
    });
    expect(
      annotateWaveAWriteReceipt(
        {
          operation_state: "failed",
          per_target: [{ kind: "failed", persisted: true, effect_phase: "written" }]
        },
        "op-failed-written"
      )
    ).toMatchObject({
      operationId: "op-failed-written",
      persisted: true,
      runtimeAck: false
    });
    expect(
      annotateWaveAWriteReceipt({ operation_state: "pending" }, "op-pending")
    ).toMatchObject({
      operationId: "op-pending",
      persisted: false,
      runtimeAck: false
    });
    expect(
      annotateWaveAWriteReceipt({ operation_state: "mystery" }, "op-mystery")
    ).toMatchObject({
      operationId: "op-mystery",
      persisted: false,
      runtimeAck: false
    });
  });

  it("normalizeOpsIdempotencyKey aligns with forward unavailable ≤256 printable gate", () => {
    expect(normalizeOpsIdempotencyKey("  ok-key  ")).toBe("ok-key");
    expect(normalizeOpsIdempotencyKey("")).toBeNull();
    expect(normalizeOpsIdempotencyKey("   ")).toBeNull();
    expect(normalizeOpsIdempotencyKey("a".repeat(OPS_IDEMPOTENCY_KEY_MAX_LENGTH))).toBe(
      "a".repeat(OPS_IDEMPOTENCY_KEY_MAX_LENGTH)
    );
    expect(normalizeOpsIdempotencyKey("a".repeat(OPS_IDEMPOTENCY_KEY_MAX_LENGTH + 1))).toBeNull();
    expect(normalizeOpsIdempotencyKey("bad\nkey")).toBeNull();
    expect(normalizeOpsIdempotencyKey("bad\u0000key")).toBeNull();
    expect(normalizeOpsIdempotencyKey(1)).toBeNull();
  });
});

describe("REQ-0171 T08 public MCP → sole control writer (G-171-WRITE evidence)", () => {
  it("two Wave-A tools succeed via public MCP forward with lucy_config identity and idempotent replay", async () => {
    const harness = await startForwardingProxy();
    try {
      expect(WAVE_A_OPS_WRITE_TOOL_NAMES).toEqual([
        "lucy_ops_connection_tables",
        "lucy_ops_source_import",
        "gov_schema_manifest_apply"
      ]);

      const tables = await previewAndCommit(
        harness.proxyUrl,
        "lucy_ops_connection_tables",
        [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
        "t08-tables-idem-1"
      );
      expect(tables.first.isError).toBeUndefined();
      expect(tables.first.data).toMatchObject({
        operation_state: "succeeded",
        succeeded: 1,
        persisted: true,
        runtimeAck: true,
        operationId: "t08-tables-idem-1"
      });
      expect(tables.replay.isError).toBeUndefined();
      expect(tables.replay.data).toMatchObject({
        operation_state: "succeeded",
        succeeded: 1,
        replayed: true,
        persisted: true,
        runtimeAck: true,
        operationId: "t08-tables-idem-1"
      });
      const ktxAfter = await readFile(join(projectRoot, "ktx.yaml"), "utf8");
      expect(ktxAfter).toContain("s1.orders");
      expect(ktxAfter).not.toContain("s1.legacy");

      const source = await previewAndCommit(
        harness.proxyUrl,
        "lucy_ops_source_import",
        [{
          connectionId: CONNECTION,
          schema: "s1",
          table: "orders",
          yaml: OVERLAY_YAML
        }],
        "t08-source-idem-1"
      );
      expect(source.first.isError).toBeUndefined();
      expect(source.first.data).toMatchObject({
        operation_state: "succeeded",
        succeeded: 1,
        persisted: true,
        runtimeAck: true,
        operationId: "t08-source-idem-1"
      });
      expect(source.replay.isError).toBeUndefined();
      expect(source.replay.data).toMatchObject({
        operation_state: "succeeded",
        replayed: true,
        persisted: true,
        runtimeAck: true,
        operationId: "t08-source-idem-1"
      });
      const overlay = await readFile(
        join(projectRoot, "semantic-layer", CONNECTION, "orders.yaml"),
        "utf8"
      );
      expect(overlay).toContain("grain");
      expect(overlay).toContain("- id");

      expect(harness.dispatchCount()).toBeGreaterThanOrEqual(4);

      const database = await getOpsDatabase();
      expect(
        (database.prepare("SELECT COUNT(*) AS c FROM ops_operations").get() as { c: number }).c
      ).toBe(2);
      expect(
        (database.prepare("SELECT COUNT(*) AS c FROM ops_targets").get() as { c: number }).c
      ).toBe(2);
    } finally {
      await harness.close();
    }
  });

  it("private UDS lost-reply after sole-writer commit: same key returns authoritative receipt without double-commit", async () => {
    const harness = await startForwardingProxy({ dropFirstWriteReply: true });
    try {
      const preview = await callTool(harness.proxyUrl, "lucy_ops_connection_tables", {
        targets: [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
        dry_run: true
      });
      expect(preview.isError).toBeUndefined();
      const previewData = preview.data as { plan_id: string; confirm_digest: string };
      const commitArgs = {
        targets: [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
        dry_run: false,
        idempotency_key: "t08-uds-lost-reply-1",
        plan_id: previewData.plan_id,
        confirm_digest: previewData.confirm_digest
      };

      // Fault point: control handler has committed; UDS HTTP response is destroyed
      // before bytes leave the private socket (Proxy↔control), not a client HTTP drop.
      const lost = await callTool(harness.proxyUrl, "lucy_ops_connection_tables", commitArgs);
      expect(lost.isError).toBe(true);
      expect(lost.data).toMatchObject({
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: "t08-uds-lost-reply-1" }
      });
      // dry_run preview + sole-writer commit (UDS reply dropped) — both dispatch.
      expect(harness.dispatchCount()).toBe(2);

      const committedYaml = await readFile(join(projectRoot, "ktx.yaml"), "utf8");
      expect(committedYaml).not.toContain("s1.legacy");
      expect(committedYaml).toContain("s1.orders");

      const retry = await callTool(harness.proxyUrl, "lucy_ops_connection_tables", commitArgs);
      expect(retry.isError).toBeUndefined();
      expect(retry.data).toMatchObject({
        operation_state: "succeeded",
        replayed: true,
        persisted: true,
        runtimeAck: true,
        operationId: "t08-uds-lost-reply-1"
      });
      await expect(readFile(join(projectRoot, "ktx.yaml"), "utf8")).resolves.toBe(committedYaml);

      const database = await getOpsDatabase();
      expect(
        (database.prepare("SELECT COUNT(*) AS c FROM ops_operations").get() as { c: number }).c
      ).toBe(1);
      // Preview + commit (dropped UDS reply) + authoritative replay = 3 dispatches; durable ops row still 1.
      expect(harness.dispatchCount()).toBe(3);
    } finally {
      await harness.close();
    }
  });

  it("overlong idempotency_key is rejected before sole-writer commit (aligned with unavailable ≤256)", async () => {
    const harness = await startForwardingProxy();
    try {
      const preview = await callTool(harness.proxyUrl, "lucy_ops_connection_tables", {
        targets: [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
        dry_run: true
      });
      expect(preview.isError).toBeUndefined();
      const previewData = preview.data as { plan_id: string; confirm_digest: string };
      const overlong = "k".repeat(OPS_IDEMPOTENCY_KEY_MAX_LENGTH + 1);
      const rejected = await callTool(harness.proxyUrl, "lucy_ops_connection_tables", {
        targets: [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
        dry_run: false,
        idempotency_key: overlong,
        plan_id: previewData.plan_id,
        confirm_digest: previewData.confirm_digest
      });
      expect(rejected.isError).toBe(true);
      expect(rejected.data).toMatchObject({
        code: OPS_TOOL_CODES.idempotencyKeyRequired
      });
      await expect(readFile(join(projectRoot, "ktx.yaml"), "utf8")).resolves.toBe(KTX_YAML);
      const database = await getOpsDatabase();
      expect(
        (database.prepare("SELECT COUNT(*) AS c FROM ops_operations").get() as { c: number }).c
      ).toBe(0);
    } finally {
      await harness.close();
    }
  });

  it("standalone dataPlane without invokeControlPlaneTool refuses Wave-A writes (sole writer)", async () => {
    const upstream = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "u", result: { tools: [] } }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    invalidateAccessConfigCache();
    const { buildProxy } = await import("../proxy/mcp-proxy.js");
    resetProcessDrainForTests();
    markProcessServing();
    const { server, host } = buildProxy({
      dataPlane: {
        isReady: () => true,
        identifyBearer: identifyRequestDetailed
      }
    });
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    try {
      const result = await callTool(proxyUrl, "lucy_ops_connection_tables", {
        targets: [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
        dry_run: true
      });
      expect(result.isError).toBe(true);
      expect(result.data).toMatchObject({
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true }
      });
      await expect(readFile(join(projectRoot, "ktx.yaml"), "utf8")).resolves.toBe(KTX_YAML);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("REQ-0375 v0.5：统一控制通道携带真实 profile 与外部取消信号到 OpsToolInvocation", async () => {
    const harness = await startForwardingProxy();
    try {
      const preview = await callTool(
        harness.proxyUrl,
        "lucy_ops_connection_tables",
        {
          targets: [{ connectionId: CONNECTION, enabledTables: ["s1.orders"] }],
          dry_run: true
        },
        { "x-mcp-tool-profile": "legacy" }
      );
      expect(preview.isError).toBeUndefined();
      const invocation = harness.invocations().at(-1);
      expect(invocation).toBeDefined();
      expect(invocation!.profile).toBe("legacy");
      expect(invocation!.signal).toBeInstanceOf(AbortSignal);
      expect((invocation!.signal as AbortSignal).aborted).toBe(false);
    } finally {
      await harness.close();
    }
  });
});
