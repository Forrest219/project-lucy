// Contract tests for the CI workflows (Spec v1.1 §1.1, §4.1, §4.2, §5, §6).
//
// These assertions are the machine-checkable form of the workflow contract:
//   - the daily workflow keeps the job ids the branch protection names,
//   - the daily aggregate only reads needs.<job>.result and always runs,
//   - the release workflow no longer has a daily trigger and owns packages:write alone,
//   - the type check (`webui-typecheck`) runs in the daily workflow and is gated by ci-required,
//   - a pull request run and a push run of the same sha never cancel each other.
import { createHash } from "node:crypto";
import { reviewedIsolation, reviewedPairs, loadReviews } from "./mip-review.mjs";
import { compareMetric } from "./mip-pair.mjs";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { REPO_ROOT } from "../e2e/lib/common.mjs";
import { selectedJobs } from "./ci-scope.mjs";
import { mipDecision } from "./mip-pr-risk.mjs";

const readWorkflow = (name) => {
  const text = readFileSync(path.join(REPO_ROOT, ".github/workflows", name), "utf8");
  return { text, workflow: parse(text) };
};

// YAML comments carry the rationale of this split. They must never be mistaken for a
// configuration value, so every raw-text assertion runs against the comment-free text.
const stripYamlComments = (text) =>
  text
    .split("\n")
    .map((line) => {
      if (line.trim().startsWith("#")) return "";
      const index = line.indexOf(" #");
      return index === -1 ? line : line.slice(0, index);
    })
    .join("\n");

const daily = readWorkflow("lucy-ci.yml");
const release = readWorkflow("lucy-release.yml");

const dailyText = stripYamlComments(daily.text);
const releaseText = stripYamlComments(release.text);

const needsOf = (workflow, name) => {
  const needs = workflow.jobs[name]?.needs ?? [];
  return Array.isArray(needs) ? needs : [needs];
};

// The run/uses/env/with body of a job, as one searchable string.
const jobBody = (job) =>
  (job.steps ?? [])
    .map((step) => [step.run ?? "", step.uses ?? "", JSON.stringify(step.env ?? {}), JSON.stringify(step.with ?? {})].join("\n"))
    .join("\n");

const jobRuns = (job) => (job.steps ?? []).map((step) => step.run ?? "").join("\n");

function hookFixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-hook-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const repo = path.join(dir, "repo");
  const remote = path.join(dir, "remote.git");
  const plan = "docs/plans/example.md";
  const env = { ...process.env, LUCY_SKIP_HOOKS: "0" };
  delete env.NODE_TEST_CONTEXT; // Git should launch any hook tests as a fresh test process.
  function git(...args) {
    const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", env });
    assert.ifError(result.error);
    return result;
  }
  function succeed(...args) {
    const result = git(...args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
  }

  for (const subdirectory of [".githooks", "docs/plans", "scripts/gates"]) {
    mkdirSync(path.join(repo, subdirectory), { recursive: true });
  }
  succeed("init", "-q", "--template=", "-b", "main");
  succeed("config", "user.name", "Lucy hook fixture");
  succeed("config", "user.email", "hook-fixture@example.invalid");
  succeed("config", "commit.gpgsign", "false");
  for (const file of [".githooks/pre-commit", ".githooks/pre-push", ".githooks/snapshot.sh", "scripts/gates/run-spec-suite.sh", "scripts/gates/evidence-redaction-gate.mjs"]) {
    copyFileSync(path.join(REPO_ROOT, file), path.join(repo, file));
  }
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({
    scripts: {
      "lint:spec": "node scripts/fixture-check.mjs",
      "lint:spec-docs": "node --version",
      "lint:uat-verdict": "node --version",
      "lint:e2e-ledger": "node --version",
      "lint:uat-anti-greenwash": "node --version",
      "lint:skip-ledger": "node --version"
    }
  }));
  writeFileSync(path.join(repo, "scripts/fixture-check.mjs"), `
    import { existsSync, readFileSync } from "node:fs";
    if (existsSync("unstaged-only.md")) throw new Error("untracked file leaked into gate");
    if (!existsSync("${plan}")) throw new Error("fixture Plan deleted");
    if (readFileSync("${plan}", "utf8").includes("invalid")) throw new Error("fixture Plan invalid");
  `);
  // Exercise the same snapshot check at the two direct Node entry points.
  for (const gate of ["authoring-rules.mjs", "export-ops-authors.mjs"]) {
    writeFileSync(path.join(repo, "scripts/gates", gate), 'import "../fixture-check.mjs";\n');
  }
  const writePlan = (value) => writeFileSync(path.join(repo, plan), value + "\n");
  writePlan("initial");
  succeed("add", ".");
  succeed("-c", "core.hooksPath=/dev/null", "commit", "-qm", "initial");
  succeed("config", "core.hooksPath", ".githooks");
  return { git, plan, remote, repo, succeed, writePlan };
}

