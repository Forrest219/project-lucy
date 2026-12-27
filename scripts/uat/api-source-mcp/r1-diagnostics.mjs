// Test-only observer for the isolated REQ-0207 fixture. No text excerpts,
// identifiers, request bodies, URL, cookies or exception messages leave here.
import {randomUUID} from "node:crypto";
import {writeSync} from "node:fs";

const reasons = [
  "SQLITE_READONLY_VIOLATION", "sqlite_readonly_violation",
  "raw_query_forbidden", "ddl_dml_forbidden", "read_only_violation",
  "table_forbidden", "unknown_or_forbidden_connection", "tool_absolute_deny",
  "tool_forbidden_global", "tool_forbidden", "invalid_arguments",
  "source_circuit_open", "question_budget_exhausted", "question_budget_concurrency_exceeded",
  "query_concurrency_exceeded", "meta_concurrency_exceeded", "rate_limit_exceeded",
  "source_unavailable", "source_error", "upstream_timeout", "query_timeout",
  "authorization_changed", "response_withheld", "access_denied"
];
export function denial(value) {
  if (typeof value !== "string") return null;
  return reasons.find(reason=>value===reason || value.startsWith(reason+":")) ?? "other";
}

export function category(e) {
  const message = typeof e==="string" ? e : e?.message || "";
  const code=e?.cause?.code??e?.code;
  if (["ETIMEDOUT","UND_ERR_HEADERS_TIMEOUT","UND_ERR_BODY_TIMEOUT"].includes(code)) return "timeout";
  if (code==="ECONNREFUSED") return "connection_refused";
  if (["ECONNRESET","UND_ERR_SOCKET","EPIPE"].includes(code)) return "connection_closed";
  if (/timeout|timed out|deadline/i.test(message)) return "timeout";
  if (/fetch failed|socket|ECONN[A-Z]+|terminated/i.test(message)) return "transport";
  if (/Unexpected end of JSON input/i.test(message)) return "empty_or_partial_json";
  if (message==="mismatched JSON-RPC response") return "unmatched_id";
  if (/json|unexpected token/i.test(message)) return "invalid_json";
  if (/SSE response/i.test(message)) return "invalid_sse";
  if (/owner login failed/i.test(message)) return "owner_authentication";
  if (/rpc -?\d+/.test(message)) return "rpc";
  if (/http \d+|(?:GET|POST|PATCH) \/api\//.test(message)) return "http";
  return "other";
}

export function summarize(status, text, requestId) {
  const http = Number.isInteger(status) && status>=100 && status<=599 ? status : null;
  const result = {http,reason:null,category:null};
  if (!text.length) return http===202 && requestId===undefined ? result : {...result,category:"empty_response"};
  const wire = text.startsWith("event:") ? text.split("\n").find(line=>line.startsWith("data: "))?.slice(6) : text;
  if (wire===undefined) return {...result,category:"invalid_sse"};
  let body;
  try { body = JSON.parse(wire); }
  catch { return {...result,category:"invalid_json"}; }
  if (body?.id!==undefined && body.id!==requestId) result.category="unmatched_id";
  else if (http>=400) result.category="http";
  else if (body?.error) result.category="rpc";
  else if (body?.result?.isError) result.category="tool";
  if (result.category) {
    const known = denial(body?.error?.data?.reason ?? body?.result?.data?.reason);
    // Error payloads may carry the enum in structured metadata or content.
    result.reason = known && known!=="other" ? known :
      reasons.find(reason=>new RegExp("\\b"+reason+"\\b").test(wire)) ?? known;
  }
  return result;
}

export function observedFetch(send, mode, emit) {
  return async (url, options)=>{
    if (url!=="http://127.0.0.1:57207/mcp" || options.method!=="POST") throw Error("invalid fixture");
    const packet=JSON.parse(options.body);
    // Only the overlapping requests change IDs, and only for the diagnostic
    // session. The original session retains the exact bytes and all assertions.
    const parallel=packet.method==="tools/call" && packet.params?.name==="lucy_query" &&
      /^concurrency-\d+$/.test(packet.params?.arguments?.contractProbe);
    // The historical control rewrites only legacy method-name IDs. The
    // patched smoke generates a unique ID per request and verifies the echo.
    if (parallel && mode==="unique_parallel" && packet.id==="tools/call") {
      packet.id=randomUUID();
      options={...options,body:JSON.stringify(packet)};
    }
    const at=new Date().toISOString(), started=performance.now();
    const record=data=>emit({at,ms:Math.round(performance.now()-started),...data});
    let response;
    try {response=await send(url,options);}
    catch (e) {record({http:null,category:category(e),reason:null});throw e;}
    const read=response.text.bind(response);
    response.text=async ()=>{
      let text;
      try {text=await read();}
      catch (e) {record({http:response.status,category:category(e),reason:null});throw e;}
      record(summarize(response.status,text,packet.id));
      return text;
    };
    return response;
  };
}

const mode=process.env.LUCY_0207_R1_OBSERVE;
if (mode && process.argv[1]?.endsWith("/smoke/lucy-r1-mcp-contract-smoke.mjs")) {
  if (!["original","unique_parallel"].includes(mode)) throw Error("invalid observation mode");
  globalThis.fetch=observedFetch(globalThis.fetch, mode, data=>writeSync(3,JSON.stringify(data)+"\n"));
}
