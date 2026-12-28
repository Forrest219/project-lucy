"""REQ-0327 dispatch gate. No process, Docker, SSH or network primitives here."""
from datetime import datetime, timedelta, timezone
import re

from restore_guard import check, digest, encoded, valid_hash


SHANGHAI = timezone(timedelta(hours=8))
ACTIONS = {"timer", "apply", "readonly", "correct", "recover", "reconcile", "inspect"}
MUTATIONS = {"timer", "apply", "correct"}
STAGES = ("fence", "drain", "stop", "sync", "recreate", "indexes", "ktx",
          "webui", "mcp", "minimum", "open")
PROFILE = {"bindDeltaBytes", "walBytes", "sqliteVersion", "rowClass", "missingIndexes",
           "migrationsHash", "ktxReindex", "limitsHash"}


def positive(value):
    return type(value) is int and value > 0


def identifier(value):
    return isinstance(value, str) and re.fullmatch("[A-Za-z0-9_-]{1,80}", value)


def abort_ms(timing):
    reserve, margin = timing["rollbackUpperMs"], timing["marginMs"]
    check(positive(reserve) and positive(margin) and reserve + margin < 300000,
          "rollback-budget")
    return min(180000, 300000 - reserve - margin)


class ColdBudget:
    """All offsets refer to the same cold drill, not a sum of nested timers."""
    def __init__(self, policy, facts):
        self.timing = timing = policy["timing"]
        self.abort = abort_ms(timing)
        profile = facts["profile"]
        sample = facts["cold"]
        check(set(profile) == PROFILE and all(type(profile[k]) is int and profile[k] >= 0
              for k in ("bindDeltaBytes", "walBytes", "missingIndexes"))
              and type(profile["ktxReindex"]) is bool
              and all(valid_hash(profile[k]) for k in ("migrationsHash", "limitsHash"))
              and identifier(profile["rowClass"])
              and isinstance(profile["sqliteVersion"], str)
              and re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", profile["sqliteVersion"]),
              "cold-profile")
        check(sample["isolated"] is True and sample["emptyCache"] is True
              and sample["profileSha256"] == digest(encoded(profile))
              and sample["target"] == policy["target"]
              and sample["image"] == policy["candidateImage"]
              and sample["rehearsal"] == policy["rehearsal"] and valid_hash(policy["rehearsal"])
              and positive(sample["rollbackMeasuredMs"])
              and sample["rollbackMeasuredMs"] <= timing["rollbackUpperMs"],
              "cold-binding")
        self.digest = digest(encoded(sample))
        self.spans = spans = sample["upperMs"]
        check(set(spans) == set(STAGES), "cold-stages")
        for name in STAGES:
            a, b = spans[name]
            check(type(a) is int and type(b) is int and 0 <= a <= b
                  and (b > a or (name == "indexes" and not profile["missingIndexes"])),
                  "cold-interval")
        # Only startup work can overlap. Work after recreate must precede minimum.
        for left, right in (("fence", "drain"), ("drain", "stop"), ("stop", "sync"),
                            ("sync", "recreate"), ("minimum", "open")):
            check(spans[left][1] <= spans[right][0], "cold-sequence")
        for stage in ("indexes", "ktx", "webui", "mcp"):
            check(spans["recreate"][1] <= spans[stage][0]
                  and spans[stage][1] <= spans["minimum"][0], "cold-startup")
        check(spans["fence"][0] == 0 and positive(timing["stopGraceMs"])
              and timing["stopGraceMs"] >= 45000 and timing["stopGraceMs"] % 1000 == 0
              and positive(timing["stoppedRemainingMs"]) and positive(timing["prestopRemainingMs"])
              and timing["prestopRemainingMs"] >= timing["stopGraceMs"] + timing["stoppedRemainingMs"],
              "cold-grace")
        self.check("fence", 0)

    def check(self, stage, elapsed_ms):
        start = self.spans["recreate"][1] if stage == "startup" else self.spans[stage][0]
        close = self.spans["minimum"][1]
        remaining = max(0, close - start)
        if stage in ("fence", "drain", "sync", "recreate"):
            # Reserve the signed site bound as well as the cold profile.
            before = stage in ("fence", "drain")
            floor = self.timing["prestopRemainingMs" if before else "stoppedRemainingMs"]
            remaining = max(remaining, floor + (self.spans["stop"][0] - start if before else 0))
        check(0 <= elapsed_ms and elapsed_ms + remaining < self.abort,
              "cold-abort-line")
        check(elapsed_ms + remaining + (self.spans["open"][1] - close) <= 300000,
              "cold-recovery")


