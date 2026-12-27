import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { parse as parseYaml, stringify as yaml } from "yaml";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { buildServer } from "../index.js";
import { registerRoleRoutes } from "../admin/roles.js";
import { registerApiSourceRoutes } from "../modules/api-sources/admin.js";
import { executeApi } from "../modules/api-sources/executor.js";
import {
  startApiSourceRuntime, isActiveAsset, isValidApiGrant, listActiveAssets,
  watchActiveAsset, type ApiGrant
} from "../modules/api-sources/store.js";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import contract from "./fixtures/api-source-daily.json";

let sequence = 0;
vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => ++sequence),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));
vi.mock("../modules/api-sources/executor.js", () => ({
  executeApi: vi.fn(async (_contract, options) => {
    await options.beforeSend(1);
    return {rows:[]};
  })
}));

let root: string;
let app: FastifyInstance;
let stop: (() => void) | undefined;
let access: string;
let secret: string;
let file: string;
const base = "/api/admin/api-sources";
const allow = {
  connections:["db"],tableSelectors:[{connection:"db", schema:"data", names:["orders"]}],tools:["lucy_query"]
};
const roles = {analyst:{description:"For tests", allow}};
const users = [{id:"alice",name:"Alice",enabled:true,role:"analyst",tokens:[]}];

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(path.join(tmpdir(), "lucy-api-admin-"));
  vi.stubEnv("KTX_PROJECT_ROOT",root);
  vi.stubEnv("LUCY_CONTENT_ROOT",".");
  vi.stubEnv("LUCY_API_SOURCES_ENABLED","1");
  vi.stubEnv("LUCY_API_SOURCES_DB",path.join(root,".ktx-ui","api-sources.sqlite"));
  await mkdir(path.join(root,"webui","config"),{recursive:true});
  await mkdir(path.join(root,"semantic-layer","db","_schema"),{recursive:true});
  await mkdir(path.join(root,".ktx-ui"));
  await writeFile(path.join(root,"semantic-layer","db","_schema","data.yaml"),"tables:\n  orders:\n    table: data.orders\n");
  await writeFile(path.join(root,"ktx.yaml"),yaml({connections:{db:{driver:"mysql",enabled_tables:["data.orders"]}}}));
  access = path.join(root,"webui/config/access.yaml");
  await writeFile(access,yaml({roles,users,defaults:{deny_tools:["sql_execution","sql_dialect_notes"]}}));
  file = path.join(root,"credential");
  secret = randomUUID();
  await writeFile(file,secret,{mode:0o600});
  const policy = path.join(root,"targets.json");
  vi.stubEnv("LUCY_API_TARGETS_FILE",policy);
  await writeFile(policy,JSON.stringify({sales:{
    base_url:"https://api.example.org:8443",allowed_cidrs:["10.10.0.0/24"],
    credential_file:file,credential_version:"1",principal:"svc",policy_version:"1",
    operations:[{contract,scopes:["华东","华西"],isolation_evidence:"v1",read_only:true,pre_filter:true}]
  }}));
});
afterEach(async () => {
  stop?.();
  stop = undefined;
  await app?.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root,{recursive:true,force:true,maxRetries:5});
});

async function call(method: "GET"|"POST"|"PUT"|"PATCH", route: string, payload?: object | string, status=200) {
  const result = await app.inject({
    method, url:route.startsWith("/api/") ? route : base + route, payload,
    headers:payload ? {"content-type":"application/json"} : {}
  });
  expect(result.body).not.toContain(secret);
  expect(result.body).not.toContain(file);
  expect(result.statusCode, result.body).toBe(status);
  return status === 200 ? result.json().data : result.json().error;
}
const create = async () => {
  app = buildServer();
  await app.ready();
  return call("POST","/drafts",{contract});
};
async function preview(id:string,version:number,action="publish") {
  if (["publish","rollback"].includes(action)) {
    const proof = await call("POST",id+"/validate",{version,mode:"trial",action});
    expect(proof.expires_at).toBeGreaterThan(Date.now());
  }
  return call("POST",id+"/preview",{version,action});
}
async function commit(id: string, args: object) {
  for (let i = 0; i < 3; i++) {
    const result = await call("POST",id+"/commit",args);
    if (result.status !== "pending") return result;
  }
  throw new Error("sender did not confirm the operation");
}
async function activate() {
  const draft = await create();
  stop = await startApiSourceRuntime();
  const id = "/"+draft.asset_id;
  const {preview_id} = await preview(id,1);
  const args = {preview_id,idempotency_key:randomUUID()};
  const op = await commit(id,args);
  expect(op.status).toBe("active");
  const [a] = listActiveAssets();
  expect(isActiveAsset(a)).toBe(true);
  return {id,args,op,a};
}

