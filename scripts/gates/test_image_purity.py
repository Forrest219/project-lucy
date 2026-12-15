"""Offline G5 regression archives, including whiteouts and digest corruption."""
import gzip
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

from image_purity import digest, policy, scan


def save(files):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as archive:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            if isinstance(data, str):
                member.type, member.linkname = tarfile.SYMTYPE, data
                data = b""
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    return buf.getvalue()


class ImagePurity(unittest.TestCase):
    def inspect(self, *layers, corrupt=False):
        expected = {"docs/SYSTEM_HANDBOOK.md": digest(b"help")}
        required = {
            "app/BUILD_REVISION": b"revision",
            "app/docs/SYSTEM_HANDBOOK.md": b"help",
            "app/webui/dist/index.html": b"index",
            "app/webui/dist/assets/main-12345678.js": b"script",
            "app/webui/node_modules/.bin/tsx": "../tsx/dist/cli.mjs",
            "app/webui/node_modules/tsx/dist/cli.mjs": b"cli",
            "app/webui/node_modules/tsx/package.json": b"{}",
            "app/node_modules/yaml/package.json": b"{}"
        }
        raw = [save(required)] + [save(layer) for layer in layers]
        ids = ["sha256:" + digest(data) for data in raw]
        if corrupt:
            ids[-1] = ids[0]
        blobs = {str(i): gzip.compress(data) if i % 2 else data for i, data in enumerate(raw)}
        manifest = [{"Config": "config.json", "Layers": list(blobs)}]
        blobs["manifest.json"] = json.dumps(manifest).encode()
        blobs["config.json"] = json.dumps(dict(os="linux", architecture="amd64",
                                                rootfs=dict(diff_ids=ids))).encode()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.tar"
            path.write_bytes(save(blobs))
            return scan(path, expected, policy()[1])

    def test_clean(self):
        self.assertEqual(self.inspect()["result"], "PASS")

    def test_deleted_leak(self):
        r = self.inspect({"app/scripts/uat/test.mjs": b"x"}, {"app/scripts/.wh.uat": b""})
        self.assertNotIn("app/scripts/uat/test.mjs", r["files"])
        self.assertEqual(r["violations"], [[2, "app/scripts/uat/test.mjs"]])
        self.assertEqual(r["result"], "FAIL")

    def test_final_view(self):
        r = self.inspect({"app/docs/.wh..wh..opq": b""})
        self.assertIn("docs/SYSTEM_HANDBOOK.md", r["missing"])

    def test_content_and_paths(self):
        for name, data in [
            ("app/docs/SYSTEM_HANDBOOK.md", b"changed"),
            ("app/docs/SYSTEM_HANDBOOK.md", "/etc/passwd"),
            ("app/webui/node_modules/.bin/tsx", "../../../tmp/cli"),
            ("app/webui/node_modules/pino/test/fixtures/eval/node_modules/file.js", b"x"),
            ("app/webui/node_modules/tsx/test/demo.js", b"x"),
            ("app/webui/node_modules/vitest/package.json", b"{}"),
            ("app/webui/docs/plan.md", b"x"), ("app/unreviewed.ts", b"x"),
            ("app/webui/dist/assets/input.js.map", b"x"), ("tmp/docs/qa/run.json", b"x"),
        ]:
            with self.subTest(name=name):
                self.assertEqual(self.inspect({name: data})["result"], "FAIL")

    def test_corrupt(self):
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            self.inspect({"app/AGENTS.md": b"x"}, corrupt=True)


if __name__ == "__main__":
    unittest.main()
