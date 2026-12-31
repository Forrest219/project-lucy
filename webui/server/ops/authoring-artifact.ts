import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// The image has no repository fallback. A damaged optional package must not prevent MCP startup.
const directory = "authoring/20261229.8/manifest.json";
const inImage = fileURLToPath(import.meta.url).startsWith("/app/");
const imageRoot = "/usr/share/lucy/";
export const AUTHOR_IMAGE_VERSION_PATH = "/usr/share/lucy/build/VERSION";
// Development source evaluates the manifest against the frozen target release
// instead of the preview branch's VERSION (0.45.1), without any env override.
export const AUTHOR_SOURCE_TARGET_VERSION = "0.46.1";
const location = inImage
  ? imageRoot + directory
  : fileURLToPath(new URL("../../../deploy/" + directory, import.meta.url));
const expected = "ee8d19b06aeda5e457a8d0c135ae6e43b30aecc12dc9f6b51f294a65fe91b2d4";

interface ProductVersion {
  major: number;
  minor: number;
  patch: number;
}

function parseProductVersion(value: unknown): ProductVersion | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value.trim());
  if (!match) return undefined;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return undefined;
  }
  return { major, minor, patch };
}

function normalizeVersionText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\n") || trimmed.includes("\r")) return undefined;
  return parseProductVersion(trimmed) ? trimmed : undefined;
}

function compareVersions(a: ProductVersion, b: ProductVersion): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

/** Evaluate the manifest's semver comparator range (e.g. `>=0.46.1 <0.47.0`). */
export function satisfiesCompatibleRange(range: unknown, version: unknown): boolean {
  if (typeof range !== "string") return false;
  const current = parseProductVersion(version);
  if (!current) return false;
  const text = range.trim();
  if (!text) return false;
  const comparators: Array<{ op: ">=" | "<=" | ">" | "<" | "="; target: ProductVersion }> = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index]!)) index += 1;
    if (index >= text.length) break;
    const match = /^(>=|<=|>|<|=)?\s*(\d+\.\d+\.\d+)/.exec(text.slice(index));
    if (!match) return false;
    const target = parseProductVersion(match[2]);
    if (!target) return false;
    comparators.push({ op: (match[1] ?? "=") as ">=" | "<=" | ">" | "<" | "=", target });
    index += match[0].length;
    if (index < text.length && !/\s/.test(text[index]!)) return false;
  }
  if (comparators.length === 0) return false;
  return comparators.every(({ op, target }) => {
    const order = compareVersions(current, target);
    if (op === ">=") return order >= 0;
    if (op === "<=") return order <= 0;
    if (op === ">") return order > 0;
    if (op === "<") return order < 0;
    return order === 0;
  });
}

async function readImageVersion(): Promise<string | undefined> {
  try {
    return normalizeVersionText(await readFile(AUTHOR_IMAGE_VERSION_PATH, "utf8"));
  } catch {
    return undefined;
  }
}

async function trustedVersion(): Promise<string | undefined> {
  return inImage ? readImageVersion() : AUTHOR_SOURCE_TARGET_VERSION;
}

function verifyAuthorManifest(raw: unknown, version: string | undefined): unknown {
  if (!version) return;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { artifact_digest, ...body } = raw as Record<string, unknown>;
  if (artifact_digest !== expected || body.format_version !== 1 ||
      body.source_revision !== "20261229.8") return;
  if (!satisfiesCompatibleRange(body.compatible_range, version)) return;
  if (createHash("sha256").update(JSON.stringify(body)).digest("hex") === expected) return raw;
}

export async function verifiedAuthorManifest(raw: unknown): Promise<unknown> {
  return verifyAuthorManifest(raw, await trustedVersion());
}

export async function loadAuthorManifest(): Promise<unknown> {
  try {
    return await verifiedAuthorManifest(JSON.parse(await readFile(location, "utf8")));
  } catch {
    return undefined;
  }
}

export async function assertAuthorManifest(): Promise<void> {
  if (!(await loadAuthorManifest())) throw new Error("ops_authoring_unavailable");
}
