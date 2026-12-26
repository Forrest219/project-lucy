"""Hermetic replay of the delivery trust boundaries. No actual GitHub mutations."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import control as c
import prepare
import release as r

P = dict(revision="20260101-r2", commit="a"*40, package="package.tar.gz", helm="chart.tgz",
         releaseTags=["lucy-k8s-integration-20260101-r2", "20260101-r2"], version="1.2.3",
         chartVersion="1.2.0", image="example", ktxVersion="0.12.0")
OLD = "20260101-r1"
DIGEST = "sha256:" + "3"*64


class Contracts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        env = patch.dict(os.environ, PREVIOUS=OLD, GITHUB_RUN_ID="1234",
                         GITHUB_STEP_SUMMARY=str(self.folder / "summary"))
        env.start()
        self.addCleanup(env.stop)

    def test_permissions(self):
        for mode, source, fp, tag in [("prepare", "", "", ""), ("repack", "22", "", ""),
                                      ("verify", "", "d"*64, ""), ("publish", "22", "d"*64, OLD),
                                      ("latest", "22", "d"*64, OLD)]:
            confirm = ":".join(x for x in (mode, P["commit"], P["revision"], source, fp, tag) if x)
            c.check_inputs(P, mode, source, fp, tag, confirm)
            with self.assertRaises(ValueError):
                c.check_inputs(P, mode, source, fp, tag, confirm + ":extra")
        with self.assertRaises(ValueError):
            c.check_inputs(P, "publish", "", "d"*64, OLD, "publish")

    def test_failed_batch(self):
        repo = dict(full_name=c.PROJECT)
        run = dict(repository=repo, head_repository=repo, path=c.WORKFLOW, head_sha=P["commit"],
                   event="workflow_dispatch", head_branch="main", status="completed", run_attempt=1,
                   display_title="offline prepare " + OLD, conclusion="failure")
        c.check_source(run, P, "repack")
        with self.assertRaises(ValueError):
            c.check_source(run, dict(P, revision=OLD), "publish")
        for change in (dict(head_sha="b"*40), dict(head_branch="other"), dict(path="foreign"),
                       dict(run_attempt=2), dict(display_title="offline prepare " + P["revision"])):
            with self.assertRaises(ValueError):
                c.check_source(dict(run, **change), P, "repack")

    def test_upgrade(self):
        old = dict(revision=OLD, image=dict(configId="old"), sha256="f"*64)
        new = dict(configId="new", platformManifestDigest=DIGEST)
        root = self.folder
        (root/"refs.txt").write_text(f"n_ref={P['commit']}\nn1_ref=published-package-{OLD}\n"
                                     "ktx_version=0.12.0\nn_chart=1.2.0\nn1_chart=1.1.0\n")
        (root/"image-config-ids.txt").write_text("n1_config_id=old\nn_config_id=new\n")
        (root/"gates.log").write_text(old["sha256"] + "\nkind H3/H4 gate OK")
        for fixture in ("uid0", "uid10001"):
            (root/fixture).mkdir()
            (root/fixture/"sentinels-pre.txt").write_text("data")
            for stage in ("pre", "target", "rollback"):
                ident = DIGEST if stage == "target" else "sha256:" + "8"*64
                (root/fixture/f"imageid-{stage}.txt").write_text("img@" + ident)
        prepare.validate_upgrade(root, P, old, new)
        with self.assertRaises(ValueError):
            prepare.validate_upgrade(root, P, old, dict(new, platformManifestDigest="other"))
        (root/"uid10001/imageid-rollback.txt").write_text("wrong")
        with self.assertRaises(ValueError):
            prepare.validate_upgrade(root, P, old, new)

    def test_generate_and_reject_extras(self):
        folder = self.folder
        cfg = dict(changes="new", limitations="limited", baselines=["1", "2"])
        files = {}
        for n in (P["package"], P["helm"]):
            (folder/n).write_text("ok")
            files[n] = dict(bytes=2, sha256=c.d.sha(folder/n))
            (folder/(n+".sha256")).write_text(files[n]["sha256"] + "  " + n)
        with patch.object(r, "PUBLIC", folder/"public"), patch.object(r, "RECEIPT", folder/"receipt"), \
                patch.object(r, "config", return_value=cfg):
            r.render(folder, dict(plan=P, assets=files, image=dict(configId=DIGEST)))
            receipt = c.d.read(r.RECEIPT)
            self.assertEqual(len(receipt["assets"]), 7)
            with patch.dict(os.environ, FINGERPRINT=r.fingerprint(receipt), MODE="publish"):
                self.assertEqual(r.expected(P), receipt)
                c.d.write(folder/"forged", dict(receipt, productCommit="b"*40))
                with patch.object(r, "RECEIPT", folder/"forged"), self.assertRaises(ValueError):
                    r.expected(P)
            (r.PUBLIC/"private-key").write_text("must never upload")
            with self.assertRaises(ValueError):
                r.inventory(r.PUBLIC, P)

    def test_partial_upload(self):
        files = {"one": dict(bytes=5, sha256="3"*64), "two": dict(bytes=3, sha256="2"*64)}
        one = dict(name="one", size=5, digest=DIGEST, state="uploaded")
        self.assertEqual(r.matching(dict(assets=[one]), files, True), ["two"])
        for assets in ([one], [one, one], [dict(one, digest="wrong")], [dict(one, state="starter")]):
            with self.assertRaises(ValueError):
                r.matching(dict(assets=assets), files, assets != [one])

    def test_publish_order_and_latest(self):
        files = {"one": dict(bytes=5, sha256="3"*64)}
        asset = dict(name="one", size=5, digest=DIGEST, state="uploaded")
        (self.folder/"RELEASE_NOTES.md").write_text("integration")
        releases = [dict(id=i, tag_name=tag, name=f"Lucy 1.2.3 集成验证 · {tag}", body="integration",
                         target_commitish="head", prerelease=False, draft=True, assets=[asset])
                    for i, tag in enumerate(P["releaseTags"])]
        latest = [OLD]

        def remote(path, *args):
            if path == "releases/latest":
                return dict(tag_name=latest[0])
            if path == "commits/HEAD":
                return dict(sha="head")
            if path == "releases?per_page=100":
                return releases
            if path.startswith("releases/tags/"):
                return next(x for x in releases if x["tag_name"] == path.split("/")[-1])
            release = releases[int(path.split("/")[-1])]
            if args:
                if "make_latest=true" in args:
                    latest[0] = release["tag_name"]
                else:
                    self.assertIn("make_latest=false", args)
                    release["draft"] = False
            return release

        with patch.object(r, "customer", side_effect=remote), patch.object(r, "PUBLIC", self.folder), \
                patch.object(r, "inventory", return_value=files), patch.object(r.subprocess, "run") as gh:
            releases[1]["assets"] = [dict(asset, size=6)]
            with self.assertRaises(ValueError):
                r.publish(P, files)
            self.assertTrue(all(x["draft"] for x in releases))
            releases[1]["assets"] = [asset]
            r.publish(P, files)
            self.assertTrue(all(not x["draft"] for x in releases))
            r.publish(P, files)
            gh.assert_not_called()
            self.assertEqual(latest[0], OLD)
            latest[0] = "other"
            with self.assertRaises(ValueError):
                r.promote(P, files)
            latest[0] = OLD
            r.promote(P, files)
            self.assertEqual(latest[0], P["revision"])


if __name__ == "__main__":
    unittest.main()
