import Fastify from "fastify";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { registerResponseCompression } from "../response-compression.js";

const LARGE_PAYLOAD = {
  ok: true,
  data: {
    entries: Array.from({ length: 400 }, (_, index) => ({
      index,
      label: `entry-${index}`,
      detail: "x".repeat(32)
    }))
  }
};

function buildApp() {
  const app = Fastify();
  registerResponseCompression(app);
  app.get("/api/sources", async (request) => {
    if ((request.query as { size?: string }).size === "small") {
      return { ok: true, data: { label: "x".repeat(600) } };
    }
    return LARGE_PAYLOAD;
  });
  app.get("/api/admin/agents/:userId", async () => LARGE_PAYLOAD);
  app.get("/api/project", async () => ({ ok: true, data: { small: true } }));
  return app;
}

describe("registerResponseCompression heavy JSON paths", () => {
  let app: ReturnType<typeof buildApp> | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("compresses large /api/sources JSON with gzip and keeps the body intact", async () => {
    app = buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/sources",
      headers: { "accept-encoding": "gzip" }
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-encoding"]).toBe("gzip");
    expect(res.headers.vary).toBe("Accept-Encoding");
    expect(JSON.parse(gunzipSync(res.rawPayload).toString("utf8"))).toEqual(LARGE_PAYLOAD);
  });

  it("matches parameterized agent detail routes with brotli", async () => {
    app = buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/agents/demo_agent",
      headers: { "accept-encoding": "gzip, br" }
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-encoding"]).toBe("br");
    expect(JSON.parse(brotliDecompressSync(res.rawPayload).toString("utf8"))).toEqual(LARGE_PAYLOAD);
  });

  it("keeps small and non-listed endpoints uncompressed", async () => {
    app = buildApp();
    const project = await app.inject({
      method: "GET",
      url: "/api/project",
      headers: { "accept-encoding": "gzip" }
    });
    expect(project.headers["content-encoding"]).toBeUndefined();

    const identity = await app.inject({
      method: "GET",
      url: "/api/sources"
    });
    expect(identity.headers["content-encoding"]).toBeUndefined();

    // A compressible body below the 4 KiB heavy-path floor stays identity and
    // never runs a synchronous compression on the event loop.
    const smallOnHeavyRoute = await app.inject({
      method: "GET",
      url: "/api/sources?size=small",
      headers: { "accept-encoding": "gzip" }
    });
    expect(smallOnHeavyRoute.headers["content-encoding"]).toBeUndefined();
  });

  it("honors q=0 rejections with optional whitespace on heavy routes", async () => {
    app = buildApp();
    const gzipFallback = await app.inject({
      method: "GET",
      url: "/api/sources",
      headers: { "accept-encoding": "gzip, br; q=0" }
    });
    expect(gzipFallback.headers["content-encoding"]).toBe("gzip");

    const identity = await app.inject({
      method: "GET",
      url: "/api/sources",
      headers: { "accept-encoding": "br; q=0, gzip; q=0" }
    });
    expect(identity.headers["content-encoding"]).toBeUndefined();
  });
});
