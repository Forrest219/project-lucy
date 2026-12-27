#!/usr/bin/env node
// Release admission classifier and approval verifier (REQ-030-072, Spec §4, PV-10).
//
// This script is read-only. It never logs in, pushes, uploads, promotes or writes a release.
// It answers ONE question before any release write job may start:
//
//   Given the real event, the dereferenced commit, the source line, the protected approval
//   records and the loaded workflow/checker bytes, what is the ONLY allowed route, product
//   version, commit SHA, purpose and target name?
//
// Protected approval source
// -------------------------
// The approval and per-line onboarding records are stored OUTSIDE git refs, in the protected
// repository variable (or protected environment variable) `LUCY_RELEASE_APPROVAL_RECORDS`.
// They are NEVER read from the checked-out ref, a tag, a workflow input, an artifact or a file
// committed to the repository, so a candidate branch or tag cannot self-attest its own release.
// Missing, empty or malformed records reject every write route.
//
// Record format (schemaVersion 1)
// -------------------------------
// {
//   "schemaVersion": 1,
//   "lines": [{
//     "repository": "Forrest219/project-lucy",
//     "line": "main",                              // main | release/X.Y (X.Y without leading zeros)
//     "onboardingCommit": "<40 lowercase hex>",   // first commit that contains the reviewed mechanism
//     "workflowSha256": "<64 hex>",               // sha256 of .github/workflows/lucy-release.yml
//     "checkerSha256": "<64 hex>",                // sha256 of CHECKER_DIGEST_MATERIAL (below)
//     "allowedSources": ["refs/heads/main"]       // protected branch refs allowed for manual candidates
//   }],
//   "approvals": [{
//     "approvalId": "2026-12-27-main-0.45.0-cutover",
//     "repository": "Forrest219/project-lucy",
//     "line": "main",
//     "version": "0.45.0",
//     "commit": "<40 lowercase hex>",
//     "action": "formal-release",                 // formal-release | customer-candidate
//     "targetName": "v0.45.0",                    // vX.Y.Z for formal-release; customer-amd64-X.Y.Z-YYYYMMDD-<sha7> for customer-candidate
//     "validFrom": "2026-12-27T00:00:00Z",
//     "expiresAt": "2026-12-28T00:00:00Z",
//     "revoked": false
//   }]
// }
//
// checkerSha256 is the sha256 of the joined string `${path}\0${sha256(bytes)}\n` for the ordered
// files in CHECKER_PATHS. Run `node scripts/release/release-admission.mjs digests` to print both
// digests for the reviewed commit. A line must record the onboarding baseline; a commit is only
// admitted when the onboarding commit is its ancestor AND the loaded workflow/checker bytes still
// match these digests (ancestry alone does not excuse a reverted or modified mechanism).
//
// CLI
// ---
//   node scripts/release/release-admission.mjs classify --repository <owner/repo> --event <name> \
//     --ref <ref> --ref-type <branch|tag> --sha <40hex> --mode <mode> --target-input <value> \
//     --run-created-at <ISO> --repo-root <dir> --now <ISO> --out <file>
//   node scripts/release/release-admission.mjs verify --repository <owner/repo> --action <action> \
//     --version <X.Y.Z> --commit <40hex> --line <line> --target-name <name> [--tag <vX.Y.Z>] \
//     --repo-root <dir> --now <ISO>
//   node scripts/release/release-admission.mjs digests --repo-root <dir>
//
// `classify` writes route/allowed_write/version/git_sha/purpose/line/target_name/approval_id/
// candidate_tag/run_date to $GITHUB_OUTPUT when it is set. Write-intent events (push vX.Y.Z and
// manual customer-candidate) exit non-zero on any missing/ambiguous/conflicting/expired input.
// Read-only events (diagnostics, ktx-compat, vX.Y.Z-rc.N tags, other v* refs, unknown inputs)
// never grant write permission and exit zero with allowedWrite=false.
import { analyzeLineState } from "./version-target-governance.mjs";
import { createFsTree, SCOPE_STATUS_CUTOVER } from "./version-projection.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const APPROVAL_ENV = "LUCY_RELEASE_APPROVAL_RECORDS";
export const WORKFLOW_PATH = ".github/workflows/lucy-release.yml";
export const CHECKER_PATHS = Object.freeze([
  "scripts/release/release-admission.mjs",
  "scripts/release/release-build-proof.mjs",
  "scripts/release/version-projection.mjs",
  "scripts/release/version-target-governance.mjs"
]);
export const RELEASE_ACTIONS = Object.freeze({
  formal: "formal-release",
  candidate: "customer-candidate"
});
export const PRODUCT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const SHA40_RE = /^[0-9a-f]{40}$/;
export const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export const LINE_RE = /^(?:main|release\/(0|[1-9]\d*)\.(0|[1-9]\d*))$/;
export const FORMAL_TAG_RE = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
export const RC_TAG_RE = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-rc\.([1-9]\d*)$/;
const SAFE_TAG_RE = /^[A-Za-z0-9._/-]+$/;

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function readRepoFile(repoRoot, relativePath) {
  return readFileSync(path.join(repoRoot, relativePath));
}