class Dispatch:
    """A trusted installation supplies the permit reader. Re-read at effect boundaries."""
    def __init__(self, read, now, controls=None):
        self.read, self.now, self.controls = read, now, controls
        self.cold = None

    def prepare(self, policy, action):
        check(action in ACTIONS, "invalid-action")
        self.action = action
        self.policy_id = digest(encoded(policy))
        self.grant = g = self.read()
        self.signature = digest(encoded(g))
        self.attempt = g["attempt"]
        self.frozen = g["incident"]
        check(g["action"] == action and g["policySha256"] == self.policy_id
              and valid_hash(policy["instance"]) and g["instance"] == policy["instance"]
              and identifier(policy["runId"]) and g["runId"] == policy["runId"]
              and positive(self.attempt) and positive(policy["epoch"])
              and type(g["epoch"]) is int and g["epoch"] == policy["epoch"]
              and (self.frozen is None or identifier(self.frozen))
              and g["enabled"] is True, "dispatch-binding")
        check((action == "timer" and g["timerEnabled"] is True)
              or (action != "timer" and g["timerEnabled"] is False), "timer-scope")
        if self.frozen and action in ("timer", "readonly", "apply"):
            check(g.get("diagnostics") is True, "diagnostics-disabled")
        if action == "correct":
            check(self.frozen and valid_hash(g["proofSha256"])
                  and g["target"] == policy["target"] and g["image"] == policy["candidateImage"]
                  and valid_hash(g["image"]) and re.fullmatch("[a-f0-9]{40}", g["target"]),
                  "correction-binding")
        else:
            check("proofSha256" not in g, "unexpected-correction")
        now = self.check()
        self.day = now.date().isoformat()
        if action == "timer":
            check((now.hour, now.minute) == (2, 0), "missed-schedule")
        if action in MUTATIONS or action == "readonly":
            if self.controls is None:
                from replay import verify_controls
                from verdict import calibrate
                verify_controls()
                calibrate()
            else:
                self.controls()

    def check(self, impact=False):
        check(digest(encoded(self.read())) == self.signature, "dispatch-revoked")
        now, g = self.now(), self.grant
        check(positive(g["startMs"]) and positive(g["endMs"])
              and g["startMs"] <= now < g["endMs"], "dispatch-window")
        local = datetime.fromtimestamp(now / 1000, SHANGHAI)
        if self.action in MUTATIONS:
            check(local.hour == 2 or (local.hour == 3 and local.minute < 30),
                  "maintenance-window")
            if impact:
                check(now + 300000 < g["endMs"] and local.hour == 2 and (local.minute < 55 or
                      (local.minute == 55 and not local.second and not local.microsecond)),
                      "late-impact")
        return local

    def consume(self, root, save):
        # The existing exclusive host lease serializes this read/replace. Recording
        # consumption before the first site call deliberately burns a crashed attempt.
        local = self.check()
        check(local.date().isoformat() == self.day, "dispatch-day")
        g = self.grant
        if self.action == "timer":
            check((local.hour, local.minute) == (2, 0), "missed-schedule")
            dispatch_id = "timer-" + self.day
        else:
            # Recovery and inspection have different authority from the original run.
            scope = "job" if self.action in MUTATIONS or self.action == "readonly" else self.action
            dispatch_id = scope + "-" + digest(encoded(g["runId"]))
        path = root / ("dispatch-" + dispatch_id + ".json")
        check(not path.exists() and not path.is_symlink(), "dispatch-consumed")
        save(path, dict(phase="dispatch-intent", action=self.action, runId=g["runId"],
                        epoch=g["epoch"], attempt=self.attempt, grantSha256=self.signature,
                        policySha256=self.policy_id, at=self.now()))

    def cleared(self, last):
        closure = self.grant.get("closure")
        return (self.frozen is None and isinstance(closure, dict)
                and closure.get("failedRunId") == last["runId"]
                and (not last.get("incident") or closure.get("incident") == last["incident"])
                and closure.get("decision") == "released"
                and identifier(closure.get("owner")) and identifier(closure.get("incident"))
                and re.fullmatch("[a-f0-9]{40}", str(closure.get("fixSha")))
                and valid_hash(closure.get("regressionSha256"))
                and valid_hash(closure.get("continuitySha256")))

    def verify_attestation(self, facts):
        self.check()
        check(facts["incident"] == self.frozen and facts["noFreeze"] is (self.frozen is None),
              "incident-drift")
        if self.action == "correct":
            g = self.grant
            proof = facts["correction"]
            check(proof["isolated"] is True and proof["fixed"] is True
                  and proof["reproduced"] is True and proof["approved"] is True
                  and positive(proof["attempt"]) and all(proof[k] == g[k] for k in
                  ("attempt", "runId", "instance", "incident", "target", "image", "proofSha256")),
                  "unverified-correction")
