#!/usr/bin/env python3
"""Serial local-only site oracle receipts. Raw rows never leave memory."""
from datetime import datetime, timezone
from pathlib import Path
import copy
import hashlib
import importlib.util
import json
import time

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
DEST = REPO / 'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/site-oracles'
MATRIX = HERE / 'prepared-matrix.json'
spec = importlib.util.spec_from_file_location('site_oracle_driver', HERE / 'driver.py')
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)


def utc():
    return datetime.now(timezone.utc).isoformat()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_new(path, obj):
    with path.open('x') as file:
        json.dump(obj, file, ensure_ascii=False, indent=2)
        file.write('\n')


def error_detail(error):
    text = str(error)
    if text.startswith('Local oracle failed: '):
        try:
            return json.loads(text.removeprefix('Local oracle failed: '))
        except ValueError:
            pass
    return {'errorType': type(error).__name__, 'message': text[:2500]}


def main():
    matrix = json.loads(MATRIX.read_text())
    DEST.mkdir(parents=True, exist_ok=True)
    if any(DEST.iterdir()):
        raise SystemExit('Refusing to overwrite existing site-oracles receipts')
    started = utc()
    receipts, cache = [], {}
    for case in matrix['cases']:
        compiled = case['oracles'].get('site', {}).get('full')
        record = {
            'case': case['key'], 'originalTool': case['tool'],
            'profile': 'site', 'scope': 'full', 'capturedAt': utc(),
            'localEndpoint': '127.0.0.1:19130',
            'transportAccount': 'local synthetic FE root/no-password',
            'frozenObjectSha256': case['frozenObjectSha256'],
            'physicalParts': case['sourceRoute']['site']['physicalParts'],
            'sourceShape': case['sourceRoute']['site'],
            'mcpExecuted': False, 'rawRowsPersisted': False,
            'testVerdict': 'NOT_EVALUATED',
            'notCustomerVolumeOrPerformanceProof': True,
        }
        if compiled is None:
            record.update(status='NOT_APPLICABLE', reason='Original metadata-read case has no row oracle')
        else:
            query_digest = driver.digest(compiled['sql'])
            record.update(sql=compiled['sql'], sqlSha256=query_digest,
                          guardLimit=compiled['guardLimit'],
                          originalRequestLimit=case['originalRequest'].get('limit'),
                          aggregateDiagnostic=compiled['aggregateDiagnostic'],
                          oraclePurpose=('Separate local actual-query companion; original explain must remain plan-only'
                                         if case['tool'] == 'lucy_explain_query'
                                         else 'Independent truth for original query projection and predicates'))
            if query_digest in cache:
                source_key, reusable = cache[query_digest]
                record.update(copy.deepcopy(reusable))
                record.update(executedDirectly=False, reusedFromCase=source_key)
            else:
                before = time.monotonic()
                reusable = {'queryStartedAt': utc()}
                try:
                    result = driver.run_oracle(compiled, 19130)
                    reusable.update(status='ORACLE_OBTAINED', elapsedMs=result['elapsedMs'],
                                    guardLimitReached=result['guardLimitReached'],
                                    headersMatchCompiledProjection=result['headers'] == compiled['headers'],
                                    wireTypes=result['wireTypes'],
                                    summary=driver.summarize(result['rows'], result['headers'], case['sourceRoute']['site']))
                    del result
                except Exception as error:
                    reusable.update(status='ORACLE_ERROR', elapsedMs=round((time.monotonic() - before) * 1000, 2),
                                    error=error_detail(error))
                reusable['queryCompletedAt'] = utc()
                cache[query_digest] = (case['key'], copy.deepcopy(reusable))
                record.update(reusable, executedDirectly=True)
        name = case['key'].replace('/', '__') + '.json'
        write_new(DEST / name, record)
        receipts.append({'case': record['case'], 'file': name, 'status': record['status'],
                         'rowCount': record.get('summary', {}).get('rowCount'),
                         'elapsedMs': record.get('elapsedMs'),
                         'executedDirectly': record.get('executedDirectly'),
                         'reusedFromCase': record.get('reusedFromCase'),
                         'errorCode': record.get('error', {}).get('code')})
        print(json.dumps(receipts[-1], ensure_ascii=False), flush=True)
    index = {
        'startedAt': started, 'completedAt': utc(), 'profile': 'site',
        'localEndpoint': '127.0.0.1:19130', 'serialQueriesOnly': True,
        'mcpExecuted': False, 'rawRowsPersisted': False,
        'snapshotBoundary': 'Per-query reads on retained local synthetic data; no cross-query transactional snapshot claimed',
        'statusCounts': dict(__import__('collections').Counter(r['status'] for r in receipts)),
        'uniqueSqlAttempts': len(cache), 'caseSlots': len(receipts),
        'inputFiles': {str(p.relative_to(REPO)): sha(p) for p in [MATRIX, HERE / 'driver.py', HERE / 'local_oracle.cjs', Path(__file__)]},
        'receipts': receipts,
    }
    write_new(DEST / '_index.json', index)
    print(json.dumps({'index': str(DEST / '_index.json'), 'statusCounts': index['statusCounts'],
                      'uniqueSqlAttempts': len(cache)}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
