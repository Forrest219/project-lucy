import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { open } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ApiSourceError, isIdentifier, validateContract, validBusinessScope, type ApiContract } from "./contract.js";
import { strictJson } from "./json.js";

// Only deployment policy may bind an operation to network and credential material.
// Runtime contracts never accept arbitrary hosts, headers, raw API keys or paths to files.
const atom = z.string().trim().min(1).max(256);
const targetSchema = z.strictObject({
  base_url: atom,
  allowed_cidrs: z.array(atom).min(1).max(64),
  credential_file: atom,
  credential_version: atom,
  principal: atom,
  policy_version: atom,
  ca_file: atom.optional(),
  auth: z.enum(["bearer", "api_key"]).default("bearer"),
  operations: z.array(z.strictObject({
    contract: z.unknown(),
    scopes: z.array(atom).min(1).max(256),
    isolation_evidence: atom,
    read_only: z.literal(true),
    pre_filter: z.literal(true)
  })).min(1).max(100)
});

function deny(): never { throw new ApiSourceError("source_unavailable"); }

async function read(path: string | undefined, max: number): Promise<string> {
  if (!path || !isAbsolute(path)) deny();
  const fd = await open(path,"r");
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > max) deny();
    return await fd.readFile("utf8");
  } finally { await fd.close(); }
}

async function configuration(): Promise<Record<string,unknown>> {
  if (process.env.LUCY_API_SOURCES_ENABLED !== "1") deny();
  const parsed = strictJson(await read(process.env.LUCY_API_TARGETS_FILE, 1024 * 1024));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) deny();
  return parsed as Record<string,unknown>;
}

const mappedV4 = new BlockList();
mappedV4.addSubnet("::ffff:0:0",96,"ipv6");
const disallowed = new BlockList();
for (const [network,prefix] of [
  ["0.0.0.0",8], ["127.0.0.0",8], ["169.254.0.0",16], ["224.0.0.0",3],
  ["100.100.100.200",32], ["168.63.129.16",32]
] as const) disallowed.addSubnet(network,prefix,"ipv4");
for (const [network,prefix] of [
  ["::",96], ["fe80::",10], ["ff00::",8], ["fd00:ec2::254",128],
  ["64:ff9b::",96], ["2002::",16], ["2001::",32]
] as const) disallowed.addSubnet(network,prefix,"ipv6");

export function approvedAddresses(cidrs: string[]): (address:string)=>boolean {
  const approved = new BlockList();
  for (const cidr of cidrs) {
    const [base,prefix,...extra] = cidr.split("/");
    const v = isIP(base);
    if (!v || base.includes("%") || extra.length) deny();
    if (prefix === undefined) approved.addAddress(base,v===6 ? "ipv6":"ipv4");
    else {
      if (!/^\d+$/.test(prefix) || Number(prefix)<1 || Number(prefix)>(v===6?128:32)) deny();
      approved.addSubnet(base,Number(prefix),v===6 ? "ipv6":"ipv4");
    }
  }
  return address => {
    const v = isIP(address);
    const family = v===6 ? "ipv6":"ipv4";
    return !!v && !(v===6 && mappedV4.check(address,"ipv6")) && !address.includes("%") && !disallowed.check(address,family) &&
      approved.check(address,family);
  };
}

async function loadTarget(name:string, raw:unknown, monitor?:(file:string)=>void) {
    const t = targetSchema.parse(raw);
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[a-z0-9_~-][a-z0-9._~-]*)*\/?$/i.test(t.base_url)) deny();
    const url = new URL(t.base_url);
    if (isIP(url.hostname) || /(^|\.)(localhost|metadata|metadata\.google\.internal|kubernetes\.default\.svc)\.?$/i.test(url.hostname) ||
        /^\/(?:api\/admin|admin|mcp|metrics|readyz|healthz)(?:\/|$)/i.test(url.pathname)) deny();
    const operations = t.operations.map(op => {
      const contract = validateContract(op.contract);
      if (contract.target_id!==name || op.scopes.some(s=>!validBusinessScope(contract,s)) ||
          new Set(op.scopes).size!==op.scopes.length) deny();
      return {contract,scopes:op.scopes};
    });
    monitor?.(t.credential_file);
    if (t.ca_file) monitor?.(t.ca_file);
    const allow = approvedAddresses(t.allowed_cidrs);
    const ca = t.ca_file ? await read(t.ca_file, 256*1024) : undefined;
    const credential = (await read(t.credential_file, 8192)).trim();
    if (!/^[\x21-\x7e]+$/.test(credential)) deny();
    const digest = createHash("sha256").update(JSON.stringify([t,ca,credential])).digest("hex");
    return {
      digest, operations, url, ca, allow,
      authHeader: t.auth === "bearer" ? {name:"Authorization",value:"Bearer " + credential} :
        {name:"X-API-Key",value:credential}
    };
}

