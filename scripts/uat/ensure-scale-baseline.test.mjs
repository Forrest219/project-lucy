#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import {
  MARKER_PATH,
  SCALE_SEED,
  formatMarker,
  markerMatchesProfile,
  mergeMarkerFields,
  parseMarker,
  shouldReseed,
} from "./ensure-scale-baseline-lib.mjs";

test("parseMarker reads key=value lines and ignores comments", () => {
  const parsed = parseMarker(
    `# comment\nprofile=global\nseed=${SCALE_SEED}\nseeded_at=2026-11-24T00:00:00.000Z\n`,
  );
  assert.equal(parsed.profile, "global");
  assert.equal(parsed.seed, String(SCALE_SEED));
  assert.equal(parsed.seeded_at, "2026-11-24T00:00:00.000Z");
});

test("formatMarker round-trips through parseMarker", () => {
  const body = formatMarker({
    profile: "global",
    sot: "docs/qa/uat/scale-baseline.md",
    seed: String(SCALE_SEED),
    seeded_at: "2026-11-24T12:00:00.000Z",
    include_mysql: "1",
    include_hive: "0",
    container: "compose-lucy-1",
  });
  const parsed = parseMarker(body);
  assert.equal(parsed.profile, "global");
  assert.equal(parsed.include_hive, "0");
  assert.equal(parsed.container, "compose-lucy-1");
  assert.match(body, /^profile=global\n/);
});

test("shouldReseed skips when baseline already ok", () => {
  assert.deepEqual(
    shouldReseed({ force: false, checkOk: true, hasMarker: true }),
    { action: "skip", reason: "baseline_ok_with_marker" },
  );
  assert.deepEqual(
    shouldReseed({ force: false, checkOk: true, hasMarker: false }),
    { action: "skip", reason: "baseline_ok_write_marker" },
  );
});

test("shouldReseed reseeds on force or baseline gap", () => {
  assert.deepEqual(
    shouldReseed({ force: true, checkOk: true, hasMarker: true }),
    { action: "reseed", reason: "force" },
  );
  assert.deepEqual(
    shouldReseed({ force: false, checkOk: false, hasMarker: false }),
    { action: "reseed", reason: "baseline_gap_no_marker" },
  );
  assert.deepEqual(
    shouldReseed({ force: false, checkOk: false, hasMarker: true }),
    { action: "reseed", reason: "baseline_gap_despite_marker" },
  );
});

test("marker path stays on the Lucy data volume", () => {
  assert.equal(MARKER_PATH, "/data/lucy/.lucy-scale-seed");
});

test("markerMatchesProfile：target-10k 不依赖 target-3m；10k 满足 3m 超集", () => {
  assert.equal(markerMatchesProfile(null, "global"), true);
  assert.equal(markerMatchesProfile({ profile: "target-3m" }, "target-10k"), false);
  assert.equal(markerMatchesProfile({ profile: "target-10k" }, "target-10k"), true);
  // Superset: 10k marker satisfies subsequent target-3m ensure
  assert.equal(markerMatchesProfile({ profile: "target-10k" }, "target-3m"), true);
  assert.equal(markerMatchesProfile(null, "target-10k"), false);
});

test("markerMatchesProfile：profiles= / achieved.* 多档共存", () => {
  const multi = {
    profile: "target-3m",
    profiles: "target-10k,target-3m",
    "achieved.target-10k": "2026-12-04T00:00:00.000Z",
    "achieved.target-3m": "2026-12-05T00:00:00.000Z",
  };
  assert.equal(markerMatchesProfile(multi, "target-10k"), true);
  assert.equal(markerMatchesProfile(multi, "target-3m"), true);
  assert.equal(
    markerMatchesProfile(
      { profiles: "target-10k", "achieved.target-10k": "2026-12-04T00:00:00.000Z" },
      "target-3m",
    ),
    true,
  );
});

test("mergeMarkerFields：写 10k 后再写 3m 保留双档", () => {
  const base = {
    sot: "docs/qa/uat/scale-baseline.md",
    seed: String(SCALE_SEED),
    seeded_at: "2026-12-04T10:00:00.000Z",
    include_mysql: "1",
    include_hive: "0",
    container: "compose-lucy-1",
  };
  const after10k = mergeMarkerFields(null, "target-10k", base);
  assert.equal(after10k.profile, "target-10k");
  assert.equal(after10k.profiles, "target-10k");
  assert.equal(after10k["achieved.target-10k"], "2026-12-04T10:00:00.000Z");
  assert.equal(markerMatchesProfile(after10k, "target-3m"), true);

  const after3m = mergeMarkerFields(after10k, "target-3m", {
    ...base,
    seeded_at: "2026-12-05T11:00:00.000Z",
  });
  assert.equal(after3m.profile, "target-3m");
  assert.equal(after3m.profiles, "target-10k,target-3m");
  assert.equal(after3m["achieved.target-10k"], "2026-12-04T10:00:00.000Z");
  assert.equal(after3m["achieved.target-3m"], "2026-12-05T11:00:00.000Z");
  assert.equal(markerMatchesProfile(after3m, "target-10k"), true);
  assert.equal(markerMatchesProfile(after3m, "target-3m"), true);

  // Round-trip through format/parse keeps both profiles
  const round = parseMarker(formatMarker(after3m));
  assert.equal(round.profiles, "target-10k,target-3m");
  assert.equal(markerMatchesProfile(round, "target-10k"), true);
  assert.equal(markerMatchesProfile(round, "target-3m"), true);
});

test("mergeMarkerFields：写 10k 后检查 3m match 为 true", () => {
  const merged = mergeMarkerFields(null, "target-10k", {
    sot: "docs/qa/uat/scale-baseline.md",
    seed: String(SCALE_SEED),
    seeded_at: "2026-12-05T00:00:00.000Z",
    include_mysql: "1",
    include_hive: "0",
    container: "compose-lucy-1",
  });
  assert.equal(markerMatchesProfile(merged, "target-3m"), true);
  assert.equal(markerMatchesProfile(merged, "target-10k"), true);
});
