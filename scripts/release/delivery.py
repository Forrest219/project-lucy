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
CHART = Path("deploy/k8s/helm/lucy")
BUILDER = "lucy-amd64"
PLATFORM = "linux/amd64"
MAX_SIZE = 2 ** 31
GATES = ("G0", "G1", "G2", "G3", "G4", "G4b", "G4c", "G4d", "G5", "G6", "G8", "H1", "H3", "H4")
DIGEST = r"sha256:[a-f0-9]{64}"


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


def plan(version, commit, revision):
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "expected X.Y.Z")
    require(re.fullmatch(r"[0-9a-f]{8,40}", commit), "expected 8-40 lowercase hex commit")
    require(re.fullmatch(r"[0-9]{8}-r[1-9][0-9]*", revision), "expected YYYYMMDD-rN")
    datetime.datetime.strptime(revision[:8], "%Y%m%d")
    full = output("git", "rev-parse", "HEAD")
    require(full.startswith(commit) and output("git", "rev-parse", "--verify", commit+"^{commit}") == full,
            "commit does not identify checked-out HEAD")
    require((ROOT / "VERSION").read_text().strip() == version == field(ROOT / CHART / "Chart.yaml", "appVersion"),
            "VERSION / Chart.appVersion mismatch")
    require(output("git", "-c", "core.abbrev=8", "rev-parse", "--short", "HEAD") == full[:8],
            "short SHA collision")
    return dict(schemaVersion=1, version=version, commit=full, revision=revision,
                chartVersion=field(ROOT / CHART / "Chart.yaml", "version"),
                ktxVersion=field(ROOT / CHART / "values.yaml", "bundledKtxVersion"),
                platform=PLATFORM, builder=BUILDER, productionReady=False, latest=False,
                image=f"project-lucy:customer-amd64-{version}-{revision[:8]}-{full[:8]}",
                package=f"lucy-k8s-integration-delivery-{revision}.tar.gz",
                helm=f"lucy-helm-v{revision[2:]}.tgz",
                releaseTags=[f"lucy-k8s-integration-{revision}", revision])


def preflight(p):
    require(output("git", "rev-parse", "HEAD") == p["commit"], "HEAD changed")
    status = output("git", "status", "--porcelain", "--untracked-files=all")
    require(not status, "dirty source: " + status[:160])
    ignore = (ROOT / ".dockerignore").read_text().splitlines()
    require(all(x in ignore for x in ("inbox", "docs/qa", "docs/plans", "docs/specs", "docs/reviews")),
            "missing .dockerignore exclusions")
    require((ROOT / "docs/SYSTEM_HANDBOOK.md").stat().st_size and
            any(x.is_file() for x in (ROOT / "docs/user-guide").rglob("*")), "missing help content")
    for tool in ("bash", "docker", "helm", "kubectl", "node", "npm", "sha256sum"):
        require(shutil.which(tool), f"missing {tool}")


