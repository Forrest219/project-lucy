"""Exercise the exact offline CLI on synthetic records from a fresh directory."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

KIT = Path(__file__).resolve().parents[2] / '.cursor/skills/lucy-semantic-reviewer'


class GuardTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cwd = Path(tmp.name)
        self.files = json.loads((KIT / 'references/host-example.json').read_bytes())

    def invoke(self, stage=2, expected=2, raw=None, stream=None):
        for k, v in self.files.items():
            (self.cwd / k).write_text(json.dumps(v))
        if raw:
            (self.cwd / 'home').write_text(raw)
        args = ['plan', '--layer', 'home', 'home', '--layer', 'project', 'project']
        args.extend(['--probe', 'probe', '--audit', 'audit'][:2*stage])
        if stream is not None:
            args.extend(['--kimi-audit', 'stream'])
            (self.cwd / 'stream').write_text(''.join(json.dumps(v)+'\n' for v in stream))
        proc = subprocess.run([sys.executable, '-B', KIT / 'scripts/host_guard.py', *args],
                              cwd=self.cwd, capture_output=True, text=True)
        self.assertEqual(proc.returncode, expected, proc.stdout + proc.stderr)
        self.assertNotIn('private-marker', proc.stdout + proc.stderr)
        return json.loads(proc.stdout)['status']

    def test_stages(self):
        for stage, status in enumerate(['PROFILE_MATCH', 'PROBE_MATCH', 'TRACE_MATCH']):
            self.assertEqual(self.invoke(stage, 0), status)

    def test_invalid_config(self):
        for raw in ['{}', 'null', 'private-marker', '{"a":1,"a":2}',
                    '{"mcpServers":{},"mcpServers":{}}']:
            self.invoke(0, raw=raw)

    def test_mixed_or_missing(self):
        self.files['project'] = self.files['home']
        self.invoke(0)
        self.files['project'] = self.files['home'] = {'mcpServers': {}}
        self.invoke(0)
        self.files['plan']['layers'].append('extra')
        self.invoke(0)

    def test_target(self):
        target = self.files['home']['mcpServers']['store']
        target['url'] += '/wrong'
        self.invoke(0)
        for url in ['http://remote.invalid/mcp', 'https://private-marker@example.invalid/mcp',
                    'https://example.invalid/mcp?private-marker', 'https://x:0/mcp']:
            target['url'] = self.files['plan']['endpoint'] = url
            self.invoke(0)
        target['url'] = self.files['plan']['endpoint'] = 'https://example.invalid/mcp'
        target['headers'] = {'Authorization': 'private-marker'}
        self.invoke(0)

    def test_changed_profile_same_target(self):
        self.files['home'], self.files['project'] = self.files['project'], self.files['home']
        self.invoke(1)

    def test_probe(self):
        p = self.files['probe']
        for item, key, value in [(p, 'binding', ''), (p, 'active', ['store', 'other']),
                                 (p, 'listed', False), (p, 'initialized', False),
                                 (p, 'redirected', True), (p['context'], 'role', 'other'),
                                 (p['catalog'], 'complete', False), (p['catalog'], 'sources', []),
                                 (p['control'], 'rows', [[2, 35.51]]),
                                 (p['received'][0], 'http', 401)]:
            old = item[key]
            item[key] = value
            self.invoke(1)
            item[key] = old

    def test_trace(self):
        a = self.files['audit']
        for item, key, value in [(a, 'native', []), (a, 'answered', False),
                                 (a, 'otherTools', ['shell']), (a, 'received', []),
                                 (a['native'][0], 'connector', 'other'),
                                 (a['received'][0], 'connection', 'sales.main'),
                                 (a['received'][0], 'scopeOK', False),
                                 (a['received'][0], 'error', True)]:
            old = item[key]
            item[key] = value
            self.invoke()
            item[key] = old

    def test_stream_replay(self):
        a = self.files['audit']
        a['native'] *= 2
        self.invoke(expected=0)
        a['native'][1] = dict(a['native'][0], argsHash='a'*64)
        self.invoke()
        a['native'].pop()
        a['results'] *= 2
        self.invoke()
        a['results'].pop()
        a['received'][0]['argsHash'] = 'b'*64
        self.invoke()

    def test_kimi(self):
        args = {'connectionId': 'sales', 'measures': ['bills.count', 'bills.total']}
        name = 'mcp__store__data_query_run'

        def call(key, tool, params):
            fn = dict(name=tool, arguments=json.dumps(params))
            return dict(role='assistant', tool_calls=[dict(id=key, function=fn)])

        events = [call('s', 'select_tools', dict(names=[name])),
                  dict(role='tool', tool_call_id='s'),
                  call('call-1', name, args), dict(role='tool', tool_call_id='call-1'),
                  dict(role='assistant', content='private-marker')]
        self.invoke(expected=0, stream=events)
        self.invoke(stream=events[:-1])
        self.invoke(stream=events[:3] + events[4:])
        self.invoke(stream=[call('s', 'select_tools', dict(names=['mcp__other__data_query_run']))]
                    + events[1:])
        self.invoke(stream=events[:2] + [call('call-1', 'shell', {})] + events[3:])
        self.invoke(stream=events[:2] + [call('call-1', name, {})] + events[3:])

    def test_retry_and_limit(self):
        a = self.files['audit']
        a['results'] = [str(n) for n in range(15)]
        a['native'] = [dict(a['native'][0], id=n) for n in a['results']]
        a['received'] *= 15
        self.invoke(expected=0)
        a['received'][0] = dict(a['received'][0], error=True)
        self.assertEqual(self.invoke(expected=1), 'REVIEW')
        a['results'].append('extra')
        a['native'].append(dict(a['native'][0], id='extra'))
        a['received'].append(a['received'][0])
        self.invoke()


if __name__ == '__main__':
    unittest.main()
