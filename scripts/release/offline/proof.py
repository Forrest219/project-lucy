#!/usr/bin/env python3
"""Controlled build identity and proof validation (REQ-030-072 schema 1). Stdlib only.

The authoritative identity is /usr/share/lucy/build/{VERSION,BUILD_REVISION,BUILD_INFO.json}.
/app/VERSION and /app/BUILD_REVISION are compatibility copies. The image config label
io.lucy.build.schema must be "1". Controlled builds always record releaseChannel=unknown
and gitDirty=false; Preview is never accepted for customer delivery.
"""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts/deploy"))
from image_identity import archive_identity, trusted_digests

PLATFORM = "linux/amd64"
CHANNEL = "unknown"
SCHEMA_LABEL = "io.lucy.build.schema"
IDENTITY_DIR = "/usr/share/lucy/build"
IDENTITY_FILES = {
    "version": IDENTITY_DIR + "/VERSION",
    "revision": IDENTITY_DIR + "/BUILD_REVISION",
    "info": IDENTITY_DIR + "/BUILD_INFO.json",
}
COMPAT_PATHS = {
    "app_version": "/app/VERSION",
    "app_revision": "/app/BUILD_REVISION",
}
DIGEST = r"sha256:[a-f0-9]{64}"
SHA = r"[0-9a-f]{40}"
PROOF_FIELDS = (
    "schemaVersion", "productVersion", "releaseChannel", "gitSha", "gitDirty",
    "platform", "configId", "digest", "repository",
)
BUILD_INFO_FIELDS = ("schemaVersion", "productVersion", "releaseChannel", "gitSha", "gitDirty")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def is_digest(value):
    return isinstance(value, str) and re.fullmatch(DIGEST, value) is not None


def is_sha(value):
    return isinstance(value, str) and re.fullmatch(SHA, value) is not None


def is_version(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", value) is not None


def is_bool(value):
    return isinstance(value, bool)


def repository_for(image_ref):
    """Derive the repository part of a tag/pinned reference without inventing a digest."""
    ref = image_ref.split("@", 1)[0]
    slash = ref.rfind("/")
    colon = ref.rfind(":")
    return ref[:colon] if colon > slash else ref


def validate_build_info(doc, *, product_version, git_sha, git_dirty=False, release_channel=CHANNEL):
    require(isinstance(doc, dict) and sorted(doc) == sorted(BUILD_INFO_FIELDS),
            "invalid build info fields")
    require(type(doc["schemaVersion"]) is int and doc["schemaVersion"] == 1,
            "invalid build info schemaVersion")
    require(is_version(product_version) and doc["productVersion"] == product_version,
            "build info productVersion mismatch")
    require(doc["releaseChannel"] == release_channel,
            "build info releaseChannel must be unknown")
    require(is_sha(git_sha) and doc["gitSha"] == git_sha,
            "build info gitSha mismatch")
    require(is_bool(doc["gitDirty"]) and doc["gitDirty"] is git_dirty,
            "build info gitDirty must be false for controlled delivery")
    return doc


def validate_proof(doc, *, product_version, git_sha, config_id, repository, digest):
    """Validate a schema-1 build proof. digest is a manifest digest or None for local builds."""
    require(isinstance(doc, dict) and sorted(doc) == sorted(PROOF_FIELDS),
            "build proof fields are incomplete or unexpected")
    require(type(doc["schemaVersion"]) is int and doc["schemaVersion"] == 1,
            "build proof schemaVersion must be 1")
    require(is_version(product_version) and doc["productVersion"] == product_version,
            "build proof productVersion mismatch")
    require(doc["releaseChannel"] == CHANNEL,
            "build proof releaseChannel must be unknown; preview is not deliverable")
    require(is_sha(git_sha) and is_sha(doc["gitSha"]) and doc["gitSha"] == git_sha,
            "build proof gitSha mismatch")
    require(is_bool(doc["gitDirty"]) and doc["gitDirty"] is False,
            "build proof requires clean source")
    require(doc["platform"] == PLATFORM, "build proof platform must be linux/amd64")
    require(is_digest(doc["configId"]) and doc["configId"] == config_id,
            "build proof configId mismatch")
    require(isinstance(doc["repository"], str) and doc["repository"] and
            re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/:@-]*", doc["repository"]) and
            doc["repository"] == repository, "build proof repository mismatch")
    if digest is None:
        require(doc["digest"] is None,
                "local build proof must not claim a registry manifest digest")
    else:
        require(is_digest(digest) and is_digest(doc["digest"]) and doc["digest"] == digest,
                "build proof digest mismatch")
        require(doc["configId"] != doc["digest"],
                "must not mix image config ID and registry manifest digest")
    return doc


def read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ValueError(f"missing {path}")
    except json.JSONDecodeError as exc:
        raise ValueError(f"invalid JSON in {path}: {exc}")


def _image_inspect(image_ref):
    raw = subprocess.check_output(["docker", "image", "inspect", image_ref], text=True)
    info = json.loads(raw)
    require(isinstance(info, list) and len(info) == 1, "invalid image inspect output")
    return info[0]


