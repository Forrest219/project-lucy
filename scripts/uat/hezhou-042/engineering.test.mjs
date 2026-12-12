import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { toolPayload, classifyFetch, assessDenied, compareRows, canonicalCell, FetchAccumulator, sanitize, normalizeGeneratedFixtureCredential } from './protocol.mjs';
import { assessPreflight, localUrl, validateCandidateEndpoints } from './preflight.mjs';
import { makePreparation, selectSourceEvidence, REPO } from './prepare.mjs';
import { makeMaterializationPlan, validateComposeFile } from './materialize-plan.mjs';

const response = payload => ({ http: 200, body: { result: { structuredContent: payload } } });
const page = (id, rows, cumulative, complete = false) => response({ batchId: id, headers: ['id'], rows, batchRowCount: rows.length,
  cumulativeRowCount: cumulative, status: complete ? 'complete' : 'in_progress', complete, resumeToken: complete ? null : 'private-continuation' });

test('historical source DDL stays historical and current evidence takes explicit precedence', () => {
  const id = { connectionId: 'demo', schema: 'demo', sourceName: 'events' };
  const historical = { ...id, status: 'verified', evidenceScope: 'historical-customer-provided-ddl',
    ddlSha256: 'a'.repeat(64), columns: [{ name: 'id', type: 'int(11)', ordinal: 1, nullable: false }], partitionKeys: [] };
  assert.equal(selectSourceEvidence({ sources: [historical] }, id).scope, 'historical-customer-provided-ddl');
  const current = { ...historical, evidenceScope: 'current-remote-readonly-structure', ddlSha256: 'b'.repeat(64) };
  for (const sources of [[historical, current], [current, historical]]) {
    assert.equal(selectSourceEvidence({ sources }, id).record.ddlSha256, current.ddlSha256);
  }
  const legacy = { ...current, evidenceScope: undefined, operationReceipt: { status: 'PASS', engineCode: 0, sqlSha256: 'c'.repeat(64) } };
  assert.equal(selectSourceEvidence({ sources: [legacy] }, id).scope, 'current-remote-readonly-structure');
  assert.throws(() => selectSourceEvidence({ sources: [{ ...legacy, operationReceipt: undefined }] }, id), /provenance/);
});

test('conflicting same-precedence DDL, unproven scope and invalid column evidence fail preparation', () => {
  const id = { connectionId: 'demo', schema: 'demo', sourceName: 'events' };
  const row = { ...id, status: 'verified', evidenceScope: 'current-remote-readonly-structure', ddlSha256: 'a'.repeat(64),
    columns: [{ name: 'amount', type: 'decimal(20,4)', ordinal: 1, nullable: true }], partitionKeys: [] };
  assert.throws(() => selectSourceEvidence({ sources: [row, { ...row, ddlSha256: 'b'.repeat(64) }] }, id), /Conflicting/);
  assert.throws(() => selectSourceEvidence({ sources: [{ ...row, evidenceScope: 'current-local-runtime-structure' }] }, id), /provenance/);
  assert.throws(() => selectSourceEvidence({ sources: [{ ...row, columns: [{ ...row.columns[0], ordinal: 2 }] }] }, id), /ordinal/);
  assert.throws(() => selectSourceEvidence({ sources: [{ ...row, columns: [{ ...row.columns[0], nullable: undefined }] }] }, id), /ordinal/);
});

test('unsupported is a valid explicit terminal response and an uncompleted full task, not missing-token corruption', () => {
  const unsupported = response({ status: 'incomplete', complete: false, incompleteReason: 'unsupported', rows: [], resumeToken: null });
  assert.deepEqual(classifyFetch(unsupported), { protocol: 'VALID_INCOMPLETE', task: 'FAIL', complete: false, reason: 'unsupported', canPreview: true });
  const accumulator = new FetchAccumulator(); accumulator.accept(unsupported);
  assert.throws(() => accumulator.accept(page('new', [[1]], 1, true)), /terminal/);
});

