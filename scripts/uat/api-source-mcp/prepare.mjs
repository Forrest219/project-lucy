// Stage a fresh private Compose fixture. Never copy an existing deployment's state or identities.
import {mkdirSync,copyFileSync,writeFileSync,readFileSync,existsSync,lstatSync} from "node:fs";
import {join,dirname,resolve} from "node:path";
import {execFileSync} from "node:child_process";
const root=process.cwd(), out=resolve(process.argv[2]);
if(!/^\/private\/tmp\/lucy0207-recheck\.[A-Za-z0-9]+\/run$/.test(out) || existsSync(out)) throw Error("Require a new, private .../run directory");
const parent=lstatSync(dirname(out));
if (!parent.isDirectory() || (parent.mode & 0o077) || parent.uid!==process.getuid()) throw Error("Use a private mktemp directory");
const project=process.env.RECHECK_PROJECT??"lucy0207recheck";
if(!/^lucy0207recheck[a-z0-9]{0,14}$/.test(project)) throw Error("Require an isolated project");
const suite="scripts/uat/api-source-mcp/";
const deploy="deploy/compose/docker-compose.";
function stage(name,change=s=>s){
  const file=join(out,name);
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const src=readFileSync(join(root,name),"utf8");
  writeFileSync(file,change(src));
}
for(const name of ["sqlite-demo","api-source-mcp","demo.split","demo.split-wal"])
  stage(deploy+name+".yml",s=>s.replaceAll("55207","55347").replaceAll("57207","57347").replaceAll("59207","59347"));
for(const name of ["setup","fixture","client","seed","collect-recheck","journey","audit","governance-fence","governance-retention","governance","recheck"])
  stage(suite+name+".mjs",s=>s.replaceAll("55207","55347").replaceAll("57207","57347").replaceAll("59207","59347")
    .replaceAll("55237","55347").replaceAll("57237","57347").replaceAll("59237","59347")
    .replaceAll("lucy0207gov",project).replaceAll('"lucy0207"',JSON.stringify(project)));
stage("scripts/upgrade/check-api-source-downgrade.mjs");
stage("webui/server/__tests__/fixtures/api-source-daily.json");
stage("webui/package.json");
mkdirSync(join(out,"examples/sqlite-demo/fixture"),{recursive:true});
const db="examples/sqlite-demo/fixture/sqlite-demo-fixture.sqlite";
copyFileSync(join(root,db),join(out,db));
for(const name of ["recheck.sh","recheck.yml","run-recheck.sh"]) writeFileSync(join(out,name),readFileSync(join(root,suite+name),"utf8").replaceAll("lucy0207recheck",project));
execFileSync(process.execPath,[suite+"setup.mjs","--recheck"],{cwd:out});
