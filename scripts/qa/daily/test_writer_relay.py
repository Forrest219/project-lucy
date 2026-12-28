"""Exercise restricted host relay against real broker sockets and a private database."""
import json
import os
from pathlib import Path
import socket
import tempfile
import threading
import unittest
from unittest.mock import patch

import restore_guard as g
import write_fence as f
import writer_relay as relay


class RelayTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.private = self.base / "private"
        self.public = self.base / "mount"
        self.private.mkdir(mode=0o700)
        self.public.mkdir(mode=0o700)
        self.instance = "1" * 64
        self.gate = f.Fence(self.private, self.instance,
                            lambda route, nonce: f.request(self.private, route,
                                                            dict(op="probe", id=nonce))["result"])
        self.gate.initialize()
        self.relays = {}
        for route in f.ROUTES:
            self.launch(f.Broker(self.gate, route))
            self.relays[route] = relay.Relay(self.public, self.private, self.instance,
                                              route, os.geteuid())
            self.launch(self.relays[route])

    def launch(self, server):
        self.addCleanup(server.server_close)
        t = threading.Thread(target=server.serve_forever, args=(0.005,))
        t.start()
        self.addCleanup(t.join)
        self.addCleanup(server.shutdown)

    def send(self, route, message):
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(2)
            client.connect(str(self.public / (route + ".sock")))
            client.sendall(message if isinstance(message, bytes) else g.encoded(message)+b"\n")
            with client.makefile("rb") as response:
                return json.loads(response.readline(1025))

    @patch.object(g, "host_clock", return_value=("boot", 500))
    def test_check_does_not_admit_close_drain_and_reopen(self, _clock):
        policy = dict(instance=self.instance, epoch=1, runId="test", oldImage="2"*64,
                      candidateImage="3"*64, mounts="4"*64, config="5"*64,
                      rehearsal="6"*64, timing={}, stage="prestop",
                      lockPath="unit-test", challenge="7"*64)
        anchor = dict(bootId="boot", affectedMonoMs=500, identity=g.anchor_identity(policy))
        tickets = {}
        for route in f.ROUTES:
            self.assertEqual(self.send(route, dict(op="check")), {"open": True})
            tickets[route] = self.send(route, dict(op="begin"))["ticket"]
        self.gate.fence(policy, anchor)
        with self.assertRaisesRegex(g.Blocked, "unresolved-write"):
            self.gate.observe(policy, anchor, wait_ms=0)
        for route in f.ROUTES:
            self.assertEqual(self.send(route, dict(op="check")), {"open": False})
            self.assertEqual(self.send(route, dict(op="begin")), {"ticket": None})
            end = dict(op="finish", ticket=tickets[route], state="committed")
            self.assertEqual(self.send(route, end), {"settled": True})
            self.assertEqual(self.send(route, end), {"blocked": True})
        result = self.gate.observe(policy, anchor, wait_ms=0)
        self.assertEqual(result["lastWatermark"], 4)
        self.assertEqual(len(result["terminals"]), 4)
        self.gate.reopen(policy)
        for route in f.ROUTES:
            self.assertEqual(self.send(route, dict(op="check")), {"open": True})

    def test_no_admin_probe_or_overrides(self):
        for msg in [dict(op="probe", id="2"*64), dict(op="begin", route="background"),
                    dict(op="begin", instance=self.instance), dict(op="reopen"),
                    b'{"op":"check","op":"begin"}\n', b"X"*1024, b"[]\n"]:
            self.assertEqual(self.send("gateway", msg), {"blocked": True})
        with self.gate._db() as db:
            self.assertEqual(db.execute("select count(*) from writes").fetchone()[0], 0)
            self.assertEqual(db.execute("select count(*) from probes").fetchone()[0], 0)

    @patch.object(g, "host_clock", return_value=("boot", 500))
    def test_disconnect_keeps_pending_and_other_route_cannot_finish(self, _clock):
        ticket = self.send("direct-http", dict(op="begin"))["ticket"]
        msg = dict(op="finish", ticket=ticket, state="aborted")
        self.assertEqual(self.send("gateway", msg), {"blocked": True})
        with self.gate._db() as db:
            self.assertEqual(db.execute("select count(*) from writes where state is null").fetchone()[0], 1)
        self.assertEqual(self.send("direct-http", msg), {"settled": True})

    def test_wrong_peer_wrong_instance_and_missing_broker(self):
        with patch.object(relay, "peer_uid", return_value=os.geteuid()+1):
            try:
                self.assertEqual(self.send("gateway", dict(op="begin")), {"blocked": True})
            except (BrokenPipeError, ConnectionResetError):
                pass  # peer check can close before reading
        self.relays["direct-mcp"].instance = "9"*64
        self.assertEqual(self.send("direct-mcp", dict(op="begin")), {"blocked": True})
        (self.private / "background.sock").unlink()
        self.assertEqual(self.send("background", dict(op="check")), {"blocked": True})
        with self.gate._db() as db:
            self.assertEqual(db.execute("select count(*) from writes").fetchone()[0], 0)

    def test_mount_not_private_gate_or_mutable_alias(self):
        link = self.base / "link"
        link.symlink_to(self.public)
        for directory in [self.private, link, self.base]:
            with self.assertRaises(g.Blocked):
                relay.Relay(directory, self.private, self.instance, "gateway", os.geteuid())
        with self.assertRaisesRegex(g.Blocked, "no-directory-search"):
            relay.Relay(self.public, self.private, self.instance, "gateway", os.geteuid()+1)
        with self.assertRaises(OSError):
            relay.Relay(self.public, self.private, self.instance, "gateway", os.geteuid())
        self.assertEqual(self.send("gateway", dict(op="check")), {"open": True})

    @patch.object(g, "host_clock", return_value=("boot", 500))
    def test_read_and_migration_ops_over_relay(self, _clock):
        manifest = "b" * 64
        policy = dict(instance=self.instance, epoch=1, runId="test", oldImage="2"*64,
                      candidateImage="3"*64, mounts="4"*64, config="5"*64,
                      rehearsal="6"*64, timing={}, stage="prestop",
                      lockPath="unit-test", challenge="7"*64,
                      minimumReadAllowlist={
                          "methodPaths": [{"method": "GET", "path": "/api/connections"}],
                          "mcpMethods": ["tools/list"],
                      },
                      requiredMigrationManifests=[manifest])
        anchor = dict(bootId="boot", affectedMonoMs=500, identity=g.anchor_identity(policy))
        self.assertEqual(self.send("gateway", dict(op="read")), {"read": True})
        self.gate.fence(policy, anchor)
        self.assertEqual(self.send("gateway", dict(op="read")), {"read": True})
        for msg in [dict(op="read", extra=True), dict(op="migrate", manifest=manifest, x=1),
                    dict(op="migrate-finish", lease=manifest, state="committed", digest=manifest),
                    dict(op="migrate-finish", lease=manifest, state="completed", digest="bad")]:
            self.assertEqual(self.send("background", msg), {"blocked": True})
        self.assertEqual(self.send("gateway", dict(op="migrate", manifest=manifest)),
                         {"blocked": True})
        lease = self.send("background", dict(op="migrate", manifest=manifest))["lease"]
        self.assertTrue(g.valid_hash(lease))
        self.assertEqual(self.send("background", dict(op="migrate", manifest=manifest)),
                         {"lease": None})
        self.assertEqual(self.send("background", dict(
            op="migrate-finish", lease=lease, state="completed", digest=manifest)),
            {"settled": True})
        self.gate.reopen(policy)
        with self.gate._db() as db:
            self.assertEqual(db.execute("select count(*) from writes").fetchone()[0], 0)
            self.assertEqual(db.execute("select state from migrations").fetchone()[0],
                             "completed")
