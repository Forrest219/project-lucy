import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { brotliCompressSync, gzipSync, constants as zlibConstants } from "node:zlib";

const ADMIN_LIST_COMPRESS_PATHS = new Set([
  "/api/admin/agents",
  "/api/admin/tokens",
  "/api/admin/roles",
  "/api/admin/ops-steps",
  "/api/admin/row-policy/views/tables",
  "/api/admin/row-policy/views/filter-options"
]);

function pathnameOf(request: FastifyRequest): string {
  const raw = request.routeOptions?.url ?? request.url;
  return raw.split("?")[0] ?? raw;
}

function pickEncoding(acceptEncoding: string | undefined): "br" | "gzip" | null {
  if (!acceptEncoding) return null;
  const normalized = acceptEncoding.toLowerCase();
  if (normalized.includes("br")) return "br";
  if (normalized.includes("gzip")) return "gzip";
  return null;
}

function compressBody(body: Buffer, encoding: "br" | "gzip"): Buffer {
  if (encoding === "br") {
    return brotliCompressSync(body, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 }
    });
  }
  return gzipSync(body);
}

/** REQ-0145 — gzip/br for governance list JSON when the client accepts it. */
export function registerAdminListCompression(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply, payload) => {
    if (request.method !== "GET") return payload;
    if (!ADMIN_LIST_COMPRESS_PATHS.has(pathnameOf(request))) return payload;
    const encoding = pickEncoding(request.headers["accept-encoding"]);
    if (!encoding) return payload;
    if (reply.statusCode < 200 || reply.statusCode >= 300) return payload;
    const raw =
      typeof payload === "string"
        ? Buffer.from(payload, "utf8")
        : Buffer.isBuffer(payload)
          ? payload
          : null;
    if (!raw || raw.length < 256) return payload;
    const compressed = compressBody(raw, encoding);
    if (compressed.length >= raw.length) return payload;
    reply.header("Content-Encoding", encoding);
    reply.removeHeader("content-length");
    reply.type("application/json; charset=utf-8");
    return compressed;
  });
}