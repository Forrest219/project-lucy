import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const id = "sha256:" + "a".repeat(64);
const digest = "sha256:" + "b".repeat(64);
const image = "ghcr.io/example/lucy@" + digest;
const rev = "20260102-r1";
const version = "9.8.7";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "lucy-delivery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, data) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data, { mode: 0o700 });
  };
  const env = { HOME: dir, PYTHONDONTWRITEBYTECODE: "1", TMPDIR: tmpdir(), PATH: join(dir, "bin") + ":/usr/bin:/bin", LANG: "C",
    IMAGE: "unsafe", KTX_VERSION: "invalid", BUILDER: "wrong", GIT_CONFIG_NOSYSTEM: "1" };
  const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
  const git = (...args) => execFileSync("git", args, { cwd: dir, env, encoding: "utf8" }).trim();
  put(".github/workflows/lucy-release.yml", "docker build --platform linux/amd64 --build-arg TARGETPLATFORM=linux/amd64 --build-arg TARGETARCH=amd64\n");
  put("Dockerfile", "# FROM must use TARGETPLATFORM, never BUILDPLATFORM\nFROM --platform=$TARGETPLATFORM scratch\n");
  put(".gitignore", "inbox/\n");
  put(".dockerignore", "inbox\ndocs/qa\ndocs/reviews\ndocs/plans\ndocs/specs\n");
  put("VERSION", version);
  put("docs/SYSTEM_HANDBOOK.md", "# Handbook");
  put("docs/user-guide/a", "help");
  put("deploy/k8s/helm/lucy/Chart.yaml", 'version: 1.2.3\nappVersion: "9.8.7"\n');
  put("deploy/k8s/helm/lucy/values.yaml", '  bundledKtxVersion: "0.16.0"\n');
  mkdirSync(join(dir, "scripts/release"), {recursive:true});
  cpSync(join(root, "scripts/release/delivery.py"), join(dir, "scripts/release/delivery.py"));
  for (const tool of ["node", "npm", "sha256sum", "kubectl"]) put("bin/"+tool, "#!/bin/sh\nexit 95\n");
  put("bin/docker", `#!/bin/sh
case "$1 $2" in
 "buildx inspect") echo linux/amd64 ;;
 "image ls") exit 0 ;;
 "image inspect") echo '[{"Id":"${id}","Os":"linux","Architecture":"amd64","RepoDigests":["ghcr.io/example/lucy@${digest}"]}]' ;;
 "pull --platform"|"tag ghcr.io/example/lucy@${digest}") exit 0 ;;
 "run --rm")
  for a; do last=$a; done
  case "$last" in
   LUCY_VERSION) echo 9.8.7 ;;
   /app/BUILD_REVISION) git rev-parse HEAD ;;
   *) exit 1 ;;
  esac ;;
 *) exit 96 ;;
esac`);
  put("bin/helm", `#!/bin/sh
case "$1" in
 lint) test -f "$4" ;;
 package) echo fixture >"$4/lucy-1.2.3.tgz" ;;
 template) echo rendered ;;
 *) exit 97 ;;
esac`);
  put("scripts/release/build-customer-amd64-image.sh", `set -eu
test "$BUILDER" = lucy-amd64
test "$KTX_VERSION" = 0.16.0
test "$IMAGE" = "project-lucy:customer-amd64-9.8.7-20260102-$(git rev-parse --short HEAD)"
echo synthetic`);
  put("scripts/gates/build-k8s-delivery-package.sh", `set -eu
test "$1" = --image-tag && test "$2" = "$IMAGE" && test "$3" = --version-suffix && test "$5" = --output && test "$7" = --public-release && test "$#" = 7 || exit 98
"${python}" - "$6" <<'PY'
from pathlib import Path
import hashlib, json, os, sys, tarfile, subprocess
out = Path(sys.argv[1]); base = out.parent/out.name[:-7]; base.mkdir()
info = dict(git=dict(commit=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),dirty=False),
 image=dict(configId='${id}',indexDigest=None,platformManifestDigest=None,platform='linux/amd64',deliveryMode='offline',
 repository='project-lucy',tag=os.environ['IMAGE'].split(':')[1]),dependencies=dict(lucy='9.8.7',ktx='0.16.0'),
 chart=dict(version='1.2.3',appVersion='9.8.7'))
(base/'BUILD-INFO.json').write_text(json.dumps(info))
with tarfile.open(out,'w:gz') as tf:
 tf.add(base,arcname=base.name)
 tf.add('deploy/k8s/helm/lucy/Chart.yaml',arcname=base.name+'/helm/lucy/Chart.yaml')
 tf.add('deploy/k8s/helm/lucy/values.yaml',arcname=base.name+'/helm/lucy/examples/values.k3s-test.yaml')
digest=hashlib.sha256(out.read_bytes()).hexdigest()
Path(str(out)+'.sha256').write_text(digest+'  '+out.name)
Path(str(out)+'.verification.json').write_text(json.dumps(dict(**info,package=out.name,packageSha256=digest,productionReady=False,localGate='PASS')))
PY`);
  git("init", "-q");
  git("config", "core.abbrev", "12");
  git("add", ".");
  git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-qm", "fixture");
  const sha = git("rev-parse", "HEAD");
  function run(args, error, extra = {}) {
    const r = spawnSync(python, ["-B", "scripts/release/delivery.py", ...args], { cwd: dir, env: { ...env, ...extra }, encoding:"utf8" });
    if (error) {
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, error);
    } else {
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    }
  }
  const get = name => JSON.parse(readFileSync(join(dir, name), "utf8"));
  function ci(mutate = () => {}) {
    const gates = ["g1-metadata-arch", "g2-elf-arch", "g3-runtime-smoke", "g4-ktx-version", "g4b-python-runtime",
      "lucy-version-baked", "lucy-build-revision", "lucy-build-revision-not-env", "g8-k8s-contract"]
      .map(name => ({ name, status: "passed", imageDigest: digest }));
    const e = { ident: { gitSha: sha, imageDigest: digest, platform: "linux/amd64", ktxVersion: "0.16.0", chartVersion: "1.2.3" },
      text: `git_sha=${sha}\nmanifest_digest=${digest}\nlucy_version=9.8.7\nktx_version=0.16.0\nplatforms=linux/amd64\nbuild_host=native-amd64-gha\n`,
      gates };
    mutate(e);
    const base = "inbox/ci-evidence";
    put(base + "/candidate-identity.json", JSON.stringify(e.ident));
    put(base + "/image-identity.txt", e.text);
    put(base + "/image-config-id.txt", id + "\n");
    put(base + "/results/existing-gates.json", JSON.stringify({ gates: e.gates }));
    return join(dir, base);
  }
  return { sha, put, run, get, git, ci, dir };
}