it("hides the capability by default and requires an owner for discovery",async () => {
  vi.stubEnv("LUCY_API_SOURCES_ENABLED","");
  app = buildServer();
  expect(await call("GET","")).toEqual({enabled:false,assets:[],targets:[]});
  await call("POST","/drafts",{contract},404);
  await app.close();
  app = Fastify();
  app.addHook("onRequest",async req => {
    Object.assign(req,{lucyAdmin:{admin:{id:"ops",role:"operator"}}});
  });
  registerApiSourceRoutes(app);
  await call("GET","",undefined,403);
  await call("POST","/drafts",{contract},403);
});

it("isolates duplicate keys, offline checks, stale proofs, drafts and DB names",async () => {
  const draft = await create();
  const id = "/"+draft.asset_id;
  expect((await call("GET","")).targets).toEqual(["sales"]);
  await call("POST","/drafts",{contract:{...contract,connection_id:"db"}},409);
  await call("POST","/drafts",{contract},409);
  await call("POST",id+"/validate",'{"version":1,"mode":"trial","mode":"offline"}',400);
  await call("POST",id+"/validate",{version:1,mode:"offline"});
  await call("POST",id+"/preview",{version:1,action:"publish"},409);
  expect(executeApi).not.toHaveBeenCalled();
  const first = await preview(id,1);
  expect(executeApi).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
    trial:true,parameters:{},fields:[],scope:"",expectedTargetDigest:expect.any(String)
  }));
  const clock = vi.spyOn(Date,"now").mockReturnValue(first.expires_at);
  await call("POST",id+"/commit",{preview_id:first.preview_id,idempotency_key:"expired"},409);
  clock.mockRestore();
  const next = await preview(id,1);
  await call("PUT",id+"/draft",{version:1,contract});
  await call("POST",id+"/commit",{preview_id:next.preview_id,idempotency_key:"stale"},409);
  await call("POST",id+"/preview",{version:2,action:"publish"},409);
  expect(listActiveAssets()).toEqual([]);
});

it("fences inflight sends, supports replay and rollback, and never reuses a tombstone", async () => {
  const {id,op,args,a} = await activate();
  expect(await call("GET","/operations/"+op.operation_id)).toEqual(op);
  expect(await call("POST",id+"/commit",args)).toEqual(op);
  await call("POST",id+"/commit",{...args,preview_id:randomUUID()},409);
  const cancel = vi.fn();
  const unwatch = watchActiveAsset(a,cancel);
  const disable = await preview(id,2,"disable");
  const result = await commit(id,{preview_id:disable.preview_id,idempotency_key:"stop"});
  expect(result.status).toBe("disabled");
  expect(cancel).toHaveBeenCalledOnce();
  expect(listActiveAssets()).toEqual([]);
  unwatch();
  await call("POST",id+"/preview",{version:3,action:"rollback"},409);
  const rollback = await preview(id,3,"rollback");
  expect((await commit(id,{preview_id:rollback.preview_id,idempotency_key:"restore"})).status).toBe("active");
  expect(isActiveAsset(a)).toBe(false);
  expect(listActiveAssets()[0].grant_epoch).toBeGreaterThan(a.grant_epoch);
  await writeFile(file,randomUUID());
  expect(await call("GET",id)).toMatchObject({active:null,can_disable:true});
  await writeFile(file,secret);
  expect(await call("GET",id)).toMatchObject({active:null,can_disable:true});
  expect(listActiveAssets()).toEqual([]);
  for (const [version,action] of [[4,"disable"],[5,"delete"]] as const) {
    const {preview_id} = await preview(id,version,action);
    await commit(id,{preview_id,idempotency_key:action});
  }
  await call("GET",id,undefined,404);
  expect((await call("POST","/drafts",{contract})).asset_id).not.toEqual(a.asset_id);
},15000);

