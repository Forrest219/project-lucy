#!/usr/bin/env python3
"""Offline frozen-input mapping and local-only independent oracle.

No MCP client, secret loader, container control, configuration writes or verdict
generation. Raw result values remain in memory; only shape and hashes may leave.
"""
import argparse
from collections import Counter
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
FROZEN = REPO / 'docs/qa/uat/suites/hive-partition-upgrade/v0.42-frozen-cases.json'
SCALE = Path.home() / 'Nutstore Files/WIP@坚果云/lucy-scale-init/targets'
FULL_IDS = {'API-04', 'API-05', 'API-07', 'API-13', 'API-19', 'API-20'}
IDENT = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()


def digest(value):
    return hashlib.sha256(json_bytes(value)).hexdigest()


def quote(value):
    if not IDENT.fullmatch(value):
        raise ValueError('Unsafe SQL identifier')
    return '`' + value + '`'


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, bool):
        return 'TRUE' if value else 'FALSE'
    if isinstance(value, (int, float, Decimal)):
        return str(value)
    return "'" + str(value).replace('\\', '\\\\').replace("'", "''") + "'"


def field_name(value):
    parts = value.split('.')
    if not all(IDENT.fullmatch(p) for p in parts):
        raise ValueError('Unsupported field syntax')
    return parts[-1]


def source_name(case, args):
    if args.get('sourceName'):
        return args['sourceName']
    fields = [d['field'] for d in args.get('dimensions', [])]
    if not fields:
        for measure in args.get('measures', []):
            fields += re.findall(r'([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)', measure.get('expr', ''))
    if fields:
        return fields[0].rsplit('.', 1)[0].split('.')[-1]
    raise ValueError('No source reference in frozen request')


def load_inputs(site_manifest=None, boundary_manifest=None):
    site_path = Path(site_manifest or SCALE / 'orbstack-customer-combination/manifest/site-current.json')
    boundary_path = Path(boundary_manifest or SCALE / 'orbstack-hezhou-orc-detail/manifest/tables.json')
    return (json.loads(FROZEN.read_text()), json.loads(site_path.read_text()),
            json.loads(boundary_path.read_text()), site_path, boundary_path)


def mappings(site, boundary, frozen):
    pairs = {}
    for group in frozen['groups']:
        for case in group['cases']:
            args = case.get('args', case.get('lucyArgs'))
            key = (args['connectionId'], source_name(case, args))
            if key in pairs:
                continue
            hits = [t for t in site['tables'] if t['connectionId'] == key[0] and t['sourceName'] == key[1]]
            if len(hits) != 1:
                raise ValueError('Missing or ambiguous manifest mapping: ' + '/'.join(key))
            table = hits[0]
            columns = table['columns'] + [c for c in table.get('partitions', [])
                                           if c['name'] not in {v['name'] for v in table['columns']}]
            catalog = {'hive-1': 'hive', 'hive-jd': 'hive_jd'}.get(key[0])
            physical = ([catalog] if catalog else []) + [table['schema'], table['table']]
            item = {
                'originalConnectionId': key[0], 'sourceName': key[1],
                'site': {'connectionId': key[0], 'physicalParts': physical,
                         'schema': table['schema'], 'format': table.get('format'),
                         'manifestStatus': table.get('status'), 'sourceState': table.get('sourceState'),
                         'columnTypes': {c['name']: c['physicalType'] for c in columns},
                         'partitionKeys': [c['name'] for c in table.get('partitions', [])],
                         'boundaryEquivalent': False},
            }
            candidates = [t for t in boundary if t['name'] == key[1]]
            if candidates:
                target = candidates[0]
                item['boundary'] = {
                    'connectionId': 'orc-fixed',
                    'physicalParts': ['orc_fixture', 'hezhou_orc_fixed_v1', key[1]],
                    'format': 'orc', 'columnTypes': {c['name']: c['type'] for c in target['columns']},
                    'partitionKeys': target['partitionKeys'],
                    'declaredSyntheticPartitionCounts': target['partitions'],
                    'requiresRuntimeBindingVerification': True,
                    'adaptation': 'Explicit synthetic boundary run; connection and physical route differ from original site',
                }
            else:
                item['boundary'] = None
            pairs[key] = item
    return pairs


def compile_where(filters):
    result = []
    for f in filters:
        if isinstance(f, str):
            match = re.fullmatch(r'([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)\s+IS\s+NULL', f, re.I)
            if not match:
                raise ValueError('Unsupported frozen filter expression')
            result.append(quote(field_name(match[1])) + ' IS NULL')
            continue
        column = quote(field_name(f['field']))
        op = f['op'].lower()
        value = f.get('values', f.get('value'))
        if op == 'eq':
            result.append(column + (' IS NULL' if value is None else ' = ' + literal(value)))
        elif op == 'in' and isinstance(value, list) and value:
            result.append(column + ' IN (' + ', '.join(literal(v) for v in value) + ')')
        elif op in ('is_null', 'isnull'):
            result.append(column + ' IS NULL')
        else:
            raise ValueError('Unsupported frozen filter operator')
    if not result:
        raise ValueError('Oracle requires the original bounded partition predicate')
    return ' AND '.join(result)


