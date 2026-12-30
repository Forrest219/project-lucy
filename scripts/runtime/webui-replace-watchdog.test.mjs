#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
    lucy_webui_record_replace_failure 1000
    lucy_webui_record_replace_failure 2000
    lucy_webui_record_replace_failure 3000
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
    lucy_webui_record_replace_failure 1000
    lucy_webui_record_replace_failure 2000
    if lucy_webui_circuit_should_open; then
      lucy_webui_circuit_open_exit
      exit $?
    fi
    exit 0
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /circuit_open_exit/);
});

// Execute the entrypoint's actual loop, replacement and settlement functions.
// Each fake 2s tick supplies an observation and records all restart side effects.
// No signal is sent and no Docker / network / local service is required.
async function supervise(t, scenario, lastTick) {
  const dir = await mkdtemp(path.join(tmpdir(), "lucy-0316-supervisor-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = await readFile(entrypoint, "utf8");
  const loop = source.slice(source.indexOf("lucy_webui_supervisor_replace() {"), source.indexOf("# Validate custom stop timeout"));
  assert.match(loop, /lucy_supervise_webui_and_ktx\(\)/);
  const result = spawnSync("bash", ["-c", `
    set -Eeuo pipefail
    source "$1"
    ${loop}
    KTX_UI_DIR="$2"
    SUPERVISOR_PID=100
    LUCY_WEBUI_RETRY_AFTER_MS=0
    tick=1 offset=0
    LUCY_KTX_INSTANCE_PID=200 LUCY_KTX_INSTANCE_STARTED_AT=first
    lucy_capture_ktx_instance_identity() { :; }
    lucy_ktx_instance_unchanged() { [[ "$upstream" == 1 ]]; }
    lucy_upstream_supports_local_fault() { lucy_ktx_instance_unchanged; }
    lucy_monotonic_ms() { echo $((tick * 2000 + offset)); }
    lucy_start_webui() {
      LUCY_REAPED_PID=""
      LUCY_PID=$((100 + LUCY_WEBUI_GENERATION))
      LUCY_WEBUI_STARTED_MS=$((tick * 2000 + offset))
      echo "start $LUCY_PID"
    }
    kill() { [[ "$1" == -0 && ( "$2" == 100 || "$alive" == 1 ) ]]; }
    lucy_reap_webui() { LUCY_REAPED_PID="$1"; echo "reap $1"; }
    lucy_webui_replace_allowed() {
      echo "budget $1 $2"
      LUCY_WEBUI_RETRY_AFTER_MS="$retry"
      [[ "$denied" == 0 ]]
    }
    lucy_stop_webui_for_replace() { echo "stop $1"; [[ "$canStop" == 1 ]]; }
    lucy_fetch_liveness_progress() {
      [[ "$probe" == 1 ]] || return 1
      printf '{"processGeneration":%d,"startupReady":%s,"writeAdmitted":false}' "$generation" "$ready" > "$1"
    }
    lucy_webui_supervisor_tick() { printf '{"replaceRecommended":%s}' "$replace"; }
    shutdown() { exit "$1"; }
    observe() {
      upstream=1 alive=0 probe=0 ready=false replace=false denied=0 retry=0 canStop=1
      generation=$((1000 + tick))
      ${scenario}
    }
    sleep() {
      echo "tick=$tick failures=$LUCY_WEBUI_REPLACE_FAILURES"
      echo "tick-end=$tick" >&2
      if [[ "$tick" == "$last" ]]; then exit 0; fi
      tick=$((tick + 1))
      observe
    }
    last=${lastTick}
    observe
    lucy_supervise_webui_and_ktx
  `, "bash", helper, dir], { encoding: "utf8", timeout: 8000 });
  assert.ifError(result.error);
  return result;
}

test("SC-02: initial death plus exactly three failed replacements opens once", async (t) => {
  const result = await supervise(t, ":", 5);
  assert.equal(result.status, 78, result.stderr);
  assert.deepEqual(result.stdout.match(/start \d+/g), ["start 101", "start 102", "start 103", "start 104"]);
  assert.deepEqual(result.stderr.match(/failures=\d+ generation=\d+/g), [
    "failures=1 generation=2", "failures=2 generation=3", "failures=3 generation=4"
  ]);
  assert.equal((result.stderr.match(/circuit_open_exit/g) ?? []).length, 1);
  assert.match(result.stderr, /circuit_open_exit consecutiveReplaceFailures=3/);
  assert.match(result.stdout, /reap 104/);
});

test("SC-02: running PID, stale generation and startup timeout cannot clear failures", async (t) => {
  const result = await supervise(t, `
    case "$tick" in
      3) alive=1 probe=1 generation=2 ready=true ;;
      4) alive=1 probe=1 generation=3 LUCY_WEBUI_STARTED_MS=-60000 ;;
      5) alive=1 probe=1 generation=4 ready=true ;;
    esac
  `, 6);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /tick=3 failures=1/);
  assert.match(result.stderr, /reason=startup_deadline failures=2 generation=3/);
  assert.match(result.stdout, /tick=5 failures=0/);
  assert.match(result.stdout, /tick=6 failures=0/);
  assert.doesNotMatch(result.stderr, /circuit_open_exit/);
});

test("SC-01: cooldown recovery needs current generation ready and a valid supervisor tick", async (t) => {
  const result = await supervise(t, `
    alive=1 probe=1 ready=true generation=1
    case "$tick" in
      1) replace=true denied=1 retry=9999999999999 ;;
      2) generation=55 ;;
      3) ready=false ;;
      4) replace=null ;;
    esac
  `, 5);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /budget_denied_hold/);
  assert.equal((result.stderr.match(/recovered_during_cooldown/g) ?? []).length, 1);
  assert.doesNotMatch(result.stdout, /stop |start 102|failures=[1-9]/);
  assert.match(result.stderr, /tick-end=4\n.*recovered_during_cooldown/);
});

