#!/usr/bin/python3 -I
"""REQ-0327 passive Docker evidence and independent collector for observer.py.

--inspect runs from stdin with the Linux standard library. The privileged
observer protocol requires the reviewed installation, never a checkout.
"""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import socket
import stat
import struct
import subprocess
import sys
import time


HOME = Path('/opt/lucy-daily')
CONFIG = Path('/etc/lucy-daily')
STATE = Path('/var/lib/lucy-daily')
RUN = Path('/run/lucy-daily')
DATA = Path('/home/ubuntu/lucy/customer-config')
LIMIT = 4096


class Denied(Exception):
    pass


def require(ok, code):
    if not ok:
        raise Denied(code)


def docker(*args):
    # Bound memory and elapsed time even when a single application log line is huge.
    with subprocess.Popen(['/usr/bin/docker', '--context', 'default', *args],
                          env={'HOME': '/root', 'PATH': '/usr/bin:/bin'}, cwd='/',
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT) as child:
        end = time.monotonic() + 2
        data = bytearray()
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(child.stdout, selectors.EVENT_READ)
                while True:
                    remain = end - time.monotonic()
                    require(remain > 0 and sel.select(remain), 'docker-timeout')
                    block = os.read(child.stdout.fileno(), 65536)
                    if not block:
                        break
                    data.extend(block)
                    require(len(data) <= 8 * 1024 * 1024, 'docker-size')
            require(child.wait(timeout=1) == 0, 'docker-unavailable')
        finally:
            if child.poll() is None:
                child.kill()  # Only this read-only CLI subprocess.
    return data.decode('utf8')


def summary(lines):
    # Neither raw logs nor user-supplied paths, identities or query strings leave the host.
    counts = dict(responses=0, status502=0, status503=0, other5xx=0,
                  auditTurns503=0, abnormal=0, truncated=len(lines) > LIMIT)
    turns, ready = set(), set()
    counts['readyz503'] = []
    for line in lines:
        if re.search(r'webui-replace:|confirmed_stall|event_loop_stall|unclean_exit_detected|'
                     r'FATAL ERROR|JavaScript heap out of memory|uncaughtException', line):
            counts['abnormal'] += 1
        stamp, _, raw = line.partition(' ')
        try:
            event = json.loads(raw if stamp.endswith('Z') else line)
        except json.JSONDecodeError:
            continue
        if not isinstance(event, dict):
            continue
        pair = (event.get('pid'), event.get('reqId'))
        if isinstance(event.get('req'), dict) and None not in pair:
            turns.discard(pair)
            ready.discard(pair)
            if str(event['req'].get('url', '')).split('?', 1)[0] == '/api/readyz' and event['req'].get('method') == 'GET':
                ready.add(pair)
            if str(event['req'].get('url', '')).split('?')[0] == '/api/admin/audit/turns':
                turns.add(pair)
        if isinstance(event.get('res'), dict):
            status = event['res'].get('statusCode')
            if type(status) is int:
                counts['responses'] += 1
                if status == 503 and pair in turns:
                    counts['auditTurns503'] += 1
                if status == 503 and pair in ready and stamp.endswith('Z'):
                    when = datetime.datetime.fromisoformat(stamp[:26].rstrip('Z') + '+00:00')
                    ref = hashlib.sha256(json.dumps([stamp, *pair]).encode()).hexdigest()
                    counts['readyz503'].append(dict(ms=int(when.timestamp()*1000), ref=ref))
                if 500 <= status < 600:
                    counts['status'+str(status) if status in (502, 503) else 'other5xx'] += 1
            turns.discard(pair)
            ready.discard(pair)
    return counts


