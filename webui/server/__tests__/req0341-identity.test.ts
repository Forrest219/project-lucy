import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handlerEntered, identifyCall, emptyIdentity } from "../mcp/tool-identity.js";
let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-qcf-capture-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
});

afterEach(async () => {
  const audit = await import("../proxy/audit.js");
  audit.closeAuditDb();
  const admin = await import("../admin/audit.js");
  admin.resetAuditDbForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

it("does not trust unrecognized, wrapped, malformed or client-injected names", () => {
  for (const raw of ["unknown", "a".repeat(65), "mcp__client__lucy_read_source", "lucy_query\r", {requested_tool:"lucy_query"}]) {
    expect(identifyCall(raw, "legacy")).toMatchObject({requestedTool:null, canonicalTool:null, aliasUsed:null});
  }
  expect(emptyIdentity("unparsed")).toMatchObject({toolProfile:null,executionTool:null});
  expect(identifyCall("wiki_search","legacy").aliasUsed).toBe(false);
  expect(identifyCall("lucy_metric_read","canonical")).toMatchObject({aliasUsed:true,canonicalTool:"metric_get"});
});

it("persists independent evidence under repeated RPC ids, replay, old writes and re-open", async () => {
  const audit = await import("../proxy/audit.js");
  const admin = await import("../admin/audit.js");
  const db = await audit.getAuditDatabase();
  const legacy = "INSERT INTO access_log (ts,user_id,tool,outcome,duration_ms,request_id) VALUES ('2026-12-28','old','lucy_read_source','ok',0,'same')";
  db.exec(legacy);
  const shared = {ts:"2026-12-28T00:00:00Z",userId:"test",requestId:"same",durationMs:12,tool:"lucy_read_source",rpcMethod:"tools/call"};
  const first = identifyCall("data_schema_get","canonical");
  const second = identifyCall("lucy_read_source","legacy");
  await Promise.all([first,second].map((snapshot,i)=>audit.writeLog({...shared,operationId:"op-"+i,
    outcome:i?"error":"denied",toolIdentity:i?handlerEntered(snapshot,shared.tool):snapshot})));
  await audit.writeLog({...shared,operationId:"op-1",outcome:"ok",toolIdentity:first});
  expect(second.executionTool).toBeNull();
  audit.closeAuditDb();
  const reopened = await audit.getAuditDatabase();
  reopened.exec(legacy);
  const rows = reopened.prepare("SELECT * FROM access_log ORDER BY operation_id").all() as any[];
  expect(rows.map(r=>[r.requested_tool,r.execution_tool,r.alias_used])).toEqual([
    [null,null,null],[null,null,null],["data_schema_get",null,0],["lucy_read_source","lucy_read_source",1]
  ]);
  expect(rows[3]).toMatchObject({canonical_tool:"data_schema_get",tool_profile:"legacy",tool_identity_status:"verified",outcome:"error"});
  const old = admin.renderAccessLogCsv(rows);
  const extended = admin.renderAccessLogCsv(rows,true);
  expect(old.split("\n")[0]).not.toContain("requested_tool");
  expect(extended.split("\n")[0]).toContain("requested_tool,canonical_tool,execution_tool");
  expect(extended.split("\n").every((line,i)=>line.startsWith(old.split("\n")[i]))).toBe(true);
});
