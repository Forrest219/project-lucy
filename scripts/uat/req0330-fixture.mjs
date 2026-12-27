// Isolated disposable fixtures only. Does not edit ktx.yaml or advance the baseline.
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const manifestBytes = 6_748_186;
export const manifestPaths = ["req0330a", "req0330b"].map(id => `semantic-layer/${id}/_schema/s.yaml`);
export const wikiPath = "wiki/req0330-change.md";
export const wikiTitle = "REQ-0330 wiki change";

// Match the large-manifest shape using generated data only. Distribute padding
// among short scalars so a single giant string cannot stand in for parsing.
function manifest(prefix) {
  const tables = 1588, columns = 51236;
  const lines = ["tables:"];
  for (let i = 0; i < tables; i++) {
    const key = prefix + i;
    lines.push(`  ${key}:`, `    table: s.${key}`, "    info:", "      x: 1", "      y: |", "        text", "    columns:");
    const n = Math.floor(columns / tables) + Number(i < columns % tables);
    for (let j = 0; j < n; j++) {
      lines.push(`      - name: c${j}`, "        type: int", "        desc: test", "        meta:", "          x: true", "          y: false");
    }
  }
  const raw = lines.join("\n") + "\n";
  const pad = manifestBytes - Buffer.byteLength(raw);
  let extra = pad % columns;
  const suffix = "x".repeat(Math.floor(pad / columns));
  const text = raw.replaceAll("desc: test", s => s + suffix + (extra-- > 0 ? "x" : ""));
  if (lines.length !== 318533 || Buffer.byteLength(text) !== manifestBytes) throw Error("invalid generated size");
  return text;
}

async function create(root, path, data) {
  let dir = root;
  const segments = path.split("/");
  const file = segments.pop();
  for (const part of segments) {
    dir = join(dir, part);
    await mkdir(dir, { recursive: true });
    if (!(await lstat(dir)).isDirectory()) throw Error("fixture requires ordinary directories");
  }
  await writeFile(join(dir, file), data, { flag: "wx" });
}

export async function seedManifests(contentRoot) {
  for (const [i, file] of manifestPaths.entries()) await create(contentRoot, file, manifest(i ? "b" : "a"));
}

export async function addWikiChange(contentRoot) {
  await create(contentRoot, wikiPath, `# ${wikiTitle}\n\nSynthetic content.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , mode, root] = process.argv;
  if (!["manifests", "wiki"].includes(mode) || !root || process.argv.length !== 4) {
    throw Error("usage: node req0330-fixture.mjs manifests|wiki <isolated-content-root>");
  }
  if (mode === "manifests") await seedManifests(root);
  else await addWikiChange(root);
}
