import Database from "better-sqlite3";
import Fastify from "fastify";
import { lstat, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerRecoveryIngress } from "../recovery/admission.js";
import {
  acquireRecoveryFreeze, beginRecoveryWrite, FREEZE_DATABASE, participateInFreeze,
  type RecoveryParticipant, type RecoveryParticipantOptions, type RecoveryWriterRole
} from "../recovery/write-freeze.js";

const jobs: RecoveryWriterRole[] = [
  "wal-role-commit", "trace-maintenance", "audit-rebuild", "notification", "discovery", "retention",
  "security-projector", "audit-index", "inferred-turn", "wal-activation", "audit-read", "control-tool", "audit-log"
];
let root: string;
const cleanup: Array<() => void> = [];
beforeEach(async () => {
  vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-freeze-"));
});
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) close();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
async function join(name: RecoveryParticipant, options?: RecoveryParticipantOptions) {
  const member = await participateInFreeze(root, name, options);
  cleanup.push(member.close);
  return member;
}
function observe() {
  const db = new Database(path.join(root, FREEZE_DATABASE), { fileMustExist: true });
  cleanup.push(() => db.close());
  return db;
}
async function take(job: RecoveryWriterRole) {
  const release = await beginRecoveryWrite(root, job);
  expect(release).toBeTypeOf("function");
  cleanup.push(release!);
  return release!;
}
async function claim(timeout = 5000) {
  const lease = await acquireRecoveryFreeze(root, Date.now() + timeout, true);
  cleanup.push(lease.release);
  return lease;
}
async function instance() {
  const control = await join("control");
  const proxy = await join("proxy");
  const state = { paused: null as string | null, available: true };
  const ktx = await join("ktx", {
    canAcknowledge(owner) {
      state.paused = owner;
      return !owner || state.available;
    }
  });
  return { control, proxy, state, ktx };
}

