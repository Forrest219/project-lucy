"""Own one KTX session. Never accept a PID, path or command from the capture client."""
import ctypes
import os
from pathlib import Path
import selectors
import signal
import subprocess
import sys
import time


def die_with_guardian():
    # Linux PR_SET_PDEATHSIG. A killed guardian must not strand a stopped leader.
    if ctypes.CDLL(None).prctl(1, signal.SIGKILL, 0, 0, 0) or os.getppid() != guardian:
        os._exit(1)


def stopped(pid):
    # Check every thread and follow actual descendants, including worker processes.
    # Refuse to acknowledge a child outside our own private session/process group.
    pending = [pid]
    visited = set()
    while pending:
        member = pending.pop()
        if member in visited:
            continue
        visited.add(member)
        if os.getpgid(member) != pid or os.getsid(member) != pid:
            return False
        tasks = list(Path(f"/proc/{member}/task").iterdir())
        if not tasks:
            return False
        for task in tasks:
            if (task / "stat").read_bytes().rsplit(b") ", 1)[1][:1] != b"T":
                return False
            pending.extend(map(int, (task / "children").read_bytes().split()))
    return True


def supervise(child):
    os.set_blocking(3, False)
    poll = selectors.DefaultSelector()
    poll.register(sys.stdin, selectors.EVENT_READ)
    os.write(3, f"ready {child.pid}\n".encode())
    pending = b""
    owner = None
    while child.poll() is None:
        if poll.select(0.05 if owner else 0.2):
            data = os.read(0, 4096)
            if not data:
                return 0
            pending += data
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                if line == b"resume":
                    if owner:
                        os.killpg(child.pid, signal.SIGCONT)
                    owner = None
                else:
                    owner = line
                    until = time.monotonic() + 65
        if owner:
            # Even a hung coordinator cannot outlive the 60s capture ceiling.
            if time.monotonic() >= until:
                return 1
            os.killpg(child.pid, signal.SIGSTOP)
            try:
                ready = stopped(child.pid)
            except (FileNotFoundError, ProcessLookupError):
                ready = False
            os.write(3, (owner if ready else b"waiting") + b"\n")
    return child.returncode


if __name__ == "__main__":
    guardian = os.getpid()
    daemon = subprocess.Popen([
        "ktx", "mcp", "start", "--project-dir", os.environ["KTX_PROJECT_ROOT"],
        "--host", os.environ["KTX_MCP_HOST"], "--port", os.environ["KTX_MCP_PORT"],
        "--token", os.environ["KTX_INTERNAL_TOKEN"], "--foreground"
    ], stdin=subprocess.DEVNULL, start_new_session=True, preexec_fn=die_with_guardian)
    try:
        sys.exit(supervise(daemon))
    finally:
        if daemon.poll() is None:
            os.killpg(daemon.pid, signal.SIGTERM)
            os.killpg(daemon.pid, signal.SIGCONT)
            try:
                daemon.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(daemon.pid, signal.SIGKILL)
                daemon.wait()
