#!/usr/bin/env python3
"""Single public offline delivery workflow. No network publication or deployment."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent / "offline"))
import proof
CHART = Path("deploy/k8s/helm/lucy")
BUILDER = "lucy-amd64"
PLATFORM = "linux/amd64"
MAX_SIZE = 2 ** 31
GATES = ("G0", "G1", "G2", "G3", "G4", "G4b", "G4c", "G4d", "G6", "G8", "H1", "H3", "H4")
DIGEST = r"sha256:[a-f0-9]{64}"
# Approved "package from a delivery-only child commit" exceptions. The image is always built (or imported from a
# verified native CI run) at the product commit; the packaging commit may only fix the four instance samples and
# these two tools. Each entry binds one revision to one product version, product commit and image reuse source.
APPROVED_PACKAGING = {
    "20261215-r5": dict(version="0.42.3", product="cdca3651794ff2c2c7f34adbfc78cc33eed8def6", reuse="20261215-r3"),
    "20261223-r1": dict(version="0.44.1", product="e8b531a486d167e0d058999580952ad032e9750f", reuse=None),
    "20261224-r1": dict(version="0.44.2", product="6f59e66d6f6fa0d663db9b04cab0726a6e410a72", reuse=None),
}
APPROVED_PRODUCTS = {(v["version"], v["product"]) for v in APPROVED_PACKAGING.values()}
CI_GATES = ("g1-metadata-arch", "g2-elf-arch", "g3-runtime-smoke", "g4-ktx-version", "g4b-python-runtime",
            "lucy-version-baked", "lucy-build-revision", "lucy-build-revision-not-env", "g8-k8s-contract")
PACKAGING_EXAMPLE_PATHS = (
    "deploy/k8s/examples/instance.install.http.example.json",
    "deploy/k8s/examples/instance.install.https.example.json",
    "deploy/k8s/examples/instance.upgrade.http.example.json",
    "deploy/k8s/examples/instance.upgrade.https.example.json",
)
PACKAGING_SCRIPT_PATHS = (
    "scripts/release/delivery.py",
    "scripts/gates/build-k8s-delivery-package.sh",
)
ALLOWED_PACKAGING_PATHS = PACKAGING_EXAMPLE_PATHS + PACKAGING_SCRIPT_PATHS


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def output(*cmd):
    return subprocess.check_output(cmd, text=True, cwd=ROOT).strip()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, doc):
    with path.open("x", encoding="utf-8") as f:
        json.dump(doc, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write("\n")


def sha(path):
    with path.open("rb") as f:
        h = hashlib.sha256()
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
        return h.hexdigest()


def field(path, key):
    values = re.findall(r'^[ \t]*' + key + r':[ \t]*"?([0-9]+\.[0-9]+\.[0-9]+)"?[ \t]*$',
                        path.read_text(encoding="utf-8"), re.M)
    require(len(values) == 1, f"expected one numeric {key} in {path}")
    return values[0]


def git_blob(commit, rel):
    return subprocess.check_output(["git", "show", f"{commit}:{rel}"], cwd=ROOT)


def repository_for(ref):
    return proof.repository_for(ref)


def build_proof_doc(version, commit, config_id, repository, digest):
    return {"schemaVersion": 1, "productVersion": version, "releaseChannel": "unknown",
            "gitSha": commit, "gitDirty": False, "platform": PLATFORM,
            "configId": config_id, "digest": digest, "repository": repository}


def expected_proof_context(p, receipt):
    source = receipt.get("source")
    if source:
        require(source.get("configId") == proof.receipt_config(receipt) and
                re.fullmatch(r"ghcr\.io/[a-z0-9._/-]+@(" + DIGEST + r")", source.get("registryRef", "")),
                "invalid image source")
        return repository_for(source["registryRef"]), source["manifestDigest"]
    return repository_for(receipt["plan"]["image"]), None


def validate_build_proof(directory, p, receipt, require_present=False):
    path = directory / "build-proof.json"
    recorded = receipt.get("proofSha256")
    if path.exists():
        require(path.is_file() and not path.is_symlink() and recorded == sha(path),
                "build proof mismatch")
        require(receipt.get("format") == 1 and receipt.get("platform") == PLATFORM and
                receipt.get("entry") in ("direct-build", "ci-import"),
                "build receipt format fields are incomplete")
        doc = read(path)
        repository, digest = expected_proof_context(p, receipt)
        proof.validate_proof(doc, product_version=p["version"], git_sha=p["commit"],
                             config_id=proof.receipt_config(receipt), repository=repository, digest=digest)
        return doc
    require(recorded is None, "build proof file missing")
    require(not require_present,
            "missing build proof; legacy batch cannot be used for new delivery")
    return None


def short_sha(commit):
    short = output("git", "-c", "core.abbrev=8", "rev-parse", "--short", commit)
    require(short == commit[:8], "short SHA collision")
    return short


def packaging_env_commit():
    value = os.environ.get("LUCY_PACKAGE_COMMIT")
    if value is None or value == "":
        return None
    require(re.fullmatch(r"[0-9a-f]{40}", value),
            "LUCY_PACKAGE_COMMIT must be the full 40-hex packaging HEAD")
    return value


def validate_packaging_examples(product_commit, packaging_commit, version):
    for rel in PACKAGING_EXAMPLE_PATHS:
        product = git_blob(product_commit, rel)
        head = git_blob(packaging_commit, rel)
        doc = json.loads(product.decode("utf-8"))
        old = doc["values"]["lucy"]["version"]
        require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", old), f"{rel}: product lucy.version")
        require(old != version, f"{rel}: product lucy.version already {version}")
        token_old = f'"{old}"'.encode("ascii")
        token_new = f'"{version}"'.encode("ascii")
        require(product.count(token_old) == 1, f"{rel}: expected one exact version token")
        expected = product.replace(token_old, token_new, 1)
        require(head == expected,
                f"{rel}: must be product bytes with one exact version replacement")


def validate_packaging_exception(product_commit, packaging_commit, version):
    require((version, product_commit) in APPROVED_PRODUCTS,
            "only an approved product commit may be repackaged")
    require(not output("git", "diff", "--summary", "--no-renames", product_commit, packaging_commit),
            "file modes, creation and deletion must not change")
    require(packaging_commit == output("git", "rev-parse", "HEAD"),
            "LUCY_PACKAGE_COMMIT must equal checked-out HEAD")
    require(not output("git", "status", "--porcelain", "--untracked-files=all"),
            "dirty source")
    parents = output("git", "rev-list", "--parents", "-n1", packaging_commit).split()
    require(len(parents) == 2, "packaging HEAD must be single-parent")
    require(parents[0] == packaging_commit and parents[1] == product_commit,
            "packaging HEAD parent must be the product commit")
    tagged = output("git", "rev-parse", f"v{version}^{{commit}}")
    require(tagged == product_commit, f"v{version} must point at the product commit")
    names = [line for line in output(
        "git", "diff", "--name-only", "--no-renames",
        f"{product_commit}..{packaging_commit}").splitlines() if line]
    require(sorted(names) == sorted(ALLOWED_PACKAGING_PATHS),
            "packaging diff must be exactly the six allowed files")
    validate_packaging_examples(product_commit, packaging_commit, version)


def resolve_source_identity(version=None, product_commit=None):
    """Resolve product vs packaging commits. Shared by delivery.py and the packager shell."""
    version = version or (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "expected X.Y.Z version")
    head = output("git", "rev-parse", "HEAD")
    env_commit = packaging_env_commit()
    if env_commit is None:
        if product_commit is None:
            full = head
        else:
            full = output("git", "rev-parse", "--verify", product_commit + "^{commit}")
            require(full == head, "commit does not identify checked-out HEAD")
        return dict(commit=full, short=short_sha(full), packagingCommit=None, version=version)
    if product_commit is None:
        parents = output("git", "rev-list", "--parents", "-n1", head).split()
        require(len(parents) == 2, "packaging HEAD must be single-parent")
        full = parents[1]
    else:
        full = output("git", "rev-parse", "--verify", product_commit + "^{commit}")
    validate_packaging_exception(full, env_commit, version)
    return dict(commit=full, short=short_sha(full), packagingCommit=env_commit, version=version)


def plan(version, commit, revision):
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "expected X.Y.Z")
    require(re.fullmatch(r"[0-9a-f]{8,40}", commit), "expected 8-40 lowercase hex commit")
    require(re.fullmatch(r"[0-9]{8}-r[1-9][0-9]*", revision), "expected YYYYMMDD-rN")
    datetime.datetime.strptime(revision[:8], "%Y%m%d")
    identity = resolve_source_identity(version=version, product_commit=commit)
    full = identity["commit"]
    require(full.startswith(commit), "commit does not identify product revision")
    require((ROOT / "VERSION").read_text().strip() == version == field(ROOT / CHART / "Chart.yaml", "appVersion"),
            "VERSION / Chart.appVersion mismatch")
    return dict(schemaVersion=1, version=version, commit=full, revision=revision,
                chartVersion=field(ROOT / CHART / "Chart.yaml", "version"),
                ktxVersion=field(ROOT / CHART / "values.yaml", "bundledKtxVersion"),
                platform=PLATFORM, builder=BUILDER, productionReady=False, latest=False,
                image=f"project-lucy:customer-amd64-{version}-{revision[:8]}-{full[:8]}",
                package=f"lucy-k8s-integration-delivery-{revision}.tar.gz",
                helm=f"lucy-helm-v{revision[2:]}.tgz",
                releaseTags=[f"lucy-k8s-integration-{revision}", revision])


def fingerprint(receipt):
    return hashlib.sha256(json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def impact(p, base):
    """Conservative advice only. Never substitutes the requested build identity."""
    ledger = ROOT / "docs/releases" / ("v" + p["version"] + ".json")
    pub = read(ledger).get("customerPublication", {}) if ledger.exists() else {}
    base = base or pub.get("productCommit")
    require(re.fullmatch(r"[a-f0-9]{40}", base or ""), "--base requires the published full SHA")
    require(output("git", "rev-parse", "--verify", base+"^{commit}") == base, "unknown baseline")
    subprocess.run(["git", "merge-base", "--is-ancestor", base, p["commit"]], cwd=ROOT, check=True)
    # No rename folding or quoted path parsing. Treat deletes, moves out of scope,
    # unknown files and all customer-facing content as build-affecting.
    raw = subprocess.check_output(["git", "diff", "--no-renames", "--ignore-submodules=none",
                                   "--name-only", "-z", base, p["commit"], "--"], cwd=ROOT)
    paths = [os.fsdecode(x) for x in raw.split(b"\0") if x]
    def advisory_only(path):
        return (path == "docs/README.md" or path.startswith((".github/workflows/", "docs/releases/", "docs/plans/",
                                 "docs/specs/", "docs/governance/", "webui/docs/",
                                 "docs/reviews/", "docs/backlog/", "docs/qa/"))
                or (path.startswith(("scripts/gates/", "webui/server/__tests__/"))
                    and path.endswith((".test.mjs", ".test.ts"))))
    material = [x for x in paths if not advisory_only(x)]
    reviewed = None
    if base == pub.get("productCommit") and pub.get("productionReady") is False:
        receipt = {k: pub[k] for k in ("revision", "productCommit", "assets", "productionReady")}
        reviewed = dict(revision=pub["revision"], fingerprint=fingerprint(receipt))
    return dict(publication=reviewed, base=base, requested=p["commit"], changed=paths, reviewRequired=material,
                existingRelease="L0" if not material else None,
                requestedPackage="L1" if base == p["commit"] else "L2",
                sameCommit=base == p["commit"], authorization=False, productionReady=False)


def current_packaging_commit(version, product_commit):
    return resolve_source_identity(version=version, product_commit=product_commit)["packagingCommit"]


def preflight(p):
    identity = resolve_source_identity(version=p["version"], product_commit=p["commit"])
    require(identity["commit"] == p["commit"], "product commit changed")
    head = output("git", "rev-parse", "HEAD")
    if identity["packagingCommit"] is None:
        require(head == p["commit"], "HEAD changed")
    else:
        require(head == identity["packagingCommit"], "HEAD changed")
    status = output("git", "status", "--porcelain", "--untracked-files=all")
    require(not status, "dirty source: " + status[:160])
    rules = [line.strip() for line in (ROOT / ".dockerignore").read_text().splitlines()
             if line.strip() and not line.lstrip().startswith("#")]
    allow = ["docs/**", "!docs/SYSTEM_HANDBOOK.md", "!docs/user-guide", "!docs/user-guide/**"]
    require("inbox" in rules and "docs/**" in rules and
            [r for r in rules[rules.index("docs/**"):] if r.startswith(("!", "docs/"))] == allow,
            "missing or overridden .dockerignore help allowlist")
    proof.help_files()
    for tool in ("bash", "docker", "helm", "kubectl", "node", "npm", "sha256sum"):
        require(shutil.which(tool), f"missing {tool}")


def run_gate(out, name, cmd, p):
    # Never inherit caller-supplied release overrides or a different tag/registry.
    env = os.environ.copy()
    for key in ("APT_MIRROR", "NPM_REGISTRY", "UV_INDEX_URL", "LUCY_EXPECTED_KTX_VERSION",
                "LUCY_RELEASE_CHANNEL"):
        env.pop(key, None)
    env.update(IMAGE=p["image"], BUILD_DATE=p["revision"][:8], BUILDER=BUILDER,
               BUILD_DIR=str(out / "build"), KTX_VERSION=p["ktxVersion"], LUCY_VERSION=p["version"],
               LUCY_RELEASE_CHANNEL="unknown",
               GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.abbrev", GIT_CONFIG_VALUE_0="8")
    log = out / (name + ".log")
    with log.open("x") as f:
        rc = subprocess.run(cmd, env=env, cwd=ROOT, stdout=f, stderr=subprocess.STDOUT).returncode
    require(rc == 0, f"{name} failed; see {log}")
    require("falling back to default" not in log.read_text(errors="replace"), "builder fallback")
    preflight(p)


def image_id(tag):
    info = json.loads(output("docker", "image", "inspect", tag))[0]
    require(info["Os"] + "/" + info["Architecture"] == PLATFORM, "wrong architecture")
    require(re.fullmatch(DIGEST, info["Id"]), "invalid Docker image ID")
    return info["Id"]


def build(p, out):
    require(packaging_env_commit() is None, "packaging commit exception cannot build")
    require(PLATFORM in output("docker", "buildx", "inspect", BUILDER), "builder lacks linux/amd64")
    require(not output("docker", "image", "ls", "--quiet", "--no-trunc", p["image"]),
            "tag already exists; reuse recorded image, do not overwrite")
    out.mkdir(parents=True, exist_ok=False)
    write(out / "plan.json", p)
    run_gate(out, "image", ["bash", "scripts/release/build-customer-amd64-image.sh"], p)
    docker_id = image_id(p["image"])
    checked = proof.check_image(p["image"], product_version=p["version"], git_sha=p["commit"],
                                expected_docker_id=docker_id)
    digests = {k: v for k, v in checked["identity"].items() if k != "platform"}
    write(out / "build-proof.json",
          build_proof_doc(p["version"], p["commit"], digests["configId"], repository_for(p["image"]), None))
    receipt = {"plan": p, "dockerId": docker_id, "logSha256": sha(out / "image.log"),
               "proofSha256": sha(out / "build-proof.json"),
               "format": 1, "entry": "direct-build", "platform": PLATFORM, "imageId": docker_id,
               "digests": digests}
    write(out / "image.json", receipt)
    write(out / "gates.json", {"commit": p["commit"], "dockerId": receipt["dockerId"],
                               "evidence": {g: "" for g in GATES}})
    return receipt


def kv_file(path):
    return dict(line.split("=", 1) for line in path.read_text(encoding="utf-8").splitlines() if "=" in line)


def image_env(info):
    env = {}
    for item in info.get("Config", {}).get("Env") or []:
        if "=" in item:
            key, value = item.split("=", 1)
            env[key] = value
    return env


def recipe_g0(commit):
    """G0 is a property of the build recipe at the product commit: explicit amd64 args, no BUILDPLATFORM."""
    workflow = git_blob(commit, ".github/workflows/lucy-release.yml").decode("utf-8")
    dockerfile = git_blob(commit, "Dockerfile").decode("utf-8")
    needles = ("--platform linux/amd64", "TARGETPLATFORM=linux/amd64", "TARGETARCH=amd64")
    require(all(n in workflow for n in needles), "G0: release workflow does not pin linux/amd64 build args")
    require(not re.search(r"^\s*FROM\s+(?:--\S+\s+)*--platform=\S*BUILDPLATFORM", dockerfile, re.M),
            "G0: Dockerfile must not use FROM --platform=$BUILDPLATFORM")
    return "G0 recipe at %s: workflow pins %s; no FROM --platform=$BUILDPLATFORM in Dockerfile\n" % (commit, ", ".join(needles))


def import_image(p, out, ref, evidence, run_id):
    """Adopt an image that the native amd64 CI run already built and gated, bound to its manifest digest.

    Nothing is rebuilt. The image is pulled by digest, its identity is compared with the CI evidence, and gate
    receipts are generated only from verified CI results. G6/H1/H3/H4 stay empty for the operator to fill."""
    m = re.fullmatch(r"(ghcr\.io/[a-z0-9._/-]+)@(" + DIGEST + ")", ref or "")
    require(m, "--image must be a ghcr.io reference pinned by sha256 digest")
    digest = m.group(2)
    require(re.fullmatch(r"[0-9]+", run_id or ""), "--ci-run must be the numeric workflow run id")
    evidence = Path(evidence).resolve()
    files = {name: evidence / name for name in ("candidate-identity.json", "image-identity.txt",
                                                "image-config-id.txt", "results/existing-gates.json",
                                                "results/lucy-build-proof.json")}
    require(all(f.is_file() and not f.is_symlink() for f in files.values()), "incomplete CI evidence directory")
    ident = read(files["candidate-identity.json"])
    text = kv_file(files["image-identity.txt"])
    config_id = files["image-config-id.txt"].read_text().strip()
    results = read(files["results/existing-gates.json"])
    ci_proof = read(files["results/lucy-build-proof.json"])
    require(re.fullmatch(DIGEST, config_id), "invalid CI config ID")
    require(ident["gitSha"] == text["git_sha"] == p["commit"], "CI evidence is for a different product commit")
    require(ident["imageDigest"] == text["manifest_digest"] == digest, "CI evidence is for a different image digest")
    require(ident["platform"] == text["platforms"] == PLATFORM and text["build_host"] == "native-amd64-gha",
            "CI image was not built natively for linux/amd64")
    require(ident["ktxVersion"] == text["ktx_version"] == p["ktxVersion"], "KTX version mismatch")
    require(text["lucy_version"] == p["version"] and ident["chartVersion"] == p["chartVersion"],
            "product or chart version mismatch")
    proof.validate_proof(ci_proof, product_version=p["version"], git_sha=p["commit"],
                         config_id=config_id, repository=m.group(1), digest=digest)
    by_name = {g["name"]: g for g in results["gates"]}
    for name in CI_GATES:
        require(name in by_name and by_name[name]["status"] == "passed" and by_name[name]["imageDigest"] == digest,
                f"CI gate {name} is not a pass bound to this digest")
    g0 = recipe_g0(p["commit"])
    require(not output("docker", "image", "ls", "--quiet", "--no-trunc", p["image"]),
            "tag already exists; reuse recorded image, do not overwrite")
    subprocess.run(["docker", "pull", "--platform", PLATFORM, ref], check=True, cwd=ROOT, stdout=sys.stderr)
    info = json.loads(output("docker", "image", "inspect", ref))[0]
    require(info["Os"] + "/" + info["Architecture"] == PLATFORM, "pulled image is not linux/amd64")
    require(any(d.endswith("@" + digest) for d in info.get("RepoDigests", [])), "pulled manifest digest mismatch")
    docker_id = info["Id"]
    require(not image_env(info).get("LUCY_GIT_SHA"),
            "LUCY_GIT_SHA must not be baked into the image environment")
    checked = proof.check_image(ref, product_version=p["version"], git_sha=p["commit"],
                                expected_config_id=config_id, expected_docker_id=docker_id)
    digests = {k: v for k, v in checked["identity"].items() if k != "platform"}
    out.mkdir(parents=True, exist_ok=False)
    write(out / "plan.json", p)
    ci = out / "evidence" / "ci"
    (ci / "results").mkdir(parents=True)
    for rel, src in files.items():
        shutil.copyfile(src, ci / rel)
    (ci / "g0-recipe.txt").write_text(g0, encoding="utf-8")
    shutil.copyfile(files["results/lucy-build-proof.json"], out / "build-proof.json")
    subprocess.run(["docker", "tag", ref, p["image"]], check=True, cwd=ROOT)
    require(image_id(p["image"]) == docker_id, "tag did not resolve to the pulled image")
    log = out / "image.log"
    with log.open("x", encoding="utf-8") as f:
        f.write(f"imported {ref}\nci run {run_id}\nconfig id {config_id}\ndocker id {docker_id}\n"
                f"tag {p['image']}\nrepo digests {info.get('RepoDigests')}\nLUCY_VERSION {p['version']}\n"
                f"BUILD_REVISION {p['commit']}\nLUCY_GIT_SHA unset\n")
    receipt = {"plan": p, "dockerId": docker_id, "logSha256": sha(log),
               "proofSha256": sha(out / "build-proof.json"),
               "format": 1, "entry": "ci-import", "platform": PLATFORM, "imageId": docker_id,
               "digests": dict(digests, manifestDigest=digest),
               "source": {"registryRef": ref, "manifestDigest": digest, "configId": config_id, "ciRun": run_id,
                          "buildHost": text["build_host"],
                          "evidenceSha256": {rel: sha(ci / rel) for rel in files}}}
    write(out / "image.json", receipt)
    cr = "PASS evidence/ci/results/existing-gates.json#"
    evidence_map = {g: "" for g in GATES}
    evidence_map.update({"G0": "PASS evidence/ci/g0-recipe.txt", "G1": cr + "g1-metadata-arch",
                         "G2": cr + "g2-elf-arch", "G3": cr + "g3-runtime-smoke", "G4": cr + "g4-ktx-version",
                         "G4b": cr + "g4b-python-runtime", "G4c": cr + "lucy-version-baked",
                         "G4d": cr + "lucy-build-revision,lucy-build-revision-not-env",
                         "G8": cr + "g8-k8s-contract"})
    write(out / "gates.json", {"commit": p["commit"], "dockerId": docker_id, "evidence": evidence_map})
    return receipt


def load_receipt(p, source, require_proof=False):
    r = read(source / "image.json")
    original = r["plan"]
    require(original == plan(p["version"], p["commit"], original["revision"]), "image plan mismatch")
    require(source.name == original["revision"] and sha(source / "image.log") == r["logSha256"],
            "image receipt mismatch")
    require(re.fullmatch(DIGEST, r["dockerId"]), "missing image identity")
    validate_build_proof(source, p, r, require_present=require_proof)
    gates = read(source / "gates.json")
    require(gates["commit"] == p["commit"] and gates["dockerId"] == r["dockerId"], "wrong gate identity")
    for gate in GATES:
        record = gates["evidence"].get(gate)
        require(isinstance(record, str) and record.startswith("PASS ") and record[5:].strip(),
                f"{gate}: require PASS and evidence reference")
    return r


def package(p, out, source):
    r = load_receipt(p, source, require_proof=True)
    tag = r["plan"]["image"]
    local_id = image_id(tag)
    require(local_id in proof.trusted_digests(r["digests"]), "image tag changed")
    checked = proof.check_image(tag, product_version=p["version"], git_sha=p["commit"],
                                expected_config_id=proof.receipt_config(r), expected_docker_id=local_id)
    proof.check_archive(r, checked["identity"])
    if source != out:
        out.mkdir(exist_ok=False)
        write(out / "plan.json", dict(p, image=tag))
    require(read(out / "plan.json") == dict(p, image=tag), "package plan mismatch")
    archive = out / p["package"]
    run_gate(out, "package", ["bash", "scripts/gates/build-k8s-delivery-package.sh",
                              "--image-tag", tag, "--version-suffix", p["revision"],
                              "--output", str(archive), "--public-release"], p)
    require(image_id(tag) == local_id, "image changed during packaging")
    require(0 < archive.stat().st_size < MAX_SIZE, "package must be below 2 GiB")
    # Package the actual bundled Chart (the offline packager rewrites its example values).
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        chart = Path(tmp) / "lucy"
        with tarfile.open(archive) as tar:
            prefix = p["package"][:-7] + "/helm/lucy/"
            for m in tar:
                if not m.name.startswith(prefix) or m.isdir():
                    continue
                rel = PurePosixPath(m.name[len(prefix):])
                require(m.isfile() and not rel.is_absolute() and ".." not in rel.parts, "unsafe chart path")
                dest = chart / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                with dest.open("xb") as f:
                    shutil.copyfileobj(tar.extractfile(m), f)
        require(field(chart/"Chart.yaml", "version") == p["chartVersion"] and
                field(chart/"Chart.yaml", "appVersion") == p["version"], "chart version mismatch")
        values = chart / "examples/values.k3s-test.yaml"
        subprocess.run(["helm", "lint", chart, "-f", values], check=True, stdout=sys.stderr)
        subprocess.run(["helm", "package", chart, "--destination", tmp], check=True, stdout=sys.stderr)
        helm = out / p["helm"]
        with (Path(tmp) / ("lucy-" + p["chartVersion"] + ".tgz")).open("rb") as src, helm.open("xb") as dst:
            shutil.copyfileobj(src, dst)

        def render(path):
            return output("helm", "template", "lucy", str(path), "-f", str(values))
        require(render(chart) == render(helm), "Helm rendering differs")
        with Path(str(helm)+".sha256").open("x") as f:
            f.write(f"{sha(helm)}  {helm.name}\n")
    result = verify(p, out, r)
    write(out / "delivery-manifest.json", result)
    return result


def verify(p, out, r):
    artifacts = {}
    for name in (p["package"], p["helm"]):
        path = out / name
        require(path.is_file() and not path.is_symlink() and 0 < path.stat().st_size < MAX_SIZE,
                "missing or oversized artifact")
        digest = sha(path)
        require(Path(str(path)+".sha256").read_text().split() == [digest, name], "checksum mismatch")
        artifacts[name] = dict(sha256=digest, bytes=path.stat().st_size)
    archive = out / p["package"]
    report = read(Path(str(archive)+".verification.json"))
    require(report["package"] == archive.name and report["localGate"] == "PASS" and
            report["productionReady"] is False and report["packageSha256"] == artifacts[archive.name]["sha256"],
            "invalid archive verification")
    with tarfile.open(archive) as tar:
        member = tar.getmember(archive.name[:-7] + "/BUILD-INFO.json")
        require(member.isfile() and member.size < 1024 * 1024, "invalid BUILD-INFO")
        info = json.load(tar.extractfile(member))
    packaging = current_packaging_commit(p["version"], p["commit"])
    git_info = info["git"]
    require(git_info == report["git"] and git_info["commit"] == p["commit"] and
            git_info["dirty"] is False, "source mismatch")
    if packaging is None:
        require("packagingCommit" not in git_info, "unexpected packagingCommit")
    else:
        require(git_info.get("packagingCommit") == packaging, "packagingCommit mismatch")
        require(git_info.get("short") == p["commit"][:8], "short SHA mismatch")
    require(info["chart"] == report["chart"] == dict(version=p["chartVersion"], appVersion=p["version"])
            and info["dependencies"]["ktx"] == p["ktxVersion"] and
            info["dependencies"]["lucy"] == p["version"], "dependency mismatch")
    image = info["image"]
    tag = r["plan"]["image"]
    require(image == report["image"] and image["platform"] == PLATFORM and image["deliveryMode"] == "offline"
            and image["repository"] + ":" + image["tag"] == tag, "package image mismatch")
    ids = [image[k] for k in ("configId", "platformManifestDigest", "indexDigest")]
    require(re.fullmatch(DIGEST, ids[0]) and all(d is None or re.fullmatch(DIGEST, d) for d in ids)
            and r["dockerId"] in ids, "package digest mismatch")
    if "proofSha256" in r:
        require(image.get("releaseChannel") == "unknown",
                "package releaseChannel must be unknown; preview is not deliverable")
        proof.check_archive(r, image)
    result = dict(plan=dict(p, image=tag), assets=artifacts, image=image, imageRevision=r["plan"]["revision"],
                  dockerId=r["dockerId"], gateRecordSha256=sha(out.parent / r["plan"]["revision"] / "gates.json"),
                  verificationSha256=sha(Path(str(archive)+".verification.json")))
    if "proofSha256" in r:
        result["proofSha256"] = r["proofSha256"]
    if packaging is not None:
        result["packagingCommit"] = packaging
    return result


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("step", choices=["plan", "impact", "preflight", "build", "import", "package", "verify"])
    parser.add_argument("version")
    parser.add_argument("commit")
    parser.add_argument("revision")
    parser.add_argument("--base", help="impact only: full SHA of the existing product image")
    parser.add_argument("--reuse", metavar="IMAGE_REVISION")
    parser.add_argument("--confirm", metavar="STEP:FULL_SHA:REVISION")
    parser.add_argument("--image", metavar="ghcr.io/REPO@sha256:DIGEST", help="import only")
    parser.add_argument("--evidence", metavar="DIR", help="import only: downloaded CI evidence directory")
    parser.add_argument("--ci-run", metavar="RUN_ID", help="import only: workflow run that built the image")
    args = parser.parse_args()
    require(args.step == "impact" or args.base is None, "--base is impact only")
    if args.step == "impact":
        require(not (args.reuse or args.confirm or packaging_env_commit()), "impact is advisory only")
    if args.step == "import":
        require(args.image and args.evidence and args.ci_run and not args.reuse,
                "import requires --image, --evidence and --ci-run, and cannot reuse")
    else:
        require(not (args.image or args.evidence or args.ci_run), "--image/--evidence/--ci-run are import-only")
    if packaging_env_commit() is not None:
        approved = APPROVED_PACKAGING.get(args.revision)
        require(approved is not None and (args.version, args.commit, args.reuse) ==
                (approved["version"], approved["product"], approved["reuse"]),
                "packaging commit exception is not approved for this revision, product commit and image source")
        require(args.step != "build", "packaging commit exception cannot build")
    if args.step == "build":
        require(packaging_env_commit() is None, "packaging commit exception cannot build")
    p = plan(args.version, args.commit, args.revision)
    out = ROOT / "inbox" / "delivery" / args.revision
    source = out
    if args.reuse:
        require(args.step != "build", "reuse cannot build")
        original = plan(args.version, args.commit, args.reuse)
        p["image"] = original["image"]
        source = out.parent / args.reuse
    if args.step in ("build", "import", "package"):
        require(args.confirm == args.step + ":" + p["commit"] + ":" + p["revision"], "explicit confirmation required")
    else:
        require(args.confirm is None, "unexpected confirmation")
    if args.step == "impact":
        return impact(p, args.base)
    if args.step == "plan":
        return p
    if args.step == "verify":
        result = verify(p, out, load_receipt(p, source))
        require(result == read(out/"delivery-manifest.json"), "manifest mismatch")
        return result
    preflight(p)
    if args.step == "preflight":
        return p
    if args.step == "build":
        return build(p, out)
    if args.step == "import":
        return import_image(p, out, args.image, args.evidence, args.ci_run)
    return package(p, out, source)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["source-identity"]:
            print(json.dumps(resolve_source_identity(), ensure_ascii=False, sort_keys=True, indent=2))
        else:
            print(json.dumps(main(), ensure_ascii=False, sort_keys=True, indent=2))
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError, KeyError, TypeError, IndexError) as e:
        sys.exit(f"delivery stopped: {e}")
