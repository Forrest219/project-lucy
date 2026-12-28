#!/usr/bin/env node
/**
 * Future-version merge gate (block by default).
 *
 * For pull requests whose base is `main`, compare the base branch VERSION with
 * every target version declared by the PR's changed files:
 *   - Spec / Plan metadata rows containing `目标版本`
 *   - tables whose header column contains `目标版本` (backlog pool, roadmap)
 *   - added or modified `docs/releases/v<X.Y.Z>-scope.md` files
 *   - root `VERSION`
 *   - version tokens in the head branch name
 *
 * Only declarations that are new or changed relative to the merge base count,
 * so editing an unrelated row cannot be blocked by pre-existing future targets
 * elsewhere in the same file.
 *
 * Any declared target whose major.minor is higher than the base VERSION
 * major.minor blocks the merge. A human may confirm the current head commit:
 *   - an APPROVED review by an allowlisted owner whose commit_id is the head SHA
 *     (the latest effective review state for that login must be APPROVED), or
 *   - an allowlisted owner comment containing a standalone line
 *     `APPROVED: future-version <full head SHA>`.
 *
 * Binding confirmation to the full head SHA means a new commit automatically
 * invalidates the old confirmation.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const CONFIRM_MARKER = "APPROVED: future-version";
export const DEFAULT_GATED_BASE = "main";

const TARGET_LABEL = /目标版本/;
const TARGET_PHRASE_VERSION = /目标版本(?:为|是|：|:)?\s*v?(\d+)\.(\d+)(?:\.(\d+))?/i;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}/;
const REVIEW_STATES = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);
const SCOPE_FILE = /^docs\/releases\/v(\d+)\.(\d+)\.(\d+)-scope\.md$/;

function makeVersion(major, minor, patch = 0) {
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch ?? 0),
    text: `v${major}.${minor}.${patch ?? 0}`
  };
}

function cleanCell(value) {
  return String(value ?? "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim();
}

export function parseProductVersion(raw) {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/i.exec(String(raw ?? "").trim());
  return match ? makeVersion(match[1], match[2], match[3]) : null;
}

export function versionTokensIn(text) {
  const cleaned = cleanCell(text);
  const pattern = /(?:^|[^0-9A-Za-z.])v?(\d+)\.(\d+)(?:\.(\d+))?(?![0-9A-Za-z.])/gi;
  return [...cleaned.matchAll(pattern)].map(match => makeVersion(match[1], match[2], match[3]));
}

function branchVersionTokens(ref) {
  const pattern = /(?:^|[^0-9A-Za-z.])v(\d+)\.(\d+)(?:\.(\d+))?(?![0-9A-Za-z.])/gi;
  return [...String(ref ?? "").matchAll(pattern)].map(match => makeVersion(match[1], match[2], match[3]));
}

export function isFutureVersion(target, base) {
  if (!target || !base) return false;
  if (target.major !== base.major) return target.major > base.major;
  return target.minor > base.minor;
}

function splitTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return null;
  return trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
}

/**
 * Extract target-version declarations from Markdown content.
 * Returns `{ identity, file, line, kind, version, raw }` entries. Declarations
 * are keyed by stable identity + version so callers can diff base vs head.
 */
