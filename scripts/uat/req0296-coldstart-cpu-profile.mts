/**
 * T4 CPU profile — cold-start hot-frame finder.
 *
 * Runs: buildServer() + onReady + first commitEffectivePolicy + reloadCatalog
 * on a synthetic 3,500-source fixture. Reports top synchronous frames >200ms
 * via inspector Profiler.
 *
 * Usage:
 *   cd <repo-root>
 *   npx tsx scripts/uat/req0296-coldstart-cpu-profile.mts
 */
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { Session } from "node:inspector/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEBUI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_COUNT = Number(process.env.REQ0296_SOURCE_COUNT ?? 3500);
// Number of tables packed into each schema file (1 = worst-case for outer-loop pileup).
const TABLES_PER_FILE = Number(process.env.REQ0296_TABLES_PER_FILE ?? 1);
const SCHEMA_COUNT = Math.ceil(SOURCE_COUNT / TABLES_PER_FILE);
const SAMPLE_INTERVAL_US = 50; // μs between CPU samples

// ── fixture ───────────────────────────────────────────────────────────────────

async function writeFixture(dir: string): Promise<void> {
  const semanticDir = path.join(dir, "semantic-layer", "warehouse", "_schema");
  await mkdir(semanticDir, { recursive: true });
  for (let f = 0; f < SCHEMA_COUNT; f++) {
    const lines = ["tables:"];
    for (let t = 0; t < TABLES_PER_FILE; t++) {
      const idx = f * TABLES_PER_FILE + t;
      lines.push(`  src_${idx}:`, `    table: sales.src_${idx}`);
    }
    await writeFile(path.join(semanticDir, `schema_${f}.yaml`), lines.join("\n") + "\n");
  }
  const enabled = Array.from({ length: SOURCE_COUNT }, (_, i) => `      - sales.src_${i}`).join("\n");
  await writeFile(
    path.join(dir, "ktx.yaml"),
    `connections:\n  warehouse:\n    schemas: []\n    enabled_tables:\n${enabled}\n`
  );
  // Minimal access.yaml required for commitEffectivePolicy to run.
  const configDir = path.join(dir, "webui", "config");
  await mkdir(configDir, { recursive: true });
  await writeFile(
    path.join(configDir, "access.yaml"),
    "users:\n  - id: admin\n    name: admin\n"
  );
}

// ── profiler helpers ──────────────────────────────────────────────────────────

type CallFrame = { functionName: string; url: string; lineNumber: number };
type ProfileNode = { id: number; callFrame: CallFrame; children?: number[]; hitCount?: number };
type Profile = { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] };

/** Walk the profile tree and collect total self+child micros per node id. */
function computeTotals(profile: Profile): Map<number, number> {
  const { nodes, samples, timeDeltas } = profile;
  const selfUs = new Map<number, number>();
  for (let i = 0; i < samples.length; i++) {
    const id = samples[i]!;
    selfUs.set(id, (selfUs.get(id) ?? 0) + (timeDeltas[i] ?? 0));
  }
  // Build parent→children and total up subtrees.
  const childSet = new Map<number, Set<number>>();
  for (const node of nodes) {
    for (const child of node.children ?? []) {
      if (!childSet.has(node.id)) childSet.set(node.id, new Set());
      childSet.get(node.id)!.add(child);
    }
  }
  const totals = new Map<number, number>();
  function dfs(id: number): number {
    if (totals.has(id)) return totals.get(id)!;
    let t = selfUs.get(id) ?? 0;
    for (const child of childSet.get(id) ?? []) t += dfs(child);
    totals.set(id, t);
    return t;
  }
  for (const node of nodes) dfs(node.id);
  return totals;
}

/** Extract top hot frames by total time (ms). */
function topFrames(profile: Profile, minMs: number, topN = 20): Array<{ ms: number; frame: string }> {
  const totals = computeTotals(profile);
  const nodeById = new Map(profile.nodes.map((n) => [n.id, n]));
  const results: Array<{ ms: number; frame: string }> = [];
  for (const [id, us] of totals) {
    const ms = us / 1000;
    if (ms < minMs) continue;
    const node = nodeById.get(id);
    if (!node) continue;
    const { functionName, url, lineNumber } = node.callFrame;
    const shortUrl = url.replace(/.*\/webui\//, "").replace(/.*\/server\//, "server/");
    const label = functionName || "(anon)";
    results.push({ ms: Math.round(ms), frame: `${label} @ ${shortUrl}:${lineNumber}` });
  }
  return results.sort((a, b) => b.ms - a.ms).slice(0, topN);
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-coldstart-prof-"));
  try {
    console.error(`[prof] writing ${SOURCE_COUNT} source fixture (${SCHEMA_COUNT} files × ${TABLES_PER_FILE} tables) …`);
    await writeFixture(dir);

    process.env.KTX_PROJECT_ROOT = dir;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.VITEST = "true"; // suppress background tasks

    const { invalidateContentPathsCache } = await import("../../webui/server/paths.ts");
    invalidateContentPathsCache();

    const { buildSourceMapFromDisk, warmPreviewSourceMap } = await import("../../webui/server/proxy/acl.ts");
    const { reloadCatalog } = await import("../../webui/server/catalog-reload.ts");

    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: SAMPLE_INTERVAL_US });
    await session.post("Profiler.start");

    const t0 = performance.now();

    // Simulate the full cold-start sequence:
    // 1. Build source map from disk (the outer-file yield fix is active here)
    console.error("[prof] step 1: buildSourceMapFromDisk (cold disk)...");
    await buildSourceMapFromDisk(Date.now());

    // 2. Warm preview source map (called at startup)
    console.error("[prof] step 2: warmPreviewSourceMap (warm cache)...");
    await warmPreviewSourceMap();

    // 3. Catalog reload (called after buildSourceMap)
    console.error("[prof] step 3: reloadCatalog...");
    await reloadCatalog(dir);

    // 4. commitEffectivePolicy (the main policy compile)
    console.error("[prof] step 4: commitEffectivePolicy (full compile)...");
    const { commitEffectivePolicy } = await import("../../webui/server/proxy/acl.ts");
    await commitEffectivePolicy();

    const totalMs = Math.round(performance.now() - t0);
    console.error(`[prof] cold-start sequence completed in ${totalMs}ms`);

    const { profile } = await session.post("Profiler.stop") as { profile: Profile };
    session.disconnect();

    const frames = topFrames(profile, 200);
    console.log("\n=== Top synchronous frames >200ms ===");
    if (frames.length === 0) {
      console.log("(none — all frames < 200ms, cold-start is well-yielded)");
    } else {
      for (const { ms, frame } of frames) {
        console.log(`  ${ms}ms  ${frame}`);
      }
    }
    console.log(`\nTotal cold-start wall time: ${totalMs}ms`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
