"""REQ-0327 fixed-site controller. See host.md for the signed observer contract."""
import base64
import contextlib
import fcntl
import json
import os
import re
import secrets
import socket
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

if __name__ == "__main__":
    if not sys.flags.isolated or Path(__file__).resolve() != Path("/opt/lucy-daily/host.py"):
        sys.exit("BLOCKED: requires isolated, reviewed host installation")
    sys.path.insert(0, "/opt/lucy-daily")

import restore_guard as guard
from scheduling import Dispatch, ColdBudget, abort_ms
from restore_guard import check, digest, encoded, valid_hash, Blocked

STATE = Path("/var/lib/lucy-daily")
CONFIG = Path("/etc/lucy-daily")
DEPLOY = Path("/home/ubuntu/lucy")
PREFIX = b"lucy-daily-observer-v1\n"


def wall_ms():
    return time.time_ns() // 1_000_000


def save(path, data):
    # A torn transition leaves the previous intent in place, never an empty ledger.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(encoded(data))
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)
    fd = os.open(path.parent, guard.DIR)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def trusted(path):
    st = path.lstat()
    check(path.resolve(strict=True) == path and stat.S_ISREG(st.st_mode)
          and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o077, "policy-file")
    return path


class Observer:
    """A separate privileged process owns evidence collection and the signing key."""
    def __init__(self, policy, public_key):
        self.policy_id = digest(encoded(policy))
        self.key = public_key

    def ask(self, operation, **context):
        request = {"op": operation, "nonce": secrets.token_hex(32),
                   "policy": self.policy_id, "context": context}
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(15)
            sock.connect("/run/lucy-daily/observer.sock")
            sock.sendall(guard.encoded(request) + b"\n")
            with sock.makefile("rb") as f:
                line = f.readline(guard.CHUNK + 1)
        check(len(line) <= guard.CHUNK and line.endswith(b"\n"), "response-size")
        envelope = json.loads(line, object_pairs_hook=guard.unique)
        body = envelope["body"]
        guard.Ed25519PublicKey.from_public_bytes(self.key).verify(
            base64.b64decode(envelope["signature"], validate=True), PREFIX + encoded(body))
        now = wall_ms()
        check(body["request"] == digest(encoded(request)) and body["ok"] is True
              and body["issued"] <= now < body["expires"] <= body["issued"] + 30000,
              "observer-binding")
        return body["facts"]


