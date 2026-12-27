// Linux Docker only. The packaging supervisor still owns this foreground
// process. The native guardian owns the *only* child group it may stop.
import { register } from "tsx/esm/api";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
register();
const { participateInFreeze } = await import("./write-freeze.ts");
const root = process.env.KTX_PROJECT_ROOT;
if (process.platform !== "linux" || !root || process.env.LUCY_RECOVERY_ONLINE !== "1") {
  throw new Error("recovery_ktx_guard_not_supported");
}
const helper = fileURLToPath(new URL("./ktx-group.py", import.meta.url));
const guardian = spawn("python3", ["-I", helper], {
  stdio: ["pipe", "inherit", "inherit", "pipe"]
});
let generation, ticket, desired = null, confirmed = null, verifiedAt = 0, closing = false;
function stop() {
  if (closing) return;
  closing = true;
  ticket?.close();
  guardian.stdin.end();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
guardian.stdin.on("error", stop);
guardian.once("exit", code => {
  stop();
  process.exitCode = code === 0 ? 0 : 1;
});
function canAcknowledge(owner) {
  if (closing || !generation || guardian.exitCode !== null) return false;
  if (desired !== owner) {
    desired = owner;
    confirmed = null;
    guardian.stdin.write((owner ?? "resume") + "\n");
  }
  return owner === null || (confirmed === owner && performance.now() - verifiedAt < 500);
}
const lines = createInterface({ input: guardian.stdio[3] });
for await (const line of lines) {
  if (closing) break;
  if (!generation) {
    if (!/^ready [1-9]\d*$/.test(line)) { stop(); break; }
    generation = line.slice(6);
    ticket = await participateInFreeze(root, "ktx", { generation, canAcknowledge });
    if (closing) ticket.close();
  } else if (line === desired) {
    confirmed = line;
    verifiedAt = performance.now();
  } else {
    confirmed = null;
  }
}
stop();
