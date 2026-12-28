import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isPublicApi } from "../auth/guard.js";
import { __resetBrandingRuntimeForTests } from "../branding.js";
import { classifyPublicEntrySurface } from "../public-entry-surface.js";
import { buildPublicStartPayload, registerPublicStartRoutes } from "../public-start.js";
import { LOCAL_MCP_ENDPOINT } from "../runtime-config.js";

describe("REQ-0320 public start endpoint", () => {
  const originalRoot = process.env.KTX_PROJECT_ROOT;
  const originalMcpUrl = process.env.LUCY_PUBLIC_MCP_URL;
  let tempRoot: string;

  beforeEach(async () => {
    __resetBrandingRuntimeForTests();
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-public-start-"));
    await writeFile(path.join(tempRoot, "ktx.yaml"), "name: test\nconnections: {}\n", "utf8");
    process.env.KTX_PROJECT_ROOT = tempRoot;
    delete process.env.LUCY_PUBLIC_MCP_URL;
  });

  afterEach(async () => {
    __resetBrandingRuntimeForTests();
    if (originalRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = originalRoot;
    if (originalMcpUrl === undefined) delete process.env.LUCY_PUBLIC_MCP_URL;
    else process.env.LUCY_PUBLIC_MCP_URL = originalMcpUrl;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("allows only exact GET /api/public/start without auth", () => {
    expect(isPublicApi("GET", "/api/public/start")).toBe(true);
    expect(isPublicApi("GET", "/api/public/start?v=1")).toBe(true);
    expect(isPublicApi("POST", "/api/public/start")).toBe(false);
    expect(isPublicApi("PUT", "/api/public/start")).toBe(false);
    expect(isPublicApi("DELETE", "/api/public/start")).toBe(false);
    expect(isPublicApi("GET", "/api/public/start/extra")).toBe(false);
    expect(classifyPublicEntrySurface("GET", "/api/public/start")).toBe("A_static");
  });

  it("returns whitelisted branding and configured MCP endpoint with no-store", async () => {
    const brandingPath = path.join(tempRoot, "webui", "config", "branding.yaml");
    await mkdir(path.dirname(brandingPath), { recursive: true });
    await writeFile(
      brandingPath,
      [
        'version: "1"',
        "productName: 星辰数仓",
        "productTitle: 星辰数据平台",
        "tagline: 企业级可信问数底座",
        "brandSlug: star-data"
      ].join("\n"),
      "utf8"
    );
    process.env.LUCY_PUBLIC_MCP_URL = "https://example.com/mcp";

    const app = Fastify();
    registerPublicStartRoutes(app);
    const response = await app.inject({ method: "GET", url: "/api/public/start" });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json() as { ok: boolean; data: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(Object.keys(body.data).sort()).toEqual(["brand", "mcp"]);
    expect(body.data.brand).toEqual({
      productName: "星辰数仓",
      productTitle: "星辰数据平台",
      tagline: "企业级可信问数底座",
      brandSlug: "star-data",
      logoUrl: null
    });
    expect(body.data.mcp).toEqual({
      url: "https://example.com/mcp",
      status: "configured",
      configured: true,
      protocol: "HTTP JSON-RPC",
      auth: "Bearer",
      tokenPlaceholder: "<LUCY_AGENT_TOKEN>"
    });
  });

  it("reports fallback and invalid MCP endpoint states accurately", async () => {
    const fallback = await buildPublicStartPayload({});
    expect(fallback.mcp.status).toBe("fallback");
    expect(fallback.mcp.configured).toBe(false);
    expect(fallback.mcp.url).toBe(LOCAL_MCP_ENDPOINT);

    const invalid = await buildPublicStartPayload({ LUCY_PUBLIC_MCP_URL: "not-a-valid-url" });
    expect(invalid.mcp.status).toBe("invalid");
    expect(invalid.mcp.configured).toBe(false);
    expect(invalid.mcp.url).toBeNull();
  });

  it("stays 200 with safe defaults when branding.yaml is corrupted", async () => {
    const brandingPath = path.join(tempRoot, "webui", "config", "branding.yaml");
    await mkdir(path.dirname(brandingPath), { recursive: true });
    await writeFile(brandingPath, "productTitle: [broken\n", "utf8");

    const payload = await buildPublicStartPayload({ LUCY_PUBLIC_MCP_URL: "https://example.com/mcp" });
    expect(payload.brand.productName).toBeTruthy();
    expect(payload.brand.brandSlug).toBeTruthy();
    expect(payload.mcp.status).toBe("configured");
  });
});
