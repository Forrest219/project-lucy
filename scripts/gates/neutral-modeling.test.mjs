import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { parse } from "yaml";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("REQ-0343 freezes legacy occurrences by file, including new schemas and callers", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "modeling-gate-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd });
  const check = (base = "HEAD", freeze = "") => spawnSync(process.execPath,
    [fileURLToPath(new URL("./neutral-modeling.mjs", import.meta.url))],
    { cwd, encoding: "utf8", env: { ...process.env, IDENTIFIER_BASE: base, IDENTIFIER_FREEZE: freeze } });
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
  const compat = join(dir, "config.ts");
  const frozen = 'export const ORIGINAL_NAMESPACE = "moz";\n';
  writeFileSync(compat, frozen);
  assert.equal(check().status, 0);
  writeFileSync(compat, frozen.repeat(2));
  assert.equal(check().status, 1);
  writeFileSync(compat, "");
  writeFileSync(schema, frozen);
  assert.equal(check().status, 1);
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

  writeFileSync(join(cwd, ".gitattributes"), "*.ts -diff\n");
  writeFileSync(join(dir, "neutral.ts"), 'call("moz_submit")');
  assert.match(check().stderr, /neutral\.ts:1/);
  writeFileSync(join(dir, "neutral.ts"), 'const url = "https://developer.mozilla.org/en-US/"');
  writeFileSync(join(dir, "browser.css"), "input { -moz-appearance: none; }");
  assert.equal(check().status, 0);
  const cases = [
    ["docker-compose.yaml", "name: moz-handoff"],
    [".env.example", "MOZ_ENDPOINT=fixture"],
    [".github/workflows/modeling.yml", "run: lucy_staging"],
    ["Dockerfile", "ENV MOZ_STATE=state"],
    ["schemas/moz.preview.v2.schema.json", "{}"],
    ["webui/shared/bridge.ts", 'call("MoZ_publish")'],
    ["webui/server/modules/gov-staging/schema.ts", '"lucy.publish.v2"'],
    ["webui/server/proxy/mcp-proxy.ts", '"lucy.preview.v2"'],
    ["webui/server/modules/staging/controller.ts", '"lucy:p001:rev:prod"'],
    ["webui/server/x.spec.json", '"moz.preview.v1"'],
    ["webui/src/x.ts", 'call("-moz-submit")'],
  ];
  for (const [path, value] of cases) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), value);
  }
  const failures = check();
  for (const [path] of cases) assert.ok(failures.stderr.includes(path), path);
  git("branch", "origin/main");
  git("add", ".");
  for (const msg of ["regression", "unrelated"]) {
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
      "commit", "--allow-empty", "-qm", msg);
  }
  assert.equal(check("").status, 1);
  assert.equal(check("HEAD^").status, 0);
  assert.equal(check("HEAD^", "HEAD^^").status, 1);
  mkdirSync(join(dir, "schemas"), { recursive: true });
  writeFileSync(join(dir, "schemas/modeling.publish.v1.schema.json"), "{}");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "retire");
  writeFileSync(compat, frozen);
  assert.equal(check("HEAD", "HEAD^").status, 1);
});

test("REQ-0343 runs the gate on the required CI path with full history", () => {
  const workflow = new URL("../../.github/workflows/lucy-ci.yml", import.meta.url);
  const { jobs } = parse(readFileSync(workflow, "utf8"));
  const steps = jobs["spec-checks"].steps;
  assert.ok(jobs["ci-required"].needs.includes("spec-checks"));
  assert.ok(steps.some(s => s.with?.["fetch-depth"] === 0));
  const gate = steps.find(s => s.run === "npm run lint:neutral-modeling");
  assert.ok(gate && !gate.if && !gate["continue-on-error"]);
  assert.equal(gate.env.IDENTIFIER_BASE, "${{ github.event.pull_request.base.sha || github.event.before }}");
  assert.equal(gate.env.IDENTIFIER_FREEZE, "ecc00558e0fdd4ec0e60cb3ddc76a7f9709b7d18");
  assert.ok(steps.some(s => s.run === "npm run lint:neutral-modeling:test"));
});
