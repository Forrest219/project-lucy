// Negative/contract tests for the customer release pipeline wiring (Spec §8.3, Plan T14).
// They parse the real workflow and scripts; a customer package or tag must be impossible without
// customer-release-readiness, and the amd64 single-arch / no-rebuild / no `buildx create --use` rules must hold.
//
// The daily verification was split out into .github/workflows/lucy-ci.yml (Spec v1.0 §4.1). This file
// still owns the CUSTOMER RELEASE anti-bypass contract, and it now also reads the daily workflow so
// that the split cannot be used to walk around the gate: the daily workflow must not be able to
// publish, and the release workflow must not be reachable from a pull request.
import { bindCandidate, resolveDigest } from "./bind-candidate-image.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { REQUIRED_EXISTING_GATES } from "../e2e/verify-evidence.mjs";
import { REPO_ROOT } from "../e2e/lib/common.mjs";

const WORKFLOW_PATH = path.join(REPO_ROOT, ".github/workflows/lucy-release.yml");
const DAILY_WORKFLOW_PATH = path.join(REPO_ROOT, ".github/workflows/lucy-ci.yml");
const workflowText = readFileSync(WORKFLOW_PATH, "utf8");
const workflow = parse(workflowText);
const jobs = workflow.jobs;

const dailyWorkflowText = readFileSync(DAILY_WORKFLOW_PATH, "utf8");
const dailyWorkflow = parse(dailyWorkflowText);
const dailyJobs = dailyWorkflow.jobs;

// YAML comments carry the rationale of the split; they must never be read as configuration.
const stripYamlComments = (text) =>
  text
    .split("\n")
    .map((line) => {
      if (line.trim().startsWith("#")) return "";
      const index = line.indexOf(" #");
      return index === -1 ? line : line.slice(0, index);
    })
    .join("\n");
const dailyWorkflowCode = stripYamlComments(dailyWorkflowText);
const workflowCode = stripYamlComments(workflowText);

const needsOf = (name) => {
  const needs = jobs[name]?.needs ?? [];
  return Array.isArray(needs) ? needs : [needs];
};

function transitiveNeeds(name, seen = new Set()) {
  for (const dep of needsOf(name)) {
    if (!seen.has(dep)) {
      seen.add(dep);
      transitiveNeeds(dep, seen);
    }
  }
  return seen;
}

const stepsText = (job) => (jobs[job].steps ?? []).map((step) => `${step.run ?? ""}\n${step.uses ?? ""}`).join("\n");
const releaseJobs = Object.keys(jobs).filter((name) => /customer-release|release-package|customer-amd64-native/.test(name));

const gate = (snippet) => spawnSync("bash", ["-c", `source "${REPO_ROOT}/scripts/gates/k8s-gate-lib.sh"; ${snippet}`], { cwd: REPO_ROOT, encoding: "utf8" });
const DIGEST = `sha256:${"a".repeat(64)}`;