def _image_env(info):
    env = {}
    for item in info.get("Config", {}).get("Env") or []:
        if "=" in item:
            key, value = item.split("=", 1)
            env[key] = value
    return env


def local_identity(image_ref, info):
    """Inspect.Id can be the config, manifest or index. Resolve the actual config from OCI."""
    require(info.get("Os") == "linux" and info.get("Architecture") == "amd64",
            "image platform must be linux/amd64")
    with tempfile.NamedTemporaryFile(prefix="lucy-oci-") as tmp:
        subprocess.run(["docker", "image", "save", image_ref], check=True, stdout=tmp)
        tmp.flush()
        identity = archive_identity(tmp.name)
    require(info.get("Id") in trusted_digests(identity), "Docker ID not bound to saved image")
    return identity


def receipt_config(receipt):
    digests = receipt["digests"]
    config = digests["configId"]
    require(is_digest(config) and is_digest(receipt["dockerId"]) and
            receipt["dockerId"] in trusted_digests(digests), "invalid receipt image identity")
    for field in ("platformManifestDigest", "indexDigest"):
        value = digests.get(field)
        require(value is None or (is_digest(value) and value != config), "invalid " + field)
    return config


def check_archive(receipt, identity):
    require(receipt_config(receipt) == identity.get("configId") and
            receipt["dockerId"] in trusted_digests(identity), "archive config ID mismatch")
    for key in ("platformManifestDigest", "indexDigest"):
        if key in receipt["digests"]:
            require(receipt["digests"][key] == identity.get(key), "archive mismatch: " + key)


def help_files():
    raw = subprocess.check_output(["git", "ls-files", "-z", "--", "docs/user-guide",
                                   "docs/SYSTEM_HANDBOOK.md"], cwd=ROOT)
    names = raw.decode().strip("\0").split("\0")
    require("docs/SYSTEM_HANDBOOK.md" in names and len(names) > 1 and
            (ROOT / "docs/SYSTEM_HANDBOOK.md").stat().st_size, "missing help content")
    for name in names:
        path = ROOT / name
        require(path.is_file() and not path.is_symlink(), "invalid help file: " + name)
    return {name: hashlib.sha256((ROOT / name).read_bytes()).digest() for name in names}


def check_help(folder):
    expected = help_files()
    actual = {}
    require(folder.is_dir() and not folder.is_symlink(), "missing image docs")
    for path in folder.rglob("*"):
        name = "docs/" + path.relative_to(folder).as_posix()
        require(not path.is_symlink(), "unexpected image docs symlink: " + name)
        if path.is_dir():
            require(any(n.startswith(name + "/") for n in expected), "unexpected image docs: " + name)
            continue
        require(path.is_file() and name in expected, "unexpected image docs: " + name)
        actual[name] = hashlib.sha256(path.read_bytes()).digest()
    require(expected == actual, "missing or changed image help files")


def _read_image_files(image_ref, paths):
    cid = subprocess.check_output(["docker", "create", image_ref], text=True).strip()
    require(bool(cid), "docker create did not return a container ID")
    tmp = Path(tempfile.mkdtemp(prefix="lucy-image-files-"))
    try:
        result = {}
        for path in paths:
            dest = tmp / hashlib.sha256(path.encode("utf-8")).hexdigest()
            proc = subprocess.run(["docker", "cp", f"{cid}:{path}", str(dest)],
                                  capture_output=True, text=True)
            if proc.returncode != 0 or not dest.is_file():
                require(False, f"missing build identity file {path}")
            result[path] = dest.read_text(encoding="utf-8")
        subprocess.run(["docker", "cp", cid + ":/app/docs", str(tmp / "docs")], check=True)
        check_help(tmp / "docs")
        return result
    finally:
        subprocess.run(["docker", "rm", "-fv", cid], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL)
        shutil.rmtree(tmp, ignore_errors=True)