class Compose:
    """Only issue fixed argv against the original service. Never invoke candidate hooks."""
    def __init__(self, policy):
        self.policy = policy
        self.base = ["compose", "--project-directory", str(DEPLOY), "-p", "lucy",
                     "-f", str(DEPLOY / "docker-compose.yml"),
                     "-f", str(DEPLOY / "deploy/compose/docker-compose.customer-config.yml")]

    def command(self, *args, timeout=10, logs=False):
        return subprocess.run(
            ["/usr/bin/docker", "--context", "default", *args], env={
                "HOME": "/root", "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"},
            cwd=DEPLOY, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT if logs else subprocess.DEVNULL,
            timeout=timeout, check=True, text=True, pass_fds=(self.lock_fd,)).stdout

    def config(self, argv):
        value = json.loads(self.command(*argv, "config", "--format", "json"))
        check(value["name"] == "lucy", "project")
        service = value["services"]["lucy"]
        check(not any(k in service for k in ("post_start", "pre_stop", "provider",
                                              "develop", "use_api_socket")), "unsafe-service")
        return value

    def current(self):
        ids = self.command(*self.base, "ps", "-aq", "lucy").split()
        check(len(ids) == 1 and valid_hash(ids[0]), "instance-count")
        b = json.loads(self.command("inspect", ids[0]))[0]
        labels = b["Config"]["Labels"]
        state = b["State"]
        check(b["Id"] == ids[0] and labels["com.docker.compose.project"] == "lucy"
              and labels["com.docker.compose.service"] == "lucy" and not state["OOMKilled"]
              and state["Status"] in ("running", "exited") and b["Image"].startswith("sha256:")
              and valid_hash(b["Image"][7:]), "instance-state")
        return dict(container=b["Id"], image=b["Image"][7:], running=state["Running"])

    def plan(self, image, grace):
        check(valid_hash(image) and image in (self.policy["oldImage"], self.policy["candidateImage"]),
              "unapproved-image")
        ref = "sha256:" + image
        info = json.loads(self.command("image", "inspect", ref))[0]
        check(info["Id"] == ref and info["Os"] == "linux" and info["Architecture"] == "amd64",
              "image-identity")
        overlay = trusted(CONFIG / (image + ".json"))
        expected = {"services": {"lucy": {"image": ref, "stop_grace_period": str(grace) + "s"}}}
        check(guard.load(overlay) == expected, "unapproved-override")
        argv = self.base + ["-f", str(overlay)]
        original, rendered = self.config(self.base), self.config(argv)
        check(digest(encoded(original)) == self.policy["config"], "configuration-drift")
        original["services"]["lucy"].update(expected["services"]["lucy"])
        check(rendered == original, "override-drift")
        return argv

    def start(self, image, grace):
        argv = self.plan(image, grace)
        self.command(*argv, "up", "-d", "--no-deps", "--no-build", "--pull", "never",
                     "--force-recreate", "lucy", timeout=45)

    def stop(self, old, grace):
        from write_fence import verify_stop
        cid = old["container"]
        check(digest(encoded(self.config(self.base))) == self.policy["config"], "stop-config")
        check(self.current() == old and old["running"], "before-stop")
        begin = time.time_ns()
        self.command(*self.base, "stop", "--timeout", str(grace), "lucy", timeout=grace + 10)
        end = time.time_ns()
        def instant(ns):
            return "%s.%09d" % divmod(ns, 1_000_000_000)
        events = self.command("events", "--filter", "container=" + cid,
                              "--since", instant(begin), "--until", instant(end),
                              "--format", "{{json .}}")
        logs = self.command("logs", "--timestamps", "--since", instant(begin),
                            "--until", instant(end), cid, logs=True)
        data = json.loads(self.command("inspect", cid))[0]
        running = self.command(*self.base, "ps", "-q", "--status", "running", "lucy").split()
        return verify_stop(cid, [json.loads(x) for x in events.splitlines()], logs, data,
                    running, begin, end)


# GitHub job names (including matrix jobs), cumulative as in ci-scope.mjs.
DOCS = {"ci-scope", "ci-required", "spec-checks", "spec-and-webui", "mcp-inquiry-performance-pr"}
UI = DOCS | {"vitest (1)", "vitest (2)", "vitest (3)", "webui-typecheck", "webui-pr-smoke"}
RUNTIME = UI | {"docker-smoke", "demo-db-smoke", "postgres-demo-db-smoke",
                "event-loop-gate", "headless-config"}
FULL = RUNTIME | {"workflow-contracts", "k8s-static", "k8s-upgrade-gate",
                  "business-eval-catalog", "ktx-diff-audit"}


def check_ci(proof, target, require_main=True):
    check(proof["repository"] == "Forrest219/project-lucy"
          and (not require_main or proof["main"] == target)
          and proof["sha"] == target and proof["workflow"] == ".github/workflows/lucy-ci.yml"
          and proof["branch"] == "main" and proof["event"] in ("push", "schedule")
          and proof["historyClear"] is True and proof["scope"] in ("full", "selected")
          and (proof["scope"] == "full" or proof["event"] == "push")
          and proof["status"] == "completed" and proof["conclusion"] == "success"
          and type(proof["selected"]) is list and len(proof["selected"]) == len(proof["required"])
          and set(proof["selected"]) in ((FULL,) if proof["scope"] == "full" else (DOCS, UI, RUNTIME))
          and proof["required"]["ci-required"] == "success"
          and all(v == "success" for v in proof["required"].values())
          and set(proof["required"]) == set(proof["selected"])
          and "ci-scope" in proof["required"]
          and all(type(proof[k]) is int and proof[k] > 0 for k in ("runId", "attempt")), "ci")


