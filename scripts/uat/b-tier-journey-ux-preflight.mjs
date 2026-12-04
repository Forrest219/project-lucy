#!/usr/bin/env node
/**
 * b-tier-journey-ux-preflight.mjs — REQ-0187 总册 MVP 门禁（薄 stub）。
 *
 * 职责：
 *   1. 打印／校验方向 §4.4 三面 → 既有 UAT 套件映射（SC-01）
 *   2. 调用 check-uat-scale-baseline --profile target-10k（SC-02／SC-03／SC-05）
 *   3. 明确声明：master gate OK ≠ 消费者套件 UAT PASS（SC-04）
 *
 * 非目标：不跑浏览器、不 ensure 造数、不改产品运行代码、不改 INDEX 判定。
 *
 * 退出码：0＝映射齐且 target-10k check＝0；非 0＝阻断（含 profile 未实现）。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECK_SCRIPT = path.join(HERE, "check-uat-scale-baseline.mjs");

/** 与 Spec §2.1／fixtures.md 同码；缺面 → SC-01 FAIL。 */
export const FACE_MAP = Object.freeze([
  { face: "governance", req: "REQ-0158", suite: "UAT-SUITE-ENABLED-TABLES-ENTER-PERF" },
  { face: "governance", req: "REQ-0131", suite: "UAT-SUITE-PAGE-DOM-SCALE" },
  { face: "governance", req: "REQ-0154", suite: "UAT-SUITE-ACCESS-MAP-ENTER-PERF" },
  { face: "governance", req: "REQ-0145", suite: "UAT-SUITE-ADMIN-LIST-FIRST-PAGE" },
  { face: "governance", req: "REQ-0143", suite: "UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS" },
  { face: "ops", req: "REQ-0159", suite: "UAT-SUITE-ADMIN-USAGE-ENTER-PERF" },
  { face: "ops", req: "REQ-0153", suite: "UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE" },
  { face: "ops", req: "REQ-0150", suite: "UAT-SUITE-OVERVIEW-ACTION-LIGHT" },
  { face: "publish", req: "REQ-0156", suite: "UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH" },
  { face: "publish", req: "REQ-0160", suite: "UAT-SUITE-WIKI-SKILL-ENTER-PERF" },
]);

const REQUIRED_FACES = Object.freeze(["governance", "ops", "publish"]);

export function validateFaceMap(rows = FACE_MAP) {
  const missing = REQUIRED_FACES.filter((f) => !rows.some((r) => r.face === f));
  return { ok: missing.length === 0, missing };
}

export function formatDisclaimer() {
  return [
    "DISCLAIMER: master_gate_ok ≠ consumer_uat_pass",
    "REQ-0187 MVP preflight does not claim any consumer suite UAT PASS,",
    "full browser green, product S5, or 0.40 core complete.",
  ].join("\n");
}

function printFaceMap(rows) {
  console.log("REQ-0187 B-tier journey UX preflight — face map");
  for (const face of REQUIRED_FACES) {
    const items = rows.filter((r) => r.face === face);
    console.log(`  [${face}] ${items.length} suite(s)`);
    for (const it of items) {
      console.log(`    - ${it.req} → ${it.suite}`);
    }
  }
}

export function defaultRunTarget10kCheck() {
  return spawnSync(process.execPath, [CHECK_SCRIPT, "--profile", "target-10k"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * @param {string[]} argv
 * @param {{ runTarget10kCheck?: () => { status?: number | null, error?: Error, stdout?: string, stderr?: string } }} [deps]
 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const runTarget10kCheck = deps.runTarget10kCheck || defaultRunTarget10kCheck;
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`Usage: node scripts/uat/b-tier-journey-ux-preflight.mjs [--dry-map]

  --dry-map   Only validate/print face map; skip target-10k check (NOT a PASS).
`);
    return 0;
  }

  const map = validateFaceMap(FACE_MAP);
  printFaceMap(FACE_MAP);
  if (!map.ok) {
    console.error(`SC-01 FAIL: missing faces: ${map.missing.join(", ")}`);
    console.error(formatDisclaimer());
    return 1;
  }
  console.log("SC-01 OK: governance / ops / publish mapped");

  if (argv.includes("--dry-map")) {
    console.log("--dry-map: skipped target-10k check; NOT a core PASS");
    console.log(formatDisclaimer());
    return 0;
  }

  console.log("Running B-fixture gate: check-uat-scale-baseline --profile target-10k …");
  const check = runTarget10kCheck();
  if (check.stdout) process.stdout.write(check.stdout);
  if (check.stderr) process.stderr.write(check.stderr);

  if (check.error) {
    console.error(`SC-02/SC-05 BLOCKED: failed to spawn check: ${check.error.message}`);
    console.error(formatDisclaimer());
    return 2;
  }

  const code = typeof check.status === "number" ? check.status : 2;
  if (code !== 0) {
    console.error(
      `SC-03/SC-05 FAIL: target-10k check exited ${code}. ` +
        "lean / target-3m / missing profile must not masquerade as B-tier UX-gate PASS.",
    );
    console.error(formatDisclaimer());
    return code;
  }

  console.log("SC-02 OK: target-10k check exited 0");
  console.log(formatDisclaimer());
  return 0;
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  process.exitCode = main();
}
