#!/usr/bin/env node
// Local-only ephemeral credentials and contracts for the API-source-MCP suite.
// Do not mix this synthetic fixture with customer configuration or another demo.
import { execFileSync } from "node:child_process";
import { randomBytes, X509Certificate } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const out = resolve(root,"inbox/uat-api-source-mcp");
const recheck=process.argv.includes("--recheck");
const renew=process.argv[2]==="--renew-tls";
const ready=existsSync(join(out,"ready"));
function verify() {
  const issuer=new X509Certificate(readFileSync(join(out,"ca.pem")));
  const leaf=new X509Certificate(readFileSync(join(out,"service.pem")));
  if (issuer.subject===leaf.subject || !issuer.ca || !leaf.checkIssued(issuer) ||
      !leaf.verify(issuer.publicKey) || !leaf.checkHost("api-source-origin") || Date.parse(leaf.validTo)<=Date.now()) {
    throw new Error("Isolated fixture certificate invalid. Reissue with --renew-tls before testing.");
  }
}
if (renew && !ready) throw new Error("Run setup before renewing fixture TLS.");
if (ready && !renew) {
  verify();
  console.log("Reusing the existing isolated fixture in inbox/uat-api-source-mcp.");
  process.exit(0);
}
mkdirSync(out,{recursive:true,mode:0o700});
mkdirSync(join(out,"contracts"),{recursive:true,mode:0o700});
mkdirSync(join(out,"state"),{recursive:true});
chmodSync(join(out,"state"),0o777); // Isolated by the private parent, writable by container uid 10001.
const write=(name,value,mode=0o644)=>writeFileSync(join(out,name),value,{mode});
const json=(name,value)=>write(name,JSON.stringify(value,null,2)+"\n");
const openssl=(...args)=>execFileSync("openssl",args,{cwd:out,stdio:"ignore"});
const random=()=>randomBytes(32).toString("hex");
if (!renew) {
  write("qa-key", random());
  write("webui-bootstrap-token", random());
  write("service-key", random());
}
// LibreSSL can ignore -subj with prompt=no. Use a distinct config per certificate.
write("ca.cnf",`
[req]
distinguished_name = dn
prompt = no
[dn]
CN = Lucy API UAT isolated CA
[ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
`);
write("fixture.cnf",`
[req]
distinguished_name = dn
prompt = no
[dn]
CN = api-source-origin
[server]
subjectAltName = DNS:api-source-origin${recheck?",DNS:api-source-shifted":""}
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
`);
openssl("req","-x509","-nodes","-newkey","rsa:2048","-days","7","-keyout","ca.key","-out","ca.pem",
  "-config","ca.cnf","-extensions","ca");
openssl("req","-nodes","-newkey","rsa:2048","-keyout","service.key","-out","service.csr","-config","fixture.cnf");
openssl("x509","-req","-in","service.csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial","-out","service.pem",
  "-days","7","-sha256","-extfile","fixture.cnf","-extensions","server");
chmodSync(join(out,"ca.key"),0o600);
chmodSync(join(out,"service.key"),0o644);
verify();
if (renew) {
  console.log("Reissued local TLS only. Restart the isolated fixture and revalidate affected assets.");
  process.exit(0);
}
const daily=JSON.parse(readFileSync(join(root,"webui/server/__tests__/fixtures/api-source-daily.json"),"utf8"));
const cursor={name:"cursor",type:"string",in:"query",source:"page"};
const pagination={kind:"cursor",next:"/meta/next",snapshot:"/meta/snapshot"};
const paged={
  ...daily, source:"paged_net", path:"/sales/paged", pagination,
  parameters:[...daily.parameters,cursor]
};
const {semantic, ...base}=daily;
const region=daily.fields.find(f=>f.name==="region");
const response={rows:"/data/rows",success:"/ok",success_value:true,scope:"/meta/scope",complete:"/meta/complete"};
const order={
  ...base, source:"order_state", method:"POST",path:"/orders/status",grain:"order",keys:["order_id"],
  parameters:[
    {name:"order_id",type:"string",in:"body",source:"user"},
    {name:"region",type:"string",in:"body",source:"policy"}
  ],
  fields:[{name:"order_id",type:"string",label:"订单号"},{name:"status",type:"string",label:"订单状态"},region],
  response,trial:{...daily.trial,parameters:{order_id:"TEST01"}}
};
const items={
  ...base, connection_id:"capacity",source:"items",path:"/capacity/items",grain:"item",keys:["seq"],
  parameters:[daily.parameters[2],cursor],pagination,
  fields:[{name:"seq",type:"integer",label:"序号"},{name:"text",type:"string",label:"内容"},region],
  response,trial:{...daily.trial,parameters:{}}
};
const contracts=[daily,paged,order,items];
for (let n=1;n<=5;n++) contracts.push({...daily,connection_id:"load_"+n,source:"daily_net"});
if (recheck) {
  write("trial-only-key",random());
  mkdirSync(join(out,"shift"),{mode:0o700});
  chmodSync(join(out,"shift"),0o777);
  json("shift/control.json",{version:"V1",fault:"none",delay_ms:0,epoch:random()});
  const nullable=structuredClone(order);
  nullable.source="optional_state";
  nullable.fields[1].nullable=true;
  nullable.response.data_as_of="/meta/data_as_of";
  nullable.response.estimated="/meta/estimated";
  contracts.push(nullable);
}
const operations=contracts.map(contract=>{
  const name=contract.connection_id.startsWith("load_") ? contract.connection_id : contract.source;
  json("contracts/"+name+".json",contract);
  return {contract,scopes:["华东","华西"],isolation_evidence:"fixture-v1-exclusive-partition",read_only:true,pre_filter:true};
});
json("targets.json",{sales:{
  base_url:"https://api-source-origin:8443",
  allowed_cidrs:["172.16.0.0/12","10.0.0.0/8","192.168.0.0/16"],
  credential_file:"/run/lucy-uat/service-key",credential_version:"1",principal:"fixture-reader",
  policy_version:"1",ca_file:"/run/lucy-uat/ca.pem",operations
}});
json("state/control.json",{version:"V1",fault:"none",delay_ms:0,epoch:random()});
write("ready","v1\n");
console.log("Created "+contracts.length+" synthetic contracts under inbox/uat-api-source-mcp/contracts. Issued one-week test certificates.");
