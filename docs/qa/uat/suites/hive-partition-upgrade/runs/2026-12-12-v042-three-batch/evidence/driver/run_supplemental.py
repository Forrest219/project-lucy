#!/usr/bin/env python3
"""Explicit supplemental MCP arms; localhost only, credentials/rows stay in memory.

This file is prepared for the root agent to execute after raw site import. It
never changes roles, configuration, data, containers, or original result files.
"""
import argparse
import copy
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

import driver as d
import live_client as m

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
INCIDENT = REPO / 'docs/qa/uat/suites/hive-partition-upgrade/v0.42-original-incident-inputs.json'
SITE = Path.home() / 'Nutstore Files/WIP@坚果云/lucy-uat-mj/20-datasets/multi-connection-combination/manifest/site-current.json'
MYSQL_READER = Path.home() / 'Library/Application Support/lucy-scale-init/private/customer-combination-v1/mysql-reader'
SECTIONS = ['limits', 'sentinels', 'fe-companions', 'dqc']
ROW_KEYS = {'rows', 'resultRows', 'sampleRows', 'aggregateResults', 'records', 'dataRows'}

# This transport cannot take a caller-selected endpoint or credential path.
MYSQL_JS = r"""
const fs=require('fs'),path=require('path'),os=require('os');
(async()=>{
 const sql=fs.readFileSync(0,'utf8').trim();
 if(!/^SELECT\b/i.test(sql)||/;|\b(?:INTO|OUTFILE|DUMPFILE|LOAD_FILE|SLEEP|BENCHMARK)\b/i.test(sql))throw Error('Only one bounded SELECT accepted');
 const mysql=require(path.join(process.cwd(),'webui/node_modules/mysql2/promise'));
 const file=path.join(os.homedir(),'Library/Application Support/lucy-scale-init/private/customer-combination-v1/mysql-reader');
 const password=fs.readFileSync(file,'utf8').trim();
 const c=await mysql.createConnection({host:'127.0.0.1',port:19136,user:'combination_reader',password,
   connectTimeout:5000,rowsAsArray:true,supportBigNumbers:true,bigNumberStrings:true,dateStrings:true,multipleStatements:false});
 try{const[rows,fields]=await c.query({sql,timeout:25000});process.stdout.write(JSON.stringify({rows,headers:fields.map(f=>f.name),wireTypes:fields.map(f=>({name:f.name,type:f.columnType,decimals:f.decimals}))}));}finally{await c.end();}
})().catch(e=>{process.stderr.write(JSON.stringify({code:e.code||'LOCAL_MYSQL_ORACLE_ERROR',errno:e.errno??null,sqlState:e.sqlState??null,errorType:e.name}));process.exitCode=1});
"""


def utc():
    return datetime.now(timezone.utc).isoformat()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scrubber(secret):
    """Keep the whole JSON receipt structure while replacing rows and secrets."""
    private = []

    def collect(value, key=''):
        if isinstance(value, dict):
            for k, v in value.items():
                collect(v, k)
        elif isinstance(value, list):
            for v in value:
                collect(v, key)
        elif isinstance(value, str) and ('token' in key.lower() or 'password' in key.lower() or key in ['interactive', 'integration']):
            if value:
                private.append(value)
    collect(secret)

    def text(value):
        for value_to_hide in private:
            value = value.replace(value_to_hide, '[REDACTED]')
        return value

    def clean(value, key=''):
        if isinstance(value, dict):
            out = {}
            for k, v in value.items():
                lower = k.lower()
                if k == 'headers' and not isinstance(v, list):
                    continue  # urllib HTTPMessage may contain cookies; never persist it.
                if any(part in lower for part in ['authorization', 'cookie', 'password', 'sessionid', 'session-id']) and not lower.endswith('sha256'):
                    out[k] = '[REDACTED]'
                elif 'token' in lower and not lower.endswith('sha256'):
                    out[k + 'Sha256'] = d.digest(v) if v else None
                elif isinstance(v, list) and (k in ROW_KEYS or k in ['data', 'results'] and any(isinstance(r, (list, dict)) for r in v)):
                    out[k + 'Summary'] = {'actualArrayLength': len(v), 'sha256': d.digest(v), 'rawValuesPersisted': False}
                elif k == 'text' and isinstance(v, str):
                    try:
                        out[k] = json.dumps(clean(json.loads(v)), ensure_ascii=False)
                    except ValueError:
                        # Non-JSON content can be a rendered table or credential-bearing error.
                        out[k + 'Summary'] = {'length': len(v), 'sha256': hashlib.sha256(v.encode()).hexdigest(), 'nonJsonTextOmitted': True}
                else:
                    out[k] = clean(v, k)
            return out
        if isinstance(value, list):
            return [clean(v, key) for v in value]
        return text(value) if isinstance(value, str) else value
    return clean


