import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isLivezGet,
  isLivenessProgressGet,
  isLoopbackRequest,
  isProbeTimingExemptGet,
  LIVEZ_JSON_BODY,
  LIVENESS_PROGRESS_PATH,
  registerProbeFastPath
} from "../runtime/probe-fast-path.js";
import {
  readLivenessProgress,
  resetAuthorizationWriteLivenessForTests,
  setChannelDemand
} from "../runtime/authorization-write-liveness.js";
import Fastify from "fastify";

describe("probe fast path", () => {
  it("classifies livez and probe timing exemptions", () => {
    expect(isLivezGet("GET", "/api/livez")).toBe(true);
    expect(isLivezGet("GET", "/api/livez?probe=1")).toBe(true);
    expect(isLivezGet("GET", "/api/readyz")).toBe(false);
    expect(isLivenessProgressGet("GET", LIVENESS_PROGRESS_PATH)).toBe(true);
    expect(isProbeTimingExemptGet("GET", "/api/health")).toBe(true);
    expect(isProbeTimingExemptGet("GET", LIVENESS_PROGRESS_PATH)).toBe(true);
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

    it("serves liveness progress on loopback only without auth hooks", async () => {
      resetAuthorizationWriteLivenessForTests();
      setChannelDemand("mcp", true);
      const app = Fastify({ logger: false });
      registerProbeFastPath(app);
      app.addHook("onRequest", authHook);
      app.get(LIVENESS_PROGRESS_PATH, async () => ({ ok: false }));
      await app.ready();

      const loopback = await app.inject({
        method: "GET",
        url: LIVENESS_PROGRESS_PATH,
        remoteAddress: "127.0.0.1"
      });
      expect(loopback.statusCode).toBe(200);
      expect(JSON.parse(loopback.body)).toEqual(readLivenessProgress());
      expect(authHook).not.toHaveBeenCalled();

      const denied = await app.inject({
        method: "GET",
        url: LIVENESS_PROGRESS_PATH,
        remoteAddress: "10.0.0.4"
      });
      expect(denied.statusCode).toBe(403);
      expect(isLoopbackRequest({ socket: { remoteAddress: "127.0.0.1" } } as never)).toBe(true);
      expect(isLoopbackRequest({ socket: { remoteAddress: "::ffff:127.0.0.1" } } as never)).toBe(true);

      await app.close();
    });
  });
});