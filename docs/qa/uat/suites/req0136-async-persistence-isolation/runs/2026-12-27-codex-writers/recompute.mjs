// Recompute diagnostics only. Does not issue a suite verdict.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const arm of ["base136", "candidate01", "candidate02", "candidate03"]) {
  for (const run of ["smoke01", "window01"]) {
    const file = new URL(`./${arm}-${run}.json`, import.meta.url);
    const evidence = JSON.parse(readFileSync(file, "utf8"));
    const long = run === "window01";
    assert.equal(evidence.arms.length, long ? 5 : 3);
    const variants = new Set();
    for (const row of evidence.arms) {
      const name = [arm, run, row.file, row.hold ?? 1550].join("/");
      assert(!variants.has(name));
      variants.add(name);
      assert.equal(row.replies.length, 6);
      assert.equal(row.recovery.length, 3);
      const samples = Object.entries(row.probes);
      assert.equal(samples.length, long ? (arm !== "base136" ? 5 : 3) : 1);
      if (long) {
        assert(row.before.processRunId && row.after.processRunId);
        assert(row.finished - row.started >= row.hold - 2);
        if (arm !== "base136") {
          assert.equal(row.samplerCode, 0);
          assert.equal(row.probe_end.pending, 0);
          assert(row.probe_end.endedAtMs - row.probe_start.startedAtMs >= 60000);
        }
      }
      const successful = r => r.ok && r.status === 200 && r.rowCount === 1 && !r.isError;
      for (const [key, entries] of samples) {
        if (key.startsWith("loopback/")) assert.equal(entries.length, row.probe_end.ticks);
        const ms = entries
          .filter(([, status, , valid]) => status === 200 && valid)
          .map(([, , duration]) => duration)
          .sort((a, b) => a - b);
        const stats = [entries.length, entries.length - ms.length, ms[Math.ceil(ms.length * .99) - 1] ?? null, ms.at(-1) ?? null];
        assert.deepEqual(stats, row.stats[key]);
      }
      console.log(name, row.replies.filter(successful).length, row.recovery.filter(successful).length,
        row.before?.pid, row.after?.pid, JSON.stringify(row.stats));
    }
  }
}
