import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, lstat, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { request as httpRequest, createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer, type Server as NetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createUdsIpcClient,
  createUdsIpcServer,
  IpcError,
  IPC_ENDPOINT_PATH,
  type IpcRequestContext,
  type UdsIpcServer
} from "./uds-provider.js";

let workDir: string;
let server: UdsIpcServer | undefined;
const cleanups: Array<() => Promise<void>> = [];

function socketPath(name = "app.sock"): string {
  return path.join(workDir, name);
}

function track(serverToClose: UdsIpcServer): UdsIpcServer {
  server = serverToClose;
  return serverToClose;
}

beforeEach(async () => {
  // os.tmpdir() is a symlink on macOS (/var → /private/var); sandbox and
  // listener permissions key on the resolved path, so bind under the real one.
  workDir = await mkdtemp(path.join(await realpath(os.tmpdir()), "lucy-ipc-"));
  server = undefined;
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
  await rm(workDir, { recursive: true, force: true });
});

type RawReply = { status: number; body: unknown; rawBody: string };

function rawExchange(
  target: string,
  body: string | Buffer,
  init?: { method?: string; path?: string; contentType?: string }
): Promise<RawReply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string | number> = {
      connection: "close",
      "content-length": Buffer.byteLength(body),
      "content-type": init?.contentType ?? "application/json"
    };
    const req = httpRequest({
      socketPath: target,
      host: "localhost",
      method: init?.method ?? "POST",
      path: init?.path ?? IPC_ENDPOINT_PATH,
      agent: false,
      headers
    });
    req.on("error", reject);
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          parsed = null;
        }
        resolve({ status: res.statusCode ?? 0, body: parsed, rawBody });
      });
    });
    req.end(body);
  });
}

async function bindRawSocket(target: string): Promise<NetServer> {
  const raw = createNetServer();
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        try {
          raw.close(() => resolve());
        } catch {
          resolve();
        }
      })
  );
  await new Promise<void>((resolve, reject) => {
    raw.once("error", reject);
    raw.once("listening", () => resolve());
    raw.listen(target);
  });
  return raw;
}

async function bindFakeHttpPeer(target: string, replyBody: string): Promise<HttpServer> {
  const fake = createHttpServer((req, res) => {
    const drain: Buffer[] = [];
    req.on("data", (chunk: Buffer) => drain.push(chunk));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end(replyBody);
    });
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        fake.close(() => resolve());
      })
  );
  await new Promise<void>((resolve, reject) => {
    fake.once("error", reject);
    fake.once("listening", () => resolve());
    fake.listen(target);
  });
  return fake;
}

