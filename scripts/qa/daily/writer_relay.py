"""Host adapter for a single trusted Lucy service UID. No administrative API."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import signal
import socket
import socketserver
import stat
import struct
import sys
import threading
import time

import restore_guard as g
import write_fence as gate


def peer_uid(sock):
    if sys.platform == "linux":
        cred = struct.Struct("iII")
        return cred.unpack(sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, cred.size))[1]
    if sys.platform == "darwin":  # local isolated tests only
        import ctypes
        uid, gid = ctypes.c_uint(), ctypes.c_uint()
        g.check(ctypes.CDLL(None).getpeereid(sock.fileno(), ctypes.byref(uid),
                                             ctypes.byref(gid)) == 0, "peer")
        return uid.value
    raise g.Blocked("unsupported-host")


def frame(sock):
    deadline = time.monotonic() + 2
    raw = b""
    while b"\n" not in raw:
        left = deadline - time.monotonic()
        g.check(left > 0 and len(raw) < 1024, "frame")
        sock.settimeout(left)
        chunk = sock.recv(1024 - len(raw))
        g.check(chunk, "eof")
        raw += chunk
    g.check(raw.endswith(b"\n") and raw.count(b"\n") == 1, "frame")
    msg = json.loads(raw.decode("utf-8"), object_pairs_hook=g.unique)
    g.check(msg in ({"op": "begin"}, {"op": "check"}, {"op": "read"}) or
            (isinstance(msg, dict) and set(msg) == {"op", "ticket", "state"} and
             msg["op"] == "finish" and g.valid_hash(msg["ticket"]) and
             msg["state"] in ("committed", "aborted")) or
            (isinstance(msg, dict) and set(msg) == {"op", "manifest"} and
             msg["op"] == "migrate" and g.valid_hash(msg["manifest"])) or
            (isinstance(msg, dict) and set(msg) == {"op", "lease", "state", "digest"} and
             msg["op"] == "migrate-finish" and g.valid_hash(msg["lease"]) and
             g.valid_hash(msg["digest"]) and msg["state"] in ("completed", "failed")),
            "forbidden")
    return msg


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            srv = self.server
            g.check(peer_uid(self.request) == srv.uid, "peer")
            msg = frame(self.request)
            # Never forward route, instance, probe, or controller inputs from clients.
            reply = gate.request(srv.root, srv.route, dict(msg, instance=srv.instance))
        except Exception:
            reply = {"blocked": True}
        try:
            self.request.settimeout(1)
            self.request.sendall(g.encoded(reply) + b"\n")
        except OSError:
            pass  # admission can be durable; never auto-settle on disconnect


class Relay(socketserver.UnixStreamServer):
    """One bounded serial queue per route. No unbounded thread creation."""
    request_queue_size = 32

    def __init__(self, directory, root, instance, route, uid):
        g.private_dir(root)
        st = directory.lstat()
        g.check(directory.resolve(strict=True) == directory and stat.S_ISDIR(st.st_mode)
                and st.st_uid == os.geteuid() and stat.S_IMODE(st.st_mode) in (0o700, 0o711)
                and not (directory == root or root in directory.parents or directory in root.parents),
                "unsafe-directory")
        g.check(type(uid) is int and 0 <= uid < 2**32-1 and g.valid_hash(instance)
                and route in gate.ROUTES, "configuration")
        g.check(uid == os.geteuid() or stat.S_IMODE(st.st_mode) == 0o711, "no-directory-search")
        self.root, self.instance, self.route, self.uid = root, instance, route, uid
        self.path = directory / (route + ".sock")
        self.bound = None
        super().__init__(str(self.path), Handler, bind_and_activate=False)
        try:
            self.server_bind()
            self.bound = self.path.lstat()
            os.chmod(self.path, 0o600)
            if uid != os.geteuid():
                os.chown(self.path, uid, -1)
            self.server_activate()
        except BaseException:
            self.server_close()
            raise

    def server_close(self):
        super().server_close()
        with contextlib.suppress(FileNotFoundError):
            if self.bound and os.path.samestat(self.bound, self.path.lstat()):
                self.path.unlink()


def serve(directory, root, instance, uid):
    # The CLI only exposes a dedicated, initially empty directory.
    g.check(not any(directory.iterdir()), "nonempty")
    for route in gate.ROUTES:
        gate.request(root, route, dict(op="check", instance=instance))
    with contextlib.ExitStack() as stack:
        servers = [stack.enter_context(Relay(directory, root, instance, r, uid))
                   for r in gate.ROUTES]
        stopping = threading.Event()
        previous = signal.signal(signal.SIGTERM, lambda *_: stopping.set())
        stack.callback(signal.signal, signal.SIGTERM, previous)
        threads = []
        for server in servers:
            t = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
            t.start()
            threads.append(t)
            stack.callback(t.join)
            stack.callback(server.shutdown)
        while not stopping.wait(1):
            g.check(all(t.is_alive() for t in threads), "lost-route")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--instance", required=True)
    parser.add_argument("--uid", type=int, required=True)
    parser.add_argument("--directory", type=Path, default=Path("/run/lucy-daily-writer"))
    parser.add_argument("--root", type=Path, default=Path("/var/lib/lucy-daily/fence"))
    args = parser.parse_args()
    os.umask(0o077)
    try:
        serve(args.directory, args.root, args.instance, args.uid)
    except (OSError, ValueError, g.Blocked):
        print('{"result":"BLOCKED","switchAuthorized":false}')
        raise SystemExit(2)
