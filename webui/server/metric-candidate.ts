import type { MetricImportRowResult } from "../shared/metric-import.js";
import { METRIC_SCHEMA_VERSION, parseMetricId, type MetricDomainFile, type MetricItem, type MetricItemInput } from "../shared/metric-schema.js";
import { metricActionNames, metricActionTuple, type MetricAction } from "../shared/metric-actions.js";
import { matchesDuty, type DutyPolicy } from "./auth/duty-policy.js";
import { computePolicyDigest as digest } from "./config-digest.js";
import { metricGrants, metadataRights } from "./metric-duty.js";
import { readImage, type MetricImage } from "./metric-intents.js";
import {
  planMetricImport, readDomainFileIfExists, resolveSafeDomainFilePath, serializeMetricDomainFile, validateImportRows,
  validateMetricInput, withServerTimestamps, type MetricBulkUpsertInputRow, type MetricBulkUpsertPolicy
} from "./metric-store.js";

export type Duty = { uid:string; policy:DutyPolicy };
export type Source = { connection:string; source:string };
export type MetricPlan = {
  import_rows?: Array<Pick<MetricImportRowResult, "row" | "id" | "action">>;
  targets:string[]; required_actions:MetricAction[]; sources:Source[];
  base_revision:string | null; domains_hash:string; dependencies:string; candidate_hash:string;
  duty_generation:number; duty_digest:string; high_impact:boolean; importing:boolean;
};
export class MetricRefusal extends Error {
  constructor(readonly status:number, readonly code:string, message:string) { super(message); }
}
export function invalid(): never { throw new MetricRefusal(400, "METRIC_SCHEMA_INVALID", "请核对指标内容、目标及请求控制字段。"); }
export function denied(): never { throw new MetricRefusal(403, "METRIC_DUTY_DENIED", "缺少本次操作所需的完整指标或来源授权，请联系所有者。"); }
export function conflict(): never { throw new MetricRefusal(409, "METRIC_OPERATION_CONFLICT", "操作标识或内容不一致，请核对原回执后重新预演。"); }
export function stale(): never { throw new MetricRefusal(412, "METRIC_REVISION_STALE", "指标、来源或授权已变化，请刷新后重新预演。"); }
export function missing(): never { throw new MetricRefusal(404, "METRIC_NOT_FOUND", "未找到可访问的指标或操作。"); }
export function required(): never { throw new MetricRefusal(428, "METRIC_PREVIEW_REQUIRED", "请先预演并携带确认信息、版本和幂等键。"); }
export function metricRevision(item: MetricItem) { return '"' + digest({ schema:1, item }) + '"'; }
export function keyFor(id:string) {
  const target = parseMetricId(id);
  if (!target || id !== target.domain + "." + target.name) invalid();
  return target.domain + "/" + target.name;
}
export function authorized(duty:Duty, action:MetricAction, id:string) {
  return matchesDuty(metricGrants(duty.policy), duty.uid, { ...metricActionTuple(action), object_key:keyFor(id) });
}
export function availableActions(duty:Duty, id?:string) {
  return metricActionNames.filter(a => id ? authorized(duty, a, id) : duty.policy.duty_grants.some(g =>
    g.subject_account_uid === duty.uid && g.capabilities.some(c => digest(c) === digest(metricActionTuple(a)))));
}

