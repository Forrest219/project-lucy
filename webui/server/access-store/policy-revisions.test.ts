import { describe, expect, it, vi } from "vitest";
import { createPolicyRevisionSync, type ConfirmedPolicyRevision, type PolicyRevisionNotice } from "./policy-revisions.js";

function generation(rev: number): ConfirmedPolicyRevision<string> {
  return {
    rev,
    operationId: "write-" + rev,
    deps: { catalogRev: rev, rowPolicyTemplateRev: rev, sourceMapVersion: "source-" + rev, enabledTablesDigest: "tables-" + rev },
    guardWatermark: rev,
    state: "confirmed-" + rev
  };
}

function notice(rev: number): PolicyRevisionNotice {
  const candidate = generation(rev);
  return {
    operationId: candidate.operationId, baseRev: rev - 1, newRev: rev, changedRoleIds: ["wide"], changedAgentIds: [],
    deps: candidate.deps, guardWatermark: candidate.guardWatermark
  };
}

describe("confirmed policy revision sync", () => {
  it("acknowledges only after the exact next policy and guards replace the local snapshot", async () => {
    const readFull = vi.fn();
    const readDelta = vi.fn(async (current, pending) => {
      expect(current).toMatchObject(generation(10));
      expect(pending).toEqual(notice(11));
      expect(Object.isFrozen(pending.deps)).toBe(true);
      return generation(11);
    });
    const sync = createPolicyRevisionSync(generation(10), { readDelta, readFull });
    await expect(sync.advance(notice(11))).resolves.toEqual({ status: "activated", operationId: "write-11", rev: 11 });
    expect(sync.snapshot()).toEqual(generation(11));
    await expect(sync.advance(notice(11))).resolves.toEqual({ status: "duplicate", currentRev: 11 });
    expect(readDelta).toHaveBeenCalledTimes(1);
    expect(readFull).not.toHaveBeenCalled();
  });

  it("rebuilds the complete authority state on a gap without applying a delta to the wrong base", async () => {
    const readDelta = vi.fn();
    const readFull = vi.fn(async () => generation(12));
    const sync = createPolicyRevisionSync(generation(10), { readDelta, readFull });
    await expect(sync.advance(notice(12))).resolves.toEqual({ status: "activated", operationId: "write-12", rev: 12 });
    expect(readFull).toHaveBeenCalledExactlyOnceWith(12);
    expect(readDelta).not.toHaveBeenCalled();
    expect(sync.snapshot().state).toBe("confirmed-12");
  });

  it("will not publish a partial snapshot, a different revision or a guard/dependency mismatch", async () => {
    const readDelta = vi.fn(async () => ({
      ...generation(11), deps: { ...generation(11).deps, enabledTablesDigest: "changed" }
    }));
    const readFull = vi.fn()
      .mockResolvedValueOnce({ ...generation(11), guardWatermark: 10 })
      .mockResolvedValueOnce(generation(12))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...generation(11), operationId: "retired-write" })
      .mockResolvedValueOnce(generation(11));
    const sync = createPolicyRevisionSync(generation(10), { readDelta, readFull });
    for (let i = 0; i < 4; i += 1) {
      await expect(sync.advance(notice(11))).resolves.toEqual({ status: "unavailable", currentRev: 10 });
      expect(sync.snapshot().state).toBe("confirmed-10");
    }
    await expect(sync.advance(notice(11))).resolves.toEqual({ status: "activated", operationId: "write-11", rev: 11 });
  });

  it("validates notices before consuming them and serializes concurrent activation", async () => {
    const readFull = vi.fn();
    const readDelta = vi.fn(async (current, next) => {
      expect(next.baseRev).toBe(current.rev);
      return generation(next.newRev);
    });
    const sync = createPolicyRevisionSync(generation(10), { readDelta, readFull });
    await expect(sync.advance({ ...notice(11), changedRoleIds: ["wide", "wide"] })).resolves.toEqual({
      status: "unavailable", currentRev: 10
    });
    expect(readDelta).not.toHaveBeenCalled();
    const results = await Promise.all([sync.advance(notice(11)), sync.advance(notice(12)), sync.advance(notice(12))]);
    expect(results).toEqual([
      { status: "activated", operationId: "write-11", rev: 11 },
      { status: "activated", operationId: "write-12", rev: 12 },
      { status: "duplicate", currentRev: 12 }
    ]);
  });

  it("does not publish a revision that finishes after shutdown fenced the old process", async () => {
    let finish!: (value: ConfirmedPolicyRevision<string>) => void;
    const readDelta = vi.fn(() => new Promise<ConfirmedPolicyRevision<string>>((resolve) => { finish = resolve; }));
    const readFull = vi.fn();
    const sync = createPolicyRevisionSync(generation(10), { readDelta, readFull });
    const pending = sync.advance(notice(11));
    await Promise.resolve();
    expect(sync.snapshot().rev).toBe(10);
    sync.close();
    finish(generation(11));
    await expect(pending).resolves.toEqual({ status: "unavailable", currentRev: 10 });
    expect(sync.snapshot().rev).toBe(10);
    expect(readFull).not.toHaveBeenCalled();
  });

  it("leaves the preceding revision active when local publication refuses the new state", async () => {
    const publish = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const sync = createPolicyRevisionSync(generation(10), {
      readDelta: async () => generation(11), readFull: async () => null
    }, publish);
    await expect(sync.advance(notice(11))).resolves.toEqual({ status: "unavailable", currentRev: 10 });
    expect(sync.snapshot().rev).toBe(10);
    await expect(sync.advance(notice(11))).resolves.toEqual({ status: "activated", operationId: "write-11", rev: 11 });
    expect(publish).toHaveBeenLastCalledWith(generation(11));
  });

  it("does not publish when a request expires while the exact state is being read", async () => {
    const controller = new AbortController();
    const publish = vi.fn(() => true);
    const readFull = vi.fn();
    const sync = createPolicyRevisionSync(generation(10), {
      readDelta: async () => {
        controller.abort();
        return generation(11);
      },
      readFull
    }, publish);
    await expect(sync.advance(notice(11), controller.signal)).resolves.toEqual({ status: "unavailable", currentRev: 10 });
    expect(publish).not.toHaveBeenCalled();
    expect(readFull).not.toHaveBeenCalled();
  });
});