def compile_sql(args, mapping, scope='preview'):
    if not args.get('dimensions') and not args.get('measures'):
        return None
    dims = [field_name(d['field']) for d in args.get('dimensions', [])]
    select = [quote(d) for d in dims]
    headers = list(dims)
    for measure in args.get('measures', []):
        match = re.fullmatch(r'(count|max|sum|min|avg)\(([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)\)', measure['expr'], re.I)
        if not match:
            raise ValueError('Unsupported frozen measure expression')
        headers.append(measure['name'])
        select.append(match[1].upper() + '(' + quote(field_name(match[2])) + ') AS ' + quote(measure['name']))
    limit = 100001 if scope == 'full' else args.get('limit', 100)
    if not isinstance(limit, int) or not 1 <= limit <= 100001:
        raise ValueError('Invalid bounded oracle limit')
    sql = ('SELECT /*+ SET_VAR(query_timeout=20) */ ' + ', '.join(select) + ' FROM '
           + '.'.join(quote(p) for p in mapping['physicalParts']) + ' WHERE ' + compile_where(args.get('filters', [])))
    if args.get('measures') and dims:
        sql += ' GROUP BY ' + ', '.join(quote(d) for d in dims)
    return {'sql': sql + ' LIMIT ' + str(limit), 'headers': headers, 'guardLimit': limit,
            'scope': scope, 'unorderedPreview': not args.get('orderBy'),
            'aggregateDiagnostic': bool(args.get('measures'))}


def planned_cases(frozen, routes):
    cases = []
    for group in frozen['groups']:
        for case in group['cases']:
            args = case.get('args', case.get('lucyArgs'))
            route = routes[(args['connectionId'], source_name(case, args))]
            row = {'key': group['key'] + '/' + case['id'], 'frozenObjectSha256': digest(case),
                   'tool': case.get('tool', 'lucy_query'), 'originalRequest': args,
                   'originalSession': case.get('session'), 'originalKind': case.get('kind'),
                   'sourceRoute': route, 'oracles': {}}
            for profile in ('site', 'boundary'):
                if route[profile] is not None:
                    row['oracles'][profile] = {scope: compile_sql(args, route[profile], scope)
                                               for scope in ('preview', 'full')}
            if group['key'] == 'detail-api-golden' and case['id'] in FULL_IDS:
                row['fetchExtension'] = {
                    'separateFromOriginalQuery': True,
                    'originalBase': {k: args[k] for k in ('connectionId', 'dimensions', 'filters') if k in args},
                    'requiredAssertions': ['headers', 'actualBatchArrayLength', 'cumulativeCount',
                                           'perPartitionCount', 'nullCount', 'duplicateMultiplicity',
                                           'fullMultiset', 'completeTerminalState', 'replaySameBatch'],
                }
            cases.append(row)
    return cases


def normalize(value, physical_type):
    if value is None:
        return ['null']
    kind = (physical_type or '').lower()
    if kind in ('date', 'datev2'):
        text = str(value)
        match = re.fullmatch(r'(\d{4}-\d{2}-\d{2})(?:(?:T| )00:00:00(?:\.0+)?Z?)?', text)
        if match:
            return ['date', match[1]]
    if re.match(r'^(?:tinyint|smallint|int|integer|bigint|largeint|decimal|numeric|float|double)', kind):
        number = Decimal(str(value))
        if not number.is_finite():
            return ['number', str(number)]
        return ['number', format(number.normalize(), 'f') if number else '0']
    if kind.startswith(('boolean', 'bool')):
        return ['boolean', value in (True, 1, '1', 'true', 'TRUE')]
    if isinstance(value, (dict, list)):
        return ['complex', value]
    return ['string', str(value)]


def canonical_rows(rows, headers, column_types):
    if not all(isinstance(row, list) and len(row) == len(headers) for row in rows):
        raise ValueError('Result row width does not match headers')
    return [json_bytes([normalize(v, column_types.get(field_name(h))) for h, v in zip(headers, row)]).decode()
            for row in rows]