test("stable identity, strict inputs, no implicit execution", t => {
  const { sha, run, put } = fixture(t);
  const p = run(["plan", version, sha, rev]);
  assert.deepEqual(p, run(["plan", version, sha.slice(0,8), rev]));
  assert.equal(p.image, "project-lucy:customer-amd64-9.8.7-20260102-"+sha.slice(0,8));
  assert.equal(p.helm, "lucy-helm-v260102-r1.tgz");
  assert.equal(p.latest, false);
  assert.equal(p.productionReady, false);
  for (const bad of ["20260230-r1", "../r1", "20260101-r0", "20260102-test"])
    run(["plan", version, sha, bad], /delivery stopped/);
  run(["plan", "1.0.0", sha, rev], /mismatch/);
  run(["plan", version, "deadbeef", rev], /commit/);
  for (const step of ["build", "package"])
    run([step, version, sha, rev], /confirmation/);
  run(["build", version, sha, rev, "--confirm", sha+":20260102-r2"], /confirmation/);
  run(["build", version, sha, rev, "--confirm", "package:"+sha+":"+rev], /confirmation/);
  run(["preflight", version, sha, rev]);
  put("untracked", "wip");
  run(["preflight", version, sha, rev], /dirty/);
});

test("simulated package, mandatory gates, digest binding, repackage and tamper detection", t => {
  const { sha, put, run, get } = fixture(t);
  const folder = "inbox/delivery/"+rev+"/";
  const confirmed = (step, revision=rev) => [step,version,sha,revision,"--confirm",step+":"+sha+":"+revision];
  run(confirmed("build"));
  run(confirmed("build"), /exists/);
  run(confirmed("package"), /G0/);
  const gates = get(folder+"gates.json");
  for (const k of Object.keys(gates.evidence)) gates.evidence[k] = "PASS synthetic/"+k;
  put(folder+"gates.json", JSON.stringify({...gates, dockerId:"wrong"}));
  run(confirmed("package"), /identity/);
  put(folder+"gates.json", JSON.stringify(gates));
  const m = run(confirmed("package"));
  assert.equal(m.image.configId,id);
  assert.deepEqual(run(["verify",version,sha,rev]),m);
  run(confirmed("package"), /exists/);
  const next = "20260103-r2";
  const n = run([...confirmed("package",next),"--reuse",rev]);
  assert.equal(n.plan.image,m.plan.image);
  assert.notEqual(n.plan.package,m.plan.package);
  assert.deepEqual(run(["verify",version,sha,next,"--reuse",rev]),n);
  put(folder+m.plan.helm,"tampered");
  run(["verify",version,sha,rev],/checksum/);
});

