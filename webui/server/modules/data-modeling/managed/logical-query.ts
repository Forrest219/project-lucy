import type { ManagedSwitch, Binding } from "./switch.js";
import type { StagedBatchRecord } from "../staging.js";
import { digest } from "../managed-batch.js";
import { parseLatestAttempt, projectManagedConsumption } from "./projection.js";

export type ManagedQueryPort = (subject: string, args: unknown) => Promise<unknown>;
export interface ManagedMetric {
  connectionId: string;
  org: string;
  product: string;
  logicalId: string;
  measure: string;
  unit: string;
  precision: number;
  // Installed server-side metric. The client cannot supply SQL, filters or physical identifiers.
  execute: (subject:string, batch:StagedBatchRecord, binding:Binding) => Promise<{
    value: string; source: string; generation:number; scopeDigest?:string;
  }>;
  latest: (batch:StagedBatchRecord) => Promise<unknown>;
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("managed_query_denied");
}

export function managedQueryPort(controller:ManagedSwitch, metrics:ManagedMetric[]): ManagedQueryPort {
  const definitions = new Map<string, ManagedMetric>();
  for (const m of metrics) {
    check(m.org && m.product && m.unit && Number.isSafeInteger(m.precision) &&
      m.precision >= 0 && m.precision <= 30);
    check([m.connectionId,m.logicalId,m.measure].every(s => /^[a-z][a-z0-9_]{0,62}$/.test(s)));
    const key = digest({connectionId:m.connectionId,measures:[{field:m.logicalId+"."+m.measure}]});
    check(!definitions.has(key));
    definitions.set(key,{...m});
  }
  return async (subject,args) => {
    const metric = definitions.get(digest(args));
    check(metric);
    return controller.read(metric.org,metric.product,subject,async (batch,binding)=>{
      const m = batch.managedBatch;
      check(m && m.state === "active");
      const view = m.views.find(v=>v.logical_id===metric.logicalId);
      check(view && !m.views.some(v=>v.name.toLowerCase()===metric.logicalId));
      const result = await metric.execute(subject,batch,binding);
      check(result.source===view.name && result.generation===binding.generation &&
        (!binding.scope || result.scopeDigest===digest(binding.scope)));
      check(typeof result.value === "string" && /^-?\d{1,65}(?:\.\d{1,30})?$/.test(result.value) &&
        (result.value.split(".")[1]?.length ?? 0)<=metric.precision);
      const latest = parseLatestAttempt(await metric.latest(batch).catch(()=>null));
      const projection = projectManagedConsumption({
        active:{...m,state:"active",unit:metric.unit}, pending:null,
        latest_attempt:latest && latest!=="invalid"?latest:undefined
      });
      return {
        headers:[metric.measure], rows:[[result.value]], unit:metric.unit, precision:metric.precision,
        source:metric.logicalId, grain:batch.bundle.target_storage.views.find(v => v.name === view.name)?.grain, consumption:projection.consumption,
        latest_attempt:projection.latest_attempt, source_watermark:null
      };
    });
  };
}
