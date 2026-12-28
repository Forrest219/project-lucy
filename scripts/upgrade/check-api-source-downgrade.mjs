#!/usr/bin/env node
/** Offline gate for rollback to an older build. Read source bytes only.
 * Never execute the rollback candidate, grant an exception based on a version
 * label or print deployment data. Bind the checked tree to the image used.
 */
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

// Conservative initial compatibility set. A change in these components
// requires a migration review before replacing the trusted running build.
export const contractFiles = [
  "modules/api-sources/store.ts", "modules/api-sources/contract.ts",
  "modules/api-sources/grants.ts", "modules/api-sources/admin.ts",
  "modules/api-sources/targets.ts", "admin/access-config.ts", "admin/roles.ts",
  "access-store/wal-joint-rows.ts", "runtime/start-split-test-plane.ts",
  "proxy/identity.ts", "proxy/acl.ts", "proxy/authorization-barrier.ts", "proxy/mcp-proxy.ts"
];
function regular(file) {
  const stat=lstatSync(file);
  if (!stat.isFile() || !stat.size) throw Error("unverified_file");
  return stat;
}
export function checkDowngrade({project,current,target,db}) {
  if (![project,current,target].every(p=>typeof p==="string" && isAbsolute(p)) ||
      (db!==undefined && !isAbsolute(db))) throw Error("absolute_paths_required");
  regular(join(project,"ktx.yaml"));
  const state=db??join(project,".ktx-ui","api-sources.sqlite");
  try { regular(state); }
  catch (error) {
    if (error.code!=="ENOENT") throw error;
    // Missing state alone cannot prove a formerly granted installation safe.
    const acl=join(project,"webui","config","access.yaml");
    const wal=join(project,".lucy-access","access.sqlite");
    regular(acl);
    let hasWal=true;
    try { regular(wal); } catch (e) { if (e.code==="ENOENT") hasWal=false; else throw e; }
    if (!hasWal && !readFileSync(acl,"utf8").includes("api_sources")) return "legacy_without_api_state";
  }
  for (const name of contractFiles) {
    const from=join(current,"webui/server",name), to=join(target,"webui/server",name);
    regular(from);
    regular(to);
    if (!readFileSync(from).equals(readFileSync(to))) throw Error("api_source_incompatible");
  }
  return "matching_api_source_contract";
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const {values}=parseArgs({options:{project:{type:"string"},current:{type:"string"},target:{type:"string"}}});
    const reason=checkDowngrade({...values,db:process.env.LUCY_API_SOURCES_DB || undefined});
    console.log(JSON.stringify({decision:"allow",reason}));
  } catch {
    console.error(JSON.stringify({decision:"block",reason:"api_source_compatibility_unverified"}));
    process.exitCode=2;
  }
}
