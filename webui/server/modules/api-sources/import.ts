import { isAlias, isNode, parseDocument, visit } from "yaml";
import {
  ApiSourceError, hasSecretKey, hasUnsafeText, isIdentifier, safeTemplate, type ApiInput, type ImportedOperation
} from "./contract.js";
import { getPointer, strictJson } from "./json.js";

type ObjectMap = Record<string,unknown>;
const object = (value: unknown): value is ObjectMap => !!value && typeof value === "object" && !Array.isArray(value);
function invalid(): never { throw new ApiSourceError("invalid_import"); }

function document(raw: string): ObjectMap {
  if (typeof raw !== "string" || Buffer.byteLength(raw) > 1048576) invalid();
  if (raw.trimStart().startsWith("{")) {
    const value = strictJson(raw);
    if (!object(value)) invalid();
    return value;
  }
  const yaml = parseDocument(raw, {
    prettyErrors: false, strict: true, uniqueKeys: true, stringKeys: true, schema: "core",
    resolveKnownTags: false, merge: false, logLevel: "silent"
  });
  if (yaml.errors.length || yaml.warnings.length) invalid();
  visit(yaml, (_,node,path) => {
    if (path.length > 65 || isAlias(node) || (isNode(node) && (node.tag || node.anchor))) invalid();
  });
  const parsed: unknown = yaml.toJS({maxAliasCount:0});
  if (!object(parsed)) invalid();
  return parsed;
}

/** Inspect the complete document, including unused components, without expanding
 * or fetching references. Limit the graph traversal as well as source size. */
