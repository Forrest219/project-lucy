import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const hash = value => "sha256:" + createHash("sha256").update(value).digest("hex");
const config = JSON.stringify({ architecture: "amd64", os: "linux" });
const id = hash(config);
const manifest = JSON.stringify({ config: { digest: id, size: config.length } });
const platform = hash(manifest);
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
  put(".gitignore", "inbox/\n.fake-*\n");
  put(".dockerignore", "inbox\ndocs/**\n!docs/SYSTEM_HANDBOOK.md\n!docs/user-guide\n!docs/user-guide/**\n");
  put("VERSION", version);
  put("docs/SYSTEM_HANDBOOK.md", "# Handbook");
  put("docs/user-guide/a", "help");
  put("deploy/k8s/helm/lucy/Chart.yaml", 'version: 1.2.3\nappVersion: "9.8.7"\n');
  put("deploy/k8s/helm/lucy/values.yaml", '  bundledKtxVersion: "0.16.0"\n');
  mkdirSync(join(dir, "scripts/release/offline"), {recursive:true});
  cpSync(join(root, "scripts/release/delivery.py"), join(dir, "scripts/release/delivery.py"));
  cpSync(join(root, "scripts/release/offline/proof.py"), join(dir, "scripts/release/offline/proof.py"));
  put("scripts/deploy/image_identity.py", readFileSync(join(root, "scripts/deploy/image_identity.py")));
  put(".fake-oci/index.json", JSON.stringify({ manifests: [{ digest: platform, size: manifest.length }] }));
  for (const blob of [config, manifest]) put(".fake-oci/blobs/" + hash(blob).replace(":", "/"), blob);
  for (const tool of ["node", "npm", "sha256sum", "kubectl"]) put("bin/"+tool, "#!/bin/sh\nexit 95\n");
  put("bin/docker", `#!/bin/sh
case "$1 $2" in
 "buildx inspect") echo linux/amd64 ;;
 "image ls") exit 0 ;;
 "image save") tar -cf - -C .fake-oci index.json blobs ;;
 "image inspect")
  runtime="$(cat .fake-docker-id 2>/dev/null || echo ${id})"
  channel="$(cat .fake-release-channel 2>/dev/null || echo unknown)"
  dirty="$(cat .fake-git-dirty 2>/dev/null || echo false)"
  label="$(cat .fake-schema-label 2>/dev/null || echo 1)"
  revision="$(cat .fake-build-revision 2>/dev/null || git rev-parse HEAD)"
  echo "[{\\"Id\\":\\"$runtime\\",\\"Os\\":\\"linux\\",\\"Architecture\\":\\"amd64\\",\\"RepoDigests\\":[\\"ghcr.io/example/lucy@${digest}\\"],\\"Config\\":{\\"Env\\":[\\"LUCY_VERSION=9.8.7\\"],\\"Labels\\":{\\"io.lucy.build.schema\\":\\"$label\\"}}}]"
  ;;
 "create "*) echo cid ;;
 "cp "*)
  if [ -e .fake-legacy ]; then exit 1; fi
  channel="$(cat .fake-release-channel 2>/dev/null || echo unknown)"
  dirty="$(cat .fake-git-dirty 2>/dev/null || echo false)"
  revision="$(cat .fake-build-revision 2>/dev/null || git rev-parse HEAD)"
  case "$2" in
   cid:/usr/share/lucy/build/VERSION) printf '9.8.7\\n' > "$3" ;;
   cid:/usr/share/lucy/build/BUILD_REVISION) printf '%s\\n' "$revision" > "$3" ;;
   cid:/app/docs)
    cp -R docs "$3"
    if [ -e .fake-extra ]; then mkdir -p "$3/roadmap"; echo internal > "$3/roadmap/plan"; fi
    if [ -e .fake-changed ]; then echo changed > "$3/user-guide/a"; fi
    ;;
   cid:/app/VERSION) printf '9.8.7\\n' > "$3" ;;
   cid:/app/BUILD_REVISION) printf '%s\\n' "$revision" > "$3" ;;
   cid:/usr/share/lucy/build/BUILD_INFO.json)
    printf '{"schemaVersion":1,"productVersion":"9.8.7","releaseChannel":"%s","gitSha":"%s","gitDirty":%s}\\n' "$channel" "$revision" "$dirty" > "$3" ;;
   *) exit 1 ;;
  esac ;;
 "rm -fv") exit 0 ;;
 "pull --platform"|"tag ghcr.io/example/lucy@${digest}") exit 0 ;;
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
test "$LUCY_RELEASE_CHANNEL" = unknown
test "$IMAGE" = "project-lucy:customer-amd64-9.8.7-20260102-$(git rev-parse --short HEAD)"
echo synthetic`);
  put("scripts/gates/build-k8s-delivery-package.sh", `set -eu
test "$1" = --image-tag && test "$2" = "$IMAGE" && test "$3" = --version-suffix && test "$5" = --output && test "$7" = --public-release && test "$#" = 7 || exit 98
"${python}" - "$6" <<'PY'
from pathlib import Path
import hashlib, json, os, sys, tarfile, subprocess
out = Path(sys.argv[1]); base = out.parent/out.name[:-7]; base.mkdir()
info = dict(git=dict(commit=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),dirty=False),
 image=dict(configId='${id}',indexDigest=None,platformManifestDigest='${platform}',platform='linux/amd64',deliveryMode='offline',
 repository='project-lucy',tag=os.environ['IMAGE'].split(':')[1],releaseChannel='unknown'),dependencies=dict(lucy='9.8.7',ktx='0.16.0'),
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
      gates,
      proof: { schemaVersion: 1, productVersion: version, releaseChannel: "unknown", gitSha: sha, gitDirty: false,
        platform: "linux/amd64", configId: id, digest, repository: "ghcr.io/example/lucy" } };
    mutate(e);
    const base = "inbox/ci-evidence";
    put(base + "/candidate-identity.json", JSON.stringify(e.ident));
    put(base + "/image-identity.txt", e.text);
    put(base + "/image-config-id.txt", id + "\n");
    put(base + "/results/existing-gates.json", JSON.stringify({ gates: e.gates }));
    const proofPath = join(dir, base, "results/lucy-build-proof.json");
    if (e.proof !== undefined) put(base + "/results/lucy-build-proof.json", JSON.stringify(e.proof));
    else rmSync(proofPath, { force: true });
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
  assert.deepEqual(get(folder+"build-proof.json"), {
    schemaVersion: 1, productVersion: version, releaseChannel: "unknown", gitSha: sha, gitDirty: false,
    platform: "linux/amd64", configId: id, digest: null, repository: "project-lucy" });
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

test("containerd manifest ID stays distinct from config through build, package and verify", t => {
  const { sha, put, run, get } = fixture(t);
  const folder = "inbox/delivery/" + rev + "/";
  put(".fake-docker-id", platform);
  const step = name => [name, version, sha, rev, "--confirm", name + ":" + sha + ":" + rev];
  const receipt = run(step("build"));
  assert.equal(receipt.dockerId, platform);
  assert.equal(receipt.digests.platformManifestDigest, platform);
  assert.equal(receipt.digests.configId, id);
  assert.equal(get(folder+"build-proof.json").configId, id);
  const gates = get(folder+"gates.json");
  for (const key of Object.keys(gates.evidence)) gates.evidence[key] = "PASS fixture";
  put(folder+"gates.json", JSON.stringify(gates));
  assert.equal(run(step("package")).image.configId, id);
  assert.equal(run(["verify",version,sha,rev]).dockerId, platform);
  receipt.digests.configId = platform;
  put(folder+"image.json", JSON.stringify(receipt));
  run(["verify",version,sha,rev], /invalid platformManifestDigest|configId mismatch/);
});

test("reject unrelated Docker IDs, process docs and altered customer help", t => {
  for (const [flag, value, reason] of [
    [".fake-docker-id", digest, /Docker ID not bound/],
    [".fake-extra", "1", /unexpected image docs/],
    [".fake-changed", "1", /changed image help/],
  ]) {
    const { sha, put, run } = fixture(t);
    put(flag, value);
    run(["build",version,sha,rev,"--confirm","build:"+sha+":"+rev], reason);
  }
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
    [/incomplete CI evidence|missing/, e => { delete e.proof; }],
    [/releaseChannel must be unknown/, e => { e.proof.releaseChannel = "preview"; }],
    [/clean source/, e => { e.proof.gitDirty = true; }],
    [/gitSha/, e => { e.proof.gitSha = "1".repeat(40); }],
    [/platform/, e => { e.proof.platform = "linux/arm64"; }],
    [/configId/, e => { e.proof.configId = "sha256:" + "e".repeat(64); }],
    [/digest/, e => { e.proof.digest = "sha256:" + "f".repeat(64); }],
    [/repository/, e => { e.proof.repository = "ghcr.io/other/lucy"; }],
    [/fields|schemaVersion/, e => { delete e.proof.gitDirty; }],
  ];
  for (const [error, mutate] of cases) run(importArgs(sha, ci(mutate), confirmImport(sha)), error);
});

test("G0 rejects a BUILDPLATFORM stage but tolerates the word in comments", t => {
  const { sha, run, put, git, ci } = fixture(t);
  put("Dockerfile", "FROM --platform=$BUILDPLATFORM scratch\n");
  git("add", ".");
  git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-qm", "bad dockerfile");
  const bad = git("rev-parse", "HEAD");
  const e = ci(x => { x.ident.gitSha = bad; x.text = x.text.replace(sha, bad); x.proof.gitSha = bad; });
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

test("direct build rejects preview, dirty, legacy and unlabeled image identity", t => {
  for (const [file, value, error] of [
    [".fake-release-channel", "preview\n", /releaseChannel must be unknown/],
    [".fake-git-dirty", "true\n", /gitDirty must be false/],
    [".fake-legacy", "1\n", /missing build identity file/],
    [".fake-schema-label", "2\n", /io\.lucy\.build\.schema must be 1/],
  ]) {
    const { sha, put, run } = fixture(t);
    put(file, value);
    run(["build", version, sha, rev, "--confirm", "build:"+sha+":"+rev], error);
  }
});

test("import rejects preview or legacy image identity even when CI proof matches", t => {
  const preview = fixture(t);
  const ok = preview.ci();
  preview.put(".fake-release-channel", "preview\n");
  preview.run(importArgs(preview.sha, ok, confirmImport(preview.sha)), /releaseChannel must be unknown/);
  const legacy = fixture(t);
  const legacyEvidence = legacy.ci();
  legacy.put(".fake-legacy", "1\n");
  legacy.run(importArgs(legacy.sha, legacyEvidence, confirmImport(legacy.sha)), /missing build identity file/);
});

test("legacy receipts stay read-only verifiable but are rejected for new packaging", t => {
  const { sha, put, run, get, dir } = fixture(t);
  const folder = "inbox/delivery/"+rev+"/";
  const confirmed = (step, revision=rev) => [step,version,sha,revision,"--confirm",step+":"+sha+":"+revision];
  run(confirmed("build"));
  const gates = get(folder+"gates.json");
  for (const k of Object.keys(gates.evidence)) gates.evidence[k] = "PASS synthetic/"+k;
  put(folder+"gates.json", JSON.stringify(gates));
  run(confirmed("package"));
  const receipt = get(folder+"image.json");
  delete receipt.proofSha256;
  put(folder+"image.json", JSON.stringify(receipt));
  rmSync(join(dir, folder+"build-proof.json"));
  const manifest = get(folder+"delivery-manifest.json");
  delete manifest.proofSha256;
  put(folder+"delivery-manifest.json", JSON.stringify(manifest));
  assert.deepEqual(run(["verify",version,sha,rev]), manifest);
  const next = "20260103-r2";
  run([...confirmed("package",next),"--reuse",rev], /missing build proof/);
});

test("controlled build scripts bind clean unknown identity without new bare docker run", () => {
  const build = readFileSync(join(root, "scripts/release/build-customer-amd64-image.sh"), "utf8");
  assert.match(build, /LUCY_RELEASE_CHANNEL="unknown"/);
  assert.match(build, /--build-arg "LUCY_RELEASE_CHANNEL=\$\{LUCY_RELEASE_CHANNEL\}"/);
  assert.match(build, /requires clean committed source/);
  assert.match(build, /source changed during controlled build/);
  const verify = readFileSync(join(root, "scripts/release/verify-customer-image.sh"), "utf8");
  assert.match(verify, /proof\.py check-image/);
  assert.match(verify, /requires clean source/);
  const proofTool = readFileSync(join(root, "scripts/release/offline/proof.py"), "utf8");
  assert.match(proofTool, /io\.lucy\.build\.schema/);
  assert.match(proofTool, /\/usr\/share\/lucy\/build/);
  assert.match(proofTool, /"releaseChannel"/);
  for (const file of ["scripts/release/delivery.py", "scripts/release/offline/proof.py",
    "scripts/release/offline/prepare.py", "scripts/release/offline/release.py", "scripts/release/offline/recheck.sh"]) {
    assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /docker(?:'|")?\s*,?\s*(?:'|")?run(?:'|")?\b/);
  }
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
