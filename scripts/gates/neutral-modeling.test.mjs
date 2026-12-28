import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("REQ-0343 freezes legacy occurrences by file, including new schemas and callers", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "modeling-gate-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd });
  const check = (base = "HEAD") => spawnSync(process.execPath,
    [fileURLToPath(new URL("./neutral-modeling.mjs", import.meta.url))],
    { cwd, encoding: "utf8", env: { ...process.env, IDENTIFIER_BASE: base } });
  const dir = join(cwd, "webui/server/modules/data-modeling");
  mkdirSync(dir, { recursive: true });
  const schema = join(dir, "handoff.json");
  const old = '"lucy-to-moz.handoff.v1"\n';
  writeFileSync(schema, old);
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  writeFileSync(join(dir, "neutral.ts"), [
    '// Project Moz',
    'const browser = "Mozilla/5.0";',
    'const id = "modeling.preview.v1";',
  ].join("\n"));
  assert.equal(check().status, 0);
  writeFileSync(schema, old + old + '"lucy.handoff.v2"\n');
  writeFileSync(join(cwd, "webui/server/caller.ts"), 'call("MOZ_submit")');
  const bad = check();
  assert.equal(bad.status, 1);
  for (const location of ["handoff.json:2", "handoff.json:3", "caller.ts:1"]) {
    assert.ok(bad.stderr.includes(location), bad.stderr);
  }
  assert.ok(!bad.stderr.includes("MOZ_submit"));
  writeFileSync(schema, "");
  writeFileSync(join(cwd, "webui/server/caller.ts"), 'call("gov_staging_submit")');
  assert.equal(check().status, 0);
  assert.notEqual(check("missing-ref").status, 0);
});