export async function checkSources(duty:Duty, sources:Source[]) {
  if (!sources.length) return "";
  const { loadSourceMapSnapshot } = await import("./proxy/acl.js");
  const map = await loadSourceMapSnapshot({fresh:true}).catch(() => null);
  const canRead = metadataRights(duty, map);
  if (!map || sources.some(s => !canRead(s.connection, s.source))) denied();
  return map.version;
}
function content(m: MetricItem) {
  const { updated_at, updated_by, governance, binding, id, name, domain, ...business } = m;
  const { updated_at:at, updated_by:by, status, ...governanceFields } = governance;
  return { ...business, governance:governanceFields };
}
export function lifecycle(previous: MetricItem | undefined, next: MetricItem | undefined): MetricAction[] {
  if (!next) return ["delete"];
  const actions: MetricAction[] = [];
  const from = previous?.governance.status;
  const to = next.governance.status;
  if (!previous) actions.push("draft.create");
  else {
    if (previous.id !== next.id) actions.push("move");
    if (digest(content(previous)) !== digest(content(next))) actions.push((from + ".update") as MetricAction);
  }
  if (from !== to) {
    if (from === "deprecated") actions.push("restore");
    if (from === "certified" && to === "draft") actions.push("uncertify");
    if (to === "certified") actions.push("certify");
    if (to === "deprecated") actions.push("deprecate");
  }
  if (digest(previous?.binding ?? { status:"unbound" }) !== digest(next.binding)) actions.push("binding.apply");
  return actions;
}
export type ImportInput = {
  rows:MetricBulkUpsertInputRow[]; allowPartial:boolean; conflictPolicy:MetricBulkUpsertPolicy;
  contextFingerprint?:string; previewToken?:string; requirePreviewToken:boolean
};
export function importTargets(duty:Duty, input:ImportInput) {
  const targets = new Set<string>();
  for (const { item, metric } of validateImportRows(input.rows)) {
    const domain = metric?.domain ?? item.input?.domain ?? item.rawDomain;
    const name = metric?.name ?? item.input?.name;
    if (!domain || !name || !parseMetricId(domain + "." + name)) {
      if (domain && !authorized(duty, "draft.import", domain + ".invalid"))
        throw new MetricRefusal(403, "METRIC_IMPORT_SCOPE_DENIED", "导入行存在未授权的业务域，整批未写入。");
      continue;
    }
    const id = domain + "." + name;
    if (!authorized(duty, "draft.import", id))
      throw new MetricRefusal(403, "METRIC_IMPORT_SCOPE_DENIED", "导入行存在未授权的目标，整批未写入。");
    targets.add(id);
  }
  return [...targets];
}
export function mutationTargets(duty:Duty, original:string|undefined, body:Record<string, unknown>, deleting:boolean, batch?:ImportInput) {
  if (batch) return importTargets(duty, batch);
  const ids = new Set<string>();
  if (original) ids.add(original);
  if (!deleting) {
    if (typeof body.domain !== "string" || typeof body.name !== "string") invalid();
    ids.add(body.domain.trim() + "." + body.name.trim());
  }
  for (const id of ids) {
    if (!availableActions(duty, id).some(a => a !== "receipt.read")) denied();
  }
  return [...ids];
}

