/**
 * REQ-0296 T4 — in-process cold-start event-loop stall benchmark.
 *
 * Synthesises a 3,500-source fixture in a tmp directory, runs `buildSourceMapFromDisk`
 * in the same process (no Docker), and records the maximum macrotask stall using a
 * setInterval probe timer (same technique as `event-loop-relief-perf.mts`).
 *
 *   npx tsx scripts/uat/req0296-cold-start-stall-bench.mts
 *   # or from webui/:  npm run --prefix webui tsx -- scripts/uat/req0296-cold-start-stall-bench.mts
 *
 * Outputs a JSON summary to stdout and writes
 * inbox/req0296-cold-start-stall-bench-<date>.json.
 *
 * Exit 0 = max stall < 1,000 ms (SC-06 target).
 * Exit 1 = max stall ≥ 1,000 ms (need more yielding).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { monitorEventLoopDelay } from "node:perf_hooks";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEBUI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECKOUT_ROOT = path.resolve(WEBUI_DIR, "..");

const SOURCE_COUNT = Number(process.env.REQ0296_SOURCE_COUNT ?? 3500);
const TABLES_PER_FILE = Number(process.env.REQ0296_TABLES_PER_FILE ?? 1);
const SCHEMA_COUNT = Math.ceil(SOURCE_COUNT / TABLES_PER_FILE);
const PASS_THRESHOLD_MS = Number(process.env.REQ0296_STALL_THRESHOLD_MS ?? 1000);

// ── helpers ──────────────────────────────────────────────────────────────────

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

/** Probe event-loop delay by watching how late a setInterval fires. */
async function withStallProbe<T>(
  intervalMs: number,
  work: () => Promise<T>
): Promise<{ result: T; maxStallMs: number; p99StallMs: number; samples: number }> {
  const histogram = monitorEventLoopDelay({ resolution: 1 });
  histogram.enable();
  const stallSamples: number[] = [];
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const stall = now - last - intervalMs;
    if (stall > 0) stallSamples.push(stall);
    last = now;
  }, intervalMs);
  try {
    const result = await work();
    histogram.disable();
    clearInterval(timer);
    const maxMs = stallSamples.reduce((m, v) => Math.max(m, v), 0);
    const p99 = percentile(stallSamples, 99);
    return { result, maxStallMs: Math.round(maxMs), p99StallMs: Math.round(p99), samples: stallSamples.length };
  } catch (err) {
    histogram.disable();
    clearInterval(timer);
    throw err;
  }
}

// ── fixture generator ─────────────────────────────────────────────────────────

async function writeFixture(dir: string): Promise<void> {
  const semanticDir = path.join(dir, "semantic-layer", "warehouse", "_schema");
  await mkdir(semanticDir, { recursive: true });

  const tablesPerFile = TABLES_PER_FILE;
  const fileCount = SCHEMA_COUNT;
  for (let f = 0; f < fileCount; f += 1) {
    const lines = ["tables:"];
    for (let t = 0; t < tablesPerFile; t += 1) {
      const idx = f * tablesPerFile + t;
      lines.push(`  src_${idx}:`, `    table: sales.src_${idx}`);
    }
    await writeFile(path.join(semanticDir, `schema_${f}.yaml`), lines.join("\n") + "\n");
  }

  // ktx.yaml with enabled_tables for all sources
  const enabled = Array.from({ length: SOURCE_COUNT }, (_, i) => `      - sales.src_${i}`).join("\n");
  await writeFile(
    path.join(dir, "ktx.yaml"),
    `connections:\n  warehouse:\n    schemas: []\n    enabled_tables:\n${enabled}\n`
  );
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-bench-req0296-"));
  try {
    console.error(`[bench] writing ${SOURCE_COUNT} source fixture (${SCHEMA_COUNT} schema files × ${TABLES_PER_FILE} tables) …`);
    await writeFixture(dir);

    // Wire env so acl.ts finds the fixture.
    process.env.KTX_PROJECT_ROOT = dir;
    process.env.LUCY_CONTENT_ROOT = ".";

    const { invalidateContentPathsCache } = await import("../../webui/server/paths.ts");
    invalidateContentPathsCache();

    const { buildSourceMapFromDisk } = await import("../../webui/server/proxy/acl.ts");

    // ── Pass 0: cold-disk (pre-cache) ──────────────────────────────────────
    console.error("[bench] pass-0: cold-disk build (populates YAML cache)…");
    const pass0 = await withStallProbe(10, () => buildSourceMapFromDisk(Date.now()));
    console.error(
      `[bench] pass-0 done: tables=${pass0.result?.forward.size ?? 0}` +
      ` maxStall=${pass0.maxStallMs}ms p99Stall=${pass0.p99StallMs}ms samples=${pass0.samples}`
    );

    // ── Pass 1: warm-cache (re-run; this is the stall scenario) ──────────
    console.error("[bench] pass-1: warm-cache build (the scenario that stalls)…");
    const pass1 = await withStallProbe(10, () => buildSourceMapFromDisk(Date.now()));
    console.error(
      `[bench] pass-1 done: tables=${pass1.result?.forward.size ?? 0}` +
      ` maxStall=${pass1.maxStallMs}ms p99Stall=${pass1.p99StallMs}ms samples=${pass1.samples}`
    );

    const passed = pass1.maxStallMs < PASS_THRESHOLD_MS;
    const report = {
      description: "REQ-0296 T4 cold-start event-loop stall benchmark",
      fixture: { sourceCount: SOURCE_COUNT, schemaFiles: SCHEMA_COUNT, tablesPerFile: TABLES_PER_FILE },
      passThresholdMs: PASS_THRESHOLD_MS,
      pass0: { maxStallMs: pass0.maxStallMs, p99StallMs: pass0.p99StallMs, samples: pass0.samples, tables: pass0.result?.forward.size },
      pass1Warm: { maxStallMs: pass1.maxStallMs, p99StallMs: pass1.p99StallMs, samples: pass1.samples, tables: pass1.result?.forward.size },
      sc06: { pass: passed },
      measuredAt: new Date().toISOString()
    };

    const outDir = path.join(CHECKOUT_ROOT, "inbox");
    await mkdir(outDir, { recursive: true });
    const outFile = path.join(outDir, `req0296-cold-start-stall-bench-${new Date().toISOString().slice(0, 10)}.json`);
    await writeFile(outFile, `${JSON.stringify(report, null, 2)}\n`);

    console.log(JSON.stringify(report, null, 2));
    if (!passed) {
      console.error(`[bench] FAIL: warm-cache max stall ${pass1.maxStallMs}ms ≥ ${PASS_THRESHOLD_MS}ms threshold`);
    } else {
      console.error(`[bench] PASS: warm-cache max stall ${pass1.maxStallMs}ms < ${PASS_THRESHOLD_MS}ms`);
    }
    process.exit(passed ? 0 : 1);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err: unknown) => {
  console.error("[bench] fatal:", err);
  process.exit(1);
});
