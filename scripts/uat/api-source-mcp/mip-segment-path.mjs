// Replay the same bound MCP sessions; a successful invocation alone does not establish correctness.
import {evaluate} from "./mip-agent-replay.mjs";
import {fileURLToPath} from "node:url";

export function summarize(queries) {
  const counts = {none:[0,0],bare:[0,0],qualified:[0,0],other:[0,0]};
  let bareFailure = false, qualifiedRecovery = false;
  for (const {shape, failed} of queries) {
    counts[shape][0]++;
    if (failed) counts[shape][1]++;
    if (shape === "bare" && failed) bareFailure = true;
    if (bareFailure && shape === "qualified" && !failed) qualifiedRecovery = true;
  }
  return {counts,qualifiedRecovery};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) try {
  const samples = [];
  const report = evaluate(({scenarioId, sample},turns) => {
    samples.push({scenarioId,sample,turns:turns.map(t=>summarize(t.segmentAttempts))});
  });
  if (report.verifiedSessions !== 15 || samples.length !== 15 || report.attempts.some(a=>a.outcome==="BLOCKED"))
    throw Error("missing_session");
  console.log(JSON.stringify({runId:report.runId,candidate:report.candidate,
    agentSha256:report.agentSha256,columns:["queryCalls","errors"],samples},null,2));
} catch {
  console.error("cannot bind segment evidence");
  process.exitCode=2;
}
