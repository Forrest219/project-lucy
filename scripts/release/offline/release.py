"""Materialize exactly seven public files. Stage both drafts before publishing either."""
import json
import re
import shutil
import subprocess
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from control import CUSTOMER, HERE, api, config, current, d, env
import proof

PUBLIC = HERE / "public"
RECEIPT = HERE / "receipt.json"
DOCS = {"RELEASE_NOTES.md", "VERSION-COMPARE.md", "CUSTOMER-VALUES-MUST.md"}


def names(p):
    return DOCS | {p[k] + suffix for k in ("package", "helm") for suffix in ("", ".sha256")}


def inventory(folder, p):
    d.require({x.name for x in folder.iterdir()} == names(p), "unexpected public file set")
    files = {}
    for x in folder.iterdir():
        d.require(x.is_file() and not x.is_symlink() and 0 < x.stat().st_size < d.MAX_SIZE, "invalid public asset")
        files[x.name] = dict(bytes=x.stat().st_size, sha256=d.sha(x))
    for n in (p["package"], p["helm"]):
        d.require((folder / (n + ".sha256")).read_text().split() == [files[n]["sha256"], n], "bad sidecar")
    return files


fingerprint = d.fingerprint


def render(out, m):
    p = m["plan"]
    cfg = config(p)
    PUBLIC.mkdir()
    for n in names(p) - DOCS:
        shutil.copyfile(out / n, PUBLIC / n)
    intro = (f"# Lucy {p['version']} / {p['revision']} 集成验证\n\n"
             f"仅限隔离验证，productionReady=false。构建提交 {p['commit']}。\n\n{cfg['limitations']}\n\n")
    info = (f"镜像 {p['image']}，配置 ID {m['image']['configId']}。"
            f"Chart {p['chartVersion']}，Lucy {p['version']}，KTX {p['ktxVersion']}。\n\n")
    sums = "".join(f"- {k}  {v['bytes']} 字节  SHA256 {v['sha256']}\n" for k, v in m["assets"].items())
    (PUBLIC / "RELEASE_NOTES.md").write_text(intro + cfg["changes"] + "\n\n" + info +
        "先核对 CUSTOMER-VALUES-MUST.md 和 VERSION-COMPARE.md，下载离线包及同名校验文件。"
        "独立 Helm 包不含镜像。实例凭据须另行交接。\n\n" + sums)
    (PUBLIC / "VERSION-COMPARE.md").write_text(intro + cfg["changes"] + "\n\n" +
        "升级及回滚基线为 " + "、".join(cfg["baselines"]) +
        "，各覆盖 uid0 与 uid10001。未证明客户现场兼容性、性能或长期稳定性。\n")
    (PUBLIC / "CUSTOMER-VALUES-MUST.md").write_text(intro + info +
        "- linux/amd64 单副本。核验 context、namespace、release、Deployment、Service、PVC 名称与 UID、端口。"
        "保留原 values 和数据目录布局，核验 LUCY_CONTENT_ROOT 与 UID 10001 读写。区分 install 和 upgrade 样例。\n"
        "- 逐节点导入镜像，核对配置 ID。K3s 使用 containerd。离线 image.pullPolicy 为 Never，image.digest 留空。"
        "核对 lucy.version 与 lucy.bundledKtxVersion。\n"
        "- 核对 WebUI 和 /mcp 地址、受信代理范围、HTTPS、私有 CA 与 Secret 引用。禁用测试占位配置。\n"
        "- 已有管理员确认 authState=configured、credentialState=none，不重开认领。首次认领需供应方另行签发或复用"
        "私有附件，缺失不得部署，禁止公开密钥或写入 values。\n"
        "- 停写备份，保留旧镜像、Chart、values。按 RECOVERY.md 演练恢复并指定回退负责人，现场验收独立进行。\n")
    files = inventory(PUBLIC, p)
    d.require(all(files[n] == record for n, record in m["assets"].items()), "copied asset mismatch")
    receipt = dict(revision=p["revision"], productCommit=p["commit"], assets=files, productionReady=False)
    d.write(RECEIPT, receipt)
    report = (f"### {p['revision']} · {p['commit']}\n\nRun {env['GITHUB_RUN_ID']} · "
              f"manifest `{fingerprint(receipt)}`\n\n" + info + sums + "\n" + cfg["limitations"])
    with open(env["GITHUB_STEP_SUMMARY"], "a") as f:
        f.write(report)


