import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { brotliCompressSync, gzipSync, constants as zlibConstants } from "node:zlib";

/**
 * REQ-0145 — governance list JSON. Compressed only when it actually shrinks
 * the payload (the 256-byte floor keeps tiny lists uncompressed).
 */
const ADMIN_LIST_COMPRESS_PATHS = new Set([
  "/api/admin/agents",
  "/api/admin/tokens",
  "/api/admin/roles",
  "/api/admin/ops-steps",
  "/api/admin/row-policy/views/tables",
  "/api/admin/row-policy/views/filter-options"
]);

/**
 * REQ-0150 — the pending diff paths. SC-05 requires a `Content-Encoding`
 * whenever the client accepts gzip/br, regardless of payload size, so these
 * bypass the floor / shrink check that governs the admin lists.
 */
const DIFF_COMPRESS_PATHS = new Set(["/api/diff", "/api/diff-summary"]);

function pathnameOf(request: FastifyRequest): string {
  const raw = request.routeOptions?.url ?? request.url;
  return raw.split("?")[0] ?? "";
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

/** REQ-0145 / REQ-0150 — gzip/br for selected GET JSON responses. */
export function registerResponseCompression(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply, payload) => {
    if (request.method !== "GET") return payload;
    const pathname = pathnameOf(request);
    const isDiffPath = DIFF_COMPRESS_PATHS.has(pathname);
    if (!isDiffPath && !ADMIN_LIST_COMPRESS_PATHS.has(pathname)) return payload;
    const encoding = pickEncoding(request.headers["accept-encoding"]);
    if (!encoding) return payload;
    if (reply.statusCode < 200 || reply.statusCode >= 300) return payload;
    const raw =
      typeof payload === "string"
        ? Buffer.from(payload, "utf8")
        : Buffer.isBuffer(payload)
          ? payload
          : null;
    if (!raw) return payload;
    if (!isDiffPath) {
      if (raw.length < 256) return payload;
      const compressed = compressBody(raw, encoding);
      if (compressed.length >= raw.length) return payload;
      reply.header("Content-Encoding", encoding);
      reply.removeHeader("content-length");
      reply.type("application/json; charset=utf-8");
      return compressed;
    }
    reply.header("Content-Encoding", encoding);
    reply.removeHeader("content-length");
    reply.type("application/json; charset=utf-8");
    return compressBody(raw, encoding);
  });
}
