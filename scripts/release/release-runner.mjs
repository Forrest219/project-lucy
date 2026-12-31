#!/usr/bin/env node
/**
 * Lucy 发版编排器（A：`/release <version>`）。
 *
 * `plan <version>`：只读预检（VERSION / HEAD / clean / 一致性 / tag），输出「能否发版 + 8 步待办 + 停止点」。
 * 真正的打 tag / push / gh release create 由人按 SKILL.md 8 步在停止点确认后执行。
 *
 * 已接入线（Spec REQ-030-072 §2.2.4）除原检查外还要求：
 *   - 目标状态处于切版中且无预览标记；
 *   - 对应 CHANGELOG 段与 release notes 一致且存在；
 *   - 工作树与标签查询均成功；
 *   - §4 切版批准从独立可信文件传入并与当前 HEAD 绑定（不接受命令行布尔 flag 放行）。
 * 预标签 commit=PENDING 合法；READY 只允许继续人工停止点，不授予写权限。
 * 未接入线沿用原检查并显式提示未接入，不能证明新目标。
 *
 * 退出码：0 READY（无阻断）；1 BLOCKED（有阻断）；2 参数错误。
 */
import { lstatSync, readFileSync, realpathSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectConsistencyErrors } from "./release-consistency.mjs";
import {
  PREVIEW_MARKER,
  PREVIEW_TEXT,
  PRODUCT_VERSION_RE,
  isGreaterProductVersion,
  createFsTree
} from "./version-projection.mjs";
import {
  analyzeLineState,
  changelogSectionRange,
  gitRun,
  isMaintenanceLine,
  maintenanceXY,
  normalizeReleaseText,
  notesFilePath,
  parseAllScopeRecords
} from "./version-target-governance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHA_RE = /^[0-9a-f]{40}$/;

const APPROVAL_REQUIRED_FIELDS = [
  "schemaVersion",
  "approvalId",
  "repository",
  "line",
  "version",
  "commit",
  "action",
  "targetName",
  "expiresAt"
];
const APPROVAL_OPTIONAL_FIELDS = ["issuedAt", "validFrom", "revoked", "revokedAt", "note"];
const APPROVAL_ALLOWED_FIELDS = new Set([...APPROVAL_REQUIRED_FIELDS, ...APPROVAL_OPTIONAL_FIELDS]);

function fail(message) {
  throw new Error(message);
}

function normalizeRepository(value) {
  if (typeof value !== "string" || value.trim() === "") return "";
  let normalized = value.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  normalized = normalized.replace(/^git@([^:]+):/i, "$1/");
  normalized = normalized.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  return normalized.toLowerCase();
}

function repositoryMatches(recordRepository, expectedRepository) {
  const record = normalizeRepository(recordRepository);
  const expected = normalizeRepository(expectedRepository);
  if (!record || !expected) return false;
  if (record === expected) return true;
  // Protected approval records may use the owner/repo form while a Git remote
  // normalizes to host/owner/repo. Match only a complete path suffix.
  return expected.endsWith(`/${record}`) || record.endsWith(`/${expected}`);
}

function resolveExpectedRepository(root, explicitRepository) {
  if (explicitRepository) return normalizeRepository(explicitRepository);
  if (process.env.LUCY_RELEASE_REPOSITORY) return normalizeRepository(process.env.LUCY_RELEASE_REPOSITORY);
  const remote = gitRun(root, ["remote", "get-url", "origin"]);
  if (remote.ok && remote.stdout) return normalizeRepository(remote.stdout);
  return "";
}

function assertOutsideWorktree(root, filePath) {
  const realRoot = realpathSync(root);
  const realFile = realpathSync(filePath);
  const relative = path.relative(realRoot, realFile);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    return "批准记录必须独立保存，不得位于待验 ref 的工作树内（拒绝 PR 输入自证）";
  }
  return null;
}

/**
 * Validate a §4 cutover approval record read from a trusted file outside the
 * candidate worktree. A CLI boolean never bypasses this check.
 */
