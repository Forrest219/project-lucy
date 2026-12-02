#!/usr/bin/env python3
"""Run the published Python and Java MCP clients against an isolated Lucy demo."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from decimal import Decimal
from html.parser import HTMLParser
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Barrier
from time import monotonic


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/user-guide"
SUITE = ROOT / "docs/qa/uat/suites/integration-mcp-capacity"
SHARD_START = 10001
SHARD_END = 20501
PAGE_SIZE = 1000
WORKERS_PER_LANGUAGE = 3
PRESSURE_SECONDS = 60


class Examples(HTMLParser):
    def __init__(self):
        super().__init__()
        self.blocks = []
        self.in_block = False

    def handle_starttag(self, tag, attrs):
        if tag == "pre":
            self.blocks.append("")
            self.in_block = True

    def handle_endtag(self, tag):
        if tag == "pre":
            self.in_block = False

    def handle_data(self, data):
        if self.in_block:
            self.blocks[-1] += data


@dataclass
class Case:
    columns: tuple
    rows: list

    def check(self, language, name, result):
        expected_headers = [column for column, _ in self.columns]
        if result.get("headers") != expected_headers:
            raise ValueError(f"{language} {name}: expected columns {expected_headers}, got {result.get('headers')}")
        rows, total = result.get("rows"), result.get("totalRows")
        if not isinstance(rows, list) or len(rows) != len(self.rows):
            raise ValueError(f"{language} {name}: actual rows differ from SQL")
        if type(total) is not int or total != len(self.rows):
            raise ValueError(f"{language} {name}: totalRows should equal the returned row count")
        for index, (row, expected) in enumerate(zip(rows, self.rows)):
            if not isinstance(row, list) or len(row) != len(self.columns):
                raise ValueError(f"{language} {name}: row {index} width differs from headers")
            decoded = []
            for value, (column, kind) in zip(row, self.columns):
                if kind == Decimal:
                    if type(value) is not str or not Decimal(value).is_finite():
                        raise ValueError(f"{language} {name}: {column} must be a finite decimal string")
                    value = Decimal(value)
                if type(value) is not kind:
                    raise ValueError(f"{language} {name}: {column} row {index} should be {kind.__name__}")
                decoded.append(value)
            if decoded != expected:
                raise ValueError(f"{language} {name}: SQL values or row order differ at row {index}")


def mysql_rows(container, filename, schemas):
    command = [
        "docker", "exec", "-i", container, "sh", "-c",
        'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql -uroot --batch --raw --skip-column-names dataforai',
    ]
    result = subprocess.run(command, input=(SUITE / filename).read_text(), text=True,
                            capture_output=True, check=True, timeout=30)
    records = {key: [] for key in schemas}
    for line in result.stdout.splitlines():
        name, *values = line.split("\t")
        if len(values) != len(schemas[name]):
            raise ValueError(f"{name}: independent SQL field count differs from the expected schema")
        records[name].append([kind(value) for value, (_, kind) in zip(values, schemas[name])])
    return {key: Case(columns, records[key]) for key, columns in schemas.items()}


def client_commands(directory, java, javac, gson):
    parser = Examples()
    parser.feed((GUIDE / "integration-mcp-python-java.html").read_text())
    python_source = directory / "lucy_mcp_client.py"
    java_source = directory / "LucyMcpClient.java"
    python_source.write_text(next(block for block in parser.blocks if block.startswith("# lucy reference client")))
    java_source.write_text(next(block for block in parser.blocks if block.startswith("package com.example.lucy.integration;")))
    subprocess.run([javac, "--release", "11", "-cp", str(gson), "-d", str(directory), str(java_source)],
                   check=True, timeout=30)
    return {
        "Python": [sys.executable, str(python_source)],
        "Java": [java, "-cp", os.pathsep.join((str(directory), str(gson))),
                 "com.example.lucy.integration.LucyMcpClient"],
    }


def run_batch(language, command, path, cases, merged=None):
    start = monotonic()
    run = subprocess.run([*command, str(path)], capture_output=True, text=True, timeout=150)
    if run.returncode:
        raise RuntimeError(f"{language} {path.name} exited {run.returncode}: {run.stderr.strip()}")
    elapsed_ms = (monotonic() - start) * 1000
    result = json.loads(run.stdout)
    if "demo-mysql" not in result["catalog"]["connections"]:
        raise ValueError(f"{language}: catalog did not disclose demo-mysql")
    queries = result["queries"]
    if queries.keys() != cases.keys():
        raise ValueError(f"{language} {path.name}: response cases differ from input cases")
    for name, expect in cases.items():
        expect.check(language, name, queries[name])
    if merged is not None:
        shards = [queries[name] for name in cases]
        merged.check(language, f"{path.stem}-merged", {
            "headers": shards[0]["headers"],
            "rows": [row for shard in shards for row in shard["rows"]],
            "totalRows": sum(shard["totalRows"] for shard in shards),
        })
    return elapsed_ms


def expect_rejection(language, command, path, reason, token=None):
    env = os.environ.copy()
    if token is not None:
        env["LUCY_MCP_TOKEN"] = token
    run = subprocess.run([*command, str(path)], env=env, capture_output=True, text=True, timeout=45)
    if run.returncode == 0 or not re.search(rf"\b{re.escape(reason)}\b", run.stderr):
        raise ValueError(f"{language}: expected explicit {reason} rejection from {path.name}")


def business(directory, container, commands):
    region = ("region", str)
    sales = ("total_sales", Decimal)
    count = ("order_count", int)
    row_id = ("row_id", int)
    order_id = ("order_id", str)
    manager = ("regional_manager", str)
    schemas = {
        "singleTableAggregate": (region, sales, count),
        "singleTableDetail": (row_id, order_id, ("customer_name", str), ("sales", Decimal),
                              region, ("_lucy_detail_count", int)),
        "multiTableAggregate": (region, manager, sales, count),
        "multiTableDetail": (row_id, order_id, manager, sales),
    }
    cases = mysql_rows(container, "client-scenarios-oracles.sql", schemas)
    counts = [len(case.rows) for case in cases.values()]
    if counts != [4, 3, 4, 3]:
        raise ValueError(f"standard demo fixture must produce 4/3/4/3 rows, got {counts}")
    business_path = GUIDE / "integration-mcp-cases.json"
    invalid_path = directory / "invalid-query-shape.json"
    invalid_path.write_text(json.dumps({"missingShape": {"connectionId": "demo-mysql"}}))
    for language, command in commands.items():
        run_batch(language, command, business_path, cases)
        expect_rejection(language, command, invalid_path, "tool_error")
        expect_rejection(language, command, business_path, "http_401", token="invalid-imc-uat-credential")
        print(f"{language} A–D: data, schema, totalRows, and rejection checks passed", flush=True)
    return {"verdict": "PASS", "assertedRowsPerLanguage": counts, "schemas": {
        name: [f"{column}:{kind.__name__}" for column, kind in case.columns]
        for name, case in cases.items()
    }, "rejectionsPerLanguage": ["tool_error", "http_401"]}


def pressure_query(shape, lower, upper, limit):
    query = {
        "connectionId": "demo-mysql",
        "dimensions": [{"field": f"superstore_orders.{column}"} for column in ("row_id", "order_id")],
        "filters": [{"field": "superstore_orders.row_id", "op": op, "value": value}
                    for op, value in (("gte", lower), ("lt", upper))],
        "segments": ["superstore_orders.active_rows"],
        "order_by": [{"field": "superstore_orders.row_id", "direction": "asc"}],
        "limit": limit,
    }
    if shape == "single":
        query["dimensions"].append({"field": "superstore_orders.sales"})
    else:
        query["dimensions"].append({"field": "superstore_people.regional_manager"})
        query["measures"] = ["superstore_orders.total_sales"]
    return query


def pressure_cases(directory, container):
    row_id, order_id = ("row_id", int), ("order_id", str)
    schemas = {
        "single": (row_id, order_id, ("sales", Decimal), ("_lucy_detail_count", int)),
        "joined": (row_id, order_id, ("regional_manager", str), ("total_sales", Decimal)),
    }
    dataset = mysql_rows(container, "client-pressure-oracles.sql", schemas)
    paths = {}
    expected = {}
    caps = {}
    cap_queries = {}
    for shape, case in dataset.items():
        ids = [row[0] for row in case.rows]
        if ids != list(range(SHARD_START, SHARD_END)):
            raise ValueError(f"{shape}: independent SQL must cover every seeded row exactly once")
        queries = {}
        shard_expect = {}
        for low in range(SHARD_START, SHARD_END, PAGE_SIZE):
            high = min(low + PAGE_SIZE, SHARD_END)
            name = f"{shape}{low}"
            queries[name] = pressure_query(shape, low, high, PAGE_SIZE)
            shard_expect[name] = Case(case.columns, case.rows[low - SHARD_START:high - SHARD_START])
        paths[shape] = directory / f"{shape}-shards.json"
        paths[shape].write_text(json.dumps(queries))
        expected[shape] = shard_expect
        for limit in (PAGE_SIZE, 1500):
            name = f"{shape}Limit{limit}"
            cap_queries[name] = pressure_query(shape, SHARD_START, SHARD_END, limit)
            caps[name] = Case(case.columns, case.rows[:PAGE_SIZE])
    cap_path = directory / "limits.json"
    cap_path.write_text(json.dumps(cap_queries))
    return dataset, paths, expected, cap_path, caps


def pressure(directory, container, commands):
    dataset, paths, expected, cap_path, caps = pressure_cases(directory, container)
    for language, command in commands.items():
        run_batch(language, command, cap_path, caps)
        for shape in paths:
            run_batch(language, command, paths[shape], expected[shape], dataset[shape])
        print(f"{language}: 1000/1500 limit checks and both 10,500-row merges match SQL", flush=True)

    started = []
    gate = Barrier(WORKERS_PER_LANGUAGE * len(commands), action=lambda: started.append(monotonic()))

    def lane(language, command, index):
        gate.wait(timeout=15)
        batches = []
        while not batches or monotonic() - started[0] < PRESSURE_SECONDS:
            shape = ("single", "joined")[(index + len(batches)) % 2]
            elapsed = run_batch(language, command, paths[shape], expected[shape], dataset[shape])
            batches.append({"shape": shape, "elapsedMs": round(elapsed, 2),
                            "queries": len(expected[shape]),
                            "rows": sum(len(case.rows) for case in expected[shape].values())})
        return batches

    with ThreadPoolExecutor(max_workers=gate.parties) as pool:
        jobs = {language: [pool.submit(lane, language, command, index)
                           for index in range(WORKERS_PER_LANGUAGE)]
                for language, command in commands.items()}
        languages = {}
        for language, futures in jobs.items():
            lanes = [future.result() for future in futures]
            batches = [batch for result in lanes for batch in result]
            if set(batch["shape"] for batch in batches) != {"single", "joined"}:
                raise ValueError(f"{language}: both query shapes must complete under concurrent load")
            times = sorted(batch["elapsedMs"] for batch in batches)
            languages[language] = {
                "batches": len(batches), "queries": sum(batch["queries"] for batch in batches),
                "rows": sum(batch["rows"] for batch in batches),
                "batchP95Ms": times[math.ceil(0.95 * len(times)) - 1],
                "lanes": lanes,
            }
    return {"verdict": "PASS", "workersPerLanguage": WORKERS_PER_LANGUAGE,
            "dispatchWindowSeconds": PRESSURE_SECONDS, "wallSecondsWithDrain": round(monotonic() - started[0], 2),
            "fixedChecks": {"rowsAtLimit1000And1500": PAGE_SIZE, "rowsPerCompleteMerge": SHARD_END - SHARD_START,
                            "shardSizes": [len(case.rows) for case in expected["single"].values()]},
            "languages": languages}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("business", "pressure"))
    parser.add_argument("--db-container", required=True)
    parser.add_argument("--gson", required=True, type=Path)
    parser.add_argument("--java", default="java")
    parser.add_argument("--javac", default="javac")
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if not os.environ.get("LUCY_MCP_URL") or not os.environ.get("LUCY_MCP_TOKEN"):
        parser.error("set LUCY_MCP_URL and LUCY_MCP_TOKEN to the isolated demo")
    with TemporaryDirectory(prefix="lucy-imc-client-") as temp:
        directory = Path(temp)
        commands = client_commands(directory, args.java, args.javac, args.gson)
        result = (business(directory, args.db_container, commands) if args.mode == "business"
                  else pressure(directory, args.db_container, commands))
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    print(f"{args.mode}: PASS; evidence written to {args.out}", flush=True)


if __name__ == "__main__":
    main()
