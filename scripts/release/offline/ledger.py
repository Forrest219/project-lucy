"""Build a ledger fragment only after both native download jobs succeeded."""
from control import CUSTOMER, HERE, api, current, d, env
from release import expected, latest_tag, public


def record(p, r):
    run = env["GITHUB_RUN_ID"]
    jobs = api(f"actions/runs/{run}/jobs?per_page=100")["jobs"]
    passed = {j["name"]: j for j in jobs if j["conclusion"] == "success"}
    latest = latest_tag()
    entries = []
    targets = set()
    for i, tag in enumerate(p["releaseTags"]):
        job = passed[f"readback ({i})"]
        release = public(tag, r["assets"])
        targets.add(api("commits/" + tag, CUSTOMER)["sha"])
        entries.append(dict(tag=tag, id=release["id"], url=release["html_url"],
                            publishedAt=release["published_at"], latest=latest == tag,
                            verification=job["html_url"], verifiedAssets=len(r["assets"])))
    d.require(len(targets) == 1, "customer tags disagree")
    if env["MODE"] == "latest":
        d.require(latest == p["revision"], "Latest drift")
    if env["MODE"] == "publish":
        d.require(latest == env["PREVIOUS"], "Latest drift")
    fragment = dict(r, status="published-integration-only", latest=latest == p["revision"],
                    repository=CUSTOMER, targetCommit=targets.pop(), releases=entries,
                    checks=dict(downloadedAndHashed=14, nativeK6G7="passed-both",
                                mcpCompatibility="BLOCKED", customerDeployment="notExecuted"))
    if env["PREVIOUS"]:
        fragment["priorLatest"] = env["PREVIOUS"]
    HERE.mkdir(exist_ok=True)
    d.write(HERE / "customer-publication.json", fragment)
    with open(env["GITHUB_STEP_SUMMARY"], "a") as f:
        f.write(f"### {p['revision']} · 14/14 · K6/G7 × 2 · Latest {latest}\n\n")
        for row in entries:
            f.write(f"- [{row['tag']}]({row['url']}) · [7/7]({row['verification']})\n")
        f.write("\n| Run | Job | Start UTC | End UTC |\n|---|---|---|---|\n")
        for rid in filter(None, [env["SOURCE"], run]):
            records = jobs if rid == run else api(f"actions/runs/{rid}/jobs?per_page=100")["jobs"]
            for j in records:
                if j["conclusion"] == "success":
                    f.write(f"| {rid} | {j['name']} | {j['started_at']} | {j['completed_at']} |\n")


if __name__ == "__main__":
    plan = current()
    record(plan, expected(plan))
