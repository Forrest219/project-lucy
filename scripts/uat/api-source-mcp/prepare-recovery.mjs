// Local-only, fresh private staging directory. The application image remains untouched.
import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,copyFileSync, mkdirSync} from "node:fs";
import {join,resolve} from "node:path";
const out=resolve(process.argv[2]),suite="scripts/uat/api-source-mcp";
const project=process.env.RECHECK_PROJECT;
if(!/^lucy0207recheckc[89][a-z0-9]{0,6}$/.test(project))throw Error("set a fresh RECHECK_PROJECT with prefix lucy0207recheckc8 or lucy0207recheckc9");
execFileSync(process.execPath,[suite+"/prepare.mjs",out]);
const gov="deploy/compose/docker-compose.api-source-governance.yml";
writeFileSync(join(out,gov),readFileSync(gov,"utf8").replaceAll("55237","55347").replaceAll("57237","57347").replaceAll("59237","59347"));
for(const name of ["recovery.mjs","offline-proof.mjs","expiry.mjs","collect-recovery.mjs","reconcile-delivery.mjs"])copyFileSync(join(suite,name),join(out,suite,name));
mkdirSync(join(out,"observations"),{mode:0o700});
execFileSync(process.execPath,[suite+"/governance-fence.mjs","prepare"],{cwd:out,env:{...process.env,LUCY_API_UAT_GOVERNANCE:"1"}});
copyFileSync(join(suite,"run-recovery.sh"),join(out,"run-recovery.sh"));
// Point redirects at the other HTTPS container. Count any hop independently of the first server.
const fixture=join(out,"inbox/uat-api-source-mcp/marker-origin.mjs");
const redirect=readFileSync(fixture,"utf8");
if(!redirect.includes('location:"/unexpected"')) throw Error("redirect fixture changed");
writeFileSync(fixture,redirect.replace('location:"/unexpected"','location:"https://api-source-shifted:8443/unexpected"'));
