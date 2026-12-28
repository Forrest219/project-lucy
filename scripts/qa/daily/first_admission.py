"""Passive first-change writer coverage inventory, Linux stdlib only.

Reads the host gate, never the Lucy databases. No probes, sockets, writes,
fence state changes, or receipt issuance. Missing evidence blocks admission.
"""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import time


FENCE = Path('/var/lib/lucy-daily/fence')
PROVIDERS = Path('/run/lucy-daily')
ROUTES = ('gateway', 'direct-http', 'direct-mcp', 'background')


def check(ok):
    if not ok:
        raise ValueError


def trusted(path, kind):
    try:
        st = path.lstat()
        return (kind(st.st_mode) and path.resolve(strict=True) == path and
                st.st_uid == os.geteuid() and not st.st_mode & 0o077 and
                (kind == stat.S_ISDIR or st.st_nlink == 1))
    except OSError:
        return False


def listeners(stream, paths):
    # Require a listening stream, not a socket filename left by a dead broker.
    counts = {str(path): 0 for path in paths}
    for line in stream:
        fields = line.split(None, 7)
        if len(fields) != 8:
            continue
        key = fields[7].rstrip('\n')
        if key in counts and fields[4:6] == ['0001', '01'] and int(fields[3], 16) & 0x10000:
            counts[key] += 1
    return {path: counts[str(path)] == 1 and trusted(path, stat.S_ISSOCK) for path in paths}


def read_ledger(path):
    # The writer uses SQLite DELETE mode. Reject WAL rather than touching its
    # shared-memory sidecar. No immutable flag: normal SQLite locking applies.
    check(trusted(path, stat.S_ISREG))
    st = path.lstat()
    check(st.st_size > 0)
    for ext in ('-wal', '-shm', '-journal'):
        check(not os.path.lexists(str(path) + ext))
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro', uri=True, timeout=0.1)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA temp_store=MEMORY')
        deadline = time.monotonic() + 0.5
        db.set_progress_handler(lambda: time.monotonic() > deadline, 1000)
        db.execute('BEGIN')
        check(db.execute('PRAGMA journal_mode').fetchone() == ('delete',))
        check(db.execute("SELECT count(*) FROM sqlite_master WHERE type='table' "
                         "AND name IN ('gate','writes','probes')").fetchone() == (3,))
        (instance, epoch, closed), = db.execute('SELECT instance,epoch,closed FROM gate')
        check(re.fullmatch('[0-9a-f]{64}', instance) and type(epoch) is int and
              epoch >= 0 and closed in (0, 1))
        counts = {r: dict(committed=0, aborted=0, pending=0) for r in ROUTES}
        for route, state, valid, n in db.execute(
                "SELECT route,state,CASE WHEN state IS NULL THEN terminal IS NULL "
                "ELSE typeof(terminal)='integer' AND terminal>=0 END AS valid,count(*) "
                "FROM writes GROUP BY route,state,valid"):
            check(route in ROUTES and state in (None, 'committed', 'aborted') and valid == 1)
            counts[route][state or 'pending'] = n
        check(os.path.samestat(st, path.lstat()))
    return dict(epoch=epoch, closed=bool(closed), history=counts)


def inspect(fence, run, stream):
    blocked = []
    paths = {r: (fence/(r+'.sock'), run/('site-'+r+'.sock')) for r in ROUTES}
    broker = trusted(fence.parent, stat.S_ISDIR) and trusted(fence, stat.S_ISDIR)
    provider = trusted(run, stat.S_ISDIR)
    checks = listeners(stream, [p for pair in paths.values() for p in pair])
    live = {}
    for route, pair in paths.items():
        live[route] = dict(broker=broker and checks[pair[0]],
                           provider=provider and checks[pair[1]])
        for kind, ok in live[route].items():
            if not ok:
                blocked.append(kind+'/'+route)
    ledger = None
    try:
        check(broker)
        ledger = read_ledger(fence/'admission.sqlite')
        if ledger['closed']:
            blocked.append('already-fenced')
        for route, counts in ledger['history'].items():
            if counts['pending']:
                blocked.append('unsettled/'+route)
            if not counts['committed'] and not counts['aborted']:
                blocked.append('no-writer-history/'+route)
    except (OSError, sqlite3.Error, ValueError, TypeError):
        blocked.append('ledger-unavailable-or-unsafe')
    # Historical transactions and active listeners provide negative evidence.
    # Only fresh through-path challenges plus bypass review can prove coverage.
    return dict(result='BLOCKED' if blocked else 'INVENTORY_ONLY', switchAuthorized=False,
                coverageVerified=False, listeners=live, ledger=ledger, blockers=blocked)


if __name__ == '__main__':
    try:
        check(sys.platform == 'linux' and os.geteuid() == 0 and sys.flags.isolated)
        with open('/proc/net/unix', encoding='utf8', errors='replace') as stream:
            report = inspect(FENCE, PROVIDERS, stream)
    except Exception:
        report = dict(result='BLOCKED', switchAuthorized=False, coverageVerified=False,
                      blockers=['inventory-unavailable'])
    print(json.dumps(report, sort_keys=True))
    sys.exit(2 if report['result'] == 'BLOCKED' else 0)
