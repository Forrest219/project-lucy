import sys,json,copy
p=json.load(sys.stdin);services=p['services'];orig=services.pop('lucy');services.pop('lucy-data-init')
p['volumes']={'source':{'external':True,'name':'lucy-ops-accept-mip376_lucy-demo-data'}}
p.pop('name',None)
for n,(k,tag) in enumerate([('a','main0101'),('b','retest'),('c','before376')]):
 s=copy.deepcopy(orig)
 s['image']='lucy-376:'+tag
 del s['build']
 s['restart']='no'
 s['depends_on']={'demo-db':{'condition':'service_healthy'}}
 s['entrypoint']=['/bin/sh','-ec',"""node -e 'const fs=require("fs");for(const name of fs.readdirSync("/snapshot")){fs.cpSync("/snapshot/"+name,"/data/lucy/"+name,{recursive:true,verbatimSymlinks:true,filter:p=>!p.includes("access.yaml.bak")&&p!=="/snapshot/config/evals"&&!fs.lstatSync(p).isSocket()})}fs.cpSync("/evals-ro","/data/lucy/config/evals",{recursive:true})' && exec /app/scripts/runtime/docker-init.sh"""]
 s['volumes']=[x for x in s['volumes'] if x['target']!='/data/lucy']+[{'type':'volume','source':'source','target':'/snapshot','read_only':True}]
 for v in s['volumes']:
  if v['target']=='/data/lucy/config/evals':v['target']='/evals-ro'
 s['tmpfs']=['/data/lucy:uid=10001,gid=10001,mode=0700,size=512m']
 s['ports']=['127.0.0.1:'+str(39870+n*2)+':5174','127.0.0.1:'+str(39871+n*2)+':7879']
 s['environment']['LUCY_PUBLIC_MCP_URL']='http://127.0.0.1:'+str(39871+n*2)+'/mcp'
 services[k]=s
services['demo-db'].pop('ports',None)
print(json.dumps(p))
