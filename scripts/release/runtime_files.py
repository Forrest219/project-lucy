"""Map the reviewed build inputs to their runtime paths. No glob or recursive copy."""
from pathlib import Path
import re
import shutil

ROOT = Path(__file__).resolve().parents[2]


def development_asset(name):
    # Do not remove package metadata, licenses, notices or runtime helpers like
    # fastify/lib/testing.js. Only discard recognizable development artifacts.
    return name in {"test", "tests", "__tests__", "__fixtures__", "fixtures", "benchmarks",
                    "examples", ".github", "docs", ".package-lock.json"} or bool(
        re.search(r"\.(test|spec)\.[cm]?[jt]sx?(\.map)?$", name))


def inputs(root=ROOT):
    seen = set()
    for name in (root / "scripts/release/runtime-files.txt").read_text().splitlines():
        src = root / name
        if src.resolve() != src or root not in src.parents or not src.is_file():
            raise ValueError(f"unsafe runtime input {name}")
        dst = name
        if name.startswith("customer-config.example/"):
            dst = "project-template/" + name.split("/", 1)[1].removeprefix("config/")
        if dst in seen:
            raise ValueError(f"duplicate runtime file {dst}")
        seen.add(dst)
        yield src, dst
    yield root / "scripts/release/webui-runtime.json", "webui/package.json"


if __name__ == "__main__":
    out = Path("/out/app")
    out.mkdir(parents=True, exist_ok=False)
    for source, name in inputs():
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(source, target)
    for name in ("node_modules", "webui/node_modules"):
        shutil.copytree(ROOT / name, out / name, symlinks=True,
                        ignore=lambda _, names: [n for n in names if development_asset(n)])
    (out / "project-template/skills").mkdir()
    (out / "project-template/skills/.gitkeep").touch()
    (out / "package.json").write_text('{"type":"module"}\n')