describe("protocol: envelope round-trip", () => {
  it("dispatches method-specific handlers with version, correlation id and params", async () => {
    const seen: IpcRequestContext[] = [];
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        handlers: {
          "guard.sync": (params, ctx) => {
            seen.push(ctx);
            return { echoed: params };
          },
          "policy.snapshot": (_params, ctx) => {
            seen.push(ctx);
            return { rev: 12 };
          }
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("guard.sync", { opId: "op-1", rev: 12 })).resolves.toEqual({ echoed: { opId: "op-1", rev: 12 } });
    await expect(client.call("policy.snapshot")).resolves.toEqual({ rev: 12 });

    expect(seen).toHaveLength(2);
    expect(seen[0].method).toBe("guard.sync");
    expect(seen[1].method).toBe("policy.snapshot");
    expect(seen[0].id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/);
    expect(seen[0].id).not.toBe(seen[1].id);
  });

  it("returns undefined results as null without breaking the envelope", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { noop: () => undefined } }));
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("noop")).resolves.toBeNull();
  });

  it("rejects unknown methods with a typed error and keeps serving", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("missing.method")).rejects.toMatchObject({ code: "UNKNOWN_METHOD", retryable: false });
    await expect(client.call("ping")).resolves.toBe("pong");
  });

  it("propagates handler IpcError code, message and retryable flag", async () => {
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        handlers: {
          "config.forward": () => {
            throw new IpcError("ACCESS_GUARD_SYNC_UNAVAILABLE", "guard acknowledgement timed out", { retryable: true });
          }
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("config.forward", {})).rejects.toMatchObject({
      code: "ACCESS_GUARD_SYNC_UNAVAILABLE",
      message: "guard acknowledgement timed out",
      retryable: true
    });
  });

  it("sanitizes unexpected handler failures to a generic INTERNAL error", async () => {
    const secretish = "op-99 params must not surface";
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        handlers: {
          boom: () => {
            throw new Error(`failed for ${secretish}`);
          }
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("boom", {})).rejects.toMatchObject({ code: "INTERNAL", message: "IPC handler failed" });
  });

  it("resolves concurrent calls independently regardless of completion order", async () => {
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        handlers: {
          slow: async () => {
            await new Promise((resolve) => setTimeout(resolve, 60));
            return "slow-done";
          },
          fast: async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            return "fast-done";
          }
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath() });
    const [slow, fast] = await Promise.all([client.call("slow"), client.call("fast")]);
    expect(slow).toBe("slow-done");
    expect(fast).toBe("fast-done");
  });

  it("bounds calls by timeout and the caller can cancel via AbortSignal", async () => {
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        handlers: {
          hang: () => new Promise(() => {}),
          ping: () => "pong"
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath(), timeoutMs: 50 });
    await expect(client.call("hang")).rejects.toMatchObject({ code: "TIMEOUT", retryable: true });

    const controller = new AbortController();
    const cancelled = client.call("hang", undefined, { timeoutMs: 5_000, signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await expect(cancelled).rejects.toMatchObject({ code: "CANCELLED", retryable: false });

    await expect(client.call("ping")).resolves.toBe("pong");
  });

  it("signals a disconnected requester to a running handler", async () => {
    let handlerStarted!: () => void;
    let handlerAborted!: () => void;
    const started = new Promise<void>((resolve) => { handlerStarted = resolve; });
    const aborted = new Promise<void>((resolve) => { handlerAborted = resolve; });
    track(await createUdsIpcServer({
      socketPath: socketPath(),
      handlers: {
        wait: (_params, { signal }) => {
          signal.addEventListener("abort", handlerAborted, { once: true });
          handlerStarted();
          return aborted;
        }
      }
    }));
    const controller = new AbortController();
    const client = createUdsIpcClient({ socketPath: socketPath() });
    const call = client.call("wait", undefined, { signal: controller.signal });
    const outcome = expect(call).rejects.toMatchObject({ code: "CANCELLED" });
    await started;
    controller.abort();
    await outcome;
    await aborted;
  });

  it("reports unreachable sockets as a retryable UNAVAILABLE error", async () => {
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("ping")).rejects.toMatchObject({ code: "UNAVAILABLE", retryable: true });
  });

  it("rejects peer responses with a foreign protocol version", async () => {
    await bindFakeHttpPeer(socketPath(), JSON.stringify({ v: 99, id: "x", ok: true, result: null }));
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("ping")).rejects.toMatchObject({ code: "PROTOCOL_VERSION_MISMATCH" });
  });

  it("rejects peer responses whose correlation id does not match the request", async () => {
    await bindFakeHttpPeer(socketPath(), JSON.stringify({ v: 1, id: "someone-else", ok: true, result: null }));
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("ping")).rejects.toMatchObject({ code: "INVALID_ENVELOPE" });
  });
});

describe("protocol: hard size limits", () => {
  it("rejects an oversized inbound request body with 413 PAYLOAD_TOO_LARGE", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" }, maxRequestBytes: 64 }));
    const big = JSON.stringify({ v: 1, id: "abc", method: "ping", params: "x".repeat(256) });
    const reply = await rawExchange(socketPath(), big);
    expect(reply.status).toBe(413);
    expect(reply.body).toMatchObject({ ok: false, error: { code: "PAYLOAD_TOO_LARGE", retryable: false } });
  });

  it("lets the client enforce its own request cap before hitting the wire", async () => {
    let called = 0;
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        handlers: {
          ping: () => {
            called += 1;
            return "pong";
          }
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath(), maxRequestBytes: 64 });
    await expect(client.call("ping", "x".repeat(256))).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(called).toBe(0);
  });

  it("surfaces server-side PAYLOAD_TOO_LARGE through the client", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" }, maxRequestBytes: 64 }));
    const client = createUdsIpcClient({ socketPath: socketPath(), maxRequestBytes: 1024 });
    await expect(client.call("ping", "x".repeat(256))).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE", retryable: false });
  });

  it("replaces oversized handler results with a RESPONSE_TOO_LARGE envelope", async () => {
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        maxResponseBytes: 128,
        handlers: { fat: () => "y".repeat(512) }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("fat")).rejects.toMatchObject({ code: "RESPONSE_TOO_LARGE", retryable: false });
  });

  it("lets the client cap inbound response bytes", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { fat: () => "y".repeat(512) } }));
    const client = createUdsIpcClient({ socketPath: socketPath(), maxResponseBytes: 128 });
    await expect(client.call("fat")).rejects.toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });
});

