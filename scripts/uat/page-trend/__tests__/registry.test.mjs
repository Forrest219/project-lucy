#!/usr/bin/env node
/**
 * REQ-0146 SC-01/SC-02 单测：注册表装载与侧栏认领。
 * - SC-01：页面模块缺 id/navTo/ready、写模块缺 id/act/cleanup → 装载失败。
 * - SC-02：导入 navigation.ts（含 topLevelEntry）得到每个 to；缺一个或重复认领 → 失败。
 * 全部用替身模块目录，不启动浏览器；sidebarNavTos 走真实 navigation.ts（经 webui 的 tsx）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPageModules, loadWriteModules, sidebarNavTos } from "../registry.mjs";

function tmpDir() {
  return mkdtempSync(path.join(os.tmpdir(), "wpt-registry-"));
}

function writeModule(dir, name, code) {
  writeFileSync(path.join(dir, name), code, "utf8");
}

test("SC-02 sidebarNavTos：导入 navigation.ts，含 topLevelEntry 的 /overview，共 30 个且无重复", async () => {
  const tos = await sidebarNavTos();
  assert.ok(tos.includes("/overview"), "topLevelEntry 的 /overview 必须在认领清单里");
  assert.ok(tos.includes("/admin/version"), "spa-return 中转 /admin/version 必须在认领清单里");
  assert.ok(tos.includes("/metrics"), "指标页必须在认领清单里");
  assert.ok(tos.includes("/modeling/products"), "数据产品必须在认领清单里");
  assert.ok(tos.includes("/modeling/runs"), "加工运行必须在认领清单里");
  assert.equal(tos.length, 30, `navigation.ts 侧栏入口应为 30 个，实际 ${tos.length}`);
  assert.equal(new Set(tos).size, tos.length, "侧栏 to 不应重复");
});

test("SC-01 页面模块缺 id/navTo/ready → 装载失败", async () => {
  const dir = tmpDir();
  try {
    writeModule(dir, "bad.mjs", "export default { id: 'x', navTo: '/overview' };\n");
    await assert.rejects(() => loadPageModules({ pagesDir: dir }), /缺少必填导出：ready/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SC-01 写模块缺 id/act/cleanup → 装载失败", async () => {
  const dir = tmpDir();
  try {
    writeModule(dir, "bad.mjs", "export default { id: 'w', act: async () => {} };\n");
    await assert.rejects(() => loadWriteModules({ writesDir: dir }), /缺少必填导出：cleanup/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SC-02 缺一个侧栏 to 的认领 → 装载失败并列出缺口", async () => {
  const dir = tmpDir();
  try {
    // 只认领 /overview，漏掉其余 27 个
    writeModule(dir, "only-overview.mjs", "export default { id: 'overview', navTo: '/overview', ready: async () => {} };\n");
    await assert.rejects(() => loadPageModules({ pagesDir: dir }), /认领缺口.*\/admin\/version/s);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SC-02 两个模块认领同一个 to → 装载失败", async () => {
  const dir = tmpDir();
  try {
    const navTos = await sidebarNavTos();
    const others = navTos.filter((to) => to !== "/overview");
    let index = 0;
    for (const to of others) {
      writeModule(dir, `m${index++}.mjs`, `export default { id: 'm${index}', navTo: ${JSON.stringify(to)}, ready: async () => {} };\n`);
    }
    writeModule(dir, "dup-a.mjs", "export default { id: 'dup-a', navTo: '/overview', ready: async () => {} };\n");
    writeModule(dir, "dup-b.mjs", "export default { id: 'dup-b', navTo: '/overview', ready: async () => {} };\n");
    await assert.rejects(() => loadPageModules({ pagesDir: dir }), /认领重复.*\/overview/s);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SC-02 恰好一个模块认领每个 to → 装载成功；认领了非侧栏 to 也失败", async () => {
  const dir = tmpDir();
  const navTos = await sidebarNavTos();
  navTos.forEach((to, index) => {
    writeModule(dir, `p${index}.mjs`, `export default { id: 'p${index}', navTo: ${JSON.stringify(to)}, ready: async () => {} };\n`);
  });
  const ok = await loadPageModules({ pagesDir: dir });
  assert.equal(ok.modules.length, navTos.length);
  rmSync(dir, { recursive: true, force: true });

  const rogue = tmpDir();
  try {
    navTos.forEach((to, index) => {
      writeModule(rogue, `q${index}.mjs`, `export default { id: 'q${index}', navTo: ${JSON.stringify(to)}, ready: async () => {} };\n`);
    });
    writeModule(rogue, "rogue.mjs", "export default { id: 'rogue', navTo: '/not-in-sidebar', ready: async () => {} };\n");
    await assert.rejects(() => loadPageModules({ pagesDir: rogue }), /不属于侧栏/);
  } finally {
    rmSync(rogue, { recursive: true, force: true });
  }
});

test("SC-01 模块缺 default 导出 → 装载失败；空模块目录也失败（认领缺口）", async () => {
  const dir = tmpDir();
  try {
    writeModule(dir, "empty.mjs", "export const helper = 1;\n");
    await assert.rejects(() => loadWriteModules({ writesDir: dir }), /缺少 default 导出/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const void2 = tmpDir();
  try {
    await assert.rejects(() => loadPageModules({ pagesDir: void2 }), /认领缺口/);
  } finally {
    rmSync(void2, { recursive: true, force: true });
  }
});

test("SC-01 非法 ready 形态（既非函数也非描述对象）→ 装载失败", async () => {
  const dir = tmpDir();
  try {
    writeModule(dir, "bad-ready.mjs", "export default { id: 'x', navTo: '/overview', ready: 42 };\n");
    await assert.rejects(() => loadPageModules({ pagesDir: dir }), /ready 既不是函数也不是描述对象/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 抑制未使用告警：mkdirSync 在夹具语义上保留引用
void mkdirSync;
