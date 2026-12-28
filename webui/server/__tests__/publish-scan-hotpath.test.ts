// REQ-0156 — file-level incremental digest cache for the publish-content scan
// hot paths (`docs/specs/lucy-20261202-publish-content-scan-hotpath-spec.md`).
//
// Coverage (Spec SC-02/SC-03/SC-07 unit-test scope):
//  - Hot hit: an unchanged file inside a warm cache skips readFile entirely.
//  - In-flight merge: concurrent cold scans share one scan (no herd).
//  - Tuple invalidation: modified / added / deleted files never serve a stale
//    digest, and a baselineGeneration advance clears pending, not pins it.
//  - Racy window (controllable clock): a write within RACY_WINDOW_MS is
//    always re-read — including the "stat tuple looks unchanged" simulation
//    for low-precision mounts.
//  - Mandatory bypass: capture/detect consumption re-read everything even
//    with a warm cache; the two index.ts write gates hold the bypass contract
//    at source level (they cannot be driven without a full server).
//  - No fake zero: a read failure stays incomplete and is never cached.
//  - Evidence reuse (SC-07): repeated evidence reads hit the same layer.
//  - Isolation: a switched content root never hits another root's digests.
//  - baseline.json is read+parsed once per pending snapshot.

import { chmod, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readFileCalls = vi.hoisted(() => ({ business: [] as string[] }));
const statOverride = vi.hoisted(() => ({ fn: null as null | ((p: string) => Promise<Stats>) }));
const readGate = vi.hoisted(() => ({
  hold: false,
  waiters: [] as Array<() => void>
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const isContentPath = (p: unknown) => {
    const s = String(p);
    return s.includes("semantic-layer") || s.includes("wiki");
  };
  return {
    ...actual,
    readFile: vi.fn(async (p: unknown, ...rest: unknown[]) => {
      if (isContentPath(p)) readFileCalls.business.push(String(p));
      const bytes = await (actual.readFile as (p: unknown, ...r: unknown[]) => Promise<Buffer>)(
        p,
        ...(rest as [undefined])
      );
      // Optional test barrier: hold completed reads until the test releases
      // them, so a scan can be kept in-flight deterministically.
      if (readGate.hold && isContentPath(p)) {
        return new Promise<Buffer>((resolve) => readGate.waiters.push(() => resolve(bytes)));
      }
      return bytes;
    }),
    stat: vi.fn(async (p: unknown, ...rest: unknown[]) => {
      if (statOverride.fn && isContentPath(p)) return statOverride.fn(String(p));
      return (actual.stat as (p: unknown, ...r: unknown[]) => Promise<Stats>)(
        p,
        ...(rest as [undefined])
      );
    })
  };
});

import {
  advancePublishBaseline,
  capturePublishConsumption,
  clearPublishScanDigestCache,
  detectPublishConsumptionDrift,
  PUBLISH_SCAN_RACY_WINDOW_MS,
  readPublishPendingSnapshot,
  scanPublishContent
} from "../publish-workbench-state";
import { evidenceRefFor, readPublishEvidence } from "../publish-impact";

let projectRoot: string;
let previousContentRoot: string | undefined;

const OVERLAY = `name: orders
grain:
  - order_id
measures:
  - name: total
    expr: sum(amount)
`;

const MANIFEST = `tables:
  orders:
    table: chatbi.orders
    columns:
      - name: order_id
        type: string
`;

const ORDERS_REL = "semantic-layer/customer-db/orders.yaml";
const ORDERS_ABS = () => path.join(projectRoot, "semantic-layer", "customer-db", "orders.yaml");

async function writeContent(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

function businessCalls(): number {
  return readFileCalls.business.length;
}

/** A clock safely beyond the racy window for every file currently on disk. */
async function clockAfterLatestWrite(): Promise<() => number> {
  let max = 0;
  for (const dir of [
    path.join(projectRoot, "semantic-layer", "customer-db"),
    path.join(projectRoot, "semantic-layer", "customer-db", "_schema"),
    path.join(projectRoot, "wiki")
  ]) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      max = Math.max(max, (await stat(path.join(dir, name))).mtimeMs);
    }
  }
  return () => max + PUBLISH_SCAN_RACY_WINDOW_MS + 1000;
}

beforeEach(async () => {
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-scan-hotpath-"));
  process.env.LUCY_CONTENT_ROOT = ".";
  await mkdir(path.join(projectRoot, "semantic-layer", "customer-db", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "wiki"), { recursive: true });
  await writeContent("semantic-layer/customer-db/_schema/chatbi.yaml", MANIFEST);
  await writeContent(ORDERS_REL, OVERLAY);
  clearPublishScanDigestCache();
  readFileCalls.business = [];
  statOverride.fn = null;
  readGate.hold = false;
  readGate.waiters = [];
});

afterEach(async () => {
  // Release any held reads so no scan promise leaks into the next test.
  for (const release of readGate.waiters.splice(0)) release();
  readGate.hold = false;
  statOverride.fn = null;
  clearPublishScanDigestCache();
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("REQ-0156 hot-hit and invalidation", () => {
  it("serves the second scan from the cache without re-reading any file", async () => {
    const first = await scanPublishContent(projectRoot, undefined, {
      clock: await clockAfterLatestWrite()
    });
    expect(first.files).toHaveLength(2);
    const afterFirst = businessCalls();
    expect(afterFirst).toBeGreaterThan(0);

    const second = await scanPublishContent(projectRoot, undefined, {
      clock: await clockAfterLatestWrite()
    });
    expect(second.files.map((f) => f.digest)).toEqual(first.files.map((f) => f.digest));
    expect(businessCalls()).toBe(afterFirst); // hot hit: zero re-reads
  });

  it("merges concurrent cold scans into one (no thundering herd)", async () => {
    const clock = await clockAfterLatestWrite();
    const [a, b] = await Promise.all([
      scanPublishContent(projectRoot, undefined, { clock }),
      scanPublishContent(projectRoot, undefined, { clock })
    ]);
    expect(b.files.map((f) => f.digest)).toEqual(a.files.map((f) => f.digest));
    expect(businessCalls()).toBe(2); // two files, read once, shared
  });

  it("stops merging once the shared scan is older than the racy window", async () => {
    // Hold every completed read so scan A stays in-flight while the test
    // moves the clock past the merge window.
    const clockRef = { now: Date.now() };
    readGate.hold = true;
    const a = scanPublishContent(projectRoot, undefined, { clock: () => clockRef.now });
    await vi.waitFor(() => expect(businessCalls()).toBe(2)); // A holds 2 reads

    // B arrives INSIDE the window: rides A's in-flight promise — no new reads.
    clockRef.now += 500;
    const b = scanPublishContent(projectRoot, undefined, { clock: () => clockRef.now });

    // C arrives BEYOND the window: must NOT ride A — starts its own scan.
    clockRef.now += 2500;
    const c = scanPublishContent(projectRoot, undefined, { clock: () => clockRef.now });
    await vi.waitFor(() => expect(businessCalls()).toBe(4)); // C read its own copy

    for (const release of readGate.waiters.splice(0)) release();
    const [sa, sb, sc] = await Promise.all([a, b, c]);
    expect(businessCalls()).toBe(4); // A=2 + B=0 (merged) + C=2 — never 6
    expect(sb.files.map((f) => f.digest)).toEqual(sa.files.map((f) => f.digest));
    expect(sc.files.map((f) => f.digest)).toEqual(sa.files.map((f) => f.digest));
  });

  it("re-reads a modified file and keeps the digest consistent with the pending snapshot", async () => {
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: capture.files });
    await scanPublishContent(projectRoot, undefined, { clock: await clockAfterLatestWrite() });
    const warmCalls = businessCalls();

    await writeContent(ORDERS_REL, `${OVERLAY}segments: []\n`);
    const snapshot = await readPublishPendingSnapshot(projectRoot, undefined, {
      clock: await clockAfterLatestWrite()
    });
    expect(snapshot.changes).toHaveLength(1);
    expect(snapshot.changes[0]?.changeType).toBe("modified");
    expect(businessCalls()).toBeGreaterThan(warmCalls);
  });

  it("detects a deletion and an addition while the cache is warm", async () => {
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: capture.files });
    await readPublishPendingSnapshot(projectRoot, undefined, { clock: await clockAfterLatestWrite() });

    await rm(ORDERS_ABS(), { force: true });
    await writeContent("wiki/note.md", "# note\n");

    const snapshot = await readPublishPendingSnapshot(projectRoot, undefined, {
      clock: await clockAfterLatestWrite()
    });
    const deleted = snapshot.changes.find((c) => c.logicalPath === ORDERS_REL);
    const added = snapshot.changes.find((c) => c.logicalPath === "wiki/note.md");
    expect(deleted?.changeType).toBe("deleted");
    expect(deleted?.currentDigest).toBeNull();
    expect(added?.changeType).toBe("added");
    expect(added?.currentDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reflects a baselineGeneration advance with a warm cache (pending cleared, not pinned)", async () => {
    const first = await readPublishPendingSnapshot(projectRoot, undefined, {
      clock: await clockAfterLatestWrite()
    });
    expect(first.baselineState).toBe("uninitialized");

    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: capture.files });

    const after = await readPublishPendingSnapshot(projectRoot, undefined, {
      clock: await clockAfterLatestWrite()
    });
    expect(after.baselineState).toBe("ready");
    expect(after.changes).toHaveLength(0);
    expect(after.baselineGeneration).toBe(1);
  });
});

