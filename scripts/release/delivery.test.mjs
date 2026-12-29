import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const id = "sha256:" + "a".repeat(64);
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
  put(".gitignore", "inbox/\n");
  put(".dockerignore", "inbox\ndocs/qa\ndocs/reviews\ndocs/plans\ndocs/specs\n");
  put("VERSION", version);
  put("docs/SYSTEM_HANDBOOK.md", "# Handbook");
  put("docs/user-guide/a", "help");
  put("deploy/k8s/helm/lucy/Chart.yaml", 'version: 1.2.3\nappVersion: "9.8.7"\n');
  put("deploy/k8s/helm/lucy/values.yaml", '  bundledKtxVersion: "0.16.0"\n');
  const instanceExample = (intent, access) => JSON.stringify({
    schemaVersion: 1, intent, access, values: { lucy: { version } }
  });
  for (const [intent, access] of [["install", "http"], ["install", "https"], ["upgrade", "http"], ["upgrade", "https"]]) {
    put(`deploy/k8s/examples/instance.${intent}.${access}.example.json`, instanceExample(intent, access));
  }
  mkdirSync(join(dir, "scripts/release"), {recursive:true});
  cpSync(join(root, "scripts/release/delivery.py"), join(dir, "scripts/release/delivery.py"));
  for (const tool of ["node", "npm", "sha256sum", "kubectl"]) put("bin/"+tool, "#!/bin/sh\nexit 95\n");
  put("bin/docker", `#!/bin/sh
case "$1 $2" in
 "buildx inspect") echo linux/amd64 ;;
 "image ls") exit 0 ;;
 "image inspect") echo '[{"Id":"${id}","Os":"linux","Architecture":"amd64"}]' ;;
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
  function run(args, error) {
    const r = spawnSync(python, ["-B", "scripts/release/delivery.py", ...args], { cwd: dir, env, encoding:"utf8" });
    if (error) {
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, error);
    } else {
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    }
  }
  const get = name => JSON.parse(readFileSync(join(dir, name), "utf8"));
  return { sha, put, run, get };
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
  put("deploy/k8s/examples/instance.upgrade.http.example.json", JSON.stringify({
    schemaVersion: 1, intent: "upgrade", access: "http", values: { lucy: { version: "0.42.0" } }
  }));
  run(["plan", version, sha, rev], /instance\.upgrade\.http\.example\.json lucy\.version/);
  put("deploy/k8s/examples/instance.upgrade.http.example.json", JSON.stringify({
    schemaVersion: 1, intent: "upgrade", access: "http", values: { lucy: { version } }
  }));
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