describe("owner-only socket materialization", () => {
  it.skipIf(process.platform === "win32")("creates the socket directory 0700 and socket file 0600", async () => {
    const nested = path.join(workDir, "nested");
    const target = path.join(nested, "app.sock");
    track(await createUdsIpcServer({ socketPath: target, handlers: { ping: () => "pong" } }));

    const dirStat = await lstat(nested);
    expect(dirStat.isDirectory()).toBe(true);
    expect(dirStat.mode & 0o777).toBe(0o700);

    const sockStat = await lstat(target);
    expect(sockStat.isSocket()).toBe(true);
    expect(sockStat.mode & 0o777).toBe(0o600);

    const client = createUdsIpcClient({ socketPath: target });
    await expect(client.call("ping")).resolves.toBe("pong");
  });

  it("refuses a pre-existing shared directory without changing its mode", async () => {
    const loose = path.join(workDir, "loose");
    await mkdir(loose);
    await chmod(loose, 0o755);
    await expect(
      createUdsIpcServer({ socketPath: path.join(loose, "app.sock"), handlers: {} })
    ).rejects.toMatchObject({ code: "SOCKET_DIR_CONFLICT" });
    expect((await lstat(loose)).mode & 0o777).toBe(0o755);
  });

  it("rejects a path Unix would silently truncate", async () => {
    const target = path.join(workDir, "socket", "x".repeat(110));
    await expect(createUdsIpcServer({ socketPath: target, handlers: {} })).rejects.toMatchObject({
      code: "SOCKET_PATH_CONFLICT"
    });
  });

  it.skipIf(process.platform === "win32")("refuses a symlinked socket directory instead of following it", async () => {
    const realDir = path.join(workDir, "real");
    await mkdir(realDir, { mode: 0o700 });
    const linkDir = path.join(workDir, "link");
    await symlink(realDir, linkDir, "dir");
    await expect(
      createUdsIpcServer({ socketPath: path.join(linkDir, "app.sock"), handlers: { ping: () => "pong" } })
    ).rejects.toMatchObject({ name: "IpcBindError", code: "SOCKET_DIR_CONFLICT" });
  });

  it("rejects a relative socketPath", async () => {
    await expect(createUdsIpcServer({ socketPath: "app.sock", handlers: {} })).rejects.toMatchObject({
      name: "IpcBindError",
      code: "SOCKET_DIR_CONFLICT"
    });
  });
});

describe("socket ownership", () => {
  it("leaves a crashed peer's stale socket for the supervisor", async () => {
    const target = socketPath();
    const childScript = "require('node:net').createServer().listen(process.argv[1], () => console.log('bound'));";
    const child = spawn(process.execPath, ["-e", childScript, target], { stdio: ["ignore", "pipe", "inherit"] });
    const exited = once(child, "exit");
    try {
      const [data] = await once(child.stdout, "data");
      expect(String(data)).toMatch(/bound/);
    } finally {
      child.kill("SIGKILL");
      await exited;
    }

    await expect(createUdsIpcServer({ socketPath: target, handlers: {} })).rejects.toMatchObject({
      code: "SOCKET_IN_USE"
    });
    expect((await lstat(target)).isSocket()).toBe(true);
  });

  it("refuses to displace a socket owned by a live process", async () => {
    const target = socketPath();
    const raw = await bindRawSocket(target);
    raw.on("connection", (conn) => conn.end());
    await expect(createUdsIpcServer({ socketPath: target, handlers: { ping: () => "pong" } })).rejects.toMatchObject({
      name: "IpcBindError",
      code: "SOCKET_IN_USE"
    });
  });

  it("refuses to unlink a regular file at the socket path", async () => {
    const target = socketPath();
    await writeFile(target, "not a socket");
    await expect(createUdsIpcServer({ socketPath: target, handlers: { ping: () => "pong" } })).rejects.toMatchObject({
      name: "IpcBindError",
      code: "SOCKET_PATH_CONFLICT"
    });
    expect((await lstat(target)).isFile()).toBe(true);
  });

  it("refuses a symlink at the socket path without removing it", async () => {
    const target = socketPath();
    await symlink(path.join(workDir, "nowhere"), target);
    await expect(createUdsIpcServer({ socketPath: target, handlers: { ping: () => "pong" } })).rejects.toMatchObject({
      name: "IpcBindError",
      code: "SOCKET_PATH_CONFLICT"
    });
    expect((await lstat(target)).isSymbolicLink()).toBe(true);
  });
});