test("SC-01: expired cooldown retries only after stable KTX and confirmed old writer exit", async (t) => {
  const result = await supervise(t, `
    alive=1 replace=true
    case "$tick" in
      1) probe=1 ready=true generation=1 denied=1 retry=1 ;;
      2) upstream=0 ;;
      3) canStop=0 ;;
    esac
  `, 4);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.match(/budget \d+ \w+|stop \d+|start \d+/g), [
    "start 101", "budget 101 confirmed_stall", "budget 101 cooldown_elapsed", "stop 101",
    "budget 101 cooldown_elapsed", "stop 101", "start 102"
  ]);
  assert.doesNotMatch(result.stdout, /failures=[1-9]/);
});

test("SC-02: KTX change and budget refusal while child is absent cannot count as startup failures", async (t) => {
  const result = await supervise(t, `
    case "$tick" in
      1) upstream=0 ;;
      2) denied=1 retry=9999999999999 ;;
    esac
  `, 4);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /failures=[1-9]|start 102/);
  assert.equal((result.stdout.match(/budget 101/g) ?? []).length, 1);
});

test("SC-02: startup deadline is settled once even when cooldown spans multiple ticks", async (t) => {
  const result = await supervise(t, `
    if [[ "$tick" -gt 1 ]]; then
      alive=1 LUCY_WEBUI_STARTED_MS=-60000 denied=1 retry=9999999999999
    fi
  `, 5);
  assert.equal(result.status, 0, result.stderr);
  assert.equal((result.stderr.match(/start_failed/g) ?? []).length, 1);
  assert.match(result.stdout, /tick=5 failures=1/);
  assert.doesNotMatch(result.stdout, /stop |start 103/);
});

test("SC-02: failure exactly 30 minutes old expires, newer failures still count", async (t) => {
  const result = await supervise(t, `
    if [[ "$tick" -eq 4 ]]; then offset=1796000; fi
  `, 5);
  assert.equal(result.status, 78, result.stderr);
  assert.match(result.stdout, /start 105/);
  assert.match(result.stderr, /failures=2 generation=4/);
  assert.match(result.stderr, /failures=3 generation=5/);
});

test("SC-02: new verified KTX generation breaks the startup failure chain", async (t) => {
  const result = await supervise(t, `
    if [[ "$tick" -eq 4 ]]; then upstream=0; LUCY_KTX_INSTANCE_PID=201; fi
  `, 6);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /tick=5 failures=0/);
  assert.match(result.stderr, /failures=1 generation=5/);
  assert.doesNotMatch(result.stderr, /circuit_open_exit/);
});

test("SC-02: temporary KTX probe gap defers a failed child until same-instance confirmation", async (t) => {
  const result = await supervise(t, `
    if [[ "$tick" -eq 4 ]]; then upstream=0; fi
  `, 5);
  assert.equal(result.status, 78, result.stderr);
  assert.match(result.stdout, /tick=4 failures=2/);
  assert.match(result.stderr, /failures=3 generation=4/);
  assert.doesNotMatch(result.stdout, /start 105/);
});

test("SC-02: an expired failure cannot become fresh after a prolonged KTX probe gap", async (t) => {
  const result = await supervise(t, `
    if [[ "$tick" -eq 2 ]]; then upstream=0; fi
    if [[ "$tick" -eq 3 ]]; then offset=1800000; alive=1; fi
  `, 3);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /failures=1 generation=2/);
  assert.match(result.stdout, /tick=3 failures=0/);
});