it("keeps a missing runtime pending until a fresh sender and authenticated retry converge",async () => {
  const id = "/"+(await create()).asset_id;
  const {preview_id} = await preview(id,1);
  const args = {preview_id,idempotency_key:"waiting"};
  const pending = await call("POST",id+"/commit",args);
  expect(pending.status).toBe("pending");
  expect(await call("GET","/operations/"+pending.operation_id)).toEqual({...pending,preview_id,action:"publish"});
  expect((await call("GET",id)).pending_operation_id).toBe(pending.operation_id);
  expect(listActiveAssets()).toEqual([]);
  stop = await startApiSourceRuntime();
  const active = await commit(id,args);
  expect(active).toMatchObject({...pending,status:"active"});
  stop();
  vi.stubEnv("LUCY_API_SOURCES_ENABLED","");
  await startApiSourceRuntime();
  vi.stubEnv("LUCY_API_SOURCES_ENABLED","1");
  stop = await startApiSourceRuntime();
  expect(listActiveAssets()).toEqual([]);
},10000);

it("persists explicit role grants, rejects implicit replacement, and rechecks affected subjects", async () => {
  const {id,a} = await activate();
  const grant:ApiGrant = {
    asset_id:a.asset_id, grant_epoch:a.grant_epoch, contract_digest:a.contract_digest, mode:"B",
    scopes:["华东"],fields:["day","net_amount"],filter_fields:["day"],sort_fields:[],
    parameter_domains:{from_date:{max_days:7},to_date:{}}
  };
  expect(isValidApiGrant(grant,a)).toBe(true);
  for (const changed of [{fields:["day"]},{fields:["region"]},{scopes:["TEST"]},{scopes:["*"]},
    {filter_fields:[]},{parameter_domains:{}},{grant_epoch:a.grant_epoch+1}]) {
    expect(isValidApiGrant({...grant,...changed},a)).toBe(false);
  }
  const path = "/api/admin/roles/analyst";
  const role = await call("GET",path);
  const patch = {allow:{...allow,api_sources:[grant]}};
  await call("PATCH",path,{patch,dryRun:true});
  const stale = await preview(id,2,"disable");
  await call("PATCH",path,{patch,dryRun:false,version:role.version});
  expect(parseYaml(await readFile(access,"utf8")).roles.analyst.allow.api_sources).toEqual([grant]);
  expect((await call("GET",path)).role.allow.api_sources).toEqual([grant]);
  const ops=Fastify();
  ops.addHook("onRequest",async req=>{
    Object.assign(req,{lucyAdmin:{admin:{id:"ops",role:"operator"}}});
  });
  registerRoleRoutes(ops);
  try {
    const low=await ops.inject({method:"GET",url:path});
    expect(low.statusCode).toBe(200);
    expect(low.json().data.role.allow).not.toHaveProperty("api_sources");
    expect(low.body).not.toContain(grant.asset_id);
    expect(low.body).not.toContain(grant.contract_digest);
  } finally {await ops.close();}
  await call("POST",id+"/commit",{preview_id:stale.preview_id,idempotency_key:"wrong-impact"},409);
  expect(await preview(id,2,"disable")).toMatchObject({affected_roles:["analyst"],affected_subjects:["alice"]});
  expect((await call("PATCH",path,{patch:{allow},dryRun:true},409)).code).toBe("API_GRANTS_REQUIRED");
  const version = (await call("GET",path)).version;
  await call("PATCH",path,{patch:{allow:{...allow,api_sources:[]}},dryRun:false,version});
  expect(parseYaml(await readFile(access,"utf8")).roles.analyst.allow.api_sources).toEqual([]);
},10000);
