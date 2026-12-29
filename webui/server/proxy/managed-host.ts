/** Only server-installed policy selects the SPI endpoint and physical objects. */
import { readFile, lstat, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { ManagedHost } from "./managed-gateway.js";
import { parseWire } from "../modules/data-modeling/managed-batch.js";
import {
  isDataModelingEnabled, probeDataModelingCapabilities,
  resolveDataModelingEndpoint, resolveDataModelingBearerToken
} from "../modules/data-modeling/config.js";
import { createReceiptReader } from "../modules/data-modeling/batch-receipt-reader.js";
import type { ManagedProductRegistration, TrustedColumn } from "../modules/data-modeling/managed/contracts.js";

async function scan(connection:string, schema:string, names:string[], target=false) {
  const { resolveProjectRoot, readConnections } = await import("../project.js");
  const { readSchemaColumns } = await import("../schema-structure.js");
  const root=await resolveProjectRoot();
  if (!names.length || new Set(names).size !== names.length) throw Error("invalid physical set");
  const result = await readSchemaColumns(root, connection, schema, {
    tables: names, mode:"per-table", requestTimeoutMs: 3000,
    async readConnectionsImpl(project) {
      const configs=await readConnections(project);
      const matches=configs.filter(c=>c.id===connection);
      if(matches.length!==1 || (target && matches[0].driver?.toLowerCase()!=="mysql"))
        throw Error("physical connection mismatch");
      return configs;
    }
  });
  if (result.status!=="ok" || result.rejections?.length || result.deferred?.length ||
      result.columns.some(c=>!names.includes(c.table)))
    throw Error("physical metadata unavailable");
  return names.map(name => {
    const columns:TrustedColumn[]=result.columns.filter(c=>c.table===name).map(c=>{
      if (!c.column || !c.dataType.trim() || typeof c.nullable!=="boolean")
        throw Error("missing column evidence");
      return {name:c.column,type:c.dataType.trim().toUpperCase(),nullable:c.nullable};
    });
    if(!columns.length || new Set(columns.map(c=>c.name)).size!==columns.length)
      throw Error("ambiguous physical columns");
    return {name,columns};
  });
}

export async function readPhysical(r:ManagedProductRegistration) {
  const views=await scan(r.connection_id,r.database,r.contract.views.map(v=>v.name),true);
  const sources=[];
  for(const source of r.source_targets){
    const [row]=await scan(source.connection_id,source.schema,[source.table]);
    sources.push({...source,columns:row.columns});
  }
  return {target:{engine:r.contract.engine,connection_id:r.connection_id,schema:r.database,views},sources};
}

/** Undefined means there is no deployment. Invalid configured policy must not downgrade to legacy. */
export async function readManagedPolicy() {
  const path=process.env.LUCY_MANAGED_BATCH_REGISTRY;
  if(!path) return;
  const info=await lstat(path);
  if(!isAbsolute(path) || await realpath(path)!==path || !info.isFile() || (info.mode & 0o022) ||
     ![0,process.getuid?.()].includes(info.uid) || info.size>2*1024*1024) throw Error("invalid registry");
  const doc=parseWire(await readFile(path,"utf8")) as Pick<ManagedHost,"registry"|"aliases"|"reviewers"|"intake"> & { consumption?: unknown };
  const {registry}=doc;
  if(!Array.isArray(registry?.principals) || !Array.isArray(registry.registrations) ||
    !registry.registrations.length || !Array.isArray(doc.reviewers) ||
    new Set(registry.principals.map(p=>p.subject_id)).size!==registry.principals.length ||
    new Set(registry.registrations.map(r=>JSON.stringify([r.publisher_id,r.product_id,r.revision_id]))).size
      !==registry.registrations.length) throw Error("invalid registration");
  const ids=new Set(registry.registrations.map(r=>r.connection_id.trim().toLowerCase()));
  if(ids.has("")) throw Error("invalid dedicated connection");
  const aliases:Record<string,string>=Object.create(null);
  for (const [key,value] of Object.entries(doc.aliases ?? {})) {
    const normalized=key.trim().toLowerCase();
    const target=value.trim().toLowerCase();
    if(!normalized || !ids.has(target) || ids.has(normalized) || aliases[normalized])
      throw Error("invalid managed alias");
    aliases[normalized]=target;
  }
  return {...doc, aliases, reserved: new Set([...ids, ...Object.keys(aliases)])};
}

/** The isolation boundary survives publication pauses and module shutdown. */
export async function reservedManagedConnections(): Promise<Set<string>> {
  return (await readManagedPolicy())?.reserved ?? new Set<string>();
}

export async function loadManagedHost():Promise<ManagedHost|undefined> {
  const doc=await readManagedPolicy();
  if(!doc || !isDataModelingEnabled()) return;
  const {registry}=doc;
  const endpoint=resolveDataModelingEndpoint();
  const token=resolveDataModelingBearerToken();
  if(!endpoint || !token) throw Error("service peer unavailable");
  const request:typeof fetch=(url,init)=>{
    const headers=new Headers(init?.headers);
    headers.set("Authorization","Bearer "+token);
    return fetch(url,{...init,headers,redirect:"error"});
  };
  const spi=createReceiptReader(endpoint,request);
  return {
    registry,aliases:doc.aliases,reviewers:doc.reviewers,intake:doc.intake===true,
    spi, read:readPhysical,
    async capabilities(){
      const probe=await probeDataModelingCapabilities({fetchImpl:request,config:{modules:{data_modeling:{timeoutMs:3000}}}});
      if(!probe.ok) throw Error("capabilities unavailable");
      return probe.capabilities;
    }
  };
}
