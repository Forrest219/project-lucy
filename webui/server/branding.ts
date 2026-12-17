import { access, constants as fsConstants, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { parse, stringify } from "yaml";
import { resolveProjectRoot } from "./project.js";
import { ForbiddenPathError, assertReadable, safeRemove, safeWriteBinary } from "./fs-safe.js";
import { auditedWriteFile } from "./admin/config-audit-write.js";
import { readRasterImageSize, sniffRasterImageMime } from "./image-raster.js";
import { loadContentPaths } from "./paths.js";
import { runAsPublicEntry } from "./public-entry-surface.js";

export const BRANDING_YAML_REL = "webui/config/branding.yaml";
export const BRANDING_DIR_REL = "webui/config/branding";
export const DEFAULT_PRODUCT_NAME = "Lucy";
export const DEFAULT_PRODUCT_TITLE = "Lucy WebUI";
export const DEFAULT_TAGLINE = "可信 Agent 数据层";
export const DEFAULT_BRAND_SLUG = "lucy";
export const MAX_LOGO_BYTES = 512 * 1024;
export const MAX_BRAND_TEXT_CHARS = 64;
export const MAX_PRODUCT_NAME_CHARS = 32;
export const MIN_LOGO_PX = 32;
export const MAX_LOGO_PX = 160;
export const BRAND_SLUG_RE = /^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])$/;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const LOGO_EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif"
};

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif"
};

export type BrandingReadKind =
  | "missing"
  | "valid_empty"
  | "valid_override"
  | "corrupted"
  | "unreadable";

export type BrandingReadStatus = BrandingReadKind | "recovered_after_refresh";

export type BrandingLogoMeta = {
  filename: string;
  contentType: string;
  width: number;
  height: number;
  updatedAt: string;
};

export type BrandingConfig = {
  version: string;
  productName: string;
  productTitle: string;
  tagline: string;
  brandSlug: string;
  logo: BrandingLogoMeta | null;
};

export type BrandingPublicView = {
  productName: string;
  productTitle: string;
  tagline: string;
  brandSlug: string;
  productNameOverride: string;
  productTitleOverride: string;
  taglineOverride: string;
  brandSlugOverride: string;
  hasCustomLogo: boolean;
  logoUrl: string | null;
  logoContentType: string | null;
  logoWidth: number | null;
  logoHeight: number | null;
  updatedAt: string | null;
  defaults: {
    productName: string;
    productTitle: string;
    tagline: string;
    brandSlug: string;
  };
};

export type BrandingReadResult = {
  status: BrandingReadStatus;
  kind: BrandingReadKind;
  config: BrandingConfig;
  view: BrandingPublicView;
};

export type BrandingReadState = BrandingReadResult;

export type BrandingDefaults = {
  productName: string;
  productTitle: string;
  tagline: string;
  brandSlug: string;
};

const BUILTIN_DEFAULTS: BrandingDefaults = {
  productName: DEFAULT_PRODUCT_NAME,
  productTitle: DEFAULT_PRODUCT_TITLE,
  tagline: DEFAULT_TAGLINE,
  brandSlug: DEFAULT_BRAND_SLUG
};

let activeDefaults: BrandingDefaults = { ...BUILTIN_DEFAULTS };

export class BrandingValidationError extends Error {
  code = "BRANDING_INVALID";
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "BrandingValidationError";
  }
}

class BrandingReadFailure extends Error {
  kind: "corrupted" | "unreadable";
  constructor(kind: "corrupted" | "unreadable", message: string) {
    super(message);
    this.name = "BrandingReadFailure";
    this.kind = kind;
  }
}

function emptyConfig(): BrandingConfig {
  return { version: "1", productName: "", productTitle: "", tagline: "", brandSlug: "", logo: null };
}

export function currentBrandingDefaults(): BrandingDefaults {
  return { ...activeDefaults };
}

/** Test-only: inject simulated default constants for SC-01. */
export function __setBrandingDefaultsForTests(partial: Partial<BrandingDefaults> | null): void {
  activeDefaults = partial ? { ...BUILTIN_DEFAULTS, ...partial } : { ...BUILTIN_DEFAULTS };
}

