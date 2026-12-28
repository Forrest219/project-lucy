"""Dispatch checks and run provenance. Only release.py can write to the customer repository."""
import datetime
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import delivery as d

CUSTOMER = "Forrest219/lucy-customer-delivery"
PROJECT = "Forrest219/project-lucy"
WORKFLOW = ".github/workflows/lucy-offline-delivery.yml"
HERE = Path("inbox")
env = os.environ


def api(path, repo=PROJECT, *args):
    return json.loads(d.output("gh", "api", f"repos/{repo}/{path}", *args))


def current():
    version = Path("VERSION").read_text().strip()
    return d.plan(version, env["SHA"], env["REV"])


def config(p):
    version = p["version"]
    d.require(re.fullmatch(r"\d+\.\d+\.\d+", version), "invalid product version")
    # The original 0.44.2 config is part of the frozen release record.
    # New inputs belong to the delivery tool, never to docs/releases.
    directory = Path("docs/releases/offline") if version == "0.44.2" else Path(__file__).parent / "config"
    cfg = d.read(directory / f"{version}.json")
    d.require(cfg["version"] == p["version"] and len(cfg["baselines"]) == 2
              and len(set(cfg["baselines"])) == 2 and cfg["changes"] and cfg["limitations"], "review scope first")
    return cfg


def baseline_package(version, revision):
    ledger = d.read(Path(f"docs/releases/v{version}.json"))
    d.require(ledger["productVersion"] == version, "wrong baseline product")
    package = ledger.get("deliveryPackage")
    publication = ledger.get("customerPublication") or {}
    if revision is None:
        # Legacy version-only configuration. Never guess between different releases.
        d.require(package and publication.get("revision", package["revision"]) == package["revision"],
                  "ambiguous baseline revision")
        return package
    if publication.get("revision") == revision:
        # A later public batch can differ from the original product release.
        prepared = ledger.get("offlineDeliveryPreparation") or {}
        name = f"lucy-k8s-integration-delivery-{revision}.tar.gz"
        asset = publication["assets"].get(name)
        d.require(publication["repository"] == CUSTOMER
                  and any(r["tag"] == revision for r in publication["releases"])
                  and prepared.get("revision") == revision
                  and re.fullmatch("[a-f0-9]{40}", publication["productCommit"])
                  and prepared["source"] == publication["productCommit"]
                  and asset and asset == prepared["assets"].get(name), "baseline publication mismatch")
        return dict(revision=revision, name=name, sha256=asset["sha256"], image=prepared["image"])
    d.require(package and package["revision"] == revision, "unknown baseline revision")
    return package


def baselines(p):
    old = []
    versions = set()
    for entry in config(p)["baselines"]:
        v, sep, rev = entry.partition("@")
        d.require(re.fullmatch(r"\d+\.\d+\.\d+", v) and v != p["version"] and v not in versions, "bad baseline")
        versions.add(v)
        # Only the original, version-only configuration predates revision pins.
        d.require(sep or p["version"] == "0.44.2", "baseline revision required")
        b = baseline_package(v, rev if sep else None)
        rev = b["revision"]
        d.require(re.fullmatch(r"\d{8}-r[1-9]\d*", rev), "invalid baseline revision")
        d.require(re.fullmatch("[a-f0-9]{64}", b["sha256"])
                  and b["name"] == f"lucy-k8s-integration-delivery-{rev}.tar.gz"
                  and b["image"]["platform"] == d.PLATFORM
                  and re.fullmatch(d.DIGEST, b["image"]["configId"]), "unbound baseline")
        old.append(b)
    d.require(old[0]["revision"] != old[1]["revision"], "duplicate baseline")
    return old


def check_source(run, p, mode):
    d.require(run["path"] == WORKFLOW and run["repository"]["full_name"] == PROJECT
              and run["head_repository"]["full_name"] == PROJECT and run["head_sha"] == p["commit"]
              and run["event"] == "workflow_dispatch" and run["head_branch"] == "main"
              and run["run_attempt"] == 1 and run["status"] == "completed", "wrong source workflow or SHA")
    match = re.fullmatch(r"offline (prepare|repack) (\d{8}-r[1-9]\d*)", run["display_title"])
    d.require(match, "not a preparation run")
    if mode == "repack":
        d.require(match[2] != p["revision"] and run["conclusion"] in ("success", "failure"), "need fresh revision")
    else:
        d.require(match[2] == p["revision"] and run["conclusion"] == "success", "package not approved by gates")


