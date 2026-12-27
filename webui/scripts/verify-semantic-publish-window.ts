// G31. Exercise the shipped maintenance-package producer and consumer only.
// Run inside docker-compose.g31-lean.yml with a temporary synthetic project.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { stringify } from "yaml";

assert.equal(process.env.LUCY_G31_LEAN, "1", "Use docker-compose.g31-lean.yml");
const mode = process.argv[2] ?? "http";
assert.ok(["http", "window", "failure", "thin", "impact", "volume", "handoff", "drift", "withdraw", "mcp", "mcp-recovery", "mcp-index", "mcp-query", "mcp-write", "mcp-manual", "mcp-loss", "mcp-issued", "mcp-revoke"].includes(mode));
const root = await mkdtemp(path.join(tmpdir(), "lucy-g31-"));
const audit = path.join(root, ".ktx-ui/audit.sqlite");
Object.assign(process.env, {
  HOME: mode === "mcp-query" ? "/home/lucy" : root,
  KTX_PROJECT_ROOT: root,
  LUCY_CONTENT_ROOT: ".",
  LUCY_AUDIT_DB: audit,
  LUCY_WEBUI_AUTH: "required",
  LUCY_ADMINS_CONFIG_PATH: path.join(root, "webui/config/admins.yaml"),
  LUCY_ACCESS_CONFIG_PATH: path.join(root, "webui/config/access.yaml")
});
const conn = "sqlite-demo";
const tables = ["orders", "people"];
const withQueries = mode === "mcp-query";
const indexFailure = mode === "mcp-index" || mode === "mcp-manual";
const sources = withQueries ? [...tables, "reference"] : tables;
const content = mode === "volume" ? path.join(root, "config") : root;
process.env.LUCY_CONTENT_ROOT = content;
const directory = path.join(content, "semantic-layer", conn);
const dbFile = path.join(root, "demo.sqlite");
const overlay = (name: string, edit: boolean) => stringify({
  name, ...(["thin", "volume"].includes(mode) ? {} : { table: name, columns: [{ name: "id", type: "number" }] }),
  grain: ["id"], measures: [withQueries ? { name: "order_basis", expr: edit ? "sum(id)" : "count(distinct id)" } :
    { name: edit ? "new_count" : "old_count", expr: "count(distinct id)" }]
});
await mkdir(path.join(directory, "_schema"), { recursive: true });
await mkdir(path.join(root, "webui/config"), { recursive: true });
await writeFile(path.join(root, "ktx.yaml"), stringify({
  connections: { [conn]: { driver: "sqlite", engine: "sqlite", wire_protocol: "sqlite",
    path: dbFile, readonly: true, schemas: ["main"], enabled_tables: sources } },
  storage: { state: "sqlite", search: "sqlite-fts5", git: { author: "test <test@example.com>" } }
}));
const db = new Database(dbFile);
for (const table of sources) {
  db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY); INSERT INTO ${table} VALUES (2),(7)`);
  await writeFile(path.join(directory, table + ".yaml"), overlay(table, false));
}
db.close();
await writeFile(path.join(directory, "_schema/main.yaml"), stringify({
  tables: Object.fromEntries(sources.map(table => [table, {
    table, columns: [{ name: "id", type: "number" }]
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
  if (mode === "impact" || mode === "volume" || withQueries) {
    // Establish an actual workbench baseline. Without one, ALL files correctly
    // count as pending, including the dependency Manifest.
    const baseline = await call(base + "reindex", {});
    assert.ok(baseline.reindex.ok);
    emit("baseline", { mode, releaseId: baseline.id });
  }
  const { scopeId } = await call(base + "scopes", {
    refs: tables.map(table => ({ connectionId: conn, schema: "main", table }))
  });
  let reportId: string | undefined;
  if (mode === "http" || mode === "mcp") {
    const task = await call(base + "check", { scopeId }, 202);
    assert.ok(task.taskId && task.operationId && !task.validationId && !task.planDigest);
    assert.equal(task.taskId, task.operationId);
    reportId = task.taskId;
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
  if (mode === "handoff" || mode === "withdraw" || mode.startsWith("mcp")) {
    const { previewBatchConsumption, consumeSemanticBatch } = await import("../server/semantic-assets.js");
    const { isControlPlaneTool } = await import("../server/ops/control-plane.js");
    assert.ok(isControlPlaneTool("lucy_ops_semantic_publish"));
    const ownerPassword = randomUUID();
    await call("admin/admins", { adminId: "issuer", displayName: "Issuer", role: "owner", password: ownerPassword });
    const issuer = await call("auth/login", { adminId: "issuer", password: ownerPassword }, 200, "");
    const [token, secondToken, plainToken] = [randomUUID(), randomUUID(), randomUUID()];
    const identity = { userId: "consumer", tokenHash: "sha256:" + createHash("sha256").update(token).digest("hex") };
    const second = { userId: "other", tokenHash: "sha256:" + createHash("sha256").update(secondToken).digest("hex") };
    const operator = randomUUID();
    const { expandTemplate } = await import("../server/admin/role-templates.js");
    const explorer = "system_catalog_explorer";
    const wide = expandTemplate(explorer);
    assert.ok(wide);
    // Use explicit scoped publishing in addition to the built-in Explorer role.
    const mixed = mode === "mcp-issued";
    const grant = { tools: ["gov_semantic_publish"], asset_kinds: ["semantic", "publish"], connections: [conn] };
    async function access(grants: typeof grant[], generation = "agent-1") {
      await writeFile(process.env.LUCY_ACCESS_CONFIG_PATH!, stringify({
        defaults: { deny_tools: [], known_tools: ["lucy_catalog", "lucy_query", "lucy_read_source"] },
        roles: { ...(mixed ? { [explorer]: wide } : {}),
          observer: { allow: { tools: [], ops: [{ tools: ["lucy_ops_runtime_status"], asset_kinds: ["governance"], instance_scope: "read_only" }] } },
          plain: { allow: { tools: ["lucy_catalog", "lucy_query", "lucy_read_source"],
          connections: [conn], tableSelectors: [{ connection: conn, schema: "main", names: sources }] } }, publisher: { permission_model_version: 2, allow: { tools: [], ops: grants } } },
        users: [identity, second,
          { userId: "sysops", tokenHash: "sha256:" + createHash("sha256").update(operator).digest("hex") },
          { userId: "plain", tokenHash: "sha256:" + createHash("sha256").update(plainToken).digest("hex") }].map(({ userId, tokenHash }) => ({
          id: userId, name: userId, enabled: true,
          roles: userId === "plain" ? ["plain"] : userId === "sysops" ? ["observer"] :
            mixed && userId === "consumer" ? ["observer", explorer, "publisher"] : ["publisher"],
          object_generation: userId === "consumer" ? generation : "other-1",
          tokens: [{ label: "test", hash: tokenHash }]
        }))
      }), { mode: 0o600 });
    }
    const pathPrefix = "admin/admins/mcp-delegations/";
    const ticket = {
      expected_policy_generation: 0, delegate_agent_id: identity.userId, relationship: "unbound",
      capabilities: [{ capability_id: "semantic.publish", action: "consume", view: "change" }],
      scope: { object_keys: [validationId + ":" + planDigest], connection_ids: [conn] },
      expires_at: new Date(Date.now() + 600_000).toISOString()
    };
    async function confirm(action: string, body: Record<string, unknown>) {
      const { plan_id, confirm_digest } = await call(pathPrefix + action + "/preview", body, 200, issuer);
      const result = await call(pathPrefix + action + "/commit",
        { ...body, plan_id, confirm_digest, idempotency_key: randomUUID() }, 200, issuer);
      assert.equal(result.phase, "active");
      return result;
    }
    const revoke = (item: { generation: number; delegation_id: string }) =>
      confirm("revoke", { expected_policy_generation: item.generation, delegation_id: item.delegation_id, expected_revision: 1 });
    const deny = { code: "ops_batch_not_owned" };
    await access([{ ...grant, asset_kinds: ["publish"] }, { ...grant, asset_kinds: ["semantic"] }]);
    await call(pathPrefix + "create/preview", ticket, 409, issuer);
    await access([grant]);
    await call(pathPrefix + "create/preview", ticket, 403, other);
    await call(pathPrefix + "create/preview", { ...ticket,
      scope: { ...ticket.scope, object_keys: [randomUUID() + ":" + planDigest] } }, 409, issuer);
    await call(pathPrefix + "create/preview", { ...ticket,
      scope: { ...ticket.scope, connection_ids: ["foreign"] } }, 409, issuer);
    await assert.rejects(previewBatchConsumption(root, identity, validationId), deny);
    const first = await confirm("create", ticket);
    const original = await previewBatchConsumption(root, identity, validationId);
    assert.equal(original.creator, "builder");
    assert.equal(original.consumer, "consumer");
    assert.equal(original.issuer, "issuer");
    assert.deepEqual(original.effectiveTargets, plan.effectiveTargets);
    assert.equal(first.digest, original.dutyDigest);
    const prior = { ...request, confirmationDigest: original.confirmationDigest };
    await assert.rejects(consumeSemanticBatch(root, second, prior), deny);
    await assert.rejects(consumeSemanticBatch(root, { ...second, userId: identity.userId }, prior), deny);
    await access([grant], "replacement");
    await assert.rejects(consumeSemanticBatch(root, identity, prior), deny);
    await access([grant]);
    const revoked = await revoke(first);
    await assert.rejects(consumeSemanticBatch(root, identity, prior), deny);
    const current = await confirm("create", { ...ticket, expected_policy_generation: revoked.generation });
    await assert.rejects(consumeSemanticBatch(root, identity, prior), deny);
    const latest = await previewBatchConsumption(root, identity, validationId);
    const submit = { ...request, confirmationDigest: latest.confirmationDigest };
    const extraDir = path.join(root, "semantic-layer", "not-granted");
    await mkdir(extraDir);
    await writeFile(path.join(extraDir, "unrelated.yaml"), "name: unrelated\n");
    await assert.rejects(consumeSemanticBatch(root, identity, submit), deny);
    await rm(extraDir, { recursive: true });
    assert.equal(await readSemanticIdempotencyKey(root, { instanceId, actor: "mcp:consumer",
      clientKey: request.idempotencyKey }), null);
    assert.equal(terminal.all(validationId).length, 0);
    for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
    emit("handoff_guards", { registered: true, roleFixture: true, wrongIssuer: 403, wrongBatch: 409,
      wrongConnection: 409, splitGrant: 409, noTicket: true, otherConsumer: true, forgedIdentity: true,
      replacedConsumer: true, revoked: true, changedPolicy: true, newUnrelatedFile: true, claims: 0, writes: 0 });
    if (mode.startsWith("mcp")) {
      process.env.KTX_INTERNAL_TOKEN = randomUUID();
      const { createServer } = await import("node:http");
      const upstream = createServer(async (req, res) => {
        const body: Buffer[] = [];
        for await (const chunk of req) body.push(Buffer.from(chunk));
        const rpc = JSON.parse(Buffer.concat(body).toString());
        assert.notEqual(rpc.method, "tools/call");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }));
      });
      const local = async (server: typeof upstream) => {
        await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
        return String((server.address() as { port: number }).port);
      };
      process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
      process.env.LUCY_PROXY_UPSTREAM_PORT = withQueries ? "7878" : await local(upstream);
      if (withQueries) {
        process.env.KTX_MCP_TOKEN = process.env.KTX_INTERNAL_TOKEN;
        execFileSync("ktx", ["--project-dir", root, "mcp", "start", "--host", "127.0.0.1", "--port", "7878"],
          { cwd: root, timeout: 20000, stdio: "ignore" });
        await delay(1200);
      }
      let caller = token;
      if (mixed) {
        const route = "admin/agents/consumer/tokens";
        const params = { label: "issued", expires_at: new Date(Date.now() + 604800000).toISOString() };
        await call(route, params, 403, other);
        const issued = await call(route, params, 200, issuer);
        assert.ok(issued.token && issued.token !== token);
        caller = issued.token;
        emit("issuance", { owner: 200, operator: 403, roles: ["observer", explorer, "publisher"] });
      }
      const { buildProxy } = await import("../server/proxy/mcp-proxy.js");
      const { server } = buildProxy();
      const proxy = "http://127.0.0.1:" + await local(server) + "/mcp";
      const canonical = "gov_semantic_publish";
      const legacy = "lucy_ops_semantic_publish";
      const rpc = async (name: string, args?: object, denied = false, bearer = caller) => {
        const response = await fetch(proxy, {
          method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + bearer,
            "x-mcp-tool-profile": name === legacy ? "legacy" : "canonical" },
          body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: args ? "tools/call" : "tools/list",
            params: args ? { name, arguments: args } : {} })
        });
        assert.equal(response.status, 200);
        const { result } = await response.json();
        assert.ok(result, "missing MCP response");
        if (!args) return result.tools.map((t: { name: string }) => t.name);
        if (!!result.isError !== denied) throw new Error("unexpected tool response: " +
          String(result.data?.code || result.data?.reason || result.data?.kind || "unknown"));
        return result.data;
      };
      async function ask(source: "orders" | "reference") {
        const response = await fetch(proxy, {
          method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + plainToken },
          body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "tools/call",
            params: { name: "data_query_run", arguments: { connection_id: conn, source: source, measures: [source + ".order_basis"] } } })
        });
        const payload = await response.json();
        const result = payload.result;
        const code = result?.data?.reason || result?.data?.code || payload.error?.code;
        const text = String(result?.content?.[0]?.text || "");
        assert.equal(response.status, 200);
        assert.ok(result, "MCP query returned a protocol error");
        if (result.isError) return { code, text };
        const data = JSON.parse(text);
        assert.deepEqual(data.headers, ["order_basis"]);
        assert.equal(data.rows.length, 1);
        assert.deepEqual(data.rows, result.structuredContent?.rows ?? data.rows);
        assert.ok(data.answer_verifiability.sources.some((s: { sourceName:string }) => s.sourceName === source));
        return { value: Number(data.rows[0][0]) };
      }
      const oracle = (source: "orders" | "reference", revised: boolean) => {
        const sql = new Database(dbFile, { readonly: true, fileMustExist: true });
        try {
          return Number(sql.prepare("SELECT " + (revised ? "SUM(id)" : "COUNT(DISTINCT id)") + " FROM " + source).pluck().get());
        } finally { sql.close(); }
      };
      async function checkAnswer(source: "orders" | "reference", point: string, revised = false) {
        const observed = await ask(source);
        const truth = oracle(source, revised);
        assert.equal(observed.value, truth, point + " " + source);
        emit("query", { point, actor: "plain", source, measure: "order_basis", observed: observed.value, independentSql: truth });
      }
      try {
        if (withQueries) {
          await checkAnswer("orders", "baseline");
          await checkAnswer("reference", "baseline");
        }
        const targets = [{ connection_id: conn, schema: "main", table: "orders" }];
        const query = { validation_id: validationId, targets, dry_run: true };
        for (const tool of [canonical, legacy]) {
          const tools = await rpc(tool);
          assert.ok(tools.includes(tool), "missing " + tool + " from " + tools.join(","));
          assert.equal(tools.filter((name: string) => name.endsWith("semantic_publish")).length, 1);
          assert.ok(!(await rpc(tool, undefined, false, plainToken)).includes(tool));
          await rpc(tool, query, true, plainToken);
          await rpc(tool, query, true, secondToken);
        }
        if (mixed) {
          const runtime = "lucy_ops_runtime_status";
          const diagnostics = await rpc(legacy, undefined, false, operator);
          assert.ok(diagnostics.includes(runtime));
          assert.ok(!diagnostics.includes(legacy) && !diagnostics.includes("lucy_query"));
          await rpc(runtime, {}, false, operator);
          await rpc(legacy, query, true, operator);
          await rpc("data_query_run", { connection_id: conn, source: "orders", measures: ["orders.order_basis"] }, true, operator);
          emit("operator", { diagnostic: true, query: "denied", publish: "denied" });
        }
        if (reportId) {
          await rpc(canonical, { ...query, validation_id: reportId }, true);
          emit("report_denied", { reportId });
        }
        await rpc(canonical, { ...query, actor: "builder" }, true);
        await rpc(canonical, { ...query, instance_id: instanceId }, true);
        await rpc(canonical, { ...query, validation_id: "op_" + randomUUID() }, true);
        await rpc(canonical, { ...query, targets: [{ ...targets[0], table: "foreign" }] }, true);
        const started = performance.now();
        const preview = await rpc(legacy, query);
        const previewMs = Math.round(performance.now() - started);
        assert.equal(preview.plan_id, validationId);
        assert.equal(preview.confirm_digest, planDigest);
        assert.deepEqual(preview.execution_set, latest.effectiveTargets);
        assert.equal(preview.groups.length, 1);
        assert.equal(preview.per_target.length, withQueries ? 2 : 3);
        const commit = { ...query, dry_run: false, plan_id: preview.plan_id, confirm_digest: preview.confirm_digest,
          authorization_digest: preview.authorization_digest, idempotency_key: request.idempotencyKey };
        await rpc(canonical, { ...commit, confirm_digest: undefined }, true);
        await rpc(canonical, { ...commit, confirm_digest: "a".repeat(64) }, true);
        await rpc(canonical, { ...commit, authorization_digest: "a".repeat(64) }, true);
        await rpc(canonical, { ...commit, targets: [{ ...targets[0], table: "people" }] }, true);
        const { getOpsDatabase } = await import("../server/ops/ops-idempotency.js");
        const localDb = await getOpsDatabase();
        const rows = () => localDb.prepare("SELECT status FROM ops_operations").all() as Array<{ status: string }>;
        assert.equal(rows().length, 0);
        const before = localDb.prepare("SELECT plan_id, expires_at FROM ops_plans").get() as { plan_id: string; expires_at: string };
        localDb.prepare("UPDATE ops_plans SET expires_at = ?").run("2000-01-01T00:00:00.000Z");
        assert.equal((await rpc(canonical, commit, true)).code, "ops_plan_expired");
        localDb.prepare("UPDATE ops_plans SET expires_at = ?").run(before.expires_at);
        await mkdir(extraDir);
        await writeFile(path.join(extraDir, "foreign.yaml"), "name: foreign\n");
        await rpc(canonical, commit, true);
        await rm(extraDir, { recursive: true });
        assert.equal(rows().length, 0);
        emit("mcp_preview", { mode, canonical, legacy, previewMs, planId: preview.plan_id, requested: targets.length,
          effective: preview.execution_set.length, groups: preview.groups.length, unauthorized: "hidden_and_denied",
          forgedPrincipal: "denied", wrongTarget: "denied", changedCommit: "denied", expired: "denied", operations: 0 });
        localDb.exec(`CREATE TRIGGER fail_claim BEFORE INSERT ON config_change_log
          WHEN NEW.change_type='semantic_batch_publish_target' BEGIN SELECT RAISE(ABORT,'injected claim failure'); END`);
        await rpc(canonical, commit, true);
        localDb.exec("DROP TRIGGER fail_claim");
        assert.equal(rows().length, 0);
        assert.equal(terminal.all(validationId).length, 0);
        for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
        emit("claim_rollback", { mode, operations: 0, writes: 0, terminalRows: 0 });
        if (mode === "mcp-revoke") {
          await revoke(current);
          await rpc(canonical, commit, true);
          assert.equal(rows().length, 0);
          for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
          emit("precommit_revocation", { operations: 0, writes: 0 });
          reader.close();
          emit("complete", { mode });
          return;
        }
        if (mode === "mcp-recovery") localDb.exec(`CREATE TRIGGER fail_terminal BEFORE INSERT ON config_change_log
          WHEN NEW.change_type='semantic_publish_terminal' BEGIN SELECT RAISE(ABORT,'injected terminal failure'); END`);
        if (mode === "mcp-write") {
          // Make the formal destination read-only. This is a real rename /
          // temporary-file failure in an unprivileged container.
          await chmod(directory, 0o555);
          let failed;
          try { failed = await rpc(canonical, commit); }
          finally { await chmod(directory, 0o755); }
          assert.equal(failed.kind, "failed");
          assert.equal(failed.ok, false);
          assert.equal(failed.release.status, "promote_failed");
          assert.equal(failed.release.recoveryRequired, false);
          const same = await rpc(legacy, commit);
          assert.equal(same.release.id, failed.release.id);
          assert.equal(same.replayed, true);
          assert.equal(terminal.all(validationId).length, 0);
          assert.equal(await readPublishCoordinatorLock(root), null);
          assert.deepEqual(rows().map(r => r.status), ["failed"]);
          for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
          emit("write_refused", { mode, release: failed.release, ok: failed.ok, sameRelease: true, writes: 0, terminalRows: 0 });
          reader.close();
          emit("complete", { mode });
          return;
        }
        const systemPath = process.env.PATH;
        if (indexFailure) {
          const binary = execFileSync("sh", ["-c", "command -v ktx"], { encoding: "utf8" }).trim();
          const bin = path.join(root, "fault-bin");
          await mkdir(bin);
          await writeFile(path.join(bin, "ktx"), `#!/bin/sh
