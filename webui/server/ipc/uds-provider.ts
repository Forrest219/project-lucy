/**
 * REQ-0171 T03 transport slice — owner-only Unix Domain Socket IPC provider.
 *
 * One provider module reused by both processes of the REQ-0171 §1 topology:
 * `lucy-control-plane` creates the listener with method-specific handlers
 * injected, `lucy-mcp-proxy` (data plane) dials the same endpoint as a client.
 * The wire is Node HTTP 1.1 carried over an explicit Unix Domain Socket
 * (`socketPath`, never TCP), with a typed JSON envelope on top.
 *
 * Security contract (fail-closed):
 * - The socket lives in a private directory created/verified as mode 0700 and
 *   never followed through a symlink; a symlinked or non-directory entry at the
 *   directory position is rejected outright instead of being trusted.
 * - The socket file itself is tightened to mode 0600 right after `listen`.
 *   Owner-only enforcement comes from the 0700 directory; the 0600 socket file
 *   is defense in depth (there is an unavoidable listen→chmod window, and the
 *   directory is what closes it to other UIDs).
 * - Existing socket leaves are never removed by the transport. The supervisor
 *   cleans a crashed child's owned leaf before spawning that child's successor.
 * - Request and response bytes carry hard caps on both ends; every call has a
 *   bounded timeout and supports AbortSignal cancellation.
 * - This module never logs and never echoes request params into error text.
 *   Unexpected handler failures surface as a generic INTERNAL error on the
 *   wire so unexpected detail cannot leak payloads.
 */

import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";
import path from "node:path";

export const IPC_PROTOCOL_VERSION = 1;
export const IPC_ENDPOINT_PATH = "/rpc/v1";

/** Aligned with the REQ-0171 §3 3-second acknowledgement budget; callers with longer work pass their own deadline. */
export const IPC_DEFAULT_TIMEOUT_MS = 3_000;
export const IPC_DEFAULT_MAX_REQUEST_BYTES = 128 * 1024;
export const IPC_DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;

const SERVER_HEADERS_TIMEOUT_MS = 5_000;
const SERVER_REQUEST_TIMEOUT_MS = 10_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const WIRE_ERROR_HEADER = "x-lucy-ipc-error";
const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_ERROR_MESSAGE_LENGTH = 512;

const CORRELATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const METHOD_NAME_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+){0,3}$/;
const MAX_METHOD_LENGTH = 128;
const MAX_SOCKET_PATH_BYTES = 103;

export type IpcTransportErrorCode =
  | "PROTOCOL_VERSION_MISMATCH"
  | "INVALID_ENVELOPE"
  | "UNKNOWN_METHOD"
  | "PAYLOAD_TOO_LARGE"
  | "RESPONSE_TOO_LARGE"
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "CANCELLED"
  | "INTERNAL";

/**
 * Wire-level failure. `code` is an {@link IpcTransportErrorCode} when produced
 * by the transport itself, or an application-level code (e.g.
 * `ACCESS_GUARD_SYNC_UNAVAILABLE`) when produced by an injected handler.
 */