export function extractDeclaredTargets(content, relPath) {
  const lines = String(content ?? "").split(/\r?\n/);
  const targets = [];

  for (let index = 0; index < lines.length; index += 1) {
    const cells = splitTableRow(lines[index]);
    if (!cells || cells.length < 2 || TABLE_SEPARATOR.test(lines[index])) continue;
    const label = cleanCell(cells[0]);
    let version = null;
    if (TARGET_LABEL.test(label)) {
      version = versionTokensIn(cells[1])[0];
    } else if (cleanCell(cells[1]).includes("目标版本")) {
      const phrase = TARGET_PHRASE_VERSION.exec(cleanCell(cells[1]));
      if (phrase) version = makeVersion(phrase[1], phrase[2], phrase[3]);
    }
    if (!version) continue;
    targets.push({
      identity: `${relPath}|meta|${label}`,
      file: relPath,
      line: index + 1,
      kind: "目标版本元数据",
      version,
      raw: cells[1].trim()
    });
  }

  for (let index = 0; index < lines.length - 1; index += 1) {
    const header = splitTableRow(lines[index]);
    if (!header || !TABLE_SEPARATOR.test(lines[index + 1])) continue;
    const column = header.findIndex(cell => TARGET_LABEL.test(cleanCell(cell)));
    if (column < 0) continue;
    let cursor = index + 2;
    for (; cursor < lines.length; cursor += 1) {
      const cells = splitTableRow(lines[cursor]);
      if (!cells) break;
      if (TABLE_SEPARATOR.test(lines[cursor]) || cells.length <= column) continue;
      const version = versionTokensIn(cells[column])[0];
      if (!version) continue;
      const identity = `${relPath}|table|${cleanCell(cells[0]) || `row-${cursor + 1}`}`;
      targets.push({
        identity,
        file: relPath,
        line: cursor + 1,
        kind: "目标版本列",
        version,
        raw: cells[column].trim()
      });
    }
    index = Math.max(index, cursor - 1);
  }

  const seen = new Set();
  return targets.filter((target) => {
    const key = `${target.identity}|${target.version.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function runGit(repoRoot, args) {
  return execFileSync("git", ["-C", repoRoot, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function gitShow(repoRoot, rev, file) {
  try {
    return runGit(repoRoot, ["show", `${rev}:${file}`]);
  } catch {
    return null;
  }
}

function resolveCommit(repoRoot, ref, label) {
  try {
    return runGit(repoRoot, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  } catch {
    throw new Error(`cannot resolve ${label}: ${ref}`);
  }
}

function defaultBaseSha(repoRoot, gatedBase) {
  for (const candidate of [`origin/${gatedBase}`, gatedBase]) {
    try {
      return runGit(repoRoot, ["rev-parse", "--verify", `${candidate}^{commit}`]).trim();
    } catch {
      // try next candidate
    }
  }
  throw new Error(`cannot resolve base ref ${gatedBase}`);
}

function mergeBaseOf(repoRoot, baseSha, headSha) {
  try {
    return runGit(repoRoot, ["merge-base", baseSha, headSha]).trim();
  } catch {
    return baseSha;
  }
}

function changedMarkdownFiles(repoRoot, mergeBase, headSha) {
  const output = runGit(repoRoot, [
    "diff", "--name-only", "--diff-filter=ACMR", "--no-renames", mergeBase, headSha, "--"
  ]);
  return output.split("\n").map(line => line.trim()).filter(Boolean);
}

/**
 * Collect target-version declarations that are future relative to the base
 * VERSION. Only PR-introduced or changed declarations count.
 */
export function collectFutureTargets({ repoRoot, baseSha, headSha, headRef = null }) {
  const baseVersion = parseProductVersion(gitShow(repoRoot, baseSha, "VERSION"));
  if (!baseVersion) throw new Error(`cannot read base VERSION at ${baseSha}`);

  const targets = [];
  const headVersion = parseProductVersion(gitShow(repoRoot, headSha, "VERSION"));
  if (isFutureVersion(headVersion, baseVersion)) {
    targets.push({
      identity: "VERSION",
      file: "VERSION",
      line: 1,
      kind: "VERSION",
      version: headVersion,
      raw: headVersion.text
    });
  }

  const mergeBase = mergeBaseOf(repoRoot, baseSha, headSha);
  for (const file of changedMarkdownFiles(repoRoot, mergeBase, headSha)) {
    const scope = SCOPE_FILE.exec(file);
    if (scope) {
      const version = makeVersion(scope[1], scope[2], scope[3]);
      if (isFutureVersion(version, baseVersion)) {
        targets.push({
          identity: `scope:${file}`,
          file,
          line: 1,
          kind: "release scope",
          version,
          raw: file
        });
      }
    }
    if (!file.startsWith("docs/") || !file.endsWith(".md")) continue;
    const headText = gitShow(repoRoot, headSha, file);
    if (headText === null || !headText.includes("目标版本")) continue;
    const baseText = gitShow(repoRoot, mergeBase, file) ?? "";
    const baseKeys = new Set(extractDeclaredTargets(baseText, file).map(target => `${target.identity}|${target.version.text}`));
    for (const target of extractDeclaredTargets(headText, file)) {
      if (baseKeys.has(`${target.identity}|${target.version.text}`)) continue;
      if (isFutureVersion(target.version, baseVersion)) targets.push(target);
    }
  }

  if (headRef && headRef !== "HEAD") {
    for (const version of branchVersionTokens(headRef)) {
      if (!isFutureVersion(version, baseVersion)) continue;
      targets.push({
        identity: `branch:${headRef}`,
        file: "(branch name)",
        line: 1,
        kind: "分支名",
        version,
        raw: headRef
      });
      break;
    }
  }

  const unique = new Map();
  for (const target of targets) unique.set(`${target.identity}|${target.version.text}`, target);
  return { baseVersion, mergeBase, targets: [...unique.values()] };
}

export function normalizeApprovers(value) {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(/[,\s]+/);
  return new Set(raw.map(item => String(item).trim().toLowerCase()).filter(Boolean));
}

function flattenJsonArray(raw) {
  if (!Array.isArray(raw)) return [];
  const flat = [];
  for (const item of raw) {
    if (Array.isArray(item)) flat.push(...item);
    else flat.push(item);
  }
  return flat.filter(item => item && typeof item === "object" && !Array.isArray(item));
}

function findReviewConfirmation(reviews, approvers, headSha) {
  const latest = new Map();
  const candidates = flattenJsonArray(reviews)
    .filter(review => typeof review.user?.login === "string" && REVIEW_STATES.has(review.state))
    .map((review, index) => ({ review, index }))
    .sort((left, right) => {
      const leftTime = Date.parse(left.review.submitted_at ?? "");
      const rightTime = Date.parse(right.review.submitted_at ?? "");
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return leftTime - rightTime;
      }
      return left.index - right.index;
    });
  for (const { review } of candidates) latest.set(review.user.login.toLowerCase(), review);
  for (const review of latest.values()) {
    if (!approvers.has(review.user.login.toLowerCase())) continue;
    if (review.state === "APPROVED" && review.commit_id === headSha) {
      return { by: review.user.login, method: "review", at: review.submitted_at ?? null };
    }
  }
  return null;
}

export function confirmMarkerFor(headSha) {
  return `${CONFIRM_MARKER} ${headSha}`;
}

function hasConfirmMarker(body, headSha) {
  const expected = confirmMarkerFor(headSha).toLowerCase();
  return String(body ?? "")
    .split(/\r?\n/)
    .some(line => line.trim().toLowerCase() === expected);
}

function findCommentConfirmation(comments, approvers, headSha) {
  if (!headSha) return null;
  for (const comment of flattenJsonArray(comments)) {
    const login = comment.user?.login;
    if (typeof login !== "string" || !approvers.has(login.toLowerCase())) continue;
    if (!hasConfirmMarker(comment.body, headSha)) continue;
    return { by: login, method: "comment", at: comment.created_at ?? null };
  }
  return null;
}

export function evaluateFutureVersionGate({
  baseVersion,
  targets,
  reviews = [],
  comments = [],
  approvers = [],
  headSha
}) {
  const future = targets.filter(target => isFutureVersion(target.version, baseVersion));
  if (future.length === 0) {
    return { blocked: false, ok: true, future: [], confirmation: null };
  }
  const allowed = approvers instanceof Set ? approvers : normalizeApprovers(approvers);
  const confirmation =
    findReviewConfirmation(reviews, allowed, headSha) ??
    findCommentConfirmation(comments, allowed, headSha);
  return confirmation
    ? { blocked: false, ok: true, future, confirmation }
    : { blocked: true, ok: false, future, confirmation: null };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = "true";
      continue;
    }
    if (!arg.startsWith("--")) throw new Error(`unknown argument: ${arg}`);
    const equal = arg.indexOf("=");
    if (equal !== -1) {
      args[arg.slice(2, equal)] = arg.slice(equal + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      args[key] = "true";
    } else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

function readJsonFile(file) {
  if (!file || file === "true") return [];
  return JSON.parse(readFileSync(file, "utf8"));
}

function appendStepSummary(markdown) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  } catch {
    // A summary failure must not change the gate verdict.
  }
}

function usage() {
  return `Usage: node scripts/gates/future-version-merge-gate.mjs [options]
  --base-ref <ref>          PR base branch (default: main; gate only applies to main)
  --base-sha <sha>          Base commit (default: origin/main or main)
  --head-sha <sha>          PR head commit (default: HEAD)
  --head-ref <ref>          PR head branch name (optional)
  --approvers <logins>      Comma-separated allowlist (default: GATE_APPROVERS)
  --reviews <file>          GitHub pull_request reviews JSON (optional)
  --comments <file>         GitHub issue comments JSON (optional)
  --gated-base <ref>        Branch protected by this gate (default: main)
  --repo-root <dir>         Repository root (default: cwd)`;
}

function buildReport(result, { baseVersion, baseSha, baseRef, headSha, approvers }) {
  const lines = [
    `[future-version-gate] base=${baseRef}@${baseSha.slice(0, 12)} VERSION=${baseVersion.text}`,
    `[future-version-gate] head=${headSha.slice(0, 12)}`,
    `[future-version-gate] approvers=${[...approvers].join(", ") || "(none)"}`
  ];
  if (result.future.length > 0) {
    lines.push("Detected target versions above the current baseline:");
    for (const target of result.future) {
      lines.push(`  - ${target.file}:${target.line} ${target.kind} ${target.version.text} (${target.raw})`);
    }
  }
  if (result.confirmation) {
    lines.push(`Manual confirmation accepted: ${result.confirmation.method} by ${result.confirmation.by}`);
  } else if (result.blocked) {
    lines.push("BLOCKED by default: target major.minor exceeds current main VERSION.");
    lines.push("Manual confirmation binding the current head commit is required:");
    lines.push("  1) an APPROVED review by an allowlisted owner whose commit_id is the head SHA, or");
    lines.push(`  2) an allowlisted owner comment with a standalone line: ${confirmMarkerFor(headSha)}`);
    lines.push("组织仓库请在仓库变量 FUTURE_VERSION_APPROVERS 配置实际确认人的登录名（逗号分隔）。");
    lines.push("Re-run this check after confirming.");
  } else {
    lines.push(`PASS: no target version above ${baseVersion.major}.${baseVersion.minor}`);
  }
  return lines.join("\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help === "true") {
    console.log(usage());
    return 0;
  }
  const repoRoot = args["repo-root"] ? path.resolve(args["repo-root"]) : process.cwd();
  const gatedBase = args["gated-base"] ?? DEFAULT_GATED_BASE;
  const baseRef = args["base-ref"] ?? gatedBase;
  if (baseRef !== gatedBase) {
    console.log(`[future-version-gate] SKIP: base ref ${baseRef} is not ${gatedBase}`);
    return 0;
  }
  const headSha = resolveCommit(repoRoot, args["head-sha"] ?? "HEAD", "head commit");
  const baseSha = resolveCommit(repoRoot, args["base-sha"] ?? defaultBaseSha(repoRoot, gatedBase), "base commit");
  let headRef = args["head-ref"];
  if (!headRef || headRef === "true") {
    try {
      const branch = runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
      if (branch && branch !== "HEAD") headRef = branch;
    } catch {
      headRef = null;
    }
  }
  const { baseVersion, targets } = collectFutureTargets({ repoRoot, baseSha, headSha, headRef });
  const approvers = normalizeApprovers(
    args.approvers ?? process.env.GATE_APPROVERS ?? process.env.FUTURE_VERSION_APPROVERS ?? ""
  );
  const result = evaluateFutureVersionGate({
    baseVersion,
    targets,
    reviews: readJsonFile(args.reviews),
    comments: readJsonFile(args.comments),
    approvers,
    headSha
  });
  const report = buildReport(result, { baseVersion, baseSha, baseRef, headSha, approvers });
  console.log(report);
  appendStepSummary(`### Future-version merge gate\n\n\`\`\`\n${report}\n\`\`\``);
  if (result.blocked) {
    const versions = [...new Set(result.future.map(target => target.version.text))].join(", ");
    const summary = `目标版本 ${versions} 高于 ${baseRef} 当前版本 ${baseVersion.text}；默认拒绝合并，需人工确认。`;
    console.error(`::error title=Future-version merge gate::${summary}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (error) {
    console.error(`[future-version-gate] ERROR: ${error.message}`);
    console.error(`::error title=Future-version merge gate::${error.message}`);
    process.exit(2);
  }
}