def expected(p):
    if env["MODE"] == "verify" and not env["SOURCE"]:
        pub = d.read(Path("docs/releases/v" + p["version"] + ".json"))["customerPublication"]
        r = {k: pub[k] for k in ("revision", "productCommit", "assets", "productionReady")}
        d.require(pub["repository"] == CUSTOMER, "wrong customer repository")
    else:
        r = d.read(RECEIPT)
        d.require(r["productCommit"] == p["commit"], "wrong product")
    d.require(r["revision"] == p["revision"] and r["productionReady"] is False and
              set(r["assets"]) == names(p) and fingerprint(r) == env["FINGERPRINT"], "wrong manifest")
    return r


def customer(path, *args):
    return api(path, CUSTOMER, *args)


def matching(remote, files, partial=False):
    actual = {a["name"]: dict(sha256=a["digest"], bytes=a["size"]) for a in remote["assets"]}
    d.require(len(remote["assets"]) == len(actual) and all(a["state"] == "uploaded" for a in remote["assets"])
              and all(n in files and v == dict(sha256="sha256:" + files[n]["sha256"], bytes=files[n]["bytes"])
                      for n, v in actual.items()), "remote asset mismatch")
    missing = set(files) - actual.keys()
    d.require(not missing or partial, "missing remote assets")
    return sorted(missing)


def latest_tag():
    return customer("releases/latest")["tag_name"]


def check_latest():
    d.require(latest_tag() == env["PREVIOUS"], "Latest changed")


def public(tag, files):
    r = customer("releases/tags/" + tag)
    d.require(r["tag_name"] == tag and not r["draft"] and not r["prerelease"], "not public")
    matching(r, files)
    return r


def verify_publish_proof(p):
    """Re-verify the prepared run's build proof and its binding to the public package before any write."""
    state = d.read(HERE / "candidate.json")
    d.require(state["commit"] == p["commit"] and state["revision"] == p["revision"],
              "candidate batch mismatch")
    d.require(str(state["run"]) == str(env["SOURCE"]), "candidate run mismatch")
    src = HERE / "delivery" / state["origin"]
    receipt = d.read(src / "image.json")
    doc = d.validate_build_proof(src, p, receipt, require_present=True)
    proof.check_archive(receipt, state["identity"])
    d.require(doc["configId"] == state["identity"]["configId"],
              "candidate build proof mismatch")
    archive = PUBLIC / p["package"]
    d.require(archive.is_file() and not archive.is_symlink(), "missing public package")
    with tarfile.open(archive) as tar:
        member = tar.getmember(p["package"][:-7] + "/BUILD-INFO.json")
        d.require(member.isfile() and member.size < 1024 * 1024, "invalid package BUILD-INFO")
        info = json.load(tar.extractfile(member))
    image = info["image"]
    d.require(info["git"]["commit"] == p["commit"] and info["git"]["dirty"] is False and
              info["chart"]["appVersion"] == p["version"] and
              info["dependencies"]["lucy"] == p["version"], "public package source mismatch")
    d.require(image["configId"] == doc["configId"] and image["platform"] == proof.PLATFORM and
              image.get("releaseChannel") == "unknown", "public package image proof mismatch")
    proof.check_archive(receipt, image)
    d.require(image["repository"] + ":" + image["tag"] == receipt["plan"]["image"],
              "public package image tag mismatch")


