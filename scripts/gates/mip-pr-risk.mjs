// P1-78. Screen known shared paths. Reviewers must also flag semantic changes
// (including a new performance contract) outside those paths.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { loadReviews } from "./mip-review.mjs";
import { pathToFileURL } from "node:url";

const proxy = "webui/server/proxy/mcp-proxy.ts";
const hotPaths = [
  /^docs\/qa\/uat\/suites\/mcp-inquiry-performance\/baselines\/pr\//,
  /^examples\/docker-demo\/mysql\/01-init\.sql$/,
  /^webui\/server\/security\/response-commit\.ts$/,
  /^webui\/server\/proxy\/(?:acl|admission|authorization-barrier|identity|field-exposure|row-policy|query-guard|policy-snapshot|policy-warmup|question-budget-lifecycle|upstream-session|inquiry-capture|audit)\.ts$/,
  /^webui\/server\/runtime\/(?:mcp-|shared-priority-scheduler|heavy-work-capacity|split-runtime-gate|workload-class)/,
  /^webui\/server\/(?:ktx-runtime|mcp-runtime-state)\.ts$/,
  /^webui\/server\/.*(?:cache|concurrency|scheduler|execution-engine|connection-pool|circuit-breaker|admission|authorization|[-/]acl)\b/,
  /^scripts\/uat\/(?:lib\/)?mcp-inquiry-performance/,
  /^scripts\/runtime\/patch-ktx-/,
  /^scripts\/e2e\/(?:contracts\/|lib\/|run-)mcp-inquiry-performance/,
];

function isHotPath(file) {
  if (/(?:^|\/)(?:__tests__|fixtures)\/|\.(?:test|spec)\.|\.md$/i.test(file)) return false;
  return hotPaths.some((pattern) => pattern.test(file));
}

export function mipDecision(event, payload, diff, isolated = false) {
  if (event === "schedule") return [false, "nightly uses its own workflow"];
  if (event === "workflow_dispatch") return [payload.inputs?.mip_required === "true", "manual selection"];
  if (event === "pull_request" && payload.pull_request?.labels?.some((label) => label.name === "mip-required")) {
    return [true, "mip-required label"];
  }
  const base = event === "pull_request" ? payload.pull_request?.base?.sha : event === "push" ? payload.before : null;
  if (!/^[0-9a-f]{40}$/.test(base ?? "") || /^0+$/.test(base)) return [true, "unknown base"];
  // HEAD is the checked-out merge commit for pull_request, the new tip for push.
  // Disable rename detection so moving a hot file also checks the deleted path.
  const files = diff(base, ["--name-only", "-z", "--no-renames"]).split("\0");
  if (files.some(isHotPath)) return [true, "shared runtime or MIP contract"];
  if (files.includes(proxy)) {
    const patch = diff(base, ["-U0"], [proxy]);
    if (!patch.trim() || /^(Binary files|GIT binary patch|.*mode 120000)/m.test(patch)) return [true, "unknown proxy diff"];
    const changed = patch.split("\n").filter(s => /^[+-]/.test(s) && !/^(?:\+\+\+|---) /.test(s));
    // Even an approved isolation record cannot exclude an edit of shared controls.
    if (changed.some(s => /authoriz|authenticat|acl\b|grant|permission|policy|budget|admission|scheduler|cache|semaphore|pool|concurr|queue|upstream|accessScope|Promise\.all/i.test(s))) {
      return [true, "shared proxy controls"];
    }
    if (changed.some(s => /dispatch|execut|fetch\s*\(|\bawait\b|\.query\s*\(/i.test(s))) {
      return event === "pull_request" && isolated
        ? [false, "reviewed proxy isolation, local evidence required"]
        : [true, "shared proxy logic"];
    }
  }
  return [false, "no known high-risk change"];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_OUTPUT } = process.env;
  const payload = JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8"));
  const diff = (base, options, paths = []) =>
    execFileSync("git", ["diff", ...options, base, "HEAD", "--", ...paths], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  let [required, reason] = mipDecision(GITHUB_EVENT_NAME, payload, diff);
  if (GITHUB_EVENT_NAME === "pull_request" && required && process.env.MIP_REVIEWERS && reason !== "unknown base") {
    const files = diff(payload.pull_request.base.sha, ["--name-only", "-z", "--no-renames"]).split("\0");
    const verified = await loadReviews(payload, files, (head, file) =>
      execFileSync("git", ["show", head + ":" + file], { encoding: "utf8" }));
    for (const pair of verified.pairs ?? []) console.log("MIP incremental review: " + JSON.stringify(pair));
    if (verified.isolated && !verified.pairs?.length) [required, reason] = mipDecision(GITHUB_EVENT_NAME, payload, diff, true);
  }
  console.log(`MIP PR: ${required ? "required" : "not selected"} (${reason}). This decision is not performance evidence.`);
  appendFileSync(GITHUB_OUTPUT, `required=${required}\n`);
}
