#!/usr/bin/env node
/**
 * plan 做切版预检。status 在打标前加查受保护副本，打标后只读本地标签和台账。
 * 两者均不检查远端或执行发布。操作顺序见 docs/runbooks/lucy-release.md。
 * 已接入线（Spec REQ-030-072 §2.2.4）除原检查外还要求：
 *   - 目标状态处于切版中且无预览标记；
 *   - 对应 CHANGELOG 段与 release notes 一致且存在；
 *   - 工作树与标签查询均成功；
 *   - §4 切版批准从独立可信文件传入并与当前 HEAD 绑定（不接受命令行布尔 flag 放行）。
 * 预标签 commit=PENDING 合法；READY 只允许继续人工停止点，不授予写权限。
 * 未接入线沿用原检查并显式提示未接入，不能证明新目标。
 *
 * 退出码：0 本地检查通过或标签与台账匹配；1 BLOCKED（有阻断）；2 参数错误。
 */
import { lstatSync, readFileSync, realpathSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeTrustedDigests, validateApprovalDocument } from "./release-admission.mjs";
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
  // Formal admission uses the exact GitHub owner/repo spelling.
  return normalized.replace(/^git@github\.com\//i, "github.com/");
}

function repositoryMatches(recordRepository, expectedRepository) {
  const record = normalizeRepository(recordRepository).toLowerCase();
  const expected = normalizeRepository(expectedRepository).toLowerCase();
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
  if (relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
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
  protectedCopy = false,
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
    const raw = readFileSync(resolved, "utf8");
    record = protectedCopy ? validateApprovalDocument(raw) : JSON.parse(raw);
  } catch {
    return { ok: false, errors: [...errors, "批准文件不是合法 JSON 或不符合受保护记录格式"], record: null };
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
    if (protectedCopy) {
      const expected = resolveExpectedRepository(root, repository);
      const entries = record.lines.filter((item) => item.line === line &&
        [item.repository, "github.com/" + item.repository].includes(expected));
      if (entries.length !== 1) return { ok: false, errors: [...errors, "批准来源仓库或接入线不匹配"], record: null };
      const entry = entries[0];
      const approvals = record.approvals.filter((item) => item.repository === entry.repository &&
        item.commit === head && item.action === "formal-release");
      if (approvals.length !== 1) errors.push("该提交的 formal-release 批准必须唯一");
      if (!entry.allowedSources.includes("refs/heads/" + line)) errors.push("来源分支未获批准");
      if (!head || !gitRun(root, ["merge-base", "--is-ancestor", entry.onboardingCommit, head]).ok)
        errors.push("接入提交祖先关系未证实");
      try {
        const digests = computeTrustedDigests(root);
        if (digests.workflowSha256 !== entry.workflowSha256) errors.push("工作流摘要不匹配");
        if (digests.checkerSha256 !== entry.checkerSha256) errors.push("检查器摘要不匹配");
      } catch {
        errors.push("无法计算工作流和检查器摘要");
      }
      record.approvals = approvals;
    }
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
    errors.push("批准记录 repository 与预期仓库不一致");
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
  const result = gitRun(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]);
  if (result.ok && SHA_RE.test(result.stdout)) return { ok: true, exists: true, sha: result.stdout };
  if (result.status === 1 && !result.stderr && !result.error) return { ok: true, exists: false };
  return { ok: false, exists: false, error: `标签查询失败：${result.stderr || result.error?.message || "unknown"}` };
}