def summarize(rows, headers, mapping):
    values = canonical_rows(rows, headers, mapping['columnTypes'])
    names = [field_name(h) for h in headers]
    partitions = [k for k in mapping['partitionKeys'] if k in names]
    return {'rowCount': len(rows), 'columnCount': len(headers), 'headers': headers,
            'rowWidthsValid': True, 'canonicalization': 'typed-cell-v2/date-wire-normalized/null-distinct/duplicate-preserving',
            'multisetSha256': hashlib.sha256('\n'.join(sorted(values)).encode()).hexdigest(),
            'duplicateRows': len(values) - len(set(values)),
            'nullCounts': {name: sum(row[i] is None for row in rows) for i, name in enumerate(names)},
            'partitionCounts': dict(Counter('/'.join(str(row[names.index(k)]) for k in partitions) for row in rows)) if partitions else None,
            'rawRowsPersisted': False}


def compare_in_memory(actual_rows, actual_headers, oracle_rows, oracle_headers, mapping, full=False):
    """Call before discarding private in-memory values; hashes alone cannot prove membership."""
    a = Counter(canonical_rows(actual_rows, actual_headers, mapping['columnTypes']))
    o = Counter(canonical_rows(oracle_rows, oracle_headers, mapping['columnTypes']))
    return {'headersMatch': [field_name(x) for x in actual_headers] == [field_name(x) for x in oracle_headers],
            'actualIsOracleMultisetSubset': not bool(a - o),
            'fullMultisetEqual': a == o if full else None,
            'actualSummary': summarize(actual_rows, actual_headers, mapping),
            'oracleSummary': summarize(oracle_rows, oracle_headers, mapping)}


def run_oracle(compiled, port):
    """Returns private rows for immediate comparison. Do not print/persist this dict."""
    started = time.monotonic()
    env = dict(os.environ, LUCY_LOCAL_DORIS_PORT=str(port))
    process = subprocess.run(['node', str(HERE / 'local_oracle.cjs')],
                             input=compiled['sql'].encode(), capture_output=True, env=env, timeout=35)
    if process.returncode:
        try:
            detail = json.loads(process.stderr)
        except (ValueError, UnicodeDecodeError):
            detail = {'transportReturnCode': process.returncode, 'diagnosticUnavailable': True}
        raise RuntimeError('Local oracle failed: ' + json.dumps(detail, ensure_ascii=False))
    result = json.loads(process.stdout)
    result['elapsedMs'] = round((time.monotonic() - started) * 1000, 2)
    result['guardLimitReached'] = len(result['rows']) == compiled['guardLimit']
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['prepare', 'oracle'])
    parser.add_argument('--site-manifest', type=Path)
    parser.add_argument('--boundary-manifest', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--case', dest='case_key')
    parser.add_argument('--profile', choices=['site', 'boundary'], default='site')
    parser.add_argument('--scope', choices=['preview', 'full'], default='preview')
    parser.add_argument('--doris-port', type=int, default=19130)
    args = parser.parse_args()
    if args.out.exists():
        raise SystemExit('Refusing to overwrite an existing receipt')
    frozen, site, boundary, site_path, boundary_path = load_inputs(args.site_manifest, args.boundary_manifest)
    routes = mappings(site, boundary, frozen)
    cases = planned_cases(frozen, routes)
    if args.action == 'prepare':
        output = {'purpose': 'Prepared mappings and independent SQL inputs; no MCP/DB calls executed, no verdicts',
                  'frozenSha256': hashlib.sha256(FROZEN.read_bytes()).hexdigest(),
                  'sourceManifestSha256': {'site': hashlib.sha256(site_path.read_bytes()).hexdigest(),
                                           'boundary': hashlib.sha256(boundary_path.read_bytes()).hexdigest()},
                  'counts': {g['key']: len(g['cases']) for g in frozen['groups']},
                  'originalCaseCount': len(cases), 'routes': list(routes.values()), 'cases': cases}
    else:
        selected = [c for c in cases if c['key'] == args.case_key]
        if len(selected) != 1:
            raise SystemExit('Select one exact --case group/id')
        case = selected[0]
        compiled = case['oracles'].get(args.profile, {}).get(args.scope)
        if compiled is None:
            raise SystemExit('No applicable row oracle for selected case/profile')
        result = run_oracle(compiled, args.doris_port)
        output = {'case': case['key'], 'profile': args.profile, 'scope': args.scope,
                  'sql': compiled['sql'], 'localEndpoint': '127.0.0.1:' + str(args.doris_port),
                  'elapsedMs': result['elapsedMs'], 'guardLimitReached': result['guardLimitReached'],
                  'headersMatchCompiledProjection': result['headers'] == compiled['headers'],
                  'wireTypes': result['wireTypes'],
                  'summary': summarize(result['rows'], result['headers'], case['sourceRoute'][args.profile]),
                  'testVerdict': 'NOT_EVALUATED', 'mcpExecuted': False}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'output': str(args.out), 'action': args.action,
                      'casesPrepared': len(cases), 'mcpExecuted': False}, ensure_ascii=False))


if __name__ == '__main__':
    main()
