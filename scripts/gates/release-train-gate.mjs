#!/usr/bin/env node
// PR Release Train Gate — enforces version-train merge boundaries on `main`.
// Contract: docs/governance/DEVELOPMENT.md#release-train-gate
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const SEMVER_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
export const TRAIN_LABEL_RE = /^train:(v\d+\.\d+\.\d+)$/;
export const FLAG_BODY_RE = /^\s*Flag\s*:\s*[A-Za-z0-9_.-]+\s*=\s*(?:false|off|0)\b/mi;

export const CONTROL_PLANE_FILES = new Set([
  ".github/CODEOWNERS",
  ".github/release-train.json",
  ".github/workflows/release-train-gate.yml",
  "scripts/gates/release-train-gate.mjs",
]);

export const CONTROL_PLANE_COMPANION_FILES = new Set([
  "scripts/gates/release-train-gate.test.mjs",
  "scripts/gates/root-test-registry.json",
]);

export function parseSemver(version) {
  if (typeof version !== "string") return null;
  const match = SEMVER_RE.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Aligned with scripts/gates/ci-scope.mjs: docs/SYSTEM_HANDBOOK.md is runtime-consumed
// and must never bypass the release train gate as docs-only.
export function isDocsOnlyPath(file) {
  if (
    typeof file !== "string" ||
    /[\\%\x00-\x1f\x7f\uFFFD]/u.test(file) ||
    file.split("/").some((part) => !part || part.startsWith("."))
  ) {
    return false;
  }
  if (file === "docs/SYSTEM_HANDBOOK.md") return false;
  return (
    /^docs\/.+\.md$/.test(file) ||
    file === "docs/qa/uat/suite-faces.json" ||
    file === "README.md" ||
    file === "AGENTS.md"
  );
}

// Parse `git diff --raw --no-abbrev -z --no-renames` so quoted/non-ASCII paths,
// renames, symlinks, submodules, and mode changes cannot bypass docs-only checks.
export function parseRawDiff(raw) {
  if (!raw) return { paths: [], hasNonRegular: false };
  const entries = raw.split("\0");
  if (entries.pop() !== "" || entries.length % 2 !== 0) {
    throw new Error("Malformed Git raw diff output");
  }
  const paths = [];
  let hasNonRegular = false;
  for (let i = 0; i < entries.length; i += 2) {
    const meta = entries[i];
    const filePath = entries[i + 1];
    if (!/^:(?:100644|000000) (?:100644|000000) [a-f0-9]+ [a-f0-9]+ [AMD]$/.test(meta)) {
      hasNonRegular = true;
    }
    if (filePath) paths.push(filePath);
  }
  return { paths, hasNonRegular };
}

export function diffChangedFiles(baseRef, headRef, cwd = process.cwd()) {
  const raw = execFileSync(
    "git",
    [
      "diff",
      "--raw",
      "--no-abbrev",
      "-z",
      "--no-renames",
      "--no-ext-diff",
      "--ignore-submodules=none",
      `${baseRef}...${headRef}`,
      "--",
    ],
    { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return parseRawDiff(raw);
}

export function resolveLiveBaseRef(fallbackBaseSha, cwd = process.cwd()) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "refs/remotes/origin/main"], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const sha = execFileSync("git", ["rev-parse", "refs/remotes/origin/main"], {
      cwd,
      encoding: "utf8",
    }).trim();
    return { ref: "refs/remotes/origin/main", label: `origin/main (${sha.slice(0, 12)})` };
  } catch {
    return {
      ref: fallbackBaseSha,
      label: `base (${String(fallbackBaseSha || "unknown").slice(0, 12)})`,
    };
  }
}

