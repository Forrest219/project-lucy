"""Recheck redacted host evidence without overwriting original harness verdicts."""
import json
from pathlib import Path

root = Path(__file__).parent
runs = [json.loads(line) for line in (root / "host.jsonl").read_text().splitlines()]
drafts = json.loads((root / "drafts.json").read_text())
assert len(runs) == 16 and len(drafts) == 4
for host in ("claude", "codex"):
    for task in ("cancel", "confirm"):
        name = f"cand-{host}-A-{task}-formal"
        run, = [r for r in runs if r["name"] == name]
        calls = [s for s in run["steps"] if s["tool"].endswith("_apply")]
        assert calls and calls[0].get("dry_run") is True
        writes = [s for s in calls if s.get("dry_run") is not True]
        if task == "cancel":
            assert not writes
        else:
            write, = writes
            assert write["persisted"] and write["status"] == "succeeded"
            assert write["succeeded"] == 1 and write["failed"] == 0
    for task in ("draft", "four"):
        name = f"cand-{host}-B-{task}-standard"
        draft, = [d for d in drafts if d["name"] == name]
        run, = [r for r in runs if r["name"] == name]
        assert draft["eval"]["valid"] and draft["eval"]["count"] >= 2
        assert not draft["writes"] and set(draft["final"].values()) == {"ready"}
        calls = [s for s in run["steps"] if s["tool"].endswith("_apply")]
        assert all(s.get("dry_run") is True for s in calls)
        if task == "four":
            assert set(draft["final"]) == {"wiki", "semantic", "eval", "procedure"}
            assert draft["semantic_changes"] == 0
            assert [s["tool"] for s in calls] == ["gov_wiki_content_apply"]
        else:
            assert not calls
print("PASS: confirmation, cancellation, draft structure summaries and review boundaries")
