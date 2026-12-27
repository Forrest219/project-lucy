import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { promisify } from "node:util";
import { brotliCompress, gzip, brotliCompressSync, gzipSync, constants as zlibConstants } from "node:zlib";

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

/**
 * Large read-only JSON payloads that previously travelled raw (observed
 * 0.5–2.5 MiB on the cloud and KSC instances). Compressed off the event loop
 * once past the floor; small responses keep the identity encoding.
 */
const HEAVY_JSON_COMPRESS_PATHS = new Set([
  "/api/admin/access-map",
  "/api/admin/config-audit",
  "/api/admin/audit",
  "/api/admin/audit/turns",
  "/api/admin/agents/statistics",
  "/api/admin/agents/:userId",
  "/api/admin/agents/:userId/effective-permissions",
  "/api/admin/roles/:roleId",
  "/api/admin/roles/:roleId/context-access",
  "/api/metrics/binding-options",
  "/api/sources",
  "/api/catalog/reloads",
  "/api/wiki"
]);
const HEAVY_JSON_COMPRESS_FLOOR_BYTES = 4 * 1024;

function pathnameOf(request: FastifyRequest): string {
  const raw = request.routeOptions?.url ?? request.url;
  return raw.split("?")[0] ?? "";
}

function pickEncoding(acceptEncoding: string | undefined): "br" | "gzip" | null {
  if (!acceptEncoding) return null;
  // Respect `q=0` rejections — `gzip;q=0` must not be compressed. Entries
  // without an explicit q-value default to acceptable.
  const accepted = acceptEncoding
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => {
      const qMatch = /\s*;\s*q=([0-9.]+)$/.exec(entry);
      return !qMatch || Number.parseFloat(qMatch[1]) > 0;
    })
    .map((entry) => entry.split(";")[0] ?? "");
  // Exact-token match: `identity`, `brisk`-like names must not satisfy `br`.
  if (accepted.includes("br")) return "br";
  if (accepted.includes("gzip")) return "gzip";
  return null;
}

// A modified manifest can produce a multi-MiB unified diff. Keep compression
// off the same event loop that serves readiness and concurrent MCP requests.
const asyncBrotli = promisify(brotliCompress);
const asyncGzip = promisify(gzip);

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
    const isHeavyPath = HEAVY_JSON_COMPRESS_PATHS.has(pathname);
    if (!isDiffPath && !ADMIN_LIST_COMPRESS_PATHS.has(pathname) && !isHeavyPath) return payload;
    reply.header("Vary", "Accept-Encoding");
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
    if (isHeavyPath) {
      if (raw.length < HEAVY_JSON_COMPRESS_FLOOR_BYTES) return payload;
      const compressed = encoding === "br"
        ? await asyncBrotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
        : await asyncGzip(raw);
      if (compressed.length >= raw.length) return payload;
      reply.header("Content-Encoding", encoding);
      reply.removeHeader("content-length");
      reply.type("application/json; charset=utf-8");
      return compressed;
    }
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
    if (pathname === "/api/diff") {
      return encoding === "br"
        ? asyncBrotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
        : asyncGzip(raw);
    }
    return compressBody(raw, encoding);
  });
}