describe("REQ-0156 racy window (controllable clock)", () => {
  it("forces a re-read when the clock says the write is recent even with a frozen stat tuple", async () => {
    // 1. Capture the tuple the cache will hold (pre-rewrite, real stat).
    const frozenTuple = await stat(ORDERS_ABS());
    const beyondWindow = () => frozenTuple.mtimeMs + PUBLISH_SCAN_RACY_WINDOW_MS + 1000;

    // 2. Warm the cache: orders.yaml is cached with exactly `frozenTuple`.
    const warm = await scanPublishContent(projectRoot, undefined, { clock: beyondWindow });
    const warmCalls = businessCalls();
    const warmEntry = warm.files.find((f) => f.logicalPath === ORDERS_REL);
    expect(warmEntry).toBeTruthy();

    // 3. Rewrite the bytes, but freeze the stat tuple at `frozenTuple` — the
    //    low-precision-mount hazard: stat alone cannot reveal the change.
    const rewritten = OVERLAY.replace("sum(amount)", "sum(amounx)");
    expect(Buffer.byteLength(rewritten)).toBe(Buffer.byteLength(OVERLAY));
    await writeContent(ORDERS_REL, rewritten);
    // A pre-resolved Stats snapshot; returning it avoids re-entering the
    // mocked stat (which would recurse through the override itself).
    statOverride.fn = async () =>
      ({
        ...frozenTuple
      }) as Stats;

    // 4a. Clock INSIDE the racy window: the racy branch must force a re-read
    //     even though the tuple matches the cache.
    const insideWindow = () => frozenTuple.mtimeMs + 500;
    const racy = await scanPublishContent(projectRoot, undefined, { clock: insideWindow });
    const racyEntry = racy.files.find((f) => f.logicalPath === ORDERS_REL);
    expect(racyEntry?.digest).not.toBe(warmEntry?.digest);
    expect(businessCalls()).toBeGreaterThan(warmCalls);

    // 4b. Control, same frozen tuple, clock beyond the window: the cache
    //     legitimately trusts the tuple and keeps serving without re-reads.
    readFileCalls.business = [];
    const trusted = await scanPublishContent(projectRoot, undefined, { clock: beyondWindow });
    const trustedEntry = trusted.files.find((f) => f.logicalPath === ORDERS_REL);
    expect(trustedEntry?.digest).toBe(racyEntry?.digest); // continuity from the racy re-read
    expect(businessCalls()).toBe(0);
  });
});