describe("invalid input handling", () => {
  it("rejects malformed JSON with 400 INVALID_ENVELOPE", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const reply = await rawExchange(socketPath(), "this is not json");
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ ok: false, error: { code: "INVALID_ENVELOPE" } });
  });

  it.each([
    ["an array", "[]"],
    ["a missing version", JSON.stringify({ id: "abc", method: "ping" })],
    ["a missing correlation id", JSON.stringify({ v: 1, method: "ping" })],
    ["an illegal correlation id", JSON.stringify({ v: 1, id: "has spaces", method: "ping" })],
    ["a missing method", JSON.stringify({ v: 1, id: "abc" })],
    ["a malformed method", JSON.stringify({ v: 1, id: "abc", method: "not a method!" })]
  ])("rejects %s with 400 INVALID_ENVELOPE", async (_label, body) => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const reply = await rawExchange(socketPath(), body);
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ ok: false, error: { code: "INVALID_ENVELOPE" } });
  });

  it("rejects a foreign envelope version with PROTOCOL_VERSION_MISMATCH", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const reply = await rawExchange(socketPath(), JSON.stringify({ v: 2, id: "abc", method: "ping" }));
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ ok: false, error: { code: "PROTOCOL_VERSION_MISMATCH" } });
  });

  it("rejects unknown methods on the wire while echoing the correlation id", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const reply = await rawExchange(socketPath(), JSON.stringify({ v: 1, id: "corr-123", method: "ghost.method" }));
    expect(reply.status).toBe(404);
    expect(reply.body).toMatchObject({ id: "corr-123", ok: false, error: { code: "UNKNOWN_METHOD" } });
  });

  it("rejects non-POST verbs, foreign paths and non-JSON content types", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const getReply = await rawExchange(socketPath(), "", { method: "GET" });
    expect(getReply.status).toBe(405);
    expect(getReply.body).toMatchObject({ ok: false, error: { code: "INVALID_ENVELOPE" } });

    const pathReply = await rawExchange(socketPath(), "{}", { path: "/elsewhere" });
    expect(pathReply.status).toBe(404);
    expect(pathReply.body).toMatchObject({ ok: false, error: { code: "INVALID_ENVELOPE" } });

    const typeReply = await rawExchange(socketPath(), "{}", { contentType: "text/plain" });
    expect(typeReply.status).toBe(415);
    expect(typeReply.body).toMatchObject({ ok: false, error: { code: "INVALID_ENVELOPE" } });
  });

  it("rejects client-side malformed method names before hitting the wire", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    const client = createUdsIpcClient({ socketPath: socketPath() });
    await expect(client.call("Bad Method")).rejects.toMatchObject({ code: "INVALID_ENVELOPE" });
  });
});

describe("controlled successful-reply drop (private UDS lost-reply harness)", () => {
  it("destroys the response after the handler returns so the dialer sees UNAVAILABLE", async () => {
    let ran = 0;
    let dropOnce = true;
    track(
      await createUdsIpcServer({
        socketPath: socketPath(),
        shouldDropSuccessfulReply: () => {
          if (!dropOnce) return false;
          dropOnce = false;
          return true;
        },
        handlers: {
          ping: () => {
            ran += 1;
            return "pong";
          }
        }
      })
    );
    const client = createUdsIpcClient({ socketPath: socketPath(), timeoutMs: 1_000 });
    await expect(client.call("ping")).rejects.toMatchObject({ code: "UNAVAILABLE", retryable: true });
    expect(ran).toBe(1);
    await expect(client.call("ping")).resolves.toBe("pong");
    expect(ran).toBe(2);
  });
});

describe("close lifecycle", () => {
  it("unlinks its socket on close and refuses further calls", async () => {
    const target = socketPath();
    track(await createUdsIpcServer({ socketPath: target, handlers: { ping: () => "pong" } }));
    const client = createUdsIpcClient({ socketPath: target });
    await expect(client.call("ping")).resolves.toBe("pong");

    await server?.close();
    server = undefined;
    await expect(lstat(target)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(client.call("ping")).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("tolerates a second close", async () => {
    track(await createUdsIpcServer({ socketPath: socketPath(), handlers: { ping: () => "pong" } }));
    await server?.close();
    await expect(server?.close()).resolves.toBeUndefined();
    server = undefined;
  });
});
