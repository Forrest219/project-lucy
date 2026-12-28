import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const control = vi.hoisted(() => {
  let resolvePartial: () => void = () => undefined;
  let resolveRelease: () => void = () => undefined;
  let partialWritten: Promise<void> = Promise.resolve();
  let releaseWrite: Promise<void> = Promise.resolve();
  return {
    armed: false,
    arm() {
      this.armed = true;
      partialWritten = new Promise<void>((resolve) => {
        resolvePartial = resolve;
      });
      releaseWrite = new Promise<void>((resolve) => {
        resolveRelease = resolve;
      });
    },
    markPartial() {
      resolvePartial();
    },
    waitPartial() {
      return partialWritten;
    },
    waitRelease() {
      return releaseWrite;
    },
    release() {
      resolveRelease();
    },
    disarm() {
      this.armed = false;
      resolveRelease();
    }
  };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: async (file: unknown, data: unknown, options?: unknown) => {
      const target = String(file);
      if (!control.armed || !target.includes("semantic-publish.lock")) {
        return (actual.writeFile as (f: unknown, d: unknown, o?: unknown) => Promise<void>)(file, data, options);
      }
      const text = typeof data === "string" ? data : String(data);
      const half = text.slice(0, Math.max(1, Math.floor(text.length / 2)));
      await (actual.writeFile as (f: unknown, d: unknown, o?: unknown) => Promise<void>)(file, half, options);
      control.markPartial();
      await control.waitRelease();
      const followOptions = options && typeof options === "object" ? { ...(options as object), flag: "w" } : options;
      await (actual.writeFile as (f: unknown, d: unknown, o?: unknown) => Promise<void>)(file, text, followOptions);
    }
  };
});

import {
  acquirePublishCoordinatorLock,
  readPublishCoordinatorLock,
  releasePublishCoordinatorLock,
  updatePublishCoordinatorLockPayload
} from "../publish-coordinator.js";

describe("publish coordinator lock payload update", () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(path.join(tmpdir(), "lucy-publish-lock-atomic-"));
  });

  afterEach(async () => {
    control.disarm();
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("keeps the previous lock readable while an update is in flight", async () => {
    const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "batch_import", {});
    expect(acquired).toBe(true);
    control.arm();
    const updating = updatePublishCoordinatorLockPayload(projectRoot, holder, {
      releaseId: "release-atomic",
      phase: "reindexing"
    });
    try {
      await control.waitPartial();

      const during = await readPublishCoordinatorLock(projectRoot);
      expect(during?.operationId).toBe(holder.operationId);
      expect(during?.releaseId).toBeUndefined();

      control.release();
      await updating;

      const after = await readPublishCoordinatorLock(projectRoot);
      expect(after?.releaseId).toBe("release-atomic");
      expect(after?.phase).toBe("reindexing");
    } finally {
      control.disarm();
      await updating.catch(() => undefined);
      await releasePublishCoordinatorLock(projectRoot, holder);
    }
  });
});