def walk_objects(value, depth=0):
    if depth > 12:
        return
    if isinstance(value, dict):
        yield value
        for key, child in value.items():
            if key not in ROW_KEYS:
                yield from walk_objects(child, depth + 1)
    elif isinstance(value, list):
        for child in value:
            yield from walk_objects(child, depth + 1)
    elif isinstance(value, str) and value.lstrip().startswith(('{', '[')):
        try:
            yield from walk_objects(json.loads(value), depth + 1)
        except ValueError:
            pass


def row_caps(response):
    found, seen = [], set()
    for obj in walk_objects(response):
        if isinstance(obj.get('rowCap'), dict):
            cap = obj['rowCap']
            key = d.digest(cap)
            if key not in seen:
                found.append(copy.deepcopy(cap))
                seen.add(key)
    return found


def generated_sql(response):
    found, seen = [], set()
    for obj in walk_objects(response):
        for key, value in obj.items():
            if 'sql' not in key.lower() or not isinstance(value, str) or not re.search(r'\b(?:SELECT|WITH)\b', value, re.I):
                continue
            if value not in seen:
                limits = re.findall(r'\bLIMIT\s+(\d+)(?:\s*,\s*(\d+))?', value, re.I)
                found.append({'field': key, 'sql': value,
                              'lastLiteralLimit': int(limits[-1][1] or limits[-1][0]) if limits else None})
                seen.add(value)
    return found


def route_for(args, manifest):
    source = d.source_name({}, args)
    hits = [t for t in manifest['tables'] if t['connectionId'] == args['connectionId'] and t['sourceName'] == source]
    if len(hits) != 1:
        raise ValueError('Missing or ambiguous local manifest route')
    table = hits[0]
    catalog = {'hive-1': 'hive', 'hive-jd': 'hive_jd'}.get(args['connectionId'])
    parts = ([catalog] if catalog else []) + [table['schema'], table['table']]
    if args['connectionId'] in ['hive-1', 'hive-jd', 'doris-main']:
        transport, endpoint = 'doris', '127.0.0.1:19130'
    else:
        transport, endpoint = 'mysql', '127.0.0.1:19136'
    columns = table['columns'] + table.get('partitions', [])
    types = {c['name']: c['physicalType'] for c in columns}
    for measure in args.get('measures', []):
        if measure['expr'].lower().startswith('count('):
            types[measure['name']] = 'bigint'
    return {'physicalParts': parts, 'columnTypes': types,
            'partitionKeys': [c['name'] for c in table.get('partitions', [])],
            'format': table.get('format'), 'manifestStatus': table.get('status'),
            'sourceState': table.get('sourceState'), 'transport': transport, 'localEndpoint': endpoint}