export function validateCutoverApproval({
  root = ROOT,
  approvalFile,
  version,
  line,
  head,
  repository = null,
  now = Date.now()
}) {
  const errors = [];
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  if (!approvalFile) {
    return { ok: false, errors: ["缺少受保护的切版批准文件（--approval-file 或 LUCY_RELEASE_APPROVAL_FILE）"], record: null };
  }
  const resolved = path.resolve(approvalFile);
  let stat;
  try {
    stat = lstatSync(resolved);
  } catch {
    return { ok: false, errors: [`批准文件不存在或不可读：${resolved}`], record: null };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return { ok: false, errors: ["批准文件必须是普通非符号链接文件"], record: null };
  }
  if ((stat.mode & 0o022) !== 0) {
    errors.push("批准文件权限过宽（不得对组或其他用户可写）");
  }
  const outside = assertOutsideWorktree(root, resolved);
  if (outside) errors.push(outside);

  let record;
  try {
    record = JSON.parse(readFileSync(resolved, "utf8"));
  } catch (error) {
    return { ok: false, errors: [...errors, `批准文件不是合法 JSON：${error.message}`], record: null };
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, errors: [...errors, "批准记录必须是 JSON 对象"], record: null };
  }
  // Also accept the protected release-approval document shape
  // { schemaVersion, lines, approvals }. Select exactly one approval bound to
  // this line/version/commit/target; ambiguity or revocation is rejected.
  if (Array.isArray(record.approvals)) {
    if (record.schemaVersion !== 1) errors.push("批准记录 schemaVersion 必须为 1");
    if (!Array.isArray(record.lines)) errors.push("批准记录 lines 必须是数组");
    const candidates = record.approvals.filter((approval) => approval && typeof approval === "object"
      && approval.version === version
      && approval.line === line
      && approval.commit === head
      && approval.targetName === `v${version}`
      && ["cutover", "formal-release"].includes(approval.action));
    if (candidates.length !== 1) {
      errors.push(`批准记录 approvals 必须唯一匹配目标（匹配 ${candidates.length} 条）`);
      return { ok: false, errors, record: null };
    }
    record = { ...candidates[0], schemaVersion: record.schemaVersion };
  }
  for (const field of APPROVAL_REQUIRED_FIELDS) {
    if (!(field in record)) errors.push(`批准记录缺少字段 ${field}`);
  }
  for (const key of Object.keys(record)) {
    if (!APPROVAL_ALLOWED_FIELDS.has(key)) errors.push(`批准记录包含未识别字段 ${key}`);
  }
  if (record.schemaVersion !== 1) errors.push("批准记录 schemaVersion 必须为 1");
  if (typeof record.approvalId !== "string" || record.approvalId.trim() === "") {
    errors.push("批准记录 approvalId 必须非空");
  }
  const expectedRepository = resolveExpectedRepository(root, repository);
  if (!expectedRepository) {
    errors.push("无法确定预期仓库身份（设置 origin remote、--repository 或 LUCY_RELEASE_REPOSITORY）");
  } else if (!repositoryMatches(record.repository, expectedRepository)) {
    errors.push(`批准记录 repository=${JSON.stringify(record.repository)} 与预期仓库 ${JSON.stringify(expectedRepository)} 不一致`);
  }
  if (record.line !== line) errors.push(`批准记录 line=${JSON.stringify(record.line)} 与目标线 ${JSON.stringify(line)} 不一致`);
  if (record.version !== version) errors.push(`批准记录 version=${JSON.stringify(record.version)} 与目标版本 ${JSON.stringify(version)} 不一致`);
  if (typeof record.commit !== "string" || !SHA_RE.test(record.commit)) {
    errors.push("批准记录 commit 必须是完整 40 位小写 SHA");
  } else if (record.commit !== head) {
    errors.push(`批准记录 commit=${record.commit} 与当前 HEAD=${head} 不一致`);
  }
  if (!["cutover", "formal-release"].includes(record.action)) {
    errors.push(`批准记录 action=${JSON.stringify(record.action)}，切版预检只接受 "cutover" / "formal-release"`);
  }
  if (record.targetName !== `v${version}`) {
    errors.push(`批准记录 targetName=${JSON.stringify(record.targetName)}，必须为 v${version}`);
  }
  const expiresAt = Date.parse(record.expiresAt);
  if (!Number.isFinite(expiresAt)) {
    errors.push(`批准记录 expiresAt 不是有效时间：${JSON.stringify(record.expiresAt)}`);
  } else if (nowMs >= expiresAt) {
    errors.push("批准记录已过期");
  }
  for (const [field, label] of [["issuedAt", "issuedAt"], ["validFrom", "validFrom"]]) {
    if (record[field] === undefined) continue;
    const timestamp = Date.parse(record[field]);
    if (!Number.isFinite(timestamp)) errors.push(`批准记录 ${label} 不是有效时间：${JSON.stringify(record[field])}`);
    else if (field === "issuedAt" && timestamp > nowMs) errors.push("批准记录 issuedAt 晚于当前时间");
    else if (field === "validFrom" && timestamp > nowMs) errors.push("批准记录尚未生效（validFrom 晚于当前时间）");
  }
  if (record.revoked !== undefined && typeof record.revoked !== "boolean") {
    errors.push("批准记录 revoked 必须是布尔值");
  }
  if (record.revoked === true || (record.revokedAt !== undefined && record.revokedAt !== null)) {
    errors.push("批准记录已作废");
  }
  return { ok: errors.length === 0, errors, record };
}