export async function metricCandidate(input: {
  dir:string; duty:Duty; original?:string; actor:string; body:Record<string, unknown>; deleting:boolean;
  batch?:ImportInput; domains:string[]; targets:string[]; committing:boolean; maskedRevision?:string;
}) {
  const { dir, duty, original, actor, body, deleting, batch, domains, targets, committing } = input;
  const before = new Map<string, string | null>();
  for (const domain of domains) before.set(domain, await readImage(await resolveSafeDomainFilePath(dir,domain)));
  let actions:MetricAction[] = [];
  let current:MetricItem | undefined;
  let next:MetricItem | undefined;
  const files = new Map<string, MetricDomainFile>();
  let report;
  const sources:Source[] = [];
  if (batch) {
    const { loadedFiles, dirtyDomains, preview, existingTargets } = await planMetricImport(dir,batch.rows,domains,{...batch,actor});
    report = preview;
    actions = ["draft.import"];
    if (committing && (batch.requirePreviewToken || batch.previewToken) && preview.previewToken !== batch.previewToken)
      throw new MetricRefusal(409,"METRIC_IMPORT_PREVIEW_STALE","导入预检已变化，请重新预检。");
    if (committing && preview.blocked) invalid();
    if (preview.results.some((row,i) => row.action === "overwrite" && (existingTargets[i]?.binding.status !== "unbound"
      || existingTargets[i]?.binding.source))) denied();
    for (const domain of [...dirtyDomains].sort()) files.set(domain, loadedFiles.get(domain)!);
  } else {
    for (const domain of domains) {
      const domainLabel = body.domain_display_name;
      if (domainLabel !== undefined && (typeof domainLabel !== "string" || domainLabel.length > 80)) invalid();
      files.set(domain, await readDomainFileIfExists(dir, domain) ?? {
        schema_version: METRIC_SCHEMA_VERSION, domain, display_name: (domainLabel as string | undefined)?.trim() || domain, metrics:[]
      });
    }
    if (original) {
      const file = files.get(parseMetricId(original)!.domain)!;
      current = file.metrics.find(m => m.id === original);
      if (!current) missing();
      file.metrics = file.metrics.filter(m => m.id !== original);
    }
    if (!deleting) {
      const data = { ...body };
      const preserve = current && (body.binding === undefined && body.binding_action !== "clear" || body.binding_restricted === true);
      if (preserve) {
        if (body.binding_action) invalid();
        data.binding = current!.binding;
        data.verified_queries = current!.verified_queries;
        if (current!.binding.status !== "unbound" && input.maskedRevision !== metricRevision(current!)) stale();
      }
      if (body.binding_action === "clear") data.binding = { status:"unbound" };
      if (body.binding_action !== undefined && !["clear","replace"].includes(String(body.binding_action))) invalid();
      if (current && !Object.hasOwn(body,"verified_queries")) data.verified_queries = current.verified_queries;
      next = validateMetricInput(withServerTimestamps({ ...data, id:undefined } as MetricItemInput, new Date().toISOString(), actor));
      const destination = files.get(next.domain)!;
      if (destination.metrics.some(m => m.id === next!.id)) conflict();
      destination.metrics.push(next);
    }
    actions = lifecycle(current,next);
    if (!actions.length) throw new MetricRefusal(409,"METRIC_UNCHANGED","指标未变化，无需保存。");
    for (const id of targets) for (const a of actions) if (!authorized(duty,a,id)) denied();
    if (actions.includes("binding.apply") || actions.includes("move") || actions.includes("certify") ||
        next && digest(next.verified_queries ?? []) !== digest(current?.verified_queries ?? [])) {
      for (const item of [current,next]) {
        const b = item?.binding;
        if (!b || b.status === "unbound" && !b.connection && !b.source && !b.expression) continue;
        if (!b.connection || !b.source) denied();
        sources.push({ connection:b.connection, source:b.source });
      }
    }
  }
  const dependencies = await checkSources(duty,sources);
  const images:MetricImage[] = [...files.values()].map(file => ({
    domain:file.domain, before:before.get(file.domain)!, after:serializeMetricDomainFile(file)
  }));
  if (current && next && current.domain !== next.domain) {
    // Publish the destination first. Readers are fenced until both images have been verified.
    images.sort((a,b) => Number(a.domain === current!.domain) - Number(b.domain === current!.domain));
  }
  const plan:MetricPlan = {
    ...(report ? { import_rows:report.results.map(({row,id,action}) => ({row,id,action})) } : {}),
    required_actions:actions, targets, sources, dependencies, base_revision:current ? metricRevision(current) : null,
    domains_hash:digest([...before]), candidate_hash:digest({ method:deleting ? "delete" : original ? "update" : batch ? "import" : "create",
      original, next:next && { ...content(next), id:next.id, status:next.governance.status, binding:next.binding },
      display:body.domain_display_name, import:report?.previewToken }),
    duty_generation:duty.policy.generation, duty_digest:duty.policy.digest,
    high_impact:actions.some(a => !["draft.create","draft.update","draft.import"].includes(a)), importing:!!batch
  };
  return { plan, images, report };
}
