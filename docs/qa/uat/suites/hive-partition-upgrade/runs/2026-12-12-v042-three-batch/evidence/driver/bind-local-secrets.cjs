// Adapt only local fixture file references inside the isolated test clone.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const YAML=require('/app/webui/node_modules/yaml');
const root='/data/lucy';
if(!fs.existsSync(root+'/.v042-offline-test-clone'))throw Error('Unmarked test clone');
const configFile=root+'/ktx.yaml';const bytes=fs.readFileSync(configFile);const config=YAML.parse(bytes.toString());
const records=[];
for(const [id,c] of Object.entries(config.connections||{})){
  if(typeof c.password!=='string'||!c.password.startsWith('file:/fixture-runtime/'))continue;
  if(!['fe','combination-mysql'].includes(c.host))throw Error('Non-local fixture host');
  const source=c.password.slice(5),name=path.basename(source);
  if(!['doris-reader','mysql-reader'].includes(name)||source!=='/fixture-runtime/'+name)throw Error('Unexpected fixture secret reference');
  const secret=fs.readFileSync(source);const destination=root+'/.ktx/secrets/uat-v042-'+name;
  fs.mkdirSync(path.dirname(destination),{recursive:true,mode:0o700});
  if(fs.existsSync(destination)&&!fs.readFileSync(destination).equals(secret))throw Error('Refuse different pre-existing test credential');
  if(!fs.existsSync(destination))fs.writeFileSync(destination,secret,{mode:0o600,flag:'wx'});
  fs.chmodSync(destination,0o600);fs.chownSync(destination,10001,10001);
  c.password='file:'+destination;
  records.push({connectionId:id,originalReference:source,newReference:destination,bytesPreserved:true,hasTrailingLineBreak:secret.at(-1)===10});
}
if(records.length!==12)throw Error('Unexpected site credential reference count');
const backup=root+'/.ktx-ui/v042-site-before-secret-binding.yaml';
if(fs.existsSync(backup))throw Error('Refuse repeat binding stage');
fs.writeFileSync(backup,bytes,{mode:0o600,flag:'wx'});fs.chownSync(backup,10001,10001);
fs.writeFileSync(configFile,YAML.stringify(config),{mode:0o600});fs.chownSync(configFile,10001,10001);
const report={at:new Date().toISOString(),operation:'Copy generated local fixture credentials inside project-safe secret directory; preserve bytes',productCodeChanged:false,originalConfigSha256:crypto.createHash('sha256').update(bytes).digest('hex'),records};
const receipt=root+'/.ktx-ui/v042-local-secret-binding.json';fs.writeFileSync(receipt,JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'});fs.chownSync(receipt,10001,10001);
console.log(JSON.stringify({adaptedConnections:records.length,allBytesPreserved:true,trailingLineBreakReferences:records.filter(r=>r.hasTrailingLineBreak).length,productCodeChanged:false}));
