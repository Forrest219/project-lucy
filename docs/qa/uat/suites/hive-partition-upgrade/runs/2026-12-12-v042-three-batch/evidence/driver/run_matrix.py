import argparse,copy,json,time
from pathlib import Path
import driver as d
import live_client as m

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--profile',choices=['site','boundary'],required=True);parser.add_argument('--out',type=Path,required=True);parser.add_argument('--only');a=parser.parse_args()
    if a.out.exists():raise SystemExit('Refuse overwrite')
    prepared=json.loads((Path(__file__).parent/'prepared-matrix.json').read_text());secret=m.credentials()
    clients={kind:m.Client(secret['tokens'][kind],'v042-'+a.profile+'-'+kind) for kind in ['interactive','integration']}
    tools={kind:client.call('tools/list',{}) for kind,client in clients.items()}
    names={kind:[v['name'] for v in r.get('body',{}).get('result',{}).get('tools',[])] for kind,r in tools.items()}
    catalogs={kind:client.tool('lucy_catalog',{}) for kind,client in clients.items()}
    report={'profile':a.profile,'at':time.strftime('%Y-%m-%dT%H:%M:%S%z'),'scope':'Original frozen input on site; explicit connection mapping for boundary','version':m.sanitize(m.request(m.API+'/api/version')),'tools':names,'catalogs':m.sanitize(catalogs),'cases':[]}
    original={g['key']+'/'+c['id']:c for g in json.loads(d.FROZEN.read_text())['groups'] for c in g['cases']}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    for case in prepared['cases']:
        if a.only and case['key'].split('/')[1] not in a.only.split(','):continue
        route=case['sourceRoute'].get(a.profile)
        identities=['integration','interactive'] if case['key'].startswith('detail-api-golden/') else ['interactive']
        for identity in identities:
            entry={'key':case['key'],'identity':identity,'profile':a.profile,'originalRequest':case['originalRequest'],'originalSession':case.get('originalSession')}
            if route is None:
                entry.update(verdict='BLOCKED',reason='No physical boundary mapping; site arm remains required');report['cases'].append(entry);continue
            args=copy.deepcopy(case['originalRequest'])
            if a.profile=='boundary':args['connectionId']=route['connectionId']
            entry['request']=args
            client=clients[identity]
            # Freeze original B session grouping; unrelated independent questions get a new budget window.
            if 'lucy_begin_question' in names[identity] and (not case['key'].startswith('hezhou-scenarios/') or case['key'].endswith(('/Q01','/Q05','/Q06','/Q07','/Q10','/Q11','/Q12','/Q13','/Q14'))):
                question=original[case['key']].get('prompt') or original[case['key']].get('question') or case['key']
                entry['begin']=m.sanitize(client.begin(question))
            response=client.tool(case['tool'],args)
            entry['response']=m.sanitize(response);value=m.payload(response)
            if m.failed(response):entry['verdict']='FAIL'
            elif case['tool']=='lucy_read_source':entry['verdict']='PASS' if bool(value) else 'FAIL'
            elif case['tool']=='lucy_explain_query':
                entry['verdict']='PASS' if value.get('detailPlanning',{}).get('available') is True and value.get('executed') is False else 'FAIL'
            elif not isinstance(value.get('rows'),list):entry.update(verdict='FAIL',reason='No actual row array')
            else:
                try:
                    gold=d.run_oracle(case['oracles'][a.profile]['full'],19130)
                    comp=d.compare_in_memory(value['rows'],value.get('headers',[]),gold['rows'],gold['headers'],route)
                    entry['comparison']=comp;entry['oracleMs']=gold['elapsedMs']
                    entry['expectedPreviewRows']=min(len(gold['rows']),args.get('limit',100),10000 if identity=='integration' else 1000)
                    entry['verdict']='PASS' if comp['headersMatch'] and comp['actualIsOracleMultisetSubset'] and len(value['rows'])==entry['expectedPreviewRows'] else 'FAIL'
                    if 'fetchExtension' in case:
                        entry['completeInOriginalQuery']=len(value['rows'])==len(gold['rows']) and comp['actualIsOracleMultisetSubset']
                        entry['fetchExtensionStillRequired']=True
                except Exception as e:entry.update(verdict='BLOCKED',oracleError=type(e).__name__+': '+str(e)[:700])
            report['cases'].append(entry);a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
            print(json.dumps({'key':case['key'],'identity':identity,'verdict':entry['verdict'],'ms':response.get('ms'),'rows':entry.get('comparison',{}).get('actualSummary',{}).get('rowCount')},ensure_ascii=False),flush=True)
    a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')

if __name__=='__main__':main()
