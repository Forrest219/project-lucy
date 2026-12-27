/**
 * REQ-0318 E-02 — negotiated streaming response compression (br / gzip).
 *
 * Full-surface middleware (no per-path allowlist): non-SSE, non-precompressed
 * responses >= 1024 B are compressed when accepted. Probe endpoints and SSE
 * are strictly excluded. Brotli quality 4; gzip level 6.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Readable, type Transform } from "node:stream";
import { constants as zlibConstants, createBrotliCompress, createGzip } from "node:zlib";
import { onResponseCleanup } from "../proxy/response-cleanup.js";

export type ResponseCompressionEncoding = "br" | "gzip";

export const RESPONSE_COMPRESSION_MIN_BYTES = 1024;
export const BROTLI_QUALITY = 4;
export const GZIP_LEVEL = 6;
export const BROTLI_DISABLE_ENV = "LUCY_RESPONSE_COMPRESSION_DISABLE_BR";

export const RESPONSE_COMPRESSION_EXCLUDED_PATHS: ReadonlySet<string> = new Set([
  "/api/livez",
  "/api/readyz",
  "/api/internal/liveness-progress"
]);

const PRECOMPRESSED_CONTENT_TYPES = new Set([
  "text/event-stream",
  "application/gzip",
  "application/x-gzip",
  "application/zip",
  "application/x-zip-compressed",
  "application/x-rar-compressed",
  "application/x-7z-compressed",
  "application/x-brotli",
  "application/pdf",
  "application/octet-stream"
]);

export interface ResponseCompressionOptions {
  minBytes?: number;
  excludedPaths?: ReadonlySet<string>;
  /** Explicit override; when omitted, LUCY_RESPONSE_COMPRESSION_DISABLE_BR controls it. */
  allowBrotli?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface ResponseCompressionNegotiation {
  eligible: boolean;
  vary: boolean;
  encoding: ResponseCompressionEncoding | null;
}

export interface NegotiateResponseCompressionInput {
  pathname: string;
  contentType?: string;
  contentEncoding?: string;
  acceptEncoding?: string;
  payloadBytes: number;
  options?: ResponseCompressionOptions;
}

function headerText(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function payloadToBuffer(payload: unknown): Buffer | null {
  if (typeof payload === "string") return Buffer.from(payload, "utf8");
  if (Buffer.isBuffer(payload)) return payload;
  if (payload instanceof Uint8Array) return Buffer.from(payload);
  return null;
}

function pathnameOf(request: FastifyRequest): string {
  const raw = request.url ?? request.routeOptions?.url ?? "";
  return raw.split("?")[0] ?? "";
}

function appendVary(reply: FastifyReply, value: string): void {
  const existing = reply.getHeader("vary");
  if (existing === undefined || existing === null || existing === "") {
    reply.header("Vary", value);
    return;
  }
  const text = headerText(existing) ?? "";
  const entries = text.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (!entries.some((entry) => entry.toLowerCase() === value.toLowerCase())) {
    reply.header("Vary", `${text}, ${value}`);
  }
}

export function isCompressibleContentType(contentType: string | undefined): boolean {
  if (!contentType) return true;
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!mime) return true;
  if (mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/")) {
    return false;
  }
  return !PRECOMPRESSED_CONTENT_TYPES.has(mime);
}

export function resolveBrotliEnabled(
  options: { allowBrotli?: boolean; env?: NodeJS.ProcessEnv } = {}
): boolean {
  if (options.allowBrotli !== undefined) return options.allowBrotli;
  const raw = (options.env ?? process.env)[BROTLI_DISABLE_ENV] ?? "";
  const normalized = raw.trim().toLowerCase();
  return !(normalized === "1" || normalized === "true" || normalized === "on");
}

export function pickCompressionEncoding(
  acceptEncoding: string | undefined,
  options: { brotliEnabled?: boolean } = {}
): ResponseCompressionEncoding | null {
  if (!acceptEncoding) return null;
  const accepted = new Set<string>();
  for (const entry of acceptEncoding.split(",")) {
    const parts = entry.trim().toLowerCase().split(";");
    const token = parts[0]?.trim();
    if (!token) continue;
    let q = 1;
    for (const param of parts.slice(1)) {
      const match = /^\s*q\s*=\s*(-?[0-9.]+)\s*$/.exec(param);
      if (!match) continue;
      const parsed = Number.parseFloat(match[1]!);
      q = Number.isFinite(parsed) ? parsed : 0;
    }
    if (q > 0) accepted.add(token);
  }
  const brotliEnabled = options.brotliEnabled ?? true;
  if (brotliEnabled && accepted.has("br")) return "br";
  if (accepted.has("gzip")) return "gzip";
  return null;
}

export function negotiateResponseCompression(
  input: NegotiateResponseCompressionInput
): ResponseCompressionNegotiation {
  const options = input.options ?? {};
  const minBytes = options.minBytes ?? RESPONSE_COMPRESSION_MIN_BYTES;
  const excludedPaths = options.excludedPaths ?? RESPONSE_COMPRESSION_EXCLUDED_PATHS;
  const eligible =
    !excludedPaths.has(input.pathname) &&
    !input.contentEncoding &&
    input.payloadBytes >= minBytes &&
    isCompressibleContentType(input.contentType);
  if (!eligible) return { eligible: false, vary: false, encoding: null };
  const brotliEnabled = resolveBrotliEnabled(options);
  return {
    eligible: true,
    vary: true,
    encoding: pickCompressionEncoding(input.acceptEncoding, { brotliEnabled })
  };
}

export function createResponseCompressionStream(
  encoding: ResponseCompressionEncoding
): Transform {
  if (encoding === "br") {
    return createBrotliCompress({
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY }
    });
  }
  return createGzip({ level: GZIP_LEVEL });
}

export function registerNegotiatedResponseCompression(
  app: FastifyInstance,
  options: ResponseCompressionOptions = {}
): void {
  app.addHook("onSend", async (request, reply, payload) => {
    const pathname = pathnameOf(request);
    const excludedPaths = options.excludedPaths ?? RESPONSE_COMPRESSION_EXCLUDED_PATHS;
    if (excludedPaths.has(pathname)) return payload;
    if (reply.statusCode === 204 || reply.statusCode === 304) return payload;
    const raw = payloadToBuffer(payload);
    if (!raw) return payload;
    const negotiation = negotiateResponseCompression({
      pathname,
      contentType: headerText(reply.getHeader("content-type")),
      contentEncoding: headerText(reply.getHeader("content-encoding")),
      acceptEncoding: headerText(request.headers["accept-encoding"]),
      payloadBytes: raw.length,
      options
    });
    if (negotiation.vary) appendVary(reply, "Accept-Encoding");
    if (!negotiation.encoding) return payload;
    const compressor = createResponseCompressionStream(negotiation.encoding);
    onResponseCleanup(reply.raw, () => {
      if (!compressor.destroyed) compressor.destroy();
    });
    reply.header("Content-Encoding", negotiation.encoding);
    reply.removeHeader("content-length");
    return Readable.from([raw]).pipe(compressor);
  });
}