describe("release workflow cannot produce a customer release without customer-release-readiness", () => {
  it("renames the smoke jobs that were mistaken for E2E gates, everywhere", () => {
    assert.ok(jobs["demo-db-smoke"] && jobs["postgres-demo-db-smoke"]);
    assert.ok(dailyJobs["demo-db-smoke"] && dailyJobs["postgres-demo-db-smoke"]);
    assert.ok(!jobs["demo-e2e"] && !jobs["postgres-demo-e2e"]);
    assert.ok(!dailyJobs["demo-e2e"] && !dailyJobs["postgres-demo-e2e"]);
    assert.ok(!/\bdemo-e2e\b|\bpostgres-demo-e2e\b/.test(workflowText), "no stale job name remains in a needs list or comment");
    assert.ok(!/\bdemo-e2e\b|\bpostgres-demo-e2e\b/.test(dailyWorkflowText), "no stale job name remains in the daily workflow");
    const readiness = readFileSync(path.join(REPO_ROOT, "scripts/gates/p1-release-readiness.mjs"), "utf8");
    assert.ok(!/"demo-e2e"|"postgres-demo-e2e"/.test(readiness));
  });

  it("stamps build provenance for both database smoke builds on daily and tag workflows", () => {
    for (const workflowJobs of [dailyJobs, jobs]) {
      for (const [job, command] of [["demo-db-smoke", "npm run smoke:p0:demo"], ["postgres-demo-db-smoke", "npm run smoke:p0:postgres-demo"]]) {
        const step = workflowJobs[job].steps.find((candidate) => candidate.run === command);
        assert.equal(step?.env?.LUCY_GIT_SHA, "${{ github.sha }}", `${job} must stamp the checked-out commit`);
        assert.equal(String(step?.env?.LUCY_GIT_DIRTY), "0", `${job} must stamp the clean checkout`);
      }
    }
  });

  it("customer-release-readiness is a job and release-package transitively depends on it", () => {
    assert.ok(jobs["customer-release-readiness"]);
    assert.ok(needsOf("release-package").includes("customer-release-readiness"));
    for (const dep of ["real-e2e", "customer-amd64-native", "demo-db-smoke", "postgres-demo-db-smoke", "k8s-upgrade-gate"]) {
      assert.ok(transitiveNeeds("release-package").has(dep), `release-package must (transitively) depend on ${dep}`);
    }
  });

  it("every job that can publish or tag a customer artifact depends on the readiness gate (or only pushes the candidate)", () => {
    for (const name of releaseJobs) {
      const text = stepsText(name);
      const publishesRelease = /imagetools create|release:artifacts|upload-artifact@[^\s]*[\s\S]*lucy-release-artifacts/.test(text) || name === "release-package";
      if (publishesRelease) {
        assert.ok(transitiveNeeds(name).has("customer-release-readiness"), `${name} publishes without customer-release-readiness`);
      }
    }
    // The only job that pushes before the gate pushes a `candidate-` tag, never a customer tag.
    const native = stepsText("customer-amd64-native");
    assert.match(native, /candidate-amd64-/);
    assert.ok(!/TAG="customer-/.test(native), "the native job must not mint a customer release tag");
  });

  it("the readiness job re-verifies with the one verifier and checks the signed archive", () => {
    const text = stepsText("customer-release-readiness");
    assert.match(text, /archive-evidence\.mjs --verify/);
    assert.match(text, /gate:customer-release/);
    assert.ok(needsOf("customer-release-readiness").includes("real-e2e"));
  });

  it("real-e2e needs a protected runner and the candidate; it never falls back to a hosted headless runner", () => {
    const runsOn = jobs["real-e2e"]["runs-on"];
    assert.ok(Array.isArray(runsOn) && runsOn.includes("self-hosted") && runsOn.includes("lucy-protected"), JSON.stringify(runsOn));
    assert.ok(needsOf("real-e2e").includes("customer-amd64-native"));
    assert.ok(!("continue-on-error" in jobs["real-e2e"]), "a failing real E2E must not be allowed to continue");
    const text = stepsText("real-e2e");
    for (const required of ["prepare-environment.mjs", "--mode release", "deploy-candidate.sh", "run-security.mjs", "e2e:real:management", "run-agent-journey.mjs", "collect-gate-results.mjs", "archive-evidence.mjs"]) {
      assert.ok(text.includes(required), `real-e2e is missing ${required}`);
    }
    assert.ok(!/--allow-unisolated-local/.test(text), "the isolation override is for local runs only");
  });

  it("real-e2e passes --external to every external runner; run-agent-journey would otherwise start local source", () => {
    const text = stepsText("real-e2e");
    // The whole "runners" block must invoke each of the three external-aware runners with --external,
    // so the registered MCP URL is the only target contacted. run-agent-journey was the easy one to
    // miss; assert it explicitly here (Spec §6.5, §8.3).
    assert.match(text, /run-security\.mjs --run "\$\{RUN\}" --external/);
    assert.match(text, /e2e:real:management -- --run "\$\{RUN\}" --external/);
    assert.match(text, /run-agent-journey\.mjs --run "\$\{RUN\}" --external/);
  });

  it("promotes the tested digest and never rebuilds after the gates", () => {
    const text = stepsText("release-package");
    assert.match(text, /imagetools create/);
    assert.ok(!/docker build(?!x)|buildx build|docker push/.test(text), "release-package must not build or push a new image");
    assert.match(text, /promoted digest .* differs from the tested candidate/);
    assert.match(text, /customer-amd64-\$\{LUCY_VERSION\}/, "default release tag is the single-arch amd64 form");
  });
});

describe("customer image stays linux/amd64 single-arch and G1–G4 are not weakened", () => {
  it("no arm64 or multi-arch build, no QEMU, no builder creation anywhere in the workflow", () => {
    assert.ok(!/linux\/arm64/.test(workflowText), "arm64 must not appear in the customer pipeline");
    assert.ok(!/setup-qemu-action|setup-buildx-action/.test(workflowText));
    assert.ok(!/buildx create/.test(workflowText));
    assert.ok(!/linux\/amd64,linux\/arm64/.test(workflowText));
  });

  it("no script or workflow runs `docker buildx create --use` (it would pollute the default builder)", () => {
    const offenders = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (["node_modules", "inbox", ".git"].includes(entry.name)) continue;
          walk(full);
        } else if (/\.(sh|mjs|yml|yaml)$/.test(entry.name) && !/\.test\.mjs$/.test(entry.name)) {
          if (/buildx\s+create[^\n]*--use|--use[^\n]*buildx\s+create/.test(readFileSync(full, "utf8"))) offenders.push(path.relative(REPO_ROOT, full));
        }
      }
    };
    for (const dir of ["scripts", "deploy", ".github"]) walk(path.join(REPO_ROOT, dir));
    assert.deepEqual(offenders, []);
  });

  it("the native job runs G1, G2, G3, G4, G4b, G5 and G8 and records each against the candidate digest", () => {
    const text = stepsText("customer-amd64-native");
    for (const name of ["g1-metadata-arch", "g2-elf-arch", "g3-runtime-smoke", "g4-ktx-version", "g4b-python-runtime", "g5-image-purity", "g8-k8s-contract"]) {
      assert.ok(text.includes(name), `native job does not record ${name}`);
      assert.ok(REQUIRED_EXISTING_GATES.includes(name), `${name} must be a required gate for the verifier`);
    }
    assert.match(text, /assert-image-elf-arch\.sh "\$\{IMAGE_REF\}" amd64/, "ELF architecture is checked, not just metadata");
    assert.match(text, /record-gate-result\.mjs --results-dir release\/results/);
    assert.match(text, /--platform linux\/amd64/);
    assert.ok(!/continue-on-error/.test(JSON.stringify(jobs["customer-amd64-native"])));
  });

  it("probes the pushed candidate digest with no-build compose", () => {
    const text = stepsText("customer-amd64-native");
    assert.match(text, /verify-candidate-runtime\.mjs/);
    assert.match(text, /--image-ref "\$\{IMAGE_REF\}"/);
    assert.match(text, /--name candidate-runtime/);
    assert.ok(text.includes("--file scripts/release/Dockerfile.g5"));
    assert.ok(text.includes("bind-candidate-image.mjs resolve"));
    assert.ok(stepsText("release-package").includes("scripts/gates/image_purity.py --image"));
    assert.ok(stepsText("spec-and-webui").includes("node scripts/release/runtime-files.mjs"));
    assert.ok(!/npm run smoke:p0:docker\b/.test(text), "candidate job must not rebuild via smoke:p0:docker");
    const compose = readFileSync(path.join(REPO_ROOT, "deploy/compose/docker-compose.candidate-amd64-probe.yml"), "utf8");
    assert.ok(!/^\s*build\s*:/m.test(compose), "candidate compose must declare no build");
    assert.match(compose, /pull_policy:\s*never/);
    assert.match(compose, /127\.0\.0\.1::7879/);
    assert.match(compose, /127\.0\.0\.1::5174/);
  });

  it("the local customer build script keeps its amd64-only, non-default-builder behavior", () => {
    const script = readFileSync(path.join(REPO_ROOT, "scripts/release/build-customer-amd64-image.sh"), "utf8");
    assert.match(script, /--platform linux\/amd64/);
    assert.doesNotMatch(script, /docker buildx use /);
    assert.ok(script.includes('cp scripts/release/Dockerfile.g5 "$DOCKERFILE_GEN"'));
    assert.ok(script.includes("node scripts/release/runtime-files.mjs"));
    assert.ok(script.includes('image_purity.py --image "$IMAGE"'));
    assert.ok(script.includes('image-runtime-smoke.sh "$IMAGE"'));
    assert.ok(!/buildx create/.test(script));
    assert.ok(!/FROM --platform=\$BUILDPLATFORM/.test(readFileSync(path.join(REPO_ROOT, "Dockerfile"), "utf8")));
  });
});