const importArgs = (sha, evidence, extra = []) =>
  ["import", version, sha, rev, "--image", image, "--evidence", evidence, "--ci-run", "123", ...extra];
const confirmImport = sha => ["--confirm", "import:" + sha + ":" + rev];

test("import adopts the CI image by digest, fills only CI-backed gates and cannot be packaged without the rest", t => {
  const { sha, run, get, ci } = fixture(t);
  const evidence = ci();
  run(importArgs(sha, evidence), /confirmation/);
  run(importArgs(sha, evidence, ["--reuse", "20260101-r1", ...confirmImport(sha)]), /reuse/);
  const receipt = run(importArgs(sha, evidence, confirmImport(sha)));
  assert.equal(receipt.source.manifestDigest, digest);
  assert.equal(receipt.source.configId, id);
  assert.equal(receipt.source.buildHost, "native-amd64-gha");
  const folder = "inbox/delivery/" + rev + "/";
  const gates = get(folder + "gates.json").evidence;
  for (const g of ["G0", "G1", "G2", "G3", "G4", "G4b", "G4c", "G4d", "G8"]) assert.match(gates[g], /^PASS /, g);
  for (const g of ["G6", "H1", "H3", "H4"]) assert.equal(gates[g], "", g);
  run(importArgs(sha, evidence, confirmImport(sha)), /exists|tag already/);
  run(["package", version, sha, rev, "--confirm", "package:" + sha + ":" + rev], /G6/);
});

test("import rejects tag refs, foreign evidence and ungated or non-native images", t => {
  const { sha, run, ci } = fixture(t);
  const ok = ci();
  run(["import", version, sha, rev, "--image", "ghcr.io/example/lucy:latest", "--evidence", ok, "--ci-run", "1",
    ...confirmImport(sha)], /pinned by sha256/);
  run(["import", version, sha, rev, "--image", image, "--evidence", ok, "--ci-run", "x", ...confirmImport(sha)], /run id/);
  run(["plan", version, sha, rev, "--image", image], /import/);
  const cases = [
    [/different product commit/, e => { e.ident.gitSha = "0".repeat(40); }],
    [/different image digest/, e => { e.ident.imageDigest = "sha256:" + "c".repeat(64); }],
    [/natively/, e => { e.text = e.text.replace("native-amd64-gha", "local-arm64"); }],
    [/KTX/, e => { e.ident.ktxVersion = "0.15.0"; }],
    [/not a pass bound/, e => { e.gates[2].status = "failed"; }],
    [/not a pass bound/, e => { e.gates[4].imageDigest = "sha256:" + "d".repeat(64); }],
    [/not a pass bound/, e => { e.gates.pop(); }],
  ];
  for (const [error, mutate] of cases) run(importArgs(sha, ci(mutate), confirmImport(sha)), error);
});

