import importlib.util,json,time,subprocess
from pathlib import Path
import os
p=Path(os.environ['LUCY_ORC_FIXTURE_ROOT'])/'scripts/05-boundaries.py'
s=importlib.util.spec_from_file_location('boundaries',p);b=importlib.util.module_from_spec(s);s.loader.exec_module(b)
u=b.u
original=u.request
def ready_request(url,*a,**kw):
 result=original(url,*a,**kw)
 if url==u.API+'/api/health':
  data=result.get('body',{}).get('data',{})
  if data.get('ktxRuntime',{}).get('ready') is not True:raise RuntimeError('Execution process not yet ready')
 return result
u.request=ready_request
out=Path('inbox/patch-0411/final/boundary-restart-ready.json')
if out.exists():raise SystemExit('Refuse to overwrite')
before=u.provenance()
try:result=b.restart(u.credentials())
except Exception as e:result={'pass':False,'error':str(e)[:2000]}
result['provenance']=before;result['readinessCriterion']='HTTP 200 plus data.ktxRuntime.ready=true';out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'pass':result['pass'],'receipt':str(out)}));raise SystemExit(0 if result['pass'] else 1)
