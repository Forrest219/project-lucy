import { parentPort, workerData } from "node:worker_threads";
import { serialize, deserialize } from "node:v8";
import { performance } from "node:perf_hooks";
import { register } from "tsx/esm/api";
register();

const { lucyPersistence: domain, root } = workerData;
const handlers = new Set();
async function handler(kind) {
  const mod =
    domain === "security"
      ? await import("./security-commands.ts")
      : kind.startsWith("trace.") || kind.startsWith("projection.")
        ? await import("./projection-commands.ts")
        : await import("./audit-commands.ts");
  handlers.add(mod);
  return mod;
}

async function handle({ kind, data, until }, times) {
  try {
    const mod = await handler(kind);
    times.loaded = performance.now();
    const args = data.map((bytes) => deserialize(bytes));
    const remainingMs = Math.floor(until - performance.now());
    if (remainingMs <= 0) return data.map(() => ({ ok: false, code: "writer_deadline" }));
    times.started = performance.now();
    // Stream logs return one envelope per savepoint, only after the outer commit.
    if (domain === "audit" && kind === "audit.log" && args.length > 1) {
      return await mod.execute("audit.streamLogs", args, root, remainingMs);
    }
    const values =
      args.length > 1
        ? await mod.executeBatch(args, root, remainingMs)
        : [await mod.execute(kind, args[0], root, remainingMs)];
    return values.map((value) => ({ ok: true, value }));
  } catch (error) {
    const code =
      typeof error?.code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(error.code) ? error.code : "writer_command_failed";
    return data.map(() => ({ ok: false, code, writeUnconfirmed: error?.writeUnconfirmed === true }));
  }
}
parentPort.on("message", async (message) => {
  if (message.close) {
    for (const mod of handlers) await mod.close();
    parentPort.close();
    return;
  }
  const times = { receive: performance.now() };
  const results = await handle(message, times);
  times.finished = performance.now();
  const encoded = results.map((reply, i) => {
    const bytes = serialize(reply);
    if (bytes.byteLength <= message.replyLimits[i]) return bytes;
    return serialize({ ok: false, code: "writer_reply_capacity", writeUnconfirmed: true });
  });
  parentPort.postMessage(
    { times, id: message.id, runId: message.runId, generation: message.generation, encoded },
    encoded.map((item) => item.buffer),
  );
});
