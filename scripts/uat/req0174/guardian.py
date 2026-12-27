"""Exercise the packaged Linux guardian with disposable process groups only."""
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time

HELPER = "/app/webui/server/recovery/ktx-group.py"


def wait_for(condition, limit=5):
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        if condition():
            return
        time.sleep(0.02)
    raise RuntimeError("condition not met")


def listener():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    return sock


# The controlled launcher exits on a test signal. Its child keeps listening
# and ignores SIGTERM, so cleanup must reach the original group after exit.
LAUNCHER = """#!/usr/bin/env python3
import os, socket, signal, time
from pathlib import Path
root=Path(os.environ['KTX_PROJECT_ROOT'])
if os.fork():
    while not (root/'exit').exists():
        time.sleep(.02)
    os._exit(0)
signal.signal(signal.SIGTERM, signal.SIG_IGN)
sock=socket.socket()
sock.bind(('127.0.0.1', int(os.environ['TEST_CHILD_PORT'])))
sock.listen()
(root/'port').write_text(str(sock.getsockname()[1]))
while True:
    (root/'heartbeat').touch()
    time.sleep(.02)
"""


def exercise(foreign):
    with tempfile.TemporaryDirectory() as folder, listener() as other:
        root = Path(folder)
        launcher = root / "ktx"
        launcher.write_text(LAUNCHER)
        launcher.chmod(0o700)
        with listener() as reserved:
            port = reserved.getsockname()[1]
        env = dict(PATH=folder + ":" + os.environ["PATH"], KTX_PROJECT_ROOT=folder,
                   KTX_MCP_HOST="127.0.0.1", KTX_INTERNAL_TOKEN=os.urandom(24).hex(),
                   TEST_CHILD_PORT=str(port),
                   KTX_MCP_PORT=str(other.getsockname()[1] if foreign else port))
        # The helper writes acknowledgements to fd 3. No secrets or service
        # settings are inherited from the developer machine.
        with subprocess.Popen(["sh", "-c", 'exec 3>&1; exec "$@"', "probe",
                               sys.executable, "-I", HELPER],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              bufsize=0, env=env) as helper:
            def receive(seconds):
                if select.select([helper.stdout], [], [], seconds)[0]:
                    return helper.stdout.readline().split()
                return None

            def send(owner, ms):
                helper.stdin.write(f"{owner} {int(time.time()*1000)+ms}\n".encode())

            beat = root / "heartbeat"
            wait_for(beat.exists)
            assert (root / "port").read_text() == str(port)
            if foreign:
                assert receive(.65) is None and helper.poll() is None
            else:
                assert receive(3)[0] == b"ready"
                send("expired", -1000)
                assert receive(.45) is None
                send("current", 900)
                wait_for(lambda: (receive(.2) or [None])[0] == b"current")
                mark = beat.stat().st_mtime_ns
                time.sleep(.15)
                assert beat.stat().st_mtime_ns == mark
                wait_for(lambda: beat.stat().st_mtime_ns > mark, 2)
                while receive(.05):
                    pass
                send("current", 2000)
                assert receive(.45) is None
                before = beat.stat().st_mtime_ns
                wait_for(lambda: beat.stat().st_mtime_ns > before)
            (root / "exit").touch()
            assert helper.wait(6) == 1
            # Neither a reused PID nor a stale health check is success.
            def released():
                with socket.socket() as check:
                    try:
                        check.bind(("127.0.0.1", port))
                        return True
                    except OSError:
                        return False
            wait_for(released, 1)
            end = beat.stat().st_mtime_ns
            time.sleep(.15)
            assert beat.stat().st_mtime_ns == end
            assert other.getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN)
        print("PASS", "foreign listener rejected" if foreign else "expired request, timed release and late duplicate",
              "leader exit, descendant socket released, independent listener preserved", flush=True)


exercise(True)
exercise(False)