function hasControlChars(value: string): boolean {
  return CONTROL_CHARS_RE.test(value);
}

function assertWritableText(raw: unknown, maxChars: number, label: string): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new BrandingValidationError(`${label}必须是字符串`);
  }
  const trimmed = raw.trim();
  if (hasControlChars(trimmed)) {
    throw new BrandingValidationError("文案含非法控制字符");
  }
  if ([...trimmed].length > maxChars) {
    throw new BrandingValidationError(`${label}最长 ${maxChars} 个字符`);
  }
  return trimmed;
}

export function isValidBrandSlug(value: string): boolean {
  return BRAND_SLUG_RE.test(value);
}

function normalizeLogo(raw: unknown): BrandingLogoMeta | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object") {
    throw new BrandingReadFailure("corrupted", "logo 字段类型非法");
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.filename !== "string" || !row.filename.trim()) return null;
  if (typeof row.contentType !== "string" || !row.contentType.trim()) return null;
  const ext = path.extname(row.filename).toLowerCase();
  if (!MIME_BY_EXT[ext]) return null;
  const width = typeof row.width === "number" ? row.width : 0;
  const height = typeof row.height === "number" ? row.height : 0;
  return {
    filename: path.basename(row.filename.trim()),
    contentType: row.contentType.trim(),
    width,
    height,
    updatedAt: typeof row.updatedAt === "string" && row.updatedAt ? row.updatedAt : new Date().toISOString()
  };
}

function readOverrideField(raw: unknown, field: string): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new BrandingReadFailure("corrupted", `${field} 字段类型非法`);
  }
  if (hasControlChars(raw)) {
    throw new BrandingReadFailure("corrupted", `${field} 含非法控制字符`);
  }
  return raw.trim();
}

function parseBrandingDocument(raw: unknown): BrandingConfig {
  if (raw === undefined || raw === null) return emptyConfig();
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new BrandingReadFailure("corrupted", "branding.yaml 不是对象");
  }
  const doc = raw as Record<string, unknown>;
  const productName = readOverrideField(doc.productName, "productName");
  const productTitle = readOverrideField(doc.productTitle, "productTitle");
  const tagline = readOverrideField(doc.tagline, "tagline");
  const brandSlug = readOverrideField(doc.brandSlug, "brandSlug");
  if (brandSlug && !isValidBrandSlug(brandSlug)) {
    throw new BrandingReadFailure("corrupted", "brandSlug 非法");
  }
  if (
    doc.version !== undefined &&
    doc.version !== null &&
    typeof doc.version !== "string" &&
    (typeof doc.version !== "number" || !Number.isFinite(doc.version))
  ) {
    throw new BrandingReadFailure("corrupted", "version 字段类型非法");
  }
  const version =
    typeof doc.version === "string" && doc.version.trim()
      ? doc.version.trim()
      : typeof doc.version === "number"
        ? String(doc.version)
        : "1";
  return {
    version,
    productName,
    productTitle,
    tagline,
    brandSlug,
    logo: normalizeLogo(doc.logo)
  };
}

function serializeConfig(config: BrandingConfig): string {
  const doc: Record<string, unknown> = {
    version: config.version || "1",
    productName: config.productName,
    productTitle: config.productTitle,
    tagline: config.tagline,
    brandSlug: config.brandSlug
  };
  if (config.logo) {
    doc.logo = {
      filename: config.logo.filename,
      contentType: config.logo.contentType,
      width: config.logo.width,
      height: config.logo.height,
      updatedAt: config.logo.updatedAt
    };
  }
  return stringify(doc);
}

export function stripTrailingConsoleSuffix(title: string): string {
  const trimmed = title.trim();
  if (/^(webui|console)$/i.test(trimmed)) return "";
  const match = trimmed.match(/^(.*?)\s+(webui|console)$/i);
  if (!match) return trimmed;
  return match[1]!.trim();
}

export function deriveBrandSlug(productName: string, fallback = activeDefaults.brandSlug): string {
  let slug = productName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  slug = slug.replace(/^-+|-+$/g, "");
  slug = slug.replace(/^[0-9-]+/, "");
  if (slug.length > 32) slug = slug.slice(0, 32);
  slug = slug.replace(/-+$/g, "");
  return isValidBrandSlug(slug) ? slug : fallback;
}

