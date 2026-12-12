import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { command, COMPOSE, fixture, runtimeIdentity } from './perf-fixtures.mjs';

// This file does nothing until root explicitly invokes it during an exclusive window.
const MODE = process.argv[2];
if (!['all', 'cold', 'warm', 'invalidate', 'summary'].includes(MODE)) throw new Error('Choose all|cold|warm|invalidate|summary');
const WEB = 'http://127.0.0.1:55246';
const PRIVATE = '/private/tmp/lucy-metric-v042-uat-private/cookies.json';
const DIR = new URL('./evidence/', import.meta.url);
const LOG = new URL('perf-samples.jsonl', DIR), OUT = new URL('perf-summary.json', DIR);
const N = 20, TIMEOUT_MS = 10_000, BUDGET_MS = 150;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let cookie;
await mkdir(DIR, { recursive: true });

function safeError(e) { return { name: e?.name ?? 'Error', message: String(e?.message ?? e).replace(/(Cookie|Authorization)\s*[:=].*/gi, '$1: [redacted]') }; }
async function record(row) { await appendFile(LOG, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n'); }

async function request(route, { auth = true, timeout = TIMEOUT_MS } = {}) {
  if (auth && !cookie) cookie = JSON.parse(await readFile(PRIVATE, 'utf8')).admin;
  const started = performance.now(), controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(WEB + route, { signal: controller.signal, headers: auth ? { Cookie: cookie } : {} });
    const text = await response.text();
    let body; try { body = JSON.parse(text); } catch { body = null; }
    const timing = response.headers.get('server-timing');
    const match = timing?.match(/(?:^|,)\s*total;dur=([\d.]+)/);
    return { status: response.status, rttMs: performance.now() - started, serverTotalMs: match ? Number(match[1]) : null, serverTiming: timing, body, started, ended: performance.now() };
  } catch (e) { return { status: null, rttMs: performance.now() - started, serverTotalMs: null, error: safeError(e), timeout: controller.signal.aborted, started, ended: performance.now() }; }
  finally { clearTimeout(timer); }
}

function projected(res, type) {
  if (type === 'health') return { status: res.status, rttMs: res.rttMs, serverTotalMs: res.serverTotalMs, serverTiming: res.serverTiming, timeout: res.timeout ?? false, error: res.error, checkedAt: res.body?.data?.checkedAt, summary: res.body?.data?.summary, issues: res.body?.data?.issues, productErrorCode: res.body?.error?.code };
  if (type === 'observability') return { status: res.status, rttMs: res.rttMs, eventLoop: res.body?.data?.eventLoop, uptimeS: res.body?.data?.uptimeS, timeout: res.timeout ?? false, error: res.error };
  // Never write /api/auth/me response contents (or request headers) to evidence.
  return { status: res.status, rttMs: res.rttMs, serverTotalMs: res.serverTotalMs, timeout: res.timeout ?? false, error: res.error };
}

async function sample(branch, index, expectedBroken, expectedCheck, identity, mutation = null) {
  const before = await request('/api/health', { auth: false });
  // Separate connections, genuinely overlapping dispatch; no synthetic event-loop seam.
  const healthPromise = request('/api/metrics/health');
  const legalPromise = request('/api/auth/me');
  const [health, legal] = await Promise.all([healthPromise, legalPromise]);
  // Product diagnostics publish once per second; keep this bounded wait explicit.
  await sleep(1050);
  const after = await request('/api/health', { auth: false });
  const s = health.body?.data?.summary;
  const errors = [];
  if (health.status !== 200 || !health.body?.ok) errors.push('real_health_http_failed');
  if (!Number.isFinite(Date.parse(health.body?.data?.checkedAt ?? ''))) errors.push('checkedAt_missing_or_invalid');
  if (s?.total !== 500 || s?.certified !== 500 || s?.bound !== 500) errors.push('500_loaded_metric_count_or_shape_failed');
  if (s?.brokenLink !== expectedBroken || s?.healthy !== 500 - expectedBroken || s?.synonymConflict !== 0) errors.push('semantic_result_not_fresh_or_fixture_not_loaded');
  const issues = health.body?.data?.issues;
  if (!Array.isArray(issues) || issues.length !== expectedBroken || (expectedBroken === 1 && (issues[0]?.code !== 'METRIC_MEASURE_REF_BROKEN' || issues[0]?.metricId !== 'mcatperf0.metric_0001'))) errors.push('sentinel_issue_shape_failed');
  if (health.serverTotalMs === null) errors.push('server_timing_total_missing');
  if (legal.status !== 200 || !legal.body?.ok) errors.push('concurrent_legal_request_failed');
  if (before.status !== 200 || after.status !== 200) errors.push('health_observability_failed');
  if (expectedCheck?.same && health.body?.data?.checkedAt !== expectedCheck.same) errors.push('warm_report_not_cached');
  if (expectedCheck?.different && health.body?.data?.checkedAt === expectedCheck.different) errors.push('mutation_returned_stale_checkedAt');
  if (branch === 'cold' && Date.parse(health.body?.data?.checkedAt ?? '') < Date.parse(identity.startedAt)) errors.push('cold_checkedAt_precedes_fresh_container_start');
  const overlap = Math.max(health.started, legal.started) <= Math.min(health.ended, legal.ended);
  const row = { kind: 'sample', branch, index, expectedBroken, mutation, runtime: identity, health: projected(health, 'health'), concurrentLegal: { ...projected(legal, 'legal'), dispatchOverlap: overlap }, eventLoopBefore: projected(before, 'observability'), eventLoopAfter: projected(after, 'observability'), valid: errors.length === 0, errors };
  await record(row);
  return row;
}

async function ready() {
  const start = performance.now(), attempts = [];
  while (performance.now() - start < 180_000) {
    const r = await request('/api/readyz', { auth: false, timeout: 1500 });
    attempts.push({ status: r.status, rttMs: r.rttMs, timeout: r.timeout ?? false });
    if (r.status === 200 && r.body?.ok) { await record({ kind: 'ready', elapsedMs: performance.now() - start, attempts }); return; }
    await sleep(1000);
  }
  await record({ kind: 'ready-failed', elapsedMs: performance.now() - start, attempts });
  throw new Error('Lucy did not become ready within 180 seconds');
}

async function validateFixtureApi() {
  // This reads the product's real metric loader, not the health cache. Cold sampling restarts afterward.
  const r = await request('/api/metrics');
  const items = r.body?.data?.items;
  const errors = r.body?.data?.errors;
  const ok = r.status === 200 && r.body?.ok && items?.length === 500 && errors?.length === 0;
  await record({ kind: 'fixture-api-assertion', status: r.status, rttMs: r.rttMs, loadedMetrics: items?.length, loadErrors: errors, valid: ok });
  if (!ok) throw new Error('BLOCKED: actual product loader did not accept all 500 fixture metrics');
}

async function cold() {
  let previous = await runtimeIdentity();
  const seen = new Set();
  for (let i = 1; i <= N; i++) {
    const t = performance.now();
    try {
      // Root explicitly authorizes this invocation. Fixed project; no down/recreate, no volume changes.
      await command([...COMPOSE, 'restart', 'lucy']);
      await ready();
      const id = await runtimeIdentity(), key = id.id + '@' + id.startedAt;
      if (id.startedAt === previous.startedAt || seen.has(key)) throw new Error('Cold branch requires a distinct actual StartedAt per attempt');
      seen.add(key);
      await record({ kind: 'cold-reset', branch: 'cold', index: i, elapsedMs: performance.now() - t, previous, current: id, method: 'Compose restart lucy; first real metric health request; no product cache hook' });
      await sample('cold', i, 0, null, id);
      previous = id;
    } catch (e) {
      await record({ kind: 'sample', branch: 'cold', index: i, valid: false, errors: ['cold_reset_or_sample_failed'], resetError: safeError(e), elapsedMs: performance.now() - t });
      // Failed attempts remain; continue to the next planned attempt without replacement samples.
      previous = await runtimeIdentity();
    }
  }
}

async function warm() {
  const identity = await runtimeIdentity();
  const prime = await request('/api/metrics/health');
  await record({ kind: 'warm-prime', health: projected(prime, 'health') });
  if (prime.status !== 200 || prime.body?.data?.summary?.total !== 500 || prime.body?.data?.summary?.brokenLink !== 0 || !Number.isFinite(Date.parse(prime.body?.data?.checkedAt ?? ''))) throw new Error('Warm prime did not return expected fixture');
  for (let i = 1; i <= N; i++) await sample('warm', i, 0, { same: prime.body.data.checkedAt }, identity);
}

async function invalidate() {
  const identity = await runtimeIdentity();
  const prime = await request('/api/metrics/health');
  await record({ kind: 'invalidation-prime', health: projected(prime, 'health') });
  if (prime.status !== 200 || prime.body?.data?.summary?.total !== 500 || prime.body?.data?.summary?.brokenLink !== 0 || !Number.isFinite(Date.parse(prime.body?.data?.checkedAt ?? ''))) throw new Error('Invalidation prime did not return expected fixture');
  let previous = prime.body?.data?.checkedAt;
  try {
    for (let i = 1; i <= N; i++) {
      const broken = i % 2 === 1;
      try {
        const mutation = await fixture('toggle', { broken });
        const row = await sample('invalidate', i, broken ? 1 : 0, { different: previous }, identity, mutation);
        previous = row.health.checkedAt;
      } catch (e) { await record({ kind: 'sample', branch: 'invalidate', index: i, valid: false, errors: ['invalidation_or_sample_failed'], mutationError: safeError(e) }); }
    }
  } finally {
    await fixture('toggle', { broken: false });
    const restored = await request('/api/metrics/health');
    await record({ kind: 'invalidation-content-restored', health: projected(restored, 'health'), valid: restored.status === 200 && restored.body?.data?.summary?.brokenLink === 0 });
  }
}

function rank95(values) {
  if (!values.length) return { n: 0, rank: 0, value: null };
  const sorted = [...values].sort((a, b) => a - b), rank = Math.ceil(.95 * sorted.length), value = sorted[rank - 1];
  return { n: values.length, rank, value: Number.isFinite(value) ? value : null, unbounded: !Number.isFinite(value) };
}

async function summarize() {
  let lines = ''; try { lines = await readFile(LOG, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const rows = lines.trim().split('\n').filter(Boolean).map(JSON.parse);
  const branches = {};
  for (const branch of ['cold', 'warm', 'invalidate']) {
    const all = rows.filter(r => r.kind === 'sample' && r.branch === branch);
    // Failed/missing/timeout samples participate as +Infinity, never silently disappear.
    const p95 = rank95(all.map(r => r.valid && typeof r.health?.serverTotalMs === 'number' ? r.health.serverTotalMs : Infinity));
    const rtt95 = rank95(all.map(r => r.valid && typeof r.health?.rttMs === 'number' ? r.health.rttMs : Infinity));
    branches[branch] = { planned: N, attempts: all.length, valid: all.filter(r => r.valid).length, failed: all.filter(r => !r.valid).length, p95ServerTotalMs: p95, p95ApiRttMs: rtt95, p95ConcurrentLegalRttMs: rank95(all.map(r => r.concurrentLegal?.status === 200 ? r.concurrentLegal.rttMs : Infinity)), budgetMs: BUDGET_MS, verdict: all.length === N && all.every(r => r.valid) && p95.value !== null && p95.value <= BUDGET_MS ? 'PASS' : all.length ? 'FAIL' : 'NOT RUN' };
  }
  const report = { at: new Date().toISOString(), case: 'UAT-MCAT-18', candidate: '6318230a2123b7980befc323a9c529e3b21676bb', minimumSufficientProfile: 'scale local metric/source metadata arm', target: { metrics: 500, semanticSources: 2000 }, branches, timerBoundary: 'Server-Timing total: onRequest to onSend incl. authentication/route; conservative upper bound for check computation. RTT includes transfer. Neither is a WebUI measurement.', coldBoundary: 'Fresh Lucy service process / empty process-resident metric health cache, actual Compose restart per attempt. OS page cache and durable compiled-manifest cache remain; startup background reads may warm shared YAML cache. No claim of OS/durable-store coldness.', eventLoopBoundary: 'Actual /api/health 60s cumulative eventLoop snapshot before and >=1.05s after plus concurrent authenticated /api/auth/me RTT; not an isolated event-loop attribution or unspecified numeric PASS threshold.', exclusions: ['Not full global scale-baseline PASS (Agent/roles/wiki/skill/audit/wide table dimensions untested)', 'Not MCP inquiry performance / UAT-MIP', 'Not WebUI PASS', 'Not canonical Spec01 YAML compatibility (known contract FAIL retained)'], raw: fileURLToPath(LOG), credentialsIncluded: false };
  report.verdict = Object.values(branches).every(b => b.verdict === 'PASS') ? 'PASS' : Object.values(branches).some(b => b.verdict === 'FAIL') ? 'FAIL' : 'NOT RUN';
  await writeFile(OUT, JSON.stringify(report, null, 2));
  return report;
}

try {
  if (MODE === 'summary') {
    const report = await summarize(); console.log(JSON.stringify({ verdict: report.verdict, branches: report.branches, evidence: fileURLToPath(OUT) }));
  } else {
    let installedHere = false;
    try {
      if (MODE === 'all') {
        // Never append a second run to an existing campaign: all samples remain independently reviewable.
        let prior = ''; try { prior = await readFile(LOG, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        if (prior.trim()) throw new Error('Evidence already exists; preserve it and select a new campaign path before rerunning');
        const installed = await fixture('install'); installedHere = true;
        await record({ kind: 'fixture-installed', count: installed.after.count, metrics: installed.fixtureMetricCount, originalSourceCount: installed.before.count, runtime: await runtimeIdentity() });
      } else {
        const inspected = await fixture('inspect');
        if (inspected.state !== 'installed') throw new Error('Fixture is not installed');
      }
      await validateFixtureApi();
      if (MODE === 'all' || MODE === 'cold') await cold();
      if (MODE === 'all' || MODE === 'warm') await warm();
      if (MODE === 'all' || MODE === 'invalidate') await invalidate();
    } finally {
      if (installedHere) {
        const restored = await fixture('restore');
        await record({ kind: 'fixture-restored', state: restored.state, originalMetricFiles: Object.keys(restored.originalMetrics).length, originalSemanticFiles: Object.keys(restored.originalSemantic).length, preserved: restored.state === 'restored' });
      }
    }
    const report = await summarize();
    console.log(JSON.stringify({ verdict: report.verdict, branches: report.branches, evidence: fileURLToPath(OUT) }));
    if (report.verdict !== 'PASS') process.exitCode = 1;
  }
} catch (e) {
  await record({ kind: 'controller-failed', error: safeError(e) });
  await summarize();
  console.error(JSON.stringify({ error: safeError(e), evidence: fileURLToPath(OUT), credentialsPrinted: false }));
  process.exitCode = 1;
}
