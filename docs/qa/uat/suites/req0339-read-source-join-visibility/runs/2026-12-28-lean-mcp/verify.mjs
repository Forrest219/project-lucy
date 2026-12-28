// Replay the redacted REQ-0339 receipts only. No environment or credential is required.
// Deliberately does not turn a local check into an overall MIP verdict.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'));
const b = 'superstore_returns', c = 'superstore_people';
const expected = { single: [], pair: [b], reverse: [c], all: [b, c], separate: [b],
  split: [], limited: [], target: [], constraint: [] };

for (const prefix of ['', 'ba-']) {
  const base = read(prefix + 'base'), fixed = read(prefix + 'fixed');
  assert.equal(base.length, 94);
  assert.equal(fixed.length, base.length);
  assert.equal(new Set(fixed.map(v => v.id)).size, fixed.length);
  let reads = 0, leaks = 0, denials = 0;
  const changes = [[b], [], [b]];
  for (const [i, r] of fixed.entries()) {
    for (const key of ['k', 'name', 'src', 'http', 'ok', 'outcome', 'reason', 'upstream']) {
      assert.deepEqual(r[key], base[i][key], r.id + ' ' + key);
    }
    assert.equal(r.http, 200);
    assert.ok(Number.isFinite(r.ms) && r.ms >= 0);
    if (!r.ok) {
      denials++;
      assert.equal(r.reason, 'source_not_found');
      assert.ok(!r.mentions.includes(r.src));
      continue;
    }
    if (r.src?.endsWith('superstore_orders')) {
      reads++;
      const allowed = r.k === 'change' ? changes.shift() : expected[r.k];
      assert.deepEqual(r.mentions, allowed);
      assert.deepEqual(r.auditTargets, []);
      if (base[i].mentions.some(target => !allowed.includes(target))) leaks++;
    } else if (r.name.includes('catalog')) {
      assert.deepEqual(r.mentions, expected[r.k]);
    }
  }
  assert.deepEqual([reads, leaks, denials, changes.length], [60, 46, 16, 0]);
}
for (const r of read('guards')) {
  assert.ok(r.verified);
  assert.deepEqual(r.mentions, expected[r.k]);
}
assert.equal(read('guards').length, 16);
const pairs = read('thermal');
assert.equal(pairs.length, 40);
assert.equal(new Set(pairs.map(r => r.started)).size, 20);
for (let i = 0; i < pairs.length; i += 2) {
  assert.equal(pairs[i].started, pairs[i + 1].started);
  assert.deepEqual(pairs.slice(i, i + 2).map(r => r.state), ['first', 'warm']);
}
assert.ok(pairs.every(r => r.verified && r.ok && r.mentions.length === 1 && r.mentions[0] === b));
const { waves, record } = read('c20');
assert.equal(waves.length, 6);
assert.equal(record.length, 120);
for (const { wave } of waves) {
  const receipts = record.filter(r => r.wave === wave);
  assert.equal(new Set(receipts.map(r => r.lane)).size, 20);
  assert.ok(receipts.every(r => r.ok && r.http === 200));
  assert.ok(Math.max(...receipts.map(r => r.arrival)) < Math.min(...receipts.map(r => r.finish)));
}
for (const arm of ['base', 'fixed']) {
  const entries = read('hive')[arm].filter(r => r.name !== 'lucy_catalog');
  assert.equal(entries.length, 6);
  for (const r of entries) {
    if (r.k === 'none') assert.equal(r.reason, 'tool_forbidden');
    else assert.deepEqual([r.err, r.jdbc, r.cols], [false, 0, 5]);
  }
}
console.log('REQ-0339 paired visibility, audit, guard, temperature, concurrency and Hive receipts verified.');


for (const name of ['mip-perf', 'mip-recheck']) {
  const run = read(name);
  assert.equal(run.attempts.length, 340);
  const byId = new Map(run.attempts.map(r => [r.attemptId, r]));
  assert.equal(byId.size, 340);
  const groups = Object.keys(run.perScenario);
  assert.equal(groups.length, 17);
  for (const id of groups) {
    const rows = run.attempts.filter(r => r.scenarioId === id);
    assert.equal(rows.length, 20);
    assert.ok(rows.every(r => r.oracleStatus === 'matched' && r.correctness === 'correct'));
  }
  const denials = run.attempts.filter(r => r.outcome === 'denied');
  assert.equal(denials.length, 120);
  for (const denial of denials) {
    const control = byId.get(denial.legalControlAttemptId);
    assert.equal(control.pairedDenialAttemptId, denial.attemptId);
    assert.equal(control.outcome, 'correct');
  }
  console.log(run.runId, run.status, 'sentinel', run.sentinel.verdict);
}

const agent = read('agent');
assert.equal(agent.attempts.length, 15);
assert.equal(agent.attempts.flatMap(r => r.turns).length, 33);
assert.equal(agent.attempts.filter(r => r.turnWallClockMs > 120_000).length, 2);
for (const [outcome, count] of Object.entries({ correct: 2, wrong_answer: 1, timeout: 1, missing_evidence: 11 })) {
  assert.equal(agent.attempts.filter(r => r.outcome === outcome).length, count);
}
assert.equal(agent.status, 'FAIL');
console.log(agent.runId, agent.status, 'Two attempts exceeded the 120 s turn limit.');