export class IpcError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, options?: { retryable?: boolean; cause?: unknown }) {
    super(message, options && options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "IpcError";
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

export type IpcBindErrorCode = "SOCKET_IN_USE" | "SOCKET_PATH_CONFLICT" | "SOCKET_DIR_CONFLICT";

/** Listener-side bind classification: live binding, wrong entry type or untrusted directory. */
export class IpcBindError extends Error {
  readonly code: IpcBindErrorCode;

  constructor(code: IpcBindErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options && options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "IpcBindError";
    this.code = code;
  }
}

export type IpcRequestEnvelope = {
  v: number;
  id: string;
  method: string;
  params?: unknown;
};

export type IpcResponseEnvelope =
  | { v: number; id: string; ok: true; result: unknown }
  | { v: number; id: string; ok: false; error: { code: string; message: string; retryable: boolean } };

export type IpcRequestContext = {
  id: string;
  method: string;
  signal: AbortSignal;
};

export type IpcMethodHandler = (params: unknown, context: IpcRequestContext) => unknown | Promise<unknown>;

function protocolError(code: IpcTransportErrorCode, message: string, retryable = false): IpcError {
  return new IpcError(code, message, { retryable });
}

function errorEnvelope(id: string, code: string, message: string, retryable = false): IpcResponseEnvelope {
  return { v: IPC_PROTOCOL_VERSION, id, ok: false, error: { code, message, retryable } };
}

function isErrno(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && "code" in err;
}

function errnoOf(err: unknown): string | undefined {
  return isErrno(err) && typeof err.code === "string" ? err.code : undefined;
}

function assertValidMethodName(method: string): void {
  if (typeof method !== "string" || method.length === 0 || method.length > MAX_METHOD_LENGTH || !METHOD_NAME_RE.test(method)) {
    throw protocolError("INVALID_ENVELOPE", "IPC method name is missing or not well-formed");
  }
}

function normalizeRequestEnvelope(payload: unknown): IpcRequestEnvelope {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw protocolError("INVALID_ENVELOPE", "IPC request envelope must be a JSON object");
  }
  const candidate = payload as Record<string, unknown>;
  if (candidate.v === undefined || candidate.v === null) {
    throw protocolError("INVALID_ENVELOPE", "IPC request envelope is missing the protocol version");
  }
  if (candidate.v !== IPC_PROTOCOL_VERSION) {
    throw protocolError("PROTOCOL_VERSION_MISMATCH", "Peer speaks an unsupported IPC protocol version");
  }
  if (typeof candidate.id !== "string" || !CORRELATION_ID_RE.test(candidate.id)) {
    throw protocolError("INVALID_ENVELOPE", "IPC correlation id is missing or invalid");
  }
  assertValidMethodName(candidate.method as string);
  return {
    v: IPC_PROTOCOL_VERSION,
    id: candidate.id,
    method: candidate.method as string,
    ...(Object.hasOwn(candidate, "params") ? { params: candidate.params } : {})
  };
}

function resolveSocketPath(socketPath: string): string {
  if (!path.isAbsolute(socketPath) || socketPath.includes("\0")) {
    throw new IpcBindError("SOCKET_DIR_CONFLICT", "IPC socketPath must be an absolute filesystem path");
  }
  const resolved = path.resolve(socketPath);
  if (Buffer.byteLength(resolved) > MAX_SOCKET_PATH_BYTES) {
    throw new IpcBindError("SOCKET_PATH_CONFLICT", "IPC socketPath exceeds the supported Unix socket path length");
  }
  return resolved;
}

async function ensureOwnerOnlyDirectory(dir: string): Promise<void> {
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (err) {
    if (errnoOf(err) !== "EEXIST") throw err;
  }
  const stat = await lstat(dir);
  if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700 || stat.uid !== process.geteuid?.()) {
    throw new IpcBindError("SOCKET_DIR_CONFLICT", "IPC socket directory must be a private directory owned by this user");
  }
}

function listenOnce(server: Server, socketPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onListening = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      server.off("error", onError);
      server.off("listening", onListening);
    };
    server.on("error", onError);
    server.on("listening", onListening);
    server.listen(socketPath);
  });
}

async function bindToSocket(server: Server, socketPath: string): Promise<void> {
  let existing;
  try {
    existing = await lstat(socketPath);
  } catch (err) {
    if (errnoOf(err) !== "ENOENT") throw err;
  }
  if (existing && !existing.isSocket()) {
    throw new IpcBindError("SOCKET_PATH_CONFLICT", "A non-socket entry exists at the IPC socket path");
  }
  try {
    await listenOnce(server, socketPath);
  } catch (err) {
    if (errnoOf(err) === "EADDRINUSE") {
      throw new IpcBindError("SOCKET_IN_USE", "The IPC socket path is already in use", { cause: err });
    }
    throw err;
  }
}

type ReadResult = { body: Buffer; tooLarge: boolean };

function readBodyBounded(req: IncomingMessage, limit: number): Promise<ReadResult> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const disconnect = () => {
      if (settled) return;
      settled = true;
      reject(new Error("IPC request closed before the full body arrived"));
    };
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.byteLength;
      if (size > limit) {
        settled = true;
        chunks.length = 0;
        req.pause();
        resolve({ body: Buffer.alloc(0), tooLarge: true });
        return;
      }
      chunks.push(chunk);
    });
    req.once("end", () => {
      if (settled) return;
      if (!req.complete) {
        disconnect();
        return;
      }
      settled = true;
      resolve({ body: Buffer.concat(chunks, size), tooLarge: false });
    });
    req.once("error", disconnect);
    req.once("close", disconnect);
  });
}

