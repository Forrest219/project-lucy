import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isLivezGet,
  isProbeTimingExemptGet,
  LIVEZ_JSON_BODY,
  registerProbeFastPath
} from "../runtime/probe-fast-path.js";
import Fastify from "fastify";

describe("probe fast path", () => {
  it("classifies livez and probe timing exemptions", () => {
    expect(isLivezGet("GET", "/api/livez")).toBe(true);
    expect(isLivezGet("GET", "/api/livez?probe=1")).toBe(true);
    expect(isLivezGet("GET", "/api/readyz")).toBe(false);
    expect(isProbeTimingExemptGet("GET", "/api/health")).toBe(true);
    expect(isProbeTimingExemptGet("GET", "/api/project")).toBe(false);
  });

  describe("registerProbeFastPath", () => {
    const authHook = vi.fn(async () => undefined);

    beforeEach(() => {
      authHook.mockClear();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("answers livez in the earliest onRequest hook without later hooks", async () => {
      const app = Fastify({ logger: false });
      registerProbeFastPath(app);
      app.addHook("onRequest", authHook);
      app.get("/api/livez", async () => ({ ok: false }));
      await app.ready();

      const response = await app.inject({ method: "GET", url: "/api/livez" });
      expect(response.statusCode).toBe(200);
      expect(response.body).toBe(LIVEZ_JSON_BODY);
      expect(authHook).not.toHaveBeenCalled();

      await app.close();
    });
  });
});