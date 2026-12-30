import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
/**
 * REQ-030-072 T4 — unified runtime build identity (REQ-030-072 Spec §3.1/§3.2).
 *
 * Authority order:
 * 1. New-format directory `/usr/share/lucy/build/` (regular files only):
 *    VERSION, BUILD_REVISION, BUILD_INFO.json (schemaVersion = 1).
 * 2. Legacy images / direct source start (no new-format directory): keep the
 *    original VERSION / LUCY_VERSION + BUILD_REVISION / git resolution with
 *    releaseChannel = unknown.
 *
 * Only the public whitelist fields are ever put on a process identity. File
 * paths, raw errors, branch names and environment values are never exposed.
 */
import { loadRuntimeRevision, readBuildFiles, type BuildFiles } from "../../scripts/release/lucy-build-revision.mjs";


export const LUCY_BUILD_DIR_PATH = "/usr/share/lucy/build";
export const LEGACY_BUILD_REVISION_PATH = "/app/BUILD_REVISION";
// Never re-read production identity files from diagnostic or request paths.
const startupFiles = readBuildFiles();
export const LUCY_PREVIEW_LABEL = "Preview";

const PRODUCT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const UNKNOWN_REVISION = { gitSha: "unknown", gitDirty: false } as const;
const BUILD_INFO_KEYS = ["schemaVersion", "productVersion", "releaseChannel", "gitSha", "gitDirty"] as const;

export type LucyReleaseChannel = "preview" | "unknown";

export type LucyProcessIdentity = {
  productVersion: string;
  lucyVersion: string;
  gitSha: string;
  gitDirty: boolean;
  bundledKtxVersion: string;
  releaseChannel: LucyReleaseChannel;
  candidateVersion: null;
  displayVersion: string;
};

export type LucyIdentityOptions = {
  /** Authoritative build directory; defaults to `/usr/share/lucy/build`. */
  buildDir?: string;
  /** Legacy stamp file; defaults to `/app/BUILD_REVISION`. */
  legacyStampPath?: string;
  /** Legacy source tree root (VERSION / git fallback). */
  repoRoot?: string;
  /** Environment source; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Sanitized degradation warning sink (called at most once per resolution). */
  warn?: (message: string) => void;
};

type BuildInfoRecord = {
  productVersion: string;
  releaseChannel: LucyReleaseChannel;
  gitSha: string;
  gitDirty: boolean;
};

export function assertLucyProductVersion(value: string, source: string): string {
  const normalized = value.trim();
  if (!PRODUCT_VERSION_RE.test(normalized)) {
    throw new Error(`${source} must use numeric X.Y.Z form without a v prefix; got ${JSON.stringify(value)}`);
  }
  return normalized;
}

function parseBuildInfoRecord(raw: string | null): BuildInfoRecord | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== BUILD_INFO_KEYS.length ||
    BUILD_INFO_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(record, key))
  ) {
    return null;
  }
  if (record.schemaVersion !== 1) return null;
  const productVersion = record.productVersion;
  const releaseChannel = record.releaseChannel;
  const gitSha = record.gitSha;
  const gitDirty = record.gitDirty;
  if (typeof productVersion !== "string" || !PRODUCT_VERSION_RE.test(productVersion)) return null;
  if (releaseChannel !== "preview" && releaseChannel !== "unknown") return null;
  if (typeof gitSha !== "string" || !SHA_RE.test(gitSha)) return null;
  if (typeof gitDirty !== "boolean") return null;
  return {
    productVersion,
    releaseChannel,
    gitSha,
    gitDirty
  };
}

let legacyDefaultRevision: { gitSha: string; gitDirty: boolean } | null = null;

