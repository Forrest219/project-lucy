import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const script = fileURLToPath(new URL("./patch-ktx-sqlite-read-ipc.cjs", import.meta.url));
const original = `module.exports = function listen(child, settle, rejectPromise) {
            let settled = false;
            child.on('exit', (code, processSignal) => {
                if (!settled) {
                    settle(() => rejectPromise(new Error(\`SQLite read process exited before returning a result (code \${code}, signal \${processSignal}).\`)));
                }
            });
};`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "sqlite-ipc-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, "dist");
  const dir = join(dist, "connectors", "sqlite");
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "connector.js");
  function init(source = original, version = "0.16.0") {
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@kaelio/ktx", version }));
    writeFileSync(target, source);
  }
  function patch() {
    return spawnSync(process.execPath, [script], {
      env: { ...process.env, KTX_DIST_ROOT: dist }, encoding: "utf8"
    });
  }
  init();
  return { target, init, patch, read: () => readFileSync(target, "utf8") };
}

test("normal exit drains IPC while abnormal exit and cancellation stay terminal", async t => {
  const { target, patch, read } = fixture(t);
  const result = patch();
  assert.equal(result.status, 0, result.stderr);
  const patched = read();
  assert.match(patched, /lucy-sqlite-read-ipc/);
  assert.equal(patch().status, 0);
  assert.equal(read(), patched);
  const { default: listen } = await import(pathToFileURL(target).href);
  function simulate(code, signal, events) {
    const child = new EventEmitter();
    let outcome;
    const settle = finish => { if (outcome === undefined) finish(); };
    listen(child, settle, error => { outcome = error.message; });
    child.on("message", value => settle(() => { outcome = value; }));
    child.on("abort", () => settle(() => { outcome = "aborted"; }));
    for (const event of events) child.emit(event, ...(event === "message" ? ["rows"] : [code, signal]));
    return outcome;
  }
  assert.equal(simulate(0, null, ["exit", "message", "close"]), "rows");
  assert.equal(simulate(0, null, ["message", "exit", "close"]), "rows");
  assert.equal(simulate(0, null, ["exit", "abort", "message", "close"]), "aborted");
  assert.match(simulate(0, null, ["exit", "close"]), /code 0, signal null/);
  assert.match(simulate(1, null, ["exit", "message"]), /code 1, signal null/);
  assert.match(simulate(null, "SIGTERM", ["exit", "message"]), /code null, signal SIGTERM/);
});

test("refuses unknown versions, missing or duplicate anchors and damaged markers without writes", t => {
  const { init, read, patch } = fixture(t);
  assert.equal(patch().status, 0);
  const patched = read();
  for (const [source, version] of [
    [original, "0.17.0"], ["// empty"], [original + original],
    [patched + original], [patched + patched], [patched.replace("'close'", "'exit'")],
    ["// lucy-sqlite-read-ipc\n" + original]
  ]) {
    init(source, version);
    assert.equal(patch().status, 1);
    assert.equal(read(), source);
  }
});
