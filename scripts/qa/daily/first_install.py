"""Install or verify the immutable, passive REQ-0327 first-entry monitor.

The operator separately reviews this bootstrap and pins the canonical package.
The host never loads a candidate checkout, an upload path or an unpinned file.
No policy, signing service, controller, daemon or timer is installed.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import stat
import subprocess
import sys
import tempfile


ROOT = Path('/opt/lucy-daily-first')
NAME = 'v1.json'
LIMIT = 128 * 1024
CHECKS = {'site_preflight': [], 'media_preflight': [], 'site_collector': ['--inspect'],
          'first_admission': []}


# Reviewed passive source digests, pinned independently of the uploaded manifest.
# Change only after reviewing the source delta. The bootstrap is transferred
# separately from the bundle, directly from the trusted operator workspace.
PINNED = {
    'site_collector': 'd4a8d5c905195bd395a97914ec003dacc921f77cc92cc556eefd78b19dcb4227',
    'site_preflight': '3dd1f155f6c7471dc25248f92397974a8face05f610a5bd38e24d4ee94a001ad',
    'media_preflight': '244c65637342b9f2edec9a3428b924c42f094c119945e46753fb97cbd864f1aa',
    'first_admission': '6d01d5b8a3d1f33a63f7968b0a66933003780c6f4ffb6d4a1f237269cb087dde',
}


class Blocked(Exception):
    pass


def require(ok, code):
    if not ok:
        raise Blocked(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(package):
    return (json.dumps(package, sort_keys=True, separators=(',', ':')) + '\n').encode()


def pack():
    # Local-only: select the passive portion before any site signing protocol.
    source = Path(__file__).resolve().parent
    files = {name: (source / (name + '.py')).read_text(encoding='utf8') for name in CHECKS}
    cut = "\nif __name__ == '__main__':\n"
    require(files['site_collector'].count(cut) == 2, 'collector-boundary')
    files['site_collector'] = files['site_collector'].split(cut)[0]
    require("sys.exit(passive())" in files['site_collector'], 'missing-passive')
    return canonical(files)


def validate(raw, expected):
    require(0 < len(raw) <= LIMIT and digest(raw) == expected, 'digest')
    files = json.loads(raw)
    require(type(files) is dict and set(files) == set(CHECKS) and canonical(files) == raw
            and all(type(v) is str and v.strip() for v in files.values()), 'manifest')
    require({name: digest(text.encode()) for name, text in files.items()} == PINNED,
            'unreviewed-source')
    return files


def directory(path, owner, private):
    st = path.lstat()
    require(stat.S_ISDIR(st.st_mode) and path == path.resolve(strict=True) and
            st.st_uid == owner and (stat.S_IMODE(st.st_mode) == 0o700 if private
                                    else not st.st_mode & 0o022), 'directory')


def read(root, expected):
    directory(root.parent, os.geteuid(), False)
    directory(root, os.geteuid(), True)
    require(os.listdir(root) == [NAME], 'unexpected-contents')
    path = root / NAME
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_uid == os.geteuid()
            and before.st_nlink == 1 and stat.S_IMODE(before.st_mode) == 0o400,
            'file')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW), 'rb') as stream:
        require(os.path.samestat(before, os.fstat(stream.fileno())), 'identity')
        raw = stream.read(LIMIT + 1)
    return validate(raw, expected)


def install(root, raw, expected):
    validate(raw, expected)
    directory(root.parent, os.geteuid(), False)
    try:
        root.mkdir(mode=0o700)
    except FileExistsError:
        read(root, expected)
        return 'UNCHANGED'
    directory(root, os.geteuid(), True)
    # Link with no replace, only after the full file has been flushed.
    # An interruption can leave incomplete state, never an executable fallback.
    with tempfile.NamedTemporaryFile(dir=root) as stream:
        os.fchmod(stream.fileno(), 0o400)
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
        os.link(stream.name, root / NAME, follow_symlinks=False)
    for path in (root, root.parent):
        fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    read(root, expected)
    return 'INSTALLED'


def inspect(files):
    reports = {}
    for name, args in CHECKS.items():
        try:
            result = subprocess.run(['/usr/bin/python3', '-I', '-B', '-', *args],
                                    input=files[name].encode(), stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, timeout=20,
                                    env={'PATH': '/usr/bin:/bin'}, cwd='/')
            report = json.loads(result.stdout)
            require(result.returncode in (0, 2) and report['switchAuthorized'] is False
                    and ((result.returncode == 2 and report['result'] == 'BLOCKED') or
                         (result.returncode == 0 and report['result'] in
                          ('INVENTORY_ONLY', 'OBSERVED'))), 'response')
            reports[name] = report
        except Exception:
            reports[name] = dict(result='BLOCKED', reason='unavailable', switchAuthorized=False)
    failed = [k for k, v in reports.items() if v['result'] == 'BLOCKED']
    return dict(result='BLOCKED' if failed else 'OBSERVED', failed=failed, reports=reports)


def main(args):
    if args == ['pack']:
        raw = pack()
        validate(raw, digest(raw))
        sys.stdout.buffer.write(raw)
        return 0
    require(len(args) in (2, 3) and args[-2] in ('install', 'inspect', 'inspect-stdin')
            and re.fullmatch('[0-9a-f]{64}', args[-1]), 'usage')
    action, expected = args[-2:]
    if len(args) == 3:
        require(args[0] == 'command', 'usage')
        # Build the SSH command locally, never run a transport or remote shell.
        bootstrap = Path(__file__).read_text(encoding='utf8')
        print(shlex.join(['sudo', '-n', '/usr/bin/python3', '-I', '-B',
                          '-c', bootstrap, action, expected]))
        return 0
    require(sys.platform == 'linux' and os.geteuid() == 0 and sys.flags.isolated and
            sys.dont_write_bytecode, 'host')
    os.umask(0o077)
    if action == 'inspect-stdin':
        report = inspect(validate(sys.stdin.buffer.read(LIMIT + 1), expected))
    else:
        for path in reversed(ROOT.parents):
            directory(path, 0, False)
    if action == 'install':
        report = dict(result=install(ROOT, sys.stdin.buffer.read(LIMIT + 1), expected))
    elif action == 'inspect':
        report = inspect(read(ROOT, expected))
    print(json.dumps(dict(report, sha256=expected, switchAuthorized=False), sort_keys=True))
    return 2 if report['result'] == 'BLOCKED' else 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception as exc:
        print(json.dumps(dict(result='BLOCKED', switchAuthorized=False,
                              reason=str(exc) if isinstance(exc, Blocked) else 'unavailable')))
        sys.exit(2)
