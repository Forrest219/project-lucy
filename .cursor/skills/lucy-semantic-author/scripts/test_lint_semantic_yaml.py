#!/usr/bin/env python3
"""Exercise the authoring CLI from an unrelated cwd with synthetic inputs."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("lint-semantic-yaml.py")
SOURCE = {"name": "detail", "table": "app.detail", "grain": ["dt", "id"],
          "columns": [{"name": "dt", "type": "time"}, {"name": "id", "type": "number", "nullable": True}],
          "measures": [{"name": "row_count", "expr": "count(1)", "description": "行数：记录数"}]}
PHYSICAL = {"schemaVersion": 1, "evidenceScope": "historical-source-ddl-not-current-runtime",
            "sources": [{"connectionId": "test-a", "sourceName": "detail", "physicalTable": "app.detail",
                         "status": "verified", "columns": [{"name": "dt", "type": "date", "ordinal": 1},
                         {"name": "id", "type": "bigint", "nullable": True, "ordinal": 2}], "partitionKeys": ["dt"]}]}


class AuthoringCli(unittest.TestCase):
    def run_lint(self, source=None, physical=None, extra=()):
        with tempfile.TemporaryDirectory(prefix="lucy author lint ") as d:
            root = Path(d)
            (root / "detail.yaml").write_text(json.dumps(source if source is not None else SOURCE), encoding="utf-8")
            args = [sys.executable, str(SCRIPT), str(root / "detail.yaml"), "--json", *extra]
            if physical is not None:
                (root / "physical.json").write_text(json.dumps(physical), encoding="utf-8")
                args += ["--physical-manifest", str(root / "physical.json")]
            result = subprocess.run(args, cwd=root, text=True, capture_output=True)
            self.assertIn(result.returncode, (0, 1), result.stderr)
            return result.returncode, json.loads(result.stdout)

    def test_static_success_does_not_claim_runtime(self):
        code, report = self.run_lint()
        self.assertEqual(code, 0)
        self.assertFalse(report["runtimeVerified"])
        self.assertFalse(report["fullRetrievalVerified"])
        self.assertEqual(report["coverage"][0]["status"], "unknown")

    def test_record_count_rejects_nullable_column(self):
        source = copy.deepcopy(SOURCE)
        source["measures"][0]["expr"] = "count(id)"
        code, report = self.run_lint(source)
        self.assertEqual(code, 1)
        self.assertTrue(any("count(1)" in e for e in report["errors"]))

    def test_record_count_rejects_embedded_or_distinct_expressions(self):
        for expr in ("sum(id)+count(1)", "count(distinct id)", "count(1) filter(where id>0)"):
            source = copy.deepcopy(SOURCE)
            source["measures"][0]["expr"] = expr
            self.assertEqual(self.run_lint(source)[0], 1)

    def test_count_normal_whitespace_is_accepted(self):
        source = copy.deepcopy(SOURCE)
        source["measures"][0]["expr"] = " COUNT ( 1 ) "
        self.assertEqual(self.run_lint(source)[0], 0)

    def test_unknown_grain_column_rejected(self):
        source = copy.deepcopy(SOURCE)
        source["grain"] = ["missing"]
        self.assertEqual(self.run_lint(source)[0], 1)

    def test_grain_is_not_a_nonnull_unique_key_claim(self):
        code, report = self.run_lint(physical=PHYSICAL)
        self.assertEqual(code, 0)
        self.assertFalse(report["businessConfirmed"])
        self.assertFalse(report["coverage"][0]["liveRuntimeVerified"])
        source = copy.deepcopy(SOURCE)
        source["columns"].reverse()
        code, report = self.run_lint(source, PHYSICAL)
        self.assertEqual(code, 0)
        self.assertFalse(report["coverage"][0]["sourceOrderMatchesSuppliedPhysicalOrder"])

    def test_missing_grain_is_warned_not_fabricated(self):
        source = copy.deepcopy(SOURCE)
        source.pop("grain")
        code, report = self.run_lint(source)
        self.assertEqual(code, 0)
        self.assertTrue(any("grain not supplied" in e for e in report["warnings"]))

    def test_duplicate_and_wrong_shape_columns_rejected(self):
        source = copy.deepcopy(SOURCE)
        source["columns"].append({"name": "ID", "type": "number"})
        self.assertEqual(self.run_lint(source)[0], 1)
        source["columns"] = {"id": "number"}
        self.assertEqual(self.run_lint(source)[0], 1)

    def test_incomplete_standalone_detected_with_physical_evidence(self):
        source = copy.deepcopy(SOURCE)
        source["columns"] = source["columns"][:1]
        source["grain"] = ["dt"]
        self.assertEqual(self.run_lint(source, PHYSICAL)[0], 1)

    def test_physical_type_mismatch_rejected(self):
        source = copy.deepcopy(SOURCE)
        source["columns"][1]["type"] = "string"
        self.assertEqual(self.run_lint(source, PHYSICAL)[0], 1)
        source = copy.deepcopy(SOURCE)
        source["columns"][1]["nullable"] = False
        code, report = self.run_lint(source, PHYSICAL)
        self.assertEqual(code, 1)
        self.assertTrue(any("nullable contradicts" in e for e in report["errors"]))
        source["columns"][1].pop("nullable")
        self.assertEqual(self.run_lint(source, PHYSICAL)[0], 0)

    def test_unknown_physical_material_cannot_pass_completeness(self):
        physical = copy.deepcopy(PHYSICAL)
        physical["sources"][0]["status"] = "unknown"
        code, report = self.run_lint(physical=physical)
        self.assertEqual(code, 0)
        self.assertEqual(report["coverage"][0]["status"], "unknown")

    def test_ambiguous_connection_requires_explicit_scope(self):
        physical = copy.deepcopy(PHYSICAL)
        other = copy.deepcopy(physical["sources"][0])
        other["connectionId"] = "test-b"
        physical["sources"].append(other)
        self.assertEqual(self.run_lint(physical=physical)[0], 1)
        self.assertEqual(self.run_lint(physical=physical, extra=["--connection-id", "test-a"])[0], 0)

    def test_capacity_ok_advise_and_cliff_warnings(self):
        code_ok, rep_ok = self.run_lint()
        self.assertEqual(code_ok, 0)
        self.assertEqual(rep_ok["capacity"]["recommendTokens"], 4000)
        self.assertEqual(rep_ok["capacity"]["totalExceeded"], 0)

        adv_source = copy.deepcopy(SOURCE)
        adv_source["descriptions"] = {"db": "业务口径说明段落。" * 520}  # ~14KB => >4000, <=16000
        code_adv, rep_adv = self.run_lint(adv_source)
        self.assertEqual(code_adv, 0)
        self.assertEqual(rep_adv["capacity"]["totalExceeded"], 1)
        self.assertEqual(rep_adv["capacity"]["cliffRiskCount"], 0)
        self.assertTrue(any("CAPACITY_ADVISE" in w for w in rep_adv["warnings"]))

        cliff_source = copy.deepcopy(SOURCE)
        cliff_source["descriptions"] = {"db": "超长业务说明段落。" * 2000}  # ~54KB => >16000
        code_cliff, rep_cliff = self.run_lint(cliff_source)
        self.assertEqual(code_cliff, 0)
        self.assertEqual(rep_cliff["capacity"]["totalExceeded"], 1)
        self.assertEqual(rep_cliff["capacity"]["cliffRiskCount"], 1)
        self.assertTrue(any("CAPACITY_CLIFF_RISK" in w for w in rep_cliff["warnings"]))

    def test_partition_evidence_must_reference_physical_column(self):
        physical = copy.deepcopy(PHYSICAL)
        physical["sources"][0]["partitionKeys"] = ["not_real"]
        self.assertEqual(self.run_lint(physical=physical)[0], 1)

    def test_project_overlay_preserves_maintenance_path(self):
        source = {"name": "detail", "grain": ["dt"]}
        code, report = self.run_lint(source, PHYSICAL, extra=["--mode", "project"])
        self.assertEqual(code, 0)
        self.assertEqual(report["coverage"][0]["reason"], "composed_source_required")
        self.assertEqual(self.run_lint(source)[0], 1)

    def test_bad_join_enum_rejected_but_missing_context_not_guessed(self):
        for field in ("grain", "measures", "segments"):
            manifest = {"tables": {"detail": {"table": "app.detail", "columns": SOURCE["columns"], field: []}}}
            self.assertEqual(self.run_lint(manifest)[0], 1)
            code, report = self.run_lint(manifest, extra=["--mode", "project"])
            self.assertEqual(code, 0)
            self.assertTrue(any("OVERLAY_FIELD_IN_MANIFEST" in e for e in report["warnings"]))
        manifest = {"measures": [], "tables": {}}
        self.assertEqual(self.run_lint(manifest)[0], 1)
        source = copy.deepcopy(SOURCE)
        source["joins"] = [{"to": "another", "on": "detail.id=another.id", "relationship": "many_to_many"}]
        self.assertEqual(self.run_lint(source)[0], 1)
        source["joins"][0]["relationship"] = "many_to_one"
        code, report = self.run_lint(source)
        self.assertEqual(code, 0)
        self.assertTrue(any("reference closure unverified" in e for e in report["warnings"]))


if __name__ == "__main__":
    unittest.main()
