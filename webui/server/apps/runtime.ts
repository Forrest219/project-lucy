/**
 * REQ-0393 (A1, ADJ-036): Lazy singleton runtime for personal HTML snapshot hosting,
 * anchored to `resolveProjectRoot()`. Cleanly resettable for isolated tests.
 */

import { resolveProjectRoot } from "../project-read.js";
import { AppHostingStore } from "./store.js";
import { AppHostingService } from "./service.js";

let cachedRoot: string | null = null;
let cachedServicePromise: Promise<AppHostingService> | null = null;

export async function getAppHostingService(projectRootOverride?: string): Promise<AppHostingService> {
  const root = projectRootOverride ?? (await resolveProjectRoot());
  if (cachedServicePromise && cachedRoot === root) {
    return cachedServicePromise;
  }
  const previous = cachedServicePromise;
  cachedRoot = root;
  cachedServicePromise = (async () => {
    if (previous) {
      const old = await previous.catch(() => null);
      old?.store.close();
    }
    const store = await AppHostingStore.open(root);
    await store.verifyRecoveryContinuity();
    return new AppHostingService(store);
  })();
  return cachedServicePromise;
}

export async function resetAppHostingRuntime(): Promise<void> {
  const prev = cachedServicePromise;
  cachedRoot = null;
  cachedServicePromise = null;
  if (prev) {
    const svc = await prev.catch(() => null);
    svc?.store.close();
  }
}
