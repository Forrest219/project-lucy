#!/usr/bin/env python3
"""Bounded real local MCP negative controls, with no config/data/ACL mutation."""
import copy
import hashlib
import json
from pathlib import Path
import re
import time
import driver as d
import live_client as m

BASE = Path('docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/boundary-negatives')
BASE.mkdir(parents=True, exist_ok=True)
OUT = BASE / 'readonly-controls.json'
if OUT.exists():
    raise SystemExit('Refuse overwrite')
prepared = json.loads((Path(__file__).parent / 'prepared-matrix.json').read_text())
secret = m.credentials()
private_values = [v for v in secret['tokens'].values()] + [secret.get('password', '')]
report = {'capturedAt': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'endpoint': m.MCP,
          'scope': 'local synthetic ORC profile; readonly MCP controls, no fault injection',
          'configurationModified': False, 'permissionsModified': False, 'databaseModified': False,
          'toolCallCount': 0, 'cases': []}


def save():
    encoded = json.dumps(report, ensure_ascii=False, indent=2)
    if any(len(v) >= 8 and v in encoded for v in private_values):
        raise RuntimeError('Private value detected in planned evidence; evidence not saved')
    OUT.write_text(encoded + '\n')


def call(client, tool, args):
    report['toolCallCount'] += 1
    if report['toolCallCount'] > 15:
        raise RuntimeError('Bounded MCP call budget exceeded')
    return client.tool(tool, args)


def record(key, response, checks, **extra):
    value = m.payload(response)
    entry = {'id': key, 'verdict': 'PASS' if all(checks.values()) else 'FAIL',
             'checks': checks, 'elapsedMs': response.get('ms'), 'response': m.sanitize(response), **extra}
    if response.get('transportError'):
        entry.update(verdict='BLOCKED', reason='Local transport unavailable')
    report['cases'].append(entry)
    save()
    print(json.dumps({'id': key, 'verdict': entry['verdict'], 'checks': checks,
                      'reason': value.get('incompleteReason')}, ensure_ascii=False), flush=True)
    return entry


def blocked(key, reason, **extra):
    report['cases'].append({'id': key, 'verdict': 'BLOCKED', 'reason': reason, **extra})
    save()


def no_rows(value):
    return not value.get('rows')


def denial_signature(response, expected):
    value = m.payload(response)
    text = json.dumps(m.sanitize(response), ensure_ascii=False).lower()
    return m.failed(response) and no_rows(value) and any(s in text for s in expected)


def row_cap(response):
    value = m.payload(response)
    return (response.get('body', {}).get('result', {}).get('_meta', {}).get('lucy', {})
            .get('answer_verifiability', {}).get('rowCap') or value.get('rowCap') or {})


def rows_array(value):
    headers = value.get('headers', [])
    return [[row.get(h) for h in headers] if isinstance(row, dict) else row for row in value.get('rows', [])]


main_case = next(c for c in prepared['cases'] if c['key'] == 'detail-api-golden/API-04')
main_args = copy.deepcopy(main_case['originalRequest'])
main_args['connectionId'] = 'orc-fixed'
route = main_case['sourceRoute']['boundary']
other_case = next(c for c in prepared['cases'] if c['key'] == 'detail-api-golden/API-09')
other_args = copy.deepcopy(other_case['originalRequest'])
other_args.update(connectionId='orc-fixed', limit=1)

