import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/);
const note = z.string().trim().min(1).max(128);
const pointer = z.string().regex(/^(?:\/[A-Za-z0-9_-]{1,64}){1,12}$/);
const scalar = z.union([z.string().max(512), z.number().finite(), z.boolean()]);
const param = z.strictObject({
  name: id, in: z.enum(["path", "query", "body"]), source: z.enum(["user", "policy", "constant", "page"]),
  type: z.enum(["string","date","integer","boolean"]), required: z.boolean().default(true),
  enum: z.array(scalar).min(1).max(100).optional(), min: z.number().optional(), max: z.number().optional(),
  value: scalar.optional()
});
const field = z.strictObject({
  name: id, type: z.enum(["string","integer","boolean","decimal","date"]),
  label: note, unit: note.optional(), nullable: z.boolean().default(false), internal: z.boolean().default(false),
  pointer: pointer.optional()
});
const trial = z.strictObject({
  scope: note, parameters: z.record(id, scalar), proof_pointer: pointer, proof_value: note
});
const contract = z.strictObject({
  connection_id: id, source: id, target_id: id, method: z.enum(["GET","POST"]), path: z.string().max(512),
  owner: note, version: note, read_only_evidence: note, reviewer: note,
  parameters: z.array(param).min(1).max(64), fields: z.array(field).min(1).max(100),
  grain: id, keys: z.array(id).min(1).max(10), scope_field: id,
  timezone: z.string().default("Asia/Shanghai"),
  response: z.strictObject({
    rows: pointer, success: pointer, success_value: scalar, scope: pointer, complete: pointer,
    data_as_of: pointer.optional(), missing_dates: pointer.optional(), estimated: pointer.optional()
  }),
  trial,
  pagination: z.strictObject({
    kind: z.enum(["cursor","page"]), next: pointer, snapshot: pointer
  }).optional(),
  semantic: z.strictObject({
    dimensions: z.array(id).length(1), measures: z.array(id).min(1), from: id, to: id,
    estimated: id, max_days: z.number().int().min(1).max(31).default(31)
  }).optional()
});
export type ApiContract = z.infer<typeof contract>;
export type ApiInput = z.input<typeof contract>;
export type ApiField = ApiContract["fields"][number];
export type ApiParameter = ApiContract["parameters"][number];
export interface ApiUpstream {
  fetched_at: string; data_as_of: string | null; timezone: string;
  estimated: boolean | null; estimated_dates: string[]; complete: boolean | null; missing_dates: string[];
}
export interface ExecuteOptions {
  subjectId: string;
  scope: string;
  parameters: Record<string, unknown>;
  fields: string[];
  trial?: boolean;
  expectedTargetDigest?: string;
  checkCurrent?: () => void;
  signal?: AbortSignal;
  deadlineMs?: number; // absolute Date.now() based
  beforeSend: (attempt: number) => void | Promise<void>;
  onAttempt?: (event: {attempt: number; status: string; bytes: number; elapsedMs: number; rows: number|null}) => void | Promise<void>;
}
export type ApiResult = { rows: Record<string, unknown>[]; upstream: ApiUpstream };
export class ApiSourceError extends Error {
  constructor(public readonly reason: string, public readonly pointer?: string) {
    super(reason);
  }
}
export type ImportedOperation = {
  method: string; path: string; source: string; parameters: ApiInput["parameters"];
  fields: ApiInput["fields"]; disabled: boolean; issues: string[];
};

export function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && id.safeParse(value).success
    && !["__proto__", "prototype", "constructor", "toString", "valueOf"].includes(value)
    && !secretKey.test(value);
}

const secretKey = /^(?:x[_-]?)?(?:api[_-]?key|access[_-]?key|authorization|cookie|secret|private[_-]?key|password|passwd|token|access[_-]?token|client[_-]?secret|credentials?)$/i;
const unsafeText = /[\u0000-\u001f\u007f]|(?:https?|file):\/\/|\b(?:Bearer|Basic)\s+\S+|(?:password|token|secret|api[_-]?key)\s*[:=]|-----BEGIN .*PRIVATE KEY-----/i;
export function hasSecretKey(key: string) { return secretKey.test(key); }
export function hasUnsafeText(value: string) { return unsafeText.test(value); }
export function safeTemplate(path: string): boolean {
  return /^\/(?:[A-Za-z0-9_-][A-Za-z0-9._~-]*|\{[A-Za-z_][A-Za-z0-9_]*\})(?:\/(?:[A-Za-z0-9_-][A-Za-z0-9._~-]*|\{[A-Za-z_][A-Za-z0-9_]*\}))*$/.test(path)
    && !/^\/(?:api\/admin|admin|metrics|readyz|healthz|mcp)(?:\/|$)/i.test(path);
}

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = Date.parse(value);
  return Number.isFinite(d) && new Date(d).toISOString().slice(0, 10) === value;
}

function parameterValue(p: ApiParameter, v: unknown): boolean {
  if (p.enum && !p.enum.some(x => x === v)) return false;
  if (p.type === "boolean") return typeof v === "boolean";
  if (p.type === "integer") return typeof v === "number" && Number.isSafeInteger(v)
    && v >= (p.min ?? -Infinity) && v <= (p.max ?? Infinity);
  if (typeof v !== "string" || v.length > 512 || v.length === 0 || unsafeText.test(v)) return false;
  if (p.in === "path" && !/^[A-Za-z0-9_-][A-Za-z0-9_.~-]*$/.test(v)) return false;
  return p.type === "date" ? isDay(v) : v.length >= (p.min ?? 1) && v.length <= (p.max ?? 512);
}

