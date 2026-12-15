#!/usr/bin/env python3
"""G5. Inspect a docker save archive without extracting or executing image code."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/deploy"))
sys.path.insert(0, str(ROOT / "scripts/release"))
from runtime_files import development_asset, inputs
from image_identity import archive_identity, trusted_digests

ASSET = re.compile(r"webui/dist/assets/[\w.-]+-[\w-]{8}\.(js|css)(\.(br|gz))?")
FORBIDDEN = re.compile(r"(^|/)(\.git|\.github|\.cursor|\.codex|inbox|__tests__|__fixtures__|"
                       r"AGENTS\.md|CLAUDE\.md|scripts/uat|webui/docs|webui/tests|"
                       r"docs/(qa|roadmap|specs|superpowers|plans|releases|backlog|governance))(/|$)")


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def policy():
    expected = {}
    for path, dst in inputs(ROOT):
        check(not FORBIDDEN.search(dst), f"invalid runtime path {dst}")
        expected[dst] = digest(path.read_bytes())
    expected["package.json"] = digest(b'{"type":"module"}\n')
    expected["project-template/skills/.gitkeep"] = digest(b"")
    packages = set()
    for base in ("", "webui/"):
        lock = json.loads((ROOT / base / "package-lock.json").read_text())
        packages.update(base + key for key, meta in lock["packages"].items() if key and not meta.get("dev"))
    return expected, packages


def dependency(path, packages):
    if not path.startswith(("node_modules/", "webui/node_modules/")):
        return False
    if any(development_asset(part) for part in path.split("/")):
        return False
    base, leaf = path.rsplit("node_modules/", 1)
    if re.fullmatch(r"\.bin/[\w.-]+", leaf):
        return base in ("", "webui/") or base.removesuffix("/") in packages
    name = "/".join(leaf.split("/")[:2 if leaf.startswith("@") else 1])
    return base + "node_modules/" + name in packages


class HashReader:
    def __init__(self, stream):
        self.stream = stream
        self.hash = hashlib.sha256()

    def read(self, size):
        block = self.stream.read(size)
        self.hash.update(block)
        return block


def scan(path, expected, packages):
    identity = archive_identity(path)
    files, failures, layers = {}, [], []
    with tarfile.open(path) as outer:
        def descriptor(name):
            member = outer.getmember(name)
            check(member.isfile() and member.size <= 8 * 1024 ** 2, "invalid descriptor")
            return outer.extractfile(member).read()

        item, = json.loads(descriptor("manifest.json"))
        config = descriptor(item["Config"])
        check("sha256:" + digest(config) == identity["configId"], "wrong config")
        diffs = json.loads(config)["rootfs"]["diff_ids"]
        check(diffs and len(diffs) == len(item["Layers"]), "incomplete layers")
        for i, (name, diff) in enumerate(zip(item["Layers"], diffs), 1):
            m = outer.getmember(name)
            check(m.isfile(), "invalid layer")
            raw = outer.extractfile(m)
            stream = HashReader(gzip.GzipFile(fileobj=raw) if raw.peek(2)[:2] == b'\x1f\x8b' else raw)
            new = {}
            with tarfile.open(fileobj=stream, mode="r|", bufsize=1024 * 1024) as layer:
                for f in layer:
                    p = PurePosixPath(f.name)
                    check(not p.is_absolute() and ".." not in p.parts, "unsafe layer path")
                    key = str(p)
                    if p.name.startswith(".wh."):
                        opaque = p.name == ".wh..wh..opq"
                        victim = p.parent if opaque else p.parent / p.name[4:]
                        files = {k: v for k, v in files.items()
                                 if victim not in PurePosixPath(k).parents and k != str(victim)}
                        continue
                    if f.isdir():
                        continue
                    if key == "app":
                        failures.append([i, key])
                        continue
                    if not key.startswith("app/"):
                        # Upstream npm trees can contain their own .github and AGENTS.md.
                        upstream = key.startswith("usr/local/lib/node_modules/")
                        if (not upstream and FORBIDDEN.search(key)) or key.startswith(("src/", "workspace/", "out/app/")):
                            failures.append([i, key])
                        continue
                    rel = key[4:]
                    dep = dependency(rel, packages)
                    valid = dep or rel in expected or rel in ("BUILD_REVISION", "webui/dist/index.html") or ASSET.fullmatch(rel)
                    if "/node_modules/.bin/" in key and not f.issym():
                        valid = False
                    if f.issym():
                        target = posixpath.normpath(posixpath.join(posixpath.dirname(rel), f.linkname))
                        valid = dep and dependency(target, packages) and not target.startswith("/")
                    elif not f.isfile():
                        valid = False
                    elif not dep:
                        valid = valid and not FORBIDDEN.search(rel) and not re.search(r"\.(test|spec)\.", rel)
                        if rel in expected:
                            valid = valid and digest(layer.extractfile(f).read()) == expected[rel]
                        elif f.size == 0:
                            valid = False
                    if not valid or key in new:
                        failures.append([i, key])
                    new[key] = f.size
            while stream.read(1024 * 1024):
                pass
            check("sha256:" + stream.hash.hexdigest() == diff, f"layer {i} digest mismatch")
            files.update(new)
            layers.append(dict(layer=i, bytes=m.size, appFiles=len(new), appBytes=sum(new.values())))
    required = set(expected) | {"BUILD_REVISION", "webui/dist/index.html", "webui/node_modules/.bin/tsx",
                                "webui/node_modules/tsx/package.json", "node_modules/yaml/package.json"}
    missing = sorted(k for k in required if "app/" + k not in files)
    if not any(k.startswith("app/webui/dist/assets/") and k.endswith(".js") for k in files):
        missing.append("webui/dist/assets/*.js")
    return dict(gate="G5", result="FAIL" if failures or missing else "PASS", image=identity,
                violations=failures, missing=missing, layers=layers, appBytes=sum(files.values()), files=files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--archive", type=Path)
    source.add_argument("--image")
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    args.report.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.report.parent) as temp:
        path = args.archive
        if args.image:
            path = Path(temp) / "image.tar"
            subprocess.run(["docker", "save", "-o", str(path), args.image], check=True)
        report = scan(path, *policy())
        with path.open("rb") as f:
            h = hashlib.sha256()
            for block in iter(lambda: f.read(1024 * 1024), b""):
                h.update(block)
            report["archiveSha256"] = h.hexdigest()
        if args.image:
            image_id = subprocess.check_output(["docker", "image", "inspect", "--format", "{{.Id}}",
                                                args.image], text=True).strip()
            check(image_id in trusted_digests(report["image"]), "image changed during inspection")
        args.report.write_text(json.dumps(report, sort_keys=True, indent=2) + "\n")
        print("G5", report["result"], "violations", len(report["violations"]),
              "missing", len(report["missing"]), "report", args.report)
        return int(report["result"] != "PASS")


if __name__ == "__main__":
    sys.exit(main())
