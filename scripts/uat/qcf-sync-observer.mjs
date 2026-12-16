/**
 * QCF-v043 UAT observer. Reads the live process sync-capture hook on demand.
 * Writes metadata-only samples; no request bodies, SQL, or credentials.
 *
 * Triggered only by SIGUSR2 (no periodic polling timer) so QCF-09 real-MCP
 * benchmark calls are never contaminated by background synchronous file I/O.
 */
import { writeFileSync, readFileSync, existsSync } from "node:fs";

const out = `/data/lucy/.ktx-ui/qcf-sync-stats-${process.pid}.json`;

async function sample() {
  const argv = process.argv.join(" ");
  if (!argv.includes("server/index.ts") && !argv.includes("lucy-mcp-proxy")) return;
  try {
    const mod = await import("/app/webui/server/proxy/question-cost-capture.ts");
    const stats = mod.getSyncCaptureStats();
    writeFileSync(
      out,
      JSON.stringify({
        pid: process.pid,
        enabled: stats.enabled,
        count: stats.count,
        sumNs: stats.sumNs,
        meanMs: stats.meanMs,
        sampleCount: stats.samplesNs.length,
        samplesNs: stats.samplesNs
      })
    );
  } catch (error) {
    if (existsSync(out)) {
      try {
        const previous = JSON.parse(readFileSync(out, "utf8"));
        if (previous.error == null && previous.count != null) return;
      } catch {
        // replace unreadable snapshot
      }
    }
    writeFileSync(
      out,
      JSON.stringify({
        pid: process.pid,
        error: error instanceof Error ? error.message : String(error)
      })
    );
  }
}

process.on("SIGUSR2", () => {
  void sample();
});
