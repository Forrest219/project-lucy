import assert from "node:assert/strict";

const elapsed = ms => Number.isFinite(ms) && ms >= 0;
const key = row => [row.window, row.branch, row.accessClass, row.phase, row.parallel].join("/");

export function verifyMatrix(records, mode) {
  assert(["site", "daily", "pair"].includes(mode));
  const expected = new Set();
  for (const window of mode === "daily" ? ["month"] : ["short","day","month"]) {
    for (const branch of window === "month" ? ["trace","legacy"] : ["trace"]) {
      for (const accessClass of window === "day" ? ["all"] : ["interactive","all"]) {
        for (const phase of ["cold","warm"]) {
          for (const parallel of mode === "pair" ? [1,2] : [1]) {
            expected.add(key({window,branch,accessClass,phase,parallel}));
          }
        }
      }
    }
  }
  for (const row of records.filter(r => r.answer !== undefined)) {
    assert(expected.delete(key(row)), "duplicate or unexpected window " + key(row));
    assert(Array.isArray(row.answer) && row.answer.length === row.parallel, "missing response");
    assert(elapsed(row.maxLagMs), "missing event-loop measurement");
    if (row.branch === "trace") assert(row.maxLagMs <= 1000, "event loop over budget");
    const indices = new Set();
    for (const item of row.answer) {
      assert(Number.isInteger(item.n) && item.n >= 0 && item.n < row.parallel && !indices.has(item.n));
      indices.add(item.n);
      assert(item.status === 200 && item.valid === true && elapsed(item.ms), "invalid query response");
      if (mode === "daily") assert.equal(item.keysOk, true);
      if (row.window === "month") assert(item.ms <= 5000, "month over budget");
    }
  }
  assert.equal(expected.size, 0, "missing windows " + [...expected].join(", "));
}

export function verifyStackWindow(row) {
  assert(row.totalExact === true && row.partialScan === false && Number.isSafeInteger(row.total) &&
    row.total > 0 && elapsed(row.ms) && row.ms <= 5000, "incomplete stack window");
}

export function verifySentinel(summary, samples, since, until, measureStart, measureEnd) {
  const start = Date.parse(summary.startedAt), end = Date.parse(summary.endedAt);
  assert(start >= since && end <= until && start <= end, "stale sentinel summary");
  assert(samples.length >= 2 && samples.length === summary.sampleCount, "missing sentinel ticks");
  // One second polling plus at most one second for the three probes and scheduling.
  const gap = 2000;
  assert(start <= measureStart && measureStart < measureEnd && end >= measureEnd,
    "sentinel did not span the measurement interval");
  assert(Date.parse(samples[0].ts) <= measureStart && Date.parse(samples.at(-1).ts) >= measureEnd - gap,
    "sentinel missing head or tail");
  const peak = summary.metrics?.maxObservedEventLoopMs;
  assert(elapsed(peak) && peak <= 1000, "invalid sentinel peak");
  assert.equal(summary.violations?.length, 0);
  let prev = start;
  for (const [i,sample] of samples.entries()) {
    const stamp = Date.parse(sample.ts);
    assert(sample.tick === i && stamp >= prev && stamp - prev <= gap && stamp <= end, "sentinel clock or tick mismatch");
    prev = stamp;
    for (const name of ["livez","readyz","health"]) assert.equal(sample[name]?.status, 200);
    const lag = sample.health?.snapshot?.eventLoop?.maxMs;
    assert(elapsed(lag) && lag <= peak, "missing or inconsistent tick delay");
  }
}

// A client that aborted before headers cannot receive an HTTP status.
// The worker contract separately verifies the internal cancellation status.
export function verifyAbort(row) {
  assert(row?.aborted === true && [null,499].includes(row.observedStatus), "unexpected cancellation response");
  assert(row.recovery?.status === 200 && row.recovery.valid === true);
  assert(Array.isArray(row.cancelJobs) && row.cancelJobs.length <= 1);
}

export function checkProject({project,containers,volumes,reuse}) {
  assert(/^lucy-uat-[a-z0-9_-]+$/.test(project), "expected a dedicated UAT project");
  assert(!containers.trim(), "project has existing containers");
  if (volumes.trim()) assert.equal(reuse,project,"existing volumes need an explicit project match");
}
