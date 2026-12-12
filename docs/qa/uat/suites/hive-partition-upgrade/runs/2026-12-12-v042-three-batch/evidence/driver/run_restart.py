import copy,json,os,subprocess,time
from pathlib import Path
import live_client as m
import driver as d
out=Path('docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/boundary-restart-resume.json')
if out.exists():raise SystemExit('Refuse overwrite')
secret=m.credentials();client=m.Client(secret['tokens']['integration'],'v042-restart-resume')
prepared=json.loads((Path(__file__).parent/'prepared-matrix.json').read_text())
main=next(c for c in prepared['cases'] if c['key']=='detail-api-golden/API-04')
q=copy.deepcopy(main['fetchExtension']['originalBase']);q['connectionId']='orc-fixed'
tasks=[{'name':'ORC','query':q,'route':main['sourceRoute']['boundary'],'oracle':main['oracles']['boundary']['full']},
 {'name':'Parquet','query':{'connectionId':'orc-fixed','dimensions':[{'field':'parquet_control.'+n} for n in ['id','value','dt']],'filters':[{'field':'parquet_control.dt','op':'eq','value':'2026-11-03'}]},'route':{'columnTypes':{'id':'bigint','value':'string','dt':'string'},'partitionKeys':['dt']},'oracle':{'sql':"SELECT id, value, dt FROM orc_fixture.hezhou_orc_fixed_v1.parquet_control WHERE dt='2026-11-03' LIMIT 100001",'guardLimit':100001}}]
for t in tasks:
    t['requestId']='v042-restart-'+t['name']+'-'+str(time.time_ns())
    r=client.tool('lucy_fetch_detail',{'action':'start','clientRequestId':t['requestId'],**t['query']});t['first']=r;t['value']=m.payload(r)
report={'at':time.strftime('%Y-%m-%dT%H:%M:%S%z'),'beforeVersion':m.sanitize(m.request(m.API+'/api/version')),'cases':[]}
env=dict(os.environ,LUCY_V042_SEMANTIC_EXPORT=str(Path.home()/'Nutstore Files/WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261210-zhangxingchen-hezhou用户LUCY017复现/evidence/semantic-export'))
restart=subprocess.run(['docker','compose','-p','lucy-v042-three-batch','-f','deploy/compose/docker-compose.v042-three-batch-uat.yml','restart','lucy'],capture_output=True,env=env,timeout=90)
report['restartExit']=restart.returncode
deadline=time.monotonic()+90
while time.monotonic()<deadline:
    r=m.request(m.API+'/api/health',timeout=3)
    if r.get('http')==200 and r['body'].get('data',{}).get('ktxRuntime',{}).get('ready') is True:break
    time.sleep(2)
else:raise RuntimeError('Isolated candidate did not become KTX ready after restart')
report['afterVersion']=m.sanitize(m.request(m.API+'/api/version'));new=m.Client(secret['tokens']['integration'],'v042-restart-resume')
for t in tasks:
    value=t['value'];headers=value.get('headers',[]);rows=[];entry={'name':t['name'],'first':m.sanitize(t['first']),'pages':[],'verdict':'FAIL'}
    try:
        if m.failed(t['first']) or not isinstance(value.get('rows'),list):raise RuntimeError('Initial page unavailable')
        rows += [[r[h] for h in headers] if isinstance(r,dict) else r for r in value['rows']]
        if value.get('complete') or not value.get('resumeToken'):raise RuntimeError('Fixture did not create an interrupted multi-page task')
        for _ in range(100):
            r=new.tool('lucy_fetch_detail',{'action':'continue','clientRequestId':t['requestId'],'resumeToken':value['resumeToken']});value=m.payload(r);entry['pages'].append(m.sanitize(r))
            if m.failed(r) or not isinstance(value.get('rows'),list):raise RuntimeError('Resume failed after process restart')
            rows += [[row[h] for h in headers] if isinstance(row,dict) else row for row in value['rows']]
            if value.get('complete'):break
        else:raise RuntimeError('Resume test exceeded bounded page budget')
        gold=d.run_oracle(t['oracle'],19130);entry['comparison']=d.compare_in_memory(rows,headers,gold['rows'],gold['headers'],t['route'],full=True)
        entry['complete']=value.get('complete');entry['verdict']='PASS' if entry['complete'] and entry['comparison']['headersMatch'] and entry['comparison']['fullMultisetEqual'] else 'FAIL'
    except Exception as e:entry['error']=type(e).__name__+': '+str(e)[:500]
    report['cases'].append(entry)
    out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'name':entry['name'],'verdict':entry['verdict'],'rows':len(rows),'error':entry.get('error')},ensure_ascii=False),flush=True)