describe("repository hooks", () => {
  it("checks a Plan-only commit and deletion against the staged contents", (t) => {
    const { git, plan, repo, succeed, writePlan } = hookFixture(t);

    writePlan("invalid staged");
    succeed("add", plan);
    writePlan("valid working copy");
    const rejected = git("commit", "-m", "invalid");
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /fixture Plan invalid/);
    assert.equal(succeed("show", ":" + plan), "invalid staged");

    writePlan("valid staged");
    succeed("add", plan);
    writePlan("invalid working copy");
    writeFileSync(path.join(repo, "unstaged-only.md"), "present only in the working copy\n");
    succeed("commit", "-m", "valid");
    assert.equal(succeed("show", "HEAD:" + plan), "valid staged");
    assert.equal(readFileSync(path.join(repo, plan), "utf8"), "invalid working copy\n");

    succeed("rm", "--cached", plan);
    const deletion = git("commit", "-m", "delete Plan");
    assert.equal(deletion.status, 1);
    assert.match(deletion.stderr, /fixture Plan deleted/);
  });

  it("checks the pushed branch even when a different branch is checked out", (t) => {
    const { git, plan, remote, succeed, writePlan } = hookFixture(t);
    succeed("init", "--bare", "-q", "--template=", remote);
    succeed("remote", "add", "origin", remote);
    succeed("-c", "core.hooksPath=/dev/null", "push", "-qu", "origin", "main");
    const originalTip = succeed("rev-parse", "HEAD");

    succeed("switch", "-qc", "topic");
    writePlan("invalid outgoing");
    succeed("add", plan);
    succeed("-c", "core.hooksPath=/dev/null", "commit", "-qm", "invalid outgoing");
    succeed("switch", "-q", "main");
    const rejected = git("push", "origin", "topic:main");
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /fixture Plan invalid/);
    assert.match(rejected.stdout, /refs\/heads\/topic -> refs\/heads\/main/);
    assert.equal(succeed("rev-parse", "origin/main"), originalTip);

    succeed("switch", "-q", "topic");
    writePlan("valid outgoing");
    succeed("add", plan);
    succeed("commit", "-qm", "valid outgoing");
    const outgoingTip = succeed("rev-parse", "HEAD");
    succeed("switch", "-q", "main");
    writePlan("invalid working copy");
    succeed("push", "origin", "topic:main");
    assert.equal(succeed("rev-parse", "origin/main"), outgoingTip);
    assert.equal(succeed("rev-parse", "HEAD"), originalTip);
  });

  it("runs the ledger regression when only that test changes in the pushed ref", (t) => {
    const { git, remote, repo, succeed } = hookFixture(t);
    const regression = "scripts/uat/check-e2e-ledger.test.mjs";
    succeed("init", "--bare", "-q", "--template=", remote);
    succeed("remote", "add", "origin", remote);
    succeed("-c", "core.hooksPath=/dev/null", "push", "-qu", "origin", "main");
    const remoteTip = succeed("rev-parse", "origin/main");

    mkdirSync(path.join(repo, "scripts/uat"), { recursive: true });
    writeFileSync(path.join(repo, regression), 'throw new Error("fixture ledger regression failed");\n');
    succeed("add", regression);
    succeed("commit", "-qm", "break ledger regression");
    writeFileSync(path.join(repo, regression), "// Working copy is already fixed.\n");
    const rejected = git("push", "origin", "main");
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stdout + rejected.stderr, /fixture ledger regression failed/);
    assert.equal(succeed("rev-parse", "origin/main"), remoteTip);

    succeed("add", regression);
    succeed("commit", "-qm", "fix ledger regression");
    succeed("push", "origin", "main");
    assert.equal(succeed("rev-parse", "origin/main"), succeed("rev-parse", "HEAD"));
  });
});

// The four checks the branch protection on main currently names. They must keep being produced
// with exactly these names, or the required checks would never report.
const BRANCH_PROTECTION_CHECKS = ["spec-and-webui", "docker-smoke", "k8s-static", "k8s-upgrade-gate"];
const PRESERVED_JOB_IDS = [
  ...BRANCH_PROTECTION_CHECKS,
  "business-eval-catalog",
  "headless-config",
  "demo-db-smoke",
  "postgres-demo-db-smoke",
  "ktx-diff-audit",
];