/** User values never override policy, constant, or pagination slots. */
export function validateParameters(c: ApiContract, args: Record<string, unknown>): void {
  const user = c.parameters.filter(p => p.source === "user");
  if (!args || Array.isArray(args) || typeof args !== "object" ||
      Object.keys(args).some(k => !user.some(p => p.name === k)) ||
      user.some(p => !Object.hasOwn(args, p.name) ? p.required : !parameterValue(p, args[p.name]))) {
    throw new ApiSourceError("invalid_arguments");
  }
  const s = c.semantic;
  if (s) {
    const days = (Date.parse(String(args[s.to])) - Date.parse(String(args[s.from]))) / 86400000;
    if (!Number.isInteger(days) || days < 0 || days >= s.max_days) throw new ApiSourceError("invalid_arguments");
  }
}

function invalid(path?: string): never {
  throw new ApiSourceError("invalid_contract", path);
}
function distinct(values: string[]): boolean {
  return new Set(values).size === values.length;
}

export function validateContract(input: unknown): ApiContract {
  const parsed = contract.safeParse(input);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path;
    invalid(path?.length ? "/" + path.map(String).join("/") : undefined);
  }
  const c = parsed.data;
  if ([c.connection_id, c.source, c.target_id, c.grain].some(k => !isIdentifier(k))) invalid();
  if (!safeTemplate(c.path)) invalid("/path");
  try { new Intl.DateTimeFormat("en", {timeZone:c.timezone}); } catch { invalid("/timezone"); }
  if ([c.owner,c.version,c.read_only_evidence,c.reviewer,c.trial.scope,c.trial.proof_value].some(v => unsafeText.test(v))) invalid();
  const params = new Map(c.parameters.map(p => [p.name,p]));
  const fields = new Map(c.fields.map(f => [f.name,f]));
  if (params.size !== c.parameters.length) invalid("/parameters");
  if (fields.size !== c.fields.length || !c.fields.some(f => !f.internal)) invalid("/fields");
  const pathNames = [...c.path.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
  if (!distinct(pathNames) || pathNames.some(name => params.get(name)?.in !== "path")) invalid("/path");
  for (const [i,p] of c.parameters.entries()) {
    if (!isIdentifier(p.name) || (p.in === "path" && (!pathNames.includes(p.name) || !p.required)) ||
        (p.in === "body" && c.method !== "POST") || (p.in === "path" && p.source === "page") ||
        (p.source === "constant" ? !parameterValue(p,p.value) : p.value !== undefined) ||
        (p.enum && p.enum.some(v => !parameterValue(p,v))) ||
        ((p.min !== undefined || p.max !== undefined) && !["string","integer"].includes(p.type)) ||
        (p.min ?? -Infinity) > (p.max ?? Infinity)) invalid("/parameters/" + i);
  }
  const policy = c.parameters.filter(p => p.source === "policy");
  if (policy.length !== 1 || policy[0].type !== "string" || !policy[0].required ||
      !parameterValue(policy[0], c.trial.scope) || c.trial.scope === c.trial.proof_value) invalid("/trial");
  const page = c.parameters.filter(p => p.source === "page");
  if (page.length !== (c.pagination ? 1 : 0) || (page.length && (
    page[0].type !== (c.pagination?.kind === "page" ? "integer" : "string") ||
    page[0].enum || page[0].min !== undefined || page[0].max !== undefined
  ))) invalid("/pagination");
  for (const [i,f] of c.fields.entries()) {
    if (!isIdentifier(f.name) || unsafeText.test(f.label) || unsafeText.test(f.unit ?? "") ||
        (f.type === "decimal" && !f.unit)) invalid("/fields/" + i);
  }
  const region = fields.get(c.scope_field);
  if (!region?.internal || region.nullable || region.type !== "string") invalid("/scope_field");
  if (!distinct(c.keys) || c.keys.some(k => !fields.has(k) || fields.get(k)?.nullable)) invalid("/keys");
  const pointers = c.fields.map(f => f.pointer ?? "/" + f.name);
  if (!distinct(pointers) || pointers.some(p => p.split("/").some(hasSecretKey))) invalid("/fields");
  const { rows, success, scope, complete, data_as_of, estimated, missing_dates } = c.response;
  const refs = [rows,success,scope,complete,data_as_of,estimated,missing_dates,
    c.trial.proof_pointer,c.pagination?.next,c.pagination?.snapshot].filter((v): v is string => !!v);
  if (!distinct(refs) || refs.some(p => p.split("/").some(hasSecretKey))) invalid("/response");
  const s = c.semantic;
  if (s) {
    const dim = fields.get(s.dimensions[0]);
    const est = fields.get(s.estimated);
    if (!dim || dim.type !== "date" || dim.internal || dim.nullable || c.grain !== "day" ||
        c.keys.length !== 1 || c.keys[0] !== dim.name || est?.type !== "boolean" || est.nullable ||
        !distinct(s.measures) || s.measures.some(k => {
          const f = fields.get(k);
          return !f || f.internal || !["integer", "decimal"].includes(f.type);
        }) || s.from === s.to || [s.from,s.to].some(k => {
          const p = params.get(k);
          return !p?.required || p.type !== "date" || p.source !== "user";
        }) || !missing_dates || !data_as_of) invalid("/semantic");
  } else if (missing_dates || c.grain === "day") invalid("/semantic");
  try { validateParameters(c,c.trial.parameters); } catch { invalid("/trial/parameters"); }
  return c;
}

export function validBusinessScope(c: ApiContract, value: string): boolean {
  const p = c.parameters.find(p => p.source === "policy");
  return !!p && value !== c.trial.scope && parameterValue(p,value);
}
