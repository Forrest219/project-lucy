"""Read-only REQ-0327 site inventory. Never grants switch permission.

Run on the host with python3 -I -B. No Docker commands, credential contents,
configuration values or customer records are read. A positive inventory still
requires the independent maintenance, restore, writer and identity proofs.
"""
import json
import os
from pathlib import Path
import socket
import stat
import sys

HOME = Path('/opt/lucy-daily')
CONFIG = Path('/etc/lucy-daily')
STATE = Path('/var/lib/lucy-daily')
RUN = Path('/run/lucy-daily')
DATA = Path('/home/ubuntu/lucy/customer-config')


def private(path, kind=stat.S_ISREG, size=None):
    try:
        st = path.lstat()
        return (kind(st.st_mode) and path.resolve(strict=True) == path and
                st.st_uid == 0 and not st.st_mode & 0o077 and
                (stat.S_ISDIR(st.st_mode) or st.st_nlink == 1) and
                (size is None or st.st_size == size))
    except OSError:
        return False


def checks_capability(path):
    """Read-only handshake with the checks provider: 6B needs minimumRead facts."""
    if not private(path, stat.S_ISSOCK):
        return False
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(3)
            sock.connect(str(path))
            sock.sendall(b'{"op":"capabilities","role":"checks"}\n')
            with sock.makefile("rb") as stream:
                data = stream.readline(4097)
        if len(data) > 4096 or not data.endswith(b"\n"):
            return False
        reply = json.loads(data)
        return (isinstance(reply, dict) and isinstance(reply.get("capabilities"), list)
                and "minimumRead" in reply["capabilities"])
    except (OSError, ValueError):
        return False


def inspect():
    fence = STATE/'fence'
    checks = {label: private(path, stat.S_ISDIR) for label, path in (
        ('install', HOME), ('config', CONFIG), ('control', STATE), ('runtime', RUN),
        ('scratch', STATE/'scratch'), ('fence', fence))}
    for module in ('host', 'scheduling', 'verdict', 'replay', 'monitor', 'observer', 'write_fence', 'backup', 'restore_guard',
                   'media_restore', 'media_preflight', 'site_writer'):
        checks[module] = private(HOME/(module+'.py'))
    for label, path in (('policy', CONFIG/'policy.json'), ('admission', fence/'admission.sqlite')):
        checks[label] = private(path) and path.stat().st_size > 0
    for name in ('backup.key', 'observer.key', 'observer.pub'):
        checks[name] = private(CONFIG/name, size=32)
    checks['manifest'] = private(HOME/'web-manifest.json')
    checks['calibration'] = private(HOME/'fixtures', stat.S_ISDIR)
    collector = HOME/'site-collector'
    checks['siteCollector'] = private(collector) and bool(collector.stat().st_mode & stat.S_IXUSR)
    for route in ('gateway', 'direct-http', 'direct-mcp', 'background'):
        checks[route] = private(fence/(route+'.sock'), stat.S_ISSOCK)
    # These are the independent providers, separate from the admission
    # brokers above. The off-host verifier returns a signed receipt, not a
    # local service socket.
    for role in ('ci', 'operator', 'checks', 'recovery', 'gateway', 'direct-http',
                 'direct-mcp', 'background', 'offhost'):
        checks['publicKey/'+role] = private(CONFIG/('site-'+role+'.pub'), size=32)
        if role != 'offhost':
            checks['provider/'+role] = private(RUN/('site-'+role+'.sock'), stat.S_ISSOCK)
    checks['observerSocket'] = private(RUN/'observer.sock', stat.S_ISSOCK)
    checks['checksCapability'] = checks_capability(RUN/'site-checks.sock')
    checks['dataDirectory'] = DATA.is_dir()
    checks['host'] = sys.platform == 'linux' and os.geteuid() == 0
    return dict(result='INVENTORY_ONLY' if all(checks.values()) else 'BLOCKED',
                missingOrUnsafe=sorted(k for k,v in checks.items() if not v),
                switchAuthorized=False)


if __name__ == '__main__':
    try:
        report = inspect()
    except OSError:
        report = dict(result='BLOCKED', missingOrUnsafe=['inventory'], switchAuthorized=False)
    print(json.dumps(report, sort_keys=True))
    sys.exit(0 if report['result'] == 'INVENTORY_ONLY' else 2)