describe("daily workflow (lucy-ci.yml)", () => {
  it("only gates costly steps; every scope still reports to the strict aggregate", () => {
    const { jobs } = daily.workflow;
    assert.deepEqual(selectedJobs("full").sort(), Object.keys(jobs).filter(k => !["ci-scope", "ci-required"].includes(k)).sort());
    assert.deepEqual(selectedJobs("docs"), ["spec-checks", "spec-and-webui", "mcp-inquiry-performance-pr"]);
    assert.deepEqual(selectedJobs("ui").slice(3), ["vitest", "webui-typecheck", "webui-pr-smoke"]);
    assert.deepEqual(selectedJobs("runtime").slice(6), ["docker-smoke", "demo-db-smoke", "postgres-demo-db-smoke", "event-loop-gate", "headless-config"]);
    for (const name of selectedJobs("full")) {
      if (selectedJobs("docs").includes(name) || name === "vitest") continue;
      const job = jobs[name];
      assert.equal(job.if, undefined, name);
      assert.ok(needsOf(daily.workflow, name).includes("ci-scope"));
      assert.ok(job.env.ACTIVE.includes("contains(fromJSON(needs.ci-scope.outputs.selected), '" + name + "')"));
      assert.equal(job.steps.filter(step => step.id === "required_check" && step.run).length, 1);
      assert.ok(job.outputs.outcome.includes("steps.required_check.outcome"));
      for (const step of job.steps.slice(1)) {
        if (name === "k8s-upgrade-gate" && step.id === "n1_export") {
          assert.equal(step.if, "env.ACTIVE == 'true' && github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'schedule') && steps.n1_restore.outputs.cache-hit != 'true'");
        } else if (name === "k8s-upgrade-gate" && step.id === "n1_save") {
          assert.equal(step.if, "env.ACTIVE == 'true' && steps.n1_export.outputs.ready == 'true'");
        } else {
          assert.match(step.if, /^env\.ACTIVE == 'true'(?: && (?:always\(\)|failure\(\)))?(?: && steps\.evidence_check\.outcome == 'success')?$/, name);
        }
      }
    }
    assert.deepEqual(needsOf(daily.workflow, "docker-smoke"), ["ci-scope"]);
    for (const job of ["demo-db-smoke", "postgres-demo-db-smoke"])
      assert.deepEqual(needsOf(daily.workflow, job), ["ci-scope", "docker-smoke"]);
    const mip = jobs["mcp-inquiry-performance-pr"];
    assert.ok(mip.outputs.outcome.includes("steps.mip_run.outcome"));
    assert.ok(mip.outputs.required.includes("steps.risk.outputs.required"));
    assert.match(mip.steps.find(step => step.id === "mip_run").run, /seed --trigger pr --lite --ci-baseline/);
    assert.match(jobRuns(jobs["ci-required"]), /ci-scope\.mjs --verify/);
    for (const command of ["lint:evidence-redaction", "security:baseline", "lint:spec-suite"]) {
      const step = jobs["spec-checks"].steps.find(step => step.run === "npm run " + command);
      assert.ok(step && !step.if, command);
    }
  });

  it("preserves protected fan-in, tier-specific partitions on separate runners and fail-closed receipts", () => {
    const { vitest, "spec-and-webui": join } = daily.workflow.jobs;
    assert.deepEqual(join.needs, ["ci-scope", "spec-checks", "vitest"]);
    assert.equal(join.if, "always()");
    assert.equal(vitest.strategy.matrix.shard, "${{ fromJSON(needs.ci-scope.outputs.shards) }}");
    assert.equal(daily.workflow.jobs["ci-scope"].outputs.shards, "${{ steps.plan.outputs.shards }}");
    assert.equal(vitest.strategy["fail-fast"], false);
    assert.deepEqual(Object.keys(vitest.outputs).sort(), ["shard1", "shard2", "shard3", "shard4"]);
    const run = env => spawnSync("bash", ["-e", "-c", join.steps[0].run], { env }).status;
    const valid = { SCOPE: "success", CHECKS: "success", TESTS: "success", TIER: "full", FIRST: "full", SECOND: "full", THIRD: "full", FOURTH: "full" };
    assert.equal(run(valid), 0);
    for (const field of Object.keys(valid)) assert.notEqual(run({ ...valid, [field]: "" }), 0);
    for (const result of ["cancelled", "skipped", "failure"]) assert.notEqual(run({ ...valid, TESTS: result }), 0);
    for (const [index, field] of ["FIRST", "SECOND", "THIRD", "FOURTH"].entries()) {
      assert.notEqual(run({ ...valid, [field]: "docs" }), 0);
      const key = "shard" + (index + 1);
      assert.ok(join.steps[0].env[field].includes("needs.vitest.outputs." + key));
      assert.ok(vitest.outputs[key].includes("steps.receipt.outputs." + key));
    }
    for (const tier of ["docs", "ui", "runtime", "full"]) {
      const fourth = ["runtime", "full"].includes(tier) ? tier : "";
      const receipts = { ...valid, TIER: tier, FIRST: tier, SECOND: tier, THIRD: tier, FOURTH: fourth };
      assert.equal(run(receipts), 0);
      assert.notEqual(run({ ...receipts, FOURTH: fourth ? "" : tier }), 0);
    }
    assert.match(jobRuns(vitest), /npm test -- --config vitest\.ci\.config\.ts --shard=/);
    assert.match(jobRuns(vitest), /matrix\.shard }}\/\$\{\{ strategy\.job-total }} /);
    const plan = daily.workflow.jobs["spec-checks"].steps.find(s => s.run?.includes("vitest-shard-plan.mjs --check"));
    assert.equal(plan.env.CI_SHARDS, "${{ needs.ci-scope.outputs.shards }}");
  });

  it("uses a verified weekly N-1 archive only on exact hits and keeps scheduled builds cold", () => {
    const steps = daily.workflow.jobs["k8s-upgrade-gate"].steps;
    const step = id => steps.find(s => s.id === id);
    const restore = step("n1_restore");
    assert.match(restore.uses, /^actions\/cache\/restore@[a-f0-9]{40}$/);
    assert.match(restore.with.key, /linux-amd64-.*KTX_VERSION.*week.*n1-baseline.txt.*k8s-kind-h3-gate.sh/);
    assert.ok(!restore.with["restore-keys"]);
    assert.match(restore.with["lookup-only"], /event_name == 'schedule'/);
    const env = step("required_check").env;
    assert.equal(env.K8S_GATE_PIPELINE, "1");
    assert.match(env.K8S_GATE_N1_CACHE, /cache-hit == 'true' && github.event_name != 'schedule'/);
    assert.ok(steps.indexOf(step("n1_export")) > steps.indexOf(step("required_check")));
    assert.match(step("n1_export").run, /docker save project-lucy:ci-n-1/);
    assert.equal(step("n1_save").with.path, restore.with.path);
    assert.match(step("n1_save").with.key, /steps.n1_restore.outputs.cache-primary-key/);
    assert.match(step("n1_save").uses, /^actions\/cache\/save@[a-f0-9]{40}$/);
  });

  it("limits sparse checkout to the standalone scope and aggregate gates", () => {
    const { jobs } = daily.workflow;
    for (const [name, job] of Object.entries(jobs)) {
      const checkout = job.steps.find(step => step.uses?.startsWith("actions/checkout@"));
      const sparse = checkout?.with?.["sparse-checkout"];
      if (!["ci-scope", "ci-required"].includes(name)) {
        assert.equal(sparse, undefined, name);
        continue;
      }
      assert.equal(checkout.with["sparse-checkout-cone-mode"], false);
      const scripts = ["/scripts/gates/ci-scope.mjs"];
      if (name === "ci-required") scripts.push("/scripts/gates/ci-required-gate.mjs");
      assert.deepEqual(sparse.trim().split("\n"), scripts);
    }
    const aggregate = jobs["ci-required"].steps.find(step => step.uses?.startsWith("actions/checkout@"));
    assert.equal(aggregate.with["fetch-depth"], "${{ github.event_name == 'pull_request' && '2' || '1' }}");
    assert.equal(jobs["k8s-upgrade-gate"].steps.find(s => s.id === "required_check").env.K8S_GATE_PARALLEL, "1");
  });

  it("keeps every preserved job id", () => {
    for (const id of PRESERVED_JOB_IDS) {
      assert.ok(daily.workflow.jobs[id], `the daily workflow lost the job id ${id}`);
    }
  });

  it("produces the branch protection check names unchanged", () => {
    for (const id of BRANCH_PROTECTION_CHECKS) {
      const job = daily.workflow.jobs[id];
      assert.ok(!job.name, `${id} must not rename itself: the required check context is "${id}"`);
    }
  });

  it("triggers on every pull request and on push to main, with no path filter", () => {
    const on = daily.workflow.on ?? daily.workflow[true];
    assert.ok(on.pull_request !== undefined, "the daily workflow must run on pull requests");
    assert.deepEqual(on.push.branches, ["main"]);
    assert.equal(on.push.paths, undefined, "the first rollout must not filter by path");
    assert.equal(on.pull_request?.paths, undefined, "the first rollout must not filter by path");
    assert.ok(on.workflow_dispatch !== undefined, "a manual daily run must be possible");
  });

  it("is read-only: contents:read by default and no packages:write anywhere", () => {
    assert.equal(daily.workflow.permissions.contents, "read");
    assert.ok(!/packages:\s*write/.test(dailyText), "the daily workflow must not have packages:write");
    for (const [name, job] of Object.entries(daily.workflow.jobs)) {
      assert.ok(!job.permissions?.packages, `${name} must not have packages:write`);
    }
  });

  it("gives every job a timeout and forbids continue-on-error", () => {
    for (const [name, job] of Object.entries(daily.workflow.jobs)) {
      assert.ok(typeof job["timeout-minutes"] === "number", `${name} has no timeout`);
      assert.ok(job["timeout-minutes"] > 0 && job["timeout-minutes"] <= 120, `${name} has a nonsensical timeout`);
      assert.ok(!("continue-on-error" in job), `${name} must not be allowed to continue on error`);
      for (const step of job.steps ?? []) {
        assert.ok(!("continue-on-error" in step), `${name}: a step must not be allowed to continue on error`);
      }
    }
  });

  it("runs on ubuntu-24.04 with Node 22 and does not persist the checkout credentials", () => {
    for (const [name, job] of Object.entries(daily.workflow.jobs)) {
      assert.equal(job["runs-on"], "ubuntu-24.04", `${name} must run on ubuntu-24.04`);
      for (const step of job.steps ?? []) {
        if (step.uses?.startsWith("actions/checkout@")) {
          assert.equal(step.with?.["persist-credentials"], false, `${name}: checkout must not persist credentials`);
        }
        if (step.uses?.startsWith("actions/setup-node@")) {
          assert.equal(step.with?.["node-version"], "22", `${name}: the hosted baseline is Node 22`);
        }
      }
    }
  });

  it("aggregates every daily job in ci-required, with if: always()", () => {
    const aggregate = daily.workflow.jobs["ci-required"];
    assert.ok(aggregate, "the daily workflow has no ci-required job");
    assert.equal(String(aggregate.if).replace(/\s/g, ""), "always()");
    const otherJobs = Object.keys(daily.workflow.jobs).filter((name) => name !== "ci-required");
    assert.deepEqual([...needsOf(daily.workflow, "ci-required")].sort(), otherJobs.sort());
    // The list the aggregate step passes to the gate must be the same list.
    const step = aggregate.steps.find((s) => s.run?.includes("ci-required-gate.mjs"));
    assert.ok(step, "ci-required does not call the aggregate gate script");
    const expected = String(step.env?.EXPECTED_JOBS ?? "").split(",").filter(Boolean);
    assert.deepEqual(expected.sort(), otherJobs.sort());
  });

  it("keeps the pull request run and the push run of the same sha in different concurrency groups", () => {
    const group = daily.workflow.concurrency.group;
    assert.match(group, /github\.event_name/, "the concurrency group must separate the event kinds");
    assert.match(group, /pull_request\.number/, "each pull request needs its own group");
    assert.notEqual(group, release.workflow.concurrency.group);
  });

  it("cancels a superseded pull request run and a stale main push run, but never a release run", () => {
    const cancel = String(daily.workflow.concurrency["cancel-in-progress"]);
    assert.match(cancel, /pull_request/);
    assert.match(cancel, /refs\/heads\/main/);
    assert.equal(release.workflow.concurrency["cancel-in-progress"], false, "a release run must never be auto-cancelled");
  });

  it("pins the upstream KTX commit instead of tracking its default branch", () => {
    const body = jobBody(daily.workflow.jobs["ktx-diff-audit"]);
    assert.match(body, /KTX_UPSTREAM_SHA["\s:]+[0-9a-f]{40}/, "the upstream clone must be pinned to a commit sha");
    assert.ok(!/git clone[^\n]*--depth 1[^\n]*ktx\b/.test(body), "the upstream clone must not follow the default branch head");
    assert.match(body, /git fetch[^\n]*KTX_UPSTREAM_SHA/);
  });

  it("runs webui-typecheck inside lucy-ci.yml and gates it in ci-required", () => {
    const typeJob = daily.workflow.jobs["webui-typecheck"];
    assert.ok(typeJob, "the daily workflow must define webui-typecheck");
    assert.ok(needsOf(daily.workflow, "ci-required").includes("webui-typecheck"), "ci-required must depend on webui-typecheck");
    assert.ok(!existsSync(path.join(REPO_ROOT, ".github/workflows/lucy-typecheck.yml")), "standalone lucy-typecheck.yml must be removed after folding into lucy-ci.yml");
  });

  it("runs the future-version merge gate in spec-checks on pull requests", () => {
    const steps = daily.workflow.jobs["spec-checks"].steps;
    const gate = steps.find(step => step.run?.includes("future-version-merge-gate.mjs"));
    assert.ok(gate, "spec-checks must run the future-version merge gate");
    assert.equal(gate.if, "github.event_name == 'pull_request'");
    for (const flag of ["--base-ref", "--base-sha", "--head-sha", "--head-ref", "--approvers", "--reviews", "--comments"]) {
      assert.ok(gate.run.includes(flag), `the gate step must pass ${flag}`);
    }
    assert.ok(gate.run.includes("gh api"), "the gate must read PR reviews and comments");
    assert.ok(gate.run.includes("--paginate --slurp"), "the gate must read every review and comment page");
    assert.ok(gate.run.includes("set -euo pipefail"), "the gate must fail closed when gh api fails");
    assert.equal(steps.filter(step => step.run === "npm run lint:future-version-merge-gate:test").length, 1);
    assert.equal(daily.workflow.permissions["pull-requests"], "read");
    assert.equal(daily.workflow.permissions.issues, "read");
    assert.match(gate.env.GATE_APPROVERS, /vars\.FUTURE_VERSION_APPROVERS \|\| github\.repository_owner/);
  });

  it("runs event-loop-gate inside lucy-ci.yml and gates it in ci-required", () => {
    const loopJob = daily.workflow.jobs["event-loop-gate"];
    assert.ok(loopJob, "the daily workflow must define event-loop-gate");
    assert.ok(needsOf(daily.workflow, "ci-required").includes("event-loop-gate"), "ci-required must depend on event-loop-gate");
    assert.match(jobRuns(loopJob), /npm run gate:event-loop/);
  });

  it("audits production dependencies for high/critical vulnerabilities and forbids dual lockfiles", () => {
    const specJobRuns = jobRuns(daily.workflow.jobs["spec-checks"]);
    const auditMatches = specJobRuns.match(/npm audit --omit=dev --audit-level=high/g) ?? [];
    assert.equal(auditMatches.length, 2, "spec-checks must run npm audit for both root and webui");
    assert.ok(!existsSync(path.join(REPO_ROOT, "pnpm-lock.yaml")), "stale pnpm-lock.yaml must not coexist with package-lock.json");
  });

  it("runs webui-pr-smoke inside lucy-ci.yml and gates it in ci-required", () => {
    const smokeJob = daily.workflow.jobs["webui-pr-smoke"];
    assert.ok(smokeJob, "the daily workflow must define webui-pr-smoke");
    assert.ok(needsOf(daily.workflow, "ci-required").includes("webui-pr-smoke"), "ci-required must depend on webui-pr-smoke");
    assert.match(jobRuns(smokeJob), /npx playwright test --grep @pr-smoke --project=chromium/);
  });

  it("runs server-sync-io gate and shellcheck inside lucy-ci.yml", () => {
    assert.match(jobRuns(daily.workflow.jobs["spec-checks"]), /npm run lint:server-sync-io/);
    assert.match(jobRuns(daily.workflow.jobs["workflow-contracts"]), /shellcheck -S error/);
  });

  it("runs the complete Spec, UAT and ledger gate in both spec-and-webui jobs", () => {
    for (const { workflow } of [daily, release]) {
      const steps = workflow.jobs[workflow === daily.workflow ? "spec-checks" : "spec-and-webui"].steps;
      assert.equal(steps.filter((step) => step.run === "npm run lint:spec-suite").length, 1);
    }
    assert.equal(release.workflow.jobs["spec-and-webui"].name, "release / spec-and-webui");
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    const standards = daily.workflow.jobs["spec-checks"].steps.find(s => s.run === "node --test --test-name-pattern=REQ-0334 scripts/lint-spec-docs.test.mjs");
    assert.ok(standards && !standards.if && !standards["continue-on-error"]);
    assert.equal(pkg.scripts["lint:spec-suite"], "bash scripts/gates/run-spec-suite.sh");
    const runner = readFileSync(path.join(REPO_ROOT, "scripts/gates/run-spec-suite.sh"), "utf8");
    assert.deepEqual(
      Array.from(runner.matchAll(/^npm run --silent (\S+)$/gm), (match) => match[1]),
      ["lint:spec", "lint:spec-docs", "lint:uat-verdict", "lint:e2e-ledger", "lint:uat-anti-greenwash"]
    );
  });
});