test('Chinese denial is judged by isError and absence of facts, never an English text search', () => {
  const denied = { http: 200, body: { result: { isError: true, content: [{ type: 'text', text: '续取凭据无效，请使用原任务参数。' }] } } };
  assert.equal(assessDenied(denied).verdict, 'PASS');
  denied.body.result.structuredContent = { rows: [[42]], complete: false };
  assert.equal(assessDenied(denied).verdict, 'FAIL');
});
test('denial scans all carriers and rejects facts hidden behind an empty preferred carrier', () => {
  const denied = { http: 200, body: { result: { isError: true, structuredContent: { rows: [], complete: false },
    content: [{ type: 'text', text: '{"rows":[[42]],"complete":false}' }] } } };
  assert.equal(assessDenied(denied).verdict, 'FAIL');
  denied.body.result.content = [{ type: 'text', text: '{"rows":[],"complete":true}' }];
  assert.equal(assessDenied(denied).verdict, 'FAIL');
  denied.body.result.content = []; denied.body.result._meta = { audit: { resultRows: [[42]] } };
  assert.equal(assessDenied(denied).verdict, 'FAIL');
});

test('a missing structuredContent is allowed when the text carrier contains the real row array', () => {
  assert.deepEqual(toolPayload({ body: { result: { content: [{ type: 'text', text: '{"headers":["id"],"rows":[[1]]}' }] } } }).rows, [[1]]);
});

test('DATE wire normalization accepts only matching midnight UTC, never truncates TIMESTAMP or day offset', () => {
  const compare = (actual, type) => compareRows([[actual]], ['dt'], [['2026-11-03']], ['dt'], { dt: type }, true);
  assert.equal(compare('2026-11-03T00:00:00.000Z', 'date').verdict, 'PASS');
  assert.equal(compare('2026-11-03T12:00:00Z', 'date').verdict, 'FAIL');
  assert.equal(compare('2026-11-02T16:00:00Z', 'date').verdict, 'FAIL');
  assert.equal(compare('2026-11-03T00:00:00Z', 'timestamp').verdict, 'FAIL');
});

test('exact typed numerics compare across wire representations without Number precision loss', () => {
  assert.deepEqual(canonicalCell(1, 'bigint'), canonicalCell('1', 'bigint'));
  assert.deepEqual(canonicalCell('99999999999999999999.123400', 'decimal(30,6)'), canonicalCell('99999999999999999999.1234', 'decimal(30,6)'));
  assert.notDeepEqual(canonicalCell('99999999999999999999.123401', 'decimal(30,6)'), canonicalCell('99999999999999999999.1234', 'decimal(30,6)'));
  assert.deepEqual(canonicalCell('100.00', 'number'), canonicalCell('1e2', 'number'));
  assert.throws(() => canonicalCell(9007199254740992, 'bigint'), /unsafe/);
  assert.throws(() => canonicalCell(Infinity, 'double'), /Non-finite/);
  assert.throws(() => canonicalCell('NaN', 'double'), /Invalid/);
  assert.throws(() => canonicalCell('1.5', 'int'), /Non-integral/);
});
test('a decimal JSON Number that already lost its lexical fraction cannot falsely equal the oracle', () => {
  const rows = JSON.parse('[[9007199254740991.1]]');
  assert.equal(rows[0][0], Number.MAX_SAFE_INTEGER); // precision is gone before comparison
  const result = compareRows(rows, ['d'], [['9007199254740991']], ['d'], { d: 'decimal(30,4)' }, true);
  assert.equal(result.verdict, 'BLOCKED'); assert.equal(result.reason, 'lossless_decimal_transport_required');
  assert.throws(() => canonicalCell(1, 'decimal(8,2)'), /Lossless decimal/);
});

test('NULL, empty string and literal NULL differ; multiset comparison preserves identical duplicate multiplicity', () => {
  assert.notDeepEqual(canonicalCell(null, 'string'), canonicalCell('', 'string'));
  assert.notDeepEqual(canonicalCell(null, 'string'), canonicalCell('NULL', 'string'));
  const actual = [[1], [1]], oracle = [[1], [1], [1]];
  assert.equal(compareRows(actual, ['id'], oracle, ['id'], { id: 'int' }, false).verdict, 'PASS');
  assert.equal(compareRows(actual, ['id'], oracle, ['id'], { id: 'int' }, true).verdict, 'FAIL');
  assert.equal(compareRows([[1],[1],[1],[1]], ['id'], oracle, ['id'], {}, false).verdict, 'FAIL');
});

