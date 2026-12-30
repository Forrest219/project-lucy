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


def owns_listener(members):
    # A healthy port alone could be a previous generation. Require every
    # listening socket for this port in the container to belong to our group.
    port = int(os.environ["KTX_MCP_PORT"])
    sockets = set()
    for table in (Path("/proc/net/tcp"), Path("/proc/net/tcp6")):
        if table.name == "tcp6" and not table.exists():
            continue
        for row in table.read_bytes().splitlines()[1:]:
            fields = row.split()
            if fields[3] == b"0A" and int(fields[1].split(b":")[-1], 16) == port:
                sockets.add("socket:[" + fields[9].decode("ascii") + "]")
    if not sockets:
        return False
    for member in members:
        for fd in Path(f"/proc/{member}/fd").iterdir():
            try:
                sockets.discard(os.readlink(fd))
            except FileNotFoundError:
                continue
    return not sockets


def children():
    return set(map(int, Path(f"/proc/self/task/{guardian}/children").read_bytes().split()))


def verified(pid, frozen):
    try:
        return children() == {pid} and inspect_group(pid, frozen)
    except (OSError, ValueError, IndexError):
        return False


def inspect_group(pid, frozen):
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
            if frozen and (task / "stat").read_bytes().rsplit(b") ", 1)[1][:1] != b"T":
                return False
            pending.extend(map(int, (task / "children").read_bytes().split()))
    return owns_listener(visited)


def exited(pid):
    # Pin the group leader until cleanup has finished, even if it exits first.
    return os.waitid(os.P_PID, pid, os.WEXITED | os.WNOHANG | os.WNOWAIT) is not None


def shutdown(_signum, _frame):
    global stopping
    stopping = True


def supervise(child):
    os.set_blocking(3, False)
    poll = selectors.DefaultSelector()
    poll.register(sys.stdin, selectors.EVENT_READ)
    announced = False
    pending = b""
    owner = None
    last = None
    while not stopping and not exited(child.pid):
        if not announced and verified(child.pid, False):
            os.write(3, f"ready {child.pid}\n".encode())
            announced = True
        if poll.select(0.1 if owner else 0.2):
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
                    requested, deadline = line.split()
                    until = int(deadline)
                    if requested == last or time.time_ns() // 1_000_000 >= until:
                        continue
                    owner = last = requested
                    acknowledged = False
                    lost = False
                    limit = time.monotonic() + 60
        if owner:
            # Expiry releases this hold even if the capture or its IPC peer died.
            if time.time_ns() // 1_000_000 >= until or time.monotonic() >= limit:
                os.killpg(child.pid, signal.SIGCONT)
                owner = None
                continue
            if not acknowledged:
                os.killpg(child.pid, signal.SIGSTOP)
            ready = announced and not lost and verified(child.pid, True)
            if acknowledged and not ready:
                lost = True
            acknowledged = acknowledged or ready
            stamp = str(time.monotonic_ns()).encode()
            os.write(3, (owner + b" " + stamp if ready else b"waiting") + b"\n")
    return 0 if stopping else 1


if __name__ == "__main__":
    guardian = os.getpid()
    stopping = False
    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    # Linux PR_SET_CHILD_SUBREAPER. Descendants cannot silently outlive a
    # launcher that exits before its workers.
    if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0):
        sys.exit(1)
    daemon = subprocess.Popen([
        "ktx", "mcp", "start", "--project-dir", os.environ.get("LUCY_EXECUTION_DIR") or os.environ["KTX_PROJECT_ROOT"],
        "--host", os.environ["KTX_MCP_HOST"], "--port", os.environ["KTX_MCP_PORT"],
        "--token", os.environ["KTX_INTERNAL_TOKEN"], "--foreground"
    ], stdin=subprocess.DEVNULL, start_new_session=True, preexec_fn=die_with_guardian)
    try:
        sys.exit(supervise(daemon))
    finally:
        for sig in (signal.SIGTERM, signal.SIGCONT):
            try:
                os.killpg(daemon.pid, sig)
            except ProcessLookupError:
                break
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            if exited(daemon.pid) and children() == {daemon.pid}:
                break
            time.sleep(0.02)
        else:
            try:
                os.killpg(daemon.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        daemon.wait()
        # Only reap our own children. Never follow a PID read from a volume.
        while True:
            try:
                if os.waitpid(-1, os.WNOHANG)[0] == 0:
                    break
            except ChildProcessError:
                break