export function computeTrustedDigests(repoRoot) {
  const workflowBytes = readRepoFile(repoRoot, WORKFLOW_PATH);
  const workflowSha256 = sha256Hex(workflowBytes);
  const material = CHECKER_PATHS.map((relativePath) => {
    const bytes = readRepoFile(repoRoot, relativePath);
    return `${relativePath}\0${sha256Hex(bytes)}\n`;
  }).join("");
  return { workflowSha256, checkerSha256: sha256Hex(material) };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, keys, label) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${label} must have exactly these fields: ${expected.join(", ")}`);
  }
}

function requireString(value, label, pattern) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is required`);
  if (pattern && !pattern.test(value)) throw new Error(`${label} is invalid: ${JSON.stringify(value)}`);
  return value;
}

function isIsoTimestamp(value) {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function normalizeLine(line) {
  return line === "main" || LINE_RE.test(line);
}

function lineMatchesVersion(line, version) {
  if (line === "main") return true;
  const match = LINE_RE.exec(line);
  if (!match) return false;
  const [major, minor] = version.split(".");
  return match[1] === major && match[2] === minor;
}

export function validateApprovalDocument(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`protected release approval records are missing (set ${APPROVAL_ENV})`);
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch (error) {
    throw new Error(`protected release approval records are not valid JSON: ${error.message}`);
  }
  if (!isPlainObject(doc)) throw new Error("protected release approval records must be a JSON object");
  exactKeys(doc, ["schemaVersion", "lines", "approvals"], "protected release approval records");
  if (doc.schemaVersion !== 1) throw new Error("protected release approval records schemaVersion must be 1");
  if (!Array.isArray(doc.lines)) throw new Error("protected release approval records lines must be an array");
  if (!Array.isArray(doc.approvals)) throw new Error("protected release approval records approvals must be an array");

  const seenLines = new Set();
  for (const [index, line] of doc.lines.entries()) {
    const label = `lines[${index}]`;
    if (!isPlainObject(line)) throw new Error(`${label} must be an object`);
    exactKeys(line, ["repository", "line", "onboardingCommit", "workflowSha256", "checkerSha256", "allowedSources"], label);
    requireString(line.repository, `${label}.repository`, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    if (typeof line.line !== "string" || !normalizeLine(line.line)) {
      throw new Error(`${label}.line must be main or release/X.Y`);
    }
    requireString(line.onboardingCommit, `${label}.onboardingCommit`, SHA40_RE);
    requireString(line.workflowSha256, `${label}.workflowSha256`, /^[0-9a-f]{64}$/);
    requireString(line.checkerSha256, `${label}.checkerSha256`, /^[0-9a-f]{64}$/);
    if (!Array.isArray(line.allowedSources) || line.allowedSources.length === 0) {
      throw new Error(`${label}.allowedSources must be a non-empty array`);
    }
    for (const source of line.allowedSources) {
      requireString(source, `${label}.allowedSources[]`, /^refs\/heads\/[A-Za-z0-9._/-]+$/);
    }
    const key = `${line.repository}\0${line.line}`;
    if (seenLines.has(key)) throw new Error(`${label} duplicates ${line.repository}/${line.line}`);
    seenLines.add(key);
  }

  const seenApprovals = new Set();
  for (const [index, approval] of doc.approvals.entries()) {
    const label = `approvals[${index}]`;
    if (!isPlainObject(approval)) throw new Error(`${label} must be an object`);
    const keys = ["approvalId", "repository", "line", "version", "commit", "action", "targetName", "validFrom", "expiresAt"];
    if ("revoked" in approval) keys.push("revoked");
    exactKeys(approval, keys, label);
    requireString(approval.approvalId, `${label}.approvalId`);
    requireString(approval.repository, `${label}.repository`, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    if (typeof approval.line !== "string" || !normalizeLine(approval.line)) {
      throw new Error(`${label}.line must be main or release/X.Y`);
    }
    requireString(approval.version, `${label}.version`, PRODUCT_VERSION_RE);
    requireString(approval.commit, `${label}.commit`, SHA40_RE);
    if (!Object.values(RELEASE_ACTIONS).includes(approval.action)) {
      throw new Error(`${label}.action must be ${Object.values(RELEASE_ACTIONS).join(" or ")}`);
    }
    requireString(approval.targetName, `${label}.targetName`, /^[A-Za-z0-9._-]+$/);
    if (!isIsoTimestamp(approval.validFrom)) throw new Error(`${label}.validFrom must be an ISO-8601 timestamp`);
    if (!isIsoTimestamp(approval.expiresAt)) throw new Error(`${label}.expiresAt must be an ISO-8601 timestamp`);
    if (Date.parse(approval.validFrom) > Date.parse(approval.expiresAt)) {
      throw new Error(`${label} validity window is inverted`);
    }
    if ("revoked" in approval && typeof approval.revoked !== "boolean") {
      throw new Error(`${label}.revoked must be a boolean`);
    }
    if (seenApprovals.has(approval.approvalId)) throw new Error(`${label}.approvalId is duplicated`);
    seenApprovals.add(approval.approvalId);
  }
  return doc;
}

function defaultGit() {
  const run = (repoRoot, args) => spawnSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" });
  return {
    head(repoRoot) {
      const result = run(repoRoot, ["rev-parse", "HEAD"]);
      return result.status === 0 ? result.stdout.trim() : null;
    },
    isClean(repoRoot) {
      const result = run(repoRoot, ["status", "--porcelain"]);
      return result.status === 0 ? result.stdout.trim() === "" : null;
    },
    isAncestor(repoRoot, base, target) {
      const result = run(repoRoot, ["merge-base", "--is-ancestor", base, target]);
      if (result.status === 0) return true;
      if (result.status === 1) return false;
      return null;
    },
    tagInfo(repoRoot, tag) {
      if (!SAFE_TAG_RE.test(tag)) return { exists: false, objectType: null, objectSha: null, commit: null };
      const ref = `refs/tags/${tag}`;
      const object = run(repoRoot, ["rev-parse", "--verify", "--quiet", ref]);
      if (object.status !== 0 && (object.status !== 1 || object.stderr)) throw new Error("tag lookup failed");
      if (object.status !== 0) return { exists: false, objectType: null, objectSha: null, commit: null };
      const objectSha = object.stdout.trim();
      const type = run(repoRoot, ["cat-file", "-t", objectSha]);
      const deref = run(repoRoot, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return {
        exists: true,
        objectType: type.status === 0 ? type.stdout.trim() : null,
        objectSha,
        commit: deref.status === 0 ? deref.stdout.trim() : null
      };
    }
  };
}

function tryReadProductVersion(repoRoot) {
  try {
    const value = readRepoFile(repoRoot, "VERSION").toString("utf8").trim();
    return PRODUCT_VERSION_RE.test(value) ? value : null;
  } catch {
    return null;
  }
}

function readProductVersion(repoRoot) {
  const version = tryReadProductVersion(repoRoot);
  if (!version) throw new Error("VERSION is missing or is not strict numeric X.Y.Z");
  return version;
}

function utcDateFromRunStart(runCreatedAt) {
  if (!isIsoTimestamp(runCreatedAt)) {
    throw new Error("controlled task start timestamp (run created_at) is missing or invalid");
  }
  const date = new Date(runCreatedAt);
  const iso = date.toISOString();
  const stamp = iso.slice(0, 10).replace(/-/g, "");
  if (!/^\d{8}$/.test(stamp)) throw new Error("could not derive UTC date from controlled task start");
  return stamp;
}

function normalizeNotes(text) {
  return text
    .replace(/^---\s*$/gm, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function changelogSectionStrict(text, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = new RegExp(`^## ${escaped}[ \\t]*$`, "gm");
  const matches = [...text.matchAll(heading)];
  if (matches.length !== 1) return { error: `CHANGELOG.md must contain exactly one ## ${version} section (found ${matches.length})` };
  const start = matches[0].index + matches[0][0].length;
  const after = text.slice(start);
  const boundary = after.search(/^(?:---\s*$|## )/m);
  const body = boundary >= 0 ? after.slice(0, boundary) : after;
  return { section: `## ${version}${body}`.trim() };
}

// Spec §2.2 cutover readiness for an onboarded line's formal release tag. Kept conservative and
// self-contained: scope file exists, ledger names this version/tag and does not point elsewhere,
// CHANGELOG has one pure-number section without the preview placeholder, and release notes match.
export function checkCutoverReadiness(repoRoot, version, commit) {
  const errors = [];
  const scopePath = path.join(repoRoot, `docs/releases/v${version}-scope.md`);
  if (!existsSync(scopePath)) errors.push(`missing scope file docs/releases/v${version}-scope.md`);
  const ledgerPath = path.join(repoRoot, `docs/releases/v${version}.json`);
  if (!existsSync(ledgerPath)) {
    errors.push(`missing release ledger docs/releases/v${version}.json`);
  } else {
    let ledger;
    try {
      ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
    } catch (error) {
      errors.push(`docs/releases/v${version}.json is not valid JSON: ${error.message}`);
      ledger = null;
    }
    if (ledger) {
      if (ledger.productVersion !== version) errors.push(`ledger productVersion must be ${version}`);
      if (ledger.releaseTag !== `v${version}`) errors.push(`ledger releaseTag must be v${version}`);
      if (ledger.commit !== "PENDING" && ledger.commit !== commit) {
        errors.push(`ledger commit ${ledger.commit} does not match the release commit ${commit}`);
      }
    }
  }
  const changelogPath = path.join(repoRoot, "CHANGELOG.md");
  const notesPath = path.join(repoRoot, `docs/releases/v${version}-release-notes.md`);
  if (!existsSync(changelogPath)) {
    errors.push("missing CHANGELOG.md");
  } else {
    const changelog = readFileSync(changelogPath, "utf8");
    const result = changelogSectionStrict(changelog, version);
    if (result.error) {
      errors.push(result.error);
    } else {
      if (result.section.includes("<!-- lucy:preview -->")) {
        errors.push(`CHANGELOG.md ## ${version} still carries the preview placeholder; complete cutover first`);
      }
      if (!existsSync(notesPath)) {
        errors.push(`missing release notes docs/releases/v${version}-release-notes.md`);
      } else if (normalizeNotes(readFileSync(notesPath, "utf8")) !== normalizeNotes(result.section)) {
        errors.push(`docs/releases/v${version}-release-notes.md does not match CHANGELOG ## ${version}`);
      }
    }
  }
  return errors;
}

// Onboarded line manual candidates are restricted to the active version: the opened placeholder
// ledger/scope must exist, the version must not be tagged, and the ledger must still be PENDING.
function checkActiveCandidateVersion(repoRoot, version, git) {
  const errors = [];
  if (!existsSync(path.join(repoRoot, `docs/releases/v${version}-scope.md`))) {
    errors.push(`missing scope file docs/releases/v${version}-scope.md`);
  }
  const ledgerPath = path.join(repoRoot, `docs/releases/v${version}.json`);
  if (!existsSync(ledgerPath)) {
    errors.push(`missing release ledger docs/releases/v${version}.json`);
  } else {
    let ledger;
    try {
      ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
    } catch (error) {
      errors.push(`docs/releases/v${version}.json is not valid JSON: ${error.message}`);
      ledger = null;
    }
    if (ledger) {
      if (ledger.productVersion !== version) errors.push(`ledger productVersion must be ${version}`);
      if (ledger.releaseTag !== `v${version}`) errors.push(`ledger releaseTag must be v${version}`);
      if (ledger.commit !== "PENDING") errors.push("manual customer-candidate is limited to the active (PENDING) version");
    }
  }
  if (typeof git.tagInfo === "function") {
    const tagged = git.tagInfo(repoRoot, `v${version}`);
    if (tagged && tagged.exists) errors.push(`formal tag v${version} already exists; manual candidate is not an active version`);
  }
  return errors;
}

function selectApproval(doc, { repository, action, commit }) {
  const matches = doc.approvals.filter((approval) => approval.repository === repository
    && approval.action === action && approval.commit === commit);
  if (matches.length === 0) {
    throw new Error(`no protected approval record for ${action} ${commit} in ${repository}`);
  }
  if (matches.length > 1) {
    throw new Error(`ambiguous protected approval records for ${action} ${commit} in ${repository}`);
  }
  return matches[0];
}

function selectLine(doc, repository, line) {
  const matches = doc.lines.filter((record) => record.repository === repository && record.line === line);
  if (matches.length !== 1) throw new Error(`line ${line} in ${repository} is not onboarded in protected release records`);
  return matches[0];
}

function verifyApprovalAndOnboarding({
  doc,
  repository,
  action,
  version,
  commit,
  line,
  targetName,
  nowMs,
  repoRoot,
  git,
  sourceRef
}) {
  const approval = selectApproval(doc, { repository, action, commit });
  if (approval.revoked === true) {
    throw new Error(`approval ${approval.approvalId} has been revoked`);
  }
  if (!Number.isFinite(nowMs)) throw new Error("current time is invalid; cannot verify approval validity");
  if (nowMs < Date.parse(approval.validFrom)) {
    throw new Error(`approval ${approval.approvalId} is not valid before ${approval.validFrom}`);
  }
  if (nowMs >= Date.parse(approval.expiresAt)) {
    throw new Error(`approval ${approval.approvalId} expired at ${approval.expiresAt}`);
  }
  if (line !== undefined && approval.line !== line) {
    throw new Error(`approval ${approval.approvalId} binds line ${approval.line}, not ${line}`);
  }
  if (approval.version !== version) {
    throw new Error(`approval ${approval.approvalId} binds version ${approval.version}, not ${version}`);
  }
  if (targetName !== undefined && approval.targetName !== targetName) {
    throw new Error(`approval ${approval.approvalId} binds target ${approval.targetName}, not ${targetName}`);
  }
  if (!lineMatchesVersion(approval.line, approval.version)) {
    throw new Error(`line ${approval.line} does not match product version ${approval.version}`);
  }
  const lineRecord = selectLine(doc, repository, approval.line);
  const digests = computeTrustedDigests(repoRoot);
  if (digests.workflowSha256 !== lineRecord.workflowSha256) {
    throw new Error("loaded release workflow digest does not match the approved onboarding digest");
  }
  if (digests.checkerSha256 !== lineRecord.checkerSha256) {
    throw new Error("loaded release checker digest does not match the approved onboarding digest");
  }
  const ancestor = git.isAncestor(repoRoot, lineRecord.onboardingCommit, commit);
  if (ancestor !== true) {
    throw new Error(`commit ${commit} does not include onboarding baseline ${lineRecord.onboardingCommit} (or history is unverifiable)`);
  }
  if (sourceRef !== undefined && !lineRecord.allowedSources.includes(sourceRef)) {
    throw new Error(`source ${sourceRef} is not an approved source for line ${lineRecord.line}`);
  }
  const state = analyzeLineState(createFsTree(repoRoot), approval.line);
  if (state.errors.length) throw new Error(state.errors.join("; "));
  if (!state.active || state.active.version !== version) {
    throw new Error(`missing scope file or active target for ${approval.line} ${version}`);
  }
  if (action === RELEASE_ACTIONS.formal && state.active.status !== SCOPE_STATUS_CUTOVER) {
    throw new Error("formal release requires 切版中 status");
  }
  return { approval, lineRecord };
}

function baseResult(overrides = {}) {
  return {
    schemaVersion: 1,
    route: "rejected",
    allowedWrite: false,
    readOnly: false,
    productVersion: null,
    gitSha: null,
    purpose: null,
    line: null,
    targetName: null,
    approvalId: null,
    candidateTag: null,
    runDate: null,
    reason: null,
    ...overrides
  };
}

function normalizeGit(git) {
  return git ? { ...defaultGit(), ...git } : defaultGit();
}

export function classifyRelease(input) {
  const {
    repository,
    eventName,
    ref = "",
    refType = "",
    sha = "",
    mode = "",
    releaseTagInput = "",
    runCreatedAt = "",
    repoRoot,
    approvalRecords,
    now = new Date().toISOString(),
    git: injectedGit
  } = input ?? {};
  if (!repoRoot) throw new Error("repoRoot is required");
  if (typeof repository !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("repository must be owner/name");
  }
  const git = normalizeGit(injectedGit);
  const nowMs = Date.parse(now);
  const head = git.head(repoRoot);
  const readOnlyFallback = () => tryReadProductVersion(repoRoot);

  if (eventName === "workflow_dispatch") {
    if (mode === "diagnostics" || mode === "ktx-compat") {
      return baseResult({
        route: "diagnostic",
        readOnly: true,
        productVersion: readOnlyFallback(),
        gitSha: SHA40_RE.test(head ?? "") ? head : (SHA40_RE.test(sha) ? sha : null),
        purpose: mode,
        reason: "read-only diagnostics or compatibility mode; manual release_tag cannot elevate permissions"
      });
    }
    if (mode !== RELEASE_ACTIONS.candidate) {
      throw new Error(`unknown workflow_dispatch mode ${JSON.stringify(mode)}`);
    }

    // Manual customer-candidate: approval record, protected branch and actual commit only.
    if (refType === "tag" || ref.startsWith("refs/tags/") || !ref.startsWith("refs/heads/")) {
      throw new Error("manual customer-candidate must run on an approved protected branch, not a tag ref");
    }
    if (refType && refType !== "branch") throw new Error(`manual customer-candidate ref type must be branch, got ${refType}`);
    const doc = validateApprovalDocument(approvalRecords);
    if (!SHA40_RE.test(sha)) throw new Error("controlled source commit SHA is missing or invalid");
    if (!SHA40_RE.test(head ?? "")) throw new Error("controlled source HEAD cannot be resolved");
    if (sha !== head) throw new Error(`event SHA ${sha} does not match checked-out commit ${head}; source cannot be proven`);
    if (git.isClean(repoRoot) !== true) throw new Error("controlled source is dirty or its state cannot be verified");
    const version = readProductVersion(repoRoot);
    const runDate = utcDateFromRunStart(runCreatedAt);
    const expectedTarget = `customer-amd64-${version}-${runDate}-${head.slice(0, 7)}`;

    let target = expectedTarget;
    const rawInput = typeof releaseTagInput === "string" ? releaseTagInput : "";
    if (rawInput !== "") {
      if (rawInput.startsWith("refs/")) throw new Error("manual target input must be a target name, not a tag ref");
      if (/^\d+$/.test(rawInput)) throw new Error("manual target input must not be a bare number");
      if (/^v?\d+\.\d+\.\d+(?:$|[-.])/.test(rawInput)) {
        throw new Error("manual target input must not be a formal release name");
      }
      if (/^customer-multiarch-/.test(rawInput)) {
        throw new Error("manual target input must not be a cross-platform name");
      }
      if (!new RegExp(`^customer-amd64-${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{8}-[0-9a-f]{7}$`).test(rawInput)) {
        throw new Error(`manual target input ${JSON.stringify(rawInput)} must equal ${expectedTarget}`);
      }
      if (rawInput !== expectedTarget) {
        throw new Error(`manual target input ${JSON.stringify(rawInput)} has a wrong date or SHA; expected ${expectedTarget}`);
      }
      target = rawInput;
    }

    const { approval } = verifyApprovalAndOnboarding({
      doc,
      repository,
      action: RELEASE_ACTIONS.candidate,
      version,
      commit: head,
      targetName: target,
      nowMs,
      repoRoot,
      git,
      sourceRef: ref
    });
    const activeErrors = checkActiveCandidateVersion(repoRoot, version, git);
    if (activeErrors.length > 0) throw new Error(activeErrors.join("; "));

    return baseResult({
      route: RELEASE_ACTIONS.candidate,
      allowedWrite: true,
      readOnly: false,
      productVersion: version,
      gitSha: head,
      purpose: RELEASE_ACTIONS.candidate,
      line: approval.line,
      targetName: target,
      approvalId: approval.approvalId,
      candidateTag: `candidate-amd64-${version}-${runDate}-${head.slice(0, 7)}`,
      runDate,
      reason: "approved manual customer candidate"
    });
  }

  if (eventName === "push") {
    if (!ref.startsWith("refs/tags/")) {
      return baseResult({
        route: "rejected",
        purpose: "unsupported-event",
        gitSha: SHA40_RE.test(sha) ? sha : null,
        reason: "only release tag pushes are classified; branch pushes never grant release writes"
      });
    }
    const tagName = ref.slice("refs/tags/".length);
    if (!tagName.startsWith("v")) {
      return baseResult({
        route: "rejected",
        purpose: "unsupported-tag",
        gitSha: SHA40_RE.test(sha) ? sha : null,
        reason: `tag ${JSON.stringify(tagName)} is not a release tag ref`
      });
    }
    const formal = FORMAL_TAG_RE.exec(tagName);
    if (!formal) {
      const rc = RC_TAG_RE.exec(tagName);
      if (rc) {
        const tagFacts = git.tagInfo(repoRoot, tagName);
        return baseResult({
          route: "preview-ref",
          readOnly: true,
          productVersion: rc[1],
          gitSha: SHA40_RE.test(tagFacts?.commit ?? "") ? tagFacts.commit : (SHA40_RE.test(sha) ? sha : null),
          purpose: "github-prerelease",
          reason: "vX.Y.Z-rc.N refs are read-only; manual candidate and all release writes are rejected"
        });
      }
      return baseResult({
        route: "rejected",
        purpose: "unsupported-tag",
        gitSha: SHA40_RE.test(sha) ? sha : null,
        reason: `tag ${JSON.stringify(tagName)} is not an accepted release ref; no write permission`
      });
    }

    // Formal release: protected annotated tag push matching the approved cutover record.
    if (refType && refType !== "tag") throw new Error(`formal release ref type must be tag, got ${refType}`);
    const doc = validateApprovalDocument(approvalRecords);
    const tagVersion = formal[1];
    const tagFacts = git.tagInfo(repoRoot, tagName);
    if (!tagFacts || tagFacts.exists !== true) throw new Error(`release tag ${tagName} does not exist locally; cannot verify annotated tag`);
    if (tagFacts.objectType !== "tag") throw new Error(`formal release tag ${tagName} must be an annotated tag`);
    if (!SHA40_RE.test(tagFacts.commit ?? "")) throw new Error(`formal release tag ${tagName} does not dereference to a commit`);
    const commit = tagFacts.commit;
    if (!SHA40_RE.test(sha)) throw new Error("event SHA is missing or invalid");
    if (sha !== commit && sha !== tagFacts.objectSha) {
      throw new Error(`event SHA ${sha} does not match tag ${tagName} (${commit})`);
    }
    if (head !== commit) throw new Error(`checked-out commit ${head} does not match tag ${tagName} -> ${commit}`);
    if (git.isClean(repoRoot) !== true) throw new Error("controlled source is dirty or its state cannot be verified");
    const version = readProductVersion(repoRoot);
    if (version !== tagVersion) throw new Error(`VERSION=${version} does not match formal tag ${tagName}`);
    const runDate = utcDateFromRunStart(runCreatedAt);
    const { approval } = verifyApprovalAndOnboarding({
      doc,
      repository,
      action: RELEASE_ACTIONS.formal,
      version,
      commit,
      targetName: tagName,
      nowMs,
      repoRoot,
      git
    });
    const cutoverErrors = checkCutoverReadiness(repoRoot, version, commit);
    if (cutoverErrors.length > 0) throw new Error(cutoverErrors.join("; "));

    return baseResult({
      route: RELEASE_ACTIONS.formal,
      allowedWrite: true,
      readOnly: false,
      productVersion: version,
      gitSha: commit,
      purpose: RELEASE_ACTIONS.formal,
      line: approval.line,
      targetName: tagName,
      approvalId: approval.approvalId,
      candidateTag: `candidate-amd64-${version}-${runDate}-${commit.slice(0, 7)}`,
      runDate,
      reason: "approved formal release tag"
    });
  }

  return baseResult({
    route: "rejected",
    purpose: "unsupported-event",
    gitSha: SHA40_RE.test(sha) ? sha : null,
    reason: `event ${JSON.stringify(eventName)} has no release write permission`
  });
}

export function verifyReleaseApproval(input) {
  const {
    repository,
    action,
    version,
    commit,
    line,
    targetName,
    tag = "",
    repoRoot,
    approvalRecords,
    now = new Date().toISOString(),
    git: injectedGit
  } = input ?? {};
  if (!repoRoot) throw new Error("repoRoot is required");
  requireString(repository, "repository", /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  if (!Object.values(RELEASE_ACTIONS).includes(action)) throw new Error(`unknown release action ${JSON.stringify(action)}`);
  requireString(version, "version", PRODUCT_VERSION_RE);
  requireString(commit, "commit", SHA40_RE);
  requireString(line, "line", LINE_RE);
  requireString(targetName, "targetName", /^[A-Za-z0-9._-]+$/);
  const git = normalizeGit(injectedGit);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error("now must be an ISO timestamp");
  const head = git.head(repoRoot);
  if (head !== commit) throw new Error(`checked-out commit ${head} does not match approved commit ${commit}`);
  if (action === RELEASE_ACTIONS.formal) {
    if (targetName !== `v${version}`) throw new Error(`formal release target must be v${version}`);
    if (!tag) throw new Error("formal release verification requires the annotated tag name");
    const tagFacts = git.tagInfo(repoRoot, tag);
    if (!tagFacts?.exists) throw new Error(`release tag ${tag} does not exist locally`);
    if (tagFacts.objectType !== "tag") throw new Error(`release tag ${tag} must be annotated`);
    if (tagFacts.commit !== commit) throw new Error(`release tag ${tag} does not point at approved commit ${commit}`);
    if (tag !== targetName) throw new Error(`tag ${tag} does not match approved target ${targetName}`);
  }
  const doc = validateApprovalDocument(approvalRecords);
  const { approval } = verifyApprovalAndOnboarding({
    doc,
    repository,
    action,
    version,
    commit,
    line,
    targetName,
    nowMs,
    repoRoot,
    git
  });
  return { ok: true, approvalId: approval.approvalId, action, version, commit, line: approval.line, targetName };
}

function parseArgs(argv, specification, { allowBoolean = [] } = {}) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new Error(`unexpected argument ${JSON.stringify(token)}`);
    const key = token.slice(2);
    if (!specification.includes(key)) throw new Error(`unknown option --${key}`);
    if (allowBoolean.includes(key)) {
      result[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} requires a value`);
    result[key] = value;
    index++;
  }
  return result;
}

function writeOutput(result, outPath) {
  const body = `${JSON.stringify(result, null, 2)}\n`;
  if (outPath) {
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    writeFileSync(outPath, body);
  }
  process.stdout.write(body);
}

function writeGithubOutput(result, outputPath) {
  if (!outputPath) return;
  const values = {
    route: result.route,
    allowed_write: String(result.allowedWrite),
    version: result.productVersion ?? "",
    git_sha: result.gitSha ?? "",
    purpose: result.purpose ?? "",
    line: result.line ?? "",
    target_name: result.targetName ?? "",
    approval_id: result.approvalId ?? "",
    candidate_tag: result.candidateTag ?? "",
    run_date: result.runDate ?? ""
  };
  const lines = Object.entries(values)
    .map(([key, value]) => `${key}=${String(value).replace(/[\r\n]/g, " ")}\n`)
    .join("");
  appendFileSync(outputPath, lines);
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const approvalRecords = process.env[APPROVAL_ENV];
  if (command === "digests") {
    const args = parseArgs(rest, ["repo-root"]);
    const repoRoot = path.resolve(args["repo-root"] ?? process.cwd());
    const digests = computeTrustedDigests(repoRoot);
    writeOutput({ schemaVersion: 1, repoRoot, ...digests });
    return 0;
  }
  if (command === "classify") {
    const args = parseArgs(rest, [
      "repository", "event", "ref", "ref-type", "sha", "mode", "target-input",
      "run-created-at", "repo-root", "now", "out"
    ]);
    for (const required of ["repository", "event"]) {
      if (!args[required]) throw new Error(`--${required} is required`);
    }
    const result = classifyRelease({
      repository: args.repository,
      eventName: args.event,
      ref: args.ref ?? "",
      refType: args["ref-type"] ?? "",
      sha: args.sha ?? "",
      mode: args.mode ?? "",
      releaseTagInput: args["target-input"] ?? "",
      runCreatedAt: args["run-created-at"] ?? "",
      repoRoot: path.resolve(args["repo-root"] ?? process.cwd()),
      approvalRecords,
      now: args.now ?? new Date().toISOString()
    });
    writeOutput(result, args.out);
    writeGithubOutput(result, process.env.GITHUB_OUTPUT);
    return 0;
  }
  if (command === "verify") {
    const args = parseArgs(rest, [
      "repository", "action", "version", "commit", "line", "target-name", "tag",
      "repo-root", "now", "out"
    ]);
    for (const required of ["repository", "action", "version", "commit", "line", "target-name"]) {
      if (!args[required]) throw new Error(`--${required} is required`);
    }
    const result = verifyReleaseApproval({
      repository: args.repository,
      action: args.action,
      version: args.version,
      commit: args.commit,
      line: args.line,
      targetName: args["target-name"],
      tag: args.tag ?? "",
      repoRoot: path.resolve(args["repo-root"] ?? process.cwd()),
      approvalRecords,
      now: args.now ?? new Date().toISOString()
    });
    writeOutput(result, args.out);
    return 0;
  }
  throw new Error("usage: release-admission.mjs <classify|verify|digests> [options]");
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`[release-admission] FAIL: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
