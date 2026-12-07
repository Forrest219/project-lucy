import { EventEmitter } from "node:events";
import type { fork } from "node:child_process";
import { describe, expect, it } from "vitest";
import { boundedNodeChildEnv } from "../runtime/bounded-child-env.js";
import { collectDiagnosticIo } from "../runtime/diagnostic-collector.js";

describe("boundedNodeChildEnv", () => {
  it("bounds heap, semi-space, malloc arenas and libuv pool for short-lived Node helper children", () => {
    const env = boundedNodeChildEnv({ PATH: "/bin", UV_THREADPOOL_SIZE: "16" });
    expect(env.NODE_OPTIONS).toBe("--max-old-space-size=64 --max-semi-space-size=1");
    expect(env.MALLOC_ARENA_MAX).toBe("1");
    expect(env.UV_THREADPOOL_SIZE).toBe("2");
    expect(env.PATH).toBe("/bin");
  });

  it("keeps unrelated NODE_OPTIONS and replaces any inherited memory flags", () => {
    const env = boundedNodeChildEnv({
      NODE_OPTIONS: "--import /x.mjs --max-old-space-size=2048 --max-semi-space-size=8"
    });
    expect(env.NODE_OPTIONS).toBe("--import /x.mjs --max-old-space-size=64 --max-semi-space-size=1");
  });

  it("honours an explicit heap size and does not mutate the input", () => {
    const base = { NODE_OPTIONS: "--trace-warnings" };
    const env = boundedNodeChildEnv(base, 96);
    expect(env.NODE_OPTIONS).toBe("--trace-warnings --max-old-space-size=96 --max-semi-space-size=1");
    expect(base).toEqual({ NODE_OPTIONS: "--trace-warnings" });
  });

  it("starts the diagnostic collector child with the bounded environment", async () => {
    let captured: NodeJS.ProcessEnv | undefined;
    const child = Object.assign(new EventEmitter(), {
      send: () => true,
      kill: () => { queueMicrotask(() => child.emit("close", null, "SIGKILL")); return true; }
    });
    const fakeFork = ((_module: string, _args: unknown, options: { env?: NodeJS.ProcessEnv }) => {
      captured = options.env;
      return child;
    }) as unknown as typeof fork;
    const controller = new AbortController();
    const done = collectDiagnosticIo(controller.signal, {
      observations: [], ktxRuntime: { ready: true, status: "ready" }
    }, { fork: fakeFork }).catch(() => undefined);
    controller.abort();
    await done;
    expect(captured?.NODE_OPTIONS).toContain("--max-old-space-size=64");
    expect(captured?.MALLOC_ARENA_MAX).toBe("1");
  });
});