function writeRaw(res: ServerResponse, statusCode: number, body: Buffer): void {
  try {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(statusCode, {
      "content-type": "application/json; charset=utf-8",
      "content-length": body.byteLength,
      connection: "close"
    });
    res.end(body);
  } catch {
    res.destroy();
  }
}

export type UdsIpcSuccessfulReplyDrop = {
  method: string;
  params: unknown;
  result: unknown;
};

export type UdsIpcServerOptions = {
  /** Absolute path of the Unix Domain Socket. Its parent dir must not be a symlink. */
  socketPath: string;
  /** Method-specific handlers injected by the owning process (e.g. config forward, guard sync). */
  handlers: Readonly<Record<string, IpcMethodHandler>>;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  /**
   * Controlled fault hook (tests / injection harnesses only). Called after a
   * method handler returns successfully. Returning true destroys the HTTP
   * response without writing — simulating a private UDS lost-reply after the
   * sole writer has already committed. Must not be used as a product feature.
   */
  shouldDropSuccessfulReply?: (info: UdsIpcSuccessfulReplyDrop) => boolean;
};

export type UdsIpcServer = {
  readonly socketPath: string;
  close(): Promise<void>;
};

export async function createUdsIpcServer(options: UdsIpcServerOptions): Promise<UdsIpcServer> {
  const socketPath = resolveSocketPath(options.socketPath);
  const maxRequestBytes = options.maxRequestBytes ?? IPC_DEFAULT_MAX_REQUEST_BYTES;
  const maxResponseBytes = options.maxResponseBytes ?? IPC_DEFAULT_MAX_RESPONSE_BYTES;
  if (!Number.isSafeInteger(maxRequestBytes) || maxRequestBytes <= 0) throw new TypeError("maxRequestBytes must be a positive integer");
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) throw new TypeError("maxResponseBytes must be a positive integer");

  const handlers = new Map(Object.entries(options.handlers));
  for (const [name, handler] of handlers) {
    assertValidMethodName(name);
    if (typeof handler !== "function") throw new TypeError(`IPC handler for ${name} must be a function`);
  }

  const writeResponse = (res: ServerResponse, status: number, envelope: IpcResponseEnvelope): void => {
    const body = Buffer.from(JSON.stringify(envelope), "utf8");
    if (body.byteLength <= maxResponseBytes) {
      writeRaw(res, status, body);
      return;
    }
    if (res.destroyed || res.writableEnded) return;
    res.setHeader(WIRE_ERROR_HEADER, "RESPONSE_TOO_LARGE");
    writeRaw(res, 502, Buffer.alloc(0));
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse, signal: AbortSignal): Promise<void> => {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      writeResponse(res, 405, errorEnvelope("", "INVALID_ENVELOPE", "IPC endpoint only accepts POST"));
      return;
    }
    if (req.url !== IPC_ENDPOINT_PATH) {
      writeResponse(res, 404, errorEnvelope("", "INVALID_ENVELOPE", "Unknown IPC endpoint path"));
      return;
    }
    const contentType = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      writeResponse(res, 415, errorEnvelope("", "INVALID_ENVELOPE", "IPC endpoint requires application/json"));
      return;
    }

    const read = Number(req.headers["content-length"]) > maxRequestBytes
      ? { body: Buffer.alloc(0), tooLarge: true }
      : await readBodyBounded(req, maxRequestBytes);
    if (read.tooLarge) {
      writeResponse(res, 413, errorEnvelope("", "PAYLOAD_TOO_LARGE", "IPC request exceeds the hard size limit"));
      return;
    }
    if (signal.aborted) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(read.body.toString("utf8"));
    } catch {
      writeResponse(res, 400, errorEnvelope("", "INVALID_ENVELOPE", "IPC request body is not valid JSON"));
      return;
    }
    let envelope: IpcRequestEnvelope;
    try {
      envelope = normalizeRequestEnvelope(parsed);
    } catch (err) {
      const ipcError = err instanceof IpcError ? err : protocolError("INVALID_ENVELOPE", "IPC request envelope is invalid");
      writeResponse(res, 400, errorEnvelope("", ipcError.code, ipcError.message));
      return;
    }

    const handler = handlers.get(envelope.method);
    if (!handler) {
      writeResponse(res, 404, errorEnvelope(envelope.id, "UNKNOWN_METHOD", "IPC method is not registered on this peer"));
      return;
    }
    try {
      const result = await handler(envelope.params, { id: envelope.id, method: envelope.method, signal });
      const normalized = result ?? null;
      if (
        options.shouldDropSuccessfulReply?.({
          method: envelope.method,
          params: envelope.params,
          result: normalized
        }) === true
      ) {
        // Handler already finished (e.g. sole-writer commit). Destroy without a
        // body so the dialer sees an ambiguous transport failure, not an app error.
        if (!res.destroyed) res.destroy();
        return;
      }
      writeResponse(res, 200, { v: IPC_PROTOCOL_VERSION, id: envelope.id, ok: true, result: normalized });
    } catch (err) {
      if (err instanceof IpcError && ERROR_CODE_RE.test(err.code) && err.message.length <= MAX_ERROR_MESSAGE_LENGTH) {
        writeResponse(res, 200, errorEnvelope(envelope.id, err.code, err.message, err.retryable));
      } else {
        writeResponse(res, 200, errorEnvelope(envelope.id, "INTERNAL", "IPC handler failed"));
      }
    }
  };

  const server = createServer(
    {
      headersTimeout: SERVER_HEADERS_TIMEOUT_MS,
      requestTimeout: SERVER_REQUEST_TIMEOUT_MS,
      connectionsCheckingInterval: 1_000,
      keepAliveTimeout: 0
    },
    (req, res) => {
      const controller = new AbortController();
      res.once("close", () => {
        if (!res.writableFinished) controller.abort();
      });
      handleRequest(req, res, controller.signal).catch(() => {
        writeResponse(res, 500, errorEnvelope("", "INTERNAL", "IPC transport failure"));
      });
    }
  );

  await ensureOwnerOnlyDirectory(path.dirname(socketPath));
  await bindToSocket(server, socketPath);
  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (!closePromise) {
      closePromise = new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections();
      });
    }
    return closePromise;
  };
  try {
    await chmod(socketPath, 0o600);
  } catch (err) {
    await close();
    throw err;
  }

  return { socketPath, close };
}

