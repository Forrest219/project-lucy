// Only the GitHub review API can supply approvals. Evidence in the PR is input,
// never an authorization. The reviewer must approve the actual head and base.
import { compareMetric } from "./mip-pair.mjs";
import { createHash } from "node:crypto";

const sha = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const named = value => typeof value === "string" && value.trim().length > 0;
const proxy = "webui/server/proxy/mcp-proxy.ts";

export function reviewedIsolation(pr, files, evidence, reviews, trusted, now = Date.now()) {
  if (!sha.test(pr?.head?.sha) || !sha.test(pr?.base?.sha) || !named(pr?.user?.login)) return false;
  if (!files.includes(proxy) || files.some(f => f && f !== proxy &&
      !/^docs\/.+\.(md|json|jsonl)$/.test(f) && !/^webui\/server\/.+\.test\.ts$/.test(f))) return false;
  let proof;
  try { proof = JSON.parse(evidence); } catch { return false; }
  if (!proof || typeof proof !== "object") return false;
  if (proof.base !== pr.base.sha || proof.file !== proxy || proof.sharedImpact !== false ||
      !named(proof.branch) || !named(proof.reason) || !Array.isArray(proof.controls) ||
      !["matched", "unmatched", "denied", "recovered"].every(kind =>
        proof.controls.some(c => c?.kind === kind)) ||
      !proof.controls.every(c => c && named(c.scenario) && named(c.runId) && digest.test(c.attemptsSha256) &&
        c.correct === true && c.regression === false &&
        [c.controlMs, c.candidateMs].every(t => Number.isFinite(t) && t > 0))) return false;
  const marker = "MIP-ISOLATED " + pr.base.sha + " " + createHash("sha256").update(evidence).digest("hex");
  return approved(pr, reviews, trusted, now).some(r => r.body?.split(/\r?\n/).includes(marker));
}

function approved(pr, reviews, trusted, now) {
  if (!named(pr?.user?.login) || !sha.test(pr.head?.sha) || !sha.test(pr.base?.sha)) return [];
  const latest = new Map();
  for (const review of reviews) {
    const login = review.user?.login;
    if (!trusted.includes(login) || login === pr.user.login || review.user.type !== "User" ||
        review.state === "COMMENTED" || review.state === "PENDING") continue;
    if (!latest.has(login) || latest.get(login).id < review.id) latest.set(login, review);
  }
  return [...latest.values()].filter(r => {
    const age = now - Date.parse(r.submitted_at);
    return r.state === "APPROVED" && r.commit_id === pr.head.sha && age >= 0 &&
      age < 7 * 86400000;
  });
}

// A reviewer may submit a single-metric assessment directly on a frozen head.
// It can separate an issue in the incremental report, never waive a new failure.
export function reviewedPairs(pr, files, reviews, trusted, now = Date.now()) {
  const results = [];
  for (const review of approved(pr, reviews, trusted, now)) {
    for (const line of (review.body ?? "").split(/\r?\n/)) {
      if (!line.startsWith("MIP-ATTRIBUTION ")) continue;
      const group = JSON.parse(line.slice("MIP-ATTRIBUTION ".length));
      if (group.base !== pr.base.sha || group.head !== pr.head.sha || !files.includes(group.affectedFile)) continue;
      const assessment = compareMetric(group);
      const { issue, owner, retest, cause, releaseImpact, affectedFile } = group;
      if (assessment.status === "REVIEW_REQUIRED" && [issue, owner, retest, cause, releaseImpact, affectedFile].every(named)
          && group.unrelated === true && group.commitmentBreached === false) {
        assessment.status = "EXISTING";
      }
      results.push({ ...assessment, reviewer: review.user.login, reviewId: review.id, issue });
    }
  }
  return results;
}

export async function loadReviews(payload, files, read, env = process.env) {
  const trusted = (env.MIP_REVIEWERS ?? "").split(",").map(s => s.trim()).filter(Boolean);
  const reports = files.filter(f => /^docs\/qa\/uat\/suites\/[\w-]+\/runs\/[\w.-]+\/mip-isolation\.json$/.test(f));
  if (!trusted.length || !env.GH_TOKEN) return {};
  const pr = payload.pull_request;
  try {
    const response = await fetch("https://api.github.com/repos/" + env.GITHUB_REPOSITORY +
      "/pulls/" + pr.number + "/reviews?per_page=100", {
      headers: { Authorization: "Bearer " + env.GH_TOKEN }, redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (!response.ok || response.headers.get("link")?.includes('rel="next"')) return {};
    const reviews = await response.json();
    const pairs = reviewedPairs(pr, files, reviews, trusted);
    const isolated = reports.length === 1 && reviewedIsolation(pr, files, read(pr.head.sha, reports[0]), reviews, trusted);
    return { pairs, isolated };
  } catch {
    return {};
  }
}