export function planRelease(version, root = ROOT, options = {}) {
  if (typeof version !== "string" || !PRODUCT_VERSION_RE.test(version)) {
    return { exitCode: 2, writePermission: false, error: `非法版本 ${JSON.stringify(version)}，需 X.Y.Z` };
  }
  const checks = [];
  const blockers = [];
  const warnings = [];

  if (!existsSync(path.join(root, "VERSION"))) {
    return { exitCode: 1, version, writePermission: false, checks, blockers: ["缺少 VERSION 文件"], next: ["停止并核对检出目录"], warnings };
  }
  const ver = readFileSync(path.join(root, "VERSION"), "utf8").trim();
  checks.push({ name: "VERSION", ok: ver === version, detail: `VERSION=${ver}` });
  if (ver !== version) blockers.push(`VERSION=${ver} ≠ 目标 ${version}（按版本合同核对开线和切版阶段）`);

  const headResult = gitRun(root, ["rev-parse", "HEAD"]);
  const head = headResult.ok && SHA_RE.test(headResult.stdout) ? headResult.stdout : null;
  checks.push({ name: "HEAD", ok: Boolean(head), detail: head ?? "(not a git repo)" });
  if (!head) blockers.push("无法读取当前 HEAD 提交");

  const statusResult = gitRun(root, ["--no-optional-locks", "status", "--porcelain"]);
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
  if (tag.exists) blockers.push("本地 tag 已存在，禁止重复打标或移动标签");
  if (tag.ok) {
    checks.push({ name: "tag", ok: !tag.exists, detail: tag.exists ? `v${version} 已存在 → ${tag.sha.slice(0, 12)}` : `v${version} 未打（待打）` });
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
  let expiresAt = null;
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
    if (options.protectedCopy) blockers.push(...state.errors);
    if (isMaintenanceLine(line) && !version.startsWith(maintenanceXY(line) + ".")) {
      blockers.push(`目标版本 ${version} 不属于维护线 ${line}`);
    }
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
      protectedCopy: options.protectedCopy,
      repository: options.repository ?? null,
      now: options.now ?? Date.now()
    });
    checks.push({
      name: "cutover-approval",
      ok: approval.ok,
      detail: approval.ok ? `批准 ${approval.record.approvalId} 绑定 HEAD=${head?.slice(0, 12)}` : approval.errors.join("; ")
    });
    blockers.push(...approval.errors);
    expiresAt = approval.ok ? approval.record.expiresAt : null;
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

  if (options.protectedCopy && !connected) blockers.push("目标线未接入，不能核验正式审批");
  const next = tag.exists
    ? ["使用 release:status 核对标签对象、台账及远端运行，禁止移动标签"]
    : blockers.length || !connected
      ? ["停止写入，按定版 SOP 核对目标状态及缺失证据，复核后重新预检"]
      : ["到达人工停止点，复核受保护审批、远端来源、CI、标签占用和自动写入授权"];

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
    expiresAt,
    writePermission: false
  };
}

// Local evidence only. Never query GitHub or treat ledger Latest as a live pointer.
export function releaseStatus(version, root = ROOT, options = {}) {
  if (!PRODUCT_VERSION_RE.test(version)) return { exitCode: 2, writePermission: false, error: "需 X.Y.Z" };
  const ref = `refs/tags/v${version}`;
  const tag = tagQuery(root, `v${version}`);
  const common = { version, writePermission: false, remote: "not_checked",
    warnings: ["仅核对本地证据。远端标签、CI、受保护变量和当前 Latest 均未回读。"] };
  if (tag.ok && !tag.exists) {
    const result = planRelease(version, root, { ...options, protectedCopy: true });
    let digests = null;
    try {
      digests = computeTrustedDigests(root);
    } catch {
      result.blockers.push("接入摘要不可用");
    }
    const ledger = gitRun(root, ["show", `HEAD:docs/releases/v${version}.json`]);
    if (ledger.ok) {
      try {
        const record = JSON.parse(ledger.stdout);
        if (record.productVersion !== version || record.releaseTag !== "v" + version)
          result.blockers.push("台账产品版本或标签与目标不一致");
        if (record.commit !== "PENDING") result.blockers.push("台账已有提交，先核对远端及本地缺失的标签");
      } catch {
        result.blockers.push("台账不可解析");
      }
    } else result.blockers.push("缺少已提交的版本台账");
    const blocked = result.blockers.length > 0;
    return { ...result, ...common, digests, warnings: [...common.warnings, ...result.warnings],
      next: blocked ? ["停止写入，按定版 SOP 补证并重新预检"] : result.next,
      exitCode: blocked ? 1 : 0, phase: blocked ? "BLOCKED" : "MANUAL_REVIEW" };
  }

  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
  const head = gitRun(root, ["rev-parse", "HEAD"]).stdout;
  const clean = gitRun(root, ["--no-optional-locks", "status", "--porcelain"]);
  check("clean", clean.ok && !clean.stdout, "需要干净检出");
  const commit = gitRun(root, ["rev-parse", "--verify", ref + "^{commit}"]).stdout;
  check("annotated-tag", tag.ok && gitRun(root, ["cat-file", "-t", ref]).stdout === "tag" &&
    SHA_RE.test(commit), "需要可解引用的附注标签");
  const taggedVersion = SHA_RE.test(commit) && gitRun(root, ["show", commit + ":VERSION"]);
  check("tag-version", taggedVersion.ok && taggedVersion.stdout === version, "标签提交 VERSION 须与目标一致");
  const readLedger = sha => {
    if (!SHA_RE.test(sha)) return null;
    try {
      return JSON.parse(gitRun(root, ["show", `${sha}:docs/releases/v${version}.json`]).stdout);
    } catch {
      return null;
    }
  };
  let ledgerHead = head;
  let ledger = readLedger(head);
  // An immutable tag predates its receipt. Only consider a local descendant
  // for a missing/pending receipt at the exact tagged checkout.
  if (head === commit && (!ledger || ledger.commit === "PENDING")) {
    for (const branch of ["refs/remotes/origin/main", "refs/heads/main"]) {
      const sha = gitRun(root, ["rev-parse", "--verify", branch]).stdout;
      if (!SHA_RE.test(sha) || !gitRun(root, ["merge-base", "--is-ancestor", commit, sha]).ok) continue;
      const receipt = readLedger(sha);
      if (!receipt || receipt.commit === "PENDING") continue;
      ledgerHead = sha;
      ledger = receipt;
      common.warnings.push("标签检出使用本地后继台账 " + branch + "，需另核远端");
      break;
    }
  }
  const identity = ledger?.releaseTag === "v" + version && ledger.productVersion === version;
  check("ledger", identity && ledger.commit === commit, "版本、标签和提交须与台账一致，PENDING 需核对后继台账");
  const partial = ledger?.tagObject == null;
  if (partial) common.warnings.push("台账缺少 tagObject，无法确认历史标签对象");
  else check("tag-object", ledger.tagObject === tag.sha, "标签对象与台账须一致");
  const customer = ledger?.customerPublication;
  const preparation = ledger?.offlineDeliveryPreparation;
  if (customer && customer.productCommit !== commit) {
    check("customer", SHA_RE.test(customer.productCommit) && preparation?.source === customer.productCommit &&
      Boolean(customer.revision) && preparation.revision === customer.revision, "异源客户包须有相同批次的独立准备记录");
    common.warnings.push("客户来源与产品标签不同，核对独立批次证据");
  }
  const blockers = checks.filter(c => !c.ok).map(c => c.detail);
  const runs = Array.isArray(ledger?.runs) ? ledger.runs : [];
  const pages = Array.isArray(customer?.releases) ? customer.releases : [];
  const phase = blockers.length ? "BLOCKED" : partial ? "TAG_PARTIAL" : "TAG_RECORDED";
  const snapshot = !identity ? null : {
    phase, ledgerCommit: ledger.commit,
    formalRuns: runs.filter(r => r?.ref === ref && r.sha === commit &&
      (r.scope === "formal product workflow" || (!r.scope && r.trigger === "push")))
      .map(({ id, conclusion }) => ({ id, conclusion: conclusion ?? null })),
    customer: customer ? {
      productCommit: customer.productCommit, revision: customer.revision, status: customer.status, productionReady: customer.productionReady,
      latestAtRecording: customer.latest,
      pages: pages.filter(p => p?.url === "https://github.com/Forrest219/lucy-customer-delivery/releases/tag/" + p?.tag &&
        /^(lucy-k8s-integration-)?[0-9]{8}-r[0-9]+$/.test(p?.tag)).map(p => p.url)
    } : null
  };
  return { ...common, head, ledgerHead, tagObject: tag.sha, commit, checks, blockers, snapshot,
    exitCode: blockers.length ? 1 : 0, phase,
    next: [blockers.length ? "停止写入，按阻断项核实本地记录和远端证据，禁止移动标签" :
      "只读复核远端两条链及下载证据，保留失败和未执行项，禁止重复打标"] };
}