export type UdsIpcCallOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type UdsIpcClientOptions = {
  socketPath: string;
  timeoutMs?: number;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
};

export type UdsIpcClient = {
  call<TResult = unknown>(method: string, params?: unknown, options?: UdsIpcCallOptions): Promise<TResult>;
};

function normalizeResponseEnvelope(payload: unknown, expectedId: string): IpcResponseEnvelope {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw protocolError("UNAVAILABLE", "IPC peer returned a non-envelope response", true);
  }
  const candidate = payload as Record<string, unknown>;
  if (candidate.v !== IPC_PROTOCOL_VERSION) {
    throw protocolError("PROTOCOL_VERSION_MISMATCH", "IPC peer speaks an unsupported protocol version");
  }
  if (candidate.id !== expectedId) {
    throw protocolError("INVALID_ENVELOPE", "IPC response correlation id does not match the request");
  }
  if (candidate.ok === true && Object.hasOwn(candidate, "result")) {
    return { v: IPC_PROTOCOL_VERSION, id: expectedId, ok: true, result: candidate.result };
  }
  if (candidate.ok === false && candidate.error && typeof candidate.error === "object" && !Array.isArray(candidate.error)) {
    const wireError = candidate.error as Record<string, unknown>;
    if (
      typeof wireError.code === "string" && ERROR_CODE_RE.test(wireError.code)
      && typeof wireError.message === "string" && wireError.message.length <= MAX_ERROR_MESSAGE_LENGTH
      && typeof wireError.retryable === "boolean"
    ) {
      return {
        v: IPC_PROTOCOL_VERSION, id: expectedId, ok: false,
        error: { code: wireError.code, message: wireError.message, retryable: wireError.retryable }
      };
    }
  }
  throw protocolError("UNAVAILABLE", "IPC peer returned a malformed response envelope", true);
}

