import { closeWriter } from "../persistence/writer.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { resolveProjectRoot } from "../project.js";
import { openSecurityStore, type SecurityStore } from "./store";
import { SECURITY_DB_FILE } from "./schema";
import type { SecurityResult } from "./types";

let cached: { root: string; store: SecurityStore } | null = null;
/**
 * REQ-0289 F12 — dedicated bounded handle for the reconciliation read path.
 * Same DB + same rules, opened with busyTimeoutMs: 0 so lock contention fails
 * fast (mapped to 503) instead of blocking the event loop for 2 s.
 */
let cachedReconciliation: { root: string; store: SecurityStore } | null = null;

/**
 * Process-wide handle to `<projectRoot>/.ktx-ui/security.sqlite`.
 *
 * Fail-closed: when the store cannot be opened the structured failure is returned
 * (and not cached, so a repaired store is picked up on the next call). Callers must
 * never substitute in-memory or empty state.
 */
export async function getSecurityStore(): Promise<SecurityResult<SecurityStore>> {
  let root: string;
  try {
    root = await resolveProjectRoot();
  } catch (error) {
    return {
      ok: false,
      code: "SECURITY_STORE_UNAVAILABLE",
      reason: "open_failed",
      message: error instanceof Error ? error.message : "project root unavailable"
    };
  }
  if (cached && cached.root === root) return { ok: true, value: cached.store };
  closeCachedHandles();
  const opened = openSecurityStore(root, { now: () => Date.now() });
  if (!opened.ok) return opened;
  cached = { root, store: opened.value };
  return opened;
}

/**
 * REQ-0289 F12 — dedicated zero-wait security store for reconciliation routes.
 * Prepared lazily by the trusted main process; never initialized per request.
 */
export async function getReconciliationSecurityStore(): Promise<SecurityResult<SecurityStore>> {
  let root: string;
  try {
    root = await resolveProjectRoot();
  } catch (error) {
    return {
      ok: false,
      code: "SECURITY_STORE_UNAVAILABLE",
      reason: "open_failed",
      message: error instanceof Error ? error.message : "project root unavailable"
    };
  }
  if (cachedReconciliation && cachedReconciliation.root === root) {
    return { ok: true, value: cachedReconciliation.store };
  }
  closeReconciliationSecurityStore();
  const opened = openSecurityStore(root, { now: () => Date.now(), busyTimeoutMs: 0 });
  if (!opened.ok) return opened;
  cachedReconciliation = { root, store: opened.value };
  return opened;
}

export function closeReconciliationSecurityStore(): void {
  if (!cachedReconciliation) return;
  try {
    cachedReconciliation.store.close();
  } finally {
    cachedReconciliation = null;
  }
}

/** True when the project already has a security database (never creates one). */
export async function securityStoreExists(): Promise<boolean> {
  try {
    return existsSync(path.join(await resolveProjectRoot(), ".ktx-ui", SECURITY_DB_FILE));
  } catch {
    return false;
  }
}

/** Absolute path of the security database for this project root (no existence check). */
export async function securityStorePath(): Promise<string | null> {
  try {
    return path.join(await resolveProjectRoot(), ".ktx-ui", SECURITY_DB_FILE);
  } catch {
    return null;
  }
}

/** Close the cached handle (server shutdown, and tests simulating a restart). */
export function closeSecurityStore(): Promise<void> {
  closeCachedHandles();
  return closeWriter("security").catch(() => console.error("[lucy-audit] security writer close failed"));
}

function closeCachedHandles(): void {
  closeReconciliationSecurityStore();
  if (!cached) return;
  try {
    cached.store.close();
  } finally {
    cached = null;
  }
}
