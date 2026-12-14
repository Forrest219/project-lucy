"""Local-only MCP harness. Credentials/resume tokens and result rows stay in memory."""
import hashlib,json,subprocess,time,urllib.request,urllib.error
API='http://127.0.0.1:55206'
MCP='http://127.0.0.1:57921/mcp'
CONTAINER='lucy-v042-three-batch-lucy-1'

def credentials():
    script="process.stdout.write(require('fs').readFileSync('/data/lucy/.ktx-ui/orc-uat-credentials.json','utf8'))"
    p=subprocess.run(['docker','exec',CONTAINER,'node','-e',script],capture_output=True)
    if p.returncode:raise RuntimeError('Fixture credentials unavailable; no secret output retained')
    return json.loads(p.stdout)

def request(url,data=None,headers=None,timeout=50,method=None):
    if not url.startswith(API) and url!=MCP:raise ValueError('Only isolated localhost candidate is allowed')
    payload=None if data is None else json.dumps(data,ensure_ascii=False).encode()
    req=urllib.request.Request(url,data=payload,headers={'Content-Type':'application/json',**(headers or {})},method=method)
    started=time.monotonic()
    try:
        try:r=urllib.request.urlopen(req,timeout=timeout)
        except urllib.error.HTTPError as e:r=e
        raw=r.read().decode()
        if not raw:body={}
        elif raw.lstrip().startswith('data:') or '\ndata:' in raw:
            messages=[json.loads(line[5:].strip()) for line in raw.splitlines() if line.startswith('data:')]
            body=messages[-1] if messages else {}
        else:body=json.loads(raw)
        return {'http':r.status,'body':body,'ms':round((time.monotonic()-started)*1000,2),'headers':r.headers}
    except Exception as e:
        return {'http':None,'body':{},'ms':round((time.monotonic()-started)*1000,2),'transportError':type(e).__name__}

def sanitize(value):
    if isinstance(value,list):return [sanitize(v) for v in value]
    if not isinstance(value,dict):return value
    out={}
    for key,v in value.items():
        if key=='headers' and not isinstance(v,list):continue
        if any(s in key.lower() for s in ['authorization','cookie','password']):continue
        if 'token' in key.lower():
            out[key+'Sha256']=hashlib.sha256(str(v).encode()).hexdigest() if v else None
        elif key in ['rows','resultRows','sampleRows','aggregateResults'] and isinstance(v,list):
            out[key+'Summary']={'count':len(v),'sha256':hashlib.sha256(json.dumps(v,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()}
        elif key=='text' and isinstance(v,str):
            try:out[key]=json.dumps(sanitize(json.loads(v)),ensure_ascii=False)
            except ValueError:out[key]=v
        else:out[key]=sanitize(v)
    return out

class Client:
    def __init__(self,token,name='v042-three-batch'):
        self.token=token;self.session=None;self.serial=0
        self.handshake=self.call('initialize',{'protocolVersion':'2025-03-26','clientInfo':{'name':name,'version':'1.0'},'capabilities':{}})
        self.call('notifications/initialized',{},notification=True)
    def call(self,method,params,notification=False):
        self.serial+=1
        body={'jsonrpc':'2.0','method':method,'params':params}
        if not notification:body['id']=self.serial
        headers={'Authorization':'Bearer '+self.token,'Accept':'application/json, text/event-stream','MCP-Protocol-Version':'2025-03-26'}
        if self.session:headers['Mcp-Session-Id']=self.session
        result=request(MCP,body,headers)
        if result.get('headers'):self.session=result['headers'].get('Mcp-Session-Id') or self.session
        return {k:v for k,v in result.items() if k!='headers'}
    def tool(self,name,args):return self.call('tools/call',{'name':name,'arguments':args})
    def begin(self,question):return self.tool('lucy_begin_question',{'question':question,'intentSummary':'Frozen regression case on isolated local synthetic data'})

def payload(response):
    body=response.get('body',{})
    result=body.get('result',{})
    candidates=[]
    if isinstance(result.get('structuredContent'),dict):candidates.append(result['structuredContent'])
    for item in result.get('content',[]):
        if item.get('type')=='text':
            try:value=json.loads(item['text'])
            except (ValueError,KeyError):continue
            if isinstance(value,dict):candidates.append(value)
    for v in candidates:
        if 'rows' in v:return v
    return candidates[0] if candidates else result

def failed(response):
    body=response.get('body',{})
    return response.get('http')!=200 or bool(body.get('error') or body.get('result',{}).get('isError'))

def admin_headers(secret):
    r=request(API+'/api/auth/login',{'adminId':secret['adminId'],'password':secret['password']},{'Origin':API})
    if r['http']!=200:raise RuntimeError('Fixture administrator login failed, HTTP '+str(r['http']))
    cookie='; '.join(v.split(';')[0] for v in r['headers'].get_all('Set-Cookie',[]))
    if not cookie:raise RuntimeError('No fixture administrator session')
    return {'Cookie':cookie,'Origin':API}