describe("release workflow (lucy-release.yml)", () => {
  it("has no daily trigger left", () => {
    const on = release.workflow.on ?? release.workflow[true];
    assert.equal(on.pull_request, undefined, "the release workflow must not run on pull requests");
    assert.equal(on.push?.branches, undefined, "the release workflow must not run on a push to a branch");
    assert.deepEqual(on.push.tags, ["v*"]);
    assert.ok(on.workflow_dispatch !== undefined, "the release workflow must stay manually reachable");
  });

  it("offers an explicit manual mode and keeps diagnostics as the safe default", () => {
    const on = release.workflow.on ?? release.workflow[true];
    const mode = on.workflow_dispatch.inputs.mode;
    assert.ok(mode, "the manual entry must ask for a mode");
    assert.equal(mode.default, "diagnostics");
    assert.deepEqual([...mode.options].sort(), ["customer-candidate", "diagnostics", "ktx-compat"]);
  });

  it("keeps packages:write only on the candidate push job and the promote job", () => {
    assert.equal(release.workflow.permissions.contents, "read");
    assert.equal(release.workflow.permissions.packages, undefined, "packages:write must not be workflow-wide");
    const writers = Object.entries(release.workflow.jobs)
      .filter(([, job]) => job.permissions?.packages === "write")
      .map(([name]) => name);
    assert.deepEqual(writers.sort(), ["customer-amd64-push", "release-package"]);
    const builder = release.workflow.jobs["customer-amd64-native"];
    assert.equal(builder.permissions.packages, undefined, "the build job must stay read-only");
    assert.equal(builder.permissions.contents, "read");
  });

  it("pulls and tags the exact MIP candidate, rejecting a missing or mismatched digest before Docker", (t) => {
    const job = release.workflow.jobs["mcp-inquiry-performance-release"];
    const step = job.steps.find((s) => s.id === "candidate");
    const cwd = mkdtempSync(path.join(tmpdir(), "lucy-mip-candidate-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(path.join(cwd, "release"));
    const digest = "sha256:" + "a".repeat(64);
    const ref = `ghcr.io/example/project-lucy@${digest}`;
    const output = path.join(cwd, "output");
    // Run the YAML shell itself. Even a quiet pull prints a reference on stdout.
    const run = (imageDigest) => {
      writeFileSync(path.join(cwd, "release/candidate-identity.json"), JSON.stringify({ imageDigest }));
      writeFileSync(output, "");
      writeFileSync(path.join(cwd, "calls"), "");
      return spawnSync("bash", ["-c", `
        docker() {
          echo "$*" >> calls
          case "$1" in
            pull) echo "$2" ;;
            image) echo "sha256:local-id" ;;
            tag) test "$2" = "sha256:local-id" && test "$3" = project-lucy:demo ;;
            *) return 1 ;;
          esac
        }
        ${step.run}`], { cwd, env: { PATH: process.env.PATH, CANDIDATE_REF: ref, GITHUB_OUTPUT: output }, encoding: "utf8" });
    };
    const ok = run(digest);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(job.permissions.packages, "read");
    assert.equal(step.env.CANDIDATE_REF, "${{ needs.customer-amd64-push.outputs.image_ref }}");
    assert.equal(readFileSync(output, "utf8"), `digest=${digest}\n`);
    assert.deepEqual(readFileSync(path.join(cwd, "calls"), "utf8").trim().split("\n"), [
      `pull ${ref} --quiet`, `image inspect ${ref} --format {{.Id}}`, "tag sha256:local-id project-lucy:demo"
    ]);
    for (const bad of [undefined, "sha256:" + "b".repeat(64)]) {
      assert.notEqual(run(bad).status, 0);
      assert.equal(readFileSync(path.join(cwd, "calls"), "utf8"), "");
      assert.equal(readFileSync(output, "utf8"), "");
    }
  });

  it("passes the manual release tag through the environment, never as shell source", () => {
    for (const [name, job] of Object.entries(release.workflow.jobs)) {
      for (const step of job.steps ?? []) {
        assert.ok(
          !/\$\{\{\s*inputs\./.test(step.run ?? ""),
          `${name}: a manual input is spliced into the shell source`,
        );
      }
    }
    const env = Object.entries(release.workflow.jobs)
      .flatMap(([jobName, job]) => (job.steps ?? [])
        .flatMap((step) => Object.entries(step.env ?? {})
          .filter(([key]) => key === "RELEASE_TAG_INPUT")
          .map(([, value]) => [jobName, value])));
    assert.equal(env.length, 1, "the release tag must reach the shell through one environment variable");
    assert.match(env[0][1], /inputs\.release_tag/);
    assert.equal(env[0][0], "release-admission", "the manual release_tag is classified by the read-only admission job");
  });

  it("never shares a check context with the daily workflow", () => {
    const contextOf = (workflow) => Object.entries(workflow.jobs).map(([id, job]) => job.name ?? id);
    const dailyContexts = new Set(contextOf(daily.workflow));
    for (const context of contextOf(release.workflow)) {
      assert.ok(!dailyContexts.has(context), `the check context "${context}" exists in both workflows`);
    }
    for (const id of PRESERVED_JOB_IDS) {
      if (!release.workflow.jobs[id]) continue;
      assert.notEqual(release.workflow.jobs[id].name, undefined, `${id} must be renamed in the release workflow`);
    }
  });

  it("still gates the release on customer-release-readiness and release-admission", () => {
    const releasePackageNeeds = needsOf(release.workflow, "release-package");
    assert.ok(releasePackageNeeds.includes("customer-release-readiness"));
    assert.ok(releasePackageNeeds.includes("release-admission"));
    assert.ok(release.workflow.jobs["customer-release-readiness"]);
    assert.ok(needsOf(release.workflow, "customer-release-readiness").includes("real-e2e"));
    assert.ok(needsOf(release.workflow, "customer-release-readiness").includes("release-admission"));
  });

  it("keeps the customer candidate path behind the explicit mode", () => {
    for (const id of ["customer-amd64-native", "customer-amd64-push", "real-e2e", "mcp-inquiry-performance-release", "customer-release-readiness", "release-package"]) {
      const condition = String(release.workflow.jobs[id].if ?? "");
      assert.match(condition, /inputs\.mode == 'customer-candidate'/, `${id} must require the explicit mode`);
      assert.match(condition, /allowed_write == 'true'/, `${id} must require the admitted write route`);
    }
  });
});

describe("type check job (lucy-ci.yml webui-typecheck)", () => {
  const typeJob = daily.workflow.jobs["webui-typecheck"];
  const typeJobText = jobRuns(typeJob ?? {});

  it("runs an explicit tsc --noEmit and reports the diagnostic count", () => {
    assert.match(typeJobText, /tsc --noEmit --incremental false -p webui\/tsconfig\.json/);
    assert.match(typeJobText, /diagnostics:/);
    assert.ok(!("continue-on-error" in typeJob), "webui-typecheck must not be allowed to continue on error");
    for (const step of typeJob.steps ?? []) {
      assert.ok(!("continue-on-error" in step), "webui-typecheck: a step must not be allowed to continue on error");
    }
    assert.ok(!/allowlist|baseline-ignore/i.test(typeJobText), "there is no diagnostic allowlist");
  });

  it("runs the same flags as the local npm entry point", () => {
    const webuiPackage = JSON.parse(readFileSync(path.join(REPO_ROOT, "webui/package.json"), "utf8"));
    const script = webuiPackage.scripts.typecheck;
    assert.ok(script, "webui/package.json has no typecheck script");
    const flagsOf = (text) =>
      [...text.matchAll(/--noEmit|--incremental\s+false|-p\s+\S+/g)].map((match) => match[0].replace(/\s+/g, " "));
    const workflowCommand = /webui\/node_modules\/\.bin\/tsc[^\n]*/.exec(typeJobText)?.[0];
    assert.ok(workflowCommand, "webui-typecheck does not run the webui tsc binary");
    const workflowFlags = flagsOf(workflowCommand).filter((flag) => !flag.startsWith("-p "));
    const scriptFlags = flagsOf(script).filter((flag) => !flag.startsWith("-p "));
    assert.deepEqual(workflowFlags, scriptFlags, "the workflow command and the npm script drifted apart");
    assert.match(workflowCommand, /-p webui\/tsconfig\.json/);
    assert.match(script, /-p tsconfig\.json/);
  });
});

describe("MIP PR risk selection", () => {
  const base = "a".repeat(40);
  const pr = { pull_request: { base: { sha: base } } };

  it("keeps ci-required strict and conditions all expensive steps, including teardown", () => {
    const job = daily.workflow.jobs["mcp-inquiry-performance-pr"];
    assert.equal(job.if, undefined);
    const risk = job.steps.findIndex((step) => step.id === "risk");
    assert.ok(risk > 0);
    assert.equal(job.steps[risk].run, "node scripts/gates/mip-pr-risk.mjs");
    assert.equal(job.steps.find((step) => step.uses?.includes("checkout")).with["fetch-depth"], 0);
    const selected = job.steps.slice(risk + 1);
    assert.equal(selected.length, 5);
    assert.match(selected[1].run, /seed --trigger pr --lite --ci-baseline/);
    for (const [index, step] of selected.entries()) {
      const uploadGuard = index === 3 ? " && steps.evidence_check.outcome == 'success'" : "";
      assert.equal(step.if, (index >= 2 ? "always() && " : "") + "steps.risk.outputs.required == 'true'" + uploadGuard);
    }
    assert.match(jobRuns(release.workflow.jobs["mcp-inquiry-performance-release"]), /--trigger release/);
    assert.match(readWorkflow("lucy-mcp-inquiry-performance.yml").text, /--trigger nightly/);
  });

  it("attaches the MIP artifact once without overwriting the E2E run descriptor", (t) => {
    const { steps } = release.workflow.jobs["customer-release-readiness"];
    const download = steps.find((s) => s.with?.name === "mcp-inquiry-performance-release");
    const attach = steps.find((s) => s.name?.startsWith("Attach only performance inputs"));
    const cwd = mkdtempSync(path.join(tmpdir(), "lucy-mip-attach-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const artifact = path.join(cwd, download.with.path);
    const dest = path.join(cwd, "inbox/e2e/run-123");
    for (const dir of [artifact, dest]) mkdirSync(path.join(dir, "results"), { recursive: true });
    mkdirSync(path.join(artifact, "perf-evidence/mip-123"), { recursive: true });
    writeFileSync(path.join(artifact, "run.json"), "mip");
    writeFileSync(path.join(dest, "run.json"), "e2e");
    writeFileSync(path.join(artifact, "results/mcp-inquiry-performance.json"), "input");
    writeFileSync(path.join(artifact, "perf-evidence/mip-123/formal.json"), "report");
    const command = () => spawnSync("bash", ["-c", attach.run], {
      cwd, env: { ...process.env, E2E_RUN_ID: "run-123" }, encoding: "utf8"
    });
    assert.equal(command().status, 0);
    assert.equal(readFileSync(path.join(dest, "run.json"), "utf8"), "e2e");
    assert.equal(readFileSync(path.join(dest, "results/mcp-inquiry-performance.json"), "utf8"), "input");
    assert.equal(readFileSync(path.join(dest, "perf-evidence/mip-123/formal.json"), "utf8"), "report");
    assert.notEqual(command().status, 0);
  });

  it("uses the same model, host capacity and gateway for nightly and candidate performance", () => {
    const nightly = readWorkflow("lucy-mcp-inquiry-performance.yml").workflow;
    const step = nightly.jobs["nightly-performance"].steps.find((s) => s.name === "Run the formal MCP and Agent matrix");
    assert.ok(step, "nightly formal matrix step missing");
    assert.equal(step.env.ANTHROPIC_BASE_URL, "${{ vars.LUCY_E2E_ANTHROPIC_BASE_URL }}");
    assert.equal(step.env.ANTHROPIC_API_KEY, "${{ secrets.LUCY_E2E_ANTHROPIC_API_KEY }}");
    const candidate = release.workflow.jobs["mcp-inquiry-performance-release"].steps
      .find((item) => item.run?.includes("run-mcp-inquiry-performance-formal.mjs"));
    for (const key of ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "MIP_HOST_CONCURRENCY", "LUCY_E2E_CLAUDE_MODEL"]) {
      assert.ok(step.env[key]);
      assert.equal(candidate.env[key], step.env[key]);
    }
  });

  it("selects shared paths in mixed diffs and ignores local fixes, docs and tests", () => {
    const changes = ["docs/specs/sample.md", "webui/server/proxy/plain-mysql-detail-compile.ts",
      "webui/server/proxy/catalog-cache.test.ts", "webui/server/proxy/mcp-proxy.ts"];
    const diff = (other, patch) => (sha, options, paths) => {
      assert.equal(sha, base);
      if (paths) return patch;
      assert.ok(options.includes("--no-renames"));
      return [...changes, other].join("\0");
    };
    assert.equal(mipDecision("pull_request", pr, diff("", "+  case 'is_null':"))[0], false);
    const refs = "docs/qa/uat/suites/mcp-inquiry-performance/baselines/pr/";
    assert.equal(mipDecision("pull_request", pr, diff(refs + "LATEST.json", ""))[0], true);
    assert.equal(mipDecision("push", { before: base }, diff(refs + "seed/attempts.ndjson.gz", ""))[0], true);
    for (const file of ["proxy/acl.ts", "proxy/catalog-cache.ts", "proxy/admission.ts",
      "runtime/mcp-execution-capacity.ts", "runtime/shared-priority-scheduler.ts", "ktx-runtime.ts"]) {
      assert.equal(mipDecision("push", { before: base }, diff("webui/server/" + file, ""))[0], true, file);
    }
    for (const patch of ["+await dispatch(request)", "-  await checkAuthorization()", "+Promise.all(work)"]) {
      assert.equal(mipDecision("pull_request", pr, diff("", patch))[0], true);
    }
  });

  it("supports escalation and does not downgrade a missing or unreadable comparison", () => {
    assert.equal(mipDecision("schedule", {})[0], false);
    assert.equal(mipDecision("workflow_dispatch", { inputs: { mip_required: "true" } })[0], true);
    assert.equal(mipDecision("workflow_dispatch", { inputs: { mip_required: "false" } })[0], false);
    assert.equal(mipDecision("pull_request", { pull_request: { base: { sha: base }, labels: [{ name: "mip-required" }] } })[0], true);
    assert.equal(mipDecision("push", { before: "0".repeat(40) })[0], true);
    assert.throws(() => mipDecision("pull_request", pr, () => { throw new Error("no diff"); }), /no diff/);
  });
});

it("scans each daily upload path and requires a successful scan even after a failed job step", () => {
  let uploads = 0;
  for (const job of Object.values(readWorkflow("lucy-ci.yml").workflow.jobs)) {
    for (const [index, step] of job.steps.entries()) {
      if (!step.uses?.startsWith("actions/upload-artifact@")) continue;
      uploads++;
      const check = job.steps[index - 1];
      assert.equal(check.id, "evidence_check");
      assert.equal(check.run, "node scripts/gates/evidence-redaction-gate.mjs --artifacts " + step.with.path);
      assert.equal(step.if, (check.if ? check.if + " && " : "") + "steps.evidence_check.outcome == 'success'");
    }
  }
  assert.equal(uploads, 6);
});

describe("MIP isolation and incremental attribution", () => {
  const base = "a".repeat(40), head = "b".repeat(40);
  const pr = { base: { sha: base }, head: { sha: head }, user: { login: "author" } };
  const proxy = "webui/server/proxy/mcp-proxy.ts";
  const evidence = JSON.stringify({ base, file: proxy, branch: "single-source detail", sharedImpact: false,
    reason: "unchanged fallback and no shared IO",
    controls: ["matched", "unmatched", "denied", "recovered"].map(kind => ({
      kind, scenario: kind + "-01", runId: "A-B", attemptsSha256: "a".repeat(64),
      controlMs: 11, candidateMs: 12, correct: true, regression: false
    })) });
  const now = Date.parse("2026-12-16T01:00:00Z");
  const approval = { id: 1, user: { login: "perf", type: "User" }, state: "APPROVED",
    commit_id: head, submitted_at: new Date(now - 1000).toISOString(),
    body: "MIP-ISOLATED " + base + " " + createHash("sha256").update(evidence).digest("hex") };
  const gate = (changes, isolated) => mipDecision("pull_request", { pull_request: pr },
    (_, options) => options.includes("-z") ? proxy + "\0" : changes, isolated)[0];

  it("accepts only independently reviewed isolated dispatch on this base and head", async () => {
    const verify = (reviews, content = evidence, files = [proxy]) =>
      reviewedIsolation(pr, files, content, reviews, ["perf", "author"], now);
    assert.equal(gate("+dispatchDetail()", verify([approval])), false);
    assert.equal(gate("+dispatchDetail()", verify([])), true);
    for (const delta of [{ state: "DISMISSED" }, { user: { login: "author", type: "User" } },
      { commit_id: base }, { submitted_at: "2026-12-01" }, { body: "MIP-ISOLATED" }]) {
      assert.equal(verify([{ ...approval, ...delta }]), false);
    }
    assert.equal(verify([approval, { ...approval, id: 2, state: "CHANGES_REQUESTED" }]), false);
    assert.equal(verify([approval], evidence + " "), false);
    assert.equal(verify([approval], "invalid"), false);
    assert.equal(verify([approval], evidence, [proxy, "webui/server/other.ts"]), false);
    assert.equal(verify([approval], evidence.replace("matched", "deleted")), false);
    assert.equal(reviewedIsolation({ ...pr, base: { sha: head } }, [proxy], evidence, [approval], ["perf"], now), false);
    assert.deepEqual(await loadReviews({ pull_request: pr }, [proxy], () => evidence, {}), {});
    for (const patch of ["+checkPermissions()", "-budget.consume()", "+cache.clear()", "+scheduler()", "", "Binary files differ"]) {
      assert.equal(gate(patch, true), true);
    }
    assert.equal(gate("+const help = 'More information'", false), false);
    assert.equal(mipDecision("pull_request", { pull_request: { ...pr, labels: [{ name: "mip-required" }] } },
      () => "", true)[0], true);
    assert.equal(mipDecision("push", { before: base }, () => "webui/server/security/response-commit.ts")[0], true);
  });

  function paired(a, b, metric = "denial", n = 20) {
    return { base, head, metric, scenario: "s1", identity: "i", temperature: "warm",
      runs: [base, head, head, base].map((sha, i) => ({
        sha, runId: "r" + i, ms: Array(n).fill(sha === base ? a : b), planned: n, errors: 0,
        unknown: 0, sentinel: "PASS", fingerprint: "c".repeat(64), attemptsSha256: String(i).repeat(64)
      })) };
  }

  it("requires both D8 thresholds and separately detects candidate-only absolute failures", () => {
    for (const [a, b, status] of [[100, 150, "NO_INCREMENT"], [250, 300, "NO_INCREMENT"],
      [250, 301, "REGRESSION"], [499, 501, "REGRESSION"], [600, 760, "REGRESSION"]]) {
      assert.equal(compareMetric(paired(a, b)).status, status);
    }
    const small = compareMetric(paired(9000, 11001, "agent-simple", 3));
    assert.equal(small.status, "REGRESSION");
    assert.equal(small.comparisons[0].b.p95, null);
    assert.equal(compareMetric(paired(9000, 11000, "agent-simple", 3)).status, "NO_INCREMENT");
    const tail = paired(9000, 9000, "agent-simple");
    tail.runs[1].ms.splice(18, 2, 12100, 12100);
    assert.equal(compareMetric(tail).status, "REGRESSION");
  });

  it("never infers a pre-existing issue from two slow runs, missing samples or drift", () => {
    for (const delta of [{ unknown: 1 }, { errors: -1 }, { planned: 19 }, { sentinel: "FAIL" },
      { fingerprint: "d".repeat(64) }, { ms: [] }, { ms: Array(20).fill(null) }, { runId: "r1" }]) {
      const g = paired(510, 511);
      Object.assign(g.runs[2], delta);
      assert.equal(compareMetric(g).status, "UNRESOLVED");
    }
    const g = paired(510, 511);
    g.runs[1].errors = 1;
    assert.equal(compareMetric(g).status, "REGRESSION");
    g.runs[0].errors = 1;
    assert.equal(compareMetric(g).status, "UNRESOLVED");
    g.runs[0].errors = g.runs[1].errors = 0;
    g.runs.length = 2;
    assert.equal(compareMetric(g).status, "UNRESOLVED");
    const reverse = paired(510, 511);
    reverse.runs[2].ms.fill(420);
    assert.equal(compareMetric(reverse).status, "UNRESOLVED");
  });

  it("separates independently reviewed existing overruns from candidate regressions", () => {
    const group = paired(510, 511);
    group.affectedFile = proxy;
    const review = data => reviewedPairs(pr, [proxy], [{ ...approval, body: "MIP-ATTRIBUTION " + JSON.stringify(data) }], ["perf"], now)[0];
    assert.equal(review(group).status, "REVIEW_REQUIRED");
    Object.assign(group, { cause: "same fixture lock", issue: "issue-1", owner: "qa", retest: "next build",
      releaseImpact: "blocked", affectedFile: proxy, unrelated: true, commitmentBreached: false });
    assert.equal(review(group).status, "EXISTING");
    assert.equal(review({ ...group, head: base }), undefined);
    assert.equal(review({ ...group, affectedFile: "unrelated.ts" }), undefined);
    assert.equal(review({ ...group, commitmentBreached: true }).status, "REVIEW_REQUIRED");
    group.runs[1].ms.fill(800);
    assert.equal(review(group).status, "REGRESSION");
  });
});
