#!/usr/bin/env node
/**
 * REQ-0146 CLI 契约静态断言（F-01/F-03/F-04）：浏览器路径的单测无法覆盖，
 * 这里对 runner.mjs／writes.mjs 源码做结构性断言，锁住三条曾被审计打出的回归：
 * 1) 只读守卫在登录之后注册（F-03）；
 * 2) CLI 入口把 main() 的非零返回值透传为 process.exitCode（F-04）；
 * 3) 不再存在未定义的 gitInfo2 引用（F-01）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function source(file) {
  return readFileSync(path.join(DIR, file), "utf8");
}

test("F-03 只读守卫在登录之后注册（runner.mjs）", () => {
  const text = source("runner.mjs");
  const loginAt = text.indexOf("await login(page, options.base)");
  const guardAt = text.indexOf('context.on("request"');
  assert.ok(loginAt > 0, "找不到登录调用");
  assert.ok(guardAt > 0, "找不到守卫注册");
  assert.ok(guardAt > loginAt, "守卫必须在登录之后注册，否则会拦下登录 POST");
});

test("F-04 runner/writes 的 CLI 入口透传非零退出码", () => {
  for (const file of ["runner.mjs", "writes.mjs"]) {
    const text = source(file);
    assert.match(text, /main\(\)\s*\n?\s*\.then\(\(code\) => \{\s*process\.exitCode = code \?\? 0;/, `${file} 入口必须把 main() 返回值赋给 process.exitCode`);
  }
});

test("F-01 不再存在 gitInfo2 引用", () => {
  assert.ok(!source("writes.mjs").includes("gitInfo2"), "writes.mjs 仍引用未定义的 gitInfo2");
  assert.ok(!source("runner.mjs").includes("gitInfo2"), "runner.mjs 仍引用 gitInfo2");
});

test("F-02 waitReadyInPage 接受 canonical 形状（ready.any），调用方不再展开顶层 any 传入", () => {
  const runner = source("runner.mjs");
  assert.match(runner, /spec\.ready\?\.any \?\? spec\.any/, "waitReadyInPage 必须兼容 canonical 形状");
  const writes = source("writes.mjs");
  assert.match(writes, /ready: normalizeSelectorList\(spec\.ready\)/, "writes 的 ctx.waitReady 必须以 ready 包装传入");
});
