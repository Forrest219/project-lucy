// Deterministic author package. The source directory is deliberately absent from the image.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = path => readFileSync(resolve(root, path), "utf8");
const digest = value => createHash("sha256").update(value).digest("hex");
const manifest = JSON.parse(read("webui/server/ops/authoring-rules.json"));
const folder = "deploy/authoring/20261229.8";
const path = folder + "/manifest.json";
for (const entry of [...manifest.rules, ...manifest.templates]) {
  if (!/^\.cursor\/skills\/lucy-[a-z-]+\/(SKILL\.md|references\/[a-z-]+\.md)$/.test(entry.source_file)) {
    throw Error("Unknown author source " + entry.id);
  }
  entry.source_sha256 = digest(read(entry.source_file));
}
delete manifest.notes;
manifest.digest_scope = "SHA-256 of compact JSON excluding artifact_digest";
manifest.artifact_digest = digest(JSON.stringify(manifest));
const content = JSON.stringify(manifest, null, 2) + "\n";
if (process.argv.includes("--write")) {
  mkdirSync(resolve(root, folder), {recursive: true});
  writeFileSync(resolve(root, path), content);
}
if (read(path) !== content || !read("webui/server/ops/authoring-artifact.ts").includes(manifest.artifact_digest)) {
  throw Error("Author manifest drift. Review source changes, regenerate and update the pinned digest.");
}
console.log("Verified author manifest", manifest.artifact_digest);