test('fetch replay neither doubles rows nor accepts a changed replay/cumulative/header sequence', () => {
  const accumulator = new FetchAccumulator(); accumulator.accept(page('a', [[1],[1]], 2));
  accumulator.accept(page('a', [[1],[1]], 2), { replay: true }); assert.equal(accumulator.rows.length, 2);
  assert.throws(() => accumulator.accept(page('a', [[2],[2]], 2), { replay: true }), /inconsistent replay/);
  assert.throws(() => accumulator.accept(page('b', [[3]], 7)), /count mismatch/);
  accumulator.accept(page('b', [[3]], 3, true)); assert.equal(accumulator.complete, true);
  assert.throws(() => accumulator.accept(page('c', [[4]], 4, true)), /completed/);
  assert.throws(() => accumulator.accept(response({ status: 'incomplete', complete: false, incompleteReason: 'unsupported', rows: [] })), /completed/);
  assert.equal(accumulator.terminalIncomplete, null);
  assert.equal(accumulator.accept(page('b', [[3]], 3, true), { replay: true }).replayed, true);
});
test('a completed replay cannot change batchRowCount while preserving its rows', () => {
  const accumulator = new FetchAccumulator(); const completed = page('done', [[1]], 1, true);
  accumulator.accept(completed);
  const tampered = structuredClone(completed); tampered.body.result.structuredContent.batchRowCount = 999;
  assert.throws(() => accumulator.accept(tampered, { replay: true }), /completed/);
  assert.equal(accumulator.accept(completed, { replay: true }).replayed, true);
});

test('sanitizer removes raw rows, non-JSON error text, continuation/session and auth bytes', () => {
  const safe = JSON.stringify(sanitize({ rows: [['private-cell']], resumeToken: 'private-token', sessionId: 'private-session', password: 'private-password', text: 'private-error-cell' }));
  for (const value of ['private-cell','private-token','private-session','private-password','private-error-cell']) assert.equal(safe.includes(value), false);
});

test('only a generated fixture 48-hex password may lose one trailing line ending; arbitrary passwords retain whitespace', () => {
  assert.equal(normalizeGeneratedFixtureCredential(Buffer.from('a'.repeat(48) + '\n')).toString(), 'a'.repeat(48));
  assert.throws(() => normalizeGeneratedFixtureCredential(Buffer.from(' real password \n')), /Only/);
  assert.throws(() => normalizeGeneratedFixtureCredential(Buffer.from('a'.repeat(48) + '\n\n')), /Only/);
});