export function resolveEffectiveBranding(config: BrandingConfig): {
  productName: string;
  productTitle: string;
  tagline: string;
  brandSlug: string;
} {
  const defaults = activeDefaults;
  const rawTitle = config.productTitle.trim();
  const rawName = config.productName.trim();
  const rawSlug = config.brandSlug.trim();
  const rawTagline = config.tagline.trim();

  let productName: string;
  if (rawName) {
    productName = rawName;
  } else if (rawTitle) {
    const stripped = stripTrailingConsoleSuffix(rawTitle);
    productName = stripped || defaults.productName;
  } else {
    productName = defaults.productName;
  }

  let productTitle: string;
  if (rawTitle) productTitle = rawTitle;
  else if (rawName) productTitle = `${productName} WebUI`;
  else productTitle = defaults.productTitle;

  const tagline = rawTagline || defaults.tagline;
  const brandSlug = rawSlug || deriveBrandSlug(productName, defaults.brandSlug);
  return { productName, productTitle, tagline, brandSlug };
}

function isEmptyOverrides(config: BrandingConfig): boolean {
  return !config.productName && !config.productTitle && !config.tagline && !config.brandSlug && !config.logo;
}

function logBrandingDiagnostic(projectRoot: string, status: BrandingReadStatus, detail: string): void {
  console.error(
    JSON.stringify({
      event: "branding.read",
      status,
      projectRoot,
      detail
    })
  );
}

// ─── P1-84 §3.4 — 公开读的品牌缓存 ─────────────────────────────────────────
// 只缓存「已提交」状态：进程内写屏障（写前 bump 代次）＋每次读以 mtime/size
// 校验（外部修改的下一次首读即生效）。`LUCY_PUBLIC_ENTRY_FASTPATH=0` 关闭缓存
// （feature-off 对照臂）。禁对 `/api/auth/*` 做任何共享缓存（见 guard.ts）。

type StatKey = { mtimeMs: number; ctimeMs: number; size: number; mode: number };

let brandingGeneration = 0;

/** 写屏障：任何品牌写入（含删除）在开始时推进代次，写前／写中／写后首读一律 miss。 */
function bumpBrandingGeneration(): void {
  brandingGeneration += 1;
}

function fastPathEnabled(): boolean {
  return process.env.LUCY_PUBLIC_ENTRY_FASTPATH !== "0";
}

function sameStatKey(a: StatKey, b: StatKey): boolean {
  return a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size && a.mode === b.mode;
}

async function statKeyOf(absPath: string): Promise<StatKey | null> {
  try {
    const info = await stat(absPath);
    if (!info.isFile()) return null;
    await access(absPath, fsConstants.R_OK);
    return { mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, mode: info.mode };
  } catch {
    return null;
  }
}

type BrandingConfigCache = {
  projectRoot: string;
  generation: number;
  yamlStat: StatKey;
  config: BrandingConfig;
  kind: BrandingReadKind;
  status: BrandingReadStatus;
};

let configCache: BrandingConfigCache | null = null;
const lastStatusByRoot = new Map<string, BrandingReadStatus>();

function rememberStatus(projectRoot: string, status: BrandingReadStatus): BrandingReadStatus {
  const previous = lastStatusByRoot.get(projectRoot);
  lastStatusByRoot.set(projectRoot, status);
  if (
    (previous === "corrupted" || previous === "unreadable") &&
    (status === "missing" || status === "valid_empty" || status === "valid_override")
  ) {
    lastStatusByRoot.set(projectRoot, "recovered_after_refresh");
    return "recovered_after_refresh";
  }
  return status;
}

export function __resetBrandingRuntimeForTests(): void {
  brandingGeneration = 0;
  configCache = null;
  logoCache = null;
  lastStatusByRoot.clear();
  __setBrandingDefaultsForTests(null);
}

