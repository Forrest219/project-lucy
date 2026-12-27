#!/usr/bin/env node
/**
 * Target-line state and B→H transition governance (Spec REQ-030-072 §2.1).
 *
 * A line is `main` or `release/X.Y`. Its scope documents carry three unique
 * machine fields in the header table:
 *   开发目标线 | 开发目标版本 | 目标状态
 * Status is one of 待开线 / 开发中 / 切版中 / 已结束. Documents without any of
 * the three fields are historical scope docs and do not participate.
 *
 * Classification always reads both trees from the Git object database (B and
 * H) and never lets the candidate tree widen the rules. The rules below match
 * the ordered table in Spec §2.1.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  FIELD_DEFINITIONS,
  PREVIEW_MARKER,
  PREVIEW_TEXT,
  PRODUCT_VERSION_RE,
  SCOPE_STATUS_CUTOVER,
  SCOPE_STATUS_DEVELOPING,
  SCOPE_STATUS_ENDED,
  SCOPE_STATUS_PENDING,
  assertProductVersion,
  collectProjectionErrors,
  compareProductVersions,
  createGitTree,
  escapeRegExp,
  isGreaterProductVersion,
  renderOpenChanges,
  renderReleaseIndexOpen,
  sha256
} from "./version-projection.mjs";

export const LINE_RE = /^(?:main|release\/(0|[1-9]\d*)\.(0|[1-9]\d*))$/;
export const SHA_RE = /^[0-9a-f]{40}$/;
export const STATUS_VALUES = new Set([
  SCOPE_STATUS_PENDING,
  SCOPE_STATUS_DEVELOPING,
  SCOPE_STATUS_CUTOVER,
  SCOPE_STATUS_ENDED
]);

const SCOPE_LABELS = {
  开发目标线: "line",
  开发目标版本: "version",
  目标状态: "status",
  撤销原因: "revokeReason",
  终止记录: "terminateRecord",
  切版撤销原因: "cutoverRevokeReason",
  发布回执: "receipt"
};
const MACHINE_LABELS = ["开发目标线", "开发目标版本", "目标状态"];

export function assertLine(line) {
  if (typeof line !== "string" || !LINE_RE.test(line)) {
    throw new Error(`目标线必须是 main 或 release/X.Y；got ${JSON.stringify(line)}`);
  }
  return line;
}

export function isMaintenanceLine(line) {
  return /^release\/(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(line);
}

export function maintenanceXY(line) {
  const match = /^release\/(\d+)\.(\d+)$/.exec(line);
  return match ? `${match[1]}.${match[2]}` : null;
}

export function gitRun(repo, args, { env = {}, input } = {}) {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    input,
    maxBuffer: 64 * 1024 * 1024
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: (result.stdout ?? "").trim(),
    rawStdout: result.stdout ?? "",
    stderr: (result.stderr ?? "").trim(),
    error: result.error ?? null
  };
}

function gitMust(repo, args) {
  const result = gitRun(repo, args);
  if (!result.ok) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error?.message || "unknown"}`);
  return result.stdout;
}

export function resolveProtectedTip(repo, line) {
  assertLine(line);
  const ref = `refs/remotes/origin/${line}`;
  const result = gitRun(repo, ["rev-parse", "--verify", `${ref}^{commit}`]);
  if (!result.ok || !SHA_RE.test(result.stdout)) {
    return { ok: false, ref, error: `无法确认受保护基线 ${ref}（禁止隐式拉取；请先显式更新远端引用）` };
  }
  return { ok: true, ref, sha: result.stdout };
}

export function refExists(repo, ref) {
  const result = gitRun(repo, ["show-ref", "--verify", "--quiet", ref]);
  if (result.status === 0) return { exists: true };
  if (result.status === 1) return { exists: false };
  return { exists: false, error: `无法查询 ref ${ref}: ${result.stderr || result.error?.message || "unknown"}` };
}

export function tagCommit(repo, tag) {
  const result = gitRun(repo, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
  if (result.ok && SHA_RE.test(result.stdout)) return { exists: true, sha: result.stdout };
  if (result.status === 1 && !result.stderr) return { exists: false };
  return { exists: false, error: `标签查询失败 refs/tags/${tag}: ${result.stderr || result.error?.message || "unknown"}` };
}

export function verifyCompleteRepository(repo) {
  const errors = [];
  const shallow = gitRun(repo, ["rev-parse", "--is-shallow-repository"]);
  if (!shallow.ok) errors.push("无法读取仓库对象状态");
  else if (shallow.stdout === "true") errors.push("仓库是浅克隆，缺少历史对象（需完整历史与标签）");
  const tags = gitRun(repo, ["for-each-ref", "--format=%(refname)", "refs/tags"]);
  if (!tags.ok) {
    errors.push(`标签集查询失败：${tags.stderr || tags.error?.message || "unknown"}`);
  } else {
    for (const ref of tags.stdout.split("\n").filter(Boolean)) {
      const peeled = gitRun(repo, ["rev-parse", "--verify", `${ref}^{commit}`]);
      if (!peeled.ok || !SHA_RE.test(peeled.stdout)) {
        errors.push(`标签对象缺失或不可解析：${ref}`);
      }
    }
  }
  return errors;
}

export function verifyProtectedTransition({ repo, line, baseSha, headSha, event = "pull_request" }) {
  const errors = [];
  try {
    assertLine(line);
  } catch (error) {
    return [error.message];
  }
  for (const [label, sha] of [["base", baseSha], ["head", headSha]]) {
    if (typeof sha !== "string" || !SHA_RE.test(sha)) errors.push(`${label} SHA 必须是完整 40 位小写十六进制：${JSON.stringify(sha)}`);
  }
  if (errors.length) return errors;
  errors.push(...verifyCompleteRepository(repo));
  for (const [label, sha] of [["base", baseSha], ["head", headSha]]) {
    if (!gitRun(repo, ["cat-file", "-e", `${sha}^{commit}`]).ok) errors.push(`${label} 对象缺失：${sha}`);
  }
  if (errors.length) return errors;
  const ancestor = gitRun(repo, ["merge-base", "--is-ancestor", baseSha, headSha]);
  if (!ancestor.ok) errors.push(`历史被改写或基线不是 head 祖先：${baseSha} 不是 ${headSha} 的祖先`);
  const tip = resolveProtectedTip(repo, line);
  if (!tip.ok) {
    errors.push(tip.error);
  } else if (event === "push") {
    if (tip.sha !== headSha) errors.push(`受保护基线 ${tip.ref}=${tip.sha} 与推送后提交 ${headSha} 不一致`);
  } else if (tip.sha !== baseSha) {
    errors.push(`基线已前移：受保护基线 ${tip.ref}=${tip.sha}，本次 base=${baseSha}；需重新触发检查`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Scope document machine fields
// ---------------------------------------------------------------------------

function stripCellValue(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseScopeDoc(text, { file = "scope.md" } = {}) {
  const errors = [];
  const occurrences = new Map();
  const lines = text.split("\n");
  const firstTable = lines.findIndex(line => line.trimStart().startsWith("|"));
  const tableEnd = lines.findIndex((line, index) => index > firstTable && !line.trimStart().startsWith("|"));
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trimStart().startsWith("|")) continue;
    const parts = line.split("|");
    if (parts.length < 4) continue;
    const key = parts[1].trim();
    if (!Object.hasOwn(SCOPE_LABELS, key)) continue;
    if (MACHINE_LABELS.includes(key) && ((tableEnd >= 0 && i >= tableEnd) || parts.length !== 4 || parts[3].trim())) {
      errors.push(`${file}: ${key} 必须位于头表的唯一两列记录`);
    }
    if (!occurrences.has(key)) occurrences.set(key, []);
    occurrences.get(key).push({ lineIndex: i, key, value: stripCellValue(parts[2]) });
  }
  for (const [key, list] of occurrences) {
    if (list.length > 1) errors.push(`${file}: 字段 ${key} 重复登记 ${list.length} 次`);
  }
  const machinePresent = MACHINE_LABELS.filter((label) => occurrences.has(label));
  if (machinePresent.length === 0) {
    // Historical scope document without machine fields does not participate.
    return { present: false, file, fields: null, errors };
  }
  if (machinePresent.length !== MACHINE_LABELS.length) {
    const missing = MACHINE_LABELS.filter((label) => !occurrences.has(label));
    errors.push(`${file}: 目标字段格式残缺，缺少 ${missing.join("、")}`);
    return { present: true, file, fields: null, errors };
  }
  const value = (label) => occurrences.get(label)?.[0]?.value ?? null;
  const fields = {
    line: value("开发目标线"),
    version: value("开发目标版本"),
    status: value("目标状态"),
    revokeReason: value("撤销原因"),
    terminateRecord: value("终止记录"),
    cutoverRevokeReason: value("切版撤销原因"),
    receipt: value("发布回执")
  };
  try {
    assertLine(fields.line);
  } catch (error) {
    errors.push(`${file}: ${error.message}`);
  }
  try {
    assertProductVersion(fields.version, `${file} 开发目标版本`);
  } catch (error) {
    errors.push(error.message);
  }
  if (!STATUS_VALUES.has(fields.status)) {
    errors.push(`${file}: 目标状态 ${JSON.stringify(fields.status)} 不是 待开线、开发中、切版中、已结束 之一`);
  }
  const fileMatch = /(?:^|\/)v(.+)-scope\.md$/.exec(file);
  if (!fileMatch) {
    errors.push(`${file}: 目标范围单文件名必须为 docs/releases/vX.Y.Z-scope.md`);
  } else if (fields.version !== null && fileMatch[1] !== fields.version) {
    errors.push(`${file}: 文件名版本 ${fileMatch[1]} 与开发目标版本 ${fields.version} 不一致`);
  }
  return { present: true, file, fields, errors };
}

export function parseAllScopeRecords(tree) {
  const errors = [];
  const records = [];
  const files = tree.listFiles("docs/releases").filter((file) => /(?:^|\/)v[^/]+-scope\.md$/.test(file));
  for (const file of files) {
    let parsed;
    try {
      parsed = parseScopeDoc(tree.read(file), { file });
    } catch (error) {
      errors.push(`${file}: ${error.message}`);
      continue;
    }
    errors.push(...parsed.errors);
    if (parsed.present && parsed.fields) {
      records.push({ ...parsed.fields, file, text: tree.read(file) });
    }
  }
  const byLine = new Map();
  for (const record of records) {
    if (!byLine.has(record.line)) byLine.set(record.line, []);
    byLine.get(record.line).push(record);
  }
  for (const [line, list] of byLine) {
    const pending = list.filter((record) => record.status === SCOPE_STATUS_PENDING);
    const active = list.filter((record) => [SCOPE_STATUS_DEVELOPING, SCOPE_STATUS_CUTOVER].includes(record.status));
    if (pending.length > 1) errors.push(`${line}: 存在多条待开线记录：${pending.map((r) => r.version).join(", ")}`);
    if (active.length > 1) {
      errors.push(`${line}: 存在多条活动记录（开发中/切版中）：${active.map((r) => `${r.version}(${r.status})`).join(", ")}`);
    }
  }
  const seenVersions = new Map();
  const versionOwners = new Map();
  for (const record of records) {
    const key = `${record.line}|${record.version}`;
    if (seenVersions.has(key)) {
      errors.push(`${record.line}: 版本 ${record.version} 重复登记：${seenVersions.get(key)} 与 ${record.file}`);
    } else {
      seenVersions.set(key, record.file);
    }
    const owner = versionOwners.get(record.version);
    if (owner && owner.line !== record.line) {
      errors.push(`版本 ${record.version} 跨线重复登记：${owner.line} 与 ${record.line}`);
    } else if (!owner) {
      versionOwners.set(record.version, record);
    }
  }
  return { records, errors };
}

export function analyzeLineState(tree, line) {
  assertLine(line);
  const { records, errors } = parseAllScopeRecords(tree);
  const lineRecords = records.filter((record) => record.line === line);
  return {
    connected: lineRecords.length > 0,
    records: lineRecords,
    allRecords: records,
    pending: lineRecords.find((record) => record.status === SCOPE_STATUS_PENDING) ?? null,
    active: lineRecords.find((record) => [SCOPE_STATUS_DEVELOPING, SCOPE_STATUS_CUTOVER].includes(record.status)) ?? null,
    ended: lineRecords.filter((record) => record.status === SCOPE_STATUS_ENDED),
    errors
  };
}

export function readVersionAt(tree) {
  if (!tree.exists("VERSION")) return null;
  const version = tree.read("VERSION").trim();
  return PRODUCT_VERSION_RE.test(version) ? version : null;
}

export function scopeFilePath(version) {
  return `docs/releases/v${version}-scope.md`;
}

export function ledgerFilePath(version) {
  return `docs/releases/v${version}.json`;
}

export function notesFilePath(version) {
  return `docs/releases/v${version}-release-notes.md`;
}

export function stripScopeFieldRows(text, labels) {
  const set = new Set(labels);
  return text
    .split("\n")
    .filter((line) => {
      if (!line.trimStart().startsWith("|")) return true;
      const parts = line.split("|");
      if (parts.length < 4) return true;
      return !set.has(parts[1].trim());
    })
    .join("\n");
}

export function setScopeField(text, label, value, { addIfMissing = false } = {}) {
  const lines = text.split("\n");
  const matches = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].trimStart().startsWith("|")) continue;
    const parts = lines[i].split("|");
    if (parts.length < 4) continue;
    if (parts[1].trim() === label) matches.push({ i, parts });
  }
  if (matches.length > 1) throw new Error(`scope field ${label} duplicated`);
  if (matches.length === 1) {
    const { i, parts } = matches[0];
    const current = parts[2];
    const trimmed = current.trim();
    parts[2] = current.replace(trimmed, value);
    lines[i] = parts.join("|");
    return lines.join("\n");
  }
  if (!addIfMissing) throw new Error(`scope field ${label} is missing`);
  const anchor = lines.findIndex((line) => {
    if (!line.trimStart().startsWith("|")) return false;
    const parts = line.split("|");
    return parts.length >= 4 && parts[1].trim() === "目标状态";
  });
  if (anchor === -1) throw new Error("cannot add scope field without 目标状态 row");
  lines.splice(anchor + 1, 0, `| ${label} | ${value} |`);
  return lines.join("\n");
}

export function setScopeStatus(text, newStatus) {
  return setScopeField(text, "目标状态", newStatus);
}

// ---------------------------------------------------------------------------
// CHANGELOG helpers
// ---------------------------------------------------------------------------

export function changelogSectionRange(text, version) {
  const re = new RegExp(`^## ${escapeRegExp(version)}[ \\t]*$`, "m");
  const match = re.exec(text);
  if (!match) return null;
  const afterStart = match.index + match[0].length;
  const after = text.slice(afterStart);
  const endMatch = /^---\s*$/m.exec(after);
  const end = endMatch ? afterStart + endMatch.index : text.length;
  return {
    start: match.index,
    end,
    heading: match[0],
    section: `## ${version}${text.slice(afterStart, end)}`.trim(),
    sectionRaw: `## ${version}${text.slice(afterStart, end)}`
  };
}

export function normalizeReleaseText(text) {
  return text
    .replace(/^---\s*$/gm, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function replaceChangelogSection(text, range, replacement) {
  return text.slice(0, range.start) + replacement + text.slice(range.end);
}

function sectionHasPreview(sectionText) {
  return sectionText.includes(PREVIEW_MARKER) && sectionText.includes(PREVIEW_TEXT);
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

// ---------------------------------------------------------------------------
// Diff helpers
// ---------------------------------------------------------------------------

export function parseNameStatusZ(raw) {
  const fields = raw.split("\0");
  if (fields[fields.length - 1] === "") fields.pop();
  if (fields.length > 0 && fields.every((field) => /^[AMDRTC]\t/.test(field))) {
    return fields.map((field) => {
      const index = field.indexOf("\t");
      return { status: field.slice(0, index), path: field.slice(index + 1) };
    });
  }
  if (fields.length % 2 !== 0) throw new Error("Malformed git diff --name-status output");
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i];
    const path = fields[i + 1];
    if (!/^[AMDRTC]$/.test(status)) throw new Error(`Unsupported diff status ${JSON.stringify(status)}`);
    changes.push({ status, path });
  }
  return changes;
}

export function changedPaths(repo, baseSha, headSha) {
  const result = gitRun(repo, ["diff", "--name-status", "--no-renames", "-z", baseSha, headSha]);
  if (!result.ok) throw new Error(`git diff failed: ${result.stderr || result.error?.message || "unknown"}`);
  return parseNameStatusZ(result.rawStdout);
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function scopeRecordsEqual(left, right) {
  if (left.length !== right.length) return false;
  const keys = ["line", "version", "status", "revokeReason", "terminateRecord", "cutoverRevokeReason", "receipt"];
  for (let i = 0; i < left.length; i += 1) {
    if (left[i].file !== right[i].file) return false;
    for (const key of keys) {
      if ((left[i][key] ?? null) !== (right[i][key] ?? null)) return false;
    }
  }
  return true;
}

function isOrdinaryDoc(filePath) {
  if (!filePath.startsWith("docs/") || !filePath.endsWith(".md")) return false;
  if (filePath.startsWith("docs/releases/")) return false;
  if (filePath === "docs/SYSTEM_HANDBOOK.md") return false;
  if (filePath === "docs/governance/version-matrix.md") return false;
  return true;
}

function parseJsonSafe(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function validateLedgerUpdate(baseText, headText, targetVersion, { requireCommit = false } = {}) {
  const errors = [];
  const head = parseJsonSafe(headText);
  if (!head.ok || !head.value || typeof head.value !== "object") {
    return [`台账不是合法 JSON：${head.error ?? "not an object"}`];
  }
  const base = baseText === null ? null : parseJsonSafe(baseText);
  if (baseText !== null && (!base.ok || !base.value || typeof base.value !== "object")) {
    errors.push("基线台账不是合法 JSON");
  }
  const H = head.value;
  const B = base?.ok ? base.value : null;
  if (H.productVersion !== targetVersion) errors.push(`台账 productVersion=${JSON.stringify(H.productVersion)} 与目标 ${targetVersion} 不一致`);
  if (H.releaseTag !== `v${targetVersion}`) errors.push(`台账 releaseTag=${JSON.stringify(H.releaseTag)} 与 v${targetVersion} 不一致`);
  if (!["PENDING", "40hex"].includes(H.commit === "PENDING" ? "PENDING" : (SHA_RE.test(H.commit ?? "") ? "40hex" : "bad"))) {
    errors.push(`台账 commit 必须是 PENDING 或完整 40 位 SHA，got ${JSON.stringify(H.commit)}`);
  }
  if (B) {
    if (B.productVersion !== undefined && B.productVersion !== H.productVersion) errors.push("拒绝更改既有身份：productVersion");
    if (B.releaseTag !== undefined && B.releaseTag !== H.releaseTag) errors.push("拒绝更改既有身份：releaseTag");
    if (typeof B.commit === "string" && B.commit !== "PENDING" && H.commit !== B.commit) {
      errors.push("拒绝更改既有身份：commit");
    }
    if (B.releasedAt !== null && B.releasedAt !== undefined && H.releasedAt !== B.releasedAt) {
      errors.push("拒绝更改既有身份：releasedAt");
    }
    if (B.deliveryPackage && typeof B.deliveryPackage === "object") {
      if (!H.deliveryPackage || typeof H.deliveryPackage !== "object") {
        errors.push("拒绝删除既有交付记录");
      } else {
        for (const field of ["name", "sha256", "builtFromCommit"]) {
          if (B.deliveryPackage[field] !== undefined && H.deliveryPackage[field] !== B.deliveryPackage[field]) {
            errors.push(`拒绝更改既有交付身份：deliveryPackage.${field}`);
          }
        }
      }
    }
    const baseRuns = Array.isArray(B.runs) ? B.runs : [];
    const headRuns = Array.isArray(H.runs) ? H.runs : [];
    const headRunIds = new Set(headRuns.map((run) => String(run?.id ?? "")));
    for (const run of baseRuns) {
      if (run?.id !== undefined && !headRunIds.has(String(run.id))) errors.push(`拒绝删除失败证据：缺少既有 run ${run.id}`);
    }
    const baseGates = Array.isArray(B.gates) ? B.gates : [];
    const headGates = Array.isArray(H.gates) ? H.gates : [];
    if (headGates.length < baseGates.length) errors.push("拒绝删除门禁证据");
    for (const gate of baseGates) {
      const name = gate?.name;
      const matches = headGates.filter((candidate) => candidate?.name === name);
      if (matches.length === 0) {
        errors.push(`拒绝删除失败证据：缺少既有门禁 ${name ?? "(unnamed)"}`);
        continue;
      }
      if (gate.status === "failed" || gate.status === "notExecuted") {
        if (!matches.some((candidate) => candidate.status === gate.status)) {
          errors.push(`拒绝更改既有失败证据：门禁 ${name} 原为 ${gate.status}`);
        }
      }
    }
  }
  if (!Array.isArray(H.runs)) errors.push("台账 runs 必须是数组");
  if (requireCommit && (typeof H.commit !== "string" || !SHA_RE.test(H.commit))) {
    errors.push("台账缺少实际提交（commit 仍需 PENDING）");
  }
  if (requireCommit && (!Array.isArray(H.runs) || H.runs.length === 0)) {
    errors.push("台账缺少发布回执 runs");
  }
  if (H.releasedAt !== null && H.releasedAt !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(H.releasedAt)) {
    errors.push("台账 releasedAt 必须为 YYYY-MM-DD 或 null");
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export function classifyTransition({ repo, baseSha, headSha, line }) {
  assertLine(line);
  if (!SHA_RE.test(baseSha ?? "") || !SHA_RE.test(headSha ?? "")) {
    return { ok: false, category: "invalid", errors: ["base/head 必须是完整 40 位 SHA"] };
  }
  try {
    gitMust(repo, ["cat-file", "-e", `${baseSha}^{commit}`]);
    gitMust(repo, ["cat-file", "-e", `${headSha}^{commit}`]);
  } catch (error) {
    return { ok: false, category: "invalid", errors: [error.message] };
  }
  const B = createGitTree(repo, baseSha);
  const H = createGitTree(repo, headSha);
  const bState = analyzeLineState(B, line);
  const hState = analyzeLineState(H, line);
  const stateErrors = [...new Set([...bState.errors, ...hState.errors])];
  if (stateErrors.length) return { ok: false, category: "invalid", errors: stateErrors };

  if (bState.connected && !hState.connected) {
    return {
      ok: false,
      category: "invalid",
      errors: [`${line}: 接入标志被删除；禁止删标退回旧模式，保持受保护基线的登记记录`]
    };
  }
  if (!bState.connected && !hState.connected) {
    if (hState.allRecords.length !== bState.allRecords.length) {
      return { ok: false, category: "rejected", errors: [`跨线登记拒绝：线 ${line} 未接入，但改动引入了其它目标线登记`] };
    }
    return {
      ok: true,
      category: "unconnected",
      connected: false,
      warnings: [`未接入线 ${line}：沿用原端口径检查，不能证明新目标`]
    };
  }

  let diff;
  try {
    diff = changedPaths(repo, baseSha, headSha);
  } catch (error) {
    return { ok: false, category: "invalid", errors: [error.message] };
  }
  const changedSet = new Set(diff.map((entry) => entry.path));
  const versionB = readVersionAt(B);
  const versionH = readVersionAt(H);
  if (versionB === null || versionH === null) {
    return { ok: false, category: "invalid", errors: ["VERSION 缺失或不是严格 X.Y.Z"] };
  }

  // Cross-line machine-field edits are rejected for any transition.
  const otherLineChanges = [];
  for (const file of changedSet) {
    if (!/^docs\/releases\/v[^/]+-scope\.md$/.test(file)) continue;
    const bParsed = B.exists(file) ? parseScopeDoc(B.read(file), { file }) : { fields: null };
    const hParsed = H.exists(file) ? parseScopeDoc(H.read(file), { file }) : { fields: null };
    const bLines = bParsed.fields ? bParsed.fields.line : null;
    const hLines = hParsed.fields ? hParsed.fields.line : null;
    if ((bLines && bLines !== line) || (hLines && hLines !== line)) {
      // A scope doc of another line may only change as pure documentation; machine fields are not allowed here.
      const sameMachine = JSON.stringify(bParsed.fields) === JSON.stringify(hParsed.fields);
      if (!sameMachine) otherLineChanges.push(file);
    }
  }
  if (otherLineChanges.length) {
    return { ok: false, category: "rejected", errors: [`跨线改动拒绝：${otherLineChanges.join(", ")}`] };
  }

  const activeUnchanged = sameJson(
    bState.active ? [bState.active.version, bState.active.status, bState.active.file] : null,
    hState.active ? [hState.active.version, hState.active.status, hState.active.file] : null
  );

  const failedReasons = [];
  const fail = (reason) => {
    if (reason) failedReasons.push(reason);
    return null;
  };

  // ---- plan -------------------------------------------------------------
  const tryPlan = () => {
    const pendingBefore = bState.pending;
    const pendingAfter = hState.pending;
    const isRevoke = Boolean(
      pendingBefore
      && !pendingAfter
      && hState.ended.some((record) => record.version === pendingBefore.version)
    );
    const isAdd = !pendingBefore && Boolean(pendingAfter);
    const isEdit = Boolean(pendingBefore && pendingAfter);
    if (!isAdd && !isEdit && !isRevoke) return fail("不属于计划变更：缺少唯一待开线记录");

    // No active transition may accompany a plan change.
    if (!activeUnchanged) return fail("计划变更不得同时改变活动版本");
    if (isRevoke && bState.active) return fail("仅有一条待开线且无活动版本时才允许撤销");

    let targetVersion;
    if (isRevoke) targetVersion = pendingBefore.version;
    else targetVersion = (pendingAfter ?? pendingBefore).version;

    // Ended records other than a revocation must remain byte-for-byte equivalent.
    const endedKey = (r) => `${r.file}|${r.version}|${r.status}|${r.revokeReason ?? ""}|${r.terminateRecord ?? ""}`;
    const expectedEnded = isRevoke
      ? [...bState.ended, hState.ended.find((record) => record.version === pendingBefore.version)]
      : bState.ended;
    if (!sameJson(expectedEnded.map(endedKey).sort(), hState.ended.map(endedKey).sort())) {
      return fail("计划变更不得改动其它已结束记录");
    }

    if (isRevoke) {
      const endedRecord = hState.ended.find((record) => record.version === pendingBefore.version);
      if (!endedRecord.revokeReason) return fail("撤销待开线必须标记撤销原因");
    }
    if (pendingAfter && pendingAfter.line !== line) return fail("跨线登记拒绝");
    if (pendingAfter && pendingAfter.status !== SCOPE_STATUS_PENDING) return fail("计划登记只能写入待开线状态");

    try {
      assertProductVersion(targetVersion);
      if (!isGreaterProductVersion(targetVersion, versionB)) {
        return fail(`目标版本 ${targetVersion} 必须大于基线版本 ${versionB}`);
      }
      if (isMaintenanceLine(line) && !targetVersion.startsWith(`${maintenanceXY(line)}.`)) {
        return fail(`维护线 ${line} 只升同 X.Y 补丁，目标 ${targetVersion} 不属于该线`);
      }
    } catch (error) {
      return fail(error.message);
    }
    if (versionH !== versionB) return fail("计划 PR 不得同批修改产品号");

    const allowedPaths = new Set([scopeFilePath(targetVersion), "docs/releases/README.md"]);
    const extra = diff.filter((entry) => !allowedPaths.has(entry.path));
    if (extra.length) return fail(`计划 PR 夹带其它改动：${extra.map((e) => e.path).join(", ")}`);

    const scopeFile = scopeFilePath(targetVersion);
    if (!changedSet.has(scopeFile)) return fail("计划 PR 未改动对应范围单");
    const bText = B.exists(scopeFile) ? B.read(scopeFile) : null;
    const hText = H.exists(scopeFile) ? H.read(scopeFile) : null;
    if (hText === null) return fail("计划 PR 删除了范围单");
    const allowedLabels = isRevoke
      ? [...MACHINE_LABELS, "撤销原因"]
      : MACHINE_LABELS;
    if (bText !== null && stripScopeFieldRows(bText, allowedLabels) !== stripScopeFieldRows(hText, allowedLabels)) {
      return fail("计划 PR 只能增改待开线三字段及其索引行，不得修改范围单其它内容");
    }
    if (changedSet.has("docs/releases/README.md")) {
      const readme = B.exists("docs/releases/README.md") ? B.read("docs/releases/README.md") : H.read("docs/releases/README.md");
      const expected = renderReleaseIndexOpen(readme, targetVersion);
      if (H.read("docs/releases/README.md") !== expected && H.read("docs/releases/README.md") !== readme) {
        return fail("计划 PR 的发布索引改动必须仅是新增对应范围单索引行");
      }
    }
    if (isRevoke) return { matched: true, category: "plan-revoke" };
    return { matched: true, category: "plan" };
  };

  // ---- open -------------------------------------------------------------
  const tryOpen = () => {
    if (!bState.pending) return fail("开线需要基线已有唯一匹配待开线记录（禁止同 PR 自证）");
    if (bState.active) return fail("基线已有活动版本，未结束前不得开线下一版");
    if (bState.pending.line !== line) return fail("待开线记录不属于目标线");
    const targetVersion = bState.pending.version;

    const hActive = hState.active;
    if (!hActive) return fail("开线结果缺少开发中活动记录");
    if (hActive.status !== SCOPE_STATUS_DEVELOPING || hActive.version !== targetVersion) {
      return fail("开线结果必须是待开线目标转为开发中");
    }
    if (hState.pending) return fail("开线结果不得保留待开线记录");
    if (versionH !== targetVersion) return fail(`开线结果 VERSION=${versionH} 必须等于目标 ${targetVersion}`);
    if (!isGreaterProductVersion(targetVersion, versionB)) {
      return fail(`目标版本 ${targetVersion} 必须大于上一版本 ${versionB}`);
    }
    if (isMaintenanceLine(line)) {
      if (!targetVersion.startsWith(`${maintenanceXY(line)}.`)) {
        return fail(`维护线 ${line} 只升同 X.Y 补丁`);
      }
      if (!versionB.startsWith(`${maintenanceXY(line)}.`)) {
        return fail(`维护线 ${line} 基线版本 ${versionB} 不在同一 X.Y`);
      }
    }
    if (bState.ended.some((record) => compareProductVersions(record.version, targetVersion) >= 0)) {
      return fail("上一版尚未完成或存在更高已结束记录，拒绝开线");
    }
    if (B.exists(ledgerFilePath(targetVersion))) {
      return fail(`目标版本已占用发行记录：${ledgerFilePath(targetVersion)}`);
    }
    for (const tag of [`v${targetVersion}`, targetVersion]) {
      const tagInfo = refExists(repo, `refs/tags/${tag}`);
      if (tagInfo.error) return fail(tagInfo.error);
      if (tagInfo.exists) return fail(`目标版本已占用正式 tag：${tag}`);
    }

    const rendered = renderOpenChanges(B, targetVersion, { line });
    if (rendered.errors.length) return fail(`开线渲染失败：${rendered.errors.join("; ")}`);
    const expected = new Map(rendered.changes);
    const scopeFile = scopeFilePath(targetVersion);
    const baseScope = B.read(scopeFile);
    let nextScope;
    try {
      nextScope = setScopeStatus(baseScope, SCOPE_STATUS_DEVELOPING);
    } catch (error) {
      return fail(error.message);
    }
    if (nextScope === baseScope) return fail("范围单目标状态未从待开线转为开发中");
    expected.set(scopeFile, nextScope);

    const expectedPaths = [...expected.keys()].sort();
    const actualPaths = diff.map((entry) => entry.path).sort();
    if (JSON.stringify(expectedPaths) !== JSON.stringify(actualPaths)) {
      const missing = expectedPaths.filter((p) => !changedSet.has(p));
      const extra = actualPaths.filter((p) => !expected.has(p));
      return fail(`开线结果与 §2.2 渲染不一致（缺少：${missing.join(", ") || "无"}；额外：${extra.join(", ") || "无"}）`);
    }
    for (const [filePath, content] of expected) {
      if (!H.exists(filePath) || H.read(filePath) !== content) {
        return fail(`开线结果与渲染结果逐字不同：${filePath}`);
      }
    }
    return { matched: true, category: "open", targetVersion };
  };

  // ---- cutover prepare / reverse ---------------------------------------
  const tryCutover = () => {
    if (!bState.active) return null;
    const targetVersion = bState.active.version;
    if (bState.active.status !== SCOPE_STATUS_DEVELOPING) return null;
    if (!hState.active || hState.active.status !== SCOPE_STATUS_CUTOVER || hState.active.version !== targetVersion) {
      return null;
    }
    if (versionB !== targetVersion || versionH !== targetVersion) {
      return fail("切版准备必须保持目标版本与产品号不变");
    }
    if (bState.active.file !== hState.active.file) {
      return fail("切版准备范围单身份不得变化");
    }
    const tagInfo = refExists(repo, `refs/tags/v${targetVersion}`);
    if (tagInfo.error) return fail(tagInfo.error);
    if (tagInfo.exists) return fail("已存在正式标签，不得倒退或再次切版准备");

    const scopeFile = scopeFilePath(targetVersion);
    const ledgerFile = ledgerFilePath(targetVersion);
    const notesFile = notesFilePath(targetVersion);
    const allowed = new Set([scopeFile, "CHANGELOG.md", notesFile]);
    const extra = diff.filter((entry) => !allowed.has(entry.path));
    if (extra.length) return fail(`切版中冻结产品变化，额外改动：${extra.map((e) => e.path).join(", ")}`);
    if (!changedSet.has(scopeFile)) return fail("切版准备必须更新范围单状态");
    if (stripScopeFieldRows(B.read(scopeFile), ["目标状态"]) !== stripScopeFieldRows(H.read(scopeFile), ["目标状态"])) {
      return fail("切版准备只能改变目标状态字段");
    }
    if (!B.exists(ledgerFile) || !H.exists(ledgerFile)) return fail("缺少同号占位台账");
    if (B.read(ledgerFile) !== H.read(ledgerFile)) return fail("切版准备必须保留 PENDING 占位台账");
    const ledger = parseJsonSafe(H.read(ledgerFile));
    if (!ledger.ok || ledger.value.commit !== "PENDING") return fail("切版准备必须保留 commit=PENDING");

    const bLog = B.read("CHANGELOG.md");
    const hLog = H.read("CHANGELOG.md");
    const bRange = changelogSectionRange(bLog, targetVersion);
    const hRange = changelogSectionRange(hLog, targetVersion);
    if (!bRange || !hRange) return fail("切版准备缺少同号 CHANGELOG 变更段");
    if (!sectionHasPreview(bRange.sectionRaw)) return fail("开发中状态缺少预览占位");
    if (hRange.sectionRaw.includes(PREVIEW_MARKER) || hRange.sectionRaw.includes(PREVIEW_TEXT)) {
      return fail("切版准备必须移除预览占位");
    }
    if (countOccurrences(hLog, PREVIEW_MARKER) !== 0) return fail("切版准备后 CHANGELOG 不得残留其它预览标记");
    if (replaceChangelogSection(bLog, bRange, hRange.sectionRaw) !== hLog) {
      return fail("切版准备不得改动其它变更段或页头");
    }
    if (!H.exists(notesFile)) return fail("切版准备必须审定同号发布说明文件");
    if (normalizeReleaseText(H.read(notesFile)) !== normalizeReleaseText(hRange.section)) {
      return fail("切版释放说明必须与 CHANGELOG 同号段一致");
    }
    return { matched: true, category: "cutover-prep", targetVersion };
  };

  const tryCutoverReverse = () => {
    if (!bState.active || bState.active.status !== SCOPE_STATUS_CUTOVER) return null;
    const targetVersion = bState.active.version;
    if (!hState.active || hState.active.status !== SCOPE_STATUS_DEVELOPING || hState.active.version !== targetVersion) {
      return null;
    }
    if (versionB !== targetVersion || versionH !== targetVersion) return fail("切版撤销必须保持目标版本不变");
    const tagInfo = refExists(repo, `refs/tags/v${targetVersion}`);
    if (tagInfo.error) return fail(tagInfo.error);
    if (tagInfo.exists) return fail("已有标签不得倒退撤销切版");
    const scopeFile = scopeFilePath(targetVersion);
    const ledgerFile = ledgerFilePath(targetVersion);
    const notesFile = notesFilePath(targetVersion);
    const allowed = new Set([scopeFile, "CHANGELOG.md", notesFile]);
    const extra = diff.filter((entry) => !allowed.has(entry.path));
    if (extra.length) return fail(`切版撤销夹带产品变化：${extra.map((e) => e.path).join(", ")}`);
    const hScopeDoc = parseScopeDoc(H.read(scopeFile), { file: scopeFile });
    if (!hScopeDoc.fields?.cutoverRevokeReason) return fail("切版撤销必须记录复审撤销原因");
    if (stripScopeFieldRows(B.read(scopeFile), ["目标状态", "切版撤销原因"]) !== stripScopeFieldRows(H.read(scopeFile), ["目标状态", "切版撤销原因"])) {
      return fail("切版撤销只能改变状态与撤销原因字段");
    }
    if (!B.exists(ledgerFile) || !H.exists(ledgerFile) || B.read(ledgerFile) !== H.read(ledgerFile)) {
      return fail("切版撤销必须保留 PENDING 占位台账不变");
    }
    if (H.exists(notesFile)) return fail("切版撤销不得保留正式发布说明文件");
    const bLog = B.read("CHANGELOG.md");
    const hLog = H.read("CHANGELOG.md");
    const bRange = changelogSectionRange(bLog, targetVersion);
    const hRange = changelogSectionRange(hLog, targetVersion);
    if (!bRange || !hRange) return fail("切版撤销缺少同号 CHANGELOG 变更段");
    if (!sectionHasPreview(hRange.sectionRaw) || countOccurrences(hLog, PREVIEW_MARKER) !== 1) {
      return fail("切版撤销必须恢复唯一预览标识");
    }
    if (replaceChangelogSection(bLog, bRange, hRange.sectionRaw) !== hLog) {
      return fail("切版撤销不得改动其它变更段或页头");
    }
    return { matched: true, category: "cutover-revoke", targetVersion };
  };

  // ---- release evidence / end / abandon --------------------------------
  const tryReleaseEvidence = () => {
    if (!bState.active) return null;
    const targetVersion = bState.active.version;
    const endedRecord = hState.ended.find((record) => record.version === targetVersion);
    const hStatus = hState.active?.status ?? (endedRecord ? SCOPE_STATUS_ENDED : null);
    if (hStatus === null) return null;
    if (![SCOPE_STATUS_CUTOVER, SCOPE_STATUS_ENDED].includes(hStatus)) return null;
    if (hStatus === SCOPE_STATUS_CUTOVER && bState.active.status !== SCOPE_STATUS_CUTOVER) {
      return null;
    }
    const isAbandon = hStatus === SCOPE_STATUS_ENDED && Boolean(endedRecord?.terminateRecord);
    if (hStatus === SCOPE_STATUS_ENDED && bState.active.status === SCOPE_STATUS_DEVELOPING && !isAbandon) {
      return fail("放弃活动版本须有独立终止记录（终止记录字段非空）");
    }
    const scopeFile = scopeFilePath(targetVersion);
    const ledgerFile = ledgerFilePath(targetVersion);
    const notesFile = notesFilePath(targetVersion);
    const allowed = new Set([scopeFile, "CHANGELOG.md", notesFile, ledgerFile]);
    const extra = diff.filter((entry) => !allowed.has(entry.path));
    if (extra.length) return fail(`发布取证/结束不得夹带产品变化：${extra.map((e) => e.path).join(", ")}`);
    if (versionB !== versionH || versionH !== targetVersion) return fail("发布取证期间不得更改产品号");
    if (!changedSet.has(scopeFile) && !changedSet.has(ledgerFile) && !changedSet.has("CHANGELOG.md") && !changedSet.has(notesFile)) {
      return null;
    }

    const hScopeDoc = parseScopeDoc(H.read(scopeFile), { file: scopeFile });
    if (!hScopeDoc.fields || hScopeDoc.fields.version !== targetVersion || hScopeDoc.fields.line !== line) {
      return fail("发布取证不得更改范围单身份字段");
    }
    if (hStatus === SCOPE_STATUS_ENDED) {
      const allowedLabels = ["目标状态", "终止记录", "发布回执"];
      if (stripScopeFieldRows(B.read(scopeFile), allowedLabels) !== stripScopeFieldRows(H.read(scopeFile), allowedLabels)) {
        return fail("结束转换只能改目标状态与终止/回执字段");
      }
    } else if (hScopeDoc.fields.status !== SCOPE_STATUS_CUTOVER) {
      return fail("发布取证阶段状态必须保持切版中");
    }

    const bLedgerText = B.exists(ledgerFile) ? B.read(ledgerFile) : null;
    const hLedgerText = H.exists(ledgerFile) ? H.read(ledgerFile) : null;
    if (bLedgerText !== null && hLedgerText === null) return fail("拒绝删除台账");
    if (hLedgerText !== null) {
      const ledgerErrors = validateLedgerUpdate(bLedgerText, hLedgerText, targetVersion, {
        requireCommit: hStatus === SCOPE_STATUS_ENDED && !isAbandon
      });
      if (ledgerErrors.length) return fail(ledgerErrors.join("; "));
    } else if (hStatus === SCOPE_STATUS_ENDED) {
      return fail("结束版本必须保留对应版本台账");
    }

    const bLog = B.read("CHANGELOG.md");
    const hLog = H.read("CHANGELOG.md");
    const bRange = changelogSectionRange(bLog, targetVersion);
    const hRange = changelogSectionRange(hLog, targetVersion);
    if (!bRange || !hRange) return fail("发布取证缺少同号变更段");
    if (replaceChangelogSection(bLog, bRange, hRange.sectionRaw) !== hLog) {
      return fail("发布取证不得改动其它变更段或页头");
    }
    if (isAbandon) {
      if (hLog.includes(PREVIEW_MARKER) || hRange.sectionRaw.includes(PREVIEW_TEXT)) {
        return fail("终止记录须同步移除已终止版本的预览占位，保留同号变更段");
      }
      // Independent termination record (abandon active version) preserves occupancy/failure facts.
      return { matched: true, category: "release-abandon", targetVersion };
    }
    if (hRange.sectionRaw.includes(PREVIEW_MARKER) || hRange.sectionRaw.includes(PREVIEW_TEXT)) {
      return fail("发布取证不得保留预览标识");
    }

    if (H.exists(notesFile)) {
      if (normalizeReleaseText(H.read(notesFile)) !== normalizeReleaseText(hRange.section)) {
        return fail("发布说明必须与 CHANGELOG 同号段一致");
      }
    } else if (hStatus === SCOPE_STATUS_ENDED) {
      return fail("结束版本必须存在同号发布说明");
    }

    if (hStatus === SCOPE_STATUS_ENDED) {
      if (bState.active.status !== SCOPE_STATUS_CUTOVER) return fail("仅切版中状态可凭标签与回执转已结束");
      const tagInfo = tagCommit(repo, `v${targetVersion}`);
      if (tagInfo.error) return fail(tagInfo.error);
      if (!tagInfo.exists) return fail(`转已结束需要匹配的正式 tag v${targetVersion}`);
      const ledger = parseJsonSafe(hLedgerText ?? "{}");
      if (!ledger.ok || ledger.value.commit !== tagInfo.sha) {
        return fail(`台账 commit 必须等于 tag v${targetVersion} 指向的 ${tagInfo.sha}`);
      }
      if (!Array.isArray(ledger.value.runs) || ledger.value.runs.length === 0) {
        return fail("转已结束需要发布回执 runs");
      }
      if (typeof ledger.value.releasedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ledger.value.releasedAt)) {
        return fail("转已结束需要实际日期 releasedAt");
      }
      return { matched: true, category: "release-end", targetVersion };
    }
    return { matched: true, category: "release-evidence", targetVersion };
  };

  // Run category checks in Spec order.
  if (!bState.connected && hState.connected) {
    const plan = tryPlan();
    if (plan?.matched) {
      if (!isGreaterProductVersion(hState.pending?.version ?? "0.0.0", versionB)) {
        return { ok: false, category: "rejected", errors: ["首次接入目标版本必须大于已发版数字"] };
      }
      if (isMaintenanceLine(line) && !(hState.pending?.version ?? "").startsWith(`${maintenanceXY(line)}.`)) {
        return { ok: false, category: "rejected", errors: [`维护线 ${line} 只升同 X.Y 补丁`] };
      }
      const firstConnectErrors = classifyFirstConnectShape(B, H, hState, line, versionB, diff);
      if (firstConnectErrors.length) return { ok: false, category: "rejected", errors: firstConnectErrors };
      return { ok: true, category: "plan", connected: true, warnings: ["首次登记接入：从已发版数字接入"] };
    }
    return { ok: false, category: "rejected", errors: failedReasons.length ? failedReasons : ["首次接入必须是独立计划 PR 登记唯一待开线字段"] };
  }

  // Try the ordered transitions; the first matching one wins.
  const plan = tryPlan();
  if (plan?.matched) {
    return {
      ok: true,
      category: plan.category,
      connected: true,
      warnings: plan.category === "plan-revoke" ? ["已撤销唯一待开线记录"] : []
    };
  }
  const open = tryOpen();
  if (open?.matched) return { ok: true, category: "open", connected: true, warnings: [] };
  const cutover = tryCutover();
  if (cutover?.matched) return { ok: true, category: "cutover-prep", connected: true, warnings: [] };
  const reverse = tryCutoverReverse();
  if (reverse?.matched) return { ok: true, category: "cutover-revoke", connected: true, warnings: [] };
  const release = tryReleaseEvidence();
  if (release?.matched) return { ok: true, category: release.category, connected: true, warnings: [] };

  // ---- pure documentation ----------------------------------------------
  if (diff.length > 0 && diff.every((entry) => isOrdinaryDoc(entry.path))) {
    if (versionH !== versionB) {
      return { ok: false, category: "rejected", errors: ["纯文档变更不得修改产品号"] };
    }
    if (!scopeRecordsEqual(bState.records, hState.records)) {
      return { ok: false, category: "rejected", errors: ["纯文档变更不得修改范围单机器字段"] };
    }
    return { ok: true, category: "docs-only", connected: true, warnings: [] };
  }

  // ---- product change / other mixed ------------------------------------
  if (bState.active && bState.active.status === SCOPE_STATUS_DEVELOPING) {
    const activeVersion = bState.active.version;
    if (!hState.active || hState.active.status !== SCOPE_STATUS_DEVELOPING || hState.active.version !== activeVersion) {
      return { ok: false, category: "rejected", errors: [...failedReasons, "开发中状态的转换不在允许类别内"] };
    }
    if (!scopeRecordsEqual(bState.records, hState.records)) {
      return { ok: false, category: "rejected", errors: ["计划/状态字段改动不得与产品改动混合在同一 PR"] };
    }
    if (versionH !== versionB || versionB !== activeVersion) {
      return { ok: false, category: "rejected", errors: ["开发中产品变更必须保持数字及目标恒定"] };
    }
    for (const entry of diff) {
      if (entry.path.startsWith("docs/releases/")) {
        return { ok: false, category: "rejected", errors: [`开发中产品变更不得夹带发布保留区改动：${entry.path}`] };
      }
    }
    const tagInfo = tagCheckForActive(repo, activeVersion);
    if (tagInfo) return { ok: false, category: "rejected", errors: [tagInfo] };
    const bLog = B.exists("CHANGELOG.md") ? B.read("CHANGELOG.md") : "";
    const hLog = H.exists("CHANGELOG.md") ? H.read("CHANGELOG.md") : "";
    const bRange = changelogSectionRange(bLog, activeVersion);
    const hRange = changelogSectionRange(hLog, activeVersion);
    if (!bRange || !hRange || !sectionHasPreview(hRange.sectionRaw)) {
      return { ok: false, category: "rejected", errors: ["开发中产品变更必须保留同号预览标记"] };
    }
    const projections = collectProjectionErrors(H);
    if (projections.errors.length) {
      return { ok: false, category: "rejected", errors: projections.errors };
    }
    return { ok: true, category: "product", connected: true, warnings: [] };
  }

  const diagnostics = [];
  if (bState.active?.status === SCOPE_STATUS_CUTOVER) {
    diagnostics.push("切版中冻结产品变化，修复须先按流程撤销切版");
  } else if (bState.pending && !bState.active) {
    diagnostics.push("旧号已发或目标待开线：产品变更需先提交独立开线 PR");
  } else if (bState.connected && !bState.active) {
    diagnostics.push("当前线没有开发中活动版本，产品变更需先提交计划/开线 PR");
  }
  const hLog = H.exists("CHANGELOG.md") ? H.read("CHANGELOG.md") : "";
  const targetVersionForPreview = bState.active?.version ?? bState.pending?.version ?? versionB;
  const hRange = changelogSectionRange(hLog, targetVersionForPreview);
  if (hRange && bState.active?.status === SCOPE_STATUS_DEVELOPING && !sectionHasPreview(hRange.sectionRaw)) {
    diagnostics.push("开发中必须保留预览标记");
  }
  if (failedReasons.length) diagnostics.unshift(...failedReasons);
  if (!diagnostics.length) diagnostics.push("B→H 转换不在 Spec §2.1 允许的类别内");
  return { ok: false, category: "rejected", errors: [...new Set(diagnostics)] };
}

function tagCheckForActive(repo, activeVersion) {
  const tagInfo = tagCommit(repo, `v${activeVersion}`);
  if (tagInfo.error) return tagInfo.error;
  if (tagInfo.exists) return `活动版本 ${activeVersion} 已存在正式 tag，拒绝继续产品改动`;
  return null;
}

function classifyFirstConnectShape(B, H, hState, line, versionB, diff) {
  const errors = [];
  if (hState.records.length !== 1 || !hState.pending || hState.active || hState.ended.length > 0) {
    errors.push("首次接入只能登记唯一待开线记录，不得同时开线或伪造结束记录");
    return errors;
  }
  const target = hState.pending.version;
  try {
    assertProductVersion(target);
  } catch (error) {
    errors.push(error.message);
    return errors;
  }
  if (!isGreaterProductVersion(target, versionB)) errors.push(`首次接入目标 ${target} 必须大于已发版数字 ${versionB}`);
  if (isMaintenanceLine(line) && !target.startsWith(`${maintenanceXY(line)}.`)) {
    errors.push(`维护线 ${line} 只升同 X.Y 补丁`);
  }
  const scopeFile = scopeFilePath(target);
  const allowed = new Set([scopeFile, "docs/releases/README.md"]);
  const extra = diff.filter((entry) => !allowed.has(entry.path));
  if (extra.length) errors.push(`首次接入计划 PR 夹带其它改动：${extra.map((e) => e.path).join(", ")}`);
  if (!H.exists(scopeFile)) errors.push("首次接入缺少范围单");
  else if (B.exists(scopeFile)) {
    const bText = B.read(scopeFile);
    const hText = H.read(scopeFile);
    if (stripScopeFieldRows(bText, MACHINE_LABELS) !== stripScopeFieldRows(hText, MACHINE_LABELS)) {
      errors.push("首次接入只能在三字段之外保持范围单原内容");
    }
  }
  if (diff.some((entry) => entry.path === "docs/releases/README.md")) {
    const baseReadme = B.exists("docs/releases/README.md")
      ? B.read("docs/releases/README.md")
      : H.read("docs/releases/README.md");
    const hReadme = H.read("docs/releases/README.md");
    const expected = renderReleaseIndexOpen(baseReadme, target);
    if (hReadme !== expected && hReadme !== baseReadme) {
      errors.push("首次接入索引改动必须仅是新增对应范围单索引行");
    }
  }
  return errors;
}

/** State-only validation for schedule / workflow_dispatch on an immutable commit. */
export function validateStateAtCommit(tree, { line = null } = {}) {
  const errors = [];
  const warnings = [];
  const version = readVersionAt(tree);
  if (version === null) return { ok: false, errors: ["VERSION 缺失或不是严格 X.Y.Z"], warnings };

  const projections = collectProjectionErrors(tree);
  errors.push(...projections.errors);

  const { records, errors: scopeErrors } = parseAllScopeRecords(tree);
  errors.push(...scopeErrors);

  const lines = line ? [line] : ["main", ...new Set(records.map((record) => record.line))];
  for (const currentLine of lines) {
    if (!LINE_RE.test(currentLine)) {
      errors.push(`目标线非法：${currentLine}`);
      continue;
    }
    const lineRecords = records.filter((record) => record.line === currentLine);
    const pending = lineRecords.find((record) => record.status === SCOPE_STATUS_PENDING);
    const active = lineRecords.find((record) => [SCOPE_STATUS_DEVELOPING, SCOPE_STATUS_CUTOVER].includes(record.status));
    if (lineRecords.length === 0) continue;

    if (active) {
      if (active.version !== version) {
        errors.push(`${currentLine}: 活动版本 ${active.version} 与 VERSION=${version} 不一致`);
      }
      const changelog = tree.exists("CHANGELOG.md") ? tree.read("CHANGELOG.md") : "";
      const range = changelogSectionRange(changelog, active.version);
      if (!range) {
        errors.push(`${currentLine}: CHANGELOG 缺少活动版本 ${active.version} 段`);
      } else if (active.status === SCOPE_STATUS_DEVELOPING) {
        if (!sectionHasPreview(range.sectionRaw)) errors.push(`${currentLine}: 开发中缺少预览标记`);
      } else if (active.status === SCOPE_STATUS_CUTOVER) {
        if (range.sectionRaw.includes(PREVIEW_MARKER) || range.sectionRaw.includes(PREVIEW_TEXT)) {
          errors.push(`${currentLine}: 切版中必须移除预览标记`);
        }
        const notesFile = notesFilePath(active.version);
        if (!tree.exists(notesFile)) {
          errors.push(`${currentLine}: 切版中缺少同号发布说明 ${notesFile}`);
        } else if (normalizeReleaseText(tree.read(notesFile)) !== normalizeReleaseText(range.section)) {
          errors.push(`${currentLine}: 切版发布说明与 CHANGELOG 同号段不一致`);
        }
      }
    } else if (pending) {
      // A pending target is a plan, not a build identity.
      if (pending.version === version) {
        errors.push(`${currentLine}: 待开线目标 ${pending.version} 尚未开线却与 VERSION 相同`);
      }
      try {
        if (!isGreaterProductVersion(pending.version, version)) {
          errors.push(`${currentLine}: 待开线目标 ${pending.version} 必须大于当前 VERSION=${version}`);
        }
      } catch (error) {
        errors.push(error.message);
      }
      const changelog = tree.exists("CHANGELOG.md") ? tree.read("CHANGELOG.md") : "";
      if (changelogSectionRange(changelog, pending.version)?.sectionRaw.includes(PREVIEW_MARKER)) {
        errors.push(`${currentLine}: 待开线目标不得提前写入预览标记`);
      }
    }
    void pending;
  }

  // Preview marker must be unique in CHANGELOG.
  if (tree.exists("CHANGELOG.md")) {
    const changelog = tree.read("CHANGELOG.md");
    const markerCount = changelog.split(PREVIEW_MARKER).length - 1;
    const previewSections = records.filter((record) => record.status === SCOPE_STATUS_DEVELOPING).length;
    if (previewSections > 1) errors.push("存在多个开发中活动版本，预览标记不唯一");
    if (markerCount > 1) errors.push("CHANGELOG 存在多个预览标记");
    if (previewSections === 0 && markerCount > 0 && records.length > 0) {
      errors.push("CHANGELOG 存在预览标记但没有开发中活动版本");
    }
  }

  return { ok: errors.length === 0, errors: [...new Set(errors)], warnings };
}

/** Full legacy projection check on a Git tree (used for unconnected lines). */
export function legacyProjectionErrors(tree) {
  const projections = collectProjectionErrors(tree);
  const errors = [...projections.errors];
  const version = projections.version;
  if (version === null) return errors;
  if (!tree.exists("deploy/k8s/K8S_CONTRACT.md")) return errors;
  const contract = tree.read("deploy/k8s/K8S_CONTRACT.md");
  if (!contract.includes(`current baseline \`${version}\``)) {
    errors.push(`K8S_CONTRACT LUCY_VERSION current baseline does not match VERSION=${version}`);
  }
  return errors;
}

export function treeDigest(changes) {
  const entries = [...changes.entries()].sort(([a], [b]) => a.localeCompare(b));
  return sha256(entries.map(([filePath, content]) => `${filePath}:${sha256(content)}`).join("\n"));
}
