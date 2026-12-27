#!/usr/bin/env node
/**
 * `npm run version:open -- <X.Y.Z> --line <line> --base <sha> [--dry-run]`
 *
 * Opens a target version by rendering a standalone patch. It never touches the
 * caller's worktree, creates commits/tags, fetches or pushes.
 *
 * - `--dry-run`: print the planned artifact path, digest and checks; write nothing.
 * - default: verify the patch against a private temporary index, then publish
 *   the complete bundle atomically and exclusively under a private store.
 * - `--verify-applied`: re-render the expected result from original B and
 *   verify the current worktree equals it with zero difference.
 */
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PRODUCT_VERSION_RE,
  assertProductVersion,
  collectProjectionErrors,
  createFsTree,
  createGitTree,
  escapeRegExp,
  gitBlobSha,
  isGreaterProductVersion,
  renderOpenChanges,
  sha256
} from "./version-projection.mjs";
import {
  analyzeLineState,
  assertLine,
  gitRun,
  isMaintenanceLine,
  ledgerFilePath,
  maintenanceXY,
  refExists,
  resolveProtectedTip,
  scopeFilePath,
  setScopeStatus,
  validateStateAtCommit,
  verifyCompleteRepository
} from "./version-target-governance.mjs";

export const RENDERER_VERSION = "1";
const SHA_RE = /^[0-9a-f]{40}$/;

function fail(message) {
  throw new Error(message);
}

function repoRootOf(repo) {
  const result = gitRun(repo, ["rev-parse", "--show-toplevel"]);
  if (!result.ok || !result.stdout) fail(`不是 Git 工作树：${repo}`);
  return result.stdout;
}

function gitMust(repo, args) {
  const result = gitRun(repo, args);
  if (!result.ok) fail(`git ${args.join(" ")} 失败：${result.stderr || result.error?.message || "unknown"}`);
  return result.stdout;
}

function resolveStoreDir(storeDir) {
  return storeDir
    || process.env.LUCY_VERSION_OPEN_STORE
    || path.join(os.tmpdir(), `lucy-version-open-${typeof process.getuid === "function" ? process.getuid() : "user"}`);
}

function splitLines(text) {
  if (text === "") return { lines: [], trailingNewline: false };
  const trailingNewline = text.endsWith("\n");
  const lines = text.split("\n");
  if (trailingNewline) lines.pop();
  return { lines, trailingNewline };
}

function filePatch(filePath, before, after) {
  if (before === after) return "";
  const old = before === null ? { lines: [], trailingNewline: true } : splitLines(before);
  const next = splitLines(after);
  const isNew = before === null;
  const oldCount = old.lines.length;
  const newCount = next.lines.length;
  const oldStart = oldCount === 0 ? 0 : 1;
  const newStart = newCount === 0 ? 0 : 1;
  const out = [`diff --git a/${filePath} b/${filePath}`];
  if (isNew) out.push("new file mode 100644");
  out.push(isNew ? "--- /dev/null" : `--- a/${filePath}`);
  out.push(`+++ b/${filePath}`);
  out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
  if (!isNew) {
    for (let i = 0; i < old.lines.length; i += 1) {
      out.push(`-${old.lines[i]}`);
      if (!old.trailingNewline && i === old.lines.length - 1) out.push("\\ No newline at end of file");
    }
  }
  for (let i = 0; i < next.lines.length; i += 1) {
    out.push(`+${next.lines[i]}`);
    if (!next.trailingNewline && i === next.lines.length - 1) out.push("\\ No newline at end of file");
  }
  return `${out.join("\n")}\n`;
}

export function buildPatch(baseTree, changes) {
  const paths = [...changes.keys()].sort();
  return paths
    .map((filePath) => filePatch(filePath, baseTree.exists(filePath) ? baseTree.read(filePath) : null, changes.get(filePath)))
    .join("");
}

function overlayTree(baseTree, changes) {
  return {
    kind: "overlay",
    exists(rel) {
      return changes.has(rel) || baseTree.exists(rel);
    },
    read(rel) {
      return changes.has(rel) ? changes.get(rel) : baseTree.read(rel);
    },
    listFiles(prefix = "") {
      const set = new Set(baseTree.listFiles(prefix));
      for (const filePath of changes.keys()) {
        if (!prefix || filePath === prefix || filePath.startsWith(`${prefix}/`)) set.add(filePath);
      }
      return [...set].sort();
    }
  };
}

