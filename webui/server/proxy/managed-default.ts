import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isDataModelingEnabled } from "../modules/data-modeling/config.js";
import { digest, parseWire } from "../modules/data-modeling/managed-batch.js";
import { executeManagedBatchPreview } from "../modules/data-modeling/managed-batch-wiring.js";
import type { ManagedMetric } from "../modules/data-modeling/managed/logical-query.js";
import type { SourceGrant } from "../modules/data-modeling/managed/row-scope.js";
import type { StagedBatchRecord } from "../modules/data-modeling/staging.js";
import { managedMembership } from "./acl.js";
import { managedStagingBase, managedEvidence } from "./managed-gateway.js";
import { readManagedPolicy } from "./managed-host.js";
import { readAggregate, type LocalPeer } from "./managed-peer.js";
import type { ManagedInstallation } from "./managed-service.js";

type Metric = Pick<ManagedMetric,"connectionId"|"logicalId"|"measure"|"unit"|"precision"> & {aggregate:string};
type Product = LocalPeer & {
  org:string; product:string; roles:string[]; grants?:SourceGrant[];
  outside?:Record<string,string|number>; metrics:Metric[];
};
type Consumption = { readerPort:number; products:Product[] };

function check(value:unknown): asserts value {
  if (!value) throw Error("managed_installation_invalid");
}
const port = (n:number) => Number.isSafeInteger(n) && n > 0 && n <= 65535;
const identifier = (s:string) => typeof s === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(s);

async function directory(path:string) {
  const stat = await lstat(path);
  check(isAbsolute(path) && await realpath(path) === path && stat.isDirectory() &&
    !(stat.mode & 0o022) && [0, process.getuid?.()].includes(stat.uid));
}

export async function defaultManagedInstallation():Promise<ManagedInstallation|undefined> {
  if (!isDataModelingEnabled()) return;
  const doc = await readManagedPolicy();
  if (!doc || doc.consumption === undefined) return;
  const config = doc.consumption as Consumption;
  check(config && port(config.readerPort) && Array.isArray(config.products) && config.products.length);
  const {products} = config;
  const pinned = digest(config);
  const metrics:ManagedMetric[] = [];
  const find = (org:string, product:string) => {
    const hits = products.filter(p=>p.org === org && p.product === product);
    check(hits.length === 1);
    return hits[0];
  };
  const current = async (p:Product) => {
    const next = await readManagedPolicy();
    check(isDataModelingEnabled() && next?.consumption && digest(next.consumption) === pinned);
    await directory(p.directory);
    return next;
  };
  const reviewer = async (uid:string,p:Product) => {
    const policy = await current(p);
    const registrations = policy.registry.registrations.filter(r=>r.product_id === p.product);
    check(registrations.length && registrations.every(r=>r.org_id === p.org));
    const hits = policy.reviewers.filter(r=>r.subject_id === uid && r.product_id === p.product);
    const r = hits[0];
    check(hits.length === 1 && r.kind === "human" && r.independent === true &&
      r.can_preview === true && r.full_view_scope === true && Array.isArray(r.allowed_views) &&
      registrations.every(reg=>reg.contract.views.every(v=>r.allowed_views.includes(v.logical_id))));
    return r;
  };
  const view = (batch:StagedBatchRecord,id:string) => {
    const views = batch.managedBatch?.views.filter(v=>v.logical_id === id);
    check(views?.length === 1);
    return views[0].name;
  };
  const ports = new Set([config.readerPort]);
  const directories = new Set<string>();
  for (const p of products) {
    check(find(p.org,p.product) === p && port(p.queryPort) && !ports.has(p.queryPort) &&
      identifier(p.connection) && !directories.has(p.directory) &&
      Array.isArray(p.roles) && p.roles.length && new Set(p.roles).size === p.roles.length &&
      p.roles.every(role=>typeof role === "string" && role.trim()) &&
      Array.isArray(p.metrics) && p.metrics.length);
    ports.add(p.queryPort);
    directories.add(p.directory);
    await directory(p.directory);
    const registered = doc.registry.registrations.filter(r=>r.product_id === p.product && r.org_id === p.org);
    check(registered.length && registered.every(r=>r.contract.views.every(v=>
      p.metrics.some(m=>m.logicalId === v.logical_id))));
    for (const m of p.metrics) {
      check(identifier(m.aggregate) && typeof m.unit === "string" && m.unit.trim() &&
        !doc.reserved.has(m.connectionId));
      metrics.push({
        ...m, org:p.org, product:p.product,
        async execute(_subject,batch,binding) {
          await current(p);
          const source = view(batch,m.logicalId);
          const value = await readAggregate(p,source,m.aggregate);
          const observed = parseWire(await readFile(join(p.directory,"proxy.json"),"utf8")) as
            {generation:number;scopeDigest?:string};
          return {value,source,generation:observed.generation,scopeDigest:observed.scopeDigest};
        },
        async latest() {
          return parseWire(await readFile(join(p.directory,"latest-attempt.json"),"utf8"));
        }
      });
    }
  }
  return {
    readerPort:config.readerPort, metrics,
    async access(subject,batch) {
      const m = batch.managedBatch!;
      const p = find(m.org_id,m.product_id);
      await current(p);
      const acl = await managedMembership(subject);
      return {...acl,roles:acl.roles.filter(r=>p.roles.includes(r)),grants:p.grants};
    },
    async preview(actor,batch) {
      const m = batch.managedBatch!;
      const p = find(m.org_id,m.product_id);
      const user = await reviewer(actor,p);
      const evidence = await managedEvidence(batch,false);
      const store = await managedStagingBase();
      let total = 0, sample = 0;
      for (const v of m.views) {
        const result = await executeManagedBatchPreview({scope:{
          org_id:m.org_id,environment:m.environment,receipt_id:m.receipt_id,product_id:m.product_id,
          revision_id:m.revision_id,run_id:m.run_id,logical_id:v.logical_id
        },limit:50},{...evidence,base:store,reviewer:user});
        check(result.ok);
        total += result.preview.row_count;
        sample = Math.min(50,sample + result.preview.sample_count);
      }
      return {total,sample,truncated:total>sample};
    },
    resolveProduct(org,product) {
      const p = find(org,product);
      return {
        directory:p.directory,
        async approvalRoles(uid) {
          await reviewer(uid,p);
          return [...p.roles];
        },
        async sourceGrants() { await current(p); return p.grants ?? []; },
        async probe(batch,binding) {
          await current(p);
          for (const metric of p.metrics) {
            const name = view(batch,metric.logicalId);
            const value = await readAggregate(p,name,metric.aggregate);
            check((value.split(".")[1]?.length ?? 0) <= metric.precision);
            await readAggregate(p,name,metric.aggregate,true);
            const scoped = binding.scope?.find(row=>row.view === name);
            for (const key of scoped?.predicates ?? []) {
              const outside = p.outside?.[key.field];
              check(outside !== undefined && typeof outside === typeof key.value &&
                outside !== key.value && (Number.isSafeInteger(outside) ||
                  (typeof outside === "string" && outside.trim())));
              await readAggregate(p,name,metric.aggregate,false,{field:key.field,value:outside});
            }
          }
          return {authorizedRead:true,unauthorizedDenied:true,outsideScopeDenied:true};
        }
      };
    }
  };
}
