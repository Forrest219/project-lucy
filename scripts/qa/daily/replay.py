"""REQ-0327 v0.5: hermetic calibration. No site, shell, config or deployment imports."""
import csv
import hashlib
import io
import itertools
import json
import math
from collections import Counter
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parent
FIXTURES = (BASE / "fixtures" if BASE == Path("/opt/lucy-daily") else
            BASE.parents[2] / "docs/qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27")
MANIFEST = "762b3fabf4e29915f1f87d9af5be5fc31acb2c6e91b0f900a31c7084e7454478"
PRIOR = "9046fea05ef99692f576f683ef95cb140456a28d3bc7c3f394509416f38a4b2a"
SHA = "3da0b0fcc69c52afbb03e3a228ca68fefe77d051"
PROBES = ("livez", "readyz", "health")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def verified(path, digest):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 1048576, "fixture")
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == digest, "checksum")
    return raw.decode("utf-8")


def segment(rows, rounds):
    """Reconstruct availability from ordered full rounds, independent of expected boundaries."""
    series = []
    previous = {}
    for cycle in range(rounds):
        batch = rows[cycle*3:cycle*3+3]
        require(len(batch) == 3 and {r["probe"] for r in batch} == set(PROBES), "coverage")
        for r in batch:
            ts = datetime.fromisoformat(r["utc"].replace("Z", "+00:00"))
            probe = r["probe"]
            require(r["cycle"] == str(cycle) and r["utc"].endswith("Z") and
                    (probe not in previous or ts > previous[probe]), "timeline")
            previous[probe] = ts
            require(r["body_ok"] in ("0", "1") and math.isfinite(float(r["ms"])) and
                    float(r["ms"]) >= 0, "measurement")
            if r["client_error"]:
                require(r["client_error"] == "28" and not r["client_http"] and
                        r["nginx_http"] in ("499", "502") and r["body_ok"] == "0", "deadline")
            else:
                require(r["client_http"] == r["nginx_http"] and
                        r["client_http"] in ("200", "502", "503"), "gateway")
        good = all(r["client_http"] == "200" and r["body_ok"] == "1" and
                   float(r["ms"]) <= 1800 for r in batch)
        series.append((good, batch))
    require(len(rows) == rounds * 3, "extra-samples")
    windows = []
    for good, group in itertools.groupby(series, key=lambda pair: pair[0]):
        part = [r for _, batch in group for r in batch]
        counts = Counter(r["nginx_http"] for r in part)
        windows.append(dict(first=int(part[0]["cycle"]), last=int(part[-1]["cycle"]),
                            healthy=good, nginx=dict(counts),
                            timeouts=sum(bool(r["client_error"]) for r in part),
                            invalid200=sum(r["client_http"] == "200" and r["body_ok"] == "0"
                                           for r in part)))
    return windows


def verify_controls(root=FIXTURES):
    folder = root / "main-8443"
    manifest = verified(folder / "SHA256SUMS", MANIFEST)
    files = {}
    for line in manifest.splitlines():
        digest, filename = line.split()
        files[filename] = verified(folder / filename, digest)
    rows = list(csv.DictReader(io.StringIO(files["samples.csv"])))
    windows = segment(rows, 920)
    # These expectations are fixed independently of the report and summarizer.
    expected = [
        (0, 238, True, 717, 0, 0, 0, 0, 0),
        (239, 646, False, 160, 31, 1008, 25, 31, 79),
        (647, 763, True, 351, 0, 0, 0, 0, 0),
        (764, 796, False, 21, 36, 36, 6, 39, 12),
        (797, 919, True, 369, 0, 0, 0, 0, 0),
    ]
    require([(w["first"], w["last"], w["healthy"],
              *(w["nginx"].get(k, 0) for k in ("200", "499", "502", "503")),
              w["timeouts"], w["invalid200"]) for w in windows] == expected, "wrong-windows")
    require(Counter(r["nginx_http"] for r in rows if r["client_error"])
            == {"499": 67, "502": 3}, "timeout-overlap")
    require(all(r["probe"] == "readyz" for r in rows if r["nginx_http"] == "503"),
            "503-attribution")
    causes = files["causes.txt"]
    require(all(t in causes for t in ("action=confirmed_stall parentSignal=KILL",
                                      "generation=2", "499 legacy", "499 trace")), "process")
    for path, trace in (("new-ui.jsonl", False), ("trace.jsonl", True)):
        records = [json.loads(line) for line in files[path].splitlines()]
        version = [r for r in records if r.get("route") == "/admin/version"]
        require(version and all(r["sha"] == SHA and r["focus"] is True for r in version), "version")
        months = [r for r in records if r.get("hours") == 720]
        require(len(months) == 1 and (months[0].get("traceSchema") == 1) == trace
                and months[0]["status"] == 0 and months[0]["ms"] >= 22000, "audit-timeout")
        if not trace:
            require(any(r.get("route") == "/connections" and r["pending"] == 6
                        and r["settledMs"] > 20000 for r in records), "page-stall")
    prior = verified(root / "write-paths/turns-503.csv", PRIOR)
    buckets = Counter("3s" if 3000 <= ms < 3300 else "8s+" if ms >= 8000 else "other"
                      for ms in (float(r["ms"]) for r in csv.DictReader(io.StringIO(prior))))
    require(buckets == {"3s": 94, "8s+": 28, "other": 4}, "historical-503")
    return dict(calibration="PASS", historicalVerdict="RED", windows=windows,
                samples=len(rows), matched=len(rows), historical503ByDuration=dict(buckets),
                legacyMonth="CLIENT_TIMEOUT", traceMonth="CLIENT_TIMEOUT",
                unplannedReplacement=True, promotion=False, switchAuthorized=False)


if __name__ == "__main__":
    try:
        print(json.dumps(verify_controls(), sort_keys=True))
    except (ValueError, KeyError, TypeError, OSError, csv.Error):
        print(json.dumps(dict(calibration="BLOCKED", switchAuthorized=False)))
        raise SystemExit(2)