def heartbeat():
    # The application controls the bind. Do not follow any symlinks or block on devices.
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in (*DATA.parts[1:], '.ktx-ui'):
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        with os.fdopen(os.open('runtime-heartbeat.json', os.O_RDONLY | os.O_NONBLOCK |
                               os.O_NOFOLLOW, dir_fd=fd), 'rb') as stream:
            st = os.fstat(stream.fileno())
            require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size <= 262144,
                    'heartbeat-file')
            data = json.loads(stream.read(262145))
    finally:
        os.close(fd)
    pid, generation = data['pid'], data['generation']
    require(type(pid) is int and pid > 0 and type(generation) is int and generation > 0
            and isinstance(data['processRunId'], str) and data['processRunId'], 'heartbeat')
    updated = datetime.datetime.fromisoformat(data['updatedAt'].replace('Z', '+00:00'))
    age = round(1000 * (time.time() - updated.timestamp()))
    return dict(pid=pid, generation=generation,
                run=hashlib.sha256(data['processRunId'].encode()).hexdigest(),
                ageMs=age, fresh=0 <= age < 15000 and data.get('cleanExit') is False)


def read_instance():
    ids = docker('ps', '-aq', '--no-trunc', '--filter', 'label=com.docker.compose.project=lucy',
                 '--filter', 'label=com.docker.compose.service=lucy').split()
    require(len(ids) == 1 and re.fullmatch('[a-f0-9]{64}', ids[0]), 'instance-count')
    fields = ['.Id', '.Image', '.State.Status', '.State.Pid', '.State.StartedAt',
              '.State.OOMKilled', '.RestartCount', '.State.Health.Status', '.Mounts']
    raw = docker('inspect', '--type', 'container', '--format',
                 '[' + ','.join('{{json '+k+'}}' for k in fields) + ']', ids[0])
    cid, image, status, pid, started, oom, restarts, health, mounts = json.loads(raw)
    require(cid == ids[0] and re.fullmatch('sha256:[a-f0-9]{64}', image)
            and status in ('running', 'exited') and type(pid) is int
            and (pid > 0) == (status == 'running') and type(restarts) is int
            and type(oom) is bool, 'instance-state')
    bind = [m for m in mounts if m['Destination'] == '/data/lucy']
    require(len(bind) == 1 and bind[0]['Source'] == str(DATA) and bind[0]['Type'] == 'bind'
            and bind[0]['RW'] is True, 'wrong-bind')
    return dict(actual=dict(container=cid, image=image[7:], running=status == 'running'),
                pid=pid, started=started, oom=oom, restarts=restarts, health=health)


def contains_pid(parent, pid, processes):
    ns = os.readlink(f'/proc/{parent}/ns/pid')
    for item in processes:
        if not item.strip().isdigit():
            continue
        proc = Path('/proc')/item.strip()
        try:
            if os.readlink(proc/'ns/pid') == ns:
                for line in (proc/'status').read_text().splitlines():
                    if line.startswith('NSpid:') and int(line.split()[-1]) == pid:
                        return True
        except FileNotFoundError:
            continue
    return False


def inspect_site():
    site = read_instance()
    actual = site['actual']
    cid = actual['container']
    if actual['running']:
        hb = heartbeat()
        procs = docker('top', cid, '-eo', 'pid').splitlines()
        site['pidPresent'] = contains_pid(site['pid'], hb['pid'], procs)
        site['heartbeat'] = hb
    site['logs'] = summary(docker('logs', '--timestamps', '--since', '15m', '--tail', str(LIMIT+1),
                                   cid).splitlines())
    require(read_instance() == {k: v for k, v in site.items()
                                if k not in ('logs', 'heartbeat', 'pidPresent')}, 'instance-drift')
    if actual['running']:
        require(heartbeat()['run'] == hb['run'], 'process-drift')
    return site


def clean(site, *, allowed_ready=0, stopped=False):
    logs = site['logs']
    state_ok = (not site['actual']['running'] if stopped else
                site['actual']['running'] and site['health'] == 'healthy' and
                site['pidPresent'] and site['heartbeat']['fresh'])
    return (state_ok and not site['oom'] and
            site['restarts'] == 0 and logs['responses'] > 0 and not logs['truncated'] and
            logs['status503'] == allowed_ready and
            not any(logs[k] for k in ('abnormal', 'status502', 'other5xx')))


