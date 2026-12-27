import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FREEZE_DATABASE, participateInFreeze } from "../recovery/write-freeze.js";
import { guardRecoveryJob } from "../recovery/guard-job.js";
import { runNotificationWorkerPass } from "../notifications/worker.js";
import { runDeleteWindowOffThread } from "../proxy/audit-rebuild-write.js";
import { createProjectionScheduler } from "../security/projector.js";
import { runAuditRetention } from "../proxy/audit-retention.js";

describe("online recovery job admission", () => {
  let root: string;
  let db: Database.Database;
  let control: Awaited<ReturnType<typeof participateInFreeze>>;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ir-jobs-"));
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
    control = await participateInFreeze(root, "control");
    db = new Database(path.join(root, FREEZE_DATABASE));
  });
  afterEach(async () => {
    db.close();
    control.close();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  function block() {
    db.prepare("INSERT INTO freeze VALUES(1, ?, ?)").run("unit-test", Date.now() + 10_000);
  }
  const tickets = () => db.prepare("SELECT role FROM recovery_writes").pluck().all();
  it("keeps the ticket until the final operation settles, including exceptional exits", async () => {
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const work = guardRecoveryJob("trace-maintenance", async () => {
      await wait;
      throw new Error("worker_failure");
    });
    await vi.waitFor(() => expect(tickets()).toEqual(["trace-maintenance"]));
    block();
    await expect(guardRecoveryJob("control-tool", async () => "unsafe", () => "retry")).resolves.toBe("retry");
    expect(tickets()).toEqual(["trace-maintenance"]);
    finish();
    await expect(work).rejects.toThrow("worker_failure");
    expect(tickets()).toEqual([]);
  });
  it("defers actual timers, maintenance and an off-thread write before touching the store", async () => {
    block();
    const getStore = vi.fn(async () => ({ ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "closed", message: "offline" } as const));
    const scheduler = createProjectionScheduler({ getStore, getTarget: async () => db });
    await scheduler.runNow();
    expect(getStore).not.toHaveBeenCalled();
    expect((await runNotificationWorkerPass()).skipped).toBe(true);
    await expect(runAuditRetention({ database: db })).rejects.toThrow("recovery_write_deferred");
    await expect(runDeleteWindowOffThread(path.join(root, "absent.sqlite"), ["one"], { userId: "unit-test", watermark: "0" }))
      .rejects.toThrow("recovery_write_deferred");
    expect(tickets()).toEqual([]);
    db.exec("DELETE FROM freeze");
    await scheduler.runNow();
    expect(getStore).toHaveBeenCalledOnce();
    expect(tickets()).toEqual([]);
  });
  it("does not silently run without a root and leaves the normal profile synchronous on entry", async () => {
    vi.stubEnv("KTX_PROJECT_ROOT", "");
    const job = vi.fn(async () => true);
    await expect(guardRecoveryJob("discovery", job)).rejects.toThrow("recovery_project_root_required");
    expect(job).not.toHaveBeenCalled();
    vi.stubEnv("LUCY_RECOVERY_ONLINE", "0");
    const result = guardRecoveryJob("discovery", job);
    expect(job).toHaveBeenCalledOnce();
    expect(await result).toBe(true);
  });
});
