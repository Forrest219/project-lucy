"""Prepare and recover a single native image, then join two independent H3/H4 results."""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from control import HERE, baselines, current, d, env
from release import render
import proof

sys.path.insert(0, str(Path("scripts/deploy").resolve()))
from image_identity import archive_identity

ROOT = HERE / "delivery"
IMAGE = HERE / "image.tar"
STATE = HERE / "candidate.json"


def run(*cmd):
    subprocess.run(cmd, check=True)


def delivery(p, step, src=None):
    args = ["npm", "run", "delivery", "--", step, p["version"], p["commit"], p["revision"]]
    if src and src.name != p["revision"]:
        args.extend(["--reuse", src.name])
    if step in ("build", "package"):
        args.extend(["--confirm", f"{step}:{p['commit']}:{p['revision']}"])
    try:
        run(*args)
    except subprocess.CalledProcessError:
        log = ROOT / p["revision"] / (step + ".log")
        if log.is_file():
            # Never copy package files or a private bootstrap attachment into logs.
            print(f"Failed {step}. Last output from public packaging:", file=sys.stderr)
            subprocess.run(["tail", "-n", "40", log], check=False)
        raise


def restore(p, source):
    state = d.read(STATE)
    d.require(state["run"] == source and state["commit"] == p["commit"], "wrong candidate")
    original = d.plan(p["version"], p["commit"], state["origin"])
    src = ROOT / original["revision"]
    r = d.read(src / "image.json")
    d.validate_build_proof(src, p, r, require_present=True)
    d.require(r["plan"] == original and d.sha(src / "image.log") == r["logSha256"]
              and state["sha256"] == d.sha(IMAGE) and state["identity"] == archive_identity(IMAGE), "candidate receipt mismatch")
    proof.check_archive(r, state["identity"])
    run("docker", "load", "-i", IMAGE)
    d.require(d.image_id(original["image"]) in proof.trusted_digests(state["identity"]), "wrong loaded image")
    proof.check_image(original["image"], product_version=p["version"], git_sha=p["commit"],
                      expected_config_id=proof.receipt_config(r))
    return src


def candidate(p):
    delivery(p, "preflight")
    delivery(p, "plan")
    pre = HERE / "precheck.log"
    run("bash", "-eo", "pipefail", "-c", "bash scripts/release/delivery-precheck.sh 2>&1 | tee inbox/precheck.log")
    if env["MODE"] == "prepare":
        src = ROOT / p["revision"]
        run("docker", "buildx", "create", "--name", d.BUILDER, "--driver", "docker-container")
        run("docker", "buildx", "inspect", d.BUILDER, "--bootstrap")
        delivery(p, "build")
        run("docker", "save", "-o", IMAGE, p["image"])
        run("docker", "buildx", "rm", d.BUILDER)
    else:
        src = restore(p, env["SOURCE"])
        d.require(src.name != p["revision"], "never overwrite a failed batch")
        STATE.unlink()
        with (src / "recheck.log").open("w") as log:
            subprocess.run(["bash", "scripts/release/verify-customer-image.sh", d.read(src / "plan.json")["image"],
                            p["version"], p["ktxVersion"], p["commit"]], stdout=log, stderr=subprocess.STDOUT, check=True)
    shutil.move(pre, src / "precheck.log")
    identity = archive_identity(IMAGE)
    receipt = d.read(src / "image.json")
    doc = d.validate_build_proof(src, p, receipt, require_present=True)
    proof.check_archive(receipt, identity)
    d.require(doc["configId"] == identity["configId"]
              and identity["platform"] == d.PLATFORM
              and identity["platformManifestDigest"], "need manifest and config")
    d.write(STATE, dict(run=env["GITHUB_RUN_ID"], commit=p["commit"], revision=p["revision"], origin=src.name,
                        identity=identity, sha256=d.sha(IMAGE), previous=env["SOURCE"]))