def passive():
    require(sys.platform == 'linux', 'linux-only')
    site = inspect_site()
    verdict = 'OBSERVED' if clean(site) else 'BLOCKED'
    print(json.dumps(dict(result=verdict, switchAuthorized=False, evidence=site), sort_keys=True))
    return 0 if verdict == 'OBSERVED' else 2


if __name__ == '__main__' and sys.argv[1:] == ['--inspect']:
    try:
        sys.exit(passive())
    except Exception as ex:
        print(json.dumps(dict(result='BLOCKED', switchAuthorized=False,
                              reason=str(ex) if isinstance(ex, Denied) else 'unavailable')))
        sys.exit(2)


if __name__ == '__main__':
    if (not sys.flags.isolated or sys.platform != 'linux' or os.geteuid() != 0 or
            len(sys.argv) != 1 or Path(__file__).resolve() != HOME/'site-collector'):
        sys.exit('BLOCKED: reviewed isolated installation required')
    sys.path.insert(0, str(HOME))

import restore_guard as g
from host import trusted, wall_ms, check_ci_evidence
from write_fence import ROUTES, Fence

PREFIX = b'lucy-site-evidence-v1\n'
ROLES = {'ci': 'ci', 'attest': 'operator', 'maintenance': 'operator',
         'snapshot': 'recovery', 'guard': 'recovery', 'rollback': 'recovery',
         'recovery': 'recovery', 'effect': 'operator', 'minimum': 'checks',
         'entry': 'checks', 'observe': 'checks'}


def public_key(role):
    require(role in set(ROLES.values()) | set(ROUTES) | {'offhost'}, 'unknown-role')
    raw = trusted(CONFIG / ('site-' + role + '.pub')).read_bytes()
    require(len(raw) == 32, 'invalid-key')
    return raw


