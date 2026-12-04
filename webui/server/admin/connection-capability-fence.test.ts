import { describe, expect, it } from "vitest";
import { withKtxYamlWriteLock } from "../ktx-yaml-write-lock.js";
import { sharedConnectionCapabilitySnapshotRegistry } from "./connection-capability-snapshot.js";
import {
  isInsideConnectionCapabilityFence,
  withConnectionCapabilityFence,
  withConnectionCapabilityFenceSync
} from "./connection-capability-fence.js";

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("connection capability ownership", () => {
  it("serializes a ktx writer behind the whole save window and invalidates before mutation", async () => {
    const entered = signal();
    const release = signal();
    const events: string[] = [];
    const save = withConnectionCapabilityFence(async () => {
      events.push("save-enter");
      sharedConnectionCapabilitySnapshotRegistry.register({
        connectionId: "fence-test", configVersion: "one", driver: "mysql", status: "proven", reason: "test"
      });
      entered.resolve();
      await release.promise;
      expect(sharedConnectionCapabilitySnapshotRegistry.get("fence-test")).toBeDefined();
      events.push("save-exit");
    });
    await entered.promise;
    const write = withKtxYamlWriteLock(async () => {
      expect(isInsideConnectionCapabilityFence()).toBe(true);
      expect(sharedConnectionCapabilitySnapshotRegistry.get("fence-test")).toBeUndefined();
      events.push("connection-write");
    });
    await Promise.resolve();
    expect(events).toEqual(["save-enter"]);
    release.resolve();
    await Promise.all([save, write]);
    expect(events).toEqual(["save-enter", "save-exit", "connection-write"]);
  });

  it("refuses a synchronous foreign producer while another async owner is held", async () => {
    const entered = signal();
    const release = signal();
    const holder = withConnectionCapabilityFence(async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    expect(() => withConnectionCapabilityFenceSync(() => {})).toThrow("connection_capability_fence_busy");
    release.resolve();
    await holder;
  });

  it("expires detached contexts and releases the owner after failure", async () => {
    const resume = signal();
    let detached!: Promise<boolean>;
    await expect(withConnectionCapabilityFence(async () => {
      detached = resume.promise.then(() => isInsideConnectionCapabilityFence());
      throw new Error("failed-save");
    })).rejects.toThrow("failed-save");
    resume.resolve();
    expect(await detached).toBe(false);
    expect(await withConnectionCapabilityFence(async () => isInsideConnectionCapabilityFence())).toBe(true);
  });

  it("does not let a synchronous thenable owner overlap queued async work", async () => {
    const release = signal();
    const events: string[] = [];
    const first = withConnectionCapabilityFenceSync(async () => {
      events.push("first");
      await release.promise;
      expect(isInsideConnectionCapabilityFence()).toBe(true);
      events.push("first-done");
    });
    const second = withConnectionCapabilityFence(async () => { events.push("second"); });
    await Promise.resolve();
    expect(events).toEqual(["first"]);
    release.resolve();
    await Promise.all([first, second]);
    expect(events).toEqual(["first", "first-done", "second"]);
  });
});
