// G31. Exercise the shipped maintenance-package producer and consumer only.
// Run inside docker-compose.g31-lean.yml with a temporary synthetic project.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { stringify } from "yaml";

assert.equal(process.env.LUCY_G31_LEAN, "1", "Use docker-compose.g31-lean.yml");
const mode = process.argv[2] ?? "http";
assert.ok(["http", "window", "failure", "thin", "impact", "volume"].includes(mode));
const root = await mkdtemp(path.join(tmpdir(), "lucy-g31-"));
const audit = path.join(root, ".ktx-ui/audit.sqlite");
Object.assign(process.env, {
  HOME: root,
  KTX_PROJECT_ROOT: root,
  LUCY_CONTENT_ROOT: ".",
  LUCY_AUDIT_DB: audit,
  LUCY_WEBUI_AUTH: "required",
  LUCY_ADMINS_CONFIG_PATH: path.join(root, "webui/config/admins.yaml"),
  LUCY_ACCESS_CONFIG_PATH: path.join(root, "webui/config/access.yaml")
});
const conn = "sqlite-demo";
const tables = ["orders", "people"];
const content = mode === "volume" ? path.join(root, "config") : root;
process.env.LUCY_CONTENT_ROOT = content;
const directory = path.join(content, "semantic-layer", conn);
const dbFile = path.join(root, "demo.sqlite");
const overlay = (name: string, edit: boolean) => stringify({
  name, ...(["thin", "volume"].includes(mode) ? {} : { table: name, columns: [{ name: "id", type: "number", pk: true }] }),
  grain: ["id"], measures: [{ name: edit ? "new_count" : "old_count", expr: "count(distinct id)" }]
});
await mkdir(path.join(directory, "_schema"), { recursive: true });
await mkdir(path.join(root, "webui/config"), { recursive: true });
await writeFile(path.join(root, "ktx.yaml"), stringify({
  connections: { [conn]: { driver: "sqlite", engine: "sqlite", wire_protocol: "sqlite",
    path: dbFile, readonly: true, schemas: ["main"], enabled_tables: tables } },
  storage: { state: "sqlite", search: "sqlite-fts5", git: { author: "test <test@example.com>" } }
}));
const db = new Database(dbFile);
for (const table of tables) {
  db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY); INSERT INTO ${table} VALUES (1)`);
  await writeFile(path.join(directory, table + ".yaml"), overlay(table, false));
}
db.close();
await writeFile(path.join(directory, "_schema/main.yaml"), stringify({
  tables: Object.fromEntries(tables.map(table => [table, {
    table, columns: [{ name: "id", type: "number", pk: true }]
  }]))
}));
const { buildServer } = await import("../server/index.js");
const { readZipEntries, buildMaintenanceZip } = await import("../server/semantic-maintenance-package.js");
const { describeSemanticBatchPlan, publishSemanticAssets, readSemanticAssetRelease } = await import("../server/semantic-assets.js");
const { resolveSemanticInstanceId } = await import("../server/semantic-scopes.js");
const { readRecoveryJournal, isRecoveryRequired } = await import("../server/semantic-recovery-journal.js");
const { readPublishCoordinatorLock } = await import("../server/publish-coordinator.js");
const { readSemanticIdempotencyKey } = await import("../server/semantic-idempotency.js");
const app = buildServer();
const emit = (stage: string, facts: object) => console.log("G31 " + JSON.stringify({ stage, ...facts }));
let session = "";
async function call(route: string, body?: Record<string, unknown>, expected = 200, cookie = session) {
  const response = await app.inject({
    method: body ? "POST" : "GET", url: "/api/" + route,
    headers: { cookie }, ...(body ? { payload: body } : {})
  });
  const result = response.json();
  if (route === "semantic-assets/publish" && expected === 409) {
    assert.equal(result.error?.code, "semantic_recovery_required");
    emit("retry_blocked", { code: result.error.code });
  }
  assert.equal(response.statusCode, expected, route + " " + String(result.error?.code));
  if (route.startsWith("auth/")) {
    const raw = response.headers["set-cookie"];
    return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0];
  }
  return result.data;
}
async function exercise() {
  await app.ready();
  session = await call("auth/bootstrap", { adminId: "builder", displayName: "Builder", password: randomUUID() });
  const password = randomUUID();
  await call("admin/admins", { adminId: "reviewer", displayName: "Reviewer", password });
  const other = await call("auth/login", { adminId: "reviewer", password }, 200, "");
  const base = "semantic-assets/";
  if (mode === "impact" || mode === "volume") {
    // Establish an actual workbench baseline. Without one, ALL files correctly
    // count as pending, including the dependency Manifest.
    const baseline = await call(base + "reindex", {});
    assert.ok(baseline.reindex.ok);
    emit("baseline", { mode, releaseId: baseline.id });
  }
  const { scopeId } = await call(base + "scopes", {
    refs: tables.map(table => ({ connectionId: conn, schema: "main", table }))
  });
  if (mode === "http") {
    const task = await call(base + "check", { scopeId }, 202);
    assert.ok(task.taskId && task.operationId && !task.validationId && !task.planDigest);
    assert.equal(task.taskId, task.operationId);
    let report;
    let missing = 0;
    for (let attempt = 0; attempt < 300; ++attempt) {
      // This API persists the task at completion. Keep and count transient 404s.
      const poll = await app.inject({ method: "GET", headers: { cookie: session },
        url: "/api/" + base + "operations/" + encodeURIComponent(task.operationId) });
      if (poll.statusCode === 404 && poll.json().error?.code === "BATCH_TASK_NOT_FOUND") {
        missing++;
      } else {
        assert.equal(poll.statusCode, 200);
        report = poll.json().data;
        if (!["queued", "running"].includes(report.status)) break;
      }
      await delay(100);
    }
    assert.equal(report?.status, "completed");
    assert.ok(report.reportJsonUrl && report.reportCsvUrl && !report.validationId && !report.planDigest);
    await call(base + "plans/" + encodeURIComponent(task.taskId), undefined, 404);
    emit("check_report", { status: report.status, operationId: task.operationId, missing, preview: 404 });
  }
  const { exportId } = await call(base + "export", { packageKind: "semantic-maintenance-package/v1", scopeId });
  const bytes = await readFile(path.join(root, ".ktx-ui/exports", exportId + ".zip"));
  const edits = new Map(tables.map(table => [`overlays/${conn}/${table}.yaml`, overlay(table, true)]));
  const zip = buildMaintenanceZip(readZipEntries(bytes).map(({ name, data }) =>
    ({ name, data: edits.has(name) ? Buffer.from(edits.get(name)!) : data })));
  const staged = await call(base + "validate", { packages: [{
    filename: "maintenance.zip", contentBase64: zip.toString("base64")
  }] });
  assert.equal(staged.status, "staged");
  assert.equal(staged.exportId, exportId);
  const { validationId, planDigest, batchId } = staged;
  assert.ok(validationId && planDigest && batchId);
  const plans = base + "plans/" + encodeURIComponent(validationId);
  if (mode === "impact") {
    // A real unrelated Git-tracked change, outside the two staged files.

    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "semantic-layer"], { cwd: root });
  }
  const plan = await call(plans);
  assert.equal(plan.batchId, batchId);
  assert.equal(plan.scopeId, scopeId);
  assert.equal(plan.planDigest, planDigest);
  assert.equal(plan.candidates.length, tables.length);
  for (const table of tables) {
    assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
  }
  emit("staged", { scopeId, exportId, validationId, batchId, planDigest, candidates: plan.candidates.length });
  await call(plans, undefined, 403, other);
  const instanceId = await resolveSemanticInstanceId(root);
  await assert.rejects(describeSemanticBatchPlan(root, validationId, {
    actor: "builder", instanceId: randomUUID()
  }), { statusCode: 403 });
  emit("preview_guards", { differentSession: 403, differentInstance: 403 });
  const reader = new Database(audit, { readonly: true, fileMustExist: true });
  const stagedAudit = reader.prepare(`SELECT actor, actor_type, old_summary, new_summary FROM config_change_log
    WHERE change_type='semantic_batch_staged' AND request_id=?`).get("stage_" + batchId) as
    { actor: string; actor_type: string; old_summary: string; new_summary: string };
  assert.equal(stagedAudit.actor, "builder");
  assert.equal(stagedAudit.actor_type, "ui_admin");
  assert.equal(JSON.parse(stagedAudit.old_summary).planDigest, planDigest);
  assert.equal(JSON.parse(stagedAudit.new_summary).publishEffect, false);
  const terminal = reader.prepare(`SELECT actor, actor_type, source, target_id, new_summary
    FROM config_change_log WHERE change_type='semantic_publish_terminal' AND request_id=?`);
  const request = { validationId, planDigest, overwriteTargets: plan.overwriteSet,
    confirmOverwrite: true, idempotencyKey: randomUUID() };
  const unauthorized = await app.inject({ method: "POST", url: "/api/semantic-assets/publish",
    headers: { cookie: other }, payload: { ...request, actor: "builder", instanceId } });
  assert.equal(unauthorized.statusCode, 403);
  await assert.rejects(publishSemanticAssets(root, request, {
    actor: "builder", instanceId: randomUUID()
  }), { statusCode: 403 });
  emit("submit_guards", { wrongSessionWithForgedActor: 403, wrongInstance: 403 });

  if (mode === "impact" || mode === "volume") {
    const manifest = path.join(directory, "_schema/main.yaml");
    const original = await readFile(manifest, "utf8");
    const extra = "semantic-layer/" + conn + "/_schema/main.yaml";
    const rejectDrift = async (digest: string) => {
      const stale = await app.inject({ method: "POST", url: "/api/semantic-assets/publish",
        headers: { cookie: session }, payload: { ...request, planDigest: digest } });
      assert.equal(stale.statusCode, 409);
      assert.equal(stale.json().error.code, "SEMANTIC_PLAN_DIGEST_MISMATCH");
      assert.equal(await readPublishCoordinatorLock(root), null);
      assert.equal(await readSemanticIdempotencyKey(root, {
        instanceId, actor: "builder", clientKey: request.idempotencyKey
      }), null);
      for (const table of tables) {
        assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
      }
      assert.equal(terminal.all(validationId).length, 0);
    };
    await writeFile(manifest, original + "\n# revision A\n");
    const later = await call(plans);
    assert.ok(!plan.effectiveTargets.includes(extra));
    assert.ok(later.effectiveTargets.includes(extra));
    assert.notEqual(later.planDigest, plan.planDigest);
    assert.equal(later.candidates.length, plan.candidates.length);
    await rejectDrift(planDigest);
    await writeFile(manifest, original + "\n# revision B\n");
    const modified = await call(plans);
    assert.deepEqual(modified.effectiveTargets, later.effectiveTargets);
    assert.notEqual(modified.planDigest, later.planDigest);
    await rejectDrift(later.planDigest);
    emit("impact_observation", { mode, before: plan.effectiveTargets.length,
      after: later.effectiveTargets.length, digests: [planDigest, later.planDigest, modified.planDigest],
      extra, stale: [409, 409], intents: 0, terminalRows: 0, writes: 0 });
    // Restore exactly the authorized preimage. Original actor and key still work.
    await writeFile(manifest, original);
    assert.equal((await call(plans)).planDigest, planDigest);
  }
  if (mode === "thin") {
    // First prove the edited pair is valid with its manifest on an independent copy.
    const { validateSource } = await import("../server/ktx.js");
    const control = path.join(root, "manifest-control");
    const controlDir = path.join(control, "semantic-layer", conn);
    await mkdir(path.join(controlDir, "_schema"), { recursive: true });
    await writeFile(path.join(control, "ktx.yaml"), await readFile(path.join(root, "ktx.yaml")));
    await writeFile(path.join(controlDir, "_schema/main.yaml"), await readFile(path.join(directory, "_schema/main.yaml")));
    for (const table of tables) await writeFile(path.join(controlDir, table + ".yaml"), overlay(table, true));
    for (const table of tables) assert.ok((await validateSource(control, conn, "main", table)).ok);
    emit("with_manifest", { validSources: tables.length });
  }
  if (mode === "failure") {
    const local = new Database(audit, { fileMustExist: true });
    local.exec(`CREATE TRIGGER fail_test_terminal BEFORE INSERT ON config_change_log
      WHEN NEW.change_type='semantic_publish_terminal'
      BEGIN SELECT RAISE(ABORT,'G31 injected terminal evidence failure'); END`);
    local.close();
  }
  let releaseId: string;
  async function inspect(point: string, contend: boolean) {
    const lock = await readPublishCoordinatorLock(root);
    const release = await readSemanticAssetRelease(root, releaseId);
    assert.ok(release?.recoveryJournalId);
    const journal = await readRecoveryJournal(root, release.recoveryJournalId);
    assert.ok(journal);
    const rows = terminal.all(validationId) as Array<{
      actor: string; actor_type: string; source: string; target_id: string; new_summary: string;
    }>;
    let blocked;
    if (contend) {
      assert.ok(lock);
      const attempt = await app.inject({ method: "POST", url: "/api/semantic-assets/reindex",
        headers: { cookie: session }, payload: {} });
      blocked = attempt.statusCode === 409 && attempt.json().error.code === "REINDEX_IN_PROGRESS";
    }
    emit(point, { mode, releaseId, releaseStatus: release.status, activation: release.activationStatus,
      indexCode: release.reindex?.exitCode, execution: release.semanticExecutionStatus,
      journal: journal.phase, journalStatus: journal.status, recoveryRequired: release.recoveryRequired, terminalRows: rows.length,
      lockPhase: lock?.phase ?? null, contenderBlocked: blocked });
    return { lock, release, journal, rows, blocked };
  }
  type Observation = Awaited<ReturnType<typeof inspect>>;
  let preAudit: Observation | undefined;
  let preRelease: Observation | undefined;
  let observationError: unknown;
  const viaApi = !["window", "failure"].includes(mode);
  const accepted = viaApi ? await call(base + "publish", request)
    : await publishSemanticAssets(root, request, {
      actor: stagedAudit.actor, instanceId,
      beforeTerminalAudit: async () => {
        try { preAudit = await inspect("before_audit", true); }
        catch (error) { observationError = error; throw error; }
      },
      beforeLockRelease: async () => {
        try { preRelease = await inspect("before_unlock", true); }
        catch (error) { observationError = error; }
      }
    });
  releaseId = accepted.release.id;
  assert.equal(accepted.release.status, "reindexing");
  assert.equal(accepted.release.validation.results.length, 2);
  emit("accepted", { mode, releaseId, status: accepted.release.status, validated: accepted.release.validation.results.length });
  const deadline = Date.now() + 120_000;
  while (await readPublishCoordinatorLock(root)) {
    assert.ok(Date.now() < deadline, "publish window timeout");
    await delay(50);
  }
  const final = await inspect("after_unlock", false);
  if (observationError) throw observationError;
  if (!viaApi) {
    assert.ok(preAudit && preRelease);
    for (const seen of [preAudit, preRelease]) {
      assert.equal(seen.lock?.validationId, validationId);
      assert.equal(seen.lock?.releaseId, releaseId);
      assert.equal(seen.lock?.phase, "terminal");
      assert.equal(seen.blocked, true);
    }
    assert.equal(preAudit.rows.length, 0);
    assert.equal(preAudit.journal.phase, "files_saved");
    assert.equal(preAudit.release.activationStatus, "unconfirmed");
    assert.equal(preRelease.lock?.operationId, preAudit.lock?.operationId);
  }
  for (const { release, rows, journal } of preRelease ? [preRelease, final] : [final]) {
    if (mode === "failure") {
      assert.equal(release.status, "promote_failed");
      assert.equal(release.recoveryRequired, true);
      assert.equal(release.activationStatus, "unconfirmed");
      assert.equal(rows.length, 0);
      assert.equal(journal.status, "recovery_required");
      assert.equal(await isRecoveryRequired(root), true);
    } else {
      assert.equal(release.status, "published");
      assert.equal(release.reindex?.exitCode, 0);
      assert.equal(release.activationStatus, "confirmed");
      assert.equal(release.terminalAuditPending, false);
      assert.equal(journal.phase, "completed");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].actor, stagedAudit.actor);
      assert.equal(rows[0].actor_type, "ui_admin");
      assert.equal(rows[0].source, "publish_workbench_api");
      assert.equal(rows[0].target_id, releaseId);
      assert.equal(JSON.parse(rows[0].new_summary).planDigest, planDigest);
      assert.equal(JSON.parse(rows[0].new_summary).attemptId, release.attemptId);
    }
  }
  if (viaApi) {
    const replay = await call(base + "publish", request);
    assert.equal(replay.release.id, releaseId);
    assert.equal(terminal.all(validationId).length, 1);
    for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, true));
    emit("replay", { releaseId: replay.release.id, terminalRows: 1, saved: tables.length });
  }
  if (mode === "window") {
    const manual = await call(base + "reindex", {});
    assert.equal(manual.reindex.ok, true);
    assert.notEqual(manual.id, releaseId);
    assert.equal(await readPublishCoordinatorLock(root), null);
    emit("manual_after_unlock", { releaseId: manual.id, ok: manual.reindex.ok });
  }
  if (mode === "failure") await call(base + "publish", request, 409);
  reader.close();
  emit("complete", { mode });
}

try {
  await exercise();
} finally {
  await app.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