function checkGraph(root: ObjectMap) {
  const active = new Set<object>();
  const done = new Set<object>();
  let remaining = 100000;
  function inspect(node: unknown, depth: number) {
    if (depth > 32 || --remaining < 0) invalid();
    if (!node || typeof node !== "object") {
      if (typeof node === "string" && (/\w+:\/\/[^/\s]+:[^/@\s]+@|[?&](?:token|api_key|secret|password|access_token)=/i.test(node) ||
          hasUnsafeText(node.replace(/(?:https?|file):\/\//gi, "")))) invalid();
      return;
    }
    if (active.has(node)) invalid();
    if (done.has(node)) return;
    active.add(node);
    for (const [k,v] of Object.entries(node)) {
      if (["__proto__", "constructor", "prototype", "<<", "$dynamicRef"].includes(k) || hasSecretKey(k)) invalid();
      if (k === "$ref") {
        if (typeof v !== "string" || !/^#(?:\/[a-zA-Z0-9_.-]+){1,12}$/.test(v)) invalid();
        const resolved = getPointer(root,v.slice(1));
        if (!object(resolved)) invalid();
        inspect(resolved, depth+1);
      } else inspect(v,depth+1);
    }
    active.delete(node);
    done.add(node);
  }
  inspect(root,1);
}

type Resolver = (node: unknown) => ObjectMap;
function resolver(root: ObjectMap): Resolver {
  let refs = 20000;
  return (node: unknown) => {
    if (!object(node)) throw new Error("unsupported_schema");
    while (typeof node.$ref === "string") {
      if (--refs < 0 || Object.keys(node).length !== 1) throw new Error("unsupported_schema");
      node = getPointer(root,node.$ref.slice(1));
      if (!object(node)) invalid();
    }
    if (["anyOf","oneOf","allOf","not","discriminator"].some(k => Object.hasOwn(node,k))) throw new Error("unsupported_schema");
    return node;
  };
}

function param(name: string, location: unknown, required: boolean, schema: ObjectMap): ApiInput["parameters"][number] {
  const type = schema.format === "date" ? "date" : schema.type;
  if (!isIdentifier(name) || (location !== "path" && location !== "query" && location !== "body") ||
      (type !== "string" && type !== "integer" && type !== "boolean" && type !== "date") ||
      schema.format === "binary" || schema.format === "byte" || schema.format === "password") throw new Error();
  const out: ApiInput["parameters"][number] = {name, in:location, source:"user",type,required};
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.length > 100 ||
        !schema.enum.every(v => typeof v === "boolean" || Number.isSafeInteger(v) ||
          typeof v === "string" && v.length <= 128 && !hasUnsafeText(v))) throw new Error();
    out.enum = schema.enum;
  }
  for (const [key, v] of [["min",schema.minimum ?? schema.minLength],["max",schema.maximum ?? schema.maxLength]] as const) {
    if (typeof v === "number" && Number.isSafeInteger(v)) out[key]=v;
  }
  return out;
}

function jsonSchema(container: ObjectMap, resolve: Resolver) {
  const media = resolve(container.content);
  return resolve(resolve(media["application/json"]).schema);
}

function operation(path: string, method: string, raw: unknown, inherited: unknown, resolve: Resolver): ImportedOperation {
  const out: ImportedOperation = {
    path: safeTemplate(path) ? path : "", method, source:"", parameters:[], fields:[], disabled:true, issues:[]
  };
  try {
    const op = resolve(raw);
    if (isIdentifier(op.operationId)) out.source = op.operationId;
    if (!out.path || (method !== "GET" && method !== "POST") || op.callbacks || op["x-read-only"] === false ||
        method === "POST" && op["x-read-only"] !== true) throw new Error();
    for (const params of [inherited,op.parameters]) {
      if (params === undefined) continue;
      if (!Array.isArray(params) || params.length > 64) throw new Error();
      for (const arg of params) {
        const p = resolve(arg);
        if (typeof p.name !== "string" || p.in === "body") throw new Error();
        out.parameters.push(param(p.name,p.in,p.required === true || p.in === "path",resolve(p.schema)));
      }
    }
    if (op.requestBody) {
      if (method !== "POST") throw new Error();
      const body = jsonSchema(resolve(op.requestBody),resolve);
      if (body.type !== "object") throw new Error();
      for (const [name,schema] of Object.entries(resolve(body.properties))) {
        if (out.parameters.length >= 64) throw new Error();
        out.parameters.push(param(name,"body",Array.isArray(body.required) && body.required.includes(name),resolve(schema)));
      }
    }
    if (new Set(out.parameters.map(p=>p.name)).size !== out.parameters.length || out.parameters.length > 64) throw new Error();
    const ok = resolve(resolve(op.responses)["200"]);
    let row = jsonSchema(ok,resolve);
    // For a JSON envelope there must be one unambiguous row location.
    for (let depth=0;depth<4 && row.type==="object";depth++) {
      const props = resolve(row.properties);
      const wrapped = props.rows ?? props.data;
      if (!object(wrapped) || !["array","object"].includes(String(resolve(wrapped).type))) break;
      row=resolve(wrapped);
    }
    if (row.type === "array") row=resolve(row.items);
    if (row.type !== "object") throw new Error();
    for (const [name,schema] of Object.entries(resolve(row.properties))) {
      if (!isIdentifier(name) || out.fields.length >= 100) throw new Error();
      const f=resolve(schema);
      const type = f.type==="number" ? "decimal" : param(name,"body",false,f).type;
      out.fields.push({name,label:name,type,nullable:f.nullable===true});
    }
    if (!out.fields.length) throw new Error();
    out.disabled=false;
    if (!out.source) out.issues.push("operation_id_required");
    out.issues.push("approval_and_mapping_required");
  } catch {
    out.issues.push("unsupported_operation");
  }
  return out;
}

export function importOperations(raw: string): ImportedOperation[] {
  try {
    const root=document(raw);
    if (typeof root.openapi !== "string" || !/^3\.[01]\.\d+$/.test(root.openapi) || !object(root.paths)) invalid();
    checkGraph(root);
    const resolve=resolver(root);
    const operations: ImportedOperation[]=[];
    for (const [path, entry] of Object.entries(root.paths)) {
      const item=resolve(entry);
      for (const [verb, op] of Object.entries(item)) {
        if (!["get","head","post","patch","delete","put","options","trace"].includes(verb)) continue;
        if (operations.length >= 100) invalid();
        operations.push(operation(path,verb.toUpperCase(),op,item.parameters,resolve));
      }
    }
    if (!operations.length) invalid();
    return operations;
  } catch { return invalid(); }
}
