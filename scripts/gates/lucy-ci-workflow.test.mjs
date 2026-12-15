// Contract tests for the CI workflows (Spec v1.1 §1.1, §4.1, §4.2, §5, §6).
//
// These assertions are the machine-checkable form of the workflow contract:
//   - the daily workflow keeps the job ids the branch protection names,
//   - the daily aggregate only reads needs.<job>.result and always runs,
//   - the release workflow no longer has a daily trigger and owns packages:write alone,
//   - the type check (`webui-typecheck`) runs in the daily workflow and is gated by ci-required,
//   - a pull request run and a push run of the same sha never cancel each other.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { REPO_ROOT } from "../e2e/lib/common.mjs";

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
  for (const file of [".githooks/pre-commit", ".githooks/pre-push", ".githooks/snapshot.sh", "scripts/gates/run-spec-suite.sh"]) {
    copyFileSync(path.join(REPO_ROOT, file), path.join(repo, file));
  }
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({
    scripts: {
      "lint:spec": "node scripts/fixture-check.mjs",
      "lint:spec-docs": "node --version",
      "lint:uat-verdict": "node --version",
      "lint:e2e-ledger": "node --version",
      "lint:skip-ledger": "node --version"
    }
  }));
  writeFileSync(path.join(repo, "scripts/fixture-check.mjs"), `
    import { existsSync, readFileSync } from "node:fs";
    if (existsSync("unstaged-only.md")) throw new Error("untracked file leaked into gate");
    if (!existsSync("${plan}")) throw new Error("fixture Plan deleted");
    if (readFileSync("${plan}", "utf8").includes("invalid")) throw new Error("fixture Plan invalid");
  `);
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

  it("runs event-loop-gate inside lucy-ci.yml and gates it in ci-required", () => {
    const loopJob = daily.workflow.jobs["event-loop-gate"];
    assert.ok(loopJob, "the daily workflow must define event-loop-gate");
    assert.ok(needsOf(daily.workflow, "ci-required").includes("event-loop-gate"), "ci-required must depend on event-loop-gate");
    assert.match(jobRuns(loopJob), /npm run gate:event-loop/);
  });

  it("audits production dependencies for high/critical vulnerabilities and forbids dual lockfiles", () => {
    const specJobRuns = jobRuns(daily.workflow.jobs["spec-and-webui"]);
    const auditMatches = specJobRuns.match(/npm audit --omit=dev --audit-level=high/g) ?? [];
    assert.equal(auditMatches.length, 2, "spec-and-webui must run npm audit for both root and webui");
    assert.ok(!existsSync(path.join(REPO_ROOT, "pnpm-lock.yaml")), "stale pnpm-lock.yaml must not coexist with package-lock.json");
  });

  it("runs webui-pr-smoke inside lucy-ci.yml and gates it in ci-required", () => {
    const smokeJob = daily.workflow.jobs["webui-pr-smoke"];
    assert.ok(smokeJob, "the daily workflow must define webui-pr-smoke");
    assert.ok(needsOf(daily.workflow, "ci-required").includes("webui-pr-smoke"), "ci-required must depend on webui-pr-smoke");
    assert.match(jobRuns(smokeJob), /npx playwright test --grep @pr-smoke --project=chromium/);
  });

  it("runs server-sync-io gate and shellcheck inside lucy-ci.yml", () => {
    assert.match(jobRuns(daily.workflow.jobs["spec-and-webui"]), /npm run lint:server-sync-io/);
    assert.match(jobRuns(daily.workflow.jobs["workflow-contracts"]), /shellcheck -S error/);
  });

  it("runs the complete Spec, UAT and ledger gate in both spec-and-webui jobs", () => {
    for (const { workflow } of [daily, release]) {
      const steps = workflow.jobs["spec-and-webui"].steps;
      assert.equal(steps.filter((step) => step.run === "npm run lint:spec-suite").length, 1);
    }
    assert.equal(release.workflow.jobs["spec-and-webui"].name, "release / spec-and-webui");
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    assert.equal(pkg.scripts["lint:spec-suite"], "bash scripts/gates/run-spec-suite.sh");
    const runner = readFileSync(path.join(REPO_ROOT, "scripts/gates/run-spec-suite.sh"), "utf8");
    assert.deepEqual(
      Array.from(runner.matchAll(/^npm run --silent (\S+)$/gm), (match) => match[1]),
      ["lint:spec", "lint:spec-docs", "lint:uat-verdict", "lint:e2e-ledger"]
    );
  });

  it("requires a successful npm test and a separate completion marker for each shard", () => {
    for (const { workflow } of [daily, release]) {
      const job = workflow.jobs["spec-and-webui-vitest"];
      const steps = job.steps;
      assert.deepEqual(job.strategy.matrix, { shard: [1, 2] });
      const testIndex = steps.findIndex(s => s.run === "npm test -- --shard=${{ matrix.shard }}/2");
      assert.ok(testIndex > 0);
      assert.equal(steps[testIndex]["working-directory"], "webui");
      assert.equal(steps[testIndex].if, undefined);
      assert.equal(steps[testIndex]["continue-on-error"], undefined);
      assert.equal(steps[testIndex + 1].id, "passed");
      assert.equal(steps[testIndex + 1].if, undefined);
      assert.match(steps[testIndex + 1].run, /shard\$\{\{ matrix\.shard \}\}=passed/);
      const gate = workflow.jobs["spec-and-webui"].steps.find(s => s.name === "Require both shard completions");
      assert.deepEqual(Object.keys(job.outputs), ["shard1", "shard2"]);
      assert.deepEqual(Object.values(gate.env), ["${{ needs.spec-and-webui-vitest.outputs.shard1 }}", "${{ needs.spec-and-webui-vitest.outputs.shard2 }}"]);
      for (const [FIRST, SECOND] of [["passed","passed"],["passed",""],["","passed"],["",""]]) {
        const result = spawnSync("bash", ["-ec", gate.run], { env: { FIRST, SECOND } });
        assert.equal(result.status === 0, Boolean(FIRST && SECOND));
      }
    }
  });

  it("shards Vitest across two runners and keeps the protected spec-and-webui check name", () => {
    const vitest = daily.workflow.jobs["spec-and-webui-vitest"];
    assert.ok(vitest, "daily workflow must define spec-and-webui-vitest");
    assert.equal(vitest.strategy?.["fail-fast"], false);
    assert.deepEqual(vitest.strategy?.matrix?.shard, [1, 2]);
    assert.match(jobRuns(vitest), /npm test -- --shard=\$\{\{ matrix\.shard \}\}\/2/);
    assert.ok(!vitest.name, "vitest shards must not rename the protected check context");

    const aggregate = daily.workflow.jobs["spec-and-webui"];
    assert.deepEqual(needsOf(daily.workflow, "spec-and-webui"), ["spec-and-webui-vitest"]);
    assert.equal(String(aggregate.if).replace(/\s/g, ""), "always()");
    assert.match(jobRuns(aggregate), /ci-required-gate\.mjs/);
    assert.match(jobRuns(aggregate), /vitest-shard-plan\.mjs --check --shards 2/);
    assert.match(jobRuns(aggregate), /npm run build/);
    assert.ok(!/npm test\b/.test(jobRuns(aggregate)), "full npm test belongs to the shards, not the aggregate");
    assert.ok(needsOf(daily.workflow, "ci-required").includes("spec-and-webui-vitest"));
  });

  it("keeps docker-smoke independent while DB smokes still need it", () => {
    assert.deepEqual(needsOf(daily.workflow, "docker-smoke"), []);
    assert.ok(needsOf(daily.workflow, "demo-db-smoke").includes("docker-smoke"));
    assert.ok(needsOf(daily.workflow, "postgres-demo-db-smoke").includes("docker-smoke"));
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
    assert.deepEqual([...mode.options].sort(), ["customer-candidate", "diagnostics", "ktx-compat", "rehearsal"]);
  });

  it("keeps packages:write only on the candidate image job and the promote job", () => {
    assert.equal(release.workflow.permissions.contents, "read");
    assert.equal(release.workflow.permissions.packages, undefined, "packages:write must not be workflow-wide");
    const writers = Object.entries(release.workflow.jobs)
      .filter(([, job]) => job.permissions?.packages === "write")
      .map(([name]) => name);
    assert.deepEqual(writers.sort(), ["customer-amd64-native", "release-package"]);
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
    const env = release.workflow.jobs["release-package"].steps
      .flatMap((step) => Object.entries(step.env ?? {}))
      .filter(([key]) => key === "RELEASE_TAG_INPUT");
    assert.equal(env.length, 1, "the release tag must reach the shell through one environment variable");
    assert.match(env[0][1], /inputs\.release_tag/);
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

  it("still gates the release on customer-release-readiness", () => {
    const releasePackageNeeds = needsOf(release.workflow, "release-package");
    assert.ok(releasePackageNeeds.includes("customer-release-readiness"));
    assert.ok(release.workflow.jobs["customer-release-readiness"]);
    assert.ok(needsOf(release.workflow, "customer-release-readiness").includes("real-e2e"));
  });

  it("starts release docker-smoke independently and makes readiness depend on spec-and-webui", () => {
    assert.deepEqual(needsOf(release.workflow, "docker-smoke"), []);
    assert.ok(needsOf(release.workflow, "demo-db-smoke").includes("docker-smoke"));
    assert.ok(needsOf(release.workflow, "postgres-demo-db-smoke").includes("docker-smoke"));
    assert.ok(needsOf(release.workflow, "customer-release-readiness").includes("spec-and-webui"));
    assert.ok(needsOf(release.workflow, "release-package").includes("customer-release-readiness"));
  });

  it("shards release Vitest the same way and keeps the release / spec-and-webui check name", () => {
    const vitest = release.workflow.jobs["spec-and-webui-vitest"];
    assert.ok(vitest);
    assert.deepEqual(vitest.strategy?.matrix?.shard, [1, 2]);
    assert.equal(vitest.strategy?.["fail-fast"], false);
    assert.match(String(vitest.name), /release \/ spec-and-webui-vitest/);
    assert.equal(release.workflow.jobs["spec-and-webui"].name, "release / spec-and-webui");
    assert.deepEqual(needsOf(release.workflow, "spec-and-webui"), ["spec-and-webui-vitest"]);
    assert.equal(String(release.workflow.jobs["spec-and-webui"].if).replace(/\s/g, ""), "always()");
    assert.ok(!/npm test\b/.test(jobRuns(release.workflow.jobs["spec-and-webui"])));
    assert.match(jobRuns(release.workflow.jobs["spec-and-webui"]), /vitest-shard-plan\.mjs --check --shards 2/);
    assert.match(jobRuns(release.workflow.jobs["spec-and-webui"]), /ci-required-gate\.mjs/);
    assert.match(jobRuns(vitest), /npm test -- --shard=\$\{\{ matrix\.shard \}\}\/2/);
  });

  it("keeps the customer candidate path behind the explicit mode", () => {
    for (const id of ["customer-amd64-native", "real-e2e", "customer-release-readiness", "release-package"]) {
      const condition = String(release.workflow.jobs[id].if ?? "");
      assert.match(condition, /inputs\.mode == 'customer-candidate'/, `${id} must require the explicit mode`);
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
