/**
 * REQ-0208 D3 — per-connection capacity overrides from `ktx.yaml`.
 *
 * The MCP proxy is a separate process from the WebUI, so the display-generation
 * barrier cannot refresh it. Refresh path: load once at proxy startup, then
 * `fs.watch(ktx.yaml)`; if the watcher is unavailable (or silently misses
 * events on a bind mount), a 5s mtime stat backstop catches up. The query hot
 * path never reads the file.
 */

import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { readCatalogYaml } from "../catalog-yaml-cache.js";
import { getMcpExecutionCapacity } from "./mcp-execution-capacity.js";

const REFRESH_INTERVAL_MS = 5_000;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function readConnectionCapacityOverrides(
  projectRoot: string
): Promise<Record<string, number>> {
  const config = asRecord(await readCatalogYaml(path.join(projectRoot, "ktx.yaml")));
  const connections = asRecord(config.connections);
  const limits = getMcpExecutionCapacity().getLimits();
  const overrides: Record<string, number> = {};
  for (const [connectionId, raw] of Object.entries(connections)) {
    const connection = asRecord(raw);
    const capacity = asRecord(connection.mcp_capacity);
    const rawLimit = capacity.max_inflight;
    if (rawLimit === undefined) continue;
    const limit = Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1) {
      console.warn(
        `[mcp-capacity] connection ${connectionId} mcp_capacity.max_inflight is not a positive integer; ignored`
      );
      continue;
    }
    if (!(limit > limits.agent && limit <= limits.global)) {
      console.warn(
        `[mcp-capacity] connection ${connectionId} mcp_capacity.max_inflight=${limit} must satisfy agent < limit <= global (${limits.agent}/${limits.global}); ignored`
      );
      continue;
    }
    overrides[connectionId] = limit;
  }
  return overrides;
}

export async function refreshConnectionCapacityOverrides(
  projectRoot: string
): Promise<Record<string, number>> {
  const overrides = await readConnectionCapacityOverrides(projectRoot);
  getMcpExecutionCapacity().setConnectionLimits(overrides);
  return overrides;
}

/**
 * Start the refresh loop. Returns an idempotent stop function.
 */
export function startConnectionCapacityWatcher(projectRoot: string): () => void {
  let stopped = false;
  let debounce: NodeJS.Timeout | undefined;
  let watcher: FSWatcher | undefined;
  let lastMtime = 0;

  const refresh = () => {
    if (stopped) return;
    void refreshConnectionCapacityOverrides(projectRoot).catch((error) => {
      console.warn(
        "[mcp-capacity] failed to refresh per-connection limits:",
        error instanceof Error ? error.message : error
      );
    });
  };

  const schedule = () => {
    if (stopped) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(refresh, 100);
    debounce.unref?.();
  };

  try {
    watcher = watch(path.join(projectRoot, "ktx.yaml"), { persistent: false }, schedule);
    watcher.on("error", () => {
      watcher?.close();
      watcher = undefined;
    });
  } catch {
    watcher = undefined;
  }

  const interval = setInterval(() => {
    if (stopped) return;
    void stat(path.join(projectRoot, "ktx.yaml"))
      .then((info) => {
        if (info.mtimeMs === lastMtime) return;
        lastMtime = info.mtimeMs;
        refresh();
      })
      .catch(() => undefined);
  }, REFRESH_INTERVAL_MS);
  interval.unref?.();

  // Initial load, then the watcher/stat backstop keeps it current.
  refresh();

  return () => {
    if (stopped) return;
    stopped = true;
    if (debounce) clearTimeout(debounce);
    clearInterval(interval);
    watcher?.close();
  };
}