async function readBrandingStateUncached(projectRoot: string): Promise<BrandingReadResult> {
  try {
    const paths = await loadContentPaths();
    const abs = await assertReadable(paths, projectRoot, BRANDING_YAML_REL);
    let text: string;
    try {
      text = await readFile(abs, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        const config = emptyConfig();
        return { status: rememberStatus(projectRoot, "missing"), kind: "missing", config, view: toPublicView(config) };
      }
      throw new BrandingReadFailure("unreadable", code || "IO 异常");
    }
    let parsed: unknown;
    try {
      parsed = parse(text);
    } catch (error) {
      throw new BrandingReadFailure("corrupted", error instanceof Error ? error.message : "YAML 语法损坏");
    }
    const config = parseBrandingDocument(parsed);
    const kind: BrandingReadKind = isEmptyOverrides(config) ? "valid_empty" : "valid_override";
    return { status: rememberStatus(projectRoot, kind), kind, config, view: toPublicView(config) };
  } catch (error) {
    if (error instanceof BrandingReadFailure) {
      const config = emptyConfig();
      configCache = null;
      logoCache = null;
      logBrandingDiagnostic(projectRoot, error.kind, error.message);
      return {
        status: rememberStatus(projectRoot, error.kind),
        kind: error.kind,
        config,
        view: toPublicView(config)
      };
    }
    if (error instanceof ForbiddenPathError) {
      const config = emptyConfig();
      configCache = null;
      logoCache = null;
      logBrandingDiagnostic(projectRoot, "unreadable", "路径越界");
      return {
        status: rememberStatus(projectRoot, "unreadable"),
        kind: "unreadable",
        config,
        view: toPublicView(config)
      };
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      const config = emptyConfig();
      return { status: rememberStatus(projectRoot, "missing"), kind: "missing", config, view: toPublicView(config) };
    }
    const config = emptyConfig();
    configCache = null;
    logoCache = null;
    logBrandingDiagnostic(projectRoot, "unreadable", code || "IO 异常");
    return {
      status: rememberStatus(projectRoot, "unreadable"),
      kind: "unreadable",
      config,
      view: toPublicView(config)
    };
  }
}

/** REQ-0260 / REQ-0261 共用的 6 态受控读取。损坏或不可读绝不沿用旧缓存。 */
export async function readBrandingState(projectRoot: string): Promise<BrandingReadResult> {
  if (!fastPathEnabled()) return readBrandingStateUncached(projectRoot);
  const paths = await loadContentPaths();
  let abs: string;
  try {
    abs = await assertReadable(paths, projectRoot, BRANDING_YAML_REL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      configCache = null;
      return readBrandingStateUncached(projectRoot);
    }
    configCache = null;
    logoCache = null;
    return readBrandingStateUncached(projectRoot);
  }
  const yamlStat = await statKeyOf(abs);
  if (
    configCache &&
    configCache.projectRoot === projectRoot &&
    configCache.generation === brandingGeneration &&
    yamlStat &&
    sameStatKey(configCache.yamlStat, yamlStat) &&
    configCache.status !== "corrupted" &&
    configCache.status !== "unreadable"
  ) {
    return {
      status: configCache.status,
      kind: configCache.kind,
      config: configCache.config,
      view: toPublicView(configCache.config)
    };
  }
  const result = await readBrandingStateUncached(projectRoot);
  if (
    yamlStat &&
    result.status !== "corrupted" &&
    result.status !== "unreadable"
  ) {
    configCache = {
      projectRoot,
      generation: brandingGeneration,
      yamlStat,
      config: result.config,
      kind: result.kind,
      status: result.status
    };
  } else {
    configCache = null;
    logoCache = null;
  }
  return result;
}

type LogoCache = {
  projectRoot: string;
  generation: number;
  yamlStat: StatKey;
  logoStat: StatKey;
  logoFilename: string;
  buffer: Buffer;
  contentType: string;
  updatedAt: string;
};

let logoCache: LogoCache | null = null;

/** 带代次与首读 mtime/size 校验的配置读（公开 GET /api/branding 用；写路径直接读盘）。 */
export async function loadBrandingConfigCached(projectRoot: string): Promise<BrandingConfig> {
  const state = await readBrandingState(projectRoot);
  return state.config;
}

