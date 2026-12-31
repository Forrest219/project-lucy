import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// The image has no repository fallback. A damaged optional package must not prevent MCP startup.
const directory = "authoring/20261229.8/manifest.json";
const location = fileURLToPath(import.meta.url).startsWith("/app/")
  ? "/usr/share/lucy/" + directory
  : fileURLToPath(new URL("../../../deploy/" + directory, import.meta.url));
const expected = "ee8d19b06aeda5e457a8d0c135ae6e43b30aecc12dc9f6b51f294a65fe91b2d4";

export function verifiedAuthorManifest(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { artifact_digest, ...body } = raw as Record<string, unknown>;
  if (artifact_digest !== expected || body.format_version !== 1 ||
      body.source_revision !== "20261229.8" || body.compatible_range !== ">=0.46.1 <0.47.0") return;
  if (createHash("sha256").update(JSON.stringify(body)).digest("hex") === expected) return raw;
}

export function loadAuthorManifest(): unknown {
  try {
    return verifiedAuthorManifest(createRequire(import.meta.url)(location));
  } catch {
    return undefined;
  }
}

export async function assertAuthorManifest(): Promise<void> {
  try {
    if (verifiedAuthorManifest(JSON.parse(await readFile(location, "utf8")))) return;
  } catch {
    // Preserve the same non-sensitive fault for missing, unreadable and invalid artifacts.
  }
  throw new Error("ops_authoring_unavailable");
}
