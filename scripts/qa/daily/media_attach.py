"""REQ-0327 encrypted scratch attachment. Linux stdlib; no device writes or mounts.

Only "prepare" may create an empty private directory on a pre-approved volume.
The caller supplies a trusted source-host digest and an enrolled dm-crypt UUID
digest. This inventory is not a backup, restoration proof or cutover permit.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys


SOURCE = Path('/var/lib/lucy-daily')
LIVE = Path('/home/ubuntu/lucy/customer-config')
RECOVERY = Path('/var/lib/lucy-daily-recovery')
SOURCE_VOLUME = Path('/var/lib/lucy-daily-source')
SYS = Path('/sys/dev/block')


class Blocked(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Blocked(reason)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def host():
    ident = Path('/etc/machine-id').read_bytes().strip()
    require(re.fullmatch(b'[0-9a-f]{32}', ident) and ident != b'0'*32, 'machine-id')
    return digest(ident)


def number(dev):
    return f'{os.major(dev)}:{os.minor(dev)}'


def device(path):
    return number(path.stat().st_dev)


def mapping(dev):
    # Never request a mapping table or key. Check the target for every sector,
    # not just the operator-supplied device-mapper UUID prefix.
    block = (SYS/dev).resolve(strict=True)
    require(re.fullmatch(r'dm-[0-9]+', block.name), 'not-dm-crypt')
    tag = (block/'dm/uuid').read_bytes().strip()
    require(tag.startswith(b'CRYPT-'), 'not-dm-crypt')
    node = (Path('/dev')/block.name).lstat()
    require(stat.S_ISBLK(node.st_mode) and number(node.st_rdev) == dev, 'device-node')
    cli = next((p for p in ('/usr/sbin/dmsetup', '/sbin/dmsetup') if os.access(p, os.X_OK)), None)
    require(cli, 'dmsetup-required')
    status = subprocess.run([cli, 'status', '--noflush', '/dev/'+block.name],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin'},
                            timeout=3, check=True).stdout.splitlines()
    require(len(status) == 1 and status[0].split()[:3] ==
            [b'0', (block/'size').read_bytes().strip(), b'crypt'], 'dm-target')
    return digest(tag)


def disks(dev, ancestors=()):
    # Collapse partitions and stacked mappings to their backing whole disks.
    require(dev not in ancestors and len(ancestors) < 16, 'device-cycle')
    path = (SYS/dev).resolve(strict=True)
    if (path/'partition').exists():
        return disks((path.parent/'dev').read_text().strip(), ancestors+(dev,))
    slaves = list((path/'slaves').iterdir())
    if slaves:
        return set().union(*(disks((p/'dev').read_text().strip(), ancestors+(dev,))
                             for p in slaves))
    require('virtual' not in path.parts and not path.name.startswith(('loop', 'ram', 'zram')),
            'unsupported-backing')
    return {dev}


def decode(text):
    return re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1], 8)), text)


def swap_state(lines):
    require(lines and lines[0].split()[:2] == ['Filename', 'Type'], 'swap-inventory')
    total = protected = size = 0
    for line in lines[1:]:
        fields = line.split()
        require(len(fields) == 5, 'swap-inventory')
        total += 1
        size += int(fields[2])*1024
        try:
            path = Path(decode(fields[0]))
            if fields[1] == 'file' and stat.S_ISREG(path.lstat().st_mode):
                mapping(device(path))
            elif fields[1] == 'partition' and stat.S_ISBLK(path.stat().st_mode):
                mapping(number(path.stat().st_rdev))
            else:
                continue
            protected += 1
        except (OSError, Blocked, subprocess.SubprocessError):
            pass
    return dict(active=total, bytes=size, dmCryptVerified=protected, unverified=total-protected)


def current_swap():
    return swap_state(Path('/proc/swaps').read_text().splitlines())


def inventory():
    result = dict(host=host(), encryptedVolumes=[], unverifiedMappings=0,
                  swap=current_swap())
    for link in SYS.iterdir():
        if not (link/'dm').is_dir():
            continue
        try:
            result['encryptedVolumes'].append(mapping(link.name))
        except (OSError, Blocked, subprocess.SubprocessError):
            result['unverifiedMappings'] += 1
    return result


def mounts():
    for line in Path('/proc/self/mountinfo').read_text().splitlines():
        a, b = line.split(' - ', 1)
        fields = a.split()
        yield (fields[2], decode(fields[3]), Path(decode(fields[4])),
               'rw' in fields[5].split(',') and 'rw' in b.split()[2].split(','))


def private(path):
    st = path.lstat()
    require(path.resolve(strict=True) == path and stat.S_ISDIR(st.st_mode) and
            stat.S_IMODE(st.st_mode) == 0o700 and st.st_uid == os.geteuid(), 'private-directory')
    return st


def verify_mount(role, work, volume, tag, records):
    private(work)
    private(volume)
    dev = device(volume)
    require(mapping(dev) == tag, 'volume-identity')
    other = [Path('/'), work] + ([LIVE] if role == 'source' else [])
    backing = disks(dev)
    require(all(backing.isdisjoint(disks(device(p))) for p in other), 'shared-disk')
    require(not any(volume in path.parents or work/'scratch' in path.parents
                    for _, _, path, _ in records), 'nested-mount')
    allowed = [('/', volume, True)]
    if role == 'source' and volume == SOURCE_VOLUME:
        allowed.append(('/scratch', work/'scratch', True))
    same = [(root, path, rw) for d, root, path, rw in records if d == dev]
    require(len(same) == len(set(same)) and allowed[0] in same and set(same) <= set(allowed),
            'missing-or-aliased-mount')
    require(not any(d != dev and path in (volume, work/'scratch') for d, _, path, _ in records),
            'shadowed-mount')
    return dev


def ensure_empty(volume, scratch, prepare, expected):
    parent = private(volume)
    require(number(parent.st_dev) == expected, 'mount-drift')
    if volume == scratch:
        require(not any(scratch.iterdir()), 'scratch-not-empty')
        return
    fd = os.open(volume, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        require(os.path.samestat(parent, os.fstat(fd)), 'mount-drift')
        require(set(os.listdir(fd)) <= {'lost+found', 'scratch'}, 'not-dedicated')
        if os.path.lexists(volume/'lost+found'):
            private(volume/'lost+found')
            require(not any((volume/'lost+found').iterdir()), 'recovered-files-present')
        if prepare and not os.path.lexists(scratch):
            os.mkdir('scratch', 0o700, dir_fd=fd)
            os.fsync(fd)
        require(os.path.lexists(scratch), 'scratch-not-prepared')
        st = private(scratch)
        require(st.st_dev == parent.st_dev and not any(scratch.iterdir()), 'scratch-not-empty')
    finally:
        os.close(fd)


def attach(role, source_host, tag, needed, inodes, prepare):
    require(role in ('source', 'recovery') and type(needed) is int and needed > 0 and
            type(inodes) is int and inodes > 0 and all(re.fullmatch('[a-f0-9]{64}', x)
            for x in (source_host, tag)), 'approved-profile')
    here = inventory()
    require((role == 'source') == (source_host == here['host']), 'wrong-host')
    require(role == 'source' or not os.path.lexists(LIVE), 'live-on-verifier')
    require(here['swap']['unverified'] == 0, 'swap-unverified')
    require(here['encryptedVolumes'].count(tag) == 1, 'volume-unavailable')
    work = SOURCE if role == 'source' else RECOVERY
    volume = work/'volume'
    records = list(mounts())
    if role == 'source':
        volume = SOURCE_VOLUME if SOURCE_VOLUME in [r[2] for r in records] else work/'scratch'
    dev = verify_mount(role, work, volume, tag, records)
    scratch = volume if volume == work/'scratch' else volume/'scratch'
    before = os.statvfs(volume)
    require(before.f_bavail * before.f_frsize >= needed and before.f_favail >= inodes + 1,
            'capacity')
    ensure_empty(volume, scratch, prepare, dev)
    if role == 'source' and volume == SOURCE_VOLUME:
        require(('/scratch', work/'scratch', True) in [(r,p,w) for d,r,p,w in records if d == dev]
                and os.path.samestat(private(work/'scratch'), private(scratch)), 'source-bind-required')
    require(verify_mount(role, work, volume, tag, list(mounts())) == dev and
            current_swap()['unverified'] == 0,
            'mount-drift')
    ensure_empty(volume, scratch, False, dev)
    free = os.statvfs(scratch)
    require(free.f_bavail * free.f_frsize >= needed and free.f_favail >= inodes, 'capacity')
    identity = digest(json.dumps([dev, scratch.lstat().st_ino, tag], separators=(',', ':')).encode())
    return dict(result='SCRATCH_CHECKED', role=role, host=here['host'], scratchIdentity=identity,
                availableBytes=free.f_bavail * free.f_frsize)


def main():
    require(sys.platform == 'linux', 'linux-required')
    require(os.geteuid() == 0 and sys.flags.isolated, 'isolated-root-required')
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest='mode', required=True)
    modes.add_parser('inventory')
    for mode in ('inspect', 'prepare'):
        p = modes.add_parser(mode)
        p.add_argument('role', choices=('source', 'recovery'))
        p.add_argument('--source-host', required=True)
        p.add_argument('--volume', required=True)
        p.add_argument('--bytes', type=int, required=True)
        p.add_argument('--inodes', type=int, required=True)
    opts = parser.parse_args()
    if opts.mode == 'inventory':
        return dict(result='INVENTORY_ONLY', **inventory())
    if opts.mode == 'prepare':
        home = Path('/opt/lucy-daily')
        require(Path(__file__).resolve() == home/'media_attach.py', 'reviewed-install-required')
        private(home)
    os.umask(0o077)
    return attach(opts.role, opts.source_host, opts.volume, opts.bytes, opts.inodes,
                  opts.mode == 'prepare')


if __name__ == '__main__':
    try:
        result = main()
    except Exception as exc:
        result = dict(result='BLOCKED', reason=str(exc) if isinstance(exc, Blocked)
                      else 'metadata-unavailable')
    print(json.dumps(dict(result, switchAuthorized=False, uat='NOT RUN'), sort_keys=True))
    sys.exit(2 if result['result'] == 'BLOCKED' else 0)
