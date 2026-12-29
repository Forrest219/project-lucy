import { isDeepStrictEqual } from "node:util";
import { ApiSourceError, isDay, type ApiContract, type ApiField, type ApiResult, type ApiUpstream } from "./contract.js";
import { DecimalToken, getPointer, strictJson } from "./json.js";

function changed(pointer?: string): never {
  throw new ApiSourceError("source_contract_changed",pointer);
}
function incomplete(): never { throw new ApiSourceError("incomplete_result"); }

function fieldValue(row: unknown, f: ApiField) {
  const path = f.pointer ?? "/" + f.name;
  const value = getPointer(row,path);
  if (value === null && f.nullable) return value;
  switch (f.type) {
    case "date": return isDay(value) ? value : changed(path);
    case "string": return typeof value === "string" ? value : changed(path);
    case "integer": return Number.isSafeInteger(value) ? value as number : changed(path);
    case "boolean": return typeof value === "boolean" ? value : changed(path);
    case "decimal": {
      const raw = value instanceof DecimalToken ? value.literal :
        typeof value === "string" ? value : Number.isSafeInteger(value) ? String(value) : "";
      if (!/^-?(?:0|[1-9]\d{0,63})(?:\.\d{1,64})?$/.test(raw)) changed(path);
      return raw;
    }
  }
}

function asOf(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
      || !isDay(value.slice(0,10)) || !Number.isFinite(Date.parse(value))) changed();
  return value;
}

type Coverage = Pick<ApiUpstream,"data_as_of"|"estimated"|"missing_dates"|"complete">;

function coverageOf(c: ApiContract, doc: unknown): Coverage {
  const r = c.response;
  const cutoff = r.data_as_of ? getPointer(doc,r.data_as_of) : null;
  const complete = getPointer(doc,r.complete);
  const estimated = r.estimated ? getPointer(doc,r.estimated) : null;
  const missing = r.missing_dates ? getPointer(doc,r.missing_dates) : [];
  if (r.data_as_of && cutoff === undefined) changed(r.data_as_of);
  if (typeof complete !== "boolean" && !(complete===null && !c.semantic)) changed(r.complete);
  if (typeof estimated !== "boolean" && estimated !== null) changed(r.estimated);
  if (!Array.isArray(missing) || !missing.every(isDay) ||
      missing.some((day,i)=>i>0 && day <= missing[i-1])) changed(r.missing_dates);
  return {
    complete, estimated, missing_dates: missing,
    data_as_of: c.semantic ? (isDay(cutoff) ? cutoff : changed(r.data_as_of)) : asOf(cutoff)
  };
}

/** Only this volatile accumulator sees unprojected rows. The terminal page
 * proves transport completeness independently of the business date coverage. */
export class PageCollector {
  private readonly rows: ApiResult["rows"]=[];
  private readonly seen = new Set<string>();
  private readonly days = new Set<string>();
  private readonly estimated: string[]=[];
  private readonly cursors = new Set<string>();
  private snapshot?: string;
  private coverage?: Coverage;
  private lastDay?: string;
  private terminal = false;
  constructor(
    private readonly declaration: ApiContract,
    private readonly scope: string,
    private readonly parameters: Record<string,unknown>,
    private readonly columns: string[],
    private readonly trial: boolean
  ) {}

  get verifiedRows() { return this.seen.size; }

  add(body: string, page: number): number | string | null {
    if (this.terminal || page > 3) incomplete();
    const c = this.declaration;
    const r = c.response;
    let doc: unknown;
    try { doc = strictJson(body,true); } catch { changed(); }
    const status = getPointer(doc,r.success);
    if (status === undefined) changed(r.success);
    if (status !== r.success_value) throw new ApiSourceError("source_error",r.success);
    if (getPointer(doc,r.scope) !== this.scope) changed(r.scope);
    const proof = getPointer(doc,c.trial.proof_pointer);
    if (this.trial ? proof !== c.trial.proof_value : proof === c.trial.proof_value) changed(c.trial.proof_pointer);
    const info = coverageOf(c,doc);
    if (this.coverage && !isDeepStrictEqual(info,this.coverage)) incomplete();
    this.coverage = info;
    const data = getPointer(doc,r.rows);
    const records = Array.isArray(data) ? data : [data];
    if (records.length + this.seen.size > 500) incomplete();
    for (const row of records) {
      if (!row || Array.isArray(row) || typeof row !== "object") changed(r.rows);
      const values = Object.fromEntries(c.fields.map(f=>[f.name,fieldValue(row,f)]));
      if (values[c.scope_field] !== this.scope) changed(r.rows);
      const key = JSON.stringify(c.keys.map(k=>values[k]));
      if (this.seen.has(key)) incomplete();
      this.seen.add(key);
      const s=c.semantic;
      if (s) {
        const day=values[s.dimensions[0]] as string;
        if (day < String(this.parameters[s.from]) || day > String(this.parameters[s.to]) ||
            (this.lastDay && day <= this.lastDay) || day > info.data_as_of!) incomplete();
        this.lastDay=day;
        this.days.add(day);
        if (values[s.estimated]) this.estimated.push(day);
      }
      if (!this.trial) this.rows.push(Object.fromEntries(this.columns.map(k=>[k,values[k]])));
    }
    if (c.pagination) {
      const snapshot = getPointer(doc,c.pagination.snapshot);
      const next = getPointer(doc,c.pagination.next);
      if (typeof snapshot !== "string" || !snapshot || snapshot.length>256 ||
          (this.snapshot && this.snapshot !== snapshot)) incomplete();
      this.snapshot=snapshot;
      if (next !== null) {
        if (page===3 || !records.length) incomplete();
        if (c.pagination.kind === "page") return next === page+1 ? next as number : incomplete();
        if (typeof next !== "string" || !next || next.length>1024 || /[\x00-\x1f]|:\/\//.test(next)
            || this.cursors.has(next)) incomplete();
        this.cursors.add(next);
        return next;
      }
    }
    this.terminal=true;
    return null;
  }

  finish(): ApiResult {
    const info=this.coverage;
    if (!info || !this.terminal) incomplete();
    const c=this.declaration;
    const s=c.semantic;
    if (s) {
      const gaps:string[]=[];
      const end=Date.parse(String(this.parameters[s.to]));
      for (let day=Date.parse(String(this.parameters[s.from])); day<=end; day+=86400000) {
        const key=new Date(day).toISOString().slice(0,10);
        if (!this.days.has(key)) gaps.push(key);
      }
      if (!isDeepStrictEqual(info.missing_dates,gaps) || info.complete !== (gaps.length===0)) incomplete();
      if (info.estimated !== null && info.estimated !== (this.estimated.length>0)) incomplete();
      info.estimated = this.estimated.length>0;
    }
    const upstream: ApiUpstream = {
      ...info, fetched_at:new Date().toISOString(), timezone:c.timezone, estimated_dates:this.estimated
    };
    const result = {rows:this.rows, upstream};
    if (Buffer.byteLength(JSON.stringify(result))>256*1024) incomplete();
    return result;
  }
}