function verifyPatchWithTempIndex(repoRoot, baseSha, patch, expectedChanges, { writeTree = true } = {}) {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "lucy-version-open-index-"));
  const indexFile = path.join(tmpDir, "index");
  const env = { GIT_INDEX_FILE: indexFile };
  try {
    const run = (args, options = {}) => spawnSync("git", ["-C", repoRoot, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
      input: options.input,
      maxBuffer: 64 * 1024 * 1024
    });
    let result = run(["read-tree", baseSha]);
    if (result.status !== 0) fail(`临时索引 read-tree 失败：${result.stderr}`);
    result = run(["apply", "--cached", "--whitespace=nowarn", "--check"], { input: patch });
    if (result.status !== 0) fail(`补丁临时索引预检失败：${result.stderr}`);
    if (!writeTree) return { verified: true, dryRun: true };
    result = run(["apply", "--cached", "--whitespace=nowarn"], { input: patch });
    if (result.status !== 0) fail(`补丁临时索引应用失败：${result.stderr}`);
    const treeResult = run(["write-tree"]);
    if (treeResult.status !== 0) fail(`临时索引 write-tree 失败：${treeResult.stderr}`);
    const treeSha = treeResult.stdout.trim();
    const diffResult = run(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", baseSha, treeSha]);
    if (diffResult.status !== 0) fail(`临时索引差异复验失败：${diffResult.stderr}`);
    const actualPaths = (diffResult.stdout ?? "").split("\0").filter(Boolean).sort();
    const expectedPaths = [...expectedChanges.keys()].sort();
    if (JSON.stringify(actualPaths) !== JSON.stringify(expectedPaths)) {
      fail(`临时索引应用结果路径与渲染不一致：expected ${expectedPaths.length}, got ${actualPaths.length}`);
    }
    for (const [filePath, content] of expectedChanges) {
      const ls = run(["ls-tree", treeSha, "--", filePath]);
      const original = run(["ls-tree", baseSha, "--", filePath]);
      if (original.status !== 0) fail(`读取基线文件模式失败：${filePath}`);
      const mode = original.stdout ? original.stdout.split(" ")[0] : "100644";
      if (!["100644", "100755"].includes(mode) || !ls.stdout.startsWith(mode + " ")) fail(`文件模式不一致：${filePath}`);
      const match = /^100(?:644|755) blob ([0-9a-f]{40})\t/.exec(ls.stdout ?? "");
      if (!match) fail(`临时索引缺少预期文件：${filePath}`);
      if (match[1] !== gitBlobSha(content)) fail(`临时索引文件内容不一致：${filePath}`);
    }
    return { verified: true, treeSha };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function bundleKey({ target, line, baseSha, baseTreeSha }) {
  return sha256(JSON.stringify({ rendererVersion: RENDERER_VERSION, target, line, baseSha, baseTreeSha }));
}

function validateBundle(bundle, expected) {
  if (!bundle || typeof bundle !== "object") return "not an object";
  if (bundle.schemaVersion !== 1) return "schemaVersion";
  if (bundle.rendererVersion !== RENDERER_VERSION) return "rendererVersion";
  if (bundle.key !== expected.key) return "key";
  if (bundle.targetVersion !== expected.targetVersion) return "targetVersion";
  if (bundle.line !== expected.line) return "line";
  if (bundle.baseSha !== expected.baseSha) return "baseSha";
  if (bundle.baseTreeSha !== expected.baseTreeSha) return "baseTreeSha";
  if (typeof bundle.patch !== "string") return "patch";
  if (bundle.patchSha256 !== sha256(bundle.patch)) return "patchSha256";
  if (bundle.patchSha256 !== expected.patchSha256) return "patchSha256 mismatch";
  const expectedPaths = [...expected.afterDigests.keys()].sort();
  if (JSON.stringify(bundle.changedPaths) !== JSON.stringify(expectedPaths)) return "changedPaths";
  for (const [filePath, digest] of expected.afterDigests) {
    if (bundle.afterDigests?.[filePath] !== digest) return `afterDigests:${filePath}`;
  }
  if (bundle.expectedTreeDigest !== expected.expectedTreeDigest) return "expectedTreeDigest";
  return null;
}

function readPublishedBundle(finalPath) {
  try {
    const text = readFileSync(finalPath, "utf8");
    return { ok: true, bundle: JSON.parse(text), text };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function publishBundle(storeDir, expected, bundle) {
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const finalPath = path.join(storeDir, `${bundle.key}.json`);
  const text = `${JSON.stringify(bundle, null, 2)}\n`;
  if (existsSync(finalPath)) {
    const existing = readPublishedBundle(finalPath);
    if (!existing.ok) {
      fail(`既有完整输出损坏，保留并停止：${finalPath}（${existing.error}）`);
    }
    const problem = validateBundle(existing.bundle, expected);
    if (problem) fail(`既有输出内容冲突，保留并停止：${finalPath}（${problem}）`);
    return { path: finalPath, reused: true };
  }
  const tmpPath = path.join(storeDir, `.${bundle.key}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    const fd = openSync(tmpPath, "wx", 0o600);
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(tmpPath, finalPath);
    } catch (error) {
      if (error.code === "EEXIST") {
        const existing = readPublishedBundle(finalPath);
        if (!existing.ok) fail(`并发既有输出损坏，保留并停止：${finalPath}（${existing.error}）`);
        const problem = validateBundle(existing.bundle, expected);
        if (problem) fail(`并发输出内容冲突，保留并停止：${finalPath}（${problem}）`);
        return { path: finalPath, reused: true };
      }
      throw error;
    }
    return { path: finalPath, reused: false };
  } finally {
    try {
      unlinkSync(tmpPath);
    } catch {
      // interrupted temp files are ignored; only the atomically linked final path is consumed
    }
  }
}

function deriveOpenPlan({ repo, target, line, base, allowDirty = false }) {
  const root = repoRootOf(repo);
  try {
    assertProductVersion(target, "target version");
  } catch (error) {
    fail(error.message);
  }
  try {
    assertLine(line);
  } catch (error) {
    fail(error.message);
  }
  if (typeof base !== "string" || !SHA_RE.test(base)) {
    fail("--base 必须是完整 40 位提交 SHA");
  }
  if (!allowDirty) {
    const status = gitRun(root, ["status", "--porcelain"]);
    if (!status.ok) fail(`工作树状态查询失败：${status.stderr || status.error?.message || "unknown"}`);
    if (status.stdout !== "") fail("调用者工作树不干净；请在干净源生成补丁");
  }
  const completeErrors = verifyCompleteRepository(root);
  if (completeErrors.length) fail(`源仓库不完整：${completeErrors.join("; ")}`);
  const baseCheck = gitRun(root, ["cat-file", "-e", `${base}^{commit}`]);
  if (!baseCheck.ok) fail(`基线提交不存在：${base}`);
  if (!allowDirty) {
    const head = gitMust(root, ["rev-parse", "HEAD"]);
    if (head !== base) fail(`当前 HEAD=${head} 与指定基线 B=${base} 不一致；请核对干净源或更新基线`);
  }
  const tip = resolveProtectedTip(root, line);
  if (!tip.ok) fail(tip.error);
  if (tip.sha !== base) {
    fail(`过期基线：受保护远端 ${tip.ref}=${tip.sha}，指定 B=${base}；请重新取基线后再生成`);
  }

  const baseTree = createGitTree(root, base);
  const state = analyzeLineState(baseTree, line);
  if (state.errors.length) fail(state.errors.join("\n"));
  if (!state.connected) fail(`线 ${line} 尚未接入：基线没有带目标字段的范围单`);
  if (state.active) fail("基线存在活动版本，未结束前不得开线下一版");
  if (!state.pending) fail("基线没有唯一待开线记录；先合入独立计划 PR");
  if (state.pending.version !== target) {
    fail(`唯一待开线目标是 ${state.pending.version}，与请求 ${target} 不一致`);
  }
  if (state.pending.status !== "待开线") fail("待开线记录状态异常");
  const versionB = gitMust(root, ["show", `${base}:VERSION`]).trim();
  if (!PRODUCT_VERSION_RE.test(versionB)) fail(`基线 VERSION=${JSON.stringify(versionB)} 非法`);
  if (!isGreaterProductVersion(target, versionB)) {
    fail(`目标版本 ${target} 必须大于基线版本 ${versionB}（禁止降级）`);
  }
  if (isMaintenanceLine(line)) {
    if (!target.startsWith(`${maintenanceXY(line)}.`)) fail(`维护线 ${line} 只升同 X.Y 补丁`);
    if (!versionB.startsWith(`${maintenanceXY(line)}.`)) fail(`维护线 ${line} 基线版本 ${versionB} 不在同一 X.Y`);
  }
  if (baseTree.exists(ledgerFilePath(target))) {
    fail(`目标版本已占用发行记录：${ledgerFilePath(target)}`);
  }
  for (const tag of [`v${target}`, target]) {
    const info = refExists(root, `refs/tags/${tag}`);
    if (info.error) fail(info.error);
    if (info.exists) fail(`目标版本已占用正式 tag：${tag}`);
  }

  const rendered = renderOpenChanges(baseTree, target, { line });
  if (rendered.errors.length) fail(`渲染失败：\n${rendered.errors.map((e) => `- ${e}`).join("\n")}`);
  const changes = new Map(rendered.changes);
  const scopeFile = scopeFilePath(target);
  const baseScope = baseTree.read(scopeFile);
  let nextScope;
  try {
    nextScope = setScopeStatus(baseScope, "开发中");
  } catch (error) {
    fail(`范围单状态渲染失败：${error.message}`);
  }
  if (nextScope === baseScope) fail("范围单目标状态未从待开线转为开发中");
  changes.set(scopeFile, nextScope);

  const afterTree = overlayTree(baseTree, changes);
  const projection = collectProjectionErrors(afterTree);
  if (projection.errors.length) {
    fail(`渲染结果投影不一致：\n${projection.errors.map((e) => `- ${e}`).join("\n")}`);
  }
  const stateAfter = validateStateAtCommit(afterTree, { line });
  if (!stateAfter.ok) fail(`渲染结果目标状态不一致：${stateAfter.errors.join("; ")}`);

  const baseTreeSha = gitMust(root, ["rev-parse", `${base}^{tree}`]);
  const patch = buildPatch(baseTree, changes);
  const patchSha256 = sha256(patch);
  const changedPaths = [...changes.keys()].sort();
  const beforeDigests = {};
  const afterDigests = {};
  for (const filePath of changedPaths) {
    beforeDigests[filePath] = baseTree.exists(filePath) ? sha256(baseTree.read(filePath)) : null;
    afterDigests[filePath] = sha256(changes.get(filePath));
  }
  const expectedTreeDigest = sha256(`${baseTreeSha}\n${patchSha256}`);
  const key = bundleKey({ target, line, baseSha: base, baseTreeSha });
  const bundle = {
    schemaVersion: 1,
    key,
    rendererVersion: RENDERER_VERSION,
    targetVersion: target,
    line,
    baseSha: base,
    baseTreeSha,
    expectedTreeDigest,
    patchSha256,
    changedPaths,
    beforeDigests,
    afterDigests,
    patch
  };
  return { root, baseTree, changes, bundle, expected: { key, targetVersion: target, line, baseSha: base, baseTreeSha, patchSha256, afterDigests: new Map(Object.entries(afterDigests)), expectedTreeDigest } };
}

function verifyAppliedChanges(root, base, changes) {
  const expectedPaths = [...changes.keys()].sort();
  const diff = gitRun(root, ["diff", "--name-status", "--no-renames", "-z", base, "--"]);
  if (!diff.ok) fail(`工作树差异查询失败：${diff.stderr || diff.error?.message || "unknown"}`);
  const fields = diff.rawStdout.split("\0");
  if (fields[fields.length - 1] === "") fields.pop();
  const actual = [];
  const deleted = [];
  const entries = fields.length > 0 && fields.every((field) => /^[AMDRTC]\t/.test(field))
    ? fields.map((field) => {
        const index = field.indexOf("\t");
        return { status: field.slice(0, index), path: field.slice(index + 1) };
      })
    : fields.reduce((list, field, index) => {
        if (index % 2 === 0) list.push({ status: field, path: fields[index + 1] });
        return list;
      }, []);
  if (!(fields.length > 0 && fields.every((field) => /^[AMDRTC]\t/.test(field))) && fields.length % 2 !== 0) {
    fail("Malformed git diff --name-status output");
  }
  for (const entry of entries) {
    if (entry.status === "D") deleted.push(entry.path);
    actual.push(entry.path);
  }
  const untracked = gitRun(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!untracked.ok) fail(`未跟踪文件查询失败：${untracked.stderr || "unknown"}`);
  for (const filePath of untracked.rawStdout.split("\0").filter(Boolean)) {
    if (!filePath.endsWith("/.DS_Store") && !path.basename(filePath).startsWith("._")) actual.push(filePath);
  }
  const actualSet = new Set(actual.filter((p) => !p.startsWith(".git/")));
  const expectedSet = new Set(expectedPaths);
  if (deleted.length) fail(`已应用结果不得删除文件：${deleted.join(", ")}`);
  for (const filePath of expectedSet) {
    if (!actualSet.has(filePath)) {
      if (!existsSync(path.join(root, filePath))) fail(`部分应用：缺少 ${filePath}`);
      // An expected file whose content equals B (impossible for open) or is untracked still must appear.
      fail(`部分应用：${filePath} 未出现在相对 B 的差异中`);
    }
  }
  for (const filePath of actualSet) {
    if (!expectedSet.has(filePath)) fail(`未知编辑：${filePath} 不在预期开线补丁内`);
  }
  for (const [filePath, content] of changes) {
    const full = path.join(root, filePath);
    if (!existsSync(full)) fail(`部分应用：缺少 ${filePath}`);
    const actualContent = readFileSync(full, "utf8");
    if (actualContent !== content) fail(`已应用结果与预期树不一致：${filePath}`);
  }
}

export function openVersion({ repo = process.cwd(), target, line, base, dryRun = false, storeDir } = {}) {
  const plan = deriveOpenPlan({ repo, target, line, base });
  const { root, baseTree, changes, bundle, expected } = plan;
  verifyPatchWithTempIndex(root, base, bundle.patch, changes, { writeTree: false });
  if (dryRun) {
    const finalPath = path.join(resolveStoreDir(storeDir), `${bundle.key}.json`);
    return {
      ok: true,
      mode: "dry-run",
      path: finalPath,
      key: bundle.key,
      patchSha256: bundle.patchSha256,
      expectedTreeDigest: bundle.expectedTreeDigest,
      changedPaths: bundle.changedPaths,
      checks: ["clean-source", "protected-tip", "complete-tags", "base-present", "pending-unique", "render", "projections", "state", "patch-index-check"],
      wrote: false
    };
  }
  verifyPatchWithTempIndex(root, base, bundle.patch, changes, { writeTree: true });
  const published = publishBundle(resolveStoreDir(storeDir), expected, bundle);
  return {
    ok: true,
    mode: "generate",
    path: published.path,
    reused: published.reused,
    key: bundle.key,
    patchSha256: bundle.patchSha256,
    expectedTreeDigest: bundle.expectedTreeDigest,
    changedPaths: bundle.changedPaths,
    checks: ["clean-source", "protected-tip", "complete-tags", "base-present", "pending-unique", "render", "projections", "state", "patch-index-applied"],
    wrote: !published.reused
  };
}

export function verifyApplied({ repo = process.cwd(), target = null, line, base } = {}) {
  const root = repoRootOf(repo);
  try {
    assertLine(line);
  } catch (error) {
    fail(error.message);
  }
  if (typeof base !== "string" || !SHA_RE.test(base)) fail("--base 必须是完整 40 位提交 SHA");
  const baseTree = createGitTree(root, base);
  const state = analyzeLineState(baseTree, line);
  if (state.errors.length) fail(state.errors.join("\n"));
  if (!state.connected) fail(`线 ${line} 尚未接入`);
  if (!state.pending) fail("基线没有唯一待开线记录");
  const expectedTarget = state.pending.version;
  if (target && target !== expectedTarget) fail(`待开线目标 ${expectedTarget} 与请求 ${target} 不一致`);
  if (!isGreaterProductVersion(expectedTarget, gitMust(root, ["show", `${base}:VERSION`]).trim())) {
    fail("待开线目标不大于基线 VERSION");
  }
  const tip = resolveProtectedTip(root, line);
  if (!tip.ok) fail(tip.error);
  if (tip.sha !== base) fail(`过期基线：受保护远端 ${tip.ref}=${tip.sha}，指定 B=${base}`);
  const completeErrors = verifyCompleteRepository(root);
  if (completeErrors.length) fail(`源仓库不完整：${completeErrors.join("; ")}`);
  const rendered = renderOpenChanges(baseTree, expectedTarget, { line });
  if (rendered.errors.length) fail(`渲染失败：${rendered.errors.join("; ")}`);
  const changes = new Map(rendered.changes);
  const scopeFile = scopeFilePath(expectedTarget);
  changes.set(scopeFile, setScopeStatus(baseTree.read(scopeFile), "开发中"));
  const afterTree = overlayTree(baseTree, changes);
  const projection = collectProjectionErrors(afterTree);
  if (projection.errors.length) fail(`预期树投影不一致：${projection.errors.join("; ")}`);
  verifyAppliedChanges(root, base, changes);
  return {
    ok: true,
    zeroDiff: true,
    targetVersion: expectedTarget,
    baseSha: base,
    changedPaths: [...changes.keys()].sort(),
    expectedTreeDigest: sha256(`${gitMust(root, ["rev-parse", `${base}^{tree}`])}\n${sha256(buildPatch(baseTree, changes))}`)
  };
}

function parseArgs(argv) {
  const options = { target: null, line: null, base: null, dryRun: false, verifyApplied: false, repo: null, storeDir: null, help: false };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--verify-applied") options.verifyApplied = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--line" || arg === "--base" || arg === "--repo" || arg === "--store") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} 缺少参数值`);
      i += 1;
      if (arg === "--line") options.line = value;
      else if (arg === "--base") options.base = value;
      else if (arg === "--repo") options.repo = value;
      else options.storeDir = value;
    } else if (arg.startsWith("-")) {
      throw new Error(`未知参数：${arg}（审批与放行不通过命令行 flag）`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 1) throw new Error("只能指定一个目标版本");
  options.target = positional[0] ?? null;
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[version-open] ${error.message}`);
    return 2;
  }
  if (options.help) {
    console.log("Usage: npm run version:open -- <X.Y.Z> --line <main|release/X.Y> --base <40hex-sha> [--dry-run]");
    console.log("       npm run version:open -- --verify-applied [<X.Y.Z>] --line <line> --base <40hex-sha>");
    return 0;
  }
  try {
    if (options.verifyApplied) {
      const result = verifyApplied({
        repo: options.repo ?? process.cwd(),
        target: options.target,
        line: options.line,
        base: options.base
      });
      console.log(`[version-open] OK verify-applied zeroDiff=true target=${result.targetVersion} base=${result.baseSha}`);
      console.log(`changed: ${result.changedPaths.join(", ")}`);
      console.log(`treeDigest: ${result.expectedTreeDigest}`);
      return 0;
    }
    if (!options.target || !options.line || !options.base) {
      console.error("Usage: version:open -- <X.Y.Z> --line <line> --base <sha> [--dry-run]");
      return 2;
    }
    const result = openVersion({
      repo: options.repo ?? process.cwd(),
      target: options.target,
      line: options.line,
      base: options.base,
      dryRun: options.dryRun,
      storeDir: options.storeDir
    });
    console.log(`[version-open] OK mode=${result.mode} target=${options.target} line=${options.line} base=${options.base}`);
    console.log(`path=${result.path}`);
    console.log(`patchSha256=${result.patchSha256}`);
    console.log(`expectedTreeDigest=${result.expectedTreeDigest}`);
    console.log(`changed=${result.changedPaths.join(",")}`);
    console.log(`checks=${result.checks.join(",")}`);
    if (result.mode === "generate") console.log(`reused=${result.reused} wrote=${result.wrote}`);
    return 0;
  } catch (error) {
    console.error("[version-open] FAIL");
    console.error(error.message);
    return 1;
  }
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(self);
  } catch {
    return path.resolve(entry) === self;
  }
}

if (isMainModule()) {
  process.exit(main());
}

export { verifyPatchWithTempIndex };
