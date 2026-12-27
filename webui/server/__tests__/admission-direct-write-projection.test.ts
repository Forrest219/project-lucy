import type { IncomingMessage, ServerResponse } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../proxy/acl", () => ({
  resolveAdmissionSubject: vi.fn(),
  formatIdentityCompilerReason: vi.fn(() => undefined)
}));

type AuditEntry = {
  operationId?: string;
  ingressKind?: string;
  directWrite?: boolean;
  errorDetail?: string;
  tool?: string;
};

type Write = { status: number; body: string; headers: Record<string, unknown> };

function makeReq(input: {
  method: string;
  url: string;
  headers?: Record<string, string>;
}): IncomingMessage {
  return {
    method: input.method,
    url: input.url,
    headers: input.headers ?? {},
    socket: { remoteAddress: "127.0.0.1" }
  } as unknown as IncomingMessage;
}

function makeRes(writes: Write[]): ServerResponse {
  return {
    writeHead(status: number, headers: Record<string, unknown> = {}) {
      writes.push({ status, body: "", headers });
      return this;
    },
    end(body?: string) {
      if (writes.length > 0) writes[writes.length - 1].body = body ?? "";
      return this;
    }
  } as unknown as ServerResponse;
}

describe("REQ-0219 A1 — admission direct-write rows carry the operation ID", () => {
  let entries: AuditEntry[];
  let writes: Write[];
  let audit: {
    record: (entry: AuditEntry) => void;
    meta: () => Promise<Record<string, unknown>>;
    correlation: () => Record<string, unknown>;
  };

  beforeEach(() => {
    entries = [];
    writes = [];
    audit = {
      record: (entry) => entries.push(entry),
      meta: async () => ({}),
      correlation: () => ({})
    };
  });

  it("未知路径 404 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    await admitMcpRequest(makeReq({ method: "GET", url: "/unknown" }), makeRes(writes), audit, {
      skillsPassthroughEnabled: false,
      readBody: async () => Buffer.alloc(0),
      ingress: { operationId: "mcp_route_404", endpointId: "mcp-http" }
    });
    expect(writes[0].status).toBe(404);
    expect(JSON.parse(writes[0].body)).toMatchObject({
      error: expect.stringContaining("请求条件"), feedback: { category: "input" }
    });
    expect(entries[0]).toMatchObject({
      operationId: "mcp_route_404",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "route_not_found"
    });
  });

  it("方法不允许 405 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    await admitMcpRequest(makeReq({ method: "PUT", url: "/mcp" }), makeRes(writes), audit, {
      skillsPassthroughEnabled: false,
      readBody: async () => Buffer.alloc(0),
      ingress: { operationId: "mcp_method_405", endpointId: "mcp-http" }
    });
    expect(writes[0].status).toBe(405);
    expect(entries[0]).toMatchObject({
      operationId: "mcp_method_405",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "method_not_allowed"
    });
  });

  it("Origin 拒绝 403 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    await admitMcpRequest(
      makeReq({ method: "POST", url: "/mcp", headers: { origin: "http://evil.test", host: "lucy.test" } }),
      makeRes(writes),
      audit,
      {
        skillsPassthroughEnabled: false,
        readBody: async () => Buffer.alloc(0),
        ingress: { operationId: "mcp_origin_403", endpointId: "mcp-http" }
      }
    );
    expect(writes[0].status).toBe(403);
    expect(entries[0]).toMatchObject({
      operationId: "mcp_origin_403",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "origin_not_allowed"
    });
  });

  it("Bearer 失败 401 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    await admitMcpRequest(makeReq({ method: "POST", url: "/mcp" }), makeRes(writes), audit, {
      skillsPassthroughEnabled: false,
      identifyBearer: async () => ({ ok: false, reason: "missing_bearer" }),
      readBody: async () => Buffer.alloc(0),
      ingress: { operationId: "mcp_bearer_401", endpointId: "mcp-http" }
    });
    expect(writes[0].status).toBe(401);
    expect(entries[0]).toMatchObject({
      operationId: "mcp_bearer_401",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "missing_bearer"
    });
  });

  it("REQ-0136 received 已提交但连接先关闭时不读请求体，保留一行直接拒绝", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    const response = makeRes(writes);
    const readBody = vi.fn(async () => Buffer.alloc(0));
    const admitted = await admitMcpRequest(makeReq({ method: "POST", url: "/mcp" }), response, audit, {
      skillsPassthroughEnabled: false,
      identifyBearer: async () => ({
        ok: true,
        identity: { userId: "agent-a", tokenLabel: "t", tokenHashPrefix: "sha256:a" }
      }),
      readBody,
      onReceived: async () => {
        Object.assign(response, { destroyed: true });
        return { ok: true };
      },
      ingress: { operationId: "closed", endpointId: "mcp-http" }
    });
    expect(admitted.ok).toBe(false);
    expect(writes).toHaveLength(0);
    expect(readBody).not.toHaveBeenCalled();
    expect(entries).toMatchObject([{
      operationId: "closed", directWrite: true, errorDetail: "client_closed_before_dispatch"
    }]);
  });

  it("onReceived 失败 503 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    await admitMcpRequest(makeReq({ method: "POST", url: "/mcp" }), makeRes(writes), audit, {
      skillsPassthroughEnabled: false,
      identifyBearer: async () => ({
        ok: true,
        identity: { userId: "agent-a", tokenLabel: "t", tokenHashPrefix: "sha256:a" }
      }),
      readBody: async () => Buffer.alloc(0),
      onReceived: async () => ({ ok: false, reason: "security_store_unavailable" }),
      ingress: { operationId: "mcp_received_503", endpointId: "mcp-http" }
    });
    expect(writes[0].status).toBe(503);
    expect(entries[0]).toMatchObject({
      operationId: "mcp_received_503",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "AUDIT_UNAVAILABLE:security_store_unavailable"
    });
  });

  it("非法信封（批量）400 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    const acl = await import("../proxy/acl");
    vi.mocked(acl.resolveAdmissionSubject).mockResolvedValue({
      ok: true,
      subject: { legacyDirectAllow: false, roles: [], roleIds: [] }
    } as never);
    await admitMcpRequest(makeReq({ method: "POST", url: "/mcp" }), makeRes(writes), audit, {
      skillsPassthroughEnabled: false,
      identifyBearer: async () => ({
        ok: true,
        identity: { userId: "agent-a", tokenLabel: "t", tokenHashPrefix: "sha256:a" }
      }),
      readBody: async () => Buffer.from('[{"jsonrpc":"2.0","id":1,"method":"ping"}]'),
      onReceived: async () => ({ ok: true }),
      ingress: { operationId: "mcp_batch_400", endpointId: "mcp-http" }
    });
    expect(writes[0].status).toBe(400);
    expect(entries[0]).toMatchObject({
      operationId: "mcp_batch_400",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "envelope_batch_rejected"
    });
  });

  it("主体解析失败 403 直接写出行带操作 ID", async () => {
    const { admitMcpRequest } = await import("../proxy/admission");
    const acl = await import("../proxy/acl");
    vi.mocked(acl.resolveAdmissionSubject).mockResolvedValue({
      ok: false,
      reason: "role_resolution_failed",
      diagnostic: undefined
    } as never);
    await admitMcpRequest(makeReq({ method: "POST", url: "/mcp" }), makeRes(writes), audit, {
      skillsPassthroughEnabled: false,
      identifyBearer: async () => ({
        ok: true,
        identity: { userId: "agent-a", tokenLabel: "t", tokenHashPrefix: "sha256:a" }
      }),
      readBody: async () => Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}'),
      onReceived: async () => ({ ok: true }),
      ingress: { operationId: "mcp_role_403", endpointId: "mcp-http" }
    });
    expect(writes[0].status).toBe(403);
    expect(entries[0]).toMatchObject({
      operationId: "mcp_role_403",
      ingressKind: "admission_reject",
      directWrite: true,
      errorDetail: "role_resolution_failed"
    });
  });
});
