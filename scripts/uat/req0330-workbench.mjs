// REQ-0330 WB-02/04/05. Run via webui/node_modules/.bin/tsx from repo root.
// A private HTTP control plane only. Auth, KTX readiness, MCP and foreground
// timing require the separate Docker UAT. No change to an existing project.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { addWikiChange, manifestBytes, manifestPaths, seedManifests, wikiPath, wikiTitle } from "./req0330-fixture.mjs";

const probes = ["livez", "readyz", "health"];
const now = () => performance.now();
const deadline = 60_000, probeDeadline = 1800, interval = 200, lagLimit = 500;

export function validDiff(body, changed, expectedDigest) {
  const d = body?.data, m = d?.impact, n = Number(changed);
  const empty = a => Array.isArray(a) && !a.length;
  return body?.ok === true && d?.baselineState === "ready" && d.baselineGeneration === 1 &&
    /^[a-f0-9]{64}$/.test(expectedDigest) && d.pendingDigest === expectedDigest &&
    m?.pendingDigest === expectedDigest && m.complete === true && empty(m.unresolved) &&
    empty(d.evalDomains) && empty(m.tables) && empty(m.schemaChanges) && empty(m.otherChanges) &&
    m.counts?.files === n && m.counts.wikiPages === n && m.counts.tables === 0 && m.counts.manifests === 0 &&
    Array.isArray(d.files) && d.files.length === n && Array.isArray(m.wikiChanges) && m.wikiChanges.length === n &&
    (!changed || (d.files[0]?.filePath === wikiPath && d.files[0].status === "added" &&
      d.files[0].diff === "暂无可比较的生效版本。\n" && m.wikiChanges[0]?.filePath === wikiPath &&
      m.wikiChanges[0].changeType === "added" && m.wikiChanges[0].title === wikiTitle));
}

export function validValidation(body, expectedDigest) {
  const d = body?.data;
  return body?.ok === true && d?.baselineState === "ready" &&
    /^[a-f0-9]{64}$/.test(expectedDigest) && d.pendingDigest === expectedDigest &&
    Array.isArray(d.results) && d.results.length === 0;
}

export function verify(rows) {
  assert.deepEqual(rows.map(r => r.scenario), ["empty", "wiki", "validate-wiki"]);
  const identity = rows[0].before;
  assert.ok(identity?.pid > 0 && identity.startedAtMs > 0 && identity.generation > 0 && identity.runId);
  assert.ok(rows[0].end <= rows[1].start && rows[1].end <= rows[2].start, "scenarios must run in order");
  assert.notEqual(rows[0].digest, rows[1].digest);
  assert.equal(rows[1].digest, rows[2].digest);
  assert.equal(rows[2].resultsCount, 0);
  for (const r of rows) {
    assert.ok([r.start, r.end, r.received, r.sent, r.lag, r.ticks].every(Number.isFinite));
    assert.deepEqual(r.before, identity);
    assert.deepEqual(r.after, identity);
    const validation = r.scenario === "validate-wiki";
    assert.equal(r.endpoint, validation ? "POST /api/validate-changed" : "GET /api/diff");
    assert.match(r.digest, /^[a-f0-9]{64}$/);
    assert.ok(r.status === 200 && r.valid === true, r.scenario + " failed");
    assert.ok(r.start <= r.received && r.received < r.sent && r.sent <= r.end && r.end - r.start < deadline);
    assert.ok(r.lag >= 0 && r.lag < lagLimit && r.ticks > 0, r.scenario + " event loop stalled");
    assert.equal(r.sampleCount, r.samples.length);
    // A validation faster than a single sampling interval may finish before a
    // complete group fits inside. Require a healthy bracket and a concurrent
    // attempt even then. Both diff requests and longer POSTs still need overlap.
    let previous = r.start;
    if (validation) {
      assert.ok(r.samples.length >= 3);
      const first = r.samples[0];
      assert.ok(first.every(p => p.start >= rows[1].end && p.end <= r.start && r.start - p.end < interval));
      assert.ok(r.samples[1].every(p => p.start >= r.start && p.start < r.end));
      previous = first[0].start;
    }
    let covered = false;
    for (const group of r.samples) {
      assert.deepEqual(group.map(p => p.name), probes);
      for (const p of group) {
        assert.ok([p.start, p.end].every(Number.isFinite));
        assert.ok(p.status === 200 && p.ok === true, p.name + " failed");
        if (p.name !== "livez") {
          assert.equal(p.dependencyStatus, "degraded");
          assert.equal(p.ktxReady, false);
        }
        assert.ok(previous <= p.start && p.start - previous < interval + lagLimit);
        assert.ok(p.start < p.end && p.end - p.start <= probeDeadline);
      }
      if (group.every(p => p.start >= r.received && p.end <= r.sent)) covered = true;
      previous = Math.max(...group.map(p => p.end));
    }
    assert.ok(covered || (validation && r.end - r.start < interval), "missing overlap");
    assert.ok(r.samples.at(-1).every(p => p.start >= r.end), "missing final sample");
  }
}