function goodObservation() {
  return { capturedAt: new Date().toISOString(), candidate: { imageId: 'sha256:approved', project: 'lucy-h42-test' },
    endpointBinding: { status: 'PASS' },
    dataServices: ['fe','hms','hdfs'].map(service => ({ service, running: true, mounts: [{ name: service }] })),
    doris: { status: 'PASS', catalogs: [{ name: 'hive' }] }, hdfs: { status: 'PASS' }, authority: { state: 'proven' },
    runtime: { requestedDigest: 'current', verifiedDigest: 'current' }, initialize: { instructionsLength: 120 },
    sources: Array.from({ length: 17 }, (_, i) => ({ connectionId: 'c', sourceName: 's' + i, canary: 'PASS', contractKnown: true, localRuntimeVerified: true })),
    resources: { availableBytes: 200, lowWaterBytes: 100 }, health: { status: 'degraded', policy: { degradedGlobal: false, degradedAgents: ['negative-control'] } } };
}
const assessmentOptions = { imageDigest: 'sha256:approved', project: 'lucy-h42-test' };
test('health200/reload success/readable metadata cannot replace release proof or current per-source execution', () => {
  const observation = goodObservation();
  const initial = assessPreflight(observation, assessmentOptions);
  assert.equal(initial.verdict, 'BLOCKED');
  assert.deepEqual(initial.checks.filter(check => check.verdict === 'BLOCKED').map(check => check.id), ['exact-target-structures']);
  observation.authority.state = 'unavailable'; observation.runtime.verifiedDigest = 'old';
  const blocked = assessPreflight(observation, assessmentOptions);
  assert.equal(blocked.verdict, 'BLOCKED'); assert.equal(blocked.checks.find(c => c.id === 'publication-authority').verdict, 'BLOCKED');
  assert.equal(blocked.checks.find(c => c.id === 'execution-config').verdict, 'BLOCKED');
});
test('duplicate target IDs, stale observations and low memory block their independent preflight gates', () => {
  for (const [gate, change] of [['source-canaries', o => { o.sources[1] = o.sources[0]; }],
    ['fresh-observation', o => { o.capturedAt = '2020-01-01T00:00:00Z'; }],
    ['resource-window', o => { o.resources.availableBytes = 50; }]]) {
    const o = goodObservation(); change(o);
    assert.equal(assessPreflight(o, assessmentOptions).checks.find(check => check.id === gate).verdict, 'BLOCKED');
  }
  assert.throws(() => localUrl('http://127.0.0.1.evil.example'), /localhost/);
  assert.throws(() => localUrl('http://user:password@127.0.0.1'), /localhost/);
  assert.throws(() => localUrl('http://localhost:55206'), /unproven/);
});
test('a remote/historical verified contract does not pretend that local DDL/types/partition were checked', () => {
  const observation = goodObservation();
  observation.sources[0].structure = 'verified';
  assert.equal(assessPreflight(observation, assessmentOptions).checks.find(c => c.id === 'exact-target-structures').verdict, 'BLOCKED');
  assert.equal(assessPreflight(observation, assessmentOptions).structures.reason, 'fresh_bound_structure_context_missing');
});
test('candidate A cannot be inspected while API or MCP traffic targets a different localhost container', () => {
  const candidate = { Config: { Env: ['LUCY_WEBUI_PORT=5174','LUCY_PROXY_PORT=7879'] }, NetworkSettings: { Ports: {
    '5174/tcp': [{ HostIp: '127.0.0.1', HostPort: '55206' }], '7879/tcp': [{ HostIp: '0.0.0.0', HostPort: '57921' }] } } };
  const good = { api: 'http://127.0.0.1:55206', mcp: 'http://127.0.0.1:57921/mcp' };
  assert.equal(validateCandidateEndpoints(candidate, good).status, 'PASS');
  assert.throws(() => validateCandidateEndpoints(candidate, { ...good, api: 'http://127.0.0.1:55176' }), /not published/);
  assert.throws(() => validateCandidateEndpoints(candidate, { ...good, mcp: 'http://127.0.0.1:57881/mcp' }), /not published/);
  assert.throws(() => validateCandidateEndpoints(candidate, { ...good, api: 'https://127.0.0.1:55206' }), /TLS/);
  assert.throws(() => validateCandidateEndpoints(candidate, { ...good, api: 'http://localhost:55206' }), /unproven/);
  assert.throws(() => validateCandidateEndpoints(candidate, { ...good, api: 'http://[::1]:55206' }), /not published/);
  assert.throws(() => validateCandidateEndpoints({ ...candidate, NetworkSettings: { Ports: {} } }, good), /not published/);
});

