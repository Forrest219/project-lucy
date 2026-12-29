// Via "compose run --rm --no-deps ...", only after the dedicated split service is stopped.
// Verify and stage with the candidate's own T10 CLI. Never overwrite audit history or WAL.
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {readFileSync,mkdirSync,writeFileSync,renameSync,copyFileSync,constants,existsSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
const require=createRequire(import.meta.url);
const root="/data/lucy", dir=root+"/.ktx-ui/c8-proof";
const result={verified:false};
function assert(v,name){if(!v)throw Error(name)}
assert(process.env.LUCY_API_TARGETS_FILE==="/run/lucy-uat/targets.json" && process.env.LUCY_WEBUI_TEST_PROFILE==="1" && process.env.LUCY_SPLIT_WAL_WRITE_TEST==="1","guard");
function cli(...args){
  const run=spawnSync(process.execPath,["--import","tsx","server/access-store/wal-rollback-cli.ts",...args],{encoding:"utf8",timeout:45000});
  const payload=JSON.parse(run.stdout.trim().split("\n").at(-1) || "{}");
  result[args[0]]=payload.status??"invalid";
  assert(!run.status && !["blocked","refused","usage_error"].includes(payload.status),"rollback-"+args[0]);
  return payload;
}
const file=(path)=>readFileSync(path,"utf8");
function revocations(path){
  const db=new (require("better-sqlite3"))(path,{readonly:true,fileMustExist:true});
  const rows=db.prepare("SELECT token_hash,revoked_at,reason FROM revoked_tokens ORDER BY token_hash").all();
  db.close();return rows;
}
try{
  mkdirSync(dir,{mode:0o700,recursive:true});
  const bundle=cli("export","--root",root,"--bundle-root",dir+"/bundle");
  const proof=cli("verify","--bundle",bundle.bundleDir);
  const {policyRev,counts}=proof.manifest;
  Object.assign(result,{policyRev,receipts:counts.receipts,revoked:counts.revokedTokens});
  assert(policyRev===1 && counts.receipts===1 && counts.revokedTokens===0,"unexpected-mutation");
  function stage(){return cli("stage","--bundle",bundle.bundleDir,"--wal-root",root,"--stage-root","/tmp/c8-t10-stage")}
  const {stageDir}=stage(), name="/webui/config/access.yaml",db="/.ktx-ui/audit.sqlite";
  const canonical=file(stageDir+name),old=file(root+name);
  const {parse}=require("yaml");
  const original=parse(old),projected=parse(canonical);
  result.identicalRaw=old===canonical;
  // Mirror only the two explicit migration normalizations in wal-migration-preparation.ts:33–44.
  // Preserve the full value and order of every other field, including hashes and non-empty expiry times.
  let omittedHints=0,absentExpiry=0;
  for (const user of original.users) for(const token of user.tokens??[]){
    if(typeof token.token_hint==="string"){delete token.token_hint;omittedHints++}
    if(!Object.hasOwn(token,"expires_at")){token.expires_at=null;absentExpiry++}
  }
  Object.assign(result,{omittedHints,absentExpiry,sameAccess:isDeepStrictEqual(projected,original)});
  result.sameRevoked=isDeepStrictEqual(revocations(stageDir+db),revocations(root+db));
  assert(result.sameAccess && result.sameRevoked,"state-drift");
  assert(stage().status==="already_staged","final-verification");
  if(!existsSync(dir+"/prior.yaml"))copyFileSync(root+name,dir+"/prior.yaml",constants.COPYFILE_EXCL);
  writeFileSync(root+name+".c8-approved",canonical,{mode:0o600,flag:"wx"});
  renameSync(root+name+".c8-approved",root+name);
  result.verified=file(root+name)===canonical;
}catch(e){result.blockedAt=/^(rollback-(export|verify|stage)|unexpected-mutation|state-drift|final-verification)$/.test(e.message)?e.message:"offline-check";}
console.log(JSON.stringify(result));