export function loadTrainConfig({ baseRef, baseLabel, cwd = process.cwd() }) {
  try {
    const raw = execFileSync("git", ["show", `${baseRef}:.github/release-train.json`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { config: JSON.parse(raw), configSource: baseLabel };
  } catch (baseErr) {
    const localPath = path.join(cwd, ".github/release-train.json");
    if (!existsSync(localPath)) {
      throw new Error(
        `Missing .github/release-train.json on both ${baseLabel} and PR head (${baseErr.message}).`,
      );
    }
    const raw = readFileSync(localPath, "utf8");
    return { config: JSON.parse(raw), configSource: "PR head (bootstrap)" };
  }
}

export function evaluatePolicy({
  config,
  configSource = "unknown",
  labels = [],
  prBody = "",
  changedFiles = [],
  hasNonRegular = false,
  scopeDocExists = null,
}) {
  const openTrain = config?.openTrain;
  const openVer = parseSemver(openTrain);
  if (!openVer) {
    return {
      ok: false,
      reason: `Invalid openTrain "${openTrain}" in .github/release-train.json (expected vX.Y.Z).`,
      details: [`**Config source**: \`${configSource}\``],
      warnings: [],
    };
  }

  const freezeMode = Boolean(config.freezeMode);
  const allowFlaggedFutureTrains = Boolean(config.allowFlaggedFutureTrains);
  const allowDocsOnly = Boolean(config.allowDocsOnly);
  const labelSet = new Set(labels);
  const body = typeof prBody === "string" ? prBody : "";
  const warnings = [];

  const details = [
    `**Config source**: \`${configSource}\``,
    `**openTrain**: \`${openTrain}\` | **freezeMode**: \`${freezeMode}\` | **allowFlaggedFutureTrains**: \`${allowFlaggedFutureTrains}\` | **allowDocsOnly**: \`${allowDocsOnly}\``,
    `**PR labels**: ${labels.length ? labels.map((l) => `\`${l}\``).join(", ") : "(none)"}`,
  ];

  // 1. Manual hold brake always wins.
  if (labelSet.has("hold") || labelSet.has("do-not-merge")) {
    return { ok: false, reason: "PR carries `hold` / `do-not-merge` label.", details, warnings };
  }

  // 2. Control-plane isolation: prevent business/product PRs from sneaking in train-gate edits.
  const touchedControlPlane = changedFiles.filter((file) => CONTROL_PLANE_FILES.has(file));
  if (touchedControlPlane.length > 0) {
    const disallowedMixed = changedFiles.filter(
      (file) =>
        !CONTROL_PLANE_FILES.has(file) &&
        !CONTROL_PLANE_COMPANION_FILES.has(file) &&
        !isDocsOnlyPath(file),
    );
    if (disallowedMixed.length > 0) {
      return {
        ok: false,
        reason:
          "Release Train control-plane files cannot be mixed with product/application code in the same PR. Split control-plane changes into a dedicated PR.",
        details: [
          ...details,
          `**Control-plane files**: ${touchedControlPlane.map((f) => `\`${f}\``).join(", ")}`,
          `**Mixed non-control-plane files**: ${disallowedMixed.slice(0, 5).map((f) => `\`${f}\``).join(", ")}${disallowedMixed.length > 5 ? ` (+${disallowedMixed.length - 5} more)` : ""}`,
        ],
        warnings,
      };
    }
  }

  // 3. Docs-only exemption (strictly aligned with ci-scope.mjs; excludes docs/SYSTEM_HANDBOOK.md).
  const isDocsOnly =
    !hasNonRegular &&
    changedFiles.length > 0 &&
    changedFiles.every((file) => isDocsOnlyPath(file));
  if (allowDocsOnly && isDocsOnly) {
    return {
      ok: true,
      reason: `Docs-only PR (${changedFiles.length} file(s)) exempt from train gate.`,
      details,
      warnings,
    };
  }

  // 4. Exactly one `train:vX.Y.Z` label required.
  const trainMatches = labels
    .map((name) => ({ name, match: TRAIN_LABEL_RE.exec(name) }))
    .filter((item) => item.match !== null);

  if (trainMatches.length === 0) {
    return {
      ok: false,
      reason: `Missing target train label. Add exactly one \`train:vX.Y.Z\` label (current open train: \`train:${openTrain}\`).`,
      details,
      warnings,
    };
  }
  if (trainMatches.length > 1) {
    return {
      ok: false,
      reason: `Multiple train labels found (${trainMatches.map((m) => m.name).join(", ")}). Keep exactly one.`,
      details,
      warnings,
    };
  }

  const prTrain = trainMatches[0].match[1];
  const prVer = parseSemver(prTrain);
  const cmp = compareSemver(prVer, openVer);

  if (typeof scopeDocExists === "function" && !scopeDocExists(prTrain)) {
    warnings.push(
      `No release scope document found at \`docs/releases/${prTrain}-scope.md\`; double-check that \`train:${prTrain}\` is not a typo.`,
    );
  }

  // 5. Past train: closed on `main`.
  if (cmp < 0) {
    return {
      ok: false,
      reason: `Target train \`${prTrain}\` is older than current openTrain \`${openTrain}\`. Retarget to \`release/X.Y\` or update the train label.`,
      details,
      warnings,
    };
  }

  // 6. Current open train.
  if (cmp === 0) {
    if (!freezeMode) {
      return {
        ok: true,
        reason: `PR targets current openTrain \`${openTrain}\`.`,
        details,
        warnings,
      };
    }
    if (labelSet.has("release-blocker")) {
      return {
        ok: true,
        reason: `PR targets frozen train \`${openTrain}\` with \`release-blocker\` label.`,
        details,
        warnings,
      };
    }
    return {
      ok: false,
      reason: `Train \`${openTrain}\` is in freezeMode; only PRs with \`release-blocker\` may merge.`,
      details,
      warnings,
    };
  }

  // 7. Future train (`prVer > openVer`).
  if (freezeMode) {
    return {
      ok: false,
      reason: `Train \`${openTrain}\` is in freezeMode; future-train PR \`${prTrain}\` (including \`flag-gated\`) is blocked until unfreeze.`,
      details,
      warnings,
    };
  }

  if (allowFlaggedFutureTrains && labelSet.has("flag-gated")) {
    if (FLAG_BODY_RE.test(body)) {
      return {
        ok: true,
        reason: `Future train \`${prTrain}\` PR allowed via \`flag-gated\` + default-off Flag declaration in PR body.`,
        details,
        warnings,
      };
    }
    return {
      ok: false,
      reason: `PR has \`flag-gated\` label for future train \`${prTrain}\`, but PR body is missing a default-off \`Flag: <key>=false\` line (e.g. \`Flag: my_feature=false\`).`,
      details,
      warnings,
    };
  }

  return {
    ok: false,
    reason: `PR targets future train \`${prTrain}\`, while \`main\` is currently open for \`${openTrain}\`. Wait for train switch (or cut \`release/X.Y\`), or request owner-approved \`flag-gated\` exemption.`,
    details,
    warnings,
  };
}

function writeSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, `${lines.join("\n")}\n`);
  }
}

function emitResult(result) {
  for (const warning of result.warnings || []) {
    console.warn(`::warning::${warning}`);
  }
  if (result.ok) {
    console.log(`Release Train Gate passed: ${result.reason}`);
    writeSummary([
      "### Release Train Gate: PASSED",
      "",
      `- **Result**: ${result.reason}`,
      ...result.details.map((line) => `- ${line}`),
      ...(result.warnings || []).map((w) => `- **Warning**: ${w}`),
    ]);
    process.exit(0);
  }
  console.error(`::error::Release Train Gate blocked: ${result.reason}`);
  writeSummary([
    "### Release Train Gate: BLOCKED",
    "",
    `- **Reason**: ${result.reason}`,
    ...result.details.map((line) => `- ${line}`),
    ...(result.warnings || []).map((w) => `- **Warning**: ${w}`),
  ]);
  process.exit(1);
}

function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    emitResult({ ok: false, reason: "GITHUB_EVENT_PATH is not set.", details: [], warnings: [] });
  }
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  const pr = event.pull_request;
  if (!pr) {
    emitResult({
      ok: false,
      reason: "Missing pull_request payload in GitHub event.",
      details: [],
      warnings: [],
    });
  }
  const fallbackBaseSha = pr.base?.sha;
  const headSha = pr.head?.sha;
  if (!fallbackBaseSha || !headSha) {
    emitResult({
      ok: false,
      reason: "Missing pull_request base/head SHA.",
      details: [],
      warnings: [],
    });
  }

  const cwd = process.cwd();
  const { ref: baseRef, label: baseLabel } = resolveLiveBaseRef(fallbackBaseSha, cwd);

  let loaded;
  try {
    loaded = loadTrainConfig({ baseRef, baseLabel, cwd });
  } catch (err) {
    emitResult({ ok: false, reason: err.message, details: [], warnings: [] });
  }

  let diff;
  try {
    diff = diffChangedFiles(baseRef, headSha, cwd);
  } catch (err) {
    emitResult({
      ok: false,
      reason: `Failed to compute PR changed files against ${baseLabel}: ${err.message}`,
      details: [],
      warnings: [],
    });
  }

  const labels = (pr.labels || []).map((l) => l.name);
  const prBody = typeof pr.body === "string" ? pr.body : "";
  const result = evaluatePolicy({
    config: loaded.config,
    configSource: loaded.configSource,
    labels,
    prBody,
    changedFiles: diff.paths,
    hasNonRegular: diff.hasNonRegular,
    scopeDocExists: (train) => existsSync(path.join(cwd, `docs/releases/${train}-scope.md`)),
  });
  emitResult(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
