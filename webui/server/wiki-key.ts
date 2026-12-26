import path from "node:path";
import { ForbiddenPathError } from "./fs-safe.js";

/**
 * The canonical Wiki key.
 *
 * A key is a RELATIVE path under `wiki/` that ends in `.md`. It never
 * escapes the content directory and never names a non-Markdown file.
 *
 * The rule lives in its own module so the Wiki service and the access
 * services share ONE definition (a second, drifting copy would be a path
 * validation hole).
 */
export function normalizeWikiKey(key: string): string {
  const decoded = decodeURIComponent(key);
  if (!decoded || decoded.startsWith("/") || path.isAbsolute(decoded)) {
    throw new ForbiddenPathError("Wiki key must be relative to wiki/");
  }
  const normalized = path.posix.normalize(decoded).replaceAll("\\", "/");
  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    !normalized.endsWith(".md")
  ) {
    throw new ForbiddenPathError("Wiki key must be a markdown path under wiki/");
  }
  return normalized;
}

/**
 * REQ-0175 — the pure directory-path canonicalizer behind
 * `normalizeWikiDirectoryPath` (wiki.ts keeps its own error class wrapper).
 * Shared so the ops grant matcher validates directory prefixes with the SAME
 * rule as the Wiki service instead of a drifting second definition.
 */
export function normalizeWikiDirectoryPathCore(value: string): string {
  const decoded = decodeURIComponent(value);
  if (!decoded || decoded.startsWith("/") || path.isAbsolute(decoded)) {
    throw new ForbiddenPathError("Wiki directory path must be relative");
  }
  if (decoded.includes("\\")) {
    throw new ForbiddenPathError("Wiki directory path must not contain backslashes");
  }
  const rawSegments = decoded.split("/").filter(Boolean);
  if (
    rawSegments.length === 0 ||
    rawSegments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))
  ) {
    throw new ForbiddenPathError("Wiki directory path is invalid");
  }
  const normalized = path.posix.normalize(decoded);
  const segments = normalized.split("/").filter(Boolean);
  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    segments.length === 0 ||
    segments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))
  ) {
    throw new ForbiddenPathError("Wiki directory path is invalid");
  }
  return segments.join("/");
}