def oracle(compiled, route):
    if route['transport'] == 'doris':
        return d.run_oracle(compiled, 19130)
    began = time.monotonic()
    p = subprocess.run(['node', '-e', MYSQL_JS], input=compiled['sql'].encode(), capture_output=True, cwd=REPO, timeout=35)
    if p.returncode:
        try:
            detail = json.loads(p.stderr)
        except ValueError:
            detail = {'code': 'LOCAL_MYSQL_ORACLE_ERROR', 'transportReturnCode': p.returncode}
        raise RuntimeError(json.dumps(detail))
    result = json.loads(p.stdout)
    result.update(elapsedMs=round((time.monotonic() - began) * 1000, 2),
                  guardLimitReached=len(result['rows']) == compiled['guardLimit'])
    return result


def tasks(inputs, frozen, identity):
    result = []
    for original in inputs['limitMatrix']['arms']:
        summary = original['argsSummary']
        args = copy.deepcopy(summary)
        dates, filters = original['filterDatesFromGeneratedSql'], []
        for item in summary['filters']['items']:
            if item['valueCount'] != len(dates) or item['op'] not in ['eq', 'in']:
                raise ValueError('Frozen filter reconstruction is not unambiguous')
            filters.append({'field': item['field'], 'op': item['op'], 'value': dates[0] if item['op'] == 'eq' else dates})
        args['filters'] = filters
        for kind in ['interactive', 'integration']:
            result.append({'section': 'limits', 'id': 'RG42-19/' + original['auditId'] + '/' + kind,
                           'identity': kind, 'tool': 'lucy_query', 'request': copy.deepcopy(args),
                           'originalInput': original, 'originalInputKind': 'argsSummary',
                           'derivedDifferences': ['Reconstructed structured filters from frozen generated-SQL dates; original summary is not a complete request',
                                                  'Local site connection route replaces the customer physical endpoint'],
                           'exactOriginalReplay': False})
    for original in inputs['crossConnectionSentinels']['arms']:
        for tool in ['lucy_explain_query', 'lucy_query']:
            result.append({'section': 'sentinels', 'id': 'RG42-20/' + original['args']['connectionId'] + '/' + tool,
                           'identity': identity, 'tool': tool, 'request': copy.deepcopy(original['args']),
                           'originalInput': original, 'exactOriginalArguments': True,
                           'derivedDifferences': ([] if tool == original['tool'] else ['Additional actual lucy_query with original explain arguments; original explain result remains separate']) +
                                                 ['Local site physical route and synthetic data differ from customer environment']})
    cases = {g['key'] + '/' + c['id']: c for g in frozen['groups'] for c in g['cases']}
    for case_id in ['FE-04', 'FE-08', 'FE-09', 'FE-07']:
        original = cases['hive-regression/' + case_id]
        args = copy.deepcopy(original['args'])
        differences = ['Additional actual query; original frozen result file is not changed']
        if case_id == 'FE-07':
            for dimension in args['dimensions']:
                dimension['field'] = '.'.join(dimension['field'].split('.')[-2:])
            for item in args['filters']:
                item['field'] = '.'.join(item['field'].split('.')[-2:])
            differences.append('Explicit short-name companion for schema-qualified FE-07; this derived query cannot replace the original qualified request')
        result.append({'section': 'fe-companions', 'id': case_id + '/actual-query-companion',
                       'identity': identity, 'tool': 'lucy_query', 'request': args,
                       'originalInput': original, 'derivedDifferences': differences,
                       'exactOriginalArguments': case_id != 'FE-07'})
    for audit, api, label in [('221380', 'API-19', 'inner-page-stock'), ('221381', 'API-20', 'video-stock'),
                              ('207929', 'API-15', 'registration-ods'), ('212700', 'API-16', 'click-ods')]:
        original = cases['detail-api-golden/' + api]
        source, partition = original['source'], original['partitionField']
        args = {'connectionId': original['connectionId'],
                'measures': [{'expr': 'count(' + source + '.' + partition + ')', 'name': 'dqc_partition_row_count'}],
                'filters': copy.deepcopy(original['lucyArgs']['filters']), 'limit': 1}
        for repetition in range(1, 4):
            result.append({'section': 'dqc', 'id': 'DQC/' + audit + '/fresh-' + str(repetition),
                           'identity': identity, 'tool': 'lucy_query', 'request': copy.deepcopy(args),
                           'historicalAuditId': audit, 'historicalShape': label, 'repetition': repetition,
                           'freshSessionFirstBusinessToolCallRequired': True,
                           'originalInput': {'historicalAuditId': audit, 'frozenDateDonor': original},
                           'exactOriginalReplay': False,
                           'derivedDifferences': ['Historical dates/full arguments were not preserved; uses API ' + api + ' frozen partition filters',
                                                  'Constructed count(partition) alias dqc_partition_row_count, limit=1; same-shape sample only',
                                                  'Each repetition creates a new MCP session; small local synthetic data cannot prove historical Timeout fixed']})
    return result


