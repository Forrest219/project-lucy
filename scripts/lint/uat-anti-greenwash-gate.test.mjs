#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  evaluateAntiGreenwash,
  GOVERNED_FILES,
  hasValidExemption,
  loadBaseline,
  scanDirectory,
  scanText,
} from "./uat-anti-greenwash-gate.mjs";

function withTempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), "uat-anti-greenwash-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

test("single-status-exclusion：拦截 !==/!= 500/502/503 断言，排除 .filter(...) 预筛与注释行", () => {
  const hits = [
    "assert.equal(res.status !== 502, true);",
    "expect(res.status != 500).toBe(false);",
    "if (response.status !== 503) ok = true;",
  ];
  for (const line of hits) {
    const v = scanText("scripts/uat/sample.mjs", line);
    assert.ok(v.some((x) => x.rule === "single-status-exclusion"), line);
  }

  const allowed = [
    "const ok = rs.filter((r) => r.status !== 503).every((r) => r.status === 200);",
    "// assert.equal(res.status !== 502, true);",
    "/* if (res.status !== 500) fail(); */",
    "const ok = res.status !== 200 && res.status !== 404;",
  ];
  for (const line of allowed) {
    const v = scanText("scripts/uat/sample.mjs", line);
    assert.equal(v.filter((x) => x.rule === "single-status-exclusion").length, 0, line);
  }
  const pyComment = scanText("scripts/uat/sample.py", "# if status != 503: continue");
  assert.equal(pyComment.filter((x) => x.rule === "single-status-exclusion").length, 0);
});

test("broad-lt-500：拦截 .status < 500 宽泛断言并支持唯一行内豁免", () => {
  const hit = scanText("scripts/uat/sample.mjs", "if (last.status < 500) return ok;");
  assert.ok(hit.some((x) => x.rule === "broad-lt-500"));

  const exempt = scanText(
    "scripts/uat/sample.mjs",
    "if (last.status < 500) { // anti-greenwash-allow: broad-lt-500 (backoff loop condition, not a pass assertion)",
  );
  assert.equal(exempt.filter((x) => x.rule === "broad-lt-500").length, 0);

  assert.equal(hasValidExemption("x // anti-greenwash-allow: broad-lt-500 (reason)", "broad-lt-500"), true);
  assert.equal(hasValidExemption("x // anti-greenwash-allow: broad-lt-500 ()", "broad-lt-500"), false);
  assert.equal(hasValidExemption("x // anti-greenwash-allow: broad-lt-500 (   )", "broad-lt-500"), false);
  assert.equal(hasValidExemption("x // anti-greenwash-allow: single-status-exclusion (reason)", "broad-lt-500"), false);
  assert.equal(hasValidExemption("x # anti-greenwash-allow: broad-lt-500 (reason)", "broad-lt-500", true), true);
  assert.equal(hasValidExemption("x // anti-greenwash-allow: broad-lt-500 (reason)", "broad-lt-500", true), false);

  // 格式合法但 Python 注释风格必须匹配：.py 中误用 JS `//` 注释不得生效
  const badStyle = scanText("scripts/uat/sample.py", "if s.status < 500:  // anti-greenwash-allow: broad-lt-500 (reason)");
  assert.equal(badStyle.filter((x) => x.rule === "broad-lt-500").length, 1);
  const pyExempt = scanText("scripts/uat/sample.py", "if s.status < 500:  # anti-greenwash-allow: broad-lt-500 (reason)");
  assert.equal(pyExempt.length, 0);
});

test("single-status-exclusion：唯一行内豁免语法仅对精确规则与非空理由生效", () => {
  const ok = scanText(
    "scripts/uat/sample.mjs",
    "assert(res.status !== 502) // anti-greenwash-allow: single-status-exclusion (documented negative control)",
  );
  assert.equal(ok.length, 0);

  for (const line of [
    "assert(res.status !== 502) // anti-greenwash-allow: single-status-exclusion ()",
    "assert(res.status !== 502) // anti-greenwash-allow: broad-lt-500 (wrong rule)",
    "assert(res.status !== 502) // anti-greenwash-allow: single-status-exclusion",
  ]) {
    const v = scanText("scripts/uat/sample.mjs", line);
    assert.ok(v.some((x) => x.rule === "single-status-exclusion"), line);
  }

  const pyOk = scanText(
    "scripts/uat/sample.py",
    "if r.status != 503:  # anti-greenwash-allow: single-status-exclusion (documented)",
  );
  assert.equal(pyOk.length, 0);
});

test("docker-inspect-only-restart：docker inspect + RestartCount/State.StartedAt 且无连续性引用时拦截", () => {
  const bad = [
    "const out = execFileSync('docker', ['inspect', '-f', '{{.RestartCount}}', c]);",
    "const out = sh('docker', ['inspect', '-f', '{{.State.StartedAt}}', c]);",
    "const state = JSON.parse(docker('inspect', c)); const restarts = state.RestartCount;",
  ];
  for (const line of bad) {
    const v = scanText("scripts/uat/legacy.mjs", line);
    assert.ok(v.some((x) => x.rule === "docker-inspect-only-restart"), line);
  }

  const referenced = [
    "import { captureProcessContinuityHttp } from './lib/process-continuity-gate.mjs';\nconst x = docker('inspect', c); const RestartCount = x.RestartCount;",
    "// stability-sentinel companion\nconst x = docker('inspect', c); const started = x.State.StartedAt;",
    "// req0310-continuity\nconst x = docker('inspect', c); const RestartCount = x.RestartCount;",
  ];
  for (const content of referenced) {
    const v = scanText("scripts/uat/migrated.mjs", content);
    assert.equal(v.filter((x) => x.rule === "docker-inspect-only-restart").length, 0, content);
  }

  // 仅注释提及不等于实际调用
  const commentOnly = scanText(
    "scripts/uat/comment.mjs",
    "// docker inspect RestartCount State.StartedAt\nconst ok = true;",
  );
  assert.equal(commentOnly.length, 0);
});

