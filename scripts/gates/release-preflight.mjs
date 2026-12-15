// Read-only operator check. An Actions contents:read token cannot list runners.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const labels = ["self-hosted", "lucy-protected", "linux", "amd64"];

export function runnerState(pages) {
  if (!Array.isArray(pages) || !pages.length) return "UNKNOWN";
  const runners = pages.flatMap(page => page?.runners);
  if (pages.some(p => p?.total_count !== runners.length || !Array.isArray(p.runners)) ||
      runners.some(r => !Number.isInteger(r?.id) || !Array.isArray(r.labels)) ||
      new Set(runners.map(r => r.id)).size !== runners.length) return "UNKNOWN";
  const matching = runners.filter(r => labels.every(label =>
    r.labels.some(item => item.name.toLowerCase() === label)));
  if (!matching.length) return "MISSING";
  const online = matching.filter(r => r.status === "online");
  if (online.some(r => r.busy === false)) return "IDLE";
  if (online.some(r => r.busy === true)) return "BUSY";
  return matching.every(r => r.status === "offline") ? "OFFLINE" : "UNKNOWN";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let state = "UNKNOWN";
  try {
    const pages = execFileSync("gh", ["api", "--paginate", "--slurp",
      "repos/{owner}/{repo}/actions/runners?per_page=100"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000 });
    state = runnerState(JSON.parse(pages));
  } catch {
    console.error("Runner inventory unavailable. Check gh access and organization runner groups.");
  }
  const baseline = existsSync(new URL("../../docs/qa/uat/suites/mcp-inquiry-performance/baselines/LATEST.json", import.meta.url));
  console.log("Protected runner:", state, labels.join(","));
  console.log("MIP baseline pointer:", baseline ? "PRESENT (acceptance unverified)" : "MISSING (check D22 waiver)");
  console.log("Confirm workflow access to the runner group separately. This check cannot authorize release.");
  if (state !== "IDLE" || !baseline) process.exitCode = 1;
}