def publish(p, files):
    d.require(inventory(PUBLIC, p) == files, "unapproved package")
    verify_publish_proof(p)
    check_latest()
    target = customer("commits/HEAD")["sha"]
    notes = (PUBLIC / "RELEASE_NOTES.md").read_text().strip()
    tags = p["releaseTags"]

    def stage(tag):
        def lookup():
            hits = [r for r in customer("releases?per_page=100") if r["tag_name"] == tag]
            d.require(len(hits) <= 1, "duplicate tag")
            return hits[0] if hits else None

        r = lookup()
        title = f"Lucy {p['version']} 集成验证 · {tag}"
        if not r:
            d.require(not customer("git/matching-refs/tags/" + tag), "tag already exists")
            subprocess.run(["gh", "release", "create", tag, "--repo", CUSTOMER, "--draft", "--latest=false",
                            "--target", target, "--title", title, "--notes-file", PUBLIC / "RELEASE_NOTES.md"], check=True)
            r = lookup()
        d.require(r and r["name"] == title and r["target_commitish"] == target and not r["prerelease"]
                  and (r["body"] or "").replace("\r\n", "\n").strip() == notes, "foreign release")
        missing = matching(r, files, partial=r["draft"])
        if missing:
            subprocess.run(["gh", "release", "upload", tag, "--repo", CUSTOMER, *[PUBLIC / n for n in missing]],
                           check=True)
        r = customer("releases/" + str(r["id"]))
        d.require(r["tag_name"] == tag, "tag changed")
        matching(r, files)
        return r

    with ThreadPoolExecutor(2) as pool:
        staged = list(pool.map(stage, tags))
    for r in staged:
        check_latest()
        if r["draft"]:
            customer("releases/" + str(r["id"]), "--method", "PATCH", "-F", "draft=false", "-f", "make_latest=false")
        public(r["tag_name"], files)
    check_latest()


def promote(p, files):
    before, after = env["PREVIOUS"], p["revision"]
    d.require(re.fullmatch(r"\d{8}-r[1-9]\d*", before) and
              (before[:8], int(before[10:])) < (after[:8], int(after[10:])), "no automatic downgrade")
    for tag in p["releaseTags"]:
        short = public(tag, files)
    check_latest()
    customer("releases/" + str(short["id"]), "--method", "PATCH", "-f", "make_latest=true")
    d.require(latest_tag() == after, "Latest readback failed")


def verify(p, receipt):
    tag = p["releaseTags"][int(env["SLOT"])]
    PUBLIC.mkdir()
    base = f"https://github.com/{CUSTOMER}/releases/download/{tag}/"
    for name in receipt["assets"]:
        subprocess.run(["curl", "-q", "-fsSL", "--retry", "5", "--retry-all-errors", "--proto", "=https",
                        "--proto-redir", "=https", "-o", PUBLIC / name, base + name], check=True)
    d.require(inventory(PUBLIC, p) == receipt["assets"], "download mismatch")
    chart = d.output("helm", "show", "chart", str(PUBLIC / p["helm"]))
    d.require("appVersion: " + p["version"] in chart.splitlines(), "wrong chart")
    tar = PUBLIC / p["package"]
    subprocess.run(["bash", "scripts/gates/verify-k8s-package.sh", "--tar", tar, "--outer-sha256",
                    str(tar) + ".sha256"], check=True)
    with tarfile.open(tar) as archive:
        member = archive.getmember(p["package"][:-7] + "/BUILD-INFO.json")
        d.require(member.isfile() and member.size < 1024 * 1024, "invalid package BUILD-INFO")
        info = json.load(archive.extractfile(member))
    if "releaseChannel" in info.get("image", {}):
        d.require(info["image"]["releaseChannel"] == "unknown",
                  "preview package is not deliverable")
    print("Verified", base + tar.name, fingerprint(receipt))


if __name__ == "__main__":
    plan = current()
    receipt = expected(plan)
    if env["MODE"] in ("publish", "latest") and "SLOT" not in env:
        d.require(env["GH_TOKEN"] and env["GITHUB_REF"] == "refs/heads/main"
                  and env["GITHUB_SHA"] == plan["commit"], "protected dispatch only")
        {"publish": publish, "latest": promote}[env["MODE"]](plan, receipt["assets"])
    else:
        verify(plan, receipt)