export function createUdsIpcClient(options: UdsIpcClientOptions): UdsIpcClient {
  const socketPath = resolveSocketPath(options.socketPath);
  const defaultTimeoutMs = options.timeoutMs ?? IPC_DEFAULT_TIMEOUT_MS;
  const maxRequestBytes = options.maxRequestBytes ?? IPC_DEFAULT_MAX_REQUEST_BYTES;
  const maxResponseBytes = options.maxResponseBytes ?? IPC_DEFAULT_MAX_RESPONSE_BYTES;
  if (!Number.isSafeInteger(defaultTimeoutMs) || defaultTimeoutMs <= 0 || defaultTimeoutMs > MAX_TIMER_DELAY_MS) {
    throw new TypeError("timeoutMs must be a positive integer within the timer range");
  }
  if (!Number.isSafeInteger(maxRequestBytes) || maxRequestBytes <= 0) throw new TypeError("maxRequestBytes must be a positive integer");
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) throw new TypeError("maxResponseBytes must be a positive integer");

  const call = async <TResult>(method: string, params?: unknown, callOptions?: UdsIpcCallOptions): Promise<TResult> => {
    assertValidMethodName(method);
    const id = randomUUID();
    const envelope: IpcRequestEnvelope = {
      v: IPC_PROTOCOL_VERSION,
      id,
      method,
      ...(params === undefined ? {} : { params })
    };
    let body: Buffer;
    try {
      body = Buffer.from(JSON.stringify(envelope), "utf8");
    } catch {
      throw protocolError("INVALID_ENVELOPE", "IPC params are not JSON-serializable");
    }
    if (body.byteLength > maxRequestBytes) {
      throw protocolError("PAYLOAD_TOO_LARGE", "IPC request exceeds the hard size limit");
    }
    const timeoutMs = callOptions?.timeoutMs ?? defaultTimeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
      throw new TypeError("timeoutMs must be a positive integer within the timer range");
    }
    return invoke(socketPath, body, id, timeoutMs, maxResponseBytes, callOptions?.signal) as Promise<TResult>;
  };

  return { call };
}

function invoke(
  socketPath: string,
  body: Buffer,
  id: string,
  timeoutMs: number,
  maxResponseBytes: number,
  signal?: AbortSignal
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let req: ClientRequest | null = null;
    const timer = setTimeout(() => {
      req?.destroy();
      fail(protocolError("TIMEOUT", "IPC call exceeded its deadline", true));
    }, timeoutMs);
    const onAbort = () => {
      req?.destroy();
      fail(protocolError("CANCELLED", "IPC call was cancelled by the caller"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const fail = (error: IpcError) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const succeed = (value: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    req = httpRequest({
      socketPath,
      host: "localhost",
      path: IPC_ENDPOINT_PATH,
      method: "POST",
      agent: false,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-length": body.byteLength,
        connection: "close"
      }
    });

    req.on("error", (err: NodeJS.ErrnoException) => {
      const code = errnoOf(err);
      if (code === "ENOENT" || code === "ECONNREFUSED") {
        fail(protocolError("UNAVAILABLE", "IPC socket is not reachable", true));
      } else {
        fail(protocolError("UNAVAILABLE", "IPC transport error", true));
      }
    });
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        if (settled) return;
        size += chunk.byteLength;
        if (size > maxResponseBytes) {
          res.destroy();
          fail(protocolError("RESPONSE_TOO_LARGE", "IPC response exceeds the hard size limit"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", () => fail(protocolError("UNAVAILABLE", "IPC transport error", true)));
      res.on("end", () => {
        if (settled) return;
        if (res.statusCode === 413) {
          fail(protocolError("PAYLOAD_TOO_LARGE", "IPC request exceeds the peer's hard size limit"));
          return;
        }
        if (res.statusCode === 502 && res.headers[WIRE_ERROR_HEADER] === "RESPONSE_TOO_LARGE") {
          fail(protocolError("RESPONSE_TOO_LARGE", "IPC response exceeds the peer's hard size limit"));
          return;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
        } catch {
          fail(protocolError("UNAVAILABLE", `IPC peer returned a non-JSON response (HTTP ${res.statusCode ?? 0})`, true));
          return;
        }
        try {
          const responseEnvelope = normalizeResponseEnvelope(payload, id);
          if (responseEnvelope.ok && res.statusCode !== 200) {
            fail(protocolError("UNAVAILABLE", "IPC peer returned success with a failed HTTP status", true));
          } else if (responseEnvelope.ok) {
            succeed(responseEnvelope.result);
          } else {
            fail(new IpcError(responseEnvelope.error.code, responseEnvelope.error.message, { retryable: responseEnvelope.error.retryable }));
          }
        } catch (err) {
          fail(err instanceof IpcError ? err : protocolError("UNAVAILABLE", "IPC transport error", true));
        }
      });
    });
    req.end(body);
  });
}