def real_rows(value):
    rows = value.get('rows')
    headers = value.get('headers', [])
    if not isinstance(rows, list) or not isinstance(headers, list) or not all(isinstance(h, str) for h in headers):
        return None, headers
    if any(isinstance(row, dict) and any(header not in row for header in headers) for row in rows):
        raise ValueError('Dictionary row is missing a requested result header; missing is not NULL')
    return [[r.get(h) for h in headers] if isinstance(r, dict) else r for r in rows], headers


def execute(task, secret, clean, manifest, policy):
    entry = copy.deepcopy(task)
    entry.update(startedAt=utc(), releaseVerdict='NOT_EVALUATED', rawRowsPersisted=False)
    client = m.Client(secret['tokens'][task['identity']], 'v042-supplemental-' + task['identity'])
    entry['initialize'] = clean(client.handshake)
    entry['initializeSucceeded'] = not m.failed(client.handshake)
    entry['serverSessionIdIssued'] = bool(client.session)
    entry['serverSessionIdSha256'] = hashlib.sha256(client.session.encode()).hexdigest() if client.session else None
    # No tools/list, begin_question, catalog/read-source precedes this call. For
    # DQC this is therefore the first business tool in every new session.
    entry['businessToolOrdinal'] = 1
    response = client.tool(task['tool'], task['request'])
    value = m.payload(response)
    try:
        rows, headers = real_rows(value)
    except ValueError as error:
        rows, headers = None, value.get('headers', [])
        entry['rowNormalizationError'] = str(error)
    caps = row_caps(response)
    body = response.get('body', {})
    entry.update(response=clean(response), http=response.get('http'),
                 isError=body.get('result', {}).get('isError'),
                 jsonRpcError=clean(body.get('error')), transportError=response.get('transportError'),
                 mcpElapsedMs=response.get('ms'), actualRowsArrayPresent=isinstance(value.get('rows'), list),
                 actualRowsArrayCount=len(value['rows']) if isinstance(value.get('rows'), list) else None,
                 normalizedRowsAvailable=rows is not None,
                 rowCaps=clean(caps), executed=value.get('executed'), executionMode=value.get('executionMode'))
    entry['generatedSqlEvidence'] = clean(generated_sql(response))
    if task['tool'] == 'lucy_explain_query':
        entry['planOnlyProven'] = value.get('executed') is False and value.get('executionMode') == 'plan_only' and not isinstance(value.get('rows'), list)
        entry['planningAvailable'] = value.get('detailPlanning', {}).get('available') is True
        entry['verdict'] = 'PASS' if entry['initializeSucceeded'] and not m.failed(response) and entry['planOnlyProven'] and entry['planningAvailable'] else 'FAIL'
        entry['verdictScope'] = 'Planning and non-execution only; no data PASS'
        return entry
    try:
        route = route_for(task['request'], manifest)
        compiled = d.compile_sql(task['request'], route, 'full')
        entry.update(oracleRoute=route, oracleSql=compiled['sql'])
        gold = oracle(compiled, route)
        entry.update(oracleElapsedMs=gold['elapsedMs'], oracleGuardLimitReached=gold['guardLimitReached'],
                     oracleSummary=d.summarize(gold['rows'], gold['headers'], route), oracleWireTypes=gold['wireTypes'])
        cap = next((v for v in caps if 'effectiveLimit' in v), None)
        expected_max = policy[task['identity']]
        requested = task['request'].get('limit')
        expected_limit = min(expected_max, requested if isinstance(requested, int) else policy['default'])
        entry['expectedPolicy'] = {'workloadClass': task['identity'], 'defaultLimit': policy['default'], 'maxLimit': expected_max,
                                   'requestedLimit': requested, 'effectiveLimit': expected_limit}
        upstream_truncated = any(obj.get('truncated') is True for obj in walk_objects(value))
        expected_more = upstream_truncated or len(rows) >= expected_limit if rows is not None else None
        expected_clamped = isinstance(requested, (int, float)) and requested > expected_limit
        entry['rowCapCarriersAgree'] = len(caps) == 1
        entry['expectedRowCapFlags'] = {'clamped': expected_clamped, 'mayHaveMore': expected_more,
                                       'upstreamTruncatedObserved': upstream_truncated}
        entry['rowCapContractMatch'] = bool(cap and entry['rowCapCarriersAgree'] and cap.get('workloadClass') == task['identity'] and cap.get('maxLimit') == expected_max and
                                            cap.get('requestedLimit') == requested and cap.get('effectiveLimit') == expected_limit and
                                            cap.get('returnedRows') == (len(rows) if rows is not None else None) and
                                            cap.get('clamped') is expected_clamped and cap.get('mayHaveMore') is expected_more)
        entry['expectedActualRows'] = min(len(gold['rows']), expected_limit)
        if task['section'] == 'limits':
            entry['sqlLimitMatchesExpectedEffectiveLimit'] = any(v['lastLiteralLimit'] == expected_limit for v in entry['generatedSqlEvidence'])
            entry['limitEnforcementRepresentative'] = len(gold['rows']) > expected_limit
            entry['globalVsPerPartitionLimitProven'] = False
            entry['representativenessGap'] = 'When the local aggregate is below the cap, disclosure/SQL can be checked but actual cutoff and global-vs-partition behavior are not proved.'
        if rows is not None:
            full = len(gold['rows']) <= expected_limit
            comparison = d.compare_in_memory(rows, headers, gold['rows'], gold['headers'], route, full=full)
            entry['comparison'] = comparison
            correct = comparison['headersMatch'] and comparison['actualIsOracleMultisetSubset'] and len(rows) == entry['expectedActualRows']
            if task['section'] == 'dqc':
                # COUNT result is one numeric cell. No count cell or raw row is persisted.
                entry['countValueEqualsIndependentSelect'] = bool(len(rows) == 1 and len(headers) == 1 and comparison.get('fullMultisetEqual'))
                correct = correct and entry['countValueEqualsIndependentSelect']
            entry['verdict'] = 'PASS' if entry['initializeSucceeded'] and not m.failed(response) and correct and entry['rowCapContractMatch'] and not gold['guardLimitReached'] else 'FAIL'
            if task['section'] == 'limits' and entry['verdict'] == 'PASS' and not entry['sqlLimitMatchesExpectedEffectiveLimit']:
                entry.update(verdict='BLOCKED', reason='No generated-SQL evidence proving the expected effective LIMIT; data equality alone is insufficient')
        else:
            entry.update(verdict='FAIL', reason='MCP response has no actual rows array')
        entry['verdictScope'] = 'Local synthetic query and independent oracle; no customer representativeness or release approval inferred'
        del gold
    except Exception as error:
        entry.update(verdict='FAIL' if m.failed(response) else 'BLOCKED', oracleError=clean({'type': type(error).__name__, 'message': str(error)[:2500]}),
                     reason='No data PASS without independent same-endpoint oracle comparison')
    return entry


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--out', type=Path, required=True)
    p.add_argument('--identity', choices=['interactive', 'integration'], default='interactive', help='Sentinels/companions/DQC; limits always execute both identities')
    p.add_argument('--sections', default=','.join(SECTIONS))
    p.add_argument('--site-manifest', type=Path, default=SITE)
    p.add_argument('--interactive-max', type=int, default=1000)
    p.add_argument('--integration-max', type=int, default=10000)
    p.add_argument('--default-limit', type=int, default=100)
    p.add_argument('--plan-only', action='store_true', help='Write input plan only; no credentials, MCP, SQL, or container reads')
    args = p.parse_args()
    selected = args.sections.split(',')
    if not selected or any(s not in SECTIONS for s in selected):
        raise SystemExit('Unknown section')
    if args.out.exists():
        raise SystemExit('Refusing to overwrite an existing report')
    if m.API != 'http://127.0.0.1:55206' or m.MCP != 'http://127.0.0.1:57921/mcp':
        raise SystemExit('Candidate endpoint drift; inspect before execution')
    if min(args.interactive_max, args.integration_max, args.default_limit) < 1:
        raise SystemExit('Invalid expected limit policy')
    inputs, frozen = json.loads(INCIDENT.read_text()), json.loads(d.FROZEN.read_text())
    planned = [t for t in tasks(inputs, frozen, args.identity) if t['section'] in selected]
    report = {'startedAt': utc(), 'mode': 'PLAN_ONLY' if args.plan_only else 'EXECUTION',
              'candidate': {'api': m.API, 'mcp': m.MCP, 'container': m.CONTAINER},
              'scope': 'Explicit supplemental legs, separate from the original 47 result slots',
              'releaseVerdict': 'NOT_EVALUATED', 'rawRowsPersisted': False,
              'inputSha256': {str(INCIDENT.relative_to(REPO)): sha(INCIDENT), str(d.FROZEN.relative_to(REPO)): sha(d.FROZEN),
                              str(Path(__file__).relative_to(REPO)): sha(Path(__file__)), 'driver.py': sha(HERE / 'driver.py'), 'live_client.py': sha(HERE / 'live_client.py')},
              'expectedArmCount': len(planned), 'sectionCounts': {s: sum(t['section'] == s for t in planned) for s in selected}, 'cases': []}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open('x') as f:
        f.write(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    if args.plan_only:
        report.update(tasks=planned, completedAt=utc())
    else:
        secret = m.credentials()
        clean = scrubber(secret)
        manifest = json.loads(args.site_manifest.read_text())
        report.update(siteManifestPath=str(args.site_manifest), siteManifestSha256=sha(args.site_manifest),
                      version=clean(m.request(m.API + '/api/version')),
                      mysqlOracle={'endpoint': '127.0.0.1:19136', 'credentialFile': str(MYSQL_READER), 'account': 'combination_reader'})
        policy = {'interactive': args.interactive_max, 'integration': args.integration_max, 'default': args.default_limit}
        for task in planned:
            try:
                entry = execute(task, secret, clean, manifest, policy)
            except Exception as error:
                entry = {**copy.deepcopy(task), 'verdict': 'BLOCKED', 'releaseVerdict': 'NOT_EVALUATED',
                         'error': clean({'type': type(error).__name__, 'message': str(error)[:1500]})}
            report['cases'].append(entry)
            args.out.write_text(json.dumps(clean(report), ensure_ascii=False, indent=2) + '\n')
            print(json.dumps({'id': task['id'], 'verdict': entry['verdict'], 'http': entry.get('http'),
                              'actualArrayCount': entry.get('actualRowsArrayCount'), 'mcpMs': entry.get('mcpElapsedMs')}, ensure_ascii=False), flush=True)
        report['completedAt'] = utc()
        report = clean(report)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'out': str(args.out), 'mode': report['mode'], 'expectedArms': len(planned), 'completedArms': len(report['cases'])}, ensure_ascii=False))


if __name__ == '__main__':
    main()
