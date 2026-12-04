// Supplemental observation only. Existing sse-evidence.json stays immutable.
// State file outside the repo: { cookie, demo_agent, demo_config }.
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const state = JSON.parse(await readFile(process.env.LUCY_R2_STATE_FILE, "utf8"));
const api = "http://127.0.0.1:55178";
const mcp = "http://127.0.0.1:57883/mcp";
const events = [];
const abort = new AbortController();
let phase = "preflight", seq = 0, needsRestore = false, consume;
let openedAt, closedAt, ended = false, revocationRequested = false;
const describe = (error) => ({
  name: error?.name ?? null,
  message: error?.message ?? String(error),
  code: error?.code ?? null,
  causeCode: error?.cause?.code ?? null
});
const scrub = (value) => {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key,
      /^(token|tokens|password|cookie|authorization|hash|token_hint)$/i.test(key) ? "[redacted]" : scrub(item)])
  );
  return value;
};
async function rpc(agent, method, params = {}) {
  const response = await fetch(mcp, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${state[agent]}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }),
    signal: AbortSignal.timeout(8000)
  });
  return { status: response.status, body: await response.json() };
}
async function patch(enabled) {
  const startedAt = performance.now();
  const response = await fetch(`${api}/api/admin/agents/demo_agent`, {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: api, cookie: state.cookie },
    body: JSON.stringify({ dryRun: false, patch: { enabled } }),
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.json();
  events.push({ action: "patch", enabled, status: response.status,
    ms: Math.round(performance.now() - startedAt), body });
  if (!response.ok) throw new Error(`patch failed: HTTP ${response.status}`);
}

try {
  const preflight = await fetch(`${api}/api/admin/agents/demo_agent`, {
    headers: { cookie: state.cookie }, signal: AbortSignal.timeout(5000)
  });
  const body = await preflight.json();
  const agent = body.data?.agent ?? body.data;
  if (!preflight.ok || agent?.id !== "demo_agent" || agent.enabled !== true) {
    throw new Error("isolated enabled Agent preflight failed; no mutation performed");
  }
  phase = "initialize";
  const initialized = await rpc("demo_agent", "initialize", {
    protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "r2-w6-sse-close-detail", version: "1" }
  });
  if (initialized.status !== 200 || initialized.body.error) throw new Error("initialize failed");
  phase = "subscribe";
  openedAt = performance.now();
  const response = await fetch(mcp, {
    headers: { authorization: `Bearer ${state.demo_agent}`, accept: "text/event-stream" },
    signal: abort.signal
  });
  events.push({ action: "sse-open", status: response.status,
    ms: Math.round(performance.now() - openedAt) });
  if (response.status !== 200) throw new Error("SSE did not open");
  phase = "hold";
  consume = (async () => {
    try {
      for await (const chunk of response.body) events.push({ action: "sse-frame",
        bytes: chunk.length, atMs: Math.round(performance.now() - openedAt) });
    } catch (error) {
      events.push({ action: "sse-close-error", ...describe(error), phase,
        atMs: Math.round(performance.now() - openedAt), revocationRequested,
        clientRequestedAbort: abort.signal.aborted });
    } finally {
      ended = true;
      closedAt = performance.now();
      events.push({ action: "sse-closed", phase,
        atMs: Math.round(closedAt - openedAt), revocationRequested,
        clientRequestedAbort: abort.signal.aborted });
    }
  })();
  await sleep(32000);
  events.push({ action: "sse-after-32s", open: !ended });
  if (ended) throw new Error("SSE ended before the hold completed");
  phase = "revocation";
  revocationRequested = true;
  needsRestore = true;
  const patchAt = performance.now();
  await patch(false);
  await Promise.race([consume, sleep(2500)]);
  events.push({ action: "sse-revoked", closed: ended,
    fromPatchMs: closedAt === undefined ? null : Math.round(closedAt - patchAt) });
  if (!ended) throw new Error("SSE did not close after revocation");
  const revoked = await rpc("demo_agent", "initialize");
  const unaffected = await rpc("demo_config", "tools/list");
  events.push({ action: "revoked-initialize", ...revoked },
    { action: "unaffected-config", ...unaffected });
  if (revoked.status !== 403 || unaffected.status !== 200 || unaffected.body.error) {
    throw new Error("revocation or unaffected identity check failed");
  }
  phase = "restore";
  await patch(true);
  needsRestore = false;
  const retry = await rpc("demo_agent", "initialize", {
    protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "r2-w6-retry", version: "1" }
  });
  events.push({ action: "retry-after-release", ...retry });
  if (retry.status !== 200 || retry.body.error) throw new Error("retry failed");
} catch (error) {
  events.push({ action: "probe-error", phase, ...describe(error) });
  process.exitCode = 1;
} finally {
  phase = "cleanup";
  abort.abort();
  if (consume) await consume;
  if (needsRestore) try { await patch(true); } catch (error) {
    events.push({ action: "restore-error", ...describe(error) });
    process.exitCode = 1;
  }
  await writeFile(process.env.LUCY_R2_EVIDENCE_OUT, `${JSON.stringify(scrub(events), null, 2)}\n`);
  console.log(JSON.stringify(events.filter((event) => event.action !== "sse-frame")
    .map(({ body, ...event }) => event)));
}
