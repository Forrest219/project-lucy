import { randomUUID } from "node:crypto";
import type { IpcMethodHandler, UdsIpcClient } from "../ipc/uds-provider.js";
import type { KtxMcpReloadResult } from "../ktx-mcp-reload.js";
import { acquireMcpReloadWindow, reloadInflightGraceMs, type McpReloadLease } from "./mcp-process-work.js";

const OPEN = "catalogReload.open";
const CLOSE = "catalogReload.close";
const MAX_WINDOW = 70_000; // upstream deadline (60s), plus drain and IPC
type Reload = () => Promise<KtxMcpReloadResult>;

// This is only a traffic hold. It cannot release a WAL guard or attest activation.
export function createCatalogReloadHandlers(): Record<string, IpcMethodHandler> {
  let current: { lease: McpReloadLease; timer: NodeJS.Timeout; id: string } | undefined;
  function finish(id: string, ok: boolean) {
    if (!current || current.id !== id) return false;
    clearTimeout(current.timer);
    current.lease.release(ok ? "ok" : "failed");
    current = undefined;
    return true;
  }
  return {
    [OPEN]: async (_, { signal }) => {
      if (current || signal.aborted) throw new Error("catalog_reload_busy");
      const id = randomUUID();
      const lease = acquireMcpReloadWindow(id, Date.now() + MAX_WINDOW, true);
      const timer = setTimeout(() => finish(id, false), MAX_WINDOW);
      timer.unref();
      current = { lease, timer, id };
      try {
        if (!await lease.waitForIdle(reloadInflightGraceMs()) || signal.aborted) throw new Error("catalog_reload_not_drained");
        lease.assertCanProceed();
        return { id };
      } catch (error) {
        finish(id, false);
        throw error;
      }
    },
    [CLOSE]: (payload) => {
      const input = payload as { id?: unknown; ok?: unknown } | null;
      if (typeof input?.id !== "string" || typeof input.ok !== "boolean" || !finish(input.id, input.ok)) {
        throw new Error("catalog_reload_owner_changed");
      }
      return { closed: true };
    }
  };
}

export function withProxyCatalogReload(client: UdsIpcClient) {
  return async (reload: Reload): Promise<KtxMcpReloadResult> => {
    const opened = await client.call<{ id: string }>(OPEN, {}, { timeoutMs: reloadInflightGraceMs() + 3000 });
    if (typeof opened?.id !== "string" || !opened.id) throw new Error("catalog_reload_unconfirmed");
    let ok = false;
    try {
      const result = await reload();
      ok = result.status === "reloaded" || result.status === "started";
      return result;
    } finally {
      const receipt = await client.call<{ closed: boolean }>(CLOSE, { id: opened.id, ok });
      if (receipt?.closed !== true) throw new Error("catalog_reload_release_unconfirmed");
    }
  };
}
