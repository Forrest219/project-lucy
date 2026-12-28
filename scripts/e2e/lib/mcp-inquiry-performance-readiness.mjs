// PR-only transport. Never restart the host, submit a probe question or reset
// the attempt clock. Status polls are control messages, not business calls.
export const readinessVersion = "lucy-connected-stream-v1";

export function readyInvocation(invocation, question) {
  const [flag, text, ...rest] = invocation.args;
  if (flag !== "-p" || !question || text !== question) throw Error("unexpected host invocation");
  return { ...invocation, args: [flag, "--input-format", "stream-json", ...rest],
    openInput: (stdin, record) => readinessInput(stdin, question, {record}) };
}

export function readinessInput(stdin, question, {interval = 250, deadline = 12_000, record = () => {}} = {}) {
  let sent = false, closed = false, pending = "lucy-start", serial = 0, timer;
  const write = obj => stdin.write(JSON.stringify(obj) + "\n");
  function poll() {
    if (closed) return;
    pending = "lucy-status-" + (++serial);
    write({type:"control_request", request_id:pending, request:{subtype:"mcp_status"}});
  }
  function close(reason = "closed") {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    clearTimeout(timer);
    record({type:"handshake",reason,sent:Number(sent),polls:serial});
    stdin.end();
  }
  const expiry = setTimeout(() => close("timeout"), deadline);
  stdin.on("error", () => close("input_error"));
  write({type:"control_request", request_id:"lucy-start", request:{subtype:"initialize"}});
  return {
    get sent() { return sent; },
    close,
    observe(line) {
      if (closed || !pending) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      const reply = event?.response;
      if (event?.type !== "control_response" || reply?.request_id !== pending) return;
      const initializing = pending === "lucy-start";
      pending = null;
      if (reply.subtype !== "success") return close("control_failed");
      if (initializing) return poll();
      const servers = reply.response?.mcpServers;
      if (!Array.isArray(servers)) return close("missing_status");
      const lucy = servers.filter(s => s?.name === "lucy");
      if (!lucy.length || (lucy.length === 1 && lucy[0].status === "pending")) {
        timer = setTimeout(poll, interval);
        return;
      }
      if (lucy.length === 1 && lucy[0].status === "connected") {
        sent = true;
        write({type:"user",message:{role:"user",content:question}});
      }
      close(sent ? "connected" : "unavailable");
    }
  };
}

// Keep only fixed facts in the private trace. No raw server configuration.
export function readinessEvent(event, { captureList = false } = {}) {
  if (event?.type !== "system" || event.subtype !== "init") return null;
  const lucy = (event.mcp_servers ?? []).filter(s => s?.name === "lucy");
  const status = lucy.length === 1 ? lucy[0].status : "unknown";
  const names = new Set((event.tools ?? []).filter(t=>typeof t === "string" && t.startsWith("mcp__lucy__")));
  return {type:"discovery",sessionId:event.session_id,
    status:["connected","pending","failed"].includes(status) ? status : "unknown",
    ...(captureList ? {listed:[...names].sort()} : {}),
    count:names.size,catalog:names.has("mcp__lucy__data_catalog_list"),
    schema:names.has("mcp__lucy__data_schema_get"),query:names.has("mcp__lucy__data_query_run")};
}

export function checkReadiness(events, session, start, duration) {
  const snapshots = events.filter(e=>e.type==="discovery");
  const [first] = snapshots;
  const [ack] = events;
  if (ack?.type !== "handshake" || ack.reason !== "connected" || ack.sent !== 1 || !(ack.polls >= 1) ||
      events.filter(e=>e.type==="handshake").length !== 1 ||
      snapshots.length !== 1 || events[1] !== first || !session || first.sessionId !== session ||
      !Number.isInteger(first.count) || first.count < 3 ||
      events.some(e=>["tool","tool_result","final"].includes(e.type) && e.sessionId !== session) ||
      first.status !== "connected" || !first.catalog || !first.schema || !first.query ||
      !Number.isFinite(start) || !Number.isFinite(duration)) return false;
  return events.every((e,i)=>Number.isFinite(e.atMs) &&
    e.atMs >= (i ? events[i-1].atMs : start) && e.atMs <= start + duration + 0.001);
}

export function matchesHostClock(events, turn, trace) {
  const end = turn.turnEndedAt, start = turn.questionStartedAt;
  if (!Number.isFinite(end) || !Number.isFinite(start) || end - start !== turn.turnWallClockMs) return false;
  const finals = events.filter(e=>e.type==="final");
  if (finals.length !== 1 || finals[0].atMs - start !== turn.finalAnswerMs) return false;
  const token = events.find(e=>e.type==="delta");
  if (turn.firstTokenMs !== (token ? token.atMs - start : "not_available")) return false;
  const calls = events.filter(e=>e.type==="tool" || e.type==="tool_result");
  const recorded = trace.filter(e=>e.turnIndex===turn.turnIndex);
  return calls.length === recorded.length && calls.every((e,i)=>
    e.type===recorded[i].type && (e.name??null)===recorded[i].name && e.atMs===recorded[i].atMs);
}
