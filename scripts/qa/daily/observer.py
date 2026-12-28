"""Independent REQ-0327 witness. Only the host owns the signing key.

A site collector must acquire current facts from the actual writer adapters,
snapshot provider, CI, operator channel and service. No positive defaults.
Never load code or accept an executable path from policy, RPC or a candidate.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import socket
import socketserver
import stat
import struct
import subprocess
import sys
from collections import OrderedDict

HOME = Path('/opt/lucy-daily')
RUN = Path('/run/lucy-daily')
if __name__ == '__main__':
    if not sys.flags.isolated or Path(__file__).resolve() != HOME / 'observer.py':
        sys.exit('BLOCKED: install reviewed host program and use isolated Python')
    sys.path.insert(0, str(HOME))

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import restore_guard as g
from host import CONFIG, STATE, PREFIX, trusted, wall_ms, check_ci_evidence
from write_fence import Fence, ROUTES

OPS = {'ci', 'attest', 'snapshot', 'maintenance', 'probe', 'guard', 'effect',
       'minimum', 'entry', 'rollback', 'observe', 'recovery'}
check = g.check


class Collector:
    """An independently provisioned site binary, hash pinned by the operator."""
    def __init__(self, policy):
        self.sha = policy['collectorSha256']
        check(g.valid_hash(self.sha), 'collector-policy')

    def __call__(self, request):
        exe = trusted(HOME / 'site-collector')
        check(exe.stat().st_mode & stat.S_IXUSR and
              hashlib.sha256(exe.read_bytes()).hexdigest() == self.sha, 'collector-drift')
        # This child cannot inherit the controller lease or key descriptor.
        result = subprocess.run([str(exe)], cwd='/', env={'PATH': '/usr/bin:/bin'},
                                input=g.encoded(request) + b'\n', stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=10, check=True)
        check(0 < len(result.stdout) <= g.CHUNK, 'collector-size')
        return json.loads(result.stdout, object_pairs_hook=g.unique)


class Witness:
    def __init__(self, policy, key, collect, state):
        self.policy, self.key, self.collect, self.state = policy, key, collect, state
        self.binding = g.digest(g.encoded(policy))
        self.seen = OrderedDict()

    def sign(self, body, prefix):
        return dict(body=body, signature=base64.b64encode(
            self.key.sign(prefix + g.encoded(body))).decode('ascii'))

    def barrier(self, context, facts):
        # Do not sign a client-supplied receipt. Compare the collector's own
        # measurements with the durable archive, epoch and admission ledger.
        p, measured = context['policy'], context['measured']
        g.validate_policy(p)
        epoch, stage = p['epoch'], p['stage']
        check(all(p[k] == self.policy[k] for k in (
            'instance', 'epoch', 'runId', 'oldImage', 'candidateImage', 'config',
            'mounts', 'external', 'timing', 'rehearsal')) and
              all(p.get(k) == self.policy.get(k) for k in (
                  'minimumReadAllowlist', 'requiredMigrationManifests')),
              'guard-policy')
        check(p['lockPath'] == str(self.state / 'lock'), 'guard-lock')
        path = self.state / f'backup-{epoch}-{stage}.json'
        check(g.encoded(g.load(path)) == g.encoded(p), 'backup-policy')
        anchor = g.load(self.state / f'restore-epoch-{epoch}.json')
        check(anchor['identity'] == g.anchor_identity(p), 'anchor')
        policy_hash = g.digest(g.encoded(p))
        check(measured['scratchClean'] is True and g.valid_hash(measured['archiveSha256'])
              and measured['policySha256'] == facts['policySha256'] == policy_hash
              and facts['archiveSha256'] == measured['archiveSha256'], 'archive')
        observation = context['observation']
        tx = g.load(self.state / 'transaction.json')
        check(tx['policyId'] == self.binding and tx['anchor'] == anchor and
              tx['epoch'] == epoch and not tx.get('rollback'), 'transaction')
        check(tx['phase'] == ('fenced' if stage == 'prestop' else 'snapshot-intent'),
              'transaction-phase')
        term = None
        if stage == 'stopped':
            first = facts['stopEvents'][0]
            term = first['atMonoMs']
            begin, end = tx['stopWindow']
            check(first['event'] == 'term' and type(term) is int and
                  begin <= term <= end and tx['drain']['drainAck'] is True and
                  tx['actual']['running'] is False and
                  tx['prestop'] == p['baseArchiveSha256'], 'term-binding')
        Fence(self.state / 'fence', p['instance']).verify_observation(
            p, anchor, observation, term_mono_ms=term)
        check(set(observation['coverage']) == set(ROUTES) and
              all(g.encoded(facts[k]) == g.encoded(v) for k, v in observation.items()),
              'independent-observation')
        boot, mono = g.host_clock()
        check(boot == anchor['bootId'] == facts['bootId'] and
              anchor['affectedMonoMs'] == facts['affectedMonoMs'] and
              0 <= mono - facts['issuedMonoMs'] < 30000 and
              facts['issuedAtMs'] <= wall_ms() < facts['expiresAtMs']
              <= facts['issuedAtMs'] + 30000, 'stale-barrier')
        # The controller verifies the full guard including actual lock FD and
        # timing budget before dispatch. The witness cannot authorize a switch.
        return self.sign(facts, g.MAGIC)

    def respond(self, request):
        check(set(request) == {'op', 'policy', 'context', 'nonce'} and
              request['op'] in OPS and request['policy'] == self.binding, 'request')
        ctx, nonce, op = request['context'], request['nonce'], request['op']
        check(g.valid_hash(nonce) and nonce not in self.seen and
              ctx['runId'] == self.policy['runId'] and type(ctx['epoch']) is int and
              ctx['epoch'] == self.policy['epoch'], 'request-identity')
        self.seen[nonce] = True
        if len(self.seen) > 4096:
            self.seen.popitem(last=False)
        expected = g.digest(g.encoded(request))
        if op == 'probe':
            check(ctx['route'] in ROUTES and g.valid_hash(ctx['probeId']), 'probe')
        if op == 'snapshot':
            check(ctx['stage'] in ('prestop', 'stopped') and g.valid_hash(ctx['challenge']),
                  'snapshot')
        start = wall_ms()
        envelope = self.collect(request)
        facts = envelope['facts']
        check(type(facts) is dict and envelope['request'] == expected and
              type(envelope['at']) is int and start <= envelope['at'] <= wall_ms()
              and wall_ms() - start < 12000, 'stale-collector')
        if op == 'guard':
            facts = self.barrier(ctx, facts)
        elif op == 'ci':
            check(ctx['target'] == self.policy['target'] and
                  type(ctx['requireMain']) is bool, 'ci-target')
            check_ci_evidence(facts, self.policy['target'], ctx['requireMain'])
        now = wall_ms()
        return self.sign(dict(request=expected, issued=now, expires=now+15000,
                              ok=True, facts=facts), PREFIX)


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(12)
            cred = self.request.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
            check(struct.unpack('3i', cred)[1] == 0, 'uid')
            raw = self.rfile.readline(g.CHUNK + 1)
            check(raw.endswith(b'\n') and len(raw) <= g.CHUNK, 'request-size')
            reply = self.server.witness.respond(json.loads(raw, object_pairs_hook=g.unique))
            data = g.encoded(reply) + b'\n'
            check(len(data) <= g.CHUNK, 'reply-size')
        except Exception:
            data = b'{"result":"BLOCKED"}\n'
        self.wfile.write(data)


def serve():
    check(sys.platform == 'linux' and os.geteuid() == 0, 'host')
    os.umask(0o077)
    for directory in (HOME, CONFIG, STATE, RUN):
        g.private_dir(directory)
    p = g.load(trusted(CONFIG / 'policy.json'))
    key = Ed25519PrivateKey.from_private_bytes(trusted(CONFIG / 'observer.key').read_bytes())
    check(key.public_key().public_bytes_raw() == trusted(CONFIG / 'observer.pub').read_bytes(),
          'issuer')
    witness = Witness(p, key, Collector(p), STATE)
    endpoint = RUN / 'observer.sock'
    with socketserver.UnixStreamServer(str(endpoint), Handler) as server:
        server.witness = witness
        try:
            server.serve_forever()
        finally:
            endpoint.unlink(missing_ok=True)


if __name__ == '__main__':
    try:
        serve()
    except Exception:
        sys.exit('BLOCKED: observer preflight or identity failed')