function tagQuery(root, tag) {
  const result = gitRun(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
  if (result.ok && SHA_RE.test(result.stdout)) return { ok: true, exists: true, sha: result.stdout };
  if (result.status === 1 && !result.stderr && !result.error) return { ok: true, exists: false };
  return { ok: false, exists: false, error: `标签查询失败：${result.stderr || result.error?.message || "unknown"}` };
}

export function planRelease(version, root = ROOT, options = {}) {
  if (typeof version !== "string" || !PRODUCT_VERSION_RE.test(version)) {
    return { exitCode: 2, error: `非法版本 ${JSON.stringify(version)}，需 X.Y.Z` };
  }
  const checks = [];
  const blockers = [];
  const warnings = [];

  if (!existsSync(path.join(root, "VERSION"))) {
    return { exitCode: 1, version, checks, blockers: ["缺少 VERSION 文件"], next: [], warnings };
  }
  const ver = readFileSync(path.join(root, "VERSION"), "utf8").trim();
  checks.push({ name: "VERSION", ok: ver === version, detail: `VERSION=${ver}` });
  if (ver !== version) blockers.push(`VERSION=${ver} ≠ 目标 ${version}（先改 VERSION）`);

  const headResult = gitRun(root, ["rev-parse", "HEAD"]);
  const head = headResult.ok && SHA_RE.test(headResult.stdout) ? headResult.stdout : null;
  checks.push({ name: "HEAD", ok: Boolean(head), detail: head ?? "(not a git repo)" });
  if (!head) blockers.push("无法读取当前 HEAD 提交");

  const statusResult = gitRun(root, ["status", "--porcelain"]);
  let dirty = [];
  if (!statusResult.ok) {
    checks.push({ name: "clean", ok: false, detail: "工作树状态查询失败" });
    blockers.push("工作树状态查询失败");
  } else {
    dirty = statusResult.stdout.split("\n").filter(Boolean);
    checks.push({ name: "clean", ok: dirty.length === 0, detail: dirty.length ? `${dirty.length} 个未提交` : "干净" });
    if (dirty.length) blockers.push(`工作区不干净（${dirty.length} 项）；发版请用干净 worktree 隔离`);
  }

  const consistency = collectConsistencyErrors(root);
  checks.push({ name: "consistency", ok: consistency.length === 0, detail: consistency.length ? consistency.join("; ") : "CHANGELOG/台账/notes 一致" });
  blockers.push(...consistency);

  const tag = tagQuery(root, `v${version}`);
  if (tag.ok) {
    checks.push({ name: "tag", ok: true, detail: tag.exists ? `v${version} 已存在 → ${tag.sha.slice(0, 12)}` : `v${version} 未打（待打）` });
  } else {
    checks.push({ name: "tag", ok: false, detail: tag.error });
    blockers.push(tag.error);
  }

  // Determine whether the target line is connected (has machine fields).
  const tree = createFsTree(root);
  const { records, errors: scopeErrors } = parseAllScopeRecords(tree);
  const matching = records.filter((record) => record.version === version);
  let line = null;
  if (matching.length === 1) line = matching[0].line;
  else if (records.length > 0 && new Set(records.map((record) => record.line)).size === 1) {
    line = records[0].line;
  }
  const connected = Boolean(line && records.some((record) => record.line === line));

  let approvalId = null;
  if (!connected) {
    checks.push({
      name: "version-target",
      ok: true,
      detail: `未接入：沿用原检查，不能证明新目标${records.length ? "" : "（无目标字段）"}`
    });
    warnings.push("未接入线：沿用原检查，不能证明新目标；日常检查仅提示，不构成新目标验证");
  } else {
    for (const error of scopeErrors) blockers.push(error);
    const state = analyzeLineState(tree, line);
    const active = state.active;
    const stateOk = active && active.version === version && active.status === "切版中";
    let stateDetail;
    if (!active) stateDetail = "无活动版本（需切版中）";
    else stateDetail = `${active.version} ${active.status}`;
    checks.push({ name: "target-state", ok: Boolean(stateOk), detail: stateDetail });
    if (!stateOk) blockers.push(`目标状态必须为切版中（当前：${stateDetail}）`);
    // A later plan may coexist with the active cutover (§2.1). Never use it as the release identity.
    if (stateOk && state.pending && scopeErrors.length === 0) {
      const next = state.pending.version;
      if (!isGreaterProductVersion(next, version)) {
        blockers.push(`待开线目标 ${next} 必须大于切版版本 ${version}`);
      }
      if (isMaintenanceLine(line) && !next.startsWith(`${maintenanceXY(line)}.`)) {
        blockers.push(`待开线目标 ${next} 不属于维护线 ${line}`);
      }
    }

    // No preview marker and matching release notes.
    const changelogPath = path.join(root, "CHANGELOG.md");
    let previewFree = false;
    let notesMatch = false;
    if (!existsSync(changelogPath)) {
      blockers.push("缺少 CHANGELOG.md");
    } else {
      const changelog = readFileSync(changelogPath, "utf8");
      const range = changelogSectionRange(changelog, version);
      if (!range) {
        previewFree = false;
      } else {
        previewFree = !range.sectionRaw.includes(PREVIEW_MARKER) && !range.sectionRaw.includes(PREVIEW_TEXT);
        const notesPath = path.join(root, notesFilePath(version));
        if (existsSync(notesPath)) {
          notesMatch = normalizeReleaseText(readFileSync(notesPath, "utf8")) === normalizeReleaseText(range.section);
        }
      }
    }
    checks.push({ name: "preview-marker", ok: previewFree, detail: previewFree ? "已移除预览标记" : "仍含预览标记或缺少变更段" });
    if (!previewFree) blockers.push("切版预检要求无预览标记且存在同号变更段");
    checks.push({ name: "release-notes", ok: notesMatch, detail: notesMatch ? "同号发布说明与变更段一致" : "缺少或不一致" });
    if (!notesMatch) blockers.push(`缺少或未审定同号发布说明 docs/releases/v${version}-release-notes.md`);

    // §4 cutover approval from a trusted file outside the candidate worktree.
    const approvalFile = options.approvalFile ?? process.env.LUCY_RELEASE_APPROVAL_FILE;
    const approval = validateCutoverApproval({
      root,
      approvalFile,
      version,
      line,
      head: head ?? "",
      repository: options.repository ?? null,
      now: options.now ?? Date.now()
    });
    checks.push({
      name: "cutover-approval",
      ok: approval.ok,
      detail: approval.ok ? `批准 ${approval.record.approvalId} 绑定 HEAD=${head?.slice(0, 12)}` : approval.errors.join("; ")
    });
    blockers.push(...approval.errors);
    approvalId = approval.ok ? approval.record.approvalId : null;

    if (tag.ok && tag.exists) {
      let ledgerCommit = null;
      const ledgerPath = path.join(root, `docs/releases/v${version}.json`);
      if (existsSync(ledgerPath)) {
        try {
          ledgerCommit = JSON.parse(readFileSync(ledgerPath, "utf8")).commit;
        } catch {
          ledgerCommit = null;
        }
      }
      if (ledgerCommit === "PENDING") {
        blockers.push("tag 已存在但台账 commit 仍为 PENDING（需回填实际提交）");
      }
    }
  }

  const next = [
    `1. 写 CHANGELOG.md ## ${version}（从 scope 生成 Added/Changed/发布边界）`,
    `2. 回填 docs/releases/v${version}.json（commit 先 PENDING + gates）`,
    "3. 跑 npm run lint:release-consistency",
    "4. [停止点] 报告全 SHA / 平台 / 风险，等委托人明确同意",
    `5. 打 annotated tag v${version} → push`,
    "6. 等 tag CI（四项保护 + customer-amd64-native）",
    "7. 回填 runs[]（main push + tag run）",
    `8. gh release create v${version} --notes-file <(sed -n "/^## ${version}/,/^---/p" CHANGELOG.md)`
  ];

  return {
    exitCode: blockers.length === 0 ? 0 : 1,
    version,
    head,
    checks,
    blockers,
    next,
    warnings,
    connected,
    line,
    approvalId,
    writePermission: false
  };
}

function parseArgs(argv) {
  const positional = [];
  const options = { repo: null, approvalFile: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--approval-file" || arg === "--repo") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} 缺少参数值`);
      i += 1;
      if (arg === "--approval-file") options.approvalFile = value;
      else options.repo = value;
    } else if (arg.startsWith("-")) {
      throw new Error(`未知参数：${arg}（批准数据只能从可信文件传入，不接受放行 flag）`);
    } else {
      positional.push(arg);
    }
  }
  return { ...options, positional };
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[release] ${error.message}`);
    return 2;
  }
  const [command, version] = parsed.positional;
  if (command !== "plan" || !version) {
    console.error("Usage: release-runner.mjs plan <version> [--approval-file <path>] [--repo <dir>]");
    return 2;
  }
  const result = planRelease(version, parsed.repo ?? ROOT, {
    approvalFile: parsed.approvalFile ?? null
  });
  if (result.error) {
    console.error(`[release] ${result.error}`);
    return 2;
  }
  const ready = result.exitCode === 0;
  console.log(`\n[release] plan v${result.version} @ ${(result.head ?? "?").slice(0, 12)} — ${ready ? "READY" : "BLOCKED"}`);
  if (result.connected) console.log(`[release] line=${result.line}（已接入线；READY 仅允许继续人工停止点，不授予写权限）`);
  console.log("\n检查:");
  for (const c of result.checks) console.log(`  ${c.ok ? "✅" : "❌"} ${c.name}: ${c.detail}`);
  for (const warning of result.warnings) console.log(`\n提示: ${warning}`);
  if (result.blockers.length) {
    console.log("\n阻断项:");
    for (const b of result.blockers) console.log(`  - ${b}`);
  }
  console.log("\n下一步（8 步）：");
  for (const n of result.next) console.log(`  ${n}`);
  console.log("");
  return result.exitCode;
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