function resolveLegacyRevision(options: LucyIdentityOptions): { gitSha: string; gitDirty: boolean } {
  const usesDefault =
    options.buildDir === undefined && options.legacyStampPath === undefined && options.repoRoot === undefined;
  if (usesDefault && legacyDefaultRevision !== null) return legacyDefaultRevision;

  const stampPath = options.legacyStampPath ?? LEGACY_BUILD_REVISION_PATH;
  const loaded = loadRuntimeRevision({
    stampPath,
    ...(options.repoRoot !== undefined ? { repoRoot: options.repoRoot } : {})
  });
  const revision = SHA_RE.test(loaded.gitSha)
    ? { gitSha: loaded.gitSha, gitDirty: loaded.gitDirty }
    : { ...UNKNOWN_REVISION };
  if (usesDefault) legacyDefaultRevision = revision;
  return revision;
}

function makeIdentity(input: {
  productVersion: string;
  gitSha: string;
  gitDirty: boolean;
  releaseChannel: LucyReleaseChannel;
  bundledKtxVersion: string;
}): LucyProcessIdentity {
  return Object.freeze({
    productVersion: input.productVersion,
    lucyVersion: input.productVersion,
    gitSha: input.gitSha,
    gitDirty: input.gitDirty,
    bundledKtxVersion: input.bundledKtxVersion,
    releaseChannel: input.releaseChannel,
    candidateVersion: null,
    displayVersion:
      input.releaseChannel === "preview"
        ? `${input.productVersion} ${LUCY_PREVIEW_LABEL}`
        : input.productVersion
  });
}

/** Sanitized warning: fixed reason codes only (no paths, values, raw errors). */
function emitWarnings(options: LucyIdentityOptions, warnings: string[]): void {
  if (warnings.length === 0 || !options.warn) return;
  const unique = [...new Set(warnings)].sort();
  options.warn(`[lucy-identity] ${unique.join(",")}`);
}

function resolveAuthoritativeIdentity(
  { versionRaw, revisionRaw, infoRaw }: BuildFiles,
  options: LucyIdentityOptions,
  env: NodeJS.ProcessEnv
): LucyProcessIdentity {
  const warnings: string[] = [];
  const versionValid = versionRaw !== null && PRODUCT_VERSION_RE.test(versionRaw.trim());
  const versionValue = versionValid && versionRaw !== null ? versionRaw.trim() : null;
  const revision = revisionRaw?.match(/^([0-9a-f]{40})(-dirty)?\r?\n?$/);
  const parsedRevision = revision ? {gitSha: revision[1], gitDirty: !!revision[2]} : null;
  const info = parseBuildInfoRecord(infoRaw);

  const productVersion = versionValue ?? info?.productVersion ?? null;
  if (productVersion === null) {
    throw new Error(
      "Lucy build identity unavailable: authoritative VERSION and BUILD_INFO.json have no valid product version"
    );
  }

  if (versionRaw === null) warnings.push("version_missing");
  else if (!versionValid) warnings.push("version_invalid");
  if (revisionRaw === null) warnings.push("revision_missing");
  else if (parsedRevision === null) warnings.push("revision_invalid");
  if (infoRaw === null) warnings.push("build_info_missing");
  else if (info === null) warnings.push("build_info_invalid");

  const versionConflict = versionValid && info !== null && versionValue !== info.productVersion;
  if (versionConflict) warnings.push("version_conflict");

  const revisionConflict =
    parsedRevision !== null &&
    info !== null &&
    (parsedRevision.gitSha !== info.gitSha || parsedRevision.gitDirty !== info.gitDirty);
  if (revisionConflict) warnings.push("revision_conflict");

  // Conservative degradation: any invalid required file, field conflict or
  // unsupported schema downgrades the stage to unknown.
  const releaseChannel: LucyReleaseChannel =
    warnings.length === 0 && info?.releaseChannel === "preview" ? "preview" : "unknown";
  const gitRevision = parsedRevision !== null && !revisionConflict ? parsedRevision : { ...UNKNOWN_REVISION };

  const envProduct = env.LUCY_VERSION?.trim();
  if (envProduct && envProduct !== productVersion) warnings.push("env_product_version_conflict");
  const envChannel = env.LUCY_RELEASE_CHANNEL?.trim();
  if (envChannel && envChannel !== releaseChannel) warnings.push("env_release_channel_conflict");

  emitWarnings(options, warnings);

  return makeIdentity({
    productVersion,
    gitSha: gitRevision.gitSha,
    gitDirty: gitRevision.gitDirty,
    releaseChannel,
    bundledKtxVersion: env.LUCY_BUNDLED_KTX_VERSION ?? "unknown"
  });
}

