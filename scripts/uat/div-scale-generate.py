#!/usr/bin/env python3
"""Generate DIV scale fixture SQL/CSV. Stock Python 3. No third-party deps.

Usage:
  python3 scripts/uat/div-scale-generate.py day-ddl --engine mysql
  python3 scripts/uat/div-scale-generate.py day-baseline --engine mysql
  python3 scripts/uat/div-scale-generate.py day-inject --engine mysql
  python3 scripts/uat/div-scale-generate.py hour-ddl --engine mysql
  python3 scripts/uat/div-scale-generate.py hour-baseline --engine mysql
  python3 scripts/uat/div-scale-generate.py hour-inject --engine mysql
  python3 scripts/uat/div-scale-generate.py day-baseline --engine hive-csv --out /tmp/day.csv
"""
from __future__ import annotations

import argparse
import csv
import os
import sys
from datetime import date, datetime, timedelta

MIN_ROWS = int(os.environ.get("UAT_FRESH_MIN_ROWS", "10000"))
DAY_SKU = int(os.environ.get("UAT_FRESH_DAY_SKU", "100"))
HOUR_SKU = int(os.environ.get("UAT_FRESH_HOUR_SKU", "10"))
CUTOFF = date(2025, 11, 1)
DAY_START = date(2025, 7, 1)
DAY_END = date(2025, 10, 31)  # 123d * 100sku = 12300
DAY_INJ_END = date(2025, 11, 15)  # 15d * 100 = 1500
HOUR_START = datetime(2025, 9, 1, 0, 0, 0)
HOUR_END = datetime(2025, 10, 20, 23, 0, 0)  # 50d*24*10 = 12000
HOUR_INJ_END = datetime(2025, 11, 5, 23, 0, 0)  # 5d*24*10 = 1200
REGIONS = ("EAST", "WEST", "NORTH", "SOUTH")


def daterange(start: date, end: date):
    d = start
    while d <= end:
        yield d
        d += timedelta(days=1)


def hourrange(start: datetime, end: datetime):
    t = start
    while t <= end:
        yield t
        t += timedelta(hours=1)


def day_rows(start: date, end: date):
    for d in daterange(start, end):
        for sku in range(1, DAY_SKU + 1):
            region = REGIONS[(sku - 1) % len(REGIONS)]
            amount = round(10.0 + sku + d.timetuple().tm_yday * 0.01, 2)
            status = "draft" if sku % 37 == 0 else "posted"
            yield d.isoformat(), region, sku, amount, status


def hour_rows(start: datetime, end: datetime):
    for t in hourrange(start, end):
        for sku in range(1, HOUR_SKU + 1):
            region = REGIONS[(sku - 1) % len(REGIONS)]
            amount = round(1.0 + sku + t.hour * 0.1, 2)
            status = "draft" if sku % 11 == 0 else "posted"
            yield t.strftime("%Y-%m-%d %H:%M:%S"), region, sku, amount, status


def assert_min(n: int, label: str):
    if n < MIN_ROWS:
        raise SystemExit(f"BLOCKED: {label} rows={n} < UAT_FRESH_MIN_ROWS={MIN_ROWS}")


def mysql_day_ddl(schema: str) -> str:
    return f"""
CREATE DATABASE IF NOT EXISTS `{schema}`;
USE `{schema}`;
DROP VIEW IF EXISTS `uat_fresh_day_sales_cutoff`;
DROP TABLE IF EXISTS `uat_fresh_day_sales`;
DROP TABLE IF EXISTS `uat_fresh_day_sales_snapshot`;
CREATE TABLE `uat_fresh_day_sales` (
  biz_date DATE NOT NULL,
  region VARCHAR(32) NOT NULL,
  sku INT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(16) NOT NULL,
  PRIMARY KEY (biz_date, region, sku),
  KEY idx_biz_date (biz_date)
);
CREATE TABLE `uat_fresh_day_sales_snapshot` LIKE `uat_fresh_day_sales`;
""".strip()


def mysql_hour_ddl(schema: str) -> str:
    return f"""
CREATE DATABASE IF NOT EXISTS `{schema}`;
USE `{schema}`;
DROP VIEW IF EXISTS `uat_fresh_hour_sales_cutoff`;
DROP TABLE IF EXISTS `uat_fresh_hour_sales`;
DROP TABLE IF EXISTS `uat_fresh_hour_sales_snapshot`;
CREATE TABLE `uat_fresh_hour_sales` (
  biz_ts DATETIME NOT NULL,
  region VARCHAR(32) NOT NULL,
  sku INT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(16) NOT NULL,
  PRIMARY KEY (biz_ts, region, sku),
  KEY idx_biz_ts (biz_ts)
);
CREATE TABLE `uat_fresh_hour_sales_snapshot` LIKE `uat_fresh_hour_sales`;
""".strip()