def check_inputs(p, mode, source, fingerprint, latest, confirmation):
    expected = f"{mode}:{p['commit']}:{p['revision']}"
    d.require(mode in ("prepare", "repack", "publish", "verify", "latest"), "invalid operation")
    if mode == "prepare":
        d.require(not source, "unexpected source")
    elif mode != "verify" or source:
        d.require(re.fullmatch("[1-9][0-9]*", source), "source run required")
        expected += ":" + source
    if mode in ("publish", "latest", "verify"):
        d.require(re.fullmatch("[a-f0-9]{64}", fingerprint), "need reviewed manifest")
        expected += ":" + fingerprint
    else:
        d.require(not fingerprint, "unexpected manifest")
    if mode in ("publish", "latest"):
        d.require(re.fullmatch(r"[a-zA-Z0-9._-]+", latest), "expected current Latest")
        expected += ":" + latest
    else:
        d.require(not latest, "unexpected latest")
    d.require(confirmation == expected, "confirmation mismatch")


def guard():
    d.require(env["GITHUB_REPOSITORY"] == PROJECT and env["GITHUB_REF"] == "refs/heads/main"
              and env["GITHUB_SHA"] == env["SHA"] and env["GITHUB_RUN_ATTEMPT"] == "1"
              and api("branches/main")["commit"]["sha"] == env["SHA"], "dispatch once on finalized main")
    p = current()
    mode, source = env["MODE"], env["SOURCE"]
    check_inputs(p, mode, source, env["FINGERPRINT"], env["PREVIOUS"], env["CONFIRM"])
    if source:
        run = api("actions/runs/" + source)
        check_source(run, p, mode)
        if mode == "repack":
            jobs = api(f"actions/runs/{source}/jobs")["jobs"]
            d.require(any(j["name"] == "candidate" and j["conclusion"] == "success" for j in jobs),
                      "no validated candidate")
    if mode in ("prepare", "repack"):
        baselines(p)
        now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
        d.require(p["revision"][:8] == now.strftime("%Y%m%d"), "use Shanghai batch date")
        query = "actions/workflows/lucy-ci.yml/runs?branch=main&event=push&head_sha=" + p["commit"]
        ci = api(query)["workflow_runs"][0]
        jobs = api(f"actions/runs/{ci['id']}/jobs?per_page=100")["jobs"]
        passed = {j["name"] for j in jobs if j["conclusion"] == "success"}
        d.require(ci["head_sha"] == p["commit"] and ci["conclusion"] == "success"
                  and {"ci-required", "docker-smoke"} <= passed, "main CI and G5 smoke required")
        d.require(any(j["name"] == "docker-smoke" and any(
            "npm run smoke:p0:docker" in s["name"] and s["conclusion"] == "success" for s in j["steps"]
        ) for j in jobs), "G5 docker smoke skipped by scope")
        print("CI", ci["html_url"])
        with open(env["GITHUB_STEP_SUMMARY"], "a") as summary:
            summary.write(f"Daily CI and docker smoke for {p['commit']} · {ci['html_url']}\n")
        for tag in p["releaseTags"]:
            d.require(not api("git/matching-refs/tags/" + tag, CUSTOMER), "customer tag exists")
        history = json.loads(d.output("gh", "api", "--paginate", "--slurp",
            f"repos/{PROJECT}/actions/workflows/lucy-offline-delivery.yml/runs?per_page=100"))
        d.require(not any(r["id"] < int(env["GITHUB_RUN_ID"]) and
                          r["display_title"] in ("offline prepare " + env["REV"], "offline repack " + env["REV"])
                          for page in history for r in page["workflow_runs"]), "revision already attempted")
    print(mode, p["commit"], p["revision"])


if __name__ == "__main__":
    guard()