describe("REQ-0156 cache eviction (maxEntries)", () => {
  it("evicts exactly one entry when a new key exceeds the cap", async () => {
    await writeContent("wiki/note.md", "# note\n"); // third business file
    const clock = await clockAfterLatestWrite();
    const first = await scanPublishContent(projectRoot, undefined, { clock, maxEntries: 2 });
    expect(first.files).toHaveLength(3);
    const afterFirst = businessCalls();

    const second = await scanPublishContent(projectRoot, undefined, { clock, maxEntries: 2 });
    expect(second.files.map((f) => f.digest)).toEqual(first.files.map((f) => f.digest));
    expect(businessCalls() - afterFirst).toBe(1); // exactly one evicted entry re-read
  });

  it("updating an existing key refreshes it without evicting its peers", async () => {
    const clock = await clockAfterLatestWrite();
    const first = await scanPublishContent(projectRoot, undefined, { clock, maxEntries: 2 });
    expect(first.files).toHaveLength(2);
    const afterFirst = businessCalls();

    await writeContent(ORDERS_REL, `${OVERLAY}segments: []\n`);
    const second = await scanPublishContent(projectRoot, undefined, {
      clock: await clockAfterLatestWrite(),
      maxEntries: 2
    });
    expect(businessCalls() - afterFirst).toBe(1); // only orders rehashed
    const afterSecond = businessCalls();

    // The update-put must NOT have evicted chatbi.yaml to make room.
    const third = await scanPublishContent(projectRoot, undefined, {
      clock: await clockAfterLatestWrite(),
      maxEntries: 2
    });
    expect(third.files.map((f) => f.digest)).toEqual(second.files.map((f) => f.digest));
    expect(businessCalls() - afterSecond).toBe(0); // both keys still cached
  });
});