function resolveLegacyIdentity(env: NodeJS.ProcessEnv, options: LucyIdentityOptions): LucyProcessIdentity {
  const productVersion = resolveLegacyProductVersion(env, options.repoRoot);
  const revision = resolveLegacyRevision(options);
  return makeIdentity({
    productVersion,
    gitSha: revision.gitSha,
    gitDirty: revision.gitDirty,
    releaseChannel: "unknown",
    bundledKtxVersion: env.LUCY_BUNDLED_KTX_VERSION ?? "unknown"
  });
}

/**
 * Resolve one complete frozen process identity from the new authoritative
 * directory when present, otherwise from the legacy sources (stage unknown).
 * A present but damaged directory with no trustworthy number refuses startup.
 */
export function resolveLucyIdentity(options: LucyIdentityOptions = {}): LucyProcessIdentity {
  const env = options.env ?? process.env;
  const files = options.buildDir === undefined ? startupFiles : readBuildFiles(options.buildDir);
  if (files.state === "present") return resolveAuthoritativeIdentity(files, options, env);

  const warnings: string[] = [];
  if (files.state === "shadowed") warnings.push("build_dir_shadowed");
  const identity = resolveLegacyIdentity(env, options);
  const envChannel = env.LUCY_RELEASE_CHANNEL?.trim();
  if (envChannel && envChannel !== "unknown") warnings.push("env_release_channel_ignored");
  emitWarnings(options, warnings);
  return identity;
}

/** Product version only (diagnostics/openapi consumers; same authority rules). */
export function resolveLucyProductVersion(options: LucyIdentityOptions = {}): string {
  const env = options.env ?? process.env;
  const files = options.buildDir === undefined ? startupFiles : readBuildFiles(options.buildDir);
  if (files.state === "present") return resolveAuthoritativeIdentity(files, options, env).productVersion;
  return resolveLegacyProductVersion(env, options.repoRoot);
}

/** Explicit public whitelist projection for `/api/version` and `/api/health`. */
export function toPublicLucyIdentity(identity: LucyProcessIdentity): LucyProcessIdentity {
  return {
    productVersion: identity.productVersion,
    lucyVersion: identity.lucyVersion,
    gitSha: identity.gitSha,
    gitDirty: identity.gitDirty,
    bundledKtxVersion: identity.bundledKtxVersion,
    releaseChannel: identity.releaseChannel,
    candidateVersion: identity.candidateVersion,
    displayVersion: identity.displayVersion
  };
}

const FALLBACK = "0.45.1";

export function resolveLegacyProductVersion(env: NodeJS.ProcessEnv, repoRoot?: string): string {
  const fromEnv = env.LUCY_VERSION?.trim();
  if (fromEnv) return assertLucyProductVersion(fromEnv, "LUCY_VERSION");
  const candidates = repoRoot
    ? [path.join(repoRoot, "VERSION")]
    : [
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../VERSION"),
        path.resolve(process.cwd(), "VERSION"),
        path.resolve(process.cwd(), "../VERSION")
      ];
  for (const candidate of candidates) {
    try {
      const value = readFileSync(candidate, "utf8").trim();
      if (value) return assertLucyProductVersion(value, candidate);
    } catch {
      // Legacy source checkouts retain their original fallback semantics.
    }
  }
  return FALLBACK;
}

/**
 * Customer-facing Lucy product version.
 * New-format authoritative build files take precedence; older images keep
 * LUCY_VERSION env (Docker/K8s) and repo-root VERSION fallback.
 */
export function resolveLucyVersion(options?: LucyIdentityOptions): string {
  return resolveLucyProductVersion(options);
}
