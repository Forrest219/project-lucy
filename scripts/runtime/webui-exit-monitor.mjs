// Loaded by the container parent before tsx/server startup. This also covers
// failures before the HTTP server, heartbeat and normal drain hooks are ready.
import { isMainThread } from "node:worker_threads";
import { writeSync, renameSync } from "node:fs";
import { mkdir, open, readdir, unlink } from "node:fs/promises";
import path from "node:path";

const degraded = () => console.error("[lucy] webui-exit: evidence_unavailable");
async function install() {
  const { LUCY_WEBUI_BATCH: batch, LUCY_WEBUI_PROCESS_GENERATION: gen } = process.env;
  if (!/^\d{10,13}-\d{1,10}-\d{1,10}$/.test(batch ?? "") || !/^[1-9]\d{0,8}$/.test(gen ?? "")) return;
  const generation = Number(gen);
  const dir = path.join(process.env.KTX_PROJECT_ROOT || "/data/lucy", ".ktx-ui", "runtime-exits");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const id = batch + "." + gen.padStart(9, "0");
  const file = path.join(dir, id + ".fatal.json");
  const tmp = file + ".tmp";
  const handle = await open(tmp, "wx", 0o600);
  // No async teardown is guaranteed after a fatal event. Only the dying
  // process writes synchronously, once, on an already private descriptor.
  process.once("uncaughtExceptionMonitor", (_error, origin) => {
    try {
      const data = JSON.stringify({ batch, generation, pid: process.pid, tsMs: Date.now(),
        kind: "fatal", origin: origin === "unhandledRejection" ? origin : "uncaughtException" });
      if (writeSync(handle.fd, data) === data.length) renameSync(tmp, file);
      else degraded();
    } catch { degraded(); }
  });
  // Keep the current generation and its 31 predecessors across container starts.
  const groups = new Map();
  for (const name of await readdir(dir)) {
    const match = /^(\d{10,13}-\d{1,10}-\d{1,10}\.\d{9})\.(?:fatal|parent)\.json(?:\.tmp)?$/.exec(name);
    if (!match || match[1] === id) continue;
    if (!groups.has(match[1])) groups.set(match[1], []);
    groups.get(match[1]).push(name);
  }
  for (const key of [...groups.keys()].sort().reverse().slice(31)) {
    for (const name of groups.get(key)) await unlink(path.join(dir, name)).catch(degraded);
  }
}
if (isMainThread && process.env.LUCY_WEBUI_PARENT_SUPERVISED === "1") {
  await install().catch(degraded);
}
