import Fastify from "fastify";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  BROTLI_DISABLE_ENV,
  RESPONSE_COMPRESSION_EXCLUDED_PATHS,
  negotiateResponseCompression,
  pickCompressionEncoding,
  registerNegotiatedResponseCompression,
  resolveBrotliEnabled,
  type ResponseCompressionOptions
} from "../runtime/negotiated-response-compression.js";

const BIG_DATA = "x".repeat(4096);
const BIG_JSON = JSON.stringify({ data: BIG_DATA });
const SMALL_JSON = JSON.stringify({ data: "x".repeat(100) });

function buildApp(options: ResponseCompressionOptions = {}) {
  const app = Fastify();
  registerNegotiatedResponseCompression(app, options);
  app.get("/api/big", async (_request, reply) => {
    reply.header("vary", "Origin");
    return { data: BIG_DATA };
  });
  app.get("/api/small", async () => ({ data: "x".repeat(100) }));
  app.get("/api/event", async (_request, reply) => {
    reply.type("text/event-stream");
    return `data: ${BIG_DATA}\n\n`;
  });
  for (const path of RESPONSE_COMPRESSION_EXCLUDED_PATHS) {
    app.get(path, async () => ({ data: BIG_DATA }));
  }
  app.get("/api/already-gzip", async (_request, reply) => {
    reply.type("application/gzip");
    return BIG_DATA;
  });
  app.get("/api/pre-encoded", async (_request, reply) => {
    reply.header("content-encoding", "gzip");
    return BIG_DATA;
  });
  return app;
}

describe("REQ-0318 negotiated response compression", () => {
  let app: ReturnType<typeof buildApp> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("negotiates br first, then gzip, and respects q=0", async () => {
    app = buildApp();
    await app.ready();
    const br = await app.inject({
      method: "GET",
      url: "/api/big",
      headers: { "accept-encoding": "gzip, br" }
    });
    expect(br.statusCode).toBe(200);
    expect(br.headers["content-encoding"]).toBe("br");
    expect(String(br.headers["vary"])).toContain("Accept-Encoding");
    expect(String(br.headers["vary"])).toContain("Origin");
    expect(brotliDecompressSync(br.rawPayload).toString("utf8")).toBe(BIG_JSON);

    const gzip = await app.inject({
      method: "GET",
      url: "/api/big",
      headers: { "accept-encoding": "gzip" }
    });
    expect(gzip.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(gzip.rawPayload).toString("utf8")).toBe(BIG_JSON);

    const qZeroBr = await app.inject({
      method: "GET",
      url: "/api/big",
      headers: { "accept-encoding": "br;q=0, gzip" }
    });
    expect(qZeroBr.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(qZeroBr.rawPayload).toString("utf8")).toBe(BIG_JSON);
  });

  it("sets Vary without compressing when the client sends no Accept-Encoding", async () => {
    app = buildApp();
    await app.ready();
    const response = await app.inject({ method: "GET", url: "/api/big" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-encoding"]).toBeUndefined();
    expect(String(response.headers["vary"])).toContain("Accept-Encoding");
    expect(response.body).toBe(BIG_JSON);
  });

  it("downgrades br to gzip when disabled by option or environment", async () => {
    expect(resolveBrotliEnabled({ env: { [BROTLI_DISABLE_ENV]: "1" } })).toBe(false);
    expect(resolveBrotliEnabled({ env: { [BROTLI_DISABLE_ENV]: "0" } })).toBe(true);
    expect(resolveBrotliEnabled({ allowBrotli: true, env: { [BROTLI_DISABLE_ENV]: "1" } })).toBe(true);

    app = buildApp({ allowBrotli: false });
    await app.ready();
    const response = await app.inject({
      method: "GET",
      url: "/api/big",
      headers: { "accept-encoding": "br, gzip" }
    });
    expect(response.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(response.rawPayload).toString("utf8")).toBe(BIG_JSON);

    await app.close();
    app = buildApp({ env: { [BROTLI_DISABLE_ENV]: "on" } });
    await app.ready();
    const fromEnv = await app.inject({
      method: "GET",
      url: "/api/big",
      headers: { "accept-encoding": "br, gzip" }
    });
    expect(fromEnv.headers["content-encoding"]).toBe("gzip");
  });

  it("strictly excludes small payloads, SSE, probe endpoints and precompressed responses", async () => {
    app = buildApp();
    await app.ready();
    const small = await app.inject({
      method: "GET",
      url: "/api/small",
      headers: { "accept-encoding": "br, gzip" }
    });
    expect(small.headers["content-encoding"]).toBeUndefined();
    expect(small.body).toBe(SMALL_JSON);

    const sse = await app.inject({
      method: "GET",
      url: "/api/event",
      headers: { "accept-encoding": "br, gzip" }
    });
    expect(String(sse.headers["content-type"])).toMatch(/^text\/event-stream/);
    expect(sse.headers["content-encoding"]).toBeUndefined();
    expect(sse.body).toContain(BIG_DATA);

    for (const path of RESPONSE_COMPRESSION_EXCLUDED_PATHS) {
      const probe = await app.inject({
        method: "GET",
        url: path,
        headers: { "accept-encoding": "br, gzip" }
      });
      expect(probe.statusCode).toBe(200);
      expect(probe.headers["content-encoding"]).toBeUndefined();
      expect(probe.body).toBe(BIG_JSON);
    }

    const gzipType = await app.inject({
      method: "GET",
      url: "/api/already-gzip",
      headers: { "accept-encoding": "br, gzip" }
    });
    expect(gzipType.headers["content-encoding"]).toBeUndefined();
    expect(gzipType.body).toBe(BIG_DATA);

    const preEncoded = await app.inject({
      method: "GET",
      url: "/api/pre-encoded",
      headers: { "accept-encoding": "br, gzip" }
    });
    expect(preEncoded.headers["content-encoding"]).toBe("gzip");
    expect(preEncoded.body).toBe(BIG_DATA);
  });

  it("exposes pure negotiation helpers with exact-token matching", () => {
    expect(pickCompressionEncoding("gzip, br")).toBe("br");
    expect(pickCompressionEncoding("gzip, br", { brotliEnabled: false })).toBe("gzip");
    expect(pickCompressionEncoding("brisk, gzip")).toBe("gzip");
    expect(pickCompressionEncoding("brisk, xzip")).toBeNull();
    expect(pickCompressionEncoding("gzip;q=0, br;q=0")).toBeNull();
    expect(negotiateResponseCompression({
      pathname: "/api/livez",
      acceptEncoding: "br",
      payloadBytes: 4096
    })).toEqual({ eligible: false, vary: false, encoding: null });
    expect(negotiateResponseCompression({
      pathname: "/api/data",
      contentType: "application/json; charset=utf-8",
      acceptEncoding: "br",
      payloadBytes: 4096
    })).toEqual({ eligible: true, vary: true, encoding: "br" });
    expect(negotiateResponseCompression({
      pathname: "/api/event",
      contentType: "text/event-stream",
      acceptEncoding: "br",
      payloadBytes: 4096
    })).toEqual({ eligible: false, vary: false, encoding: null });
  });
});
