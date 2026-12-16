// P1-78. Screen known shared paths. Reviewers must also flag semantic changes
// (including a new performance contract) outside those paths.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const proxy = "webui/server/proxy/mcp-proxy.ts";
const hotPaths = [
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

// This file also contains unrelated argument parsing and tool copy. Inspect
// additions AND deletions (zero context) instead of charging every edit.
function touchesProxyRuntime(patch) {
  return patch.split("\n").some((line) =>
    /^[+-]/.test(line) && !/^(?:\+\+\+|---) /.test(line)
    && /cache|concurr|dispatch|admission|execut|authoriz|authenticat|acl\b|row[_-]?policy|policySnapshot|permission|accessScope|grant|budget|semaphore|queue|upstream|scheduler|pool|fetch\(|Promise\.all/i.test(line));
}

export function mipDecision(event, payload, diff) {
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
  if (files.includes(proxy) && touchesProxyRuntime(diff(base, ["-U0"], [proxy]))) {
    return [true, "shared proxy logic"];
  }
  return [false, "no known high-risk change"];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_OUTPUT } = process.env;
  const payload = JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8"));
  const [required, reason] = mipDecision(GITHUB_EVENT_NAME, payload, (base, options, paths = []) =>
    execFileSync("git", ["diff", ...options, base, "HEAD", "--", ...paths], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  console.log(`MIP PR: ${required ? "required" : "not selected"} (${reason}). This decision is not performance evidence.`);
  appendFileSync(GITHUB_OUTPUT, `required=${required}\n`);
}
