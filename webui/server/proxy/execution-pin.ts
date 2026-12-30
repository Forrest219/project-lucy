import { AsyncLocalStorage } from "node:async_hooks";
import { managedExecution, readView } from "../semantic-execution-root.js";
import type { PublishAuthorityProof } from "../publish-authority.js";

const pins = new AsyncLocalStorage<Map<string, () => Promise<boolean>>>();
export function withExecutionPins<T>(run: () => T) {
  return managedExecution() ? pins.run(new Map(), run) : run();
}
export function pinExecution(
  root: string,
  connectionId: string,
  sourceName: string,
  proof: PublishAuthorityProof
) {
  const store = pins.getStore(),
    key = connectionId + "/" + sourceName;
  if (!store || store.has(key)) return;
  store.set(key, async () => {
    const { readPublishAuthority, expectationFromProof, comparePublishAuthority } = await import(
      "../publish-authority.js"
    );
    const current = await readPublishAuthority(root, { executionSource: { connectionId, sourceName } });
    return comparePublishAuthority(current, expectationFromProof(proof)) === "match";
  });
}
export function pinSeed(root: string, boot: string) {
  const store = pins.getStore();
  if (store && !store.has("seed")) store.set("seed", async () => (await readView(root)).boot === boot);
}
export function currentExecutionGuard() {
  const store = pins.getStore();
  if (!store?.size) return;
  return async () => {
    try {
      for (const check of store.values()) if (!(await check())) return false;
      return true;
    } catch {
      return false;
    }
  };
}
