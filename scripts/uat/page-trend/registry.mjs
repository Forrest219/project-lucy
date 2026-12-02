/**
 * REQ-0146 — page-trend 模块注册表。
 *
 * 职责（D5/D6/SC-01/SC-02）：
 * - 从 webui/package.json 解析 TypeScript 加载器（tsx）与 Playwright，根 package.json 只转发。
 * - 导入 webui/src/app/navigation.ts，收集全部侧栏 `to`（含 topLevelEntry 的 /overview）。
 * - 只从 scenarios/pages 与 scenarios/writes 装载模块；页面模块缺 id/navTo/ready、
 *   写模块缺 id/act/cleanup 时装载失败。
 * - 每个侧栏 to 必须被恰好一个页面模块认领；缺一个或重复一个 → 装载失败（只读跑次非零退出）。
 */

import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

export const PAGE_TREND_ROOT = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(PAGE_TREND_ROOT, "..", "..", "..");
export const WEBUI_PACKAGE_URL = new URL("../../../webui/package.json", import.meta.url);

/** 从 webui/package.json 解析依赖（D5）。返回 {require: NodeRequire, webuiRoot}。 */
export function webuiRequire() {
  return { require: createRequire(WEBUI_PACKAGE_URL), webuiRoot: path.dirname(fileURLToPath(WEBUI_PACKAGE_URL)) };
}

let navigationCache = null;

/** 导入 navigation.ts 并收集全部侧栏 to（含 topLevelEntry）。 */
export async function sidebarNavTos() {
  if (!navigationCache) {
    const { require } = webuiRequire();
    const tsxApi = require("tsx/esm/api");
    const navPath = path.join(path.dirname(fileURLToPath(WEBUI_PACKAGE_URL)), "src", "app", "navigation.ts");
    navigationCache = await tsxApi.tsImport(navPath, import.meta.url);
  }
  const navigation = navigationCache;
  // topLevelEntry 同时是 navGroups「运行状态」组的成员，按 to 值去重，保持首现顺序。
  const tos = [];
  const seen = new Set();
  const push = (to) => {
    if (to && !seen.has(to)) {
      seen.add(to);
      tos.push(to);
    }
  };
  push(navigation.topLevelEntry?.to);
  for (const group of navigation.navGroups ?? []) {
    for (const item of group.items ?? []) push(item?.to);
  }
  if (tos.length === 0) throw new Error("navigation.ts 未给出任何侧栏 to；拒绝空认领清单");
  return tos;
}

async function loadModulesFromDir(dir, kind) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    throw new Error(`无法读取模块目录 ${dir}：${error.message}`);
  }
  const modules = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".mjs")) continue;
    const modulePath = path.join(dir, entry.name);
    const imported = await import(modulePath);
    const module = imported.default;
    if (!module) throw new Error(`模块 ${entry.name} 缺少 default 导出`);
    const required = kind === "page" ? ["id", "navTo", "ready"] : ["id", "act", "cleanup"];
    const missing = required.filter((key) => module[key] == null);
    if (missing.length > 0) {
      throw new Error(`${kind} 模块 ${entry.name} 缺少必填导出：${missing.join("、")}`);
    }
    if (kind === "page" && typeof module.ready !== "function" && typeof module.ready !== "object") {
      throw new Error(`页面模块 ${entry.name} 的 ready 既不是函数也不是描述对象`);
    }
    modules.push(module);
  }
  return modules;
}

/**
 * 装载页面模块并按侧栏 to 校验认领（SC-01/SC-02）。
 * 返回 {modules, navTos}。缺一个 to 或重复认领 → 抛错（runner 捕获后非零退出）。
 */
export async function loadPageModules({ pagesDir = path.join(PAGE_TREND_ROOT, "scenarios", "pages") } = {}) {
  const modules = await loadModulesFromDir(pagesDir, "page");
  const navTos = await sidebarNavTos();
  const byTo = new Map();
  for (const module of modules) {
    const owners = byTo.get(module.navTo) ?? [];
    owners.push(module.id);
    byTo.set(module.navTo, owners);
  }
  const missing = navTos.filter((to) => !byTo.has(to));
  if (missing.length > 0) {
    throw new Error(`认领缺口：以下侧栏 to 没有页面模块认领：${missing.join("、")}`);
  }
  const duplicated = [...byTo.entries()].filter(([, owners]) => owners.length > 1);
  if (duplicated.length > 0) {
    const detail = duplicated.map(([to, owners]) => `${to} <- ${owners.join("、")}`).join("；");
    throw new Error(`认领重复：每个 to 恰好一个页面模块。${detail}`);
  }
  const unclaimed = modules.filter((module) => !navTos.includes(module.navTo));
  if (unclaimed.length > 0) {
    throw new Error(`页面模块认领了不属于侧栏的 to：${unclaimed.map((m) => `${m.id}(${m.navTo})`).join("、")}`);
  }
  return { modules, navTos };
}

/** 装载写操作模块（SC-01）。 */
export async function loadWriteModules({ writesDir = path.join(PAGE_TREND_ROOT, "scenarios", "writes") } = {}) {
  return loadModulesFromDir(writesDir, "write");
}
