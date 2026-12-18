#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { changelogSection, collectConsistencyErrors } from "./release-consistency.mjs";

function setup(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "rel-cons-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

test("changelogSection 提取当前版本段,截止 ---;不存在返回 null", () => {
  const text = "# Changelog\n\n## 0.43.0\n\n正文 A\n\n---\n\n## 0.42.0\n\n正文 B\n";
  assert.equal(changelogSection(text, "0.43.0"), "## 0.43.0\n\n正文 A");
  assert.equal(changelogSection(text, "9.9.9"), null);
});

test("一致 → 无错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 1.2.3\n\nhello\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" })
  });
  assert.deepEqual(collectConsistencyErrors(dir), []);
});

test("CHANGELOG 缺当前版本段 → 错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 0.0.0\n\nold\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" })
  });
  const errors = collectConsistencyErrors(dir);
  assert.ok(errors.some((e) => e.includes("缺少 `## 1.2.3` 段")), JSON.stringify(errors));
});

test("release notes 与 CHANGELOG 段不一致 → 错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 1.2.3\n\nhello\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" }),
    "docs/releases/v1.2.3-release-notes.md": "## 1.2.3\n\ndifferent content\n"
  });
  const errors = collectConsistencyErrors(dir);
  assert.ok(errors.some((e) => e.includes("不一致")), JSON.stringify(errors));
});

test("release notes 与 CHANGELOG 段一致 → 无错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 1.2.3\n\nhello\n\n### Added\n\n- x\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" }),
    "docs/releases/v1.2.3-release-notes.md": "## 1.2.3\n\nhello\n\n### Added\n\n- x\n"
  });
  assert.deepEqual(collectConsistencyErrors(dir), []);
});

test("VERSION 非 X.Y.Z → 错误", () => {
  const dir = setup({ VERSION: "v1.2\n" });
  const errors = collectConsistencyErrors(dir);
  assert.ok(errors.some((e) => e.includes("严格 X.Y.Z")), JSON.stringify(errors));
});
