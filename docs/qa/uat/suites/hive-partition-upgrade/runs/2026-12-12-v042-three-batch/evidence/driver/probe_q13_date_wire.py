#!/usr/bin/env python3
"""One original local MCP query plus independent SQL; no date cell values saved."""
from collections import Counter
from datetime import date, datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from zoneinfo import ZoneInfo
import driver as d
import live_client as m

OUT = Path('docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/site-diagnostics/q13-date-wire-probe.json')
if OUT.exists():
    raise SystemExit('Refuse overwrite')
frozen = json.loads(d.FROZEN.read_text())
case = next(c for group in frozen['groups'] if group['key'] == 'hezhou-scenarios'
            for c in group['cases'] if c['id'] == 'Q13')
args = case['args']
requested = next(f['value'] for f in args['filters'] if f['field'].endswith('.dt'))
requested_date = date.fromisoformat(requested)
requested_midnight = datetime.combine(requested_date, datetime.min.time(), tzinfo=timezone.utc)
prepared = json.loads((Path(__file__).parent / 'prepared-matrix.json').read_text())
mapped = next(c for c in prepared['cases'] if c['key'] == 'hezhou-scenarios/Q13')
secret = m.credentials()
client = m.Client(secret['tokens']['interactive'], 'v042-q13-date-wire-diagnostic')
response = client.tool('lucy_query', args)
value = m.payload(response)
gold = d.run_oracle(mapped['oracles']['site']['full'], 19130)


def characterize(cell):
    result = {'pythonType': type(cell).__name__, 'isNull': cell is None}
    if not isinstance(cell, str):
        result['style'] = 'not-string'
        return result
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', cell):
        result.update(style='date-literal', literalEqualsRequestedDay=cell == requested,
                      datePrefixMatchesRequestedDay=cell == requested,
                      calendarDayDelta=(date.fromisoformat(cell) - requested_date).days,
                      normalizedDateMatchesRequested=d.normalize(cell, 'date') == d.normalize(requested, 'date'))
        return result
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?', cell):
        result['style'] = 'iso-timestamp-with-zone' if re.search(r'(Z|[+-]\d{2}:?\d{2})$', cell) else 'timestamp-without-zone'
        parsed = datetime.fromisoformat(cell[:-1] + '+00:00' if cell.endswith('Z') else cell)
        result.update(literalEqualsRequestedDay=cell == requested,
                      datePrefixMatchesRequestedDay=cell[:10] == requested,
                      calendarDayDelta=(parsed.date() - requested_date).days,
                      normalizedDateMatchesRequested=d.normalize(cell, 'date') == d.normalize(requested, 'date'),
                      carriesZone=parsed.tzinfo is not None)
        if parsed.tzinfo is not None:
            utc = parsed.astimezone(timezone.utc)
            shanghai = parsed.astimezone(ZoneInfo('Asia/Shanghai'))
            result.update(explicitOffsetHours=parsed.utcoffset().total_seconds() / 3600,
                          utcDeltaFromRequestedMidnightHours=(utc - requested_midnight).total_seconds() / 3600,
                          utcCalendarDayDelta=(utc.date() - requested_date).days,
                          utcDayMatchesRequested=utc.date() == requested_date,
                          asiaShanghaiDayMatchesRequested=shanghai.date() == requested_date,
                          asiaShanghaiCalendarDayDelta=(shanghai.date() - requested_date).days,
                          isUtcMidnight=utc.hour == utc.minute == utc.second == utc.microsecond == 0)
        return result
    result['style'] = 'unrecognized-string'
    return result


actual_rows = value.get('rows', [])
actual_headers = value.get('headers', [])
actual_index = actual_headers.index('dt') if 'dt' in actual_headers else None
gold_index = gold['headers'].index('dt')
actual_cells = [row[actual_index] for row in actual_rows] if actual_index is not None else []
oracle_cells = [row[gold_index] for row in gold['rows']]
actual_shapes = [characterize(cell) for cell in actual_cells]
oracle_shapes = [characterize(cell) for cell in oracle_cells]
meta = response.get('body', {}).get('result', {}).get('_meta', {}).get('lucy', {})
sql = value.get('sql', '')
report = {
    'capturedAt': datetime.now().astimezone().isoformat(),
    'case': 'hezhou-scenarios/Q13', 'endpoint': m.MCP, 'identity': 'interactive',
    'frozenCaseSha256': d.digest(case), 'sameOriginalRequest': args == mapped['originalRequest'],
    'declaredPhysicalType': mapped['sourceRoute']['site']['columnTypes']['dt'],
    'http': response.get('http'), 'toolIsError': m.failed(response), 'mcpElapsedMs': response.get('ms'),
    'actualRowCount': len(actual_rows), 'oracleRowCount': len(gold['rows']),
    'originalLimit': args['limit'], 'rowCountMatchesRawOracle': len(actual_rows) == len(gold['rows']),
    'responseHasGroupBy': 'GROUP BY' in sql.upper(), 'responseHasTechnicalCount': '_lucy_detail_count' in sql,
    'responseSqlSha256': hashlib.sha256(sql.encode()).hexdigest(),
    'oracleSqlSha256': hashlib.sha256(mapped['oracles']['site']['full']['sql'].encode()).hexdigest(),
    'detailMode': meta.get('detailMode', {}).get('mode'),
    'actualCellCharacterizations': actual_shapes, 'oracleCellCharacterizations': oracle_shapes,
    'allActualCellsNormalizeToRequestedDate': bool(actual_shapes) and all(x.get('normalizedDateMatchesRequested') for x in actual_shapes),
    'actualDateHasUtcPreviousDay': any(x.get('utcCalendarDayDelta', 0) == -1 for x in actual_shapes),
    'anyActualNonzeroUtcDeltaFromRequestedMidnight': any(x.get('utcDeltaFromRequestedMidnightHours', 0) != 0 for x in actual_shapes),
    'cellNormalizedValuesMatchOracle': bool(actual_cells) and all(d.normalize(cell, 'date') in [d.normalize(v, 'date') for v in oracle_cells] for cell in actual_cells),
    'rawCellValuesPersisted': False, 'credentialsPersisted': False, 'configurationModified': False,
    'mcpQueryCalls': 1, 'oracleSelectCalls': 1,
    'interpretationBoundary': 'Cell encoding compatibility is separate from the already observed row/duplicate loss; no full-result PASS is inferred',
    'driverSha256': hashlib.sha256((Path(__file__).parent / 'driver.py').read_bytes()).hexdigest(),
}
OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