/** 带代次与首读 mtime/size 校验的 Logo 字节读（公开 GET /api/branding/logo 用）。 */
export async function readBrandingLogoBytesCached(
  projectRoot: string
): Promise<{ buffer: Buffer; contentType: string; updatedAt: string } | null> {
  if (!fastPathEnabled()) return readBrandingLogoBytes(projectRoot);
  const state = await readBrandingState(projectRoot);
  if (state.status === "corrupted" || state.status === "unreadable") return null;
  const paths = await loadContentPaths();
  let yamlAbs: string;
  try {
    yamlAbs = await assertReadable(paths, projectRoot, BRANDING_YAML_REL);
  } catch {
    logoCache = null;
    return readBrandingLogoBytes(projectRoot);
  }
  const yamlStat = await statKeyOf(yamlAbs);
  if (
    logoCache &&
    logoCache.projectRoot === projectRoot &&
    logoCache.generation === brandingGeneration &&
    yamlStat &&
    sameStatKey(logoCache.yamlStat, yamlStat)
  ) {
    // 代次与 YAML 均未变；Logo 文件的外部修改仍按首读 stat 与可读性校验。
    try {
      const logoAbs = await assertReadable(paths, projectRoot, logoRelPath(logoCache.logoFilename));
      const logoStat = await statKeyOf(logoAbs);
      if (logoStat && sameStatKey(logoCache.logoStat, logoStat)) {
        return { buffer: logoCache.buffer, contentType: logoCache.contentType, updatedAt: logoCache.updatedAt };
      }
    } catch { /* fall through to uncached read */ }
    logoCache = null;
  }
  logoCache = null;
  if (state.kind !== "valid_override" || !state.config.logo || !yamlStat) return null;
  const logoConfig = state.config.logo;
  const logo = await readBrandingLogoBytes(projectRoot).catch(() => null);
  if (!logo) return null;
  try {
    const logoAbs = await assertReadable(paths, projectRoot, logoRelPath(logoConfig.filename));
    const logoStat = await statKeyOf(logoAbs);
    if (logoStat) {
      logoCache = {
        projectRoot,
        generation: brandingGeneration,
        yamlStat,
        logoStat,
        logoFilename: logoConfig.filename,
        buffer: logo.buffer,
        contentType: logo.contentType,
        updatedAt: logo.updatedAt
      };
    }
  } catch { /* uncacheable */ }
  return logo;
}

export async function loadBrandingConfig(projectRoot?: string): Promise<BrandingConfig> {
  const root = projectRoot ?? (await resolveProjectRoot());
  const state = await readBrandingStateUncached(root);
  if (state.status === "corrupted" || state.status === "unreadable") {
    throw new BrandingReadFailure(state.status, "branding.yaml 不可用");
  }
  return state.config;
}

async function loadBrandingConfigForWrite(projectRoot: string): Promise<BrandingConfig> {
  const state = await readBrandingStateUncached(projectRoot);
  if (state.status === "unreadable") {
    throw new BrandingValidationError("品牌配置文件不可读，未写入");
  }
  if (state.status === "corrupted") return emptyConfig();
  return state.config;
}

export function effectiveProductTitle(config: BrandingConfig): string {
  return resolveEffectiveBranding(config).productTitle;
}

export function effectiveProductName(config: BrandingConfig): string {
  return resolveEffectiveBranding(config).productName;
}

export function effectiveTagline(config: BrandingConfig): string {
  return resolveEffectiveBranding(config).tagline;
}

export function effectiveBrandSlug(config: BrandingConfig): string {
  return resolveEffectiveBranding(config).brandSlug;
}

export function toPublicView(config: BrandingConfig): BrandingPublicView {
  const effective = resolveEffectiveBranding(config);
  const hasCustomLogo = Boolean(config.logo);
  const updatedAt = config.logo?.updatedAt ?? null;
  const defaults = currentBrandingDefaults();
  return {
    productName: effective.productName,
    productTitle: effective.productTitle,
    tagline: effective.tagline,
    brandSlug: effective.brandSlug,
    productNameOverride: config.productName,
    productTitleOverride: config.productTitle,
    taglineOverride: config.tagline,
    brandSlugOverride: config.brandSlug,
    hasCustomLogo,
    logoUrl: hasCustomLogo
      ? `/api/branding/logo?v=${encodeURIComponent(updatedAt ?? "1")}`
      : null,
    logoContentType: config.logo?.contentType ?? null,
    logoWidth: config.logo?.width ?? null,
    logoHeight: config.logo?.height ?? null,
    updatedAt,
    defaults: {
      productName: defaults.productName,
      productTitle: defaults.productTitle,
      tagline: defaults.tagline,
      brandSlug: defaults.brandSlug
    }
  };
}

