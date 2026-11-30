/**
 * STD-02 / P1-61 — keep GET /api/livez off the heavy hook chain.
 * Liveness must stay a constant body with no auth, timing, or route work.
 */
import type { FastifyInstance } from "fastify";

export const LIVEZ_JSON_BODY = '{"ok":true}';

export function livezPathOnly(url: string): string {
  return (url.split("?")[0] ?? url).split("#")[0] ?? "";
}

export function isLivezGet(method: string, url: string): boolean {
  return method.toUpperCase() === "GET" && livezPathOnly(url) === "/api/livez";
}

export function isProbeTimingExemptGet(method: string, url: string): boolean {
  const pathOnly = livezPathOnly(url);
  if (method.toUpperCase() !== "GET") return false;
  return pathOnly === "/api/livez" || pathOnly === "/api/readyz" || pathOnly === "/api/health";
}

/** Register before registerWebSecurity / auth hooks. */
export function registerProbeFastPath(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    if (!isLivezGet(request.method, request.url)) return;
    return reply.type("application/json; charset=utf-8").send(LIVEZ_JSON_BODY);
  });
}