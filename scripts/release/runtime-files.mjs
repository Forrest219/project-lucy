// Run from the repository root. Keep the reviewed list under version control.
// esbuild resolves TS imports without executing production code or bundling it.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const { build } = createRequire(new URL("../../webui/package.json", import.meta.url))("esbuild");
const entries = [
  // Shell entry points, forks, workers and dynamic imports outside the static graph.
  ...[
    "index.ts", "ops-evidence/cli.ts", "admin/ensure-system-formal-roles-cli.ts",
    "access-store/wal-migration-status.ts", "access-store/wal-rollback-cli.ts",
    "runtime/start-split-test-plane.ts", "runtime/wal-role-commit-worker.ts",
    "runtime/diagnostic-collector-worker.ts", "runtime/trace-maintenance-worker.mjs",
    "eval/offline-batch-main.ts", "hive/hs2-worker-child.ts", "admin/agent-statistics-worker.mjs",
    "yaml-parse-worker.mjs", "proxy/audit-rebuild-write-worker.mjs"
  ].map(p => "webui/server/" + p),
  "scripts/runtime/webui-replace-budget.ts", "scripts/runtime/webui-replace-supervisor-tick.ts",
  "scripts/upgrade/migrate-implicit-sensitive-prefix.mjs",
  ...["apply", "scan", "store", "plan"].map(p => "scripts/concepts/" + p + ".mjs"),
  ...["eval-runner", "preflight-agent", "lucy-eval-runner"].map(p => "scripts/eval/" + p + ".mjs")
];
const { metafile } = await build({ entryPoints: entries, bundle: true, packages: "external", external: ["#lucy-hook/*"],
  platform: "node", format: "esm", outdir: "out", write: false, metafile: true });
const assets = execFileSync("git", ["ls-files", "--", "docs/user-guide", "webui/config/ops-evidence",
  "customer-config.example/config/semantic-layer", "customer-config.example/config/wiki",
  "customer-config.example/webui/config"], { encoding: "utf8" }).trim().split("\n");
const files = [...new Set([...Object.keys(metafile.inputs), ...assets,
  "webui/server/runtime/production-hooks.ts", "VERSION", "docs/SYSTEM_HANDBOOK.md", "webui/config/data-qa-instructions.md",
  "customer-config.example/ktx.yaml", "scripts/concepts/seed-whitelist.yaml",
  ...["docker-entrypoint", "docker-init", "docker-healthcheck", "lucy-wal-stage",
    "run-split-test-plane"].map(p => "scripts/runtime/" + p + ".sh")
])].sort();
for (const p of files) {
  if (!/^[\w./-]+$/.test(p) || /(^\/|\.\.|\.(test|spec)\.|__tests__|\/fixtures\/)/.test(p))
    throw new Error("Review runtime dependency: " + p);
}
const path = "scripts/release/runtime-files.txt";
const text = files.join("\n") + "\n";
if (process.argv[2] === "--write") writeFileSync(path, text);
else if (text !== readFileSync(path, "utf8")) throw new Error("Review node scripts/release/runtime-files.mjs --write");
