import importlib.util,os,json,time
from datetime import datetime,timezone,timedelta
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
p=Path(os.environ['LUCY_ORC_FIXTURE_ROOT'])/'scripts/04-uat.py'
s=importlib.util.spec_from_file_location('uat',p);u=importlib.util.module_from_spec(s);s.loader.exec_module(u)
secret=u.credentials();headers=u.admin_headers(secret)
base=u.API+'/api/admin/agents/orc-uat-integration/tokens'
labels=['patch0411-concurrent-a','patch0411-concurrent-b']
def invoke(label,remove=False):
 r=u.request(base+'/'+label if remove else base, {} if remove else {'label':label,'expires_at':(datetime.now(timezone.utc)+timedelta(days=1)).isoformat()},headers,method='DELETE' if remove else 'POST')
 data=r['body'].get('data',{})
 return {'label':label,'http':r['http'],'runtimeAck':data.get('runtimeAck'),'ms':r['ms'],'code':r['body'].get('error',{}).get('code') if isinstance(r['body'].get('error'),dict) else None}
result={}
try:
 with ThreadPoolExecutor(max_workers=2) as pool:result['issue']=list(pool.map(invoke,labels))
 with ThreadPoolExecutor(max_workers=2) as pool:result['revoke']=list(pool.map(lambda label:invoke(label,True),labels))
 result['pass']=all(r['http']==200 and r['runtimeAck'] is True for group in result.values() if isinstance(group,list) for r in group)
finally:
 for label in labels:invoke(label,True)
Path('docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-11-patch-0411/evidence/concurrent-token-write.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result));raise SystemExit(0 if result['pass'] else 1)
