// Lean, isolated deployment only. Uses the existing SQLite demo as an
// independent control. Synthetic API traffic never populates these tables.
import {execFileSync} from "node:child_process";
import {login,admin,provision,grant,publish,dbPermissions,qa} from "./client.mjs";

async function seedDatabase(){
  const connectionId="api_db";
  const schema="main", tables=["orders","people"];
  const route="/api/connections/"+connectionId;
  const existing=await admin("/api/connections");
  const list=Array.isArray(existing)?existing:existing.connections;
  if(!list.some(x=>x.id===connectionId)){
    await admin("/api/connections","POST",{id:connectionId,driver:"sqlite",database:"data/sqlite-demo-fixture.sqlite",
      schemas:[schema],dryRun:false});
  }
  const {yaml}=await admin(route+"/schema-structure","POST",{schema,tables});
  if(!yaml?.includes("table: orders")) throw Error("schema read failed");
  await admin("/api/catalog/assets/upload","POST",{connectionId,schema,assetKind:"schema_manifest",
    filename:"main.yaml",content:yaml,confirmOverwrite:true});
  await admin(route+"/enabled-tables","PUT",{enabledTables:tables,dryRun:false});
  for (const [name,grain,measure] of [["orders","order_id","row_count"],["people","region","people_count"]]){
    const content=["name: "+name,"grain:","  - "+grain,"measures:","  - name: "+measure,
      "    expr: count(distinct "+grain+")","    description: SQLite 样本去重计数。",""].join("\n");
    execFileSync("docker",["compose","-p","lucy0207","-f","deploy/compose/docker-compose.sqlite-demo.yml",
      "-f","deploy/compose/docker-compose.api-source-mcp.yml","exec","-T","lucy","sh","-ec",
      'dir="$LUCY_CONTENT_ROOT/semantic-layer/api_db"; mkdir -p "$dir"; cat > "$dir/'+name+'.yaml"'],{input:content});
  }
  const data=await admin("/api/semantic-assets/reindex","POST",{force:true});
  if(!data.reindex?.ok) throw Error("control source reindex failed");
  console.log("SQLite manifest and overlay ready");
}
await login();
if (process.argv.includes("--db")) await seedDatabase();
if (process.argv.includes("--roles")){
  const daily=await publish("daily_net");
  const order=await publish("order_state");
  const paged=await publish("paged_net");
  const A=grant(daily), B=grant(daily,"B");
  const dual=[A,B].map(g=>({...g,scopes:["华东","华西"]}));
  const matrix=[
    ["apieast",[A,B,grant(order)],dbPermissions],
    ["apiwest",[grant(daily,"A",["华西"])]],
    ["apisemantic",[B]],
    ["apidual",dual],
    ["apisplit",[grant(daily,"A",["华东"],["day","net_amount"]),grant(daily,"A",["华西"],["day","orders"])]],
    ["apiold",[],dbPermissions],["apinone",[]],
    ["apicatalog",[A,grant(order),grant(paged)],dbPermissions],
    ["apifence",[...dual,grant(paged,"B",["华东","华西"])]]
  ];
  for (const args of matrix){
    await provision(...args);
    console.log("provisioned",args[0]);
  }
  const {trial,business,writes}=await qa();
  console.log({trial,business,writes});
}
