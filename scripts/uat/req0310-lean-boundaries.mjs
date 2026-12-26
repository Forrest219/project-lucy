// node --experimental-strip-types scripts/uat/req0310-lean-boundaries.mjs
// Host component checks only. No credentials, container writes or aggregate UAT verdict.
import { mkdtemp, mkdir, rm, writeFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { readExitEvidence } from "../../webui/server/runtime/exit-evidence.ts";
import { registerInFlight, snapshotInFlightRequests, unregisterInFlight } from "../../webui/server/runtime/in-flight-requests.ts";

const root = await mkdtemp(join(tmpdir(), "rs-lean-"));
const dir = join(root, "runtime-exits");
const batch = "1798327777-2-1100";
const events = [];
try {
  await mkdir(dir);
  for (let n = 1; n <= 65; ++n) {
    const requestId = "req-" + n;
    registerInFlight({ requestId, method:"POST", route:"/mcp", startMs:n });
    if (n < 64) continue;
    const rows = snapshotInFlightRequests(100, 64, true);
    assert.equal(rows.length, 64);
    assert.equal(new Set(rows.map(r => r.requestId)).size, 64);
    events.push({ inFlight:n, observed:rows.length });
  }
  for (let n = 1; n <= 65; ++n) unregisterInFlight("req-" + n);
  const read = () => readExitEvidence(root, 0, 1800000000000);
  const file = n => join(dir, batch + "." + String(n).padStart(9,"0") + ".parent.json");
  const row = n => JSON.stringify({ batch, kind:"parent", generation:n, pid:31, tsMs:1798327800123+n, status:1,
    action:"unexpected_exit", parentSignal:"none", extra:"private-sentinel" });
  for (const [name, raw, ok] of [
    ["2KiB",row(1).padEnd(2048),true], ["2KiB+1",row(1).padEnd(2049),false],
    ["damaged",row(1).slice(0,-1),false], ["legacy",JSON.stringify({pid:31}),false],
    ["64KiB",row(1).padEnd(65536),false], ["64KiB+1",row(1).padEnd(65537),false]
  ]) {
    await writeFile(file(1), raw);
    const result = await read();
    assert.equal(result.rows.length, Number(ok));
    assert.equal(result.rejected, Number(!ok));
    assert.ok(!JSON.stringify(result).includes("private-sentinel"));
    events.push({ name, admitted:result.rows.length, rejected:result.rejected });
  }
  for (let n = 1; n <= 65; ++n) {
    await writeFile(file(n), row(n));
    if (![1,2,32,33,64,65].includes(n)) continue;
    const result = await read();
    assert.deepEqual(result, await read());
    assert.equal(result.rows.length, Math.min(n,64));
    assert.equal(new Set(result.rows.map(r => r.generation)).size, result.rows.length);
    assert.equal(result.rejected, Number(n > 64));
    events.push({ samePidRecords:n, admitted:result.rows.length, rejected:result.rejected, repeatIdentical:true });
  }
  // Differentiate reader cap (64 files) and startup pruning (32 generations).
  const writer = join(root, "writer");
  const directory = join(writer, ".ktx-ui", "runtime-exits");
  await mkdir(directory, { recursive: true });
  const monitor = fileURLToPath(new URL("../runtime/webui-exit-monitor.mjs", import.meta.url));
  for (let n = 1; n <= 33; n++) {
    if (n >= 32) {
      execFileSync(process.execPath, ["--import", monitor, "-e", "process.exit(0)"], {
        env: { ...process.env, KTX_PROJECT_ROOT: writer, LUCY_WEBUI_BATCH: batch,
          LUCY_WEBUI_PARENT_SUPERVISED:"1", LUCY_WEBUI_PROCESS_GENERATION:String(n) }
      });
    }
    await writeFile(join(directory, batch + "." + String(n).padStart(9,"0") + ".parent.json"),row(n));
    if (n >= 32) {
      const files = (await readdir(directory)).filter(f=>f.endsWith(".parent.json")).sort();
      assert.equal(files.length,32);
      assert.equal(files[0].split(".")[1],n===32?"000000001":"000000002");
      events.push({ writerGeneration:n, retained:files.length, firstGeneration:Number(files[0].split(".")[1]) });
    }
  }
  console.log(JSON.stringify(events));
} finally {
  await rm(root,{ recursive:true, force:true });
}
