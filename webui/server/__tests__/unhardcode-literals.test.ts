import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOTS = ["webui/server", "scripts", "examples", "customer-config.example"];
const FORBIDDEN = ["dataforai.kx_", "poc-mysql-aliyun", "sensitive_metadata_forbidden:kx"];

const FIXTURE_EXEMPT = new Set([
  "scripts/smoke/lucy-delivery-isolation-smoke.mjs",
  "scripts/smoke/p1-agent-e2e.mjs",
  "scripts/smoke/p1-context-smoke.mjs",
  "scripts/smoke/verify-202608-access-governance-gate.mjs"
]);

function exempt(relativePath: string): boolean {
  const normalized = relativePath.split(path.sep).join("/");
  if (relativePath.includes(`${path.sep}__tests__${path.sep}`)) return true;
  if (/\.test\.(mjs|js|ts)$/.test(relativePath)) return true;
  if (relativePath.endsWith(`${path.sep}role-templates.ts`)) return true;
  if (relativePath.endsWith(`${path.sep}migrate-implicit-sensitive-prefix.mjs`)) return true;
  if (relativePath.endsWith(`${path.sep}unscoped-metadata-denial.ts`)) return true;
  if (FIXTURE_EXEMPT.has(normalized)) return true;
  return false;
}

async function walk(dir: string, hits: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(absolute, hits);
      continue;
    }
    if (!/\.(ts|mjs|js|yaml|yml|sh)$/.test(entry.name)) continue;
    const relative = path.relative(repoRoot, absolute);
    if (exempt(relative)) continue;
    const text = await readFile(absolute, "utf8");
    for (const token of FORBIDDEN) {
      if (text.includes(token)) hits.push(`${relative}: ${token}`);
    }
  }
}

const PREDICATE_CONSUMERS = [
  "webui/server/proxy/mcp-proxy.ts",
  "webui/server/proxy/question-experience.ts",
  "webui/server/proxy/audit-trace-span.ts",
  "webui/server/proxy/audit-classification.ts",
  "webui/server/eval/security-candidates.ts"
];

describe("REQ-0142 literal scan", () => {
  it("keeps historical POC literals out of runtime, templates, and scripts", async () => {
    const hits: string[] = [];
    for (const root of ROOTS) await walk(path.join(repoRoot, root), hits);
    expect(hits).toEqual([]);
  });

  it("routes historical and current unscoped denials through one predicate", async () => {
    for (const relative of PREDICATE_CONSUMERS) {
      const text = await readFile(path.join(repoRoot, relative), "utf8");
      expect(text, relative).toContain("isUnscopedMetadataDenial");
      expect(text, relative).not.toContain("sensitive_metadata_forbidden");
    }
  });
});
