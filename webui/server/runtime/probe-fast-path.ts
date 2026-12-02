/**
 * STD-02 / P1-61 — keep GET /api/livez off the heavy hook chain.
 * REQ-0143 — loopback-only liveness progress for parent supervisor sampling.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { readLivenessProgress } from "./authorization-write-liveness.js";

export const LIVEZ_JSON_BODY = '{"ok":true}';
export const LIVENESS_PROGRESS_PATH = "/api/internal/liveness-progress";

export function livezPathOnly(url: string): string {
  return (url.split("?")[0] ?? url).split("#")[0] ?? "";
}

export function isLivezGet(method: string, url: string): boolean {
  return method.toUpperCase() === "GET" && livezPathOnly(url) === "/api/livez";
}

export function isLivenessProgressGet(method: string, url: string): boolean {
  return method.toUpperCase() === "GET" && livezPathOnly(url) === LIVENESS_PROGRESS_PATH;
}

export function isLoopbackRequest(request: FastifyRequest): boolean {
  const remote = request.socket?.remoteAddress ?? "";
  return remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
}

export function isProbeTimingExemptGet(method: string, url: string): boolean {
  const pathOnly = livezPathOnly(url);
  if (method.toUpperCase() !== "GET") return false;
  return pathOnly === "/api/livez"
    || pathOnly === "/api/readyz"
    || pathOnly === "/api/health"
    || pathOnly === LIVENESS_PROGRESS_PATH;
}

/** Register before registerWebSecurity / auth hooks. */
export function registerProbeFastPath(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    if (isLivezGet(request.method, request.url)) {
      return reply.type("application/json; charset=utf-8").send(LIVEZ_JSON_BODY);
    }
    if (!isLivenessProgressGet(request.method, request.url)) return;
    if (!isLoopbackRequest(request)) {
      return reply.code(403).type("application/json; charset=utf-8").send('{"ok":false,"error":"forbidden"}');
    }
  });
  // after other fast-path hooks: body is exactly readLivenessProgress()
  app.addHook("onRequest", async (request, reply) => {
    if (!isLivenessProgressGet(request.method, request.url)) return;
    if (!isLoopbackRequest(request)) return;
    return reply
      .type("application/json; charset=utf-8")
      .send(JSON.stringify(readLivenessProgress()));
  });
}