#!/usr/bin/env node
// Emit a GitHub job summary of candidate blockers (REQ-0274 / C3).
// Reads release/results/existing-gates.json when present; never treats missing evidence as pass.
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { REPO_ROOT } from "../e2e/lib/common.mjs";

export function collectBlockers(doc) {
  const gates = Array.isArray(doc?.gates) ? doc.gates : [];
  return gates
    .filter((gate) => gate && gate.status !== "passed")
    .map((gate) => ({
      name: String(gate.name ?? "unknown"),
      status: String(gate.status ?? "unknown"),
      exitCode: gate.exitCode ?? null,
    }));
}

export function formatBlockerSummary({ blockers, imageRef = null, note = null }) {
  const lines = ["## Candidate blocked", ""];
  if (imageRef) lines.push(`Image: \`${imageRef}\``, "");
  if (blockers.length === 0) {
    lines.push("No per-gate result file was available, or every recorded gate passed while the job still failed.");
    lines.push("Treat the failing step in the Actions log as the blocker; do not infer success from missing evidence.");
  } else {
    lines.push("Blocking gates:");
    lines.push("");
    for (const gate of blockers) {
      lines.push(`- \`${gate.name}\` — ${gate.status}${gate.exitCode == null ? "" : ` (exit ${gate.exitCode})`}`);
    }
  }
  if (note) {
    lines.push("", note);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function parseArgs(argv) {
  const args = { results: path.join(REPO_ROOT, "release/results/existing-gates.json"), imageRef: null, out: process.env.GITHUB_STEP_SUMMARY || null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--results") args.results = argv[++i];
    else if (arg.startsWith("--results=")) args.results = arg.slice("--results=".length);
    else if (arg === "--image-ref") args.imageRef = argv[++i];
    else if (arg.startsWith("--image-ref=")) args.imageRef = arg.slice("--image-ref=".length);
    else if (arg === "--out") args.out = argv[++i];
    else if (arg.startsWith("--out=")) args.out = arg.slice("--out=".length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const args = parseArgs(process.argv.slice(2));
    let doc = null;
    if (existsSync(args.results)) {
      doc = JSON.parse(readFileSync(args.results, "utf8"));
    }
    const blockers = collectBlockers(doc);
    const summary = formatBlockerSummary({
      blockers,
      imageRef: args.imageRef,
      note: "Protected runner / downstream evidence jobs remain independent; their absence stays BLOCKED, never green.",
    });
    process.stdout.write(summary);
    if (args.out) appendFileSync(args.out, summary);
  } catch (error) {
    console.error(`summarize-candidate-blockers: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