describe("REQ-0156 mandatory bypass (SC-03)", () => {
  it("capturePublishConsumption re-reads everything even with a warm cache", async () => {
    await scanPublishContent(projectRoot, undefined, { clock: await clockAfterLatestWrite() });
    const warmCalls = businessCalls();

    const captured = await capturePublishConsumption(projectRoot);
    expect(Object.keys(captured.files)).toContain(ORDERS_REL);
    expect(businessCalls()).toBeGreaterThanOrEqual(warmCalls + 2); // full re-read
  });

  it("detectPublishConsumptionDrift re-reads everything even with a warm cache", async () => {
    const captured = await capturePublishConsumption(projectRoot);
    await scanPublishContent(projectRoot, undefined, { clock: await clockAfterLatestWrite() });
    const warmCalls = businessCalls();

    const drift = await detectPublishConsumptionDrift(projectRoot, captured);
    expect(drift).toEqual([]);
    expect(businessCalls()).toBeGreaterThanOrEqual(warmCalls + 2); // full re-read
  });

  it("keeps the index.ts write gates on the bypass contract (source-level)", async () => {
    // The reindex `confirmedPendingDigest` re-verification and
    // `computeManualReindexExecutionSets` live inside route internals and
    // cannot be driven without a full server. Anchored on CODE, not comments:
    // a broken call drops `bypassCache: true` and fails these assertions even
    // if the anchor comments survive.
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "index.ts"),
      "utf8"
    );
    // Manual reindex execution sets: the pending read carries bypassCache.
    expect(source).toMatch(
      /readPublishPendingSnapshot\(projectRoot, undefined, \{ bypassCache: true \}\)/
    );
    // Reindex window re-verification: the bypassed pending read feeds the
    // confirmedPendingDigest comparison inside the write gate.
    expect(source).toMatch(/readPublishPendingSnapshot\(projectRoot, undefined, \{ bypassCache: true \}\)[\s\S]{0,400}?pendingJoins\.pendingDigest !== confirmedPendingDigest/);
    // Four REQ-0156 anchors total: 2 mandatory bypasses + 2 explicit allows.
    expect(source.match(/REQ-0156/g)?.length).toBe(4);
  });
});