def check_image(image_ref, *, product_version, git_sha, expected_config_id=None, expected_docker_id=None):
    """Verify the actual image config, label, environment and authoritative identity files."""
    require(is_version(product_version), "invalid product version")
    require(is_sha(git_sha), "invalid git sha")
    info = _image_inspect(image_ref)
    require(expected_docker_id is None or expected_docker_id == info.get("Id"), "image tag changed")
    identity = local_identity(image_ref, info)
    config_id = identity["configId"]
    if expected_config_id is not None:
        require(is_digest(expected_config_id) and config_id == expected_config_id,
                "image config ID mismatch")
    require(info.get("Os", "") + "/" + info.get("Architecture", "") == PLATFORM,
            "image platform must be linux/amd64")
    labels = info.get("Config", {}).get("Labels") or {}
    require(labels.get(SCHEMA_LABEL) == "1",
            f"image label {SCHEMA_LABEL} must be 1")
    env = _image_env(info)
    require(env.get("LUCY_VERSION") == product_version,
            f"image LUCY_VERSION mismatch: {env.get('LUCY_VERSION')!r}")
    require(not env.get("LUCY_GIT_SHA"),
            "LUCY_GIT_SHA must not be baked into the image environment")
    files = _read_image_files(info["Id"], list(IDENTITY_FILES.values()) + list(COMPAT_PATHS.values()))
    version = files[IDENTITY_FILES["version"]].strip()
    revision = files[IDENTITY_FILES["revision"]].strip()
    require(version == product_version,
            f"build identity VERSION mismatch: {version!r}")
    require(re.fullmatch(SHA, revision) is not None and revision == git_sha,
            f"build identity BUILD_REVISION mismatch: {revision!r}")
    try:
        build_info = json.loads(files[IDENTITY_FILES["info"]])
    except json.JSONDecodeError as exc:
        raise ValueError(f"invalid BUILD_INFO.json: {exc}")
    validate_build_info(build_info, product_version=product_version, git_sha=git_sha,
                        git_dirty=False, release_channel=CHANNEL)
    require(files[COMPAT_PATHS["app_version"]].strip() == product_version,
            "compatibility /app/VERSION mismatch")
    require(files[COMPAT_PATHS["app_revision"]].strip() == git_sha,
            "compatibility /app/BUILD_REVISION mismatch")
    return {
        "schemaVersion": 1,
        "productVersion": product_version,
        "releaseChannel": CHANNEL,
        "gitSha": git_sha,
        "gitDirty": False,
        "platform": PLATFORM,
        "configId": config_id,
        "digest": None,
        "repository": repository_for(image_ref),
        "identity": identity,
        "env": env,
        "revision": revision,
    }


def _cmd_check_image(args):
    result = check_image(args.image, product_version=args.product_version,
                         git_sha=args.git_sha, expected_config_id=args.config_id)
    result = {k: v for k, v in result.items() if k not in ("env", "revision", "identity")}
    print(json.dumps(result, sort_keys=True, indent=2))


def _cmd_check_proof(args):
    path = Path(args.file)
    require(path.is_file() and not path.is_symlink(), f"missing {path}")
    doc = read_json(path)
    require(not (args.digest and args.no_digest), "--digest and --no-digest are exclusive")
    config_id = args.config_id
    repository = args.repository
    expected_digest = args.digest
    if args.receipt:
        receipt_path = Path(args.receipt)
        require(receipt_path.is_file() and not receipt_path.is_symlink(), f"missing {receipt_path}")
        receipt = read_json(receipt_path)
        require(receipt.get("proofSha256") == hashlib.sha256(path.read_bytes()).hexdigest(),
                "receipt build proof hash mismatch")
        recorded = receipt_config(receipt)
        require(config_id is None or config_id == recorded, "receipt config ID mismatch")
        config_id = recorded
        source = receipt.get("source")
        plan = receipt.get("plan") or {}
        if source:
            require(expected_digest is None or expected_digest == source.get("manifestDigest"),
                    "registry digest mismatch")
            expected_digest = source.get("manifestDigest")
            repository = repository or repository_for(source.get("registryRef", ""))
            require(not args.no_digest, "registry build proof requires a manifest digest")
        else:
            require(not args.digest, "local direct build proof has no registry digest")
            expected_digest = None
            if plan.get("image"):
                repository = repository or repository_for(plan["image"])
    if args.image:
        info = _image_inspect(args.image)
        identity = local_identity(args.image, info)
        if args.receipt:
            check_archive(receipt, identity)
        require(config_id is None or config_id == identity["configId"],
                "image config ID does not match expected identity")
        config_id = identity["configId"]
        if args.receipt is None:
            require(repository is None or repository == repository_for(args.image),
                    "image repository mismatch")
            repository = repository_for(args.image)
            if expected_digest is None and not args.no_digest:
                require(False, "--digest or --no-digest required")
    require(config_id is not None, "--config-id, --image or --receipt required")
    require(repository, "repository could not be determined")
    validate_proof(doc, product_version=args.product_version, git_sha=args.git_sha,
                   config_id=config_id, repository=repository, digest=expected_digest)
    print(json.dumps(doc, sort_keys=True, indent=2))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    sub = parser.add_subparsers(dest="command", required=True)

    image = sub.add_parser("check-image", help="verify image label and identity files")
    image.add_argument("--image", required=True)
    image.add_argument("--product-version", required=True)
    image.add_argument("--git-sha", required=True)
    image.add_argument("--config-id")
    image.set_defaults(func=_cmd_check_image)

    proof = sub.add_parser("check-proof", help="validate a schema-1 build proof")
    proof.add_argument("--file", required=True)
    proof.add_argument("--product-version", required=True)
    proof.add_argument("--git-sha", required=True)
    proof.add_argument("--image")
    proof.add_argument("--receipt")
    proof.add_argument("--config-id")
    proof.add_argument("--repository")
    proof.add_argument("--digest")
    proof.add_argument("--no-digest", action="store_true")
    proof.set_defaults(func=_cmd_check_proof)

    args = parser.parse_args(argv)
    try:
        args.func(args)
    except (ValueError, OSError, KeyError, tarfile.TarError, subprocess.CalledProcessError) as exc:
        sys.exit(f"proof check failed: {exc}")


if __name__ == "__main__":
    main()
