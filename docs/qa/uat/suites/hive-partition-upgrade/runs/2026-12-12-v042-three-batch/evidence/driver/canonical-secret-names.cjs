// Correct the harness-only filename suffix; preserve all source bytes.
const fs=require('node:fs'),Y=require('/app/webui/node_modules/yaml');
const root='/data/lucy';if(!fs.existsSync(root+'/.v042-offline-test-clone'))throw Error('Unmarked clone');
const p=root+'/ktx.yaml',config=Y.parse(fs.readFileSync(p,'utf8'));let count=0;
for(const c of Object.values(config.connections)){
 if(typeof c.password!=='string'||!/^file:\/data\/lucy\/\.ktx\/secrets\/uat-v042-(doris|mysql)-reader$/.test(c.password))continue;
 const old=c.password.slice(5),next=old+'-password';
 if(fs.existsSync(next)&&!fs.readFileSync(next).equals(fs.readFileSync(old)))throw Error('Different canonical test credential exists');
 if(!fs.existsSync(next))fs.copyFileSync(old,next,fs.constants.COPYFILE_EXCL);
 fs.chmodSync(next,0o600);fs.chownSync(next,10001,10001);c.password='file:'+next;count++;
}
if(count!==12)throw Error('Unexpected reference count');
fs.writeFileSync(p,Y.stringify(config),{mode:0o600});fs.chownSync(p,10001,10001);
console.log(JSON.stringify({adaptedConnections:count,canonicalPasswordSuffix:true,credentialBytesChanged:false,harnessCorrection:true}));