async function request(base, name, budget) {
  const start = now();
  let status = 0, body;
  try {
    const post = name === "validate-changed" ?
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" } : {};
    const res = await fetch(base + "/api/" + name, { ...post, redirect: "error", signal: AbortSignal.timeout(budget) });
    status = res.status;
    if (res.headers.get("content-type")?.includes("application/json")) body = await res.json();
    else await res.body?.cancel();
  } catch { /* Keep transport and parse failures without response content. */ }
  return { name, start, end: now(), status, body };
}

async function sample(base) {
  return Promise.all(probes.map(async name => {
    const { body, ...p } = await request(base, name, probeDeadline);
    // No KTX process exists in this fixture. Never claim business readiness.
    return {
      ...p, ok: body?.ok === true,
      dependencyStatus: body?.data?.status, ktxReady: body?.data?.ktxRuntime?.ready
    };
  }));
}

async function measure(base, server, identity, scenario, digest) {
  const row = { scenario, before: identity(), samples: [], lag: 0, ticks: 0 };
  const validation = scenario === "validate-wiki";
  const name = validation ? "validate-changed" : "diff";
  if (validation) row.samples.push(await sample(base));
  const observe = (req, res) => {
    if (req.url !== "/api/" + name) return;
    row.endpoint = req.method + " " + req.url;
    row.received = now();
    res.once("finish", () => { row.sent = now(); });
  };
  server.prependListener("request", observe);
  let last = now();
  const timer = setInterval(() => {
    const t = now();
    row.lag = Math.max(row.lag, t - last - 10);
    last = t;
    row.ticks++;
  }, 10);
  try {
    const pending = request(base, name, deadline).then(({ start, end, status, body }) => {
      const valid = validation ? validValidation(body, digest) : validDiff(body, scenario === "wiki", digest);
      Object.assign(row, { start, end, status, valid });
      if (/^[a-f0-9]{64}$/.test(body?.data?.pendingDigest)) row.digest = body.data.pendingDigest;
      if (validation && Array.isArray(body?.data?.results)) row.resultsCount = body.data.results.length;
    });
    while (!row.end) {
      row.samples.push(await sample(base));
      if (!row.end) await Promise.race([wait(interval), pending]);
    }
    await pending;
    row.samples.push(await sample(base));
    // Include a final heartbeat spanning the response, even on total starvation.
    while (last <= row.end) await wait(10);
    row.sampleCount = row.samples.length;
    row.after = identity();
    return row;
  } finally {
    clearInterval(timer);
    server.off("request", observe);
  }
}

async function run(root, rows) {
  Object.assign(process.env, {
    KTX_PROJECT_ROOT: root, LUCY_CONTENT_ROOT: ".", LUCY_AUDIT_DB: join(root, "audit.sqlite"),
    LUCY_DEPLOYMENT_MODE: "development", LUCY_CHART_DEPLOYMENT_MODE: "development", LUCY_WEBUI_AUTH: "off"
  });
  await writeFile(join(root, "ktx.yaml"), "connections: {}\n");
  await seedManifests(root);
  const { capturePublishConsumption, advancePublishBaseline, readPublishPendingSnapshot } =
    await import("../../webui/server/publish-workbench-state.ts");
  const { files, baselineGeneration } = await capturePublishConsumption(root);
  assert.deepEqual(Object.keys(files).sort(), manifestPaths);
  assert.notEqual(files[manifestPaths[0]], files[manifestPaths[1]]);
  await advancePublishBaseline(root, { expectedGeneration: baselineGeneration, files });
  const { buildServer } = await import("../../webui/server/index.ts");
  const { markControlPlaneReady } = await import("../../webui/server/runtime/readiness.ts");
  const { processIdentity, processGeneration } = await import("../../webui/server/runtime/authorization-write-liveness.ts");
  const { PROCESS_RUN_ID } = await import("../../webui/server/runtime/causal-diagnostics.ts");
  const identity = () => ({ ...processIdentity(), generation: processGeneration(), runId: PROCESS_RUN_ID });
  const app = buildServer();
  try {
    const base = await app.listen({ host: "127.0.0.1", port: 0 });
    markControlPlaneReady();
    for (const scenario of ["empty", "wiki"]) {
      if (scenario === "wiki") await addWikiChange(root);
      const snapshot = await readPublishPendingSnapshot(root);
      assert.deepEqual(snapshot.changes.map(c => c.logicalPath), scenario === "wiki" ? [wikiPath] : []);
      rows.push(await measure(base, app.server, identity, scenario, snapshot.pendingDigest));
      // PublishWorkbench auto-validates a pending version after the list loads.
      if (scenario === "wiki" && rows.at(-1).valid) {
        rows.push(await measure(base, app.server, identity, "validate-wiki", snapshot.pendingDigest));
      }
    }
  } finally {
    await app.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = { profile: "control-plane-only", manifestBytes, rows: [], passed: false };
  const root = await mkdtemp(join(tmpdir(), "lucy-wb330-"));
  try {
    await run(root, report.rows);
    verify(report.rows);
    report.passed = true;
  } finally {
    await mkdir("inbox", { recursive: true });
    await writeFile("inbox/req0330-workbench.json", JSON.stringify(report, null, 2) + "\n");
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