export function helpHeaderFromBrandingState(state: BrandingReadResult): string {
  if (state.status === "corrupted" || state.status === "unreadable") {
    return "系统使用与运维手册";
  }
  return `${state.view.productTitle} · 系统使用与运维手册`;
}

export function smtpProductNameFromBrandingState(state: BrandingReadResult): string {
  if (state.status === "corrupted" || state.status === "unreadable") {
    return "数据治理平台";
  }
  return state.view.productName;
}

export function formatSmtpFromHeader(mailbox: string, displayName: string): string {
  const trimmedMailbox = mailbox.trim();
  const trimmedName = displayName.trim();
  if (!trimmedMailbox) return trimmedMailbox;
  if (!trimmedName) return trimmedMailbox;
  if (trimmedMailbox.includes("<")) return trimmedMailbox;
  const safeName = trimmedName.replace(/["\\]/g, "");
  return `"${safeName}" <${trimmedMailbox}>`;
}

function logoRelPath(filename: string): string {
  return `${BRANDING_DIR_REL}/${path.basename(filename)}`;
}

async function listLogoFiles(projectRoot: string): Promise<string[]> {
  try {
    const paths = await loadContentPaths();
    const abs = await assertReadable(paths, projectRoot, BRANDING_DIR_REL);
    const entries = await readdir(abs);
    return entries
      .filter((name) => Boolean(MIME_BY_EXT[path.extname(name).toLowerCase()]))
      .map((name) => logoRelPath(name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    if (error instanceof ForbiddenPathError) return [];
    throw error;
  }
}

async function removeAllLogoFiles(projectRoot: string): Promise<void> {
  const files = await listLogoFiles(projectRoot);
  const paths = await loadContentPaths();
  for (const rel of files) {
    await safeRemove(paths, projectRoot, rel);
  }
}

function expectedMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".svg") || lower.endsWith(".webp")) {
    throw new BrandingValidationError("仅支持 PNG、JPEG、GIF 格式的客户 Logo（不支持 SVG / WebP）");
  }
  const ext = path.extname(lower);
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    throw new BrandingValidationError("仅支持 PNG、JPEG、GIF 格式的客户 Logo");
  }
  return mime;
}

function decodeLogoBase64(contentBase64: string): Buffer {
  if (typeof contentBase64 !== "string" || !contentBase64.trim()) {
    throw new BrandingValidationError("缺少 Logo 内容");
  }
  let buffer: Buffer;
  try {
    buffer = Buffer.from(contentBase64.replace(/^data:[^;]+;base64,/, ""), "base64");
  } catch {
    throw new BrandingValidationError("Logo 不是合法 base64 内容");
  }
  if (buffer.length === 0) {
    throw new BrandingValidationError("Logo 内容为空");
  }
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new BrandingValidationError(`客户 Logo 不得超过 ${MAX_LOGO_BYTES / 1024} KB`);
  }
  return buffer;
}

function validateLogoBuffer(buffer: Buffer, filenameHint: string): {
  contentType: string;
  ext: string;
  width: number;
  height: number;
} {
  expectedMimeFromFilename(filenameHint);
  const sniffed = sniffRasterImageMime(buffer);
  if (!sniffed) {
    throw new BrandingValidationError("无法识别为 PNG、JPEG 或 GIF 图像");
  }
  const size = readRasterImageSize(buffer);
  if (!size || size.width < 1 || size.height < 1) {
    throw new BrandingValidationError("无法读取 Logo 宽高");
  }
  if (
    size.width < MIN_LOGO_PX ||
    size.height < MIN_LOGO_PX ||
    size.width > MAX_LOGO_PX ||
    size.height > MAX_LOGO_PX
  ) {
    throw new BrandingValidationError(
      `客户 Logo 宽高须在 ${MIN_LOGO_PX}–${MAX_LOGO_PX} 像素（推荐 48×48）；当前为 ${size.width}×${size.height}`
    );
  }
  const ext = LOGO_EXT_BY_MIME[sniffed];
  if (!ext) {
    throw new BrandingValidationError("不支持的 Logo 类型");
  }
  return { contentType: sniffed, ext, width: size.width, height: size.height };
}

