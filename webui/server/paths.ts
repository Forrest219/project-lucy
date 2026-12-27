/**
 * Content root resolver (A2).
 *
 * WebUI/MCP Proxy loads `semantic-layer/`, `wiki/`, `evals/`, `skills/` from
 * a single configurable root instead of requiring them as siblings of
 * `ktx.yaml`. Default = `<projectRoot>/config/`. Override via the
 * `LUCY_CONTENT_ROOT` env var or a top-level `paths.content_root` key in
 * `ktx.yaml`. See `docs/plans/M31-config-subdir-migration.md`.
 *
 * NOTE: `@kaelio/ktx` (the MCP server) still requires sibling layout;
 * `runtime/{4 dirs}` mirror continues to be populated by an out-of-process
 * sync step. This module is WebUI-side only.
 */

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { ProjectError } from "./project-error";

export const EXPOSURE_DIR_NAME = "exposure";
const CONTENT_DIR_NAMES = ["semantic-layer", "wiki", "evals", "skills", EXPOSURE_DIR_NAME] as const;
export type ContentDirName = (typeof CONTENT_DIR_NAMES)[number];

/**
 * P0-1 —— 问题类型口径绑定在内容根下的子目录名。
 *
 * **刻意不在 `CONTENT_DIR_NAMES` 里**：绑定资产是一等发布种类，但**不**进 KTX
 * 内容镜像（Spec O1 §4.1①「首期不加入 KTX 内容镜像名单」）。绑定由 Lucy 直接
 * 消费权威内容根的提交快照。
 */
export const CALIBER_BINDINGS_DIR_NAME = "caliber-bindings";

/**
 * P1-26（REQ-030-047 D1／D2）—— 字段暴露台账在内容根下的子目录名。
 *
 * 台账是一等发布种类（`field_exposure`），由 Lucy 初始化，
 * 但**不**进 KTX 内容镜像、不参与 KTX 上传与 `ktx sl validate`；Lucy 直接消费
 * 权威内容根 `<contentRoot>/exposure/<conn>/<source>.yaml`。
 */
export function isExposurePath(rel: string): boolean {
  return /^exposure\/[^./\\\0][^/\\\0]*\/[A-Za-z_][A-Za-z0-9_-]*\.yaml$/.test(rel);
}

export interface ContentPaths {
  /** Resolved absolute path to the content root. */
  configDir: string;
  semanticLayer: string;
  wiki: string;
  evals: string;
  skills: string;
  /**
   * P0-1 —— 问题类型口径绑定目录。**可选**，因此既有构造 `ContentPaths` 字面量
   * 的调用方无需改动；缺失时由 {@link caliberBindingsPath} 从 `configDir` 推导。
   */
  caliberBindings?: string;
  /**
   * P1-26（REQ-030-047）—— 字段暴露台账目录。**可选**，缺失时由
   * {@link exposurePath} 从 `configDir` 推导。
   */
  exposure?: string;
  /** Which resolution rule won. */
  source: "env" | "yaml" | "default";
}

/** P0-1 —— 绑定目录的绝对路径（内容根下的 `caliber-bindings/`）。 */
export function caliberBindingsPath(paths: Pick<ContentPaths, "configDir" | "caliberBindings">): string {
  return paths.caliberBindings ?? path.join(paths.configDir, CALIBER_BINDINGS_DIR_NAME);
}

/** P1-26 —— 字段暴露台账目录的绝对路径（内容根下的 `exposure/`）。 */
export function exposurePath(paths: Pick<ContentPaths, "configDir" | "exposure">): string {
  return paths.exposure ?? path.join(paths.configDir, EXPOSURE_DIR_NAME);
}

let cached: ContentPaths | null = null;
let cachedKey = "";

/**
 * Resolve the content directories for `projectRoot`. Pure function —
 * does not read disk beyond `ktx.yaml` and does not create any directories.
 */
export async function resolveContentPaths(projectRoot: string): Promise<ContentPaths> {
  const envValue = process.env.LUCY_CONTENT_ROOT?.trim();
  if (envValue) {
    return build(envValue, projectRoot, "env");
  }

  const yamlValue = await readKtxYamlContentRoot(projectRoot);
  if (yamlValue) {
    return build(yamlValue, projectRoot, "yaml");
  }

  return build(null, projectRoot, "default");
}

/**
 * Cached entry point. Uses `resolveProjectRoot()` internally.
 * The cache key is the project root plus `LUCY_CONTENT_ROOT`, so a different
 * project does not keep the previous semantic-layer path.
 * On cache miss, also `ensureContentDirs` so the content subdirs exist before
 * any consumer tries to read or write. Idempotent.
 *
 * Call `invalidateContentPathsCache()` from anywhere that mutates
 * `LUCY_CONTENT_ROOT` or rewrites `ktx.yaml`.
 */
export async function loadContentPaths(): Promise<ContentPaths> {
  const { resolveProjectRoot } = await import("./project");
  const projectRoot = await resolveProjectRoot();
  const envValue = process.env.LUCY_CONTENT_ROOT?.trim() ?? "";
  const key = `${projectRoot}\0${envValue}`;
  if (cached && cachedKey === key) return cached;
  const resolved = await resolveContentPaths(projectRoot);
  await ensureContentDirs(resolved);
  cached = resolved;
  cachedKey = key;
  return cached;
}

/** Drop the cached value so the next `loadContentPaths()` re-reads env / ktx.yaml. */
export function invalidateContentPathsCache(): void {
  cached = null;
  cachedKey = "";
}

/** mkdir -p the content subdirs under the resolved content root. Idempotent. */
export async function ensureContentDirs(paths: ContentPaths): Promise<void> {
  try {
    await Promise.all(
      CONTENT_DIR_NAMES.map((name) =>
        mkdir(path.join(paths.configDir, name), { recursive: true })
      )
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | { code?: string }).code;
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
      throw new ProjectError(
        `Cannot create content dirs under ${paths.configDir} (${code}). ` +
        `Check that the Lucy process has write access. ` +
        `Override via LUCY_CONTENT_ROOT or ktx.yaml paths.content_root.`
      );
    }
    throw error;
  }
}

// --- internals ---------------------------------------------------------------

function build(
  raw: string | null,
  projectRoot: string,
  source: ContentPaths["source"]
): ContentPaths {
  const configDir = raw === null
    ? path.join(projectRoot, "config")
    : resolveAgainstRoot(raw, projectRoot);
  return {
    configDir,
    semanticLayer: path.join(configDir, "semantic-layer"),
    wiki: path.join(configDir, "wiki"),
    evals: path.join(configDir, "evals"),
    skills: path.join(configDir, "skills"),
    caliberBindings: path.join(configDir, CALIBER_BINDINGS_DIR_NAME),
    exposure: path.join(configDir, EXPOSURE_DIR_NAME),
    source
  };
}

function resolveAgainstRoot(value: string, projectRoot: string): string {
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(projectRoot, value);
}

async function readKtxYamlContentRoot(projectRoot: string): Promise<string | null> {
  let raw: string;
  try {
    raw = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const pathsBlock = (parsed as Record<string, unknown>).paths;
  if (!pathsBlock || typeof pathsBlock !== "object") return null;
  const value = (pathsBlock as Record<string, unknown>).content_root;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}