def failed_ci(proof, target):
    # Preserve a verified negative result across both RPCs. It never admits a change.
    return (proof.get("sha") == target and proof.get("branch") == "main"
            and proof.get("workflow") == ".github/workflows/lucy-ci.yml"
            and proof.get("repository") == "Forrest219/project-lucy"
            and proof.get("status") == "completed" and proof.get("conclusion") == "failure"
            and proof.get("event") in ("push", "schedule")
            and all(type(proof.get(k)) is int and proof[k] > 0 for k in ("runId","attempt")))


def check_ci_evidence(proof, target, require_main):
    if not failed_ci(proof, target):
        check_ci(proof, target, require_main)


class Controller:
    def __init__(self, root, engine, hooks, dispatch=None):
        # Existing transaction fixtures inject a non-Docker engine. Both ways
        # to reach a real site (Docker and the signed observer) require dispatch.
        check(dispatch is not None or not isinstance(engine, Compose)
              and not isinstance(hooks, Observer), "missing-dispatch")
        self.dispatch = dispatch
        self.report = self.summary = None
        self.daily = isinstance(engine, Compose) or isinstance(hooks, Observer)
        self.root, self.engine, self.hooks = root, engine, hooks
        self.lock = root / "lock"
        self.state = root / "transaction.json"

    @contextlib.contextmanager
    def lease(self):
        guard.private_dir(self.root)
        fd = os.open(self.lock, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.fd = self.engine.lock_fd = fd
            self.held()
            yield
        finally:
            os.close(fd)

    def held(self):
        guard.locked_record({"lockPath": str(self.lock), "epoch": 0}, self.fd)

    def record(self, phase, **fields):
        self.held()
        next_state = dict(self.j, phase=phase, **fields)
        next_state["events"] = self.j["events"] + [dict(phase=phase, at=wall_ms())]
        save(self.state, next_state)
        self.j = next_state

    def fact(self, op, **values):
        self.held()
        facts = self.hooks.ask(op, epoch=self.p["epoch"], runId=self.p["runId"], **values)
        check(type(facts) is dict, "facts")
        return facts

    def require(self, op, names, **values):
        facts = self.fact(op, **values)
        check(all(facts.get(key) is True for key in names.split()), op)
        return facts

    @contextlib.contextmanager
    def reporting(self, action):
        self.report = self.summary = None
        if self.dispatch is not None:
            self.held()
            self.dispatch.consume(self.root, save)
            self.dispatch.check()
        if not self.daily or action in ("inspect", "reconcile", "recover"):
            yield
            return
        from verdict import Report
        self.report = Report(self, save)
        self.report.begin()
        try:
            yield
        except BaseException:
            self.summary = self.report.finish(True)
            raise
        else:
            self.summary = self.report.finish(False)

    def observe(self, actual, mode):
        if self.report:
            return self.report.collect(actual, mode)
        if self.dispatch is None:
            return self.require("observe", "complete", actual=actual)
        self.dispatch.check()
        return self.require("observe", "complete", actual=actual, mode=mode,
                            attempt=self.dispatch.attempt)

    def attest(self, old):
        facts = self.require("attest", "approved exclusive knownState imageVerified cleanTarget "
                             "noOutstanding trustedSource noManualStop", actual=old)
        if self.dispatch is None:
            check(facts["noFreeze"] is True, "freeze")
        else:
            self.dispatch.verify_attestation(facts)
            if self.report and re.fullmatch("[a-f0-9]{40}", str(facts.get("currentSha"))):
                self.report.before = facts["currentSha"]
        return facts

    def ci(self, before):
        f = self.fact("ci", requireMain=before, target=self.p["target"])
        if self.report and failed_ci(f, self.p["target"]):
            self.report.failure = True
        check_ci(f, self.p["target"], before)
        scope = {k: f[k] for k in ("scope", "runId", "attempt", "selected")}
        check(not self.j["ci"] or set(self.j["ci"][-1]["selected"]) <= set(scope["selected"]),
              "ci-scope-narrowed")
        self.j["ci"].append(scope)

    def archive_stamp(self, path):
        st = path.lstat()
        check(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and
              st.st_uid == os.geteuid() and not st.st_mode & 0o077, "archive-mode")
        return [st.st_dev, st.st_ino, st.st_size, st.st_ctime_ns, st.st_mtime_ns]

    def verify_archives(self, starting):
        stages = ("prestop", "stopped") if starting else ("prestop",)
        for stage in stages:
            name = "backup-%d-%s" % (self.p["epoch"], stage)
            check(self.archive_stamp(self.root / name) == self.j["archives"][name],
                  "archive-drift")

    def snapshot(self, stage):
        import backup
        key = self.p["challenges"][stage]
        p = self.fact("snapshot", stage=stage, challenge=key, base=self.j.get("prestop"))
        guard.validate_policy(p)
        check(all(p[k] == self.p[k] for k in ("instance", "epoch", "runId", "oldImage",
              "candidateImage", "mounts", "config", "external", "rehearsal", "timing"))
              and p["stage"] == stage and p["lockPath"] == str(self.lock)
              and p["challenge"] == key, "snapshot-binding")
        archive = self.root / ("backup-%d-%s" % (p["epoch"], stage))
        with trusted(CONFIG / "backup.key").open("rb") as f:
            secret = f.read(33)
        check(len(secret) == 32, "key-length")
        extra = {}
        if stage == "stopped":
            extra.update(base_archive=self.base, base_policy=self.pre)
        measured = backup.create(Path(p["source"]), archive, self.root / "scratch", secret, p,
                                 **extra)
        check(measured["scratchClean"] is True and valid_hash(measured["archiveSha256"])
              and measured["policySha256"] == digest(encoded(p))
              and measured["switchAuthorized"] is False and "result" not in measured,
              "restore-failed")
        stamp = self.archive_stamp(archive)
        check(stamp[2] == measured["archiveBytes"], "archive-size")
        self.j.setdefault("archives", {})[archive.name] = stamp
        self.j[stage] = measured["archiveSha256"]
        save(self.root / (archive.name + ".json"), p)
        if stage == "prestop":
            self.base, self.pre = archive, p
        return p, measured

    def barrier(self, policy, measured, observation):
        signed = self.fact("guard", policy=policy, measured=measured, observation=observation)
        guard.check_receipt(policy, measured, signed, self.hooks.key, wall_ms(), self.fd)
        check(all(encoded(signed["body"][k]) == encoded(v) for k, v in observation.items()
                  if k != "coverage") and (
                signed["body"].get("observationSha256") == digest(encoded(observation)) or
                encoded(signed["body"].get("coverage")) == encoded(observation["coverage"])),
              "barrier-mismatch")
        self.receipt_expiry = signed["body"]["expiresAtMs"]
        self.receipt_mono_expiry = signed["body"]["issuedMonoMs"] + 30000
        self.receipt_latest = self.j["anchor"]["affectedMonoMs"] + min(
            180000, 300000 - signed["body"]["rollbackReserveMs"]
        ) - signed["body"]["candidateRemainingMs"]
        self.j["guard-" + policy["stage"]] = digest(encoded(signed))

    def budget(self, rollback=False):
        boot, now = guard.host_clock()
        check(boot == self.j["anchor"]["bootId"], "reboot")
        took = now - self.j["anchor"]["affectedMonoMs"]
        check(took >= 0, "clock-regression")
        if not rollback:
            check(took < abort_ms(self.p["timing"]), "recovery-reserve")
        return took

    def estimate(self, stage):
        if self.dispatch is not None and not self.j.get("rollback"):
            self.dispatch.check()
            self.dispatch.cold.check(stage, self.budget())

    def transition(self, name, old, target=None):
        self.require("effect", "unique locked noOrphans authorized writesClosed noBypass",
                     effect=name, actual=old, image=target)
        check(self.engine.current() == old, "unexpected-instance")
        if target is None:
            check(old["running"], "already-stopped")
        else:
            check(not old["running"], "overlap")
        if not self.j.get("rollback"):
            self.budget()
            # Protect verified restore points from replacement during the
            # maintenance checks. Recovery never restores over live data.
            self.verify_archives(target is not None)
            # A signed prestop/stopped receipt must still be fresh at dispatch.
            now = guard.host_clock()[1]
            check(wall_ms() < self.receipt_expiry and now < self.receipt_mono_expiry
                  and now < self.receipt_latest, "expired-dispatch")
            self.estimate("drain" if target is None else "recreate")
        self.record(name + "-intent", expected=old)
        stop = None
        if target is None:
            begin = guard.host_clock()
            stop = self.engine.stop(old, self.grace)
            end = guard.host_clock()
            check(stop["drainAck"] is True and begin[0] == end[0] == self.j["anchor"]["bootId"]
                  and 0 <= end[1]-begin[1] <= 40000, "stop-ack")
        else:
            self.engine.start(target, self.grace)
        actual = self.engine.current()
        if target is None:
            check(actual == dict(old, running=False), "stop-not-observed")
        else:
            check(actual["running"] is True and actual["image"] == target, "start-not-observed")
        self.record(name + "-done", actual=actual, **(
            {"drain": stop, "stopWindow": [begin[1], end[1]]} if stop else {}))
        return actual

    def open(self, current):
        facts = self.require("minimum", "healthy identity data permissions workbench connections mcp "
                             "reconnect gateway direct noUnexpectedErrors", actual=current)
        allow = guard.read_allowlist(self.p)
        if allow["methodPaths"] or allow["mcpMethods"]:
            guard.check("minimumRead" in facts, "checks-provider-too-old")
        guard.check(guard.minimum_read_valid(self.p, facts), "minimum-read")
        if not self.j.get("rollback") and current["image"] == self.p["candidateImage"]:
            self.ci(False)
            self.budget()
        check(self.engine.current() == current, "open-identity")
        if not self.j.get("rollback") and current["image"] == self.p["candidateImage"]:
            self.estimate("open")
        self.record("open-intent", actual=current)
        self.fence.reopen(self.pre)
        self.record("opened")
        self.require("entry", "allOpen authorized restricted reconnect healthy", actual=current)
        elapsed = self.budget(True)
        check(elapsed <= 300000, "outage-budget")
        check(self.engine.current() == current, "entry-identity")
        self.record("restored", actual=current, entryRecoveryMs=elapsed)

    def rollback(self):
        check(not self.j.get("rollback") and self.j["phase"] in
              ("stop-done", "snapshot-intent", "snapshot-done", "start-done"), "unknown-effect")
        actual = self.engine.current()
        check(actual == self.j["actual"], "rollback-drift")
        self.require("rollback", "writesClosed noBypass noNewWrites compatible recoveryVerified "
                     "noOrphans noUncleanStop approved", actual=actual)
        self.record("rollback", rollback=True)
        if actual["running"]:
            actual = self.transition("rollback-stop", actual)
        actual = self.transition("rollback-start", actual, self.p["oldImage"])
        self.open(actual)
        self.record("RED", recovered=True)

    def maintenance(self, old, measured):
        # Off-host recovery can take longer than a single observer RPC.
        # Wait only before admission is closed. An explicit pending result
        # is never an approval. Every poll is freshly signed and bound.
        window = self.p["timing"].get("restoreWaitMs", 0)
        check(type(window) is int and 0 <= window <= 55 * 60 * 1000, "restore-wait")
        boot, start = guard.host_clock()
        checks = ("notice window capacity timeRemaining backupVerified http mcp "
                  "background gateway bypass observer recovery escrow").split()
        polls = 0
        while True:
            f = self.fact("maintenance", actual=old, measured=measured)
            now_boot, now = guard.host_clock()
            check(boot == now_boot and now >= start, "restore-clock")
            if polls:
                check(now - start < window, "restore-timeout")
            if "pendingRestore" not in f:
                check(all(f.get(k) is True for k in checks), "maintenance")
                if polls:
                    self.ci(True)
                return
            check(set(f) == {"pendingRestore", "archiveSha256", "policySha256"}
                  and f["pendingRestore"] is True and all(
                      valid_hash(f[k]) and f[k] == measured[k]
                      for k in ("archiveSha256", "policySha256")), "restore-binding")
            check(now - start + 5000 < window and polls < window // 5000,
                  "restore-timeout")
            polls += 1
            if polls == 1:
                self.record("preparation", awaitingArchive=f["archiveSha256"])
            time.sleep(5)
            check(self.engine.current() == old, "restore-instance")
            self.verify_archives(False)

    def change(self, old):
        from write_fence import Fence
        self.engine.plan(self.p["oldImage"], self.grace)
        self.engine.plan(self.p["candidateImage"], self.grace)
        if self.dispatch is not None:
            self.dispatch.check()
        self.record("preparation")
        p, measured = self.snapshot("prestop")
        self.ci(True)
        self.maintenance(old, measured)
        check(self.engine.current() == old, "precondition")
        if self.dispatch is not None:
            # Re-attest the actual artifact, cold profile, remediation proof and
            # latest main after preparation, immediately before closing writers.
            facts = self.attest(old)
            check(ColdBudget(self.p, facts).digest == self.dispatch.cold.digest, "cold-drift")
            self.ci(True)
            check(self.engine.current() == old, "precondition")
            self.dispatch.check(impact=True)
        self.fence = Fence(self.root / "fence", p["instance"],
                           probe=lambda route, probe_id: self.fact(
                               "probe", route=route, probeId=probe_id)["result"])
        anchor = guard.create_anchor(p, self.fd)
        self.record("fence-intent", anchor=anchor,
                    deadlines=[anchor["affectedMonoMs"] + ms for ms in (abort_ms(self.p["timing"]), 300000)])
        if self.dispatch is not None:
            try:
                self.estimate("fence")
                self.dispatch.check(impact=True)
            except Exception:
                self.record("BLOCKED")
                raise
        self.fence.fence(p, anchor)
        self.record("fenced")
        prestop = self.fence.observe(p, anchor)
        later = self.fence.observe(dict(p, stage="stopped",
                                       challenge=self.p["challenges"]["stopped"]), anchor)
        self.ci(True)
        self.barrier(p, measured, prestop)
        current = self.transition("stop", old)
        self.estimate("sync")
        self.record("snapshot-intent")
        final, measured = self.snapshot("stopped")
        self.barrier(final, measured, later)
        self.record("snapshot-done")
        current = self.transition("start", current, self.p["candidateImage"])
        self.estimate("startup")
        self.open(current)
        if self.dispatch is not None:
            self.record("observing", actual=current)
            # Open writes are a point of no automatic return. Never replay a
            # switch or overwrite candidate writes due to failed E checks.
            try:
                self.observe(current, "CHANGE")
            except Exception:
                self.record("RED", opened=True)
                raise
        self.record("CHANGE", actual=current)

    def run(self, policy, action="apply"):
        self.p = dict(policy)
        dispatch = self.dispatch
        if dispatch is not None:
            dispatch.prepare(policy, action)
        with self.lease(), self.reporting(action):
            last = guard.load(self.state) if self.state.exists() else None
            old = self.engine.current()
            if action in ("inspect", "reconcile"):
                return {"actual": old, "previous": last and last["phase"],
                        "result": "INSPECT" if action == "inspect" else self.reconcile(last, old)}
            if action == "recover":
                return self.recover(last, old)
            if dispatch and (action == "readonly" or dispatch.frozen and action != "correct"):
                # No mutation journal, fence, recover(), reenabling or promotion.
                check(not last or self.reconcile(last, old) in ("UNCHANGED", "RECOVERED-FROZEN"),
                      "recovery-required")
                check(old["running"] is True and old["image"] == policy["oldImage"] and
                      old["container"] == policy.get("oldContainer", policy["instance"]), "identity")
                self.attest(old)
                mode = "DIAGNOSTIC" if dispatch.frozen else "READONLY"
                self.observe(old, mode)
                return {"result": mode, "actual": old, "promotable": False}
            check(action == "apply" or dispatch and action in ("timer", "correct"), "invalid-action")
            if last:
                settled = last["phase"] in ("CHANGE", "SAME", "REVERIFY", "BLOCKED")
                if dispatch and last["phase"] == "RED" and last["actual"] == old:
                    # Only a demonstrably settled transaction can be superseded.
                    settled = (last.get("recovered") is True or last.get("opened") is True)
                    check(settled and (action == "correct" and
                          (not last.get("incident") or dispatch.frozen == last["incident"])
                          or dispatch.cleared(last)), "frozen")
                check(settled and last["epoch"] < policy["epoch"], "recovery-required")
                prior = self.root / ("transaction-%d.json" % last["epoch"])
                if prior.exists():
                    check(guard.load(prior) == last, "history")
                else:
                    save(prior, last)
            check(type(policy["epoch"]) is int and policy["epoch"] > 0
                  and re.fullmatch("[a-f0-9]{40}", policy["target"])
                  and re.fullmatch("[A-Za-z0-9_-]{1,80}", policy["runId"])
                  and all(valid_hash(policy[k]) for k in
                          ("instance", "oldImage", "candidateImage", "config", "mounts"))
                  and old["running"] is True and old["image"] == policy["oldImage"]
                  and valid_hash(old["container"]) and old["container"] == policy.get("oldContainer", policy["instance"]), "policy")
            self.j = {k: policy[k] for k in ("epoch", "runId", "target", "oldImage",
                                               "candidateImage", "mounts", "config")}
            self.j.update(events=[], ci=[], actual=old, policyId=digest(encoded(policy)))
            if dispatch is not None:
                self.j.update(trigger=action, attempt=dispatch.attempt,
                              grantSha256=dispatch.signature, incident=dispatch.frozen)
            self.record("preflight")
            try:
                self.ci(True)
                facts = self.attest(old)
                if old["image"] == policy["candidateImage"]:
                    check(facts["currentSha"] == policy["target"] and facts["currentClean"] is True,
                          "same-identity")
                    check(type(facts["accepted"]) is bool, "same-acceptance")
                    mode = "SAME" if facts["accepted"] else "REVERIFY"
                    self.observe(old, mode)
                    self.record(mode)
                else:
                    if dispatch is not None:
                        check((facts["currentClean"] is True and
                               re.fullmatch("[a-f0-9]{40}", facts["currentSha"]) and
                               facts["currentSha"] != policy["target"]) or
                              (facts["currentClean"] is False and facts.get("approvedDirty") is True),
                              "same-sha-drift")
                        dispatch.cold = ColdBudget(self.p, facts)
                        self.j.update(coldSha256=dispatch.cold.digest,
                                      abortAfterMs=dispatch.cold.abort)
                        dispatch.check(impact=True)
                    self.grace = policy["timing"]["stopGraceMs"] // 1000
                    self.p["challenges"] = {s: secrets.token_hex(32) for s in ("prestop", "stopped")}
                    self.change(old)
            except Exception:
                phase = self.j["phase"]
                if phase in ("preflight", "preparation"):
                    self.record("BLOCKED")
                elif phase == "fenced":
                    self.record("release-protected-old")
                    self.open(old)
                    self.record("RED", recovered=True)
                elif phase in ("stop-done", "snapshot-intent", "snapshot-done", "start-done"):
                    self.rollback()
                raise
            return {"result": self.j["phase"], "actual": self.j["actual"]}

    def recover(self, last, actual):
        # Only resume a *known* effect boundary. Never guess whether a previous
        # process finished stopping, recreating or admitting new writes.
        from write_fence import Fence
        check(last and last["phase"] in ("fenced", "stop-done", "snapshot-intent",
                                         "snapshot-done", "start-done")
              and last["actual"] == actual and not last.get("rollback")
              and last["policyId"] == digest(encoded(self.p))
              and last["anchor"]["bootId"] == guard.host_clock()[0], "unsafe-resume")
        if self.dispatch is not None:
            check(last.get("attempt") == self.dispatch.attempt and
                  valid_hash(last.get("grantSha256")) and
                  last["grantSha256"] == self.dispatch.grant["originalGrantSha256"],
                  "recovery-intent")
        self.j = last
        self.require("recovery", "approved unique noOrphans writesClosed noManualStop "
                     "knownState", actual=actual, phase=last["phase"])
        self.pre = guard.load(self.root / ("backup-%d-prestop.json" % last["epoch"]))
        check(guard.anchor_identity(self.pre) == last["anchor"]["identity"], "recovery-anchor")
        self.grace = self.p["timing"]["stopGraceMs"] // 1000
        self.fence = Fence(self.root / "fence", self.p["instance"])
        if self.dispatch is not None:
            self.dispatch.check()
        if last["phase"] == "fenced":
            self.record("release-protected-old")
            self.open(actual)
            self.record("RED", recovered=True)
        else:
            self.rollback()
        return {"result": "RECOVERED-FROZEN", "actual": self.j["actual"]}

    def reconcile(self, last, actual):
        if not last:
            return "UNMANAGED"
        if last["phase"] in ("CHANGE", "SAME", "REVERIFY", "BLOCKED") and last["actual"] == actual:
            return "UNCHANGED"
        if (last.get("recovered") or last.get("opened")) and last["actual"] == actual:
            return "RECOVERED-FROZEN"
        # Recovery never guesses whether a timed-out stop/up or reopen executed.
        return "ISOLATE-AND-ALERT"


def main():
    check(sys.platform == "linux" and os.geteuid() == 0 and len(sys.argv) == 2, "host")
    os.umask(0o077)
    guard.private_dir(Path("/opt/lucy-daily"))
    guard.private_dir(CONFIG)
    policy = guard.load(trusted(CONFIG / "policy.json"))
    key = trusted(CONFIG / "observer.pub").read_bytes()
    check(len(key) == 32, "public-key")
    action = sys.argv[1]
    permit = CONFIG / ("recovery-dispatch.json" if action == "recover" else "dispatch.json")
    dispatch = Dispatch(lambda: guard.load(trusted(permit)), wall_ms)
    controller = Controller(STATE, Compose(policy), Observer(policy, key), dispatch)
    try:
        result = controller.run(policy, action)
    except Exception:
        if not controller.summary:
            raise
        print(json.dumps(dict(result=controller.summary["color"], promotion=False,
                              runId=controller.summary["runId"])))
        return 2
    if controller.summary:
        result.update(color=controller.summary["color"], promotion=controller.summary["promotion"])
        print(json.dumps(result))
        return 0 if result["color"] == "GREEN" else 2
    print(json.dumps(result))
    return 2 if result["result"] in ("ISOLATE-AND-ALERT", "UNMANAGED", "RECOVERED-FROZEN") else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Exceptions after a persisted impact intent are incidents, not preflight denials.
        result = "BLOCKED"
        try:
            last = guard.load(STATE / "transaction.json")
            if last["phase"] not in ("BLOCKED", "preflight", "preparation", "CHANGE", "SAME",
                                    "REVERIFY"):
                result = "RED"
        except FileNotFoundError:
            pass
        except Exception:
            result = "UNKNOWN"
        print(json.dumps(dict(result=result, switchAuthorized=False, uat="NOT RUN")))
        sys.exit(2)
