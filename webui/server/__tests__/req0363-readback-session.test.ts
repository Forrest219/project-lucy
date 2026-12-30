import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callUpstreamTool } from "../admin/mcp-runtime-reload";

const endpoint = "http://127.0.0.1:7878/mcp";
const protocolVersion = "2024-11-05";
const payload = { sourceName: "sales", yaml: "name: sales" };
const read = (tool = "sl_read_source", deadline?: number) =>
  callUpstreamTool(tool, { connectionId: "warehouse", sourceName: "sales" }, deadline);

beforeEach(() => {
  vi.stubEnv("LUCY_EXECUTION_VIEWS", "1");
  vi.stubEnv("LUCY_BUNDLED_KTX_VERSION", "0.16.0");
  vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
  vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", "7878");
  vi.stubEnv("KTX_MCP_PORT", "7878");
  vi.stubEnv("KTX_PROJECT_ROOT", "");
  vi.stubEnv("KTX_INTERNAL_TOKEN", "");
  vi.stubEnv("KTX_MCP_TOKEN", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function install(mode = "ok") {
  const live = new Set<string>();
  const closed: string[] = [];
  const methods: string[] = [];
  let issued = 0;
  let signal: AbortSignal | null | undefined;
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    const id = new Headers(init.headers).get("mcp-session-id") ?? "";
    if (init.method === "DELETE") {
      methods.push("DELETE");
      closed.push(id);
      signal = init.signal;
      if (mode === "stuck") return new Promise<Response>(() => {});
      if (mode === "close-error") throw Error("close failed");
      live.delete(id);
      return new Response(null, { status: 200 });
    }
    const body = JSON.parse(String(init.body));
    methods.push(body.method);
    if (body.method === "initialize") {
      const session = "synthetic-" + ++issued;
      live.add(session);
      const response = Response.json({
        jsonrpc: "2.0",
        id: mode === "wrong-id" ? "other" : body.id,
        result: { protocolVersion, serverInfo: { name: mode === "other-server" ? "other" : "ktx", version: "0.16.0" } }
      }, { headers: { "mcp-session-id": session } });
      if (mode === "redirect") Object.defineProperty(response, "redirected", { value: true });
      return response;
    }
    if (!live.has(id)) throw Error("unrecognized session");
    if (body.method === "notifications/initialized") {
      return new Response(null, { status: mode === "init-error" ? 503 : 202 });
    }
    if (mode === "call-error") throw Error("call failed");
    if (mode === "call-timeout") {
      return new Promise<Response>((_, reject) =>
        init.signal!.addEventListener("abort", () => reject(Error("call aborted")), { once: true })
      );
    }
    const result = mode === "missing"
      ? { isError: true, content: [{ type: "text", text: 'Semantic-layer source "sales" was not found.' }] }
      : { structuredContent: payload };
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  });
  vi.stubGlobal("fetch", request);
  return { live, closed, methods, request, signal: () => signal };
}

describe("REQ-0363 managed source readback session lifetime", () => {
  it("closes only each read's own session after parallel calls, without replay or redirects", async () => {
    const mock = install();
    const results = await Promise.all(Array.from({ length: 96 }, () => read()));
    expect(results.every(result => result.ok)).toBe(true);
    expect(mock.live.size).toBe(0);
    expect(mock.closed).toHaveLength(96);
    expect(new Set(mock.closed).size).toBe(96);
    expect(mock.request).toHaveBeenCalledTimes(96 * 4);
    for (const [url, init] of mock.request.mock.calls.filter(([, i]) => i.method === "DELETE")) {
      expect(url).toBe(endpoint);
      expect(init.redirect).toBe("error");
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).get("mcp-protocol-version")).toBe(protocolVersion);
    }
  });

  it.each(["missing", "init-error", "call-error", "close-error"])("preserves %s classification", async mode => {
    const mock = install(mode);
    const result = await read();
    expect(mock.closed).toEqual(["synthetic-1"]);
    expect(mock.methods.at(-1)).toBe("DELETE");
    if (mode === "close-error") expect(result).toEqual({ ok: true, payload });
    else {
      expect(result.ok).toBe(false);
      expect(!result.ok && result.missingCandidate === true).toBe(mode === "missing");
    }
  });

  it.each(["wrong-id", "other-server", "redirect", "remote", "port", "unmanaged", "unknown-version", "alias", "list"])(
    "does not close for %s", async mode => {
      const mock = install(mode);
      if (mode === "remote") vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "not-used.invalid");
      if (mode === "port") vi.stubEnv("KTX_MCP_PORT", "8888");
      if (mode === "unmanaged") vi.stubEnv("LUCY_EXECUTION_VIEWS", "0");
      if (mode === "unknown-version") vi.stubEnv("LUCY_BUNDLED_KTX_VERSION", "unknown");
      const result = await read(mode === "alias" ? "lucy_read_source" : mode === "list" ? "connection_list" : "sl_read_source");
      expect(mock.closed).toEqual([]);
      expect(result.ok).toBe(!["wrong-id", "redirect", "remote", "port"].includes(mode));
    }
  );

  it("does not extend an exhausted tool deadline to perform cleanup", async () => {
    vi.useFakeTimers();
    const mock = install("call-timeout");
    const result = read("sl_read_source", Date.now() + 40);
    await vi.advanceTimersByTimeAsync(40);
    expect(await result).toMatchObject({ ok: false, kind: "unavailable" });
    expect(mock.methods).toEqual(["initialize", "notifications/initialized", "tools/call"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds even a stuck close within the original deadline and keeps the result", async () => {
    vi.useFakeTimers();
    const mock = install("stuck");
    const result = read("sl_read_source", Date.now() + 40);
    await vi.advanceTimersByTimeAsync(40);
    expect(mock.signal()?.aborted).toBe(true);
    expect(await result).toEqual({ ok: true, payload });
    expect(vi.getTimerCount()).toBe(0);
  });
});
