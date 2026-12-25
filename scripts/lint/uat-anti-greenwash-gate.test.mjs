#!/usr/bin/env node
/**
 * REQ-0317 SC-08：静态防回潮门禁单测。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { evaluateAntiGreenwash } from "./uat-anti-greenwash-gate.mjs";

function withTree(files, fn) {
  const root = mkdtempSync(path.join(tmpdir(), "uat-anti-greenwash-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(root, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("拦截断言中的 status !== 502 与 status < 500", () => {
  withTree({
    "scripts/uat/bad.mjs": "const ok = calls.every((c) => c.status !== 502);\n",
    "scripts/uat/nested/weak.mjs": "const ok = e1.status < 500;\n",
    "scripts/uat/tool.py": "ok = resp.status !== 503\n",
  }, (root) => {
    const result = evaluateAntiGreenwash({
      repoRoot: root,
      baseline: { exemptions: [] },
    });
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.rule === "single-status-exclusion" && v.file.endsWith("bad.mjs")));
    assert.ok(result.violations.some((v) => v.rule === "broad-lt-500" && v.file.endsWith("weak.mjs")));
    assert.ok(result.violations.some((v) => v.file.endsWith("tool.py")));
  });
});

test("排除测试文件、注释行与数组预筛后的严格白名单", () => {
  withTree({
    "scripts/uat/__tests__/bad.test.mjs": "const ok = c.status !== 502;\n",
    "scripts/uat/ok-filter.mjs": "check(c, \"x\", rs.filter((r) => r.status !== 503).every((r) => r.status === 200));\n",
    "scripts/uat/comment.mjs": "// status !== 502\nconst ok = calls.every((c) => c.status === 200);\n",
  }, (root) => {
    const result = evaluateAntiGreenwash({
      repoRoot: root,
      baseline: { exemptions: [] },
    });
    assert.equal(result.ok, true, JSON.stringify(result.violations));
  });
});

test("拦截裸 docker inspect RestartCount，合法行内豁免放行", () => {
  withTree({
    "scripts/uat/inspect-only.mjs": "execFileSync('docker', ['inspect', '-f', '{{.RestartCount}}', name]);\n",
    "scripts/uat/retry.mjs": "if (last.status !== 429 && last.status < 500) return last; // anti-greenwash-allow: broad-lt-500 (seed retry backoff)\n",
  }, (root) => {
    const blocked = evaluateAntiGreenwash({
      repoRoot: root,
      baseline: { exemptions: [] },
    });
    assert.equal(blocked.ok, false);
    assert.ok(blocked.violations.some((v) => v.rule === "docker-inspect-only-restart"));

    const allowed = evaluateAntiGreenwash({
      repoRoot: root,
      baseline: { exemptions: [{ file: "scripts/uat/inspect-only.mjs", rule: "docker-inspect-only-restart" }] },
    });
    assert.equal(allowed.violations.some((v) => v.file.endsWith("retry.mjs")), false);
  });
});

test("已治理文件零基线豁免；基线条目失效时报 STALE", () => {
  withTree({
    "scripts/uat/req0296-0297-scale-uat.mjs": "const ok = calls.every((c) => c.status !== 502);\n",
    "scripts/uat/clean.mjs": "const ok = true;\n",
  }, (root) => {
    const governed = evaluateAntiGreenwash({
      repoRoot: root,
      baseline: { exemptions: [{ file: "scripts/uat/req0296-0297-scale-uat.mjs", rule: "single-status-exclusion" }] },
    });
    assert.equal(governed.ok, false);
    assert.ok(governed.violations.some((v) => v.file.endsWith("req0296-0297-scale-uat.mjs")));

    const stale = evaluateAntiGreenwash({
      repoRoot: root,
      baseline: { exemptions: [{ file: "scripts/uat/clean.mjs", rule: "single-status-exclusion" }] },
    });
    assert.equal(stale.ok, false);
    assert.ok(stale.stale.length > 0);
  });
});