test('17-target preparation preserves original routes and unknown DDL rather than generating marketingapi types', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-prepare-'));
  try {
    const selected = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json'))).importReceipt.selectedSources;
    const snapshot = new Set(['admin_vip-1','finance','marketingapi']);
    const tables = selected.map((s, i) => ({ id: String(i), connectionId: s.connection, schema: s.schema, table: s.name, sourceName: s.name,
      status: snapshot.has(s.connection) ? 'snapshot_only' : 'live_ddl', rawDdlCollected: !snapshot.has(s.connection), ddlSha256: 'a'.repeat(64),
      structureSha256: 'b'.repeat(64), columns: [{ name: 'dt', physicalType: 'string', nullable: true }], partitions: [], format: 'orc' }));
    const input = path.join(dir, 'site.json'); fs.writeFileSync(input, JSON.stringify({ tables }));
    const { manifest, plan } = makePreparation({ siteManifest: input });
    assert.equal(manifest.sources.length, 17); assert.equal(manifest.sources.filter(s => s.status === 'unknown').length, 3);
    assert.equal(manifest.sources.find(s => s.connectionId === 'hive-1').originalDefaultDatabase, 'hive.dw');
    assert.equal(manifest.sources.find(s => s.connectionId === 'doris-main').originalDefaultDatabase, 'chatbi');
    assert.deepEqual(manifest.sources.find(s => s.connectionId === 'marketingapi').columns, []);
    assert.equal(plan.fixedViews.length, 4); assert.equal(plan.fullTaskIds.length, 6); assert.equal(plan.originalSlots, 47);
    assert.equal(plan.fixedViews.every(s => s.runtimeQualification === 'NOT_VERIFIED'), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('materialization stays dry-run and detects changed generated files / wrong project', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-assets-'));
  try {
    const raw = Buffer.from('synthetic'); fs.writeFileSync(path.join(dir, 'seed.orc'), raw);
    fs.writeFileSync(path.join(dir, '.hezhou-042-fixture-owner.json'), JSON.stringify({ owner: 'hezhou-042-synthetic-v2', planSha256: 'plan' }));
    fs.writeFileSync(path.join(dir, 'assets.json'), JSON.stringify({ planSha256: 'plan', sources: [{ files: [{ path: 'seed.orc', sha256: createHash('sha256').update(raw).digest('hex') }] }], blocked: [], syntheticRows: 3 }));
    const opts = { project: 'lucy-h42-isolated', composeFile: 'deploy/compose/docker-compose.v042-three-batch-uat.yml' };
    assert.equal(makeMaterializationPlan(dir, opts).action, 'DRY_RUN_ONLY');
    assert.throws(() => makeMaterializationPlan(dir, { ...opts, project: 'project-lucy' }), /NEW clone/);
    fs.writeFileSync(path.join(dir, 'seed.orc'), 'changed'); assert.throws(() => makeMaterializationPlan(dir, opts), /changed/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Compose path confinement rejects lexical escape and symlinks even when the target YAML exists', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-compose-'));
  try {
    fs.mkdirSync(path.join(dir, 'deploy/compose'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'deploy/compose/good.yml'), '{}'); fs.writeFileSync(path.join(dir, 'outside.yml'), '{}');
    assert.equal(validateComposeFile('deploy/compose/good.yml', dir), 'deploy/compose/good.yml');
    assert.throws(() => validateComposeFile('deploy/compose/../../outside.yml', dir), /escapes/);
    fs.symlinkSync(path.join(dir, 'outside.yml'), path.join(dir, 'deploy/compose/link.yml'));
    assert.throws(() => validateComposeFile('deploy/compose/link.yml', dir), /symlink/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fixture generator rejects forged target identities and partition traversal before writing output or loading PyArrow', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h42-generator-'));
  try {
    const selected = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json'))).importReceipt.selectedSources;
    const sources = selected.map(s => ({ connectionId: s.connection, sourceName: s.name, physicalTable: `${s.schema}.${s.name}`,
      status: 'verified', columns: [{ name: 'dt', type: 'string' }], partitionKeys: ['dt'], originalFilterValues: { dt: ['2026-11-03'] } }));
    const fixedViews = [ ['hive-jd','app_user_tail_dau_new_i_d'], ['hive-jd','app_ad_feed_ad_word_cloud_i_d'],
      ['hive-jd','app_ad_inner_page_stock_i_d'], ['hive-1','rpt_feed_ad_video_stock'] ].map(([connectionId,sourceName]) => ({ connectionId,sourceName,partitionRows: { '2026-11-03': 2 } }));
    const original = { profile: 'site-v2-nonempty', sources, fixedViews };
    const script = path.join(REPO, 'scripts/uat/hezhou-042/generate-fixtures.py'); const input = path.join(dir, 'plan.json'); const out = path.join(dir, 'assets');
    const run = plan => { fs.writeFileSync(input, JSON.stringify(plan)); return spawnSync('python3', [script, '--plan', input, '--out', out, '--validate-only'], { encoding: 'utf8' }); };
    assert.equal(run(original).status, 0); assert.equal(fs.existsSync(out), false);
    for (const mutate of [p => { p.sources[0].connectionId = '../escape'; }, p => { p.sources[0].sourceName = '/tmp/escape'; },
      p => { p.sources[0].originalFilterValues.dt = ['../../escape']; }, p => { p.sources[0].originalFilterValues.dt = ['/tmp/escape']; },
      p => { p.sources[0].partitionKeys = ['../dt']; }, p => { p.fixedViews[0].partitionRows = { '../escape': 2 }; },
      p => { p.sources[1] = structuredClone(p.sources[0]); }]) {
      const bad = structuredClone(original); mutate(bad); assert.notEqual(run(bad).status, 0); assert.equal(fs.existsSync(out), false);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
