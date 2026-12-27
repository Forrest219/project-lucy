#!/usr/bin/env node
// No command-line secret. Optional argument is the complete QA mode patch.
import { readFileSync } from "node:fs";
const key = readFileSync(new URL("../../../inbox/uat-api-source-mcp/qa-key", import.meta.url),"utf8").trim();
const patch=process.argv[2];
const result=await fetch("http://127.0.0.1:59207/"+(patch?"mode":"stats"), {
  method:patch?"POST":"GET",
  headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
  body:patch?JSON.stringify(JSON.parse(patch)):undefined,
  redirect:"error",signal:AbortSignal.timeout(4000)
});
console.log(JSON.stringify(await result.json()));
if (!result.ok) process.exitCode=1;