type Snapshot = Pick<Awaited<ReturnType<typeof loadTarget>>,"operations"|"digest">;
function match(c:ApiContract, target:Snapshot|undefined) {
  if (!target) deny();
  const ops=target.operations.filter(op=>isDeepStrictEqual(op.contract,c));
  if (ops.length!==1) deny();
  return {digest:target.digest,scopes:[...ops[0].scopes]};
}

// Scope compilation and send barriers must be synchronous. Refresh at request
// boundaries, reject after policy/secret changes, never cache secret material.
// Each outgoing HTTPS attempt independently reopens and verifies the files.
let snapshots=new Map<string,Snapshot>();
let watchers:FSWatcher[]=[];
let activeFile:string|undefined;
let expires=0;
let pending:Promise<void>|undefined;

async function refresh() {
  const path=process.env.LUCY_API_TARGETS_FILE;
  let next=new Map<string,Snapshot>();
  const observed:FSWatcher[]=[];
  let changed=false;
  let installed=false;
  function invalidate() {
    changed=true;
    if (installed) void refreshTargets();
  }
  const watched=new Set<string>();
  function monitor(file:string) {
    if (watched.has(file)) return;
    observed.push(watch(file,{persistent:false},invalidate).on("error",invalidate));
    watched.add(file);
  }
  try {
    if (!path || process.env.LUCY_API_SOURCES_ENABLED!=="1") deny();
    monitor(path);
    for (let attempt=0; attempt<3; attempt++) {
      changed=false;
      const candidate=new Map<string,Snapshot>();
      try {
        const config=await configuration();
        if (Object.keys(config).length>100) throw new Error("target_limit");
        for (const [name,raw] of Object.entries(config)) {
          if (!isIdentifier(name)) continue;
          try {
            const {operations,digest}=await loadTarget(name,raw,monitor);
            candidate.set(name,{operations,digest});
          } catch { /* isolate a malformed or revoked target */ }
        }
      } catch {
        candidate.clear();
        if ((changed || snapshots.size>0) && attempt<2) {
          await new Promise(resolve=>setTimeout(resolve,25));
          continue;
        }
        next.clear();
        break;
      }
      if (!changed) { next=candidate; break; }
      next.clear();
      if (attempt<2) await new Promise(resolve=>setTimeout(resolve,25));
    }
  } catch { next.clear(); }
  for (const watcher of watchers) watcher.close();
  watchers=observed;
  snapshots=next;
  activeFile=path;
  expires=Date.now()+10000;
  installed=true;
}

export function refreshTargets():Promise<void> {
  return pending ??= refresh().finally(()=>{pending=undefined;});
}

function active(){
  return process.env.LUCY_API_SOURCES_ENABLED==="1" && activeFile===process.env.LUCY_API_TARGETS_FILE && Date.now()<expires;
}

export function listTargetIds():string[] { return active() ? [...snapshots.keys()].sort() : []; }
export function targetDigest(c:ApiContract):string {
  return match(c,active() ? snapshots.get(c.target_id) : undefined).digest;
}
export function targetScopes(c:ApiContract):string[] {
  return match(c,active() ? snapshots.get(c.target_id) : undefined).scopes;
}

export async function resolveTarget(c:ApiContract) {
  try {
    const target=await loadTarget(c.target_id,(await configuration())[c.target_id]);
    return {...target,...match(c,target)};
  } catch { return deny(); }
}