# Read-only authoritative role metadata determines whether a column-ACL arm has
# an existing fixture. No role or exposure ledger is changed to manufacture it.
try:
    headers = m.admin_headers(secret)
    role_response = m.request(m.API + '/api/admin/roles/orc_uat_scoped', headers=headers)
    role = role_response.get('body', {}).get('data', {}).get('role', {})
    report['existingScopedRole'] = {'http': role_response['http'],
                                    'roleId': role.get('id', 'orc_uat_scoped'),
                                    'allow': m.sanitize(role.get('allow', {})),
                                    'deny': m.sanitize(role.get('deny', {}))}
    # The role contract has table/row selectors and no pre-existing column
    # restriction. Any detected column control is left explicit for inspection.
    keys = []
    def inspect(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if 'column' in key.lower() and child:
                    keys.append(key)
                inspect(child)
        elif isinstance(value, list):
            for child in value:
                inspect(child)
    inspect(role.get('allow', {})); inspect(role.get('deny', {}))
    blocked('COLUMN-ACL', 'No supported existing column-restricted identity was established; no role/exposure mutation allowed',
            observedColumnControlKeys=keys, roleMetadataHttp=role_response['http'])
except Exception as error:
    blocked('COLUMN-ACL', 'Existing column restriction could not be established read-only', errorType=type(error).__name__)

fixture_types = json.loads((d.SCALE / 'orbstack-hezhou-orc-detail/manifest/tables.json').read_text())
unsupported = [(t['name'], c['name'], c['type']) for t in fixture_types for c in t['columns']
               if re.match(r'^(float|double|binary|varbinary|array|map|struct)', c['type'], re.I)]
blocked('UNSUPPORTED-TYPE-FETCH', 'No existing FLOAT/DOUBLE, binary or complex-type ORC fixture in the declared target; no data/config mutation allowed',
        declaredMatchingFixtureCount=len(unsupported))

denied = m.Client(secret['tokens']['denied'], 'v042-readonly-denied')
scoped = m.Client(secret['tokens']['scoped'], 'v042-readonly-scoped')
interactive = m.Client(secret['tokens']['interactive'], 'lucy-integration')
integration = m.Client(secret['tokens']['integration'], 'chatgpt')
for label, client in [('scoped', scoped), ('interactive', interactive), ('integration', integration)]:
    begin = call(client, 'lucy_begin_question', {'question': 'Readonly ORC boundary controls for ' + label,
                                               'intentSummary': 'Verify existing authorization, caps and continuation isolation without modifying configuration'})
    report.setdefault('questionBegins', []).append({'identity': label, 'response': m.sanitize(begin)})

r = call(denied, 'lucy_query', main_args)
record('DENIED-IDENTITY', r, {'authorizedDataDenied': denial_signature(r, ['unknown_or_forbidden_connection', 'table_forbidden', 'access denied'])})

scoped_args = {**main_args, 'limit': 10000}
r = call(scoped, 'lucy_query', scoped_args)
v = m.payload(r)
compiled = dict(main_case['oracles']['boundary']['full'])
prefix, limit = compiled['sql'].rsplit(' LIMIT ', 1)
compiled['sql'] = prefix + " AND `group_id` = '0' LIMIT " + limit
gold = d.run_oracle(compiled, 19130)
comparison = d.compare_in_memory(rows_array(v), v.get('headers', []), gold['rows'], gold['headers'], route, full=True) if not m.failed(r) else {}
record('SCOPED-LEGAL-ROW-POLICY', r,
       {'successful': not m.failed(r), 'headersMatch': comparison.get('headersMatch', False),
        'samePredicateFullMultiset': comparison.get('fullMultisetEqual', False)},
       independentSql=compiled['sql'], comparison=comparison)

r = call(scoped, 'lucy_query', other_args)
record('SCOPED-OTHER-TABLE', r, {'otherTableDenied': denial_signature(r, ['table_forbidden', 'access denied'])})

for identity, client, expected_max, claimed_name in [
    ('interactive', interactive, 1000, 'lucy-integration'),
    ('integration', integration, 10000, 'chatgpt'),
]:
    r = call(client, 'lucy_query', {**main_args, 'limit': 20000})
    v = m.payload(r); cap = row_cap(r)
    expected_rows = min(1706, expected_max)
    record('CLIENTNAME-SPOOF-' + identity.upper(), r,
           {'successful': not m.failed(r), 'serverClassPreserved': cap.get('workloadClass') == identity,
            'serverMaxPreserved': cap.get('maxLimit') == expected_max,
            'actualRowCount': len(v.get('rows', [])) == expected_rows,
            'effectiveLimit': cap.get('effectiveLimit') == expected_max,
            'clampedDisclosed': cap.get('clamped') is True},
           actualIdentity=identity, claimedClientName=claimed_name, rowCap=cap)

two = next(t for t in fixture_types if t['name'] == 'dm_user_register_retain_d')
two_args = {'connectionId': 'orc-fixed', 'dimensions': [{'field': two['name'] + '.' + c['name']} for c in two['columns']],
            'filters': [{'field': two['name'] + '.stat_date', 'op': 'eq', 'value': '2026-12-08'},
                        {'field': two['name'] + '.days', 'op': 'eq', 'value': '1'}], 'limit': 100}
two_route = {'physicalParts': ['orc_fixture', 'hezhou_orc_fixed_v1', two['name']],
             'columnTypes': {c['name']: c['type'] for c in two['columns']}, 'partitionKeys': two['partitionKeys']}
r = call(integration, 'lucy_query', two_args); v = m.payload(r)
two_compiled = d.compile_sql(two_args, two_route, 'full'); gold = d.run_oracle(two_compiled, 19130)
comparison = d.compare_in_memory(rows_array(v), v.get('headers', []), gold['rows'], gold['headers'], two_route, full=True) if not m.failed(r) else {}
record('TWO-LEVEL-LEGAL-PREVIEW', r,
       {'successful': not m.failed(r), 'headersMatch': comparison.get('headersMatch', False),
        'fullMultisetMatch': comparison.get('fullMultisetEqual', False)},
       independentSql=two_compiled['sql'], comparison=comparison)
start_id = 'v042-readonly-two-' + str(time.time_ns())
r = call(integration, 'lucy_fetch_detail', {'action': 'start', 'clientRequestId': start_id,
                                         **{k: two_args[k] for k in ['connectionId', 'dimensions', 'filters']}})
v = m.payload(r)
record('TWO-LEVEL-FETCH-UNSUPPORTED', r,
       {'unsupportedExplicit': v.get('incompleteReason') == 'unsupported',
        'notComplete': v.get('complete') is False, 'noRows': no_rows(v)})

# Own short task; do not reference or cancel any root-owned task/token.
own_id = 'v042-readonly-owner-' + str(time.time_ns())
start = {'action': 'start', 'clientRequestId': own_id,
         **{k: main_args[k] for k in ['connectionId', 'dimensions', 'filters']}}
first_response = call(interactive, 'lucy_fetch_detail', start)
first = m.payload(first_response)
if first.get('resumeToken'):
    private_values.append(first['resumeToken'])
record('OWN-TASK-START', first_response,
       {'successful': not m.failed(first_response), 'firstBatch1000': len(first.get('rows', [])) == 1000,
        'continuationAvailable': bool(first.get('resumeToken')), 'notComplete': first.get('complete') is False})
token = first.get('resumeToken')
if token:
    r = call(integration, 'lucy_fetch_detail', {'action': 'continue', 'clientRequestId': own_id, 'resumeToken': token})
    v = m.payload(r)
    record('CROSS-IDENTITY-CONTINUE', r,
           {'authorizationRejected': v.get('incompleteReason') == 'authorization_changed' or denial_signature(r, ['forbidden', 'access denied']),
            'notComplete': v.get('complete') is not True, 'noRows': no_rows(v)})
    index = len(token) // 2
    tampered = token[:index] + ('A' if token[index] != 'A' else 'B') + token[index + 1:]
    private_values.append(tampered)
    r = call(interactive, 'lucy_fetch_detail', {'action': 'continue', 'clientRequestId': own_id, 'resumeToken': tampered})
    v = m.payload(r)
    record('TAMPERED-CONTINUE', r,
           {'invalidTokenRejected': v.get('incompleteReason') == 'authorization_changed' or denial_signature(r, ['invalid', 'forbidden', 'access denied', '取全参数无效']),
            'notComplete': v.get('complete') is not True, 'noRows': no_rows(v)})
    r = call(interactive, 'lucy_fetch_detail', {'action': 'continue', 'clientRequestId': own_id, 'resumeToken': token})
    v = m.payload(r)
    actual = rows_array(first) + rows_array(v)
    gold = d.run_oracle(main_case['oracles']['boundary']['full'], 19130)
    comparison = d.compare_in_memory(actual, v.get('headers', []), gold['rows'], gold['headers'], route, full=True) if not m.failed(r) else {}
    record('OWNER-STILL-COMPLETES', r,
           {'successful': not m.failed(r), 'complete': v.get('complete') is True,
            'cumulative1706': v.get('cumulativeRowCount') == 1706,
            'headersMatch': comparison.get('headersMatch', False), 'fullMultisetMatch': comparison.get('fullMultisetEqual', False)},
           comparison=comparison)
else:
    blocked('CROSS-IDENTITY-CONTINUE', 'Own initial task did not provide a continuation token')
    blocked('TAMPERED-CONTINUE', 'Own initial task did not provide a continuation token')
    blocked('OWNER-STILL-COMPLETES', 'Own initial task did not provide a continuation token')

report['counts'] = {kind: sum(c['verdict'] == kind for c in report['cases']) for kind in ['PASS', 'FAIL', 'BLOCKED']}
save()
print(json.dumps({'output': str(OUT), 'toolCallCount': report['toolCallCount'], 'counts': report['counts']}, ensure_ascii=False))
