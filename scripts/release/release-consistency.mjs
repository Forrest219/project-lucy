#!/usr/bin/env node
/**
 * Release consistency gate.
 *
 * 发版文档一致性门禁：在打 tag / 建 Release 前，强制以下事实源一致，避免
 * 本次 v0.43.0 复盘暴露的「打 tag 后才发现 CHANGELOG 缺段、Release 手写、
 * Spec 目标版本漏改」等碎片化返工。
 *
 * 检查项：
 *   1. VERSION 必须是严格 X.Y.Z。
 *   2. CHANGELOG.md 必须有 `## <VERSION>` 段（发版前必须补，release notes 的源）。
 *   3. 若 tag `v<VERSION>` 存在，`docs/releases/v<VERSION>.json` 的 `commit` 必须等于
 *      tag deref（`git rev-parse v<version>^{}`）；`PENDING` 时跳过（未切 tag 的占位）。
 *   4. 若 `docs/releases/v<VERSION>-release-notes.md` 存在，其内容必须与 CHANGELOG
 *      对应段一致（规范化后），禁止手写 notes 与 CHANGELOG 双源。
 *
 * 退出码：0 一致；1 存在不一致。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function readText(root, rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function exists(root, rel) {
  return existsSync(path.join(root, rel));
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 提取 CHANGELOG 中 `## <version>` 段（到下一个 `---` 分隔线前）。 */
export function changelogSection(changelogText, version) {
  const re = new RegExp(`^## ${escapeRe(version)}[ \\t]*$`, "m");
  const m = re.exec(changelogText);
  if (!m) return null;
  const after = changelogText.slice(m.index + m[0].length);
  const end = after.search(/^---\s*$/m);
  const body = end >= 0 ? after.slice(0, end) : after;
  return `## ${version}${body}`.trim();
}

function normalize(text) {
  return text
    .replace(/^---\s*$/gm, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function tagDeref(root, tag) {
  try {
    return execFileSync("git", ["rev-parse", `${tag}^{}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return null;
  }
}

export function collectConsistencyErrors(root = ROOT) {
  const errors = [];
  const versionRel = "VERSION";
  if (!exists(root, versionRel)) {
    errors.push("缺少 VERSION 文件");
    return errors;
  }
  const version = readText(root, versionRel).trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    errors.push(`VERSION 不是严格 X.Y.Z：${JSON.stringify(version)}`);
    return errors;
  }

  // 2. CHANGELOG 段
  if (!exists(root, "CHANGELOG.md")) {
    errors.push("缺少 CHANGELOG.md");
  } else {
    const section = changelogSection(readText(root, "CHANGELOG.md"), version);
    if (section === null) {
      errors.push(`CHANGELOG.md 缺少 \`## ${version}\` 段（发版前必须补，release notes 的源）`);
    }

    // 4. release notes 文件（若存在）必须与 CHANGELOG 段一致
    const notesRel = `docs/releases/v${version}-release-notes.md`;
    if (section !== null && exists(root, notesRel)) {
      const notes = normalize(readText(root, notesRel));
      if (notes !== normalize(section)) {
        errors.push(
          `${notesRel} 与 CHANGELOG \`## ${version}\` 段不一致：release notes 必须从 CHANGELOG 提取，禁止双源手写`
        );
      }
    }
  }

  // 3. 台账 commit 与 tag deref
  const ledgerRel = `docs/releases/v${version}.json`;
  if (!exists(root, ledgerRel)) {
    errors.push(`缺少发版台账 ${ledgerRel}`);
  } else {
    let ledger;
    try {
      ledger = JSON.parse(readText(root, ledgerRel));
    } catch (error) {
      errors.push(`${ledgerRel} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
      ledger = null;
    }
    if (ledger && typeof ledger.commit === "string" && ledger.commit !== "PENDING") {
      const deref = tagDeref(root, `v${version}`);
      if (deref && ledger.commit !== deref) {
        errors.push(
          `${ledgerRel} commit=${ledger.commit} 与 tag v${version} deref=${deref} 不一致（台账必须记录 tag 指向的提交）`
        );
      }
    }
  }

  return errors;
}

function main() {
  const errors = collectConsistencyErrors(ROOT);
  if (errors.length > 0) {
    console.error("[release-consistency] FAIL");
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log("[release-consistency] OK CHANGELOG / 台账 / release notes 三者一致");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
