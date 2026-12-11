import os,json,importlib.util
from pathlib import Path
p=Path(os.environ['LUCY_ORC_FIXTURE_ROOT'])/'scripts/04-uat.py';s=importlib.util.spec_from_file_location('u',p);u=importlib.util.module_from_spec(s);s.loader.exec_module(u)
h=u.admin_headers(u.credentials());rows=[]
red=u.request(u.API+'/api/admin/agents?search=orc-uat-integration',headers=h)
for kind in ['interactive','integration','denied','scoped']:
 agentId='orc-uat-'+kind;url=u.API+'/api/admin/agents/'+agentId
 current=u.request(url,headers=h)['body']['data']
 missing=not current['agent'].get('name')
 if missing:
  r=u.request(url,{'dryRun':False,'version':current['version'],'patch':{'name':'ORC UAT '+kind}},h,method='PATCH')
  rows.append({'id':agentId,'nameWasMissing':True,'http':r['http'],'runtimeAck':r['body'].get('data',{}).get('runtimeAck'),'ms':r['ms']})
  assert r['http']==200, {'id':agentId,'http':r['http'],'error':r['body'].get('error')}
 else:rows.append({'id':agentId,'nameWasMissing':False,'unchanged':True})
green=u.request(u.API+'/api/admin/agents?search=orc-uat-integration',headers=h)
result={'pass':green['http']==200,'cause':'Fixture bypassed required Agent name field when writing access.yaml directly','redSearchHttp':red['http'],'repairs':rows,'greenSearchHttp':green['http'],'greenSearchMs':green['ms'],'apiContract':'webui/server/admin/agents.ts:2371; agent.id and agent.name are required','credentialOutput':False}
Path('docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-11-patch-0411/evidence/fixture-agent-names.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result));assert result['pass']