def run_gate(out, name, cmd, p):
    # Never inherit caller-supplied release overrides or a different tag/registry.
    env = os.environ.copy()
    for key in ("APT_MIRROR", "NPM_REGISTRY", "UV_INDEX_URL", "LUCY_EXPECTED_KTX_VERSION"):
        env.pop(key, None)
    env.update(IMAGE=p["image"], BUILD_DATE=p["revision"][:8], BUILDER=BUILDER,
               BUILD_DIR=str(out / "build"), KTX_VERSION=p["ktxVersion"], LUCY_VERSION=p["version"],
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


def purity(path, docker_id):
    report = read(path)
    require(report["gate"] == "G5" and report["result"] == "PASS" and
            report["violations"] == report["missing"] == [] and
            docker_id in [report["image"][k] for k in ("configId", "indexDigest", "platformManifestDigest")],
            "G5 failed or wrong image")
    return sha(path)


def build(p, out):
    require(PLATFORM in output("docker", "buildx", "inspect", BUILDER), "builder lacks linux/amd64")
    require(not output("docker", "image", "ls", "--quiet", "--no-trunc", p["image"]),
            "tag already exists; reuse recorded image, do not overwrite")
    out.mkdir(parents=True, exist_ok=False)
    write(out / "plan.json", p)
    run_gate(out, "image", ["bash", "scripts/release/build-customer-amd64-image.sh"], p)
    receipt = {"plan": p, "dockerId": image_id(p["image"]), "logSha256": sha(out / "image.log")}
    receipt["g5Sha256"] = purity(out / "build/g5.json", receipt["dockerId"])
    write(out / "image.json", receipt)
    write(out / "gates.json", {"commit": p["commit"], "dockerId": receipt["dockerId"],
                               "evidence": {g: "" for g in GATES}})
    return receipt


def load_receipt(p, source):
    r = read(source / "image.json")
    original = r["plan"]
    require(original == plan(p["version"], p["commit"], original["revision"]), "image plan mismatch")
    require(source.name == original["revision"] and sha(source / "image.log") == r["logSha256"],
            "image receipt mismatch")
    require(re.fullmatch(DIGEST, r["dockerId"]), "missing image identity")
    require(purity(source / "build/g5.json", r["dockerId"]) == r["g5Sha256"], "G5 report changed")
    gates = read(source / "gates.json")
    require(gates["commit"] == p["commit"] and gates["dockerId"] == r["dockerId"], "wrong gate identity")
    for gate in GATES:
        record = gates["evidence"].get(gate)
        require(isinstance(record, str) and record.startswith("PASS ") and record[5:].strip(),
                f"{gate}: require PASS and evidence reference")
    return r


def package(p, out, source):
    r = load_receipt(p, source)
    tag = r["plan"]["image"]
    require(image_id(tag) == r["dockerId"], "image tag changed")
    if source != out:
        out.mkdir(exist_ok=False)
        write(out / "plan.json", dict(p, image=tag))
    require(read(out / "plan.json") == dict(p, image=tag), "package plan mismatch")
    archive = out / p["package"]
    run_gate(out, "package", ["bash", "scripts/gates/build-k8s-delivery-package.sh",
                              "--image-tag", tag, "--version-suffix", p["revision"],
                              "--output", str(archive), "--public-release"], p)
    require(image_id(tag) == r["dockerId"], "image changed during packaging")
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
    g5 = Path(str(archive) + ".g5.json")
    report_hash = purity(g5, r["dockerId"])
    audit = read(g5)
    # Bind the scan to the actual nested archive, including repackaging and offline verify.
    base = archive.name[:-7]
    info = None
    checked = False
    with tarfile.open(archive, "r|gz", bufsize=1024 * 1024) as tar:
        for member in tar:
            if member.name == base + "/BUILD-INFO.json":
                require(info is None and member.isfile() and member.size < 1024 * 1024, "invalid BUILD-INFO")
                info = json.load(tar.extractfile(member))
            if member.name.startswith(base + "/image/") and member.name.endswith(".tar"):
                require(not checked and member.isfile(), "ambiguous image")
                h = hashlib.sha256()
                stream = tar.extractfile(member)
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    h.update(block)
                require(h.hexdigest() == audit["archiveSha256"], "G5 archive mismatch")
                checked = True
    require(info and checked, "missing image or BUILD-INFO")
    require(info["git"] == report["git"] and info["git"]["commit"] == p["commit"] and
            info["git"]["dirty"] is False, "source mismatch")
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
    require(audit["image"]["configId"] == ids[0], "G5 config mismatch")
    return dict(plan=dict(p, image=tag), g5Sha256=report_hash, assets=artifacts, image=image, imageRevision=r["plan"]["revision"],
                dockerId=r["dockerId"], gateRecordSha256=sha(out.parent / r["plan"]["revision"] / "gates.json"),
                verificationSha256=sha(Path(str(archive)+".verification.json")))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("step", choices=["plan", "preflight", "build", "package", "verify"])
    parser.add_argument("version")
    parser.add_argument("commit")
    parser.add_argument("revision")
    parser.add_argument("--reuse", metavar="IMAGE_REVISION")
    parser.add_argument("--confirm", metavar="STEP:FULL_SHA:REVISION")
    args = parser.parse_args()
    p = plan(args.version, args.commit, args.revision)
    out = ROOT / "inbox" / "delivery" / args.revision
    source = out
    if args.reuse:
        require(args.step != "build", "reuse cannot build")
        original = plan(args.version, args.commit, args.reuse)
        p["image"] = original["image"]
        source = out.parent / args.reuse
    if args.step in ("build", "package"):
        require(args.confirm == args.step + ":" + p["commit"] + ":" + p["revision"], "explicit confirmation required")
    else:
        require(args.confirm is None, "unexpected confirmation")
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
    return package(p, out, source)


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=False, sort_keys=True, indent=2))
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError, KeyError, TypeError, IndexError) as e:
        sys.exit(f"delivery stopped: {e}")