def validate_upgrade(path, p, old, image):
    refs = d.kv_file(path / "refs.txt")
    ids = d.kv_file(path / "image-config-ids.txt")
    d.require(refs["n_ref"] == p["commit"] and refs["n1_ref"] == "published-package-" + old["revision"]
              and refs["ktx_version"] == p["ktxVersion"] and refs["n_chart"] == p["chartVersion"]
              and refs["n1_chart"] not in ("", "unknown") and ids["n1_config_id"] == old["image"]["configId"]
              and ids["n_config_id"] == image["configId"] != ids["n1_config_id"], "upgrade identity mismatch")
    log = (path / "gates.log").read_text()
    d.require(old["sha256"] in log and "kind H3/H4 gate OK" in log, "incomplete upgrade")
    for uid in ("uid0", "uid10001"):
        before, target, after = [(path / uid / f"imageid-{s}.txt").read_text().strip()
                                 for s in ("pre", "target", "rollback")]
        d.require(before == after and re.fullmatch(d.DIGEST, before.split("@")[-1])
                  and target.split("@")[-1] == image["platformManifestDigest"] != before.split("@")[-1]
                  and (path / uid / "sentinels-pre.txt").stat().st_size, "missing or wrong rollback evidence")


def package(p, src, state):
    receipt = d.read(src / "image.json")
    doc = d.validate_build_proof(src, p, receipt, require_present=True)
    proof.check_archive(receipt, state["identity"])
    d.require(doc["configId"] == state["identity"]["configId"],
              "candidate build proof mismatch")
    e = src / "evidence"
    e.mkdir()
    for i, old in enumerate(baselines(p)):
        path = HERE / f"path-{i}"
        validate_upgrade(path, p, old, state["identity"])
        shutil.move(path, e / old["revision"])
    log = (src / "image.log").read_text()
    d.require(all(k in log for k in ("builder=lucy-amd64", "ok offline python + sl validate",
              "BUILD_REVISION=" + p["commit"], "ok source revision", "ok build identity",
              "gate G8", "done image="))
              and (src / "build/buildx-metadata.json").stat().st_size and (src / "precheck.log").stat().st_size,
              "incomplete build or precheck")
    gates = d.read(src / "gates.json")
    image = "image.log" + (" + recheck.log" if src.name != p["revision"] else "")
    paths = " + ".join(f"evidence/{b['revision']}/gates.log" for b in baselines(p))
    records = dict(G0="image.log + build/buildx-metadata.json", G6="precheck.log", H1="precheck.log",
                   H3=paths, H4=paths)
    gates["evidence"] = {g: "PASS " + records.get(g, image) for g in d.GATES}
    (src / "gates.json").write_text(json.dumps(gates, indent=2) + "\n")
    delivery(p, "package", src)
    delivery(p, "verify", src)
    out = ROOT / p["revision"]
    (out / "evidence").mkdir(exist_ok=True)
    m = d.read(out / "delivery-manifest.json")
    d.require(all(m["image"][k] == v for k, v in state["identity"].items()), "package identity changed")
    d.require(m["image"].get("releaseChannel") == "unknown" and
              m["image"]["configId"] == doc["configId"], "package build proof mismatch")
    run("bash", "scripts/release/offline/recheck.sh")
    render(out, m)


def main(step):
    p = current()
    HERE.mkdir(exist_ok=True)
    if step == "candidate":
        candidate(p)
        return
    src = restore(p, env["GITHUB_RUN_ID"])
    state = d.read(STATE)
    d.require(state["revision"] == p["revision"], "wrong batch")
    env.update(IMG=d.read(src / "plan.json")["image"], VERSION=p["version"], KTX_VERSION=p["ktxVersion"],
               SRC=str(src), OUT=str(ROOT / p["revision"]))
    if step == "upgrade":
        old = baselines(p)[int(env["SLOT"])]
        run("bash", "scripts/release/offline/baseline.sh", old["revision"], old["sha256"], old["image"]["configId"])
    elif step == "package":
        package(p, src, state)
    else:
        raise ValueError("unknown step")


if __name__ == "__main__":
    main(sys.argv[1])