describe("REQ-0174 cooperative recovery barrier", () => {
  it("does not create a coordination database when online recovery is disabled", async () => {
    vi.stubEnv("LUCY_RECOVERY_ONLINE", "0");
    for (const job of jobs) (await take(job))();
    await expect(lstat(path.join(root, FREEZE_DATABASE))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("drains every task before pausing KTX and fences late tasks during drain and capture", async () => {
    const { state, control, proxy } = await instance();
    const done = [];
    for (const job of jobs) done.push(await take(job));
    const db = observe();
    const pending = claim();
    await vi.waitFor(() => expect(db.prepare("SELECT COUNT(*) FROM participants WHERE ack IS NOT NULL")
      .pluck().get()).toBe(2));
    expect(control.enter()).toBeNull();
    expect(proxy.enter()).toBeNull();
    for (const job of jobs) expect(await beginRecoveryWrite(root, job)).toBeNull();
    expect(db.prepare("SELECT role FROM recovery_writes ORDER BY role").pluck().all()).toEqual([...jobs].sort());
    expect(state.paused).toBeNull();
    for (const release of done) { release(); release(); }
    const freeze = await pending;
    expect(state.paused).toBe(db.prepare("SELECT owner FROM freeze").pluck().get());
    for (const job of jobs) expect(await beginRecoveryWrite(root, job)).toBeNull();
    freeze.check();
    freeze.release();
    await vi.waitFor(() => expect(state.paused).toBeNull());
    for (const job of jobs) (await take(job))();
  });

  it("accepts terminal proxy audit during drain without reopening ingress or unrelated work", async () => {
    const { proxy, state } = await instance();
    const db = observe();
    const settle = proxy.enter()!;
    cleanup.push(settle);
    const pending = claim();
    await vi.waitFor(() => expect(db.prepare("SELECT ingress FROM participants WHERE ack IS NOT NULL")
      .pluck().all()).toEqual(["control"]));
    expect(proxy.enter()).toBeNull();
    for (const job of jobs.filter(job => job !== "audit-log")) expect(await beginRecoveryWrite(root, job)).toBeNull();
    const logged = await take("audit-log");
    settle();
    expect(await beginRecoveryWrite(root, "audit-log")).toBeNull();
    await vi.waitFor(() => expect(db.prepare("SELECT COUNT(*) FROM participants WHERE ack IS NOT NULL")
      .pluck().get()).toBe(2));
    expect(state.paused).toBeNull();
    logged();
    const freeze = await pending;
    freeze.check();
    expect(state.paused).toBeTruthy();
    expect(await beginRecoveryWrite(root, "audit-log")).toBeNull();
  });

  it("does not infer KTX suspension from a registration or a failing callback", async () => {
    await join("control");
    await join("proxy");
    await expect(claim()).rejects.toThrow("recovery_writer_unregistered");
    const absent = await join("ktx");
    await expect(claim(300)).rejects.toThrow("recovery_freeze_deadline");
    absent.close();
    const refusing = await join("ktx", { canAcknowledge(owner) {
      if (owner) throw new Error("daemon_not_stopped");
      return true;
    } });
    await expect(claim(300)).rejects.toThrow("recovery_freeze_deadline");
    refusing.close();
    (await take("notification"))();
  });

  it("remembers an ACK withdrawal even after the daemon recovers", async () => {
    const { state } = await instance();
    const db = observe();
    const freeze = await claim();
    const ack = db.prepare("SELECT ack FROM participants WHERE ingress='ktx'").pluck();
    const owner = ack.get();
    expect(owner).toBeTruthy();
    state.available = false;
    await vi.waitFor(() => expect(ack.get()).toBeNull());
    state.available = true;
    await vi.waitFor(() => expect(ack.get()).toEqual(owner));
    expect(() => freeze.check()).toThrow("recovery_writer_changed");
    freeze.release();
    await vi.waitFor(() => expect(state.paused).toBeNull());
  });

  it("rejects transient roster changes and blocks a new process before its first heartbeat", async () => {
    await instance();
    const freeze = await claim();
    const late = await join("control");
    expect(late.enter()).toBeNull();
    late.close();
    const publish = vi.fn(async () => {});
    await expect(freeze.publish(publish)).rejects.toThrow("recovery_writer_changed");
    expect(publish).not.toHaveBeenCalled();
    freeze.release();
    (await claim()).check();
  });

  it("invalidates a registered process generation change with the same id", async () => {
    await instance();
    const db = observe();
    const freeze = await claim();
    db.exec("UPDATE freeze_members SET generation='restarted' WHERE id=(SELECT id FROM participants WHERE ingress='ktx')");
    expect(() => freeze.check()).toThrow("recovery_writer_changed");
  });

  it("never times out a task into a valid online proof", async () => {
    await instance();
    const db = observe();
    db.exec("INSERT INTO recovery_writes VALUES ('abandoned','retention',0)");
    await expect(claim()).rejects.toThrow("recovery_writer_expired");
    expect(db.prepare("SELECT id FROM recovery_writes").pluck().get()).toBe("abandoned");
    db.exec("UPDATE recovery_writes SET role='unregistered'");
    await expect(claim()).rejects.toThrow("recovery_writer_unregistered");
    db.exec("DELETE FROM recovery_writes");
    const freeze = await claim();
    db.exec("UPDATE participants SET heartbeat=0 WHERE ingress='proxy'");
    expect(() => freeze.check()).toThrow("recovery_writer_expired");
  });

  it("refuses unsupported topology even if every expected member signs up", async () => {
    vi.stubEnv("LUCY_SPLIT_WAL_WRITE_TEST", "1");
    await instance();
    await expect(claim()).rejects.toThrow("recovery_writer_unregistered");
  });

  it("denies a false split roster when ingress roles belong to one process", async () => {
    vi.stubEnv("LUCY_SPLIT_RUNTIME", "1");
    vi.stubEnv("LUCY_SPLIT_READONLY_TEST", "1");
    await instance();
    await expect(claim()).rejects.toThrow("recovery_writer_unregistered");
  });

  it("keeps a write admitted until the handler settles even if it sends a response early", async () => {
    const app = Fastify();
    registerRecoveryIngress(app, root);
    let finish!: () => void;
    const work = new Promise<void>(resolve => { finish = resolve; });
    app.post("/api/write", async (_req, reply) => { reply.send({ ok: true }); await work; });
    await app.ready();
    await join("proxy");
    await join("ktx", { canAcknowledge: owner => Boolean(owner) });
    try {
      expect((await app.inject({ method: "POST", url: "/api/write" })).statusCode).toBe(200);
      await expect(claim(300)).rejects.toThrow("recovery_freeze_deadline");
      finish();
      const freeze = await claim();
      freeze.check();
      freeze.release();
    } finally { finish(); await app.close(); }
  });
});