describe("K8s gate scripts bind evidence to the candidate digest", () => {
  it("accepts a registry digest from a runtime imageID and rejects bare config IDs / tags", () => {
    assert.equal(gate(`image_digest_from_id "docker-pullable://ghcr.io/x/lucy@${DIGEST}"`).stdout, DIGEST);
    assert.equal(gate(`image_digest_from_id "ghcr.io/x/lucy@${DIGEST}"`).stdout, DIGEST);
    assert.notEqual(gate(`image_digest_from_id "${DIGEST}"`).status, 0, "a bare config ID is not a registry digest");
    assert.notEqual(gate(`image_digest_from_id "ghcr.io/x/lucy:customer-amd64-0.17.0"`).status, 0, "a tag proves nothing");
  });

  it("fails when the Pod runs another digest, an undigested image, or the expectation is malformed", () => {
    const other = `sha256:${"b".repeat(64)}`;
    assert.equal(gate(`assert_expected_image_digest "ghcr.io/x/lucy@${DIGEST}" "${DIGEST}"`).status, 0);
    const mismatch = gate(`assert_expected_image_digest "ghcr.io/x/lucy@${other}" "${DIGEST}"`);
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /not the candidate/);
    assert.match(gate(`assert_expected_image_digest "ghcr.io/x/lucy:tag" "${DIGEST}"`).stderr, /carries no registry digest/);
    assert.match(gate(`assert_expected_image_digest "ghcr.io/x/lucy@${DIGEST}" "latest"`).stderr, /must be sha256/);
  });

  it("deployment evidence records the digest AND the logical run id, and refuses anything but a single replica", () => {
    const dir = path.join(REPO_ROOT, "inbox", `deployment-evidence-test-${process.pid}`);
    const ok = gate(`mkdir -p "${dir}" && write_deployment_evidence "${dir}/d.json" ns rel "ghcr.io/x/lucy@${DIGEST}" uid-1 1 logical-uuid-x && cat "${dir}/d.json"`);
    assert.equal(ok.status, 0, ok.stderr);
    const doc = JSON.parse(ok.stdout);
    assert.deepEqual({ topology: doc.topology, digest: doc.deployedImageDigest, instance: doc.instanceId, logical: doc.logicalInstanceId }, { topology: "single-replica-k8s", digest: DIGEST, instance: "uid-1", logical: "logical-uuid-x" });
    const two = gate(`write_deployment_evidence "${dir}/e.json" ns rel "ghcr.io/x/lucy@${DIGEST}" uid-1 2 logical-uuid-x`);
    assert.notEqual(two.status, 0);
    assert.match(two.stderr, /single-replica/);
    const noLogical = gate(`write_deployment_evidence "${dir}/f.json" ns rel "ghcr.io/x/lucy@${DIGEST}" uid-1 1 ""`);
    assert.notEqual(noLogical.status, 0);
    assert.match(noLogical.stderr, /logical_instance_id is required/);
    gate(`rm -rf "${dir}"`);
  });

  it("acceptance and release gate expose the digest and evidence options", () => {
    for (const file of ["scripts/gates/k8s-acceptance.sh", "scripts/gates/k8s-release-gate.sh"]) {
      const text = readFileSync(path.join(REPO_ROOT, file), "utf8");
      assert.match(text, /--expect-image-digest/);
      assert.match(text, /--deployment-evidence/);
      assert.equal(spawnSync("bash", ["-n", path.join(REPO_ROOT, file)]).status, 0);
    }
  });

  it("the E2E deploy script is bash-3.2 safe, injects secrets only from files, and pins by digest", () => {
    const file = path.join(REPO_ROOT, "deploy/k8s/security-e2e/deploy-candidate.sh");
    const text = readFileSync(file, "utf8");
    assert.equal(spawnSync("bash", ["-n", file]).status, 0);
    const code = text.replace(/^\s*#.*$/gm, "");
    assert.ok(!/readarray|mapfile|declare -A|\$\{[A-Za-z_]+\[-1\]\}/.test(code));
    assert.match(text, /--from-file=token=/);
    assert.ok(!/--from-literal/.test(text), "no secret may be passed on a command line");
    assert.match(text, /\^sha256:\[0-9a-f\]\{64\}\$/);
    assert.match(text, /--expect-image-digest/);
    assert.match(text, /--deployment-evidence/);
    assert.match(text, /no private configuration is ever copied/);
  });

  it("the isolated deployment profile has no credentials and no fault-injection switch", () => {
    for (const name of ["values.security-e2e.yaml", "networkpolicy.yaml", "deploy-candidate.sh", "README.md"]) {
      const raw = readFileSync(path.join(REPO_ROOT, "deploy/k8s/security-e2e", name), "utf8");
      // Comments and README prose may say there is NO such switch; only live content is checked.
      // B3 mounts the per-run DB password into a K8s Secret via
      // `kubectl create secret generic --from-file=password=<file>`. The string
      // "password" there is the Secret data key, not a literal credential; the
      // value stays in the per-run file (mode 0600). Strip `--from-file=password=...`
      // (including variable references like `${DB_READER_PASSWORD_FILE}`) so the
      // credential check focuses on actual plaintext values.
      const stripped = name === "deploy-candidate.sh"
        ? raw.replace(/--from-file=password="\$\{DB_READER_PASSWORD_FILE\}"/g, "--from-file=<file-reference>")
        : raw;
      const text = name === "README.md" ? stripped : stripped.replace(/^\s*#.*$/gm, "");
      assert.ok(!/password\s*[:=]\s*\S{6,}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|sk-[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/-]{20,}/.test(text), `${name} contains a credential`);
      if (name !== "README.md") assert.ok(!/LUCY_FAULT|fault[-_]?inject|failpoint/i.test(text), `${name} carries a fault switch`);
    }
    const values = parse(readFileSync(path.join(REPO_ROOT, "deploy/k8s/security-e2e/values.security-e2e.yaml"), "utf8"));
    assert.equal(values.replicaCount, 1);
    assert.match(values.image.repository, /^REPLACE-ME-/, "the profile cannot render until a real candidate repository is supplied");
  });
});

describe("the daily/release split cannot be used to walk around the release gate", () => {
  it("the daily workflow carries no customer publish job and no registry write", () => {
    for (const name of ["customer-amd64-native", "real-e2e", "customer-release-readiness", "release-package"]) {
      assert.ok(!dailyJobs[name], `the daily workflow must not contain the customer job ${name}`);
    }
    assert.ok(!/packages:\s*write/.test(dailyWorkflowCode), "the daily workflow must not write to the registry");
    assert.ok(!/imagetools create/.test(dailyWorkflowCode), "the daily workflow must not promote an image");
    assert.ok(!/lucy-release-artifacts/.test(dailyWorkflowCode), "the daily workflow must not emit customer artifacts");
  });

  it("the release workflow is not reachable from a pull request", () => {
    const on = workflow.on ?? workflow[true];
    assert.equal(on.pull_request, undefined, "a pull request must not be able to start the customer release path");
    assert.equal(on.push?.branches, undefined, "a branch push must not be able to start the customer release path");
    assert.deepEqual(on.push.tags, ["v*"]);
  });

  it("the release path still re-runs the daily gates on its own sha", () => {
    // The daily gates are repeated inside the release workflow on purpose: the release path must
    // not infer a pass from an unrelated earlier run. The daily workflow must not replace them.
    for (const id of ["demo-db-smoke", "postgres-demo-db-smoke", "docker-smoke", "k8s-static", "k8s-upgrade-gate", "headless-config", "business-eval-catalog", "spec-and-webui", "ktx-diff-audit"]) {
      assert.ok(jobs[id], `the release workflow must still run the daily gate ${id}`);
    }
    assert.ok(!needsOf("release-package").some((dep) => dep === "ci-required"), "the release path does not borrow the daily aggregate");
  });

  it("no arm64 or multi-arch build appears in either workflow", () => {
    assert.ok(!/linux\/arm64/.test(dailyWorkflowText), "arm64 must not appear in the daily pipeline");
    assert.ok(!/linux\/arm64/.test(workflowText), "arm64 must not appear in the customer pipeline");
    assert.ok(!/setup-qemu-action|setup-buildx-action/.test(dailyWorkflowText));
  });
});

describe("candidate repository and config identity", () => {
  it("binds the formal performance stack using upstream outputs", () => {
    const step = name => jobs[name].steps.find(s => s.run === "node scripts/gates/bind-candidate-image.mjs");
    const mip = "mcp-inquiry-performance-release";
    for (const [key, field] of Object.entries({ IMAGE_REPOSITORY: "repository", IMAGE_REF: "ref", DIGEST: "digest" })) {
      assert.equal(step(mip).env[key], "${{ needs.customer-amd64-native.outputs.image_" + field + " }}");
    }
    assert.match(stepsText(mip), /MIP_CANDIDATE_CONFIG_ID/);
    const stack = readFileSync(path.join(REPO_ROOT, "scripts/uat/lib/mcp-inquiry-performance-docker.mjs"), "utf8");
    const overlay = parse(readFileSync(path.join(REPO_ROOT, "scripts/uat/lib/mcp-inquiry-performance-candidate.yml"), "utf8"));
    assert.equal(overlay.services.lucy.image, overlay.services["lucy-data-init"].image);
    assert.equal(overlay.services.lucy.pull_policy, "never");
    assert.ok(overlay.services.lucy.volumes.includes("../../examples/docker-demo/project-template:/app/examples/docker-demo/project-template:ro"));
    assert.ok(stack.includes("mcp-inquiry-performance-candidate.yml"));
    assert.ok(stack.includes("--no-build"));
    assert.ok(stack.includes("MIP_CANDIDATE_CONFIG_ID"));
    assert.doesNotMatch(stepsText(mip), /c\.imageRepository|docker pull/);
  });

  const config = "sha256:" + "d".repeat(64);
  const repo = "127.0.0.1:34567/rehearsal/project-lucy";
  const ref = repo + "@" + DIGEST;
  const env = { IMAGE_REF: ref, IMAGE_REPOSITORY: repo, DIGEST, GITHUB_SHA: "e".repeat(40), KTX_VERSION: "0.16.0" };
  const candidate = { gitSha: env.GITHUB_SHA, imageDigest: DIGEST, platform: "linux/amd64", ktxVersion: env.KTX_VERSION };
  const image = { Id: config, RepoDigests: [ref], Os: "linux", Architecture: "amd64" };

  it("tags only the inspected ID, even when pull writes output", () => {
    const calls = [];
    const digest = bindCandidate(env, candidate, config, args => {
      calls.push(args);
      return args[0] === "image" ? JSON.stringify([image]) : "untrusted pull output";
    });
    assert.equal(digest, DIGEST);
    assert.deepEqual(calls, [["pull", "--quiet", "--platform", "linux/amd64", ref],
      ["image", "inspect", ref], ["tag", config, "project-lucy:demo"]]);
  });

  it("rejects malformed repository, tag, digest, revision, platform and version before pull", () => {
    let calls = 0;
    for (const bad of [{ IMAGE_REPOSITORY: "" }, { IMAGE_REPOSITORY: "other/repo" },
      { IMAGE_REF: repo + ":latest" }, { DIGEST: config }, { GITHUB_SHA: "" }, { KTX_VERSION: "bad" }]) {
      assert.throws(() => bindCandidate({ ...env, ...bad }, candidate, config, () => calls++));
    }
    for (const bad of [{ gitSha: "a".repeat(40) }, { imageDigest: config }, { platform: "linux/arm64" }]) {
      assert.throws(() => bindCandidate(env, { ...candidate, ...bad }, config, () => calls++));
    }
    assert.equal(calls, 0);
  });

  it("never retags an unrelated config, platform or repository", () => {
    for (const bad of [{ Id: DIGEST }, { RepoDigests: [] }, { Architecture: "arm64" }]) {
      const calls = [];
      assert.throws(() => bindCandidate(env, candidate, config, args => {
        calls.push(args[0]);
        return JSON.stringify([{ ...image, ...bad }]);
      }), /mismatch|differs/);
      assert.deepEqual(calls, ["pull", "image"]);
    }
  });

  it("requires a unique exact repository match regardless of digest order", () => {
    assert.equal(resolveDigest(["other/repo@" + config, ref], repo), DIGEST);
    for (const bad of [[], [repo + "-other@" + DIGEST], [ref, repo + "@" + config],
      [repo + "@sha256:bad"], null]) assert.throws(() => resolveDigest(bad, repo));
    assert.throws(() => resolveDigest([ref], ""));
  });
});