describe("REQ-0156 no fake zero (SC-03)", () => {
  it("reports an unreadable file as incomplete and never caches the failure", async () => {
    await chmod(ORDERS_ABS(), 0o000);
    try {
      const clock = await clockAfterLatestWrite();
      const first = await readPublishPendingSnapshot(projectRoot, undefined, { clock });
      expect(first.complete).toBe(false);
      expect(first.unresolved.some((entry) => entry.logicalPath === ORDERS_REL)).toBe(true);
      expect(first.changes).toHaveLength(0); // never a fabricated "no pending changes"

      const callsAfterFirst = businessCalls();
      const second = await readPublishPendingSnapshot(projectRoot, undefined, { clock });
      expect(second.complete).toBe(false);
      expect(businessCalls()).toBeGreaterThan(callsAfterFirst); // failure NOT cached
    } finally {
      await chmod(ORDERS_ABS(), 0o644).catch(() => undefined);
    }
  });
});

describe("REQ-0156 evidence reuse (SC-07)", () => {
  it("repeated evidence reads hit the same incremental layer instead of cold-scanning", async () => {
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: capture.files });
    await writeContent(ORDERS_REL, `${OVERLAY}segments: []\n`);

    // Backdate every content file beyond the racy window: evidence reads run
    // on the real clock, so freshly written bytes would (correctly) be
    // re-read every time. The scenario under test is "content is stable".
    const old = new Date(Date.now() - PUBLISH_SCAN_RACY_WINDOW_MS * 5);
    const { utimes } = await import("node:fs/promises");
    for (const rel of ["semantic-layer/customer-db/_schema/chatbi.yaml", ORDERS_REL]) {
      await utimes(path.join(projectRoot, rel), old, old);
    }

    const ref = evidenceRefFor(ORDERS_REL, "diff");

    const first = await readPublishEvidence(projectRoot, ref, undefined);
    expect(first?.kind).toBe("diff");
    expect(first?.content).toContain("+segments");
    const callsAfterFirst = businessCalls();

    const second = await readPublishEvidence(projectRoot, ref, undefined);
    expect(second?.kind).toBe("diff");
    // The only re-read is the evidence's own current-content read; the scan
    // layer itself stays hot (no per-evidence cold scan of the content tree).
    expect(readFileCalls.business.slice(callsAfterFirst)).toEqual([ORDERS_ABS()]);
  });
});

describe("REQ-0156 cache isolation", () => {
  it("never shares digests across a switched content root", async () => {
    const clock = await clockAfterLatestWrite();
    const first = await scanPublishContent(projectRoot, undefined, { clock });
    const callsAfterFirst = businessCalls();

    const otherRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-scan-hotpath-other-"));
    try {
      await mkdir(path.join(otherRoot, "semantic-layer", "customer-db", "_schema"), { recursive: true });
      await writeFile(path.join(otherRoot, "semantic-layer", "customer-db", "_schema", "chatbi.yaml"), `${MANIFEST}# other\n`, "utf8");
      await writeFile(path.join(otherRoot, "semantic-layer", "customer-db", "orders.yaml"), `${OVERLAY}# other\n`, "utf8");
      process.env.LUCY_CONTENT_ROOT = otherRoot;
      const second = await scanPublishContent(projectRoot, undefined, { clock });
      expect(second.files).toHaveLength(2);
      expect(second.files.map((f) => f.digest)).not.toEqual(first.files.map((f) => f.digest));
      expect(businessCalls()).toBe(callsAfterFirst + 2); // re-read: different root
    } finally {
      await rm(otherRoot, { recursive: true, force: true });
    }
  });
});

describe("REQ-0156 baseline single read", () => {
  it("reads baseline.json once per pending snapshot", async () => {
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: capture.files });

    const fsMock = await import("node:fs/promises");
    const spy = fsMock.readFile as unknown as ReturnType<typeof vi.fn>;
    spy.mockClear();
    await readPublishPendingSnapshot(projectRoot);
    const baselineAbs = path.join(projectRoot, ".ktx-ui", "publish-workbench", "baseline.json");
    const baselineReads = spy.mock.calls.filter((call) => String(call[0]) === baselineAbs).length;
    expect(baselineReads).toBe(1);
  });
});