test("scanDirectory：递归扫描 .mjs/.js/.mts/.ts/.py 并排除 __tests__ 与 *.test.*", (t) => {
  const root = withTempRoot(t);
  writeFile(root, "scripts/uat/a.mjs", "assert(x.status !== 502);\n");
  writeFile(root, "scripts/uat/sub/b.py", "if x.status != 500: pass\n");
  writeFile(root, "scripts/uat/sub/c.mts", "if (x.status < 500) {}\n");
  writeFile(root, "scripts/uat/sub/d.ts", "if (x.status !== 503) {}\n");
  writeFile(root, "scripts/uat/sub/e.js", "if (x.status != 502) {}\n");
  writeFile(root, "scripts/uat/__tests__/ignored.mjs", "assert(x.status !== 502);\n");
  writeFile(root, "scripts/uat/sub/ignored.test.mjs", "assert(x.status !== 502);\n");
  writeFile(root, "scripts/uat/sub/ignored.test.py", "if x.status != 502: pass\n");
  writeFile(root, "scripts/uat/README.md", "assert(x.status !== 502);\n");

  const res = scanDirectory(root);
  assert.equal(res.scannedFiles, 5);
  const files = res.violations.map((v) => v.file).sort();
  assert.deepEqual(files, [
    "scripts/uat/a.mjs",
    "scripts/uat/sub/b.py",
    "scripts/uat/sub/c.mts",
    "scripts/uat/sub/d.ts",
    "scripts/uat/sub/e.js",
  ]);
});

test("evaluateAntiGreenwash：基线按 file+rule 豁免存量，未基线违规与 STALE 均失败", (t) => {
  const root = withTempRoot(t);
  writeFile(root, "scripts/uat/legacy.mjs", "const a = docker('inspect', c); const RestartCount = a.RestartCount;\n");
  writeFile(root, "scripts/uat/new-bad.mjs", "assert(res.status !== 502);\n");
  const baseline = [{ file: "scripts/uat/legacy.mjs", rule: "docker-inspect-only-restart" }];

  const withNewBad = evaluateAntiGreenwash({ rootDir: root, baselineEntries: baseline });
  assert.equal(withNewBad.ok, false);
  assert.equal(withNewBad.suppressed.length, 1);
  assert.equal(withNewBad.unresolved.length, 1);
  assert.equal(withNewBad.unresolved[0].file, "scripts/uat/new-bad.mjs");
  assert.equal(withNewBad.stale.length, 0);

  // 修复新脚本后通过
  writeFile(root, "scripts/uat/new-bad.mjs", "assert.equal(res.status, 200);\n");
  const clean = evaluateAntiGreenwash({ rootDir: root, baselineEntries: baseline });
  assert.equal(clean.ok, true);
  assert.equal(clean.unresolved.length, 0);
  assert.equal(clean.stale.length, 0);

  // 修复历史脚本后未清理基线 => STALE
  writeFile(root, "scripts/uat/legacy.mjs", "const ok = true;\n");
  const stale = evaluateAntiGreenwash({ rootDir: root, baselineEntries: baseline });
  assert.equal(stale.ok, false);
  assert.deepEqual(stale.stale, [{ file: "scripts/uat/legacy.mjs", rule: "docker-inspect-only-restart" }]);
});

test("evaluateAntiGreenwash：已治理 5 文件零基线豁免，违规即使写进基线也判非法并失败", (t) => {
  const root = withTempRoot(t);
  const governed = [...GOVERNED_FILES][0];
  writeFile(root, governed, "assert(res.status !== 502);\n");
  const baseline = [{ file: governed, rule: "single-status-exclusion" }];
  const res = evaluateAntiGreenwash({ rootDir: root, baselineEntries: baseline });
  assert.equal(res.ok, false);
  assert.ok(res.invalidBaseline.some((x) => x.file === governed));
  assert.ok(res.unresolved.some((x) => x.file === governed && x.reason === "governed-file-zero-baseline"));
  assert.equal(GOVERNED_FILES.size, 5);
});

test("loadBaseline：读取标准 entries 并规范化路径", (t) => {
  const root = withTempRoot(t);
  const baselinePath = path.join(root, "baseline.json");
  writeFile(root, "baseline.json", JSON.stringify({
    entries: [
      { file: "./scripts/uat/legacy.mjs", rule: "docker-inspect-only-restart" },
      { file: "scripts/uat/other.mjs", rule: "broad-lt-500" },
    ],
  }));
  const entries = loadBaseline(baselinePath);
  assert.deepEqual(entries, [
    { file: "scripts/uat/legacy.mjs", rule: "docker-inspect-only-restart" },
    { file: "scripts/uat/other.mjs", rule: "broad-lt-500" },
  ]);
});
