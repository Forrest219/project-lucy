"""REQ-0327 host write admission and independent drain checks.

Run only as the trusted admission service, outside the Lucy filesystem.
Every writer must fail closed on loss of this service. See write_fence.md.
"""
import argparse
import calendar
import contextlib
import datetime
import json
import os
import re
import secrets
import signal
import socket
import socketserver
import sqlite3
import stat
import threading
import time
from pathlib import Path

import restore_guard as g

Blocked = g.Blocked
check = g.check
ROUTES = ("gateway", "direct-http", "direct-mcp", "background")
MAX_AGE_MS = 30_000


def _policy_manifests(policy):
    return g.migration_manifests(policy)


def _policy_read_allowed(policy):
    allow = g.read_allowlist(policy)
    return bool(allow["methodPaths"] or allow["mcpMethods"])


class Fence:
    """One durable gate shared by admitted operations and the controller.

    A rejected operation never gets a ticket. A lost client leaves an unsettled
    row, even across broker restarts. No TTL can mark a write as committed.
    """
    def __init__(self, root, instance, probe=None):
        self.root = Path(root)
        g.private_dir(self.root)
        check(g.valid_hash(instance), "instance")
        self.path = self.root / "admission.sqlite"
        self.instance = instance
        self.probe = probe

    def initialize(self):
        """Once, before attaching writers. A restart must NEVER reinitialize."""
        g.private_dir(self.root)
        fd = os.open(self.path, os.O_EXCL | os.O_CREAT | os.O_WRONLY, 0o600)
        os.close(fd)
        with self._db(initial=True) as db:
            db.execute("""CREATE TABLE gate(
                rowid INTEGER PRIMARY KEY CHECK(rowid=1), instance TEXT,
                epoch INTEGER, owner TEXT, boot TEXT, affected INTEGER,
                closed INTEGER, high INTEGER,
                read_allowed INTEGER NOT NULL DEFAULT 0,
                migration_manifests TEXT NOT NULL DEFAULT '[]')""")
            db.execute("""INSERT INTO gate(rowid,instance,epoch,closed,high)
                VALUES(1,?,0,0,0)""", (self.instance,))
            db.execute("""CREATE TABLE writes(
                seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, route TEXT,
                cut INTEGER, state TEXT, terminal INTEGER)""")
            db.execute("CREATE INDEX active ON writes(state, cut)")
            db.execute("""CREATE TABLE probes(
                id TEXT PRIMARY KEY, epoch INTEGER, route TEXT, result TEXT, at INTEGER)""")
            db.execute("""CREATE TABLE migrations(
                seq INTEGER PRIMARY KEY AUTOINCREMENT, lease TEXT UNIQUE, epoch INTEGER,
                boot TEXT, manifest TEXT, state TEXT, started INTEGER, finished INTEGER,
                result TEXT)""")
            db.execute("CREATE INDEX migrations_epoch ON migrations(epoch, manifest, state)")
        fd = os.open(self.root, g.DIR)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    @contextlib.contextmanager
    def _db(self, initial=False):
        g.private_dir(self.root)
        st = self.path.lstat()
        check(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_uid == os.geteuid()
              and not st.st_mode & 0o077, "unsafe-ledger")
        # mode=rw prevents accidentally creating a fresh, open gate on ENOENT.
        with contextlib.closing(sqlite3.connect(
                self.path.as_uri() + "?mode=rw", uri=True, timeout=1)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA trusted_schema=OFF")
            with db:
                db.execute("BEGIN IMMEDIATE")
                if not initial:
                    row = db.execute("SELECT instance FROM gate WHERE rowid=1").fetchone()
                    check(row and row[0] == self.instance, "wrong-gate")
                    self._ensure_schema(db)
                yield db

    @staticmethod
    def _ensure_schema(db):
        columns = {row[1] for row in db.execute("PRAGMA table_info(gate)")}
        if "read_allowed" not in columns:
            db.execute("ALTER TABLE gate ADD COLUMN read_allowed INTEGER NOT NULL DEFAULT 0")
        if "migration_manifests" not in columns:
            db.execute("ALTER TABLE gate ADD COLUMN migration_manifests TEXT NOT NULL DEFAULT '[]'")
        db.execute("""CREATE TABLE IF NOT EXISTS migrations(
            seq INTEGER PRIMARY KEY AUTOINCREMENT, lease TEXT UNIQUE, epoch INTEGER,
            boot TEXT, manifest TEXT, state TEXT, started INTEGER, finished INTEGER,
            result TEXT)""")
        db.execute("CREATE INDEX IF NOT EXISTS migrations_epoch ON migrations(epoch, manifest, state)")

    def admit(self, route, probe_id=None):
        """Return a one-use ticket, or None if shut. Probes NEVER dispatch."""
        check(route in ROUTES, "route")
        with self._db() as db:
            gate = db.execute("SELECT * FROM gate").fetchone()
            closed = gate["closed"]
            check(closed in (0, 1), "unknown-state")
            if probe_id is not None:
                check(g.valid_hash(probe_id), "probe-id")
                result = "fenced" if closed else "accepted"
                db.execute("INSERT INTO probes VALUES(?,?,?,?,?)",
                           (probe_id, gate["epoch"], route, result, g.host_clock()[1]))
                return result
            if closed:
                return None
            ticket = secrets.token_hex(32)
            db.execute("INSERT INTO writes(id,route) VALUES(?,?)",
                       (g.digest(ticket.encode()), route))
            return ticket

    def is_open(self):
        """A negative pre-dispatch check only. Never grants a write permit."""
        with self._db() as db:
            closed = db.execute("SELECT closed FROM gate WHERE rowid=1").fetchone()[0]
            check(closed in (0, 1), "unknown-state")
            return closed == 0

    def read_allowed(self):
        """Closed-gate read permission from the host policy. Never grants a write."""
        with self._db() as db:
            row = db.execute("SELECT closed, read_allowed FROM gate WHERE rowid=1").fetchone()
            check(row is not None and row["closed"] in (0, 1)
                  and row["read_allowed"] in (0, 1), "unknown-state")
            return row["closed"] == 0 or row["read_allowed"] == 1

    def migrate(self, route, manifest):
        """Issue a one-use startup migration lease while the gate is closed."""
        check(route == "background" and g.valid_hash(manifest), "migration-request")
        with self._db() as db:
            gate = db.execute("SELECT * FROM gate WHERE rowid=1").fetchone()
            check(gate["closed"] in (0, 1), "unknown-state")
            if gate["closed"] == 0:
                return None
            if manifest not in json.loads(gate["migration_manifests"] or "[]"):
                return None
            if db.execute("SELECT 1 FROM migrations WHERE epoch=? AND state='pending' LIMIT 1",
                          (gate["epoch"],)).fetchone() is not None:
                return None
            boot, now = g.host_clock()
            check(boot == gate["boot"], "wrong-boot")
            lease = secrets.token_hex(32)
            db.execute("""INSERT INTO migrations(lease,epoch,boot,manifest,state,started)
                VALUES(?,?,?,?,?,?)""",
                (g.digest(lease.encode()), gate["epoch"], boot, manifest, "pending", now))
            return lease

    def migrate_finish(self, route, lease, state, digest):
        """Record the observed migration terminal. Never auto-settled."""
        check(route == "background" and g.valid_hash(lease)
              and state in ("completed", "failed") and g.valid_hash(digest),
              "migration-outcome")
        with self._db() as db:
            gate = db.execute("SELECT * FROM gate WHERE rowid=1").fetchone()
            check(gate["closed"] == 1, "gate-not-closed")
            boot, now = g.host_clock()
            check(boot == gate["boot"], "wrong-boot")
            changed = db.execute("""UPDATE migrations SET state=?, finished=?, result=?
                WHERE lease=? AND epoch=? AND state='pending'""",
                (state, now, digest, g.digest(lease.encode()), gate["epoch"]))
            check(changed.rowcount == 1, "unknown-or-settled-migration")

    def settle(self, route, ticket, state):
        # Only the trusted writer which observed durable COMMIT / ROLLBACK
        # calls this. HTTP return, a disconnect or process death is insufficient.
        check(route in ROUTES and g.valid_hash(ticket) and state in ("committed", "aborted"),
              "invalid-outcome")
        with self._db() as db:
            result = db.execute("""UPDATE writes SET state=?,terminal=?
                WHERE id=? AND route=? AND state IS NULL""",
                (state, g.host_clock()[1], g.digest(ticket.encode()), route))
            check(result.rowcount == 1, "unknown-or-settled")

    def _test(self, route, key, expected):
        check(callable(self.probe), "missing-ingress")
        check(self.probe(route, key) == expected, "ingress-response")

    def preflight(self):
        # A trusted operator sends each challenge through the real entry and
        # separately confirms zero downstream effects. No internal loopback.
        ids = {r: secrets.token_hex(32) for r in ROUTES}
        for route, key in ids.items():
            self._test(route, key, "accepted")
        with self._db() as db:
            gate = db.execute("SELECT * FROM gate").fetchone()
            check(gate["closed"] == 0, "already-closed")
            for route, key in ids.items():
                check(db.execute("""SELECT 1 FROM probes WHERE id=? AND epoch=?
                        AND route=? AND result='accepted'""",
                        (key, gate["epoch"], route)).fetchone(), "missing-participant")

    def _context(self, policy, anchor):
        identity = g.anchor_identity(policy)
        boot, now = g.host_clock()
        check(policy["instance"] == self.instance and type(policy["epoch"]) is int
              and policy["epoch"] > 0 and g.valid_hash(policy["challenge"])
              and policy["stage"] in ("prestop", "stopped") and anchor["identity"] == identity
              and anchor["bootId"] == boot and type(anchor["affectedMonoMs"]) is int
              and 0 <= anchor["affectedMonoMs"] <= now < anchor["affectedMonoMs"] + 180_000,
              "wrong-anchor")
        return identity

    def fence(self, policy, anchor):
        check(policy["stage"] == "prestop", "wrong-phase")
        self._context(policy, anchor)
        self.preflight()
        read_allowed = 1 if _policy_read_allowed(policy) else 0
        manifests = g.encoded(_policy_manifests(policy)).decode()
        with self._db() as db:
            identity = self._context(policy, anchor)
            high = db.execute("SELECT COALESCE(MAX(seq),0) FROM writes").fetchone()[0]
            closed = db.execute("""UPDATE gate SET closed=1, epoch=?, owner=?, boot=?,
                affected=?,high=?,read_allowed=?,migration_manifests=?
                WHERE closed=0 AND epoch<?""",
                (policy["epoch"], identity, anchor["bootId"], anchor["affectedMonoMs"],
                 high, read_allowed, manifests, policy["epoch"]))
            check(closed.rowcount == 1, "held-or-stale")
            db.execute("UPDATE writes SET cut=? WHERE state IS NULL", (policy["epoch"],))

    def _settled(self, db, policy):
        gate = db.execute("SELECT * FROM gate").fetchone()
        check(gate["closed"] == 1 and gate["owner"] == g.anchor_identity(policy)
              and gate["epoch"] == policy["epoch"] and gate["boot"] == g.host_clock()[0],
              "not-owner")
        high = db.execute("SELECT COALESCE(MAX(seq),0) FROM writes").fetchone()[0]
        check(gate["high"] == high, "write-after-close")
        check(not db.execute("SELECT 1 FROM writes WHERE state IS NULL LIMIT 1").fetchone(),
              "unresolved-write")
        return gate

    @staticmethod
    def _challenge(policy, route):
        return g.digest(g.encoded([policy["challenge"], policy["epoch"], route]))

    def _snapshot(self, db, policy, anchor, *, term_mono_ms=None):
        self._context(policy, anchor)
        gate = self._settled(db, policy)
        start = anchor["affectedMonoMs"]
        check(gate["affected"] == start, "anchor-changed")
        pending, finals = [], []
        for row in db.execute("SELECT * FROM writes WHERE cut=? ORDER BY seq", (gate["epoch"],)):
            check(row["state"] in ("committed", "aborted") and row["terminal"] >= start,
                  "unresolved-write")
            pending.append(row["id"])
            finals.append(dict(id=row["id"], state=row["state"], atMonoMs=row["terminal"]))
        settled = max([start] + [item["atMonoMs"] for item in finals])
        coverage = {}
        now = g.host_clock()[1]
        # No post-stop request can reach the old process. Its coverage probes
        # must have been fresh at independently observed TERM, not fabricated
        # after restart. Re-read the still-closed ledger under the same epoch.
        at = now
        if term_mono_ms is not None:
            check(policy["stage"] == "stopped" and type(term_mono_ms) is int
                  and settled <= term_mono_ms <= now, "wrong-term")
            at = term_mono_ms
        for route in ROUTES:
            key = self._challenge(policy, route)
            row = db.execute("""SELECT at FROM probes WHERE id=? AND epoch=?
                AND route=? AND result='fenced'""", (key, gate["epoch"], route)).fetchone()
            check(row and settled <= row[0] <= at < row[0] + MAX_AGE_MS, "stale-or-missing-probe")
            coverage[route] = dict(id=key, atMonoMs=row[0])
        # restore_guard v1 has one 'direct' entry. Require BOTH transports
        # above, retain individual IDs/times, then project their latest time.
        probes = []
        for route in g.ROUTES:
            parts = ("direct-http", "direct-mcp") if route == "direct" else (route,)
            probes.append(dict(route=route, id=self._challenge(policy, route),
                               atMonoMs=max(coverage[r]["atMonoMs"] for r in parts),
                               result="fenced", dispatches=0))
        return dict(admission="closed", settledWatermark=gate["high"],
                    lastWatermark=gate["high"], writesAfterFence=[], openTransactions=[],
                    inflightAtFence=pending, terminals=finals, probes=probes, coverage=coverage)

    def observe(self, policy, anchor, *, wait_ms=5000):
        check(type(wait_ms) is int and 0 <= wait_ms <= 5000, "settlement-budget")
        deadline = time.monotonic() + wait_ms / 1000
        while True:
            try:
                with self._db() as db:
                    self._context(policy, anchor)
                    self._settled(db, policy)
                break
            except Blocked as exc:
                if str(exc) != "unresolved-write" or time.monotonic() >= deadline:
                    raise
                time.sleep(0.025)
        # Do not hold the SQLite transaction while making external probes.
        for route in ROUTES:
            self._test(route, self._challenge(policy, route), "fenced")
        with self._db() as db:
            return self._snapshot(db, policy, anchor)

    def verify_observation(self, policy, anchor, observation, *, term_mono_ms=None):
        """Independent observer re-reads all claims before issuing a receipt."""
        with self._db() as db:
            actual = self._snapshot(db, policy, anchor, term_mono_ms=term_mono_ms)
            check(g.encoded(actual) == g.encoded(observation), "changed-observation")

    def reopen(self, policy):
        # Only the owner invokes this after choosing the correct recovery path.
        # No automatic reopen on deadline, disconnection, or broker restart.
        with self._db() as db:
            self._settled(db, policy)
            self._settled_migrations(db, policy)
            db.execute("UPDATE gate SET closed=0")

    def _settled_migrations(self, db, policy):
        gate = db.execute("SELECT * FROM gate WHERE rowid=1").fetchone()
        required = _policy_manifests(policy)
        check(json.loads(gate["migration_manifests"] or "[]") == required,
              "migration-policy-drift")
        check(db.execute("SELECT 1 FROM migrations WHERE epoch=? AND state='pending' LIMIT 1",
                         (gate["epoch"],)).fetchone() is None, "unresolved-migration")
        for manifest in required:
            row = db.execute("""SELECT finished FROM migrations
                WHERE epoch=? AND manifest=? AND state='completed'
                ORDER BY seq DESC LIMIT 1""", (gate["epoch"], manifest)).fetchone()
            check(row is not None and type(row["finished"]) is int
                  and row["finished"] >= gate["affected"], "missing-migration")


class _Request(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(2)
        try:
            line = self.rfile.readline(1025)
            check(len(line) <= 1024 and line.endswith(b"\n"), "invalid-frame")
            msg = json.loads(line, object_pairs_hook=g.unique)
            server = self.server
            if "instance" in msg:
                check(msg.pop("instance") == server.fence.instance, "wrong-gate")
            if msg == {"op": "check"}:
                result = {"open": server.fence.is_open()}
            elif msg == {"op": "read"}:
                result = {"read": server.fence.read_allowed()}
            elif msg["op"] == "begin" and set(msg) == {"op"}:
                result = {"ticket": server.fence.admit(server.route)}
            elif msg["op"] == "migrate" and set(msg) == {"op", "manifest"}:
                result = {"lease": server.fence.migrate(server.route, msg["manifest"])}
            elif msg["op"] == "migrate-finish" and set(msg) == {"op", "lease", "state", "digest"}:
                server.fence.migrate_finish(server.route, msg["lease"], msg["state"], msg["digest"])
                result = {"settled": True}
            elif msg["op"] == "probe" and set(msg) == {"op", "id"}:
                check(g.valid_hash(msg["id"]), "probe-id")
                result = {"result": server.fence.admit(server.route, msg["id"])}
            elif msg["op"] == "finish" and set(msg) == {"op", "ticket", "state"}:
                server.fence.settle(server.route, msg["ticket"], msg["state"])
                result = {"settled": True}
            else:
                raise Blocked("invalid-request")
        except Exception:
            result = {"blocked": True}
        self.wfile.write(g.encoded(result) + b"\n")


class Broker(socketserver.UnixStreamServer):
    """Private, route-specific transport for trusted host adapters only."""
    def __init__(self, fence, route):
        check(route in ROUTES, "route")
        self.fence, self.route = fence, route
        self.path = fence.root / (route + ".sock")
        self.bound = None
        super().__init__(str(self.path), _Request)
        self.bound = self.path.lstat()
        os.chmod(self.path, 0o600)

    def server_close(self):
        super().server_close()
        if self.bound and self.path.exists() and os.path.samestat(self.bound, self.path.lstat()):
            self.path.unlink()


def request(root, route, msg):
    """Trusted participant client. Unknown outcomes propagate without retry."""
    check(route in ROUTES, "route")
    g.private_dir(Path(root))
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.settimeout(2)
        sock.connect(str(Path(root) / (route + ".sock")))
        sock.sendall(g.encoded(msg) + b"\n")
        with sock.makefile("rb") as stream:
            data = stream.readline(1025)
    check(len(data) <= 1024 and data.endswith(b"\n"), "bad-response")
    reply = json.loads(data, object_pairs_hook=g.unique)
    check(isinstance(reply, dict) and not reply.get("blocked"), "broker-refused")
    if msg["op"] == "check":
        check(set(reply) == {"open"} and type(reply["open"]) is bool, "bad-status")
    elif msg["op"] == "read":
        check(set(reply) == {"read"} and type(reply["read"]) is bool, "bad-read")
    elif msg["op"] == "begin":
        check(set(reply) == {"ticket"} and
              (reply["ticket"] is None or g.valid_hash(reply["ticket"])), "bad-ticket")
    elif msg["op"] == "migrate":
        check(set(reply) == {"lease"} and
              (reply["lease"] is None or g.valid_hash(reply["lease"])), "bad-lease")
    elif msg["op"] == "probe":
        check(reply.get("result") in ("accepted", "fenced"), "bad-probe")
    else:
        check(reply.get("settled") is True, "missing-terminal")
    return reply


def _ns(timestamp):
    m = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z", timestamp)
    check(m, "timestamp")
    utc = datetime.datetime.strptime(m[1], "%Y-%m-%dT%H:%M:%S")
    return calendar.timegm(utc.timetuple()) * 10**9 + int((m[2] or "0").ljust(9, "0"))


def verify_stop(container_id, events, logs, inspect, running_ids, begin_ns, end_ns):
    """Check a bounded stop attempt, never issue stop. Input stays in memory.

    Wall times correlate Docker daemon evidence. The controller independently
    enforces its CLOCK_BOOTTIME budget, exact container identity and stop argv.
    """
    check(g.valid_hash(container_id) and inspect["Id"] == container_id
          and type(begin_ns) is int and type(end_ns) is int
          and 0 < begin_ns < end_ns and end_ns - begin_ns <= 40_000_000_000, "stop-bound")
    state = inspect["State"]
    code = state["ExitCode"]
    check(state["Status"] == "exited" and state["Running"] is False
          and state["OOMKilled"] is False and not state["Error"]
          and type(code) is int and code in (0, 143)
          and running_ids == [], "unclean-exit")
    check(inspect["Config"]["Labels"]["com.docker.compose.service"] == "lucy",
          "wrong-service")
    triggers = []
    for event in events:
        check(event["Type"] == "container" and event["Actor"]["ID"] == container_id
              and type(event["timeNano"]) is int
              and begin_ns <= event["timeNano"] <= end_ns, "wrong-event")
        action = event["Action"]
        if action == "kill":
            check(event["Actor"]["Attributes"]["signal"] in ("15", "SIGTERM"), "forced")
        elif action == "die":
            check(event["Actor"]["Attributes"]["exitCode"] == str(code), "die-code")
        elif action == "stop" or action.startswith("health_status:"):
            continue
        else:
            raise Blocked("unexpected-event")
        triggers.append((action, event["timeNano"]))
    check([name for name, _ in triggers] == ["kill", "die"], "term-die")
    term, die = triggers[0][1], triggers[1][1]
    check(term <= _ns(state["FinishedAt"]) <= die, "wrong-exit-time")

    marks = {}
    for line in (logs.splitlines() if isinstance(logs, str) else logs):
        stamp, _, message = line.rstrip().partition(" ")
        if not message.startswith(("[lucy]", "[process-drain]")):
            continue
        at = _ns(stamp)
        check(begin_ns <= at <= end_ns, "log-window")
        check(not re.search(r"deadline|forcing|before ack|webui-replace:|evidence_unavailable"
                            r"|stop/drain budget conflict|SIGKILL|OOMKilled", message), "forced")
        for name, pattern in (
            ("start", r"\[lucy\] drain: begin pid=(\d+) budget=20s"),
            ("ack", r"\[lucy\] drain: ack received"),
            ("settle", r"\[process-drain\] settled pid=(\d+) inFlight=0"),
            ("exit", r"\[lucy\] webui-exit: pid=(\d+) generation=\d+ status=0 "
                     r"action=instance_stop parentSignal=TERM"),
            ("reap", r"\[lucy\] drain: lucy settled exit"),
        ):
            match = re.fullmatch(pattern, message)
            if match:
                check(name not in marks, "duplicate-drain")
                marks[name] = (at, match.groups())
                break
        else:
            check(not message.startswith(("[lucy] webui-exit:", "[process-drain] settled",
                                          "[lucy] drain: begin")), "bad-drain")
    check(len(marks) == 5 and marks["start"][1] == marks["settle"][1] == marks["exit"][1],
          "missing-or-mismatched-drain")
    start, ack, settled, exited, reaped = (marks[name][0] for name in
                                          ("start", "ack", "settle", "exit", "reap"))
    # Child can settle before parent observes its ACK. Both must precede reap.
    check(term <= start <= ack <= exited <= reaped <= die and term <= settled <= exited
          and reaped - term <= 20_000_000_000, "drain-order")
    return dict(drainAck=True, exitCode=code, termNs=term, ackNs=ack, settledNs=reaped,
                dieNs=die, zeroNs=end_ns, pid=int(marks["start"][1][0]))


def serve(fence):
    """No remote administrative methods. Controller and observer use local API."""
    with fence._db():
        pass
    with contextlib.ExitStack() as stack:
        servers = [stack.enter_context(Broker(fence, route)) for route in ROUTES]
        stopping = threading.Event()
        prior = signal.signal(signal.SIGTERM, lambda *_: stopping.set())
        stack.callback(signal.signal, signal.SIGTERM, prior)
        threads = []
        for server in servers:
            thread = threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True)
            thread.start()
            threads.append(thread)
            stack.callback(thread.join)
            stack.callback(server.shutdown)
        while not stopping.wait(1):
            check(all(t.is_alive() for t in threads), "lost-route")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["init", "serve"])
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--instance", required=True)
    args = parser.parse_args()
    try:
        gate = Fence(args.root, args.instance)
        if args.action == "init":
            gate.initialize()
        else:
            serve(gate)
    except (OSError, sqlite3.Error, Blocked):
        print(json.dumps({"action": args.action, "result": "BLOCKED", "switchAuthorized": False}))
        raise SystemExit(2)