def mysql_insert_batches(
    table: str, cols: str, rows, batch: int = 400, *, upsert: bool = False
) -> str:
    """Build INSERT batches. upsert=True adds ON DUPLICATE KEY UPDATE for inject paths."""
    parts = []
    buf = []
    suffix = ""
    if upsert:
        suffix = (
            "\nON DUPLICATE KEY UPDATE amount=VALUES(amount), status=VALUES(status)"
        )
    for row in rows:
        cells = []
        for c in row:
            if isinstance(c, str):
                cells.append("'" + c.replace("'", "''") + "'")
            else:
                cells.append(str(c))
        buf.append("(" + ",".join(cells) + ")")
        if len(buf) >= batch:
            parts.append(
                f"INSERT INTO `{table}` ({cols}) VALUES\n"
                + ",\n".join(buf)
                + suffix
                + ";"
            )
            buf = []
    if buf:
        parts.append(
            f"INSERT INTO `{table}` ({cols}) VALUES\n"
            + ",\n".join(buf)
            + suffix
            + ";"
        )
    return "\n".join(parts)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("command")
    ap.add_argument("--engine", default="mysql", choices=["mysql", "doris", "hive-csv"])
    ap.add_argument("--schema", default=os.environ.get("UAT_FRESH_MYSQL_SCHEMA", "dataforai"))
    ap.add_argument("--out", default="")
    args = ap.parse_args()
    cmd = args.command

    if args.engine == "doris":
        raise SystemExit("BLOCKED: doris scale DDL not implemented")

    if cmd == "day-ddl":
        print(mysql_day_ddl(args.schema))
        return
    if cmd == "hour-ddl":
        print(mysql_hour_ddl(args.schema))
        return

    if cmd == "day-baseline":
        rows = list(day_rows(DAY_START, DAY_END))
        assert_min(len(rows), "day-baseline")
        if args.engine == "hive-csv":
            out = args.out or "/tmp/uat_fresh_day_baseline.csv"
            with open(out, "w", newline="") as f:
                w = csv.writer(f)
                for r in rows:
                    w.writerow(r)
            print(out, len(rows), file=sys.stderr)
            print(out)
            return
        sql = [f"USE `{args.schema}`;", mysql_insert_batches(
            "uat_fresh_day_sales", "biz_date,region,sku,amount,status", rows
        )]
        sql.append(
            "INSERT INTO `uat_fresh_day_sales_snapshot` SELECT * FROM `uat_fresh_day_sales`;"
        )
        sql.append(
            "CREATE OR REPLACE VIEW `uat_fresh_day_sales_cutoff` AS "
            f"SELECT * FROM `uat_fresh_day_sales` WHERE biz_date < '{CUTOFF.isoformat()}';"
        )
        print("\n".join(sql))
        print(f"-- day-baseline rows={len(rows)}", file=sys.stderr)
        return

    if cmd == "day-inject":
        rows = list(day_rows(CUTOFF, DAY_INJ_END))
        if args.engine == "hive-csv":
            out = args.out or "/tmp/uat_fresh_day_inject.csv"
            with open(out, "w", newline="") as f:
                w = csv.writer(f)
                for r in rows:
                    w.writerow(r)
            print(out)
            print(out, len(rows), file=sys.stderr)
            return
        print(f"USE `{args.schema}`;")
        print(mysql_insert_batches(
            "uat_fresh_day_sales",
            "biz_date,region,sku,amount,status",
            rows,
            upsert=True,
        ))
        print(f"-- day-inject rows={len(rows)}", file=sys.stderr)
        return

    if cmd == "hour-baseline":
        rows = list(hour_rows(HOUR_START, HOUR_END))
        assert_min(len(rows), "hour-baseline")
        if args.engine == "hive-csv":
            out = args.out or "/tmp/uat_fresh_hour_baseline.csv"
            with open(out, "w", newline="") as f:
                w = csv.writer(f)
                for r in rows:
                    w.writerow(r)
            print(out)
            print(out, len(rows), file=sys.stderr)
            return
        sql = [f"USE `{args.schema}`;", mysql_insert_batches(
            "uat_fresh_hour_sales", "biz_ts,region,sku,amount,status", rows
        )]
        sql.append(
            "INSERT INTO `uat_fresh_hour_sales_snapshot` SELECT * FROM `uat_fresh_hour_sales`;"
        )
        sql.append(
            "CREATE OR REPLACE VIEW `uat_fresh_hour_sales_cutoff` AS "
            "SELECT * FROM `uat_fresh_hour_sales` WHERE biz_ts < '2025-11-01 00:00:00';"
        )
        print("\n".join(sql))
        print(f"-- hour-baseline rows={len(rows)}", file=sys.stderr)
        return

    if cmd == "hour-inject":
        rows = list(hour_rows(datetime(2025, 11, 1, 0, 0, 0), HOUR_INJ_END))
        if args.engine == "hive-csv":
            out = args.out or "/tmp/uat_fresh_hour_inject.csv"
            with open(out, "w", newline="") as f:
                w = csv.writer(f)
                for r in rows:
                    w.writerow(r)
            print(out)
            print(out, len(rows), file=sys.stderr)
            return
        print(f"USE `{args.schema}`;")
        print(mysql_insert_batches(
            "uat_fresh_hour_sales",
            "biz_ts,region,sku,amount,status",
            rows,
            upsert=True,
        ))
        print(f"-- hour-inject rows={len(rows)}", file=sys.stderr)
        return

    raise SystemExit(f"unknown command: {cmd}")


if __name__ == "__main__":
    main()