function auditActor(request: FastifyRequest): {
  actor?: string;
  actorType: "ui_admin";
  actorIp?: string;
} {
  const adminId = request.lucyAdmin?.admin?.id;
  return {
    actor: adminId,
    actorType: "ui_admin",
    actorIp: request.ip
  };
}

export type BrandingTextInput = {
  productName?: string;
  productTitle?: string;
  tagline?: string;
  brandSlug?: string;
};

function validateBrandSlugInput(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new BrandingValidationError("客户端配置标识必须是字符串");
  }
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (hasControlChars(trimmed)) {
    throw new BrandingValidationError("客户端配置标识含非法控制字符");
  }
  if (!isValidBrandSlug(trimmed)) {
    throw new BrandingValidationError("客户端配置标识须为 2–32 位小写字母开头、字母或数字结尾的 ASCII 标识");
  }
  return trimmed;
}

export async function updateBrandingText(
  projectRoot: string,
  input: BrandingTextInput,
  request: FastifyRequest
): Promise<BrandingPublicView> {
  const nextName =
    input.productName !== undefined
      ? assertWritableText(input.productName, MAX_PRODUCT_NAME_CHARS, "产品简称")
      : undefined;
  const nextTitle =
    input.productTitle !== undefined
      ? assertWritableText(input.productTitle, MAX_BRAND_TEXT_CHARS, "产品名称")
      : undefined;
  const nextTagline =
    input.tagline !== undefined ? assertWritableText(input.tagline, MAX_BRAND_TEXT_CHARS, "副标题") : undefined;
  const nextSlug = input.brandSlug !== undefined ? validateBrandSlugInput(input.brandSlug) : undefined;

  bumpBrandingGeneration();
  const current = await loadBrandingConfigForWrite(projectRoot);
  const next: BrandingConfig = {
    ...current,
    productName: nextName !== undefined ? nextName : current.productName,
    productTitle: nextTitle !== undefined ? nextTitle : current.productTitle,
    tagline: nextTagline !== undefined ? nextTagline : current.tagline,
    brandSlug: nextSlug !== undefined ? nextSlug : current.brandSlug
  };
  const actor = auditActor(request);
  await auditedWriteFile(projectRoot, BRANDING_YAML_REL, serializeConfig(next), {
    enabled: true,
    changeType: "branding.update",
    assetKind: "governance",
    operation: "update",
    targetId: "branding",
    oldSummary: {
      productName: current.productName,
      productTitle: current.productTitle,
      tagline: current.tagline,
      brandSlug: current.brandSlug
    },
    newSummary: {
      productName: next.productName,
      productTitle: next.productTitle,
      tagline: next.tagline,
      brandSlug: next.brandSlug
    },
    ...actor,
    source: "webui"
  });
  bumpBrandingGeneration();
  configCache = null;
  return toPublicView(next);
}

export async function uploadBrandingLogo(
  projectRoot: string,
  input: { filename: string; contentBase64: string },
  request: FastifyRequest
): Promise<BrandingPublicView> {
  if (typeof input.filename !== "string" || !input.filename.trim()) {
    throw new BrandingValidationError("缺少 Logo 文件名");
  }
  const buffer = decodeLogoBase64(input.contentBase64);
  const validated = validateLogoBuffer(buffer, input.filename.trim());
  bumpBrandingGeneration();
  const filename = `logo${validated.ext}`;
  const relPath = logoRelPath(filename);
  const updatedAt = new Date().toISOString();
  const current = await loadBrandingConfigForWrite(projectRoot);
  await removeAllLogoFiles(projectRoot);
  const paths = await loadContentPaths();
  await safeWriteBinary(paths, projectRoot, relPath, buffer);

  const next: BrandingConfig = {
    ...current,
    logo: {
      filename,
      contentType: validated.contentType,
      width: validated.width,
      height: validated.height,
      updatedAt
    }
  };
  const actor = auditActor(request);
  await auditedWriteFile(projectRoot, BRANDING_YAML_REL, serializeConfig(next), {
    enabled: true,
    changeType: "branding.logo.upload",
    assetKind: "governance",
    operation: "upload",
    targetId: "branding-logo",
    oldSummary: current.logo,
    newSummary: next.logo,
    ...actor,
    source: "webui"
  });
  bumpBrandingGeneration();
  configCache = null;
  logoCache = null;
  return toPublicView(next);
}

