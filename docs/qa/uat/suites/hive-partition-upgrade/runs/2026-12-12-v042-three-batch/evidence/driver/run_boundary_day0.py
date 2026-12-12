import argparse,copy,json,time
from pathlib import Path
import driver as d
import live_client as m
OUT=Path('docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence')
OUT.mkdir(parents=True,exist_ok=True)
parser=argparse.ArgumentParser();parser.add_argument('--out',type=Path,default=OUT/'day0-boundary-initial.json');options=parser.parse_args()
out=options.out
if out.exists():raise SystemExit('Refuse overwrite')
secret=m.credentials()
version=m.request(m.API+'/api/version');health=m.request(m.API+'/api/health')
client=m.Client(secret['tokens']['integration'])
tools=client.call('tools/list',{})
names=[t['name'] for t in tools.get('body',{}).get('result',{}).get('tools',[])]
catalog=client.tool('lucy_catalog',{})
prepared=json.loads((Path(__file__).parent/'prepared-matrix.json').read_text())
results=[]
for case_id in ['API-01','API-03','API-06','API-07','API-08']:
    case=next(c for c in prepared['cases'] if c['key']=='detail-api-golden/'+case_id)
    args=copy.deepcopy(case['originalRequest']);args['connectionId']='orc-fixed'
    if 'lucy_begin_question' in names:begin=client.begin('Boundary Day-0 '+case_id)
    response=client.tool('lucy_query',args)
    value=m.payload(response)
    entry={'id':case_id,'profile':'boundary','identity':'integration','request':args,'originalRequestPreservedSeparately':case['originalRequest'],'response':m.sanitize(response)}
    try:
        gold=d.run_oracle(case['oracles']['boundary']['full'],19130)
        entry['oracle']=d.summarize(gold['rows'],gold['headers'],case['sourceRoute']['boundary'])
        entry['oracleMs']=gold.get('elapsedMs')
        if m.failed(response) or not isinstance(value.get('rows'),list):entry['verdict']='FAIL'
        else:
            entry['comparison']=d.compare_in_memory(value['rows'],value.get('headers',[]),gold['rows'],gold['headers'],case['sourceRoute']['boundary'])
            entry['actual']=d.summarize(value['rows'],value.get('headers',[]),case['sourceRoute']['boundary'])
            entry['verdict']='PASS' if entry['comparison']['headersMatch'] and entry['comparison']['actualIsOracleMultisetSubset'] and len(value['rows'])==min(args['limit'],len(gold['rows']),10000) else 'FAIL'
    except Exception as e:entry.update(oracleError=type(e).__name__+': '+str(e)[:600],verdict='BLOCKED' if not m.failed(response) else 'FAIL')
    results.append(entry)
    out.write_text(json.dumps({'scope':'ORC boundary diagnostic; original connection differs','version':m.sanitize(version),'health':m.sanitize(health),'tools':names,'catalog':m.sanitize(catalog),'cases':results},ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'id':case_id,'verdict':entry['verdict'],'http':response.get('http'),'ms':response.get('ms'),'oracleRows':entry.get('oracle',{}).get('rowCount'),'error':entry.get('oracleError')},ensure_ascii=False),flush=True)
