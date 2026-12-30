"""Compare independent expectations with recorded Lucy MCP catalogue, schema and totals."""
import argparse
import json
from pathlib import Path
import re
import yaml

from maintenance import by_name, document, encode, parse, require, text


def result(call, name, args, denied=False):
    require(call['params'] == {'name': 'data_' + name, 'arguments': args}, 'WRONG_CALL')
    require(call['http'] == 200 and call['err'] is denied, 'UNEXPECTED_ACCESS_OR_ERROR')
    data = call['result']
    if denied:
        reason = '不具备完成本次问询所需的访问权限' if name == 'query_run' else '不在当前角色的授权范围内'
        require(text(data) and reason in data and
                not re.search(r'(?i)\b(rows|yaml|select|measures|columns)\b|[{}\[\]]', data),
                'UNVERIFIED_DENIAL')
    else:
        require(type(data) is dict, 'MISSING_RESPONSE')
    return data


def field(model, key):
    if key == 'table':
        return model.get('descriptions', {}).get('human')
    kind, name = key.split('.', 1)
    require(kind in ('column', 'measure', 'segment'), 'UNSUPPORTED_FIELD')
    member = by_name(model[kind + 's'])[name]
    if kind == 'column':
        return member.get('descriptions', {}).get('human')
    return member.get('description')


def check(contract, evidence):
    conn, schema = contract['connection'], contract['schema']
    roles = contract['roles']
    require(text(conn) and text(schema) and len(roles) >= 2, 'MISSING_SCOPE')
    require(text(contract['instance']) and evidence['instance'] == contract['instance']
            and evidence['phase'] == contract['phase'] and text(contract['phase']),
            'WRONG_CONTEXT')
    require(set(roles) == set(evidence['roles']), 'MISSING_ROLES')
    sessions, outcomes, report = set(), {}, {}
    for role, spec in roles.items():
        entry = evidence['roles'][role]
        session = entry['run']
        require(text(session) and session not in sessions, 'REUSED_RUN')
        sessions.add(session)
        calls = entry['calls']
        tables = spec['tables']
        require(tables and len(calls) == 1 + 2 * len(tables), 'INCOMPLETE_CALLS')
        cat = result(calls[0], 'catalog_list', dict(connectionId=conn))
        require(cat.get('connections', [conn]) == [conn] and
                not any(cat.get(k) for k in ('next_cursor', 'nextCursor', 'truncated', 'hasMore')) and
                all(s['connectionId'] == conn and s['schema'] == schema for s in cat['sources']),
                'INCOMPLETE_CATALOG')
        sources = {v['sourceName']: v for v in cat['sources']}
        require(len(sources) == len(cat['sources']) == len(spec['visible'])
                and set(sources) == set(spec['visible']), 'CATALOG_SCOPE')
        report[role] = {}
        for i, table in enumerate(sorted(tables)):
            rule = tables[table]
            denied = table not in sources
            require(rule['deny'] is denied, 'INCONSISTENT_EXPECTATION')
            measures = rule['measures']
            require(type(measures) is list and measures and all(text(m) for m in measures),
                    'MISSING_MEASURES')
            args = dict(connectionId=conn, measures=[table+'.'+m for m in measures])
            q = result(calls[2*i+1], 'query_run', args, denied)
            m = result(calls[2*i+2], 'schema_get',
                       dict(connectionId=conn, nameKind='source', sourceName=table), denied)
            outcomes.setdefault(table, set()).add(denied)
            if denied:
                report[role][table] = 'DENIED'
                continue
            require(q['connectionId'] == conn and q['headers'] == measures and
                    len(rule['rows']) == 1 and len(rule['rows'][0]) == len(measures) and
                    encode(q['rows']) == encode(rule['rows']), 'AGGREGATE_MISMATCH')
            require(m.get('connectionId', conn) == conn and m.get('schema', schema) == schema
                    and m['sourceName'] == table and ('yaml' in m) is rule['fullYaml'],
                    'UNEXPECTED_SCHEMA_VIEW')
            model = document(m['yaml']) if rule['fullYaml'] else m
            require(model['table'] == table and model.get('schema', schema) == schema
                    and model.get('connectionId', conn) == conn, 'WRONG_SCHEMA')
            require(sources[table].get('description') == rule['catalog'], 'CATALOG_TEXT')
            require(rule['fields'], 'MISSING_FIELDS')
            for key, wanted in rule['fields'].items():
                require((wanted is None or text(wanted)) and field(model, key) == wanted,
                        'FIELD_MISMATCH ' + key)
                if wanted is None:
                    require(key in rule.get('absentText', {}) and text(rule['absentText'][key])
                            and rule['absentText'][key] not in encode([cat, q, m, model]),
                            'UNEXPECTED_TEXT_OR_MISSING_CONTROL')
            report[role][table] = dict(view='yaml' if rule['fullYaml'] else 'filtered',
                                      present=[k for k, v in rule['fields'].items() if v is not None],
                                      absent=[k for k, v in rule['fields'].items() if v is None])
    require(any(v == {True, False} for v in outcomes.values()), 'NO_ALLOW_DENY_PAIR')
    return dict(status='MATCH', phase=contract['phase'], roles=report, scope='recorded_mcp_only')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('contract', type=Path)
    cli.add_argument('evidence', type=Path)
    args = cli.parse_args()
    try:
        value = check(parse(args.contract), parse(args.evidence))
    except (ValueError, OSError, KeyError, TypeError, AttributeError, IndexError,
            RecursionError, yaml.YAMLError) as exc:
        value = dict(status='BLOCKED', reason=str(exc) if type(exc) is ValueError else 'INVALID_INPUT')
    print(json.dumps(dict(value, publishAuthorized=False), ensure_ascii=False, indent=2))
    raise SystemExit(0 if value['status'] == 'MATCH' else 2)
