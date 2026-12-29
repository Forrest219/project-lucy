import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { parseWire } from "../modules/data-modeling/managed-batch.js";

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("managed_peer_unavailable");
}

// Files are provisioned separately from the registry. Never forward the caller's credential.
async function credential(directory: string, negative: boolean) {
  const file = await open(join(directory, (negative ? "denied" : "reader") + ".token"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    check(stat.isFile() && [0, process.getuid?.()].includes(stat.uid) && !(stat.mode & 0o077) && stat.size <= 8192);
    const value = (await file.readFile("utf8")).trim();
    check(value && !/\s/.test(value));
    return value;
  } finally { await file.close(); }
}

export type LocalPeer = {directory:string; queryPort:number; connection:string};
type Result = {isError?:boolean; data?:{reason?:string}; content?:{type:string; text:string}[]};
type Filter = {field:string; value:string|number};

// Only the product's dedicated loopback MCP proxy can execute a registered aggregate.
export async function readAggregate(peer:LocalPeer, view:string, measure:string,
  negative = false, outside?:Filter) {
  const token = await credential(peer.directory, negative);
  const signal = AbortSignal.timeout(15000);
  const url = "http://127.0.0.1:"+peer.queryPort+"/mcp";
  const headers = new Headers({authorization:"Bearer "+token, "content-type":"application/json",
    accept:"application/json, text/event-stream"});
  async function call(method:string, params:unknown, id?:number):Promise<Result> {
    const response = await fetch(url,{method:"POST",headers,signal,redirect:"error",
      body:JSON.stringify({jsonrpc:"2.0",method,params,id})});
    const sid = response.headers.get("mcp-session-id");
    if (sid && method === "initialize") headers.set("mcp-session-id",sid);
    if (!response.ok || !id) {
      await response.body?.cancel();
      check(response.ok);
      return {};
    }
    check(response.body);
    const reader = response.body.getReader();
    const chunks:Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.length;
        check(size <= 262144);
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel(); }
    const raw = Buffer.concat(chunks).toString("utf8");
    const lines = raw.split(/\r?\n/).filter(line=>line.startsWith("data:"));
    check(lines.length <= 1);
    const rpc = JSON.parse(lines.length ? lines[0].slice(5) : raw);
    check(rpc.jsonrpc === "2.0" && rpc.id === id && rpc.result && !rpc.error);
    return rpc.result;
  }
  try {
    await call("initialize",{protocolVersion:"2025-03-26",capabilities:{},
      clientInfo:{name:"lucy-managed",version:"1"}},1);
    await call("notifications/initialized",{});
    const result = await call("tools/call",{name:"data_query_run",arguments:{
      connectionId:peer.connection,measures:[view+"."+measure],limit:1,
      ...(outside ? {filters:[{field:view+"."+outside.field,operator:"eq",value:outside.value}]} : {})
    }},2);
    const content = result.content;
    check(content?.length === 1 && content[0].type === "text");
    if (negative) {
      // The proxy localizes text. Only explicit ACL denials prove the negative control.
      const reason = result.data?.reason;
      check(result.isError === true && (reason === "table_forbidden" ||
        reason === "tool_forbidden" || reason === "connection_forbidden"));
      return "";
    }
    check(!result.isError);
    const data = parseWire(content[0].text) as {headers:string[];rows:unknown[][];
      answer_verifiability:{sources:{sourceName:string}[]}};
    const sources = data.answer_verifiability.sources;
    check(sources.length === 1 && sources[0].sourceName === view &&
      data.headers.length === 1 && data.headers[0] === measure && Array.isArray(data.rows));
    if (outside) {
      check(data.rows.length === 0 || (data.rows.length === 1 && data.rows[0].length === 1 && data.rows[0][0] === null));
      return "";
    }
    check(data.rows.length === 1 && Array.isArray(data.rows[0]) && data.rows[0].length === 1);
    const value = data.rows[0][0];
    check(typeof value === "string" || Number.isSafeInteger(value));
    check(/^-?\d{1,65}(?:\.\d{1,30})?$/.test(String(value)));
    return String(value);
  } finally {
    if (headers.has("mcp-session-id")) await fetch(url,{method:"DELETE",headers,redirect:"error",
      signal:AbortSignal.timeout(1000)}).then(r=>r.body?.cancel()).catch(()=>{});
  }
}