function parseArgs(argv) {
  const positional = [];
  const options = { repo: null, approvalFile: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--approval-file" || arg === "--repo") {
      const value = argv[i + 1];
      if (!value || value.startsWith("-")) throw new Error(`${arg} 缺少参数值`);
      i += 1;
      if (arg === "--approval-file") options.approvalFile = value;
      else options.repo = value;
    } else if (arg === "--json") {
      options.json = true;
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
  if (!["plan", "status"].includes(command) || !version || parsed.positional.length !== 2) {
    console.error("Usage: release-runner.mjs plan|status <version> [--json] [--approval-file <path>] [--repo <dir>]");
    return 2;
  }
  const run = command === "status" ? releaseStatus : planRelease;
  const result = run(version, parsed.repo ?? ROOT, {
    approvalFile: parsed.approvalFile ?? null
  });
  if (parsed.json) {
    console.log(JSON.stringify(result));
    return result.exitCode;
  }
  if (result.error) {
    console.error(`[release] ${result.error}`);
    return 2;
  }
  const ready = result.exitCode === 0;
  console.log(`\n[release] ${command} v${result.version} @ ${(result.head ?? "?").slice(0, 12)} — ${result.phase ?? (ready ? "READY" : "BLOCKED")}`);
  if (result.snapshot) console.log(JSON.stringify(result.snapshot, null, 2));
  if (result.digests) console.log(JSON.stringify(result.digests));
  if (result.connected) console.log(`[release] line=${result.line}（已接入线；READY 仅允许继续人工停止点，不授予写权限）`);
  console.log("\n检查:");
  for (const c of result.checks) console.log(`  ${c.ok ? "✅" : "❌"} ${c.name}: ${c.detail}`);
  for (const warning of result.warnings) console.log(`\n提示: ${warning}`);
  if (result.blockers.length) {
    console.log("\n阻断项:");
    for (const b of result.blockers) console.log(`  - ${b}`);
  }
  console.log("\n下一步：");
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
  process.exitCode = main();
}