if [ "$1 $2" = "admin reindex" ]; then exit 23; fi
exec "${binary}" "$@"
`, { mode: 0o700 });
          process.env.PATH = bin + ":" + process.env.PATH;
        }
        const sent = performance.now();
        async function loseResponse() {
          // Drop the HTTP connection only after the server has handled the
          // entire request. The client must resolve the ambiguity via replay.
          const drop = createServer(async (req, res) => {
            const chunks = [];
            for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const result = await fetch(proxy, {
              method: "POST", body: Buffer.concat(chunks),
              headers: { "content-type": "application/json", authorization: "Bearer " + caller }
            });
            assert.equal(result.status, 200);
            await result.arrayBuffer();
            res.destroy();
          });
          try {
            const url = "http://127.0.0.1:" + await local(drop);
            await assert.rejects(fetch(url, { method: "POST", body: JSON.stringify({
              jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: { name: canonical, arguments: commit }
            }) }), { name: "TypeError" });
          } finally { drop.close(); }
          // Independent test observer only. The next RPC uses the original request.
          emit("response_lost", { clientReceived: false, operations: rows().length });
          return JSON.parse(String(localDb.prepare("SELECT result FROM ops_operations").pluck().get()));
        }
        const accepted = mode === "mcp-loss" ? await loseResponse() : await rpc(canonical, commit);
        const acceptMs = Math.round(performance.now() - sent);
        assert.equal(accepted.kind, "pending_activation");
        assert.equal(accepted.ok, null);
        assert.equal(accepted.query_ready, false);
        assert.equal(accepted.release.status, "reindexing");
        assert.equal(rows()[0].status, "pending_activation");
        const auditRows = () => localDb.prepare("SELECT actor,actor_type,delegated_from,write_status FROM config_change_log WHERE request_id=?")
          .all(accepted.operation_id) as Record<string, string>[];
        assert.equal(auditRows().length, preview.per_target.length + 1);
        assert.ok(auditRows().every(r => r.write_status === "pending"));
        const competing = await app.inject({ method: "POST", url: "/api/semantic-assets/reindex", headers: { cookie: session }, payload: {} });
        assert.equal(competing.statusCode, 409);
        emit("mcp_accepted", { mode, acceptMs, releaseId: accepted.release.id, operationId: accepted.operation_id,
          outcome: accepted.kind, ok: accepted.ok, auditPending: auditRows().length, competitor: competing.statusCode });
        const deadline = Date.now() + 120_000;
        while (await readPublishCoordinatorLock(root)) {
          assert.ok(Date.now() < deadline);
          await delay(50);
        }
        localDb.prepare("UPDATE ops_plans SET expires_at = ?").run("2000-01-01T00:00:00.000Z");
        const expected = mode === "mcp-recovery" ? "recovery_required" : indexFailure ? "pending_activation" : "succeeded";
        assert.deepEqual(rows().map(r => r.status), [expected]);
        const replayAt = performance.now();
        const replay = await rpc(legacy, commit);
        const replayMs = Math.round(performance.now() - replayAt);
        assert.equal(replay.release.id, accepted.release.id);
        assert.equal(replay.replayed, true);
        assert.equal(replay.kind, expected);
        assert.equal(replay.query_ready, false);
        assert.equal(replay.ok, expected === "succeeded" ? true : null);
        assert.equal(replay.per_target.length, preview.per_target.length);
        const auditStatus = expected === "succeeded" ? "committed" : "pending";
        assert.equal(auditRows().length, preview.per_target.length + 1);
        assert.ok(auditRows().every(r => r.actor === "consumer" && r.actor_type === "mcp_control_plane" &&
          r.delegated_from === "issuer" && r.write_status === auditStatus));
        assert.equal(terminal.all(validationId).length, expected === "succeeded" ? 1 : 0);
        emit("mcp_replay", { mode, replayMs, release: replay.release, outcome: replay.kind, ok: replay.ok,
          queryReady: replay.query_ready, sameRelease: true, sameOperation: rows().length === 1, auditStatus,
          auditRows: auditRows().length, terminalRows: terminal.all(validationId).length });
        for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, true));
        if (mode === "mcp-loss" || mode === "mcp-recovery") {
          const child = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
            import {readFileSync,writeSync} from "node:fs";
            import {parse} from "yaml";
            import {getOpsDatabase} from "./server/ops/ops-idempotency.ts";
            import {reconcileSemanticOperations} from "./server/ops/ops-semantic-publish.ts";
            import {invokeOpsTool} from "./server/ops/ops-tools.ts";
            const args = JSON.parse(readFileSync(0, "utf8"));
            const user = parse(readFileSync(process.env.LUCY_ACCESS_CONFIG_PATH, "utf8")).users[0];
            const projectRoot = process.env.KTX_PROJECT_ROOT;
            await reconcileSemanticOperations(projectRoot, await getOpsDatabase());
            const result = await invokeOpsTool({projectRoot, userId:user.id, tokenHash:user.tokens[0].hash,
              toolName:"lucy_ops_semantic_publish", args});
            if (!result.ok) throw new Error(result.error.code);
            const {kind, release, operation_id} = result.data;
            writeSync(1, "REPLAY " + JSON.stringify({kind, release, operation_id}) + "\\n");
            process.exit(0);
          `], { encoding: "utf8", timeout: 60000, input: JSON.stringify(commit) });
          const afterRestart = JSON.parse(child.split("\n").find(line => line.startsWith("REPLAY "))!.slice(7));
          assert.deepEqual(afterRestart, { kind: replay.kind, release: replay.release, operation_id: accepted.operation_id });
          assert.equal(rows().length, 1);
          emit("restart_verified", afterRestart);
        }
        if (indexFailure) {
          assert.equal(replay.release.status, "reindex_failed");
          process.env.PATH = systemPath;
        }
        if (mode === "mcp-manual") {
          const summary = await call("diff-summary");
          assert.ok(summary.complete && summary.pendingDigest);
          const reindexed = await call(base + "reindex", { pendingDigest: summary.pendingDigest });
          assert.ok(reindexed.reindex.ok);
          const after = await rpc(canonical, commit);
          assert.equal(after.operation_id, accepted.operation_id);
          assert.equal(after.release.id, accepted.release.id);
          assert.equal(after.release.status, "reindex_failed");
          assert.equal(after.kind, "pending_activation");
          assert.equal(rows().length, 1);
          await rpc(canonical, { ...commit, retry_index: { release_id: after.release.id, failed_attempt_id: after.release.attemptId } }, true);
          emit("manual_index", { id: reindexed.id, ok: true, scopeSize: summary.pendingFileCount,
            sameRelease: reindexed.id === after.release.id, original: after.release.status,
            outcome: after.kind, pendingAudit: auditRows().filter(r => r.write_status === "pending").length });
        }
        if (mode === "mcp-index") {
          const retry = { release_id: replay.release.id, failed_attempt_id: replay.release.attemptId };
          const retryArgs = { ...commit, retry_index: retry };
          await rpc(canonical, { ...retryArgs, retry_index: { ...retry, failed_attempt_id: randomUUID() } }, true);
          await rpc(canonical, { ...retryArgs, retry_index: { ...retry, release_id: randomUUID() } }, true);
          await rpc(canonical, { ...retryArgs, idempotency_key: randomUUID() }, true);
          await rpc(canonical, retryArgs, true, secondToken);
          await access([{ ...grant, asset_kinds: ["publish"] }]);
          await rpc(canonical, retryArgs, true);
          await access([grant]);
          await mkdir(extraDir);
          await writeFile(path.join(extraDir, "foreign.yaml"), "name: foreign\n");
          await rpc(canonical, retryArgs, true);
          await rm(extraDir, { recursive: true });
          const target = path.join(directory, "people.yaml");
          await writeFile(target, overlay("people", false));
          await rpc(canonical, retryArgs, true);
          await writeFile(target, overlay("people", true));
          const again = await rpc(legacy, commit);
          assert.deepEqual(again.release, replay.release);
          const { stat } = await import("node:fs/promises");
          const fileIds = async () => Promise.all(tables.map(async table => {
            const file = await stat(path.join(directory, table + ".yaml"));
            return [file.ino, file.mtimeMs];
          }));
          const beforeRetry = await fileIds();
          const retried = await rpc(canonical, retryArgs);
          assert.equal(retried.kind, "pending_activation");
          assert.equal(retried.release.id, retry.release_id);
          assert.notEqual(retried.release.attemptId, retry.failed_attempt_id);
          assert.equal(retried.operation_id, accepted.operation_id);
          await rpc(legacy, retryArgs, true);
          while (await readPublishCoordinatorLock(root)) {
            assert.ok(Date.now() < deadline);
            await delay(50);
          }
          const active = await rpc(legacy, commit);
          assert.equal(active.kind, "succeeded");
          assert.deepEqual(active.release.id, retry.release_id);
          assert.equal(active.release.attemptId, retried.release.attemptId);
          assert.equal(active.release.activationStatus, "confirmed");
          assert.equal(active.operation_id, accepted.operation_id);
          await rpc(legacy, retryArgs, true);
          assert.equal(rows().length, 1);
          assert.ok(auditRows().every(r => r.write_status === "committed"));
          assert.equal(terminal.all(validationId).length, 1);
          const history = await readSemanticAssetRelease(root, retry.release_id);
          assert.equal(history?.failedIndexAttempts?.[0].attemptId, retry.failed_attempt_id);
          assert.deepEqual(beforeRetry, await fileIds());
          emit("index_retry", { previous: retry.failed_attempt_id, release: active.release, queryReady: active.query_ready,
            sameOperation: true, sameFiles: true, duplicate: "denied", wrongIdentity: "denied", changedGrant: "denied",
            changedFile: "denied", changedScope: "denied", terminalRows: 1, committed: auditRows().length });
        }
        if (withQueries) {
          const stale = await ask("orders");
          assert.equal(stale.code, "semantic_execution_stale");
          assert.ok(stale.text?.includes("重试"));
          emit("query_blocked", { source: "orders", code: stale.code, guidance: true });
          await checkAnswer("reference", "stale_window");
          process.env.LUCY_KTX_MCP_RELOAD = "1";
          const retryRoute = base + "releases/" + accepted.release.id + "/retry-semantic-execution";
          const cooldown = await app.inject({ method: "POST", url: "/api/" + retryRoute, headers: { cookie: session }, payload: {} });
          assert.equal(cooldown.statusCode, 429);
          const wait = Number(cooldown.headers["retry-after"]);
          assert.ok(wait > 0 && wait <= 60);
          emit("retry_cooldown", { seconds: wait });
          await delay(1000 * wait + 100);
          const retried = await call(retryRoute, {});
          assert.equal(retried.semanticExecutionStatus, "confirmed", retried.detail?.slice(0,100));
          assert.equal(retried.releaseId, accepted.release.id);
          const final = await rpc(canonical, commit);
          assert.equal(final.query_ready, true);
          assert.equal(final.release.id, accepted.release.id);
          emit("query_recovered", { releaseId: retried.releaseId, queryReady: final.query_ready,
            reloadRequestId: retried.reloadRequestId, confirmed: final.release.semanticExecutionStatus });
          await checkAnswer("orders", "after_retry", true);
          await checkAnswer("reference", "after_retry");
        }
        await revoke(current);
        await rpc(canonical, commit, true);
        emit("revoked_replay", { denied: true });
        reader.close();
        emit("complete", { mode });
        return;
      } finally {
        server.closeAllConnections();
        server.close();
        upstream.closeAllConnections();
        upstream.close();
        if (withQueries) execFileSync("ktx", ["--project-dir", root, "mcp", "stop"], { cwd: root, stdio: "ignore" });
      }
    }
    if (mode === "withdraw") {
      // Race a real, pre-confirmed owner revocation against KTX validation.
      // The final check in the write queue must observe the newer authority.
      const body = { expected_policy_generation: current.generation,
        delegation_id: current.delegation_id, expected_revision: 1 };
      const { plan_id, confirm_digest } = await call(pathPrefix + "revoke/preview", body, 200, issuer);
      const result = consumeSemanticBatch(root, identity, submit).then(() => "accepted", e => e.code);
      const deadline = Date.now() + 60000;
      // Observe one complete lock. The coordinator may be writing a phase
      // update while the test polls. Never interpret partial JSON as unlocked.
      let lock;
      let partialReads = 0;
      while (!lock) {
        assert.ok(Date.now() < deadline, "publisher failed to reach final validation");
        try { lock = await readPublishCoordinatorLock(root); }
        catch (error) {
          if (!(error instanceof SyntaxError) || ++partialReads > 3) throw error;
          emit("partial_lock_observation", { partialReads });
        }
        if (!lock) await delay(5);
      }
      assert.equal(lock?.validationId, validationId);
      const withdrawn = await call(pathPrefix + "revoke/commit",
        { ...body, plan_id, confirm_digest, idempotency_key: randomUUID() }, 200, issuer);
      assert.equal(withdrawn.phase, "active");
      const reason = await result;
      assert.equal(reason, deny.code);
      assert.equal(await readPublishCoordinatorLock(root), null);
      assert.equal(await readSemanticIdempotencyKey(root, { instanceId, actor: "mcp:consumer",
        clientKey: request.idempotencyKey }), null);
      assert.equal(terminal.all(validationId).length, 0);
      for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, false));
      emit("revoked_during_commit", { mode, lockPhase: lock?.phase, generation: current.generation,
        withdrawnGeneration: withdrawn.generation, reason, intents: 0, writes: 0, terminalRows: 0, locked: false });
      reader.close();
      emit("complete", { mode });
      return;
    }
    const accepted = await consumeSemanticBatch(root, identity, submit);
    assert.equal(accepted.status, "reindexing");
    const deadline = Date.now() + 120_000;
    while (await readPublishCoordinatorLock(root)) {
      assert.ok(Date.now() < deadline);
      await delay(50);
    }
    const release = await consumeSemanticBatch(root, identity, submit);
    assert.equal(release.id, accepted.id);
    assert.equal(release.status, "published");
    assert.equal(release.trigger, "mcp_publish");
    assert.equal(release.actor, identity.userId);
    assert.equal(release.activationStatus, "confirmed");
    assert.equal(release.recoveryRequired, false);
    assert.equal(release.consumption?.delegationId, current.delegation_id);
    for (const table of tables) assert.equal(await readFile(path.join(directory, table + ".yaml"), "utf8"), overlay(table, true));
    const rows = reader.prepare(`SELECT actor, actor_type, source, delegated_from, target_id, new_summary
      FROM config_change_log WHERE change_type IN ('semantic_publish','semantic_publish_terminal')
      AND request_id=?`).all(validationId) as Array<Record<string, string>>;
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.equal(row.actor, identity.userId);
      assert.equal(row.actor_type, "mcp_control_plane");
      assert.equal(row.source, "semantic_batch_consumer");
      assert.equal(row.delegated_from, "issuer");
      assert.equal(row.target_id, release.id);
      assert.equal(JSON.parse(row.new_summary).delegationId, current.delegation_id);
    }
    const history = await call(base + "releases?trigger=mcp_publish");
    const detail = await call(base + "releases/" + release.id + "/status");
    for (const row of [history.records[0], detail.release]) {
      assert.equal(row.id, release.id);
      assert.equal(row.trigger, "mcp_publish");
      assert.equal("consumption" in row || "idempotencyKey" in row, false);
    }
    emit("history", { delegatedReceiptExposed: false, clientKeyExposed: false });
    // Read the consumed batch in a fresh process, without using any HTTP
    // session, validation snapshot, parent module cache or command-line token.
    await assert.rejects(previewBatchConsumption(root, identity, validationId), deny);
    const replay = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import {readFileSync,writeSync} from "node:fs";
      import {parse} from "yaml";
      import {consumeSemanticBatch} from "./server/semantic-assets.ts";
      const input = JSON.parse(readFileSync(0, "utf8"));
      const user = parse(readFileSync(process.env.LUCY_ACCESS_CONFIG_PATH, "utf8")).users[0];
      const result = await consumeSemanticBatch(process.env.KTX_PROJECT_ROOT,
        { userId:user.id, tokenHash:user.tokens[0].hash }, input);
      writeSync(1, "REPLAY " + JSON.stringify({ id:result.id, activation:result.activationStatus,
        execution:result.semanticExecutionStatus, recovery:result.recoveryRequired, status:result.status }) + "\\n");
      process.exit(0);
    `], { encoding: "utf8", timeout: 60000, input: JSON.stringify(submit) });
    const restarted = JSON.parse(replay.split("\n").find(line => line.startsWith("REPLAY "))!.slice(7));
    assert.deepEqual(restarted, { id: release.id, activation: "confirmed",
      execution: release.semanticExecutionStatus, recovery: false, status: "published" });
    assert.equal(terminal.all(validationId).length, 1);
    emit("restart_replay", { ...restarted, terminalRows: 1, consumedSnapshot: true });
    const file = path.join(root, ".ktx-ui/semantic-asset-releases.json");
    const before = await readFile(file, "utf8");
    const mutations = ["actor", "trigger", "scopeId", "batchId", "planDigest", "idempotencyKey"];
    for (const field of mutations) {
      const sidecar = JSON.parse(before);
      sidecar.records.find((r: {id:string}) => r.id === release.id)[field] = "foreign";
      await writeFile(file, JSON.stringify(sidecar));
      await assert.rejects(consumeSemanticBatch(root, identity, submit), deny);
    }
    await writeFile(file, before);
    // A WebUI username that collides with the MCP key namespace cannot read this release.
    await assert.rejects(publishSemanticAssets(root, request, {
      actor: "mcp:" + identity.userId, instanceId
    }), { statusCode: 409 });
    emit("replay_guards", { mutations, rejected: mutations.length, webuiCollision: 409 });
    await revoke(current);
    await assert.rejects(consumeSemanticBatch(root, identity, submit), deny);
    assert.equal(terminal.all(validationId).length, 1);
    emit("handoff", { mode, releaseId: release.id, batchId, producer: stagedAudit.actor,
      consumer: release.actor, issuer: rows[0].delegated_from, source: rows[0].source, actorType: rows[0].actor_type,
      ticket: current.delegation_id, scopeCount: latest.effectiveTargets.length, accepted: accepted.status,
      replay: release.status, activation: release.activationStatus, execution: release.semanticExecutionStatus,
      sameRelease: true, revokedReplay: "denied", saved: 2, terminalRows: 1 });
    reader.close();
    emit("complete", { mode });
    return;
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
  const viaApi = !["window", "failure", "drift"].includes(mode);
  const accepted = viaApi ? await call(base + "publish", request)
    : await publishSemanticAssets(root, request, {
      actor: stagedAudit.actor, instanceId,
      ...(mode === "drift" ? { reindexImpl: async (projectRoot: string) => {
        const { reindexProject } = await import("../server/ktx.js");
        const result = await reindexProject(projectRoot);
        assert.equal(result.exitCode, 0);
        const target = path.join(directory, "orders.yaml");
        assert.equal(await readFile(target, "utf8"), overlay("orders", true));
        await writeFile(target, overlay("orders", true) + "\n# external change\n");
        emit("target_drift", { indexCode: result.exitCode, lock: !!await readPublishCoordinatorLock(root) });
        return result;
      } } : {}),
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
  if (mode === "drift") {
    assert.equal(preAudit, undefined);
    assert.equal(preRelease?.lock?.phase, "verify_digest");
    assert.equal(preRelease?.blocked, true);
  } else if (!viaApi) {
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
    if (mode === "failure" || mode === "drift") {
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
  if (mode === "failure" || mode === "drift") await call(base + "publish", request, 409);
  reader.close();
  emit("complete", { mode });
}

try {
  await exercise();
} finally {
  await app.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
// The in-process proxy can retain its upstream session timer after the test.
// Exit only after all assertions, cleanup and KTX shutdown have succeeded.
if (mode.startsWith("mcp")) process.exit(0);
