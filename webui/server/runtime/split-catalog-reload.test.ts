import { afterEach, expect, it, vi } from "vitest";
import { createCatalogReloadHandlers, withProxyCatalogReload } from "./split-catalog-reload.js";
import { currentMcpReloadWindow, resetMcpReloadWorkForTests } from "./mcp-process-work.js";

afterEach(() => {
  vi.useRealTimers();
  resetMcpReloadWorkForTests();
});

function proxy() {
  const handlers = createCatalogReloadHandlers();
  return {
    async call<T>(method: string, payload?: unknown) {
      return await handlers[method](payload, { id: "one", method, signal: new AbortController().signal }) as T;
    }
  };
}

it("holds admission only for the execution change and rejects a stale close", async () => {
  const client = proxy();
  const run = withProxyCatalogReload(client);
  await run(async () => {
    expect(currentMcpReloadWindow()).toBeTruthy();
    await expect(client.call("catalogReload.close", { id: "previous", ok: true })).rejects.toThrow();
    await expect(client.call("catalogReload.open")).rejects.toThrow();
    expect(currentMcpReloadWindow()).toBeTruthy();
    return { status: "reloaded", detail: "" };
  });
  expect(currentMcpReloadWindow()).toBeNull();
});

it("fails and releases on execution error without replaying the query", async () => {
  const reload = vi.fn(async () => { throw new Error("executor unavailable"); });
  await expect(withProxyCatalogReload(proxy())(reload)).rejects.toThrow("executor unavailable");
  expect(reload).toHaveBeenCalledTimes(1);
  expect(currentMcpReloadWindow()).toBeNull();
});

it("expires a lost controller lease without releasing a newer window", async () => {
  vi.useFakeTimers();
  const client = proxy();
  const old = await client.call<{id: string}>("catalogReload.open");
  await vi.advanceTimersByTimeAsync(70_001);
  expect(currentMcpReloadWindow()).toBeNull();
  const next = await client.call<{id: string}>("catalogReload.open");
  await expect(client.call("catalogReload.close", { id: old.id, ok: true })).rejects.toThrow();
  expect(currentMcpReloadWindow()?.requestId).toBe(next.id);
  await client.call("catalogReload.close", { id: next.id, ok: false });
});
