import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const monitor = fileURLToPath(new URL("./webui-exit-monitor.mjs", import.meta.url));
const script = await readFile(new URL("./docker-entrypoint.sh", import.meta.url), "utf8");
const batch = "1798123456-1-123";
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "lucy-webui-exit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, ".ktx-ui", "runtime-exits");
  const env = { ...process.env, KTX_PROJECT_ROOT: root, LUCY_WEBUI_PARENT_SUPERVISED: "1",
    LUCY_WEBUI_BATCH: batch, LUCY_WEBUI_PROCESS_GENERATION: "1" };
  return { dir, env, run: code => spawnSync(process.execPath, ["--import", monitor, "-e", code],
    { env, encoding: "utf8", timeout: 5000 }) };
}

for (const [origin, code] of [
  ["uncaughtException", "setImmediate(() => { throw new Error('private-message'); })"],
  ["unhandledRejection", "Promise.reject(new Error('private-message'))"]
]) {
  test("records " + origin + " without intercepting termination or serializing exceptions", async t => {
    const { dir, run } = await fixture(t);
    const child = run(code);
    assert.equal(child.status, 1);
    const file = path.join(dir, batch + ".000000001.fatal.json");
    const data = await readFile(file, "utf8");
    assert.ok(data.length < 2048 && !data.includes("private-message"));
    assert.equal(JSON.parse(data).origin, origin);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  });
}

test("no false fatal event on normal exit, prune only old generations", async t => {
  const { dir, run } = await fixture(t);
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < 35; i++) {
    await writeFile(path.join(dir, "1700000000-1-123." + String(i + 1).padStart(9, "0") + ".parent.json"), "{}");
  }
  assert.equal(run("process.exit(0)").status, 0);
  const files = await readdir(dir);
  assert.equal(files.filter(f => f.endsWith(".parent.json")).length, 31);
  assert.equal(files.some(f => f.endsWith(".fatal.json")), false);
});

test("failed storage does not change exit behavior", async t => {
  const { env, run } = await fixture(t);
  await writeFile(path.join(env.KTX_PROJECT_ROOT, ".ktx-ui"), "blocked");
  const result = run("process.exit(17)");
  assert.equal(result.status, 17);
  assert.match(result.stderr, /evidence_unavailable/);
});

for (const [start, status, parentSignal] of [
  ["(exit 23) &", 23, "none"],
  ["sleep 30 &", 137, "KILL"]
]) {
  test("first wait survives a repeated reap, status " + status, async t => {
    const { dir, env } = await fixture(t);
    const helpers = script.slice(script.indexOf("lucy_signal_webui() {"), script.indexOf("lucy_start_webui() {"));
    const result = spawnSync("bash", ["-c", [
      "set -eu", helpers, 'KTX_UI_DIR="$KTX_PROJECT_ROOT/.ktx-ui"', "LUCY_WEBUI_GENERATION=1",
      "LUCY_PARENT_SIGNAL=none", "LUCY_EXIT_ACTION=unexpected_exit", start, "LUCY_PID=$!",
      parentSignal === "KILL" ? "lucy_signal_webui KILL" : ":",
      'lucy_reap_webui "$LUCY_PID"', 'lucy_reap_webui "$LUCY_PID"'
    ].join("\n")], { env, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.match(/webui-exit: pid/g)?.length, 1);
    const file = path.join(dir, batch + ".000000001.parent.json");
    const record = JSON.parse(await readFile(file, "utf8"));
    assert.equal(record.status, status);
    assert.equal(record.parentSignal, parentSignal);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  });
}
