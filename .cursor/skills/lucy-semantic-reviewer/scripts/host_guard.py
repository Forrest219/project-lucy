"""Offline check of an isolated host profile and paired host/relay observations."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit


TOOLS = {'data_' + s for s in ('catalog_list', 'schema_get', 'query_run',
                               'query_explain', 'session_begin', 'session_continue')}


class Block(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Block(reason)


def unique(pairs):
    require(len(pairs) == len(dict(pairs)), 'DUPLICATE_KEY')
    return dict(pairs)


def read(path):
    return json.loads(Path(path).read_bytes(), object_pairs_hook=unique)


def canonical(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(',', ':'))


def labels(values):
    return (type(values) is list and values and
            all(type(x) is str and x.strip() for x in values) and
            len(set(values)) == len(values))


def profile(plan, configs):
    context = plan['context']
    require(set(context) == {'host', 'instance', 'role', 'snapshot', 'run'} and
            all(type(s) is str and s.strip() for s in context.values()), 'CONTEXT')
    name, url = plan['connector'], plan['endpoint']
    require(re.fullmatch(r'[A-Za-z0-9_-]+', name), 'NAME')
    parts = urlsplit(url)
    require(re.fullmatch(r'https?://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9_-]+)*/mcp', url)
            and parts.hostname and (parts.port is None or parts.port > 0)
            and (parts.scheme == 'https' or parts.hostname == '127.0.0.1'), 'ENDPOINT')
    layers = plan['layers']
    require(labels(layers) and set(configs) == set(layers), 'LAYERS')
    found = []
    for layer in layers:
        cfg = configs[layer]
        require(set(cfg) == {'mcpServers'} and type(cfg['mcpServers']) is dict, 'CONFIG')
        found.extend(cfg['mcpServers'].items())
    require(len(found) == 1 and found[0][0] == name, 'CONNECTORS')
    require(found[0][1] in ({'url': url}, {'url': url, 'type': 'http'}), 'TARGET')
    require(labels(plan['sources']) and type(plan['connection']) is str
            and plan['connection'].strip() and type(plan['schema']) is str
            and plan['schema'].strip(), 'SCOPE')
    control = plan['control']
    require(labels(control['measures']) and len(control['rows']) == 1 and
            type(control['rows'][0]) is list and
            len(control['rows'][0]) == len(control['measures']) and
            all(type(x) in (int, float) for x in control['rows'][0]), 'CONTROL')
    return hashlib.sha256(canonical([plan, configs]).encode()).hexdigest()


def native_calls(proof):
    # A stream may emit the same call more than once. Never deduplicate by tool name.
    seen = {}
    for event in proof['native']:
        key = event['id']
        require(type(key) is str and key.strip() and
                re.fullmatch('[0-9a-f]{64}', event['argsHash']), 'CALL_ID')
        require(key not in seen or seen[key] == event, 'CONFLICTING_EVENT')
        seen[key] = event
    require(seen and labels(proof['results']) and set(proof['results']) == set(seen),
            'RESULT_IDS')
    return list(seen.values())


def compare(plan, proof, binding):
    require(proof['binding'] == binding and proof['context'] == plan['context'],
            'CHANGED_CONTEXT')
    require(proof['active'] == [plan['connector']] and proof['endpoint'] == plan['endpoint']
            and proof['initialized'] is True and proof['listed'] is True
            and proof['redirected'] is False and proof['otherTools'] == [], 'HOST')
    calls = native_calls(proof)
    require(all(
        c['connector'] == plan['connector'] and c['tool'] in TOOLS for c in calls), 'NATIVE')
    received = proof['received']
    require(type(received) is list and Counter((c['tool'], c['argsHash']) for c in calls) ==
            Counter((c['tool'], c['argsHash']) for c in received), 'TRACE')
    for c in received:
        require(c['http'] == 200 and type(c['error']) is bool and
                c['connection'] in (None, plan['connection']) and c['scopeOK'] is True,
                'ROUTE_OR_SCOPE')
        if c['tool'] in ('data_schema_get', 'data_query_run', 'data_query_explain'):
            require(c['connection'] == plan['connection'], 'CONNECTION')
    return received


def check(plan, configs, probe=None, audit=None):
    binding = profile(plan, configs)
    if probe is None:
        require(audit is None, 'NO_PROBE')
        return dict(status='PROFILE_MATCH', binding=binding)
    received = compare(plan, probe, binding)
    require(len(received) == 1 and received[0]['tool'] == 'data_catalog_list'
            and not received[0]['error'], 'PROBE_CALL')
    cat = probe['catalog']
    require(cat['connections'] == [plan['connection']] and cat['complete'] is True
            and cat['schema'] == plan['schema'] and labels(cat['sources'])
            and set(cat['sources']) == set(plan['sources']), 'CATALOG')
    require(canonical(probe['control']) == canonical(plan['control']), 'WRONG_AGGREGATE')
    if audit is None:
        return dict(status='PROBE_MATCH', binding=binding)
    calls = compare(plan, audit, binding)
    require(audit['answered'] is True and any(c['tool'] == 'data_query_run' and
            not c['error'] for c in calls), 'NO_QUERY_OR_ANSWER')
    require(len(calls) <= 15, 'OVER_BUDGET')
    errors = sum(c['error'] for c in calls)
    return dict(status='REVIEW' if errors else 'TRACE_MATCH', calls=len(calls), errors=errors)


def kimi_stream(proof, path, connector):
    """Derive native evidence from one Kimi CLI stream without exporting its content."""
    require(proof is not None and path, 'MISSING_STREAM')
    prefix = 'mcp__' + connector + '__'
    allowed = {prefix + name for name in TOOLS}
    native, selected, results = [], {}, []
    answered = False
    with Path(path).open(encoding='utf-8') as stream:
        for line in stream:
            row = json.loads(line, object_pairs_hook=unique)
            role = row['role']
            require(role in ('meta', 'assistant', 'tool'), 'STREAM_ROLE')
            if role == 'tool':
                results.append(row['tool_call_id'])
                answered = False
            if role != 'assistant':
                require(not row.get('tool_calls'), 'STREAM_ROLE')
                continue
            calls = row.get('tool_calls') or []
            answered = not calls and isinstance(row.get('content'), str) and bool(row['content'].strip())
            for event in calls:
                key, fn = event['id'], event['function']
                name = fn['name']
                args = json.loads(fn['arguments'], object_pairs_hook=unique)
                require(type(args) is dict, 'ARGUMENTS')
                if name == 'select_tools':
                    require(set(args) == {'names'} and labels(args['names'])
                            and set(args['names']) <= allowed and key not in selected, 'SELECTION')
                    selected[key] = True
                else:
                    require(name in allowed, 'UNEXPECTED_TOOL')
                    native.append(dict(id=key, connector=connector, tool=name[len(prefix):],
                                       argsHash=hashlib.sha256(canonical(args).encode()).hexdigest()))
    require(answered and labels(results) and set(selected) <= set(results)
            and not set(selected).intersection(c['id'] for c in native), 'INCOMPLETE_STREAM')
    facts = dict(native=native, results=[k for k in results if k not in selected])
    if 'answered' in proof:
        facts['answered'] = True
    require(all(k not in proof or proof[k] == v for k, v in facts.items()), 'STREAM_CONFLICT')
    return dict(proof, **facts)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('plan')
    cli.add_argument('--layer', nargs=2, action='append', required=True, metavar=('NAME', 'FILE'))
    cli.add_argument('--probe')
    cli.add_argument('--audit')
    cli.add_argument('--kimi-probe')
    cli.add_argument('--kimi-audit')
    args = cli.parse_args()
    try:
        configs = unique([(key, read(path)) for key, path in args.layer])
        plan = read(args.plan)
        probe = read(args.probe) if args.probe else None
        audit = read(args.audit) if args.audit else None
        require((not args.probe or type(probe) is dict) and
                (not args.audit or type(audit) is dict), 'MISSING_EVIDENCE')
        is_kimi = plan['context']['host'].lower().startswith('kimi')
        if args.kimi_probe or (is_kimi and args.probe):
            probe = kimi_stream(probe, args.kimi_probe, plan['connector'])
        if args.kimi_audit or (is_kimi and args.audit):
            audit = kimi_stream(audit, args.kimi_audit, plan['connector'])
        result = check(plan, configs, probe, audit)
    except Block as error:
        result = dict(status='BLOCK', reason=str(error))
    except (OSError, TypeError, ValueError, IndexError, KeyError, AttributeError, RecursionError):
        result = dict(status='BLOCK', reason='INVALID_INPUT')
    print(json.dumps(result))
    return {'BLOCK': 2, 'REVIEW': 1}.get(result['status'], 0)


if __name__ == '__main__':
    sys.exit(main())