export async function deleteBrandingLogo(
  projectRoot: string,
  request: FastifyRequest
): Promise<BrandingPublicView> {
  bumpBrandingGeneration();
  const current = await loadBrandingConfigForWrite(projectRoot);
  await removeAllLogoFiles(projectRoot);
  const next: BrandingConfig = { ...current, logo: null };
  const actor = auditActor(request);
  await auditedWriteFile(projectRoot, BRANDING_YAML_REL, serializeConfig(next), {
    enabled: true,
    changeType: "branding.logo.delete",
    assetKind: "governance",
    operation: "delete",
    targetId: "branding-logo",
    oldSummary: current.logo,
    newSummary: null,
    ...actor,
    source: "webui"
  });
  bumpBrandingGeneration();
  configCache = null;
  logoCache = null;
  return toPublicView(next);
}

export async function readBrandingLogoBytes(
  projectRoot: string
): Promise<{ buffer: Buffer; contentType: string; updatedAt: string } | null> {
  const state = await readBrandingStateUncached(projectRoot);
  if (state.status === "corrupted" || state.status === "unreadable") return null;
  const config = state.config;
  if (!config.logo) return null;
  try {
    const paths = await loadContentPaths();
    const abs = await assertReadable(paths, projectRoot, logoRelPath(config.logo.filename));
    const buffer = await readFile(abs);
    return {
      buffer,
      contentType: config.logo.contentType,
      updatedAt: config.logo.updatedAt
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (error instanceof ForbiddenPathError) return null;
    throw error;
  }
}

function sendBrandingError(reply: { status: (code: number) => { send: (body: unknown) => unknown } }, error: unknown) {
  if (error instanceof BrandingValidationError) {
    return reply.status(error.statusCode).send({
      ok: false,
      error: { code: error.code, message: error.message }
    });
  }
  throw error;
}

export function registerBrandingRoutes(app: FastifyInstance): void {
  app.get("/api/branding", async () => {
    return runAsPublicEntry(async () => {
      const projectRoot = await resolveProjectRoot();
      const state = await readBrandingState(projectRoot);
      return { ok: true, data: state.view };
    });
  });

  app.get("/api/branding/logo", async (_request, reply) => {
    return runAsPublicEntry(async () => {
      const projectRoot = await resolveProjectRoot();
      const logo = await readBrandingLogoBytesCached(projectRoot);
      if (!logo) {
        return reply.status(404).send({
          ok: false,
          error: { code: "BRANDING_LOGO_NOT_FOUND", message: "尚未配置客户 Logo" }
        });
      }
      reply.header("Cache-Control", "private, max-age=60");
      reply.header("Content-Type", logo.contentType);
      return reply.send(logo.buffer);
    });
  });

  app.put<{
    Body: BrandingTextInput;
  }>("/api/branding", async (request, reply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const data = await updateBrandingText(projectRoot, request.body ?? {}, request);
      return reply.send({ ok: true, data });
    } catch (error) {
      return sendBrandingError(reply, error);
    }
  });

  app.put<{
    Body: { filename?: string; contentBase64?: string };
  }>("/api/branding/logo", async (request, reply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const data = await uploadBrandingLogo(
        projectRoot,
        {
          filename: request.body?.filename ?? "",
          contentBase64: request.body?.contentBase64 ?? ""
        },
        request
      );
      return reply.send({ ok: true, data });
    } catch (error) {
      return sendBrandingError(reply, error);
    }
  });

  app.delete("/api/branding/logo", async (request, reply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const data = await deleteBrandingLogo(projectRoot, request);
      return reply.send({ ok: true, data });
    } catch (error) {
      return sendBrandingError(reply, error);
    }
  });
}