def channel(role, query):
    path = RUN / ('site-' + role + '.sock')
    st = path.lstat()
    require(stat.S_ISSOCK(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o077,
            'unsafe-provider')
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(3)
        s.connect(str(path))
        peer = s.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
        require(struct.unpack('3i', peer)[1] == 0 and os.path.samestat(path.lstat(), st), 'peer')
        s.sendall(g.encoded(query) + b'\n')
        with s.makefile('rb') as stream:
            data = stream.readline(g.CHUNK+1)
    require(len(data) <= g.CHUNK and data.endswith(b'\n'), 'provider-frame')
    return json.loads(data, object_pairs_hook=g.unique)


def signed(role, query, key):
    start = wall_ms()
    reply = channel(role, query)
    body = reply['body']
    g.Ed25519PublicKey.from_public_bytes(key).verify(
        base64.b64decode(reply['signature'], validate=True), PREFIX + g.encoded(body))
    require(body['role'] == role and body['request'] == g.digest(g.encoded(query))
            and type(body['issued']) is int and type(body['expires']) is int
            and start <= body['issued'] <= wall_ms() < body['expires'] <= start + 10000
            and type(body['facts']) is dict, 'stale-or-unrelated')
    return body['facts']


def read_gate(policy):
    p = g.load(trusted(STATE/f"backup-{policy['epoch']}-prestop.json"))
    require(p['instance'] == policy['instance'] and p['epoch'] == policy['epoch']
            and p['runId'] == policy['runId'], 'gate-binding')
    return Fence(STATE/'fence', policy['instance']), p


def probe(policy, context, facts):
    # Never contact the broker's probe operation here. Only the real entry
    # adapter can add the challenge to the ledger via its admission path.
    route, challenge = context['route'], context['probeId']
    require(route in ROUTES and g.valid_hash(challenge) and facts['probeId'] == challenge
            and facts['route'] == route and type(facts['dispatches']) is int
            and facts['dispatches'] == 0 and g.valid_hash(facts['ingressSha256']),
            'probe-proof')
    gate, p = read_gate(policy)
    with gate._db() as db:
        row = db.execute('SELECT * FROM gate WHERE rowid=1').fetchone()
        if row['closed'] == 1:
            gate._settled(db, p)
        else:
            require(row['closed'] == 0 and row['epoch'] < p['epoch'], 'gate-epoch')
        result = 'fenced' if row['closed'] else 'accepted'
        record = db.execute('SELECT at FROM probes WHERE id=? AND route=? AND epoch=? AND result=?',
                            (challenge, route, row['epoch'], result)).fetchone()
        require(record and 0 <= g.host_clock()[1] - record['at'] < 10000 and
                facts['result'] == result, 'unobserved-probe')
    return dict(result=result)


def verify_restore(context, policy, facts, key):
    import media_restore
    p = g.load(trusted(STATE/f"backup-{policy['epoch']}-prestop.json"))
    measured = context['measured']
    require(g.digest(g.encoded(p)) == measured['policySha256'] and
            p['stage'] == 'prestop' and all(p[name] == policy[name]
            for name in ('epoch', 'runId', 'instance', 'oldImage', 'candidateImage')),
            'restore-policy')
    proof = media_restore.verify_receipt(facts.pop('offhostReceipt'), p,
                                         measured['archiveSha256'], key,
                                         policy['recoveryHost'], wall_ms())
    require(proof['scratchClean'] is True, 'offhost-restore')


def controlled(site, policy, facts, *, stopped=False):
    if clean(site, stopped=stopped):
        return
    # Only pre-registered readiness rejections are eligible. The external
    # monitor independently captures the response bodies and matches each ID.
    rows = site['logs']['readyz503']
    require(rows and clean(site, allowed_ready=len(rows), stopped=stopped),
            'unclassified-failure')
    rule = policy['controlledReady']
    evidence = facts.pop('controlledReady')
    require(type(rule['limit']) is int and 0 < len(rows) <= rule['limit']
            and type(rule['fromMs']) is int and type(rule['untilMs']) is int
            and 0 < rule['untilMs'] - rule['fromMs'] <= 300000
            and all(rule['fromMs'] <= item['ms'] < rule['untilMs'] for item in rows)
            and rule['reason'] in ('draining', 'warming_up')
            and evidence['reason'] == rule['reason']
            and g.encoded(rows) == g.encoded(evidence['rows'])
            and g.valid_hash(evidence['responsesSha256']), 'unverified-readyz')


def site_check(op, ctx, policy):
    if op in ('ci', 'probe'):
        return {}
    site = inspect_site()
    actual = site['actual']
    require(actual['image'] in (policy['oldImage'], policy['candidateImage']), 'unknown-image')
    if 'actual' in ctx:
        require(actual == ctx['actual'], 'drift')
    if op in ('attest', 'maintenance') or (
            op == 'effect' and ctx['effect'] == 'stop'):
        require(clean(site), 'unhealthy-or-incomplete')
    if op in ('snapshot', 'guard'):
        stage = ctx['stage'] if op == 'snapshot' else ctx['policy']['stage']
        require(stage in ('prestop', 'stopped') and (actual['running'] == (stage == 'prestop'))
                and actual['container'] == policy.get('oldContainer', policy['instance'])
                and actual['image'] == policy['oldImage'], 'wrong-instance')
        if stage == 'prestop':
            require(clean(site), 'unhealthy-or-incomplete')
    if op in ('effect', 'guard', 'rollback', 'minimum', 'entry'):
        gate, p = read_gate(policy)
        with gate._db() as db:
            if op == 'entry':
                row = db.execute('SELECT * FROM gate WHERE rowid=1').fetchone()
                require(row['closed'] == 0 and row['epoch'] == p['epoch']
                        and row['owner'] == g.anchor_identity(p), 'not-reopened')
            else:
                gate._settled(db, p)
    return site


def collect(request, policy):
    op, ctx = request['op'], request['context']
    require(set(request) == {'op', 'nonce', 'context', 'policy'} and
            request['policy'] == g.digest(g.encoded(policy)) and g.valid_hash(request['nonce'])
            and ctx['runId'] == policy['runId'] and type(ctx['epoch']) is int
            and ctx['epoch'] == policy['epoch'], 'invalid-request')
    if op == 'probe':
        role = ctx['route']
        require(role in ROUTES and g.valid_hash(ctx['probeId']), 'invalid-route')
    else:
        role = ROLES[op]
    keys = {name: public_key(name) for name in set(ROLES.values()) | set(ROUTES) | {'offhost'}}
    observer_key = trusted(CONFIG/'observer.pub').read_bytes()
    require(len(set(keys.values())) == len(keys) and observer_key not in keys.values()
            and {name: g.digest(key) for name, key in keys.items()} == policy['siteKeySha256'],
            'untrusted-issuer')
    site = site_check(op, ctx, policy)
    if op == 'observe':
        logs = site['logs']
        # A confirmed local failure must survive a missing or pending E provider.
        if (site['oom'] or site['restarts'] or logs['status502'] or logs['other5xx']
                or logs['abnormal'] or logs['status503'] > len(logs['readyz503'])
                or (logs['status503'] and ctx.get('mode') != 'CHANGE')):
            return dict(request=g.digest(g.encoded(request)), at=wall_ms(),
                        facts=dict(siteFailed=True, complete=False))
    query = dict(role=role, request=request, site=site)
    facts = signed(role, query, keys[role])
    if op == 'probe':
        facts = probe(policy, ctx, facts)
    elif op == 'ci':
        check_ci_evidence(facts, policy['target'], ctx['requireMain'])
    elif op == 'maintenance':
        if 'pendingRestore' in facts:
            measured = ctx['measured']
            require(set(facts) == {'pendingRestore', 'archiveSha256', 'policySha256'} and
                    facts['pendingRestore'] is True and
                    all(g.valid_hash(facts[k]) and facts[k] == measured[k]
                        for k in ('archiveSha256', 'policySha256')), 'pending-binding')
        else:
            verify_restore(ctx, policy, facts, keys['offhost'])
    elif op == 'observe' and not clean(site):
        if ctx.get('mode') == 'CHANGE' and site['logs']['readyz503']:
            controlled(site, policy, facts)
        else:
            facts = dict(facts, complete=False)
    elif op in ('minimum', 'entry'):
        controlled(site, policy, facts)
        if op == 'minimum':
            allow = g.read_allowlist(policy)
            if allow['methodPaths'] or allow['mcpMethods']:
                require('minimumRead' in facts, 'checks-provider-too-old')
            require(g.minimum_read_valid(policy, facts), 'minimum-read')
    elif (op == 'guard' and ctx['policy']['stage'] == 'stopped') or (
            op == 'effect' and ctx['effect'] == 'start'):
        controlled(site, policy, facts, stopped=True)
    elif op == 'snapshot':
        import backup
        source = Path(facts['source'])
        require(source.stat().st_dev != DATA.stat().st_dev, 'live-device')
        backup._binding(source, facts)
    return dict(request=g.digest(g.encoded(request)), at=wall_ms(), facts=facts)


if __name__ == '__main__':
    try:
        for directory in (HOME, CONFIG, STATE, RUN):
            g.private_dir(directory)
        line = sys.stdin.buffer.readline(g.CHUNK + 1)
        require(len(line) <= g.CHUNK and line.endswith(b'\n'), 'frame')
        req = json.loads(line, object_pairs_hook=g.unique)
        reply = collect(req, g.load(trusted(CONFIG/'policy.json')))
        sys.stdout.buffer.write(g.encoded(reply) + b'\n')
    except Exception:
        sys.exit('BLOCKED: missing or rejected site evidence')
