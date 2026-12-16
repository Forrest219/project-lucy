import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GATE = path.join(REPO, "scripts/gates/lint-codename-freeze.mjs");

function runGate(root, extra = []) {
  return spawnSync(process.execPath, [GATE, "--root", root, ...extra], { encoding: "utf8" });
}

function write(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function fixtureRepo() {
  const root = mkdtempSync(path.join(os.tmpdir(), "codename-freeze-"));
  write(path.join(root, "webui/config/codename-freeze-baseline.json"), readFileSync(path.join(REPO, "webui/config/codename-freeze-baseline.json"), "utf8"));
  write(path.join(root, "webui/server/proxy/mcp-proxy.ts"), 'export function lucyQueryTool(){ return { name: "lucy_query", description: "ok" }; }\n');
  write(path.join(root, "webui/server/proxy/metric-tools.ts"), 'export const METRIC_SEARCH_ALIAS = "lucy_metric_search";\nexport const METRIC_READ_ALIAS = "lucy_metric_read";\n');
  write(path.join(root, "webui/server/eval/suite-schema.ts"), "export function parse(doc){ return doc.lucy_eval_schema_version + doc.lucy_eval_result_version; }\n");
  write(path.join(root, "webui/server/index.ts"), 'reply.header("x-lucy-busy-reason", "1");\n');
  write(path.join(root, "webui/server/skills/loader.ts"), "const uri = `lucy-skill://${domain}/${name}`;\n");
  write(path.join(root, "docs/SYSTEM_HANDBOOK.md"), "# 系统使用与运维手册\n");
  write(path.join(root, "scripts/smoke/fast-smoke.mjs"), "console.log('Fast Smoke');\n");
  // headers/protocol/uri stale checks require the fixture to contain every baseline header.
  const baseline = JSON.parse(readFileSync(path.join(root, "webui/config/codename-freeze-baseline.json"), "utf8"));
  write(
    path.join(root, "webui/server/headers.ts"),
    baseline.headers.map((header) => `const h = "${header}";`).join("\n") + "\n"
  );
  write(
    path.join(root, "webui/server/proxy/mcp-proxy.ts"),
    baseline.listedTools.map((name) => `const t = { name: "${name}" };`).join("\n") + "\n"
  );
  execFileSync("git", ["init"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["-c", "user.email=freeze@example.com", "-c", "user.name=freeze", "commit", "-m", "base"], { cwd: root });
  return root;
}

test("clean fixture and comments do not trip the freeze gate", () => {
  const root = fixtureRepo();
  try {
    write(path.join(root, "webui/server/proxy/mcp-proxy.ts"), readFileSync(path.join(root, "webui/server/proxy/mcp-proxy.ts"), "utf8") + "// Project Lucy comment only\n");
    write(path.join(root, "scripts/uat/note.mjs"), "const x = '--project lucy-h42';\n");
    const result = runGate(root, ["--base", "HEAD"]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("new listed tool, alias, header, protocol key, uri scheme and Project Lucy all fail", () => {
  const cases = [
    ["webui/server/proxy/mcp-proxy.ts", 'const t = { name: "lucy_foo" };\n', "R-FREEZE-02"],
    ["webui/server/proxy/metric-tools.ts", 'export const METRIC_FOO_ALIAS = "lucy_foo_alias";\n', "R-FREEZE-02"],
    ["webui/server/index.ts", 'reply.header("X-Lucy-Foo", "1");\n', "R-FREEZE-03"],
    ["webui/config/extra.yaml", "lucy_foo_version: 1\n", "R-FREEZE-03"],
    ["webui/server/skills/loader.ts", "const uri = `lucy-foo://${id}`;\n", "R-FREEZE-04"],
    ["scripts/smoke/fast-smoke.mjs", 'console.log("Project Lucy leak");\n', "R-FREEZE-01"],
    ["docs/SYSTEM_HANDBOOK.md", "Project Lucy remains visible\n", "R-FREEZE-01"]
  ];
  for (const [rel, extra, code] of cases) {
    const root = fixtureRepo();
    try {
      const abs = path.join(root, rel);
      let previous = "";
      try { previous = readFileSync(abs, "utf8"); } catch { previous = ""; }
      write(abs, previous + extra);
      const result = runGate(root, ["--base", "HEAD"]);
      assert.notEqual(result.status, 0, `${rel} should fail`);
      assert.match(result.stderr, new RegExp(code));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("controlled exclude is exact and cannot hide other scripts leaks", () => {
  const root = fixtureRepo();
  try {
    write(path.join(root, "scripts/gates/lint-codename-freeze.mjs"), 'const x = "Project Lucy";\n');
    write(path.join(root, "webui/config/codename-freeze-baseline.json"), readFileSync(path.join(root, "webui/config/codename-freeze-baseline.json"), "utf8"));
    const self = runGate(root, ["--base", "HEAD"]);
    assert.equal(self.status, 0, self.stderr);
    write(path.join(root, "scripts/gates/other-gate.mjs"), 'console.log("Project Lucy");\n');
    const other = runGate(root, ["--base", "HEAD"]);
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /R-FREEZE-01/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("baseline growth, rename and unreadable base fail closed", () => {
  const root = fixtureRepo();
  try {
    const baselinePath = path.join(root, "webui/config/codename-freeze-baseline.json");
    const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
    baseline.listedTools = [...baseline.listedTools, "lucy_new_tool"];
    write(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    const grown = runGate(root, ["--base", "HEAD"]);
    assert.notEqual(grown.status, 0);
    assert.match(grown.stderr, /monotonically shrinking/);

    baseline.listedTools = baseline.listedTools.filter((name) => name !== "lucy_query").concat("lucy_query_renamed");
    write(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    const renamed = runGate(root, ["--base", "HEAD"]);
    assert.notEqual(renamed.status, 0);

    const badBase = runGate(root, ["--base", "definitely-missing-ref"]);
    assert.notEqual(badBase.status, 0);
    assert.match(badBase.stderr, /failed to read base baseline/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("first bootstrap skips missing baseline on a valid base ref", () => {
  const root = fixtureRepo();
  try {
    execFileSync("git", ["rm", "-f", "webui/config/codename-freeze-baseline.json"], { cwd: root });
    execFileSync("git", ["-c", "user.email=freeze@example.com", "-c", "user.name=freeze", "commit", "-m", "drop"], { cwd: root });
    write(path.join(root, "webui/config/codename-freeze-baseline.json"), readFileSync(path.join(REPO, "webui/config/codename-freeze-baseline.json"), "utf8"));
    const result = runGate(root, ["--base", "HEAD"]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("real repository has zero self-trigger after leak cleanup", { skip: false }, () => {
  const result = spawnSync(process.execPath, [GATE, "--root", REPO, "--base", "origin/main"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