test("G0 rejects a BUILDPLATFORM stage but tolerates the word in comments", t => {
  const { sha, run, put, git, ci } = fixture(t);
  put("Dockerfile", "FROM --platform=$BUILDPLATFORM scratch\n");
  git("add", ".");
  git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-qm", "bad dockerfile");
  const bad = git("rev-parse", "HEAD");
  const e = ci(x => { x.ident.gitSha = bad; x.text = x.text.replace(sha, bad); });
  run(["import", version, bad, rev, "--image", image, "--evidence", e, "--ci-run", "1", ...confirmImport(bad)], /G0/);
});

test("packaging-commit exception is a closed table of approved revisions", t => {
  const { sha, run, git } = fixture(t);
  git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "--allow-empty", "-qm", "delivery child");
  const child = git("rev-parse", "HEAD");
  run(["plan", version, sha, rev], /packaging commit exception is not approved/, { LUCY_PACKAGE_COMMIT: child });
  run(["plan", "0.44.1", "e8b531a486d167e0d058999580952ad032e9750f", "20261223-r2"],
    /not approved/, { LUCY_PACKAGE_COMMIT: child });
});

test("impact separates keeping the original release, same-commit repack and a new build", t => {
  const { git, run, sha, put } = fixture(t);
  const impact = () => run(["impact", version, git("rev-parse", "HEAD"), rev, "--base", sha]);
  const commit = () => {
    git("add", ".");
    git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-qm", "change");
  };
  assert.equal(impact().requestedPackage, "L1");
  put("docs/reviews/note.md", "reviewed");
  commit();
  const docs = impact();
  assert.equal(docs.existingRelease, "L0");
  assert.equal(docs.requestedPackage, "L2");
  assert.equal(docs.authorization, false);
  put("docs/user-guide/customer.md", "user help");
  commit();
  assert.deepEqual(impact().reviewRequired, ["docs/user-guide/customer.md"]);
  assert.equal(impact().existingRelease, null);
  git("mv", "docs/user-guide/customer.md", "docs/reviews/moved.md");
  const previous = git("rev-parse", "HEAD");
  commit();
  assert.equal(run(["impact", version, git("rev-parse", "HEAD"), rev, "--base", previous]).existingRelease, null);
  run(["impact", version, git("rev-parse", "HEAD"), rev, "--base", "bad"], /full SHA/);
});

test("offline delivery binds both upgrades, failed-batch reuse and dual publication to reviewed assets", () => {
  execFileSync("python3", ["-B", "scripts/release/offline/check_contract.py"], { cwd: root });
});

test("offline workflow keeps manual authorization and both matrix joins", async () => {
  const { parse } = await import("yaml");
  const workflow = parse(readFileSync(join(root, ".github/workflows/lucy-offline-delivery.yml"), "utf8"));
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.deepEqual(workflow.permissions, { contents: "read", actions: "read" });
  const jobs = workflow.jobs;
  for (const id of ["upgrade", "readback"]) {
    assert.deepEqual(jobs[id].strategy.matrix.slot, [0, 1]);
    assert.equal(jobs[id].strategy["fail-fast"], false);
  }
  assert.equal(jobs.package.needs, "upgrade");
  assert.equal(jobs.upgrade.needs, "candidate");
  assert.deepEqual(jobs.latest.needs, ["guard", "readback"]);
  for (const [id, job] of Object.entries(jobs)) {
    if (["latest", "publish"].includes(id)) {
      assert.equal(job.environment, "lucy-customer-" + id);
      assert.match(job.if, new RegExp("inputs.mode == '" + id + "'"));
    } else {
      assert.doesNotMatch(JSON.stringify(job), /LUCY_CUSTOMER_TOKEN/);
    }
    for (const step of job.steps.filter(s => s.uses?.startsWith("actions/upload-artifact@"))) {
      assert.match(step.with.path, /^inbox\/(?:[^/]+\.gpg|receipt\.json|customer-publication\.json)$/);
    }
  }
});
