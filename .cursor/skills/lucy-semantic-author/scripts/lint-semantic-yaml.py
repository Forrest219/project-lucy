#!/usr/bin/env python3
"""Static Lucy authoring checks; no database, credential or runtime access.

python3 lint-semantic-yaml.py PATH [...] [--mode upload|project]
  [--physical-manifest FILE.json] [--connection-id ID] [--json]
Exit 0 means static checks passed, never proof of live publication or correct data.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:
    print("ERROR: PyYAML required (pip install pyyaml)", file=sys.stderr)
    sys.exit(2)

ALLOWED_RELATIONSHIPS = frozenset({"many_to_one", "one_to_many", "one_to_one"})
ALLOWED_COLUMN_TYPES = frozenset({"string", "number", "time", "boolean"})
ROW_COUNT = re.compile(r"count\s*\(\s*1\s*\)", re.IGNORECASE)
DEFAULT_CAPACITY_DIVISOR = 3
DEFAULT_RECOMMEND_TOKENS = 4000
DEFAULT_CLIFF_TOKENS = 16000


def load_capacity_thresholds(config_path: Path | None = None) -> dict:
    divisor = DEFAULT_CAPACITY_DIVISOR
    recommend = DEFAULT_RECOMMEND_TOKENS
    cliff = DEFAULT_CLIFF_TOKENS
    candidates = [config_path] if config_path else [
        Path(__file__).resolve().parents[4] / "webui/config/context-capacity.json"
    ]
    for cand in candidates:
        if cand is None or not cand.is_file():
            continue
        try:
            raw = json.loads(cand.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                d = raw.get("estimatorDivisor")
                r = raw.get("recommendTokens")
                if isinstance(d, (int, float)) and d > 0:
                    divisor = d
                if isinstance(r, int) and r > 0:
                    recommend = r
                break
        except (OSError, ValueError):
            break
    return {"estimatorDivisor": divisor, "recommendTokens": recommend, "cliffTokens": cliff}


def assess_file_capacity(path: Path, thresholds: dict | None = None) -> dict:
    cfg = thresholds or load_capacity_thresholds()
    raw = path.read_bytes()
    n_bytes = len(raw)
    est = math.ceil(n_bytes / cfg["estimatorDivisor"]) if n_bytes > 0 else 0
    recommend = cfg["recommendTokens"]
    cliff = cfg["cliffTokens"]
    if est > cliff:
        state = "cliff_risk"
    elif est > recommend:
        state = "advise"
    else:
        state = "ok"
    return {
        "path": str(path),
        "bytes": n_bytes,
        "estTokens": est,
        "recommendTokens": recommend,
        "cliffTokens": cliff,
        "state": state,
    }


def iter_yaml_files(root: Path) -> list[Path]:
    if root.is_file():
        return [root] if root.suffix in {".yaml", ".yml"} else []
    return [p for p in sorted(root.rglob("*")) if p.is_file()
            and p.suffix in {".yaml", ".yml"} and "/evals/" not in p.as_posix()
            and not p.name.endswith("-eval-cases.yaml")]


def check_join(join: object, loc: str, errors: list[str]) -> None:
    if not isinstance(join, dict):
        errors.append(f"{loc}: join entry must be a mapping")
        return
    rel = join.get("relationship")
    if not isinstance(rel, str) or rel not in ALLOWED_RELATIONSHIPS:
        errors.append(f"{loc}.relationship: expected {sorted(ALLOWED_RELATIONSHIPS)}; "
                      "fact-to-fact period alignment must not use joins")
    for key in ("to", "on"):
        if not isinstance(join.get(key), str) or not join[key].strip():
            errors.append(f"{loc}.{key}: required non-empty string")


def check_columns(columns: object, loc: str, errors: list[str]) -> dict:
    if not isinstance(columns, list):
        errors.append(f"{loc}: columns must be a list")
        return {}
    found = {}
    for i, col in enumerate(columns):
        here = f"{loc}[{i}]"
        if not isinstance(col, dict) or not isinstance(col.get("name"), str) or not col["name"].strip():
            errors.append(f"{here}: column requires a non-empty name")
            continue
        name = col["name"].lower()
        if name in found:
            errors.append(f"{here}: duplicate column {col['name']!r}")
        found[name] = col
        typ = col.get("type")
        if typ is not None and (not isinstance(typ, str) or typ not in ALLOWED_COLUMN_TYPES):
            errors.append(f"{here}.type: expected {sorted(ALLOWED_COLUMN_TYPES)}")
        if "nullable" in col and not isinstance(col["nullable"], bool):
            errors.append(f"{here}.nullable: expected boolean")
    return found


def check_row_count_measure(doc: dict, columns: list, path: Path, errors: list[str], required=True) -> None:
    names = {str(c.get("name", "")).lower() for c in columns if isinstance(c, dict)}
    if "row_count" in names:
        return  # Existing documented name-collision exception (REQ-0232).
    measures = doc.get("measures") or []
    if not isinstance(measures, list):
        errors.append(f"{path}: measures must be a list")
        return
    found = [m for m in measures if isinstance(m, dict) and str(m.get("name", "")).lower() == "row_count"]
    if not found:
        if required:
            errors.append(f"{path}: standalone upload source must declare measure row_count (expr: count(1))")
        return
    if len(found) != 1:
        errors.append(f"{path}: duplicate measure row_count")
    for measure in found:
        if not isinstance(measure.get("expr"), str) or not ROW_COUNT.fullmatch(measure["expr"].strip()):
            errors.append(f"{path}: measure row_count must use expr: count(1), not count(nullable) or another aggregate")
        if not str(measure.get("description", "")).startswith("行数："):
            errors.append(f"{path}: measure row_count description must start with 「行数：」")


def lint_manifest_or_overlay(doc: object, path: Path, errors: list[str], warnings=None, mode="upload") -> list:
    warnings = warnings if warnings is not None else []
    if not isinstance(doc, dict):
        errors.append(f"{path}: top-level must be a mapping")
        return []
    if isinstance(doc.get("tables"), dict):
        findings = errors if mode == "upload" else warnings
        for field in ("grain", "measures", "segments"):
            if field in doc:
                findings.append(f"{path}: OVERLAY_FIELD_IN_MANIFEST: root {field} belongs in the source overlay; project mode only reports legacy review")
        entries = []
        for name, entry in doc["tables"].items():
            if not isinstance(entry, dict):
                errors.append(f"{path}: tables.{name} must be a mapping")
                continue
            for field in ("grain", "measures", "segments"):
                if field in entry:
                    findings.append(f"{path}: OVERLAY_FIELD_IN_MANIFEST: tables.{name}.{field} belongs in the source overlay; project mode only reports legacy review")
            for col in entry.get("columns", []) if isinstance(entry.get("columns", []), list) else []:
                if isinstance(col, dict) and any(field in col for field in ("expr", "role")):
                    findings.append(f"{path}: tables.{name}: derived column expr/role belongs in overlay, not physical Manifest")
            entries += lint_source(entry, path, str(name), errors, warnings, mode, manifest=True)
        return entries
    if "tables" in doc:
        errors.append(f"{path}: tables must be a mapping")
        return []
    if isinstance(doc.get("name"), str):
        return lint_source(doc, path, doc["name"], errors, warnings, mode)
    errors.append(f"{path}: expected schema manifest or named source")
    return []


def lint_source(doc, path, name, errors, warnings, mode, manifest=False):
    columns = doc.get("columns", [])
    by_name = check_columns(columns, f"{path}:{name}.columns", errors)
    has_table = isinstance(doc.get("table"), str) and bool(doc["table"].strip())
    has_sql = isinstance(doc.get("sql"), str) and bool(doc["sql"].strip())
    standalone = has_table or has_sql
    if not manifest and mode == "upload" and not has_table:
        errors.append(f"{path}: WebUI upload source must declare table: <schema>.<table> (OVERLAY_MISSING_TABLE)")
    if standalone and not by_name:
        errors.append(f"{path}: standalone source must declare physical columns")
    if standalone and by_name and all(c.get("expr") for c in by_name.values()):
        errors.append(f"{path}: has table/sql but only computed columns; standalone does not inherit Manifest columns")
    if not manifest:
        check_row_count_measure(doc, columns if isinstance(columns, list) else [], path, errors,
                                required=mode == "upload" and has_table)
    grain = doc.get("grain")
    if grain is None or grain == []:
        if not manifest:
            warnings.append(f"{path}:{name}: source grain not supplied; suitability for a detail task is unverified")
    elif not isinstance(grain, list) or any(not isinstance(g, str) or not g.strip() for g in grain):
        errors.append(f"{path}:{name}: grain must be a list of non-empty column names")
    else:
        if len(set(g.lower() for g in grain)) != len(grain):
            errors.append(f"{path}:{name}: duplicate grain columns")
        if standalone:
            for g in grain:
                if g.lower() not in by_name:
                    errors.append(f"{path}:{name}: grain {g!r} not present in columns")
        elif mode == "project":
            warnings.append(f"{path}:{name}: overlay grain references need composed Manifest validation")
    joins = doc.get("joins") or []
    if not isinstance(joins, list):
        errors.append(f"{path}:{name}: joins must be a list")
        joins = []
    for i, join in enumerate(joins):
        check_join(join, f"{path}:{name}.joins[{i}]", errors)
    return [{"name": name, "table": doc.get("table"), "columns": by_name, "joins": joins,
             "manifest": manifest, "path": str(path)}]


def semantic_type(physical):
    if not isinstance(physical, str):
        return None
    typ = physical.strip().lower()
    if typ in ALLOWED_COLUMN_TYPES:
        return typ
    if re.match(r"^(bool|boolean)\b", typ):
        return "boolean"
    if re.match(r"^(date|datetime|timestamp|time)\b", typ):
        return "time"
    if re.match(r"^(tinyint|smallint|mediumint|int|integer|bigint|largeint|float|double|decimal|numeric|real)\b", typ):
        return "number"
    if re.match(r"^(char|varchar|string|text|longtext|mediumtext|tinytext)\b", typ):
        return "string"
    return None


def check_physical(entries, contract, connection_id, errors, warnings):
    coverage = []
    if contract is None:
        warnings.append("physical contract missing: columns/partition facts remain unknown; static pass is not runtime verification")
        return [{"sourceName": e["name"], "status": "unknown", "reason": "physical_contract_missing"} for e in entries]
    sources = contract.get("sources")
    if contract.get("schemaVersion") != 1 or not isinstance(sources, list) or any(not isinstance(s, dict) for s in sources):
        errors.append("physical manifest requires schemaVersion=1 and sources[] mappings")
        return []
    for e in entries:
        if not e["table"]:
            warnings.append(f"{e['path']}:{e['name']}: overlay/SQL source needs composed source validation; physical completeness unknown")
            coverage.append({"sourceName": e["name"], "status": "unknown", "reason": "composed_source_required"})
            continue
        candidates = [s for s in sources if s.get("sourceName") == e["name"]
                      and (not e["table"] or s.get("physicalTable") == e["table"]
                           or s.get("qualifiedPhysicalTable") == e["table"])
                      and (connection_id is None or s.get("connectionId") == connection_id)]
        row = {"sourceName": e["name"], "status": "unknown", "evidenceScope": contract.get("evidenceScope", "unspecified")}
        coverage.append(row)
        if len(candidates) > 1:
            errors.append(f"{e['path']}:{e['name']}: ambiguous physical sources; provide --connection-id or an exact source contract")
            row["reason"] = "ambiguous_source"
            continue
        if not candidates or candidates[0].get("status") != "verified":
            row["reason"] = "physical_source_unknown"
            warnings.append(f"{e['path']}:{e['name']}: physical source unverified; inferred columns cannot prove completeness")
            continue
        source = candidates[0]
        physical = source.get("columns")
        if not isinstance(physical, list) or not physical or any(not isinstance(c, dict) or not isinstance(c.get("name"), str) for c in physical):
            errors.append(f"{e['name']}: verified physical contract requires named columns")
            continue
        names = [c["name"].lower() for c in physical]
        if len(set(names)) != len(names):
            errors.append(f"{e['name']}: physical contract has duplicate columns")
            continue
        row.update(connectionId=source.get("connectionId"), status="compared_to_supplied_evidence",
                   physicalColumnCount=len(physical), partitionKeys=source.get("partitionKeys"),
                   liveRuntimeVerified=False)
        actual = e["columns"]
        ordinals_known = all(isinstance(c.get("ordinal"), int) and not isinstance(c.get("ordinal"), bool) for c in physical)
        physical_order = [c["name"].lower() for c in sorted(physical, key=lambda c: c["ordinal"])] if ordinals_known else None
        source_order = [name for name, col in actual.items() if not col.get("expr")]
        row["sourceOrderMatchesSuppliedPhysicalOrder"] = source_order == physical_order if physical_order is not None else None
        row["columnOrderScope"] = "comparison only; query projection determines returned column order"
        for c in physical:
            name = c["name"].lower()
            if name not in actual or actual[name].get("expr"):
                errors.append(f"{e['path']}:{e['name']}: missing physical column {c['name']!r}")
                continue
            mapped = semantic_type(c.get("type"))
            if mapped and actual[name].get("type") != mapped:
                errors.append(f"{e['path']}:{e['name']}.{c['name']}: semantic type must be {mapped!r} for supplied physical type")
            elif not mapped:
                warnings.append(f"{e['name']}.{c['name']}: physical type mapping unknown; review required")
            if isinstance(c.get("nullable"), bool) and "nullable" in actual[name] and actual[name]["nullable"] != c["nullable"]:
                errors.append(f"{e['path']}:{e['name']}.{c['name']}: nullable contradicts supplied physical evidence")
        for name, col in actual.items():
            if not col.get("expr") and name not in names:
                errors.append(f"{e['path']}:{e['name']}: undeclared physical column {col['name']!r}")
        partition = source.get("partitionKeys")
        if partition is None:
            warnings.append(f"{e['name']}: partition evidence unknown")
        elif not isinstance(partition, list) or any(not isinstance(k, str) or k.lower() not in names for k in partition):
            errors.append(f"{e['name']}: partitionKeys must reference supplied physical columns")
    return coverage


def lint_file(path: Path) -> list[str]:
    errors = []
    try:
        docs = list(yaml.safe_load_all(path.read_text(encoding="utf-8")))
    except (OSError, yaml.YAMLError) as err:
        return [f"{path}: cannot parse YAML ({type(err).__name__})"]
    for doc in docs:
        if doc is not None:
            lint_manifest_or_overlay(doc, path, errors)
    return errors


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+")
    parser.add_argument("--mode", choices=["upload", "project"], default="upload")
    parser.add_argument("--physical-manifest", type=Path)
    parser.add_argument("--connection-id")
    parser.add_argument("--capacity-config", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv[1:])
    thresholds = load_capacity_thresholds(args.capacity_config)
    errors, warnings, entries, capacity_files = [], [], [], []
    files = sorted({p for arg in args.paths for p in iter_yaml_files(Path(arg).expanduser().resolve())})
    if not files:
        errors.append("no .yaml/.yml files found")
    for path in files:
        cap = assess_file_capacity(path, thresholds)
        capacity_files.append(cap)
        if cap["state"] == "cliff_risk":
            warnings.append(
                f"{path}: CAPACITY_CLIFF_RISK: 估算约 {cap['estTokens']} tokens，"
                f"超过主流 Agent 客户端截断风险线 {cap['cliffTokens']} tokens（建议值 {cap['recommendTokens']} tokens）；"
                "纯 MCP 环境下极易被宿主截断，请拆分或精简长描述/注释"
            )
        elif cap["state"] == "advise":
            warnings.append(
                f"{path}: CAPACITY_ADVISE: 估算约 {cap['estTokens']} tokens，"
                f"超过建议值 {cap['recommendTokens']} tokens（估算值）；"
                "建议入口保留摘要与核心列定义，长业务口径拆入关联 Wiki"
            )
        try:
            docs = list(yaml.safe_load_all(path.read_text(encoding="utf-8")))
        except (OSError, yaml.YAMLError) as err:
            errors.append(f"{path}: cannot parse YAML ({type(err).__name__})")
            continue
        for doc in docs:
            if doc is not None:
                entries += lint_manifest_or_overlay(doc, path, errors, warnings, args.mode)
    contract = None
    if args.physical_manifest:
        try:
            contract = json.loads(args.physical_manifest.read_text(encoding="utf-8"))
            if not isinstance(contract, dict):
                raise ValueError("not mapping")
        except (OSError, ValueError) as err:
            errors.append(f"physical manifest cannot be read ({type(err).__name__})")
    coverage = check_physical(entries, contract, args.connection_id, errors, warnings)
    known = {e["name"] for e in entries}
    if isinstance(contract, dict) and isinstance(contract.get("sources"), list):
        known |= {s.get("sourceName") for s in contract["sources"] if isinstance(s, dict)
                  and (args.connection_id is None or s.get("connectionId") == args.connection_id)}
    for entry in entries:
        for join in entry["joins"]:
            if isinstance(join, dict) and join.get("to") not in known:
                warnings.append(f"{entry['name']}: join target {join.get('to')!r} not present in supplied context; reference closure unverified")
    exceeded = sorted(
        [c for c in capacity_files if c["state"] != "ok"],
        key=lambda c: (-c["estTokens"], c["path"]),
    )
    capacity_summary = {
        "estimatorDivisor": thresholds["estimatorDivisor"],
        "recommendTokens": thresholds["recommendTokens"],
        "cliffTokens": thresholds["cliffTokens"],
        "totalExceeded": len(exceeded),
        "cliffRiskCount": sum(1 for c in exceeded if c["state"] == "cliff_risk"),
        "exceeded": exceeded[:5],
    }
    report = {"status": "FAIL" if errors else "PASS", "scope": "static_only", "mode": args.mode,
              "files": len(files), "errors": errors, "warnings": sorted(set(warnings)), "coverage": coverage,
              "capacity": capacity_summary,
              "runtimeVerified": False, "businessConfirmed": False, "fullRetrievalVerified": False}
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"lint-semantic-yaml: {report['status']} ({len(files)} files, static only)")
        for item in errors:
            print("  ERROR: " + item)
        for item in sorted(set(warnings)):
            print("  WARN: " + item)
        print("Publication, business meaning and runtime/full retrieval remain unverified.")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
