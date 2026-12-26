#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(new URL("../..", import.meta.url).pathname);
const entrypoint = path.join(repoRoot, "scripts/runtime/docker-entrypoint.sh");
const helper = path.join(repoRoot, "scripts/runtime/webui-replace-watchdog.sh");

function runHelper(script) {
  return spawnSync("bash", ["-c", `set -euo pipefail; source "${helper}"; ${script}`], {
    encoding: "utf8"
  });
}

test("REQ-0316 SC-01: budget denied branch never TERMs/KILLs the live WebUI", async () => {
  const source = await readFile(entrypoint, "utf8");
  const match = source.match(/lucy_supervise_webui_and_ktx\(\) \{[\s\S]*?\n\}/);
  assert.ok(match, "supervisor function must exist");
  const body = match[0];
  assert.match(body, /budget_denied_hold/);
  assert.match(body, /recovered_during_cooldown/);
  const deniedIdx = body.indexOf("budget_denied_hold");
  const window = body.slice(Math.max(0, deniedIdx - 400), deniedIdx + 400);
  assert.doesNotMatch(
    window,
    /lucy_stop_webui_for_replace/,
    "budget_denied_hold must not stop the current WebUI"
  );
});

test("REQ-0316 SC-01: helper logs structured budget_denied_hold without signalling pid", async () => {
  const child = spawn("sleep", ["30"], { stdio: "ignore" });
  try {
    const result = runHelper(
      `lucy_webui_budget_denied_hold ${child.pid} confirmed_stall 12345 2; kill -0 ${child.pid}`
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /webui-replace: budget_denied_hold/);
    assert.match(result.stderr, /reason=confirmed_stall/);
    assert.match(result.stderr, /nextAllowedAtMs=12345/);
    assert.match(result.stderr, /consecutiveStalls=2/);
    assert.match(result.stderr, new RegExp(`pid=${child.pid}`));
    assert.doesNotMatch(result.stderr, /webui-replace: TERM/);
    assert.doesNotMatch(result.stderr, /webui-replace: KILL/);
  } finally {
    child.kill("SIGKILL");
  }
});

test("REQ-0316 SC-01: cooldown recovery clears consecutive stalls", () => {
  const result = runHelper(`
    LUCY_WEBUI_CONSECUTIVE_STALLS=3
    lucy_webui_note_stall
    lucy_webui_recovered_during_cooldown 4242
    printf 'stalls=%s\\n' "$LUCY_WEBUI_CONSECUTIVE_STALLS"
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /webui-replace: recovered_during_cooldown pid=4242/);
  assert.match(result.stdout, /stalls=0/);
});

test("REQ-0316 SC-02: three consecutive replace failures open the circuit", () => {
  const result = runHelper(`
    lucy_webui_record_replace_failure
    lucy_webui_record_replace_failure
    lucy_webui_record_replace_failure
    if lucy_webui_circuit_should_open; then
      lucy_webui_circuit_open_exit
      exit $?
    fi
    exit 0
  `);
  assert.equal(result.status, 78);
  assert.match(result.stderr, /webui-replace: circuit_open_exit/);
});

test("REQ-0316 S4.2: supervisor tick uses the precompiled bundle before tsx", async () => {
  const source = await readFile(entrypoint, "utf8");
  const match = source.match(/lucy_webui_supervisor_tick\(\) \{[\s\S]*?\n\}/);
  assert.ok(match, "supervisor tick function must exist");
  const body = match[0];
  const bundleIdx = body.indexOf('node "${WEBUI_REPLACE_TICK_BUNDLE}"');
  const tsxIdx = body.indexOf('"${tsx_bin}" "${cli}"');
  assert.ok(bundleIdx >= 0, "tick must execute the compiled bundle with plain node");
  assert.ok(tsxIdx > bundleIdx, "tsx must remain a fallback after the bundle check");
  assert.match(source, /WEBUI_REPLACE_TICK_BUNDLE="\$\{WEBUI_ROOT\}\/dist\/runtime-js\/webui-replace-supervisor-tick\.mjs"/);
});

test("REQ-0316 SC-02: two replace failures do not open the circuit", () => {
  const result = runHelper(`
    lucy_webui_record_replace_failure
    lucy_webui_record_replace_failure
    if lucy_webui_circuit_should_open; then
      lucy_webui_circuit_open_exit
      exit $?
    fi
    exit 0
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /circuit_open_exit/);
});
