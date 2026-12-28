import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

import {
  configureExposure, installPressureRoles, isPressureProject, pressureExposure, requiresPressureFixtures
} from "../lib/mip-pressure-fixtures.mjs";
import { DEFAULT_STACK, seedEnv } from "../lib/mcp-inquiry-performance-docker.mjs";
import { checkCalibrationStack } from "../lib/p154-readonly.mjs";

test("only a dedicated formal seed activates the extra pressure roles", () => {
  for (const project of [DEFAULT_STACK.project, "lucy-mip-formal-uattest"]) {
    assert.ok(isPressureProject(project));
    const env = seedEnv({ ...DEFAULT_STACK, project }, {
      MIP_STACK_PROJECT: project, UAT_COMPAT_P154_LITE: "0", UAT_MIP_PRESSURE_FIXTURES: "1",
      UAT_COMPAT_P154_READONLY: "1", UAT_COMPAT_TOKEN_FILE: "/unused/test"
    });
    assert.equal(env.COMPOSE_PROJECT_NAME, project);
    assert.doesNotThrow(() => checkCalibrationStack(env));
    assert.throws(() => checkCalibrationStack({ ...env, UAT_LUCY_CONTAINER: "compose-lucy-1" }));
    for (const trigger of ["nightly", "release", "upgrade-pre", "upgrade-post"]) {
      assert.ok(requiresPressureFixtures({ project, trigger }));
      assert.ok(!requiresPressureFixtures({ project, trigger, lite: true }));
    }
    assert.ok(!requiresPressureFixtures({ project, trigger: "pr" }));
  }
  for (const project of ["compose", "lucy-mip-uat-other", "lucy-mip-formal", undefined]) {
    assert.throws(() => requiresPressureFixtures({ project, trigger: "nightly" }), /dedicated/);
  }
});

test("P1-79 role insertion is repeatable and preserves pre-existing role grants", () => {
  const before = "roles:\n  demo_readonly:\n    allow:\n      connections: [demo-mysql]\nusers: []\n";
  const seeded = installPressureRoles(before, true);
  assert.equal(installPressureRoles(seeded, true), seeded);
  assert.equal(installPressureRoles(seeded, false), before);
  const { roles } = parse(seeded);
  assert.deepEqual(roles.demo_readonly, parse(before).roles.demo_readonly);
  assert.deepEqual(roles.uat_chain_role_a.allow.tableSelectors[0].names, ["superstore_orders"]);
  assert.deepEqual(roles.uat_chain_role_b.allow.tableSelectors[0].names, ["superstore_orders", "superstore_people"]);
  for (const role of [roles.uat_chain_role_a, roles.uat_chain_role_b]) {
    assert.deepEqual(role.allow.connections, ["demo-mysql"]);
    assert.ok(role.allow.tools.includes("lucy_query"));
  }
});

test("only the owned isolated source exposure may be reseeded or removed", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mip-exposure-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const docs = pressureExposure();
  const apply = enabled => configureExposure(fs, root, docs, enabled);
  apply(true);
  apply(true);
  const read = name => JSON.parse(fs.readFileSync(path.join(root, name)));
  const serving = read("serving-generation.json");
  const expected = read("expected-ledgers.json");
  assert.equal(serving.generationId, expected.generationId);
  const ledger = parse(serving.ledgers["demo-mysql\0dataforai\0superstore_orders"]);
  assert.deepEqual(expected.sources, [ledger.source]);
  assert.deepEqual(ledger.excluded_columns, ["customer_name"]);
  apply(false);
  assert.deepEqual(fs.readdirSync(root), []);
  fs.writeFileSync(path.join(root, "serving-generation.json"), JSON.stringify({ generationId: "real" }));
  assert.throws(() => apply(true), /unmanaged/);
  apply(false);
  assert.equal(read("serving-generation.json").generationId, "real");
});

test("pressure R0 requires matching structured denial and successful legal controls", async (t) => {
  const { r0SelfCheck } = await import("../mcp-inquiry-performance-uat.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mip-r0-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "offline.json");
  fs.writeFileSync(file, JSON.stringify({ tokens: { uat_perf_001: "offline-admin" } }));
  const compat = { COMPAT_TOKEN_CHAIN_A: "offline-a", COMPAT_TOKEN_CHAIN_B: "offline-b" };
  let hiddenReason = "field_not_exposed";
  let rejectLegal = false;
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", async (_url, req) => {
    const { method, params } = JSON.parse(req.body);
    if (method !== "tools/call") return new Response(null, { headers: { "mcp-session-id": "offline" } });
    const { connectionId, dimensions } = params.arguments;
    const join = dimensions?.some(({ field }) => field === "superstore_people.regional_manager");
    const hidden = dimensions?.some(({ field }) => field === "superstore_orders.customer_name");
    const a = req.headers.authorization === "Bearer offline-a";
    const reason = connectionId !== "demo-mysql" ? "unknown_or_forbidden_connection"
      : hidden ? hiddenReason : join && (a || rejectLegal) ? "table_forbidden" : null;
    const text = reason ? "localised message, not a reason code" :
      JSON.stringify({ rows: Array.from({ length: join ? 4 : 1 }, () => [1459476.0953]) });
    return Response.json({ result: { content: [{ text }], isError: !!reason, data: { reason } } });
  });
  const run = () => r0SelfCheck(DEFAULT_STACK, file, compat);
  await run();
  hiddenReason = "tool_forbidden";
  await assert.rejects(run, /R0/);
  hiddenReason = "field_not_exposed";
  rejectLegal = true;
  await assert.rejects(run, /R0/);
});
