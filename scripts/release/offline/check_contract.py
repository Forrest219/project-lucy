"""Hermetic replay of the delivery trust boundaries. No actual GitHub mutations."""
import io
import json
import os
import tempfile
import tarfile
import unittest
from pathlib import Path
from unittest.mock import patch

import control as c
import prepare
import release as r

P = dict(revision="20260101-r2", commit="a"*40, package="package.tar.gz", helm="chart.tgz",
         releaseTags=["lucy-k8s-integration-20260101-r2", "20260101-r2"], version="1.2.3",
         chartVersion="1.2.0", image="project-lucy:customer-amd64-1.2.3-20260101-aaaaaaaa",
         ktxVersion="0.12.0")
OLD = "20260101-r1"
DIGEST = "sha256:" + "3"*64
MDIGEST = "sha256:" + "4"*64


class Contracts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        env = patch.dict(os.environ, PREVIOUS=OLD, GITHUB_RUN_ID="1234", SOURCE="1234",
                         GITHUB_STEP_SUMMARY=str(self.folder / "summary"))
        env.start()
        self.addCleanup(env.stop)

    def proof_fixture(self, mutate_proof=None, mutate_info=None, proof_present=True,
                      receipt_proof=True, mutate_state=None):
        folder = self.folder
        image = P["image"]
        repo, tag = image.split(":", 1)
        info = dict(git=dict(commit=P["commit"], dirty=False),
                    chart=dict(version=P["chartVersion"], appVersion=P["version"]),
                    dependencies=dict(lucy=P["version"], ktx=P["ktxVersion"]),
                    image=dict(repository=repo, tag=tag, platform="linux/amd64", configId=DIGEST,
                               releaseChannel="unknown"))
        if mutate_info:
            mutate_info(info)
        pkg = folder / P["package"]
        with tarfile.open(pkg, "w:gz") as tar:
            data = json.dumps(info).encode()
            entry = tarfile.TarInfo(P["package"][:-7] + "/BUILD-INFO.json")
            entry.size = len(data)
            entry.mtime = 0
            tar.addfile(entry, io.BytesIO(data))
        src = folder / "delivery" / P["revision"]
        src.mkdir(parents=True, exist_ok=True)
        doc = dict(schemaVersion=1, productVersion=P["version"], releaseChannel="unknown",
                   gitSha=P["commit"], gitDirty=False, platform="linux/amd64", configId=DIGEST,
                   digest=None, repository=repo)
        if mutate_proof:
            mutate_proof(doc)
        proof_file = src / "build-proof.json"
        if proof_present:
            proof_file.write_text(json.dumps(doc), encoding="utf-8")
        elif proof_file.exists():
            proof_file.unlink()
        receipt = dict(plan=P, dockerId=DIGEST, format=1, entry="direct-build",
                       platform="linux/amd64", imageId=DIGEST,
                       digests=dict(configId=DIGEST))
        if proof_present and receipt_proof:
            receipt["proofSha256"] = c.d.sha(proof_file)
        (src / "image.json").write_text(json.dumps(receipt), encoding="utf-8")
        state = dict(run="1234", commit=P["commit"], revision=P["revision"],
                     origin=P["revision"], identity=dict(configId=DIGEST))
        if mutate_state:
            mutate_state(state)
        (folder / "candidate.json").write_text(json.dumps(state), encoding="utf-8")
        return src

    def test_cross_store_receipt_and_oci_binding(self):
        identity = dict(configId=DIGEST, platformManifestDigest=MDIGEST, indexDigest="sha256:" + "5"*64)
        for runtime in identity.values():
            receipt = dict(dockerId=runtime, digests=identity)
            c.d.proof.check_archive(receipt, identity)
            for key in identity:
                with self.assertRaises(ValueError):
                    c.d.proof.check_archive(receipt, dict(identity, **{key: "sha256:" + "9"*64}))
        with self.assertRaises(ValueError):
            c.d.proof.receipt_config(dict(dockerId="sha256:" + "9"*64, digests=identity))
        with self.assertRaises(ValueError):
            c.d.proof.receipt_config(dict(dockerId=MDIGEST, digests=dict(identity, configId=MDIGEST)))

    def test_publish_uses_archive_config_when_docker_id_is_manifest(self):
        src = self.proof_fixture(
            mutate_info=lambda i: i["image"].update(platformManifestDigest=MDIGEST),
            mutate_state=lambda s: s["identity"].update(platformManifestDigest=MDIGEST))
        receipt = json.loads((src / "image.json").read_text())
        receipt.update(dockerId=MDIGEST, imageId=MDIGEST)
        receipt["digests"].update(platformManifestDigest=MDIGEST)
        (src / "image.json").write_text(json.dumps(receipt))
        with patch.object(r, "HERE", self.folder), patch.object(r, "PUBLIC", self.folder):
            r.verify_publish_proof(P)

    def test_image_help_is_exact(self):
        docs = self.folder / "docs"
        guide = docs / "user-guide"
        guide.mkdir(parents=True)
        (docs / "SYSTEM_HANDBOOK.md").write_text("handbook")
        (guide / "guide.md").write_text("guide")
        with patch.object(c.d.proof, "ROOT", self.folder), patch.object(
                c.d.proof.subprocess, "check_output",
                return_value=b"docs/SYSTEM_HANDBOOK.md\x00docs/user-guide/guide.md\x00"):
            expected = c.d.proof.help_files()
        with patch.object(c.d.proof, "help_files", return_value=expected):
            c.d.proof.check_help(docs)
            for name in ("roadmap", "superpowers", "future", "user-guide/extra"):
                f = docs / name
                f.mkdir()
                with self.assertRaisesRegex(ValueError, "unexpected"):
                    c.d.proof.check_help(docs)
                f.rmdir()
            (guide / "guide.md").unlink()
            with self.assertRaisesRegex(ValueError, "missing"):
                c.d.proof.check_help(docs)
            (guide / "guide.md").symlink_to(docs / "SYSTEM_HANDBOOK.md")
            with self.assertRaisesRegex(ValueError, "symlink"):
                c.d.proof.check_help(docs)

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

    def test_config_locations_and_missing_inputs(self):
        for version, suffix in (("0.44.2", "docs/releases/offline/0.44.2.json"),
                                ("0.45.0", "scripts/release/offline/config/0.45.0.json")):
            with self.subTest(version=version), patch.object(c.d, "read", side_effect=FileNotFoundError) as read:
                with self.assertRaises(FileNotFoundError):
                    c.config(dict(version=version))
                read.assert_called_once()
                self.assertEqual(read.call_args.args[0].resolve(), Path(suffix).resolve())
        with self.assertRaises(ValueError):
            c.config(dict(version="../0.45.0"))

    def test_pinned_upgrade_packages(self):
        old = c.baselines(dict(version="0.45.0"))
        self.assertEqual([(b["revision"], b["sha256"], b["image"]["configId"]) for b in old], [
            ("20261224-r3", "f8ccff2c35078117e5b87ae72c9134afd52866568e29d0124ab02531ca0c5eff",
             "sha256:ad77218bc4abf24c19e8a47a6fac3e2af9d27b2ccb62081078a5811dd87e1e03"),
            ("20261215-r5", "476cc8b48c757ad36130ce0b2f066da462852eb6d10930944eb10db597715a33",
             "sha256:7c561a18f865c61200874d43b4dbb2744551cc79d64eba77c16d8cb61aebc1ce")])
        self.assertEqual([b["revision"] for b in c.baselines(dict(version="0.44.2"))],
                         ["20261223-r1", "20261215-r5"])

    def test_no_fallback_to_other_revision(self):
        for bad in ("0.44.2", "0.44.2@20261224-r2", "0.45.0@20261224-r3",
                    "0.42.3@20261224-r3", "0.44.2@20261215-r5"):
            with self.subTest(bad=bad), patch.object(c, "config", return_value=dict(
                    baselines=[bad, "0.42.3@20261215-r5"])), self.assertRaises(ValueError):
                c.baselines(dict(version="0.45.0"))
        for key in ("source", "revision", "assets"):
            ledger = c.d.read(Path("docs/releases/v0.44.2.json"))
            ledger["offlineDeliveryPreparation"][key] = {} if key == "assets" else "wrong"
            with self.subTest(key=key), patch.object(c.d, "read", return_value=ledger), self.assertRaises(ValueError):
                c.baseline_package("0.44.2", "20261224-r3")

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
        self.proof_fixture()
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
                patch.object(r, "HERE", self.folder), \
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

    def test_publish_proof_rejects_preview_legacy_and_archive_mismatch(self):
        patches = [patch.object(r, "HERE", self.folder), patch.object(r, "PUBLIC", self.folder)]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        cases = [
            (dict(), None),
            (dict(mutate_proof=lambda d: d.update(releaseChannel="preview")), "releaseChannel"),
            (dict(mutate_proof=lambda d: d.update(gitDirty=True)), "clean source"),
            (dict(mutate_proof=lambda d: d.update(digest=MDIGEST)), "must not claim"),
            (dict(mutate_proof=lambda d: d.update(repository="ghcr.io/other/lucy")), "repository"),
            (dict(proof_present=False, receipt_proof=False), "missing build proof"),
            (dict(mutate_info=lambda i: i["image"].update(releaseChannel="preview")), "image proof mismatch"),
            (dict(mutate_info=lambda i: i["image"].update(configId=MDIGEST)), "image proof mismatch"),
            (dict(mutate_info=lambda i: i["git"].update(dirty=True)), "source mismatch"),
            (dict(mutate_state=lambda s: s.update(commit="b"*40)), "batch mismatch"),
            (dict(mutate_state=lambda s: s.update(run="999")), "candidate run mismatch"),
        ]
        for args, error in cases:
            with self.subTest(args=args):
                self.proof_fixture(**args)
                if error is None:
                    r.verify_publish_proof(P)
                else:
                    with self.assertRaisesRegex(ValueError, error):
                        r.verify_publish_proof(P)

    def test_build_proof_validation_rejects_legacy_preview_and_digest_mix(self):
        src = self.folder / "delivery" / P["revision"]
        src.mkdir(parents=True, exist_ok=True)
        local = dict(schemaVersion=1, productVersion=P["version"], releaseChannel="unknown",
                     gitSha=P["commit"], gitDirty=False, platform="linux/amd64",
                     configId=DIGEST, digest=None, repository="project-lucy")
        receipt = dict(plan=P, dockerId=DIGEST, format=1, entry="direct-build",
                       platform="linux/amd64", imageId=DIGEST, digests=dict(configId=DIGEST))
        path = src / "build-proof.json"

        def write(doc, rec):
            path.write_text(json.dumps(doc), encoding="utf-8")
            rec = dict(rec)
            if rec.get("proofSha256") is not None:
                rec["proofSha256"] = c.d.sha(path)
            return rec

        rec = write(local, dict(receipt, proofSha256="x"))
        self.assertEqual(c.d.validate_build_proof(src, P, rec, require_present=True), local)
        for change, error in [
            (dict(releaseChannel="preview"), "releaseChannel must be unknown"),
            (dict(gitDirty=True), "clean source"),
            (dict(digest=MDIGEST), "must not claim"),
            (dict(configId=MDIGEST), "configId mismatch"),
            (dict(gitSha="b"*40), "gitSha mismatch"),
            (dict(platform="linux/arm64"), "platform"),
        ]:
            bad = dict(local, **change)
            rec = write(bad, dict(receipt, proofSha256="x"))
            with self.assertRaisesRegex(ValueError, error):
                c.d.validate_build_proof(src, P, rec, require_present=True)
        rec = write(dict(local, digest=None), dict(receipt, proofSha256="x"))
        self.assertEqual(c.d.validate_build_proof(src, P, rec, require_present=False), local)
        path.unlink()
        self.assertIsNone(c.d.validate_build_proof(src, P, receipt, require_present=False))
        with self.assertRaisesRegex(ValueError, "missing build proof"):
            c.d.validate_build_proof(src, P, receipt, require_present=True)
        import_receipt = dict(plan=P, dockerId=DIGEST, format=1, entry="ci-import",
                              platform="linux/amd64", imageId=DIGEST,
                              digests=dict(configId=DIGEST, manifestDigest=MDIGEST),
                              source=dict(registryRef="ghcr.io/example/lucy@" + MDIGEST,
                                          manifestDigest=MDIGEST, configId=DIGEST))
        imported = dict(local, digest=MDIGEST, repository="ghcr.io/example/lucy")
        rec = write(imported, dict(import_receipt, proofSha256="x"))
        self.assertEqual(c.d.validate_build_proof(src, P, rec, require_present=True), imported)
        for change, error in [
            (dict(digest=DIGEST), "digest mismatch"),
            (dict(configId=MDIGEST), "configId mismatch"),
            (dict(repository="project-lucy"), "repository mismatch"),
        ]:
            bad = dict(imported, **change)
            rec = write(bad, dict(import_receipt, proofSha256="x"))
            with self.assertRaisesRegex(ValueError, error):
                c.d.validate_build_proof(src, P, rec, require_present=True)


if __name__ == "__main__":
    unittest.main()
