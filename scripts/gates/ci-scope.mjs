#!/usr/bin/env node
// REQ-0274. Only explicitly classified paths may reduce daily CI coverage.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const tiers = ["docs", "ui", "runtime", "full"];
const checks = {
  docs: ["spec-checks", "spec-and-webui", "mcp-inquiry-performance-pr"],
  ui: ["vitest", "webui-typecheck", "webui-pr-smoke"],
  runtime: ["docker-smoke", "demo-db-smoke", "postgres-demo-db-smoke", "event-loop-gate", "headless-config"],
  full: ["workflow-contracts", "k8s-static", "k8s-upgrade-gate", "business-eval-catalog", "ktx-diff-audit"],
};

export function selectedJobs(tier) {
  if (!tiers.includes(tier)) throw new Error("Unknown CI tier");
  return tiers.slice(0, tiers.indexOf(tier) + 1).flatMap(key => checks[key]);
}

// Keep the existing lightweight matrix for UI and documentation receipts.
export function vitestShards(tier) {
  if (!tiers.includes(tier)) throw new Error("Unknown CI tier");
  return tier === "runtime" || tier === "full" ? [1, 2, 3, 4] : [1, 2, 3];
}

export function pathTier(file) {
  if (typeof file !== "string" || /[\\%\x00-\x1f\x7f\uFFFD]/u.test(file) ||
      file.split("/").some(part => !part || part.startsWith("."))) return "full";
  // The product serves the handbook at runtime. Exercise its server and UI contracts.
  if (file === "docs/SYSTEM_HANDBOOK.md") return "runtime";
  if (/^docs\/.+\.md$/.test(file) || file === "docs/qa/uat/suite-faces.json" ||
      file === "CHANGELOG.md" || file === "docs/governance/alignment-legacy.json" ||
      file === "README.md" || file === "AGENTS.md") return "docs";
  if (/^webui\/src\/.+\.(?:tsx?|css)$/.test(file)) {
    if (/(?:auth|access|permission|role|grant|login|security|session|token|acl|policy|apiClient)/i.test(file)) return "full";
    return "ui";
  }
  // Only known leaf modules. New server paths, shared runtime and storage stay full.
  if (/^webui\/server\/(?:__tests__\/)?(?:branding|help|help-pages|markdown-frontmatter|image-raster|completion|connection-errors|content-layout|wiki-hash|wiki-key|metric-checks|display-http|display-revisions|model|response-compression)(?:\.test)?\.ts$/.test(file)) return "runtime";
  return "full";
}

export function classify(paths) {
  if (!Array.isArray(paths) || paths.length === 0) return { tier: "full" };
  let rank = 0;
  for (const file of paths) rank = Math.max(rank, tiers.indexOf(pathTier(file)));
  return { tier: tiers[rank] };
}

// Disable rename detection so both paths count. Reject symlinks, submodules,
// executables, type changes and malformed raw records even under docs/.
export function inspectDiff(base, cwd, head = "HEAD") {
  const raw = execFileSync("git", ["diff", "--raw", "--no-abbrev", "-z", "--no-renames", "--no-ext-diff",
    "--ignore-submodules=none", base, head, "--"], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const entries = raw.split("\0");
  if (entries.pop() !== "" || entries.length % 2) throw new Error("Malformed Git diff");
  const paths = [];
  const nonRegular = [];
  for (let i = 0; i < entries.length; i += 2) {
    if (!/^:(?:100644|000000) (?:100644|000000) [a-f0-9]+ [a-f0-9]+ [AMD]$/.test(entries[i])) nonRegular.push(entries[i + 1]);
    paths.push(entries[i + 1]);
  }
  return { paths, nonRegular };
}

export function diffPaths(base, cwd) {
  const { paths, nonRegular } = inspectDiff(base, cwd);
  return nonRegular.length ? [] : paths;
}

export function decide(event, payload, diff = diffPaths) {
  const pr = payload.pull_request;
  if (event === "pull_request" && pr?.labels?.some(label => label.name === "ci-full"))
    return { tier: "full", reason: "ci-full label" };
  const base = event === "pull_request" ? pr?.base?.sha : event === "push" ? payload.before : null;
  if (!/^[a-f0-9]{40}$/.test(base ?? "") || /^0+$/.test(base))
    return { tier: "full", reason: "unconditional run or unknown base" };
  const paths = diff(base);
  const { tier } = classify(paths);
  return { tier, reason: paths.length ? "highest risk across " + paths.length + " changed paths" : "empty or non-regular diff" };
}

export function verify(needs) {
  const { tier, selected } = needs["ci-scope"].outputs;
  const expected = selectedJobs(tier);
  if (JSON.stringify(expected) !== selected) throw new Error("CI scope does not match tier");
  for (const job of selectedJobs("full")) {
    if (job === "vitest" || selectedJobs("docs").includes(job)) continue;
    const requiredOutcome = expected.includes(job) ? "success" : "skipped";
    if (needs[job]?.outputs?.outcome !== requiredOutcome)
      throw new Error("Missing or inconsistent execution receipt: " + job);
  }
  const mip = needs["mcp-inquiry-performance-pr"]?.outputs;
  if (!["true", "false"].includes(mip?.required) || mip.outcome !== (mip.required === "true" ? "success" : "skipped"))
    throw new Error("Missing or inconsistent MIP execution receipt");
  const shards = vitestShards(tier);
  if (needs["ci-scope"].outputs.shards !== JSON.stringify(shards)) throw new Error("Invalid shard plan");
  const receipts = needs.vitest?.outputs ?? {};
  for (const i of shards) {
    if (receipts["shard" + i] !== tier) throw new Error("Invalid partition receipt: " + i);
  }
  if (shards.length === 3 && receipts.shard4) {
    throw new Error("Unexpected partition receipt: 4");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--verify") {
    verify(JSON.parse(process.env.NEEDS_JSON));
    process.exit(0);
  }
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const { tier, reason } = decide(GITHUB_EVENT_NAME, JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8")));
  const selected = selectedJobs(tier);
  const excluded = selectedJobs("full").filter(name => !selected.includes(name));
  const shards = vitestShards(tier);
  const report = [
    "### Lucy CI · " + tier + " (" + reason + ")",
    "Vitest partitions: " + shards.length + (tier === "docs" ? " (exempt)" : ""),
    "Selected: " + selected.join(", "),
    "Out of scope (no test evidence): " + (excluded.join(", ") || "none"),
    "MIP performs its own risk decision. Use ci-full to expand daily checks.",
  ].join("\n\n") + "\n";
  console.log(report);
  appendFileSync(GITHUB_OUTPUT, "tier=" + tier + "\nselected=" + JSON.stringify(selected) + "\nshards=" + JSON.stringify(shards) + "\n");
  appendFileSync(GITHUB_STEP_SUMMARY, report);
}
